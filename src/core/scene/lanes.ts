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

/** 谱面里 `p:` 引用的最小地点信息。 */
export interface LanePlaceRef {
  id: string;
  path: string;
  legacyIds?: string[];
}

/** 把旧版 / 手写的 `p:` 引用归一到当前稳定 id。
 *
 *  旧版 id 是 `路径#全库计数`，库里新增一篇笔记就会变；这里按
 *  `当前 id → legacyIds → 笔记路径` 逐级回查，显示时先统一成 `p:<稳定 id>`，
 *  用户一编辑谱面就会把稳定 id 写回笔记。 */
export function normalizePlaceKey(key: string, places: LanePlaceRef[]): string {
  if (!key.startsWith("p:")) return key;
  const raw = key.slice(2);
  let hit = places.find((p) => p.id === raw);
  if (!hit) hit = places.find((p) => p.legacyIds?.includes(raw));
  if (!hit) {
    const cut = raw.lastIndexOf("#");
    if (cut > 0) {
      const path = raw.slice(0, cut);
      const cands = places.filter((p) => p.path === path);
      // 一篇一地点：路径就够了，后缀是旧的全局计数，不再有意义
      if (cands.length === 1) hit = cands[0];
      else {
        const sub = raw.slice(cut + 1);
        if (sub === "w") hit = cands.find((p) => p.id.endsWith("#w"));
      }
    }
  }
  return hit ? "p:" + hit.id : key;
}

/** 整张谱面归一；轨道顺序与空轨原样保留。 */
export function normalizeLaneKeys(lanes: string[][], places: LanePlaceRef[]): string[][] {
  return lanes.map((lane) => lane.map((key) => normalizePlaceKey(key, places)));
}

/** 深拷贝一层轨道矩阵：撤销快照必须和现场脱钩，后续 stage/写入不能改到它。 */
export function copyLanes(lanes: string[][]): string[][] {
  return lanes.map((lane) => [...lane]);
}

/** 逐项比较两张轨道矩阵：轨数、每轨条数、每条 key 都要一一对上。
 *  只比内容会漏掉「轨数变了但新增的轨是空的」——空轨也是结构变化，必须能进撤销栈。 */
export function lanesEqual(a: string[][], b: string[][]): boolean {
  if (a.length !== b.length) return false;
  return a.every((lane, i) => lane.length === (b[i]?.length ?? -1) && lane.every((k, j) => k === b[i][j]));
}

/** 谱面显示/保存前压缩空轨：只留非空轨 + 末尾一条空轨作为落点。
 *
 *  磁盘契约：`方舆/演出/*.json` 里 0..n 条尾部空轨都合法——首次迁移
 *  （legacySnapshotToV1）、模板新建、打包副本等写路径不经过这里，所以
 *  5 轨无尾、6 轨有尾、0 轨的文件会同时存在。读取端（谱面、地图轨序、体检）
 *  一律先调本函数，缺尾轨会在内存里补回，三类文件读出来逐项相同。
 *  末尾空轨只作拖拽的底部落点，不承载任何渲染或播放假设（播放链路不读 lanes）；
 *  用户下一次编辑轨道时写入端会自然归一，不需要批量改写已有文件。
 */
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
