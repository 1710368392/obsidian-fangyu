// 大库实测（临时脚本）：1 万 / 2 万点筛选·排序·首屏，1000 行批量写。
import { performance } from "node:perf_hooks";
import type { FangyuRoute, Place } from "../src/index/placeIndex";
import {
  buildPlaceRows, buildRouteRows, EMPTY_FILTER, filterPlaceRows, filterRouteRows,
  sortPlaceRows, sortRouteRows, windowSlice, type FilterState,
} from "../src/batch/rowModel";
import { previewBatch, applyPreview, restoreAppliedFiles, type FileIO } from "../src/batch/batchApply";

const LAYERS = ["都邑", "交通", "山川", "关隘", "经济", "文化"];
const TYPES = ["地点", "战役", "地名", "建筑", "山川"];

function mkPlaces(n: number): Place[] {
  return Array.from({ length: n }, (_, i) => {
    const multi = i % 7 === 0;
    return {
      id: `p:${i}`, path: `点/${String(i).padStart(6, "0")}.md`, title: `点${i}`, label: `地点${i}`,
      lat: 20 + (i % 400) / 10, lng: 70 + (i % 600) / 10, gLat: 0, gLng: 0,
      layer: LAYERS[i % 6], hierarchy: "", crs: "wgs84",
      start: 100 + (i % 50), end: 200 + (i % 50),
      spans: multi ? [{ start: 100 + (i % 50), end: 200 + (i % 50) }, { start: 400 + (i % 50), end: 500 + (i % 50) }] : [{ start: 100 + (i % 50), end: 200 + (i % 50) }],
      tags: [], mtime: 0, ctime: 0, weight: 1,
      source: { key: "坐标", field: "coord", index: -1 },
      style: i % 4 === 0 ? { color: "#aa0000", shape: "circle", size: 6 } : undefined,
    } as Place;
  });
}
const fms = new Map<string, any>();
const ctx = (refs: Map<string, number> = new Map()) => ({
  frontmatter: (p: string) => fms.get(p),
  routeRefs: refs, showRefs: new Map<string, number>(), brushName: (id?: string) => id ?? "",
});
const tm = <T>(fn: () => T): [number, T] => { const t = performance.now(); const v = fn(); return [performance.now() - t, v]; };

function places(n: number) {
  const ps = mkPlaces(n);
  fms.clear();
  ps.forEach((p, i) => fms.set(p.path, { 类型: TYPES[i % 5], 分组: p.layer, 坐标: [p.lat, p.lng], 存在: "100..200" }));
  const refs = new Map(ps.map((p, i) => [p.id, i % 9]));
  const [tb, rows] = tm(() => buildPlaceRows(ps, ctx(refs)));
  const f: FilterState = { ...EMPTY_FILTER, layer: "交通", issue: "multi", query: "地点1" };
  const [tf, filtered] = tm(() => filterPlaceRows(rows, f));
  const [ts, sorted] = tm(() => sortPlaceRows(filtered, { key: "routeRefs", dir: "desc" }));
  const [t1, html] = tm(() => windowSlice(sorted, 0, 600, 30, 4).map((r) => `<div>${r.name}${r.type}${r.layer}${r.existsText}${r.coordText}${r.routeRefs}${r.showRefs}</div>`).join(""));
  const [tp] = tm(() => windowSlice(sorted, 2000 * 30, 600, 30, 4));
  return { n, rows: rows.length, filtered: filtered.length, buildMs: +tb.toFixed(2), filterMs: +tf.toFixed(2), sortMs: +ts.toFixed(2), firstScreenMs: +t1.toFixed(2), jump2000Ms: +tp.toFixed(2), firstScreenHtml: html.length };
}

function routes(n: number) {
  const rs: FangyuRoute[] = Array.from({ length: n }, (_, i) => ({
    id: `r:${i}`, path: `路线/${i}.md`, title: `路线${i}`, name: `路线${i}`,
    stops: Array.from({ length: 3 + (i % 5) }, (_, k) => ({ name: `点${k}`, lat: 0, lng: 0, gLat: 0, gLng: 0, kind: "place" as const, srcIndex: k })),
    missing: i % 5, style: i % 3 ? "行军" : "航行", curve: 0, dash: "solid", arrow: "none", flow: 1, width: 2,
    start: 100, end: 200, layer: LAYERS[i % 6],
  }));
  const [tb, rows] = tm(() => buildRouteRows(rs, ctx()));
  const [tf, f] = tm(() => filterRouteRows(rows, { ...EMPTY_FILTER, issue: "missing" }));
  const [ts] = tm(() => sortRouteRows(f, { key: "missing", dir: "desc" }));
  return { n, rows: rows.length, filtered: f.length, buildMs: +tb.toFixed(2), filterMs: +tf.toFixed(2), sortMs: +ts.toFixed(2) };
}

async function write(n: number) {
  const ps = mkPlaces(n);
  fms.clear();
  ps.forEach((p, i) => fms.set(p.path, { 类型: TYPES[i % 5], 分组: p.layer, 坐标: [p.lat, p.lng], 存在: "100..200" }));
  const rows = buildPlaceRows(ps, ctx());
  const files = new Map<string, string>();
  rows.forEach((r, i) => files.set(r.path, `---\n类型: 地点\n分组: ${LAYERS[i % 6]}\n坐标: ${ps[i].lat}, ${ps[i].lng}\n存在: 100..200\n摘要: 第 ${i} 条\n---\n正文 ${i}\n`));
  const io: FileIO = {
    read: async (p) => { const v = files.get(p); if (v == null) throw new Error("no " + p); return v; },
    write: async (p, c) => { files.set(p, c); },
  };
  const t0 = performance.now();
  const pv = await previewBatch({ kind: "places", rows, placeChange: { layer: { value: "批量层" }, color: { mode: "set", value: "#123456" } } }, io);
  const tp = performance.now() - t0;
  const t1 = performance.now();
  const ap = await applyPreview(pv, io);
  const ta = performance.now() - t1;
  const t2 = performance.now();
  const un = await restoreAppliedFiles(ap.files, io, "before");
  const tu = performance.now() - t2;
  return { previewMs: +tp.toFixed(1), applyMs: +ta.toFixed(1), undoMs: +tu.toFixed(1), notes: pv.noteCount, fields: pv.fieldCount, written: ap.written, skipped: ap.skipped, restored: un.written };
}

(async () => {
  for (const n of [10000, 20000]) console.log("places", JSON.stringify(places(n)));
  for (const n of [5000, 10000]) console.log("routes", JSON.stringify(routes(n)));
  console.log("write1000", JSON.stringify(await write(1000)));
})();
