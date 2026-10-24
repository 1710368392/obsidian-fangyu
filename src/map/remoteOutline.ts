/** 按需下载的行政边界（目前：中国地级市 = admin2）。
 *
 *  为什么不内置：34 个省拉一遍约 4MB，塞进插件包会让安装体积翻几倍。
 *  策略：第一次点亮「市」时联网拉一次，合并成一份紧凑缓存，
 *  之后从缓存读，全程不再联网。
 */

import { App, requestUrl } from "obsidian";
import { wgs84ToGcj02 } from "../geo/gcj02";
import { latToWorldY, lngToWorldX } from "../geo/mercator";

const DATAV = "https://geo.datav.aliyun.com/areas_v3/bound";
const CACHE = "world-cache/admin2-cn.json";

interface GeoFeature {
  properties?: { name?: string; adcode?: number };
  geometry?: any;
}

/** 坐标精度：县级数据量大，用三位小数（约 111m）换体积 */
function flatRings3(geom: any): number[][] {
  const out: number[][] = [];
  const push = (ring: any[]) => {
    if (!Array.isArray(ring) || ring.length < 4) return;
    const flat: number[] = [];
    for (const pt of ring) {
      flat.push(Math.round(pt[0] * 1000) / 1000, Math.round(pt[1] * 1000) / 1000);
    }
    if (flat.length >= 8) out.push(flat);
  };
  if (!geom) return out;
  if (geom.type === "Polygon") geom.coordinates.forEach(push);
  else if (geom.type === "MultiPolygon") geom.coordinates.forEach((poly: any[]) => poly.forEach(push));
  return out;
}

function flatRings(geom: any): number[][] {
  const out: number[][] = [];
  const push = (ring: any[]) => {
    if (!Array.isArray(ring) || ring.length < 4) return;
    const flat: number[] = [];
    for (const pt of ring) {
      flat.push(Math.round(pt[0] * 100) / 100, Math.round(pt[1] * 100) / 100);
    }
    if (flat.length >= 8) out.push(flat);
  };
  if (!geom) return out;
  if (geom.type === "Polygon") geom.coordinates.forEach(push);
  else if (geom.type === "MultiPolygon") geom.coordinates.forEach((poly: any[]) => poly.forEach(push));
  return out;
}

