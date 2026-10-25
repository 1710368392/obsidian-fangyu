// 图版比例尺与图例排版（D 图版最后一公里）：纯几何，不依赖 canvas
import { niceScaleKm } from "../src/export/plate";
import { layoutLegend, scaleBarMaxPx } from "../src/export/plateGfx";

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean) => {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  ✗ ${name}`);
  }
};

// ---------- niceScaleKm ----------
{
  // 每像素 1 公里、版心 600px：目标 252km → 取整到 200km / 200px
  const r = niceScaleKm(1, 600);
  ok("1km/px 取 200 公里", r?.km === 200 && Math.round(r.px) === 200);
}
{
  // 每像素 0.01 公里（10 米）：目标 2.52km → 2km / 200px
  const r = niceScaleKm(0.01, 600);
  ok("0.01km/px 取 2 公里", r?.km === 2 && Math.round(r.px) === 200);
}
{
  // 每像素 1000 公里（世界图）：200,000 公里档
  const r = niceScaleKm(1000, 600);
  ok("1000km/px 取 20 万公里", r?.km === 200000);
}
{
  // 非法输入一律 null —— 宁可空着也不印假刻度
  ok("kmPerPx=0 返回 null", niceScaleKm(0, 600) === null);
  ok("kmPerPx 负数返回 null", niceScaleKm(-1, 600) === null);
  ok("maxPx=0 返回 null", niceScaleKm(1, 0) === null);
  ok("NaN 返回 null", niceScaleKm(NaN, 600) === null);
}
{
  // 任意量级下：长度不超上限，且公里数是 1/2/5 × 10ⁿ
  let allNice = true;
  let allFit = true;
  for (let e = -3; e <= 4; e++) {
    const r = niceScaleKm(Math.pow(10, e), 600);
    if (!r) {
      allFit = false;
      continue;
    }
    if (r.px > 600) allFit = false;
    const lead = r.km / Math.pow(10, Math.floor(Math.log10(r.km)));
    if (![1, 2, 5, 10].some((v) => Math.abs(lead - v) < 1e-6)) allNice = false;
  }
  ok("各量级都有解且不超版心", allFit);
  ok("各量级的公里数都是 1/2/5 档", allNice);
}
{
  // scaleBarMaxPx：版心的 40%
  ok("600px 版心留 240", scaleBarMaxPx(600) === 240);
}

// ---------- layoutLegend ----------
const measure = (s: string) => s.length * 20; // 每字 20px 的假字体

{
  const items = ["都邑", "战事", "关隘"].map((name) => ({ name, color: "#000" }));
  const lay = layoutLegend(items, measure, { x: 0, y: 0, width: 600, lineHeight: 34, maxLines: 2 });
  ok("三项短名排一行", lay.lines === 1 && lay.slots.length === 3);
  ok("无溢出", lay.overflow === 0 && lay.more === null);
  ok("第二项接在第一项后面", lay.slots[1].x > lay.slots[0].x);
}

{
  const items = ["一二三四五六七八", "一二三四五六七八", "一二三四五六七八"].map((name) => ({ name, color: "#000" }));
  const lay = layoutLegend(items, measure, { x: 0, y: 0, width: 600, lineHeight: 34, maxLines: 2 });
  ok("长名自动换行", lay.lines === 2);
  ok("换行后 y 下移一行", lay.slots[2].y === 34 && lay.slots[2].x === 0);
}

{
  const items = Array.from({ length: 10 }, () => ({ name: "一二三四五六七八", color: "#000" }));
  const lay = layoutLegend(items, measure, { x: 0, y: 0, width: 600, lineHeight: 34, maxLines: 2 });
  ok("两行用尽后折叠", lay.slots.length === 4);
  ok("溢出计数正确", lay.overflow === 6);
  ok("有「等 N 项」位置", !!lay.more);
  ok("「等 6 项」没越界", lay.moreOverflowRight === false);
}

{
  const lay = layoutLegend([], measure, { x: 0, y: 0, width: 600, lineHeight: 34, maxLines: 2 });
  ok("空图例不崩", lay.slots.length === 0 && lay.overflow === 0 && lay.lines === 1);
}

{
  // 起始 x 不为 0 时，宽度按「起点到右边」算
  const items = ["都邑", "战事"].map((name) => ({ name, color: "#000" }));
  const lay = layoutLegend(items, measure, { x: 500, y: 0, width: 100, lineHeight: 34, maxLines: 2 });
  ok("窄区间会换行", lay.lines === 2);
}

console.log(`图版比例尺与图例（plate）：${pass} 项通过，${fail} 项失败`);
if (fail) process.exit(1);
