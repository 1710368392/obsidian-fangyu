import { dump as yamlDump, load as yamlLoad } from "js-yaml";
import type { App } from "obsidian";
import type { DockLayer, DockLayerGroup } from "../settings";
import { sanitizeMasks, type HistoryMaskStroke } from "../history/mask";

export const ATLAS_PATH = "方舆/图志.yaml";
export const ATLAS_ASSET_DIR = "方舆/图志资产";
export const SYSTEM_ATLAS_ID = "atlas_system_earth";
export const SYSTEM_ATLAS_NAME = "地球壹号";

export type AtlasMemberKind = "place" | "route";
export type AtlasSource = "library" | "members";

export interface AtlasImage {
  id: string;
  path: string;
}

export interface AtlasVisualConfig {
  layers: DockLayer[];
  layerGroups: DockLayerGroup[];
  defaultLayer: string;
  routeOrder: Record<string, number>;
  stackOrder: Record<string, number>;
  rowHidden: Record<string, boolean>;
  basemapMode: "outline" | "online";
  terrainRelief: boolean;
  terrainTiles: boolean;
  terrainStrength: "soft" | "normal" | "strong";
  waterLayer: boolean;
  waterTexture: boolean;
  historyLayer: boolean;
  historyGhost: boolean;
  historyScope: "auto" | "cn" | "world";
  historyFollowYear: boolean;
  historyColors: Record<string, string>;
  historyMasks: Record<string, Record<string, HistoryMaskStroke[]>>;
  outlineLabels: boolean;
  outlineEnabled: boolean;
  outlineGraticule: boolean;
  globeGraticule: boolean;
  outlineScaleBar: boolean;
  outlineInset: boolean;
  tileStyle: string;
}

export interface AtlasEntry {
  id: string;
  name: string;
  /** library = 系统全库动态图志；members = 显式成员图志。 */
  source?: AtlasSource;
  placePaths: string[];
  routePaths: string[];
  membershipReady: boolean;
  /** 以后新建素材的默认落点；空字符串 = 库根。 */
  defaultFolder?: string;
  /** 允许导入的已有笔记范围；undefined = 旧数据不限，空数组 = 不允许任何已有笔记。 */
  scopePaths?: string[];
  /** 图志图片底图；系统地球壹号没有此字段。 */
  image?: AtlasImage;
  /** 图志自有图层与底图外观；缺省时由旧全局 settings 懒迁移。 */
  visual?: AtlasVisualConfig;
  /** 仅用于旧目录 scope 的懒迁移，不是目标模型中的所有权来源。 */
  legacyScope?: string;
}

