'use strict';

const PAGE_SIZE = 100;
const labels = {
  all: 'Усе', residence: 'Пражывалі',
  birth: 'Нарадзіліся', marriage: 'Узялі шлюб', death: 'Памерлі', burial: 'Пахаваныя',
};
const descriptions = {
  all: 'Асобы з запісанай сувяззю з гэтым месцам. Кожная асоба паказана адзін раз.',
  residence: 'Асобы, якія пражывалі ў гэтым месцы.',
  birth: 'Паводле месца падзеі нараджэння; бацькі і сведкі не ўключаны.',
  marriage: 'Паводле месца заключэння шлюбу; сведкі не ўключаны.',
  death: 'Паводле месца падзеі смерці.',
  burial: 'Паводле месца падзеі пахавання.',
};
const collator = new Intl.Collator(['be', 'ru'], { sensitivity: 'base', numeric: true });
const el = id => document.getElementById(id);
const normalize = value => String(value).toLocaleLowerCase().replace(/\s+/g, ' ').trim();
let data;
let people;
let catalogEntries;
let hierarchyRoots;
let hierarchyNodes;
let placeMap;
let mapAttempted = false;
let mapPoints;
let selectedId;
let selectedKind = 'all';
let groups;
let filteredPeople = [];
let renderedCount = 0;

function textElement(tag, text, className = '') {
  const element = document.createElement(tag);
  element.textContent = text;
  element.className = className;
  return element;
}

function placeLink(id, label) {
  const link = textElement('a', label || data.places[id].name);
  link.href = `#${id}`;
  return link;
}

function renderHierarchy(container, nodes, expanded = false) {
  container.replaceChildren();
  const fragment = document.createDocumentFragment();
  nodes.forEach(node => {
    const item = document.createElement('li');
    const link = placeLink(node.id);
    if (node.children.length) {
      const branch = document.createElement('details');
      branch.open = expanded;
      const summary = document.createElement('summary');
      summary.appendChild(link);
      summary.appendChild(textElement('span', ` (${node.children.length})`, 'branch-count'));
      const children = document.createElement('ul');
      children.className = 'hierarchy-list';
      renderHierarchy(children, node.children, expanded);
      branch.appendChild(summary);
      branch.appendChild(children);
      item.appendChild(branch);
    } else item.appendChild(link);
    fragment.appendChild(item);
  });
  container.appendChild(fragment);
}

function renderCatalog() {
  const query = normalize(el('place-search').value);
  const roots = query ? PlaceData.hierarchy(data.places, query) : hierarchyRoots;
  const count = query ? catalogEntries.filter(entry => entry.search.includes(query)).length : roots.length;
  el('place-count').textContent = query ? `Знойдзена месцаў: ${count}` : `Верхні ўзровень: ${count}`;
  renderHierarchy(el('place-list'), roots, Boolean(query));
}

function updateMap(place) {
  el('map-section').hidden = false;
  const mappedCount = mapPoints.length;
  el('map-status').textContent = mappedCount
    ? `Месцаў з каардынатамі: ${mappedCount} з ${catalogEntries.length}. Націсніце на месца на карце, каб адкрыць яго.`
    : 'Каардынаты месцаў пакуль не пазначаны. Пасля іх дадання месцы з’явяцца на гэтай карце.';
  if (place && !mapPoints.some(point => point.id === selectedId)) {
    el('map-status').textContent += ` Для месца «${place.name}» каардынаты не пазначаны.`;
  }
  if (!mapAttempted) {
    mapAttempted = true;
    try {
      placeMap = PlaceMap.create({
        L: globalThis.L, document, container: el('places-map'), points: mapPoints,
        onSelect: id => { location.hash = `#${id}`; },
        onTileError: () => { el('map-error').hidden = false; },
      });
      el('map-show-all').addEventListener('click', () => placeMap.showAll());
    } catch (error) {
      el('map-error').hidden = false;
      el('map-show-all').disabled = true;
    }
  }
  if (placeMap) placeMap.select(place ? selectedId : null);
}

function appendPeople() {
  const fragment = document.createDocumentFragment();
  filteredPeople.slice(renderedCount, renderedCount + PAGE_SIZE).forEach(person => {
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.href = `index.html#${person.urlId}`;
    const body = textElement('span', person.name);
    const dates = [person.birth ? `Нар.: ${person.birth}` : '', person.death ? `Пам.: ${person.death}` : ''].filter(Boolean).join(' · ');
    if (dates) body.appendChild(textElement('small', dates));
    link.appendChild(body);
    link.appendChild(textElement('span', `${person.displayId} →`, 'person-id'));
    item.appendChild(link);
    fragment.appendChild(item);
  });
  el('person-list').appendChild(fragment);
  renderedCount = Math.min(renderedCount + PAGE_SIZE, filteredPeople.length);
  el('show-more').hidden = renderedCount >= filteredPeople.length;
}

function renderPeople() {
  const query = normalize(el('person-search').value);
  filteredPeople = [...groups[selectedKind]].map(id => people.get(id))
    .filter(person => person && person.search.includes(query))
    .sort((a, b) => collator.compare(a.name, b.name) || a.id - b.id);
  el('person-count').textContent = filteredPeople.length
    ? `Асоб: ${filteredPeople.length.toLocaleString('be-BY')}`
    : query ? 'Нічога не знойдзена.' : 'У базе няма запісаў для гэтага віду сувязі.';
  el('kind-description').textContent = descriptions[selectedKind];
  el('person-list').replaceChildren();
  renderedCount = 0;
  appendPeople();
}

