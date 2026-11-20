/** `交战:` 的解析与回写（战事编排器的数据底座）。
 *
 *  存储是一行紧凑 DSL，一个列表项 = 一场交战，多方用 `;` 分隔，每方最多五段：
 *      名称 | 站名 > 站名 > 站名 | 起年..止年 | 胜/败/和 | 骑/水
 *  站名支持内联坐标 `站名@lat,lng`；解析出的 `path` 仍是字符串，
 *  坐标由 resolveRoutes 按名字换成真实位置（这样手写的站名也能用）。
 *
 *  解析端历史上写在 placeIndex 里；编排器要「读进来改完再写回去」，
 *  所以两端放同一个模块——**回写格式必须是解析端认得的格式**，否则
 *  编辑器保存一次就把路线演坏了。round-trip 由 test/run23.ts 盯着。
 */

import type { Engagement, EngagementSide } from "../core/scene/types";
import { formatYearShort } from "../core/geo/year";

/** 解析阶段的一方：path 还是站名字符串 */
export type SideDraft = Omit<EngagementSide, "path"> & { path: string[] };

export interface EngagementDraft {
  sides: SideDraft[];
  /** 命中年：默认取各方抵达年的最大者 */
  clash: number;
}

const numOrNull = (x: string | undefined): number | null => {
  const m = /-?\d+(?:\.\d+)?/.exec((x || "").trim());
  return m ? parseFloat(m[0]) : null;
};

const outcomeOf = (x: string | undefined): EngagementSide["outcome"] => {
  const t = (x || "").trim();
  if (/败|输|lose/i.test(t)) return "lose";
  if (/胜|win/i.test(t)) return "win";
  if (/和|平|draw/i.test(t)) return "draw";
  return undefined;
};

const kindOf = (x: string | undefined): EngagementSide["kind"] =>
  /骑|cavalry|horse/i.test(x || "") ? "cavalry" : /水|舟|navy|ship/i.test(x || "") ? "navy" : "infantry";

/** `交战:` 字段值 → 交战列表。非字符串项、缺路径或缺起年的方被丢掉。 */
export function parseEngagements(v: any): EngagementDraft[] {
  const list = Array.isArray(v) ? v : v == null || v === "" ? [] : [v];
  const out: EngagementDraft[] = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const sides: SideDraft[] = [];
    for (const seg of item.split(";")) {
      const parts = seg.split("|").map((x) => x.trim());
      if (parts.length < 3) continue;
      const name = parts[0] || "？";
      const path = parts[1].split(/>|→|->/).map((x) => x.trim()).filter(Boolean);
      const a = numOrNull((parts[2] || "").split("..")[0]);
      const b = numOrNull((parts[2] || "").split("..")[1]);
      if (!path.length || a == null) continue;
      sides.push({ name, path, start: a, end: b ?? a, outcome: outcomeOf(parts[3]), kind: kindOf(parts[4]) });
    }
    if (!sides.length) continue;
    out.push({ sides, clash: Math.max(...sides.map((s) => Math.max(s.end, s.start))) });
  }
  return out;
}

const OUTCOME_CN: Record<NonNullable<EngagementSide["outcome"]>, string> = { win: "胜", lose: "败", draw: "和" };
const KIND_CN: Record<NonNullable<EngagementSide["kind"]>, string> = { cavalry: "骑", infantry: "步", navy: "水" };

/** 一方 → DSL 片段。`步` 是默认兵种，省掉不写（保持手抄时看到的形状干净）。 */
export function formatEngagementSide(side: SideDraft): string {
  const years = side.end === side.start ? String(side.start) : `${side.start}..${side.end}`;
  const parts = [side.name || "？", side.path.join(" > ") || "？", years];
  const tail = [side.outcome ? OUTCOME_CN[side.outcome] : "", side.kind && side.kind !== "infantry" ? KIND_CN[side.kind] : ""];
  while (tail.length && !tail[tail.length - 1]) tail.pop();
  if (tail.length) parts.push(...tail);
  return parts.join(" | ");
}

export function formatEngagement(eng: EngagementDraft): string {
  return eng.sides.map(formatEngagementSide).join("; ");
}

export function formatEngagements(list: EngagementDraft[]): string[] {
  return list.map(formatEngagement);
}

/** 新建一场的起手式：给两方，路径先指到路线的头尾站，年份空着由用户填 */
export function blankEngagement(stopNames: string[], year = 0): EngagementDraft {
  const first = stopNames[0] ?? "？";
  const last = stopNames[stopNames.length - 1] ?? first;
  const side = (name: string, path: string[]): SideDraft => ({ name, path, start: year, end: year });
  return { sides: [side("甲", [first, last]), side("乙", [last, first])], clash: year };
}

/** 命年中点：编排器改年份时顺手把播放头挪过去，让用户立刻看到演出 */
export function clashOf(list: EngagementDraft[]): number | null {
  const years = list.flatMap((e) => e.sides.map((s) => Math.max(s.start, s.end)));
  return years.length ? Math.max(...years) : null;
}

/** 时间轴上的「⚔ 交战刻度」：按命中年聚合，一方都没有的交战不画。
 *
 *  2026-11-02 从 `ui/timeTracks.ts` 搬来：那个图层镜像面板在演出台重构里撤下了
 *  （`TimeTracks` 类再没被实例化），但本函数的规则仍有测试盯着（`test/run24.ts`），
 *  所以留在数据层，等年谱要挂 ⚔ 标记时直接调用，不必照记忆重写一遍。
 */
export interface EngagementTick {
  year: number;
  title: string;
}

export function routeTicks(r: { engagements?: Engagement[] }): EngagementTick[] {
  const byYear = new Map<number, string[]>();
  for (const [i, eng] of (r.engagements ?? []).entries()) {
    if (!eng.sides.length) continue;
    const year = Math.max(...eng.sides.map((s) => Math.max(s.start, s.end)));
    const txt = eng.sides
      .map((s) => {
        const r0 = s.outcome === "lose" ? "败" : s.outcome === "win" ? "胜" : s.outcome === "draw" ? "和" : "未分";
        const k = s.kind === "cavalry" ? "骑" : s.kind === "navy" ? "水" : "步";
        return `${s.name}（${k}·${r0}）`;
      })
      .join(" ⚔ ");
    const list = byYear.get(year) ?? [];
    list.push(`第 ${i + 1} 场 ${formatYearShort(year)}：${txt}`);
    byYear.set(year, list);
  }
  return [...byYear.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([year, titles]) => ({ year, title: titles.join("\n") }));
}
