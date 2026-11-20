// 第 29 组：文字素材 / 调度解析，以及旧 `节奏.幕` 的读时迁移
import { parseCameraClips, parseSchedule, parseTexts, parseTimebase, textsFromActs } from "../src/core/scene/parse";
import type { Act } from "../src/core/scene/types";

let pass = 0;
let fail = 0;
const check = (name: string, cond: boolean, extra = "") => {
  if (cond) pass++;
  else { fail++; console.error(`  ✗ ${name}${extra ? "\n" + extra : ""}`); }
};

// 1) 屏幕锚定：默认值 + 中文字段 + 颜色/入场
{
  const texts = parseTexts([
    { 内容: "群雄逐鹿", 起: 184, 止: 200, 色调: "#e9c88f", 对齐: "左", 入场: "淡入", 字号: 1.4, 颜色: "#333333" },
  ])!;
  const t = texts?.[0];
  check("文字基本字段", t?.text === "群雄逐鹿" && t.from === 184 && t.to === 200);
  check("屏幕默认锚点", t?.space === "screen" && t.x === 0.5 && t.y === 0.86);
  check("中文字段映射", t?.align === "left" && t.enter === "fade" && t.size === 1.4);
  check("色调 / 颜色", t?.tone === "#e9c88f" && t?.color === "#333333");
}

// 2) 地图锚点：`锚点` 写在 `位置` 前面也要按地图解释（纬度, 经度）
{
  const texts = parseTexts([
    { 内容: "赤壁", 起: 208, 止: 209, 锚点: "30.2, 113.9", 位置: "地图" },
  ])!;
  const t = texts?.[0];
  check("地图锚定", t?.space === "map" && t.x === 113.9 && t.y === 30.2, JSON.stringify(t));

  // 只写「锚点: 地图, 纬度, 经度」也要切到地图坐标（2026-10-29 官渡迁移踩到）
  const only = parseTexts([
    { 内容: "官渡之战", 起: 200, 止: 201, 锚点: "地图, 34.75, 114.05" },
  ])!;
  const o = only?.[0];
  check("锚点自带地图关键词", o?.space === "map" && o.x === 114.05 && o.y === 34.75, JSON.stringify(o));
}

// 3) 调度覆盖 / 入场默认 / 非法项丢弃
{
  const texts = parseTexts([
    { 内容: "有覆盖", 起: 200, 止: 201, 层: ["战争", "都邑"], 聚焦: "中国/湖北省", 取景: "30.5, 114.2, 6.2" },
    { 内容: "缺止年", 起: 202 },
    { 内容: "", 起: 203, 止: 204 },
  ])!;
  check("非法项丢弃", texts.length === 1);
  const t = texts[0];
  check("上场层覆盖", t.layers?.join("/") === "战争/都邑");
  check("聚焦覆盖", t.focus === "中国/湖北省");
  check("取景覆盖", t.view?.lat === 30.5 && t.view?.lng === 114.2 && t.view?.zoom === 6.2);
  check("没写入场 = 无", t.enter === undefined);
}

// 4) 旧幕 → 文字：名称、区间、色调、入场、调度原样保留
{
  const acts: Act[] = [
    { name: "三分天下", from: 207, to: 214, tone: "#a9bcd2", layers: ["三国战事"], focusText: "中国", view: { lat: 30, lng: 113.9, zoom: 6.2 }, enter: "fade" },
    { name: "魏晋代汉", from: 249, to: 280 },
  ];
  const texts = textsFromActs(acts);
  check("旧幕逐条转文字", texts.length === 2 && texts[0].text === "三分天下" && texts[1].text === "魏晋代汉");
  check("文字 id 稳定", texts[0].id === "t1" && texts[1].id === "t2");
  check("旧幕调度变覆盖", texts[0].layers?.[0] === "三国战事" && texts[0].focus === "中国" && texts[0].view?.zoom === 6.2);
  check("旧幕色调保留", texts[0].tone === "#a9bcd2");
  check("旧幕入场保留", texts[0].enter === "fade");
}

// 5) 故事默认调度
{
  const s = parseSchedule({ 层: "战争", 聚焦: "法国/巴黎", 取景: { 中心: "48.8, 2.3", 缩放: 8 } });
  check("调度层", s?.layers?.[0] === "战争");
  check("调度聚焦", s?.focus === "法国/巴黎");
  check("调度取景对象写法", s?.view?.lat === 48.8 && s?.view?.lng === 2.3 && s?.view?.zoom === 8);
  check("空调度 = undefined", parseSchedule({}) === undefined);
  check("非对象调度 = undefined", parseSchedule([1, 2]) === undefined);
}

// 6) 固定时基：1 秒 = N 年
{
  check("时基读中文写法", parseTimebase("1秒=2.6年") === 2.6);
  check("时基读纯数字", parseTimebase(4) === 4);
  check("时基读等号数字", parseTimebase("2s = 3.5y") === 3.5);
  check("非法时基 = null", parseTimebase("0") === null && parseTimebase(undefined) === null && parseTimebase(-2) === null);
}

// 7) 运镜片段
{
  const cams = parseCameraClips([
    { id: "c2", 名称: "推近", 起: 200, 止: 210, 起景: "34.5, 112.5, 4", 止景: "30, 113.9, 6.2", 缓动: "outCubic" },
    { id: "c1", 起: 184, 止: 200, 起景: "35, 110, 3" },
  ])!;
  check("运镜按起点排序", cams.map((c) => c.id).join(",") === "c1,c2", JSON.stringify(cams));
  check("起景/止景解析", cams[0].start.lat === 35 && cams[0].start.zoom === 3);
  check("缺止景沿用起景", cams[0].end.zoom === 3);
  check("运镜缓动", cams[1].ease === "outCubic" && cams[1].end.zoom === 6.2);
}

console.log(`\n文字素材与调度：${pass} 项通过，${fail} 项失败`);
if (fail) process.exit(1);
