// 第 77 组：方舆深链（obsidian://fangyu?year=&place=&center=&zoom=）。
import { buildDeepLink, parseDeepLinkParams } from "../src/core/deepLink";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

{
  const link = buildDeepLink({
    year: 208,
    place: "赤壁",
    path: "地图场景/三国/战事/09-赤壁之战.md",
    center: { lng: 113.9293123, lat: 29.7224567 },
    zoom: 6.237,
  });
  ok(link.startsWith("obsidian://fangyu?"), "协议前缀", link);
  ok(link.includes("year=208"), "年份", link);
  ok(link.includes("place=%E8%B5%A4%E5%A3%81"), "地名 URL 编码", link);
  ok(link.includes("path=%E5%9C%B0%E5%9B%BE"), "路径 URL 编码", link);
  ok(link.includes("center=113.92931,29.72246"), "镜头保留五位", link);
  ok(link.includes("zoom=6.24"), "缩放保留两位", link);

  const parsed = parseDeepLinkParams(Object.fromEntries(new URL(link).searchParams));
  ok(parsed.year === 208, "解析年份", String(parsed.year));
  ok(parsed.place === "赤壁", "解析地名", String(parsed.place));
  ok(parsed.path === "地图场景/三国/战事/09-赤壁之战.md", "解析路径", String(parsed.path));
  ok(parsed.center?.lng === 113.92931 && parsed.center?.lat === 29.72246, "解析镜头", JSON.stringify(parsed.center));
  ok(parsed.zoom === 6.24, "解析缩放", String(parsed.zoom));
}

{
  const link = buildDeepLink({ year: -403, place: "  晋阳  ", path: "a\\b\\c.md" });
  const parsed = parseDeepLinkParams(Object.fromEntries(new URL(link).searchParams));
  ok(parsed.year === -403, "公元前年份", String(parsed.year));
  ok(parsed.place === "晋阳", "地名去空白", String(parsed.place));
  ok(parsed.path === "a/b/c.md", "路径统一斜杠", String(parsed.path));
  ok(!("center" in parsed) && !("zoom" in parsed), "未给的镜头不出现");
}

{
  const parsed = parseDeepLinkParams({
    year: "abc",
    place: " ",
    center: "200,10",
    zoom: "0",
  });
  ok(parsed.year === undefined, "非法年份忽略");
  ok(parsed.place === undefined, "空地名忽略");
  ok(parsed.center === undefined, "越界镜头忽略");
  ok(parsed.zoom === undefined, "零缩放忽略");
}

{
  const parsed = parseDeepLinkParams({ center: "113.9,29.7", zoom: "6", extra: "x" });
  ok(parsed.center?.lng === 113.9 && parsed.center?.lat === 29.7, "合法镜头");
  ok(parsed.zoom === 6, "合法缩放");
  ok(!("extra" in parsed), "未知键忽略");
}

{
  ok(buildDeepLink({}) === "obsidian://fangyu", "空参数只给协议根");
  const noYear = parseDeepLinkParams({ place: "赤壁" });
  ok(noYear.year === undefined && noYear.place === "赤壁", "只给地名也能解析");
}

console.log(`\n深链：${pass} 项通过，${fail} 项失败`);
if (fail) process.exit(1);
