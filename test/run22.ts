// 第 22 组单测：笔刷数据消毒（设置页导入 / data.json 手写 / 旧版本残留都要过这一关）
import {
  BUILTIN_ROUTE_BRUSHES,
  ROUTE_BRUSH_DEFAULTS,
  allRouteBrushes,
  customRouteBrushList,
  makeRouteBrush,
  routeBrushById,
  sanitizeRouteBrush,
  sanitizeRouteBrushList,
  sanitizeRouteBrushSpec,
  setCustomRouteBrushes,
} from "../src/index/routeBrushes";

let pass = 0;
let fail = 0;

function ok(cond: boolean, msg: string): void {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  ✗ ${msg}`);
  }
}

// 数值夹回可渲染范围
{
  const s = sanitizeRouteBrushSpec({ width: 1e6, opacity: -5, glow: 999, arrowSpacing: "abc", curve: 12, taper: 2, flow: -3 });
  ok(s.width === 24, "线宽上限 24（1e6 能把整条线糊成一块）");
  ok(s.opacity === 0.05, "透明度下限 0.05（负数会画不出来）");
  ok(s.glow === 24, "发光上限 24");
  ok(s.arrowSpacing === ROUTE_BRUSH_DEFAULTS.arrowSpacing, "非数字回落默认值");
  ok(s.curve === 2 && s.taper === 0.9 && s.flow === 0, "曲度/锥度/流速都夹在范围内");
  const junk = sanitizeRouteBrushSpec("不是对象");
  ok(junk.dash === "solid" && junk.width === ROUTE_BRUSH_DEFAULTS.width, "整个 spec 不是对象时全量回落默认");
  ok(sanitizeRouteBrushSpec(null).casing === true, "null spec 也拿得到默认衬底");
}

// 枚举与颜色
{
  const s = sanitizeRouteBrushSpec({ dash: "wobbly", arrow: 5, arrowShape: {}, flowMode: "tsa", texture: "lava" });
  ok(s.dash === "solid" && s.arrow === "end" && s.arrowShape === "tri", "非法枚举回落默认");
  ok(s.flowMode === "dash" && s.texture === "none", "流动方式/纹理同理");
  ok(sanitizeRouteBrushSpec({ color: "javascript:alert(1)" }).color === "auto", "非 #hex 的颜色串被丢掉（防注入 canvas 样式）");
  ok(sanitizeRouteBrushSpec({ color: "#abc" }).color === "#abc", "三位 hex 保留");
  ok(sanitizeRouteBrushSpec({ color: "auto" }).color === "auto", "auto 保留");
}

// 断线图案
{
  ok(String(sanitizeRouteBrushSpec({ dashPattern: [1e9, -3, "x", 4] }).dashPattern) === "200,10,4", "图案逐项夹范围、非数字回落、0 与负数丢掉");
  ok(String(sanitizeRouteBrushSpec({ dashPattern: "10,4" }).dashPattern) === "10,4", "非数组图案回落默认");
  ok(sanitizeRouteBrushSpec({ dashPattern: [0, 0] }).dashPattern.length === 2, "全被过滤光时回落默认两项");
  ok(sanitizeRouteBrushSpec({ dashPattern: Array.from({ length: 30 }, (_, i) => i + 1) }).dashPattern.length === 8, "图案最长 8 段");
}

// 布尔
{
  const s = sanitizeRouteBrushSpec({ casing: "yes", label: 1, stopMarks: null });
  ok(s.casing === true && s.label === false && s.stopMarks === true, "非布尔回落默认，不跟着 truthy 走");
}

// 整条笔刷
{
  ok(sanitizeRouteBrush(null) === null, "null 判废");
  ok(sanitizeRouteBrush({ name: "没 id", spec: {} }) === null, "缺 id 判废");
  ok(sanitizeRouteBrush({ id: "x", spec: {} }) === null, "缺 name 判废");
  ok(sanitizeRouteBrush({ id: "x", name: "n" }) === null, "缺 spec 判废");
  const b = sanitizeRouteBrush({ id: "x", name: " 我的 ", group: "   ", spec: { width: 99 } });
  ok(b?.name === "我的", "名字两端空白清掉");
  ok(b?.group === "自定义", "空分组回落「自定义」");
  ok(b?.builtin === false, "导入进来的永远算自定义（不许冒充内置）");
  ok(b?.spec.width === 24, "spec 走过消毒");
  ok(sanitizeRouteBrush({ id: "x", name: "n", spec: { width: 99 }, builtin: true })?.builtin === false, "带 builtin:true 也强制按自定义处理");
}

// 列表
{
  const list = sanitizeRouteBrushList([
    { id: "a", name: "A", spec: {} },
    null,
    "junk",
    { id: "a", name: "A2", spec: { width: 4 } },
    { name: "缺 id", spec: {} },
  ]);
  ok(list.length === 1, "废条目丢掉、同 id 只留一个");
  ok(list[0].name === "A2", "同 id 后写的覆盖先写的");
  ok(sanitizeRouteBrushList(undefined).length === 0, "undefined → 空表");
  ok(sanitizeRouteBrushList({} as any).length === 0, "不是数组 → 空表");
}

// 注册表：毒数据不能把内置笔刷带坏
{
  setCustomRouteBrushes([
    { id: "poison", name: "毒", spec: { width: 1e9, dash: "nope", color: "url(evil)" } },
    { id: "march", name: "顶替行军", spec: { width: 3 } },
  ] as any);
  const p = routeBrushById("poison");
  ok(!!p && p.spec.width === 24 && p.spec.dash === "solid" && p.spec.color === "auto", "注册表里的毒笔刷已被消毒");
  ok(routeBrushById("march")?.name === "顶替行军", "同 id 的自定义覆盖内置（既有语义不变）");
  ok(allRouteBrushes().length === BUILTIN_ROUTE_BRUSHES.length + 2, "总数 = 内置 + 自定义");
  ok(customRouteBrushList().length === 2, "自定义表读回来");
  setCustomRouteBrushes(undefined);
  ok(customRouteBrushList().length === 0, "清空后注册表干净");
  ok(routeBrushById("poison") === null, "清空后查不到被删的笔刷");
  ok(routeBrushById("march")?.name === "行军·墨褐", "内置回归");
  ok(routeBrushById(undefined) === null, "没写笔刷的路线返回 null（继续走风格预设）");
}

// 从路线存笔刷这条路径
{
  const made = makeRouteBrush(" 名字 ", { ...ROUTE_BRUSH_DEFAULTS, width: 1e9 });
  ok(made.name === "名字", "新建笔刷也清空白");
  ok(made.group === "自定义" && made.builtin === false, "新建的一律是自定义");
  ok(made.spec.width === 24, "makeRouteBrush 走同一套默认合并");
  setCustomRouteBrushes([made]);
  ok(routeBrushById(made.id)?.spec.width === 24, "新建 → 落盘形状 → 注册表读回，宽度仍是夹过的 24");
  setCustomRouteBrushes([]);
}

console.log(`笔刷数据消毒：${pass} 项通过，${fail} 项失败`);
if (fail > 0) throw new Error("笔刷数据消毒测试失败");
