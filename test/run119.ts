// 第 119 组：本场片段显隐（ClipV1.hidden）——只认演出册，不读图层面板。
//
//  契约：① 只有 hidden === true 的片段进表；② 拖轨 / 改区间不丢；
//  ③ 写回只改自己的片段，on=false 删字段保持文件干净；④ 不碰其他片段与轨序。
import { TFile } from "obsidian";
import { keysToShowLanes, showClipHidden, writeShowClipHidden } from "../src/store/showStore";
import { showFileRelPath, type LaneV1, type ShowV1 } from "../src/core/schema/types";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else { fail++; console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`); }
}

function showWith(lanes: LaneV1[]): ShowV1 {
  return {
    schemaVersion: 1,
    kind: "fangyu.show",
    id: "s-hidden",
    storyPath: "故事/显隐.md",
    name: "显隐",
    timebase: null,
    range: null,
    lanes,
  };
}

// ① 只有显式 true 的片段被读出
{
  const hidden = showClipHidden(showWith([{
    id: "lane-1",
    clips: [
      { id: "c1", key: "p:a", range: null, hidden: true },
      { id: "c2", key: "r:b", range: null, hidden: false },
      { id: "c3", key: "t:c", range: null },
    ],
  }]));
  ok(hidden["p:a"] === true, "hidden=true 的片段被读出");
  ok(!("r:b" in hidden), "hidden=false 不算隐藏");
  ok(!("t:c" in hidden), "没有 hidden 字段的不算隐藏");
  ok(Object.keys(hidden).length === 1, "只有一条隐藏");
}

// ② 空演出 / 拖轨 / 改区间都保持正确
{
  ok(Object.keys(showClipHidden(showWith([]))).length === 0, "空演出没有隐藏素材");
  const prev = showWith([{ id: "lane-1", clips: [{ id: "c1", key: "p:a", range: null, hidden: true }] }]).lanes;
  const moved = keysToShowLanes([["p:a"]], prev);
  ok(moved[0].clips[0].hidden === true, "拖轨后 hidden 保留");
  const ranged = keysToShowLanes([["p:a"]], prev, { "p:a": { start: 1200, end: 1250 } });
  ok(showClipHidden(showWith(ranged))["p:a"] === true, "改区间后 hidden 仍生效");
}

// ③ 写回：只改目标片段；on=false 删字段；轨序与其他片段不动
{
  const path = showFileRelPath("s-hidden");
  const show = showWith([{
    id: "lane-1",
    clips: [
      { id: "c1", key: "p:a", range: null },
      { id: "c2", key: "r:b", range: null, hidden: true },
    ],
  }, { id: "lane-2", clips: [{ id: "c3", key: "t:c", range: null }] }]);
  let text = JSON.stringify(show);
  const file = new TFile() as any;
  file.path = path;
  const app: any = {
    vault: {
      getAbstractFileByPath: (p: string) => (p === path ? file : null),
      read: async () => text,
      modify: async (_f: unknown, t: string) => { text = t; },
      create: async () => {},
    },
  };
  const index: any = { storyMap: { "故事/显隐.md": "s-hidden" } };

  const on = await writeShowClipHidden(app, index, "故事/显隐.md", "p:a", true);
  ok(on.ok, "写回成功");
  const afterOn = JSON.parse(text) as ShowV1;
  ok(showClipHidden(afterOn)["p:a"] === true, "目标片段已隐藏");
  ok(showClipHidden(afterOn)["r:b"] === true, "别的隐藏片段不受影响");
  ok(afterOn.lanes.length === 2 && afterOn.lanes[1].clips[0].key === "t:c", "轨序与其他轨不动");

  const off = await writeShowClipHidden(app, index, "故事/显隐.md", "p:a", false);
  ok(off.ok, "取消隐藏写回成功");
  const afterOff = JSON.parse(text) as ShowV1;
  ok(!("p:a" in showClipHidden(afterOff)), "取消后字段被删除，不留 false");
  ok(!("hidden" in (afterOff.lanes[0].clips[0] as any)), "文件里 hidden 键已移除");

  const missing = await writeShowClipHidden(app, index, "故事/显隐.md", "p:zzz", true);
  ok(missing.ok && showClipHidden(JSON.parse(text) as ShowV1)["p:zzz"] === undefined, "写不存在的 key 不产生幽灵条目");

  const noMap = await writeShowClipHidden(app, { storyMap: {} } as any, "故事/显隐.md", "p:a", true);
  ok(!noMap.ok && noMap.issue?.code === "mapping-missing", "没有映射时拒绝写入并报因");
}

console.log(fail ? `第 119 组：${pass} 项通过，${fail} 项失败` : `第 119 组：${pass} 项通过，0 项失败`);
if (fail) process.exitCode = 1;
