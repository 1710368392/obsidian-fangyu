// 第 87 组：历史政区包的校验、年份解析与随仓库分发的战国示意包。
import fs from "node:fs";
import { historyYearLabel, isHistoryPack, resolveKeyframe, type HistoryPack } from "../src/history/pack";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

const minimal = {
  id: "x",
  name: "X",
  version: 1,
  bounds: { west: 90, east: 130, south: 15, north: 50 },
  range: { from: -500, to: -200 },
  defaultYear: -400,
  periods: [{ name: "测试", from: -500, to: -200 }],
  keyframes: [
    {
      year: -400,
      label: "前400",
      features: [
        {
          id: "a",
          name: "甲",
          kind: "state",
          color: "#aabbcc",
          rings: [[100, 30, 110, 30, 110, 40]],
          label: [105, 35],
        },
      ],
    },
  ],
};
ok(isHistoryPack(minimal), "合法包通过");
ok(!isHistoryPack({ ...minimal, version: 2 }), "拒绝不支持的版本");
ok(!isHistoryPack({ ...minimal, keyframes: [] }), "拒绝空关键帧");
ok(!isHistoryPack({ ...minimal, bounds: { west: 130, east: 90, south: 0, north: 1 } }), "拒绝反向 bounds");
const badRing = JSON.parse(JSON.stringify(minimal));
badRing.keyframes[0].features[0].rings = [[100, 30, 110]];
ok(!isHistoryPack(badRing), "拒绝不足三点的环");
const badColor = JSON.parse(JSON.stringify(minimal));
badColor.keyframes[0].features[0].color = "red";
ok(!isHistoryPack(badColor), "拒绝非 hex 颜色");

ok(historyYearLabel(-403) === "前403", "负年份显示", historyYearLabel(-403));
ok(historyYearLabel(2026) === "2026", "正年份显示", historyYearLabel(2026));

const raw = fs.readFileSync("data/history/china-warring-states.json", "utf8");
const pack = JSON.parse(raw) as HistoryPack;
ok(isHistoryPack(pack), "随仓库分发的战国包合法");
ok(pack.keyframes.length === 3, "三个关键帧", String(pack.keyframes.length));
ok(resolveKeyframe(pack, -403)?.year === -403, "前403命中首帧");
ok(resolveKeyframe(pack, -390)?.year === -403, "关键帧之间沿用上一帧");
ok(resolveKeyframe(pack, -386)?.year === -386, "前386命中");
ok(resolveKeyframe(pack, -323)?.year === -323, "前323命中");
ok(resolveKeyframe(pack, -300)?.year === -323, "末尾区间沿用前323");
ok(resolveKeyframe(pack, -500) === null, "超出起点不画");
ok(resolveKeyframe(pack, 0) === null, "超出终点不画");

const ids = new Set(pack.keyframes[0].features.map((f) => f.id));
for (const id of ["qin", "chu", "qi", "zhao", "han", "wei", "yan"]) {
  ok(ids.has(id), `首帧含政权 ${id}`);
}
const last = pack.keyframes[pack.keyframes.length - 1];
ok(!last.features.some((f) => f.id === "zheng"), "前323郑已并入韩");
ok(!last.features.some((f) => f.id === "yue"), "前323越已并入楚");
ok(!!pack.events?.some((e) => e.year === -403), "带前403大事");

console.log(`\n历史政区：${pass} 项通过，${fail} 项失败`);
if (fail) process.exit(1);
