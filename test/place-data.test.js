const assert = require('assert');
const PlaceData = require('../place-data');
const exported = require('../data/place-details.json');
const oldPlaces = require('../data/places.json');

describe('Place hierarchy and people', function() {
  const places = {
    1: { name: 'Region', parentId: null },
    2: { name: 'Village', parentId: 1 },
    3: { name: 'Village', parentId: null },
    4: { name: 'Street', parentId: 2 },
  };
  const data = { places, members: {
    1: { residence: [10] }, 2: { residence: [10, 11], birth: [11, 12] },
    3: { birth: [99] }, 4: { residence: [12], marriage: [13] },
  } };

  it('returns breadcrumbs from broadest to most specific place', function() {
    assert.deepStrictEqual(PlaceData.ancestors(places, 4).map(place => place.id), ['1', '2', '4']);
    assert.deepStrictEqual(PlaceData.ancestors(places, 999), []);
    assert.deepStrictEqual(PlaceData.ancestors(places, '__proto__'), []);
  });

  it('keeps same-name places distinct and aggregates descendants only on request', function() {
    assert.deepStrictEqual([...PlaceData.scopeIds(places, 2, false)], ['2']);
    assert.deepStrictEqual([...PlaceData.scopeIds(places, 2, true)], ['2', '4']);
    const groups = PlaceData.peopleByKind(data, 1, true);
    assert.deepStrictEqual([...groups.all].sort(), [10, 11, 12, 13]);
    assert.deepStrictEqual([...groups.birth], [11, 12]);
    assert.deepStrictEqual([...groups.residence], [10, 11, 12]);
    assert.deepStrictEqual([...PlaceData.peopleByKind(data, 1, false).all], [10]);
    assert.strictEqual(groups.death.size, 0);
  });

  it('terminates on cycles and broken parent links', function() {
    const broken = { 1: { name: 'A', parentId: 2 }, 2: { name: 'B', parentId: 1 }, 3: { name: 'C', parentId: 9 } };
    assert.strictEqual(PlaceData.ancestors(broken, 1).length, 2);
    assert.strictEqual(PlaceData.scopeIds(broken, 1, true).size, 2);
    assert.strictEqual(PlaceData.ancestors(broken, 3).length, 1);
  });

  it('shows only actual roots as peers and nests lower places under their parent', function() {
    const tree = PlaceData.hierarchy(places);
    assert.deepStrictEqual(tree.map(node => node.id), ['1', '3']);
    assert.strictEqual(tree[0].children[0].id, '2');
    assert.strictEqual(tree[0].children[0].children[0].id, '4');
  });

  it('preserves ancestor branches when searching instead of flattening matches', function() {
    const tree = PlaceData.hierarchy(places, 'Street');
    assert.deepStrictEqual(tree.map(node => node.id), ['1']);
    assert.strictEqual(tree[0].children[0].id, '2');
    assert.strictEqual(tree[0].children[0].children[0].id, '4');
    assert.strictEqual(PlaceData.hierarchy(places, 'absent').length, 0);
  });

  it('maps only complete numeric coordinates, including zero and negative values', function() {
    const points = PlaceData.mappedPlaces({
      1: { coordinates: [0, -29] }, 2: { coordinates: [54, 29] },
      3: {}, 4: { coordinates: [91, 29] }, 5: { coordinates: [54, null] },
      6: { coordinates: ['54', '29'] }, 7: { coordinates: [NaN, 0] },
    });
    assert.deepStrictEqual(points.map(point => point.id), ['1', '2']);
  });

  it('exports the actual hierarchy and preserves every existing person-place link', function() {
    for (const personId of Object.keys(oldPlaces)) {
      const placeId = exported.personPlaces[personId];
      assert.ok(exported.places[placeId]);
      assert.ok(exported.members[placeId].residence.includes(Number(personId)));
    }
    for (const [id, place] of Object.entries(exported.places)) {
      if (place.parentId != null) assert.ok(exported.places[place.parentId]);
      const path = PlaceData.ancestors(exported.places, id);
      assert.strictEqual(path[0].parentId, null, 'exported hierarchy must be acyclic');
    }
    for (const memberGroups of Object.values(exported.members)) {
      for (const ids of Object.values(memberGroups)) assert.strictEqual(new Set(ids).size, ids.length);
    }
  });
});
