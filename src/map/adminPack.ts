/** 外国二级区区域包的安装、列出与卸载（G4 可选安装）。
 *
 *  中国区级数据随插件内置；外国的 183 国高清包按大洲打成区域包，放在
 *  库外的 `fangyu-packs/` 目录。用户在设置里导入区域包后写到
 *  `plugins/fangyu/user-admin2/`，运行时由 `worldAdmin2.ts` 合并读取。
 *
 *  只处理已经生成好的 `fangyu-admin2-region/1` 区域包与 `fangyu-admin2/1`
 *  单国包，不在运行时转换 GeoJSON（转换在 `tools/build-foreign-admin.mjs`）。
 */

import type { App } from "obsidian";
import { normalizeAdmin2Index, clearWorldAdmin2Cache } from "./worldAdmin2";

export const USER_DIR = "user-admin2";
export const REGION_FORMAT = "fangyu-admin2-region/1";
export const PACK_FORMAT = "fangyu-admin2/1";
const INSTALLED_FORMAT = "fangyu-admin2-installed/1";

export interface AdminPackUnit {
  n: string;
  p: string;
  b: [number, number, number, number];
  rings: number[][];
}

export interface AdminPackDoc {
  format: typeof PACK_FORMAT;
  iso: string;
  country: string;
  level: number;
  source?: string;
  license?: string;
  units: AdminPackUnit[];
}

export interface RegionBundle {
  format: typeof REGION_FORMAT;
  region: string;
  name: string;
  countries?: number;
  units?: number;
  packs: AdminPackDoc[];
}

export interface InstalledRegion {
  id: string;
  name: string;
  isos: string[];
  countries: number;
  units: number;
  bytes: number;
}

export interface AvailableRegion {
  key: string;
  name: string;
  countries: number;
  units: number;
  bytes: number;
  file: string;
}

interface InstalledDoc {
  format: string;
  regions: InstalledRegion[];
}

function dirOf(app: App): string {
  return `${app.vault.configDir}/plugins/fangyu/${USER_DIR}`;
}

function packPath(app: App, iso: string): string {
  return `${dirOf(app)}/${iso}.json`;
}

function indexPath(app: App): string {
  return `${dirOf(app)}/index.json`;
}

function installedPath(app: App): string {
  return `${dirOf(app)}/installed.json`;
}

const bytesOf = (s: string) => new TextEncoder().encode(s).length;

function parseUnit(raw: unknown): AdminPackUnit | null {
  if (!raw || typeof raw !== "object") return null;
  const u = raw as Record<string, unknown>;
  const rawRings = u.rings ?? u.r;
  if (!Array.isArray(rawRings) || !rawRings.length) return null;
  const b = Array.isArray(u.b) ? u.b : [];
  if (b.length !== 4 || b.some((x) => !Number.isFinite(Number(x)))) return null;
  const rings: number[][] = [];
  for (const ring of rawRings) {
    if (!Array.isArray(ring) || ring.length < 8 || ring.length % 2 !== 0) continue;
    const nums = ring.map((x) => Number(x));
    if (nums.some((x) => !Number.isFinite(x))) continue;
    rings.push(nums);
  }
  if (!rings.length) return null;
  return {
    n: String(u.n ?? ""),
    p: String(u.p ?? ""),
    b: [Number(b[0]), Number(b[1]), Number(b[2]), Number(b[3])],
    rings,
  };
}

/** 校验单国包；坏单元跳过，坏到没有单元就报错 */
export function parseAdminPack(raw: unknown): AdminPackDoc {
  if (!raw || typeof raw !== "object") throw new Error("数据包不是对象");
  const o = raw as Record<string, unknown>;
  if (o.format !== PACK_FORMAT) throw new Error(`不是 ${PACK_FORMAT} 数据包`);
  const iso = String(o.iso ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2,4}$/.test(iso)) throw new Error("数据包缺少有效 iso");
  if (!Array.isArray(o.units) || !o.units.length) throw new Error("数据包没有 units");
  const units = o.units.map(parseUnit).filter((u): u is AdminPackUnit => !!u);
  if (!units.length) throw new Error("数据包里没有可用的多边形");
  return {
    format: PACK_FORMAT,
    iso,
    country: String(o.country ?? "") || iso,
    level: Number(o.level) === 3 ? 3 : 2,
    source: typeof o.source === "string" ? o.source : "",
    license: typeof o.license === "string" ? o.license : "",
    units,
  };
}

/** 校验区域包（多国） */
export function parseRegionBundle(raw: unknown): RegionBundle {
  if (!raw || typeof raw !== "object") throw new Error("区域包不是对象");
  const o = raw as Record<string, unknown>;
  if (o.format !== REGION_FORMAT) throw new Error(`不是 ${REGION_FORMAT} 区域包`);
  if (!Array.isArray(o.packs) || !o.packs.length) throw new Error("区域包没有 packs");
  const packs = o.packs.map(parseAdminPack);
  return {
    format: REGION_FORMAT,
    region: String(o.region ?? "region"),
    name: String(o.name ?? o.region ?? "外国区域"),
    countries: packs.length,
    units: packs.reduce((n, p) => n + p.units.length, 0),
    packs,
  };
}

async function readUserIndex(app: App): Promise<Record<string, string>> {
  try {
    return normalizeAdmin2Index(JSON.parse(await app.vault.adapter.read(indexPath(app))));
  } catch {
    return {};
  }
}

