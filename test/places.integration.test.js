const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const PlaceData = require('../place-data');
const PeopleList = require('../people-list');

class Element {
  constructor(tag = 'div') {
    this.tag = tag;
    this.children = [];
    this.dataset = {};
    this.attributes = {};
    this.listeners = {};
    this.value = '';
    this.checked = true;
    this.hidden = false;
    this.textContent = '';
  }
  appendChild(child) {
    if (child.tag === 'fragment') this.children.push(...child.children);
    else this.children.push(child);
    return child;
  }
  replaceChildren(...children) { this.children = children; this.textContent = ''; }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(type, handler) { this.listeners[type] = handler; }
  querySelectorAll(tag) { return this.children.filter(child => child.tag === tag); }
  focus() { this.focused = true; }
}

async function pageFixture({ hash = '#6', search = '', failFetch = false } = {}) {
  const elements = new Map();
  const get = id => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  };
  const location = { hash, search };
  const listeners = {};
  const mapCalls = [];
  const mapSelections = [];
  const PlaceMap = { create(options) {
    mapCalls.push(options);
    return { select(id) { mapSelections.push(id); }, showAll() {} };
  } };
  const context = {
    PlaceData, PlaceMap, PeopleList, URLSearchParams, location,
    document: {
      getElementById: get,
      createElement: tag => new Element(tag),
      createDocumentFragment: () => new Element('fragment'),
    },
    history: { replaceState: (state, unused, url) => {
      const parsed = new URL(url, 'http://localhost/');
      location.hash = parsed.hash;
      location.search = parsed.search;
    } },
    window: { addEventListener: (type, handler) => { listeners[type] = handler; } },
    fetch: async url => ({ ok: !failFetch, status: 500, json: async () => JSON.parse(fs.readFileSync(url, 'utf8')) }),
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync('places.js', 'utf8').replace('initPlaces();', 'globalThis.ready = initPlaces();'), context);
  await context.ready;
  return { get, location, context, mapCalls, mapSelections, navigate(id) { location.hash = `#${id}`; listeners.hashchange(); } };
}

