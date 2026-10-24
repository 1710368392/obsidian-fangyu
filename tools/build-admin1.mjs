// 构建全球一级行政区数据（覆盖所有国家，聚焦系统的第二级下拉用）
//   输入：Natural Earth 10m admin-1 states/provinces（shapefile 或 GeoJSON）
//   输出：data/world-admin1.json
//     { format, source, countries: [{ n, z, a: [{ n, z, t, b, rings }] }] }
//
//   设计取舍：
//   1) 精度按「能看清一级区轮廓」定：RDP 简化 + 坐标取两位小数 + 每环点数上限。
//      全量 4596 个要素压到 ~1MB 量级，插件加载无压力。
//   2) 按国家分组存储：绘制时一个国家一条 Path2D，253 次 stroke 而非 4596 次。
//   3) 中文字段来自 NE 自带的 name_zh（4589/4596 有值），type 保留原始类型。
//   4) 键用 adm1_code（唯一），不用「国家/名字」——同名区（多国都有 Georgia）
//      在名字方案下会撞车。
//
//   用法：
//     node tools/build-admin1.mjs <ne_10m_admin_1_states_provinces.shp|.geojson> <out.json>

import fs from "node:fs";
import path from "node:path";

const [, , inPath, outPath] = process.argv;
if (!inPath || !outPath) {
  console.error("用法: node tools/build-admin1.mjs <admin1.shp|admin1.geojson> <out.json>");
  process.exit(1);
}

/** 精度参数：eps=简化容差(度)，dec=坐标小数位，maxPts=每环最大点数
 *
 *  这三个数是一起定的，别单独调其中一两个：
 *  - eps 0.02° ≈ 2km 误差；放大到「聚焦单个州」时海岸线仍能看出折线，
 *    再往下（0.01/0.005）体积涨得很快（4.4MB / 6.4MB）而肉眼差别不大。
 *  - dec 必须是 3：两位小数只有 ~1.1km 精度，比 eps 还粗，白白浪费。
 *  - maxPts 120 是「长海岸线不被抽成折线」的底线。
 *  体积：0.05/2/60 → 1.45MB；0.02/3/120 → 2.94MB；0.01/3/200 → 4.44MB。
 *  顺带好处：精度提高后小国的碎块不再被 MIN_BOX_AREA 滤掉，
 *  覆盖从 212 国 / 4099 个区涨到 221 国 / 4362 个区。 */
const EPS = 0.02;
const DEC = 3;
const MAX_PTS = 120;
/** 每环点数预算按「弧长 / 步长」给，不再一刀切 120。
 *
 *  一刀切 120 饿死了大行政区：努纳武特源环 3700 点、东北格陵兰国家公园 5029 点，
 *  120 点预算连海岸都摊不平，勘定边界段（国家公园沿 71°N→44°W 的直线边）
 *  被整段吞掉，画出偏移真实边界 1.6°（约 180km）的直线弦（2026-10-24 用户
 *  截图「好多地方都有直线」的 admin1 部分）。0.05° 步长与 build-world10m
 *  同一档：z7 世界层上限下弦高约 2px。 */
const MAX_STEP_DEG = 0.05;
/** 单环点数硬上限：防意外巨环顶爆体积 */
const HARD_CAP = 4000;
/** 包围盒面积下限（度²）——太小的环（小岛、飞地）在图上看不见 */
const MIN_BOX_AREA = 0.0006;

const round = (n, d) => {
  const m = 10 ** d;
  return Math.round(n * m) / m;
};

/** 环的总弧长（度，经纬度平面近似——抽稀预算用，足够准） */
function arcLen(points) {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  }
  return total;
}

/** 迭代式 Ramer-Douglas-Peucker：把折线简化到容差 eps(度) 内 */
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
 *  **别改成「按下标均匀抽样」**——按下标抽样在**点数分布不均**的环上会失真：
 *  点数密集处（湾壁、半岛、岛链）被抽稀得最狠，凹湾的两侧湾壁可能被整段抹平，
 *  于是「湾」被判成陆地。build-world10m.mjs 里踩过同一个坑（渤海被判成陆地）。
 *  按弧长抽样保证「每隔相同地理距离留一个点」，凹湾轮廓保得住。 */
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

