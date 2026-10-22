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

function addRings(path: Path2D, rings: number[][]) {
  for (const ring of rings) {
    if (ring.length < 8) continue;
    for (let i = 0; i < ring.length; i += 2) {
      const [lng, lat] = wgs84ToGcj02(ring[i], ring[i + 1]);
      const x = lngToWorldX(lng, 0);
      const y = latToWorldY(lat, 0);
      if (i === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    }
    path.closePath();
  }
}

async function fetchJson(url: string): Promise<any> {
  const res = await requestUrl({ url });
  return res.json ?? JSON.parse(res.text);
}

function cachePath(app: App): string {
  return `${app.vault.configDir}/plugins/fangyu/data/${CACHE}`;
}

/** 读缓存；没有就返回 null */
export async function readAdmin2Cache(app: App): Promise<Path2D | null> {
  try {
    const p = cachePath(app);
    if (!(await app.vault.adapter.exists(p))) return null;
    const data = JSON.parse(await app.vault.adapter.read(p)) as { rings: number[][] };
    const path = new Path2D();
    addRings(path, data.rings || []);
    return path;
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
): Promise<Path2D | null> {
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
    return path;
  } catch (e) {
    console.error("[fangyu] 市级边界下载失败", e);
    return null;
  }
}
