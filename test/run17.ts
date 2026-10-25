// 图版比例尺与图例排版（D 图版最后一公里）：纯几何，不依赖 canvas
import { captionForYear, ellipsize, figureLabel, niceScaleKm, plateLayout, sheetLayout } from "../src/export/plate";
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

// ---------- 图注 / 图号 ----------
{
  // 不超宽原样返回
  ok("短图注不截断", ellipsize("三国疆域", 200, (s) => s.length * 20) === "三国疆域");
  // 超宽截断并加省略号，且总宽不超上限
  const long = "三国疆域及主要都邑、战事分布（据《三国志》诸传整理）";
  const out = ellipsize(long, 200, (s) => s.length * 20);
  ok("长图注被截断", out.length < long.length && out.endsWith("…"));
  ok("截断后不超宽", out.length * 20 <= 200);
}
{
  ok("图号 3 → 图 3", figureLabel(3) === "图 3");
  ok("图号 3 子号 2 → 图 3-2", figureLabel(3, 2) === "图 3-2");
  ok("没有编号就不印", figureLabel(null) === "");
  ok("非法编号也不印", figureLabel(NaN) === "");
}
{
  // 有图注时版心要让出一行，图例跟着下移 —— 不能画在同一行上
  const a = plateLayout({ portrait: true, legend: true, caption: false });
  const b = plateLayout({ portrait: true, legend: true, caption: true });
  ok("图注让版心矮 46px", a.mapH - b.mapH === 46);
  // 图例相对「地图底边」多让 32px 给图注；绝对位置反而略微上移，
  // 因为地图本身矮了 46px —— 这条别写成绝对坐标
  const gapA = a.legendY - (a.mapY + a.mapH);
  const gapB = b.legendY - (b.mapY + b.mapH);
  ok("图例相对地图底边多让 32px", gapB - gapA === 32);
  ok("图注基线在图例上方", b.capY < b.legendY);
  ok("图注基线在地图下方", b.capY > b.mapY + b.mapH);
}
{
  // 竖版/横版都放得下：图例两行 + 图注 + 出处不能叠在一起
  for (const portrait of [true, false]) {
    const L = plateLayout({ portrait, legend: true, caption: true });
    const legendSecondLine = L.legendY + 34;
    const creditY = L.H - L.M + 10;
    ok(`${portrait ? "竖版" : "横版"}图例第二行不压出处`, legendSecondLine < creditY - 10);
  }
}

// ---------- 分年份图注 ----------
{
  const byYear = { "184": "州郡割据", "208": "三分初成", 默认: "三国疆域" };
  ok("按年份取 184", captionForYear("", byYear, 184) === "州郡割据");
  ok("按年份取 208", captionForYear("", byYear, 208) === "三分初成");
  ok("没写的年份回落默认", captionForYear("", byYear, 250) === "三国疆域");
  ok("没有默认就回落到共用句", captionForYear("共用一句", { "184": "州郡割据" }, 250) === "共用一句");
  ok("全都没有就空串", captionForYear("", {}, 208) === "");
  ok("共用句在有年份键时被年份键覆盖", captionForYear("共用", { "208": "三分初成" }, 208) === "三分初成");
  ok("year=null 走默认", captionForYear("", byYear, null) === "三国疆域");
  ok("星号也当默认", captionForYear("", { "*": "通稿" }, 999) === "通稿");
}

// ---------- 拼版版式 ----------
{
  const two = sheetLayout({ portrait: false, count: 2, legend: true });
  ok("2 幅排一行两列", two.cols === 2 && two.rows === 1);
  ok("2 幅两格同尺寸", two.cells[0].w === two.cells[1].w && two.cells[0].h === two.cells[1].h);
  ok("2 幅第二格在右边", two.cells[1].x > two.cells[0].x && two.cells[1].y === two.cells[0].y);

  const four = sheetLayout({ portrait: false, count: 4, legend: true });
  ok("4 幅排 2×2", four.cols === 2 && four.rows === 2);
  ok("4 幅四格同尺寸", four.cells.every((c) => c.w === four.cells[0].w && c.h === four.cells[0].h));
  ok("第 3 格换到下一行", four.cells[2].y > four.cells[0].y && four.cells[2].x === four.cells[0].x);

  const three = sheetLayout({ portrait: false, count: 3, legend: true });
  ok("3 幅是 2 列 2 行", three.cols === 2 && three.rows === 2);
  ok("3 幅只出 3 格", three.cells.length === 3);

  // 任意格数下：不重叠、都在版心内
  let okGeom = true;
  for (const n of [2, 3, 4]) {
    for (const portrait of [true, false]) {
      const L = sheetLayout({ portrait, count: n, legend: true });
      for (const c of L.cells) {
        if (c.x < L.M - 0.5 || c.x + c.w > L.W - L.M + 0.5) okGeom = false;
        if (c.y < L.mapTop - 0.5 || c.labelY > L.H - L.M + 0.5) okGeom = false;
      }
      for (let i = 0; i < L.cells.length; i++) {
        for (let j = i + 1; j < L.cells.length; j++) {
          const a = L.cells[i];
          const b = L.cells[j];
          const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
          if (overlap) okGeom = false;
        }
      }
    }
  }
  ok("各格不重叠且不出版心", okGeom);
}

console.log(`图版比例尺与图例（plate）：${pass} 项通过，${fail} 项失败`);
if (fail) process.exit(1);
