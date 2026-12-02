/** 插件内置的预置素材包。
 *
 *  包目录在 `<插件目录>/data/presets/三国.fangyu`，和普通 `.fangyu` 包同构；
 *  这里只负责「读清单 → 浏览 → 复制进库」。复制出去的都是普通 Markdown，
 *  用户能用新建地点 / 路线工作室 / 演出台继续改，插件不额外存一份数据。
 */

import { App, parseYaml, TFile } from "obsidian";
import fs from "fs";
import path from "path";
import type FangyuPlugin from "../main";
import type { DockLayer } from "../settings";
import { parseLookPreset, type LookPreset } from "../store/lookPreset";

const PRESET_FOLDER = "三国.fangyu";
const PLACEHOLDER = "__PACK__";

export interface PresetFile {
  /** 包内相对路径，统一用 / */
  rel: string;
  text: string;
}

export interface PresetLayerDef {
  name: string;
  dir: string;
  color: string;
  icon: string;
  order: number;
}

export interface PresetItem {
  kind: "story" | "route" | "place";
  /** 列表选中键：路线册里多条路线共用 rel，必须再加 id 才不串 */
  key: string;
  rel: string;
  title: string;
  subtitle: string;
  body: string;
  /** 列表内排序（故事按文件名、路线按册内顺序、标点按分组） */
  order: number;
  group: string;
}

export interface PresetCatalog {
  root: string;
  title: string;
  description: string;
  guide: string;
  guideBody: string;
  scene: string;
  files: PresetFile[];
  layers: PresetLayerDef[];
  stories: PresetItem[];
  routes: PresetItem[];
  places: PresetItem[];
  /** 包内自带的外观；旧包没有这个字段，导入时安静跳过。 */
  look?: LookPreset;
}

function pluginPresetDir(plugin: FangyuPlugin): string {
  const adapter = plugin.app.vault.adapter as unknown as { getBasePath?: () => string };
  const base = typeof adapter.getBasePath === "function" ? adapter.getBasePath() : "";
  if (!base) return "";
  return path.join(base, plugin.app.vault.configDir, "plugins", plugin.manifest.id, "data", "presets", PRESET_FOLDER);
}

/** 插件目录里有没有预置包（没有 data/ 的社区安装方式要能安静地退场） */
export function presetAvailable(plugin: FangyuPlugin): boolean {
  const dir = pluginPresetDir(plugin);
  return !!dir && fs.existsSync(path.join(dir, "manifest.json"));
}

function walk(abs: string, rel = ""): string[] {
  const out: string[] = [];
  for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
    const r = rel ? `${rel}/${ent.name}` : ent.name;
    if (ent.isDirectory()) out.push(...walk(path.join(abs, ent.name), r));
    else out.push(r);
  }
  return out;
}

function frontmatter(text: string): { fm: Record<string, any>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n)?/.exec(text);
  if (!m) return { fm: {}, body: text };
  let fm: Record<string, any> = {};
  try {
    fm = (parseYaml(m[1]) ?? {}) as Record<string, any>;
  } catch (e) {
    fm = {};
  }
  return { fm, body: text.slice(m[0].length).trim() };
}

