// 第 39 组：笔记写回事务（src/write/noteWrite.ts）——mapView 第二步抽出来的那一层。
//
// 为什么这组测试值得单独存在：写盘逻辑以前长在 mapView.ts 里，测试可达性为 0
// （02 §三 记着 mapView/showEditor 被测试引用数 = 0），所以「没变就不写」「同名不覆盖」
// 「坐标字段找不到就别写半截」这些规矩只能靠真机点出来的。搬进纯模块后一次钉死：
//  - 事务四条出口：文件不在 / 补丁放弃 / 算了但没变化 / 真落盘；
//  - before/after 就是撤销闭包的原料，取回来必须能原样写回去；
//  - 新建标点/演出笔记的 frontmatter 字段顺序与缺省不写空行（01 的字段契约）；
//  - 文件名清洗与撞名递增（两处历史上一个换 `_` 一个换 `-`，不合并）。
import { TFile } from "obsidian";
import { setFieldLine } from "../src/ai/extract";
import {
  createNote,
  ensureFolder,
  joinNotePath,
  patchNote,
  patchNoteLines,
  placeNoteLines,
  safeNoteName,
  showNoteLines,
  stripAllPlaceMarkers,
  stripOnePlace,
  uniqueNotePath,
  writeNoteRaw,
  yamlQuote,
} from "../src/write/noteWrite";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`);
  }
}

/** 内存假库：store 是磁盘，writes 记每个文件被写了几次（钉「没变就不写」全靠它） */
function fakeVault(initial: Record<string, string> = {}) {
  const store: Record<string, string> = { ...initial };
  const folders = new Set<string>();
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
      adapter: {
        exists: async (p: string) => folders.has(p) || p in store,
        mkdir: async (p: string) => {
          folders.add(p);
        },
      },
    },
  };
  return { app, store, writes, folders };
}

const NOTE = ["---", "类型: 地点", "坐标: 34.3, 108.2", "存在: 200..250", "分组: 关隘", "---", "", "正文一句"].join("\n");

async function main() {
  /* ── 事务的四条出口 ── */
  {
    const v = fakeVault({ "a.md": NOTE });
    const r = await patchNote(v.app, "missing.md", (raw) => raw + "x");
    ok(!r.ok && r.reason === "no-file" && !r.changed, "文件不在 → ok:false / no-file");
    ok(v.writes["missing.md"] === undefined, "文件不在 → 一次都没写盘");
  }
  {
    const v = fakeVault({ "a.md": NOTE });
    const r = await patchNote(v.app, "a.md", () => null);
    ok(r.ok && !r.changed && r.reason === "patch-null", "补丁放弃 → ok:true / patch-null（与「没变化」区分开）");
    ok(v.writes["a.md"] === undefined, "补丁放弃 → 不写盘");
  }
  {
    const v = fakeVault({ "a.md": NOTE });
    const r = await patchNote(v.app, "a.md", (raw) => raw);
    ok(r.ok && !r.changed && r.reason === "no-change", "算出来一模一样 → no-change");
    ok(v.writes["a.md"] === undefined, "no-change 不落盘（统一前每拖一次都要写一遍、重建一轮索引）");
    ok(r.before === NOTE && r.after === NOTE, "no-change 时 before/after 都是原文");
  }
  {
    const v = fakeVault({ "a.md": NOTE });
    const r = await patchNote(v.app, "a.md", (raw) => raw.replace("分组: 关隘", "分组: 郡县"));
    ok(r.ok && r.changed && r.reason === undefined, "真改动 → changed:true");
    ok(v.store["a.md"] === r.after && r.before === NOTE, "落盘内容 == outcome.after，before 保留原文");
    // 撤销闭包的原料：writeNoteRaw(before) 必须能原样复原
    await writeNoteRaw(v.app, "a.md", r.before);
    ok(v.store["a.md"] === NOTE, "before 写回即撤销（undo 闭包成立）");
  }

  /* ── writeNoteRaw / createNote ── */
  {
    const v = fakeVault({ "a.md": NOTE });
    ok((await writeNoteRaw(v.app, "a.md", "X")) === true, "writeNoteRaw 存在则 true");
    ok((await writeNoteRaw(v.app, "nope.md", "X")) === false, "writeNoteRaw 缺文件 false");
    ok(v.store["a.md"] === "X", "writeNoteRaw 整文件替换");
  }
  {
    const v = fakeVault({ "dup.md": "旧内容" });
    ok((await createNote(v.app, "dup.md", "新内容")) === false, "createNote 同名不返回 true");
    ok(v.store["dup.md"] === "旧内容", "createNote 绝不覆盖已有笔记（覆盖=用户丢内容）");
    ok((await createNote(v.app, "new.md", "新内容")) === true, "createNote 新路径 true");
    ok(v.store["new.md"] === "新内容", "createNote 写入内容");
  }

  /* ── patchNoteLines：行级补丁（样式块 / 路线块那一族） ── */
  {
    const v = fakeVault({ "a.md": NOTE });
    const r = await patchNoteLines(v.app, "a.md", (lines) => lines.map((l) => (l === "分组: 关隘" ? "分组: 渡口" : l)));
    ok(r.changed && v.store["a.md"].includes("分组: 渡口"), "patchNoteLines 行数组进出");
    const r2 = await patchNoteLines(v.app, "a.md", () => null);
    ok(!r2.changed && r2.reason === "patch-null", "patchNoteLines 返回 null = 无需改动");
  }

  /* ── 文件名清洗：两处历史不同，参数化而不是合并 ── */
  {
    ok(safeNoteName('洛阳:城南/*?') === "洛阳_城南___", "地点档：冒号斜杠星号问号全换 _");
    ok(safeNoteName("  官渡  ", { sub: "-", trim: true }) === "官渡", "演出档：先换后裁两端空白");
    ok(safeNoteName("a".repeat(90), { max: 60 }).length === 60, "地点档：60 字截断");
    ok(safeNoteName("", { fallback: "未命名地点" }) === "未命名地点", "空名回落");
    ok(safeNoteName('  ', { sub: "-", trim: true, fallback: "" }) === "", "演出档：空名回落到空串，由调用方弹提示");
    ok(safeNoteName("a/b", { max: 2 }) === "a_", "截断在替换之后（不会把 / 漏进文件名）");
  }

  /* ── 路径拼接与撞名递增 ── */
  {
    ok(joinNotePath("地图场景", "x.md") === "地图场景/x.md", "带目录");
    ok(joinNotePath("", "x.md") === "x.md", "根目录不留前导斜杠");
    ok(joinNotePath("/图志/", "x.md") === "图志/x.md", "首尾斜杠规范化");
  }
  {
    const v = fakeVault({ "地图场景/新点.md": "1", "地图场景/新点 2.md": "2" });
    const p = await uniqueNotePath((x) => v.app.vault.adapter.exists(x), "地图场景", "新点");
    ok(p === "地图场景/新点 3.md", "撞名递增到第一个空位", p);
    const sync = await uniqueNotePath((x) => !!v.app.vault.getAbstractFileByPath(x), "", "新点");
    ok(sync === "新点.md", "同步 exists 判定也能用（复制演出走的就是这条）");
  }

  /* ── ensureFolder ── */
  {
    const v = fakeVault();
    await ensureFolder(v.app, "图志/新");
    ok(v.folders.has("图志/新"), "ensureFolder 建目录");
    await ensureFolder(v.app, "图志/新");
    ok(v.folders.size === 1, "已存在就跳过 mkdir（不抛）");
    await ensureFolder(v.app, "");
    ok(v.folders.size === 1, "空目录名不动作");
  }

  /* ── yamlQuote ── */
  {
    ok(yamlQuote("官渡之战") === '"官渡之战"', "普通值只加引号");
    ok(yamlQuote('a"b') === '"a\\"b"', "双引号被逃");
    ok(yamlQuote("a\\b") === '"a\\\\b"', "反斜杠被逃");
  }

  /* ── 新建标点笔记：字段契约（只写标记，不写正文、不写预览） ── */
  {
    const t = placeNoteLines({ layer: "关隘", coord: "34.30000, 108.20000" }).join("\n");
    ok(t.startsWith("---\n类型: 地点\n坐标: 34.30000, 108.20000\n图层: 关隘\n权重: 2\n---"), "真实地理：类型/坐标/图层/权重 顺序", JSON.stringify(t.slice(0, 70)));
    ok(t.includes("权重: 2"), "新建标点带默认权重（过注记门槛 ≥2）");
    ok(!t.includes("位置:") && !t.includes("世界:"), "真实地理不写世界系字段");
    ok(!t.includes("层级:") && !t.includes("存在:") && !t.includes("图标:"), "缺省键整行不出现（不写空值）");
    ok(!t.includes("预览:") && !t.includes("预览层级:"), "不再写预览字段");
    ok(t.endsWith("---") && !t.endsWith("\n\n"), "正文归用户：只有 frontmatter");
  }
  {
    const t = placeNoteLines({ layer: "郡县", coord: "12.5%, 40.0%", world: "三国图" }).join("\n");
    ok(t.includes("世界: 三国图") && t.includes("位置: 12.5%, 40.0%"), "自定义世界：世界 + 百分比位置");
    ok(!t.includes("坐标:"), "世界系下不写经纬度");
  }
  {
    const t = placeNoteLines({
      layer: "渡口",
      coord: "1, 2",
      hierarchy: "冀州/清河",
      exists: "约200..250",
      icon: "ferry",
    }).join("\n");
    ok(t.includes("层级: 冀州/清河") && t.includes("存在: 约200..250") && t.includes("图标: ferry"), "可选键按给到的写");
  }

  /* ── 删除标点：只摘插件字段，正文与文件不动 ── */
  {
    const raw = [
      "---",
      "类型: 地点",
      "坐标: 34.3, 108.2",
      "图层: 关隘",
      "层级: 中国/河南",
      "存在: 184..280",
      "图标: castle",
      "权重: 2",
      "预览: 悬停",
      "预览层级: 省",
      "标签:",
      "  - 三国",
      "---",
      "",
      "正文第一行",
      "",
      "正文第二行",
    ].join("\n");
    const out = stripOnePlace(raw, { key: "坐标", field: "coord", index: -1 })!;
    ok(out != null, "顶层坐标可摘");
    ok(!out.includes("坐标:") && !out.includes("图层:") && !out.includes("层级:"), "坐标与共享标记摘掉");
    ok(!out.includes("存在:") && !out.includes("图标:") && !out.includes("权重:"), "时间/图标/权重摘掉");
    ok(!out.includes("预览:"), "不再保留预览字段");
    ok(!out.includes("类型: 地点"), "类型: 地点 摘掉");
    ok(out.includes("标签:\n  - 三国"), "用户标签保留");
    ok(out.includes("正文第一行") && out.includes("正文第二行"), "正文原样保留");
  }
  {
    const raw = [
      "---",
      "图层: 文化场馆",
      "地点:",
      "  - 敦煌莫高窟 | 40.0420, 94.8090 | 300.. | 中国/甘肃",
      "  - 云冈石窟 | 40.1090, 113.1220 | 400.. | 中国/山西",
      "  - 龙门石窟 | 34.5550, 112.4700",
      "标签:",
      "  - 石窟",
      "---",
      "",
      "正文",
    ].join("\n");
    const out = stripOnePlace(raw, { key: "地点", field: "list", index: 1 })!;
    ok(out.includes("敦煌莫高窟") && !out.includes("云冈石窟") && out.includes("龙门石窟"), "只摘对应那一项", out);
    ok(out.includes("图层: 文化场馆"), "还有别的点时保留共享标记（图层）");
    const last = stripOnePlace(raw, { key: "地点", field: "list", index: 2 })!;
    ok(last.includes("敦煌莫高窟") && last.includes("云冈石窟") && !last.includes("龙门石窟"), "摘最后一项不影响前两项");
    ok(!stripOnePlace(raw, { key: "地点", field: "list", index: 9 }), "越界返回 null（不写盘）");
  }
  {
    const raw = ["---", "类型: 地点", "地点:", "  - 甲 | 1, 2", "---", "正文"].join("\n");
    const out = stripAllPlaceMarkers(raw)!;
    ok(!out.includes("地点:") && !out.includes("  - 甲") && !out.includes("类型:"), "整篇剥标记：列表块与类型一起摘");
    ok(!out.startsWith("---"), "摘空后不留一对空 frontmatter", JSON.stringify(out));
    ok(out.includes("正文"), "整篇剥标记：正文保留");
  }
  {
    const raw = ["---", "类型: 故事", "名称: X", "---", ""].join("\n");
    const out = stripAllPlaceMarkers(raw)!;
    ok(out.includes("类型: 故事") && out.includes("名称: X"), "故事笔记的类型不被误摘");
    ok(stripOnePlace("没有 frontmatter", { key: "坐标", field: "coord", index: -1 }) === null, "无 frontmatter 返回 null");
  }

  /* ── 新建演出笔记 ── */
  {
    const t = showNoteLines({ name: '三国·图志"叙事"', folder: "图志", existed: "184–280" }).join("\n");
    ok(t.includes("类型: 故事"), "类型: 故事");
    ok(t.includes('名称: "三国·图志\\"叙事\\""'), "名称走 yamlQuote", t.split("\n")[2]);
    ok(t.includes("范围: \"图志\"") && t.includes("存在: 184–280") && t.includes("时基: 1秒=6年"), "范围/存在/时基 齐");
    const order = ["类型:", "名称:", "范围:", "存在:", "时基:"].map((k) => t.indexOf(k));
    ok(order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1])), "字段顺序即契约", JSON.stringify(order));
    ok(!showNoteLines({ name: "x", folder: "", existed: "1" }).includes("范围:"), "无目录时不写 范围:");
  }

  /* ── 与 ai/extract 串起来：演出台拖区间的真实那条路径 ── */
  {
    const v = fakeVault({ "a.md": NOTE });
    const KEYS = ["存在", "存续", "existed", "period", "年代"];
    const first = await patchNote(v.app, "a.md", (raw) => setFieldLine(raw, KEYS, "190..260"));
    ok(first.changed && v.store["a.md"].includes("存在: 190..260"), "改存在区间落到笔记里（setFieldLine × patchNote）");
    const again = await patchNote(v.app, "a.md", (raw) => setFieldLine(raw, KEYS, "190..260"));
    ok(!again.changed && v.writes["a.md"] === 1, "同一区间再拖一次 → 幂等，只落盘一次", String(v.writes["a.md"]));
    ok(v.store["a.md"].includes("坐标:") && v.store["a.md"].includes("分组: 关隘"), "只动目标字段，其余原样");
  }

  console.log(`笔记写回事务：${pass} 项通过，${fail} 项失败`);
  if (fail) process.exit(1);
}

void main();
