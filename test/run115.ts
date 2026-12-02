// 第 115 组：片段级时间差分开关（`ClipV1.extensions.ghost`）。
//
//  契约：只有 extensions.ghost === true 的素材进 ghostKeys；
//  未设置 / false 不受影响；拖轨 / 排序 / 改区间不得把开关弄丢。
import { keysToShowLanes, showClipGhosts, showClipRanges } from "../src/store/showStore";
import type { LaneV1, ShowV1 } from "../src/core/schema/types";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`);
  }
}

function showWith(lanes: LaneV1[]): ShowV1 {
  return {
    schemaVersion: 1,
    kind: "fangyu.show",
    id: "s-ghost",
    storyPath: "故事/差分.md",
    name: "差分",
    timebase: null,
    range: null,
    lanes,
  };
}

// ① 只有显式 true 的片段被读出
{
  const show = showWith([
    {
      id: "lane-1",
      clips: [
        { id: "c1", key: "p:a", range: null, extensions: { ghost: true } },
        { id: "c2", key: "r:b", range: null, extensions: { ghost: false } },
        { id: "c3", key: "r:c", range: null },
        { id: "c4", key: "p:d", range: null, extensions: { other: 1 } },
      ],
    },
  ]);
  const keys = showClipGhosts(show);
  ok(keys.has("p:a"), "ghost=true 的片段被读出");
  ok(!keys.has("r:b"), "ghost=false 不算开");
  ok(!keys.has("r:c"), "没有 extensions 的片段不算开");
  ok(!keys.has("p:d"), "extensions 里有别的键但没 ghost 的不算开");
  ok(keys.size === 1, "只有一条开差分");
}

// ② 纯浏览（没有演出）不提供差分：空 lanes → 空集合
{
  const show = showWith([]);
  ok(showClipGhosts(show).size === 0, "空演出没有差分素材");
}

// ③ 拖轨 / 重排保留 extensions.ghost
{
  const prev = showWith([
    {
      id: "lane-1",
      clips: [
        { id: "c1", key: "p:a", range: null, extensions: { ghost: true } },
        { id: "c2", key: "r:b", range: null },
      ],
    },
  ]).lanes;
  const moved = keysToShowLanes([["r:b"], ["p:a"]], prev);
  const rebuilt = showWith(moved);
  const keys = showClipGhosts(rebuilt);
  ok(keys.has("p:a"), "拖到另一轨后 ghost 仍在");
  ok(!keys.has("r:b"), "未开差分的片段没有被误开");
  ok(moved[1].clips[0].extensions?.ghost === true, "扩展字段本身保留在原片段上");
}

// ④ 改区间保留 extensions.ghost
{
  const prev = showWith([
    { id: "lane-1", clips: [{ id: "c1", key: "p:a", range: null, extensions: { ghost: true } }] },
  ]).lanes;
  const withRange = keysToShowLanes([["p:a"]], prev, { "p:a": { start: 1200, end: 1250 } });
  ok(withRange[0].clips[0].extensions?.ghost === true, "区间覆盖后 ghost 不丢");
  ok(showClipRanges(showWith(withRange)).get("p:a")?.start === 1200, "区间本身也正确写入");
}

// ⑤ 扩展字段里别的键不被 ghost 写回冲掉（往返形态）
{
  const clip = { id: "c1", key: "p:a" as const, range: null, extensions: { ghost: true, note: "keep" } };
  const prev = showWith([{ id: "lane-1", clips: [clip] }]).lanes;
  const again = keysToShowLanes([["p:a"]], prev);
  ok(again[0].clips[0].extensions?.note === "keep", "其他扩展键原样保留");
  ok(again[0].clips[0].extensions?.ghost === true, "ghost 键同时保留");
}

console.log(fail ? `第 115 组：${pass} 项通过，${fail} 项失败` : `第 115 组：${pass} 项通过，0 项失败`);
if (fail) process.exitCode = 1;
