// 第 68 组：点表 / 路线表全量批量编辑（筛选、多选、值构造、多段写回、冲突跳过、整批撤销、只改目标字段）。
import type { FangyuRoute, Place } from "../src/index/placeIndex";
import {
  allSelected,
  buildPlaceRows,
  buildRouteRows,
  EMPTY_FILTER,
  filterPlaceRows,
  filterRouteRows,
  selectAllKeys,
  sortPlaceRows,
  sortRouteRows,
  toggleSelection,
  windowSlice,
  type PlaceRow,
  type RouteRow,
  type RowContext,
} from "../src/batch/rowModel";
import { buildPlaceChange, buildRouteChange, type PlaceChangeInput } from "../src/batch/changeSet";
import {
  patchPlaceRaw,
  patchRouteRaw,
  placeDiffs,
  routeDiffs,
  validatePlaceChange,
  validateRouteChange,
} from "../src/batch/patchNotes";
import {
  applyPreview,
  previewBatch,
  restoreAppliedFiles,
  type FileIO,
  type BatchRequest,
} from "../src/batch/batchApply";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

function changedLineIdx(a: string, b: string): number[] {
  const la = a.split(/\r?\n/);
  const lb = b.split(/\r?\n/);
  const out: number[] = [];
  const max = Math.max(la.length, lb.length);
  for (let i = 0; i < max; i++) if (la[i] !== lb[i]) out.push(i);
  return out;
}

/** 去掉命中 predicate 的行之后，其余行逐行完全相同（应对插入/删除造成的行号漂移）。 */
function sameExceptLines(a: string, b: string, drop: (line: string) => boolean): boolean {
  const fa = a.split(/\r?\n/).filter((l) => !drop(l));
  const fb = b.split(/\r?\n/).filter((l) => !drop(l));
  return fa.length === fb.length && fa.every((l, i) => l === fb[i]);
}

function memoryIO(files: Map<string, string>): FileIO & { files: Map<string, string> } {
  return {
    files,
    read: async (p: string) => {
      if (!files.has(p)) throw new Error(`no file ${p}`);
      return files.get(p)!;
    },
    write: async (p: string, c: string) => {
      files.set(p, c);
    },
  };
}

function mkPlace(id: string, path: string, over: Partial<Place> = {}): Place {
  return {
    id,
    path,
    title: over.title ?? path.replace(/\.md$/, ""),
    label: over.label ?? id,
    lat: over.lat ?? 0,
    lng: over.lng ?? 0,
    gLat: 0,
    gLng: 0,
    layer: over.layer ?? "",
    hierarchy: "",
    crs: "wgs84",
    start: over.start ?? null,
    end: over.end ?? null,
    spans: over.spans,
    tags: [],
    mtime: 0,
    ctime: 0,
    weight: 1,
    source: over.source ?? { key: "坐标", field: "coord", index: -1 },
    style: over.style,
    icon: over.icon,
  } as Place;
}

function mkRoute(id: string, over: Partial<FangyuRoute> = {}): FangyuRoute {
  return {
    id,
    path: over.path ?? id,
    title: over.name ?? id,
    name: over.name ?? id,
    stops: over.stops ?? [],
    missing: over.missing ?? 0,
    stopSlots: over.stopSlots,
    style: over.style ?? "行军",
    curve: 0,
    dash: "solid",
    arrow: "none",
    flow: 1,
    width: 2,
    start: over.start ?? null,
    end: over.end ?? null,
    layer: over.layer,
    brushId: over.brushId,
    bookPath: over.bookPath,
    legacyPath: over.legacyPath,
  } as FangyuRoute;
}

const CTX: RowContext = {
  frontmatter: () => undefined,
  routeRefs: new Map(),
  showRefs: new Map(),
  brushName: (id) => (id === "b1" ? "朱砂线" : id ?? ""),
};

