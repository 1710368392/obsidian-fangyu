/** 方舆深链：把「年份 + 地点 + 镜头」编码成 `obsidian://fangyu?...`。
 *
 *  约束：只带视图参数，不带笔记正文；地点用显示名，路径作为可选精确锚点。
 *  解析失败不抛错，返回可用字段；调用方负责提示与回退。
 */

export interface DeepLinkCenter {
  lng: number;
  lat: number;
}

export interface DeepLinkParams {
  year?: number | null;
  place?: string | null;
  path?: string | null;
  center?: DeepLinkCenter | null;
  zoom?: number | null;
}

const round = (n: number, digits: number): number => {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
};

const clean = (s: string | null | undefined): string => (s ?? "").trim();

/** 解析 Obsidian 协议参数；只认已知键，非法值直接忽略。 */
export function parseDeepLinkParams(params: Record<string, string | undefined>): DeepLinkParams {
  const out: DeepLinkParams = {};

  const rawYear = clean(params.year);
  if (rawYear) {
    const y = Number(rawYear);
    if (Number.isFinite(y)) out.year = y;
  }

  const place = clean(params.place);
  if (place) out.place = place;

  const path = clean(params.path).replace(/\\/g, "/");
  if (path) out.path = path;

  const rawCenter = clean(params.center);
  if (rawCenter) {
    const [lngRaw, latRaw] = rawCenter.split(",");
    const lng = Number(lngRaw);
    const lat = Number(latRaw);
    if (Number.isFinite(lng) && Number.isFinite(lat) && lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90) {
      out.center = { lng, lat };
    }
  }

  const rawZoom = clean(params.zoom);
  if (rawZoom) {
    const z = Number(rawZoom);
    if (Number.isFinite(z) && z > 0) out.zoom = z;
  }

  return out;
}

/** 生成可复制的链接；没有参数时仍返回协议根，方便调用方判断。 */
export function buildDeepLink(state: DeepLinkParams): string {
  const parts: string[] = [];
  if (typeof state.year === "number" && Number.isFinite(state.year)) {
    parts.push(`year=${state.year}`);
  }
  const place = clean(state.place);
  if (place) parts.push(`place=${encodeURIComponent(place)}`);
  const path = clean(state.path).replace(/\\/g, "/");
  if (path) parts.push(`path=${encodeURIComponent(path)}`);
  if (state.center) {
    const lng = round(state.center.lng, 5);
    const lat = round(state.center.lat, 5);
    if (Number.isFinite(lng) && Number.isFinite(lat)) parts.push(`center=${lng},${lat}`);
  }
  if (typeof state.zoom === "number" && Number.isFinite(state.zoom) && state.zoom > 0) {
    parts.push(`zoom=${round(state.zoom, 2)}`);
  }
  return parts.length ? `obsidian://fangyu?${parts.join("&")}` : "obsidian://fangyu";
}
