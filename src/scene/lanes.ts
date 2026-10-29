/** 通用轨道：一条轨可以放多条素材，轨序（从上到下）就是叠放层级。
 *
 *  `轨道:` 新写法是二维数组：
 *    轨道:
 *      - [t:t1, p:abc]
 *      - [r:path]
 *  旧的一维数组（一条素材一层）仍认，读时每项各自成轨。
 *  文字素材没写进轨道时，按时间自动打包到顶部的新轨里。
 */

export interface LaneText {
  id: string;
  from: number;
  to: number;
}

const asKey = (x: unknown): string => String(x ?? "").trim();

/** 读 `轨道:`：一维 = 每条素材一轨；二维 = 每项一轨。
 *  空轨（`- []`）是有效的一层——拖到下面「假装」的层落下来就是它，不能丢。 */
export function parseLanes(raw: unknown): string[][] {
  if (!Array.isArray(raw)) return [];
  const out: string[][] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (Array.isArray(item)) {
      const lane = item.map(asKey).filter((k) => k && !seen.has(k));
      lane.forEach((k) => seen.add(k));
      out.push(lane);
      continue;
    }
    const key = asKey(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push([key]);
  }
  return out;
}

export function flattenLanes(lanes: string[][]): string[] {
  return lanes.flat();
}

/** 谱面显示/保存前压缩空轨：只留非空轨 + 末尾一条空轨作为落点。 */
/** 只裁掉末尾多余的空轨，保留中间的空行。
 *  中间空行是用户拖出来的「放置位置」：把最底下的素材往下拖一层时，
 *  旧行会空出来——全删掉会让素材又被顶回原处，表现就是「后面几行放不了」。
 *  末尾仍只留一条空轨作为底部落点。 */
export function compactLanes(lanes: string[][]): string[][] {
  const out = lanes.map((lane) => lane.filter(Boolean));
  let end = out.length;
  while (end > 0 && !out[end - 1].length) end--;
  out.length = end;
  out.push([]);
  return out;
}

/** 文字按时间做 first-fit 打包；后出现的重叠层放到更上面的轨（更靠前）。
 *  返回从下到上的轨序，调用方再决定放到哪一段。 */
function packItems(items: Array<{ key: string; from: number; to: number }>): string[][] {
  const sorted = items
    .slice()
    .sort((a, b) => a.from - b.from || a.to - b.to || a.key.localeCompare(b.key));
  const lanes: Array<Array<{ key: string; from: number; to: number }>> = [];
  for (const t of sorted) {
    let placed = false;
    for (const lane of lanes) {
      if (lane.every((x) => t.from >= x.to - 1e-9 || t.to <= x.from + 1e-9)) {
        lane.push({ key: t.key, from: t.from, to: t.to });
        placed = true;
        break;
      }
    }
    if (!placed) lanes.push([{ key: t.key, from: t.from, to: t.to }]);
  }
  return lanes.reverse().map((lane) => lane.map((x) => x.key));
}

/** 把没进轨道的文字/镜头补到顶部。已有轨道原样保留；新增项按时间打包。 */
export function normalizeStoryLanes(raw: unknown, texts: LaneText[], cameras: LaneText[] = []): string[][] {
  const lanes = parseLanes(raw);
  const present = new Set(flattenLanes(lanes));
  const missing = [
    ...texts.filter((t) => !present.has("t:" + t.id)).map((t) => ({ key: "t:" + t.id, from: t.from, to: t.to })),
    ...cameras.filter((c) => !present.has("c:" + c.id)).map((c) => ({ key: "c:" + c.id, from: c.from, to: c.to })),
  ];
  if (!missing.length) return lanes;
  return [...packItems(missing), ...lanes];
}
