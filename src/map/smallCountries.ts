/** 小国注记兜底（G1，2026-11-23）：110m 底图只有 177 国，剩下的小国在低缩放
 *  既没有轮廓也没有名字。这里只存「点在哪、名字多宽」，渲染层给它们画一个
 *  小点 + 小一号的国名，等放大到 10m 底图（z≥4.8）才由真轮廓接手。
 *
 *  数据由 `data/world-small-countries.json` 提供（Natural Earth 1:10m，
 *  公有领域）；坐标按 WGS-84 存入，加载时转成 GCJ-02，与其余图层同一套坐标。
 */

import { App } from "obsidian";
import { wgs84ToGcj02 } from "../geo/gcj02";

export interface SmallCountry {
  /** 英文名（与 world-outline 的 n 字段同一套 Natural Earth 名，中文名走 countryZh） */
  n: string;
  /** 注记锚点：最大岛的环质心（GCJ-02 度） */
  lng: number;
  lat: number;
  /** 最大环的经度跨度（度）：只用于注记排序，不参与显隐判断 */
  w: number;
}

interface RawFile {
  format?: string;
  countries?: Array<{ n?: unknown; lng?: unknown; lat?: unknown; w?: unknown }>;
}

let cache: SmallCountry[] | null = null;
let loading: Promise<SmallCountry[] | null> | null = null;
let warned = false;

export async function loadSmallCountries(app: App): Promise<SmallCountry[] | null> {
  if (cache) return cache;
  if (loading) return loading;
  loading = (async () => {
    try {
      const path = `${app.vault.configDir}/plugins/fangyu/data/world-small-countries.json`;
      const data = JSON.parse(await app.vault.adapter.read(path)) as RawFile;
      if (data.format !== "fangyu-small-countries/1" || !Array.isArray(data.countries)) return null;
      const list: SmallCountry[] = [];
      for (const c of data.countries) {
        if (!c || typeof c.n !== "string") continue;
        if (!Number.isFinite(c.lng) || !Number.isFinite(c.lat)) continue;
        const [lng, lat] = wgs84ToGcj02(c.lng as number, c.lat as number);
        list.push({ n: c.n, lng, lat, w: Number.isFinite(c.w) ? (c.w as number) : 0.2 });
      }
      cache = list;
      return list;
    } catch (e) {
      if (!warned) {
        warned = true;
        console.error("[fangyu] 小国注记数据加载失败", e);
      }
      return null;
    } finally {
      loading = null;
    }
  })();
  return loading;
}
