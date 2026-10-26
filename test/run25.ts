// 第 25 组单测：事件册（`类型: 事件册`）的条目解析
import {
  EVENT_BOOK_TYPE,
  emptyEventBook,
  eventSpan,
  isEventBookFrontmatter,
  parseEventBookEntries,
  parseEventEntry,
} from "../src/index/eventBook";
import { parseYearRange, parseYearToken, formatYearShort } from "../src/geo/year";
import { fmtYear } from "../src/ui/timeTracks";

let pass = 0;
let fail = 0;

function ok(cond: boolean, msg: string): void {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  ✗ ${msg}`);
  }
}

const P = "地图场景/三国/事件册.md";

// 类型识别
{
  ok(isEventBookFrontmatter({ 类型: EVENT_BOOK_TYPE }), "认得「事件册」");
  ok(isEventBookFrontmatter({ type: "EventBook" }), "英文别名大小写不敏感");
  ok(!isEventBookFrontmatter({ 类型: "路线册" }), "不会把路线册当事件册");
  ok(!isEventBookFrontmatter(undefined), "没有 frontmatter 不炸");
}

// 字符串条目
{
  const e = parseEventEntry("赤壁之战 | 208-07 | 赤壁 | 孙刘以火攻破曹", P, 0);
  ok(!!e && e.name === "赤壁之战", "名称");
  ok(!!e && Math.abs(e.year - (208 + 6 / 12)) < 1e-6, "208-07 解析成带月份精度的世界年");
  ok(!!e && e.end === null, "单年事件没有区间终点");
  ok(!!e && e.where === "赤壁" && e.note === "孙刘以火攻破曹", "位置与说明");
  ok(!!e && e.id === `${P}#e1`, "默认 id 用「册路径#序号」");
  const thin = parseEventEntry("只给名字和年 | 200", P, 3);
  ok(!!thin && thin.where === undefined && thin.note === undefined, "后两段可省");
  ok(!!thin && thin.id === `${P}#e4`, "序号按原始位置（跳过的条目也占号，id 不随重建漂移）");
}

// 对象条目
{
  const a = parseEventEntry({ 名称: "官渡之战", 年: "200-09", 位置: "官渡" }, P, 0);
  ok(!!a && a.name === "官渡之战" && a.where === "官渡", "对象写法（中文键）");
  const b = parseEventEntry({ name: "Battle of X", year: 208, id: "cx1" }, P, 1);
  ok(!!b && b.year === 208 && b.id === "cx1", "对象写法（英文键 + 自带 id）");
  const c = parseEventEntry({ 事件: "三顾茅庐", 年份: 207, 说明: "隆中对" }, P, 2);
  ok(!!c && c.name === "三顾茅庐" && c.note === "隆中对", "「事件/年份/说明」别名都认");
}

// 区间与特殊年份
{
  const r = parseEventEntry("黄巾之乱 | 184..189", P, 0);
  ok(!!r && r.year === 184 && r.end === 189, "区间事件带终点");
  const n = parseEventEntry("秦并天下 | 前 221", P, 1);
  ok(!!n && n.year === -221, "公元前写成负年");
  const num = parseEventEntry(208 as any, P, 2);
  ok(num === null, "光秃秃一个数字（没名字）判废");
  const weird = parseEventEntry("赤壁 | 208-07..208-11", P, 3);
  ok(!!weird && weird.end != null && weird.end > weird.year, "月份精度的区间也能读");
}

// 判废
{
  ok(parseEventEntry("没有年份 |  | 位置", P, 0) === null, "年份读不出来 → 判废（不猜）");
  ok(parseEventEntry("| 208", P, 0) === null, "缺名称判废");
  ok(parseEventEntry(null, P, 0) === null && parseEventEntry(["数组"], P, 0) === null, "null / 数组判废");
}

// 整本
{
  const list = parseEventBookEntries(["甲 | 200", "坏条目", "乙 | 208-07 | 赤壁", 42], P);
  ok(list.length === 2, "废条目跳过，好的留下");
  ok(list[0].name === "甲" && list[1].name === "乙", "顺序保持（索引层再按年重排）");
  ok(parseEventBookEntries(undefined, P).length === 0, "没写 事件: → 空表");
  ok(parseEventBookEntries("字符串不是数组", P).length === 0, "不是数组不炸");
}

// 模板能自解析
{
  const tpl = emptyEventBook();
  ok(tpl.includes(`类型: ${EVENT_BOOK_TYPE}`), "模板带类型行");
  const m = /^---\n([\s\S]*?)\n---/.exec(tpl);
  ok(!!m, "模板有 frontmatter");
  // 模板示例行 `官渡之战 | 200-10 | 官渡` 自己必须能被解析
  const sample = parseEventEntry("官渡之战 | 200-10 | 官渡", "x/事件册.md", 0);
  ok(!!sample && sample.year === parseYearRange("200-10").start, "模板里的示例写法与解析端一致");
}

// eventSpan
{
  const one = parseEventEntry("甲 | 200", P, 0)!;
  const two = parseEventEntry("乙 | 184..189", P, 1)!;
  ok(eventSpan(one).start === 200 && eventSpan(one).end === 200, "单年事件的 span 退化成一点");
  ok(eventSpan(two).start === 184 && eventSpan(two).end === 189, "区间事件的 span 有长度");
}

// 年份短写法与解析端必须互为逆运算（时间轴标签 + 拖拽回写 `存在:` 都靠它）
{
  const cases: Array<[string, string]> = [
    ["208-07", "208-07"],
    // 1 月解析出来就是整数年（(1-1)/12 = 0），回写成「208」语义等价
    ["208-01", "208"],
    ["208-12", "208-12"],
    ["1937-08", "1937-08"],
    ["208", "208"],
    ["184", "184"],
  ];
  for (const [src, want] of cases) {
    const v = parseYearToken(src, false);
    ok(v != null && formatYearShort(v) === want, `「${src}」解析再回写 = 「${want}」`);
  }
  ok(formatYearShort(208.6) === "208.6", "不在月界上的小数不被硬掰成月份");
  ok(formatYearShort(-221) === "-221", "公元前整数压成 -221");
  ok(formatYearShort(parseYearToken("前 221")!) === "-221", "「前 221」解析再回写 = -221");
  ok(fmtYear(208.5) === formatYearShort(208.5), "时间轴的 fmtYear 已收敛到同一个实现");
}

console.log(`事件册解析：${pass} 项通过，${fail} 项失败`);
if (fail > 0) throw new Error("事件册解析测试失败");
