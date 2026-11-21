// 第 79 组：地点沿革卡（只读摘要：存在分段 / 别称 / 出处）。
import { placeAlmanac } from "../src/index/placeAlmanac";
import type { Place } from "../src/index/placeIndex";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

const p = (over: Partial<Place>): Place =>
  ({ label: "汉中", title: "09-汉中", start: 219, end: 263, ...over } as Place);

{
  const a = placeAlmanac(p({}), "三国志·蜀书·先主传、魏书·武帝纪");
  ok(a.exists === "219–263", "单段存在区间", a.exists);
  ok(a.aliases.length === 0, "编号前缀不算别称", a.aliases.join("/"));
  ok(a.source === "三国志·蜀书·先主传、魏书·武帝纪", "出处原文", a.source);
}

{
  const a = placeAlmanac(p({ start: null, end: null, spans: undefined }));
  ok(a.exists === "一直存在", "没写年代 = 一直存在", a.exists);
  ok(a.source === "", "没写出处 = 空串", a.source);
}

{
  const a = placeAlmanac(p({ spans: [{ start: 45, end: 190 }, { start: 220, end: 534, fuzzyEnd: true }] }));
  ok(a.exists === "45–190；220–约534", "多段与约数原样展示", a.exists);
}

{
  const a = placeAlmanac(p({ label: "长安", name: "西京", title: "02-长安城" }));
  ok(a.aliases.length === 2 && a.aliases[0] === "西京" && a.aliases[1] === "长安城", "顶层名称与文件名都进别称", a.aliases.join("/"));
  const same = placeAlmanac(p({ label: "汉中", name: "汉中", title: "09-汉中" }));
  ok(same.aliases.length === 0, "和显示名相同的称呼不重复列出", same.aliases.join("/"));
}

{
  ok(placeAlmanac(p({}), ["三国志", "华阳国志"]).source === "三国志、华阳国志", "出处列表拼成顿号");
  ok(placeAlmanac(p({}), 42).source === "42", "数字出处转字符串");
  ok(placeAlmanac(p({}), ["", null, "华阳国志"]).source === "华阳国志", "出处列表跳过空项");
}

{
  const a = placeAlmanac(p({ start: -221, end: -206 }));
  ok(a.exists.includes("前 221") && a.exists.includes("前 206"), "公元前年份", a.exists);
}

console.log(`\n地点沿革卡：${pass} 项通过，${fail} 项失败`);
if (fail) process.exit(1);
