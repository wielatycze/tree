(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PlaceMap = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
  'use strict';

  function create({ L, container, points, onSelect, onTileError, document }) {
    const map = L.map(container, { scrollWheelZoom: false });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).on('tileerror', onTileError).addTo(map);
    const icon = selected => L.divIcon({
      className: `place-marker${selected ? ' is-selected' : ''}`,
      html: '<span></span>', iconSize: [24, 24], iconAnchor: [12, 12],
    });
    const markers = new Map();
    points.forEach(place => {
      const label = document.createElement('span');
      label.textContent = place.name;
      const marker = L.marker(place.coordinates, {
        icon: icon(false), title: place.name, alt: place.name, keyboard: true,
      }).bindTooltip(label).on('click', () => onSelect(place.id)).addTo(map);
      markers.set(place.id, marker);
    });
    function showAll() {
      if (points.length) map.fitBounds(points.map(place => place.coordinates), { padding: [30, 30], maxZoom: 12 });
      else map.setView([0, 0], 2); // No recorded positions: show the world, without a guessed location.
    }
    showAll();
    let activeId = null;
    return {
      select(id) {
        if (activeId != null && markers.has(activeId)) {
          markers.get(activeId).setIcon(icon(false)).closeTooltip();
        }
        activeId = String(id);
        const marker = markers.get(activeId);
        if (marker) {
          marker.setIcon(icon(true)).openTooltip();
          map.panTo(marker.getLatLng());
        }
      },
      showAll,
    };
  }

  return { create };
});
