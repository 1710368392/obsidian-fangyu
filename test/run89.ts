// 第 89 组：时期带比例尺（短时期保底、分段宽度、点时期取第一帧）。
import fs from "node:fs";
import {
  buildPeriodScale,
  keyframeYearForPeriod,
  PERIOD_STRIP_MIN_SHARE,
  type HistoryPack,
} from "../src/history/pack";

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

function packOf(periods: Array<{ name: string; from: number; to: number }>, years: number[]): HistoryPack {
  return {
    id: "t",
    name: "测试",
    version: 2,
    bounds: { west: 90, east: 130, south: 15, north: 50 },
    range: { from: periods[0].from, to: periods[periods.length - 1].to },
    defaultYear: years[0],
    periods,
    keyframes: years.map((year) => ({ year, label: String(year), features: [feature] })),
  };
}

// ---- 1. 合成包：短时期保底 ----
{
  const pack = packOf(
    [
      { name: "长", from: -1000, to: 0 },
      { name: "短", from: 1, to: 30 },
      { name: "中", from: 31, to: 500 },
    ],
    [-1000, 1, 31]
  );
  const s = buildPeriodScale(pack);
  const width = (name: string) => {
    const seg = s.segments.find((x) => x.period === name)!;
    return seg.end - seg.start;
  };
  ok(width("短") >= PERIOD_STRIP_MIN_SHARE - 1e-9, "短时期至少占 2% 带宽", `${(width("短") * 100).toFixed(2)}%`);
  ok(width("长") > width("短") * 1.5, "长时期仍明显更宽");
  ok(Math.abs(width("长") + width("短") + width("中") - 1) < 1e-9, "三段宽度合计为 1");
  let prev = -1;
  let mono = true;
  for (let y = -1000; y <= 500; y++) {
    const p = s.progressOf(y);
    if (p < prev - 1e-9) mono = false;
    prev = p;
  }
  ok(mono, "年份递增时位置不倒退");
}

// ---- 2. 点时期取第一帧；没有帧就返回 null ----
{
  const pack = packOf(
    [
      { name: "有帧", from: -500, to: -100 },
      { name: "空档", from: -99, to: 100 },
    ],
    [-450, -300]
  );
  ok(keyframeYearForPeriod(pack, pack.periods[0]) === -450, "有帧时期返回第一帧");
  ok(keyframeYearForPeriod(pack, pack.periods[1]) === null, "没有帧的时期返回 null");
}

// ---- 3. 真实中国包：短时期保底、战国取前403、近现代没帧 ----
{
  const file = "data/history/china.json";
  if (fs.existsSync(file)) {
    const pack = JSON.parse(fs.readFileSync(file, "utf8")) as HistoryPack;
    const s = buildPeriodScale(pack);
    const widths = pack.periods.map((p) => {
      const seg = s.segments.find((x) => x.period === p.name);
      return seg ? seg.end - seg.start : 0;
    });
    ok(Math.min(...widths) >= PERIOD_STRIP_MIN_SHARE - 1e-6, "中国包每个时期至少 2%", `最小 ${(Math.min(...widths) * 100).toFixed(2)}%`);
    const zhanguo = pack.periods.find((p) => p.name === "战国")!;
    ok(keyframeYearForPeriod(pack, zhanguo) === -403, "战国点第一帧 = 前403", String(keyframeYearForPeriod(pack, zhanguo)));
    const xiandai = pack.periods.find((p) => p.name === "近现代")!;
    ok(keyframeYearForPeriod(pack, xiandai) === null, "近现代还没关键帧：返回 null");
  }
}

// ---- 4. 世界包沿用同一套接口（不投入内容，但公式能跑） ----
{
  const file = "data/history/world.json";
  if (fs.existsSync(file)) {
    const pack = JSON.parse(fs.readFileSync(file, "utf8")) as HistoryPack;
    const s = buildPeriodScale(pack);
    const min = Math.min(
      ...pack.periods.map((p) => {
        const seg = s.segments.find((x) => x.period === p.name);
        return seg ? seg.end - seg.start : 0;
      })
    );
    ok(min >= PERIOD_STRIP_MIN_SHARE - 1e-6, "世界包每个时期至少 2%", `最小 ${(min * 100).toFixed(2)}%`);
  }
}

console.log(`时期带比例尺：${pass} 项通过，${fail} 项失败`);
if (fail > 0) process.exit(1);