export interface AtlasDoc {
  format: "fangyu-atlas/1";
  schema: 1;
  atlases: AtlasEntry[];
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const normPath = (v: unknown) => String(v ?? "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export function emptyAtlasVisual(): AtlasVisualConfig {
  return {
    layers: [],
    layerGroups: [],
    defaultLayer: "未分类",
    routeOrder: {},
    stackOrder: {},
    rowHidden: {},
    basemapMode: "outline",
    terrainRelief: false,
    terrainTiles: true,
    terrainStrength: "normal",
    waterLayer: true,
    waterTexture: true,
    historyLayer: false,
    historyGhost: true,
    historyScope: "auto",
    historyFollowYear: true,
    historyColors: {},
    historyMasks: {},
    outlineLabels: true,
    outlineEnabled: true,
    outlineGraticule: true,
    globeGraticule: false,
    outlineScaleBar: true,
    outlineInset: true,
    tileStyle: "8",
  };
}

function parseVisual(raw: unknown): AtlasVisualConfig | null {
  if (!isObj(raw)) return null;
  try {
    if (raw.layers !== undefined && !Array.isArray(raw.layers)) return null;
    if (raw.layerGroups !== undefined && !Array.isArray(raw.layerGroups)) return null;
    const layers: DockLayer[] = [];
    for (const item of raw.layers ?? []) {
      if (!isObj(item) || typeof item.id !== "string" || !item.id || typeof item.name !== "string") return null;
      const filter = isObj(item.filter) ? item.filter : {};
      const style = isObj(item.style) ? item.style : {};
      layers.push({
        ...clone(item),
        id: item.id,
        name: item.name,
        groupId: typeof item.groupId === "string" ? item.groupId : undefined,
        order: typeof item.order === "number" && Number.isFinite(item.order) ? item.order : 0,
        filter: {
          type: typeof filter.type === "string" ? filter.type : undefined,
          tag: typeof filter.tag === "string" ? filter.tag : undefined,
          dir: typeof filter.dir === "string" ? filter.dir : undefined,
        },
        style: {
          color: typeof style.color === "string" ? style.color : undefined,
          shape:
            style.shape === "circle" || style.shape === "square" || style.shape === "diamond" || style.shape === "triangle"
              ? style.shape
              : undefined,
          size: typeof style.size === "number" && Number.isFinite(style.size) ? style.size : undefined,
          stroke: typeof style.stroke === "boolean" ? style.stroke : undefined,
          labelSize: typeof style.labelSize === "number" && Number.isFinite(style.labelSize) ? style.labelSize : undefined,
          pointLabelSize:
            typeof style.pointLabelSize === "number" && Number.isFinite(style.pointLabelSize)
              ? style.pointLabelSize
              : undefined,
        },
        alpha: typeof item.alpha === "number" && Number.isFinite(item.alpha) ? item.alpha : 1,
        hidden: item.hidden === true,
        locked: item.locked === true,
        members: Array.isArray(item.members) ? item.members.filter((m): m is string => typeof m === "string") : undefined,
      });
    }
    const layerGroups: DockLayerGroup[] = [];
    for (const item of raw.layerGroups ?? []) {
      if (!isObj(item) || typeof item.id !== "string" || !item.id || typeof item.name !== "string") return null;
      layerGroups.push({
        ...clone(item),
        id: item.id,
        name: item.name,
        order: typeof item.order === "number" && Number.isFinite(item.order) ? item.order : 0,
        collapsed: item.collapsed === true,
        hidden: item.hidden === true,
        alpha: typeof item.alpha === "number" && Number.isFinite(item.alpha) ? item.alpha : undefined,
      });
    }
    const numberRecord = (v: unknown): Record<string, number> => {
      if (!isObj(v)) return {};
      const out: Record<string, number> = {};
      for (const [k, n] of Object.entries(v)) if (typeof n === "number" && Number.isFinite(n)) out[k] = n;
      return out;
    };
    const booleanRecord = (v: unknown): Record<string, boolean> => {
      if (!isObj(v)) return {};
      const out: Record<string, boolean> = {};
      for (const [k, b] of Object.entries(v)) if (typeof b === "boolean") out[k] = b;
      return out;
    };
    const stringRecord = (v: unknown): Record<string, string> => {
      if (!isObj(v)) return {};
      const out: Record<string, string> = {};
      for (const [k, s] of Object.entries(v)) if (typeof s === "string") out[k] = s;
      return out;
    };
    const strength = raw.terrainStrength;
    return {
      ...clone(raw),
      layers,
      layerGroups,
      defaultLayer: typeof raw.defaultLayer === "string" ? raw.defaultLayer : "未分类",
      routeOrder: numberRecord(raw.routeOrder),
      stackOrder: numberRecord(raw.stackOrder),
      rowHidden: booleanRecord(raw.rowHidden),
      basemapMode: raw.basemapMode === "online" ? "online" : "outline",
      terrainRelief: raw.terrainRelief !== false,
      terrainTiles: raw.terrainTiles !== false,
      terrainStrength: strength === "soft" || strength === "normal" || strength === "strong" ? strength : "strong",
      waterLayer: raw.waterLayer === true,
      waterTexture: raw.waterTexture !== false,
      historyLayer: raw.historyLayer === true,
      historyGhost: raw.historyGhost !== false,
      historyScope: raw.historyScope === "cn" || raw.historyScope === "world" ? raw.historyScope : "auto",
      historyFollowYear: raw.historyFollowYear !== false,
      historyColors: stringRecord(raw.historyColors),
      historyMasks: sanitizeMasks(raw.historyMasks),
      outlineLabels: raw.outlineLabels !== false,
      outlineEnabled: raw.outlineEnabled !== false,
      outlineGraticule: raw.outlineGraticule !== false,
      globeGraticule: raw.globeGraticule === true,
      outlineScaleBar: raw.outlineScaleBar !== false,
      outlineInset: raw.outlineInset !== false,
      tileStyle: typeof raw.tileStyle === "string" ? raw.tileStyle : "8",
    };
  } catch {
    return null;
  }
}

export function mergeAtlasVisual(base: AtlasVisualConfig, incoming: AtlasVisualConfig): AtlasVisualConfig {
  const out = { ...clone(base), ...clone(incoming) };
  const layerIds = new Set(base.layers.map((l) => l.id));
  out.layers = [...clone(base.layers)];
  for (const layer of incoming.layers) {
    if (!layerIds.has(layer.id)) {
      out.layers.push(clone(layer));
      layerIds.add(layer.id);
    }
  }
  const groupIds = new Set(base.layerGroups.map((g) => g.id));
  out.layerGroups = [...clone(base.layerGroups)];
  for (const group of incoming.layerGroups) {
    if (!groupIds.has(group.id)) {
      out.layerGroups.push(clone(group));
      groupIds.add(group.id);
    }
  }
  out.routeOrder = { ...base.routeOrder, ...incoming.routeOrder };
  out.stackOrder = { ...base.stackOrder, ...incoming.stackOrder };
  out.rowHidden = { ...base.rowHidden, ...incoming.rowHidden };
  out.historyColors = { ...base.historyColors, ...incoming.historyColors };
  out.historyMasks = { ...base.historyMasks, ...incoming.historyMasks };
  return out;
}

export function cloneAtlasVisual(visual: AtlasVisualConfig): AtlasVisualConfig {
  return clone(visual);
}

export interface LegacyAtlasMergeResult {
  changed: boolean;
  legacyId: string;
  name: string;
}

const LEGACY_SANGUO_SCOPE = "地图场景/三国";

/** 只认固定 legacy id，避免误删用户后来新建的同名同范围图志。 */
export function isLegacySanguoAtlas(atlas: AtlasEntry): boolean {
  return (
    atlas.id === atlasIdForScope(LEGACY_SANGUO_SCOPE) &&
    atlas.name === "三国" &&
    (atlas.legacyScope ?? "") === LEGACY_SANGUO_SCOPE &&
    atlas.scopePaths === undefined &&
    !atlas.image
  );
}

/** 把旧「三国」图志的图层／底图并入地球壹号；素材本身由动态全库来源自然覆盖。 */
export function mergeLegacySanguoAtlas(doc: AtlasDoc): LegacyAtlasMergeResult | null {
  const system = doc.atlases.find((a) => a.id === SYSTEM_ATLAS_ID);
  const legacy = doc.atlases.find(isLegacySanguoAtlas);
  if (!system || !legacy) return null;
  system.visual = mergeAtlasVisual(system.visual ?? emptyAtlasVisual(), legacy.visual ?? emptyAtlasVisual());
  doc.atlases = doc.atlases.filter((a) => a.id !== legacy.id);
  return { changed: true, legacyId: legacy.id, name: legacy.name };
}

export function parseAtlasDoc(text: string): AtlasDoc | null {
  try {
    const raw = yamlLoad(text) as unknown;
    if (!isObj(raw) || raw.format !== "fangyu-atlas/1" || raw.schema !== 1 || !Array.isArray(raw.atlases)) {
      return null;
    }
    const atlases: AtlasEntry[] = [];
    for (const item of raw.atlases) {
      if (!isObj(item) || typeof item.id !== "string" || !item.id || typeof item.name !== "string") return null;
      if (item.placePaths !== undefined && !Array.isArray(item.placePaths)) return null;
      if (item.routePaths !== undefined && !Array.isArray(item.routePaths)) return null;
      if (item.scopePaths !== undefined && !Array.isArray(item.scopePaths)) return null;
      if (item.image !== undefined) {
        if (!isObj(item.image) || typeof item.image.id !== "string" || typeof item.image.path !== "string") return null;
      }
      const visual = item.visual === undefined ? undefined : parseVisual(item.visual);
      if (item.visual !== undefined && !visual) return null;
      atlases.push({
        id: item.id,
        name: item.name,
        source: item.source === "library" ? "library" : "members",
        placePaths: Array.isArray(item.placePaths) ? item.placePaths.map(normPath).filter(Boolean) : [],
        routePaths: Array.isArray(item.routePaths) ? item.routePaths.map(normPath).filter(Boolean) : [],
        membershipReady: item.membershipReady === true,
        defaultFolder:
          typeof item.defaultFolder === "string"
            ? normPath(item.defaultFolder)
            : typeof item.legacyScope === "string"
            ? normPath(item.legacyScope)
            : undefined,
        scopePaths: Array.isArray(item.scopePaths) ? item.scopePaths.map(normPath).filter(Boolean) : undefined,
        image:
          isObj(item.image) && typeof item.image.id === "string" && typeof item.image.path === "string"
            ? { id: item.image.id, path: normPath(item.image.path) }
            : undefined,
        visual: visual ?? undefined,
        legacyScope: typeof item.legacyScope === "string" ? normPath(item.legacyScope) : undefined,
      });
    }
    return { format: "fangyu-atlas/1", schema: 1, atlases };
  } catch {
    return null;
  }
}

export async function readAtlasDoc(app: App): Promise<AtlasDoc | null> {
  try {
    const text = await app.vault.adapter.read(ATLAS_PATH);
    return parseAtlasDoc(text);
  } catch {
    return null;
  }
}

export async function writeAtlasDoc(app: App, doc: AtlasDoc): Promise<boolean> {
  try {
    if (!(await app.vault.adapter.exists("方舆"))) await app.vault.adapter.mkdir("方舆");
    const body = yamlDump(doc, { lineWidth: 200, noRefs: true, flowLevel: 3 });
    await app.vault.adapter.write(ATLAS_PATH, `# 方舆 · 图志与素材成员\n${body}`);
    return true;
  } catch {
    return false;
  }
}

export function atlasIdForScope(scope: string): string {
  const s = normPath(scope);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `atlas_${h.toString(36).padStart(7, "0")}`;
}

export function seedAtlas(
  id: string,
  name: string,
  legacyScope: string,
  placePaths: Iterable<string>,
  routePaths: Iterable<string>,
  visual: AtlasVisualConfig = emptyAtlasVisual()
): AtlasEntry {
  return {
    id,
    name,
    source: "members",
    placePaths: [...new Set([...placePaths].map(normPath).filter(Boolean))].sort(),
    routePaths: [...new Set([...routePaths].map(normPath).filter(Boolean))].sort(),
    membershipReady: true,
    defaultFolder: normPath(legacyScope),
    visual: clone(visual),
    legacyScope: normPath(legacyScope),
  };
}

export function createSystemAtlas(visual: AtlasVisualConfig = emptyAtlasVisual()): AtlasEntry {
  return {
    id: SYSTEM_ATLAS_ID,
    name: SYSTEM_ATLAS_NAME,
    source: "library",
    placePaths: [],
    routePaths: [],
    membershipReady: true,
    visual: clone(visual),
  };
}

/** 确保系统全库图志存在；返回是否修改了文档。 */
export function ensureSystemAtlas(doc: AtlasDoc, visual?: AtlasVisualConfig): boolean {
  const existing = doc.atlases.find((a) => a.id === SYSTEM_ATLAS_ID);
  if (existing) {
    let changed = false;
    if (existing.name !== SYSTEM_ATLAS_NAME) {
      existing.name = SYSTEM_ATLAS_NAME;
      changed = true;
    }
    if (!existing.visual && visual) {
      existing.visual = clone(visual);
      changed = true;
    }
    return changed;
  }
  doc.atlases.unshift(createSystemAtlas(visual));
  return true;
}

export function newAtlasId(): string {
  return `atlas_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function createAtlasEntry(
  name: string,
  folder: string,
  id = newAtlasId(),
  visual: AtlasVisualConfig = emptyAtlasVisual(),
  scopePaths: Iterable<string> = [],
  image?: AtlasImage
): AtlasEntry {
  return {
    ...seedAtlas(id, name.trim(), folder, [], [], visual),
    scopePaths: [...new Set([...scopePaths].map(normPath).filter(Boolean))].sort(),
    image: image ? { ...image, path: normPath(image.path) } : undefined,
  };
}

export function atlasAllowsPath(atlas: AtlasEntry | null | undefined, path: string): boolean {
  if (!atlas || atlas.source === "library" || atlas.scopePaths === undefined) return true;
  const p = normPath(path);
  return atlas.scopePaths.some((scope) => scope === p || p.startsWith(scope + "/"));
}

export async function copyAtlasImage(app: App, atlasId: string, sourcePath: string): Promise<AtlasImage | null> {
  const src = normPath(sourcePath);
  if (!src) return null;
  const ext = src.includes(".") ? src.slice(src.lastIndexOf(".") + 1).toLowerCase() : "";
  if (!["png", "jpg", "jpeg", "webp", "gif", "bmp", "avif"].includes(ext)) return null;
  try {
    const dir = `${ATLAS_ASSET_DIR}/${atlasId}`;
    if (!(await app.vault.adapter.exists(ATLAS_ASSET_DIR))) await app.vault.adapter.mkdir(ATLAS_ASSET_DIR);
    if (!(await app.vault.adapter.exists(dir))) await app.vault.adapter.mkdir(dir);
    const stamp = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const path = `${dir}/底图-${stamp}.${ext}`;
    const data = await app.vault.adapter.readBinary(src);
    await app.vault.adapter.writeBinary(path, data);
    return { id: `world_${atlasId}`, path };
  } catch {
    return null;
  }
}

export async function addAtlasMember(
  app: App,
  atlasId: string,
  kind: AtlasMemberKind,
  path: string
): Promise<boolean> {
  const doc = await readAtlasDoc(app);
  const atlas = doc?.atlases.find((a) => a.id === atlasId);
  const member = normPath(path);
  if (!doc || !atlas || !member) return false;
  if (atlas.source === "library") return true;
  const key = kind === "place" ? "placePaths" : "routePaths";
  if (atlas[key].includes(member)) return true;
  atlas[key].push(member);
  atlas[key].sort();
  return writeAtlasDoc(app, doc);
}

function remapPath(path: string, oldPath: string, newPath: string): string {
  if (path === oldPath) return newPath;
  const prefix = oldPath + "/";
  return path.startsWith(prefix) ? newPath + path.slice(oldPath.length) : path;
}

/** rename / move：同步图志成员、白名单、默认目录与图片路径。 */
export function remapAtlasDocPaths(doc: AtlasDoc, oldPath: string, newPath: string): boolean {
  if (!oldPath || oldPath === newPath) return false;
  let changed = false;
  const remapList = (list: string[]): string[] => {
    let hit = false;
    const next = list.map((path) => {
      const mapped = remapPath(path, oldPath, newPath);
      if (mapped !== path) hit = true;
      return mapped;
    });
    if (hit) changed = true;
    return next;
  };
  const remapRecordKeys = <T>(record: Record<string, T>): Record<string, T> => {
    let hit = false;
    const next: Record<string, T> = {};
    for (const [key, value] of Object.entries(record)) {
      const mapped = remapPath(key, oldPath, newPath);
      if (mapped !== key) hit = true;
      next[mapped] = value;
    }
    if (hit) changed = true;
    return next;
  };
  for (const atlas of doc.atlases) {
    atlas.placePaths = remapList(atlas.placePaths);
    atlas.routePaths = remapList(atlas.routePaths);
    if (atlas.scopePaths) atlas.scopePaths = remapList(atlas.scopePaths);
    if (atlas.defaultFolder !== undefined) {
      const next = remapPath(atlas.defaultFolder, oldPath, newPath);
      if (next !== atlas.defaultFolder) changed = true;
      atlas.defaultFolder = next;
    }
    if (atlas.legacyScope !== undefined) {
      const next = remapPath(atlas.legacyScope, oldPath, newPath);
      if (next !== atlas.legacyScope) changed = true;
      atlas.legacyScope = next;
    }
    if (atlas.image) {
      const next = remapPath(atlas.image.path, oldPath, newPath);
      if (next !== atlas.image.path) changed = true;
      atlas.image.path = next;
    }
    if (atlas.visual) {
      for (const layer of atlas.visual.layers) {
        if (layer.members) layer.members = remapList(layer.members);
        if (layer.filter.dir) {
          const next = remapPath(layer.filter.dir, oldPath, newPath);
          if (next !== layer.filter.dir) changed = true;
          layer.filter.dir = next;
        }
      }
      atlas.visual.routeOrder = remapRecordKeys(atlas.visual.routeOrder);
      atlas.visual.stackOrder = remapRecordKeys(atlas.visual.stackOrder);
    }
  }
  return changed;
}
