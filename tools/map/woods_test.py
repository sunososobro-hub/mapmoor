"""Rules of woods.py on made-up land, without any download: python3 tools/map/woods_test.py (needs numpy shapely rasterio contourpy pyshp)"""
import math, sys, tempfile, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import numpy as np, rasterio, shapely, shapefile
import woods

LAT, LON = 24.0, 121.0
SIZE = 200
TRANSFORM = rasterio.Affine(woods.CELL, 0, LON, 0, -woods.CELL, LAT)
NONE = np.array([], dtype=object)


def land(paint=None, fill=30):
    classes = np.full((SIZE, SIZE), fill, np.uint8)
    if paint:
        paint(classes)
    return classes


def box(c0, r0, c1, r1):
    return shapely.box(LON + c0 * woods.CELL, LAT - r1 * woods.CELL, LON + c1 * woods.CELL, LAT - r0 * woods.CELL)


def find(classes, mapped=(), mapped_woods=(), roads=()):
    mapped, mapped_woods, roads = (np.array([*some], dtype=object) for some in (mapped, mapped_woods, roads))
    return shapely.union_all(woods.tidy(woods.find_woods(classes, TRANSFORM, mapped_woods, roads), np.concatenate([mapped, mapped_woods]), mapped_woods, LAT))


def cells(shape):
    return shapely.area(shape) / woods.CELL ** 2


def has(shape, c, r):
    return shapely.contains_xy(shape, LON + c * woods.CELL, LAT - r * woods.CELL)


