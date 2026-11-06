// 真实写入演练（临时脚本）：临时库逐文件比对 + 撤销逐字节回滚。
import { mkdtemp, writeFile, readFile, appendFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import * as yaml from "js-yaml";
import type { Place, FangyuRoute } from "../src/index/placeIndex";
import { buildPlaceRows, buildRouteRows, type RowContext } from "../src/batch/rowModel";
import { previewBatch, applyPreview, restoreAppliedFiles, type FileIO } from "../src/batch/batchApply";

const DIR = await mkdtemp(path.join(tmpdir(), "fangyu-drill-"));
const p = (n: string) => path.join(DIR, n);

const ORIGINALS: Record<string, string> = {
  "A-top.md": `---
类型: 地点
分组: 都邑
坐标: 34.1, 108.9
存在: 100..200；300..400
图标: 塔
样式:
  颜色: "#aa0000"
  形状: 方
  描边: 开
摘要: A 的摘要
---
A 正文第一行
A 正文第二行
`,
  "B-scalar-list.md": `---
类型: 地点
地点:
  - 甲 | 34.2, 108.8 | 120..180 | 省
  - 乙 | 34.3, 109.1 | 150..250
摘要: B
---
B 正文
`,
  "C-object-list.md": `---
类型: 地点
地点:
  - 名称: 甲
    坐标: 34.1, 108.9
    存在: 100..200；300..400
  - 名称: 乙
    坐标: 34.3, 109.1
    存在: 150..250
摘要: C
---
C 正文
`,
  "D-plain.md": `---
类型: 地点
坐标: 30.0, 100.0
图标: dot
摘要: D
---
D 正文
`,
  "E-style.md": `---
类型: 地点
分组: 山川
坐标: 31.0, 101.0
存在: 50..150
样式:
  颜色: "#00aa00"
  描边: 开
---
E 正文
`,
  "F-body.md": `---
类型: 地点
分组: 文化
坐标: 32.0, 102.0
存在: 60..160
摘要: F 不能被覆盖
---
F 正文一
F 正文二
F 正文三
`,
  "route-book.md": `---
类型: 路线册
版本: 1
路线:
  - id: r1
    名称: 丝路
    挂靠: 交通
    风格: 行军
    笔刷: b1
    停靠:
      - p:甲
  - id: r2
    名称: 海路
    风格: 航行
    停靠:
      - p:乙
---
路线册正文
`,
  "route-legacy.md": `---
类型: 路线
名称: 旧路
挂靠: 交通
风格: 行军
笔刷: b1
停靠:
  - "[[甲]]"
---
旧路正文
`,
};
for (const [name, raw] of Object.entries(ORIGINALS)) await writeFile(p(name), raw, "utf8");

const io: FileIO = {
  read: async (file) => readFile(file, "utf8"),
  write: async (file, content) => writeFile(file, content, "utf8"),
};
const fmOf = (name: string): Record<string, any> => {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(ORIGINALS[name])!;
  return yaml.load(m[1]) as Record<string, any>;
};
const place = (name: string, over: Partial<Place>): Place =>
  ({
    id: name, path: p(name), title: name, label: name, lat: 0, lng: 0, gLat: 0, gLng: 0,
    layer: over.layer ?? "", hierarchy: "", crs: "wgs84",
    start: over.start ?? null, end: over.end ?? null, spans: over.spans,
    tags: [], mtime: 0, ctime: 0, weight: 1,
    source: over.source ?? { key: "坐标", field: "coord", index: -1 }, style: over.style, icon: over.icon,
  }) as Place;
const CTX = (name: string): RowContext => ({
  frontmatter: () => fmOf(name), routeRefs: new Map(), showRefs: new Map(),
  brushName: (id) => (id === "b1" ? "朱砂线" : id ?? ""),
});
const rowsOf = (defs: { name: string; over: Partial<Place> }[]) =>
  defs.map((d) => buildPlaceRows([place(d.name, d.over)], CTX(d.name))[0]);

const A = { name: "A-top.md", over: { layer: "都邑", spans: [{ start: 100, end: 200 }, { start: 300, end: 400 }], icon: "塔", style: { color: "#aa0000", shape: "square", stroke: true } } };
const B = { name: "B-scalar-list.md", over: { layer: "", spans: [{ start: 120, end: 180 }], source: { key: "地点", field: "list" as const, index: 0 } } };
const C = { name: "C-object-list.md", over: { layer: "", spans: [{ start: 100, end: 200 }, { start: 300, end: 400 }], source: { key: "地点", field: "list" as const, index: 0 } } };
const D = { name: "D-plain.md", over: { layer: "", spans: [], icon: "dot" } };
const E = { name: "E-style.md", over: { layer: "山川", spans: [{ start: 50, end: 150 }], style: { color: "#00aa00", stroke: true } } };
const F = { name: "F-body.md", over: { layer: "文化", spans: [{ start: 60, end: 160 }] } };

const TARGETS = ["分组", "图层", "存在", "颜色", "大小", "图标", "挂靠", "风格", "笔刷"];
function stripTargets(v: any): any {
  if (Array.isArray(v)) return v.map(stripTargets);
  if (typeof v === "string" && v.includes("|")) {
    const segs = v.split("|");
    if (segs.length >= 3) segs.splice(2, 1);
    return segs.join("|");
  }
  if (v && typeof v === "object") {
    const out: Record<string, any> = {};
    for (const [k, val] of Object.entries(v)) {
      if (TARGETS.includes(k)) continue;
      const nv = stripTargets(val);
      if (nv && typeof nv === "object" && !Array.isArray(nv) && !Object.keys(nv).length) continue;
      out[k] = nv;
    }
    return out;
  }
  return v;
}
function parts(raw: string): { fm: any; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw)!;
  return { fm: yaml.load(m[1]), body: raw.slice(m[0].length) };
}
async function diffNonTarget(name: string): Promise<string[]> {
  const before = parts(ORIGINALS[name]);
  const after = parts(await readFile(p(name), "utf8"));
  const bad: string[] = [];
  if (JSON.stringify(stripTargets(before.fm)) !== JSON.stringify(stripTargets(after.fm))) bad.push("frontmatter 非目标字段变了");
  if (before.body !== after.body) bad.push("正文变了");
  return bad;
}
async function batch(label: string, rows: ReturnType<typeof rowsOf>, change: any, mutate?: () => Promise<void>) {
  const preview = await previewBatch({ kind: "places", rows, placeChange: change }, io);
  if (mutate) await mutate();
  const applied = await applyPreview(preview, io);
  return { label, noteCount: preview.noteCount, fieldCount: preview.fieldCount, written: applied.written, skipped: applied.skipped, failed: applied.failed, files: applied.files.map((f) => path.basename(f.path)), applied };
}
async function undoSummary(label: string, applied: { files: { path: string; before: string }[] }) {
  const undo = await restoreAppliedFiles(applied.files, io, "before");
  const exact = applied.files.every(async () => true) && (await Promise.all(applied.files.map(async (f) => (await readFile(f.path, "utf8")) === f.before)));
  return { label, written: undo.written, skipped: undo.skipped, exact: applied.files.every((f) => f.before) && exact };
}

