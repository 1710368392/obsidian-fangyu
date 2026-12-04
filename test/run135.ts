// 第 135 组：标点本体改动（A1 精度/来源 · A2 稳定标识 · A4 时间线 · B2 名字档位）。
import { parsePlaceStyle, type Place } from "../src/index/placeIndex";
import { aliveInTimeline, nameInTimeline, placeTimeline, sourceInTimeline } from "../src/index/placeTimeline";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else { fail++; console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`); }
}

const place = (patch: Partial<Place>): Place => ({
  id: "p1", path: "p1.md", title: "p1", label: "p1", lat: 30, lng: 110, gLat: 30, gLng: 110,
  layer: "层", hierarchy: "", crs: "wgs84", start: null, end: null, tags: [], mtime: 0, ctime: 0,
  weight: 2, source: { key: "坐标", field: "coord", index: -1 },
  ...patch,
} as Place);

// ① B2：名字档位写入样式块
{
  ok(parsePlaceStyle({ 名字显示: "常显" })?.labelMode === "always", "常显解析");
  ok(parsePlaceStyle({ 名字显示: "选中" })?.labelMode === "selected", "选中解析");
  ok(parsePlaceStyle({ 名字显示: "隐藏" })?.labelMode === "never", "隐藏解析");
  ok(parsePlaceStyle({ 名字显示: "乱写" })?.labelMode == null, "非法值丢弃");
}

// ② A4 时间线：多段存在区间 + 名称沿革按年取
{
  const p = place({
    spans: [{ start: 100, end: 200 }, { start: 300, end: 400 }],
    nameChronicle: {
      rules: [
        { text: "旧名", start: 100, end: 200, raw: "旧名 @100..200", index: 1 },
        { text: "新名", start: 300, end: 400, raw: "新名 @300..400", index: 2 },
      ],
      issues: [], raw: "旧名 @100..200；新名 @300..400",
    },
  });
  ok(aliveInTimeline(p, 150) && !aliveInTimeline(p, 250) && aliveInTimeline(p, 350), "存在区间按段判断");
  ok(nameInTimeline(p, 150, "默认") === "旧名", "150 年取旧名");
  ok(nameInTimeline(p, 250, "默认") === "默认", "空档回落默认名");
  ok(nameInTimeline(p, 350, "默认") === "新名", "350 年取新名");
  const tl = placeTimeline(p);
  ok(tl.length === 2 && tl[0].name === "旧名" && tl[1].name === "新名", "时间线按段带名字");
}

// ③ A4：没写区间 = 一直存在；没写名字表 = 默认名
{
  const p = place({});
  ok(aliveInTimeline(p, 999) && sourceInTimeline(p, 999) === undefined, "空区间一直存在、无出处");
  ok(placeTimeline(p).length === 1 && placeTimeline(p)[0].from === null, "空区间给一段全长");
}

// ④ A1 精度 / A2 标识字段能挂在 place 上（解析入口由索引测试覆盖）
{
  const p = place({ coordPrecision: 1500, coordSource: "导入", uid: "abc123" });
  ok(p.coordPrecision === 1500 && p.coordSource === "导入" && p.uid === "abc123", "三字段保留");
}

console.log(`\nrun135: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