function addRings(path: Path2D, rings: number[][], out?: number[][]) {
  for (const ring of rings) {
    if (ring.length < 8) continue;
    const conv: number[] = [];
    for (let i = 0; i < ring.length; i += 2) {
      const [lng, lat] = wgs84ToGcj02(ring[i], ring[i + 1]);
      conv.push(lng, lat);
      const x = lngToWorldX(lng, 0);
      const y = latToWorldY(lat, 0);
      if (i === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    }
    path.closePath();
    if (out) out.push(conv);
  }
}

async function fetchJson(url: string): Promise<any> {
  const res = await requestUrl({ url });
  return res.json ?? JSON.parse(res.text);
}

function cachePath(app: App): string {
  return `${app.vault.configDir}/plugins/fangyu/data/${CACHE}`;
}

/** 市级边界：合并 Path2D（平面用）+ 原始环（球面用）。
 *  环已做 GCJ-02 偏移——缓存文件存 WGS-84，和平面那套预烘焙数据保持同一坐标系。 */
export interface Admin2Data {
  path: Path2D;
  rings: number[][];
}

/** WGS-84 → GCJ-02（缓存里存的是原始坐标，偏移只在内存里做，不改文件格式） */
function toGcjRings(rings: number[][]): number[][] {
  return rings.map((ring) => {
    const out: number[] = [];
    for (let i = 0; i < ring.length; i += 2) {
      const [lng, lat] = wgs84ToGcj02(ring[i], ring[i + 1]);
      out.push(lng, lat);
    }
    return out;
  });
}

/** 读缓存；没有就返回 null */
export async function readAdmin2Cache(app: App): Promise<Admin2Data | null> {
  try {
    const p = cachePath(app);
    if (!(await app.vault.adapter.exists(p))) return null;
    const data = JSON.parse(await app.vault.adapter.read(p)) as { rings: number[][] };
    const rings = data.rings || [];
    const path = new Path2D();
    addRings(path, rings);
    return { path, rings: toGcjRings(rings) };
  } catch {
    return null;
  }
}

/**
 * 拉取中国地级市边界并合并成一个 Path2D。
 * 只画线时需要的是"所有边界"，不需要每个市单独成形，合并最省。
 */
export async function fetchChinaAdmin2(
  app: App,
  onProgress?: (done: number, total: number) => void
): Promise<Admin2Data | null> {
  try {
    const top = await fetchJson(`${DATAV}/100000_full.json`);
    const provinces = (top.features || []).filter((f: GeoFeature) => f.properties?.adcode);
    const all: number[][] = [];
    let done = 0;

    for (const p of provinces) {
      const code = p.properties!.adcode!;
      try {
        const d = await fetchJson(`${DATAV}/${code}_full.json`);
        for (const f of d.features || []) all.push(...flatRings(f.geometry));
      } catch {
        /* 单个省失败就跳过，别让整次下载白费 */
      }
      onProgress?.(++done, provinces.length);
    }

    if (!all.length) return null;
    const dir = `${app.vault.configDir}/plugins/fangyu/data/world-cache`;
    if (!(await app.vault.adapter.exists(dir))) await app.vault.adapter.mkdir(dir);
    await app.vault.adapter.write(cachePath(app), JSON.stringify({ rings: all }));

    const path = new Path2D();
    addRings(path, all);
    return { path, rings: toGcjRings(all) };
  } catch (e) {
    console.error("[fangyu] 市级边界下载失败", e);
    return null;
  }
}

/** 县级层：按省分块（每块一个省的全部县），绘制时按视口裁剪 */
export interface Admin3Province {
  name: string;
  box: [number, number, number, number];
  path: Path2D;
  /** GCJ-02 度坐标环：球面模式逐顶点投影用（平面模式走 Path2D，不用它） */
  rings: number[][];
}

/**
 * 拉取中国县级边界（admin3）。
 * 请求链：省级列表 → 每省的市级列表 → 每市的县级边界，约 1 + 34 + 330 次请求。
 * 按省合并成块，附包围盒。
 */
export async function fetchChinaAdmin3(
  app: App,
  onProgress?: (done: number, total: number) => void
): Promise<Admin3Province[] | null> {
  try {
    const top = await fetchJson(`${DATAV}/100000_full.json`);
    const provinces = (top.features || []).filter((f: GeoFeature) => f.properties?.adcode);
    const provData: Array<{ n: string; b: [number, number, number, number]; rings: number[][] }> = [];
    const failures: string[] = [];

    // 先数总请求数，进度条才有分母
    let total = 1;
    const cityLists: Record<number, any> = {};
    for (const p of provinces) {
      const code = p.properties!.adcode!;
      try {
        cityLists[code] = await fetchJson(`${DATAV}/${code}_full.json`);
      } catch {
        failures.push(`省 ${code}`);
      }
      total++;
    }
    for (const p of provinces) {
      const list = cityLists[p.properties!.adcode!];
      for (const f of list?.features || []) {
        const c = f.properties?.adcode;
        if (c) total++;
      }
    }

    let done = 0;
    for (const p of provinces) {
      const pname = p.properties?.name || String(p.properties?.adcode);
      const code = p.properties!.adcode!;
      const list = cityLists[code];
      if (!list) continue;
      const rings: number[][] = [];
      for (const f of list.features || []) {
        const cadcode = f.properties?.adcode;
        if (!cadcode) continue;
        try {
          const d = await fetchJson(`${DATAV}/${cadcode}_full.json`);
          for (const g of d.features || []) rings.push(...flatRings3(g.geometry));
        } catch {
          failures.push(`${pname}/${f.properties?.name || cadcode}`);
        }
        onProgress?.(++done, total);
      }
      if (!rings.length) continue;
      let minX = 999, maxX = -999, minY = 999, maxY = -999;
      for (const r of rings) {
        for (let i = 0; i < r.length; i += 2) {
          minX = Math.min(minX, r[i]); maxX = Math.max(maxX, r[i]);
          minY = Math.min(minY, r[i + 1]); maxY = Math.max(maxY, r[i + 1]);
        }
      }
      const box: [number, number, number, number] = [minX, minY, maxX, maxY];
      provData.push({ n: pname, b: box, rings });
    }

    if (!provData.length) return null;
    if (failures.length) console.warn("[fangyu] 县级边界下载失败的单元：", failures.slice(0, 10));

    // 缓存按省存（含 rings），下次直接读文件
    const dir = `${app.vault.configDir}/plugins/fangyu/data/world-cache`;
    if (!(await app.vault.adapter.exists(dir))) await app.vault.adapter.mkdir(dir);
    await app.vault.adapter.write(
      cachePath3(app),
      JSON.stringify({ format: "fangyu-admin3-cache/1", provinces: provData }),
    );

    const result: Admin3Province[] = [];
    for (const pr of provData) {
      const path = new Path2D();
      const grings: number[][] = [];
      addRings(path, pr.rings, grings);
      result.push({ name: pr.n, box: pr.b, path, rings: grings });
    }
    return result;
  } catch (e) {
    console.error("[fangyu] 县级边界下载失败", e);
    return null;
  }
}

function cachePath3(app: App): string {
  return `${app.vault.configDir}/plugins/fangyu/data/world-cache/admin3-cn.json`;
}

/** 读县级缓存；没有就返回 null */
export async function readAdmin3Cache(app: App): Promise<Admin3Province[] | null> {
  try {
    const p = cachePath3(app);
    if (!(await app.vault.adapter.exists(p))) return null;
    const data = JSON.parse(await app.vault.adapter.read(p)) as {
      provinces?: Array<{ n: string; b: [number, number, number, number]; rings: number[][] }>;
    };
    const out: Admin3Province[] = [];
    for (const pr of data.provinces || []) {
      const path = new Path2D();
      const grings: number[][] = [];
      addRings(path, pr.rings, grings);
      out.push({ name: pr.n, box: pr.b, path, rings: grings });
    }
    return out.length ? out : null;
  } catch {
    return null;
  }
}
