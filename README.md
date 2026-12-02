# Вяляцічы і воласць

Static genealogy browser for the Veliatychi database. It is designed for GitHub Pages and requires no application server or package installation in production.

## Pages

- `index.html` renders ancestor, descendant, and common-ancestor trees.
- `people.html` renders the searchable and sortable people directory in incremental DOM batches.
- `places.html` browses place hierarchies and associated people. Place names in trees and the directory link here; `places.html#<place-id>` links directly to a place.

All pages fetch generated JSON from `data/`. Person URLs use a public display ID when one exists and `~<database-id>` otherwise.

Examples:

```text
index.html#494
index.html#~16591
index.html?mode=ancestors#494
index.html?compare=~16591,~17605
people.html
```

Descendants mode is the default and is intentionally omitted from its canonical URL.

## Development

Requirements:

- Node.js 22.12 or newer for tests
- Python 3 for exporting SQLite data
- A static HTTP server for local browser testing; opening the HTML directly will not allow JSON requests in most browsers

Install and test:

```bash
npm ci
npm test
```

Serve the repository root with any static server, then open `index.html`, `people.html`, or `places.html`. For example:

```bash
python -m http.server 8000
```

## Data Export

`data/tree.sqlite3` is the source database. Regenerate browser data with:

```bash
python export.py
```

The exporter accepts optional paths:

```bash
DB_PATH=/path/to/tree.sqlite3 OUT_DIR=/path/to/output python export.py
```

Generated files:

| File | Purpose |
| --- | --- |
| `si.json` | Compact person/search records |
| `parents.json` | Parents keyed by child |
| `children.json` | Children keyed by parent |
| `marriages.json` | Spouses, marriage dates, and couple children |
| `places.json` | Person places |
| `place-details.json` | Place IDs, parent hierarchy, optional coordinates, person-place IDs, and people grouped by residence or life event |
| `nums.json` | Public display IDs |
| `births.json` | Birth dates |
| `deaths.json` | Death dates |
| `notes.json` | Full person comments (field 89), preserving Unicode text and line breaks |

Dates use compact arrays. Exact values are `[year, month, day]`; qualified values append a type (`1` approximate, `2` before, `3` after), and type `4` also appends the second `[year, month, day]` for a range.

The tree page loads its independent data files concurrently and builds in-memory indexes for person and public-ID lookups. The directory keeps all searchable records in memory but renders only 200 table rows at a time.

Place pages keep database place IDs distinct even when names repeat. The starting view shows only top-level places, with expandable nested branches. Search retains matching places inside their ancestor branches. People can be filtered by residence, birth, marriage, death, and burial, optionally including descendant places. Residence combines the person's residence field (`ValuesLinks`, `rec_table=13`, `f_id=63`) with residence events, counting each person once per place. Event lists contain only the event's main subjects, not parents or witnesses. Missing event records are shown as empty results.

A shared map is always displayed below the hierarchy and above the people list. It keeps all coordinate-bearing places on one map; clicking a marker opens that place's hierarchy and people. Historical names are retained on the markers. There is no name lookup or geocoding. The exporter reads `ValuesCoords` records with `rec_table=14`: field `97` is latitude and field `98` is longitude (confirmed by Agelong Tree locale keys `623`/`624`). Complete, finite numeric `fcoord` pairs within geographic limits become `coordinates: [latitude, longitude]`. Missing or invalid pairs produce no marker and do not inherit a parent's position. The current database contains no coordinates; after adding them in the source application, run `python export.py` to populate the map.

The map uses locally vendored [Leaflet 1.9.4](https://leafletjs.com/reference-1.9.4.html), with its license in `vendor/leaflet/LICENSE`. Modern background tiles load from OpenStreetMap with visible attribution and normal browser caching, following its [tile usage policy](https://operations.osmfoundation.org/policies/tiles/). Include `vendor/leaflet/` in static deployments. Tile failures leave hierarchy browsing and people lists available.

## Architecture

- `tree.js` coordinates data loading, URL state, interaction, and rendering.
- `descendant-layout.js` contains descendant contour packing and connector-lane logic.
- `common-ancestor-layout.js` builds and lays out minimal common-ancestor graphs.
- `tree-layout.js` contains small shared positioning rules.
- `people-list.js` contains pure row creation, filtering, and sorting logic.
- `people.js` owns directory-page DOM behavior and incremental rendering.
- `export_places.py` exports the hierarchy and event-specific associations; validate it with `python -m unittest discover -s test -p '*_test.py'`.
- `export_notes.py` exports the full UTF-8 comment from `ValuesStr.vblob`, falling back to `vstr` when necessary. The tree's bottom detail panel displays it as plain text and hides the section for people without notes.
- `place-data.js` contains hierarchy traversal and deduplicated person grouping; `places.js` renders the place browser and batches person results.
- `place-map.js` owns the shared map, marker selection, and view controls.

Layout modules and list transformations are kept independent of the DOM and tested directly. `test/descendant-render.integration.test.js` exercises the real generated data against the browser renderer using a lightweight DOM fixture.

## Deployment

GitHub Pages can publish the repository root directly. `.github/workflows/test.yml` runs the full suite on pushes and pull requests. `.github/workflows/export.yml` regenerates and commits JSON when the SQLite database or exporter changes.

For the planned private-source/public-artifact split, follow
[`TWO_REPO_SETUP.md`](TWO_REPO_SETUP.md). It includes owner instructions, a
copyable future-agent prompt, deployment boundaries, and a workflow template.

The default person is configured as `CONFIG.homeId` near the top of `tree.js`.
