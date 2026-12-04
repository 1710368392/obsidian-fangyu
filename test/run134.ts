// 第 134 组：拖拽落点的「层引用」解析（层名 / 层 id 都要认）。
// 回归的是 2026-12-03 那个「影子跟着走、松手没反应」：只比 id，成员行传的是层名。
import { findLayerByRef } from "../src/map/layers";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else { fail++; console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`); }
}

const layers = [
  { id: "L1", name: "三国战事" },
  { id: "L2", name: "稻草人谬误" },
];

// ① 成员行传的是层名
{
  const t = findLayerByRef(layers, "三国战事");
  ok(t?.id === "L1", "按层名能解析", JSON.stringify(t));
}

// ② 骨架行传的是层 id
{
  const t = findLayerByRef(layers, "L2");
  ok(t?.name === "稻草人谬误", "按层 id 能解析", JSON.stringify(t));
}

// ③ 未收纳 / 空引用：解析不到，调用方会退回 looseItems
{
  ok(findLayerByRef(layers, "") === undefined, "空引用返回 undefined");
  ok(findLayerByRef(layers, "不存在的层") === undefined, "对不上返回 undefined");
}

// ④ id 优先于同名：层名和另一层的 id 撞了也不会串层
{
  const tricky = [
    { id: "L1", name: "A" },
    { id: "A", name: "B" },
  ];
  ok(findLayerByRef(tricky, "A")?.id === "A", "id 优先命中", JSON.stringify(findLayerByRef(tricky, "A")));
}

console.log(`\nrun134: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
