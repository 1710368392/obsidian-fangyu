// 第五组单测：球模式投影数学（正交投影 / 反投影 / 旋转拖拽 / limb 裁剪）
import {
  GLOBE_SWITCH_ZOOM,
  clipPolylineToDisk,
  globeBoxVisible,
  globeGraticule,
  globeProject,
  globeRadius,
  globeUnproject,
  rotateCamera,
  shouldUseGlobe,
  traceGlobeRing,
} from "../src/map/globe";

let pass = 0;
let fail = 0;

function near(a: number, b: number, eps = 1e-6): boolean {
  return Math.abs(a - b) < eps;
}

function ok(cond: boolean, msg: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log("  ✗ " + msg);
  }
}

const CAM = { lng: 105, lat: 35, zoom: 3, w: 1000, h: 800 };

// —— 半径映射：与 Mercator 中心地面尺度连续，翻倍关系 ——
ok(near(globeRadius(0), 256 / (2 * Math.PI), 1e-9), "R(0) = 256/2π");
ok(near(globeRadius(2.2), 187.4, 0.5), "R(2.2) ≈ 187px（地球视角）");
ok(near(globeRadius(4) / globeRadius(3), 2, 1e-9), "zoom +1 → 半径翻倍");
ok(globeRadius(4.6) > 900, "R(4.6) > 900px（中国视角球体溢出屏幕，沉浸感）");

// —— 正交投影基本方向 ——
{
  const c = globeProject(105, 35, CAM);
  ok(near(c.x, 500) && near(c.y, 400), "相机正下方 → 屏幕中心");
  ok(c.visible, "相机正下方可见");
  const n = globeProject(105, 45, CAM);
  ok(near(n.x, 500) && n.y < 400, "正北 → 中心正上方");
  ok(n.visible, "北面 10° 可见");
  const e = globeProject(115, 35, CAM);
  ok(e.x > 500 && e.y < 400 && e.y > 395, "正东 → 中心右侧（球面上同纬度点略低于中心）");
  // 赤道相机上方向才是严格纯粹的
  const EQ = { lng: 0, lat: 0, zoom: 3, w: 1000, h: 800 };
  const e2 = globeProject(10, 0, EQ);
  ok(near(e2.x, 500 + globeRadius(3) * Math.sin((10 * Math.PI) / 180), 1e-6) && near(e2.y, 400, 1e-9), "赤道相机正东 → 严格水平向右");
  const anti = globeProject(-75, -35, CAM); // 对蹠点
  ok(!anti.visible, "对蹠点不可见");
  // limb 测试用角距说话：同纬度 89.9° 经度差只有 ~71° 角距，不在 limb 上
  const limb = globeProject(89.9, 0, EQ);
  ok(limb.visible && Math.abs(limb.z) < 0.02, "角距 89.9° 贴近 limb 仍可见");
  const beyond = globeProject(90.5, 0, EQ);
  ok(!beyond.visible, "角距 90.5° 不可见");
}

// —— 反投影：圆盘内往返一致，圆盘外 null ——
{
  const pts: Array<[number, number]> = [
    [105, 35],
    [110, 40],
    [100, 30],
    [95, 38],
    [113, 33],
  ];
  for (const [lng, lat] of pts) {
    const s = globeProject(lng, lat, CAM);
    const g = globeUnproject(s.x, s.y, CAM);
    ok(!!g && near(g!.lng, lng, 1e-6) && near(g!.lat, lat, 1e-6), `往返 ${lng},${lat}`);
  }
  ok(globeUnproject(0, 0, CAM) === null, "圆盘外（左上角）→ null");
  const R = globeRadius(CAM.zoom);
  ok(globeUnproject(500 + R + 5, 400, CAM) === null, "圆盘外（右侧）→ null");
  ok(globeUnproject(500, 400 - R - 5, CAM) === null, "圆盘外（上侧）→ null");
}

