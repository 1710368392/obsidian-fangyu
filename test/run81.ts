// 第 81 组：叙事笔记 2.0（章节 / 导读 / 地点链接 / 深链）。
import { buildNarrativeMarkdown, type NarrativePlace } from "../src/export/narrative";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

const place = (name: string, weight: number, path = `地图场景/${name}.md`): NarrativePlace => ({
  name,
  path,
  hierarchy: `中国/${name}`,
  span: "200–210",
  weight,
});

{
  const md = buildNarrativeMarkdown({
    year: 208,
    storyName: "赤壁",
    now: new Date(2026, 10, 22),
    chapters: [
      {
        year: 184,
        text: "黄巾之乱",
        view: { lng: 114.3, lat: 34.1, zoom: 6 },
        places: [
          place("洛阳", 3),
          place("许都", 2),
          place("邺城", 1, "地图场景/三国/都邑/03-邺城.md"),
        ],
      },
      { year: 208, text: "赤壁", places: [place("赤壁之战", 2, "地图场景/三国/战事/09-赤壁之战.md")] },
    ],
    currentPlaces: [place("洛阳", 3), place("赤壁之战", 2, "地图场景/三国/战事/09-赤壁之战.md")],
  });

  ok(md.startsWith("---\n标签:\n  - 方舆\n  - 叙事"), "frontmatter 标签");
  ok(md.includes("年代: 208") && md.includes("故事: 赤壁") && md.includes("生成: 2026-11-22"), "frontmatter 元数据");
  ok(md.includes("# 赤壁 · 叙事"), "标题带故事名");
  ok(md.includes("## 专题导读"), "有专题导读");
  ok(md.includes("[[#01 · 184 · 黄巾之乱|01 · 184 · 黄巾之乱]]"), "导读用本笔记标题链接");
  ok(md.includes("[[#02 · 208 · 赤壁|02 · 208 · 赤壁]]"), "第二章节链接");
  ok(md.includes("obsidian://fangyu?year=184&center=114.3,34.1&zoom=6"), "章节深链带取景", md.split("\n").find((l) => l.includes("184")));
  ok(md.includes("obsidian://fangyu?year=208"), "没有取景时只带年份");
  ok(!md.includes("obsidian://fangyu?year=208&center"), "不会硬塞当前镜头");
  ok(md.includes("## 01 · 184 · 黄巾之乱"), "章节标题有序号");
  ok(md.includes("## 02 · 208 · 赤壁"), "第二章节标题");
  ok(md.includes("[在地图上看 184 年]"), "章节开头有回到地图的链接");
  ok(md.indexOf("洛阳") < md.indexOf("许都") && md.indexOf("许都") < md.indexOf("邺城"), "本章地点按权重排序");
  ok(md.includes("[[地图场景/洛阳|洛阳]] · 中国/洛阳"), "地点用笔记链接");
  ok(md.includes("[[地图场景/三国/都邑/03-邺城|邺城]]"), "路径去掉 .md");
}

{
  const many = Array.from({ length: 10 }, (_, i) => place(`地点${i}`, 10 - i));
  const md = buildNarrativeMarkdown({
    year: 200,
    chapters: [{ year: 200, text: "长章节", places: many }],
    currentPlaces: many,
    placeLimit: 3,
  });
  ok((md.match(/^- \[\[地图场景\//gm) ?? []).length === 3, "每章地点按上限截取", String((md.match(/^- \[\[地图场景\//gm) ?? []).length));
  ok(md.includes("另有 7 处未列出"), "截取后提示剩余数量");
  ok(md.includes("| 地点 | 层级 | 存续 | 笔记 | 地图 |"), "文末清单保留完整表格");
  const mapLinks = md.match(/\[地图\]\(obsidian:\/\/fangyu\?year=200&place=/g) ?? [];
  ok(mapLinks.length === 10, "清单每行都有地点深链", String(mapLinks.length));
  ok(md.includes("place=%E5%9C%B0%E7%82%B9"), "中文地名已 URL 编码");
  ok(!md.includes("place=地点"), "链接里不出现裸中文");
}

{
  const md = buildNarrativeMarkdown({
    year: 200,
    chapters: [],
    currentPlaces: [],
  });
  ok(md.includes("## 200 年"), "没有章节时退回单章");
  ok(!md.includes("## 专题导读"), "单章不硬造导读");
  ok(md.includes("没有任何地点存在"), "空年份有说明");
}

{
  const md = buildNarrativeMarkdown({
    year: 200,
    chapters: [{ year: 200, text: "甲|乙#丙]丁", places: [] }],
    currentPlaces: [],
  });
  ok(md.includes("## 01 · 200 · 甲 乙 丙 丁"), "章节标题过滤链接符号", md.split("\n").find((l) => l.startsWith("## 01")));
  ok(md.includes("[[#01 · 200 · 甲 乙 丙 丁|"), "导读锚点与标题一致");
  ok(!md.includes("甲|乙#丙]丁"), "原文符号不残留在标题里");
}

{
  const numbered = place("01-洛阳", 2, "地图场景/三国/都邑/01-洛阳.md");
  const md = buildNarrativeMarkdown({
    year: 184,
    chapters: [{ year: 184, text: "洛阳", places: [numbered] }],
    currentPlaces: [numbered],
  });
  ok(md.includes("[[地图场景/三国/都邑/01-洛阳|洛阳]]"), "地点显示名去掉文件编号", md.split("\n").find((l) => l.includes("- 洛阳")));
  ok(md.includes("| 洛阳 | 中国/01-洛阳"), "清单地点列也去掉编号");
  ok(md.includes("place=%E6%B4%9B%E9%98%B3&"), "深链地名用去编号后的名字");
}

console.log(`\n叙事笔记 2.0：${pass} 项通过，${fail} 项失败`);
if (fail) process.exit(1);
