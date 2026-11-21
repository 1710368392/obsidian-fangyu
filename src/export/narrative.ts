/** 叙事笔记 2.0：把演出文字排成带章节、地点链接和深链的 Markdown。
 *
 *  纯函数：不读盘、不写盘；调用方把「这一章在场的地点」和当前年代清单准备好。
 *  深链沿用 core/deepLink 的协议，不新增格式。
 */
import { buildDeepLink } from "../core/deepLink";
import { formatYearShort } from "../core/geo/year";

export interface NarrativePlace {
  name: string;
  path: string;
  hierarchy?: string;
  /** 已格式化的存续区间 */
  span?: string;
  weight?: number;
}

export interface NarrativeChapter {
  year: number;
  text: string;
  /** 文字素材自己的取景；没有就只带年份 */
  view?: { lat: number; lng: number; zoom: number } | null;
  /** 这一章在场的地点（builder 会排序并按上限截取） */
  places: NarrativePlace[];
}

export interface NarrativeInput {
  /** 文末「当年存在清单」的年份 */
  year: number;
  storyName?: string | null;
  chapters: NarrativeChapter[];
  /** 当年全部在场地点（文末清单用） */
  currentPlaces: NarrativePlace[];
  now?: Date;
  /** 每章最多列多少个地点，默认 8 */
  placeLimit?: number;
}

const headingSafe = (s: string): string =>
  String(s ?? "")
    .replace(/[#[\]|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** 文件名常带 `01-洛阳` 的编号；叙事里只留地名。 */
const displayName = (s: string): string => {
  const raw = String(s ?? "").trim();
  return raw.replace(/^\s*\d+\s*[-–—·.、_]\s*/, "").trim() || raw;
};

const noteTarget = (path: string): string => String(path ?? "").replace(/\.md$/i, "");

const placeLink = (p: NarrativePlace): string => `[[${noteTarget(p.path)}|${displayName(p.name)}]]`;

const byImportance = (a: NarrativePlace, b: NarrativePlace): number =>
  (b.weight ?? 0) - (a.weight ?? 0) || a.name.localeCompare(b.name, "zh");

function chapterHeading(index: number, ch: NarrativeChapter): string {
  const yr = formatYearShort(ch.year);
  const text = headingSafe(ch.text);
  return `${String(index + 1).padStart(2, "0")} · ${yr}${text ? ` · ${text}` : ""}`;
}

function chapterLink(ch: NarrativeChapter): string {
  return buildDeepLink({
    year: ch.year,
    center: ch.view ? { lng: ch.view.lng, lat: ch.view.lat } : null,
    zoom: ch.view?.zoom ?? null,
  });
}

function placeDeepLink(p: NarrativePlace, year: number): string {
  return buildDeepLink({ year, place: displayName(p.name), path: p.path });
}

/** 生成整篇叙事笔记；调用方负责路径与写盘。 */
export function buildNarrativeMarkdown(input: NarrativeInput): string {
  const now = input.now ?? new Date();
  const iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const story = (input.storyName ?? "").trim();
  const yearText = formatYearShort(input.year);
  const limit = Math.max(1, input.placeLimit ?? 8);
  const chapters = input.chapters.slice().sort((a, b) => a.year - b.year);
  const title = story ? `${story} · 叙事` : `${yearText} 年叙事`;

  const lines: string[] = [
    "---",
    "标签:",
    "  - 方舆",
    "  - 叙事",
    `年代: ${input.year}`,
    ...(story ? [`故事: ${story}`] : []),
    `生成: ${iso}`,
    "---",
    "",
    `# ${title}`,
    "",
    "> 由方舆按演出文字导出。章节标题旁的「地图」会回到对应年代与取景；文末清单的「地图」会带上该地点。",
    "",
  ];

  if (chapters.length) {
    lines.push("## 专题导读", "");
    chapters.forEach((ch, i) => {
      const heading = chapterHeading(i, ch);
      lines.push(`- [[#${heading}|${heading}]] · [地图](${chapterLink(ch)})`);
    });
    lines.push("");
  } else {
    lines.push(`## ${yearText} 年`, "");
  }

  chapters.forEach((ch, i) => {
    const heading = chapterHeading(i, ch);
    lines.push(`## ${heading}`, "");
    lines.push(`[在地图上看 ${formatYearShort(ch.year)} 年](${chapterLink(ch)})`, "");
    const sorted = ch.places.slice().sort(byImportance);
    const shown = sorted.slice(0, limit);
    if (shown.length) {
      lines.push(`**本章在场** · ${sorted.length} 处`, "");
      for (const p of shown) lines.push(`- ${placeLink(p)}${p.hierarchy ? ` · ${p.hierarchy}` : ""}`);
      if (sorted.length > shown.length) lines.push(`- 另有 ${sorted.length - shown.length} 处未列出，点上方「地图」看当年全部`);
      lines.push("");
    }
  });

  lines.push(`## 当年存在清单 · ${yearText} 年`, "");
  if (!input.currentPlaces.length) {
    lines.push("（这一年，地图上没有任何地点存在）", "");
  } else {
    lines.push("| 地点 | 层级 | 存续 | 笔记 | 地图 |", "|---|---|---|---|---|");
    for (const p of input.currentPlaces.slice().sort(byImportance)) {
      lines.push(
        `| ${displayName(p.name)} | ${p.hierarchy || "—"} | ${p.span || "—"} | ${placeLink(p)} | [地图](${placeDeepLink(p, input.year)}) |`
      );
    }
    lines.push("");
  }
  lines.push("> 由方舆按时间轴导出，可直接改动。", "");
  return lines.join("\n");
}