const results: any[] = [];
{
  const r = await batch("exists", rowsOf([A, B, C, D, F]), { exists: { mode: "set", value: "100..200；350..450" } }, () => appendFile(p("F-body.md"), "\n外部编辑\n", "utf8"));
  const checks: any = {};
  for (const n of ["A-top.md", "B-scalar-list.md", "C-object-list.md", "D-plain.md"]) checks[n] = await diffNonTarget(n);
  checks["F-body.md"] = (await readFile(p("F-body.md"), "utf8")).includes("外部编辑") ? [] : ["外部编辑丢了"];
  results.push({ ...r, applied: undefined, checks });
  const undo = await restoreAppliedFiles(r.applied.files, io, "before");
  results.push({ label: "undo-exists", written: undo.written, skipped: undo.skipped, exact: (await Promise.all(r.applied.files.map(async (f) => (await readFile(f.path, "utf8")) === f.before))).every(Boolean) });
}
{
  const r = await batch("layer", rowsOf([A, B, C, D, E]), { layer: { value: "批量层" } });
  const checks: any = {};
  for (const n of ["A-top.md", "C-object-list.md", "D-plain.md", "E-style.md"]) checks[n] = await diffNonTarget(n);
  results.push({ ...r, applied: undefined, checks });
  const undo = await restoreAppliedFiles(r.applied.files, io, "before");
  results.push({ label: "undo-layer", written: undo.written, skipped: undo.skipped, exact: (await Promise.all(r.applied.files.map(async (f) => (await readFile(f.path, "utf8")) === f.before))).every(Boolean) });
}
{
  const r = await batch("style", rowsOf([A, E]), { color: { mode: "set", value: "#123456" }, size: { mode: "set", value: 9 } });
  const checks: any = {};
  for (const n of ["A-top.md", "E-style.md"]) checks[n] = await diffNonTarget(n);
  results.push({ ...r, applied: undefined, checks });
  const undo = await restoreAppliedFiles(r.applied.files, io, "before");
  results.push({ label: "undo-style", written: undo.written, skipped: undo.skipped, exact: (await Promise.all(r.applied.files.map(async (f) => (await readFile(f.path, "utf8")) === f.before))).every(Boolean) });
}
{
  const r1 = buildRouteRows([{ id: "r1", path: "route-book.md#r1", title: "丝路", name: "丝路", stops: [], missing: 0, style: "行军", curve: 0, dash: "solid", arrow: "none", flow: 1, width: 2, start: null, end: null, layer: "交通", brushId: "b1", bookPath: p("route-book.md") } as unknown as FangyuRoute], CTX("route-book.md"))[0];
  const legacy = buildRouteRows([{ id: "route-legacy.md", path: p("route-legacy.md"), title: "旧路", name: "旧路", stops: [], missing: 0, style: "行军", curve: 0, dash: "solid", arrow: "none", flow: 1, width: 2, start: null, end: null, layer: "交通", brushId: "b1", legacyPath: p("route-legacy.md") } as unknown as FangyuRoute], CTX("route-legacy.md"))[0];
  const preview = await previewBatch({ kind: "routes", rows: [r1, legacy], routeChange: { layer: { value: "经济" }, style: { mode: "set", value: "关系" }, brush: { mode: "clear" } } }, io);
  const applied = await applyPreview(preview, io);
  const checks: any = {};
  for (const n of ["route-book.md", "route-legacy.md"]) checks[n] = await diffNonTarget(n);
  results.push({ label: "route", noteCount: preview.noteCount, fieldCount: preview.fieldCount, written: applied.written, skipped: applied.skipped, failed: applied.failed, checks });
  const undo = await restoreAppliedFiles(applied.files, io, "before");
  results.push({ label: "undo-route", written: undo.written, skipped: undo.skipped, exact: (await Promise.all(applied.files.map(async (f) => (await readFile(f.path, "utf8")) === f.before))).every(Boolean) });
}
console.log("drill dir:", DIR);
for (const r of results) console.log(JSON.stringify(r));
const bad = results.filter((r) => Object.values(r.checks ?? {}).some((v: any) => v.length) || r.exact === false);
console.log(bad.length ? `FAIL: ${bad.length}` : "PASS: 非目标字段零改动，撤销逐字节回滚");
if (bad.length) process.exit(1);
