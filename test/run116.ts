// 第 116 组：标点笔记卡片三态（`预览:` / `预览层级:`）写回。
//
// 这组钉的是属性面板「预览」那三个按钮背后的写入契约：
//  - 单地点笔记写顶层，多地点笔记必须写进目标条目（写顶层会被条目自己的值盖住）；
//  - 「关」= 删字段，不留 `预览: ` 这种空值行；
//  - 单行管道写法没有槽位，要 blocked 回到界面，而不是猜一个位置塞进去。
import { patchListItemField, setTopField } from "../src/batch/patchNotes";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  →  " + detail : ""}`);
  }
}

const TOP = ["---", "类型: 地点", "坐标: 34.3, 108.2", "图层: 关隘", "---", "", "正文"].join("\n");

const MULTI = [
  "---",
  "类型: 地点",
  "地点:",
  "  - 名称: 洛阳",
  "    坐标: 34.62, 112.45",
  "    图层: 都邑",
  "  - 名称: 长安",
  "    坐标: 34.26, 108.94",
  "---",
  "",
  "正文",
].join("\n");

const PIPE = [
  "---",
  "类型: 地点",
  "地点:",
  "  - 洛阳 | 34.62, 112.45 | 190..260",
  "---",
].join("\n");

function main() {
  // ① 单地点：顶层新增 / 改写
  {
    const added = setTopField(TOP, ["预览", "preview"], "常显");
    ok(added.includes("预览: 常显"), "顶层新增预览字段");
    ok(added.indexOf("预览: 常显") > added.indexOf("图层: 关隘"), "新键追加在 frontmatter 末尾");
    const flipped = setTopField(added, ["预览", "preview"], "悬停");
    ok(flipped.includes("预览: 悬停") && !flipped.includes("预览: 常显"), "改值不产生第二行");
    ok(flipped.split("预览:").length === 2, "改值后仍只有一行预览");
  }

  // ② 单地点：关 = 删字段，不留空值行
  {
    const withPv = setTopField(TOP, ["预览", "preview"], "悬停");
    const off = setTopField(withPv, ["预览", "preview"], null);
    ok(!off.includes("预览"), "关掉时整行摘掉");
    ok(off.includes("坐标: 34.3, 108.2") && off.includes("正文"), "其余字段与正文原样");
  }

  // ③ 多地点：写进目标条目，不污染顶层与别的条目
  {
    const r = patchListItemField(MULTI, "地点", 1, "preview", "常显");
    ok(!r.blocked, "对象写法可写", r.blocked);
    const lines = r.raw.split("\n");
    const iLong = lines.findIndex((l) => l.includes("名称: 长安"));
    const iLuo = lines.findIndex((l) => l.includes("名称: 洛阳"));
    ok(iLong >= 0 && iLuo >= 0, "两条都还在");
    ok(iLong > iLuo, "长安（第 2 项）仍在洛阳之后");
    const block = lines.slice(iLong).join("\n");
    ok(block.includes("预览: 常显"), "预览写进第 2 项", block);
    const head = lines.slice(0, iLuo).join("\n");
    ok(!head.includes("预览"), "没有写到顶层");
    ok(!lines.slice(iLuo, iLong).join("\n").includes("预览"), "没有写到第 1 项");
  }

  // ④ 多地点：预览层级同理（国/省/市）
  {
    const r = patchListItemField(MULTI, "地点", 0, "previewTier", "市");
    ok(!r.blocked, "预览层级可写", r.blocked);
    ok(r.raw.includes("预览层级: 市"), "值落进第 1 项");
    ok(r.raw.split("预览层级:").length === 2, "只写一条");
  }

  // ⑤ 单行管道写法：没有槽位，必须 blocked 而不是硬塞
  {
    const r = patchListItemField(PIPE, "地点", 0, "preview", "常显");
    ok(!!r.blocked, "单行管道写法不给写");
    ok((r.blocked ?? "").includes("预览"), "提示里点名预览，用户知道改哪", r.blocked);
    ok(r.raw === PIPE, "被拒时原文一字不动");
  }

  // ⑥ 关（null）在多地点里也是删行
  {
    const withPv = patchListItemField(MULTI, "地点", 1, "preview", "常显").raw;
    const off = patchListItemField(withPv, "地点", 1, "preview", null);
    ok(!off.blocked && !off.raw.includes("预览"), "条目里的预览行被摘掉");
    ok(off.raw.includes("名称: 长安"), "条目本身还在");
  }

  console.log(`标点卡片三态写回：${pass} 项通过，${fail} 项失败`);
  if (fail) process.exit(1);
}

main();
