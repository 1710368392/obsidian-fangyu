// 第 96 组：G4 外国二级区数据包（GeoJSON 转换 / 校验 / 目录）。
//
//  ① geoBoundaries GeoJSON → fangyu-admin2/1（名字、父级、包围盒、抽稀）；
//  ② 数据包校验与错误信息；
//  ③ ISO→NE 国名目录完整、关键映射正确。
import { readFileSync } from "node:fs";
import {
  ADMIN_PACK_FORMAT,
  DEFAULT_EPS,
  buildAdminPackFromGeoJSON,
  installAdminPack,
  listAdminPacks,
  parseAdminPack,
  removeAdminPack,
  rdp,
} from "../src/map/adminPack";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

// ① GeoJSON → 数据包
const feature = (name: string, coords: unknown, parent = "") => ({
  type: "Feature",
  properties: { shapeName: name, shapeGroup: "TST", shapeType: "ADM2", NAME_0: parent },
  geometry: coords,
});
const square = (x: number, y: number, s: number) => [
  [x, y],
  [x + s, y],
  [x + s, y + s],
  [x, y + s],
  [x, y],
];
const gj = {
  type: "FeatureCollection",
  features: [
    feature("Alpha", {
      type: "Polygon",
      coordinates: [square(0, 0, 10), square(2, 2, 2).reverse()],
    }),
    feature("Beta", {
      type: "MultiPolygon",
      coordinates: [[square(20, 20, 4)], [square(30, 30, 2)]],
    }),
  ],
};

const pack = buildAdminPackFromGeoJSON(gj);
ok(pack.format === ADMIN_PACK_FORMAT, "输出格式正确");
ok(pack.iso === "TST", "从 shapeGroup 取 ISO", pack.iso);
ok(pack.level === 2, "从 shapeType 取层级", String(pack.level));
ok(pack.units.length === 2, `单元数 ${pack.units.length}`);
ok(pack.units[0].n === "Alpha" && pack.units[1].n === "Beta", "单元名字保留");
ok(pack.units[0].b.join(",") === "0,0,10,10", "包围盒覆盖外环", pack.units[0].b.join(","));
ok(pack.units[0].rings.length === 2, "洞的环也保留（evenodd 用）", String(pack.units[0].rings.length));
ok(pack.units[1].rings.length === 2, "MultiPolygon 两个环都在", String(pack.units[1].rings.length));
ok(pack.units[0].rings.every((r) => r.length % 2 === 0 && r.length >= 8), "环是扁平偶数坐标");
ok(
  pack.units[0].rings.every((r) => r.every((x) => Math.abs(x * 1000 - Math.round(x * 1000)) < 1e-6)),
  "坐标保留三位小数"
);

// 抽稀：同一组点，eps 越大保留越少
const pts = Array.from({ length: 101 }, (_, i) => [i, Math.sin(i / 10)]);
ok(rdp(pts, 0.001).length > rdp(pts, 0.2).length, "RDP 随 eps 增大而变少");
const line = [
  [0, 0],
  [1, 0],
  [2, 0],
  [3, 0],
];
ok(rdp(line, 0.001).length === 2, "共线点抽成两端", String(rdp(line, 0.001).length));

// ② 校验
const rt = parseAdminPack(JSON.parse(JSON.stringify(pack)));
ok(rt.units.length === 2 && rt.iso === "TST", "数据包可往返");
let threw = "";
try {
  parseAdminPack({ format: "other", iso: "TST", units: [] });
} catch (e) {
  threw = e instanceof Error ? e.message : String(e);
}
ok(!!threw, "拒绝非本格式");
threw = "";
try {
  parseAdminPack({ format: ADMIN_PACK_FORMAT, iso: "TST", units: [] });
} catch (e) {
  threw = e instanceof Error ? e.message : String(e);
}
ok(/units/.test(threw), "拒绝空 units", threw);
threw = "";
try {
  buildAdminPackFromGeoJSON({ type: "FeatureCollection", features: [] });
} catch (e) {
  threw = e instanceof Error ? e.message : String(e);
}
ok(/要素/.test(threw), "拒绝空 FeatureCollection", threw);
threw = "";
try {
  buildAdminPackFromGeoJSON({
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { shapeName: "NoIso", shapeType: "ADM2" },
        geometry: { type: "Polygon", coordinates: [square(0, 0, 1)] },
      },
    ],
  });
} catch (e) {
  threw = e instanceof Error ? e.message : String(e);
}
ok(/国家代码/.test(threw), "拒绝无 shapeGroup 的要素", threw);
ok(DEFAULT_EPS === 0.005, "默认抽稀 eps 0.005", String(DEFAULT_EPS));

