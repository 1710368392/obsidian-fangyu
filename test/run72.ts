// 第 72 组：图数据写侧 I/O 接线（P0-1 第二批）。
//
//  ① YAML 正文解析 / 序列化往返不丢字段；
//  ② 用真实 parse/stringify 走一遍 prepareEarthWrite：冲突留底、按点合并、保头写回；
//  ③ 备份目录点开头（后台不可见）、列表只认 .yaml、恢复会先留底当前文件。
import {
  EARTH_BACKUP_DIR,
  parseEarthBody,
  stringifyEarthDoc,
  readEarthSnapshot,
  listEarthBackups,
  restoreEarthBackup,
} from "../src/store/earthWriter";
import { EARTH_PATH } from "../src/store/earthStore";
import { prepareEarthWrite, snapshotOf, splitHeader, type EarthIO, type EarthFile, type EarthBackupEntry, type EarthDoc } from "../src/store/earthGuard";
import type { App } from "obsidian";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

const HEADER = "# 方舆 · 地球图数据\n# 备份由插件在后台保留\n";
const BACKUP = EARTH_BACKUP_DIR;

function baseDoc(): EarthDoc {
  return {
    format: "fangyu-map/1",
    points: [
      { id: "p1", note: "地图场景/三国/都邑/02-长安.md", at: [113.46241, 34.27334], span: [190, 196], group: "都邑" },
      { id: "p2", note: "地图场景/三国/都邑/03-邺城.md", at: [115.4922, 35.90821], span: [184, 280] },
    ] as unknown as EarthDoc["points"],
    groups: [],
    shows: [],
  };
}

class FakeIO implements EarthIO {
  files = new Map<string, EarthFile>();
  logs: string[] = [];
  backups: EarthBackupEntry[] = [];
  clock = new Date("2026-11-11T15:00:00+08:00");
  async read(p: string): Promise<EarthFile | null> {
    const f = this.files.get(p);
    return f ? { text: f.text, mtime: f.mtime } : null;
  }
  async write(p: string, text: string): Promise<void> {
    this.files.set(p, { text, mtime: this.clock.getTime() });
  }
  async list(_d: string): Promise<EarthBackupEntry[]> {
    void _d;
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

/** 最小 DataAdapter 假实现，用来测 list / restore 的 I/O 接线。 */
function fakeApp(files: Map<string, string>): App {
  const ad = {
    stat: async (p: string) => (files.has(p) ? { mtime: 1000 + (p.length % 7) } : null),
    read: async (p: string) => {
      if (!files.has(p)) throw new Error("missing: " + p);
      return files.get(p)!;
    },
    write: async (p: string, t: string) => {
      files.set(p, t);
    },
    list: async (dir: string) => ({
      files: [...files.keys()].filter((f) => f.startsWith(dir + "/")),
      folders: [],
    }),
  };
  return { vault: { adapter: ad } } as unknown as App;
}

{
  const text = HEADER + stringifyEarthDoc(baseDoc());
  const h = splitHeader(text);
  ok(h.header === HEADER, "头部两行完整拆出");
  const doc = parseEarthBody(text);
  ok(doc.points.length === 2, "解析出 2 个点");
  const again = parseEarthBody(stringifyEarthDoc(doc));
  ok(JSON.stringify(again.points) === JSON.stringify(doc.points), "序列化往返点位不变");
  ok(JSON.stringify((again.points[0] as unknown as { span: number[] }).span) === "[190,196]", "span 往返不丢");
  ok(EARTH_PATH === "方舆/earth.yaml" && EARTH_BACKUP_DIR.startsWith("."), "主文件可见 / 备份目录隐藏");
}

{
  const io = new FakeIO();
  const original = HEADER + stringifyEarthDoc(baseDoc());
  io.files.set(EARTH_PATH, { text: original, mtime: 1000 });
  const before = snapshotOf({ text: original, mtime: 1000 });
  const edited = baseDoc();
  (edited.points[0] as unknown as { span: number[] }).span = [190, 200];
  const editedText = HEADER + stringifyEarthDoc(edited);
  io.files.set(EARTH_PATH, { text: editedText, mtime: 2000 });

  const res = await prepareEarthWrite({
    dataPath: EARTH_PATH,
    backupDir: BACKUP,
    before,
    changes: { p1: { at: [113.5, 34.3] } },
    parse: parseEarthBody,
    stringify: stringifyEarthDoc,
    io,
  });
  ok(res.wrote && res.conflict, "真实 YAML 序列化下仍能识别冲突并写入");
  const written = io.files.get(EARTH_PATH)!.text;
  ok(written.startsWith(HEADER), "写回后头部注释仍在");
  const after = parseEarthBody(written);
  ok(JSON.stringify((after.points[0] as unknown as { span: number[] }).span) === "[190,200]", "用户手改年代保留");
  ok(JSON.stringify((after.points[0] as unknown as { at: number[] }).at) === "[113.5,34.3]", "插件改坐标生效");
  ok(JSON.stringify((after.points[1] as unknown as { span: number[] }).span) === "[184,280]", "其它点位不受影响");
  const snap = res.snapshotPath ? io.files.get(res.snapshotPath) : null;
  ok(snap?.text === editedText, "留底是用户改后的原件");
  ok(io.logs.length === 1, "记了一条操作日志");
}

{
  const files = new Map<string, string>();
  files.set(EARTH_PATH, "current-data");
  files.set(BACKUP + "/earth-2026-11-02.yaml", "backup-old");
  files.set(BACKUP + "/earth-verified-2026-11-02.yaml", "backup-verified");
  files.set(BACKUP + "/operations.jsonl", "{}");
  const app = fakeApp(files);

  const snap = await readEarthSnapshot(app);
  ok(snap !== null && snap.text === "current-data", "读快照拿到当前正文");

  const list = await listEarthBackups(app);
  ok(list.length === 2, "备份列表只认 .yaml，排除日志文件");
  ok(list.every((x) => x.name.endsWith(".yaml")), "列表项都是 yaml");

  const chosenPath = list[0].path;
  const chosenText = files.get(chosenPath)!;
  const r = await restoreEarthBackup(app, chosenPath);
  ok(r.ok, "恢复成功");
  ok(files.get(EARTH_PATH) === chosenText, "当前图数据已被选中备份覆盖");
  const kept = [...files.keys()].filter((k) => k.includes("earth-before-restore-"));
  ok(kept.length === 1 && files.get(kept[0]) === "current-data", "恢复前把当前文件原样留底");

  const missing = await restoreEarthBackup(app, BACKUP + "/不存在.yaml");
  ok(!missing.ok && files.get(EARTH_PATH) !== undefined, "备份不存在时不改动当前数据");
}

console.log(`第 72 组：图数据写侧 I/O 接线（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
