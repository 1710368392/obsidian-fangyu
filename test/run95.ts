// 第 95 组：中国区级离线包（G3）。
//
//  ① 两个包格式/层级正确，数量覆盖全国；
//  ② 每个单元都有名字、父级、锚点、包围盒、至少一个环；
//  ③ 锚点落在包围盒内，坐标在中国范围内；
//  ④ 体积在可接受范围（内置包不能把插件撑爆）。
import { readFileSync, statSync } from "node:fs";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

interface Unit {
  n: string;
  p?: string;
  c?: string;
  a: [number, number];
  w: number;
  b: [number, number, number, number];
  r: number[][];
}
interface Pack {
  format?: string;
  level?: number;
  units?: Unit[];
}

const a2 = JSON.parse(readFileSync("data/china-admin2.json", "utf8")) as Pack;
const a3 = JSON.parse(readFileSync("data/china-admin3.json", "utf8")) as Pack;
const u2 = a2.units ?? [];
const u3 = a3.units ?? [];

ok(a2.format === "fangyu-china-admin/1" && a2.level === 2, "市级包格式/层级");
ok(a3.format === "fangyu-china-admin/1" && a3.level === 3, "县级包格式/层级");
ok(u2.length >= 400, `市级单元数 ${u2.length}`);
ok(u3.length >= 2600, `县级单元数 ${u3.length}`);

const bad = (units: Unit[]) =>
  units.filter((u) => {
    if (!u || typeof u.n !== "string" || !u.n) return true;
    if (!Array.isArray(u.a) || u.a.length !== 2 || !Number.isFinite(u.a[0]) || !Number.isFinite(u.a[1])) return true;
    if (!Array.isArray(u.b) || u.b.length !== 4 || u.b.some((x) => !Number.isFinite(x))) return true;
    if (!Number.isFinite(u.w) || u.w <= 0) return true;
    if (!Array.isArray(u.r) || !u.r.length) return true;
    if (u.r.some((ring) => !Array.isArray(ring) || ring.length < 8 || ring.length % 2 !== 0)) return true;
    return false;
  });
ok(bad(u2).length === 0, "市级单元字段完整", bad(u2).map((u) => u.n).slice(0, 5).join(", "));
ok(bad(u3).length === 0, "县级单元字段完整", bad(u3).map((u) => u.n).slice(0, 5).join(", "));

const noParent3 = u3.filter((u) => !u.p || !u.c);
ok(noParent3.length === 0, "区县都有省/市父级", noParent3.map((u) => u.n).slice(0, 5).join(", "));

const outOfB = (units: Unit[]) =>
  units.filter((u) => u.a[0] < u.b[0] - 0.2 || u.a[0] > u.b[2] + 0.2 || u.a[1] < u.b[1] - 0.2 || u.a[1] > u.b[3] + 0.2);
ok(outOfB(u2).length === 0, "市锚点落在包围盒内", outOfB(u2).map((u) => u.n).slice(0, 5).join(", "));
ok(outOfB(u3).length === 0, "区县锚点落在包围盒内", outOfB(u3).map((u) => u.n).slice(0, 5).join(", "));

const outOfCn = (units: Unit[]) =>
  units.filter((u) => u.a[0] < 73 || u.a[0] > 136 || u.a[1] < 3 || u.a[1] > 54);
ok(outOfCn(u2).length === 0, "市锚点在中国范围内", outOfCn(u2).map((u) => u.n).slice(0, 5).join(", "));
ok(outOfCn(u3).length === 0, "区县锚点在中国范围内", outOfCn(u3).map((u) => u.n).slice(0, 5).join(", "));

ok(u2.some((u) => u.n === "武汉市") && u2.some((u) => u.n === "广州市"), "市级包含已知城市");
ok(u3.some((u) => u.n === "武昌区" && u.c === "武汉市"), "县级包含已知区县与父级");

const kb2 = statSync("data/china-admin2.json").size / 1024;
const kb3 = statSync("data/china-admin3.json").size / 1024;
ok(kb2 < 3 * 1024, `市级包体积 ${kb2.toFixed(0)}KB`);
ok(kb3 < 6 * 1024, `县级包体积 ${kb3.toFixed(0)}KB`);

console.log(`第 95 组：中国区级离线包（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
