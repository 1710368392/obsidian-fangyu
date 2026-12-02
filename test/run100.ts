// 第 100 组：透视轨迹球（四元数 / 相机基 / 越极 / 投影往返 / 滚轮锚点）。
import {
  anchorOrientation,
  basisFromQuaternion,
  dot,
  geoVector,
  GLOBE_CAMERA_DISTANCE,
  GLOBE_ROLL_STEP,
  orientationFromGeo,
  projectionScale,
  qAxis,
  qIdentity,
  qMultiply,
  qNormalize,
  qSlerp,
  rollOrientation,
  rotateVector,
  trackballRotate,
  vectorGeo,
} from "../src/map/globeOrientation";
import { globeProject, globeRadius, globeUnproject, traceGlobeRing } from "../src/map/globe";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps;
const nearVec = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }, eps = 1e-6) =>
  near(a.x, b.x, eps) && near(a.y, b.y, eps) && near(a.z, b.z, eps);

for (const [lng, lat] of [[0, 0], [105, 35], [179, -20], [0, 90], [0, -90]] as Array<[number, number]>) {
  const q = orientationFromGeo(lng, lat);
  const b = basisFromQuaternion(q);
  ok(near(Math.hypot(q.x, q.y, q.z, q.w), 1, 1e-9), `四元数归一化 ${lng},${lat}`);
  ok(nearVec(b.right, b.right) && nearVec(b.up, b.up) && nearVec(b.forward, b.forward), "相机基向量有限");
  ok(near(dot(b.right, b.up), 0) && near(dot(b.right, b.forward), 0) && near(dot(b.up, b.forward), 0), "相机基正交");
  ok(near(dot(b.right, b.right), 1) && near(dot(b.up, b.up), 1) && near(dot(b.forward, b.forward), 1), "相机基单位长度");
  const geo = vectorGeo(b.forward);
  if (Math.abs(lat) < 89.999) ok(dot(b.up, geoVector(lng, lat + 1)) > 0, `相机 up 指北 ${lng},${lat}`);
  ok(near(geo.lat, lat, 1e-6), `中心纬度往返 ${lng},${lat}`, String(geo.lat));
  if (Math.abs(lat) < 89.999) ok(near(geo.lng, lng, 1e-6), `中心经度往返 ${lng},${lat}`, String(geo.lng));
}

const eq = orientationFromGeo(0, 0);
const right = trackballRotate(eq, 100, 0, 300);
const down = trackballRotate(eq, 0, 100, 300);
ok(vectorGeo(basisFromQuaternion(right).forward).lng < 0, "右拖相机西移，内容跟手");
ok(vectorGeo(basisFromQuaternion(down).forward).lat > 0, "下拖相机北移，内容跟手");
const axisCheck = basisFromQuaternion(qAxis(-1, 0, 0, 0.1)).forward;
ok(axisCheck.y > 0 && near(axisCheck.z, Math.cos(0.1)), "负 X 轴旋转把 forward 转向 +Y", JSON.stringify(axisCheck));
const tilted = orientationFromGeo(105, 35);
const tiltedDown = trackballRotate(tilted, 0, 55, 7000);
const tiltedDownGeo = vectorGeo(basisFromQuaternion(tiltedDown).forward);
ok(tiltedDownGeo.lat > 35, "非赤道下拖仍向北移动", JSON.stringify(tiltedDownGeo));

let polar = orientationFromGeo(0, -89.5);
for (let i = 0; i < 8; i++) polar = trackballRotate(polar, 0, -90, 300);
const afterPolar = vectorGeo(basisFromQuaternion(polar).forward);
ok(afterPolar.lat > -89.5 && afterPolar.lat < 80, "拖过南极点后继续离开，不夹在 -85°", JSON.stringify(afterPolar));
ok(Number.isFinite(afterPolar.lng) && Number.isFinite(afterPolar.lat), "越极后经纬度有限");

const rolled = qMultiply(qAxis(0, 0, 1, 0.7), eq);
const rolledCenter = vectorGeo(basisFromQuaternion(rolled).forward);
ok(near(rolledCenter.lng, 0, 1e-6) && near(rolledCenter.lat, 0, 1e-6), "纯 roll 不改变相机中心");
ok(!nearVec(basisFromQuaternion(rolled).right, basisFromQuaternion(eq).right), "roll 改变相机 right/up 基");

for (const [lng, lat] of [[105, 35], [0, 90], [0, -90]] as Array<[number, number]>) {
  const q = orientationFromGeo(lng, lat);
  const ccw = rollOrientation(q, 1);
  const restored = rollOrientation(ccw, -1);
  ok(near(Math.hypot(ccw.x, ccw.y, ccw.z, ccw.w), 1, 1e-9), `roll 结果归一化 ${lng},${lat}`);
  ok(nearVec(basisFromQuaternion(ccw).forward, basisFromQuaternion(q).forward, 1e-6), `roll 不改变中心 ${lng},${lat}`);
  ok(nearVec(restored, q, 1e-6), `顺逆 roll 互为逆操作 ${lng},${lat}`);
}
const rollCam = { lng: 0, lat: 0, zoom: 4.4, w: 1200, h: 800, orientation: eq, perspective: 3 };
const rollPoint = globeProject(10, 0, rollCam);
const ccwPoint = globeProject(10, 0, { ...rollCam, orientation: rollOrientation(eq, 1) });
const cwPoint = globeProject(10, 0, { ...rollCam, orientation: rollOrientation(eq, -1) });
const screenAngle = (point: { x: number; y: number }) => Math.atan2(-(point.y - rollCam.h / 2), point.x - rollCam.w / 2);
ok(screenAngle(ccwPoint) > screenAngle(rollPoint), "逆时针 roll 使图案在屏幕逆时针转动");
ok(screenAngle(cwPoint) < screenAngle(rollPoint), "顺时针 roll 使图案在屏幕顺时针转动");
ok(near(GLOBE_ROLL_STEP, Math.PI / 36), "每次 roll 固定为 5°");

