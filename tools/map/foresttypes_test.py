"""Rules of foresttypes.py on made-up land, without any download: python3 tools/map/foresttypes_test.py (needs woods-needs.txt)"""
import re, sys, tempfile, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import numpy as np, rasterio, shapely, shapefile
import foresttypes as types, woods
from foresttypes import KINDS, NUMBER

SIZE = 120
TRANSFORM = rasterio.Affine(woods.CELL, 0, 121, 0, -woods.CELL, 24)
NO = np.zeros((SIZE, SIZE), bool)
NOTHING = np.zeros((SIZE, SIZE), np.uint8)


def land(**boxes):
    """Cells of each kind: [rows from, to, columns from, to]"""
    cells = NOTHING.copy()
    for kind, (r0, r1, c0, c1) in boxes.items():
        cells[r0:r1, c0:c1] = NUMBER[kind]
    return cells


def count(cells, kind):
    return (cells == NUMBER[kind]).sum()


class Rules(unittest.TestCase):
    def test_the_names_are_those_of_the_reader(self):
        source = (Path(__file__).parents[2] / 'src/forestTypes.ts').read_text()
        names = re.findall(r'^\t(\w+): (\d+)', source[:source.index('} as const')], re.M)
        self.assertEqual({name: int(number) for name, number in names}, {kind: n for kind, n in NUMBER.items() if n})

    def test_an_edge_stays_where_it_is(self):
        found = types.find_types((land(bamboo=(0, SIZE, 0, 60), conifer=(0, SIZE, 60, SIZE)), NO), NOTHING, NO)
        self.assertEqual((count(found, 'bamboo'), count(found, 'conifer')), (60 * SIZE, 60 * SIZE))

    def test_crumbs_go_to_what_lies_around_them_and_a_grove_stays(self):
        cells = land(broadleaved=(0, SIZE, 0, SIZE))
        cells[20:23, 20:23], cells[60:80, 60:80] = NUMBER['bamboo'], NUMBER['bamboo']
        found = types.find_types((cells, NO), NOTHING, NO)
        self.assertEqual(found[21, 21], NUMBER['broadleaved'])
        self.assertAlmostEqual(count(found, 'bamboo'), 400, delta=30)

    def test_a_road_through_a_wood_has_its_type_and_far_from_any_nothing_is_said(self):
        cells = land(conifer=(0, 50, 0, SIZE))
        cells[20:23] = 0
        found = types.find_types((cells, NO), NOTHING, NO)
        self.assertEqual(found[21, 60], NUMBER['conifer'])
        self.assertEqual(found[50 + types.REACH + 2:].max(), 0)

    def test_planted_by_the_sea_is_a_wood_against_the_wind(self):
        cells, planted, sea = land(broadleaved=(0, SIZE, 0, SIZE)), NO.copy(), NO.copy()
        planted[:60], sea[:, :60] = True, True
        found = types.find_types((cells, planted), NOTHING, sea)
        self.assertEqual([KINDS[found[at]] for at in ((20, 20), (20, 100), (100, 20))], ['windbreak', 'broadleaved', 'broadleaved'])

    def test_the_map_wins_but_not_over_a_better_word_of_the_survey(self):
        survey = land(bamboo=(0, 40, 0, SIZE), conifer=(40, 80, 0, SIZE), plantedConifer=(80, SIZE, 0, SIZE))
        found = types.find_types((survey, NO), land(broadleaved=(0, SIZE, 0, 60)), NO)
        self.assertEqual([KINDS[found[row, 30]] for row in (20, 60, 100)], ['bamboo', 'broadleaved', 'broadleaved'])
        found = types.find_types((survey, NO), land(conifer=(0, SIZE, 0, 60)), NO)
        self.assertEqual([KINDS[found[row, 30]] for row in (20, 60, 100)], ['conifer', 'conifer', 'plantedConifer'])

    def test_what_the_map_says(self):
        for kind, tags in (('broadleaved', {'natural': 'wood', 'leaf_type': 'broadleaved'}), ('conifer', {'natural': 'wood', 'leaf_type': 'needleleaved'}),
                           ('plantedConifer', {'landuse': 'forest', 'leaf_type': 'needleleaved'}), ('mixed', {'natural': 'wood', 'leaf_type': 'mixed'}),
                           ('conifer', {'natural': 'wood', 'genus': 'Pinus'}), ('bamboo', {'natural': 'wood', 'species:zh': '孟宗竹', 'leaf_type': 'broadleaved'}),
                           ('windbreak', {'natural': 'wood', 'species': 'Casuarina equisetifolia'}), ('mangrove', {'natural': 'wetland', 'wetland': 'mangrove'}), ('', {'natural': 'wood'})):
            self.assertEqual(types.get_kind(tags), kind, tags)

    def test_the_shapes_cover_all_of_it_and_their_edges_are_no_staircase(self):
        cells = NOTHING.copy()
        for row in range(SIZE):
            cells[row, :row], cells[row, row:] = NUMBER['bamboo'], NUMBER['conifer']
        shapes, numbers = types.outline(cells, TRANSFORM)
        self.assertEqual(sorted(KINDS[n] for n in numbers), ['bamboo', 'conifer'])
        self.assertLess(shapely.get_num_coordinates(shapes).sum(), 100)            # of 480 steps
        edge = [(x, y) for x, y in shapely.get_coordinates(shapes) / woods.CELL - np.array([121, 24]) / woods.CELL if 2 < x < SIZE - 2 and 2 < -y < SIZE - 2]
        self.assertLess(max(abs(x + y) for x, y in edge), 1.5)
        whole = shapely.box(121, 24 - SIZE * woods.CELL, 121 + SIZE * woods.CELL, 24)
        self.assertAlmostEqual(shapely.area(shapely.union_all(shapes)) / shapely.area(whole), 1, delta=0.001)
        self.assertLess(shapely.area(shapely.intersection(*shapes)) / shapely.area(whole), 1e-6)

    def test_from_the_survey_to_the_file_planetiler_reads(self):
        border = shapely.box(121.0, 24.0, 121.1, 24.1)
        survey = np.array([shapely.box(121.0, 24.0, 121.05, 24.1), shapely.box(121.05, 24.0, 121.1, 24.1)], dtype=object), np.array([NUMBER['bamboo'], NUMBER['broadleaved']], np.uint8), np.array([False, True])
        pine = shapely.box(121.01, 24.01, 121.02, 24.02)
        coast = np.array([shapely.LineString([(121.1, 23.9), (121.1, 24.2)])], dtype=object)
        pieces, _ = types.make(survey, (np.array([pine], dtype=object), [{'natural': 'wood', 'genus': 'Pinus'}]), coast, border)

        def at(lon, lat):
            return [KINDS[number] for shape, number in pieces if shapely.contains_xy(shape, lon, lat)]
        self.assertEqual([at(*place) for place in ((121.03, 24.05), (121.015, 24.015), (121.06, 24.05), (121.097, 24.05))], [['bamboo'], ['conifer'], ['broadleaved'], ['windbreak']])
        with tempfile.TemporaryDirectory() as folder:
            Path(folder, 'some.prj').write_text('PROJCS["x"]')
            types.write(pieces + pieces, f'{folder}/some.prj', f'{folder}/out.shp')      # what an earlier cut left is replaced
            types.write(pieces, f'{folder}/some.prj', f'{folder}/out.shp')
            reader = shapefile.Reader(f'{folder}/out.shp')
            self.assertEqual(({record['kind'] for record in reader.records()}, len(reader)), ({'bamboo', 'conifer', 'broadleaved', 'windbreak'}, len(pieces)))

    def test_every_type_of_the_survey_has_a_kind(self):
        self.assertTrue(all(kind in KINDS for pair in types.TYPES.values() for kind in pair))


unittest.main()
