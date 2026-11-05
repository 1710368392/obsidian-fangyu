/** 迁移注册表骨架。
 *
 *  规则：
 *  - 只按版本号顺序执行；每一步只允许 `from → from + 1`，缺一步就中止。
 *  - 失败时立即停止，返回**调用方传进来的原文对象**，不返回半成品。
 *  - 本轮不写任何文件：`runMigrations` 是纯内存函数，真正的落盘迁移以后再做。
 */

import { legacySnapshotToV1 } from "./legacy";
import type { LegacyShowSnapshotV0 } from "./types";
import { CURRENT_SCHEMA_VERSION } from "./version";

export interface MigrationStep {
  from: number;
  to: number;
  name: string;
  migrate: (input: unknown) => unknown;
}

export interface MigrationSuccess {
  ok: true;
  from: number;
  to: number;
  value: unknown;
  applied: string[];
}

export interface MigrationFailure {
  ok: false;
  from: number;
  to: number;
  error: string;
  /** 原文对象：调用方可以直接留着，不需要回滚半成品。 */
  original: unknown;
  applied: string[];
}

export type MigrationResult = MigrationSuccess | MigrationFailure;

/** 当前登记的唯一真实步骤：v0 旧快照 → v1 演出。
 *  真正迁移用户数据时，由上层决定何时、写到哪里；这里只保证转换是纯函数。 */
export const MIGRATIONS: MigrationStep[] = [
  {
    from: 0,
    to: 1,
    name: "legacy-snapshot→show-v1",
    migrate: (input) => legacySnapshotToV1(input as LegacyShowSnapshotV0),
  },
];

function cloneJson<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function validateSteps(steps: MigrationStep[]): string | null {
  const seen = new Set<number>();
  for (const s of steps) {
    if (!Number.isInteger(s.from) || !Number.isInteger(s.to) || s.to !== s.from + 1) {
      return `迁移步骤 ${s.name} 的版本跨度不合法（${s.from}→${s.to}）`;
    }
    if (s.from < 0) return `迁移步骤 ${s.name} 的起始版本不能为负`;
    if (seen.has(s.from)) return `迁移步骤起始版本 ${s.from} 重复`;
    seen.add(s.from);
  }
  return null;
}

/** 按版本号顺序跑迁移。
 *
 *  `steps` 可注入，测试用它验证顺序、空实现与失败中止；生产默认 `MIGRATIONS`。
 */
export function runMigrations(
  raw: unknown,
  fromVersion: number,
  targetVersion: number = CURRENT_SCHEMA_VERSION,
  steps: MigrationStep[] = MIGRATIONS
): MigrationResult {
  const applied: string[] = [];
  const bad = validateSteps(steps);
  if (bad) {
    return { ok: false, from: fromVersion, to: targetVersion, error: bad, original: raw, applied };
  }
  if (fromVersion > targetVersion) {
    return {
      ok: false,
      from: fromVersion,
      to: targetVersion,
      error: `起始版本 ${fromVersion} 高于目标版本 ${targetVersion}`,
      original: raw,
      applied,
    };
  }

  let current: unknown;
  try {
    current = cloneJson(raw);
  } catch (e) {
    return {
      ok: false,
      from: fromVersion,
      to: targetVersion,
      error: `原文无法克隆为 JSON: ${String(e)}`,
      original: raw,
      applied,
    };
  }
  if (fromVersion === targetVersion) {
    return { ok: true, from: fromVersion, to: targetVersion, value: current, applied };
  }

  const ordered = [...steps].sort((a, b) => a.from - b.from);
  for (let v = fromVersion; v < targetVersion; v++) {
    const step = ordered.find((s) => s.from === v);
    if (!step) {
      return {
        ok: false,
        from: fromVersion,
        to: targetVersion,
        error: `缺少 ${v}→${v + 1} 的迁移步骤`,
        original: raw,
        applied,
      };
    }
    try {
      current = step.migrate(current);
    } catch (e) {
      return {
        ok: false,
        from: fromVersion,
        to: targetVersion,
        error: `${step.name} 失败: ${e instanceof Error ? e.message : String(e)}`,
        original: raw,
        applied,
      };
    }
    applied.push(step.name);
  }
  return { ok: true, from: fromVersion, to: targetVersion, value: current, applied };
}