class Rules(unittest.TestCase):
    def test_a_wood_is_found_where_it_is_and_its_edge_is_no_staircase(self):
        def slope(classes):
            for row in range(SIZE):
                classes[row, :row] = 10
        found = find(land(slope))
        self.assertAlmostEqual(cells(found), SIZE * SIZE / 2, delta=SIZE * 2)
        edge = [p for p in shapely.get_coordinates(found) if 20 < (p[0] - LON) / woods.CELL < 180 and 20 < (LAT - p[1]) / woods.CELL < 180]
        away = [abs((x - LON) - (LAT - y)) / woods.CELL / math.sqrt(2) for x, y in edge]
        self.assertLess(max(away, default=0), 0.8)              # of a cell: squares would be 1 and more, back and forth
        self.assertLess(len(edge), 60)

    def test_what_is_mapped_stays_as_it_is(self):
        field, wood = box(50, 50, 90, 90), box(100, 100, 150, 150)
        found = find(land(fill=10), [field], [wood])
        for shape in (field, wood):
            self.assertLess(cells(shapely.intersection(found, shape)), 0.01)
        # and it goes right up to the mapped wood: no strip of grass between the two
        self.assertGreater(cells(shapely.intersection(found, shapely.buffer(wood, woods.CELL))), 0.9 * (52 * 52 - 50 * 50))

    def test_beside_a_mapped_wood_there_is_no_gap_though_the_trees_end_there(self):
        def half(classes):
            classes[:, :100] = 10
        found = find(land(half), mapped_woods=[box(100, 0, 200, 200)])
        self.assertTrue(all(has(found, 99.9, row) for row in range(10, 190, 10)))

    def test_grass_and_fields_stay_bare(self):
        for other in (20, 30, 40, 50, 60, 80, 90, 0):
            self.assertTrue(shapely.is_empty(find(land(fill=other))), other)

    def test_a_road_through_a_wood_leaves_no_strip_of_grass(self):
        def cut(classes):
            classes[:] = 10
            classes[99:102, :] = 50
        road = shapely.LineString([(LON, LAT - 100.5 * woods.CELL), (LON + SIZE * woods.CELL, LAT - 100.5 * woods.CELL)])
        self.assertFalse(has(find(land(cut)), 100, 100.5))
        self.assertTrue(has(find(land(cut), roads=[road]), 100, 100.5))

    def test_a_road_through_open_land_grows_no_trees(self):
        road = shapely.LineString([(LON, LAT - 0.005), (LON + 0.01, LAT - 0.005)])
        self.assertTrue(shapely.is_empty(find(land(), roads=[road])))

    def test_trees_along_a_street_are_no_wood_but_a_hill_in_a_town_is(self):
        def town(classes):
            classes[:] = 50
            classes[98:103, :] = 10             # an avenue
            classes[100, :] = 50
            classes[130:170, 100:140] = 10      # a hill of 340 m
        street = shapely.LineString([(LON, LAT - 100.5 * woods.CELL), (LON + SIZE * woods.CELL, LAT - 100.5 * woods.CELL)])
        found = find(land(town), roads=[street])
        self.assertTrue(has(found, 120, 150))
        self.assertGreater(cells(found), 0.85 * 1600)
        self.assertTrue(shapely.is_empty(shapely.intersection(found, box(0, 90, 200, 110))))

    def test_a_village_beside_a_wood_moves_its_edge_by_less_than_a_cell(self):
        def half(classes):
            classes[:] = 50
            classes[:, :100] = 10
        self.assertAlmostEqual(cells(find(land(half))) / SIZE, 99.4, delta=0.9)

    def test_crumbs_and_needle_holes_go(self):
        def speckled(classes):
            classes[20:23, 20:23] = 10          # 9 cells, some 700 m2
            classes[100:180, 100:180] = 10
            classes[140:142, 140:142] = 30      # a hole of 4 cells
            classes[120:130, 120:130] = 30      # a clearing
        found = find(land(speckled))
        self.assertFalse(has(found, 21.5, 21.5))
        self.assertTrue(has(found, 141, 141))
        self.assertFalse(has(found, 125, 125))

    def test_a_small_mapped_place_in_a_wood_stays_open(self):
        pond = box(100, 100, 102, 102)
        self.assertFalse(has(find(land(fill=10), [pond]), 101, 101))

    def test_what_the_map_says(self):
        for tags in ({'landuse': 'cemetery'}, {'amenity': 'parking'}, {'natural': 'water'}, {'leisure': 'park'}, {'landuse': 'residential'}, {'natural': 'grassland'},
                     {'tourism': 'camp_site'}, {'highway': 'pedestrian', 'area': 'yes'}):
            self.assertTrue(woods.is_ground(tags), tags)
        for tags in ({'leisure': 'nature_reserve'}, {'natural': 'valley'}, {'landuse': 'military'}, {'boundary': 'national_park'}, {'highway': 'track'}, {'tourism': 'attraction'}, {}):
            self.assertFalse(woods.is_ground(tags), tags)

    def test_mangroves_are_trees_though_drawn_as_wetland(self):
        self.assertTrue(woods.is_mangrove({'natural': 'wetland', 'wetland': 'mangrove'}))
        for tags in ({'natural': 'wood', 'wetland': 'mangrove'}, {'natural': 'wetland', 'wetland': 'tidalflat'}, {'natural': 'wetland'}):
            self.assertFalse(woods.is_mangrove(tags), tags)

    def test_two_blocks_meet_at_their_seam(self):
        with tempfile.TemporaryDirectory() as folder:
            random = np.random.default_rng(3)
            left, top = 121 + 1 / 3, 24.2
            rough = np.kron(random.random((75, 75)) > 0.5, np.ones((16, 16), bool))
            classes = np.where(rough, 10, 30).astype(np.uint8)
            classes = np.pad(classes, 600, mode='wrap')
            left, top = round(left / woods.CELL) * woods.CELL - 600 * woods.CELL, round(top / woods.CELL) * woods.CELL + 600 * woods.CELL
            with rasterio.open(f'{folder}/a.tif', 'w', driver='GTiff', height=classes.shape[0], width=classes.shape[1], count=1, dtype='uint8', crs='EPSG:4326',
                               transform=rasterio.Affine(woods.CELL, 0, left, 0, -woods.CELL, top)) as file:
                file.write(classes, 1)
            woods.World.cover, woods.World.border = folder, shapely.box(118, 21, 123, 27)
            woods.World.shapes = {name: (NONE, shapely.STRtree(NONE)) for name in ('woods', 'ground', 'roads')}
            x, y = woods.tiles_over(121.38, 24.15, 121.38, 24.15, woods.BLOCK_ZOOM)[0]
            sides = []
            for tile in ((x, y), (x + 1, y)):
                shape = shapely.union_all(shapely.from_wkb(woods.do_block(tile)[1]))
                seam = woods.tile_box(x, y, woods.BLOCK_ZOOM)[2]
                west, south, east, north = woods.tile_box(*tile, woods.BLOCK_ZOOM)
                sides.append([shapely.contains_xy(shape, seam + (1e-6 if tile[0] > x else -1e-6), south + (north - south) * (i + 0.5) / 2000) for i in range(2000)])
                self.assertGreater(shapely.area(shape), 0.1 * (east - west) * (north - south))
            self.assertLess(np.sum(np.array(sides[0]) != np.array(sides[1])), 20)

    def test_the_file_planetiler_reads(self):
        with tempfile.TemporaryDirectory() as folder:
            Path(folder, 'some.prj').write_text('PROJCS["x"]')
            piece = shapely.Polygon([(121, 24), (121.01, 24), (121.01, 24.01), (121, 24.01)], [[(121.002, 24.002), (121.004, 24.002), (121.004, 24.004)]])
            woods.write([piece, piece], f'{folder}/some.prj', f'{folder}/out.shp')      # what an earlier cut left is replaced
            woods.write([piece], f'{folder}/some.prj', f'{folder}/out.shp')
            self.assertEqual(len(shapefile.Reader(f'{folder}/out.shp')), 1)
            shape = shapefile.Reader(f'{folder}/out.shp').shape(0)
            read = shapely.from_geojson(__import__('json').dumps(shape.__geo_interface__))
            self.assertEqual((len(read.interiors), Path(folder, 'out.prj').read_text()), (1, 'PROJCS["x"]'))
            self.assertAlmostEqual(read.bounds[0], 121 * 20037508.342789244 / 180, 3)
            self.assertAlmostEqual(read.bounds[1], 2753408.1, delta=1)


unittest.main()
