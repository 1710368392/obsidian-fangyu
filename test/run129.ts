// 第 129 组：音效库清单与本场音效读取。
import { existsSync } from "node:fs";
import path from "node:path";
import { SOUND_CATEGORIES, SOUND_LIBRARY, soundEntryOf, soundsByCategory } from "../src/audio/soundLibrary";
import { showSoundsOf } from "../src/store/showStore";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else { fail++; console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`); }
}

// ① 库清单：id 唯一、分类合法、文件真的在 data/audio
{
  ok(new Set(SOUND_LIBRARY.map((s) => s.id)).size === SOUND_LIBRARY.length, "音效 id 不重复");
  const badCat = SOUND_LIBRARY.filter((s) => !(SOUND_CATEGORIES as readonly string[]).includes(s.category));
  ok(badCat.length === 0, "分类都在清单里", badCat.map((s) => s.id).join(","));
  const missing = SOUND_LIBRARY.filter((s) => !existsSync(path.join("data", "audio", s.file)));
  ok(missing.length === 0, "库文件已生成", missing.map((s) => s.file).join(","));
  ok(soundEntryOf("city")?.category === "都邑" && soundEntryOf("nope") === null, "按 id 取条目");
  ok(soundsByCategory("交战").length >= 2, "分类下有多个条目");
}

// ② 本场音效：坏项丢掉、排序、增益夹取
{
  const show = {
    schemaVersion: 1 as const,
    kind: "fangyu.show" as const,
    id: "s1",
    storyPath: "a.md",
    name: "a",
    timebase: null,
    range: null,
    lanes: [],
    extensions: { sounds: [
      { id: "b", at: 200, soundId: "battle", gain: 9 },
      { id: "a", at: 190, soundId: "city" },
      { at: 180, soundId: "pass" },
      { id: "bad", at: "x", soundId: "city" },
      { id: "bad2", at: 170 },
    ] },
  };
  const cues = showSoundsOf(show as never);
  ok(cues.length === 3, "只留合法项");
  ok(cues[0].at === 180 && cues[1].at === 190 && cues[2].at === 200, "按年份排序");
  ok(cues[2].gain === 2, "增益夹到 2");
  ok(cues[0].id === "snd_pass_180", "缺 id 自动补");
  ok(showSoundsOf(null) .length === 0, "没有演出是空表");
  ok(showSoundsOf({ extensions: { sounds: [] } } as never).length === 0, "空表返回空");
}

console.log(fail ? `第 129 组：${pass} 项通过，${fail} 项失败` : `第 129 组：${pass} 项通过，0 项失败`);
if (fail) process.exitCode = 1;
