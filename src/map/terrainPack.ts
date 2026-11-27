/** 地形大洲包：单文件 .fypack 的解析、安装、列出、卸载。
 *
 *  包结构（小端）：
 *    0   4B  "FYTP"
 *    4   2B  version = 1
 *    6   4B  头 JSON 字节数
 *    10  ..  头 JSON（UTF-8）
 *    ..  ..  各 WebP blob 连续存放，头里的 offset 相对 blob 起点
 *
 *  安装到 <configDir>/plugins/fangyu/user-terrain/<id>/{tiles.json,tiles/*.webp}，
 *  不碰用户笔记；卸载只删这个目录。
 */
import type { App } from "obsidian";
import { isTerrainMeta, type TerrainLighting, type TerrainTileMeta } from "./render/terrain";

export const PACK_FORMAT = "fangyu-terrain-pack/1";
export const REGIONS_FORMAT = "fangyu-terrain-regions/1";
export const INSTALLED_FORMAT = "fangyu-terrain-installed/1";
export const USER_DIR = "user-terrain";

const MAGIC = "FYTP";
const MAX_PACK_BYTES = 400 * 1024 * 1024;

export interface TerrainPackTile extends TerrainTileMeta {
  offset: number;
  length: number;
}

export interface TerrainPackDoc {
  format: string;
  id: string;
  name: string;
  zoom: number;
  bytes: number;
  lighting?: TerrainLighting;
  source?: string;
  license?: string;
  tiles: TerrainPackTile[];
  /** 扩展包头元数据原样保留，不在安装时丢弃。 */
  [key: string]: unknown;
}

export interface InstalledTerrainPack {
  id: string;
  name: string;
  zoom: number;
  tiles: number;
  bytes: number;
  installedAt?: string;
}

export interface AvailableTerrainPack {
  key: string;
  name: string;
  zoom: number;
  tiles: number;
  bytes: number;
  file: string;
}

export interface TerrainPackSource {
  dir: string;
  pack: string;
  tiles: TerrainTileMeta[];
}

const userRoot = (app: App) => `${app.vault.configDir}/plugins/fangyu/${USER_DIR}`;
const builtinDir = (app: App) => `${app.vault.configDir}/plugins/fangyu/data/terrain`;

function fail(msg: string): never {
  throw new Error(msg);
}

function checkTile(t: TerrainPackTile | null | undefined, blobBytes: number): void {
  if (!t) fail("包内有空条目");
  if (typeof t.file !== "string" || t.file === "") fail("包内有空文件名");
  if (/[\\/]/.test(t.file)) fail(`包内文件名带路径：${t.file}`);
  if (!/\.webp$/i.test(t.file)) fail(`包内文件不是 webp：${t.file}`);
  if (!isTerrainMeta(t as unknown)) fail(`包内瓦片元数据不完整：${t.file}`);
  if (!t.bounds) fail(`包内瓦片缺 bounds：${t.file}`);
  if (t.bounds.west >= t.bounds.east || t.bounds.south >= t.bounds.north) fail(`包内瓦片 bounds 倒挂：${t.file}`);
  if (!Number.isFinite(t.offset) || !Number.isFinite(t.length) || t.offset < 0 || t.length <= 0) {
    fail(`包内瓦片偏移非法：${t.file}`);
  }
  if (t.offset + t.length > blobBytes) fail(`包内瓦片越界：${t.file}`);
}