// ── ① 筛选组合 / 排序 / 多选 / 虚拟窗口 ─────────────────────────────────
{
  const p1 = mkPlace("p:甲", "甲.md", { label: "甲", layer: "都邑", spans: [{ start: 100, end: 200 }] });
  const p2 = mkPlace("p:乙", "乙.md", { label: "乙", layer: "交通", spans: [{ start: 300, end: 400 }, { start: 500, end: 600 }] });
  const p3 = mkPlace("p:丙", "丙.md", { label: "丙", layer: "都邑", spans: [{ start: null, end: null }] });
  const p4 = mkPlace("p:丁", "丁.md", { label: "丁", layer: "交通", spans: [{ start: 700, end: 800 }, { start: 900, end: 1000 }] });
  const fm: Record<string, any> = {
    "甲.md": { 类型: "地点", 分组: "都邑", 存在: "100..200" },
    "乙.md": { 类型: "战役", 分组: "交通", 存在: "300..400；500..600" },
    "丙.md": { 类型: "地点", 分组: "都邑" },
    "丁.md": { 类型: "地点", 分组: "交通", 存在: "700..800；900..1000" },
  };
  const rows = buildPlaceRows([p1, p2, p3, p4], {
    frontmatter: (path) => fm[path],
    routeRefs: new Map([["p:甲", 2], ["p:乙", 1]]),
    showRefs: new Map([["p:甲", 3]]),
  });

  const by = new Map(rows.map((r) => [r.key, r]));
  ok(by.get("p:甲")!.type === "地点", "类型取 frontmatter 原值");
  ok(by.get("p:乙")!.type === "战役", "类型可多值");
  ok(by.get("p:乙")!.multi, "多段识别");
  ok(by.get("p:乙")!.existsText.includes("；"), "多段存在原文保留", by.get("p:乙")!.existsText);
  ok(by.get("p:丙")!.hasYears === false, "无年代识别");
  ok(by.get("p:甲")!.routeRefs === 2 && by.get("p:甲")!.showRefs === 3, "引用计数");

  const f1 = { ...EMPTY_FILTER, layer: "交通", issue: "multi", query: "乙" };
  const hit = filterPlaceRows(rows, f1);
  ok(hit.length === 1 && hit[0].key === "p:乙", "图层 + 问题 + 关键字组合筛选", String(hit.length));

  const f2 = { ...EMPTY_FILTER, years: "none" as const };
  ok(filterPlaceRows(rows, f2).length === 1, "无年代筛选");

  const f3 = { ...EMPTY_FILTER, type: "战役" };
  ok(filterPlaceRows(rows, f3).length === 1, "类型筛选");

  const f4 = { ...EMPTY_FILTER, issue: "multi" };
  ok(filterPlaceRows(rows, f4).length === 2, "有多段筛选");

  const sorted = sortPlaceRows(rows, { key: "routeRefs", dir: "desc" });
  ok(sorted[0].key === "p:甲", "按路线引用降序");
  const sorted2 = sortPlaceRows(rows, { key: "exists", dir: "asc" });
  ok(sorted2[0].key === "p:甲", "按存在起始升序", sorted2[0].key);
  ok(sorted2[sorted2.length - 1].key === "p:丙", "无年代排在最后");

  ok(windowSlice(rows, 0, 60, 30, 1).length === 3, "虚拟窗口只取可视行 + overscan");
  ok(windowSlice(rows, 30, 30, 30, 2)[0].key === "p:甲", "虚拟窗口带 overscan 从 0 起");

  const sel = new Set<string>();
  toggleSelection(sel, "p:甲", true);
  toggleSelection(sel, "p:乙", true);
  toggleSelection(sel, "p:甲", false);
  ok(sel.size === 1 && sel.has("p:乙"), "多选开关");
  selectAllKeys(filterPlaceRows(rows, { ...EMPTY_FILTER, layer: "交通" }), sel);
  ok(sel.size === 2, "全选当前筛选结果只加不改其它已选");
  ok(allSelected(filterPlaceRows(rows, { ...EMPTY_FILTER, layer: "交通" }), sel), "全选状态判定");
}

