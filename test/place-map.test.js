const assert = require('assert');
const PlaceMap = require('../place-map');

function fixture(points) {
  const calls = [];
  const markers = [];
  const map = {
    fitBounds: (...args) => calls.push(['bounds', ...args]),
    setView: (...args) => calls.push(['view', ...args]),
    panTo: point => calls.push(['pan', point]),
  };
  let tileError;
  const L = {
    map: () => map,
    tileLayer(url, options) {
      calls.push(['tiles', url, options]);
      return { on(event, handler) { tileError = handler; return this; }, addTo() {} };
    },
    divIcon: options => options,
    marker(point, options) {
      const marker = {
        point, options,
        bindTooltip(label) { this.label = label; return this; },
        on(event, handler) { this.click = handler; return this; },
        addTo() { return this; },
        setIcon(icon) { this.options.icon = icon; return this; },
        openTooltip() { this.open = true; return this; },
        closeTooltip() { this.open = false; return this; },
        getLatLng() { return this.point; },
      };
      markers.push(marker);
      return marker;
    },
  };
  const controller = PlaceMap.create({
    L, container: {}, points, document: { createElement: () => ({}) },
    onSelect: id => calls.push(['select', id]), onTileError: () => calls.push(['error']),
  });
  return { controller, calls, markers, tileError: () => tileError() };
}

describe('Shared place map', function() {
  it('uses recorded positions and historical names, and opens a place when clicked', function() {
    const f = fixture([{ id: '2', name: '<Historic village>', coordinates: [54, 29] },
      { id: '3', name: 'Another village', coordinates: [55, 30] }]);
    assert.strictEqual(f.markers.length, 2);
    assert.strictEqual(f.markers[0].label.textContent, '<Historic village>');
    assert.strictEqual(f.markers[0].label.innerHTML, undefined);
    assert.strictEqual(f.markers[0].options.keyboard, true);
    f.markers[0].click();
    assert.deepStrictEqual(f.calls.at(-1), ['select', '2']);
    f.controller.select('2');
    assert.deepStrictEqual(f.calls.at(-1), ['pan', [54, 29]]);
    assert.match(f.markers[0].options.icon.className, /is-selected/);
    f.controller.select('3');
    assert.doesNotMatch(f.markers[0].options.icon.className, /is-selected/);
    assert.strictEqual(f.markers[0].open, false);
    assert.match(f.markers[1].options.icon.className, /is-selected/);
    f.controller.showAll();
    assert.deepStrictEqual(f.calls.at(-1)[1], [[54, 29], [55, 30]]);
  });

  it('renders an empty basemap without inventing pins and surfaces tile failures', function() {
    const f = fixture([]);
    assert.strictEqual(f.markers.length, 0);
    assert.deepStrictEqual(f.calls.at(-1), ['view', [0, 0], 2]);
    f.controller.select('missing');
    assert.ok(!f.calls.some(call => call[0] === 'pan'));
    f.tileError();
    assert.deepStrictEqual(f.calls.at(-1), ['error']);
  });
});
