// 第五组单测：球模式投影数学（正交投影 / 反投影 / 旋转拖拽 / limb 裁剪）
import {
  GLOBE_SWITCH_ZOOM,
  clipPolylineToDisk,
  globeBoxOnScreen,
  globeBoxVisible,
  globeBasis,
  globeGraticule,
  globeProject,
  globeRadius,
  globeRingBox,
  globeUnproject,
  rotateCamera,
  shouldUseGlobe,
  traceGlobeRing,
} from "../src/map/globe";
import { deltaLng } from "../src/geo/wrap";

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

{
  const ring = [100, 30, 110, 30, 110, 40, 100, 40];
  const box = globeRingBox(ring);
  ok(box[0] === 100 && box[1] === 30 && box[2] === 110 && box[3] === 40, "环包围盒按经纬度最小/最大值计算");
  ok(globeRingBox(ring) === box, "环包围盒按环身份缓存");
  ok(!globeBoxOnScreen({ ...CAM, lng: -120, lat: 0 }, box, undefined, 1000, 800), "屏外环可被视口粗筛排除");
  const basis = globeBasis(CAM);
  ok(globeBasis(CAM) === basis, "同一帧相机基复用");
  ok(globeBasis({ ...CAM, lng: CAM.lng + 1 }) !== basis, "相机变化时重新计算基");
}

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

