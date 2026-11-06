// 第 48 组：v1 数据结构骨架——版本识别、旧/新格式只读、迁移注册表。
//
// 只验证纯函数与固定样本，不碰真实库：
//  ① 旧格式 frontmatter `轨道:` 仍能读出与现在一致的结构；
//  ② 新格式 `方舆/演出/*.json` 能被解析，留位字段只保形；
//  ③ 特性开关默认关闭，关闭时完全走旧格式；
//  ④ 迁移按版本号顺序跑，失败中止并保留原文。
import { readFileSync } from "node:fs";
import path from "node:path";
import { isSchemaV1Enabled, readShow } from "../src/core/schema/adapter";
import { legacySnapshotFromFrontmatter, readLegacyShow } from "../src/core/schema/legacy";
import { runMigrations, type MigrationStep } from "../src/core/schema/migrate";
import { SHOW_DATA_DIR, showFileRelPath } from "../src/core/schema/types";
import { parseShowIndexV1, parseShowV1 } from "../src/core/schema/v1";
import { CURRENT_SCHEMA_VERSION, LEGACY_SCHEMA_VERSION, detectSchemaVersion } from "../src/core/schema/version";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`);
  }
}

function throws(fn: () => unknown): boolean {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}

const root = process.cwd();
const fixture = (name: string): any =>
  JSON.parse(readFileSync(path.join(root, "test/fixtures/schema-v1", name), "utf8"));

const legacyRaw = fixture("legacy-show.json");
const v1Raw = fixture("show-v1.json");
const indexRaw = fixture("index-v1.json");

// ① 版本识别
{
  ok(CURRENT_SCHEMA_VERSION === 1, "当前版本常量 = 1", String(CURRENT_SCHEMA_VERSION));
  ok(LEGACY_SCHEMA_VERSION === 0, "旧格式版本常量 = 0", String(LEGACY_SCHEMA_VERSION));
  ok(detectSchemaVersion(v1Raw) === 1, "v1 对象识别为 1");
  ok(detectSchemaVersion(legacyRaw.frontmatter) === 0, "带 轨道 的 frontmatter 识别为 0");
  ok(detectSchemaVersion([["p:a"]]) === 0, "二维轨道数组识别为 0");
  ok(throws(() => detectSchemaVersion({ foo: 1 })), "既无版本也无轨道 → 抛错");
  ok(throws(() => detectSchemaVersion({ schemaVersion: 9 })), "未知版本 → 抛错");
}

// ② 旧格式读取
{
  const show = readLegacyShow(legacyRaw);
  ok(show.sourceFormat === "legacy", "来源 = legacy");
  ok(show.schemaVersion === 0, "旧格式兼容版本标签 = 0", String(show.schemaVersion));
  ok(show.lanes.length === 3, "三条轨（含末尾空轨）", String(show.lanes.length));
  ok(show.lanes[0].clips.map((c) => c.key).join(",") === "p:地点/长安#1,t:t1", "第一条轨素材保持顺序");
  ok(show.lanes[1].clips[0].key === "r:路线/丝路", "第二条轨是路线");
  ok(show.lanes[2].clips.length === 0, "空轨被保留");
  ok(show.timebase?.secondsPerYear === 2, "时基 = 1秒=2年");
  ok(show.range?.start === -138 && show.range?.end === -126, "存在区间解析", JSON.stringify(show.range));
  ok(show.order === 0, "旧格式也能带外部顺序");
}

// ③ 特性开关默认关闭；关闭时即使给了 v1 也完全不读
{
  ok(isSchemaV1Enabled(undefined) === false, "开关默认关闭");
  const show = readShow({
    ...legacyRaw,
    enableSchemaV1: false,
    v1Show: v1Raw,
    v1Index: indexRaw,
  });
  ok(show.sourceFormat === "legacy", "开关关闭：忽略 v1，读旧格式");
  ok(show.lanes.length === 3, "开关关闭：轨道数量与旧格式一致");
}

// ④ 新格式读取
{
  const show = readShow({
    ...legacyRaw,
    enableSchemaV1: true,
    v1Show: v1Raw,
    v1Index: indexRaw,
  });
  ok(show.sourceFormat === "v1", "开关打开：来源 = v1");
  ok(show.schemaVersion === 1, "v1 版本 = 1");
  ok(show.id === "show-silk", "id 从演出数据来");
  ok(show.order === 0, "顺序从 index.json 来", String(show.order));
  ok(show.lanes.length === 2, "v1 两条轨", String(show.lanes.length));
  ok(show.lanes[0].clips.length === 2, "第一条轨两个片段");
  ok(show.lanes[0].nested?.length === 1, "嵌套轨留位字段被保留");
  ok(show.lanes[0].clips[1].range?.end === -120, "片段自己的区间留位被保留");
  ok(show.lanes[0].clips[1].keyframes?.[0].at === 0.5, "片段级关键帧留位被保留");
  ok(show.faces.length === 1 && show.faces[0].key === "f:疆域/秦", "面的留位被保留");
  ok(show.routeBranches.length === 1 && show.routeBranches[0].fromStopIndex === 1, "分支留位被保留");
  ok(show.ai?.narrative?.enabled === false, "AI 接口占位被保留，默认关闭");
  ok(show.extensions?.experimental != null, "未知实验字段原样保留");
  ok(throws(() => parseShowV1({ ...v1Raw, schemaVersion: 2 })), "v1 版本不匹配 → 抛错");
  ok(throws(() => parseShowV1({ ...v1Raw, lanes: [{ id: "l", clips: [{ id: "c", key: "badkey" }] }] })), "坏素材 key → 抛错");
  ok(throws(() => parseShowIndexV1({ ...indexRaw, showOrder: ["a", "a"] })), "重复演出 id → 抛错");
}

// ⑤ 迁移注册表：0→1 真实转换
{
  const snapshot = legacySnapshotFromFrontmatter(legacyRaw);
  const res = runMigrations(snapshot, 0, 1);
  ok(res.ok, "0→1 迁移成功");
  if (res.ok) {
    const v1 = res.value as any;
    ok(res.applied.length === 1 && res.applied[0] === "legacy-snapshot→show-v1", "执行了 0→1 步骤", res.applied.join(","));
    ok(v1.schemaVersion === 1 && v1.kind === "fangyu.show", "产物是 v1 演出");
    ok(v1.lanes.length === 3 && v1.lanes[2].clips.length === 0, "空轨迁移后仍保留");
    ok(v1.lanes[0].clips[1].key === "t:t1", "素材 key 原样保留");
    ok(v1.timebase?.secondsPerYear === 2, "时基原样保留");
  }
}

// ⑥ 顺序执行 + 空实现也能跑
{
  const steps: MigrationStep[] = [
    { from: 0, to: 1, name: "s01", migrate: (x) => ({ ...(x as object), a: 1 }) },
    { from: 1, to: 2, name: "s12-empty", migrate: (x) => x },
    { from: 2, to: 3, name: "s23", migrate: (x) => ({ ...(x as object), b: 2 }) },
  ];
  const res = runMigrations({ seed: true }, 0, 3, steps);
  ok(res.ok, "三段迁移跑通");
  if (res.ok) {
    ok(res.applied.join(",") === "s01,s12-empty,s23", "严格按版本号顺序执行", res.applied.join(","));
    const v = res.value as any;
    ok(v.a === 1 && v.b === 2, "每一步的产物都传给下一步");
  }
}

// ⑦ 失败中止并保留原文
{
  const original = { seed: true, nested: { x: 1 } };
  const steps: MigrationStep[] = [
    { from: 0, to: 1, name: "s01", migrate: (x) => ({ ...(x as object), ok: 1 }) },
    {
      from: 1,
      to: 2,
      name: "s12-boom",
      migrate: (x) => {
        (x as any).mutated = true;
        throw new Error("boom");
      },
    },
  ];
  const res = runMigrations(original, 0, 2, steps);
  ok(!res.ok, "失败步骤让整次迁移失败");
  if (!res.ok) {
    ok(res.applied.join(",") === "s01", "失败前只执行了已成功的步骤", res.applied.join(","));
    ok(res.original === original, "返回的是调用方原文对象");
    ok(JSON.stringify(original) === JSON.stringify({ seed: true, nested: { x: 1 } }), "原文没有被半成品污染");
  }

  const missing = runMigrations({ seed: true }, 1, 3, [{ from: 2, to: 3, name: "s23", migrate: (x) => x }]);
  ok(!missing.ok, "缺步骤 → 中止");
  if (!missing.ok) ok(missing.error.includes("缺少 1→2"), "错误说明缺哪一步", missing.error);
}

// ⑧ 数据目录路径与工具函数
{
  ok(SHOW_DATA_DIR === "方舆/演出", "数据目录常量");
  ok(showFileRelPath("show-silk") === "方舆/演出/show-silk.json", "普通 id 文件路径");
  ok(showFileRelPath("show/silk").includes("%2F"), "含斜杠 id 被编码进文件名");
}

console.log(`v1 数据结构骨架：${pass} 项通过，${fail} 项失败`);
if (fail) process.exit(1);