{
  const r1 = mkRoute("r:一", { name: "一", layer: "交通", style: "行军", brushId: "b1", start: 100, end: 200, missing: 2, stopSlots: [{ kind: "missing", srcIndex: 0, name: "缺口", raw: "[[不存在]]" }] });
  const r2 = mkRoute("r:二", { name: "二", layer: "交通", style: "航行", start: null, end: null });
  const r3 = mkRoute("r:三", { name: "三", layer: "都邑", style: "关系", start: 300, end: 400, missing: 1, stopSlots: [{ kind: "missing", srcIndex: 0, name: "缺站" }] });
  const rows = buildRouteRows([r1, r2, r3], CTX);
  const by = new Map(rows.map((r) => [r.key, r]));
  ok(by.get("r:一")!.brushName === "朱砂线", "笔刷名映射");
  ok(by.get("r:一")!.brokenRefs === 1, "引用失效（[[...]] 未解析）");
  ok(by.get("r:三")!.brokenRefs === 0, "普通缺站不算引用失效");
  ok(by.get("r:一")!.yearsText.includes("–"), "起止年展示", by.get("r:一")!.yearsText);

  ok(filterRouteRows(rows, { ...EMPTY_FILTER, issue: "missing" }).length === 2, "有缺站筛选");
  ok(filterRouteRows(rows, { ...EMPTY_FILTER, issue: "broken" }).length === 1, "引用失效筛选");
  ok(filterRouteRows(rows, { ...EMPTY_FILTER, years: "none" }).length === 1, "路线无年代筛选");
  ok(filterRouteRows(rows, { ...EMPTY_FILTER, query: "朱砂" }).length === 1, "路线按笔刷名搜索");
  ok(sortRouteRows(rows, { key: "missing", dir: "desc" })[0].key === "r:一", "按缺站数排序");
}

// ── ② 批量值构造 / 校验 ─────────────────────────────────────────────────
{
  const base: PlaceChangeInput = {
    layerMode: "",
    layer: "",
    typeMode: "",
    type: "",
    existsMode: "",
    exists: "",
    colorMode: "",
    color: "",
    shapeMode: "",
    shape: "",
    sizeMode: "",
    size: "",
    opacityMode: "",
    opacity: "",
    labelSizeMode: "",
    labelSize: "",
    iconMode: "",
    icon: "",
    allowCollapse: false,
  };
  const c = buildPlaceChange({ ...base, layerMode: "set", layer: " 都邑 ", existsMode: "set", exists: " 100..200；300..400 ", colorMode: "clear" });
  ok(c.layer?.value === "都邑", "图层值 trim");
  ok(c.exists?.mode === "set" && String((c.exists as any).value).includes("；"), "多段存在值原样构造");
  ok(c.color?.mode === "clear", "清除模式构造");
  ok(c.allowCollapse === false, "默认不合并多段");
  ok(Object.keys(buildPlaceChange(base)).length === 1, "全不修改时只带 allowCollapse");

  const rc = buildRouteChange({ layerMode: "set", layer: " 交通 ", styleMode: "clear", style: "", brushMode: "set", brush: "b1" });
  ok(rc.layer?.value === "交通" && rc.style?.mode === "clear" && rc.brush?.mode === "set", "路线批量值构造");

  ok(validatePlaceChange({ exists: { mode: "set", value: "100..200；300..400" } }).length === 0, "合法多段值通过");
  ok(validatePlaceChange({ exists: { mode: "set", value: "100.." } }).length === 0, "开放结尾通过");
  const bad = validatePlaceChange({ exists: { mode: "set", value: "abc" }, color: { mode: "set", value: "red" }, size: { mode: "set", value: 99 } });
  ok(bad.length === 3, "非法存在 / 颜色 / 大小逐条报错", bad.join(" | "));
  ok(validateRouteChange({ layer: { value: "" } }).length === 1, "空图层报错");
}

// ── ③ 写回：只改目标字段 / 多段 / 列表项 ─────────────────────────────────
const NOTE_A = `---
类型: 地点
分组: 都邑
坐标: 34.1, 108.9
存在: 100..200；300..400
图标: 塔
样式:
  颜色: "#aa0000"
  形状: 方
  描边: 开
地点:
  - 甲 | 34.2, 108.8 | 120..180 | 省
  - 乙 | 34.3, 109.1 | 150..250
---

正文第一行
正文第二行
`;

