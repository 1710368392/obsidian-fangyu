import { App } from "obsidian";
import { latToWorldY, lngToWorldX } from "../geo/mercator";
import { wgs84ToGcj02 } from "../geo/gcj02";

export interface Outline {
  /** 各省一份 Path2D，坐标是世界平面（z=0，0..256） */
  provinces: Array<{ name: string; path: Path2D }>;
  /** 全国合并路径，用于画海陆分界 */
  all: Path2D;
  bounds: { minLng: number; maxLng: number; minLat: number; maxLat: number };
}

let cache: Outline | null = null;
let loading: Promise<Outline | null> | null = null;

interface RawFile {
  src?: string;
  features: Array<{ n: string; g: number[][] }>;
}

/**
 * 加载轻量轮廓数据（data/china-outline.json，约 360KB）。
 * 数据是 WGS-84，渲染前统一转成 GCJ-02，和标记点对齐。
 */
export async function loadOutline(app: App): Promise<Outline | null> {
  if (cache) return cache;
  if (loading) return loading;

  loading = (async () => {
    try {
      const path = `${app.vault.configDir}/plugins/fangyu/data/china-outline.json`;
      const raw = await app.vault.adapter.read(path);
      const data = JSON.parse(raw) as RawFile;

      const all = new Path2D();
      const provinces: Array<{ name: string; path: Path2D }> = [];
      let minLng = 180;
      let maxLng = -180;
      let minLat = 90;
      let maxLat = -90;

      for (const f of data.features || []) {
        const p = new Path2D();
        let drew = false;
        for (const ring of f.g || []) {
          if (!Array.isArray(ring) || ring.length < 6) continue;
          for (let i = 0; i < ring.length; i += 2) {
            const wLng = ring[i];
            const wLat = ring[i + 1];
            if (!isFinite(wLng) || !isFinite(wLat)) continue;
            const [lng, lat] = wgs84ToGcj02(wLng, wLat);
            const x = lngToWorldX(lng, 0);
            const y = latToWorldY(lat, 0);
            if (i === 0) p.moveTo(x, y);
            else p.lineTo(x, y);
            drew = true;

            if (wLng < minLng) minLng = wLng;
            if (wLng > maxLng) maxLng = wLng;
            if (wLat < minLat) minLat = wLat;
            if (wLat > maxLat) maxLat = wLat;
          }
          p.closePath();
        }
        if (drew) {
          provinces.push({ name: f.n, path: p });
          all.addPath(p);
        }
      }

      if (!provinces.length) return null;
      cache = { provinces, all, bounds: { minLng, maxLng, minLat, maxLat } };
      return cache;
    } catch (e: any) {
      console.error("[fangyu] 轮廓数据加载失败", e);
      try {
        await app.vault.adapter.write(
          `${app.vault.configDir}/plugins/fangyu/outline-error.txt`,
          String(e?.stack || e)
        );
      } catch (e2) {
        /* ignore */
      }
      return null;
    } finally {
      loading = null;
    }
  })();

  return loading;
}

export function clearOutlineCache() {
  cache = null;
}