// ③ 目录
const cat = JSON.parse(readFileSync("data/world-admin2/catalog.json", "utf8")) as {
  format?: string;
  source?: string;
  license?: string;
  countries?: Array<{ i: string; n: string; a2: number; a3: number }>;
};
const rows = cat.countries ?? [];
ok(cat.format === "fangyu-admin2-catalog/1", "目录格式");
ok(/geoBoundaries/.test(cat.source ?? ""), "目录来源");
ok(/CC BY|PDDL/i.test(cat.license ?? ""), "目录许可");
ok(rows.length >= 180, `目录国家数 ${rows.length}`);
const by = new Map(rows.map((r) => [r.i, r]));
ok(by.get("VNM")?.n === "Vietnam", "VNM → Vietnam", by.get("VNM")?.n);
ok(by.get("KOR")?.n === "South Korea", "KOR → South Korea", by.get("KOR")?.n);
ok(by.get("FRA")?.n === "France", "FRA → France", by.get("FRA")?.n);
ok((by.get("JPN")?.a2 ?? 0) > 0, "日本有 ADM2 单元", String(by.get("JPN")?.a2));
ok((by.get("CHN")?.a3 ?? 0) > 0, "中国有 ADM3 单元", String(by.get("CHN")?.a3));
ok(rows.every((r) => /^[A-Z]{2,4}$/.test(r.i) && !!r.n), "目录条目字段完整");

// ④ 导入 / 列出 / 移除（内存 adapter，不碰真库）
const files = new Map<string, string>();
const fakeApp = {
  vault: {
    configDir: ".obsidian",
    adapter: {
      async exists(p: string) {
        return files.has(p);
      },
      async mkdir() {},
      async read(p: string) {
        const v = files.get(p);
        if (v == null) throw new Error("missing " + p);
        return v;
      },
      async write(p: string, t: string) {
        files.set(p, t);
      },
      async remove(p: string) {
        files.delete(p);
      },
    },
  },
} as any;
// 预置一份内置包（模拟 data/world-admin2 的法国示例）
files.set(".obsidian/plugins/fangyu/data/world-admin2/index.json", JSON.stringify({ France: "FRA" }));
files.set(
  ".obsidian/plugins/fangyu/data/world-admin2/FRA.json",
  JSON.stringify({ ...pack, iso: "FRA", country: "France" })
);

const installed = await installAdminPack(fakeApp, JSON.stringify(gj), "TST.json");
ok(installed.iso === "TST" && installed.units === 2, "导入返回信息", JSON.stringify(installed));
ok(installed.builtin === false, "导入包标记为用户包");
const packFile = ".obsidian/plugins/fangyu/user-admin2/TST.json";
const idxFile = ".obsidian/plugins/fangyu/user-admin2/index.json";
ok(files.has(packFile), "数据包写入用户目录");
ok(![...files.keys()].some((p) => p.includes("/data/world-admin2/TST.json")), "不写内置目录");
ok(JSON.parse(files.get(packFile)!).units[0].rings?.length === 2, "写盘用 rings（兼容既有外国包）");
ok(JSON.parse(files.get(idxFile)!).TST === "TST", "index 更新");
const listed = await listAdminPacks(fakeApp);
const userPack = listed.find((x) => x.iso === "TST");
const builtinPack = listed.find((x) => x.iso === "FRA");
ok(listed.length === 2, `列出内置 + 用户包（${listed.length}）`, JSON.stringify(listed));
ok(userPack?.units === 2 && userPack.builtin === false, "用户包来源标记");
ok(builtinPack?.units === 2 && builtinPack.builtin === true, "内置包来源标记");
await removeAdminPack(fakeApp, "TST");
ok(!files.has(packFile), "移除删除用户数据包");
ok(Object.keys(JSON.parse(files.get(idxFile)!)).length === 0, "移除清理用户 index");
ok(files.has(".obsidian/plugins/fangyu/data/world-admin2/FRA.json"), "移除不动内置包");

console.log(`第 96 组：外国二级区数据包（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);

