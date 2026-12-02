// 第 94 组：图面色板与单主题契约。
//
//  ① classic 的纸墨色与线级层次；
//  ② blueprint 的图纸色与派生量；
//  ③ 屏幕不再包含暗色主题分支。
import { readFileSync } from "node:fs";
import {
  BORDER_ADMIN1,
  BORDER_ADMIN1_BASE,
  BORDER_CORE_ALPHA,
  COAST_CN,
  COAST_WORLD,
  GRATICULE_RGB,
  HALO_TEXT,
  LAND,
  SEA,
  applyPaletteTheme,
  borderLevelAlpha,
} from "../src/map/palette";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

applyPaletteTheme("classic");
ok(SEA === "#EAEDE1", "classic 海色是纸灰", SEA);
ok(LAND === "#f9f6ee", "classic 陆地是暖象牙", LAND);
ok(COAST_CN === "#7f7666", "classic 中国海岸是深墨", COAST_CN);
ok(COAST_WORLD === "#c2b9aa", "classic 外国海岸比中国浅一档", COAST_WORLD);
ok(BORDER_ADMIN1_BASE === 0.46, "classic 一级区界基准 0.46", String(BORDER_ADMIN1_BASE));
ok(borderLevelAlpha(0.70, 0.70) === BORDER_CORE_ALPHA && borderLevelAlpha(0.46, 0.46) === BORDER_CORE_ALPHA && borderLevelAlpha(0.24, 0.24) === BORDER_CORE_ALPHA && borderLevelAlpha(0.18, 0.18) === BORDER_CORE_ALPHA, "各级边界满显时使用同一青绿浓度");
ok(BORDER_ADMIN1 === "rgba(63,117,104,0.46)", "classic 一级区界为青绿", BORDER_ADMIN1);
ok(HALO_TEXT === "rgba(252,250,244,0.95)", "classic 注记衬底是暖白", HALO_TEXT);
ok(GRATICULE_RGB === "112,108,96", "classic 经纬网是暖灰", GRATICULE_RGB);

applyPaletteTheme("blueprint");
ok(BORDER_ADMIN1_BASE === 0.2, "blueprint 一级区界基准 0.20", String(BORDER_ADMIN1_BASE));
ok(BORDER_ADMIN1 === "rgba(63,117,104,0.2)", "blueprint 一级区界同步青绿", BORDER_ADMIN1);
ok(GRATICULE_RGB === "27,63,160", "blueprint 经纬网跟蓝墨", GRATICULE_RGB);

const palette = readFileSync("src/map/palette.ts", "utf8");
const mapView = readFileSync("src/map/mapView.ts", "utf8");
const pixiFx = readFileSync("src/map/pixiFx.ts", "utf8");
const styles = readFileSync("styles.css", "utf8");
ok(!palette.includes('"dark"') && !palette.includes("const DARK"), "色板不再定义暗色主题");
ok(mapView.includes('applyPaletteTheme("blueprint")') && !mapView.includes("screenDark") && !mapView.includes("theme-dark"), "屏幕固定使用图纸配色");
ok(!pixiFx.includes("host.dark") && !pixiFx.includes("lastDark"), "特效不再读取宿主明暗");
ok(!styles.includes("body.theme-dark"), "CSS 不再包含暗色覆盖规则");

// 收尾复位：后续组按 classic 的默认值断言
applyPaletteTheme("classic");
ok(BORDER_ADMIN1_BASE === 0.46 && GRATICULE_RGB === "112,108,96", "切回 classic");

console.log(`第 94 组：G2 色板契约（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