/** 环 → 扁平坐标数组；太小/退化的一律丢掉 */
function ringsOf(rings) {
  const out = [];
  for (const ring of rings) {
    if (!Array.isArray(ring) || ring.length < 4) continue;
    const flat = [];
    let minX = 999, maxX = -999, minY = 999, maxY = -999;
    for (const [lng, lat] of ring) {
      const x = round(lng, DEC);
      const y = round(lat, DEC);
      flat.push(x, y);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if ((maxX - minX) * (maxY - minY) < MIN_BOX_AREA) continue;
    out.push(flat);
  }
  return out;
}

/** GeoJSON geometry → 环数组 */
function geojsonRings(geom) {
  const out = [];
  const push = (ring) => {
    if (Array.isArray(ring) && ring.length >= 4) out.push(ring.map((p) => [p[0], p[1]]));
  };
  if (!geom) return out;
  if (geom.type === "Polygon") geom.coordinates.forEach(push);
  else if (geom.type === "MultiPolygon") geom.coordinates.forEach((poly) => poly.forEach(push));
  return out;
}

/** 读 shapefile：极简 .shp 解析（只处理 Polygon / MultiPolygon / PolygonZ）
 *
 *  端序注意：shapefile 记录头是大端，几何内部（numParts/numPoints/坐标）是小端。
 *  这里用 Buffer 的 read*LE / readDoubleLE 读，不用 DataView——
 *  部分 Node 运行时（如 WorkBuddy 自带的 shim）把 getDouble 改名成 getFloat64，
 *  Buffer 的 API 反而更稳。
 */
function readShapefile(file) {
  const buf = fs.readFileSync(file);
  // 文件码 9994 在偏移 0（大端）
  if (buf.readInt32BE(0) !== 9994) throw new Error("不是 shapefile");
  // shapeType 在偏移 32（小端）
  const shapeType = buf.readInt32LE(32);
  if (shapeType !== 5 && shapeType !== 15 && shapeType !== 25) {
    throw new Error(`暂不支持的 shapeType=${shapeType}（仅 Polygon/MultiPolygon/PolygonZ）`);
  }

  // dbf 读属性
  const dbfPath = file.replace(/\.shp$/i, ".dbf");
  const records = readDbf(dbfPath);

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

/** 解析一条记录的几何 → 环数组 */
function parseRings(buf, off, shapeType) {
  const numParts = buf.readInt32LE(off + 36);
  const numPoints = buf.readInt32LE(off + 40);
  if (numParts <= 0 || numPoints <= 0) return [];
  const partsOff = off + 44;
  const pointsOff = partsOff + numParts * 4;
  const parts = [];
  for (let i = 0; i < numParts; i++) parts.push(buf.readInt32LE(partsOff + i * 4));
  parts.push(numPoints);
  // PolygonZ / PolygonM 的点记录是 X,Y,Z,M 四倍长；只取前两个双精度即可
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

/** 读 DBF 属性表（浅字段：name / name_zh / type_en / adm1_code / admin）
 *
 *  坑一：索引映射。`slot` 存的是 want 里的位置，字段下标要分开记，
 *        混用会把 name 读成 adm1_code 这类错位。
 *  坑二：编码。DBF 的 .cpg 声明 UTF-8，name_zh 是中文，
 *        用 latin1 读会变成乱码——按 UTF-8 解。
 */
function readDbf(file) {
  const buf = fs.readFileSync(file);
  const numRecords = buf.readInt32LE(4);
  const headerLength = buf.readInt16LE(8);
  const recordLength = buf.readInt16LE(10);
  const fields = [];
  let p = 32;
  while (buf[p] !== 0x0d && p < headerLength) {
    const name = buf.toString("latin1", p, p + 11).replace(/\0.*$/, "");
    const type = String.fromCharCode(buf[p + 11]);
    const length = buf[p + 16];
    fields.push({ name, type, length });
    p += 32;
  }
  const want = ["name", "name_zh", "type_en", "adm1_code", "admin"];
  // slot[字段下标] = want 里的位置（-1 = 不要）
  const slot = new Int32Array(fields.length).fill(-1);
  for (let fi = 0; fi < fields.length; fi++) {
    const wi = want.indexOf(fields[fi].name);
    if (wi >= 0) slot[fi] = wi;
  }
  const out = [];
  for (let i = 0; i < numRecords; i++) {
    const base = headerLength + i * recordLength;
    const rec = {};
    let off = base + 1; // 跳过删除标记
    for (let fi = 0; fi < fields.length; fi++) {
      const f = fields[fi];
      // 偏移按「字节」推进，所以这里读原始字节切片，不能用会按字符算长度的解码
      const bytes = buf.subarray(off, off + f.length);
      off += f.length;
      const wi = slot[fi];
      if (wi < 0) continue;
      // DBF 按 .cpg 声明存 UTF-8：name 里的重音符号（Entre Ríos）和 name_zh 都是多字节，
      // 必须按 UTF-8 解；用 latin1 会变成 Entre RÃ­os 这种乱码。
      const raw = bytes.toString("utf8").replace(/\0.*$/, "").trim();
      rec[want[wi]] = raw;
    }
    out.push(rec);
  }
  return out;
}

/** 解析 Polygon（type 5） */
void 0;

// —— 主流程 ——
const ext = path.extname(inPath).toLowerCase();
let features = [];
let records = [];

if (ext === ".geojson" || ext === ".json") {
  const src = JSON.parse(fs.readFileSync(inPath, "utf8"));
  for (const f of src.features || []) {
    const p = f.properties || {};
    features.push({ rings: geojsonRings(f.geometry) });
    records.push({
      name: p.name || "",
      name_zh: p.name_zh || "",
      type_en: p.type_en || "",
      adm1_code: p.adm1_code || "",
      admin: p.admin || "",
    });
  }
} else if (ext === ".shp") {
  const shp = readShapefile(inPath);
  features = shp.features;
  records = shp.records;
} else {
  console.error(`不支持的输入格式：${ext}`);
  process.exit(1);
}

/** 国名别名：NE 10m admin-1 的 ADMIN 字段 → world-outline.json（NE 110m 国界）的写法。
 *
 *  这不是润色，是功能前提——聚焦系统和「视口里挑国家画省界」全靠国名对得上
 *  才生效。名字错一个字符，那个国家就既选不中、底图也永远画不出内部界。
 *
 *  下面每一条都是拿两份数据实测 diff 出来的，不是猜的：
 *  对比 176 个国界国家 × 253 个 admin 国家后，只有这几个对不上。 */
const ADMIN_ALIAS = {
  "Czech Republic": "Czechia",
  Macedonia: "North Macedonia",
  Swaziland: "eSwatini",
  "Guinea Bissau": "Guinea-Bissau",
  "S. Sudan": "South Sudan",
  // 巴勒斯坦在 10m 里不是一个国家，而是加沙地带与约旦河西岸两块；
  // 110m 的国界图层把它们合成一个「Palestine」。合并回去。
  "West Bank": "Palestine",
  "Gaza Strip": "Palestine",
};

const byCountry = new Map();
for (let i = 0; i < features.length; i++) {
  const rec = records[i] || {};
  let country = (rec.admin || "").trim();
  if (!country) continue;
  country = ADMIN_ALIAS[country] ?? country;
  // 中国用 DataV 省界（更准），这里剔掉避免两套线叠在一起
  if (country === "China") continue;
  // 南极剔掉：NE admin1 的南极是「整块大陆一个单元」，闭合边从 171°E 跨 347°
  // 经度到 176°W（扇形沿 -84° 纬线收口），球面上一画就是横穿地图的直线弦
  // （2026-10-24 用户截图）。它不承载有用信息，「南极洲」名字由国家层出。
  if (country === "Antarctica") continue;
  // NE 用「XXX+00?」「XXX+99?」这类占位码标记未命名飞地（ATA+99? 之类），
  // 真正的判据是「有没有名字」而不是码长什么样：
  // 加沙（GAZ+00?）与约旦河西岸（WEB+00?）同样带占位码，却是有名字的真实行政区，
  // 按码过滤会把巴勒斯坦整块丢掉。只认「name 为空」这一个信号。
  if (!(rec.name || "").trim()) continue;
  const rawRings = features[i].rings || [];
  if (!rawRings.length) continue;

  const simplified = rawRings.map((ring) => {
    const s = rdp(ring, EPS);
    // 预算随弧长走：小环维持 120 下限，大环按 0.05° 一步给预算
    const cap = Math.min(HARD_CAP, Math.max(MAX_PTS, Math.ceil(arcLen(s) / MAX_STEP_DEG)));
    return thin(s, cap);
  });
  const rings = ringsOf(simplified);
  if (!rings.length) continue;

  // 包围盒
  let minX = 999, maxX = -999, minY = 999, maxY = -999;
  for (const r of rings) {
    for (let i = 0; i < r.length; i += 2) {
      if (r[i] < minX) minX = r[i];
      if (r[i] > maxX) maxX = r[i];
      if (r[i + 1] < minY) minY = r[i + 1];
      if (r[i + 1] > maxY) maxY = r[i + 1];
    }
  }

  const key = rec.adm1_code || `${country}/${rec.name}`;
  let arr = byCountry.get(country);
  if (!arr) {
    arr = [];
    byCountry.set(country, arr);
  }
  arr.push({
    n: rec.name || key,
    z: rec.name_zh || rec.name || key,
    t: rec.type_en || "",
    b: [minX, minY, maxX, maxY],
    rings,
  });
}

// 输出：按国家分组
const countries = [];
for (const [name, arr] of byCountry) {
  arr.sort((a, b) => a.n.localeCompare(b.n, "zh"));
  countries.push({ n: name, a: arr });
}
countries.sort((a, b) => a.n.localeCompare(b.n, "en"));

const out = {
  format: "fangyu-admin1/2",
  source: "Natural Earth 1:10m admin-1 states/provinces（public domain）",
  countries,
};
fs.writeFileSync(outPath, JSON.stringify(out));

let feats = 0;
for (const c of countries) feats += c.a.length;
console.log(
  `一级行政区 ${feats}（${countries.length} 国）→ ${outPath} ${(fs.statSync(outPath).size / 1024 / 1024).toFixed(2)}MB`,
);
