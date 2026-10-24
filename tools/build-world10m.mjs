// 构建世界底图（离线、一次性）：NE 10m 的 land / admin_0_countries shapefile → data/world-outline.json
//
//  与旧版（110m）的区别：
//   1) 输入 10m（点数是 110m 的几十倍），必须 RDP 简化 + 每环点数上限，否则体积与帧时都爆
//   2) **输出每环的包围盒**（landBoxes）：10m 的陆地有一两千个环，逐帧全 trace 是 60~90ms；
//      靠包围盒把视口外的环整条跳过，回到可接受区间
//   3) format 升到 "fangyu-world/2"，带 precision=10——加载器据此关掉「110m 换 10m」的 LOD 补丁
//
//  用法：node tools/build-world10m.mjs <ne_10m_land.shp> <ne_10m_admin_0_countries.shp> <out.json> [eps]
//
//  参数取舍（和 build-admin1 同一个道理：eps/dec/maxPts 一起定）：
//   - eps 0.01° ≈ 1.1km：10m 数据放到「国家尺度」仍能看出真海岸，再细体积翻倍
//   - dec 3：两位小数（1.1km）比 eps 还粗，白浪费
//   - maxPts 400：长海岸线不被抽成折线（旧的 120 是给 110m 粗数据定的）
//
//  shapefile 解析搬自 tools/build-admin1.mjs（那边注释更全：端序、DBF 按字节推进、
//  UTF-8 解码这些坑）。两个脚本各自独立，改解析别只改一处。

import fs from "node:fs";

const [, , landPath, countriesPath, outPath, epsArg] = process.argv;
if (!landPath || !countriesPath || !outPath) {
  console.error("用法: node tools/build-world10m.mjs land.shp countries.shp out.json [eps]");
  process.exit(1);
}

const EPS = Number(epsArg ?? 0.01);
const DEC = 3;
/** 每环点数预算：按「弧长 / 步长」给，不再一刀切。
 *
 *  旧版一刀切 400 点，欧亚非大环（RDP 后 2.8 万点、海岸弧长几百度的世界最长
 *  海岸线）被压成平均 3° 一段的折线——渤海、辽东湾、朝鲜东岸、鞑靼海峡全是
 *  跨海的直线弦，海被染成陆地（2026-10-24 用户截图实锤，就是屏幕上那三处）。
 *  按弧长给预算后，环越大预算越多，凹湾的湾壁按固定地理间距保点。 */
const MAX_PTS = 400;
/** 相邻保留点的最大弧长间距（度）。0.05° ≈ 5.5km：z7 的世界层上限下
 *  弦高不到 2px，肉眼是平滑曲线。 */
const MAX_STEP_DEG = 0.05;
/** 单环点数硬上限：防意外巨环把体积顶爆。按 0.05° 步长，地球上最长的
 *  欧亚非海岸环也就 8k 点左右，正常数据碰不到这个帽。 */
const HARD_CAP = 8000;
/** 包围盒面积下限（度²）：小于它的环（礁石/碎岛）连一像素都没有 */
const MIN_BOX_AREA = 0.00002;

const round = (n, d) => {
  const m = 10 ** d;
  return Math.round(n * m) / m;
};

/** 屏幕档（landLod）的 RDP 误差：0.035° ≈ z7 世界层上限下的 2px，肉眼平滑。
 *  逐帧 trace 用这一档（视口内点数比全量少 40–60%，北大西洋群岛最坏 5.5 万→2.2 万）；
 *  全量（land）只服务图版导出与聚焦取景。 */
const LOD_EPS = 0.035;

