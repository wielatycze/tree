const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const TreeLayout = require('../tree-layout');
const DescendantLayout = require('../descendant-layout');
const CommonAncestorLayout = require('../common-ancestor-layout');

const NODE_W = 152;
const NODE_H = 88;
const GAP_X = 20;
const SP_GAP = 32;
const FAM_GAP = 40;
const ROW_H = 168;
const LABEL_W = 148;

class FakeElement {
  constructor(tag, id = null, measuredNodeHeights = {}) {
    this.tag = tag;
    this.id = id;
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.className = '';
    this.textContent = '';
    this._offsetHeight = 48;
    this.scrollLeft = 0;
    this.scrollTop = 0;
    this._innerHTML = '';
    this.measuredNodeHeights = measuredNodeHeights;
    this.listeners = {};
    this.clientHeight = 0;
    this.scrollHeight = 0;
    this.style = { cssText: '', display: '', width: '' };
    this.classList = {
      add: (...tokens) => {
        const classes = new Set(this.className.split(/\s+/).filter(Boolean));
        tokens.forEach(token => classes.add(token));
        this.className = Array.from(classes).join(' ');
      },
      remove: (...tokens) => {
        const remove = new Set(tokens);
        this.className = this.className.split(/\s+/).filter(token => token && !remove.has(token)).join(' ');
      },
      toggle: (token, force) => {
        const classes = new Set(this.className.split(/\s+/).filter(Boolean));
        const enabled = force == null ? !classes.has(token) : force;
        if (enabled) classes.add(token);
        else classes.delete(token);
        this.className = Array.from(classes).join(' ');
        return enabled;
      },
    };
  }

  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  addEventListener(type, listener) {
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(listener);
  }

  dispatchEvent(event) {
    const nextEvent = { ...event, target: event.target || this };
    (this.listeners[event.type] || []).forEach(listener => listener(nextEvent));
  }

  get offsetHeight() {
    const measurement = this.measuredNodeHeights[this.dataset.id];
    if (measurement && typeof measurement === 'object') {
      const hasRelationship = this.children.some(child => child.className === 'node-relation');
      return hasRelationship ? measurement.withRelationship : measurement.base;
    }
    return measurement || this._offsetHeight;
  }

  set offsetHeight(value) {
    this._offsetHeight = value;
  }

