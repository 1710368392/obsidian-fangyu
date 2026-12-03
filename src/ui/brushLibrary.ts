/** 设置页 · 路线笔刷库管理。
 *
 *  属性面板「外观」是「用笔刷」的地方（挑、应用、从当前路线存一个新）；
 *  这一节是「管笔刷」的地方：改名、换分组、复制、删除、内置另存为、
 *  整套导入导出。改完立刻落盘并灌回注册表，地图与工作室同步刷新。
 */
import { Notice, TFile } from "obsidian";
import type { App } from "obsidian";
import {
  BUILTIN_ROUTE_BRUSHES,
  ROUTE_BRUSH_GROUPS,
  allRouteBrushes,
  customRouteBrushList,
  makeRouteBrush,
  sanitizeRouteBrushList,
  setCustomRouteBrushes,
  type RouteBrush,
} from "../index/routeBrushes";
import { drawRouteBrushPreview } from "./routeBrushPreview";
import type FangyuPlugin from "../main";
import { VIEW_TYPE_FANGYU_MAP } from "../map/mapView";

export interface BrushLibraryHost {
  app: App;
  plugin: FangyuPlugin;
  /** 整节重画（导入/删除这种结构性变化后调用） */
  rerender: () => void;
}

export function renderBrushLibrary(container: HTMLElement, host: BrushLibraryHost): void {
  const { plugin, app } = host;
  const st = plugin.settings;

  /** 落盘 + 灌注册表 + 刷地图与工作室 */
  const commit = async (msg: string) => {
    setCustomRouteBrushes(st.customRouteBrushes);
    await plugin.saveSettings();
    new Notice(msg);
    for (const leaf of app.workspace.getLeavesOfType(VIEW_TYPE_FANGYU_MAP)) {
      const v = leaf.view as any;
      v?.dock?.refreshToolBody("routes");
      v?.invalidate?.();
    }
  };

  const custom = customRouteBrushList();
  const tools = container.createDiv({ cls: "fy-set-brush-tools" });
  const dd = tools.createEl("select", { cls: "fy-set-brush-default" });
  dd.createEl("option", { text: "新建路线的默认笔刷：跟随语义风格", value: "" });
  for (const b of allRouteBrushes()) {
    const o = dd.createEl("option", { text: `${b.name}（${b.group}）`, value: b.id });
    o.selected = st.defaultRouteBrushId === b.id;
  }
  dd.onchange = async () => {
    st.defaultRouteBrushId = dd.value || undefined;
    if (!dd.value) delete st.defaultRouteBrushId;
    await commit(dd.value ? `默认笔刷：${routeBrushName(dd.value)}` : "新建路线回到按语义风格选笔刷");
    host.rerender();
  };

  const exp = tools.createEl("button", { cls: "fy-set-brush-btn", text: "导出自定义" });
  exp.onclick = async () => {
    if (!custom.length) {
      new Notice("还没有自定义笔刷可导出");
      return;
    }
    const json = JSON.stringify(custom, null, 2);
    try {
      await navigator.clipboard.writeText(json);
      new Notice(`已复制 ${custom.length} 个自定义笔刷到剪贴板`);
    } catch {
      const f = await app.vault.create("方舆笔刷库导出.json", json).catch((): TFile | null => null);
      if (!f) return new Notice("剪贴板不可用，且无法创建导出文件");
      await app.vault.modify(f, json);
      new Notice(`剪贴板不可用，已写到 ${f.path}`);
    }
  };
  const imp = tools.createEl("button", { cls: "fy-set-brush-btn", text: "从剪贴板导入" });
  imp.onclick = async () => {
    let text = "";
    try {
      text = await navigator.clipboard.readText();
    } catch {
      new Notice("读不到剪贴板；请在下方输入框直接粘贴 JSON");
      return;
    }
    const n = await importBrushJson(text, host, commit);
    if (n) host.rerender();
  };
  const paste = tools.createEl("input", {
    type: "text",
    cls: "fy-set-brush-paste",
    placeholder: "或把 JSON 粘到这里 →",
  });
  const pasteGo = tools.createEl("button", { cls: "fy-set-brush-btn", text: "导入这段" });
  pasteGo.onclick = async () => {
    const n = await importBrushJson(paste.value, host, commit);
    if (n) {
      paste.value = "";
      host.rerender();
    }
  };

  if (!custom.length) {
    container.createDiv({
      cls: "fy-set-brush-empty",
      text: `还没有自定义笔刷。内置 ${BUILTIN_ROUTE_BRUSHES.length} 个可在下面的库里「另存为」改；在属性面板「外观」里也能把当前路线直接存成笔刷。`,
    });
  }

  const grid = container.createDiv({ cls: "fy-set-brush-grid" });
  const paint = () => {
    grid.empty();
    for (const brush of allRouteBrushes()) grid.appendChild(brushCard(brush, { plugin, commit, repaint: paint }));
  };
  paint();
}

function routeBrushName(id: string): string {
  return allRouteBrushes().find((b) => b.id === id)?.name ?? id;
}

