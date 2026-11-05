// 第 51 组：本场章节年份推导 + 路线缺站占位（只读，不改笔记）。
//
//  ① 章节年份 = 演出文字素材起年去重升序；空素材返回空数组（调用方回退手填）。
//  ② 缺站占位保留原始序号与原文，位置与笔记停靠行对齐，后续站不再错位。
import { missingStopSlot, rawStopText } from "../src/index/placeIndex";
import { chapterYearsFrom } from "../src/export/exporters";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`);
  }
}

// ① 章节年份
{
  const years = chapterYearsFrom([{ from: 220 }, { from: 184 }, { from: 208 }, { from: 200 }, { from: 184 }]);
  ok(years.join(",") === "184,200,208,220", "章节年份去重升序", years.join(","));
  ok(chapterYearsFrom([]).length === 0, "没有文字素材时返回空数组");
}

// ② 缺站占位
{
  const s = missingStopSlot({ 名称: "不存在的城" }, 2);
  ok(s.kind === "missing", "缺站 kind=missing");
  ok(s.srcIndex === 2, "缺站保留原始序号");
  ok(s.name === "不存在的城" && s.raw === "不存在的城", "缺站保留原文", s.raw);
  const str = missingStopSlot("[[不存在]] | 184", 0);
  ok(str.raw === "[[不存在]] | 184" && str.srcIndex === 0, "字符串缺站保留整行原文");
  ok(rawStopText("") === "", "空串原文原样返回");
  ok(rawStopText(42) === "42", "非字符串原文可展示");
  const slots = [missingStopSlot("缺甲", 0), missingStopSlot("缺乙", 1)];
  ok(slots.map((x) => x.srcIndex).join(",") === "0,1", "多缺站序号连续不错位");
}

console.log(fail ? `第 51 组：${pass} 项通过，${fail} 项失败` : `第 51 组：${pass} 项通过，0 项失败`);
if (fail) process.exitCode = 1;