{
  const fm = { 类型: "地点", 分组: "都邑", 坐标: [34.1, 108.9], 存在: "100..200；300..400", 图标: "塔", 样式: { 颜色: "#aa0000", 形状: "方", 描边: "开" }, 地点: ["甲 | 34.2, 108.8 | 120..180 | 省", "乙 | 34.3, 109.1 | 150..250"] } as any;
  const p0 = mkPlace("p:a0", "甲.md", { label: "甲", layer: "都邑", spans: [{ start: 100, end: 200 }, { start: 300, end: 400 }], source: { key: "坐标", field: "coord", index: -1 }, icon: "塔", style: { color: "#aa0000", shape: "square", stroke: true } });
  const p1 = mkPlace("p:a1", "甲.md", { label: "甲", layer: "都邑", spans: [{ start: 120, end: 180 }], source: { key: "地点", field: "list", index: 0 } });
  const rows = buildPlaceRows([p0, p1], { ...CTX, frontmatter: (p) => (p === "甲.md" ? fm : undefined) });
  ok(rows[1].existsText === "120..180", "列表项存在原文");
  ok(rows[0].existsText.includes("；"), "顶层多段存在原文");

  const r = patchPlaceRaw(NOTE_A, rows[0], { exists: { mode: "set", value: "100..200；350..450" } });
  ok(!r.blocked, "顶层多段存在可写");
  const changed = changedLineIdx(NOTE_A, r.raw);
  ok(changed.length === 1, "多段写回只改一行", changed.join(","));
  ok(r.raw.split(/\r?\n/)[changed[0]] === "存在: 100..200；350..450", "多段没有被压成单段", r.raw.split(/\r?\n/)[changed[0]]);
  ok(r.raw.includes("  - 甲 | 34.2, 108.8 | 120..180 | 省"), "列表项原样保留");

  const r2 = patchPlaceRaw(NOTE_A, rows[1], { exists: { mode: "set", value: "130..190" } });
  ok(!r2.blocked, "列表项存在可写");
  const ch2 = changedLineIdx(NOTE_A, r2.raw);
  ok(ch2.length === 1, "列表项只改自己那行", ch2.join(","));
  ok(r2.raw.split(/\r?\n/)[ch2[0]].includes("130..190"), "第三段被替换");
  ok(r2.raw.includes("存在: 100..200；300..400"), "顶层存在不受影响");

  const r3 = patchPlaceRaw(NOTE_A, rows[1], { layer: { value: "交通" } });
  ok(!!r3.blocked && r3.raw === NOTE_A, "单行地点改图层逐条跳过并给原因", r3.blocked);

  const r4 = patchPlaceRaw(NOTE_A, rows[0], { color: { mode: "set", value: "#00ff00" }, size: { mode: "set", value: 12 } });
  ok(sameExceptLines(NOTE_A, r4.raw, (l) => /^\s*(颜色|大小)\s*[:：]/.test(l)), "改颜色 + 新增大小：其余行逐行原样");
  ok(r4.raw.includes('  颜色: "#00ff00"'), "颜色改为新值");
  ok(r4.raw.includes('  形状: 方') && r4.raw.includes("  描边: 开"), "其它样式子键原样");
  ok(r4.raw.includes('  大小: 12'), "新增大小键");

  const r5 = patchPlaceRaw(NOTE_A, rows[0], { icon: { mode: "clear" } });
  ok(sameExceptLines(NOTE_A, r5.raw, (l) => /^\s*(图标|icon)\s*[:：]/.test(l)), "清图标：其余行逐行原样");
  ok(!r5.raw.includes("图标:"), "图标两处都清掉");
  ok(r5.raw.includes("样式:"), "样式块还有其它键时不整块删");
}

