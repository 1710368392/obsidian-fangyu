// 栈序合并（批②）：点线一棵栈——显式 stackOrder 绝对优先，缺省秩与旧顺序一致
import { MARKER_BASE, mergeStack, StackItem } from "../src/map/stack";

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean) => {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  ✗ ${name}`);
  }
};

const kinds = (items: StackItem<unknown>[]) => items.map((it) => it.kind).join(",");

// 1) 缺省秩：路线整体在下（legacy 秩 = 索引），标点整体在上（MARKER_BASE + 索引）
{
  const items = mergeStack(["r0", "r1", "r2"], ["p0", "p1"], (_r, i) => i, (_p, i) => MARKER_BASE + i);
  ok("缺省 = 先线后点（现状观感）", kinds(items) === "0,0,0,1,1");
  ok("路线内按索引序", items[0].ref === "r0" && items[2].ref === "r2");
  ok("标点内按索引序", items[3].ref === "p0" && items[4].ref === "p1");
}

// 2) 显式 z 绝对优先：标点插进路线中间（面板拖行写唯一分数键，不会撞 z）
{
  const items = mergeStack(
    ["r0", "r1"],
    ["p0"],
    (_r, i) => i,
    (_p, _i) => 0.5, // p0 的显式 z = 0.5 → r0 之下、r1 之上
  );
  ok("显式 z 穿插", kinds(items) === "0,1,0" && items[1].ref === "p0");
}

// 3) 显式 z 把路线抬到所有标点之上
{
  const items = mergeStack(["r0"], ["p0", "p1"], (_r) => 5e9, (_p, i) => MARKER_BASE + i);
  ok("路线抬顶", kinds(items) === "1,1,0" && items[2].ref === "r0");
}

// 4) 同 z 稳定次序：路线先于标点、同类按索引
{
  const items = mergeStack(["r0", "r1"], ["p0"], () => 7, () => 7);
  ok("同 z 路线先、索引序", kinds(items) === "0,0,1" && items[0].ref === "r0" && items[1].ref === "r1");
}

// 5) 空侧：只有路线 / 只有标点
{
  const onlyR = mergeStack(["r0"], [], (_r, i) => i, () => 0);
  ok("只有路线", onlyR.length === 1 && onlyR[0].ref === "r0");
  const onlyP = mergeStack([], ["p0"], () => 0, (_p, i) => MARKER_BASE + i);
  ok("只有标点", onlyP.length === 1 && onlyP[0].ref === "p0");
  ok("合并空栈", mergeStack([], [], () => 0, () => 0).length === 0);
}

// 6) MARKER_BASE 语义：远大于常规路线 z（组序×routeOrder 不会追上）
ok("MARKER_BASE 基线够高", MARKER_BASE >= 1e9);

console.log(`栈序合并（stack）：${pass} 项通过，${fail} 项失败`);
if (fail > 0) process.exit(1);
