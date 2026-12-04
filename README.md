# Fangyu · 方舆

**English** | [中文](README.zh.md)

Fangyu puts your Obsidian notes on a map and a timeline. Give a note a coordinate and it appears on the map; give it a lifespan and you can drag a year slider to see what still existed in that year.

It started as a way to record the C9 university league and grew into a general geographic–temporal note view.

> **Scope.** Fangyu draws atlases for *your own* material. It is not a general-purpose map app and not a GIS. Output priority: printable plate > shareable map package > video (the video line was removed on 2026-11-01).

Desktop only (Windows / macOS / Linux). Offline-first: the sketch map, terrain, water and gazetteer all ship with the plugin. **No API key is required** — only the online tile mode talks to the network.

---

## Features

**Base maps & offline data**
- Two base maps: an offline paper-toned **sketch map** (default) and **AMap** raster tiles for checking real locations.
- Boundary levels off / province / city / county, default off.
- **Offline terrain hillshading** computed from public-domain elevation, global with extra detail over China, for both globe and flat views. No network. Adjustable strength.
- **Offline water** from Natural Earth 1:10m rivers and lakes: vector, crisp at any zoom, detail scaling with zoom, lake shading that follows the shoreline.
- **Historical polities (v2)**: 18 keyframes for China (3000 BCE – 1820 CE) and 9 coarse frames for the world. Regime fills, four line semantics, legend, regime labels, editable colours, freehand masks. Simplified illustration, **not academic borders.**

**Places & layers**
- Coordinates in frontmatter, several places per note, layers that drive colour and visibility.
- Hierarchy aggregation (country → province → city) with labelled bubbles and click-through.
- Per-place style overrides and 60+ icons.
- Place inspector: existence segments, aliases, sources, inbound references from routes and shows.
- Batch geocoding against a bundled 36,000-entry Chinese gazetteer, human-in-the-loop.

**Time**
- `存在:` ranges; points outside the current year fade to a grey trace, labels included.
- Time-difference ghosting, a single playhead driving appear / vanish / pulse, fixed time base (`1s = N years`).
- Year range selection, view bookmarks, and deep links (`obsidian://fangyu?year=...&place=...`).

**Routes**
- A route is a directed polyline through at least two anchors, stored in route books (many routes per note).
- Route brushes: line type, arrow, flow, texture, taper, casing, glow.
- Route studio with per-segment scope and batch operations (reverse / copy / split / merge / insert stops).
- Battle choreography (`交战:`), route growth driven by the playhead, skeleton + skin + animation layers.

**Shows**
- A show book (演出册) holds scenes; the stage edits tracks, clips, camera moves, text layers, per-clip keyframes, procedural sound effects and screen effects.
- Demo mode with chapter progress.
- Rendering order and timing are stored in `方舆/演出/` (v1), never written back into the note.

**Export & sharing**
- PNG export, print plate export, batch and sheet export, narrative export 2.0 with deep links per chapter and place.
- `.fangyu` map packages carry assets, looks and show order.

**Data safety**
- `方舆/earth.yaml` is the single source of truth for markers (on by default), with field-level validation and a fallback to note frontmatter on structural errors.
- Every batch write leaves a copy of the original note under `.fangyu-data/备份/notes`; one command restores the latest batch.
- Undo / redo for everything that edits note content.
- Everything stays on your machine; no coordinates are uploaded.

---

## Install

Desktop only. The plugin ships as `main.js`, `manifest.json`, `styles.css` and the `data/` folder.

**From source**

```bash
npm install
npm run build
```

Then copy `main.js`, `manifest.json`, `styles.css` and `data/` into `<your vault>/.obsidian/plugins/fangyu/` and enable Fangyu in Obsidian.

**While developing this repo**

```bash
npm install
npm run deploy      # build + sync to the vault below
```

The default deploy target is `D:/ObsidianWork/one`; override it with `FANGYU_VAULT`:

```bash
FANGYU_VAULT="D:/other-vault" npm run deploy
```

`data/` is required for the offline features and must be copied alongside the bundle:

| Path | Contents | Missing it means |
|---|---|---|
| `data/gazetteer.json` | 36k Chinese place names (~1.2 MB) | batch geocoding unavailable |
| `data/presets/` | bundled *Three Kingdoms* asset pack | the preset browser reports a missing pack |
| `data/water/water.json` | rivers and lakes (~2.5 MB) | water layer empty |
| `data/terrain/` | terrain hillshading tiles | terrain layer empty |

