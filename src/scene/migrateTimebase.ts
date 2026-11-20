/** 旧故事 → 固定时基的一次性迁移。
 *
 *  旧 `节奏:` 的分段/停顿没法原样塞进「1 秒 = N 年」，这里按**保总时长**折算：
 *  N = 本场年数 / 旧时间映射下的总秒数。旧 `节奏.幕` 先折成 `文字:`，然后整段删掉。
 */
import { App, TFile } from "obsidian";
import { TimeMap } from "../core/anim/timeMap";
import { parseTempo, parseTexts, parseTimebase, textsFromActs } from "../core/scene/parse";
import { textToYaml } from "../write/storyWrite";

export interface MigrateStoryResult {
  path: string;
  name: string;
  skipped: boolean;
  timebase: number | null;
  texts: number;
  duration: number;
}

const round3 = (n: number): number => Math.round(n * 1000) / 1000;

export async function migrateStoryTimebase(
  app: App,
  scene: { path: string; name: string; range?: { start: number; end: number } | null }
): Promise<MigrateStoryResult | null> {
  const f = app.vault.getAbstractFileByPath(scene.path);
  if (!(f instanceof TFile)) return null;
  const fm = app.metadataCache.getFileCache(f)?.frontmatter;
  if (!fm) return null;
  if (parseTimebase(fm["时基"]) != null) {
    return { path: scene.path, name: scene.name, skipped: true, timebase: null, texts: 0, duration: 0 };
  }

  const tempo = parseTempo(fm["节奏"]);
  const acts = tempo?.acts ?? [];
  const existing = parseTexts(fm["文字"]) ?? [];
  const texts = existing.length ? existing : textsFromActs(acts);

  const starts = texts.map((t) => t.from);
  const ends = texts.map((t) => t.to);
  let start = scene.range?.start ?? (starts.length ? Math.min(...starts) : 0);
  let end = scene.range?.end ?? (ends.length ? Math.max(...ends) : start + 1);
  if (!(end > start)) end = start + 1;

  let duration = 0;
  try {
    duration = new TimeMap(start, end, {
      rate: tempo?.rate,
      segments: tempo?.segments,
      holds: tempo?.holds,
    }).duration;
  } catch (e) {
    duration = 0;
  }
  const span = end - start;
  const timebase = round3(duration > 0 ? span / duration : tempo?.rate ?? 6);

  await app.fileManager.processFrontMatter(f, (data) => {
    const current = Array.isArray(data["文字"]) ? data["文字"].length : 0;
    if (!current && texts.length) data["文字"] = texts.map(textToYaml);
    data["时基"] = `1秒=${timebase}年`;
    delete data["节奏"];
  });

  return { path: scene.path, name: scene.name, skipped: false, timebase, texts: texts.length, duration };
}
