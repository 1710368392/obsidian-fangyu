// 第 76 组：图志外观 preset（2026-11-14 立项 Ⅱ-a）。
//
//  ① 导出只搬「长相」：图层样式 / 层图标 / 不透明度，不带 filter 与 members；
//  ② 导入按层名匹配，只覆盖这三项，其余字段原样；匹配不上的层报 skipped；
//  ③ 解析做消毒：坏 JSON / format 不对 / 非法 shape 都要被挡住。
import { buildLookPreset, applyLookPreset, parseLookPreset, serializeLookPreset } from "../src/store/lookPreset";
import type { DockLayer } from "../src/settings";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

function layer(over: Partial<DockLayer> & Pick<DockLayer, "id" | "name" | "order">): DockLayer {
  return {
    filter: {},
    style: {},
    alpha: 1,
    hidden: false,
    locked: false,
    ...over,
  } as DockLayer;
}

const LAYERS: DockLayer[] = [
  layer({ id: "a", name: "都邑", order: 20, style: { color: "#8a6d3b", shape: "circle", size: 4.5 }, icon: "city", filter: { type: "地点" }, members: ["x.md"] }),
  layer({ id: "b", name: "战事", order: 30, style: { color: "#b0563f" }, alpha: 0.8, filter: { type: "事件" } }),
  layer({ id: "c", name: "空层", order: 10 }),
];

{
  const p = buildLookPreset(LAYERS, new Date("2026-11-16T00:00:00Z"));
  ok(p.format === "fangyu-look/1" && p.schema === 1, "格式与版本");
  ok(p.layers.length === 2, "没有外观的层不进 preset", String(p.layers.length));
  ok(p.layers[0].name === "战事", "按栈序导出（order 大的在前）");
  ok(p.layers[0].alpha === 0.8, "非默认不透明度会被带上");
  ok(p.layers[1].alpha === undefined, "alpha=1 不写（保持文件干净）");
  const json = JSON.stringify(p);
  ok(!json.includes("members") && !json.includes("filter"), "不带 members / filter");
  ok(!json.includes("hidden") && !json.includes("locked"), "不带显隐与锁定");
}

{
  const preset = buildLookPreset(LAYERS);
  const target = [
    layer({ id: "a", name: "都邑", order: 20, style: { size: 9 }, filter: { dir: "地图场景/三国" }, members: ["keep.md"] }),
    layer({ id: "z", name: "新层", order: 5, style: { color: "#000" } }),
  ];
  const r = applyLookPreset(target, preset);
  ok(r.applied.length === 1 && r.applied[0] === "都邑", "只套用能对上的层");
  ok(r.skipped.includes("战事"), "对不上的层报 skipped");

  const a = r.layers.find((x) => x.name === "都邑")!;
  ok(a.style.color === "#8a6d3b" && a.style.size === 4.5, "样式被覆盖（含 preset 没写的字段）");
  ok(a.icon === "city", "层图标被套用");
  ok(a.filter.dir === "地图场景/三国", "filter 原样保留");
  ok(JSON.stringify(a.members) === '["keep.md"]', "members 原样保留");

  const z = r.layers.find((x) => x.name === "新层")!;
  ok(z.style.color === "#000", "没在 preset 里的层不动");
  ok(target[0].style.size === 9, "不改入参（纯函数）");
}

{
  const good = serializeLookPreset(buildLookPreset(LAYERS));
  const parsed = parseLookPreset(good);
  ok(parsed.preset !== null && parsed.preset.layers.length === 2, "往返可解析");
  const back = buildLookPreset(LAYERS);
  ok(JSON.stringify(parsed.preset!.layers) === JSON.stringify(back.layers), "往返内容一致");

  ok(parseLookPreset("不是 json").preset === null, "坏 JSON → null");
  ok((parseLookPreset("不是 json").error ?? "").includes("JSON"), "坏 JSON 报原因");

  const wrongFormat = JSON.stringify({ format: "fangyu-look/2", schema: 1, layers: [] });
  ok(parseLookPreset(wrongFormat).preset === null, "format 不对 → null");

  const wrongSchema = JSON.stringify({ format: "fangyu-look/1", schema: 2, layers: [] });
  ok(parseLookPreset(wrongSchema).preset === null, "schema 不对 → null");

  const noLayers = JSON.stringify({ format: "fangyu-look/1", schema: 1, layers: "x" });
  ok(parseLookPreset(noLayers).preset === null, "layers 不是数组 → null");

  const dirty = JSON.stringify({
    format: "fangyu-look/1",
    schema: 1,
    layers: [
      { name: "都邑", style: { color: "#fff", shape: "六边形", size: "大" }, icon: 3, alpha: 5 },
      { style: { color: "#000" } },
    ],
  });
  const cleaned = parseLookPreset(dirty).preset!;
  ok(cleaned.layers.length === 1, "没有 name 的条目丢弃");
  ok(cleaned.layers[0].style?.color === "#fff", "合法字段保留");
  ok(cleaned.layers[0].style?.shape === undefined, "非法 shape 丢弃");
  ok(cleaned.layers[0].style?.size === undefined, "size 不是数字丢弃");
  ok(cleaned.layers[0].icon === undefined, "icon 不是字符串丢弃");
  ok(cleaned.layers[0].alpha === 1, "alpha 被钳到 0..1");
}

console.log(`第 76 组：图志外观 preset（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
