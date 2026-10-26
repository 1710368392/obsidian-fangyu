/** 旧「一条路线一篇笔记」→ 场景路线册的整理工具。
 *
 *  原则：旧笔记不删、不改正文；只标记 `路线已并入: <路线册>`，索引据此跳过。
 *  路线册条目沿用旧笔记路径作为稳定 id，尽量少动设置里的顺序/显隐键。
 */

import { App, Notice, TFile } from "obsidian";
import type FangyuPlugin from "../main";
import { setFieldLine } from "../ai/extract";
import { STOP_KEYS } from "./routeStops";
import {
  emptyRouteBook,
  isRouteBookFrontmatter,
  readRouteBook,
  writeRouteBook,
} from "./routeBook";

export interface LegacyRouteCandidate {
  path: string;
  name: string;
  folder: string;
}

export interface RouteBookMigrationResult {
  migrated: number;
  skipped: number;
  books: number;
}

export function getLegacyRouteCandidates(plugin: FangyuPlugin): LegacyRouteCandidate[] {
  return plugin.index.routes
    .filter((r) => !!r.legacyPath && !r.bookPath)
    .map((r) => ({
      path: r.path,
      name: r.name,
      folder: r.path.split("/").slice(0, -1).join("/"),
    }))
    .sort((a, b) => a.folder.localeCompare(b.folder) || a.name.localeCompare(b.name));
}

function pick(fm: Record<string, any>, keys: string[]): any {
  for (const k of keys) {
    const v = fm[k];
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return undefined;
}

function bookItemFromNote(
  fm: Record<string, any>,
  name: string,
  oldPath: string
): Record<string, any> | null {
  const stopKey = STOP_KEYS.find((k) => Array.isArray(fm[k]));
  if (!stopKey || !fm[stopKey].length) return null;
  const item: Record<string, any> = {
    id: oldPath,
    名称: name,
    停靠: fm[stopKey],
    来源: oldPath,
  };
  const copy = (target: string, keys: string[]) => {
    const v = pick(fm, keys);
    if (v !== undefined) item[target] = v;
  };
  copy("笔刷", ["笔刷", "brush"]);
  copy("风格", ["风格", "style"]);
  copy("挂靠", ["挂靠", "分组", "group", "图层", "layer"]);
  copy("存在", ["存在", "存续", "existed", "period", "年代"]);
  copy("路线颜色", ["路线颜色", "颜色", "color"]);
  copy("线型", ["线型", "dash"]);
  copy("线型图案", ["线型图案", "dashPattern"]);
  copy("箭头", ["箭头", "arrow"]);
  copy("箭头形状", ["箭头形状", "arrowShape"]);
  copy("箭头间距", ["箭头间距", "arrowSpacing"]);
  copy("线宽", ["线宽", "width"]);
  copy("流动", ["流动", "flow"]);
  copy("流动方式", ["流动方式", "flowMode"]);
  copy("纹理", ["纹理", "texture"]);
  copy("锥度", ["锥度", "taper"]);
  copy("透明度", ["透明度", "opacity"]);
  copy("衬底", ["衬底", "casing"]);
  copy("发光", ["发光", "glow"]);
  copy("标签", ["标签", "label"]);
  copy("站点标记", ["站点标记", "stopMarks"]);
  copy("线段样式", ["线段样式", "segStyles"]);
  copy("交战", ["交战", "engagement"]);
  return item;
}

async function findBookInFolder(app: App, folder: string): Promise<string | null> {
  const hit = app.vault.getMarkdownFiles().find((f) => {
    const dir = f.path.split("/").slice(0, -1).join("/");
    if (dir !== folder) return false;
    return isRouteBookFrontmatter(app.metadataCache.getFileCache(f)?.frontmatter);
  });
  return hit?.path ?? null;
}

async function uniqueBookPath(app: App, folder: string): Promise<string> {
  let path = folder ? `${folder}/路线册.md` : "路线册.md";
  let i = 2;
  while (await app.vault.adapter.exists(path)) path = folder ? `${folder}/路线册 ${i++}.md` : `路线册 ${i++}.md`;
  return path;
}

function remapSettingsMap(
  map: Record<string, any> | undefined,
  pathMap: Record<string, string>
): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(map ?? {})) {
    out[pathMap[k] ?? k] = v;
  }
  return out;
}

function cloneMap(map: Record<string, any> | undefined): Record<string, any> {
  return JSON.parse(JSON.stringify(map ?? {}));
}

