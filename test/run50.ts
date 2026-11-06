// 第 50 组：演出改动的撤销栈 + 关闭 v1 后的只读/写回清单。
//
//  ① 一次操作一条撤销项，连续三次改动可逐步回退到初始态，再逐步重做回来；
//  ② 撤销项带「哪一场 + 改前改后矩阵」，栈上限 60 与其它类型一致，新操作清空重做；
//  ③ 关闭开关 + 有 v1 记录 = 只读；无 v1 记录不锁；状态栏文案与写回清单只算真有轨道的场次。
import { EditHistory, type ShowOp } from "../src/edit/history";
import { offModeStatusText, shouldLockShowEdits, writeBackRows } from "../src/store/showGuard";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`);
  }
}

// ① 三次改动 → 三次撤销（同一段里顺带验证结构化字段）
{
  const history = new EditHistory({} as any);
  let state: string[][] = [["a"], ["b"]];
  const snapshots: string[] = [];
  const record = (label: string, after: string[][]) => {
    const before = state.map((l) => [...l]);
    const op: ShowOp = {
      kind: "show",
      label,
      at: Date.now(),
      storyPath: "故事.md",
      showId: "s_demo",
      beforeLanes: before,
      afterLanes: after.map((l) => [...l]),
      undo: () => {
        state = before.map((l) => [...l]);
        snapshots.push("u:" + JSON.stringify(state));
      },
      redo: () => {
        state = after.map((l) => [...l]);
        snapshots.push("r:" + JSON.stringify(state));
      },
    };
    history.pushShow(op);
    state = after.map((l) => [...l]);
  };

  record("上移轨道", [["b"], ["a"]]);
  record("加素材", [["b"], ["a", "c"]]);
  record("再上移", [["b", "c"], ["a"]]);
  ok(history.undoEntries().length === 3, "三次改动 = 三条撤销项", String(history.undoEntries().length));
  ok(
    history.undoEntries().map((o) => o.label).join(",") === "上移轨道,加素材,再上移",
    "撤销项按发生顺序排列"
  );

  const first = history.undoEntries()[0] as ShowOp;
  ok(first.storyPath === "故事.md" && first.showId === "s_demo", "撤销项记住哪一场");
  ok(JSON.stringify(first.beforeLanes) === JSON.stringify([["a"], ["b"]]), "撤销项记住改前矩阵");

  (history.takeUndo() as ShowOp | null)?.undo();
  (history.takeUndo() as ShowOp | null)?.undo();
  (history.takeUndo() as ShowOp | null)?.undo();
  ok(JSON.stringify(state) === JSON.stringify([["a"], ["b"]]), "连续撤销三次回到初始态", JSON.stringify(state));
  ok(history.redoEntries().length === 3, "撤销后三条进入重做栈", String(history.redoEntries().length));

  (history.takeRedo() as ShowOp | null)?.redo();
  ok(JSON.stringify(state) === JSON.stringify([["b"], ["a"]]), "重做第 1 步回到第一次改动后");
  (history.takeRedo() as ShowOp | null)?.redo();
  (history.takeRedo() as ShowOp | null)?.redo();
  ok(JSON.stringify(state) === JSON.stringify([["b", "c"], ["a"]]), "再重做两步回到最新态");

  record("d", [["a"], ["b", "c"]]);
  ok(!history.canRedo, "新操作后重做栈被清空");

  // 上限 60
  const h2 = new EditHistory({} as any);
  for (let i = 0; i < 65; i++) {
    h2.pushShow({
      kind: "show",
      label: `op${i}`,
      at: i,
      storyPath: "故事.md",
      beforeLanes: [],
      afterLanes: [[String(i)]],
      undo: () => {},
      redo: () => {},
    });
  }
  ok(h2.undoEntries().length === 60, "上限仍为 60", String(h2.undoEntries().length));
  ok(h2.undoEntries()[0].label === "op5", "超限丢最旧的 5 条", h2.undoEntries()[0].label);
}

// ② 关闭 v1 的只读判定与写回清单
{
  ok(!shouldLockShowEdits(undefined, true), "开关默认开启：不锁");
  ok(!shouldLockShowEdits(true, true), "开关开启：不锁");
  ok(shouldLockShowEdits(false, true), "开关关闭 + 有 v1 记录：只读");
  ok(shouldLockShowEdits(false, false), "开关关闭：一律只读（笔记 轨道: 只读回退）");

  ok(offModeStatusText(0, 0) === "", "没有演出文件：状态栏不打扰");
  const text = offModeStatusText(3, 2);
  ok(text.includes("3 场") && text.includes("只读") && text.includes("2 场比笔记新"), "关闭状态文案带场次与新旧提示", text);

  const rows = writeBackRows([
    { path: "a.md", lanes: [["x"], [], ["y", "z"]] },
    { path: "b.md", lanes: [] },
  ]);
  ok(rows.length === 1, "空场不进入写回清单", String(rows.length));
  ok(rows[0].laneCount === 2 && rows[0].clipCount === 3, "写回清单统计非空轨与素材数");
}

console.log(`第 50 组：撤销栈与关闭开关守卫（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
