/** 自动运镜纯函数：三种模式、分段、时间、取景合法性。 */
import { buildAutoCameras, type AutoCamPoint } from "../src/show/autoCamera";

let pass = 0;
let fail = 0;
function ok(cond: unknown, label: string) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${label}`);
  } else {
    fail++;
    console.error(`  ✗ ${label}`);
  }
}

const pts: AutoCamPoint[] = [
  { lat: 34, lng: 110, t: 0, name: "甲" },
  { lat: 35, lng: 112, t: 25, name: "乙" },
  { lat: 36, lng: 114, t: 50, name: "丙" },
  { lat: 35, lng: 116, t: 75, name: "丁" },
  { lat: 34, lng: 118, t: 100, name: "戊" },
];

function viewsFinite(cam: ReturnType<typeof buildAutoCameras>[number]): boolean {
  return [cam.start.lat, cam.start.lng, cam.start.zoom, cam.end.lat, cam.end.lng, cam.end.zoom].every(Number.isFinite);
}

console.log("自动运镜 · 固定 / 扫过");
const fixed = buildAutoCameras({ mode: "fixed", start: 10, end: 20, points: pts });
ok(fixed.length === 1, "固定图幅 1 段");
ok(fixed[0].from === 10 && fixed[0].to === 20, "固定图幅覆盖窗口");
ok(JSON.stringify(fixed[0].start) === JSON.stringify(fixed[0].end), "固定图幅起止同景");
ok(viewsFinite(fixed[0]), "固定图幅取景有限");
const sweep = buildAutoCameras({ mode: "sweep", start: 10, end: 20, points: pts });
ok(sweep.length === 1, "扫过点位 1 段");
ok(sweep[0].start.lat === pts[0].lat && sweep[0].end.lng === pts[4].lng, "扫过从首点到尾点");
ok(sweep[0].start.zoom === sweep[0].end.zoom, "扫过缩放不变");
ok(viewsFinite(sweep[0]), "扫过取景有限");

console.log("自动运镜 · 跟随路线");
const follow = buildAutoCameras({ mode: "follow", start: 0, end: 100, points: pts });
ok(follow.length === 3, "5 站分 3 段");
ok(follow.every(viewsFinite), "每段取景有限");
ok(follow[0].from === 0 && follow[follow.length - 1].to === 100, "覆盖整个窗口");
for (let i = 1; i < follow.length; i++) ok(follow[i].from >= follow[i - 1].to - 1e-9, `第 ${i + 1} 段接在前一段之后`);
ok(follow[0].to === 25 && follow[1].to === 50 && follow[2].to === 100, "段末优先用站点年");
ok(follow[0].end.zoom > follow[0].start.zoom, "段末比段首更近");
ok(follow.every((c, i) => c.name?.includes(`${i + 1}/${follow.length}`)), "镜头名带段号");
const two = buildAutoCameras({ mode: "follow", start: 0, end: 100, points: pts.slice(0, 2) });
ok(two.length === 1 && two[0].from === 0 && two[0].to === 100, "2 站只有 1 段");
ok(two[0].end.zoom > two[0].start.zoom, "2 站止景更近");

console.log("自动运镜 · 兜底");
ok(buildAutoCameras({ mode: "follow", start: 0, end: 100, points: [pts[0]] }).length === 1, "单点跟随退化为固定图幅");
ok(buildAutoCameras({ mode: "sweep", start: 0, end: 100, points: [] }).length === 0, "没有点不生成");
ok(buildAutoCameras({ mode: "fixed", start: 10, end: 10, points: pts }).length === 0, "零长度窗口不生成");
const bad = buildAutoCameras({
  mode: "sweep",
  start: 0,
  end: 100,
  points: [
    { lat: NaN, lng: 110 },
    { lat: 95, lng: 200 },
    { lat: 30, lng: 110 },
  ],
});
ok(bad.length === 1 && bad[0].start.lat === 30 && bad[0].start.lng === 110, "非法点被过滤，只留有效点");
const noT = buildAutoCameras({ mode: "follow", start: 0, end: 60, points: pts.slice(0, 4).map(({ lat, lng }) => ({ lat, lng })) });
ok(noT.length === 2 && noT[1].to === 60, "没有站点年时按站序均分");

console.log(`\n${fail ? "失败" : "通过"}：${pass} 项`);
if (fail) process.exit(1);
