// 第 87 组：历史政区 v2 包（中国历代 + 世界粗粒度）的校验、年份解析与蒙版清洗。
import fs from "node:fs";
import {
  clampHistoryYear,
  diffKeyframes,
  frameIndex,
  ghostFeaturesOf,
  historyFeatureNameAt,
  historyScopeOf,
  historyYearLabel,
  isHistoryPack,
  nextKeyframe,
  periodAt,
  prevKeyframe,
  resolveKeyframe,
  type HistoryFeature,
  type HistoryKeyframe,
  type HistoryPack,
} from "../src/history/pack";
import { pushMaskPoint, sanitizeMaskStroke, sanitizeMasks } from "../src/history/mask";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

const minimal = {
  id: "x",
  name: "X",
  version: 1,
  bounds: { west: 90, east: 130, south: 15, north: 50 },
  range: { from: -500, to: -200 },
  defaultYear: -400,
  periods: [{ name: "测试", from: -500, to: -200 }],
  keyframes: [
    {
      year: -400,
      label: "前400",
      features: [
        {
          id: "a",
          name: "甲",
          kind: "state",
          color: "#aabbcc",
          rings: [[100, 30, 110, 30, 110, 40]],
          label: [105, 35],
        },
      ],
    },
  ],
};
ok(isHistoryPack(minimal), "v1 包继续兼容");
ok(isHistoryPack({ ...minimal, version: 2 }), "v2 包通过");
ok(!isHistoryPack({ ...minimal, version: 3 }), "拒绝不支持的版本");
ok(!isHistoryPack({ ...minimal, keyframes: [] }), "拒绝空关键帧");
ok(!isHistoryPack({ ...minimal, bounds: { west: 130, east: 90, south: 0, north: 1 } }), "拒绝反向 bounds");
const badRing = JSON.parse(JSON.stringify(minimal));
badRing.keyframes[0].features[0].rings = [[100, 30, 110]];
ok(!isHistoryPack(badRing), "拒绝不足三点的环");
const badColor = JSON.parse(JSON.stringify(minimal));
badColor.keyframes[0].features[0].color = "red";
ok(!isHistoryPack(badColor), "拒绝非 hex 颜色");
const dashdot = JSON.parse(JSON.stringify(minimal));
dashdot.keyframes[0].features[0].line = "dashdot";
ok(isHistoryPack(dashdot), "接受点划线义");
const untilPack = { ...minimal, keyframes: [{ ...minimal.keyframes[0], until: -350 }] };
ok(isHistoryPack(untilPack), "接受 until");

// v3 可选元数据：阶段 / 变化类型 / 出处 / 要素分段名；旧包不受影响。
const metaPack = JSON.parse(JSON.stringify(minimal));
metaPack.keyframes[0].stage = "测试阶段";
metaPack.keyframes[0].change = "expand";
metaPack.keyframes[0].sources = [{ name: "《测试志》", license: "公版", note: "示意" }];
ok(isHistoryPack(metaPack), "接受 stage / change / sources");
const badChange = JSON.parse(JSON.stringify(metaPack));
badChange.keyframes[0].change = "war";
ok(!isHistoryPack(badChange), "拒绝未知 change");
const badSource = JSON.parse(JSON.stringify(metaPack));
badSource.keyframes[0].sources = [{ name: "无许可" }];
ok(!isHistoryPack(badSource), "出处必须有 name 与 license");
const namedPack = JSON.parse(JSON.stringify(minimal));
namedPack.keyframes[0].features[0].names = [
  { name: "甲", from: -500, to: -400 },
  { name: "乙", from: -400, to: -300 },
];
ok(isHistoryPack(namedPack), "接受要素分段名");
const named = namedPack.keyframes[0].features[0];
ok(historyFeatureNameAt(named, -450) === "甲", "分段名：区间内取甲");
ok(historyFeatureNameAt(named, -400) === "乙", "分段名：to 不含，-400 取乙");
ok(historyFeatureNameAt(named, -300) === "甲", "分段名：无命中回落 name");
const badNames = JSON.parse(JSON.stringify(namedPack));
badNames.keyframes[0].features[0].names = [{ name: "甲", from: -300, to: -400 }];
ok(!isHistoryPack(badNames), "拒绝反向分段名");