const NOTE_B = `---
类型: 地点
地点:
  - 名称: 甲
    坐标: 34.1, 108.9
    存在: 100..200；300..400
  - 名称: 乙
    坐标: 34.3, 109.1
    存在: 150..250
---
`;
{
  const fm = { 类型: "地点", 地点: [{ 名称: "甲", 坐标: [34.1, 108.9], 存在: "100..200；300..400" }, { 名称: "乙", 坐标: [34.3, 109.1], 存在: "150..250" }] } as any;
  const rows = buildPlaceRows(
    [
      mkPlace("p:b0", "乙.md", { label: "甲", layer: "", spans: [{ start: 100, end: 200 }, { start: 300, end: 400 }], source: { key: "地点", field: "list", index: 0 } }),
      mkPlace("p:b1", "乙.md", { label: "乙", layer: "", spans: [{ start: 150, end: 250 }], source: { key: "地点", field: "list", index: 1 } }),
    ],
    { ...CTX, frontmatter: () => fm }
  );
  const r0 = patchPlaceRaw(NOTE_B, rows[0], { layer: { value: "都邑" }, exists: { mode: "set", value: "100..200；310..330" } });
  ok(!r0.blocked, "对象列表项可写图层与多段存在");
  ok(r0.raw.includes("    分组: 都邑"), "图层插在条目内（沿用已有键名 分组）");
  ok(r0.raw.includes("    存在: 100..200；310..330"), "多段存在写在条目内");
  const r1 = patchPlaceRaw(r0.raw, rows[1], { exists: { mode: "set", value: "160..260" } });
  ok(r1.raw.includes("  - 名称: 乙") && r1.raw.includes("    坐标: 34.3, 109.1"), "另一条目的名称/坐标原样");
  ok(sameExceptLines(NOTE_B, r1.raw, (l) => /^\s*(分组|图层|存在)\s*[:：]/.test(l)), "对象列表：其余行逐行原样");
}

// ── ④ 预览 / 冲突跳过 / 实际写入计数 ─────────────────────────────────────
const NOTE_C = `---
类型: 地点
分组: 都邑
坐标: 34.1, 108.9
存在: 100..200
---
`;
{
  const p = mkPlace("p:c", "丙.md", { layer: "都邑", spans: [{ start: 100, end: 200 }] });
  const row = buildPlaceRows([p], { ...CTX, frontmatter: () => ({ 类型: "地点", 分组: "都邑", 存在: "100..200" }) })[0];
  const files = new Map([["丙.md", NOTE_C]]);
  const io = memoryIO(files);
  const preview = await previewBatch({ kind: "places", rows: [row], placeChange: { exists: { mode: "set", value: "120..220" } } }, io);
  ok(preview.noteCount === 1 && preview.fieldCount === 1, "预览给出受影响笔记与字段数");
  ok(preview.rows[0].fields[0].oldText === "100..200" && preview.rows[0].fields[0].newText === "120..220", "预览逐行旧值 → 新值");
  ok(preview.files[0].before === NOTE_C, "预览捕获写前基线");

  const result = await applyPreview(preview, io);
  ok(result.written === 1 && result.skipped === 0 && result.failed === 0, "实际写入 1 行", `${result.written}/${result.skipped}/${result.failed}`);
  ok(files.get("丙.md") === NOTE_C.replace("存在: 100..200", "存在: 120..220"), "写入内容正确");
  ok(result.files.length === 1 && result.files[0].before === NOTE_C, "撤销数据带写前字节");
}
{
  const p = mkPlace("p:d", "丁.md", { layer: "都邑", spans: [{ start: 100, end: 200 }] });
  const row = buildPlaceRows([p], { ...CTX, frontmatter: () => ({ 类型: "地点", 分组: "都邑", 存在: "100..200" }) })[0];
  const files = new Map([["丁.md", NOTE_C]]);
  const io = memoryIO(files);
  const preview = await previewBatch({ kind: "places", rows: [row], placeChange: { layer: { value: "交通" } } }, io);
  // 模拟预览后其它设备改了文件
  files.set("丁.md", NOTE_C + "\n外部追加\n");
  const result = await applyPreview(preview, io);
  ok(result.written === 0 && result.conflictRows === 1 && result.skipped === 1, "预览后被改 → 跳过该行");
  ok(!!result.rows[0].reason?.includes("文件内容已变"), "冲突原因写明", result.rows[0].reason);
  ok(files.get("丁.md")!.includes("外部追加"), "冲突时绝不覆盖");
}
{
  // 冲突 + 正常文件混合：只跳过变过的那篇
  const a = mkPlace("p:e1", "戊1.md", { layer: "都邑", spans: [{ start: 100, end: 200 }] });
  const b = mkPlace("p:e2", "戊2.md", { layer: "都邑", spans: [{ start: 100, end: 200 }] });
  const rows = buildPlaceRows([a, b], { ...CTX, frontmatter: () => ({ 类型: "地点", 分组: "都邑", 存在: "100..200" }) });
  const files = new Map([
    ["戊1.md", NOTE_C],
    ["戊2.md", NOTE_C],
  ]);
  const io = memoryIO(files);
  const preview = await previewBatch({ kind: "places", rows, placeChange: { layer: { value: "交通" } } }, io);
  files.set("戊1.md", NOTE_C + "\n改动\n");
  const result = await applyPreview(preview, io);
  ok(result.written === 1 && result.conflictRows === 1, "混合结果：写 1 行 / 冲突 1 行");
  ok(files.get("戊2.md")!.includes("分组: 交通"), "未冲突的文件正常写入");
}

