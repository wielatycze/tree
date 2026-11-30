"""Place hierarchy and person associations, preserving database place IDs."""

import math


def build_place_details(conn):
    # Field 93 is the name; 94 is the short form. Do not mix in notes or URLs.
    names = dict(conn.execute('''
        SELECT rec_id, vstr FROM ValuesStr
        WHERE rec_table=14 AND f_id=93 ORDER BY lang_id DESC
    '''))
    catalog = {
        place_id: {'name': names.get(place_id) or f'#{place_id}', 'parentId': parent_id}
        for place_id, parent_id in conn.execute('SELECT id, parent_id FROM Places ORDER BY id')
    }
    # Agelong Tree fields 97/98 (locale 623/624) are latitude/longitude.
    # fcoord is the numeric value; coord is its display representation.
    coordinates = {}
    for place_id, field_id, value in conn.execute('''
        SELECT rec_id, f_id, fcoord FROM ValuesCoords
        WHERE rec_table=14 AND f_id IN (97,98)
    '''):
        limit = 90 if field_id == 97 else 180
        if isinstance(value, (int, float)) and math.isfinite(value) and abs(value) <= limit:
            coordinates.setdefault(place_id, {})[field_id] = value
    for place_id, pair in coordinates.items():
        if place_id in catalog and 97 in pair and 98 in pair:
            catalog[place_id]['coordinates'] = [pair[97], pair[98]]
    person_places = {}
    members = {place_id: {} for place_id in catalog}

    def add(place_id, kind, person_id):
        if place_id in members:
            members[place_id].setdefault(kind, set()).add(person_id)

    # Field 63 is the person's place of residence. Merge it with RESI events;
    # the sets below keep each person counted once per place and category.
    for person_id, place_id in conn.execute('''
        SELECT rec_id, vlink_id FROM ValuesLinks
        WHERE rec_table=13 AND f_id=63 AND vlink_table=14
    '''):
        if place_id in catalog:
            person_places[person_id] = place_id
            add(place_id, 'residence', person_id)

    event_kinds = {
        'BIRT': 'birth', 'DEAT': 'death', 'MARR': 'marriage',
        'RESI': 'residence', 'BURI': 'burial',
    }
    # Only the event's subjects belong in these lists: parents at a birth and
    # witnesses at a wedding must not be counted as born/married there.
    for place_id, person_id, gedname in conn.execute('''
        SELECT vl.vlink_id, ed.p_id, et.gedname
        FROM ValuesLinks vl
        JOIN Events e ON e.id=vl.rec_id AND e.db_id=vl.rec_db_id
        JOIN EventTypes et ON et.id=e.et_id AND et.db_id=e.et_db_id
        JOIN EventDetails ed ON ed.e_id=e.id AND ed.e_db_id=e.db_id
        JOIN EventRoles er ON er.id=ed.er_id AND er.db_id=ed.er_db_id
        WHERE vl.rec_table=7 AND vl.f_id=28 AND vl.vlink_table=14
          AND er.ismain=1
    '''):
        kind = event_kinds.get(gedname)
        if kind:
            add(place_id, kind, person_id)

    return {
        'places': catalog,
        'personPlaces': person_places,
        'members': {
            place_id: {kind: sorted(ids) for kind, ids in groups.items()}
            for place_id, groups in members.items()
        },
    }
