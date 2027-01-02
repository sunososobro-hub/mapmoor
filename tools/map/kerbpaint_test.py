"""Rules of kerbpaint.py on made-up lines, without any download: python3 tools/map/kerbpaint_test.py (needs woods-needs.txt)"""
import re, sys, tempfile, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import numpy as np, shapefile, shapely
import kerbpaint as paint
from kerbpaint import RED, YELLOW


def tidy(*lines):
    found = paint.tidy(np.array([shapely.LineString(points) for _, points in lines], dtype=object), np.array([kind for kind, _ in lines], dtype=object))
    return sorted((kind, round(shapely.length(line), 1), len(shapely.get_coordinates(line))) for line, kind in found)


class Rules(unittest.TestCase):
    def test_the_types_are_those_of_the_reader_and_the_profile(self):
        root = Path(__file__).parents[2]
        reader, profile = (root / 'src/kerbPaint.ts').read_text(), (root / 'tools/map/profile.py').read_text()
        self.assertEqual(set(re.findall(r"(\w+): '", re.search(r'const Lines: .*', reader)[0])), {RED, YELLOW})
        area, = re.findall(r"const Area = '(\w+)'", reader)
        self.assertIn(f': "{area}"', profile)
        self.assertTrue(all(set(source.codes.values()) <= {RED, YELLOW} for source in paint.SOURCES))

    def test_what_is_drawn_twice_is_there_once(self):
        self.assertEqual(tidy((RED, [(0, 0), (20, 0)]), (RED, [(0, 0), (20, 0)]), (RED, [(5, 0.2), (15, 0.2)])), [(RED, 20, 2)])
        # Only the part that lies on the other goes
        self.assertEqual(tidy((RED, [(0, 0), (20, 0)]), (RED, [(10, 0), (28, 0)])), [(RED, 28, 2)])

    def test_the_two_sides_of_an_alley_stay_two(self):
        self.assertEqual(tidy((RED, [(0, 0), (20, 0)]), (RED, [(0, 1.5), (20, 1.5)])), [(RED, 20, 2)] * 2)

    def test_pieces_that_go_on_are_one_line(self):
        self.assertEqual(tidy((RED, [(0, 0), (10, 0)]), (RED, [(20, 10), (20, 0)]), (RED, [(20, 0), (10.3, 0)])), [(RED, 30, 3)])
        self.assertEqual(tidy((RED, [(0, 0), (10, 0)]), (YELLOW, [(10, 0), (20, 0)])), [(RED, 10, 2), (YELLOW, 10, 2)], 'not of two kinds')
        self.assertEqual(len(tidy((RED, [(0, 0), (10, 0)]), (RED, [(11, 0), (20, 0)]))), 2, 'a gap is a gap')

    def test_where_three_meet_none_is_bent(self):
        self.assertEqual(tidy((RED, [(0, 0), (10, 0)]), (RED, [(10, 0), (10, 10)]), (RED, [(10, 0), (20, 5)])), sorted([(RED, 10, 2), (RED, 10, 2), (RED, 11.2, 2)]))

    def test_only_shapes_and_the_type_come_out_of_the_file(self):
        """A file with people in it, as the one of Taipei"""
        with tempfile.TemporaryDirectory() as folder:
            with shapefile.Writer(f'{folder}/in.shp', shapeType=shapefile.POLYLINE) as file:
                file.field('patype', 'C', 2)
                file.field('parren', 'C', 20)
                for code, x in (('01', 0), ('02', 10), ('11', 20), ('', 30)):
                    file.line([[(300000 + x, 2770000), (300008 + x, 2770000)]])
                    file.record(code, 'Somebody')
            (Path(folder) / 'in.prj').write_text('PROJCS["TWD97",GEOGCS["TWD97",DATUM["TWD97",SPHEROID["GRS_1980",6378137,298.257222101]],PRIMEM["Greenwich",0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],'
                'PARAMETER["False_Easting",250000],PARAMETER["False_Northing",0],PARAMETER["Central_Meridian",121],PARAMETER["Scale_Factor",0.9999],PARAMETER["Latitude_Of_Origin",0],UNIT["Meter",1]]')
            (Path(folder) / 'any.prj').write_text('x')
            crs, lines, kinds, others = paint.read_lines(f'{folder}/in.shp', paint.SOURCES[0])
            self.assertEqual((list(kinds), others), ([RED, YELLOW], {'': 1, '11': 1}))
            area = shapely.box(121.4, 24.9, 121.6, 25.1)
            for _ in range(2):          # a second cut in the same folder writes it anew
                paint.write([(shapely.LineString([(121.5, 25), (121.5, 25.001)]), RED)], [(area, 'try')], f'{folder}/any.prj', f'{folder}/lines.shp', f'{folder}/areas.shp')
            with shapefile.Reader(f'{folder}/lines.shp') as file:
                self.assertEqual(([field[0] for field in file.fields[1:]], len(file), file.record(0)[0]), (['kind'], 1, RED))
                (x, y), _ = file.shape(0).points
                self.assertAlmostEqual(x, 121.5 * 20037508.342789244 / 180, 3)
                self.assertTrue(2875000 < y < 2876000)
            with shapefile.Reader(f'{folder}/areas.shp') as file:
                self.assertEqual(len(file), 1)


if __name__ == '__main__':
    unittest.main()
