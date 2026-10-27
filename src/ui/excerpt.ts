/** 地图卡片摘要：从笔记正文里抠出「给人看的那一句」。
 *
 *  坑（2026-10-27 用户报「混乱图书馆」显示『这篇笔记没有正文』）：
 *  那篇笔记的正文只有一行 `![[斑驳印章文字]]`（嵌入另一篇笔记），
 *  而老实现把所有 `![[…]]` 当图片整段删掉 → 结果空 → 卡片说没有正文。
 *  所以这里除了给出摘要文字，还要**回传嵌入目标**，让调用方决定要不要跟进去看。
 */

const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/;
const EMBED = /!\[\[([^\]|#^]+)(?:[#|^][^\]]*)?\]\]/g;
const LINK = /\[\[([^\]|]*)\|?([^\]]*)\]\]/g;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;

/** 嵌入目标是图片（卡片除了摘要，还要给它配一张封面图）。 */
export function isImageTarget(target: string): boolean {
  return IMAGE_EXT.test(target.trim());
}

export function parseExcerptBody(raw: string, limit = 160): { text: string; embeds: string[] } {
  const body = raw.replace(FRONTMATTER, "");
  const embeds: string[] = [];
  for (const m of body.matchAll(EMBED)) {
    const target = m[1].trim();
    if (target && !embeds.includes(target)) embeds.push(target);
  }
  const text = body
    .replace(EMBED, "")
    .replace(LINK, (_m, a: string, b: string) => (b || a))
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/[*_`>]/g, "")
    .replace(/\n{2,}/g, "\n")
    .trim()
    .slice(0, limit);
  return { text, embeds };
}
