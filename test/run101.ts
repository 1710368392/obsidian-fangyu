// 第 101 组：球侧回正按钮几何与 10° 滚轮步进。
import {
  edgeGearMetrics,
  edgeToothAngle,
  edgeToothOpacity,
  gearPath,
  globeRollLayout,
  GLOBE_ROLL_ARC_SPAN,
  GLOBE_ROLL_GEAR_OUTER,
  GLOBE_ROLL_GEAR_PITCH,
  GLOBE_ROLL_GEAR_ROOT,
  GLOBE_ROLL_GEAR_ROOT_HALF,
  GLOBE_ROLL_GEAR_TIP_HALF,
  GLOBE_ROLL_MESH_BACKLASH,
  GLOBE_ROLL_MESH_PITCHES,
  rackPhaseForGearRotation,
  rollDirectionGuidePath,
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
const metrics = edgeGearMetrics(radius);
const pitchDistance = metrics.edgePitchRadius + metrics.gearPitchRadius;
const upperAngle = (low.gearMeshAngles[0] * Math.PI) / 180;
const lowerAngle = (low.gearMeshAngles[1] * Math.PI) / 180;
const upperCenter = {
  x: low.left + low.gearSize / 2,
  y: low.top + low.gearSize / 2,
};
const lowerCenter = {
  x: low.left + low.gearSize / 2,
  y: low.top + low.gearSize * 1.5 + low.gap,
};
const rackCenter = { x: 1828 / 2 + 1, y: 972 / 2 };
ok(near(low.scale, radius / 480), "控件与地球使用同一连续比例因子");
ok(near(Math.hypot(upperCenter.x - rackCenter.x, upperCenter.y - rackCenter.y), pitchDistance), "上齿轮中心按节圆外切定位");
ok(near(Math.hypot(lowerCenter.x - rackCenter.x, lowerCenter.y - rackCenter.y), pitchDistance), "下齿轮中心按节圆外切定位");
ok(near(lowerAngle - upperAngle, (GLOBE_ROLL_MESH_PITCHES * metrics.pitchDegrees * Math.PI) / 180), "双齿轮接触点相隔整数齿距");
ok(low.gap > 0, "双齿轮保持正向间隙");
ok(near(metrics.gearPitchRadius, low.gearSize * (GLOBE_ROLL_GEAR_PITCH / 100)), "齿顶与齿根之间定义节圆");
ok(GLOBE_ROLL_ARC_SPAN === 90, "齿弧固定为半球一半的 90°");
ok(near(metrics.edgeSize * 0.482, radius), "齿弧中心线与球体边缘重合");
ok(near(low.edgeLeft, 1828 / 2 - low.edgeSize / 2 + 1), "齿弧整体向右移动 1px");
const toothHalfHeight = (metrics.toothHeight / 2000) * metrics.edgeSize;
const rackTipRadius = metrics.edgePitchRadius + toothHalfHeight;
const gearRootRadius = low.gearSize * 0.35;
ok(near(rackTipRadius + gearRootRadius, pitchDistance), "弧齿齿尖恰好到达小齿轮齿根");
ok(metrics.count * metrics.pitchDegrees <= GLOBE_ROLL_ARC_SPAN, "齿弧齿距不超出固定弧");
ok(metrics.count * metrics.pitchDegrees > GLOBE_ROLL_ARC_SPAN - metrics.pitchDegrees, "齿弧尽量填满且保持整齿节距");
ok(metrics.toothPath.includes("Q"), "齿根连接处保留弧形过渡");
ok(metrics.toothPath.startsWith("M") && metrics.toothPath.endsWith("Z"), "弧齿路径闭合");
const physicalRootWidth = metrics.physicalPitch * GLOBE_ROLL_GEAR_ROOT_HALF * 2 * (GLOBE_ROLL_GEAR_ROOT / GLOBE_ROLL_GEAR_PITCH);
const physicalPitchWidth = metrics.physicalPitch * (GLOBE_ROLL_GEAR_ROOT_HALF + GLOBE_ROLL_GEAR_TIP_HALF);
const physicalTipWidth = metrics.physicalPitch * GLOBE_ROLL_GEAR_TIP_HALF * 2 * (GLOBE_ROLL_GEAR_OUTER / GLOBE_ROLL_GEAR_PITCH);
const backlash = metrics.physicalPitch * GLOBE_ROLL_MESH_BACKLASH;
const rackRootWidth = (metrics.toothRootWidth / 1000) * metrics.edgeSize;
const rackPitchWidth = (metrics.toothWidth / 1000) * metrics.edgeSize;
const rackTipWidth = (metrics.toothTipWidth / 1000) * metrics.edgeSize;
ok(near(rackRootWidth + physicalTipWidth + backlash, metrics.physicalPitch * (GLOBE_ROLL_GEAR_OUTER / GLOBE_ROLL_GEAR_PITCH)), "弧齿齿根与小齿轮齿顶齿槽保持背隙");
ok(near(rackPitchWidth + physicalPitchWidth + backlash, metrics.physicalPitch), "弧齿节圆与小齿轮节圆齿槽保持背隙");
ok(near(rackTipWidth + physicalRootWidth + backlash, metrics.physicalPitch * (GLOBE_ROLL_GEAR_ROOT / GLOBE_ROLL_GEAR_PITCH)), "弧齿齿顶与小齿轮齿根齿槽保持背隙");
ok(near((metrics.toothHeight / 1000) * metrics.edgeSize, low.gearSize * ((GLOBE_ROLL_GEAR_OUTER - GLOBE_ROLL_GEAR_ROOT) / 100)), "弧齿径向高度与小齿轮齿顶齿根距一致");
ok(gearPath().startsWith("M") && gearPath().endsWith("Z"), "小齿轮路径闭合");
const contactAngles = Array.from({ length: metrics.count }, (_, i) => edgeToothAngle(i, metrics, 0));
ok(contactAngles.some((angle) => near(angle, low.gearMeshAngles[0])), "上接触点初始相位让弧齿正对小齿轮齿槽");
ok(contactAngles.some((angle) => near(angle, low.gearMeshAngles[1])), "下接触点初始相位让弧齿正对小齿轮齿槽");
const middleAngle = edgeToothAngle(Math.floor(metrics.count / 2), metrics, 0);
const endAngle = edgeToothAngle(0, metrics, 0);
ok(edgeToothOpacity(middleAngle) > edgeToothOpacity(endAngle), "齿弧中间实、两端渐隐");

const referencePitch = metrics.pitchDegrees;
const referenceCount = metrics.count;
const referenceRatio = metrics.gearPitchRadius / metrics.edgePitchRadius;
for (let zoom = 2.4; zoom <= 4.4; zoom += 0.1) {
  const layout = globeRollLayout({ globeActive: true, w: 1828, h: 972, zoom });
  const scaled = edgeGearMetrics(globeRadius(zoom));
  const upperCenter = {
    x: layout.left + layout.gearSize / 2,
    y: layout.top + layout.gearSize / 2,
  };
  const lowerCenter = {
    x: layout.left + layout.gearSize / 2,
    y: layout.top + layout.gearSize * 1.5 + layout.gap,
  };
  const rackCenter = { x: 1828 / 2 + 1, y: 972 / 2 };
  const pitchDistance = scaled.edgePitchRadius + scaled.gearPitchRadius;
  ok(near(Math.hypot(upperCenter.x - rackCenter.x, upperCenter.y - rackCenter.y), pitchDistance), `${zoom.toFixed(1)} 缩放保持上齿轮节圆相切`);
  ok(near(Math.hypot(lowerCenter.x - rackCenter.x, lowerCenter.y - rackCenter.y), pitchDistance), `${zoom.toFixed(1)} 缩放保持下齿轮节圆相切`);
  ok(near(layout.gearMeshAngles[1] - layout.gearMeshAngles[0], GLOBE_ROLL_MESH_PITCHES * scaled.pitchDegrees), `${zoom.toFixed(1)} 缩放保持双齿轮整数齿距`);
  ok(near(scaled.pitchDegrees, referencePitch), `${zoom.toFixed(1)} 缩放保持弧齿角距`);
  ok(scaled.count === referenceCount, `${zoom.toFixed(1)} 缩放保持齿数且无需重建齿牙 DOM`);
  ok(near(scaled.gearPitchRadius / scaled.edgePitchRadius, referenceRatio), `${zoom.toFixed(1)} 缩放保持传动比`);
  ok(near(scaled.toothWidth, metrics.toothWidth) && near(scaled.toothHeight, metrics.toothHeight), `${zoom.toFixed(1)} 缩放保持齿形比例`);
}
const phase30 = rackPhaseForGearRotation(metrics, 30);
ok(near(phase30, -metrics.pitchDegrees), "小齿轮转过一齿带动齿弧滚动一齿");
const ccwGuide = rollDirectionGuidePath(1);
const cwGuide = rollDirectionGuidePath(-1);
ok(ccwGuide.startsWith("M") && ccwGuide.endsWith("Z"), "逆时针引导线为单条闭合路径");
ok(cwGuide.startsWith("M") && cwGuide.endsWith("Z"), "顺时针引导线为单条闭合路径");
ok((ccwGuide.match(/M/g) || []).length === 1 && (cwGuide.match(/M/g) || []).length === 1, "引导线箭头与弧线首尾相衔且无断裂");
ok(ccwGuide !== cwGuide, "两个齿轮使用各自方向的引导线");
const guidePoint = (path: string, index: number) => {
  const values = path.match(/-?\d+(?:\.\d+)?/g)?.map(Number) || [];
  return { x: values[index * 2], y: values[index * 2 + 1] };
};
const tailOuter = guidePoint(ccwGuide, 0);
const headOuter = guidePoint(ccwGuide, 36);
ok(Math.hypot(headOuter.x - 50, headOuter.y - 50) > Math.hypot(tailOuter.x - 50, tailOuter.y - 50), "引导线从尾部到头部逐渐增加线宽");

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
