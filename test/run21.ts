// 第 21 组单测：路线批量操作（反向 / 插入 / 复制 / 拆分 / 合并）
// 关键盯的是「线段样式按段索引」这件事：站数变了段数必须跟着变，否则逐段样式会错位。
import {
  cloneRouteItem,
  insertStopInItem,
  mergeRouteItems,
  reverseRouteItem,
  routeSegKey,
  routeStopKey,
  segCountConsistent,
  splitRouteItem,
  stopsOf,
} from "../src/index/routeOps";
import { appendRouteBookItem, readRouteBook, writeRouteBook } from "../src/index/routeBook";

let pass = 0;
let fail = 0;

function ok(cond: boolean, msg: string): void {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  ✗ ${msg}`);
  }
}

function route(over: Record<string, any> = {}): Record<string, any> {
  return {
    id: "r1",
    名称: "黄巾之乱",
    停靠: ["[[洛阳]]", "[[南阳]]", "[[颍川]]"],
    ...over,
  };
}

// 反向
{
  const it = route({ 线段样式: [{ 线型: "虚线" }, { 宽: 3 }], 箭头: "end" });
  ok(reverseRouteItem(it), "三站路线可反向");
  ok(String(stopsOf(it)) === "[[颍川]],[[南阳]],[[洛阳]]", "站序反转");
  ok((it["线段样式"] as any[])[0]["宽"] === 3, "逐段样式跟着反转（原第 2 段变第 1 段）");
  ok(it["箭头"] === "start", "箭头 终点 → 起点");
  ok(segCountConsistent(it), "反向后段数 = 站数 - 1");
  const both = route({ 箭头: "both" });
  reverseRouteItem(both);
  ok(both["箭头"] === "both", "双向箭头不动");
  ok(!reverseRouteItem(route({ 停靠: ["[[A]]"] })), "单站不反向");
  ok(!reverseRouteItem({ 名称: "没停靠" }), "没有停靠键不动");
}

// 插入
{
  const it = route({ 线段样式: [{ 线型: "虚线" }, { 宽: 3 }] });
  ok(insertStopInItem(it, 1, "[[长安]]"), "在第 1 站后插入");
  ok(String(stopsOf(it)) === "[[洛阳]],[[长安]],[[南阳]],[[颍川]]", "插到指定位置而不是尾部");
  ok((it["线段样式"] as any[]).length === 3, "段数从 2 变 3");
  ok((it["线段样式"] as any[])[0]["线型"] === "虚线", "插入前的第 1 段样式还在第 1 段");
  ok(Object.keys(it["线段样式"][1]).length === 0, "新切开的那段是空档");
  ok((it["线段样式"] as any[])[2]["宽"] === 3, "原第 2 段顺移到第 3 段");
  ok(segCountConsistent(it), "插入后段数 = 站数 - 1");
  const head = route();
  insertStopInItem(head, 0, "[[起点]]");
  ok(stopsOf(head)[0] === "[[起点]]", "at=0 插到最前");
  const tail = route();
  insertStopInItem(tail, 99, "[[终点]]");
  ok(stopsOf(tail)[stopsOf(tail).length - 1] === "[[终点]]", "越界按末尾处理");
  ok(!insertStopInItem({ 名称: "x" }, 0, "a"), "没有停靠键不写");
}

// 复制
{
  const it = route({ 线段样式: [{ 线型: "虚线" }, {}] });
  const c = cloneRouteItem(it);
  ok(c["id"] !== it["id"] && String(c["id"]).startsWith("r"), "副本拿到新 id");
  ok(c["名称"] === "黄巾之乱 副本", "默认名带「副本」");
  (c["停靠"] as any[]).push("[[多出来]]");
  ok(stopsOf(it).length === 3, "改副本的站不影响原路线（深拷贝）");
  const named = cloneRouteItem(it, "自定义名");
  ok(named["名称"] === "自定义名", "可指定新名");
  const legacy = { id: "r9", 路线: "旧写法", 停靠: ["A", "B"] };
  ok(cloneRouteItem(legacy)["路线"] === "旧写法 副本", "旧键写法（路线）沿用同一个键");
}

// 拆分
{
  const it = route({ 线段样式: [{ 线型: "虚线" }, { 宽: 3 }, { 颜色: "#c25b4e" }, { 流动: 1 }] });
  it["停靠"] = ["[[A]]", "[[B]]", "[[C]]", "[[D]]", "[[E]]"];
  const tail = splitRouteItem(it, 2);
  ok(!!tail, "五站在第 3 站处可拆");
  ok(String(stopsOf(it)) === "[[A]],[[B]],[[C]]", "前半含切点站");
  ok(String(stopsOf(tail!)) === "[[C]],[[D]],[[E]]", "后半也含切点站（路线在切点接得上）");
  ok(it["名称"] === "黄巾之乱 · 前半" && tail!["名称"] === "黄巾之乱 · 后半", "两半各自带后缀名");
  ok(it["id"] === "r1" && tail!["id"] !== "r1", "前半保住原 id（选中态不丢）");
  ok((it["线段样式"] as any[]).length === 2, "前半 2 段");
  ok((tail!["线段样式"] as any[]).length === 2, "后半 2 段");
  ok((it["线段样式"] as any[])[0]["线型"] === "虚线", "前半第 1 段样式不变");
  ok((tail!["线段样式"] as any[])[0]["颜色"] === "#c25b4e", "后半第 1 段 = 原第 3 段");
  ok(segCountConsistent(it) && segCountConsistent(tail!), "拆完两边段数都 = 站数 - 1");
  ok(splitRouteItem(route({ 停靠: ["A", "B"] }), 1) === null, "两站拆不出两侧各 ≥2 站");
  ok(splitRouteItem(route({ 停靠: ["A", "B", "C"] }), 0) === null, "切点不能在端点外");
  ok(splitRouteItem(route({ 停靠: ["A", "B", "C"] }), 2) === null, "切点不能让后半只剩一站");
}

// 合并
{
  const a = route({ 停靠: ["[[A]]", "[[B]]", "[[C]]"], 线段样式: [{ 线型: "虚线" }, { 宽: 3 }] });
  const b = route({ id: "r2", 名称: "另一条", 停靠: ["[[C]]", "[[D]]"], 线段样式: [{ 颜色: "#c25b4e" }] });
  const r = mergeRouteItems(a, b);
  ok(!!r && r.droppedShared, "首尾同站 → 并掉那一站");
  ok(String(stopsOf(a)) === "[[A]],[[B]],[[C]],[[D]]", "接上后半路径");
  ok((a["线段样式"] as any[]).length === 3, "段数 3 = 站数 4 - 1");
  ok((a["线段样式"] as any[])[2]["颜色"] === "#c25b4e", "后半的段样式接在尾部");
  ok(a["id"] === "r1" && a["名称"] === "黄巾之乱", "合并保留 a 的 id 与名字");
  ok(segCountConsistent(a), "合并后段数自洽");

  const c1 = route({ 停靠: ["[[A]]", "[[B]]"], 线段样式: [{}] });
  const c2 = route({ id: "r3", 停靠: ["[[X]]", "[[Y]]"], 线段样式: [{ 宽: 2 }] });
  const r2 = mergeRouteItems(c1, c2);
  ok(!!r2 && !r2.droppedShared, "首尾不同站 → 不并站");
  ok(String(stopsOf(c1)) === "[[A]],[[B]],[[X]],[[Y]]", "四站串起来");
  ok((c1["线段样式"] as any[]).length === 3, "中间多出的桥接段也有位置");
  ok(Object.keys((c1["线段样式"] as any[])[1]).length === 0, "桥接段是空档");
  ok((c1["线段样式"] as any[])[2]["宽"] === 2, "b 的段样式排在桥接段之后");

  ok(mergeRouteItems(route({ 停靠: ["[[A]]"] }), b) === null, "a 不足两站不合并");
  ok(mergeRouteItems(a, { 名称: "没停靠" }) === null, "b 没有停靠键不合并");
  const noSeg = route({ 停靠: ["[[A]]", "[[B]]"] });
  const withSeg = route({ id: "r4", 停靠: ["[[B]]", "[[C]]"] });
  ok(!!mergeRouteItems(noSeg, withSeg), "a 没有段样式时合并不报错");
  ok(routeStopKey({ 途经: ["A", "B"] }) === "途经", "停靠键别名（途经）认得");
  ok(routeSegKey({ segStyles: [] }) === "segStyles", "段样式别名（segStyles）认得");
}

// 落到路线册文本：拆出来的后半能写进册子并读回来
{
  const content = `---\n类型: 路线册\n路线:\n  - id: r1\n    名称: 长路\n    停靠:\n      - 甲\n      - 乙\n      - 丙\n    线段样式:\n      - 线型: 虚线\n      - 宽: 3\n---\n\n正文\n`;
  const doc = readRouteBook(content);
  ok(!!doc, "样例路线册能解析");
  const head = doc!.routes[0];
  const tail = splitRouteItem(head, 1);
  ok(!!tail, "三站在第 2 站处能拆");
  const next = writeRouteBook({ ...doc!, routes: [head] });
  const appended = appendRouteBookItem(next, tail!);
  const back = readRouteBook(appended!);
  ok(!!back && back.routes.length === 2, "拆出的后半能追加进册子");
  ok(!!back && back.routes[0]["id"] === "r1" && back.routes[1]["id"] !== "r1", "前半保住原 id");
  ok(!!back && String(back.routes[1]["停靠"]) === "乙,丙", "读回来的后半站表正确");
  ok(back!.routes.every(segCountConsistent), "写盘读回后每条段数仍自洽");
  ok(back!.body.includes("正文"), "册子正文没被动过");
}

console.log(`路线批量操作：${pass} 项通过，${fail} 项失败`);
if (fail > 0) throw new Error("路线批量操作测试失败");