// 帧差异：+新增 / -消失 / ~变形（返回旧几何），残影只取消失与变形。
const oldA: HistoryFeature = {
  id: "a",
  name: "甲",
  kind: "state",
  color: "#aabbcc",
  rings: [[100, 30, 110, 30, 110, 40]],
};
const oldB: HistoryFeature = {
  id: "b",
  name: "乙",
  kind: "state",
  color: "#aabbcc",
  rings: [[90, 20, 95, 20, 95, 25]],
};
const newA: HistoryFeature = { ...oldA, rings: [[100, 30, 112, 30, 112, 42]] };
const newC: HistoryFeature = {
  id: "c",
  name: "丙",
  kind: "state",
  color: "#aabbcc",
  rings: [[70, 10, 75, 10, 75, 15]],
};
const prevKf: HistoryKeyframe = { year: -400, label: "旧", features: [oldA, oldB] };
const nextKf: HistoryKeyframe = { year: -300, label: "新", features: [newA, newC] };
const d = diffKeyframes(prevKf, nextKf);
ok(d.added.length === 1 && d.added[0].id === "c", "差异：新增 c");
ok(d.removed.length === 1 && d.removed[0].id === "b", "差异：消失 b");
ok(d.changed.length === 1 && d.changed[0].id === "a" && d.changed[0].rings[0][2] === 110, "差异：a 返回旧几何");
ok(ghostFeaturesOf(d).length === 2, "残影只取消失 + 变形");

// region：州 / 道 / 路可以只给名字与落点，先不画边界；政权仍然必须有环
const regionOnly = JSON.parse(JSON.stringify(minimal));
regionOnly.keyframes[0].features[0] = {
  id: "youzhou",
  name: "幽州",
  kind: "region",
  color: "#6b6152",
  rings: [],
  label: [116.4, 39.9],
};
ok(isHistoryPack(regionOnly), "接受只有落点、没有边界的州 / 道");
const regionNoLabel = JSON.parse(JSON.stringify(regionOnly));
delete regionNoLabel.keyframes[0].features[0].label;
ok(!isHistoryPack(regionNoLabel), "州 / 道必须给落点");
const stateEmpty = JSON.parse(JSON.stringify(minimal));
stateEmpty.keyframes[0].features[0].rings = [];
ok(!isHistoryPack(stateEmpty), "政权仍然必须有环");

ok(historyYearLabel(-403) === "前403", "负年份显示", historyYearLabel(-403));
ok(historyYearLabel(2026) === "2026", "正年份显示", historyYearLabel(2026));

const china = JSON.parse(fs.readFileSync("data/history/china.json", "utf8")) as HistoryPack;
const world = JSON.parse(fs.readFileSync("data/history/world.json", "utf8")) as HistoryPack;
ok(isHistoryPack(china), "中国包合法");
ok(isHistoryPack(world), "世界包合法");
ok(historyScopeOf(china) === "cn", "中国包 scope=cn");
ok(historyScopeOf(world) === "world", "世界包 scope=world");
ok(china.keyframes.length >= 12, "中国包至少 12 个关键帧", String(china.keyframes.length));
ok(world.keyframes.length >= 8, "世界包至少 8 个关键帧", String(world.keyframes.length));
ok(china.range.from === -5000 && china.range.to === 3000, "中国包范围 -5000..3000");
ok(world.range.from === -5000 && world.range.to === 3000, "世界包范围 -5000..3000");

const sorted = china.periods.slice().sort((a, b) => a.from - b.from);
let contiguous = true;
for (let i = 1; i < sorted.length; i++) if (sorted[i].from !== sorted[i - 1].to + 1) contiguous = false;
ok(contiguous, "中国时期带连续无空洞");
ok(!!periodAt(china, 250) && periodAt(china, 250)!.name === "三国", "250 年属三国");
ok(!!periodAt(world, 1200) && periodAt(world, 1200)!.name === "中世纪", "1200 年属中世纪");