function renderGroups() {
  groups = PlaceData.peopleByKind(data, selectedId, el('include-children').checked);
  el('kind-filters').replaceChildren();
  Object.entries(labels).forEach(([kind, label]) => {
    const button = textElement('button', `${label} (${groups[kind].size})`);
    button.type = 'button';
    button.dataset.kind = kind;
    button.setAttribute('aria-pressed', String(kind === selectedKind));
    button.addEventListener('click', () => {
      selectedKind = kind;
      el('kind-filters').querySelectorAll('button').forEach(control => {
        control.setAttribute('aria-pressed', String(control.dataset.kind === kind));
      });
      renderPeople();
    });
    el('kind-filters').appendChild(button);
  });
  renderPeople();
}

function renderRoute(focusTitle = false) {
  selectedId = location.hash.slice(1);
  const place = Object.hasOwn(data.places, selectedId) ? data.places[selectedId] : null;
  el('catalog').hidden = Boolean(place);
  el('place-detail').hidden = !place;
  el('related-people').hidden = !place;
  el('status').hidden = !selectedId || Boolean(place);
  updateMap(place);
  if (!place) {
    document.title = 'Месцы — Вяляцічы і воласць';
    if (selectedId) el('status').textContent = 'Месца не знойдзена. Выберыце яго са спіса.';
    renderCatalog();
    return;
  }
  document.title = `${place.name} — Месцы`;
  el('place-title').textContent = place.name;
  const breadcrumbs = el('breadcrumbs');
  const allLink = textElement('a', 'Усе месцы');
  allLink.href = '#';
  breadcrumbs.replaceChildren(allLink);
  PlaceData.ancestors(data.places, selectedId).forEach(ancestor => {
    const separator = textElement('span', '›');
    separator.setAttribute('aria-hidden', 'true');
    breadcrumbs.appendChild(separator);
    const link = placeLink(ancestor.id);
    if (ancestor.id === selectedId) link.setAttribute('aria-current', 'page');
    breadcrumbs.appendChild(link);
  });
  const children = hierarchyNodes.get(selectedId)?.children || [];
  el('children-section').hidden = !children.length;
  renderHierarchy(el('child-places'), children);
  el('person-search').value = '';
  renderGroups();
  if (focusTitle) el('place-title').focus();
}

async function initPlaces() {
  try {
    const [details, si, births, deaths, numbers] = await Promise.all(
      ['place-details', 'si', 'births', 'deaths', 'nums'].map(async name => {
        const response = await fetch(`data/${name}.json`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
      })
    );
    data = details;
    const records = PeopleList.createRows(si, births, deaths, {}, numbers);
    // Keep associations to unnamed people navigable too.
    const knownIds = new Set(records.map(person => person.id));
    Object.values(data.members).forEach(memberGroups => Object.values(memberGroups).forEach(ids => ids.forEach(id => {
      if (knownIds.has(id)) return;
      knownIds.add(id);
      records.push({ id, urlId: numbers[id] != null ? String(numbers[id]) : `~${id}`,
        displayId: numbers[id] != null ? `#${numbers[id]}` : `~${id}`,
        birth: PeopleList.formatDate(births[id]), death: PeopleList.formatDate(deaths[id]) });
    })));
    people = new Map(records.map(person => {
      const name = [person.surname, person.given, person.patronymic].filter(Boolean).join(' ') || `Асоба ${person.displayId}`;
      return [person.id, { ...person, name, search: normalize(`${name} ${person.displayId} ~${person.id}`) }];
    }));
    catalogEntries = Object.entries(data.places).map(([id, place]) => {
      const path = PlaceData.ancestors(data.places, id).slice(0, -1).map(ancestor => ancestor.name).join(' › ');
      return { id, name: place.name, path, search: normalize(`${place.name} ${path}`) };
    }).sort((a, b) => collator.compare(a.name, b.name) || Number(a.id) - Number(b.id));
    hierarchyRoots = PlaceData.hierarchy(data.places);
    hierarchyNodes = new Map();
    const pending = [...hierarchyRoots];
    while (pending.length) {
      const node = pending.pop();
      hierarchyNodes.set(node.id, node);
      pending.push(...node.children);
    }
    mapPoints = PlaceData.mappedPlaces(data.places);
    const personId = new URLSearchParams(location.search).get('person');
    if (personId && !location.hash) {
      const placeId = Object.hasOwn(data.personPlaces, personId) ? data.personPlaces[personId] : null;
      if (placeId != null) history.replaceState(null, '', `places.html#${placeId}`);
      else history.replaceState(null, '', 'places.html#unknown');
    }
    renderRoute();
    window.addEventListener('hashchange', () => renderRoute(true));
    el('place-search').addEventListener('input', renderCatalog);
    el('person-search').addEventListener('input', renderPeople);
    el('include-children').addEventListener('change', renderGroups);
    el('show-more').addEventListener('click', appendPeople);
  } catch (error) {
    el('status').hidden = false;
    el('status').textContent = 'Не ўдалося загрузіць месцы. Абнавіце старонку, каб паспрабаваць яшчэ раз.';
    el('catalog').hidden = true;
    el('place-detail').hidden = true;
    el('related-people').hidden = true;
    el('map-section').hidden = true;
  }
}

initPlaces();
