// 第 40 组：属性面板的「什么时候才写盘」契约（第二步 B 的验收）。
//
// propsPanel 的 8 处写回改走 write/noteWrite.ts 之后，事务本身由 run39 钉着；
// 这一组钉的是**面板这一层的决策**：哪些情况必须静默不写、哪些必须落盘一次、
// 撤销栈什么时候进、索引什么时候重建。这些以前只能靠真机点出来。
import { TFile } from "obsidian";
import { PropsPanel } from "../src/ui/propsPanel";
import { writePlaceAppearance } from "../src/write/placeAppearance";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`);
  }
}

const BOOK = [
  "---",
  "类型: 路线册",
  "路线:",
  "  - id: r1",
  "    名称: 官渡之战",
  "    停靠:",
  "      - 许都",
  "      - 官渡",
  "---",
  "",
  "# 路线册",
  "",
].join("\n");

const ROUTE_NOTE = ["---", "类型: 路线", "名称: 旧路线", "存在: 199..200", "---", ""].join("\n");
const PLACE_NOTE = ["---", "类型: 地点", "坐标: 34.3, 108.2", "图标: city", "---", ""].join("\n");

function makePanel(initial: Record<string, string> = {}) {
  const store: Record<string, string> = { ...initial };
  const writes: Record<string, number> = {};
  const app: any = {
    vault: {
      getAbstractFileByPath: (p: string) => (p in store ? Object.assign(new TFile(), { path: p }) : null),
      read: async (f: any) => store[f.path],
      modify: async (f: any, text: string) => {
        store[f.path] = text;
        writes[f.path] = (writes[f.path] || 0) + 1;
      },
      create: async (p: string, text: string) => {
        store[p] = text;
        writes[p] = (writes[p] || 0) + 1;
        return Object.assign(new TFile(), { path: p });
      },
      adapter: { exists: async (p: string) => p in store, mkdir: async () => undefined },
    },
  };
  const calls = { push: [] as string[], rebuild: 0, refresh: 0, status: 0, invalidate: 0 };
  const raw: any = {
    app,
    plugin: {
      rebuildIndex: async () => {
        calls.rebuild++;
      },
      index: { routes: [], places: [], scope: null },
      settings: {},
    },
    pushOp: (label: string) => {
      calls.push.push(label);
    },
    writeRaw: async () => undefined,
    panel: { renderLayers: () => { calls.refresh++; } },
    dock: { refreshToolBody: () => { calls.refresh++; } },
    refreshTracks: () => { calls.refresh++; },
    updateStatus: () => { calls.status++; },
    invalidate: () => { calls.invalidate++; },
    focusRouteByPath: () => { calls.refresh++; },
    // 身份字段现在统一走视图里的唯一写入口：这里按同一流程模拟「有没有写盘 / 重建」
    writePlaceField: async (p: any, op: any) => {
      if (op.kind !== "icon") return true;
      const r = await writePlaceAppearance(app as any, p.path, { kind: "icon", icon: op.icon });
      if (r.reason === "no-file") return false;
      if (r.changed) calls.push.push("改图标");
      await raw.plugin.rebuildIndex();
      raw.panel.renderLayers();
      raw.dock.refreshToolBody();
      raw.updateStatus();
      raw.invalidate();
      return true;
    },
  };
  // 没列进来的宿主方法一律当空操作：这组测的是「写不写盘」，不是宿主细节
  const host = new Proxy(raw, {
    get: (t, k) => (k in t ? t[k] : () => undefined),
  });
  return { app, store, writes, calls, panel: new PropsPanel(host) };
}

async function main() {
  /* ── editRouteNote：布尔契约 ── */
  {
    const m = makePanel();
    const r = await m.panel.editRouteNote("没有这篇.md", (raw) => raw + "x");
    ok(r === false, "文件不在 → false");
    ok(m.calls.rebuild === 0 && m.calls.refresh === 0, "文件不在 → 不重建索引、不刷新视图");
  }
  {
    const m = makePanel({ "r.md": ROUTE_NOTE });
    const r = await m.panel.editRouteNote("r.md", () => null, "改路线");
    ok(r === false, "补丁放弃（格式不支持）→ false");
    ok(m.writes["r.md"] === undefined && m.calls.push.length === 0, "格式不支持 → 不落盘也不进撤销栈");
  }
  {
    const m = makePanel({ "r.md": ROUTE_NOTE });
    const r = await m.panel.editRouteNote("r.md", (raw) => raw, "改路线");
    ok(r === false && m.writes["r.md"] === undefined, "算出来没变化 → false 且不写盘");
  }
  {
    const m = makePanel({ "r.md": ROUTE_NOTE });
    const r = await m.panel.editRouteNote("r.md", (raw) => raw.replace("存在: 199..200", "存在: 199..201"), "路线 · 调整年代");
    ok(r === true, "真改动 → true");
    ok(m.writes["r.md"] === 1 && m.store["r.md"].includes("199..201"), "落盘一次且内容正确");
    ok(m.calls.push.length === 1 && m.calls.push[0] === "路线 · 调整年代", "给了 label 才进撤销栈");
    ok(m.calls.rebuild === 1 && m.calls.refresh === 4 && m.calls.invalidate === 1, "写后才重建索引 + 刷四处视图（图层/属性/工作室/轨道）");
  }
  {
    const m = makePanel({ "r.md": ROUTE_NOTE });
    await m.panel.editRouteNote("r.md", (raw) => raw.replace("199..200", "199..202"));
    ok(m.writes["r.md"] === 1, "不写 label 也照样落盘");
    ok(m.calls.push.length === 0, "没给 label → 不进撤销栈（写盘与可撤销是两件事）");
  }

  /* ── patchRouteNote：静默 no-op 契约 ── */
  {
    const m = makePanel({ "r.md": ROUTE_NOTE });
    await m.panel.patchRouteNote("r.md", (raw) => raw);
    ok(m.writes["r.md"] === undefined && m.calls.rebuild === 0, "没变化 → 整条链静默（不写不重建不刷新）");
    await m.panel.patchRouteNote("r.md", (raw) => raw.replace("旧路线", "新名字"), "改名");
    ok(m.store["r.md"].includes("新名字") && m.calls.push.length === 1, "有变化 → 写盘 + 一条撤销");
  }

  /* ── batchEditBook：路线册级批量写（一次写盘 = 一条 Ctrl+Z） ── */
  {
    const m = makePanel({ "b.md": BOOK });
    const route: any = { bookPath: "b.md", id: "r1", name: "官渡之战", path: "b.md" };
    const res = await (m.panel as any).batchEditBook(route, "改名", (items: any[], idx: number) => {
      items[idx]["名称"] = "官渡·改";
      return "r1";
    });
    ok(res === "b.md#r1", "返回 path#选中id（供收尾把选中态挪过去）", String(res));
    ok(m.writes["b.md"] === 1 && m.store["b.md"].includes("官渡·改"), "整册一次写盘，改动在里面");
    ok(m.calls.push.length === 1, "一次批量 = 一条撤销");
  }
  {
    const m = makePanel({ "b.md": BOOK });
    const route: any = { bookPath: "b.md", id: "r1", name: "官渡之战", path: "b.md" };
    const res = await (m.panel as any).batchEditBook(route, "放弃", () => false);
    ok(res === null && m.writes["b.md"] === undefined, "fn 返回 false → 放弃，一个字都不写");
    ok(m.calls.push.length === 0, "放弃时不进撤销栈");
  }
  {
    const m = makePanel({ "b.md": BOOK });
    const ghost: any = { bookPath: "b.md", id: "不存在的id", name: "x", path: "b.md" };
    const res = await (m.panel as any).batchEditBook(ghost, "改名", (items: any[], idx: number) => {
      items[idx]["名称"] = "不该发生";
      return "x";
    });
    ok(res === null && m.writes["b.md"] === undefined, "册里找不到这条路线 → 不写盘");
  }
  {
    const m = makePanel();
    const legacy: any = { bookPath: null, id: "r1", name: "旧路线", path: "旧路线.md" };
    const res = await (m.panel as any).batchEditBook(legacy, "改名", () => undefined);
    ok(res === null, "旧「一条一篇」的路线（无 bookPath）→ null 并提示");
  }

  /* ── deleteBookRoute / setPlaceIcon ── */
  {
    const m = makePanel({ "b.md": BOOK });
    const route: any = { bookPath: "b.md", id: "r1", name: "官渡之战", path: "b.md" };
    const r = await m.panel.deleteBookRoute(route);
    ok(r === true && m.calls.push[0] === "删除路线 官渡之战", "删路线：落盘 + 一条撤销");
    ok(!m.store["b.md"].includes("官渡之战"), "删完的内容确实没了");
    ok((await m.panel.deleteBookRoute({ bookPath: null } as any)) === false, "无 bookPath → false");
  }
  {
    const m = makePanel({ "p.md": PLACE_NOTE });
    await m.panel.setPlaceIcon({ path: "p.md" } as any, "city");
    ok(m.writes["p.md"] === undefined, "图标没变 → 不写盘");
    ok(m.calls.rebuild === 1, "但照旧重建索引刷新（历史行为，钉住别在重构里改掉）");
    await m.panel.setPlaceIcon({ path: "p.md" } as any, "ferry");
    ok(m.store["p.md"].includes("图标: ferry") && m.writes["p.md"] === 1, "换图标 → 写一次");
    await m.panel.setPlaceIcon({ path: "p.md" } as any, "");
    ok(!m.store["p.md"].includes("图标:"), "清空图标是把字段删掉而不是写空值");
    const before = m.calls.rebuild;
    await m.panel.setPlaceIcon({ path: "没有这篇.md" } as any, "city");
    ok(m.calls.rebuild === before, "文件不在 → 直接返回，不重建");
  }

  /* ── 图标写回：只认顶层；样式块旧写法同事务摘掉；列表项里的缩进同名键不碰 ── */
  {
    const note = [
      "---",
      "类型: 地点",
      "坐标: 34.1, 108.9",
      "样式:",
      '  颜色: "#aa0000"',
      "  图标: city",
      "地点:",
      "  - 名称: 甲",
      "    坐标: 34.2, 108.8",
      "    图标: school",
      "---",
      "",
    ].join("\n");
    const m = makePanel({ "x.md": note });
    const r = await writePlaceAppearance(m.app, "x.md", { kind: "icon", icon: "ferry" });
    ok(r.changed, "样式块只有旧图标时也能改到顶层 → changed");
    const out = m.store["x.md"];
    ok(/^图标: ferry$/m.test(out), "新图标写在顶层 `图标:`", out);
    ok(!/^\s+图标: city$/m.test(out), "样式块里的旧图标已摘掉");
    ok(/^\s+图标: school$/m.test(out), "列表项里的缩进同名键原样保留");
    ok(out.includes('  颜色: "#aa0000"'), "样式块其它子键未受影响");
  }

  console.log(`属性面板写回契约：${pass} 项通过，${fail} 项失败`);
  if (fail) process.exit(1);
}

void main();
