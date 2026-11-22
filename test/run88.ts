// 第 88 组：历史轨比例尺（按时期长短分宽、短时期保底、年份往返、空档处理）。
import fs from "node:fs";
import { buildRailScale, HISTORY_RAIL_MIN_SHARE, playStartIndex, type HistoryPack } from "../src/history/pack";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

const feature = {
  id: "a",
  name: "甲",
  kind: "state" as const,
  color: "#aabbcc",
  rings: [[100, 30, 110, 30, 110, 40]],
};

function packOf(periods: Array<{ name: string; from: number; to: number }>): HistoryPack {
  return {
    id: "t",
    name: "测试",
    version: 2,
    bounds: { west: 90, east: 130, south: 15, north: 50 },
    range: { from: periods[0].from, to: periods[periods.length - 1].to },
    defaultYear: periods[0].from,
    periods,
    keyframes: [
      { year: periods[0].from, label: "起点", features: [feature] },
      { year: periods[periods.length - 1].to, label: "终点", features: [feature] },
    ],
  };
}

// ---- 1. 合成包：短时期也要拿到保底宽度 ----
{
  const pack = packOf([
    { name: "长", from: -1000, to: 0 },
    { name: "短", from: 1, to: 30 },
    { name: "中", from: 31, to: 500 },
    { name: "尾", from: 501, to: 1000 },
  ]);
  const s = buildRailScale(pack);
  const width = (name: string) => {
    const seg = s.segments.find((x) => x.period === name)!;
    return seg.end - seg.start;
  };
  ok(width("短") >= HISTORY_RAIL_MIN_SHARE - 1e-9, "短时期至少占 2% 轨宽", `${(width("短") * 100).toFixed(2)}%`);
  ok(width("长") > width("短") * 1.5, "长时期仍明显比短时期宽", `${(width("长") * 100).toFixed(1)}% vs ${(width("短") * 100).toFixed(1)}%`);
  ok(Math.abs(width("长") + width("短") + width("中") + width("尾") - 1) < 1e-9, "四段宽度合计为 1");

  // 连续年份的位置不能倒退
  let prev = -1;
  let monotonic = true;
  for (let y = -1000; y <= 1000; y++) {
    const p = s.progressOf(y);
    if (p < prev - 1e-9) monotonic = false;
    prev = p;
  }
  ok(monotonic, "年份递增时轨上位置不倒退");

  // 相邻时期在轨上必须接缝，不留一年的缝
  ok(Math.abs(s.progressOf(0) - s.progressOf(1)) < 1e-9, "相邻时期接缝对齐");

  // 年份往返（允许 1 年取整误差）
  let roundtrip = true;
  for (const y of [-1000, -777, -1, 0, 1, 15, 30, 31, 260, 500, 501, 999, 1000]) {
    if (Math.abs(s.yearAt(s.progressOf(y)) - y) > 1) roundtrip = false;
  }
  ok(roundtrip, "年份 → 位置 → 年份可往返");

  ok(s.yearAt(0) === -1000, "轨道最左 = 范围起点", String(s.yearAt(0)));
  ok(s.yearAt(1) === 1000, "轨道最右 = 范围终点", String(s.yearAt(1)));
}

// ---- 2. 合成包：单年时期也要有保底宽度，不能被画成零宽 ----
{
  const pack = packOf([
    { name: "单年", from: 0, to: 0 },
    { name: "后段", from: 1, to: 1000 },
  ]);
  const s = buildRailScale(pack);
  const seg = s.segments.find((x) => x.period === "单年")!;
  const w = seg.end - seg.start;
  ok(w >= HISTORY_RAIL_MIN_SHARE - 1e-9, "单年时期至少占 2% 轨宽", `${(w * 100).toFixed(2)}%`);
  ok(seg.end > seg.start, "单年时期不是零宽");
}

