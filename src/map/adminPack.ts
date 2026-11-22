/** 外国二级行政区数据包的导入、列出与移除（G4）。
 *
 *  运行时不联网：用户在设置页选一个 geoBoundaries 的 simplified GeoJSON，
 *  这里在本地抽稀、写到插件目录旁的 `user-admin2/<ISO>.json`，再更新同目录 index。
 *  **不写内置的 `data/world-admin2/`**：升级/重新部署插件时不会冲掉用户导入的包。
 *  插件由 `worldAdmin2.ts` 先查用户目录、再查内置目录，导入后即生效。
 *
 *  也接受已经生成好的 `fangyu-admin2/1` 数据包（小、导入快），
 *  批量构建用 `tools/build-foreign-admin.mjs`。
 */

import type { App } from "obsidian";
import { normalizeAdmin2Index, clearWorldAdmin2Cache } from "./worldAdmin2";

export const ADMIN2_DIR = "data/world-admin2";
export const USER_ADMIN2_DIR = "user-admin2";
export const ADMIN_PACK_FORMAT = "fangyu-admin2/1";

export interface AdminPackUnit {
  n: string;
  p: string;
  b: [number, number, number, number];
  /** 与既有外国包一致用 rings（构建中国包才用紧凑的 r） */
  rings: number[][];
}

export interface AdminPackDoc {
  format: typeof ADMIN_PACK_FORMAT;
  iso: string;
  country: string;
  level: number;
  source?: string;
  license?: string;
  generated?: string;
  units: AdminPackUnit[];
}

export interface AdminPackInfo {
  iso: string;
  country: string;
  level: number;
  units: number;
  size: number;
  source: string;
  license: string;
  /** 随插件分发的示例包（不能移除）；false = 用户导入 */
  builtin: boolean;
}

export interface AdminCatalogEntry {
  i: string;
  n: string;
  c?: string;
  a2?: number;
  a3?: number;
}

interface GeoFeature {
  type?: string;
  geometry?: { type?: string; coordinates?: unknown } | null;
  properties?: Record<string, unknown> | null;
}

/** 单次导入的顶点上限：超过这个数就让用户改用命令行工具，避免卡住设置页 */
const MAX_IMPORT_VERTICES = 2_500_000;
/** 默认抽稀（度）：约 550m，z7–9 足够；批量工具用同一档 */
export const DEFAULT_EPS = 0.005;

const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;

function builtinDir(app: App): string {
  return `${app.vault.configDir}/plugins/fangyu/${ADMIN2_DIR}`;
}

function userDir(app: App): string {
  return `${app.vault.configDir}/plugins/fangyu/${USER_ADMIN2_DIR}`;
}

function packPath(app: App, iso: string, builtin = false): string {
  return `${builtin ? builtinDir(app) : userDir(app)}/${iso}.json`;
}

function indexPath(app: App, builtin = false): string {
  return `${builtin ? builtinDir(app) : userDir(app)}/index.json`;
}

function catalogPath(app: App): string {
  return `${builtinDir(app)}/catalog.json`;
}

