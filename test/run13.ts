// R5.3 预烘焙单位球向量：packed 投影与 globeProject 数学等价 + 精度 + 缓存
import {
  GlobeCam,
  globeBasis,
  globeProject,
  globeRadius,
  packedRing,
  projectUnit,
} from "../src/map/globe";

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean) => {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  ✗ ${name}`);
  }
};

/** packed 路径投影一个度点（走完整的 pack → projectUnit 管线） */
function packedProject(lng: number, lat: number, cam: GlobeCam): { x: number; y: number; z: number } {
  const packed = packedRing([lng, lat]);
  const b = globeBasis(cam);
  const out = new Float64Array(3);
  projectUnit(packed.vec[0], packed.vec[1], packed.vec[2], b, out, 0);
  return { x: out[0], y: out[1], z: out[2] };
}

const camOf = (lng: number, lat: number, zoom: number): GlobeCam => ({
  lng,
  lat,
  zoom,
  w: 1600,
  h: 1000,
});

// 1) 数学等价：常规点 / 跨日界线 / 极点 / 高纬相机
{
  const cases: Array<[GlobeCam, number, number]> = [
    [camOf(105, 35, 4.6), 116.4, 39.9], // 常规
    [camOf(105, 35, 5.2), 10, 50], // 西欧
    [camOf(179, 10, 5.0), -179.5, -20], // 跨日界线（相机在 179，点在 -179.5）
    [camOf(-179, -10, 5.0), 179.9, 30], // 反向跨日界线
    [camOf(0, 85, 4.0), 120, 89.99], // 近极点（非极点顶点）
    [camOf(120, -40, 6.0), -58, -34], // 南半球
  ];
  let worst = 0;
  for (const [cam, lng, lat] of cases) {
    const ref = globeProject(lng, lat, cam);
    const got = packedProject(lng, lat, cam);
    worst = Math.max(worst, Math.abs(ref.x - got.x), Math.abs(ref.y - got.y), Math.abs(ref.z - got.z));
  }
  // Float32 向量量化 + 恒等式展开在大角差时的浮点抵消，~1e-5px 量级；
  // 一个像素是 1，这个误差比屏幕一个物理像素小十万倍
  ok(`投影等价（6 组机位最大偏差 ${worst.toExponential(2)} < 0.001px）`, worst < 0.001);
}

// 2) 极点顶点：(180,-90) 与 (-180,-90) 是同一个球面点——packed 也要投到同一点
{
  const cam = camOf(105, 35, 4.6);
  const a = packedProject(180, -90, cam);
  const b = packedProject(-180, -90, cam);
  ok("极点两投影重合", Math.abs(a.x - b.x) < 0.001 && Math.abs(a.y - b.y) < 0.001);
  const ref = globeProject(180, -90, cam);
  ok("极点与 globeProject 一致", Math.abs(a.x - ref.x) < 0.001 && Math.abs(a.y - ref.y) < 0.001);
}

// 3) Float32 精度：z7 球半径 5215px 时误差 < 0.01px（12 号计划的取舍依据）
{
  const cam = camOf(105, 35, 7.0);
  let worst = 0;
  for (let i = 0; i < 200; i++) {
    const lng = -180 + (i * 360) / 200;
    const lat = -85 + ((i * 37) % 170);
    const ref = globeProject(lng, lat, cam);
    const got = packedProject(lng, lat, cam);
    worst = Math.max(worst, Math.abs(ref.x - got.x), Math.abs(ref.y - got.y));
  }
  ok(`z7 精度（最大偏差 ${worst.toExponential(2)}px < 0.01px）`, worst < 0.01);
}

// 4) 包围盒烘焙：与手工扫描一致（含跨日界线环）
{
  const ring = [10, 50, -170, 60, -160, 40, 10, 50]; // 顶点跨 ±180
  const p = packedRing(ring);
  ok("盒 minLng=−170", p.box[0] === -170);
  ok("盒 maxLng=10", p.box[2] === 10);
  ok("盒纬度带 [40,60]", p.box[1] === 40 && p.box[3] === 60);
  ok("顶点数", p.n === 4);
}

// 5) 极点标记：极环带标记（|lat|≥89.9 才算）、普通环没有
{
  const south = packedRing([100, -80, 120, -90, -100, -89.95, 100, -80]);
  ok(
    "极环标记逐点正确（-80 否 / -90 是 / -89.95 是）",
    south.pole !== null && south.pole![0] === 0 && south.pole![1] === 1 && south.pole![2] === 1
  );
  const plain = packedRing([10, 50, 11, 51, 12, 50]);
  ok("普通环无极点标记", plain.pole === null);
}

// 6) 缓存：同数组返回同对象（WeakMap 身份缓存）
{
  const ring = [1, 2, 3, 4, 5, 6];
  ok("同环同对象", packedRing(ring) === packedRing(ring));
  ok("异环异对象", packedRing([7, 8, 9, 10, 11, 12]) !== packedRing(ring));
  // 原环引用保留（limb 弧方向判定要在度上跑解卷绕）
  ok("原环引用保留", packedRing(ring).ring === ring);
}

// 7) 退化输入：空环 / 单点环不炸，n 正确
{
  ok("空环 n=0", packedRing([]).n === 0);
  ok("单点环 n=1", packedRing([10, 20]).n === 1);
}

// 8) globeBasis 与 globeProject 的半径/中心语义一致
{
  const cam = camOf(10, 50, 5.2);
  const b = globeBasis(cam);
  ok("半径一致", b.R === globeRadius(cam.zoom));
  ok("中心一致", b.cx === cam.w / 2 && b.cy === cam.h / 2);
  const p = globeProject(30, 60, cam);
  const got = packedProject(30, 60, cam);
  ok("basis 端到端一致", Math.abs(p.x - got.x) < 1e-4 && Math.abs(p.y - got.y) < 1e-4);
}

console.log(`R5.3 预烘焙（packed）：${pass} 项通过，${fail} 项失败`);
if (fail > 0) process.exit(1);