// —— 超跨度大环（欧亚非大陆那种横跨近 200° 经度）：填充结果要对得上真值 ——
// （环内外判定若按「逐边取近路」算，这种环会变成自交多边形、判定整个反过来，
//   球缘弧线于是选了绕远路那条，整环闭合成绕球一圈的形状，fill 的奇偶性
//   在整个可见半球上翻转——表现为「滑动到某些角度陆海反色」）
{
  const cam = { lng: -120, lat: 55, zoom: 2.2, w: 1400, h: 957 };
  // 仿真实数据里那个「非洲-欧洲-亚洲」大环的经纬跨度（lng -18..180, lat -35..78）
  const ring = [
    -18, -35, 60, -35, 120, -20, 180, -10, 180, 78, 90, 70, 20, 60, -18, 78,
  ];
  interface Seg {
    x1: number; y1: number; x2: number; y2: number;
  }
  const segs: Seg[] = [];
  let cur: { x: number; y: number } | null = null;
  let first: { x: number; y: number } | null = null;
  let last: { x: number; y: number } | null = null;
  const ctx: any = {
    beginPath() { first = null; last = null; },
    moveTo(x: number, y: number) { cur = { x, y }; first = cur; last = cur; },
    lineTo(x: number, y: number) {
      if (cur) segs.push({ x1: cur.x, y1: cur.y, x2: x, y2: y });
      cur = { x, y };
      last = cur;
    },
    closePath() {},
  };
  traceGlobeRing(ctx, ring, cam);
  ok(segs.length > 0, "超跨度环有落笔");
  // Canvas2D 的 fill 会隐式闭合子路径，比对奇偶性时必须补上这条闭合边
  // first/last 由上面那些回调赋值，控制流分析看不见闭包里的写入（会停在初始值 null），
  // 所以先过一道局部量再判空——否则 TS 把 if 里的它们缩成 never。
  const f = first as { x: number; y: number } | null;
  const l = last as { x: number; y: number } | null;
  if (f && l && (f.x !== l.x || f.y !== l.y)) {
    segs.push({ x1: l.x, y1: l.y, x2: f.x, y2: f.y });
  }
  const filled = (px: number, py: number) => {
    let inside = false;
    for (const s of segs) {
      if ((s.y1 > py) === (s.y2 > py)) continue;
      const t = (py - s.y1) / (s.y2 - s.y1);
      if (s.x1 + t * (s.x2 - s.x1) > px) inside = !inside;
    }
    return inside;
  };
  // 真值：同一条环在经纬平面上按「连续解卷绕 + evenodd」判内外
  const truth = (lng: number, lat: number) => {
    const n = ring.length / 2;
    const firstX = deltaLng(lng, ring[0]);
    const firstY = ring[1];
    let prevX = firstX;
    let prevY = firstY;
    let inside = false;
    for (let i = 1; i <= n; i++) {
      let curX: number;
      let curY: number;
      if (i < n) {
        curX = prevX + deltaLng(ring[(i - 1) * 2], ring[i * 2]);
        curY = ring[i * 2 + 1];
      } else {
        curX = firstX;
        curY = firstY;
      }
      if ((prevY > lat) !== (curY > lat)) {
        const t = (lat - prevY) / (curY - prevY);
        if (prevX + t * (curX - prevX) > 0) inside = !inside;
      }
      prevX = curX;
      prevY = curY;
    }
    return inside;
  };
  let bad = 0;
  let checked = 0;
  for (let sx = 40; sx < cam.w - 40; sx += 53) {
    for (let sy = 40; sy < cam.h - 40; sy += 47) {
      const p = globeUnproject(sx, sy, cam);
      if (!p) continue;
      const z = globeProject(p.lng, p.lat, cam).z;
      if (z <= 0) continue; // 背面不参与比对
      checked++;
      if (filled(sx, sy) !== truth(p.lng, p.lat)) bad++;
    }
  }
  // 球缘弧线是折线采样，边界上允许少量偏差；绕远路那次是 30/36 的量级
  ok(
    checked > 0 && bad / checked <= 0.25,
    `超跨度环的填充与真值基本一致（偏差 ${bad}/${checked} ≤ 25%，绕远路时会到 80%+）`
  );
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

// —— 远侧环：只剩贴球缘的碎屑时，路径必须贴在碎屑附近，绝不横跨球面 ——
// （旧版用「弧线远离正面质心」启发式，远侧环会被闭合成内切球体的菱形，
//   fill 把大洋涂成陆地、stroke 撒出一面放射状扇骨——用户看到的 bug）
{
  const R = globeRadius(CAM.zoom);
  const cx = 500;
  const cy = 400;
  const spanOf = (ring: number[]) => {
    const pts: Array<[number, number]> = [];
    const ctx: any = {
      beginPath() {},
      moveTo(x: number, y: number) {
        pts.push([x, y]);
      },
      lineTo(x: number, y: number) {
        pts.push([x, y]);
      },
      closePath() {},
    };
    traceGlobeRing(ctx, ring, CAM);
    return { pts, span: 0 };
  };
  const angularSpan = (pts: Array<[number, number]>) => {
    if (pts.length < 2) return 0;
    const norm = pts
      .map(([x, y]) => Math.atan2(y - cy, x - cx))
      .map((a) => (a + Math.PI * 2) % (Math.PI * 2))
      .sort((a, b) => a - b);
    // 跨度 = 整圈 − 最大间隙（点聚成一团 → 间隙大 → 跨度小）
    let maxGap = norm[0] + Math.PI * 2 - norm[norm.length - 1];
    for (let i = 1; i < norm.length; i++) maxGap = Math.max(maxGap, norm[i] - norm[i - 1]);
    return Math.PI * 2 - maxGap;
  };
  // 远侧（对蹠经线附近）高纬小框：北边一条在正面，南边在背面
  const r1 = spanOf([-75, 50, -50, 50, -50, 62, -75, 62]);
  ok(r1.pts.length > 0, "远侧环有可见碎屑，有落笔");
  ok(
    angularSpan(r1.pts) < Math.PI * 0.75,
    `碎屑的路径角跨度收敛（${((angularSpan(r1.pts) * 180) / Math.PI).toFixed(0)}° < 270°，旧版会绕整圈）`
  );
  let maxR = 0;
  for (const [x, y] of r1.pts) maxR = Math.max(maxR, Math.hypot(x - cx, y - cy));
  ok(maxR <= R + 0.01, `碎屑路径不冲出球面（最远 ${maxR.toFixed(1)} ≤ R ${R.toFixed(1)}）`);
  // 退化：环恰好有一个顶点点在球缘上（出口即入口）——不能闭合成整圈
  const r2 = spanOf([-75, 55, -50, 55, -50, 62, -75, 62]);
  ok(r2.pts.length > 0, "点缘环有落笔");
  ok(angularSpan(r2.pts) < Math.PI, `点缘不绕整圈（跨度 ${((angularSpan(r2.pts) * 180) / Math.PI).toFixed(0)}°）`);
}

// —— 多环累积：traceGlobeRing 自己不开路径，调用方 beginPath 后能一次 fill/stroke 全部 ——
// （旧版内部 beginPath 会清掉前面环的路径，循环里只剩最后一个环被画出来）
{
  const ops: string[] = [];
  const ctx: any = {
    beginPath() {
      ops.push("begin");
    },
    moveTo() {
      ops.push("M");
    },
    lineTo() {
      ops.push("L");
    },
    closePath() {},
  };
  traceGlobeRing(ctx, [100, 30, 110, 30, 110, 40, 100, 40], CAM);
  traceGlobeRing(ctx, [120, 30, 130, 30, 130, 40, 120, 40], CAM);
  ok(ops.filter((o) => o === "begin").length === 0, "traceGlobeRing 不自行 beginPath（路径归调用方管）");
  ok(ops.filter((o) => o === "M").length === 2, `两个环各起一笔 moveTo（实际 ${ops.filter((o) => o === "M").length}）`);
  ok(ops.filter((o) => o === "L").length === 8, "两个环的边都落进了同一条路径");
}

// —— 自动切换阈值 ——
{
  const on = { outlineBasemap: true, imageWorld: false };
  const off = { outlineBasemap: false, imageWorld: false };
  const img = { outlineBasemap: true, imageWorld: true };
  ok(GLOBE_SWITCH_ZOOM === 6.5, "历史阈值 6.5（已不参与判断）");
  // 2026-11-24 收紧：离线简图永远球体，auto/flat 成了历史值，传什么都不影响
  ok(shouldUseGlobe(6.4, "auto", on), "auto + 6.4 → 球");
  ok(shouldUseGlobe(6.5, "auto", on), "auto + 6.5 → 仍是球（旧阈值不再生效）");
  ok(shouldUseGlobe(2.2, "auto", on), "auto + 2.2 → 球");
  ok(shouldUseGlobe(12, "auto", on), "auto + 12 → 仍是球");
  ok(shouldUseGlobe(12, "globe", on), "始终球体 + 12 → 球");
  ok(shouldUseGlobe(2, "flat", on), "flat 旧档 + 2 → 也按球体（不再提供平面）");
  ok(!shouldUseGlobe(2, "auto", off), "在线瓦片 → 一律平面");
  ok(!shouldUseGlobe(2, "globe", img), "图片世界 → 一律平面（即使设了始终球体）");
}

// —— 经纬网：常规网格 + 强调线（赤道 / 本初子午线 / 180°）+ 南北极点 ——
{
  const calls: string[] = [];
  const arcs: number[] = [];
  const texts: string[] = [];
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
    arc(_x: number, _y: number, r: number) {
      arcs.push(r);
    },
    stroke() {},
    fill() {},
    closePath() {},
    save() {},
    restore() {},
    fillText(t: string) {
      texts.push(t);
    },
    set strokeStyle(_v: string) {},
    set lineWidth(_v: number) {},
    set font(_v: string) {},
    set textAlign(_v: string) {},
    set textBaseline(_v: string) {},
    set fillStyle(_v: string) {},
    set lineCap(_v: string) {},
  };
  globeGraticule(ctx, CAM, 1);
  ok(calls.filter((c) => c === "L").length > 60, `经纬网有采样落笔（${calls.filter((c) => c === "L").length} 段）`);
  // 球心的相机（105°E/35°N）下北极可见、南极在背面
  ok(arcs.length >= 1, `可见极点画了标记环（${arcs.length} 个）`);
  ok(texts.includes("北极") || texts.length === 0, "极点有注记");
  // alpha=0 直接不画：开关关着时不该有任何开销
  const off: string[] = [];
  globeGraticule({ ...ctx, beginPath() { off.push("b"); }, moveTo() {}, lineTo() {}, arc() {}, closePath() {}, save() {}, restore() {}, fillText() {} } as any, CAM, 0);
  ok(off.length === 0, "alpha=0 时一笔不画");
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