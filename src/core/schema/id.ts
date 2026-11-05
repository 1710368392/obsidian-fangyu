/** 演出 id：持久化优先，派生只作兜底。 */

import type { ShowIdResolution, ShowIndexV1, ShowRefV1 } from "./types";

/** 库内路径统一用 `/`，避免 Windows 反斜杠让映射查不到。 */
export function normalizeStoryPath(storyPath: string): string {
  return storyPath.replace(/\\/g, "/").replace(/^\.\//, "");
}

/** 兜底派生：由故事笔记路径算 id。只有在索引映射和已有演出文件都查不到时才用。 */
export function showIdForStoryPath(storyPath: string): string {
  let h = 5381;
  const s = normalizeStoryPath(storyPath);
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return `s_${h.toString(16).padStart(8, "0")}`;
}

export interface ResolveShowIdInput {
  storyPath: string;
  /** `方舆/演出/index.json` 的解析结果；有映射就绝不重算。 */
  index?: ShowIndexV1 | null;
  /** 已读到的演出文件（id + storyPath），用于索引缺映射时回收已有 id。 */
  shows?: ShowRefV1[];
}

/** 解析一场演出的 id：先查映射，再查已有演出文件，最后才派生。
 *
 *  `suspectedOrphan: true` 表示索引里没有这条路径的映射——可能是外部直接改了文件，
 *  也可能是新演出。调用方必须把这件事报出来，不能静默新建一条演出。 */
export function resolveShowId(input: ResolveShowIdInput): ShowIdResolution {
  const storyPath = normalizeStoryPath(input.storyPath);
  const mapped = input.index?.storyMap?.[storyPath];
  if (mapped) return { id: mapped, source: "map", suspectedOrphan: false, storyPath };

  const hit = input.shows?.find((s) => s.storyPath && normalizeStoryPath(s.storyPath) === storyPath);
  if (hit) return { id: hit.id, source: "show-file", suspectedOrphan: false, storyPath };

  return { id: showIdForStoryPath(storyPath), source: "derived", suspectedOrphan: true, storyPath };
}
