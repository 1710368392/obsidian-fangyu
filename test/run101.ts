// 第 101 组：球侧回正按钮几何与 10° 滚轮步进。
import {
  edgeGearMetrics,
  edgeToothAngle,
  edgeToothOpacity,
  gearPath,
  globeRollLayout,
  GLOBE_ROLL_ARC_SPAN,
} from "../src/map/globeRollGeometry";
import { globeRadius } from "../src/map/globe";
import { basisFromQuaternion, orientationFromGeo, rollOrientation } from "../src/map/globeOrientation";
import { globeProject } from "../src/map/globe";

let pass = 0;
let fail = 0;
const ok = (condition: boolean, message: string) => {
  if (condition) pass++;
  else {
    fail++;
    console.log(`  ✗ ${message}`);
  }
};
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps;

const low = globeRollLayout({ globeActive: true, w: 1828, h: 972, zoom: 3.3 });
ok(low.visible, "低缩放球侧按钮可见");
ok(near(low.gearSize, 84 * low.scale), "小齿轮恢复原尺寸");
ok(low.left + low.gearSize * 0.15 > 1828 / 2 + globeRadius(3.3), "小齿轮齿根位于球缘外侧并与齿弧啮合");
ok(low.left + low.width <= 1828 - 8 && low.top >= 8, "低缩放按钮完整落在画布内");
const smaller = globeRollLayout({ globeActive: true, w: 1828, h: 972, zoom: 2.8 });
ok(smaller.scale < low.scale, "地球缩小时按钮随之缩小");
const larger = globeRollLayout({ globeActive: true, w: 1828, h: 972, zoom: 4 });
ok(larger.scale > low.scale, "地球放大时按钮随之放大");
ok(!globeRollLayout({ globeActive: true, w: 1828, h: 972, zoom: 7 }).visible, "高缩放球体占满屏幕时按钮自然隐藏");
ok(!globeRollLayout({ globeActive: true, w: 700, h: 972, zoom: 3.3 }).visible, "窄窗放不下时按钮隐藏");
ok(!globeRollLayout({ globeActive: false, w: 1828, h: 972, zoom: 3.3 }).visible, "非球体模式隐藏");
ok(!globeRollLayout({ globeActive: true, w: 1828, h: 972, zoom: 3.3, exporting: true }).visible, "导出期间隐藏");

const radius = globeRadius(3.3);
const metrics = edgeGearMetrics(radius, low.scale);
ok(near(low.left, 1828 / 2 + metrics.edgePitchRadius - low.gearSize * 0.105 - 4 * low.scale), "小齿轮整体向左移动 4px");
ok(GLOBE_ROLL_ARC_SPAN === 90, "齿弧固定为半球一半的 90°");
ok(near(metrics.edgeSize * 0.482, radius), "齿弧中心线与球体边缘重合");
ok(near(low.edgeLeft, 1828 / 2 - low.edgeSize / 2 + 1), "齿弧整体向右移动 1px");
const arcTip = 1828 / 2 + 1 + ((492 + metrics.toothHeight / 2 - 1.5) / 1000) * metrics.edgeSize;
const gearRootNear = low.left + low.gearSize * 0.15;
const gearCenter = low.left + low.gearSize / 2;
ok(arcTip > gearRootNear && arcTip < gearCenter, "弧齿齿尖进入小齿轮齿槽而不是停在表面");
ok(metrics.count * metrics.pitchDegrees <= GLOBE_ROLL_ARC_SPAN, "齿弧齿距不超出固定弧");
ok(metrics.count * metrics.pitchDegrees > GLOBE_ROLL_ARC_SPAN - metrics.pitchDegrees, "齿弧尽量填满且保持整齿节距");
ok(metrics.toothPath.includes("Q"), "齿根带弧形坡面");
ok(gearPath().startsWith("M") && gearPath().endsWith("Z"), "小齿轮路径闭合");
const middleAngle = edgeToothAngle(Math.floor(metrics.count / 2), metrics, 0);
const endAngle = edgeToothAngle(0, metrics, 0);
ok(edgeToothOpacity(middleAngle) > edgeToothOpacity(endAngle), "齿弧中间实、两端渐隐");
ok(low.left + low.gearSize * 0.15 > 1828 / 2 + radius && low.left + low.gearSize * 0.15 < 1828 / 2 + radius + 20 * low.scale, "小齿轮齿根靠近齿弧啮合而不是远离球缘");

const q = orientationFromGeo(105, 35);
const rolled = rollOrientation(q, 1, (10 * Math.PI) / 180);
const before = basisFromQuaternion(q).forward;
const after = basisFromQuaternion(rolled).forward;
ok(near(before.x, after.x) && near(before.y, after.y) && near(before.z, after.z), "10° 滚轮步进不改变中心");
const cam = { lng: 105, lat: 35, zoom: 3.3, w: 1200, h: 800, orientation: q, perspective: 3 };
const p0 = globeProject(115, 35, cam);
const p1 = globeProject(115, 35, { ...cam, orientation: rolled });
const angle = (p: { x: number; y: number }) => Math.atan2(-(p.y - 400), p.x - 600);
ok(angle(p1) > angle(p0), "Ctrl+滚轮向上为屏幕逆时针");

console.log(`第 101 组：球侧回正控件（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
