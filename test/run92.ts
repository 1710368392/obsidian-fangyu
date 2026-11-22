// 第 92 组：批量写入留底与恢复（第 7 项）。
//
//  ① createNoteBackup 只备份读得到的文件，缺文件进 skipped；
//  ② listNoteBackups 能按 manifest 找回；
//  ③ restore 能按 manifest 覆盖，恢复前会再留一份；
//  ④ 备份文件缺失时计 failed，不静默当成功。
import {
  createNoteBackup,
  listNoteBackups,
  restoreNoteBackup,
  NOTE_BACKUP_DIR,
} from "../src/store/noteBackup";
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

function fakeApp(files: Map<string, string>): App {
  const ad = {
    async read(p: string) {
      if (!files.has(p)) throw new Error("missing: " + p);
      return files.get(p)!;
    },
    async write(p: string, t: string) {
      files.set(p, t);
    },
    async mkdir() {},
    async stat(p: string) {
      return files.has(p) ? { mtime: 1000, size: files.get(p)!.length } : null;
    },
    async list(dir: string) {
      const prefix = dir + "/";
      const folders = new Set<string>();
      const out: string[] = [];
      for (const key of files.keys()) {
        if (!key.startsWith(prefix)) continue;
        const rest = key.slice(prefix.length);
        const slash = rest.indexOf("/");
        if (slash >= 0) folders.add(prefix + rest.slice(0, slash));
        else out.push(key);
      }
      return { files: out, folders: [...folders] };
    },
    async exists(p: string) {
      return files.has(p);
    },
  };
  return { vault: { adapter: ad } } as unknown as App;
}

const A = "工作区/甲.md";
const B = "工作区/乙.md";
const C = "工作区/不存在.md";

{
  const files = new Map<string, string>([
    [A, "甲原文\n"],
    [B, "乙原文\n"],
  ]);
  const app = fakeApp(files);

  const manifest = await createNoteBackup(app, [A, B, C, A], "批量表 · 点");
  ok(manifest !== null, "留底成功");
  ok(manifest!.files.length === 2, "两篇可读文件进备份");
  ok(manifest!.skipped.length === 1 && manifest!.skipped[0] === C, "缺文件进 skipped");
  ok(manifest!.label === "批量表 · 点", "标签保留");

  const list = await listNoteBackups(app);
  ok(list.length === 1, "能列出一份备份");
  ok(list[0].manifest.files.length === 2, "manifest 可读");
  ok(
    [...files.keys()].some((k) => k.startsWith(`${NOTE_BACKUP_DIR}/`) && k.endsWith("/manifest.json")),
    "manifest 落在隐藏目录"
  );

  const entry = list[0];
  files.set(A, "甲被改过\n");
  files.set(B, "乙原文\n");
  const r = await restoreNoteBackup(app, entry);
  ok(r.ok, "恢复无失败", r.message);
  ok(r.written === 1, "只覆盖内容不同的文件");
  ok(r.skipped === 1, "内容相同的文件跳过");
  ok(files.get(A) === "甲原文\n", "甲恢复成备份内容");
  ok(files.get(B) === "乙原文\n", "乙保持原样");

  const after = await listNoteBackups(app);
  ok(after.length === 2, "恢复前又留了一份底");
  ok(after.some((x) => x.manifest.label === "恢复前留底"), "恢复前备份有明确标签");
}

{
  const files = new Map<string, string>([[A, "原文\n"]]);
  const app = fakeApp(files);
  const manifest = await createNoteBackup(app, [A], "测试");
  const list = await listNoteBackups(app);
  const entry = list[0];
  files.delete(`${entry.dir}/files/${manifest!.files[0].file}`);
  const r = await restoreNoteBackup(app, entry);
  ok(!r.ok && r.failed === 1, "备份文件缺失时计失败");
  ok(files.get(A) === "原文\n", "失败时不改原文件");
}

{
  const files = new Map<string, string>();
  const app = fakeApp(files);
  const none = await createNoteBackup(app, [C], "空");
  ok(none === null, "一篇都读不到时返回 null");
  ok((await listNoteBackups(app)).length === 0, "没有可用备份");
}

console.log(`第 92 组：批量写入留底与恢复（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
