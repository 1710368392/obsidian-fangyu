// 第 94 组：G2 纸墨底图的色板契约。
//
//  G2 把海色、界线浓度、注记衬底、经纬网色收进 palette.ts，并让三个主题
//  各有一套值。这里锁住：
//   ① classic 的纸墨色与线级层次；
//   ② 切主题后派生量（BORDER_ADMIN1 / BORDER_ADMIN1_BASE / GRATICULE_RGB）跟着变；
//   ③ 收尾切回 classic，避免污染同进程里后续的图面断言。
import {
  BORDER_ADMIN1,
  BORDER_ADMIN1_BASE,
  COAST_CN,
  COAST_WORLD,
  GRATICULE_RGB,
  HALO_TEXT,
  LAND,
  SEA,
  applyPaletteTheme,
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
ok(SEA === "#d7e2e3", "classic 海色是灰青", SEA);
ok(LAND === "#f9f6ee", "classic 陆地是暖象牙", LAND);
ok(COAST_CN === "#7f7666", "classic 中国海岸是深墨", COAST_CN);
ok(COAST_WORLD === "#c2b9aa", "classic 外国海岸比中国浅一档", COAST_WORLD);
ok(BORDER_ADMIN1_BASE === 0.46, "classic 一级区界基准 0.46", String(BORDER_ADMIN1_BASE));
ok(BORDER_ADMIN1 === "rgba(150,142,126,0.46)", "classic 一级区界派生色", BORDER_ADMIN1);
ok(HALO_TEXT === "rgba(252,250,244,0.95)", "classic 注记衬底是暖白", HALO_TEXT);
ok(GRATICULE_RGB === "112,108,96", "classic 经纬网是暖灰", GRATICULE_RGB);

applyPaletteTheme("blueprint");
ok(BORDER_ADMIN1_BASE === 0.2, "blueprint 一级区界基准 0.20", String(BORDER_ADMIN1_BASE));
ok(GRATICULE_RGB === "27,63,160", "blueprint 经纬网跟蓝墨", GRATICULE_RGB);

applyPaletteTheme("dark");
ok(GRATICULE_RGB === "170,190,200", "dark 经纬网跟冷灰蓝", GRATICULE_RGB);
ok(SEA === "#131a1f", "dark 海色不变", SEA);

// 收尾复位：后续组按 classic 的默认值断言
applyPaletteTheme("classic");
ok(BORDER_ADMIN1_BASE === 0.46 && GRATICULE_RGB === "112,108,96", "切回 classic");

console.log(`第 94 组：G2 色板契约（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
