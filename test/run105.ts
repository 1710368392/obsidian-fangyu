// 第 105 组：新建标点来源文件树、最近文件与排序兼容。
import { readFileSync } from "node:fs";
import {
  NoteFileLike,
  RECENT_NOTE_LIMIT,
  SOURCE_TREE_INDENT_PX,
  buildNoteTree,
  flattenTree,
  matchingNotes,
  mergeRecentPaths,
  obsidianRecentPaths,
  fangyuRecentPaths,
  resolveRecentPaths,
  pruneRecentRecords,
  touchRecentRecord,
} from "../src/ui/sourceTree";

let pass = 0;
let fail = 0;
const ok = (condition: boolean, message: string, detail?: string) => {
  if (condition) pass++;
  else {
    fail++;
    console.log(`  ✗ ${message}${detail ? " → " + detail : ""}`);
  }
};

const file = (path: string, mtime = 0, ctime = 0): NoteFileLike => ({
  path,
  basename: path.split("/").pop()!.replace(/\.md$/, ""),
  stat: { mtime, ctime },
});

const files = [
  file("根说明.md", 5),
  file("甲/一.md", 30),
  file("甲/子/二.md", 20),
  file("乙/三.md", 10),
  file("乙/四.md", 40),
];

const tree = buildNoteTree(files, {
  "": { sortOrder: "custom", customOrder: ["乙", "根说明.md", "甲"] },
  "甲": { sortOrder: "custom", customOrder: ["子", "一.md"] },
});
ok(tree.children.map((n) => n.name).join(",") === "乙,根说明.md,甲", "根目录遵循 Flexplorer 自定义顺序");
const jia = tree.children.find((n) => n.name === "甲");
ok(jia?.kind === "folder" && jia.children.map((n) => n.name).join(",") === "子,一.md", "子目录遵循各自自定义顺序");
ok(flattenTree(tree).map((n) => n.path).join(",") === "乙/三.md,乙/四.md,根说明.md,甲/子/二.md,甲/一.md", "树展开顺序与渲染顺序一致", flattenTree(tree).map((n) => n.path).join(","));

const pinned = buildNoteTree(files, {
  "": { sortOrder: "custom", customOrder: ["甲", "乙"], },
  "甲": { isPinned: true },
});
ok(pinned.children[0]?.name === "甲", "Flexplorer 置顶文件夹优先于自定义顺序");

const many = Array.from({ length: 75 }, (_, i) => file(`目录/笔记 ${String(i).padStart(2, "0")}.md`));
ok(matchingNotes(many, "").length === 75, "空搜索不再截断为 40 条");
ok(matchingNotes(many, "笔记 74").length === 1, "搜索按完整路径匹配且无数量上限");
ok(matchingNotes(files, "甲/子").map((f) => f.path).join(",") === "甲/子/二.md", "目录片段可以搜索");

const obs = obsidianRecentPaths(files, ["乙/四.md", "甲/一.md", "乙/四.md"], ["根说明.md"]);
ok(obs[0] === "乙/四.md" && obs[1] === "甲/一.md" && obs[2] === "根说明.md", "Obsidian 最近优先使用最近文件插件与原生打开顺序");
ok(obs.length === files.length, "最近列表不足 20 条时用修改时间补齐");
const twenty = obsidianRecentPaths(many, [], []);
ok(twenty.length === RECENT_NOTE_LIMIT && RECENT_NOTE_LIMIT === 20, "最近文件固定限制 20 条");

const fy = fangyuRecentPaths([
  { path: "甲/一.md", at: 100 },
  { path: "不存在.md", at: 999 },
  { path: "乙/四.md", at: 200 },
  { path: "甲/一.md", at: 50 },
], files);
ok(fy.join(",") === "乙/四.md,甲/一.md", "方舆最近按时间降序、去重并清理失效路径");
const mixed = resolveRecentPaths("mixed", files, [{ path: "甲/一.md", at: 100 }], ["乙/四.md"], []);
ok(mixed[0] === "甲/一.md" && mixed[1] === "乙/四.md" && new Set(mixed).size === mixed.length, "混合模式交替合并两路最近记录");
ok(resolveRecentPaths("obsidian", files, [], ["乙/四.md"])[0] === "乙/四.md", "可切换为纯 Obsidian 最近");
ok(resolveRecentPaths("fangyu", files, [{ path: "甲/一.md", at: 1 }]).join(",") === "甲/一.md", "可切换为纯方舆最近");
ok(mergeRecentPaths(["a", "b"], ["b", "c"], 2).join(",") === "a,b", "混合合并遵守数量上限并去重");

const touched = touchRecentRecord([{ path: "甲/一.md", at: 1 }, { path: "乙/四.md", at: 2 }], "根说明.md", 3);
ok(touched.length === 3 && touched[0].path === "根说明.md", "记录方舆使用不会丢掉旧记录");
const pruned = pruneRecentRecords(touched, new Set(["根说明.md", "乙/四.md"]));
ok(pruned.length === 2 && pruned[0].path === "根说明.md", "清理失效笔记并保持时间顺序");
const settings = readFileSync("src/settings.ts", "utf8");
ok(SOURCE_TREE_INDENT_PX === 14, "文件树每级固定缩进 14px");
ok(settings.includes('newPlaceRecentMode: "mixed"'), "最近文件默认混合模式");

const flow = readFileSync("src/ui/newPlaceFlow.ts", "utf8");
const loader = readFileSync("src/ui/noteSourceData.ts", "utf8");
const styles = readFileSync("styles.css", "utf8");
ok(!flow.includes(".slice(0, 40)"), "来源面板不再存在 40 条硬上限");
ok(flow.includes('placeholder: "输入新标点名称"'), "新建笔记占位文案已更新");
ok(flow.includes("private expanded = new Set<string>()"), "顶层文件夹初始全部收起");
ok(flow.includes('folderRow("最近文件", 0') && flow.includes("this.renderRecentFolder(recent);"), "最近文件是文件树首个根文件夹");
ok(flow.indexOf("this.renderRecentFolder(recent);") < flow.indexOf("this.renderNodes(this.tree.children, 0)"), "最近文件排在其他顶层节点之前");
ok(flow.includes("this.renderFile(file, 1, true)") && flow.includes("depth * SOURCE_TREE_INDENT_PX"), "最近文件子项与所有树子项使用统一缩进");
ok(flow.includes('row.createSpan({ cls: "fy-nps-chevron" });'), "文件行保留箭头槽位，与文件夹图标文字对齐");
ok(flow.includes("private render(preserveScroll = true)") && flow.includes("const scrollTop = preserveScroll ? this.list.scrollTop : 0;") && flow.includes("this.list.scrollTop = scrollTop;"), "展开折叠重绘会恢复原滚动位置");
ok(flow.includes("this.render(false);"), "搜索切换时主动回到列表顶部");
ok(!flow.includes('text: "取消"'), "来源弹窗底部取消按钮已移除");
ok(loader.includes("flexplorer/data.json") && loader.includes("customOrder"), "文件树优先兼容 Flexplorer 自定义排序");
ok(loader.includes("recent-files-obsidian/data.json") && loader.includes("getLastOpenFiles"), "最近文件兼容 Obsidian 插件与原生 API");
ok(styles.includes(".fy-nps-folder") && !styles.includes(".fy-nps-recent"), "最近文件不再使用独立粘顶区块样式");

console.log(`第 105 组：来源文件树（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
