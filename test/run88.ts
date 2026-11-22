// 第 88 组：历史播放起点（年份在两帧之间时取下一帧，不返回 -1）。
import fs from "node:fs";
import { playStartIndex, type HistoryPack } from "../src/history/pack";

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

function packOf(years: number[]): HistoryPack {
  return {
    id: "t",
    name: "测试",
    version: 2,
    bounds: { west: 90, east: 130, south: 15, north: 50 },
    range: { from: years[0], to: years[years.length - 1] },
    defaultYear: years[0],
    periods: [{ name: "全程", from: years[0], to: years[years.length - 1] }],
    keyframes: years.map((year) => ({ year, label: String(year), features: [feature] })),
  };
}

// ---- 1. 合成包：精确命中 / 两帧之间 / 边界 ----
{
  const pack = packOf([-1000, -500, 0, 500, 1000]);
  ok(playStartIndex(pack, -500) === 1, "正好在关键帧上：返回该帧", String(playStartIndex(pack, -500)));
  ok(playStartIndex(pack, -750) === 1, "两帧之间：返回下一帧", String(playStartIndex(pack, -750)));
  ok(playStartIndex(pack, -1200) === 0, "早于第一帧：返回第一帧", String(playStartIndex(pack, -1200)));
  ok(playStartIndex(pack, 1000) === 4, "最后一帧：返回最后一帧", String(playStartIndex(pack, 1000)));
  ok(playStartIndex(pack, 1200) === -1, "晚于最后一帧：返回 -1", String(playStartIndex(pack, 1200)));
}

// ---- 2. 真实中国包：拖到非关键帧年份后，播放能从下一帧起步 ----
{
  const file = "data/history/china.json";
  if (fs.existsSync(file)) {
    const pack = JSON.parse(fs.readFileSync(file, "utf8")) as HistoryPack;
    const years = pack.keyframes.map((k) => k.year);
    const idx = (y: number) => years.indexOf(y);
    ok(playStartIndex(pack, -403) === idx(-403), "中国包：前403 命中本帧", String(playStartIndex(pack, -403)));
    ok(playStartIndex(pack, -500) === idx(-403), "中国包：前500 取下一帧 前403", String(playStartIndex(pack, -500)));
    ok(playStartIndex(pack, -300) === idx(-221), "中国包：前300 取下一帧 前221", String(playStartIndex(pack, -300)));
    ok(playStartIndex(pack, 3000) === -1, "中国包：超出末帧返回 -1");
  }
}

console.log(`历史播放起点：${pass} 项通过，${fail} 项失败`);
if (fail > 0) process.exit(1);
