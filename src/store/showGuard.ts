/** 关闭 v1 后的可见性守卫（纯函数，测试可直接跑）。
 *
 *  背景：`schemaV1=false` 时读的是故事笔记的 `轨道:`，而轨道写入只认 `方舆/演出/`；
 *  旧读法完全看不见 v1。这里把「怎么让人看见」的判断集中到一处：
 *  ① 开关关闭 → 状态栏提示，且轨道/顺序一律只读（笔记 `轨道:` 只作只读回退）；
 *  ② 反向写回是一次性显式命令，清单与统计也由这里算，不做自动同步。
 */

export function isSchemaV1On(flag: boolean | undefined): boolean {
  return flag !== false;
}

/** 关闭开关 = 轨道/顺序只读；`hasV1Record` 只用于状态栏文案，不参与锁判定。 */
export function shouldLockShowEdits(flag: boolean | undefined, hasV1Record: boolean): boolean {
  void hasV1Record;
  return flag === false;
}

/** 关闭状态下的状态栏文案；没有演出文件时返回空串（不打扰用户）。 */
export function offModeStatusText(shows: number, newerThanNote: number): string {
  if (!shows) return "";
  const newer = newerThanNote > 0 ? `（${newerThanNote} 场比笔记新）` : "";
  return `方舆：演出数据已关闭 · ${shows} 场另有 v1 记录，改轨/排序只读${newer}`;
}

export interface WriteBackRow {
  path: string;
  lanes: string[][];
  /** 非空轨数 */
  laneCount: number;
  /** 素材条数 */
  clipCount: number;
}

/** 反向写回清单：只列真有轨道的场次，空场不写（避免把空数组写进笔记）。 */
export function writeBackRows(input: Array<{ path: string; lanes: string[][] }>): WriteBackRow[] {
  const rows: WriteBackRow[] = [];
  for (const item of input) {
    if (!item.path) continue;
    const lanes = item.lanes ?? [];
    if (!lanes.length) continue;
    rows.push({
      path: item.path,
      lanes,
      laneCount: lanes.filter((l) => l.length > 0).length,
      clipCount: lanes.reduce((n, l) => n + l.length, 0),
    });
  }
  return rows;
}
