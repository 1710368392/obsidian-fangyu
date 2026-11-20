// 第 52 组：轨道结构改动的撤销（新增空轨 / 删除轨 / 连续结构操作）。
//
//  ① 判等必须逐项比较：轨数变了（哪怕新增的轨是空的）就是结构变化，不能被当成「无变化」。
//  ② 撤销快照必须和现场脱钩：stage 之后再取矩阵会拿到「改后」，日志项就丢了。
//  ③ 一次手势只占一条撤销：区间改动 + 轨道结构改动用 attachLast 合并。
//  ④ 栈口径不变：上限 60、新操作清空重做、逐步回退顺序正确。
import { EditHistory, type ShowOp } from "../src/edit/history";
import { compactLanes, copyLanes, lanesEqual } from "../src/core/scene/lanes";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`);
  }
}
const j = (x: unknown) => JSON.stringify(x);

// ① 判等：结构与内容
{
  const a = [["t:a"], ["t:b"]];
  ok(lanesEqual(a, [["t:a"], ["t:b"]]), "同内容同结构判等");
  ok(!lanesEqual(a, [["t:a"], ["t:b"], []]), "末尾多一条空轨 = 结构变化", j(a));
  ok(!lanesEqual(a, [["t:a"], ["t:b"], ["t:c"]]), "多一条有内容的轨 = 结构变化");
  ok(!lanesEqual([["t:a", "t:b"]], [["t:a"], ["t:b"]]), "同素材换层 = 结构变化");
  ok(!lanesEqual([[], ["t:a"]], [["t:a"], []]), "空轨位置变化 = 结构变化");
  ok(lanesEqual([], []), "两张空矩阵判等");
}

// ② 快照脱钩 + 压缩保留落点空轨
{
  const live = [["t:a"], ["t:b"]];
  const snap = copyLanes(live);
  live[0].push("t:c");
  live.push(["t:d"]);
  ok(j(snap) === j([["t:a"], ["t:b"]]), "copyLanes 与现场脱钩", j(snap));

  const clean = compactLanes([["t:a"], [], ["t:b"], []]);
  ok(
    clean.length === 4 && clean[1].length === 0 && clean[3].length === 0,
    "compactLanes 保留中间空轨 + 末尾落点空轨",
    j(clean)
  );
  const prev = copyLanes([["t:a"], ["t:b"]]);
  const staged = copyLanes(clean);
  ok(lanesEqual(staged, clean), "改后快照自己当然相等（这就是旧写法丢日志的成因）");
  ok(!lanesEqual(prev, clean), "改前 vs 改后能识别出新增的空轨", `${j(prev)} vs ${j(clean)}`);
}

// 撤销/重做模拟：把「演出文件里的矩阵」当成一个可变状态
const hist = new EditHistory({} as any);
let fileLanes: string[][] = [];
const pushLaneOp = (label: string, before: string[][], after: string[][]) => {
  const op: ShowOp = {
    kind: "show",
    label,
    at: Date.now(),
    storyPath: "地图场景/三国/分镜示例.md",
    beforeLanes: copyLanes(before),
    afterLanes: copyLanes(after),
    undo: () => { fileLanes = copyLanes(before); },
    redo: () => { fileLanes = copyLanes(after); },
  };
  hist.pushShow(op);
};

// ③ 空轨新增可撤销（旧写法里 before=after 会被 pushShowUndo 直接丢掉）
{
  hist.clear();
  fileLanes = [["t:a"], ["t:b"]];
  const before = copyLanes(fileLanes);
  const after = compactLanes([["t:a"], ["t:b"], []]); // 多一条空轨
  pushLaneOp("新增空轨", before, after);
  ok(hist.undoEntries().length === 1, "空轨新增进撤销栈");
  ok(hist.peekUndo()?.label === "新增空轨", "日志标签正确");
  const op = hist.takeUndo() as ShowOp;
  fileLanes = copyLanes(op.beforeLanes);
  ok(j(fileLanes) === j([["t:a"], ["t:b"]]), "撤销后回到原轨数", j(fileLanes));
  const re = hist.takeRedo() as ShowOp;
  fileLanes = copyLanes(re.afterLanes);
  ok(j(fileLanes) === j([["t:a"], ["t:b"], []]), "重做回到新增空轨的状态", j(fileLanes));
}

// ④ 删除轨可撤销
{
  hist.clear();
  fileLanes = [["t:a"], [], ["t:b"]];
  const before = copyLanes(fileLanes);
  const after = compactLanes([["t:a"], ["t:b"]]);
  pushLaneOp("移出谱面", before, after);
  ok(hist.undoEntries().length === 1, "删除轨进撤销栈");
  const op = hist.takeUndo() as ShowOp;
  fileLanes = copyLanes(op.beforeLanes);
  ok(j(fileLanes) === j([["t:a"], [], ["t:b"]]), "撤销恢复被删的轨（含中间空轨）", j(fileLanes));
}

// ⑤ 连续结构操作逐步回退
{
  hist.clear();
  const s0 = [["t:a"], ["t:b"]];
  const s1 = compactLanes([...s0, []]);                 // 新增空轨（落点）
  const s2 = compactLanes([...s1.slice(0, -1), ["t:c"]]); // 空轨里填入素材
  const s3 = compactLanes([["t:a"], ["t:c"]]);          // 删掉一条轨
  fileLanes = copyLanes(s0);
  pushLaneOp("新增空轨", s0, s1);
  pushLaneOp("加入素材", s1, s2);
  pushLaneOp("移出谱面", s2, s3);
  ok(hist.undoEntries().length === 3, "三次结构操作 = 三条撤销");
  fileLanes = copyLanes((hist.takeUndo() as ShowOp).beforeLanes);
  ok(j(fileLanes) === j(s2), "第一步撤销回到「填入素材前」", j(fileLanes));
  fileLanes = copyLanes((hist.takeUndo() as ShowOp).beforeLanes);
  ok(j(fileLanes) === j(s1), "第二步撤销回到「新增空轨」", j(fileLanes));
  fileLanes = copyLanes((hist.takeUndo() as ShowOp).beforeLanes);
  ok(j(fileLanes) === j(s0), "第三步撤销回到最初", j(fileLanes));
  ok(!hist.canUndo, "撤到底后不能再撤");
  ok(hist.redoEntries().length === 3, "三次撤销全部进了重做栈");
  fileLanes = copyLanes((hist.takeRedo() as ShowOp).afterLanes);
  ok(j(fileLanes) === j(s1), "重做第一步回到新增空轨", j(fileLanes));
}

// ⑥ 一次手势一条撤销：区间 + 轨道结构 attachLast
await (async () => {
  hist.clear();
  let note = "a";
  let lanes = [["t:a"], ["t:b"]];
  hist.pushGeneric({
    kind: "generic",
    label: "改存在区间",
    at: Date.now(),
    undo: () => { note = "a"; },
    redo: () => { note = "b"; },
  });
  const before = copyLanes(lanes);
  const after = compactLanes([["t:a"], ["t:b"], []]);
  const attached = hist.attachLast(
    () => { lanes = copyLanes(before); },
    () => { lanes = copyLanes(after); }
  );
  ok(attached, "attachLast 挂到刚记下的那一步");
  ok(hist.undoEntries().length === 1, "区间 + 结构仍只占一条撤销");
  const op = hist.takeUndo() as any;
  await op.undo(); // 模拟真实 undo 闭包：先区间、后轨道
  ok(note === "a" && j(lanes) === j([["t:a"], ["t:b"]]), "一次撤销同时回退区间与轨道结构", `${note} / ${j(lanes)}`);
  await op.redo();
  ok(note === "b" && j(lanes) === j([["t:a"], ["t:b"], []]), "一次重做同时恢复区间与轨道结构", `${note} / ${j(lanes)}`);
})();

// ⑦ 栈口径：上限 60、新操作清空重做
{
  hist.clear();
  for (let i = 0; i < 61; i++) pushLaneOp(`op${i}`, [["t:a"]], [["t:a"], []]);
  ok(hist.undoEntries().length === 60, "撤销栈上限 60", String(hist.undoEntries().length));
  ok(hist.undoEntries()[0].label === "op1", "超限时丢最早一条", hist.undoEntries()[0].label);
  hist.clear();
  pushLaneOp("op0", [["t:a"]], [["t:a"], []]);
  hist.takeUndo();
  ok(hist.redoEntries().length === 1, "撤销后重做栈有 1 条");
  pushLaneOp("op1", [["t:a"]], [["t:a"], []]);
  ok(hist.redoEntries().length === 0, "新操作清空重做栈");
}

console.log(fail ? `第 52 组：${pass} 项通过，${fail} 项失败` : `第 52 组：${pass} 项通过，0 项失败`);
if (fail) process.exitCode = 1;
