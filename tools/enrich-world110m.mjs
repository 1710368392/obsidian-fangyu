// 给 110m 世界底图补岛 + 生成逐环包围盒。在 build-world.mjs 之后运行：
//   node tools/enrich-world110m.mjs
//
//  为什么：110m 源数据（Natural Earth 1:110m）根本不含那些小岛——斯瓦尔巴
//  周边的碎岛、法兰士约瑟夫地群岛、北极群岛的配角岛、凯尔盖朗……z<4.8 的
//  世界视图因此「俄罗斯以北的小块时有时无」（放大跨过 4.8 换 10m 才长出来，
//  换档带滞回，同一缩放级看历史）。2026-10-24 用户截图。
//
//  做法：从 world-outline-10m.json 里挑出「包围盒跨度 ≥ MIN_SPAN 且不与 110m
//  任何环的包围盒相交」的环补进 110m 的 land——相交的不补（那是 110m 已有
//  的岛的邻岛/碎块，110m 的粗轮廓已经在画它们）。跨度 0.2° 在 z4.5 约 3px，
//  是世界视图「看得见」的门槛；再小的补了也低于渲染亚像素阈值。
//
//  顺带给全部 110m 环算包围盒（landBoxes）：加载器据此走逐环视口裁剪 +
//  亚像素环跳过，补进来的环不增加世界视图的无效开销。

import fs from "node:fs";

const FILE_110 = "data/world-outline.json";
const FILE_10 = "data/world-outline-10m.json";
/** 岛环补进 110m 的包围盒跨度门槛（度） */
const MIN_SPAN = 0.2;

const w110 = JSON.parse(fs.readFileSync(FILE_110, "utf8"));
const w10 = JSON.parse(fs.readFileSync(FILE_10, "utf8"));

const boxOf = (ring) => {
  let a = 999, b = -999, c = 999, d = -999;
  for (let i = 0; i < ring.length; i += 2) {
    if (ring[i] < a) a = ring[i];
    if (ring[i] > b) b = ring[i];
    if (ring[i + 1] < c) c = ring[i + 1];
    if (ring[i + 1] > d) d = ring[i + 1];
  }
  return [a, c, b, d];
};

const boxes110 = w110.land.map(boxOf);
const overlap = (b) => boxes110.some((o) => !(b[2] < o[0] || b[0] > o[2] || b[3] < o[1] || b[1] > o[3]));

let added = 0, addedPts = 0;
for (let i = 0; i < w10.land.length; i++) {
  const b = w10.landBoxes[i];
  const span = Math.max(b[2] - b[0], b[3] - b[1]);
  if (span < MIN_SPAN) continue;
  if (overlap(b)) continue;
  w110.land.push(w10.land[i]);
  boxes110.push(b);
  added++;
  addedPts += w10.land[i].length / 2;
}

// 全部环的包围盒（含新补的），写入文件启用渲染端逐环裁剪
w110.landBoxes = boxes110;

const pts = (arr) => arr.reduce((n, r) => n + r.length / 2, 0);
fs.writeFileSync(FILE_110, JSON.stringify(w110));
console.log(
  `补 ${added} 环 / ${addedPts} 点 → land 共 ${w110.land.length} 环 / ${pts(w110.land)} 点，` +
  `landBoxes ${w110.landBoxes.length} 条`
);