/** 解析 .fypack；只校验头，不解码图片。 */
export function parseTerrainPack(buffer: ArrayBuffer): TerrainPackDoc {
  if (buffer.byteLength < 10) fail("地形包太小");
  if (buffer.byteLength > MAX_PACK_BYTES) fail("地形包超过 400MB 上限");
  const view = new DataView(buffer);
  const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  if (magic !== MAGIC) fail("不是方舆地形包（magic 不符）");
  const version = view.getUint16(4, true);
  if (version !== 1) fail(`地形包版本不支持：${version}`);
  const headerLen = view.getUint32(6, true);
  if (headerLen <= 0 || headerLen > buffer.byteLength - 10) fail("地形包头长度异常");
  let doc: unknown;
  try {
    doc = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 10, headerLen)));
  } catch {
    fail("地形包头不是合法 JSON");
  }
  const d = doc as Partial<TerrainPackDoc>;
  if (d.format !== PACK_FORMAT) fail("地形包格式标识不符");
  if (typeof d.id !== "string" || !/^[a-z0-9][a-z0-9-]{1,31}$/.test(d.id)) fail("地形包 id 非法");
  if (typeof d.name !== "string" || !d.name.trim()) fail("地形包缺名称");
  if (!Number.isFinite(d.zoom)) fail("地形包缺 zoom");
  if (!Array.isArray(d.tiles) || !d.tiles.length) fail("地形包没有瓦片");
  const blobBytes = buffer.byteLength - 10 - headerLen;
  const seen = new Set<string>();
  for (const t of d.tiles) {
    checkTile(t, blobBytes);
    if (seen.has(t.file)) fail(`包内文件重复：${t.file}`);
    seen.add(t.file);
  }
  return {
    ...d,
    format: PACK_FORMAT,
    id: d.id,
    name: d.name,
    zoom: Number(d.zoom),
    bytes: Number(d.bytes) || blobBytes,
    tiles: d.tiles,
  };
}

/** 解出每块 WebP 的字节；校验 RIFF/WEBP 头。 */
function blobsOf(buffer: ArrayBuffer, doc: TerrainPackDoc): Map<string, ArrayBuffer> {
  const view = new DataView(buffer);
  const headerLen = view.getUint32(6, true);
  const base = 10 + headerLen;
  const out = new Map<string, ArrayBuffer>();
  for (const t of doc.tiles) {
    const bytes = new Uint8Array(buffer, base + t.offset, t.length);
    if (
      bytes.length < 12 ||
      String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== "RIFF" ||
      String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) !== "WEBP"
    ) {
      fail(`包内不是 WebP：${t.file}`);
    }
    out.set(t.file, bytes.slice().buffer);
  }
  return out;
}

async function readInstalled(app: App): Promise<InstalledTerrainPack[]> {
  try {
    const raw = await app.vault.adapter.read(`${userRoot(app)}/installed.json`);
    const doc = JSON.parse(raw) as { format?: string; packs?: InstalledTerrainPack[] };
    if (doc.format !== INSTALLED_FORMAT || !Array.isArray(doc.packs)) return [];
    return doc.packs.filter((p) => p && typeof p.id === "string");
  } catch {
    return [];
  }
}

async function writeInstalled(app: App, packs: InstalledTerrainPack[]): Promise<void> {
  const root = userRoot(app);
  if (!(await app.vault.adapter.exists(root))) await app.vault.adapter.mkdir(root);
  await app.vault.adapter.write(
    `${root}/installed.json`,
    JSON.stringify({ format: INSTALLED_FORMAT, packs }, null, 1) + "\n"
  );
}

export async function listInstalledTerrainPacks(app: App): Promise<InstalledTerrainPack[]> {
  return (await readInstalled(app)).sort((a, b) => a.name.localeCompare(b.name));
}

