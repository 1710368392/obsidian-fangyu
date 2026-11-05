/** 结构版本识别。只认版本号，不猜内容。
 *
 *  旧格式（故事笔记 `轨道:`）没有版本字段，约定为 0；
 *  新格式（`方舆/演出/*.json`）必须显式写 `schemaVersion: 1`。
 */

import type { SchemaVersion } from "./types";

export const LEGACY_SCHEMA_VERSION = 0;
export const CURRENT_SCHEMA_VERSION = 1;

export class SchemaVersionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SchemaVersionError";
  }
}

/** 读取对象里的版本字段；不是非负整数就报错。 */
export function readSchemaVersionField(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new SchemaVersionError(`schemaVersion 必须是非负整数，收到 ${String(value)}`);
  }
  return value;
}

/** 识别一段原始数据的结构版本。
 *
 *  - 数组 = 旧版 `轨道:` 本身，按 v0 处理；
 *  - 对象里显式 `schemaVersion` = 以它为准；
 *  - 没有版本但带 `轨道` / `tracks` = 旧格式 v0；
 *  - 其余一律报错，避免把未知数据误当旧库。
 */
export function detectSchemaVersion(raw: unknown): SchemaVersion {
  if (Array.isArray(raw)) return LEGACY_SCHEMA_VERSION as SchemaVersion;
  if (!raw || typeof raw !== "object") {
    throw new SchemaVersionError("无法识别版本：数据不是对象或数组");
  }
  const obj = raw as Record<string, unknown>;
  if (Object.prototype.hasOwnProperty.call(obj, "schemaVersion")) {
    const v = readSchemaVersionField(obj.schemaVersion);
    if (v !== LEGACY_SCHEMA_VERSION && v !== CURRENT_SCHEMA_VERSION) {
      throw new SchemaVersionError(`未知 schemaVersion: ${v}`);
    }
    return v as SchemaVersion;
  }
  if (Object.prototype.hasOwnProperty.call(obj, "轨道") || Object.prototype.hasOwnProperty.call(obj, "tracks")) {
    return LEGACY_SCHEMA_VERSION as SchemaVersion;
  }
  throw new SchemaVersionError("无法识别版本：缺少 schemaVersion，也不是旧格式轨道");
}

/** 旧格式兼容读取的版本标签：读取结果里始终带 0。 */
export function legacySchemaVersionTag(): SchemaVersion {
  return LEGACY_SCHEMA_VERSION as SchemaVersion;
}
