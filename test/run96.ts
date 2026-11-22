// 第 96 组：G4 外国二级区区域包（内置示例 / 区域元数据 / 安装卸载）。
//
//  ① 插件内置只留法国示例，外国主体在 regions.json 元数据里；
//  ② 区域包/单国包格式校验；
//  ③ 安装、列出、卸载（内存 adapter，不碰真库），区域卸载不影响单国包。
import { readFileSync, existsSync } from "node:fs";
import {
  PACK_FORMAT,
  REGION_FORMAT,
  installAdminFile,
  listInstalledRegions,
  parseAdminPack,
  parseRegionBundle,
  removeInstalledRegion,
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

const DIR = "data/world-admin2";
const index = JSON.parse(readFileSync(`${DIR}/index.json`, "utf8")) as Record<string, string>;
const regions = JSON.parse(readFileSync(`${DIR}/regions.json`, "utf8")) as {
  format?: string;
  regions?: Array<{ key: string; name: string; countries: number; units: number; bytes: number; file: string }>;
};

// ① 内置只留法国示例
ok(!!index.France && index.France === "FRA", "内置索引只保留法国示例");
ok(Object.keys(index).length === 1, `内置索引条目 ${Object.keys(index).length}`);
ok(existsSync(`${DIR}/FRA.json`), "法国示例包存在");
const fra = JSON.parse(readFileSync(`${DIR}/FRA.json`, "utf8")) as { level?: number; units?: unknown[] };
ok(fra.level === 3 && (fra.units?.length ?? 0) === 320, `法国示例 ${fra.units?.length} 单元 / level ${fra.level}`);
const others = readFileSync(`${DIR}/catalog.json`, "utf8");
ok(!!others, "catalog 保留");
ok(!existsSync(`${DIR}/manifest.json`), "不再随插件分发全量 manifest");

// ② 区域元数据
ok(regions.format === "fangyu-admin2-regions/1", "regions.json 格式");
const list = regions.regions ?? [];
ok(list.length === 6, `区域数 ${list.length}`);
const totalBytes = list.reduce((n, r) => n + r.bytes, 0);
const totalCountries = list.reduce((n, r) => n + r.countries, 0);
ok(totalCountries === 183, `区域国家合计 ${totalCountries}`);
ok(
  totalBytes > 55 * 1024 * 1024 && totalBytes < 65 * 1024 * 1024,
  `区域包总体积 ${(totalBytes / 1048576).toFixed(1)}MB`
);
ok(list.every((r) => r.key && r.name && r.bytes > 0 && r.file.startsWith("regions/")), "区域条字段完整");
ok(list.some((r) => r.key === "europe") && list.some((r) => r.key === "asia"), "欧洲/亚洲区域存在");

// ③ 格式校验 + 安装卸载
const square = (x: number, y: number, s: number) => [
  x, y,
  x + s, y,
  x + s, y + s,
  x, y + s,
  x, y,
];
const packOf = (iso: string, country: string, x: number) => ({
  format: PACK_FORMAT,
  iso,
  country,
  level: 2,
  units: [{ n: `${country} 1`, p: country, b: [x, x, x + 2, x + 2], rings: [square(x, x, 2)] }],
});
const region = {
  format: REGION_FORMAT,
  region: "test",
  name: "测试洲",
  countries: 2,
  units: 2,
  packs: [packOf("TST", "Testland", 0), packOf("TSB", "Testland2", 10)],
};
const parsed = parseRegionBundle(region);
ok(parsed.packs.length === 2 && parsed.name === "测试洲", "区域包可解析");
ok(parseAdminPack(packOf("TST", "Testland", 0)).units.length === 1, "单国包可解析");
let threw = "";
try {
  parseRegionBundle({ format: "other", packs: [] });
} catch (e) {
  threw = e instanceof Error ? e.message : String(e);
}
ok(/region/.test(threw), "拒绝非区域包", threw);
threw = "";
try {
  parseAdminPack({ format: PACK_FORMAT, iso: "TST", units: [] });
} catch (e) {
  threw = e instanceof Error ? e.message : String(e);
}
ok(/units/.test(threw), "拒绝空单国包", threw);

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
const userDir = ".obsidian/plugins/fangyu/user-admin2";
const builtinFra = ".obsidian/plugins/fangyu/data/world-admin2/FRA.json";
files.set(builtinFra, JSON.stringify(fra));

const got = await installAdminFile(fakeApp, JSON.stringify(region), "test.json");
ok(got.kind === "region" && got.countries === 2 && got.units === 2, "安装区域包", JSON.stringify(got));
ok(files.has(`${userDir}/TST.json`) && files.has(`${userDir}/TSB.json`), "区域包写盘到 user-admin2");
const idx1 = JSON.parse(files.get(`${userDir}/index.json`)!);
ok(idx1.Testland === "TST" && idx1.Testland2 === "TSB", "用户索引更新", JSON.stringify(idx1));
let installed = await listInstalledRegions(fakeApp);
ok(installed.length === 1 && installed[0].countries === 2, "列出已安装区域", JSON.stringify(installed));

const single = await installAdminFile(fakeApp, JSON.stringify(packOf("TSC", "Testland3", 20)), "TSC.json");
ok(single.kind === "country" && single.countries === 1, "安装单国包");
installed = await listInstalledRegions(fakeApp);
ok(installed.length === 2, `已安装条目 ${installed.length}`);

await removeInstalledRegion(fakeApp, "region:test");
ok(!files.has(`${userDir}/TST.json`) && !files.has(`${userDir}/TSB.json`), "卸载区域删除其国家包");
ok(files.has(`${userDir}/TSC.json`), "卸载区域不动单国包");
const idx2 = JSON.parse(files.get(`${userDir}/index.json`)!);
ok(!idx2.Testland && idx2.Testland3 === "TSC", "卸载后索引清理正确", JSON.stringify(idx2));
installed = await listInstalledRegions(fakeApp);
ok(installed.length === 1 && installed[0].id === "single:TSC", "卸载后只剩单国包");

await removeInstalledRegion(fakeApp, "single:TSC");
ok(!files.has(`${userDir}/TSC.json`), "卸载单国包");
ok(files.has(builtinFra), "内置法国不受用户卸载影响");

console.log(`第 96 组：外国二级区区域包（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);