function localDate(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 迭代式 RDP，与构建中国包同一套 */
export function rdp(points: number[][], eps: number): number[][] {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const eps2 = eps * eps;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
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
      let d2: number;
      if (len2 === 0) d2 = (px - ax) ** 2 + (py - ay) ** 2;
      else {
        let t = ((px - ax) * dx + (py - ay) * dy) / len2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        d2 = (px - (ax + t * dx)) ** 2 + (py - (ay + t * dy)) ** 2;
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
  const out: number[][] = [];
  for (let i = 0; i < points.length; i++) if (keep[i]) out.push(points[i]);
  return out;
}

function ringsOf(geom: GeoFeature["geometry"], eps: number): number[][] {
  const out: number[][] = [];
  const push = (ring: unknown) => {
    if (!Array.isArray(ring) || ring.length < 4) return;
    const pts: number[][] = [];
    for (const p of ring) {
      if (!Array.isArray(p) || p.length < 2) continue;
      const x = Number(p[0]);
      const y = Number(p[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      pts.push([x, y]);
    }
    const simp = rdp(pts, eps);
    if (simp.length < 4) return;
    const flat: number[] = [];
    for (const [x, y] of simp) flat.push(round(x), round(y));
    if (flat.length >= 8) out.push(flat);
  };
  if (!geom) return out;
  if (geom.type === "Polygon") {
    for (const ring of (geom.coordinates as unknown[]) || []) push(ring);
  } else if (geom.type === "MultiPolygon") {
    for (const poly of (geom.coordinates as unknown[]) || []) {
      if (!Array.isArray(poly)) continue;
      for (const ring of poly) push(ring);
    }
  }
  return out;
}

function boxOf(rings: number[][]): [number, number, number, number] {
  let minX = 999;
  let maxX = -999;
  let minY = 999;
  let maxY = -999;
  for (const r of rings) {
    for (let i = 0; i < r.length; i += 2) {
      minX = Math.min(minX, r[i]);
      maxX = Math.max(maxX, r[i]);
      minY = Math.min(minY, r[i + 1]);
      maxY = Math.max(maxY, r[i + 1]);
    }
  }
  return [round(minX), round(minY), round(maxX), round(maxY)];
}

function countVertices(features: GeoFeature[]): number {
  let n = 0;
  for (const f of features) {
    const geom = f.geometry;
    if (!geom) continue;
    if (geom.type === "Polygon") {
      for (const ring of (geom.coordinates as unknown[]) || []) if (Array.isArray(ring)) n += ring.length;
    } else if (geom.type === "MultiPolygon") {
      for (const poly of (geom.coordinates as unknown[]) || []) {
        if (!Array.isArray(poly)) continue;
        for (const ring of poly) if (Array.isArray(ring)) n += ring.length;
      }
    }
  }
  return n;
}

function featuresOf(raw: unknown): GeoFeature[] {
  if (Array.isArray(raw)) return raw as GeoFeature[];
  if (!raw || typeof raw !== "object") return [];
  const o = raw as { type?: string; features?: unknown; geometry?: unknown };
  if (Array.isArray(o.features)) return o.features as GeoFeature[];
  if (o.geometry) return [o as GeoFeature];
  return [];
}

function nameOf(p: Record<string, unknown>): { n: string; p: string } {
  const names = [p.NAME_1, p.NAME_2, p.NAME_3, p.NAME_4].filter(
    (x): x is string => typeof x === "string" && !!x.trim()
  );
  return {
    n: String(names[names.length - 1] ?? p.shapeName ?? p.name ?? "").trim(),
    p: String(names[names.length - 2] ?? p.NAME_0 ?? "").trim(),
  };
}

function isoOf(features: GeoFeature[]): string {
  for (const f of features) {
    const p = f.properties || {};
    const raw = p.shapeGroup ?? p.GID_0 ?? p.shapeISO;
    if (typeof raw === "string" && raw.trim()) return raw.trim().toUpperCase();
  }
  return "";
}

function levelOf(features: GeoFeature[], fallback = 2): number {
  for (const f of features) {
    const t = (f.properties || {}).shapeType;
    if (t === "ADM3") return 3;
    if (t === "ADM2") return 2;
  }
  return fallback;
}

/** 把 geoBoundaries 的 GeoJSON（或单要素）转成数据包文档；country 由调用方补 */
export function buildAdminPackFromGeoJSON(
  raw: unknown,
  opts: { iso?: string; level?: number; eps?: number; source?: string; license?: string } = {}
): AdminPackDoc {
  const features = featuresOf(raw);
  if (!features.length) throw new Error("没有要素（FeatureCollection 为空）");
  const verts = countVertices(features);
  if (verts > MAX_IMPORT_VERTICES) {
    throw new Error(
      `数据太大（${(verts / 1e6).toFixed(1)}M 顶点），请改用 tools/build-foreign-admin.mjs 生成后再导入`
    );
  }
  const iso = (opts.iso || isoOf(features)).toUpperCase();
  if (!/^[A-Z]{2,4}$/.test(iso)) throw new Error("无法识别国家代码（shapeGroup / GID_0）");
  const eps = Math.max(0.0005, opts.eps ?? DEFAULT_EPS);
  const units: AdminPackUnit[] = [];
  for (const f of features) {
    const rings = ringsOf(f.geometry, eps);
    if (!rings.length) continue;
    const nm = nameOf(f.properties || {});
    units.push({ n: nm.n, p: nm.p, b: boxOf(rings), rings });
  }
  if (!units.length) throw new Error("所有要素都没有可用多边形");
  return {
    format: ADMIN_PACK_FORMAT,
    iso,
    country: "",
    level: opts.level ?? levelOf(features),
    source: opts.source || "geoBoundaries gbOpen (simplified)",
    license: opts.license || "见 geoBoundaries 元数据（多数 CC BY 4.0 / PDDL）",
    generated: localDate(),
    units,
  };
}

/** 校验已生成的数据包；错误信息直接给用户看 */
export function parseAdminPack(raw: unknown): AdminPackDoc {
  if (!raw || typeof raw !== "object") throw new Error("数据包不是对象");
  const o = raw as Record<string, unknown>;
  if (o.format !== ADMIN_PACK_FORMAT) throw new Error(`不是 ${ADMIN_PACK_FORMAT} 数据包`);
  const iso = String(o.iso ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2,4}$/.test(iso)) throw new Error("数据包缺少有效 iso");
  if (!Array.isArray(o.units) || !o.units.length) throw new Error("数据包没有 units");
  const units: AdminPackUnit[] = [];
  for (const item of o.units) {
    if (!item || typeof item !== "object") continue;
    const u = item as Record<string, unknown>;
    // 既有外国包用 rings；新工具/中国包可能用紧凑的 r，两种都收
    const rawRings = u.rings ?? u.r;
    if (!Array.isArray(rawRings) || !rawRings.length) continue;
    const b = Array.isArray(u.b) ? u.b : [];
    if (b.length !== 4 || b.some((x) => !Number.isFinite(Number(x)))) {
      throw new Error(`单元「${String(u.n ?? "")}」缺少有效包围盒`);
    }
    const rings: number[][] = [];
    for (const ring of rawRings) {
      if (!Array.isArray(ring) || ring.length < 8 || ring.length % 2 !== 0) continue;
      const nums = ring.map((x) => Number(x));
      if (nums.some((x) => !Number.isFinite(x))) continue;
      rings.push(nums);
    }
    if (!rings.length) continue;
    units.push({
      n: String(u.n ?? ""),
      p: String(u.p ?? ""),
      b: [Number(b[0]), Number(b[1]), Number(b[2]), Number(b[3])],
      rings,
    });
  }
  if (!units.length) throw new Error("数据包里没有可用的多边形");
  const level = Number(o.level) === 3 ? 3 : 2;
  return {
    format: ADMIN_PACK_FORMAT,
    iso,
    country: String(o.country ?? ""),
    level,
    source: typeof o.source === "string" ? o.source : "",
    license: typeof o.license === "string" ? o.license : "",
    generated: typeof o.generated === "string" ? o.generated : "",
    units,
  };
}

// —— 目录与索引 ——

let catalogCache: Map<string, AdminCatalogEntry> | null = null;

function normalizeCatalog(raw: unknown): Map<string, AdminCatalogEntry> {
  const out = new Map<string, AdminCatalogEntry>();
  const arr = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as { countries?: unknown }).countries)
      ? ((raw as { countries: unknown[] }).countries as unknown[])
      : [];
  for (const item of arr) {
    if (!item || typeof item !== "object") continue;
    const e = item as Record<string, unknown>;
    const iso = String(e.i ?? e.iso ?? "").trim().toUpperCase();
    if (!iso) continue;
    out.set(iso, {
      i: iso,
      n: String(e.n ?? e.name ?? ""),
      c: typeof e.c === "string" ? e.c : undefined,
      a2: Number(e.a2) || 0,
      a3: Number(e.a3) || 0,
    });
  }
  return out;
}

export async function readAdminCatalog(app: App): Promise<Map<string, AdminCatalogEntry>> {
  if (catalogCache) return catalogCache;
  try {
    catalogCache = normalizeCatalog(JSON.parse(await app.vault.adapter.read(catalogPath(app))));
  } catch {
    catalogCache = new Map();
  }
  return catalogCache;
}

/** 优先用目录里的 NE 国名（聚焦按这个名字查）；目录没有就保留包里的名字 */
async function resolveCountry(app: App, iso: string, fallback: string): Promise<string> {
  const cat = await readAdminCatalog(app);
  const hit = cat.get(iso);
  if (hit?.n) return hit.n;
  return fallback && fallback !== iso ? fallback : iso;
}

async function readIndexAt(app: App, builtin: boolean): Promise<Record<string, string>> {
  try {
    return normalizeAdmin2Index(JSON.parse(await app.vault.adapter.read(indexPath(app, builtin))));
  } catch {
    return {};
  }
}

async function writeUserIndex(app: App, idx: Record<string, string>): Promise<void> {
  await app.vault.adapter.write(indexPath(app, false), JSON.stringify(idx, null, 1));
}

/** 导入一个文件：GeoJSON 或已生成的数据包。返回写入后的信息。 */
export async function installAdminPack(app: App, text: string, fileName = ""): Promise<AdminPackInfo> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("不是合法的 JSON 文件");
  }
  const isPack = !!raw && typeof raw === "object" && (raw as { format?: unknown }).format === ADMIN_PACK_FORMAT;
  let doc: AdminPackDoc;
  if (isPack) doc = parseAdminPack(raw);
  else {
    try {
      doc = buildAdminPackFromGeoJSON(raw);
    } catch (e) {
      // 文件名兜底只认「FRA.json / FRA-ADM2.geojson」这种开头的三字母
      const m = /^([A-Za-z]{3})(?:[._-]|$)/.exec(fileName);
      if (!m) throw e;
      doc = buildAdminPackFromGeoJSON(raw, { iso: m[1] });
    }
  }
  const iso = doc.iso.toUpperCase();
  const country = await resolveCountry(app, iso, doc.country);
  doc.iso = iso;
  doc.country = country;

  const dir = userDir(app);
  if (!(await app.vault.adapter.exists(dir))) await app.vault.adapter.mkdir(dir);
  const textOut = JSON.stringify(doc);
  await app.vault.adapter.write(packPath(app, iso), textOut);

  const idx = await readIndexAt(app, false);
  for (const [k, v] of Object.entries(idx)) if (v === iso) delete idx[k];
  idx[country] = iso;
  await writeUserIndex(app, idx);
  clearWorldAdmin2Cache();

  return {
    iso,
    country,
    level: doc.level,
    units: doc.units.length,
    size: new TextEncoder().encode(textOut).length,
    source: doc.source ?? "",
    license: doc.license ?? "",
    builtin: false,
  };
}

