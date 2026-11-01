// 第 38 组：地图包往返（导出 → 落盘 → 再解析），全程内存桩，不碰 GUI 也不碰真库。
//
// 盯的是 03 §S2 从没自动化验过的部分：
//  - 演出侧字段（文字 / 运镜 / 轨道 / 时基 / 画面 / 声场）逐键不变；
//  - `存在:` 的「约」在往返里不丢（fuzzy 标记要能重新解析出来）；
//  - `范围:` 被剥掉、`底图:` 改写成包内相对名并真的打进图片；
//  - 包外图片抄进 附件/、包外笔记链接剥成纯文字并记进 linkedOutside；
//  - manifest 带 author / license / rights（2026-11-01 出处与许可）。
import { parseInterval } from "../src/index/placeIndex";
import { exportPack, packFolderName } from "../src/pack/pack";
import { parseYaml } from "obsidian";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`);
  }
}

const SCENE_TEXT = [
  "---",
  "类型: 故事",
  "名称: 测试图志",
  "作者: 张三",
  "许可: CC BY-NC 4.0",
  "授权: 可改可转，注明出处",
  "存在: 约184..280",
  "范围: 图志",
  "世界: 示例世界",
  "底图: 图志/底图.png",
  "时基: 1秒=4年",
  "画面: 墨火",
  "声场: 火",
  "文字:",
  "  - id: t1",
  "    内容: 群雄逐鹿",
  "    起: 184",
  "    止: 200",
  "    锚点: 0.5, 0.86",
  "    字号: 2.2",
  "    入场: fade",
  "运镜:",
  "  - id: c1",
  "    起: 184",
  "    止: 200",
  "    起景: 36.9, 114.2, 5",
  "    止景: 30.5, 114.4, 6",
  "轨道:",
  "  - id: k1",
  "    素材: [t1]",
  "调度:",
  "  上场层: 都邑",
  "  聚焦: 中国",
  "---",
  "正文一句：包内图 ![[示意图.png]]，包外图 ![[外部照片.jpg]]，包外笔记 [[别册]]，包内笔记 [[官渡]]。",
].join("\n");

const PLACE_TEXT = ["---", "类型: 地点", "名称: 官渡", "坐标: 36.9, 114.2", "存在: 200..201", "分组: 战事", "---", "渡口的战事。"].join("\n");

function makeApp() {
  const texts: Record<string, string> = {
    "图志/00-场景.md": SCENE_TEXT,
    "图志/官渡.md": PLACE_TEXT,
    "库根/别册.md": "---\n类型: 地点\n名称: 别册\n---\n不在范围内。",
  };
  const written: Record<string, string> = {};
  const binWritten: Record<string, unknown> = {};
  const extOf = (p: string) => p.split(".").pop()!.toLowerCase();
  const asFile = (p: string) => ({
    path: p,
    name: p.split("/").pop(),
    extension: extOf(p),
    stat: { mtime: 1000, size: (texts[p] ?? "").length },
  });
  const all = [...Object.keys(texts), "图志/底图.png", "图志/示意图.png", "库根/外部照片.jpg"];
  const app: any = {
    vault: {
      getName: () => "测试库",
      getFiles: () => all.map(asFile),
      getAbstractFileByPath: (p: string) => (all.includes(p) ? asFile(p) : null),
      read: async (f: any) => texts[f.path] ?? "",
      readBinary: async (f: any) => new TextEncoder().encode("BIN:" + f.path),
      adapter: {
        exists: async (p: string) =>
          p in written || p in binWritten || all.includes(p) || p.startsWith("图志"),
        mkdir: async (): Promise<void> => undefined,
        write: async (p: string, s: string) => {
          written[p] = s;
        },
        writeBinary: async (p: string, b: unknown) => {
          binWritten[p] = b;
        },
      },
    },
    metadataCache: {
      getFirstLinkpathDest: (target: string) => {
        const hit = all.find(
          (p) => p === target || p.split("/").pop() === target || p.split("/").pop()!.replace(/\.[^.]+$/, "") === target
        );
        return hit ? asFile(hit) : null;
      },
    },
  };
  return { app, written, binWritten, texts };
}

function fmOf(text: string): Record<string, any> {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  return m ? parseYaml(m[1]) ?? {} : {};
}

const h = makeApp();
const dir = "包/" + packFolderName("测试图志");
const r = await exportPack(h.app, {
  folder: "图志",
  scenePath: "图志/00-场景.md",
  title: "测试图志",
  version: "0.0.0",
  destRoot: "包",
  world: { id: "示例世界", image: "底图.png", source: "图志/底图.png" },
});

ok(r.dir === dir, `包目录名对得上：${r.dir}`);
const sceneOut = h.written[`${dir}/00-场景.md`];
ok(!!sceneOut, "场景笔记进了包", Object.keys(h.written).join(" | "));

// 1) manifest：出处与许可 + 结构
const mf = JSON.parse(h.written[`${dir}/manifest.json`]);
ok(mf.author === "张三", "manifest 带作者", String(mf.author));
ok(mf.license === "CC BY-NC 4.0", "manifest 带许可", String(mf.license));
ok(mf.rights === "可改可转，注明出处", "manifest 带授权说明", String(mf.rights));
ok(mf.scene === "00-场景.md", "manifest 主演出是包内相对路径", String(mf.scene));
ok(mf.scope === ".", "包内范围算自洽（scope=.）");
ok(mf.source === "测试库", "来源库名仅作记录");
ok(!mf.files.includes("manifest.json"), "manifest 不把自己列进 files");
ok(mf.files.includes("00-场景.md") && mf.files.includes("官渡.md"), "范围内笔记都进清单", mf.files.join(","));

// 2) 场景改写：范围剥掉、底图指向包内
const outFm = fmOf(sceneOut || "");
const srcFm = fmOf(SCENE_TEXT);
ok(outFm.范围 === undefined, "`范围:` 已从包里剥掉", String(outFm.范围));
ok(outFm.底图 === "底图.png", "`底图:` 改写成包内相对名", String(outFm.底图));
ok(!!h.binWritten[`${dir}/底图.png`], "底图图片真的打进包根", Object.keys(h.binWritten).join(" | "));

// 3) 演出侧字段逐键不变（这是「对方点亮就能播」的根据）
//    先证明源笔记自己解析得出来——否则「逐键一致」会因为两边都是空而白白通过
ok(Object.keys(srcFm).length >= 12, `源笔记解析出足够键数（实得 ${Object.keys(srcFm).length}）`);
ok(Array.isArray(srcFm.文字) && (srcFm.文字[0] || {}).内容 === "群雄逐鹿",
  "源笔记解析出嵌套「文字」列表", JSON.stringify(srcFm.文字));
ok(Array.isArray(srcFm.运镜) && (srcFm.运镜[0] || {}).id === "c1",
  "源笔记解析出「运镜」", JSON.stringify(srcFm.运镜));
ok(Array.isArray(srcFm.轨道) && (srcFm.轨道[0] || {}).id === "k1",
  "源笔记解析出「轨道」", JSON.stringify(srcFm.轨道));
ok(srcFm.调度 && srcFm.调度.聚焦 === "中国", "源笔记解析出「调度」", JSON.stringify(srcFm.调度));
for (const k of ["名称", "作者", "许可", "授权", "时基", "画面", "声场", "文字", "运镜", "轨道", "调度", "世界"]) {
  ok(JSON.stringify(outFm[k]) === JSON.stringify(srcFm[k]), `字段往返一致：${k}`,
    `${JSON.stringify(srcFm[k])} → ${JSON.stringify(outFm[k])}`);
}

// 4) 模糊年代在往返里不丢
ok(outFm.存在 === "约184..280", "`存在: 约…` 原文照带", String(outFm.存在));
{
  const iv = parseInterval(outFm.存在, true);
  ok(iv.start === 184 && iv.end === 280 && iv.fuzzyStart === true, "重新解析仍知起点不确定", JSON.stringify(iv));
}

// 5) 包外引用的处理
ok(!!h.binWritten[`${dir}/附件/外部照片.jpg`], "包外图片抄进 附件/", Object.keys(h.binWritten).join(" | "));
ok((sceneOut || "").includes("![[附件/外部照片.jpg]]") || (sceneOut || "").includes("![[附件/外部照片"),
  "包外图片嵌入被改写", (sceneOut || "").split("\n").find((l) => l.includes("外部照片")) || "—");
{
  const lo = Array.isArray(mf.linkedOutside) ? mf.linkedOutside : [];
  ok(lo.some((x: any) => x.target.includes("别册")), "包外笔记链接记进 linkedOutside", JSON.stringify(lo));
  ok(!(sceneOut || "").includes("[[别册]]"), "包外笔记链接已剥成纯文字");
  ok((sceneOut || "").includes("[[官渡]]"), "包内笔记链接原样保留");
}

console.log(`  地图包往返：${pass} 项通过，${fail} 项失败`);
if (fail > 0) process.exit(1);
