// 第 54 组：片段区间覆盖语义（`ClipV1.range`）。
//
//  契约：range 为 null → 跟随素材笔记；任一端点写了 → 整段以片段为准；
//  拖轨 / 排序 / 改轨不得把手动覆盖弄丢；`null` 显式给回 = 恢复跟随。
//  场景用「素材 1200–1250 + 片段覆盖 1230–1250」与「range=null 跟随」两组。
import { clipRangeOf, effectiveRange, effectiveRangeAt, rangeOverrides } from "../src/show/effectiveRange";
import { keysToShowLanes, showClipRanges, showLaneKeys } from "../src/store/showStore";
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

const material = { start: 1200, end: 1250 };

// ① 两组基准：跟随 / 覆盖
{
  const follow = effectiveRange(material, null);
  ok(follow.start === 1200 && follow.end === 1250, "range=null 跟随素材 1200–1250", JSON.stringify(follow));
  ok(follow.overridden === false, "range=null 不算覆盖");
  ok(!rangeOverrides(null) && !rangeOverrides(undefined), "null / undefined 都不算覆盖");
  ok(!rangeOverrides({ start: null, end: null }), "两端全空也不覆盖");

  const cov = effectiveRange(material, { start: 1230, end: 1250 });
  ok(cov.start === 1230 && cov.end === 1250, "覆盖后有效区间 1230–1250", JSON.stringify(cov));
  ok(cov.overridden === true, "覆盖标记为 true");
}

// ② 单端覆盖：只写一端时，另一端不回落素材（整段以片段为准）
{
  const onlyStart = effectiveRange(material, { start: 1230, end: null });
  ok(onlyStart.start === 1230 && onlyStart.end === null, "只写 start：end 保持 null（不抄素材 1250）", JSON.stringify(onlyStart));
  const onlyEnd = effectiveRange(material, { start: null, end: 1240 });
  ok(onlyEnd.start === null && onlyEnd.end === 1240, "只写 end：start 保持 null", JSON.stringify(onlyEnd));
}

// ③ 约数标记跟着来源走
{
  const fuzzyMat = { start: 1200, end: 1250, fuzzyStart: true, fuzzyEnd: true };
  const follow = effectiveRange(fuzzyMat, null);
  ok(follow.fuzzyStart === true && follow.fuzzyEnd === true, "跟随素材时保留约数标记");
  const cov = effectiveRange(fuzzyMat, { start: 1230, end: 1250, fuzzyStart: false, fuzzyEnd: true });
  ok(cov.fuzzyStart === false && cov.fuzzyEnd === true, "覆盖时用片段自己的约数标记", JSON.stringify(cov));
}

// ④ 按 key 查覆盖：Map / 普通对象两种入参都给同一结果
{
  const map = new Map([["p:x", { start: 1230, end: 1250 }]]);
  const obj = { "p:x": { start: 1230, end: 1250 } };
  const a = effectiveRangeAt("p:x", material, map);
  const b = effectiveRangeAt("p:x", material, obj);
  ok(a.overridden && b.overridden && a.start === 1230 && b.start === 1230, "Map 与对象两种覆盖表同口径");
  const c = effectiveRangeAt("p:y", material, map);
  ok(c.start === 1200 && c.end === 1250 && !c.overridden, "没覆盖的 key 仍跟随素材");
}

// ⑤ clipRangeOf：两端都能落盘才算覆盖；全空回 null
{
  ok(clipRangeOf(null, null) === null, "两端空 → null");
  ok(clipRangeOf(Number.NaN, null) === null, "非法数字 → null");
  const r = clipRangeOf(1230, null, true, false);
  ok(r != null && r.start === 1230 && r.end === null && r.fuzzyStart === true && r.fuzzyEnd !== true, "单端 + 约数落盘形态", JSON.stringify(r));
}

// ⑥ showClipRanges 只收显式覆盖；null 片段不出现
{
  const show: ShowV1 = {
    schemaVersion: 1,
    kind: "fangyu.show",
    id: "s1",
    storyPath: "故事/甲.md",
    name: "甲",
    timebase: null,
    range: null,
    lanes: [
      {
        id: "lane-1",
        clips: [
          { id: "c1", key: "p:a", range: null },
          { id: "c2", key: "r:b", range: { start: 1230, end: 1250 } },
          { id: "c3", key: "t:c", range: { start: 1230, end: null, fuzzyStart: true } },
        ],
      },
    ],
  };
  const ranges = showClipRanges(show);
  ok(!ranges.has("p:a"), "null 片段不进覆盖表");
  ok(ranges.get("r:b")?.start === 1230 && ranges.get("r:b")?.end === 1250, "覆盖片段进表");
  ok(ranges.get("t:c")?.fuzzyStart === true, "约数标记随片段保留");
  ok(ranges.size === 2, "覆盖表只 2 条", String(ranges.size));
}

// ⑦ 拖轨 / 排序不丢覆盖；显式 null 恢复跟随；新片段不批量抄素材区间
{
  const prev: LaneV1[] = [
    { id: "lane-1", clips: [{ id: "c1", key: "p:a", range: { start: 1230, end: 1250 } }] },
    { id: "lane-2", clips: [{ id: "c2", key: "p:b", range: null }] },
  ];
  const reordered = keysToShowLanes([["p:b"], ["p:a"]], prev);
  ok(reordered[0].clips[0].range == null, "原来的 null 仍是 null");
  ok(reordered[1].clips[0].range?.start === 1230, "换轨后覆盖仍在", JSON.stringify(reordered[1].clips[0]));

  const restored = keysToShowLanes([["p:a"], ["p:b"]], prev, { "p:a": null });
  ok(restored[0].clips[0].range == null, "显式 null = 恢复跟随笔记");

  const changed = keysToShowLanes([["p:a"]], prev, { "p:a": { start: 1200, end: 1230 } });
  ok(changed[0].clips[0].range?.start === 1200 && changed[0].clips[0].range?.end === 1230, "显式覆盖改写片段");

  const fresh = keysToShowLanes([["p:a", "p:new"]], prev);
  const added = fresh[0].clips.find((c) => c.key === "p:new");
  ok(added?.range === null, "新加入的片段 range=null（不抄素材区间）", JSON.stringify(added));
  ok(added?.id === "cl:p:new#0", "新片段 id 是确定性的");
}

// ⑧ 迁移兼容：整场轨道读出来还是同一个矩阵
{
  const show: ShowV1 = {
    schemaVersion: 1,
    kind: "fangyu.show",
    id: "s2",
    storyPath: "故事/乙.md",
    name: "乙",
    timebase: null,
    range: null,
    lanes: [
      { id: "lane-1", clips: [{ id: "c1", key: "p:a", range: null }] },
      { id: "lane-2", clips: [{ id: "c2", key: "r:b", range: null }, { id: "c3", key: "t:c", range: null }] },
    ],
  };
  ok(JSON.stringify(showLaneKeys(show)) === JSON.stringify([["p:a"], ["r:b", "t:c"]]), "轨道矩阵原样读出");
  ok(showClipRanges(show).size === 0, "全 null 的旧文件没有覆盖项");
}

console.log(fail ? `第 54 组：${pass} 项通过，${fail} 项失败` : `第 54 组：${pass} 项通过，0 项失败`);
if (fail) process.exitCode = 1;