  remove() {
    if (!this.parentNode) return;
    const index = this.parentNode.children.indexOf(this);
    if (index >= 0) this.parentNode.children.splice(index, 1);
    this.parentNode = null;
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  getAttribute(name) {
    return this.attributes[name];
  }

  removeAttribute(name) {
    delete this.attributes[name];
    if (name === 'href') delete this.href;
  }

  get innerHTML() {
    return this._innerHTML;
  }

  set innerHTML(value) {
    this._innerHTML = value;
    if (value === '') this.children = [];
  }
}

function numberFromCss(cssText, property) {
  const match = new RegExp(`${property}:([\\d.-]+)px`).exec(cssText);
  return match ? Number(match[1]) : NaN;
}

function lineNumber(line, attr) {
  return Number(line.attributes[attr]);
}

function horizontalSegmentsOverlap(a, b) {
  const aLeft = Math.min(lineNumber(a, 'x1'), lineNumber(a, 'x2'));
  const aRight = Math.max(lineNumber(a, 'x1'), lineNumber(a, 'x2'));
  const bLeft = Math.min(lineNumber(b, 'x1'), lineNumber(b, 'x2'));
  const bRight = Math.max(lineNumber(b, 'x1'), lineNumber(b, 'x2'));

  return Math.max(aLeft, bLeft) < Math.min(aRight, bRight);
}

function verticalCrossesHorizontal(vertical, horizontal) {
  const x = lineNumber(vertical, 'x1');
  const y = lineNumber(horizontal, 'y1');
  const verticalTop = Math.min(lineNumber(vertical, 'y1'), lineNumber(vertical, 'y2'));
  const verticalBottom = Math.max(lineNumber(vertical, 'y1'), lineNumber(vertical, 'y2'));
  const horizontalLeft = Math.min(lineNumber(horizontal, 'x1'), lineNumber(horizontal, 'x2'));
  const horizontalRight = Math.max(lineNumber(horizontal, 'x1'), lineNumber(horizontal, 'x2'));

  return x > horizontalLeft &&
    x < horizontalRight &&
    y > verticalTop &&
    y < verticalBottom;
}

function lineCrossesNodeInterior(line, node) {
  const x1 = lineNumber(line, 'x1');
  const x2 = lineNumber(line, 'x2');
  const y1 = lineNumber(line, 'y1');
  const y2 = lineNumber(line, 'y2');
  const right = node.left + NODE_W;
  const bottom = node.top + node.height;

  if (x1 === x2) {
    return x1 > node.left &&
      x1 < right &&
      Math.max(Math.min(y1, y2), node.top) < Math.min(Math.max(y1, y2), bottom);
  }

  if (y1 === y2) {
    return y1 > node.top &&
      y1 < bottom &&
      Math.max(Math.min(x1, x2), node.left) < Math.min(Math.max(x1, x2), right);
  }

  return false;
}

function descendantsOf(rootId, childrenByParent) {
  const seen = new Set([String(rootId)]);
  const queue = [String(rootId)];

  while (queue.length) {
    const id = queue.shift();
    for (const childId of childrenByParent[id] || []) {
      const key = String(childId);
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push(key);
    }
  }

  return seen;
}

function descendantDepthOf(rootId, childrenByParent) {
  let depth = 0;
  let queue = [String(rootId)];

  while (queue.length) {
    const next = [];
    for (const id of queue) {
      for (const childId of childrenByParent[id] || []) {
        next.push(String(childId));
      }
    }
    if (!next.length) break;
    depth += 1;
    queue = next;
  }

  return depth;
}

function ancestorsOf(rootId, parentsByChild) {
  const seen = new Set([String(rootId)]);
  const queue = [String(rootId)];

  while (queue.length) {
    const id = queue.shift();
    for (const parentId of parentsByChild[id] || []) {
      if (!parentId) continue;
      const key = String(parentId);
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push(key);
    }
  }

  return seen;
}

async function renderTreeFixture(
  rootId,
  mode = 'descendants',
  descendantLimit = null,
  measuredNodeHeights = {},
  comparisonIdentifiers = null,
  loadTracker = null
) {
  const elements = new Map();
  const replacedUrls = [];
  const elementById = id => {
    if (!elements.has(id)) elements.set(id, new FakeElement('div', id, measuredNodeHeights));
    return elements.get(id);
  };

  [
    'loading-fill',
    'loading-msg',
    'loading',
    'err-msg',
    'err',
    'canvas',
    'crumb',
    'toolbar',
    'tree-stage',
    'canvas-wrap',
    'comparison-summary',
    'detail-name',
    'detail-info',
    'detail-nav',
    'detail-panel',
    'detail-close',
    'search-input',
    'search-results',
    'tree-mode-control',
    'ancestors-only-toggle',
    'descendant-limit-control',
    'descendant-limit-options',
    'tree-view-options-control',
    'generation-guides-toggle',
    'relationship-labels-toggle',
    'marriage-dates-toggle',
    'tree-documents',
    'tree-count',
    'person-context-menu',
    'context-show-tree',
    'context-compare',
    'context-compare-label',
    'context-compare-from',
    'comparison-pick-status',
    'comparison-pick-name',
    'comparison-pick-clear',
  ].forEach(elementById);

  const mockLocation = {
    pathname: '/index.html',
    search: comparisonIdentifiers
      ? `?compare=${comparisonIdentifiers.join(',')}`
      : mode == null ? '' : `?mode=${mode}`,
    hash: comparisonIdentifiers ? '' : `#~${rootId}`,
  };

  const context = {
    console,
    setTimeout,
    clearTimeout,
    TreeLayout,
    DescendantLayout,
    CommonAncestorLayout,
    window: {
      innerWidth: 1400,
      innerHeight: 900,
      addEventListener() {},
    },
    location: mockLocation,
    history: {
      replaceState(state, title, url) {
        replacedUrls.push(url);
        const nextUrl = new URL(url, 'http://tree.test');
        mockLocation.pathname = nextUrl.pathname;
        mockLocation.search = nextUrl.search;
        mockLocation.hash = nextUrl.hash;
      },
    },
    URLSearchParams,
    document: {
      getElementById: elementById,
      createElement: tag => new FakeElement(tag, null, measuredNodeHeights),
      createElementNS: (namespace, tag) => new FakeElement(tag, null, measuredNodeHeights),
      querySelectorAll: selector => {
        if (selector === '.node.is-selected') return [];
        return [];
      },
      addEventListener() {},
    },
    fetch: async url => {
      if (loadTracker) {
        loadTracker.active += 1;
        loadTracker.maxActive = Math.max(loadTracker.maxActive, loadTracker.active);
        await new Promise(resolve => setTimeout(resolve, 2));
        loadTracker.active -= 1;
      }
      return {
        ok: true,
        json: async () => JSON.parse(fs.readFileSync(path.join(process.cwd(), url), 'utf8')),
      };
    },
  };
  context.globalThis = context;

  const source = fs
    .readFileSync(path.join(process.cwd(), 'tree.js'), 'utf8')
    .replace('let descendantGenerationLimit = null;', `let descendantGenerationLimit = ${descendantLimit == null ? 'null' : descendantLimit};`);

  vm.runInNewContext(source, context, { filename: 'tree.js' });
  await new Promise(resolve => setTimeout(resolve, 25));

  const canvas = elementById('canvas');
  const snapshotTree = () => {
    const svg = canvas.children.find(child => child.tag === 'svg');
    const nodes = canvas.children
      .filter(child => child.className && child.className.includes('node'))
      .map(node => ({
        id: String(node.dataset.id),
        left: numberFromCss(node.style.cssText, 'left'),
        top: numberFromCss(node.style.cssText, 'top'),
        height: Math.max(NODE_H, node.offsetHeight),
        className: node.className,
      }));
    const lines = svg
      ? svg.children.filter(child => child.tag === 'line')
      : [];
    return { nodes, lines };
  };
  const { nodes, lines } = snapshotTree();

  return {
    nodes,
    lines,
    canvas,
    replacedUrls,
    setMode: context.setMode,
    showDetailPanel: context.showDetailPanel,
    buildPerson: context.buildPerson,
    resolvePersonId: context.resolvePersonId,
    loadingMessage: elementById('loading-msg').textContent,
    treeDocuments: elementById('tree-documents'),
    treeCount: elementById('tree-count'),
    detailNav: elementById('detail-nav'),
    detailInfo: elementById('detail-info'),
    detailNotes: elementById('detail-notes'),
    detailNotesText: elementById('detail-notes-text'),
    detailPanel: elementById('detail-panel'),
    searchInput: elementById('search-input'),
    searchResults: elementById('search-results'),
    findPersonMatches: context.findPersonMatches,
    createNode: context.createNode,
    appendPersonSearchResult: context.appendPersonSearchResult,
    formatAncestorKinship: context.formatAncestorKinship,
    formatDescendantKinship: context.formatDescendantKinship,
    formatSpouseKinship: context.formatSpouseKinship,
    personContextMenu: elementById('person-context-menu'),
    contextShowTree: elementById('context-show-tree'),
    contextCompare: elementById('context-compare'),
    contextCompareLabel: elementById('context-compare-label'),
    contextCompareFrom: elementById('context-compare-from'),
    comparisonPickStatus: elementById('comparison-pick-status'),
    comparisonPickName: elementById('comparison-pick-name'),
    comparisonPickClear: elementById('comparison-pick-clear'),
    comparisonSummary: elementById('comparison-summary'),
    renderCommonAncestorTree: context.renderCommonAncestorTree,
    descendantLimitControl: elementById('descendant-limit-control'),
    descendantLimitOptions: elementById('descendant-limit-options'),
    treeModeControl: elementById('tree-mode-control'),
    ancestorsOnlyToggle: elementById('ancestors-only-toggle'),
    treeViewOptionsControl: elementById('tree-view-options-control'),
    generationGuidesToggle: elementById('generation-guides-toggle'),
    relationshipLabelsToggle: elementById('relationship-labels-toggle'),
    marriageDatesToggle: elementById('marriage-dates-toggle'),
    snapshotTree,
    crumb: elementById('crumb'),
    location: mockLocation,
  };
}

function renderDescendantFixture(rootId) {
  return renderTreeFixture(rootId, 'descendants');
}

describe('Descendant mode real render', function() {
  it('renders only the minimal paths to every nearest common ancestor', async function() {
    const fixture = await renderTreeFixture(1);

    fixture.renderCommonAncestorTree(1, 464);
    const comparisonNodes = fixture.canvas.children.filter(child =>
      child.className && child.className.includes('node')
    );
    const comparisonIds = comparisonNodes.map(node => String(node.dataset.id)).sort();
    const commonIds = comparisonNodes
      .filter(node => node.className.includes('is-common-ancestor'))
      .map(node => String(node.dataset.id))
      .sort();
    const comparisonSvg = fixture.canvas.children.find(child => child.tag === 'svg');

    assert.deepStrictEqual(comparisonIds, ['1', '1551', '463', '464']);
    assert.deepStrictEqual(commonIds, ['1551', '463']);
    assert.strictEqual(fixture.treeCount.textContent, 'Асоб: 4');
    assert.strictEqual(fixture.treeModeControl.style.display, 'none');
    assert.strictEqual(fixture.treeViewOptionsControl.style.display, 'none');
    assert.strictEqual(
      fixture.comparisonSummary.children[1].children.filter(child =>
        child.className === 'common-ancestor-summary'
      ).length,
      2
    );
    const coupleLines = comparisonSvg.children.filter(connector =>
      connector.attributes['data-couple-id'] != null
    );
    assert.strictEqual(coupleLines.length, 1);
    assert.strictEqual(coupleLines[0].attributes.stroke, '#999');
    assert.strictEqual(coupleLines[0].attributes['stroke-dasharray'], '5,4');
  });

  it('keeps common-ancestor path connectors out of unrelated cards', async function() {
    const fixture = await renderTreeFixture(1);

    fixture.renderCommonAncestorTree(7875, 10822);
    const comparisonNodes = fixture.canvas.children.filter(child =>
      child.className && child.className.includes('node')
    );
    const comparisonSvg = fixture.canvas.children.find(child => child.tag === 'svg');
    const relationshipPaths = comparisonSvg.children.filter(path =>
      path.attributes['data-child-id'] != null
    );

    assert.strictEqual(comparisonNodes.length, 6);
    assert.ok(comparisonSvg.children.every(connector => ['line', 'path'].includes(connector.tag)));
    assert.ok(
      relationshipPaths.every(path => ['straight', 'orthogonal'].includes(path.attributes['data-routed'])),
      'expected comparison relationships to use only direct routes'
    );
    assert.ok(
      relationshipPaths.every(path => !path.attributes.d.includes('C')),
      'expected no curved comparison connectors'
    );
  });

  it('shows included co-parents as a couple without crossing cards or other routes', async function() {
    const fixture = await renderTreeFixture(1);

    fixture.renderCommonAncestorTree(16591, 17605);
    const comparisonSvg = fixture.canvas.children.find(child => child.tag === 'svg');
    const paths = comparisonSvg.children.filter(path => path.attributes['data-child-id'] != null);
    const agripinaParentPaths = paths.filter(path => path.attributes['data-child-id'] === '2785');
    const bogusFedosiaFromEmelyan = paths.find(path =>
      path.attributes['data-child-id'] === '2633' && path.attributes['data-parent-id'] === '1046'
    );
    const agripinaPath = paths.find(path =>
      path.attributes['data-child-id'] === '2785' && path.attributes['data-parent-id'] === '1046'
    );
    const commonCouple = comparisonSvg.children.find(path =>
      path.attributes['data-couple-id'] === '1147:2633'
    );
    const coupleChildren = paths.filter(path =>
      path.attributes['data-parent-id'] === '1147:2633'
    );
    const commonParentNodes = fixture.canvas.children.filter(child =>
      child.dataset && (String(child.dataset.id) === '1147' || String(child.dataset.id) === '2633')
    );
    const nodeById = id => fixture.canvas.children.find(child =>
      child.dataset && String(child.dataset.id) === String(id)
    );
    const nodeCentre = id => {
      const node = nodeById(id);
      return Number(node.style.cssText.match(/left:([\d.]+)px/)[1]) + NODE_W / 2;
    };
    const pathPoints = path => {
      const values = path.attributes.d.match(/-?[\d.]+/g).map(Number);
      const points = [];
      for (let index = 0; index < values.length; index += 2) {
        points.push({ x: values[index], y: values[index + 1] });
      }
      return points;
    };
    const pathSegments = path => {
      const points = pathPoints(path);
      return points.slice(1).map((point, index) => [points[index], point]);
    };
    const nodeRect = node => {
      const left = Number(node.style.cssText.match(/left:([\d.]+)px/)[1]);
      const top = Number(node.style.cssText.match(/top:([\d.]+)px/)[1]);
      return { left, right: left + NODE_W, top, bottom: top + NODE_H };
    };
    const segmentCrossesRect = ([start, end], rect) => {
      if (start.x === end.x) {
        return start.x > rect.left && start.x < rect.right &&
          Math.max(start.y, end.y) > rect.top && Math.min(start.y, end.y) < rect.bottom;
      }
      return start.y > rect.top && start.y < rect.bottom &&
        Math.max(start.x, end.x) > rect.left && Math.min(start.x, end.x) < rect.right;
    };
    const properSegmentCrossing = ([a1, a2], [b1, b2]) => {
      const aVertical = a1.x === a2.x;
      const bVertical = b1.x === b2.x;
      if (aVertical === bVertical) return false;
      const vertical = aVertical ? [a1, a2] : [b1, b2];
      const horizontal = aVertical ? [b1, b2] : [a1, a2];
      return vertical[0].x > Math.min(horizontal[0].x, horizontal[1].x) &&
        vertical[0].x < Math.max(horizontal[0].x, horizontal[1].x) &&
        horizontal[0].y > Math.min(vertical[0].y, vertical[1].y) &&
        horizontal[0].y < Math.max(vertical[0].y, vertical[1].y);
    };

    assert.deepStrictEqual(
      agripinaParentPaths.map(path => path.attributes['data-parent-id']),
      ['1046'],
      'expected Agripina to connect only to displayed parent #57'
    );
    assert.strictEqual(bogusFedosiaFromEmelyan, undefined, 'expected no #57 to #1044 relationship');
    assert.ok(agripinaPath, 'expected the real #57 to Agripina relationship');
    assert.strictEqual(agripinaPath.attributes['data-routed'], 'orthogonal');
    assert.ok(commonCouple, 'expected #223 and #1044 to be shown as a couple');
    assert.strictEqual(commonCouple.tag, 'line');
    assert.strictEqual(commonCouple.attributes.stroke, '#999');
    assert.strictEqual(commonCouple.attributes['stroke-width'], '1.5');
    assert.strictEqual(commonCouple.attributes['stroke-dasharray'], '5,4');
    assert.strictEqual(commonParentNodes.length, 2);
    const commonParentLefts = commonParentNodes.map(node =>
      Number(node.style.cssText.match(/left:([\d.]+)px/)[1])
    );
    assert.strictEqual(
      Math.abs(commonParentLefts[0] - commonParentLefts[1]),
      NODE_W + 64,
      'expected the common-ancestor couple to remain adjacent'
    );
    assert.deepStrictEqual(
      coupleChildren.map(path => path.attributes['data-child-id']).sort(),
      ['1148', '2596'],
      'expected both displayed descendant branches to leave from the couple'
    );
    assert.deepStrictEqual(
      pathPoints(coupleChildren[0])[0],
      pathPoints(coupleChildren[1])[0],
      'expected the #223/#1044 child branches to split at one junction'
    );
    const commonParentBottom = Math.max(...commonParentNodes.map(node => nodeRect(node).bottom));
    assert.ok(
      pathPoints(coupleChildren[0])[0].y >= commonParentBottom + 30,
      'expected the #223/#1044 child fork to clear the bottoms of both cards'
    );
    const emelyanChildren = paths.filter(path => path.attributes['data-parent-id'] === '1046');
    assert.deepStrictEqual(
      pathPoints(emelyanChildren[0])[0],
      pathPoints(emelyanChildren[1])[0],
      'expected both #57 descendant branches to split at one junction'
    );
    assert.strictEqual(nodeCentre(16591), (nodeCentre(7526) + nodeCentre(7838)) / 2);
    assert.strictEqual(nodeCentre(17605), (nodeCentre(14877) + nodeCentre(15157)) / 2);
    assert.strictEqual(
      paths.find(path => path.attributes['data-child-id'] === '16591').attributes['data-routed'],
      'straight'
    );
    assert.strictEqual(
      paths.find(path => path.attributes['data-child-id'] === '17605').attributes['data-routed'],
      'straight'
    );

    const pathTo2936 = coupleChildren.find(path => path.attributes['data-child-id'] === '2596');
    assert.ok(pathTo2936, 'expected the #223/#1044 to #2936 route');
    const nodes = fixture.canvas.children.filter(node => node.dataset && node.dataset.id != null);
    const cardCrossings = [];
    paths.forEach(path => {
      const relatedIds = new Set([
        path.attributes['data-child-id'],
        ...path.attributes['data-parent-id'].split(':'),
      ]);
      nodes.forEach(node => {
        if (relatedIds.has(String(node.dataset.id))) return;
        if (pathSegments(path).some(segment => segmentCrossesRect(segment, nodeRect(node)))) {
          cardCrossings.push([path.attributes['data-child-id'], String(node.dataset.id)]);
        }
      });
    });
    const routeCrossings = [];
    paths.forEach((firstPath, firstIndex) => {
      paths.slice(firstIndex + 1).forEach(secondPath => {
        const crosses = pathSegments(firstPath).some(firstSegment =>
          pathSegments(secondPath).some(secondSegment => properSegmentCrossing(firstSegment, secondSegment))
        );
        if (crosses) {
          routeCrossings.push([
            firstPath.attributes['data-child-id'],
            secondPath.attributes['data-child-id'],
          ]);
        }
      });
    });
    assert.deepStrictEqual(cardCrossings, []);
    assert.deepStrictEqual(routeCrossings, []);
    assert.ok(paths.every(path => path.attributes['data-routed'] !== 'outer'));
  });

  it('shows an explicit empty state when two people have no common ancestors', async function() {
    const fixture = await renderTreeFixture(1);

    fixture.renderCommonAncestorTree(43, 62);
    const emptyState = fixture.canvas.children.find(child => child.className === 'tree-empty-state');

    assert.ok(emptyState, 'expected a no-common-ancestors result');
    assert.strictEqual(emptyState.textContent, 'Агульных продкаў не знойдзена');
    assert.strictEqual(fixture.treeCount.textContent, 'Асоб: 0');
    assert.strictEqual(fixture.comparisonSummary.style.display, 'none');
  });

  it('draws a selected great-great-grandparent directly above the descendant path', async function() {
    const fixture = await renderTreeFixture(1);

    fixture.renderCommonAncestorTree(1, 3372);
    const comparisonNodes = fixture.canvas.children.filter(child =>
      child.className && child.className.includes('node')
    );
    const comparisonSvg = fixture.canvas.children.find(child => child.tag === 'svg');
    const relationshipPaths = comparisonSvg.children.filter(path =>
      path.attributes['data-child-id'] != null
    );
    const centers = comparisonNodes.map(node =>
      numberFromCss(node.style.cssText, 'left') + NODE_W / 2
    );
    const summaryHeader = fixture.comparisonSummary.children[0];
    const summaryItem = fixture.comparisonSummary.children[1].children[0];
    const firstRelationship = summaryItem.children[1];
    const secondRelationship = summaryItem.children[2];
    const summaryControls = summaryHeader.children[1];
    const summaryToggle = summaryControls.children[0];
    const summaryClose = summaryControls.children[1];

    assert.ok(centers.every(center => center === centers[0]));
    assert.ok(relationshipPaths.every(path => path.attributes['data-routed'] === 'straight'));
    assert.strictEqual(fixture.comparisonSummary.style.display, 'block');
    assert.strictEqual(summaryHeader.children[0].textContent, 'Агульныя продкі');
    assert.strictEqual(firstRelationship.children[1].textContent, 'Пра(2)дзед');
    assert.strictEqual(firstRelationship.children[2].textContent, '4-е пакаленне');
    assert.strictEqual(secondRelationship.children.length, 1);
    assert.strictEqual(summaryToggle.getAttribute('aria-expanded'), 'true');
    summaryToggle.dispatchEvent({ type: 'click' });
    assert.ok(fixture.comparisonSummary.className.includes('is-collapsed'));
    assert.strictEqual(summaryToggle.getAttribute('aria-expanded'), 'false');
    summaryToggle.dispatchEvent({ type: 'click' });
    assert.ok(!fixture.comparisonSummary.className.includes('is-collapsed'));
    assert.strictEqual(summaryClose.getAttribute('aria-label'), 'Закрыць параўнанне');
    assert.strictEqual(fixture.formatAncestorKinship(1, 1), 'Бацька');
    assert.strictEqual(fixture.formatAncestorKinship(1, 2), 'Маці');
    assert.strictEqual(fixture.formatAncestorKinship(2, 1), 'Дзед');
    assert.strictEqual(fixture.formatAncestorKinship(2, 2), 'Бабуля');
    assert.strictEqual(fixture.formatAncestorKinship(3, 1), 'Прадзед');
    assert.strictEqual(fixture.formatAncestorKinship(5, 2), 'Пра(3)бабуля');
    assert.strictEqual(fixture.formatDescendantKinship(4, 1), 'Пра(2)ўнук');
    assert.strictEqual(fixture.formatSpouseKinship(5, 2), 'Жонка пра(3)ўнука');
    assert.ok(!fixture.canvas.children.some(child =>
      child.className && child.className.includes('comparison-generation')
    ));
  });

  it('closes comparison mode and restores the previously displayed tree', async function() {
    const fixture = await renderTreeFixture(11083, 'descendants', 1);

    fixture.renderCommonAncestorTree(1, 3372);
    const summaryHeader = fixture.comparisonSummary.children[0];
    const closeButton = summaryHeader.children[1].children[1];
    closeButton.dispatchEvent({ type: 'click' });
    const restoredRoot = fixture.canvas.children.find(child =>
      child.className && child.className.includes('is-root')
    );

    assert.strictEqual(String(restoredRoot.dataset.id), '11083');
    assert.strictEqual(fixture.comparisonSummary.style.display, 'none');
    assert.ok(!fixture.location.search.includes('compare='));
  });

  it('shows the number of people currently rendered in the tree', async function() {
    const fixture = await renderTreeFixture(11083, 'descendants', 1);
    const uniquePeople = new Set(fixture.nodes.map(node => node.id)).size;

    assert.strictEqual(fixture.treeCount.textContent, `Асоб: ${uniquePeople}`);
  });

  it('opens a person tree from the right-click context menu', async function() {
    const fixture = await renderTreeFixture(11083, 'descendants', 1);
    const rootNode = fixture.canvas.children.find(child =>
      child.className && child.className.includes('is-root')
    );
    const personNode = fixture.canvas.children.find(child =>
      child.className && child.className.includes('node') && String(child.dataset.id) !== '11083'
    );
    let prevented = false;

    rootNode.dispatchEvent({
      type: 'contextmenu',
      clientX: 120,
      clientY: 140,
      preventDefault() { prevented = true; },
    });

    assert.strictEqual(prevented, true);
    assert.strictEqual(fixture.personContextMenu.style.display, 'block');
    assert.strictEqual(fixture.contextShowTree.style.display, 'none');
    assert.strictEqual(fixture.contextCompareLabel.textContent, 'Выбраць для параўнання');
    prevented = false;

    personNode.dispatchEvent({
      type: 'contextmenu',
      clientX: 120,
      clientY: 140,
      preventDefault() { prevented = true; },
    });

    assert.strictEqual(prevented, true);
    assert.strictEqual(fixture.personContextMenu.style.display, 'block');
    assert.strictEqual(fixture.contextShowTree.style.display, 'flex');
    assert.strictEqual(fixture.personContextMenu.dataset.personId, String(personNode.dataset.id));

    fixture.contextShowTree.dispatchEvent({ type: 'click' });
    const newRoot = fixture.canvas.children.find(child =>
      child.className && child.className.includes('is-root')
    );
    assert.strictEqual(newRoot.dataset.id, personNode.dataset.id);
    assert.strictEqual(fixture.personContextMenu.style.display, 'none');
  });

  it('selects comparison people by right-click across different displayed trees', async function() {
    const fixture = await renderTreeFixture(11083, 'descendants', 1);
    const firstRoot = fixture.canvas.children.find(child =>
      child.className && child.className.includes('is-root')
    );
    firstRoot.dispatchEvent({
      type: 'contextmenu',
      clientX: 120,
      clientY: 140,
      preventDefault() {},
    });
    fixture.contextCompare.dispatchEvent({ type: 'click' });

    assert.strictEqual(fixture.comparisonPickStatus.style.display, 'flex');
    assert.match(fixture.comparisonPickName.textContent, /^Агульныя продкі: /);
    fixture.comparisonPickClear.dispatchEvent({ type: 'click' });
    assert.strictEqual(fixture.comparisonPickStatus.style.display, 'none');
    firstRoot.dispatchEvent({
      type: 'contextmenu',
      clientX: 120,
      clientY: 140,
      preventDefault() {},
    });
    fixture.contextCompare.dispatchEvent({ type: 'click' });

    const navigationTarget = fixture.canvas.children.find(child =>
      child.className && child.className.includes('node') && String(child.dataset.id) !== '11083'
    );
    navigationTarget.dispatchEvent({
      type: 'contextmenu',
      clientX: 160,
      clientY: 180,
      preventDefault() {},
    });
    fixture.contextShowTree.dispatchEvent({ type: 'click' });

    const secondRoot = fixture.canvas.children.find(child =>
      child.className && child.className.includes('is-root')
    );
    assert.strictEqual(secondRoot.dataset.id, navigationTarget.dataset.id);
    secondRoot.dispatchEvent({
      type: 'contextmenu',
      clientX: 180,
      clientY: 200,
      preventDefault() {},
    });
    assert.strictEqual(fixture.contextCompareLabel.textContent, 'Паказаць агульных продкаў');
    fixture.contextCompare.dispatchEvent({ type: 'click' });

    const firstPerson = fixture.buildPerson(11083);
    const secondPerson = fixture.buildPerson(Number(secondRoot.dataset.id));
    const urlId = person => person.num != null ? String(person.num) : `~${person.id}`;
    assert.strictEqual(
      fixture.location.search,
      `?compare=${urlId(firstPerson)},${urlId(secondPerson)}`
    );
    assert.strictEqual(fixture.location.hash, '');
    assert.match(fixture.crumb.textContent, /↔/);
    assert.strictEqual(fixture.comparisonPickStatus.style.display, 'none');
  });

  it('restores a common-ancestor view from its two-person URL', async function() {
    const fixture = await renderTreeFixture(
      1,
      'descendants',
      null,
      {},
      ['~16591', '~17605']
    );

    const selectedNodes = fixture.nodes.filter(node =>
      node.className.includes('is-comparison-first') || node.className.includes('is-comparison-second')
    );
    assert.strictEqual(selectedNodes.length, 2);
    assert.match(fixture.crumb.textContent, /↔/);
    assert.strictEqual(fixture.location.search, '?compare=~16591,~17605');
    assert.strictEqual(fixture.location.hash, '');

    const closeButton = fixture.comparisonSummary.children[0].children[1].children[1];
    closeButton.dispatchEvent({ type: 'click' });
    const restoredRoot = fixture.canvas.children.find(child =>
      child.className && child.className.includes('is-root')
    );
    assert.strictEqual(String(restoredRoot.dataset.id), '16591');
    assert.ok(!fixture.location.search.includes('compare='));
  });

  it('loads every search match incrementally as the results are scrolled', async function() {
    const fixture = await renderTreeFixture(1);
    const searchIndex = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/si.json'), 'utf8'));
    const expectedMatches = searchIndex.filter(row =>
      row.slice(2, 6).filter(Boolean).some(value => value.toLowerCase().includes('анна'))
    ).length;

    fixture.searchInput.value = 'анна';
    fixture.searchInput.dispatchEvent({ type: 'input' });
    await new Promise(resolve => setTimeout(resolve, 300));

    assert.strictEqual(fixture.searchResults.children.length, 20);

    for (let guard = 0; guard < 100; guard += 1) {
      const before = fixture.searchResults.children.length;
      fixture.searchResults.clientHeight = 260;
      fixture.searchResults.scrollHeight = before * 40;
      fixture.searchResults.scrollTop = Math.max(0, fixture.searchResults.scrollHeight - 260);
      fixture.searchResults.dispatchEvent({ type: 'scroll' });
      if (fixture.searchResults.children.length === before) break;
    }

    assert.ok(expectedMatches > 50, 'expected this query to exercise the old hard result cap');
    assert.strictEqual(fixture.searchResults.children.length, expectedMatches);
  });

  it('ranks whole ordered names before unordered field matches', async function() {
    const fixture = await renderTreeFixture(1);

    const resultIds = Array.from(
      fixture.findPersonMatches('Павловец Петр С'),
      match => match.r[0]
    );

    assert.deepStrictEqual(
      resultIds.slice(0, 6),
      [16591, 14577, 2393, 8983, 15851, 11095]
    );
  });

  it('links tree and selected-person document buttons by displayed person ID', async function() {
    const fixture = await renderTreeFixture(1467);
    const rootCard = fixture.canvas.children.find(child =>
      child.className && child.className.includes('is-root')
    );

    assert.strictEqual(
      fixture.treeDocuments.href,
      'https://wielatycze.github.io/agg/?id=494'
    );
    const cardDocumentsLink = rootCard.children.find(child => child.className === 'node-num');
    assert.strictEqual(cardDocumentsLink.href, 'https://wielatycze.github.io/agg/?id=494');
    assert.strictEqual(cardDocumentsLink.textContent, '#494');

    fixture.showDetailPanel(fixture.buildPerson(1467), null);
    const documentsLink = fixture.detailNav.children.at(-1);
    assert.strictEqual(documentsLink.textContent, 'Дакументы →');
    assert.strictEqual(documentsLink.href, 'https://wielatycze.github.io/agg/?id=494');
  });

  it('omits document links for people without a display ID', async function() {
    const fixture = await renderTreeFixture(1);
    const rootCard = fixture.canvas.children.find(child =>
      child.className && child.className.includes('is-root')
    );

    assert.strictEqual(fixture.treeDocuments.style.display, 'none');
    assert.strictEqual(fixture.treeDocuments.href, undefined);
    assert.ok(!rootCard.children.some(child => child.className === 'node-num'));

    fixture.showDetailPanel(fixture.buildPerson(1), null);
    assert.ok(!fixture.detailNav.children.some(child => child.className.includes('documents-link')));
    assert.strictEqual(fixture.detailNav.children.length, 0);
    const placeLink = fixture.detailInfo.children.find(child => child.className === 'detail-place');
    assert.strictEqual(placeLink.href, 'places.html?person=1');
    assert.strictEqual(placeLink.textContent, fixture.buildPerson(1).place);
  });

  it('shows plain place text on tree cards and links it in the detail panel', async function() {
    const fixture = await renderTreeFixture(1467);
    const person = fixture.buildPerson(1467);
    const card = fixture.createNode(person, 0, 0);
    const place = card.children.find(child => child.className === 'node-place');
    assert.strictEqual(place.tag, 'div');
    assert.strictEqual(place.textContent, person.place);
    assert.strictEqual(place.href, undefined);
    card.dispatchEvent({ type: 'click', target: place });
    const detailPlace = fixture.detailInfo.children.find(child => child.className === 'detail-place');
    assert.strictEqual(detailPlace.textContent, person.place);
    assert.strictEqual(detailPlace.href, 'places.html?person=1467');
  });

  it('shows full person notes and clears them when selecting someone without notes', async function() {
    const fixture = await renderTreeFixture(531);
    const person = fixture.buildPerson(531);
    assert.ok(person.notes.length > 150, 'full text must exceed the SQLite preview');
    fixture.showDetailPanel(person, null);
    assert.strictEqual(fixture.detailNotesText.textContent, person.notes);
    assert.strictEqual(fixture.detailNotes.hidden, false);
    fixture.detailPanel.scrollTop = 200;
    fixture.showDetailPanel({ ...person, notes: '' }, null);
    assert.strictEqual(fixture.detailNotesText.textContent, '');
    assert.strictEqual(fixture.detailNotes.hidden, true);
    assert.strictEqual(fixture.detailPanel.scrollTop, 0);
  });

  it('renders notes as text, preserving line breaks without interpreting markup', async function() {
    const fixture = await renderTreeFixture(1);
    const note = 'Першы радок\n\n<img src=x onerror=alert(1)>\nАпошні радок';
    fixture.showDetailPanel({ ...fixture.buildPerson(1), notes: note }, null);
    assert.strictEqual(fixture.detailNotesText.textContent, note);
    assert.strictEqual(fixture.detailNotesText.children.length, 0);
    assert.strictEqual(fixture.detailNotesText.innerHTML, '');
  });

  it('keeps internal data filenames out of the loading message', async function() {
    const { loadingMessage } = await renderTreeFixture(11083);

    assert.strictEqual(loadingMessage, 'Загрузка дадзеных радавода...');
  });

  it('loads independent data files concurrently', async function() {
    const tracker = { active: 0, maxActive: 0 };

    await renderTreeFixture(1, 'descendants', null, {}, null, tracker);

    assert.ok(tracker.maxActive > 1, 'expected more than one in-flight data request');
  });

  it('indexes stable person and public-id lookups after loading', async function() {
    const fixture = await renderTreeFixture(1467);

    assert.strictEqual(fixture.buildPerson(1467), fixture.buildPerson('1467'));
    assert.strictEqual(fixture.resolvePersonId('494'), 1467);
  });

  it('renders genealogical text as text rather than executable markup', async function() {
    const fixture = await renderTreeFixture(1);
    const hostileName = '<img src=x onerror="globalThis.injected=true">';
    const person = {
      id: 999999,
      sex: 0,
      given: hostileName,
      patronymic: '',
      surname: '',
      maiden: '',
      birth: null,
      death: null,
      place: '<script>globalThis.injected=true</script>',
      num: null,
    };

    const card = fixture.createNode(person, 0, 0);

    assert.strictEqual(card.innerHTML, '');
    assert.strictEqual(card.children[0].textContent, hostileName);
    assert.strictEqual(card.children[1].textContent, person.place);
  });

  it('renders exported date qualifiers for #1475', async function() {
    const fixture = await renderTreeFixture(2589);
    const rootCard = fixture.canvas.children.find(child =>
      child.className && child.className.includes('is-root')
    );
    const dates = rootCard.children.find(child => child.className === 'node-dates');

    assert.match(dates.textContent, /да 1888$/);
    assert.deepStrictEqual(Array.from(fixture.buildPerson(2589).death), [1888, null, null, 2]);
  });

  it('uses descendants mode when the URL does not specify a mode', async function() {
    const { nodes, replacedUrls, descendantLimitControl } = await renderTreeFixture(11083, null);
    const root = nodes.find(node => node.className.includes('is-root'));
    const maxTop = Math.max(...nodes.map(node => node.top));

    assert.ok(maxTop > root.top, 'expected the bare URL to render generations below the root');
    assert.strictEqual(descendantLimitControl.style.display, 'flex');
    assert.deepStrictEqual(replacedUrls, [], 'expected the descendants URL to remain mode-free');
  });

  it('puts the selected mode in the shareable URL', async function() {
    const fixture = await renderTreeFixture(11083, 'ancestors');

    fixture.setMode('descendants');
    assert.strictEqual(
      fixture.replacedUrls.at(-1),
      '/index.html#~11083'
    );

    fixture.setMode('ancestors');
    assert.strictEqual(
      fixture.replacedUrls.at(-1),
      '/index.html?mode=ancestors#~11083'
    );
  });

  it('switches both tree modes with the ancestors-only checkbox', async function() {
    const fixture = await renderTreeFixture(11083, 'descendants');

    assert.strictEqual(fixture.treeModeControl.style.display, 'flex');
    assert.strictEqual(fixture.ancestorsOnlyToggle.checked, false);

    fixture.ancestorsOnlyToggle.checked = true;
    fixture.ancestorsOnlyToggle.dispatchEvent({ type: 'change' });
    assert.strictEqual(fixture.ancestorsOnlyToggle.checked, true);
    assert.strictEqual(fixture.replacedUrls.at(-1), '/index.html?mode=ancestors#~11083');

    fixture.ancestorsOnlyToggle.checked = false;
    fixture.ancestorsOnlyToggle.dispatchEvent({ type: 'change' });
    assert.strictEqual(fixture.ancestorsOnlyToggle.checked, false);
    assert.strictEqual(fixture.replacedUrls.at(-1), '/index.html#~11083');
  });

  it('does not vertically center a tall descendants tree with no ancestors', async function() {
    const descendants = await renderTreeFixture(43, 'descendants');
    const ancestors = await renderTreeFixture(43, 'ancestors');

    assert.strictEqual(numberFromCss(descendants.canvas.style.cssText, 'margin-top'), 0);
    assert.ok(
      numberFromCss(ancestors.canvas.style.cssText, 'margin-top') > 0,
      'expected the ancestor-only view to keep centering its lone root'
    );
  });

  it('top-aligns a wide generation-limited tree but still centers a small tree', async function() {
    const wideLimited = await renderTreeFixture(43, 'descendants', 3);
    const small = await renderTreeFixture(78, 'descendants');

    assert.ok(
      numberFromCss(wideLimited.canvas.style.cssText, 'width') > 1400,
      'expected the limited ~43 tree to require horizontal scrolling'
    );
    assert.strictEqual(numberFromCss(wideLimited.canvas.style.cssText, 'margin-top'), 0);

    assert.ok(
      numberFromCss(small.canvas.style.cssText, 'width') <= 1400,
      'expected the small comparison tree to fit the viewport width'
    );
    assert.ok(
      numberFromCss(small.canvas.style.cssText, 'margin-top') > 0,
      'expected a small descendants tree to remain vertically centered'
    );
  });

  it('renders grandchildren and deeper descendants, not only immediate children', async function() {
    const { nodes } = await renderDescendantFixture(11083);
    const rowTops = new Set(nodes.map(node => node.top));

    assert.ok(nodes.length > 10, 'expected descendants beyond the root children to render');
    assert.ok(rowTops.size > 3, 'expected multiple descendant generations below the root');
  });

  it('renders descendant spouses below the root generation', async function() {
    const { lines } = await renderDescendantFixture(11083);
    const descendantMarriageLines = lines.filter(line =>
      line.attributes['stroke-dasharray'] === '5,4' &&
      Number(line.attributes.y1) === Number(line.attributes.y2) &&
      Number(line.attributes.y1) > NODE_H
    );

    assert.ok(
      descendantMarriageLines.length > 0,
      'expected dashed marriage lines for spouses in descendant generations'
    );
  });

  it('shows a descendants generation selector with all selected by default', async function() {
    const { descendantLimitControl, descendantLimitOptions } = await renderDescendantFixture(11083);
    const childrenByParent = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/children.json'), 'utf8'));
    const maxDepth = descendantDepthOf(11083, childrenByParent);
    const buttons = descendantLimitOptions.children;
    const buttonValues = buttons.map(button => button.dataset.limit);
    const activeButton = buttons.find(button => button.className.includes('generation-limit-btn-active'));

    assert.strictEqual(descendantLimitControl.style.display, 'flex');
    assert.ok(buttonValues.includes('all'), 'expected the all option to be present');
    assert.ok(buttonValues.includes('1'), 'expected the minimum generation limit to be 1');
    assert.ok(!buttonValues.includes(String(maxDepth)), 'expected the max generation to be represented by all only');
    assert.ok(activeButton, 'expected one active generation button');
    assert.strictEqual(activeButton.dataset.limit, 'all');
    assert.strictEqual(activeButton.textContent, 'Усе');
    assert.strictEqual(activeButton.attributes['aria-pressed'], 'true');

    const duplicateMax = await renderTreeFixture(11083, 'descendants', maxDepth);
    const duplicateMaxActive = duplicateMax.descendantLimitOptions.children
      .find(button => button.className.includes('generation-limit-btn-active'));

    assert.strictEqual(duplicateMaxActive.dataset.limit, 'all');
  });

  it('hides the descendants generation selector outside descendants mode', async function() {
    const { descendantLimitControl } = await renderTreeFixture(11083, 'ancestors');

    assert.strictEqual(descendantLimitControl.style.display, 'none');
  });

  it('does not render a children row in ancestors mode', async function() {
    const { nodes } = await renderTreeFixture(11083, 'ancestors');
    const root = nodes.find(node => node.className.includes('is-root'));
    const maxTop = Math.max(...nodes.map(node => node.top));

    assert.ok(root, 'expected the root node to be rendered');
    assert.ok(maxTop <= root.top, 'expected ancestors mode not to render descendants below the root');
  });

  it('toggles directional generation bands in normal tree views', async function() {
    const fixture = await renderTreeFixture(11083, 'descendants', 2);

    assert.strictEqual(fixture.treeViewOptionsControl.style.display, 'block');
    assert.strictEqual(fixture.generationGuidesToggle.checked, false);
    fixture.generationGuidesToggle.checked = true;
    fixture.generationGuidesToggle.dispatchEvent({ type: 'change' });

    let guides = fixture.canvas.children.find(child =>
      child.className === 'tree-generation-guides'
    );
    let labels = guides.children
      .map(band => band.children[0] && band.children[0].textContent)
      .filter(Boolean);
    assert.ok(labels.includes('Продкі · Пакаленне 1'));
    assert.ok(!labels.includes('Асноўная асоба'));
    assert.ok(labels.includes('Нашчадкі · Пакаленне 1'));
    assert.ok(labels.includes('Нашчадкі · Пакаленне 2'));
    assert.ok(guides.children.some(band => band.className.includes('is-root')));
    const leftmostCard = Math.min(...fixture.canvas.children
      .filter(child => child.className && child.className.includes('node'))
      .map(node => numberFromCss(node.style.cssText, 'left')));
    assert.ok(leftmostCard >= LABEL_W, 'expected generation labels to have a reserved gutter');

    fixture.setMode('ancestors');
    guides = fixture.canvas.children.find(child => child.className === 'tree-generation-guides');
    labels = guides.children
      .map(band => band.children[0] && band.children[0].textContent)
      .filter(Boolean);
    assert.ok(labels.some(label => label.startsWith('Продкі · Пакаленне')));
    assert.ok(!labels.some(label => label.startsWith('Нашчадкі · Пакаленне')));

    fixture.generationGuidesToggle.checked = false;
    fixture.generationGuidesToggle.dispatchEvent({ type: 'change' });
    assert.ok(!fixture.canvas.children.some(child =>
      child.className === 'tree-generation-guides'
    ));
  });

  it('toggles relationship labels relative to the displayed tree person', async function() {
    const fixture = await renderTreeFixture(11083, 'descendants', 2);
    const relationshipFor = id => {
      const node = fixture.canvas.children.find(child =>
        child.dataset && String(child.dataset.id) === String(id)
      );
      const label = node && node.children.find(child => child.className === 'node-relation');
      return label ? label.textContent : null;
    };

    assert.strictEqual(fixture.relationshipLabelsToggle.checked, false);
    assert.strictEqual(relationshipFor(11083), null);

    fixture.relationshipLabelsToggle.checked = true;
    fixture.relationshipLabelsToggle.dispatchEvent({ type: 'change' });

    assert.strictEqual(relationshipFor(11083), null);
    assert.strictEqual(relationshipFor(1304), 'Бацька');
    assert.strictEqual(relationshipFor(1307), 'Маці');
    assert.strictEqual(relationshipFor(11091), 'Жонка');
    assert.strictEqual(relationshipFor(11093), 'Сын');
    assert.strictEqual(relationshipFor(11092), 'Дачка');
    assert.strictEqual(relationshipFor(16186), 'Унук');
    assert.strictEqual(relationshipFor(8624), 'Зяць');
    assert.strictEqual(relationshipFor(16807), 'Нявестка');

    fixture.relationshipLabelsToggle.checked = false;
    fixture.relationshipLabelsToggle.dispatchEvent({ type: 'change' });
    assert.strictEqual(relationshipFor(11083), null);
  });

  it('shows known marriage dates for couples when enabled', async function() {
    const fixture = await renderTreeFixture(11083, 'descendants', 2);
    const marriageLabels = () => fixture.canvas.children.filter(child =>
      child.className === 'marriage-date-label'
    );

    assert.strictEqual(fixture.marriageDatesToggle.checked, false);
    assert.deepStrictEqual(marriageLabels(), []);

    fixture.marriageDatesToggle.checked = true;
    fixture.marriageDatesToggle.dispatchEvent({ type: 'change' });

    const labelsByCouple = new Map(marriageLabels().map(label => [
      label.dataset.couple,
      label,
    ]));
    const rootMarriage = labelsByCouple.get('11083:11091');
    const parentMarriage = labelsByCouple.get('1304:1307');
    const childMarriage = labelsByCouple.get('11098:16807');
    assert.strictEqual(rootMarriage.textContent, '29.01.1889');
    assert.strictEqual(parentMarriage.textContent, '03.11.1857');
    assert.strictEqual(childMarriage.textContent, '01.07.1918');

    const { nodes } = fixture.snapshotTree();
    const root = nodes.find(node => node.id === '11083');
    const rootSpouse = nodes.find(node => node.id === '11091');
    const child = nodes.find(node => node.id === '11098');
    const childSpouse = nodes.find(node => node.id === '16807');
    const rootCx = root.left + NODE_W / 2;
    const rootSpouseCx = rootSpouse.left + NODE_W / 2;
    const childCx = child.left + NODE_W / 2;
    const childSpouseCx = childSpouse.left + NODE_W / 2;

    assert.ok(Math.abs(rootSpouseCx - rootCx) - NODE_W >= 80,
      'expected the root marriage date to have a dedicated gap');
    assert.strictEqual(numberFromCss(rootMarriage.style.cssText, 'left'), (rootCx + rootSpouseCx) / 2);
    assert.strictEqual(numberFromCss(rootMarriage.style.cssText, 'top'), root.top + NODE_H / 2 - 4);
    assert.ok(numberFromCss(rootMarriage.style.cssText, 'top') -
      numberFromCss(parentMarriage.style.cssText, 'top') > 40,
      'expected adjacent-generation marriage dates to use separate vertical lanes');

    assert.ok(Math.abs(childSpouseCx - childCx) - NODE_W >= 80,
      'expected the descendant marriage date to have a dedicated gap');
    assert.strictEqual(numberFromCss(childMarriage.style.cssText, 'left'),
      (childCx + childSpouseCx) / 2);
    assert.strictEqual(numberFromCss(childMarriage.style.cssText, 'top'),
      child.top + NODE_H / 2 - 4);

    fixture.marriageDatesToggle.checked = false;
    fixture.marriageDatesToggle.dispatchEvent({ type: 'change' });
    assert.deepStrictEqual(marriageLabels(), []);
  });

  it('renders all three #2171 husbands, including the marriage without children', async function() {
    const { nodes, lines } = await renderTreeFixture(2063, 'descendants', 1);
    const root = nodes.find(node => node.id === '2063');
    const husbands = ['867', '6835', '1225'].map(id => nodes.find(node => node.id === id));

    assert.ok(root, 'expected #2171 to render');
    assert.ok(husbands.every(Boolean), 'expected all three husbands to render');
    husbands.forEach(husband => {
      const husbandCx = husband.left + NODE_W / 2;
      const marriageY = root.top + NODE_H / 2;
      assert.ok(lines.some(line =>
        line.attributes['stroke-dasharray'] === '5,4' &&
        lineNumber(line, 'y1') === marriageY &&
        lineNumber(line, 'y2') === marriageY &&
        (lineNumber(line, 'x1') === husbandCx || lineNumber(line, 'x2') === husbandCx)
      ), `expected a marriage line to husband ${husband.id}`);
    });
  });

  it('renders all three #2171 husbands when viewing her father\'s tree', async function() {
    const { nodes } = await renderTreeFixture(6262, 'descendants', 2);
    const daughter = nodes.find(node => node.id === '2063');
    const husbands = ['867', '6835', '1225'].map(id => nodes.find(node => node.id === id));

    assert.ok(daughter, 'expected #2171 in her father\'s descendants');
    assert.ok(husbands.every(Boolean), 'expected all three of her husbands to render');
  });

  it('keeps ancestor connectors out of the #2160 grandmother card', async function() {
    const { nodes, lines } = await renderTreeFixture(11083, 'ancestors', null, { '2934': 104 });
    const grandmother = nodes.find(node => node.id === '2934');

    assert.ok(grandmother, 'expected displayed person #2160 to render');
    const crossings = lines.filter(line => lineCrossesNodeInterior(line, grandmother));
    assert.deepStrictEqual(
      crossings.map(line => ({
        x1: lineNumber(line, 'x1'),
        y1: lineNumber(line, 'y1'),
        x2: lineNumber(line, 'x2'),
        y2: lineNumber(line, 'y2'),
      })),
      [],
      'expected ancestor connectors not to cross the #2160 card'
    );
  });

  it('reserves connector space when a relationship label makes the #2160 card taller', async function() {
    const fixture = await renderTreeFixture(11083, 'ancestors', null, {
      '2934': { base: 136, withRelationship: 164 },
    });

    fixture.relationshipLabelsToggle.checked = true;
    fixture.relationshipLabelsToggle.dispatchEvent({ type: 'change' });

    const { nodes, lines } = fixture.snapshotTree();
    const grandmother = nodes.find(node => node.id === '2934');
    assert.ok(grandmother, 'expected displayed person #2160 to render');
    const crossings = lines
      .filter(line => lineCrossesNodeInterior(line, grandmother))
      .map(line => ({
        x1: lineNumber(line, 'x1'),
        y1: lineNumber(line, 'y1'),
        x2: lineNumber(line, 'x2'),
        y2: lineNumber(line, 'y2'),
      }));
    assert.deepStrictEqual(crossings, [],
      'expected relationship labels to leave a clear connector lane below #2160');
  });

  it('drops #104 third-marriage children from the third marriage segment', async function() {
    const { nodes, lines } = await renderTreeFixture(1156, 'descendants', 1);
    const root = nodes.find(node => node.id === '1156');
    const secondWife = nodes.find(node => node.id === '2640');
    const thirdWife = nodes.find(node => node.id === '12631');
    const thirdMarriageChildren = ['1388', '3200', '4329']
      .map(id => nodes.find(node => node.id === id));

    assert.ok(root && secondWife && thirdWife, 'expected #104 and all spouses to render');
    assert.ok(thirdMarriageChildren.every(Boolean), 'expected all third-marriage children to render');

    const secondWifeCx = secondWife.left + NODE_W / 2;
    const thirdWifeCx = thirdWife.left + NODE_W / 2;
    const thirdMarriageAnchorCx = (secondWifeCx + thirdWifeCx) / 2;
    const marriageY = root.top + NODE_H / 2;
    const thirdMarriageLine = lines.find(line =>
      line.attributes['stroke-dasharray'] === '5,4' &&
      lineNumber(line, 'y1') === marriageY &&
      lineNumber(line, 'y2') === marriageY &&
      Math.min(lineNumber(line, 'x1'), lineNumber(line, 'x2')) === secondWifeCx &&
      Math.max(lineNumber(line, 'x1'), lineNumber(line, 'x2')) === thirdWifeCx
    );
    const child = thirdMarriageChildren[0];
    const childCx = child.left + NODE_W / 2;
    const childLine = lines.find(line =>
      line.attributes.stroke === '#999' &&
      lineNumber(line, 'x1') === childCx &&
      lineNumber(line, 'x2') === childCx &&
      lineNumber(line, 'y2') === child.top
    );
    const familyStub = childLine && lines.find(line =>
      line.attributes.stroke === '#999' &&
      lineNumber(line, 'x1') === thirdMarriageAnchorCx &&
      lineNumber(line, 'x2') === thirdMarriageAnchorCx &&
      lineNumber(line, 'y1') === marriageY &&
      lineNumber(line, 'y2') === lineNumber(childLine, 'y1')
    );

    assert.ok(thirdMarriageLine, 'expected wife 2 and wife 3 to have their own marriage segment');
    assert.ok(childLine, 'expected a connector into a third-marriage child');
    assert.ok(familyStub, 'expected third-marriage children to drop from that segment midpoint');
    assert.ok(
      thirdMarriageAnchorCx > secondWife.left + NODE_W,
      'expected the third-marriage child line not to emerge from wife 2 card'
    );
  });

  it('keeps descendant child connectors out of spouse ~734 card', async function() {
    const { nodes, lines } = await renderTreeFixture(1156, 'descendants');
    const spouse = nodes.find(node => node.id === '734');

    assert.ok(spouse, 'expected spouse ~734 to render in the #104 tree');
    const crossings = lines.filter(line =>
      line.attributes.stroke === '#999' && lineCrossesNodeInterior(line, spouse)
    );

    assert.deepStrictEqual(
      crossings.map(line => ({
        x1: lineNumber(line, 'x1'),
        y1: lineNumber(line, 'y1'),
        x2: lineNumber(line, 'x2'),
        y2: lineNumber(line, 'y2'),
      })),
      [],
      'expected child connectors not to cross spouse ~734 card'
    );
  });

  it('keeps #2287 spouse and sibling gaps compact around every visible card', async function() {
    const { nodes } = await renderTreeFixture(1156, 'descendants');
    const secondWife = nodes.find(node => node.id === '2470');
    const spouse734 = nodes.find(node => node.id === '734');
    const prokhor = nodes.find(node => node.id === '7714');
    const prokhorWife = nodes.find(node => node.id === '8131');
    const nikolai = nodes.find(node => node.id === '7715');

    assert.ok(secondWife && spouse734, 'expected both visible spouses of #2287 to render');
    assert.ok(prokhor && prokhorWife && nikolai,
      'expected both brothers and Prokhor\'s wife to render');
    assert.strictEqual(
      spouse734.left - secondWife.left,
      NODE_W + SP_GAP,
      'expected consecutive spouse cards to use the standard spouse gap'
    );
    assert.strictEqual(
      prokhorWife.left - prokhor.left,
      NODE_W + SP_GAP,
      'expected Prokhor and his wife to use the standard spouse gap'
    );
    assert.strictEqual(
      nikolai.left - prokhorWife.left,
      NODE_W + GAP_X,
      'expected Nikolai to follow the visible spouse at the standard sibling gap'
    );
  });

  it('keeps Mavra one family gap from both adjacent siblings in #2287', async function() {
    const { nodes } = await renderTreeFixture(1162, 'descendants');
    const anna = nodes.find(node => node.id === '10559');
    const mavra = nodes.find(node => node.id === '2471');
    const sergey = nodes.find(node => node.id === '10561');

    assert.ok(anna && mavra && sergey, 'expected Mavra and both adjacent siblings to render');
    assert.strictEqual(
      mavra.left - anna.left,
      NODE_W + FAM_GAP,
      'expected the family gap between Anna and Mavra'
    );
    assert.strictEqual(
      sergey.left - mavra.left,
      NODE_W + FAM_GAP,
      'expected the family gap between Mavra and Sergey'
    );
  });

  it('keeps leaf sibling Grigory beside Trofim despite Trofim deep subtree', async function() {
    const { nodes } = await renderTreeFixture(1593, 'descendants');
    const grigory = nodes.find(node => node.id === '4834');
    const trofim = nodes.find(node => node.id === '2388');

    assert.ok(grigory && trofim, 'expected both brothers to render');
    assert.strictEqual(
      trofim.left - grigory.left,
      NODE_W + GAP_X,
      'expected a normal sibling gap when Grigory has no deeper contour'
    );
  });

  it('keeps #104 third-marriage leaves beside the preceding family', async function() {
    const { nodes } = await renderTreeFixture(1156, 'descendants');
    const griphina = nodes.find(node => node.id === '4126');
    const pelageya = nodes.find(node => node.id === '3200');

    assert.ok(griphina && pelageya, 'expected both adjacent half-sisters to render');
    assert.strictEqual(
      pelageya.left - griphina.left,
      NODE_W + FAM_GAP,
      'expected only the family gap before Pelageya'
    );
  });

  it('centers #104 packed descendant contours instead of drifting them right', async function() {
    const { nodes } = await renderTreeFixture(1156, 'descendants');
    const root = nodes.find(node => node.id === '1156');
    const descendants = nodes.filter(node => node.top > root.top);
    const descendantLeft = Math.min(...descendants.map(node => node.left));
    const descendantRight = Math.max(...descendants.map(node => node.left + NODE_W));
    const rootCx = root.left + NODE_W / 2;

    assert.strictEqual((descendantLeft + descendantRight) / 2, rootCx);
  });

  it('limits descendants mode to one descendant generation', async function() {
    const { nodes, descendantLimitOptions } = await renderTreeFixture(11083, 'descendants', 1);
    const root = nodes.find(node => node.className.includes('is-root'));
    const maxTop = Math.max(...nodes.map(node => node.top));
    const activeButton = descendantLimitOptions.children.find(button => button.className.includes('generation-limit-btn-active'));

    assert.strictEqual(activeButton.dataset.limit, '1');
    assert.ok(root, 'expected the root node to be rendered');
    assert.ok(maxTop <= root.top + ROW_H, 'expected no nodes below the children generation');
  });

  it('orders child-family blocks by oldest child birth year', async function() {
    const { nodes } = await renderTreeFixture(1160, 'descendants', 1);
    const root = nodes.find(node => node.className.includes('is-root'));
    const childRow = nodes.filter(node => node.top === root.top + ROW_H);
    const byId = new Map(childRow.map(node => [node.id, node]));

    assert.ok(byId.has('10562'), 'expected Шабан Сергей Ильин to render');
    assert.ok(byId.has('10560'), 'expected Шабан Карп Ильин to render');
    assert.ok(byId.has('7212'), 'expected Шабан Семен Ильин to render');
    assert.ok(byId.has('7712'), 'expected Павловец Ирина Ильина to render');
    assert.ok(byId.has('7713'), 'expected Павловец Елена Ильина to render');

    const sergeyLeft = byId.get('10562').left;
    for (const id of ['10560', '7212', '7712', '7713']) {
      assert.ok(sergeyLeft < byId.get(id).left, `expected Сергей to be left of child ${id}`);
    }
  });

  it('keeps child-family connector horizontals from overlapping', async function() {
    for (const rootId of [3145, 1156, 1160, 11083, 748, 508, 1658, 1593]) {
      const { lines } = await renderTreeFixture(rootId, 'descendants');
      const childHorizontals = lines.filter(line =>
        line.attributes.stroke === '#999' &&
        lineNumber(line, 'y1') === lineNumber(line, 'y2') &&
        lineNumber(line, 'x1') !== lineNumber(line, 'x2')
      );

      for (let i = 0; i < childHorizontals.length; i += 1) {
        for (let j = i + 1; j < childHorizontals.length; j += 1) {
          const a = childHorizontals[i];
          const b = childHorizontals[j];
          if (lineNumber(a, 'y1') !== lineNumber(b, 'y1')) continue;

          assert.ok(
            !horizontalSegmentsOverlap(a, b),
            `expected child connector horizontals not to overlap for root ${rootId} at y=${lineNumber(a, 'y1')}`
          );
        }
      }
    }
  });

  it('keeps child-family connector verticals from crossing horizontals', async function() {
    for (const rootId of [3145, 1964, 1156, 1160, 11083, 748, 508, 1658, 1593]) {
      const { lines } = await renderTreeFixture(rootId, 'descendants');
      const childLines = lines.filter(line => line.attributes.stroke === '#999');
      const verticals = childLines.filter(line =>
        lineNumber(line, 'x1') === lineNumber(line, 'x2') &&
        lineNumber(line, 'y1') !== lineNumber(line, 'y2')
      );
      const horizontals = childLines.filter(line =>
        lineNumber(line, 'y1') === lineNumber(line, 'y2') &&
        lineNumber(line, 'x1') !== lineNumber(line, 'x2')
      );

      for (const vertical of verticals) {
        for (const horizontal of horizontals) {
          assert.ok(
            !verticalCrossesHorizontal(vertical, horizontal),
            `expected child connector verticals not to cross horizontals for root ${rootId}`
          );
        }
      }
    }
  });

  it('draws a straight connector to a single child when it fits under the family anchor', async function() {
    const { nodes, lines } = await renderTreeFixture(235, 'descendants');
    const child = nodes.find(node => node.id === '15772');
    const childCx = child.left + NODE_W / 2;
    const childVertical = lines.find(line =>
      line.attributes.stroke === '#999' &&
      lineNumber(line, 'x1') === childCx &&
      lineNumber(line, 'x2') === childCx &&
      lineNumber(line, 'y2') === child.top
    );
    const dogleg = lines.find(line =>
      line.attributes.stroke === '#999' &&
      lineNumber(line, 'y1') === lineNumber(line, 'y2') &&
      Math.min(lineNumber(line, 'x1'), lineNumber(line, 'x2')) < childCx &&
      Math.max(lineNumber(line, 'x1'), lineNumber(line, 'x2')) === childCx
    );

    assert.ok(childVertical, 'expected a vertical connector into the single child');
    assert.ok(!dogleg, 'expected no horizontal dogleg into the single child');
  });

  it('centers an only child from an only spouse on the family child-drop anchor', async function() {
    const { nodes, lines } = await renderTreeFixture(235, 'descendants');
    const root = nodes.find(node => node.id === '235');
    const child = nodes.find(node => node.id === '15772');
    const marriageLine = lines.find(line =>
      line.attributes.stroke === '#999' &&
      line.attributes['stroke-dasharray'] === '5,4' &&
      lineNumber(line, 'y1') === root.top + NODE_H / 2 &&
      lineNumber(line, 'y2') === root.top + NODE_H / 2
    );

    const anchorCx = (lineNumber(marriageLine, 'x1') + lineNumber(marriageLine, 'x2')) / 2;
    const childCx = child.left + NODE_W / 2;

    assert.strictEqual(childCx, anchorCx);
  });

  it('allows a numeric descendants limit greater than one', async function() {
    const rootId = 748;
    const limited = await renderTreeFixture(rootId, 'descendants', 2);
    const all = await renderDescendantFixture(rootId);
    const root = limited.nodes.find(node => node.className.includes('is-root'));
    const allRoot = all.nodes.find(node => node.className.includes('is-root'));
    const maxLimitedTop = Math.max(...limited.nodes.map(node => node.top));
    const maxAllTop = Math.max(...all.nodes.map(node => node.top));

    const activeButton = limited.descendantLimitOptions.children.find(button => button.className.includes('generation-limit-btn-active'));

    assert.strictEqual(activeButton.dataset.limit, '2');
    assert.ok(root, 'expected the root node to be rendered');
    assert.ok(allRoot, 'expected the root node to be rendered in all mode');
    assert.ok(maxLimitedTop <= root.top + 2 * ROW_H, 'expected no nodes below the second descendant generation');
    assert.ok(maxAllTop - allRoot.top > 2 * ROW_H, 'expected all mode to render deeper generations');
  });

  it('does not overlap rendered people for wide real descendant trees', async function() {
    const roots = [11083, 1156, 748, 508, 1658, 1593];

    for (const rootId of roots) {
      const { nodes } = await renderDescendantFixture(rootId);
      const overlaps = [];

      for (let i = 0; i < nodes.length; i += 1) {
        for (let j = i + 1; j < nodes.length; j += 1) {
          const a = nodes[i];
          const b = nodes[j];
          const intersects =
            a.left < b.left + NODE_W &&
            a.left + NODE_W > b.left &&
            a.top < b.top + NODE_H &&
            a.top + NODE_H > b.top;
          if (intersects) overlaps.push([a.id, b.id]);
        }
      }

      assert.deepStrictEqual(overlaps, [], `expected no person-card overlaps for root ${rootId}`);
    }
  });

  it('keeps all descendant people within the computed canvas width', async function() {
    const childrenByParent = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/children.json'), 'utf8'));
    for (const rootId of [11083, 1156, 1593]) {
      const expectedDescendants = descendantsOf(rootId, childrenByParent);
      const { nodes, canvas } = await renderDescendantFixture(rootId);
      const renderedDescendants = new Set(nodes.map(node => node.id));
      const canvasWidth = numberFromCss(canvas.style.cssText, 'width');

      for (const id of expectedDescendants) {
        assert.ok(renderedDescendants.has(id), `expected descendant person ${id} to render for root ${rootId}`);
      }

      for (const node of nodes) {
        assert.ok(node.left >= 0, `expected person ${node.id} not to render left of canvas for root ${rootId}`);
        assert.ok(
          node.left + NODE_W <= canvasWidth,
          `expected person ${node.id} not to render beyond canvas width for root ${rootId}`
        );
      }
    }
  });

  it('balances #524 one-generation children against their actual family anchors', async function() {
    const { nodes } = await renderTreeFixture(6386, 'descendants', 1);
    const root = nodes.find(node => node.id === '6386');
    const spouse = nodes.find(node => node.id === '18570');
    const rootOnlyChild = nodes.find(node => node.id === '1303');
    const coupleChild = nodes.find(node => node.id === '5663');
    const center = node => node.left + NODE_W / 2;
    const rootAnchor = center(root);
    const coupleAnchor = (center(root) + center(spouse)) / 2;

    assert.strictEqual(
      center(rootOnlyChild) - rootAnchor,
      -(center(coupleChild) - coupleAnchor)
    );
    assert.strictEqual(
      center(coupleChild) - center(rootOnlyChild),
      NODE_W + FAM_GAP
    );
  });

  it('renders every known ancestor in ancestors mode without a generation cap', async function() {
    const rootId = 18157;
    const parentsByChild = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/parents.json'), 'utf8'));
    const expectedAncestors = ancestorsOf(rootId, parentsByChild);
    const { nodes } = await renderTreeFixture(rootId, 'ancestors');
    const renderedPeople = new Set(nodes.map(node => node.id));

    assert.ok(expectedAncestors.size > 64, 'fixture should exercise more than four ancestor generations');
    for (const id of expectedAncestors) {
      assert.ok(renderedPeople.has(id), `expected ancestor person ${id} to render in ancestors mode`);
    }
  });

  it('keeps ancestor skew connectors straight without duplicating parent bars', async function() {
    const { lines } = await renderTreeFixture(10536, 'ancestors');
    const parentBars = lines.filter(line =>
      line.attributes.stroke === '#aaa' &&
      lineNumber(line, 'y1') === lineNumber(line, 'y2')
    );
    const offsetHorizontals = lines.filter(line =>
      line.attributes.stroke === '#999' &&
      lineNumber(line, 'y1') === lineNumber(line, 'y2') &&
      lineNumber(line, 'x1') !== lineNumber(line, 'x2')
    );
    const offsetVerticals = lines.filter(line =>
      line.attributes.stroke === '#999' &&
      lineNumber(line, 'x1') === lineNumber(line, 'x2') &&
      lineNumber(line, 'y1') !== lineNumber(line, 'y2')
    );

    for (const parentBar of parentBars) {
      for (const offset of offsetHorizontals) {
        if (lineNumber(parentBar, 'y1') !== lineNumber(offset, 'y1')) continue;

        assert.ok(
          !horizontalSegmentsOverlap(parentBar, offset),
          'expected ancestor skew offset not to overlap the parent bar'
        );
      }
    }

    for (const offset of offsetHorizontals) {
      assert.ok(
        offsetVerticals.some(vertical =>
          lineNumber(vertical, 'x1') === lineNumber(offset, 'x2') &&
          lineNumber(vertical, 'y1') === lineNumber(offset, 'y1')
        ),
        'expected skew offset to continue as a straight vertical line from the same Y'
      );
    }
  });

  it('centers every rendered child under the midpoint of both rendered parents', async function() {
    const rootId = 10536;
    const parentsByChild = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/parents.json'), 'utf8'));
    const { nodes } = await renderTreeFixture(rootId, 'ancestors');
    const byId = new Map(nodes.map(node => [node.id, node]));

    for (const node of nodes) {
      const [fatherId, motherId] = parentsByChild[node.id] || [];
      if (!fatherId || !motherId) continue;
      const father = byId.get(String(fatherId));
      const mother = byId.get(String(motherId));
      if (!father || !mother) continue;

      const childCx = node.left + NODE_W / 2;
      const parentMid = (father.left + NODE_W / 2 + mother.left + NODE_W / 2) / 2;

      assert.strictEqual(childCx, parentMid, `expected ${node.id} to be centered under both parents`);
    }
  });

  it('renders pedigree-collapse ancestors once with visible graph connectors', async function() {
    const { nodes, lines } = await renderTreeFixture(16808, 'ancestors');
    const duplicateAncestors = ['1489', '6330', '18513', '18514'];

    for (const id of duplicateAncestors) {
      assert.strictEqual(
        nodes.filter(node => node.id === id).length,
        1,
        `expected pedigree-collapse ancestor ${id} to render once`
      );
    }

    for (const id of ['1489', '6330']) {
      const node = nodes.find(renderedNode => renderedNode.id === id);
      const cx = node.left + NODE_W / 2;
      assert.ok(
        lines.some(line =>
          line.attributes.stroke === '#999' &&
          lineNumber(line, 'x1') === cx &&
          lineNumber(line, 'x2') === cx &&
          lineNumber(line, 'y2') === node.top
        ),
        `expected pedigree-collapse ancestor ${id} to have a visible child connector`
      );
    }
  });

  it('anchors #16591 collapsed ancestors over real children with an explicit shared fork', async function() {
    const { nodes, lines, canvas } = await renderTreeFixture(16591, 'descendants', 1);
    const byId = new Map(nodes.map(node => [node.id, node]));
    const cx = id => byId.get(id).left + NODE_W / 2;

    assert.strictEqual(cx('1458'), cx('1524'), 'expected #217 above its real child #221');
    assert.notStrictEqual(cx('1458'), cx('2099'), 'expected #217 clear of unrelated #514');
    assert.strictEqual(cx('2098'), cx('2099'), 'expected #510 above its real child #514');
    assert.notStrictEqual(cx('2098'), cx('2876'), 'expected #510 clear of unrelated #550');
    assert.ok(byId.get('1458').className.includes('is-pedigree-collapse'));

    const sharedPaths = lines.filter(line =>
      line.attributes.class === 'pedigree-collapse-path' &&
      line.attributes['data-shared-ancestor-id'] === '1458'
    );
    const sharedBar = sharedPaths.find(line =>
      lineNumber(line, 'y1') === lineNumber(line, 'y2')
    );
    assert.ok(sharedBar, 'expected one visible fork joining both real #217 child branches');
    assert.strictEqual(
      Math.min(lineNumber(sharedBar, 'x1'), lineNumber(sharedBar, 'x2')),
      Math.min(cx('1524'), cx('1147'))
    );
    assert.strictEqual(
      Math.max(lineNumber(sharedBar, 'x1'), lineNumber(sharedBar, 'x2')),
      Math.max(cx('1524'), cx('1147'))
    );

    const svg = canvas.children.find(child => child.tag === 'svg');
    const sharedSegments = svg.children.filter(line =>
      line.attributes['data-shared-ancestor-id'] === '1458'
    );
    const lastHaloIndex = Math.max(...sharedSegments
      .map((line, index) => line.attributes.class === 'pedigree-collapse-halo' ? index : -1));
    const firstPathIndex = sharedSegments.findIndex(line =>
      line.attributes.class === 'pedigree-collapse-path'
    );
    assert.ok(
      lastHaloIndex < firstPathIndex,
      'expected every halo below every foreground segment so real fork junctions stay continuous'
    );
  });

  it('routes graph child branches below the parent couple bar', async function() {
    const { nodes, lines } = await renderTreeFixture(16808, 'ancestors');
    const byId = new Map(nodes.map(node => [node.id, node]));
    const fatherCx = byId.get('1489').left + NODE_W / 2;
    const motherCx = byId.get('6330').left + NODE_W / 2;
    const childCx = byId.get('1490').left + NODE_W / 2;
    const parentBar = lines.find(line =>
      line.attributes.stroke === '#aaa' &&
      lineNumber(line, 'y1') === lineNumber(line, 'y2') &&
      Math.min(lineNumber(line, 'x1'), lineNumber(line, 'x2')) === Math.min(fatherCx, motherCx) &&
      Math.max(lineNumber(line, 'x1'), lineNumber(line, 'x2')) === Math.max(fatherCx, motherCx)
    );
    const childBranch = lines.find(line =>
      line.attributes.stroke === '#999' &&
      lineNumber(line, 'y1') === lineNumber(line, 'y2') &&
      Math.min(lineNumber(line, 'x1'), lineNumber(line, 'x2')) <= childCx &&
      Math.max(lineNumber(line, 'x1'), lineNumber(line, 'x2')) >= childCx
    );

    assert.ok(parentBar, 'expected a parent couple bar between 1489 and 6330');
    assert.ok(childBranch, 'expected a horizontal child branch toward 1490');
    assert.ok(
      lineNumber(childBranch, 'y1') > lineNumber(parentBar, 'y1'),
      'expected child branch to run below the parent couple bar'
    );
  });

  it('renders every known ancestor in descendants mode without a generation cap', async function() {
    const rootId = 18157;
    const parentsByChild = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/parents.json'), 'utf8'));
    const expectedAncestors = ancestorsOf(rootId, parentsByChild);
    const { nodes } = await renderTreeFixture(rootId, 'descendants');
    const renderedPeople = new Set(nodes.map(node => node.id));

    assert.ok(expectedAncestors.size > 64, 'fixture should exercise more than four ancestor generations');
    for (const id of expectedAncestors) {
      assert.ok(renderedPeople.has(id), `expected ancestor person ${id} to render in descendants mode`);
    }
  });
});
