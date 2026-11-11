// 第 70 组：图数据写前守卫（2026-11-11 拍板 B）。
//
//  ① 指纹 / 头部拆装 / 外部改动判定；
//  ② 按点位逐条合并：用户手改保留、插件改动生效、缺失点不静默重建；
//  ③ 备份轮换：同类同日只留最后一份、总数上限、冲突留底不轮换；
//  ④ 完整写流程（可注入 I/O）：冲突留底 → 合并 → 保头写回 → 操作日志；
//  ⑤ 文件不存在 / 解析失败时一个字都不写。
import {
  hashText,
  snapshotOf,
  hasExternalChange,
  splitHeader,
  mergeEarthDoc,
  backupKindOf,
  planBackupPrune,
  prepareEarthWrite,
  type EarthDoc,
  type EarthIO,
  type EarthFile,
  type EarthBackupEntry,
} from "../src/store/earthGuard";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

const parse = (text: string): EarthDoc => JSON.parse(text) as EarthDoc;
const stringify = (doc: EarthDoc): string => JSON.stringify(doc, null, 2) + "\n";
const HEADER = "# 方舆 · 地球图数据\n# 位置：方舆/earth.yaml\n";
const dataPath = "方舆/earth.yaml";
const backupDir = ".fangyu-data/备份";

class FakeIO implements EarthIO {
  files = new Map<string, EarthFile>();
  logs: string[] = [];
  backups: EarthBackupEntry[] = [];
  clock = new Date("2026-11-11T14:00:00+08:00");
  async read(p: string): Promise<EarthFile | null> {
    const f = this.files.get(p);
    return f ? { text: f.text, mtime: f.mtime } : null;
  }
  async write(p: string, text: string): Promise<void> {
    this.files.set(p, { text, mtime: this.clock.getTime() });
  }
  async list(_dir: string): Promise<EarthBackupEntry[]> {
    void _dir;
    return this.backups.slice();
  }
  async appendLog(_p: string, line: string): Promise<void> {
    void _p;
    this.logs.push(line);
  }
  now(): Date {
    return this.clock;
  }
}

function baseDoc(): EarthDoc {
  return {
    format: "fangyu-map/1",
    note: "删库即删图",
    points: [
      { id: "p_changan", at: [113.46, 34.27], span: [190, 196], group: "都邑" },
      { id: "p_yecheng", at: [115.49, 35.9], span: [129, 158] },
    ],
    groups: [{ id: "L_town", name: "都邑" }],
  };
}

{
  ok(hashText("abc") === hashText("abc"), "指纹稳定");
  ok(hashText("abc") !== hashText("abd"), "内容改动能检出");
  ok(hashText("") === hashText(""), "空串稳定");

  const h = splitHeader(HEADER + "format: fangyu-map/1\n");
  ok(h.header === HEADER, "头部注释完整拆出");
  ok(h.body === "format: fangyu-map/1\n", "正文不含注释行");
  ok(splitHeader("format: 1\n").header === "", "无头时返回空头");

  const f: EarthFile = { text: "a", mtime: 100 };
  const s = snapshotOf(f);
  ok(!hasExternalChange(s, { text: "a", mtime: 100 }), "完全一致不算外部改动");
  ok(hasExternalChange(s, { text: "b", mtime: 100 }), "内容变了算外部改动");
  ok(hasExternalChange(s, { text: "a", mtime: 101 }), "mtime 变了算外部改动");
}

{
  const cur = baseDoc();
  cur.points[0].span = [190, 200];
  cur.points.push({ id: "p_new", at: [1, 2] });
  const untouched = JSON.stringify(cur);
  const { doc, issues } = mergeEarthDoc(cur, { p_changan: { at: [113.5, 34.3] } });
  ok(issues.length === 0, "正常合并不报 issue");
  ok(JSON.stringify(doc.points[0].span) === "[190,200]", "用户手改的年代保留");
  ok(JSON.stringify(doc.points[0].at) === "[113.5,34.3]", "插件改的坐标生效");
  ok(doc.points.some((p) => p.id === "p_new"), "用户新增的点保留");
  ok(JSON.stringify(doc.groups) === JSON.stringify([{ id: "L_town", name: "都邑" }]), "其它顶层字段保留");
  ok(JSON.stringify(cur) === untouched, "入参未被修改（纯函数）");
}

{
  const { doc, issues } = mergeEarthDoc(baseDoc(), { p_gone: { at: [1, 2] } });
  ok(issues.length === 1 && issues[0].includes("不静默重建"), "目标点被删时报错");
  ok(!doc.points.some((p) => p.id === "p_gone"), "没有凭空造点");

  const hijack = mergeEarthDoc(baseDoc(), { p_changan: { id: "hacked" } });
  ok(hijack.doc.points[0].id === "p_changan", "id 不允许覆盖");
  ok(hijack.issues.length === 1, "覆盖 id 会报 issue");
}