/** 安装或覆盖一个 .fypack；返回包信息。 */
export async function installTerrainPack(app: App, buffer: ArrayBuffer, fileName = ""): Promise<InstalledTerrainPack> {
  const doc = parseTerrainPack(buffer);
  const blobs = blobsOf(buffer, doc);
  const root = userRoot(app);
  const dir = `${root}/${doc.id}`;
  const tdir = `${dir}/tiles`;
  if (!(await app.vault.adapter.exists(root))) await app.vault.adapter.mkdir(root);
  if (!(await app.vault.adapter.exists(dir))) await app.vault.adapter.mkdir(dir);
  if (!(await app.vault.adapter.exists(tdir))) await app.vault.adapter.mkdir(tdir);
  for (const t of doc.tiles) {
    const b = blobs.get(t.file);
    if (!b) fail(`缺少瓦片数据：${t.file}`);
    await app.vault.adapter.writeBinary(`${tdir}/${t.file}`, b);
  }
  const { tiles: packTiles, ...meta } = doc;
  const tiles = packTiles.map(({ offset: _o, length: _l, ...t }) => t);
  await app.vault.adapter.write(
    `${dir}/tiles.json`,
    JSON.stringify({ ...meta, version: 1, tiles, totalBytes: doc.bytes, pack: doc.id }, null, 1) + "\n"
  );
  const rec: InstalledTerrainPack = {
    id: doc.id,
    name: doc.name,
    zoom: doc.zoom,
    tiles: doc.tiles.length,
    bytes: doc.bytes,
    installedAt: new Date().toISOString().slice(0, 10),
  };
  const packs = (await readInstalled(app)).filter((p) => p.id !== doc.id);
  packs.push(rec);
  await writeInstalled(app, packs);
  console.log(`[fangyu] 地形包已安装 ${doc.id}（${fileName || doc.name}）`);
  return rec;
}

export async function removeInstalledTerrainPack(app: App, id: string): Promise<void> {
  const root = userRoot(app);
  const dir = `${root}/${id}`;
  try {
    const raw = await app.vault.adapter.read(`${dir}/tiles.json`);
    const doc = JSON.parse(raw) as { tiles?: Array<{ file?: string }> };
    for (const t of doc.tiles ?? []) {
      if (t?.file && !/[\\/]/.test(t.file)) {
        try {
          await app.vault.adapter.remove(`${dir}/tiles/${t.file}`);
        } catch {
          /* 已不在 */
        }
      }
    }
  } catch {
    /* 清单缺失也继续删目录 */
  }
  try {
    await app.vault.adapter.rmdir(dir, true);
  } catch {
    /* 已不在 */
  }
  await writeInstalled(app, (await readInstalled(app)).filter((p) => p.id !== id));
}

/** 运行期读取已安装包；坏包跳过，不影响内置瓦片。 */
export async function terrainPackSources(app: App): Promise<TerrainPackSource[]> {
  const out: TerrainPackSource[] = [];
  for (const p of await readInstalled(app)) {
    if (!/^[a-z0-9][a-z0-9-]{1,31}$/.test(p.id)) continue;
    const dir = `${userRoot(app)}/${p.id}`;
    try {
      const raw = await app.vault.adapter.read(`${dir}/tiles.json`);
      const doc = JSON.parse(raw) as { version?: number; tiles?: TerrainTileMeta[] };
      if (doc.version !== 1 || !Array.isArray(doc.tiles) || !doc.tiles.length) continue;
      const tiles = doc.tiles.filter(
        (t) => t && typeof t.file === "string" && !/[\\/]/.test(t.file) && isTerrainMeta(t) && !!t.bounds
      );
      if (tiles.length) out.push({ dir, pack: p.id, tiles });
    } catch (e) {
      console.warn(`[fangyu] 地形包 ${p.id} 读取失败`, e);
    }
  }
  return out;
}

/** 可下载的大洲包元数据（由构建脚本生成）。 */
export async function availableTerrainPacks(app: App): Promise<AvailableTerrainPack[]> {
  try {
    const raw = await app.vault.adapter.read(`${builtinDir(app)}/regions.json`);
    const doc = JSON.parse(raw) as { format?: string; regions?: AvailableTerrainPack[] };
    if (doc.format !== REGIONS_FORMAT || !Array.isArray(doc.regions)) return [];
    return doc.regions.filter((r) => r && r.key && r.file);
  } catch {
    return [];
  }
}