/** 已安装的外国数据包：内置示例 + 用户导入（同 ISO 用户包优先） */
export async function listAdminPacks(app: App): Promise<AdminPackInfo[]> {
  const out = new Map<string, AdminPackInfo>();
  for (const builtin of [true, false]) {
    const idx = await readIndexAt(app, builtin);
    for (const [country, iso] of Object.entries(idx)) {
      try {
        const p = packPath(app, iso, builtin);
        if (!(await app.vault.adapter.exists(p))) continue;
        const text = await app.vault.adapter.read(p);
        const doc = parseAdminPack(JSON.parse(text));
        out.set(iso, {
          iso,
          country,
          level: doc.level,
          units: doc.units.length,
          size: new TextEncoder().encode(text).length,
          source: doc.source ?? "",
          license: doc.license ?? "",
          builtin,
        });
      } catch (e) {
        console.warn("[fangyu] 读取外国二级区数据包失败", iso, e);
      }
    }
  }
  return [...out.values()].sort((a, b) => a.country.localeCompare(b.country));
}

/** 移除用户导入的数据包与索引项；内置示例不受影响 */
export async function removeAdminPack(app: App, iso: string): Promise<void> {
  const idx = await readIndexAt(app, false);
  let changed = false;
  for (const [k, v] of Object.entries(idx)) {
    if (v === iso) {
      delete idx[k];
      changed = true;
    }
  }
  if (changed) await writeUserIndex(app, idx);
  const p = packPath(app, iso);
  if (await app.vault.adapter.exists(p)) await app.vault.adapter.remove(p);
  clearWorldAdmin2Cache();
}

/** 设置页/测试里重置目录缓存 */
export function clearAdminPackCaches(): void {
  catalogCache = null;
}
