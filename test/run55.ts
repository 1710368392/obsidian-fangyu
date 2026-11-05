// 第 55 组：「加入本场」的落位规则（insertIntoLanes）。
//
//  规则：不重复；从指定轨往下找第一条不重叠的轨（不向上绕）；
//  所有轨都撞车就新开一条，新轨插在末尾空轨（拖拽落点）之前。
//  没有开始年的素材不参与重叠判断。
import { insertIntoLanes, type LaneSpan } from "../src/show/laneFill";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`);
  }
}

const spans: Record<string, LaneSpan> = {
  "p:a": { start: 1200, end: 1230 },
  "p:b": { start: 1220, end: 1250 },
  "p:c": { start: 1300, end: 1320 },
  "p:d": { start: 1235, end: 1240 },
  "p:open": { start: 1200, end: null },
  "p:undated": { start: null, end: null },
};
const spanOf = (key: string) => spans[key] ?? null;

// ① 空时间线：直接得到第 1 轨
{
  const r = insertIntoLanes([], "p:a", spans["p:a"], spanOf, 0);
  ok(r.lane === 0 && r.lanes.length === 1 && r.lanes[0][0] === "p:a", "空轨矩阵 → 第 1 轨一条", JSON.stringify(r.lanes));
  ok(r.created === true, "第一条算新建轨");
}

// ② 不撞车：落进指定轨；从指定轨往下找，不向上绕
{
  const r = insertIntoLanes([["p:a"], ["p:c"]], "p:d", spans["p:d"], spanOf, 0);
  ok(r.lane === 0 && r.lanes[0].join(",") === "p:a,p:d", "1200–1230 与 1235–1240 不重叠，进第 1 轨", JSON.stringify(r.lanes));
  const down = insertIntoLanes([["p:a"], ["p:c"]], "p:b", spans["p:b"], spanOf, 1);
  ok(down.lane === 1, "指定第 2 轨起步：第 1 轨有空也往下走", JSON.stringify(down));
}

// ③ 同轨重叠：自动落到下一条空闲轨；全撞就新开
{
  const r = insertIntoLanes([["p:a"], []], "p:b", spans["p:b"], spanOf, 0);
  ok(r.lane === 1 && r.lanes[1].join(",") === "p:b", "1220–1250 与第 1 轨重叠 → 第 2 轨", JSON.stringify(r.lanes));

  const full = insertIntoLanes([["p:a"], ["p:b"]], "p:b2", { start: 1200, end: 1250 }, (k) => spans[k] ?? null, 0);
  ok(full.lanes[full.lane].includes("p:b2"), "重复 key 到自己已在的轨（不重复加入）", JSON.stringify(full));

  const overlapAll = insertIntoLanes(
    [["p:a"], ["p:b"]],
    "p:z",
    { start: 1200, end: 1250 },
    (k) => spans[k] ?? null,
    0
  );
  ok(overlapAll.created && overlapAll.lane === 2, "两轨都撞 → 新开第 3 轨", JSON.stringify(overlapAll.lanes));
}

// ④ 末尾空轨是落点：新轨插在它之前，空轨仍留在最后
{
  const r = insertIntoLanes([["p:a"], []], "p:z", { start: 1200, end: 1250 }, (k) => spans[k] ?? null, 0);
  ok(r.lanes.length === 2 && r.lanes[1][0] === "p:z", "末尾空轨被当成空位直接用，不额外加轨", JSON.stringify(r.lanes));

  const r2 = insertIntoLanes([["p:a"], ["p:b"], []], "p:z", { start: 1200, end: 1250 }, (k) => spans[k] ?? null, 0);
  ok(
    r2.lanes.length === 3 && r2.lanes[2].join(",") === "p:z",
    "新轨替换掉末尾空轨的位置（而不是排到空轨后面）",
    JSON.stringify(r2.lanes)
  );
}

// ⑤ 已在本场：原样返回，不重复
{
  const r = insertIntoLanes([["p:a", "p:c"], []], "p:c", spans["p:c"], spanOf, 0);
  ok(r.lane === 0 && r.lanes[0].filter((k) => k === "p:c").length === 1, "重复加入被忽略", JSON.stringify(r.lanes));
  ok(r.created === false, "已存在不算新建轨");
}

// ⑥ 没有开始年：不参与重叠判断，落在所选轨
{
  const r = insertIntoLanes([["p:a"]], "p:undated", spans["p:undated"], spanOf, 0);
  ok(r.lane === 0 && r.lanes[0].includes("p:undated"), "未设年代素材进所选轨", JSON.stringify(r.lanes));
}

// ⑦ 只写开始端：按 0.5 年小段判断重叠
{
  const r = insertIntoLanes([["p:a"]], "p:open2", { start: 1231, end: null }, (k) => (k === "p:open2" ? { start: 1231, end: null } : spans[k] ?? null), 0);
  ok(r.lane === 0, "1200–1230 与 1231 起点不撞（半段口径）", JSON.stringify(r.lanes));
  const r2 = insertIntoLanes([["p:open"]], "p:open3", { start: 1200.2, end: null }, (k) => (k === "p:open3" ? { start: 1200.2, end: null } : spans[k] ?? null), 0);
  ok(r2.lane === 1, "1200–1200.5 与 1200.2 的小段重叠 → 下一条轨", JSON.stringify(r2.lanes));
}

// ⑧ 不改入参
{
  const before = [["p:a"]];
  const snap = JSON.stringify(before);
  insertIntoLanes(before, "p:b", spans["p:b"], spanOf, 0);
  ok(JSON.stringify(before) === snap, "insertIntoLanes 不改动入参矩阵");
}

console.log(fail ? `第 55 组：${pass} 项通过，${fail} 项失败` : `第 55 组：${pass} 项通过，0 项失败`);
if (fail) process.exitCode = 1;
