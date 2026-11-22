// 第 96 组：G4 外国二级区高清内置包。
//
//  ① manifest / index / 文件三者一致；
//  ② 每国取最细可用层级（ADM3 优先），排中国、台湾；
//  ③ 抽查越南（ADM2）、捷克（ADM3）的字段与环；
//  ④ 总体积与单元数在合理区间。
import { readFileSync, statSync, existsSync } from "node:fs";
import path from "node:path";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

const DIR = "data/world-admin2";
type PackMeta = { i: string; n: string; level: number; units: number; bytes: number };
type Manifest = {
  format?: string;
  countries?: number;
  totalUnits?: number;
  totalBytes?: number;
  packs?: PackMeta[];
};
const manifest = JSON.parse(readFileSync(`${DIR}/manifest.json`, "utf8")) as Manifest;
const index = JSON.parse(readFileSync(`${DIR}/index.json`, "utf8")) as Record<string, string>;
const packs = manifest.packs ?? [];

ok(manifest.format === "fangyu-admin2-manifest/1", "manifest 格式");
ok(packs.length === manifest.countries, "manifest 国家数与条目一致");
ok(packs.length >= 170, `内置国家数 ${packs.length}`);
ok((manifest.totalUnits ?? 0) > 40_000, `总单元 ${manifest.totalUnits}`);
ok(
  (manifest.totalBytes ?? 0) > 20 * 1024 * 1024 && (manifest.totalBytes ?? 0) < 100 * 1024 * 1024,
  `总体积 ${((manifest.totalBytes ?? 0) / 1024 / 1024).toFixed(1)}MB 在合理区间`
);
ok(!packs.some((p) => p.i === "CHN" || p.i === "TWN"), "不含中国/台湾（中国另有内置包）");
ok(packs.every((p) => p.level === 2 || p.level === 3), "层级只有 2/3");
ok(packs.every((p) => p.units > 0 && p.bytes > 0), "每国单元与体积为正");

const isos = new Set(packs.map((p) => p.i));
const idxIsos = new Set(Object.values(index));
ok(idxIsos.size === isos.size, `index 覆盖所有包（${idxIsos.size}/${isos.size}）`);
ok([...isos].every((i) => idxIsos.has(i)), "每个包都能按国名查到");

let missing = 0;
let badSize = 0;
for (const p of packs) {
  const f = path.join(DIR, `${p.i}.json`);
  if (!existsSync(f)) {
    missing++;
    continue;
  }
  if (statSync(f).size !== p.bytes) badSize++;
}
ok(missing === 0, "包文件齐全", `缺 ${missing}`);
ok(badSize === 0, "manifest 体积与文件一致", `不一致 ${badSize}`);

const readPack = (iso: string) => {
  const d = JSON.parse(readFileSync(`${DIR}/${iso}.json`, "utf8")) as {
    format?: string;
    iso?: string;
    country?: string;
    level?: number;
    units?: Array<{ n?: string; p?: string; b?: number[]; rings?: number[][] }>;
  };
  return d;
};
const vn = readPack("VNM");
ok(vn.format === "fangyu-admin2/1" && vn.iso === "VNM" && vn.country === "Vietnam", "越南包头");
ok(vn.level === 2, "越南用 ADM2（无更细）", String(vn.level));
ok(vn.units?.length === 708, `越南单元 ${vn.units?.length}`);
ok(
  !!vn.units?.every((u) => Array.isArray(u.b) && u.b.length === 4 && Array.isArray(u.rings) && u.rings.length > 0),
  "越南单元包围盒与环完整"
);
const cz = readPack("CZE");
ok(cz.level === 2, "捷克用 ADM2（ADM3 过密）", String(cz.level));
ok(cz.units?.length === 77, `捷克单元 ${cz.units?.length}`);
const fr = readPack("FRA");
ok(fr.level === 3, "法国用 ADM3（ADM2 与一级区重复）", String(fr.level));
ok((fr.units?.length ?? 0) > 300, `法国单元 ${fr.units?.length}`);
const sampleRing = cz.units?.[0]?.rings?.[0] ?? [];
ok(sampleRing.length >= 8 && sampleRing.length % 2 === 0, "环是扁平偶数坐标");
ok(
  sampleRing.every((x) => Number.isFinite(x)),
  "环坐标都是数字"
);
// 坐标范围（WGS84）：抽查全部包的首环，防投影/单位写错
let outOfRange = 0;
for (const p of packs) {
  const d = readPack(p.i);
  const r = d.units?.[0]?.rings?.[0] ?? [];
  for (let i = 0; i + 1 < r.length; i += 2) {
    if (!(r[i] >= -180 && r[i] <= 180 && r[i + 1] >= -90 && r[i + 1] <= 90)) {
      outOfRange++;
      break;
    }
  }
}
ok(outOfRange === 0, "所有包坐标在经纬度范围内", `${outOfRange} 国越界`);

console.log(`第 96 组：外国二级区高清内置包（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