// —— 旋转拖拽：方向、归一化、纬度限位 ——
{
  const r1 = rotateCamera({ lng: 10, lat: 0 }, 100, 0, 300);
  ok(r1.lng < 10, "向右拖 → 相机经度西移（内容跟手）");
  const r2 = rotateCamera({ lng: 10, lat: 0 }, 0, 100, 300);
  ok(r2.lat > 0, "向下拖 → 相机纬度北移（内容跟手）");
  const r3 = rotateCamera({ lng: 179, lat: 0 }, -500, 0, 300);
  ok(r3.lng < 0, "179° 继续西拖 → 越过日界线归一化到负经度");
  const r4 = rotateCamera({ lng: 0, lat: 84 }, 0, 5000, 300);
  ok(r4.lat === 85, "纬度限位 ±85");
  const r5 = rotateCamera({ lng: 0, lat: -84 }, 0, -5000, 300);
  ok(r5.lat === -85, "纬度限位 -85");
  const r6 = rotateCamera({ lng: 0, lat: 80 }, 300, 0, 300);
  ok(Number.isFinite(r6.lng) && Math.abs(r6.lng) < 180, "高纬度横拖不爆炸（cos 兜底）");
}

// —— limb 裁剪：跨 limb 的环，连续边界 + 球缘弧线，所有落笔点都在圆盘内 ——
{
  const calls: Array<[string, number, number]> = [];
  const ctx: any = {
    beginPath() {},
    moveTo(x: number, y: number) {
      calls.push(["M", x, y]);
    },
    lineTo(x: number, y: number) {
      calls.push(["L", x, y]);
    },
    closePath() {},
  };
  // 环：两个正面对着相机，两个背面对着相机（跨 limb）
  traceGlobeRing(ctx, [10, 10, 10, -10, -170, -10, -170, 10], CAM);
  ok(calls.length > 0, "跨 limb 的环有落笔");
  const R = globeRadius(CAM.zoom);
  let allInside = true;
  for (const [, x, y] of calls) {
    if (Math.hypot(x - 500, y - 400) > R + 0.01) allInside = false;
  }
  ok(allInside, "所有落笔点都在球面圆盘内（含球缘弧线采样点）");
  const nM = calls.filter((c) => c[0] === "M").length;
  const nL = calls.filter((c) => c[0] === "L").length;
  ok(nM === 1, `可见区域是一笔连续边界（moveTo ${nM} 次）`);
  ok(nL >= 6, `隐藏段补了球缘弧线（lineTo ${nL} 次：正面边 + 切点 + 弧 + 入口）`);
  // 弧线上的点应该贴在圆上（距离 ≈ R），而不是穿到球内
  const arcPts = calls.slice(2, -2); // 去掉首尾两个正面边点之外的中间段
  let onCircle = 0;
  for (const [, x, y] of arcPts) {
    if (Math.abs(Math.hypot(x - 500, y - 400) - R) < 0.5) onCircle++;
  }
  ok(onCircle >= 3, `弧线采样点贴在球缘上（${onCircle} 个）`);
}

// —— 整环正面：普通多边形，无弧线无跳跃 ——
{
  const calls: string[] = [];
  const ctx: any = {
    beginPath() {},
    moveTo() {
      calls.push("M");
    },
    lineTo() {
      calls.push("L");
    },
    closePath() {},
  };
  traceGlobeRing(ctx, [100, 30, 110, 30, 110, 40, 100, 40], CAM);
  ok(calls.length === 5 && calls[0] === "M", `整环正面 = 1 次 moveTo + 4 次 lineTo（实际 ${calls.length} 笔）`);
}

// —— 自动切换阈值 ——
{
  const on = { outlineBasemap: true, imageWorld: false };
  const off = { outlineBasemap: false, imageWorld: false };
  const img = { outlineBasemap: true, imageWorld: true };
  ok(GLOBE_SWITCH_ZOOM === 6.5, "切换阈值 6.5");
  ok(shouldUseGlobe(6.4, "auto", on), "auto + 6.4 → 球");
  ok(!shouldUseGlobe(6.5, "auto", on), "auto + 6.5 → 平面（阈值即平面）");
  ok(shouldUseGlobe(2.2, "auto", on), "auto + 2.2 → 球");
  ok(!shouldUseGlobe(12, "auto", on), "auto + 12 → 平面");
  ok(shouldUseGlobe(12, "globe", on), "始终球体 + 12 → 球");
  ok(!shouldUseGlobe(2, "flat", on), "始终平面 + 2 → 平面");
  ok(!shouldUseGlobe(2, "auto", off), "在线瓦片 → 一律平面");
  ok(!shouldUseGlobe(2, "globe", img), "图片世界 → 一律平面（即使设了始终球体）");
}