---

## Note fields

Everything lives in frontmatter. Keys have English aliases.

```yaml
---
类型: 地点
坐标: 30.9046, 111.2758      # latitude, longitude; also [30.9,111.2] / {lat,lng} / full-width comma
坐标系: wgs84                 # default wgs84; use gcj02 for coordinates copied from AMap/Tencent
图层: 文化场馆                # colour and shape; any name (legacy 分组: still works)
层级: 中国/湖北/宜昌/秭归     # slash-separated, drives aggregation
存在: 1900..                  # 1900.. / 2019..2024 / 1406 / -221..1912 / 1937-08..1937-11
---
```

Several places in one note:

```yaml
地点:
  - 敦煌莫高窟 | 40.0420, 94.8090 | 366.. | 中国/甘肃/敦煌
  - 云冈石窟 | 40.1090, 113.1220 | 460.. | 中国/山西/大同
```

The format is `name | lat, lng | existence | hierarchy`; the last two parts are optional.

Routes live in route books:

```yaml
---
类型: 路线册
路线:
  - id: r7k3
    名称: 关羽北伐
    停靠:
      - "[[襄阳]]"
      - 樊城 | 32.0420, 112.1400 | 219-07
    笔刷: march
    风格: 进攻
    存在: 219-07..219-12
---
```

Full field reference: [`docs/01-数据模型.md`](docs/01-数据模型.md) and [`docs/schema-v1.md`](docs/schema-v1.md). The engineering docs under `docs/` are written in Chinese.

---

## Development

```bash
npx tsc --noEmit    # required before committing; esbuild does not type-check
npm test            # logic tests (node, output to the system temp dir)
npm run build       # bundle to main.js
npm run deploy      # build + copy bundle and data/ into the vault
```

`main.js` is a build artifact and is not tracked; create it with `npm run build` or grab it from a release.

Conventions:

- UI and interaction changes must be checked in a real Obsidian window; a green test suite does not prove the visual result.
- Deployment is not activation: Obsidian reads `main.js` once at startup and a running plugin writes its in-memory settings back to `data.json`, so reload after deploying.
- Verification scripts never touch real notes: use a throwaway folder and restore every state you change (settings, selection, camera, layer locks).

---

## Data sources

| Data | Source | Licence |
|---|---|---|
| China outline (sketch map) | DataV.GeoAtlas `100000_full.json` | simplified only, no redrawing |
| World outline 110m / 10m | Natural Earth | public domain |
| Foreign admin-1 / admin-2 | Natural Earth 10m admin-1, GADM | see upstream terms |
| Foreign admin units (183 countries) | geoBoundaries gbOpen | CC BY 4.0 |
| Historical polities | drawn by this project | CC0-1.0 |
| Water | Natural Earth 1:10m rivers / lakes | public domain |
| Online tiles | AMap raster tiles | AMap terms |
| Gazetteer | Wikidata (via QLever) | CC0 |
| Marker icons | Phosphor Icons, fill variant | MIT |
| Sample images | Wikimedia Commons | CC BY-SA 4.0 / CC BY 3.0 |

---

## Known limitations

- Desktop only; no mobile or touch adaptation.
- Not a general map, no POI search, navigation or GIS analysis.
- No self-drawn borders or disputed-area annotation; modern borders follow the national standard.
- Historical polities are coarse time slices, not academic boundaries, and stop at 1820 for China.
- Undo covers note-content edits (coordinates, styles, stop order, route-book batch edits, battles) but **not** note creation or deletion.
- Custom image worlds stretch non-square images and support no georeferencing.
- Video recording and frame-sequence export were removed on 2026-11-01; sharing goes through map packages.
- Show sound effects are procedurally synthesised, not samples, and cannot be exported as audio.
- Screen effects are an overlay: PNG and plate exports contain the canvas map only.

The Chinese README carries the complete capability table, design notes and boundaries: [`README.zh.md`](README.zh.md).

---

## License

Code is released under the [MIT License](LICENSE). Bundled data keeps its own licence, listed above; historical polity packs are CC0-1.0.