/** 迭代式 RDP（同 build-admin1） */
function rdp(points, eps) {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const eps2 = eps * eps;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop();
    if (j <= i + 1) continue;
    const [ax, ay] = points[i];
    const [bx, by] = points[j];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let best = -1;
    let bestD = 0;
    for (let k = i + 1; k < j; k++) {
      const [px, py] = points[k];
      let d2;
      if (len2 === 0) {
        d2 = (px - ax) ** 2 + (py - ay) ** 2;
      } else {
        let t = ((px - ax) * dx + (py - ay) * dy) / len2;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        const qx = ax + t * dx;
        const qy = ay + t * dy;
        d2 = (px - qx) ** 2 + (py - qy) ** 2;
      }
      if (d2 > bestD) {
        bestD = d2;
        best = k;
      }
    }
    if (bestD > eps2) {
      keep[best] = 1;
      stack.push([i, best], [best, j]);
    }
  }
  const out = [];
  for (let i = 0; i < points.length; i++) if (keep[i]) out.push(points[i]);
  return out;
}

/** 按累计弧长均匀抽稀到 maxPts 上限（保首尾）。
 *
 *  **别改成「按下标均匀抽样」**——那是本脚本早先的实现，会把地理形状切坏：
 *  欧亚非大陆那个 8 万点的大环，RDP 后仍有 2.8 万点，按下标抽到 400 点时，
 *  渤海这个「凹湾」的两侧湾壁会被整段抹平 → 渤海被判成陆地（黄海/渤海被染成陆地色）。
 *  按下标抽样在**点数分布不均**的环上会失真：点数密集处（湾壁、半岛）被抽稀得最狠。
 *  按弧长抽样保证「每隔相同地理距离留一个点」，凹湾轮廓保得住。
 *
 *  实测（19 个地海探针）：按下标抽样 误判 1/19（渤海海→陆）；
 *  按弧长抽样 误判 0/19，且点数与体积完全不变（78588 点 / 2.88MB）。 */
function thin(points, maxPts) {
  if (points.length <= maxPts) return points;
  const cum = new Float64Array(points.length);
  for (let i = 1; i < points.length; i++) {
    const dx = points[i][0] - points[i - 1][0];
    const dy = points[i][1] - points[i - 1][1];
    cum[i] = cum[i - 1] + Math.hypot(dx, dy);
  }
  const total = cum[points.length - 1];
  const out = [];
  let j = 0;
  for (let i = 0; i < maxPts; i++) {
    const target = (total * i) / (maxPts - 1);
    while (j < points.length - 1 && cum[j + 1] < target) j++;
    out.push(points[j]);
  }
  out[out.length - 1] = points[points.length - 1];
  return out;
}

/** 按 ±180° 把环切开（NE 10m 有整环横跨日界：不切的话填充会拉出一条横贯
 *  半个地球的弦——实测黄海/渤海被俄罗斯那一环染成陆地）。
 *  切开后的每一段交给 canvas 自动闭合：seam 落在日界线附近，肉眼看不到。
 *
 *  **极点边不切**：南极环从海岸走到 (180,-90) 再沿 (-180,-90) 出来——
 *  这条「极点→极点」的边在球面上是同一个像素（经度在极点无意义），切开反而
 *  逼两个半环各用一条「极点→威德尔海海岸」的直线弦闭合，图上画出横穿南极的
 *  直线（2026-10-24 用户截图）。110m 数据从不切这条边，一直渲染正常。 */
function splitAntimeridian(ring) {
  const out = [];
  let cur = [ring[0]];
  for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1];
    const b = ring[i];
    // 极点顶点的经度无意义：极点边（两端都贴极点）不构成日界线穿越
    if (Math.abs(a[1]) >= 89.9 && Math.abs(b[1]) >= 89.9) {
      cur.push(b);
      continue;
    }
    if (Math.abs(b[0] - a[0]) > 180) {
      const crossLng = b[0] < a[0] ? 180 : -180;
      const bAdj = b[0] + (b[0] < a[0] ? 360 : -360);
      const t = (crossLng - a[0]) / (bAdj - a[0]);
      const lat = a[1] + (b[1] - a[1]) * t;
      cur.push([crossLng, lat]);
      if (cur.length >= 4) out.push(cur);
      cur = [[-crossLng, lat], b];
    } else {
      cur.push(b);
    }
  }
  if (cur.length >= 4) out.push(cur);
  return out;
}

