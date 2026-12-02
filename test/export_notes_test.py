import sqlite3
import unittest

from export_notes import build_person_notes


class PersonNotesExportTest(unittest.TestCase):
    def setUp(self):
        self.conn = sqlite3.connect(':memory:')
        self.addCleanup(self.conn.close)
        self.conn.execute('''CREATE TABLE ValuesStr (
            rec_id INTEGER, rec_table INTEGER, f_id INTEGER, lang_id INTEGER,
            vstr TEXT, vblob BLOB
        )''')

    def test_preserves_full_unicode_text_and_line_breaks(self):
        note = 'Нататкі пра асобу. ' * 25 + '\r\nДругі радок\n\nАпошні радок.'
        self.conn.execute('INSERT INTO ValuesStr VALUES (7,13,89,2,?,?)',
                          (note[:150], note.encode('utf-8')))
        self.assertEqual(build_person_notes(self.conn), {7: note})

    def test_uses_preview_when_full_text_is_missing(self):
        self.conn.execute("INSERT INTO ValuesStr VALUES (7,13,89,2,'Note',NULL)")
        self.assertEqual(build_person_notes(self.conn), {7: 'Note'})

    def test_accepts_text_values_and_omits_blank_comments(self):
        self.conn.executescript('''
            INSERT INTO ValuesStr VALUES (7,13,89,2,'Short','Full note');
            INSERT INTO ValuesStr VALUES (8,13,89,2,NULL,NULL);
            INSERT INTO ValuesStr VALUES (9,13,89,2,'   ',NULL);
        ''')
        self.assertEqual(build_person_notes(self.conn), {7: 'Full note'})

    def test_does_not_export_other_records_or_fields(self):
        self.conn.executescript('''
            INSERT INTO ValuesStr VALUES (7,7,89,2,'Event',NULL);
            INSERT INTO ValuesStr VALUES (7,13,66,2,'Given name',NULL);
        ''')
        self.assertEqual(build_person_notes(self.conn), {})


if __name__ == '__main__':
    unittest.main()
