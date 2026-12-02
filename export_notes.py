"""Export person comments, using the full text rather than its short preview."""


def build_person_notes(conn):
    notes = {}
    # Field 89 is the person Comment field (locale key 38).
    # vstr is limited to 150 characters; vblob contains the full UTF-8 text.
    for person_id, preview, full_text in conn.execute('''
        SELECT rec_id, vstr, vblob FROM ValuesStr
        WHERE rec_table=13 AND f_id=89 ORDER BY lang_id DESC
    '''):
        text = full_text if full_text else (preview or '')
        if isinstance(text, bytes):
            text = text.decode('utf-8-sig')
        if text.strip():
            notes[person_id] = text
    return notes