/** 环的总弧长（度，经纬度平面近似——抽稀预算用，足够准） */
function arcLen(points) {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  }
  return total;
}

/** 环 → 扁平坐标 + 包围盒 */
/** 环 → 若干扁平坐标段 + 各自的包围盒（跨日界的环会被切成多段） */
function flatten(ring) {
  // 切日界放在 RDP 之后：RDP 对「跨越 360°」的段本来就只会保端点，
  // 先切会把插值点也交给 RDP，白白多切几次
  const simplified = rdp(ring, EPS);
  // 点数预算随弧长走：小环维持 400 的下限（RDP 输出本来就少，多数碰不到），
  // 大环按 0.05° 一步给预算，只有意外巨环才会顶到 HARD_CAP
  const cap = Math.min(HARD_CAP, Math.max(MAX_PTS, Math.ceil(arcLen(simplified) / MAX_STEP_DEG)));
  const capped = thin(simplified, cap);
  const parts = splitAntimeridian(capped);
  const out = [];
  for (const part of parts) {
    const flat = [];
    let minX = 999,
      maxX = -999,
      minY = 999,
      maxY = -999;
    for (const [lng, lat] of part) {
      const x = round(lng, DEC);
      const y = round(lat, DEC);
      flat.push(x, y);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (flat.length < 8) continue;
    if ((maxX - minX) * (maxY - minY) < MIN_BOX_AREA) continue;
    out.push({ flat, box: [minX, minY, maxX, maxY] });
  }
  return out;
}

// ---------- shapefile 读取（搬自 build-admin1） ----------
function readShapefile(file) {
  const buf = fs.readFileSync(file);
  if (buf.readInt32BE(0) !== 9994) throw new Error("不是 shapefile");
  const shapeType = buf.readInt32LE(32);
  if (shapeType !== 5 && shapeType !== 15 && shapeType !== 25) {
    throw new Error(`暂不支持的 shapeType=${shapeType}`);
  }
  const records = readDbf(file.replace(/\.shp$/i, ".dbf"));
  const features = [];
  let off = 100;
  while (off + 8 <= buf.length) {
    const contentLen = buf.readInt32BE(off + 4) * 2;
    const recStart = off + 8;
    if (recStart + contentLen > buf.length) break;
    const rings = parseRings(buf, recStart, shapeType);
    if (rings.length) features.push({ rings });
    off = recStart + contentLen;
  }
  return { features, records };
}

function parseRings(buf, off, shapeType) {
  const numParts = buf.readInt32LE(off + 36);
  const numPoints = buf.readInt32LE(off + 40);
  if (numParts <= 0 || numPoints <= 0) return [];
  const partsOff = off + 44;
  const pointsOff = partsOff + numParts * 4;
  const parts = [];
  for (let i = 0; i < numParts; i++) parts.push(buf.readInt32LE(partsOff + i * 4));
  parts.push(numPoints);
  const stride = shapeType === 5 ? 16 : 32;
  const rings = [];
  for (let pi = 0; pi < parts.length - 1; pi++) {
    const a = parts[pi];
    const b = parts[pi + 1];
    const ring = [];
    for (let i = a; i < b; i++) {
      const o = pointsOff + i * stride;
      ring.push([buf.readDoubleLE(o), buf.readDoubleLE(o + 8)]);
    }
    if (ring.length >= 4) rings.push(ring);
  }
  return rings;
}

function readDbf(file) {
  const buf = fs.readFileSync(file);
  const numRecords = buf.readInt32LE(4);
  const headerLength = buf.readInt16LE(8);
  const recordLength = buf.readInt16LE(10);
  const fields = [];
  let p = 32;
  while (buf[p] !== 0x0d && p < headerLength) {
    const name = buf.toString("latin1", p, p + 11).replace(/\0.*$/, "");
    const length = buf[p + 16];
    fields.push({ name, length });
    p += 32;
  }
  const want = ["NAME", "NAME_ZH", "ADMIN"];
  const slot = new Int32Array(fields.length).fill(-1);
  for (let fi = 0; fi < fields.length; fi++) {
    const wi = want.indexOf(fields[fi].name);
    if (wi >= 0) slot[fi] = wi;
  }
  const out = [];
  for (let i = 0; i < numRecords; i++) {
    const base = headerLength + i * recordLength;
    const rec = {};
    let off = base + 1;
    for (let fi = 0; fi < fields.length; fi++) {
      const f = fields[fi];
      const bytes = buf.subarray(off, off + f.length);
      off += f.length;
      const wi = slot[fi];
      if (wi < 0) continue;
      rec[want[wi]] = bytes.toString("utf8").replace(/\0.*$/, "").trim();
    }
    out.push(rec);
  }
  return out;
}

// ---------- 主流程 ----------
const landSrc = readShapefile(landPath);
const land = [];
const landBoxes = [];
for (const f of landSrc.features) {
  for (const ring of f.rings) {
    for (const r of flatten(ring)) {
      land.push(r.flat);
      landBoxes.push(r.box);
    }
  }
}

// 屏幕档：对最终 land 环再跑一遍 RDP（误差有界 0.035°），供视图逐帧 trace。
// RDP 不分裂环：landLod 与 land 环数相同、一一对应，包围盒重算（只会缩小）。
const landLod = [];
const landLodBoxes = [];
for (const flat of land) {
  const pairs = [];
  for (let i = 0; i < flat.length; i += 2) pairs.push([flat[i], flat[i + 1]]);
  const s = rdp(pairs, LOD_EPS);
  let minX = 999,
    maxX = -999,
    minY = 999,
    maxY = -999;
  const out = [];
  for (const [lng, lat] of s) {
    const x = round(lng, DEC);
    const y = round(lat, DEC);
    out.push(x, y);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  landLod.push(out);
  landLodBoxes.push([minX, minY, maxX, maxY]);
}

const cSrc = readShapefile(countriesPath);
const countries = [];
for (let i = 0; i < cSrc.features.length; i++) {
  const f = cSrc.features[i];
  const rec = cSrc.records[i] || {};
  const name = rec.NAME || "";
  if (!name) continue;
  const rings = [];
  let minX = 999,
    maxX = -999,
    minY = 999,
    maxY = -999;
  for (const ring of f.rings) {
    for (const r of flatten(ring)) {
      rings.push(r.flat);
      if (r.box[0] < minX) minX = r.box[0];
      if (r.box[1] < minY) minY = r.box[1];
      if (r.box[2] > maxX) maxX = r.box[2];
      if (r.box[3] > maxY) maxY = r.box[3];
    }
  }
  if (!rings.length) continue;
  countries.push({ n: name, b: [minX, minY, maxX, maxY], rings });
}

const out = {
  format: "fangyu-world/2",
  source: `Natural Earth 10m land + admin_0_countries（RDP eps=${EPS} / dec=${DEC} / maxPts=按弧长 ${MAX_STEP_DEG}°/点 + 屏幕档 RDP ${LOD_EPS}°）`,
  precision: 10,
  land,
  landBoxes,
  landLod,
  landLodBoxes,
  countries,
};

fs.writeFileSync(outPath, JSON.stringify(out));

const pts = (arr) => arr.reduce((n, r) => n + r.length / 2, 0);
console.log(`land: ${land.length} 环 / ${pts(land)} 点`);
console.log(`countries: ${countries.length} 国 / ${pts(countries.flatMap((c) => c.rings))} 点`);
console.log(`→ ${outPath} (${(fs.statSync(outPath).size / 1024 / 1024).toFixed(2)}MB)`);