const typeOf = (fm: Record<string, any>) => String(fm["类型"] ?? fm["type"] ?? "").trim();
const str = (v: unknown) => (v == null ? "" : String(v).trim());
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** 读取内置包。失败返回 null（浏览器里给一句「没找到预置包」）；读坏一项不拖垮整包。 */
export function loadPresetCatalog(plugin: FangyuPlugin): PresetCatalog | null {
  const root = pluginPresetDir(plugin);
  if (!root) return null;
  const manifestPath = path.join(root, "manifest.json");
  if (!fs.existsSync(manifestPath)) return null;
  let manifest: Record<string, any>;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (e) {
    return null;
  }

  // 包内外观走同一个消毒器：坏字段丢掉，旧包没有 look 就当没写。
  let look: LookPreset | undefined;
  if (manifest.look) {
    const parsed = parseLookPreset(JSON.stringify(manifest.look));
    if (parsed.preset) look = parsed.preset;
  }

  const files: PresetFile[] = [];
  for (const rel of walk(root)) {
    // manifest 也随包带走：导入后的 .fangyu 仍是完整可识别的包
    const abs = path.join(root, rel);
    try {
      files.push({ rel: rel.replace(/\\/g, "/"), text: fs.readFileSync(abs, "utf8") });
    } catch (e) {
      /* 读不了的单个文件跳过 */
    }
  }
  files.sort((a, b) => a.rel.localeCompare(b.rel, "zh"));

  const stories: PresetItem[] = [];
  const routes: PresetItem[] = [];
  const places: PresetItem[] = [];
  let guideBody = "";

  for (const f of files) {
    if (!f.rel.toLowerCase().endsWith(".md")) continue;
    const { fm, body } = frontmatter(f.text);
    const type = typeOf(fm);
    const relNoExt = f.rel.replace(/\.md$/i, "");
    const base = relNoExt.split("/").pop() || relNoExt;

    if (/故事|场景/.test(type)) {
      const texts = Array.isArray(fm["文字"]) ? fm["文字"] : [];
      const cams = Array.isArray(fm["运镜"]) ? fm["运镜"] : [];
      const lanes = Array.isArray(fm["轨道"]) ? fm["轨道"] : [];
      const range = str(fm["存在"]);
      const timebase = str(fm["时基"]);
      stories.push({
        kind: "story",
        key: f.rel,
        rel: f.rel,
        title: str(fm["名称"]) || base,
        subtitle: [range && `年代 ${range}`, timebase && `时基 ${timebase}`, `${texts.length} 条文字 · ${cams.length} 段运镜`]
          .filter(Boolean)
          .join(" · "),
        body,
        order: stories.length,
        group: "演出",
      });
      continue;
    }

    if (/路线册/.test(type) && Array.isArray(fm["路线"])) {
      const bookTitle = str(fm["名称"]) || base;
      fm["路线"].forEach((r: any, i: number) => {
        if (!r || typeof r !== "object") return;
        const name = str(r["名称"] ?? r["路线"] ?? r["name"]) || `路线 ${i + 1}`;
        const stops = Array.isArray(r["停靠"] ?? r["途经"] ?? r["stops"]) ? (r["停靠"] ?? r["途经"] ?? r["stops"]) : [];
        const fights = Array.isArray(r["交战"]) ? r["交战"] : [];
        const stopText = stops.map((s: any) => `- ${String(s)}`).join("\n");
        const fightText = fights.map((s: any) => `- ${String(s)}`).join("\n");
        const routeId = str(r["id"] ?? r["ID"] ?? "") || `r${i + 1}`;
        routes.push({
          kind: "route",
          key: `${f.rel}#${routeId}`,
          rel: f.rel,
          title: name,
          subtitle: [str(r["存在"]), `${stops.length} 站`, str(r["笔刷"]) && `笔刷 ${str(r["笔刷"])}`]
            .filter(Boolean)
            .join(" · "),
          body: `${body}\n\n### 停靠\n${stopText || "（未写）"}${fightText ? `\n\n### 交战\n${fightText}` : ""}`,
          order: i,
          group: bookTitle,
        });
      });
      continue;
    }

    if (fm["坐标"] != null || Array.isArray(fm["地点"])) {
      const dir = f.rel.split("/")[0] || "";
      if (dir !== "都邑" && dir !== "战役" && dir !== "关隘") continue;
      places.push({
        kind: "place",
        key: f.rel,
        rel: f.rel,
        title: base,
        subtitle: [str(fm["分组"] ?? fm["图层"]), str(fm["层级"]), str(fm["存在"])].filter(Boolean).join(" · "),
        body,
        order: places.length,
        group: str(fm["分组"] ?? fm["图层"]) || "未归属图层",
      });
      continue;
    }

    // 没有类型、没有坐标的笔记当导览
    if (f.rel === (str(manifest["guide"]) || "导览.md")) guideBody = body;
  }

  const layerDefs: PresetLayerDef[] = Array.isArray(manifest?.preset?.layers)
    ? manifest.preset.layers
        .filter((l: any) => l && l.name && l.dir)
        .map((l: any, i: number) => ({
          name: str(l.name),
          dir: str(l.dir).replace(/\/$/, ""),
          color: str(l.color) || "#8c6d4f",
          icon: str(l.icon) || "flag",
          order: num(l.order) ?? 10 - i,
        }))
    : [];

  return {
    root,
    title: str(manifest["title"]) || "三国",
    description: str(manifest["description"]),
    guide: str(manifest["guide"]) || "导览.md",
    guideBody,
    scene: str(manifest["scene"]) || stories[0]?.rel || "",
    files,
    layers: layerDefs,
    stories,
    routes,
    places,
    look,
  };
}

/** 默认落点：跟导出包同一个习惯，放在 `工作区/方舆包/` 下 */
export const DEFAULT_PRESET_DEST = "工作区/方舆包/三国.fangyu";

function normalizeDest(dest: string): string {
  const clean = dest.trim().replace(/^\/+|\/+$/g, "");
  if (!clean) throw new Error("填一个导入目录");
  return clean.endsWith(".fangyu") ? clean : clean + ".fangyu";
}

async function ensureDir(app: App, folder: string): Promise<void> {
  if (!folder) return;
  let cur = "";
  for (const seg of folder.split("/").filter(Boolean)) {
    cur = cur ? `${cur}/${seg}` : seg;
    if (!(await app.vault.adapter.exists(cur))) await app.vault.adapter.mkdir(cur);
  }
}