async function writeUserIndex(app: App, idx: Record<string, string>): Promise<void> {
  await app.vault.adapter.write(indexPath(app), JSON.stringify(idx, null, 1));
}

async function readInstalled(app: App): Promise<InstalledDoc> {
  try {
    const d = JSON.parse(await app.vault.adapter.read(installedPath(app))) as InstalledDoc;
    if (Array.isArray(d.regions)) return { format: INSTALLED_FORMAT, regions: d.regions };
  } catch {
    /* 没装过 */
  }
  return { format: INSTALLED_FORMAT, regions: [] };
}

async function writeInstalled(app: App, doc: InstalledDoc): Promise<void> {
  await app.vault.adapter.write(installedPath(app), JSON.stringify(doc, null, 1));
}

async function ensureDir(app: App): Promise<void> {
  const dir = dirOf(app);
  if (!(await app.vault.adapter.exists(dir))) await app.vault.adapter.mkdir(dir);
}

async function installPacks(
  app: App,
  packs: AdminPackDoc[],
  entry: Omit<InstalledRegion, "isos" | "countries" | "units" | "bytes">
): Promise<InstalledRegion> {
  await ensureDir(app);
  const idx = await readUserIndex(app);
  const inst = await readInstalled(app);
  const isos: string[] = [];
  let units = 0;
  let bytes = 0;
  for (const pack of packs) {
    const iso = pack.iso.toUpperCase();
    const country = pack.country || iso;
    pack.iso = iso;
    pack.country = country;
    const text = JSON.stringify(pack);
    await app.vault.adapter.write(packPath(app, iso), text);
    for (const [k, v] of Object.entries(idx)) if (v === iso) delete idx[k];
    idx[country] = iso;
    isos.push(iso);
    units += pack.units.length;
    bytes += bytesOf(text);
  }
  await writeUserIndex(app, idx);
  const next: InstalledRegion = { ...entry, isos, countries: packs.length, units, bytes };
  inst.regions = inst.regions.filter((r) => r.id !== next.id);
  inst.regions.push(next);
  await writeInstalled(app, inst);
  clearWorldAdmin2Cache();
  return next;
}

/** 导入一个文件：区域包或单国包。返回安装摘要 */
export async function installAdminFile(
  app: App,
  text: string,
  fileName = ""
): Promise<{ kind: "region" | "country"; name: string; countries: number; units: number; bytes: number }> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("不是合法的 JSON 文件");
  }
  const fmt = raw && typeof raw === "object" ? (raw as { format?: unknown }).format : "";
  if (fmt === REGION_FORMAT) {
    const bundle = parseRegionBundle(raw);
    const entry = await installPacks(app, bundle.packs, {
      id: `region:${bundle.region}`,
      name: bundle.name,
    });
    return { kind: "region", name: entry.name, countries: entry.countries, units: entry.units, bytes: entry.bytes };
  }
  if (fmt === PACK_FORMAT) {
    const pack = parseAdminPack(raw);
    const entry = await installPacks(app, [pack], {
      id: `single:${pack.iso}`,
      name: pack.country || pack.iso,
    });
    return { kind: "country", name: entry.name, countries: 1, units: entry.units, bytes: entry.bytes };
  }
  throw new Error(`不支持的文件格式${fmt ? `：${String(fmt)}` : ""}（文件名 ${fileName}）`);
}

/** 已安装的区域/单国包 */
export async function listInstalledRegions(app: App): Promise<InstalledRegion[]> {
  const inst = await readInstalled(app);
  const alive: InstalledRegion[] = [];
  for (const r of inst.regions) {
    let ok = true;
    for (const iso of r.isos) {
      if (!(await app.vault.adapter.exists(packPath(app, iso)))) {
        ok = false;
        break;
      }
    }
    if (ok) alive.push(r);
  }
  return alive.sort((a, b) => a.name.localeCompare(b.name));
}

/** 卸载一个区域；仍被其他区域引用的国家包会保留 */
export async function removeInstalledRegion(app: App, id: string): Promise<void> {
  const inst = await readInstalled(app);
  const hit = inst.regions.find((r) => r.id === id);
  if (!hit) return;
  inst.regions = inst.regions.filter((r) => r.id !== id);
  const stillUsed = new Set(inst.regions.flatMap((r) => r.isos));
  const drop = hit.isos.filter((iso) => !stillUsed.has(iso));
  const idx = await readUserIndex(app);
  for (const iso of drop) {
    const p = packPath(app, iso);
    if (await app.vault.adapter.exists(p)) await app.vault.adapter.remove(p);
    for (const [k, v] of Object.entries(idx)) if (v === iso) delete idx[k];
  }
  await writeUserIndex(app, idx);
  await writeInstalled(app, inst);
  clearWorldAdmin2Cache();
}

/** 插件内置的可下载区域清单（regions.json，只有元数据） */
export async function availableRegions(app: App): Promise<AvailableRegion[]> {
  try {
    const p = `${app.vault.configDir}/plugins/fangyu/data/world-admin2/regions.json`;
    const d = JSON.parse(await app.vault.adapter.read(p)) as { regions?: AvailableRegion[] };
    return Array.isArray(d.regions) ? d.regions : [];
  } catch {
    return [];
  }
}
