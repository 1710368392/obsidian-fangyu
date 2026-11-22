// 第 86 组：边界档位（关 / 省 / 市 / 县）与旧档反推。
import { DEPTH_MAX, DEPTH_MIN, depthFromLevels, depthName, levelsFromDepth } from "../src/settings";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

ok(DEPTH_MIN === -1 && DEPTH_MAX === 2, "档位范围 -1..2", `${DEPTH_MIN}..${DEPTH_MAX}`);
ok(depthName(-1) === "关", "关档命名", depthName(-1));
ok(depthName(0) === "省", "省档命名", depthName(0));
ok(depthName(1) === "市", "市档命名", depthName(1));
ok(depthName(2) === "县", "县档命名", depthName(2));

const off = levelsFromDepth(-1);
ok(!off.continent && !off.country && !off.admin1 && !off.admin2 && !off.admin3, "关档不画任何界线");

const prov = levelsFromDepth(0);
ok(prov.continent && prov.country && prov.admin1, "省档含海岸/国界/省界");
ok(!prov.admin2 && !prov.admin3, "省档不含市/县");

const city = levelsFromDepth(1);
ok(city.admin2 && !city.admin3, "市档只加市界");

const county = levelsFromDepth(2);
ok(county.admin3, "县档含县界");

for (let d = -1; d <= 2; d++) {
  ok(depthFromLevels(levelsFromDepth(d)) === d, `布尔反推回同一档（${d}）`, String(depthFromLevels(levelsFromDepth(d))));
}

ok(levelsFromDepth(99).admin3, "越界按县档夹住");
ok(!levelsFromDepth(-99).continent, "越界按关档夹住");
ok(depthName(99) === "县" && depthName(-99) === "关", "档名越界夹住");
ok(levelsFromDepth(Number.NaN).country === false, "非法值按关档处理");

console.log(`\n边界档位：${pass} 项通过，${fail} 项失败`);
if (fail) process.exit(1);