/** 目标已存在就自动找下一个可用名：三国 2.fangyu / 三国 3.fangyu … */
export async function freePresetDest(app: App, base = DEFAULT_PRESET_DEST): Promise<string> {
  const b = normalizeDest(base);
  if (!(await app.vault.adapter.exists(b))) return b;
  const title = b.replace(/\.fangyu$/i, "");
  for (let i = 2; i < 100; i++) {
    const p = `${title} ${i}.fangyu`;
    if (!(await app.vault.adapter.exists(p))) return p;
  }
  return `${title} ${Date.now()}.fangyu`;
}

export interface InstalledPreset {
  dest: string;
  scenePath: string;
  title: string;
  files: number;
}

/**
 * 把内置包复制进库。这是用户点「导入」才发生的动作：
 *  - 所有 `p:` / `r:` 谱面引用里的 `__PACK__` 换成目标目录，引用才是真实路径；
 *  - 包内地点／路线显式加入当前图志，同名层收下新成员；
 *  - 导入后留在当前图志，不自动点亮演出。
 */
export async function installPreset(
  plugin: FangyuPlugin,
  catalog: PresetCatalog,
  destInput: string
): Promise<InstalledPreset> {
  const app = plugin.app;
  const dest = normalizeDest(destInput);
  if (await app.vault.adapter.exists(dest)) {
    throw new Error(`目标目录已存在：${dest}。换一个名字再导入。`);
  }
  await plugin.ensureAtlasForCurrentContext();
  const active = (await plugin.listAtlases()).find((a) => a.id === plugin.settings.activeAtlasId);
  if (!active) throw new Error("当前图志不可用，请先修复「方舆/图志.yaml」后再导入整合包。");
  if (active.image) {
    throw new Error("当前图志使用图片底图，不能安装真实地理素材包；请先切换到「地球壹号」或地理图志。");
  }
  await ensureDir(app, dest);

  const created: string[] = [];
  // 先把目录一次性建好，再并发写文件：vault.create 串行 55 篇要十几秒，
  // 浏览器里看起来像卡死；并发 8 路能把导入压到几秒内。
  const dirs = new Set<string>();
  for (const f of catalog.files) {
    const vpath = `${dest}/${f.rel}`;
    dirs.add(vpath.slice(0, vpath.lastIndexOf("/")));
  }
  for (const d of dirs) await ensureDir(app, d);
  const queue = catalog.files.slice();
  const worker = async () => {
    while (queue.length) {
      const f = queue.shift()!;
      const vpath = `${dest}/${f.rel}`;
      const text = f.text.split(PLACEHOLDER).join(dest);
      await app.vault.create(vpath, text);
      created.push(vpath);
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, Math.max(1, queue.length)) }, worker));

  // 等 metadataCache 把新笔记认完，再重建当前图志。
  const made = created
    .filter((p) => p.toLowerCase().endsWith(".md"))
    .map((p) => app.vault.getAbstractFileByPath(p))
    .filter((f): f is TFile => f instanceof TFile);
  for (let i = 0; i < 30; i++) {
    if (made.every((f) => !!app.metadataCache.getFileCache(f))) break;
    await new Promise((r) => window.setTimeout(r, 120));
  }
  await new Promise((r) => window.setTimeout(r, 260));
  await plugin.rebuildIndex();

  const placePaths = [...new Set(catalog.places.map((p) => `${dest}/${p.rel}`))];
  const routePaths = [...new Set(catalog.routes.map((r) => `${dest}/${r.rel}`))];
  for (const path of placePaths) await plugin.addAtlasMember("place", path);
  for (const path of routePaths) await plugin.addAtlasMember("route", path);

  if (catalog.layers.length) {
    const stamp = Date.now().toString(36);
    catalog.layers.forEach((d, i) => {
      const members = catalog.files
        .filter((f) => f.rel.startsWith(d.dir + "/") && f.rel.toLowerCase().endsWith(".md"))
        .map((f) => `${dest}/${f.rel}`);
      const exist = plugin.settings.layers.find((l) => l.name === d.name);
      if (exist) {
        exist.members = [...new Set([...(exist.members ?? []), ...members])];
        return;
      }
      const layer: DockLayer = {
        id: `L${stamp}${i}`,
        name: d.name,
        order: d.order,
        filter: {},
        style: { color: d.color },
        icon: d.icon,
        alpha: 1,
        hidden: false,
        locked: false,
        members,
      };
      // preset < 图层 < 点：只给新建图层套包内外观；用户已经改过的同名层保持原样。
      const lookLayer = catalog.look?.layers.find((x) => x.name === d.name);
      if (lookLayer?.style) layer.style = { ...layer.style, ...lookLayer.style };
      if (lookLayer?.icon) layer.icon = lookLayer.icon;
      if (lookLayer?.alpha !== undefined) layer.alpha = lookLayer.alpha;
      plugin.settings.layers.push(layer);
    });
  }

  plugin.settings.activeScene = "";
  await plugin.saveSettings();
  await plugin.rebuildIndex();
  plugin.refreshViews();
  return {
    dest,
    scenePath: `${dest}/${catalog.scene}`,
    title: catalog.title,
    files: created.filter((x) => x.toLowerCase().endsWith(".md")).length,
  };
}
