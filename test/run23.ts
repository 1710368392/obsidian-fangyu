// 第 23 组单测：`交战:` 解析与回写（战事编排器的数据底座）
// 盯的是 round-trip：编辑器保存出去的文本必须被索引解析回同一个结构，
// 否则「打开编排器 → 直接保存」就会把用户手写的战事演坏。
import {
  blankEngagement,
  clashOf,
  formatEngagement,
  formatEngagementSide,
  formatEngagements,
  parseEngagements,
  type SideDraft,
} from "../src/index/engagements";

let pass = 0;
let fail = 0;

function ok(cond: boolean, msg: string): void {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  ✗ ${msg}`);
  }
}

// 解析
{
  const [e] = parseEngagements(["黄巾 | 洛阳 > 南阳 > 颍川 | 184..189 | 胜 | 骑"]);
  ok(!!e && e.sides.length === 1, "一场一方解析出来");
  ok(e.sides[0].name === "黄巾" && String(e.sides[0].path) === "洛阳,南阳,颍川", "名称与路径");
  ok(e.sides[0].start === 184 && e.sides[0].end === 189, "起止年");
  ok(e.sides[0].outcome === "win" && e.sides[0].kind === "cavalry", "胜负与兵种");
  ok(e.clash === 189, "命中年 = 各方抵达年的最大者");

  const two = parseEngagements(["官军 | 长安 → 洛阳 | 184..188 | 败; 黄巾 | 南阳 > 颍川 | 184.5 | 胜"]);
  ok(two.length === 1 && two[0].sides.length === 2, "分号分隔多方在同一场");
  ok(two[0].sides[1].start === 184.5 && two[0].sides[1].end === 184.5, "单年 = 起止相同（小数年份留给月份精度）");
  ok(two[0].sides[0].outcome === "lose", "败 → lose");
  ok(two[0].clash === 188, "命中年取两方里更晚的那个");

  const arrow = parseEngagements(["甲 | A -> B | 200..201"]);
  ok(String(arrow[0].sides[0].path) === "A,B", "箭头三种写法（> → ->）都认");
  ok(arrow[0].sides[0].outcome === undefined && arrow[0].sides[0].kind === "infantry", "缺胜负/兵种给默认");

  const inline = parseEngagements(["甲 | 坡亭@34.2,112.4 > 洛阳 | 189"]);
  ok(inline[0].sides[0].path[0] === "坡亭@34.2,112.4", "内联坐标原样留在 path 里（回写不能丢）");

  const junk = parseEngagements(["缺一段 | 甲", "甲 |  | 184", "甲 | 乙 | 没年份", 42, null]);
  ok(junk.length === 0, "段数不足 / 空路径 / 无年份 / 非字符串全部丢掉");
  ok(parseEngagements(undefined).length === 0 && parseEngagements("").length === 0, "空值 → 空表");
  ok(parseEngagements("单条写成字符串也能读").length === 0, "非列表的单值不炸");
  ok(parseEngagements(["甲 | 乙 | 184"])[0].sides[0].name === "甲", "列表项形状");
  ok(parseEngagements(["输 | 乙 | 184 | 输"])[0].sides[0].outcome === "lose", "「输」也算败");
  ok(parseEngagements(["平 | 乙 | 184 | 平"])[0].sides[0].outcome === "draw", "「平」算和");
  ok(parseEngagements(["舟 | 乙 | 184 | 和 | 舟"])[0].sides[0].kind === "navy", "「舟」算水军");
}

// 回写
{
  const side = (over: Partial<SideDraft>): SideDraft => ({ name: "甲", path: ["A", "B"], start: 184, end: 189, ...over });
  ok(formatEngagementSide(side({ outcome: "win", kind: "cavalry" })) === "甲 | A > B | 184..189 | 胜 | 骑", "完整五段");
  ok(formatEngagementSide(side({ outcome: "win" })) === "甲 | A > B | 184..189 | 胜", "步兵是默认兵种，省掉不写");
  ok(formatEngagementSide(side({ kind: "navy" })) === "甲 | A > B | 184..189 |  | 水", "省胜负时留空位，兵种不能串到胜负段");
  ok(formatEngagementSide(side({ start: 184, end: 184 })) === "甲 | A > B | 184", "起止同年只写一个年份");
  ok(formatEngagementSide(side({})) === "甲 | A > B | 184..189", "无胜负无兵种 = 三段");
  ok(formatEngagement({ sides: [side({}), side({ name: "乙" })], clash: 189 }) === "甲 | A > B | 184..189; 乙 | A > B | 184..189", "一场多方用分号连");
  ok(String(formatEngagements([{ sides: [side({})], clash: 1 }])) === "甲 | A > B | 184..189", "多场 = 多个列表项");
}

// round-trip：解析 → 回写 → 再解析，结构不变
{
  const src = ["黄巾 | 洛阳 > 南阳 | 184..189 | 胜 | 骑; 官军 | 长安→洛阳 | 184..188 | 败", "赤壁 | 江陵@30.3,112.2 > 夏口 | 208 | 和 | 水"];
  const a = parseEngagements(src);
  const b = parseEngagements(formatEngagements(a));
  ok(JSON.stringify(a) === JSON.stringify(b), "两场的文本 DSL 往返后结构完全一致");
  ok(b[1].sides[0].path[0] === "江陵@30.3,112.2", "内联坐标活过了往返");
  const messy = parseEngagements(["  甲   |  A  >  B  |  190..191  |  胜  |  骑  "]);
  ok(JSON.stringify(parseEngagements(formatEngagements(messy))) === JSON.stringify(messy), "带杂空白的输入规范化后稳定");
  ok(formatEngagements(messy)[0] === "甲 | A > B | 190..191 | 胜 | 骑", "写出的是干净形状");
}

// 编排器起手
{
  const e = blankEngagement(["洛阳", "南阳", "颍川"], 184);
  ok(e.sides.length === 2, "起手给两方");
  ok(String(e.sides[0].path) === "洛阳,颍川" && String(e.sides[1].path) === "颍川,洛阳", "两方先各占路线的正反全程");
  ok(e.sides.every((s) => s.start === 184 && s.end === 184), "年份从传入年起");
  ok(clashOf([e]) === 184, "clashOf 取最大抵达年");
  ok(clashOf([]) === null, "没有战事时 clashOf 返回 null");
  ok(clashOf(parseEngagements(["甲 | 乙 | 184..190; 丙 | 丁 | 186..188"])) === 190, "多方时以最晚的一方为命中");
}

console.log(`战事 DSL：${pass} 项通过，${fail} 项失败`);
if (fail > 0) throw new Error("战事 DSL 测试失败");
