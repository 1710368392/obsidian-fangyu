// 可见点集合的按键缓存。
//
// `visiblePlaces()` 每帧会被至少三处调用（栈绘制、标签排布、状态栏/命中），
// 每次都要把全库点过一遍图层/眼睛/时间区间/演出接管。这里把「影响可见性的
// 全部输入」压成一个键，键不变就复用上一帧的结果。
//
// 键的取舍原则：**只要可能改变可见性就必须进键**（宁可保守多失效）。
// 不能用深层比较的输入（就地改写的对象/集合）一律压成内容串：
//  - 图层：数组引用 + 每层 hidden 位（面板就地切换 hidden 也能看见）
//  - 行级眼睛：对象引用 + 键集合（就地增删也能看见）
//  - 时间区间：对象在就地拖拽时会被改 start/end，所以存数值而不是引用
//  - 演出接管：谱面素材与上场层压成排序串（集合可能就地增删）
//  - 出场淡出：窗口内才会参与过滤，把 at 与层集合压串；窗口结束自动变 ""
//  - 索引重建：`index.places` 每次重建都是新数组，引用变即失效
export interface VisibleKey {
  /** 索引重建换新数组 → 引用变化即失效 */
  places: readonly unknown[];
  world: string;
  exportMode: boolean;
  /** 单独查看（导出态下不生效，调用方要先折算成 null） */
  solo: string | null;
  rangeStart: number | null;
  rangeEnd: number | null;
  scene: string;
  /** 演出接管：谱面素材键（p:xxx）排序串；未接管为 "" */
  holdKeys: string;
  /** 演出接管：调度要求上场的层 id 排序串；调度没说话为 "" */
  holdLayers: string;
  /** 演出接管：本场片段自己隐藏的素材键排序串（不读图层面板眼睛） */
  holdHidden: string;
  /** 出场淡出窗口：窗口内为 "at|层id…"，窗口外为 "" */
  exit: string;
  layersRef: readonly unknown[];
  layerHidden: string;
  /** 点→层归属重算的次数：改图层规则/成员/顺序（引用与 hidden 位可能都没变） */
  layerEpoch: number;
  rowHiddenRef: unknown;
  rowKeys: string;
}

/** 两份键是否等价。逐字段比较，全部是引用或短串，成本与点数量无关。 */
export function sameVisibleKey(a: VisibleKey, b: VisibleKey): boolean {
  return (
    a.places === b.places &&
    a.world === b.world &&
    a.exportMode === b.exportMode &&
    a.solo === b.solo &&
    a.rangeStart === b.rangeStart &&
    a.rangeEnd === b.rangeEnd &&
    a.scene === b.scene &&
    a.holdKeys === b.holdKeys &&
    a.holdLayers === b.holdLayers &&
    a.holdHidden === b.holdHidden &&
    a.exit === b.exit &&
    a.layersRef === b.layersRef &&
    a.layerHidden === b.layerHidden &&
    a.layerEpoch === b.layerEpoch &&
    a.rowHiddenRef === b.rowHiddenRef &&
    a.rowKeys === b.rowKeys
  );
}

/** 单槽缓存：只留最近一次结果（可见集只与当前状态有关，不需要多档）。 */
export class VisibleCache<T> {
  private key: VisibleKey | null = null;
  private value: T | null = null;
  hits = 0;
  misses = 0;

  get(key: VisibleKey, compute: () => T): T {
    if (this.key && sameVisibleKey(this.key, key)) {
      this.hits++;
      return this.value as T;
    }
    this.misses++;
    const v = compute();
    this.key = key;
    this.value = v;
    return v;
  }

  clear() {
    this.key = null;
    this.value = null;
  }
}
