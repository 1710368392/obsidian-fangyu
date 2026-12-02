import { App } from "obsidian";
import { latToWorldY, lngToWorldX } from "../geo/mercator";
import { wgs84ToGcj02 } from "../geo/gcj02";
import { diagFile } from "../util/diagTrace";
import { hasCoastStroke } from "./coastStroke";

export interface OutlineProvince {
  name: string;
  /** 简称，用于标注：北京市 → 北京 */
  short: string;
  path: Path2D;
  /** 只含值得描边的环；填充与命中仍使用 path / rings */
  strokePath: Path2D;
  strokeRings: number[][];
  /** GCJ-02 度坐标环（球模式逐顶点投影用；平面模式走预烘焙 Path2D） */
  rings: number[][];
  /** 标注锚点（GCJ-02） */
  anchor: { lng: number; lat: number };
  /** 面积代理（包围盒，度²），用于标注优先级 */
  weight: number;
  /** [minLng, minLat, maxLng, maxLat] —— 聚焦某省时取景用 */
  box: [number, number, number, number];
  skipLabel?: boolean;
}

export interface Outline {
  provinces: OutlineProvince[];
  /** 省界合并路径（填充用） */
  all: Path2D;
  /** 国界单独一份，可以画得更粗更深 */
  country: Path2D;
  countryStrokePath: Path2D;
  countryStrokeRings: number[][];
  /** 国界环的度坐标（球模式用） */
  countryRings: number[][];
  bounds: { minLng: number; maxLng: number; minLat: number; maxLat: number };
  /** 去掉南海诸岛后的主图范围（lat ≥ 17.5），主图取景用它，南海走 inset */
  boundsMain: { minLng: number; maxLng: number; minLat: number; maxLat: number };
}

interface RawFeature {
  n: string;
  s: string;
  c: [number, number];
  g: number[][];
  skipLabel?: boolean;
}
interface RawFile {
  features: RawFeature[];
  country: number[][];
}

let cache: Outline | null = null;
let loading: Promise<Outline | null> | null = null;

function buildRings(rings: number[][], path: Path2D, out?: number[][]): number {
  let weight = 0;
  for (const ring of rings || []) {
    if (!Array.isArray(ring) || ring.length < 6) continue;
    let minX = 180;
    let maxX = -180;
    let minY = 90;
    let maxY = -90;
    const conv: number[] = [];
    for (let i = 0; i < ring.length; i += 2) {
      const [lng, lat] = wgs84ToGcj02(ring[i], ring[i + 1]);
      conv.push(lng, lat);
      const x = lngToWorldX(lng, 0);
      const y = latToWorldY(lat, 0);
      if (i === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
      if (ring[i] < minX) minX = ring[i];
      if (ring[i] > maxX) maxX = ring[i];
      if (ring[i + 1] < minY) minY = ring[i + 1];
      if (ring[i + 1] > maxY) maxY = ring[i + 1];
    }
    path.closePath();
    if (out) out.push(conv);
    weight = Math.max(weight, (maxX - minX) * (maxY - minY));
  }
  return weight;
}

function strokePathOf(rings: number[][]): Path2D {
  const path = new Path2D();
  for (const ring of rings) {
    if (!hasCoastStroke(ring)) continue;
    for (let i = 0; i < ring.length; i += 2) {
      const x = lngToWorldX(ring[i], 0);
      const y = latToWorldY(ring[i + 1], 0);
      if (i === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    }
    path.closePath();
  }
  return path;
}

/**
 * 加载轻量轮廓数据（data/china-outline.json，约 530KB）。
 * WGS-84 → GCJ-02 后转成 z=0 世界平面坐标，每省一个 Path2D，国界单独一份。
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
      const provinces: OutlineProvince[] = [];
      let minLng = 180;
      let maxLng = -180;
      let minLat = 90;
      let maxLat = -90;

      for (const f of data.features || []) {
        const p = new Path2D();
        const rings: number[][] = [];
        const weight = buildRings(f.g || [], p, rings);
        if (weight <= 0) continue;
        const strokeRings = rings.filter(hasCoastStroke);
        all.addPath(p);
        // 每个行政区的包围盒：聚焦该省时取景用
        let bMinX = 999, bMaxX = -999, bMinY = 999, bMaxY = -999;
        for (const ring of f.g || []) {
          for (let i = 0; i < ring.length; i += 2) {
            bMinX = Math.min(bMinX, ring[i]); bMaxX = Math.max(bMaxX, ring[i]);
            bMinY = Math.min(bMinY, ring[i + 1]); bMaxY = Math.max(bMaxY, ring[i + 1]);
          }
        }
        const [alng, alat] = wgs84ToGcj02(f.c?.[0] ?? 0, f.c?.[1] ?? 0);
        provinces.push({
          name: f.n,
          short: f.s || f.n,
          path: p,
          strokePath: strokePathOf(strokeRings),
          strokeRings,
          rings,
          anchor: { lng: alng, lat: alat },
          weight,
          box: [bMinX, bMinY, bMaxX, bMaxY],
          skipLabel: f.skipLabel,
        });
        for (const ring of f.g || []) {
          for (let i = 0; i < ring.length; i += 2) {
            if (ring[i] < minLng) minLng = ring[i];
            if (ring[i] > maxLng) maxLng = ring[i];
            if (ring[i + 1] < minLat) minLat = ring[i + 1];
            if (ring[i + 1] > maxLat) maxLat = ring[i + 1];
          }
        }
      }

      const country = new Path2D();
      const countryRings: number[][] = [];
      buildRings(data.country || [], country, countryRings);
      const countryStrokeRings = countryRings.filter(hasCoastStroke);

      // 主图范围：把 17.5°N 以南（南海诸岛与九段线）排除在外。
      // 不排的话主图会被拉到 3°N，中国只占画面一半。
      let mMinLng = 180;
      let mMaxLng = -180;
      let mMinLat = 90;
      let mMaxLat = -90;
      const scan = (rings: number[][]) => {
        for (const ring of rings || []) {
          for (let i = 0; i < ring.length; i += 2) {
            const lat = ring[i + 1];
            if (lat < 17.5) continue;
            if (ring[i] < mMinLng) mMinLng = ring[i];
            if (ring[i] > mMaxLng) mMaxLng = ring[i];
            if (lat < mMinLat) mMinLat = lat;
            if (lat > mMaxLat) mMaxLat = lat;
          }
        }
      };
      for (const f of data.features || []) scan(f.g || []);
      scan(data.country || []);

      if (!provinces.length) return null;
      cache = {
        provinces,
        all,
        country,
        countryStrokePath: strokePathOf(countryStrokeRings),
        countryStrokeRings,
        countryRings,
        bounds: { minLng, maxLng, minLat, maxLat },
        boundsMain:
          mMinLat < mMaxLat
            ? { minLng: mMinLng, maxLng: mMaxLng, minLat: mMinLat, maxLat: mMaxLat }
            : { minLng, maxLng, minLat, maxLat },
      };
      return cache;
    } catch (e: any) {
      console.error("[fangyu] 轮廓数据加载失败", e);
      try {
        await app.vault.adapter.write(
          await diagFile("outline-error.txt"),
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