const before = { lng: 20, lat: 10 };
const after = { lng: 24, lat: 13 };
const anchored = anchorOrientation(eq, before, after);
ok(nearVec(rotateVector(anchored, geoVector(after.lng, after.lat)), geoVector(before.lng, before.lat), 1e-6), "滚轮锚点反向旋转世界向量");
const anchorCam = { lng: 0, lat: 0, zoom: 4, w: 1200, h: 800, orientation: rolled, perspective: 3 };
const anchorScreen = { x: 690, y: 310 };
const anchorBefore = globeUnproject(anchorScreen.x, anchorScreen.y, anchorCam)!;
const zoomedCam = { ...anchorCam, zoom: 5 };
const anchorAfter = globeUnproject(anchorScreen.x, anchorScreen.y, zoomedCam)!;
const anchorQ = anchorOrientation(rolled, anchorBefore, anchorAfter);
const anchoredPoint = globeProject(anchorBefore.lng, anchorBefore.lat, { ...zoomedCam, orientation: anchorQ });
ok(near(anchoredPoint.x, anchorScreen.x, 1e-4) && near(anchoredPoint.y, anchorScreen.y, 1e-4), "透视滚轮锚点像素级回到原屏幕位置", `${anchoredPoint.x},${anchoredPoint.y}`);

const mid = qSlerp(orientationFromGeo(0, 0), orientationFromGeo(120, 40), 0.5);
ok(near(Math.hypot(mid.x, mid.y, mid.z, mid.w), 1, 1e-9), "slerp 结果归一化");
ok(nearVec(qSlerp(eq, eq, 0.3), eq), "slerp 同姿态不变");

const cam = { lng: 0, lat: 0, zoom: 4.4, w: 1200, h: 800, orientation: rolled, perspective: 3 };
for (const [lng, lat] of [[0, 0], [30, 20], [-45, -10], [80, 5]] as Array<[number, number]>) {
  const p = globeProject(lng, lat, cam);
  if (!p.visible) continue;
  const g = globeUnproject(p.x, p.y, cam);
  ok(!!g && near(g!.lng, lng, 1e-5) && near(g!.lat, lat, 1e-5), `透视投影往返 ${lng},${lat}`, g ? `${g.lng},${g.lat}` : "null");
}
ok(globeUnproject(-100, -100, cam) === null, "透视模式球盘外仍返回 null");

const ortho = globeProject(10, 0, { lng: 0, lat: 0, zoom: 3, w: 1000, h: 800 });
const persp = globeProject(10, 0, { lng: 0, lat: 0, zoom: 3, w: 1000, h: 800, perspective: 3 });
ok(persp.x > ortho.x, "透视让近侧同纬度点更大");
ok(near(persp.z, ortho.z), "透视不改变相机系深度");
ok(GLOBE_CAMERA_DISTANCE === 0, "生产球面相机使用正交投影");
ok(near(projectionScale(1, 0), 1), "正交投影中心密度倍率为 1");
ok(near(projectionScale(1, 3), Math.SQRT2), "距离 3 的透视中心密度倍率为 √2");

const q = qNormalize({ x: 0.1, y: -0.2, z: 0.3, w: 0.9 });
ok(nearVec(rotateVector(qMultiply(qIdentity(), q), { x: 1, y: 2, z: 3 }), rotateVector(q, { x: 1, y: 2, z: 3 })), "单位四元数不改变向量");

const horizonCam = { lng: 0, lat: 0, zoom: 2, w: 400, h: 400, perspective: 3 };
const ha = globeProject(60, -25, horizonCam);
const hb = globeProject(80, 85, horizonCam);
const horizon = 1 / 3;
const ht = (ha.z - horizon) / (ha.z - hb.z);
const hsa = projectionScale(ha.z, 3);
const hsb = projectionScale(hb.z, 3);
const hR = globeRadius(2);
const hax = (ha.x - 200) / (hR * hsa);
const hay = (200 - ha.y) / (hR * hsa);
const hbx = (hb.x - 200) / (hR * hsb);
const hby = (200 - hb.y) / (hR * hsb);
const hscale = projectionScale(horizon, 3);
const hx = 200 + hR * (hax + (hbx - hax) * ht) * hscale;
const hy = 200 - hR * (hay + (hby - hay) * ht) * hscale;
const horizonPoints: Array<[number, number]> = [];
const horizonCtx = {
  moveTo: (x: number, y: number) => horizonPoints.push([x, y]),
  lineTo: (x: number, y: number) => horizonPoints.push([x, y]),
} as unknown as CanvasRenderingContext2D;
traceGlobeRing(horizonCtx, [60, -25, 80, 85, 80, -85, 60, -25], horizonCam);
ok(horizonPoints.some(([x, y]) => near(x, hx, 1e-4) && near(y, hy, 1e-4)), "透视地平线交点与真实球面投影一致", `${hx},${hy}`);

console.log(`第 100 组：透视轨迹球（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