describe('Place page with exported data', function() {
  it('resolves a person link to a canonical place and renders the real hierarchy', async function() {
    const page = await pageFixture({ hash: '', search: '?person=1' });
    assert.strictEqual(page.location.hash, '#6');
    assert.strictEqual(page.location.search, '');
    assert.strictEqual(page.get('place-title').textContent, 'Велятичи');
    assert.strictEqual(page.get('catalog').hidden, true);
    assert.strictEqual(page.get('place-detail').hidden, false);
    const links = page.get('breadcrumbs').children.filter(child => child.tag === 'a');
    assert.deepStrictEqual(links.map(link => link.href), ['#', '#4', '#5', '#6']);
    assert.strictEqual(links.at(-1).attributes['aria-current'], 'page');
    assert.strictEqual(page.get('map-section').hidden, false);
    assert.strictEqual(page.mapCalls.length, 1);
    assert.strictEqual(page.get('person-list').children.length, 100);
    assert.strictEqual(page.get('show-more').hidden, false);
    page.get('show-more').listeners.click();
    assert.strictEqual(page.get('person-list').children.length, 200);
  });

  it('filters people by event type and name, including explicit empty results', async function() {
    const page = await pageFixture();
    const controls = page.get('kind-filters').children;
    const birthButton = controls.find(button => button.dataset.kind === 'birth');
    birthButton.listeners.click();
    assert.strictEqual(birthButton.attributes['aria-pressed'], 'true');
    assert.strictEqual(controls[0].attributes['aria-pressed'], 'false');
    const count = require('../data/place-details.json').members[6].birth.length;
    assert.strictEqual(page.get('person-count').textContent, `Асоб: ${count.toLocaleString('be-BY')}`);
    page.get('person-search').value = 'a name absent from this database';
    page.get('person-search').listeners.input();
    assert.strictEqual(page.get('person-list').children.length, 0);
    assert.strictEqual(page.get('show-more').hidden, true);
    assert.strictEqual(page.get('person-count').textContent, 'Нічога не знойдзена.');
    page.get('person-search').value = '';
    controls.find(button => button.dataset.kind === 'residence').listeners.click();
    const residents = require('../data/place-details.json').members[6].residence.length;
    assert.strictEqual(page.get('person-count').textContent, `Асоб: ${residents.toLocaleString('be-BY')}`);
    assert.ok(residents > 0);
    assert.ok(!controls.some(button => button.dataset.kind === 'recorded'));
    controls.find(button => button.dataset.kind === 'burial').listeners.click();
    assert.strictEqual(page.get('person-list').children.length, 0);
    assert.match(page.get('person-count').textContent, /няма запісаў/);
  });

  it('navigates to a parent and toggles descendant places', async function() {
    const page = await pageFixture();
    page.navigate(5);
    assert.strictEqual(page.get('place-title').textContent, 'Велятичская волость');
    assert.strictEqual(page.get('place-title').focused, true);
    assert.strictEqual(page.get('children-section').hidden, false);
    assert.ok(page.get('child-places').children.some(item => item.children[0].href === '#1'));
    const details = require('../data/place-details.json');
    const withChildren = PlaceData.peopleByKind(details, 5, true).all.size;
    assert.strictEqual(page.get('person-count').textContent, `Асоб: ${withChildren.toLocaleString('be-BY')}`);
    page.get('include-children').checked = false;
    page.get('include-children').listeners.change();
    const exact = PlaceData.peopleByKind(details, 5, false).all.size;
    assert.ok(withChildren > exact);
    assert.strictEqual(page.get('person-list').children.length, Math.min(100, exact));
  });

  it('searches places by their parent names and recovers from unknown links', async function() {
    const page = await pageFixture({ hash: '#__proto__' });
    assert.strictEqual(page.get('catalog').hidden, false);
    assert.strictEqual(page.get('place-detail').hidden, true);
    assert.match(page.get('status').textContent, /не знойдзена/);
    page.get('place-search').value = 'Велятичская волость';
    page.get('place-search').listeners.input();
    assert.strictEqual(page.get('place-list').children.length, 1);
    const rootBranch = page.get('place-list').children[0].children[0];
    assert.strictEqual(rootBranch.tag, 'details');
    assert.strictEqual(rootBranch.open, true);
    assert.strictEqual(rootBranch.children[0].children[0].href, '#4');
    page.get('place-search').value = 'unknown place name';
    page.get('place-search').listeners.input();
    assert.strictEqual(page.get('place-list').children.length, 0);
    assert.strictEqual(page.get('place-count').textContent, 'Знойдзена месцаў: 0');
  });

  it('starts with collapsed top-level branches and keeps one map beneath them', async function() {
    const page = await pageFixture({ hash: '' });
    assert.strictEqual(page.get('place-list').children.length, 15);
    const branches = page.get('place-list').children.map(item => item.children[0]);
    assert.ok(branches.filter(branch => branch.tag === 'details').every(branch => !branch.open));
    assert.strictEqual(page.get('map-section').hidden, false);
    assert.strictEqual(page.get('related-people').hidden, true);
    assert.match(page.get('map-status').textContent, /Каардынаты месцаў пакуль не пазначаны/);
    page.navigate(6);
    page.navigate(5);
    page.navigate('');
    assert.strictEqual(page.mapCalls.length, 1);
    assert.deepStrictEqual(page.mapSelections, [null, '6', '5', null]);
    page.mapCalls[0].onSelect('6');
    assert.strictEqual(page.location.hash, '#6');
    page.mapCalls[0].onTileError();
    assert.strictEqual(page.get('map-error').hidden, false);
    assert.strictEqual(page.get('catalog').hidden, false);
  });

  it('shows a loading failure instead of an incomplete page', async function() {
    const page = await pageFixture({ failFetch: true });
    assert.strictEqual(page.get('status').hidden, false);
    assert.match(page.get('status').textContent, /Не ўдалося/);
    assert.strictEqual(page.get('catalog').hidden, true);
    assert.strictEqual(page.get('place-detail').hidden, true);
  });
});
