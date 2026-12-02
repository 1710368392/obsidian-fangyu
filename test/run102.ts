// 第 102 组：DEM 海陆一体（无水系）烘焙契约。
import { existsSync, readFileSync, statSync } from "node:fs";
import { isCubeManifest } from "../src/map/render/cubeTerrain";

let pass = 0;
let fail = 0;
const ok = (condition: boolean, message: string) => {
  if (condition) pass++;
  else {
    fail++;
    console.log(`  ✗ ${message}`);
  }
};

const cube = JSON.parse(readFileSync("data/terrain/cube.json", "utf8"));
const tiles = JSON.parse(readFileSync("data/terrain/tiles.json", "utf8"));
const world = JSON.parse(readFileSync("data/terrain/world.json", "utf8"));
const layers = JSON.parse(readFileSync("data/terrain/layers.json", "utf8"));
ok(world.oceanBaked === true && world.waterBaked === false && world.oceanPalette === "ocean-paper/1", "世界回退图使用无水系纸灰海洋");
ok(world.coastTransitionM === 20000, "世界回退图使用 20 公里海岸过渡带");
ok(layers.oceanBaked === true && layers.waterBaked === false && layers.oceanPalette === "ocean-paper/1", "图层清单记录无水系纸灰海洋");
ok(layers.coastTransitionM === 20000, "图层清单记录 20 公里海岸过渡带");
ok(isCubeManifest(cube), "一体化 Cube 清单通过严格校验");
ok(cube.palette === "dem-alpine-emerald/4", "Cube 使用 DEM 翡翠森林色阶");
ok(cube.faces.length === 12, "Cube 为 2048/4096 两档共 12 面");
ok(cube.oceanBaked === true && cube.waterBaked === false, "Cube 已烘焙海洋且不包含水系");
ok(cube.oceanPalette === "ocean-paper/1", "Cube 使用纸灰海洋色板");
ok(cube.coastTransitionM === 20000, "Cube 使用 20 公里海岸过渡带");
for (const face of cube.faces) {
  const path = `data/terrain/cube/${face.file}`;
  ok(existsSync(path) && statSync(path).size === face.bytes, `Cube 字节数一致：${face.file}`);
}
ok(tiles.palette === "dem-alpine-emerald/4", "Mercator 瓦片使用同一 DEM 色阶");
ok(tiles.oceanBaked === true && tiles.waterBaked === false, "Mercator 瓦片已烘焙海洋且不包含水系");
ok(tiles.oceanPalette === "ocean-paper/1", "Mercator 瓦片使用纸灰海洋色板");
ok(tiles.coastTransitionM === 20000, "Mercator 瓦片使用 20 公里海岸过渡带");
ok(tiles.tiles.every((entry: { oceanBaked?: boolean; waterBaked?: boolean; palette?: string; oceanPalette?: string; coastTransitionM?: number }) =>
  entry.oceanBaked === true && entry.waterBaked === false && entry.palette === "dem-alpine-emerald/4" && entry.oceanPalette === "ocean-paper/1" && entry.coastTransitionM === 20000
), "所有 Mercator 块都使用无水系一体化烘焙标记");

const mapView = readFileSync("src/map/mapView.ts", "utf8");
const statusBar = readFileSync("src/ui/statusBar.ts", "utf8");
ok(!mapView.includes("ensureWaterCube") && !mapView.includes("toggleWater"), "运行时不再加载独立水系层");
ok(!statusBar.includes("水系 ${m.waterOn"), "顶栏不再保留无效水系开关");

console.log(`第 102 组：一体化底图（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