// ── ⑤ 多段合并护栏 ───────────────────────────────────────────────────────
{
  const p = mkPlace("p:f", "己.md", { layer: "都邑", spans: [{ start: 100, end: 200 }, { start: 300, end: 400 }] });
  const row = buildPlaceRows([p], { ...CTX, frontmatter: () => ({ 类型: "地点", 分组: "都邑", 存在: "100..200；300..400" }) })[0];
  const files = new Map([["己.md", NOTE_A.replace("存在: 100..200；300..400", "存在: 100..200；300..400")]]);
  const io = memoryIO(files);
  const preview = await previewBatch({ kind: "places", rows: [row], placeChange: { exists: { mode: "set", value: "100..200" } } }, io);
  ok(preview.files.length === 0 && !!preview.rows[0].blocked, "多段默认不许压成单段", preview.rows[0].blocked);
  const preview2 = await previewBatch({ kind: "places", rows: [row], placeChange: { exists: { mode: "set", value: "100..200" }, allowCollapse: true } }, io);
  ok(preview2.files.length === 1, "显式勾选后才允许合并");
}

// ── ⑥ 整批撤销 / 重做：逐字节回溯 ─────────────────────────────────────────
{
  const a = mkPlace("p:g1", "庚1.md", { layer: "都邑", spans: [{ start: 100, end: 200 }] });
  const b = mkPlace("p:g2", "庚2.md", { layer: "都邑", spans: [{ start: 100, end: 200 }] });
  const rows = buildPlaceRows([a, b], { ...CTX, frontmatter: () => ({ 类型: "地点", 分组: "都邑", 存在: "100..200" }) });
  const files = new Map([
    ["庚1.md", NOTE_C],
    ["庚2.md", NOTE_C],
  ]);
  const io = memoryIO(files);
  const preview = await previewBatch({ kind: "places", rows, placeChange: { layer: { value: "交通" }, exists: { mode: "set", value: "140..240" } } }, io);
  const result = await applyPreview(preview, io);
  const applied = new Map(files);
  const undo = await restoreAppliedFiles(result.files, io, "before");
  ok(undo.written === 2 && undo.skipped === 0, "撤销恢复两篇");
  ok(files.get("庚1.md") === NOTE_C && files.get("庚2.md") === NOTE_C, "撤销后逐字节回到写前");
  const redo = await restoreAppliedFiles(result.files, io, "after");
  ok(redo.written === 2, "重做恢复两篇");
  ok(files.get("庚1.md") === applied.get("庚1.md"), "重做后字节等于撤销前");

  // 撤销时若文件已被外部改过，不覆盖
  files.set("庚2.md", files.get("庚2.md") + "\n外部\n");
  const undo2 = await restoreAppliedFiles(result.files, io, "before");
  ok(undo2.skipped === 1 && undo2.written === 1, "撤销时外部改过的文件跳过");
  ok(files.get("庚2.md")!.includes("外部"), "撤销不覆盖外部改动");
}