// ---- 3. 合成包：两个时期之间的空档按实际年数走，不享受保底 ----
{
  const pack = packOf([
    { name: "前段", from: -1000, to: -900 },
    { name: "后段", from: -100, to: 1000 },
  ]);
  const s = buildRailScale(pack);
  const gap = s.segments.find((x) => !x.period)!;
  ok(!!gap && gap.from === -899 && gap.to === -101, "空档范围正确", gap ? `${gap.from}..${gap.to}` : "无空档");
  const gapWidth = gap.end - gap.start;
  ok(gapWidth > 0.2 && gapWidth < 0.5, "空档宽度按 799 年占比分配", `${(gapWidth * 100).toFixed(1)}%`);
  ok(Math.abs(s.yearAt(s.progressOf(-500)) - -500) <= 1, "空档里的年份可往返");
}

// ---- 4. 真实数据包：每个时期都不小于 2%，秦 / 五代这类短时期真的变宽 ----
for (const file of ["data/history/china.json", "data/history/world.json"]) {
  if (!fs.existsSync(file)) continue;
  const pack = JSON.parse(fs.readFileSync(file, "utf8")) as HistoryPack;
  const s = buildRailScale(pack);
  const widths = pack.periods.map((p) => {
    const seg = s.segments.find((x) => x.period === p.name);
    return seg ? seg.end - seg.start : 0;
  });
  const min = Math.min(...widths);
  ok(min >= HISTORY_RAIL_MIN_SHARE - 1e-6, `${file} 每个时期至少 2%`, `最小 ${(min * 100).toFixed(2)}%`);

  const short = pack.periods.find((p) => p.name.includes("五代")) ?? pack.periods.reduce((a, b) => (b.to - b.from < a.to - a.from ? b : a));
  const shortSeg = s.segments.find((x) => x.period === short.name)!;
  const shortW = shortSeg.end - shortSeg.start;
  const linearW = (short.to - short.from) / (pack.range.to - pack.range.from);
  ok(shortW > linearW * 1.8, `${file}「${short.name}」比线性比例明显更宽`, `${(shortW * 100).toFixed(2)}% vs 线性 ${(linearW * 100).toFixed(2)}%`);

  let mono = true;
  let prev = -1;
  for (let y = pack.range.from; y <= pack.range.to; y += 7) {
    const p = s.progressOf(y);
    if (p < prev - 1e-9) mono = false;
    prev = p;
  }
  ok(mono, `${file} 年份递增时位置不倒退`);

  let rt = true;
  for (const k of pack.keyframes) {
    if (Math.abs(s.yearAt(s.progressOf(k.year)) - k.year) > 1) rt = false;
  }
  ok(rt, `${file} 关键帧年份可往返`);
}

// ---- 5. 播放起点：两帧之间要取下一帧，不能返回 -1 ----
{
  const pack = packOf([
    { name: "前段", from: -1000, to: -600 },
    { name: "后段", from: -599, to: 1000 },
  ]);
  // 合成包只有起点 / 终点两帧，直接用真实中国包的帧序更贴近现场
  const real = fs.existsSync("data/history/china.json")
    ? (JSON.parse(fs.readFileSync("data/history/china.json", "utf8")) as HistoryPack)
    : pack;
  const years = real.keyframes.map((k) => k.year);
  const idx = (y: number) => years.indexOf(y);
  ok(playStartIndex(real, -403) === idx(-403), "正好在关键帧上：返回该帧");
  ok(playStartIndex(real, -500) === idx(-403), "落在两帧之间：返回下一帧", `得到 ${playStartIndex(real, -500)}`);
  ok(playStartIndex(real, -300) === idx(-221), "落在 386..323 一带：返回其后的第一帧", `得到 ${playStartIndex(real, -300)}`);
  ok(playStartIndex(real, 3000) === -1, "超过最后一帧：返回 -1");
}

console.log(`历史轨比例尺：${pass} 项通过，${fail} 项失败`);
if (fail > 0) process.exit(1);