export async function migrateLegacyRoutes(
  plugin: FangyuPlugin,
  candidates?: LegacyRouteCandidate[]
): Promise<RouteBookMigrationResult> {
  const app = plugin.app;
  const list = candidates ?? getLegacyRouteCandidates(plugin);
  if (!list.length) {
    new Notice("没有需要整理的旧路线笔记");
    return { migrated: 0, skipped: 0, books: 0 };
  }

  const byFolder = new Map<string, LegacyRouteCandidate[]>();
  for (const c of list) {
    if (!byFolder.has(c.folder)) byFolder.set(c.folder, []);
    byFolder.get(c.folder)!.push(c);
  }

  type Change = { path: string; before: string | null; after: string };
  const changes: Change[] = [];
  const pathMap: Record<string, string> = {};
  let migrated = 0;
  let skipped = 0;
  let booksTouched = 0;

  for (const [folder, items] of byFolder) {
    let bookPath = await findBookInFolder(app, folder);
    let bookCreated = false;
    if (!bookPath) {
      bookPath = await uniqueBookPath(app, folder);
      bookCreated = true;
    }
    let beforeContent = "";
    let doc;
    if (bookCreated) {
      if (folder && !(await app.vault.adapter.exists(folder))) await app.vault.adapter.mkdir(folder);
      const empty = emptyRouteBook();
      await app.vault.create(bookPath, empty);
      beforeContent = empty;
      doc = readRouteBook(empty);
    } else {
      const f = app.vault.getAbstractFileByPath(bookPath);
      if (!(f instanceof TFile)) {
        skipped += items.length;
        continue;
      }
      beforeContent = await app.vault.read(f);
      doc = readRouteBook(beforeContent);
    }
    if (!doc) {
      skipped += items.length;
      if (bookCreated) await app.vault.delete(app.vault.getAbstractFileByPath(bookPath) as TFile);
      continue;
    }

    let added = 0;
    for (const c of items) {
      const f = app.vault.getAbstractFileByPath(c.path);
      if (!(f instanceof TFile)) {
        skipped++;
        continue;
      }
      const fm = app.metadataCache.getFileCache(f)?.frontmatter as Record<string, any> | undefined;
      if (!fm) {
        skipped++;
        continue;
      }
      const item = bookItemFromNote(fm, c.name, c.path);
      if (!item) {
        skipped++;
        continue;
      }
      if (doc.routes.some((r) => String(r?.id ?? "") === c.path)) {
        skipped++;
        continue;
      }
      doc.routes.push(item);
      const raw = await app.vault.read(f);
      const after = setFieldLine(raw, ["路线已并入", "并入路线册", "routeMerged"], bookPath);
      if (after !== raw) changes.push({ path: c.path, before: raw, after });
      pathMap[c.path] = `${bookPath}#${c.path}`;
      migrated++;
      added++;
    }

    if (added) {
      const afterContent = writeRouteBook(doc);
      if (afterContent) changes.push({ path: bookPath, before: bookCreated ? null : beforeContent, after: afterContent });
      booksTouched++;
    } else if (bookCreated) {
      // 没加进任何路线，别留一个空册
      const f = app.vault.getAbstractFileByPath(bookPath);
      if (f instanceof TFile) await app.vault.delete(f);
    }
  }

  if (!changes.length) {
    new Notice(`没有可整理的路线${skipped ? `（跳过 ${skipped} 条）` : ""}`);
    return { migrated: 0, skipped, books: 0 };
  }

  const settings = plugin.settings;
  const beforeSettings = {
    routeOrder: cloneMap(settings.routeOrder),
    rowHidden: cloneMap(settings.rowHidden),
    stackOrder: cloneMap(settings.stackOrder),
  };
  const afterSettings = {
    routeOrder: remapSettingsMap(beforeSettings.routeOrder, pathMap),
    rowHidden: remapSettingsMap(beforeSettings.rowHidden, pathMap),
    stackOrder: remapSettingsMap(beforeSettings.stackOrder, pathMap),
  };

  const writeChange = async (ch: Change, content: string) => {
    const f = app.vault.getAbstractFileByPath(ch.path);
    if (content == null) return;
    if (f instanceof TFile) await app.vault.modify(f, content);
    else await app.vault.create(ch.path, content);
  };
  const applyUndo = async () => {
    for (const ch of changes) {
      if (ch.before == null) {
        const f = app.vault.getAbstractFileByPath(ch.path);
        if (f instanceof TFile) await app.vault.delete(f);
      } else {
        await writeChange(ch, ch.before);
      }
    }
    settings.routeOrder = cloneMap(beforeSettings.routeOrder);
    settings.rowHidden = cloneMap(beforeSettings.rowHidden);
    settings.stackOrder = cloneMap(beforeSettings.stackOrder);
    await plugin.saveSettings();
    await plugin.rebuildIndex();
  };
  const applyRedo = async () => {
    for (const ch of changes) await writeChange(ch, ch.after);
    settings.routeOrder = cloneMap(afterSettings.routeOrder);
    settings.rowHidden = cloneMap(afterSettings.rowHidden);
    settings.stackOrder = cloneMap(afterSettings.stackOrder);
    await plugin.saveSettings();
    await plugin.rebuildIndex();
  };

  await applyRedo();

  // 选中的旧路径改成新 id；路线工作室/轨道会跟着重建
  for (const leaf of app.workspace.getLeavesOfType("fangyu-map-view")) {
    const v = leaf.view as any;
    if (v?.selectedRoutePath && pathMap[v.selectedRoutePath]) {
      v.selectedRoutePath = pathMap[v.selectedRoutePath];
    }
    if (v?.segSel?.path && pathMap[v.segSel.path]) {
      v.segSel = { ...v.segSel, path: pathMap[v.segSel.path] };
    }
    v?.panel?.renderLayers?.();
    v?.dock?.refreshToolBody?.("props");
    v?.dock?.refreshToolBody?.("routes");
    v?.refreshTracks?.();
    v?.invalidate?.();
  }

  plugin.history.pushGeneric({
    kind: "generic",
    label: `整理 ${migrated} 条路线到路线册`,
    at: Date.now(),
    undo: applyUndo,
    redo: applyRedo,
  });

  new Notice(`已整理 ${migrated} 条路线到 ${booksTouched} 篇路线册${skipped ? `，跳过 ${skipped} 条` : ""}`);
  return { migrated, skipped, books: booksTouched };
}
