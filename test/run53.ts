// 第 53 组：末尾落点空轨的读取容忍度（磁盘上 0..n 条尾部空轨都合法）。
//
//  契约：读取端一律 compactLanes；末尾空轨只作拖拽落点，不承载渲染/播放假设。
//  首次迁移的「5 轨无尾」、模板新建、打包副本与「6 轨有尾」读入后必须逐项相同，
//  这样两类文件并存不需要一次性归一化。
import { compactLanes } from "../src/core/scene/lanes";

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

// ① 5 轨无尾 vs 6 轨有尾：读入后逐项相同
{
  const noTail = [["t:a"], ["t:b"], ["t:c"], ["t:d"], ["t:e"]];
  const withTail = [...noTail.map((lane) => [...lane]), []];
  const a = compactLanes(noTail);
  const b = compactLanes(withTail);
  ok(a.length === 6, "5 轨无尾读入补成 6 轨", j(a));
  ok(b.length === 6, "6 轨有尾保持 6 轨", j(b));
  ok(a.length === b.length, "无尾矩阵读取后的 n 与有尾版本一致", String(a.length));
  ok(j(a) === j(b), "两类文件读入结果逐项相同", `${j(a)} vs ${j(b)}`);
  ok(a[5].length === 0, "末尾那一行是空落点", j(a[5]));
  ok(a.slice(0, 5).every((lane, i) => j(lane) === j(noTail[i])), "前 5 轨内容与顺序不变");
  ok(j(noTail) === j([["t:a"], ["t:b"], ["t:c"], ["t:d"], ["t:e"]]), "compactLanes 不改动入参");
}

// ② 0 轨：也只得到一条空轨（新场至少有一处可落）
{
  const clean = compactLanes([]);
  ok(clean.length === 1 && clean[0].length === 0, "compactLanes([]) 只得到一条空轨", j(clean));
  ok(j(clean) === j(compactLanes([[], []])), "全空矩阵与 0 轨归一成同一结果", j(compactLanes([[], []])));
}

// ③ 中间空轨保留；末尾多条空轨压成一条
{
  const keepMid = compactLanes([["t:a"], [], ["t:b"], []]);
  ok(
    keepMid.length === 4 && keepMid[1].length === 0 && keepMid[3].length === 0,
    "中间空轨保留、末尾只留一条",
    j(keepMid)
  );
  const manyTail = compactLanes([["t:a"], ["t:b"], [], [], []]);
  ok(manyTail.length === 3 && manyTail[2].length === 0, "末尾三条空轨压成一条", j(manyTail));
  ok(j(manyTail) === j(compactLanes([["t:a"], ["t:b"]])), "多条尾空轨与无尾归一成同一结果");
}

console.log(fail ? `第 53 组：${pass} 项通过，${fail} 项失败` : `第 53 组：${pass} 项通过，0 项失败`);
if (fail) process.exitCode = 1;