const k403 = resolveKeyframe(china, -403);
ok(k403?.year === -403, "前403命中战国帧");
ok(resolveKeyframe(china, -390)?.year === -403, "关键帧之间沿用上一帧");
ok(resolveKeyframe(china, 1900)?.year === 1820, "1900 仍沿用 1820 清");
ok(resolveKeyframe(china, 1950) === null, "1912 以后不再画历史政权");
ok(resolveKeyframe(china, -5000) === null, "首个关键帧之前不画");
ok(resolveKeyframe(world, 1500)?.year === 1500, "世界 1500 命中");
ok(resolveKeyframe(world, 1930)?.year === 1914, "世界 1930 沿用一战前夜");

const ids = new Set(k403!.features.map((f) => f.id));
for (const id of ["qin", "chu", "qi", "zhao", "han", "wei", "yan"]) ok(ids.has(id), `战国帧含政权 ${id}`);
const lastWarring = china.keyframes.find((k) => k.year === -323);
ok(!lastWarring?.features.some((f) => f.id === "zheng"), "前323郑已并入韩");
ok(!lastWarring?.features.some((f) => f.id === "yue"), "前323越已并入楚");

let framesOk = true;
for (const pack of [china, world]) {
  for (const k of pack.keyframes) {
    const seen = new Set<string>();
    for (const f of k.features) {
      if (seen.has(f.id)) framesOk = false;
      seen.add(f.id);
      if (!/^#[0-9a-f]{6}$/i.test(f.color)) framesOk = false;
      for (const ring of f.rings) if (ring.length % 2 !== 0 || ring.length < 6) framesOk = false;
    }
  }
}
ok(framesOk, "每帧 id 唯一、色值合法、环为偶数点");

ok(frameIndex(china, -403) === china.keyframes.findIndex((k) => k.year === -403), "frameIndex 命中");
ok(nextKeyframe(china, 1820).year === china.keyframes[0].year, "末帧循环回首帧");
ok(prevKeyframe(china, china.keyframes[0].year).year === 1820, "首帧反向循环到末帧");
ok(clampHistoryYear(china, -9999) === -5000, "年份下夹");
ok(clampHistoryYear(china, 9999) === 3000, "年份上夹");
ok(!!china.events?.some((e) => e.year === -403), "中国包带前403事件");
ok(!!world.events?.some((e) => e.year === 1914), "世界包带一战事件");
ok(!!china.legend?.some((l) => l.line === "dashdot"), "图例含点划线义");

const s1 = sanitizeMaskStroke({ color: "#c0392b", width: 0.3, pts: [100, 30, 101, 31] });
ok(!!s1 && s1.pts.length === 4, "合法蒙版笔画");
ok(sanitizeMaskStroke({ color: "red", width: 0.3, pts: [100, 30] }) === null, "拒绝非 hex 蒙版色");
ok(sanitizeMaskStroke({ color: "#c0392b", width: 99, pts: [100, 30] })?.width === 3, "蒙版宽度上夹");
const many = Array.from({ length: 1000 }, (_, i) => [100 + i * 0.001, 30]);
const long = sanitizeMaskStroke({ color: "#c0392b", width: 0.3, pts: many.flat() });
ok(!!long && long.pts.length <= 800, "蒙版点数截断");
const masks = sanitizeMasks({ china: { "-403": [s1, { color: "red", width: 1, pts: [1, 2] }] } });
ok(masks.china["-403"].length === 1, "整表清洗丢掉坏笔画");
const pts = [100, 30];
ok(pushMaskPoint(pts, 100.001, 30.001) === false, "过近采样点被跳过");
ok(pushMaskPoint(pts, 101, 31) === true && pts.length === 4, "足够远采样点写入");

console.log(`\n历史政区：${pass} 项通过，${fail} 项失败`);
if (fail) process.exit(1);
