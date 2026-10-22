/** 世界边界（陆地 + 国界），用于「洲 / 国」两个详细度层级。
 *
 *  数据由 tools/build-world.mjs 从 Natural Earth 1:110m 生成，约 230KB，
 *  只含外轮廓，不含属性。坐标同样按 WGS-84 转 GCJ-02 后落到 z=0 世界平面，
 *  和国内边界那套保持一致。
 */

import { App } from "obsidian";
import { wgs84ToGcj02 } from "../geo/gcj02";
import { latToWorldY, lngToWorldX } from "../geo/mercator";

export interface WorldCountry {
  name: string;
  /** [minLng, minLat, maxLng, maxLat] —— 绘制时按视口裁剪 */
  box: [number, number, number, number];
  path: Path2D;
}

export interface WorldOutline {
  land: Path2D;
  countries: WorldCountry[];
}

interface RawFile {
  land: number[][];
  countries: Array<{ n: string; b: number[]; rings: number[][] }>;
}

let cache: WorldOutline | null = null;
let loading: Promise<WorldOutline | null> | null = null;

function buildRings(rings: number[][], path: Path2D) {
  for (const ring of rings || []) {
    if (!Array.isArray(ring) || ring.length < 6) continue;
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

export async function loadWorldOutline(app: App): Promise<WorldOutline | null> {
  if (cache) return cache;
  if (loading) return loading;

  loading = (async () => {
    try {
      const path = `${app.vault.configDir}/plugins/fangyu/data/world-outline.json`;
      const data = JSON.parse(await app.vault.adapter.read(path)) as RawFile;

      const land = new Path2D();
      buildRings(data.land || [], land);

      const countries: WorldCountry[] = [];
      for (const c of data.countries || []) {
        const p = new Path2D();
        buildRings(c.rings, p);
        countries.push({
          name: c.n,
          box: (c.b as [number, number, number, number]) ?? [-180, -90, 180, 90],
          path: p,
        });
      }
      cache = { land, countries };
      return cache;
    } catch (e) {
      console.error("[fangyu] 世界边界加载失败", e);
      return null;
    } finally {
      loading = null;
    }
  })();

  return loading;
}
