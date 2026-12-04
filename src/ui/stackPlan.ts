/** 图层展开区的「一条栈」排版计划（2026-12-03 用户选 B）。
 *
 *  标点 / 路线 / 骨架共用同一个 z 秩序，面板从上往下 = z 从大到小。
 *  类型**不分组**：骨架被拖到标点中间，它就真的待在中间；
 *  只有「连续的几行骨架」前面挂一个小标题 `线 · n`（n = 这一段的长度）。
 *  分组是排序的结果，不是容器——所以同一层里出现两段骨架，就会有两个 `线 · 1`。
 *
 *  纯函数，不碰 DOM：图层面板与测试共用同一份排版规则。
 */
export type StackKind = 0 | 1 | 2;

export interface StackRowInput {
  kind: StackKind;
  z: number;
}

export interface StackRowPlan<T extends StackRowInput> {
  item: T;
  /** 这一行前面要挂的分组小标题（null = 不挂） */
  header: string | null;
  /** 这段连续骨架的长度（只有 header 非空时才有意义） */
  runLen: number;
}

/** 排成一条栈：z 降序（栈顶在上），并在每段连续骨架的**首行**标注段长。 */
export function planStackRows<T extends StackRowInput>(items: T[]): StackRowPlan<T>[] {
  const disp = items.slice().sort((a, b) => b.z - a.z);
  // 每段连续骨架的长度：从后往前推，一次遍历就能算出每段首行的段长
  const runLen = new Map<number, number>();
  for (let i = disp.length - 1; i >= 0; i--) {
    if (disp[i].kind !== 2) continue;
    const nextSame = i + 1 < disp.length && disp[i + 1].kind === 2;
    runLen.set(i, (nextSame ? runLen.get(i + 1) ?? 0 : 0) + 1);
  }
  const out: StackRowPlan<T>[] = [];
  let prevKind: StackKind | -1 = -1;
  disp.forEach((item, i) => {
    const startsRun = item.kind === 2 && prevKind !== 2;
    const n = runLen.get(i) ?? 1;
    out.push({ item, header: startsRun ? `线 · ${n}` : null, runLen: startsRun ? n : 0 });
    prevKind = item.kind;
  });
  return out;
}