// —— 经纬网：能画出东西且不炸 ——
{
  const calls: string[] = [];
  const ctx: any = {
    beginPath() {
      calls.push("begin");
    },
    moveTo() {
      calls.push("M");
    },
    lineTo() {
      calls.push("L");
    },
    closePath() {},
  };
  globeGraticule(ctx, CAM);
  ok(calls.length > 50, `经纬网有采样落笔（${calls.length} 次）`);
}

// —— 包围盒粗筛 ——
{
  const china: [number, number, number, number] = [73, 17, 135, 54];
  ok(globeBoxVisible(CAM, china), "中国盒子在相机 105°E 前可见");
  const alaska: [number, number, number, number] = [-175, -10, -120, 60];
  ok(globeBoxVisible(CAM, alaska), "阿拉斯加在背面但张角大，保守判可见");
  const tiny: [number, number, number, number] = [-30, -30, -29, -29];
  ok(!globeBoxVisible(CAM, tiny), "对蹠点附近小盒子判不可见");
}

// —— 路线折线裁进圆盘：冲出球面的部分必须被切掉 ——
{
  const cx = 500;
  const cy = 400;
  const R = 300;
  // 整条在球内：原样返回一条
  {
    const r = clipPolylineToDisk([{ x: 400, y: 400 }, { x: 600, y: 400 }], cx, cy, R);
    ok(r.length === 1 && r[0].length === 2, "整条在球内 → 一条子路径");
  }
  // 横穿球面（两端都在外但线段过球）：可见的弦独立成条
  {
    const r = clipPolylineToDisk([{ x: 0, y: 400 }, { x: 1000, y: 400 }], cx, cy, R);
    ok(r.length === 1 && r[0].length === 2, `横穿球面 → 一条弦（实际 ${r.length} 条）`);
    let allIn = true;
    for (const sub of r) for (const p of sub) {
      if (Math.hypot(p.x - cx, p.y - cy) > R + 0.01) allIn = false;
    }
    ok(allIn, "裁剪后所有点都在圆盘内");
    ok(r.length === 1 && Math.abs(r[0][0].x - 200) < 0.01, "弦起点在左切点 x=200");
    ok(r.length === 1 && Math.abs(r[0][1].x - 800) < 0.01, "弦终点在右切点 x=800");
  }
  // 从外进球再出土：一条连续子路径
  {
    const r = clipPolylineToDisk(
      [{ x: 0, y: 400 }, { x: 500, y: 400 }, { x: 1000, y: 400 }],
      cx,
      cy,
      R
    );
    ok(r.length === 1 && r[0].length === 3, `进-穿-出 → 一条子路径（实际 ${r.length} 条 / ${r[0]?.length ?? 0} 点）`);
    ok(r.length === 1 && Math.abs(r[0][0].x - 200) < 0.01 && Math.abs(r[0][2].x - 800) < 0.01, "切点位置正确");
  }
  // 整条在球外：空
  {
    const r = clipPolylineToDisk([{ x: 0, y: 0 }, { x: 100, y: 0 }], cx, cy, R);
    ok(r.length === 0, "整条在球外 → 空");
  }
  // 模拟 bug 场景：远处两点贴近球缘的段 + 大鼓包（折线顶点冲到球外）
  {
    const pts: Array<{ x: number; y: number }> = [];
    for (let i = 0; i <= 20; i++) {
      const t = i / 20;
      // 一条从 (500,150) 鼓到 (950,400) 的弧（模拟贝塞尔鼓包冲出右 limb）
      pts.push({ x: 500 + 450 * t, y: 150 + 250 * t - 300 * Math.sin(Math.PI * t) });
    }
    const r = clipPolylineToDisk(pts, cx, cy, R);
    ok(r.length >= 1, "鼓包折线至少剩一截");
    let allIn = true;
    for (const sub of r) for (const p of sub) {
      if (Math.hypot(p.x - cx, p.y - cy) > R + 0.01) allIn = false;
    }
    ok(allIn, "鼓包冲出球面的部分被裁掉");
  }
}

console.log(`\n球投影数学：${pass} 项通过，${fail} 项失败`);
if (fail > 0) process.exit(1);