import sqlite3
import unittest

from export_places import build_place_details


class PlaceExportTest(unittest.TestCase):
    def setUp(self):
        self.conn = sqlite3.connect(':memory:')
        self.addCleanup(self.conn.close)
        self.conn.executescript('''
            CREATE TABLE Places (id INTEGER, parent_id INTEGER);
            CREATE TABLE ValuesCoords (rec_id INTEGER, rec_table INTEGER, f_id INTEGER, fcoord FLOAT);
            CREATE TABLE ValuesStr (rec_id INTEGER, rec_table INTEGER, f_id INTEGER, lang_id INTEGER, vstr TEXT);
            CREATE TABLE ValuesLinks (rec_id INTEGER, rec_db_id INTEGER, rec_table INTEGER, f_id INTEGER, vlink_id INTEGER, vlink_table INTEGER);
            CREATE TABLE Events (id INTEGER, db_id INTEGER, et_id INTEGER, et_db_id INTEGER);
            CREATE TABLE EventTypes (id INTEGER, db_id INTEGER, gedname TEXT);
            CREATE TABLE EventDetails (e_id INTEGER, e_db_id INTEGER, p_id INTEGER, er_id INTEGER, er_db_id INTEGER);
            CREATE TABLE EventRoles (id INTEGER, db_id INTEGER, ismain INTEGER);
            INSERT INTO Places VALUES (1,NULL),(2,1),(3,NULL),(4,NULL);
            INSERT INTO ValuesStr VALUES (1,14,93,2,'Region'),(2,14,93,2,'Village'),(3,14,93,2,'Village'),(2,14,94,2,'Short'),(2,14,104,2,'A note');
            INSERT INTO ValuesLinks VALUES (10,0,13,63,2,14),(11,0,13,63,3,14),(12,0,13,63,999,14);
            INSERT INTO EventTypes VALUES (1,-1,'BIRT'),(2,-1,'DEAT'),(3,-1,'MARR'),(5,-1,'RESI'),(34,-1,'BURI');
            INSERT INTO EventRoles VALUES (1,-1,1),(2,-1,0),(3,-1,1),(4,-1,0);
            INSERT INTO Events VALUES (100,0,1,-1),(101,0,3,-1),(102,0,5,-1),(103,0,2,-1),(104,0,34,-1);
            INSERT INTO ValuesLinks VALUES (100,0,7,28,2,14),(101,0,7,28,2,14),(102,0,7,28,3,14),(103,0,7,28,2,14),(104,0,7,28,2,14);
            INSERT INTO EventDetails VALUES (100,0,10,1,-1),(100,0,11,2,-1),(100,0,10,1,-1),
                (101,0,10,3,-1),(101,0,12,3,-1),(101,0,13,4,-1),
                (102,0,10,1,-1),(103,0,10,1,-1),(104,0,10,1,-1);
        ''')

    def test_names_and_distinct_ids(self):
        data = build_place_details(self.conn)
        self.assertEqual(data['places'][2], {'name': 'Village', 'parentId': 1})
        self.assertEqual(data['personPlaces'], {10: 2, 11: 3})
        self.assertEqual(data['places'][4]['name'], '#4')

    def test_births_exclude_parents_and_duplicates(self):
        data = build_place_details(self.conn)
        self.assertEqual(data['members'][2]['birth'], [10])
        self.assertNotIn('birth', data['members'][3])

    def test_marriages_include_both_spouses_but_not_witnesses(self):
        self.assertEqual(build_place_details(self.conn)['members'][2]['marriage'], [10, 12])

    def test_residence_combines_person_field_and_events_without_duplicates(self):
        self.conn.executescript('''
            INSERT INTO Events VALUES (105,0,5,-1);
            INSERT INTO ValuesLinks VALUES (105,0,7,28,2,14);
            INSERT INTO EventDetails VALUES (105,0,10,1,-1);
        ''')
        data = build_place_details(self.conn)
        self.assertEqual(data['members'][2]['residence'], [10])
        self.assertEqual(data['members'][3]['residence'], [10, 11])
        self.assertTrue(all('recorded' not in groups for groups in data['members'].values()))
        self.assertEqual(data['members'][2]['death'], [10])
        self.assertEqual(data['members'][2]['burial'], [10])

    def test_exports_complete_coordinate_pairs_in_latitude_longitude_order(self):
        self.conn.executescript('''
            INSERT INTO ValuesCoords VALUES (2,14,97,54.1),(2,14,98,28.9),
                (3,14,97,0),(3,14,98,-71.5);
        ''')
        places = build_place_details(self.conn)['places']
        self.assertEqual(places[2]['coordinates'], [54.1, 28.9])
        self.assertEqual(places[3]['coordinates'], [0, -71.5])
        self.assertNotIn('coordinates', places[1])

    def test_does_not_invent_coordinates_for_incomplete_or_invalid_pairs(self):
        self.conn.executescript('''
            INSERT INTO ValuesCoords VALUES (1,14,97,54),(1,14,98,29),
                (2,14,97,54),(3,14,97,91),(3,14,98,29),
                (4,14,97,50),(4,14,98,181),
                (2,13,98,29),(2,14,99,29);
        ''')
        places = build_place_details(self.conn)['places']
        self.assertIn('coordinates', places[1])
        for place_id in (2, 3, 4):
            self.assertNotIn('coordinates', places[place_id])


if __name__ == '__main__':
    unittest.main()