{
  ok(backupKindOf(".fangyu-data/备份/earth-conflict-2026-11-11-140000.yaml") === "earth-conflict", "冲突快照分类");
  ok(backupKindOf(".fangyu-data/备份/earth-verified-2026-11-02.yaml") === "earth-verified", "校验快照分类");
  ok(backupKindOf(".fangyu-data/备份/earth-2026-11-02.yaml") === "earth", "常规快照分类");
  ok(backupKindOf(".fangyu-data/备份/readme.md") === "other", "其它文件分类");

  const sameDay: EarthBackupEntry[] = [
    { path: `${backupDir}/earth-2026-11-02.yaml`, mtime: 1 },
    { path: `${backupDir}/earth-2026-11-02-copy.yaml`, mtime: 2 },
  ];
  const p2 = planBackupPrune(sameDay, 10);
  ok(p2.length === 1 && p2[0].includes("earth-2026-11-02.yaml"), "同类同日只留最后一份", JSON.stringify(p2));

  const many: EarthBackupEntry[] = [];
  for (let d = 1; d <= 12; d++) {
    many.push({ path: `${backupDir}/earth-2026-11-${String(d).padStart(2, "0")}.yaml`, mtime: d });
  }
  many.push({ path: `${backupDir}/earth-verified-2026-11-05.yaml`, mtime: 100 });
  many.push({ path: `${backupDir}/earth-conflict-2026-11-05-120000.yaml`, mtime: 101 });
  const prune = planBackupPrune(many, 10);
  ok(prune.length === 3, "13 份常规备份 → 只留 10 份", String(prune.length));
  ok(!prune.some((p) => p.includes("earth-verified")), "校验快照进保留位");
  ok(!prune.some((p) => p.includes("earth-conflict")), "冲突留底永不进待删清单");
}

{
  const io = new FakeIO();
  const original = HEADER + stringify(baseDoc());
  io.files.set(dataPath, { text: original, mtime: 1000 });
  const before = snapshotOf({ text: original, mtime: 1000 });
  const edited = baseDoc();
  edited.points[0].span = [190, 200];
  const editedText = HEADER + stringify(edited);
  io.files.set(dataPath, { text: editedText, mtime: 2000 });

  const res = await prepareEarthWrite({
    dataPath,
    backupDir,
    before,
    changes: { p_changan: { at: [113.5, 34.3] } },
    parse,
    stringify,
    io,
  });
  ok(res.wrote, "冲突场景仍完成写入");
  ok(res.conflict, "识别为外部改动");
  ok(res.snapshotPath !== null && res.snapshotPath.includes("earth-conflict-"), "生成冲突快照路径");
  const snap = res.snapshotPath ? io.files.get(res.snapshotPath) : null;
  ok(snap?.text === editedText, "留底是用户改后的原件，未被解析重写");
  const written = io.files.get(dataPath);
  ok(written?.text.startsWith(HEADER) === true, "写回后头部注释仍在");
  const after = parse(splitHeader(written!.text).body);
  ok(JSON.stringify(after.points[0].span) === "[190,200]", "用户改的年代保住了");
  ok(JSON.stringify(after.points[0].at) === "[113.5,34.3]", "插件改的坐标写进去了");
  ok(io.logs.length === 1, "记了一条操作日志");
  ok(JSON.parse(io.logs[0]).conflict === true, "日志标了冲突");
  ok(res.notice.includes("留底") && !res.notice.includes(backupDir), "提示只说留底、不暴露后台路径");
}

{
  const io = new FakeIO();
  const original = HEADER + stringify(baseDoc());
  io.files.set(dataPath, { text: original, mtime: 1000 });
  const res = await prepareEarthWrite({
    dataPath,
    backupDir,
    before: snapshotOf({ text: original, mtime: 1000 }),
    changes: { p_yecheng: { weight: 3 } },
    parse,
    stringify,
    io,
  });
  ok(res.wrote && !res.conflict, "无外部改动时正常写、不判冲突");
  ok(res.snapshotPath === null, "无冲突不留快照");
  ok(io.logs.length === 1, "无冲突也记日志");
  const after = parse(splitHeader(io.files.get(dataPath)!.text).body);
  ok(String(after.points[1].weight) === "3", "改动生效");
}

{
  const io = new FakeIO();
  const res = await prepareEarthWrite({
    dataPath,
    backupDir,
    before: snapshotOf({ text: "", mtime: 0 }),
    changes: {},
    parse,
    stringify,
    io,
  });
  ok(!res.wrote, "文件不存在时不写");
  ok(io.files.size === 0, "没有凭空创建文件");
  ok(io.logs.length === 0, "不记日志");
}

{
  const io = new FakeIO();
  const bad = HEADER + "这不是 JSON {{{";
  io.files.set(dataPath, { text: bad, mtime: 1000 });
  const res = await prepareEarthWrite({
    dataPath,
    backupDir,
    before: snapshotOf({ text: bad, mtime: 1000 }),
    changes: {},
    parse,
    stringify,
    io,
  });
  ok(!res.wrote, "解析失败不写");
  ok(io.files.get(dataPath)?.text === bad, "原文件一个字没动");
  ok(res.issues.length === 1, "报出解析失败");
}

{
  const io = new FakeIO();
  const text = HEADER + stringify(baseDoc());
  io.files.set(dataPath, { text, mtime: 1000 });
  const res = await prepareEarthWrite({
    dataPath,
    backupDir,
    before: snapshotOf({ text, mtime: 1000 }),
    changes: { p_gone: { at: [1, 2] } },
    parse,
    stringify,
    io,
  });
  ok(res.wrote && res.issues.length === 1, "目标点缺失时仍完成并报 issue");
  ok(res.notice.includes("需确认"), "提示里带上需确认");
  const after = parse(splitHeader(io.files.get(dataPath)!.text).body);
  ok(!after.points.some((p) => p.id === "p_gone"), "没有静默重建点");
}

console.log(`第 70 组：图数据写前守卫（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