// ── ⑦ 路线：风格 / 笔刷 / 挂靠，只改目标字段 ─────────────────────────────
const ROUTE_BOOK = `---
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
`;
{
  const r1 = mkRoute("r1", { name: "丝路", bookPath: "路线册.md", path: "路线册.md#r1", layer: "交通", style: "行军", brushId: "b1" });
  const r2 = mkRoute("r2", { name: "海路", bookPath: "路线册.md", path: "路线册.md#r2", style: "航行" });
  const rows = buildRouteRows([r1, r2], CTX);
  const change = { layer: { value: "经济" }, style: { mode: "set" as const, value: "关系" }, brush: { mode: "clear" as const } };
  const diffs = routeDiffs(rows[0], change);
  ok(diffs.length === 3, "路线旧值 → 新值逐字段", diffs.map((d) => d.field).join(","));

  const r = patchRouteRaw(ROUTE_BOOK, rows[0], change);
  ok(!r.blocked, "路线册条目可写");
  ok(sameExceptLines(ROUTE_BOOK, r.raw, (l) => /^\s*(挂靠|风格|笔刷)\s*[:：]/.test(l)), "路线册：其余行逐行原样");
  ok(r.raw.includes("    挂靠: 经济") && r.raw.includes("    风格: 关系") && !r.raw.includes("    笔刷: b1"), "三字段写对、笔刷行删除");
  ok(r.raw.includes("    风格: 航行"), "同册另一条路线完全原样");
  ok(r.raw.includes("    名称: 丝路") && r.raw.includes("      - p:甲"), "条目内其它字段原样");

  const flow = ROUTE_BOOK.replace("  - id: r1\n    名称: 丝路", "  - {id: r1, 名称: 丝路}");
  const rf = patchRouteRaw(flow, rows[0], { style: { mode: "set", value: "关系" } });
  ok(!!rf.blocked, "行内写法逐条跳过并给原因", rf.blocked);
}
{
  const legacy = `---
类型: 路线
名称: 旧路
挂靠: 交通
风格: 行军
笔刷: b1
停靠:
  - [[甲]]
---

`;
  const r = mkRoute("旧路.md", { name: "旧路", path: "旧路.md", legacyPath: "旧路.md", layer: "交通", style: "行军", brushId: "b1" });
  const row = buildRouteRows([r], CTX)[0];
  const p = patchRouteRaw(legacy, row, { brush: { mode: "clear" }, layer: { value: "经济" } });
  ok(!p.blocked, "旧单路线笔记可写");
  ok(sameExceptLines(legacy, p.raw, (l) => /^\s*(挂靠|笔刷)\s*[:：]/.test(l)), "旧路线：其余行逐行原样");
  ok(!p.raw.includes("笔刷: b1") && p.raw.includes("挂靠: 经济"), "清除笔刷 / 改挂靠");
}

// ── ⑧ 预览跳过：值未变化 / 写入计数 ─────────────────────────────────────
{
  const p = mkPlace("p:h", "辛.md", { layer: "都邑", spans: [{ start: 100, end: 200 }] });
  const row = buildPlaceRows([p], { ...CTX, frontmatter: () => ({ 类型: "地点", 分组: "都邑", 存在: "100..200" }) })[0];
  const io = memoryIO(new Map([["辛.md", NOTE_C]]));
  const preview = await previewBatch({ kind: "places", rows: [row], placeChange: { layer: { value: "都邑" } } }, io);
  ok(preview.files.length === 0 && preview.rows[0].blocked === "值未变化", "同值不产生写入");
  const result = await applyPreview(preview, io);
  ok(result.written === 0 && result.skipped === 1, "未变化计为跳过而不是失败");
}

console.log(`run68: ${pass} 通过, ${fail} 失败`);
if (fail) process.exit(1);
