// 构建中国区级离线包（G3）：阿里云 DataV areas_v3 → data/china-admin2.json + china-admin3.json
//
//  输入：DataV 省列表 → 每省 `_full`（地级市）→ 每市 `_full`（区县）
//  输出：带中文名、父级名、注记锚点、包围盒、抽稀环的紧凑 JSON，随插件内置。
//
//  **许可**：DataV 数据只适合个人本地使用；公开分发前必须换成可分发数据源
//  （geoBoundaries / OSM 等）。输出文件的 source 字段会写明这一点。
//
//  用法：node tools/build-china-admin.mjs [--out data] [--eps2 0.005] [--eps3 0.01]
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const argOf = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const OUT_DIR = argOf("--out", "data");
const EPS2 = Number(argOf("--eps2", "0.005"));
const EPS3 = Number(argOf("--eps3", "0.01"));
const BASE = "https://geo.datav.aliyun.com/areas_v3/bound";
const CONCURRENCY = 4;

const round = (n, d = 3) => {
  const m = 10 ** d;
  return Math.round(n * m) / m;
};

/** 迭代式 RDP（与 build-world10m 同一套） */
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
      if (len2 === 0) d2 = (px - ax) ** 2 + (py - ay) ** 2;
      else {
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

function ringsOf(geom, eps) {
  const out = [];
  const push = (ring) => {
    if (!Array.isArray(ring) || ring.length < 4) return;
    const pts = ring.map((p) => [Number(p[0]), Number(p[1])]);
    const simp = rdp(pts, eps);
    if (simp.length < 4) return;
    const flat = [];
    for (const [x, y] of simp) flat.push(round(x), round(y));
    if (flat.length >= 8) out.push(flat);
  };
  if (!geom) return out;
  if (geom.type === "Polygon") (geom.coordinates || []).forEach(push);
  else if (geom.type === "MultiPolygon") {
    for (const poly of geom.coordinates || []) for (const ring of poly) push(ring);
  }
  return out;
}

function boxOf(rings) {
  let minX = 999, maxX = -999, minY = 999, maxY = -999;
  for (const r of rings) {
    for (let i = 0; i < r.length; i += 2) {
      minX = Math.min(minX, r[i]);
      maxX = Math.max(maxX, r[i]);
      minY = Math.min(minY, r[i + 1]);
      maxY = Math.max(maxY, r[i + 1]);
    }
  }
  return [minX, minY, maxX, maxY];
}

/** 最大环（按包围盒面积）的质心作注记锚点 */
function anchorOf(rings) {
  let best = null;
  let bestArea = -1;
  for (const r of rings) {
    const b = boxOf([r]);
    const area = (b[2] - b[0]) * (b[3] - b[1]);
    if (area > bestArea) {
      bestArea = area;
      best = r;
    }
  }
  if (!best) return null;
  let sx = 0, sy = 0, n = 0;
  for (let i = 0; i < best.length; i += 2) {
    sx += best[i];
    sy += best[i + 1];
    n++;
  }
  return n ? [round(sx / n, 4), round(sy / n, 4)] : null;
}

async function fetchJson(url, tries = 4) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: { "user-agent": "fangyu/0.6 build-china-admin" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 600 * (i + 1)));
    }
  }
  throw lastErr;
}

async function pool(items, n, worker) {
  let i = 0;
  const runners = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const k = i++;
      await worker(items[k], k);
    }
  });
  await Promise.all(runners);
}

function unitOf(f, eps, extra) {
  const rings = ringsOf(f.geometry, eps);
  const a = anchorOf(rings);
  if (!rings.length || !a) return null;
  const b = boxOf(rings);
  return {
    n: String(f.properties?.name ?? "").trim(),
    ...extra,
    b,
    w: round(Math.max(1e-6, (b[2] - b[0]) * (b[3] - b[1])), 4),
    a,
    r: rings,
  };
}

function writePack(file, level, units) {
  const doc = {
    format: "fangyu-china-admin/1",
    level,
    source: "阿里云 DataV areas_v3",
    license: "仅个人本地使用；公开分发前需替换为可分发数据源（geoBoundaries / OSM 等）",
    generated: new Date().toISOString().slice(0, 10),
    units,
  };
  const target = path.join(OUT_DIR, file);
  fs.writeFileSync(target, JSON.stringify(doc));
  const mb = (fs.statSync(target).size / 1024 / 1024).toFixed(2);
  console.log(`${file}: ${units.length} 单元 → ${target} (${mb}MB)`);
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  console.log("拉取省级列表…");
  const top = await fetchJson(`${BASE}/100000_full.json`);
  const provinces = (top.features || []).filter((f) => f.properties?.adcode && f.properties?.name);
  console.log(`省级单元 ${provinces.length}`);

  const admin2 = [];
  const cityJobs = [];
  for (const p of provinces) {
    const pname = p.properties.name;
    const pcode = p.properties.adcode;
    try {
      const d = await fetchJson(`${BASE}/${pcode}_full.json`);
      for (const f of d.features || []) {
        // 直辖市的省级 _full 直接是区；仍作为第二级单元保留
        const u = unitOf(f, EPS2, { p: pname });
        if (u && u.n) admin2.push(u);
      }
      for (const f of d.features || []) {
        const ccode = f.properties?.adcode;
        const cname = String(f.properties?.name ?? "").trim();
        if (!ccode || !cname) continue;
        // 直辖市的“区”没有下级区县，跳过；其它地级市才拉下级
        if (pname === cname) continue;
        cityJobs.push({ pname, cname, ccode });
      }
      console.log(`  ${pname}: 二级 ${d.features?.length ?? 0}`);
    } catch (e) {
      console.warn(`  省 ${pname} 失败：${e}`);
    }
  }
  writePack("china-admin2.json", 2, admin2);

  console.log(`拉取区县列表（${cityJobs.length} 个地级单元，并发 ${CONCURRENCY}）…`);
  const admin3 = [];
  let done = 0;
  await pool(cityJobs, CONCURRENCY, async (job) => {
    try {
      const d = await fetchJson(`${BASE}/${job.ccode}_full.json`);
      for (const f of d.features || []) {
        const u = unitOf(f, EPS3, { p: job.pname, c: job.cname });
        if (u && u.n) admin3.push(u);
      }
    } catch (e) {
      console.warn(`  市 ${job.pname}/${job.cname} 失败：${e}`);
    } finally {
      done++;
      if (done % 25 === 0 || done === cityJobs.length) console.log(`  ${done}/${cityJobs.length}`);
    }
  });
  writePack("china-admin3.json", 3, admin3);
  console.log("完成。");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