async function importBrushJson(
  text: string,
  host: BrushLibraryHost,
  commit: (msg: string) => Promise<void>
): Promise<number> {
  const raw = String(text ?? "").trim();
  if (!raw) {
    new Notice("没有内容可导入");
    return 0;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    new Notice("不是合法 JSON：" + (e instanceof Error ? e.message : String(e)));
    return 0;
  }
  const list = sanitizeRouteBrushList(Array.isArray(parsed) ? parsed : (parsed as any)?.brushes);
  if (!list.length) {
    new Notice("没有导入任何笔刷：需要 [{ id, name, spec }] 形状，缺 id/name/spec 的条目会被丢掉");
    return 0;
  }
  const st = host.plugin.settings;
  const byId = new Map((st.customRouteBrushes ?? []).map((b) => [b.id, b]));
  let replaced = 0;
  for (const b of list) {
    if (byId.has(b.id)) replaced++;
    byId.set(b.id, b);
  }
  st.customRouteBrushes = [...byId.values()];
  await commit(`导入 ${list.length} 个笔刷（其中覆盖同 id ${replaced} 个）· 坏字段已夹回安全范围`);
  return list.length;
}

function brushCard(
  brush: RouteBrush,
  ctx: { plugin: FangyuPlugin; commit: (msg: string) => Promise<void>; repaint: () => void }
): HTMLElement {
  const { plugin, commit } = ctx;
  const st = plugin.settings;
  const card = document.createElement("div");
  card.className = "fy-set-brush-card" + (brush.builtin ? " is-builtin" : "");
  const cv = card.createEl("canvas", { cls: "fy-set-brush-cv" });
  drawRouteBrushPreview(cv, brush, { color: brush.spec.color === "auto" ? "#8c6d4f" : brush.spec.color, width: 300, height: 74 });

  const head = card.createDiv({ cls: "fy-set-brush-head" });
  if (brush.builtin) {
    head.createSpan({ cls: "fy-set-brush-name", text: brush.name });
  } else {
    const input = head.createEl("input", { type: "text", cls: "fy-set-brush-name-input", value: brush.name });
    input.onchange = async () => {
      const v = input.value.trim();
      if (!v || v === brush.name) {
        input.value = brush.name;
        return;
      }
      brush.name = v;
      st.customRouteBrushes = (st.customRouteBrushes ?? []).map((x) => (x.id === brush.id ? { ...brush } : x));
      await commit(`笔刷改名：${v}`);
      ctx.repaint();
    };
  }
  const meta = card.createDiv({ cls: "fy-set-brush-meta" });
  meta.createSpan({
    cls: "fy-set-brush-tag",
    text: brush.builtin ? `内置 · ${brush.group}` : "自定义",
  });
  if (st.defaultRouteBrushId === brush.id) meta.createSpan({ cls: "fy-set-brush-tag is-default", text: "默认" });
  const usedBy = usedCount(plugin, brush.id);
  if (usedBy) meta.createSpan({ cls: "fy-set-brush-tag", text: `${usedBy} 条路线在用` });

  const row = card.createDiv({ cls: "fy-set-brush-row" });
  if (!brush.builtin) {
    const g = row.createEl("select", { cls: "fy-set-brush-group" });
    for (const name of ROUTE_BRUSH_GROUPS) {
      const o = g.createEl("option", { text: name, value: name });
      o.selected = brush.group === name;
    }
    if (!ROUTE_BRUSH_GROUPS.includes(brush.group as any)) {
      g.createEl("option", { text: brush.group, value: brush.group }).selected = true;
    }
    g.onchange = async () => {
      brush.group = g.value;
      st.customRouteBrushes = (st.customRouteBrushes ?? []).map((x) => (x.id === brush.id ? { ...brush } : x));
      await commit(`「${brush.name}」移到分组「${g.value}」`);
      ctx.repaint();
    };
  }
  const btn = (text: string, title: string, run: () => void) => {
    const b = row.createEl("button", { cls: "fy-set-brush-btn", text, title });
    b.onclick = run;
    return b;
  };
  if (brush.builtin) {
    btn("另存为", "复制成自定义笔刷，随便改；内置本体不动", () => {
      const copy = makeRouteBrush(`${brush.name} 改`, brush.spec);
      st.customRouteBrushes = [...(st.customRouteBrushes ?? []), copy];
      void (async () => {
        await commit(`已另存为「${copy.name}」`);
        ctx.repaint();
      })();
    });
  } else {
    btn("复制", "照这个笔刷再存一个", () => {
      const copy = makeRouteBrush(`${brush.name} 副本`, brush.spec);
      st.customRouteBrushes = [...(st.customRouteBrushes ?? []), copy];
      void (async () => {
        await commit(`已复制为「${copy.name}」`);
        ctx.repaint();
      })();
    });
    const del = btn("删除", "从笔刷库删掉（用它的路线会退回风格预设/图层色）", () => {
      if (del.dataset.armed) {
        st.customRouteBrushes = (st.customRouteBrushes ?? []).filter((x) => x.id !== brush.id);
        if (st.defaultRouteBrushId === brush.id) delete st.defaultRouteBrushId;
        void (async () => {
          await commit(`已删除笔刷「${brush.name}」`);
          ctx.repaint();
        })();
        return;
      }
      del.dataset.armed = "1";
      del.setText("再点一次确认");
      del.addClass("is-armed");
      window.setTimeout(() => {
        delete del.dataset.armed;
        del.setText("删除");
        del.removeClass("is-armed");
      }, 4000);
    });
  }
  return card;
}

/** 有多少条路线正在用这个笔刷——删之前至少让用户看见代价（只查内存索引，不落盘） */
function usedCount(plugin: FangyuPlugin, brushId: string): number {
  const leaves = plugin.app.workspace.getLeavesOfType(VIEW_TYPE_FANGYU_MAP);
  const routes = (leaves[0]?.view as any)?.plugin?.index?.routes;
  if (!Array.isArray(routes)) return 0;
  return routes.filter((r: any) => r.brushId === brushId).length;
}
