(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PlaceData = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
  'use strict';

  const kinds = ['residence', 'birth', 'marriage', 'death', 'burial'];

  function ancestors(places, id) {
    const result = [];
    const seen = new Set();
    while (Object.hasOwn(places, id) && !seen.has(String(id))) {
      seen.add(String(id));
      result.unshift({ id: String(id), ...places[id] });
      id = places[id].parentId;
    }
    return result;
  }

  function scopeIds(places, id, includeChildren) {
    const ids = new Set();
    const pending = [String(id)];
    const children = new Map();
    if (includeChildren) Object.entries(places).forEach(([childId, place]) => {
      const parent = String(place.parentId);
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(childId);
    });
    while (pending.length) {
      const next = pending.pop();
      if (!Object.hasOwn(places, next) || ids.has(next)) continue;
      ids.add(next);
      if (includeChildren) pending.push(...(children.get(next) || []));
    }
    return ids;
  }

  function peopleByKind(data, id, includeChildren) {
    const groups = Object.fromEntries(['all', ...kinds].map(kind => [kind, new Set()]));
    scopeIds(data.places, id, includeChildren).forEach(placeId => {
      kinds.forEach(kind => {
        (data.members[placeId]?.[kind] || []).forEach(personId => {
          groups[kind].add(personId);
          groups.all.add(personId);
        });
      });
    });
    return groups;
  }

  function hierarchy(places, query = '') {
    const normalize = value => String(value).toLocaleLowerCase().replace(/\s+/g, ' ').trim();
    const needle = normalize(query);
    const visible = new Set();
    Object.keys(places).forEach(id => {
      const path = ancestors(places, id);
      if (!needle || normalize(path.map(place => place.name).join(' ')).includes(needle)) {
        path.forEach(place => visible.add(place.id));
      }
    });
    const nodes = new Map([...visible].map(id => [id, { id, ...places[id], children: [] }]));
    const roots = [];
    nodes.forEach(node => {
      const parent = nodes.get(String(node.parentId));
      // Broken or cyclic links must not make a branch disappear or recurse forever.
      const cycle = parent && ancestors(places, parent.id).some(place => place.id === node.id);
      if (parent && !cycle) parent.children.push(node);
      else roots.push(node);
    });
    const collator = new Intl.Collator(['be', 'ru'], { sensitivity: 'base', numeric: true });
    function sort(branch) {
      branch.sort((a, b) => collator.compare(a.name, b.name) || Number(a.id) - Number(b.id));
      branch.forEach(node => sort(node.children));
    }
    sort(roots);
    return roots;
  }

  function mappedPlaces(places) {
    return Object.entries(places).filter(([, place]) => {
      const point = place.coordinates;
      return Array.isArray(point) && point.length === 2 && point.every(Number.isFinite) &&
        Math.abs(point[0]) <= 90 && Math.abs(point[1]) <= 180;
    }).map(([id, place]) => ({ id, ...place }));
  }

  return { kinds, ancestors, scopeIds, peopleByKind, hierarchy, mappedPlaces };
});
