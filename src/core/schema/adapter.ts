/** 只读适配器：旧格式与新格式都归一成 `UnifiedShow`。
 *
 *  特性开关默认关闭：
 *  - 关闭：完全走旧格式读取，忽略任何 v1 数据源；
 *  - 开启：有 v1 演出就优先读 v1，没有就回退旧格式。
 *
 *  本轮不把它接进 mapView / showEditor，所以无论开关如何，现有行为都不变。
 */

import type { UnifiedShow } from "./types";
import { readLegacyShow } from "./legacy";
import { orderOfShow, parseShowIndexV1, parseShowV1, toUnifiedShow } from "./v1";

export const SCHEMA_V1_DEFAULT_ENABLED = false;

/** 显式开关；未设置一律视为关闭。 */
export function isSchemaV1Enabled(value: boolean | undefined): boolean {
  return value === true;
}

export interface ReadShowInput {
  storyPath: string;
  name?: string;
  frontmatter: Record<string, unknown>;
  order?: number | null;
  /** 特性开关；不传 = 默认关闭。 */
  enableSchemaV1?: boolean;
  /** `方舆/演出/<id>.json` 的解析结果；没有就回退旧格式。 */
  v1Show?: unknown;
  /** `方舆/演出/index.json` 的解析结果；没有就不注入顺序。 */
  v1Index?: unknown;
}

/** 读一场演出：旧格式永远可读；v1 只在开关打开时参与。 */
export function readShow(input: ReadShowInput): UnifiedShow {
  const legacy = () => readLegacyShow(input);
  if (!isSchemaV1Enabled(input.enableSchemaV1)) return legacy();
  if (input.v1Show == null) return legacy();

  const index = input.v1Index == null ? null : parseShowIndexV1(input.v1Index);
  const show = parseShowV1(input.v1Show);
  const order = orderOfShow(index, show.id) ?? input.order ?? null;
  return toUnifiedShow(show, order);
}
