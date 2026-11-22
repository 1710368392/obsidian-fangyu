// 第 97 组：地形分块纯函数（清单校验 / 球面选块 / 淡入淡出 / LRU）。
import { isTerrainTileSet, type TerrainTileMeta } from "../src/map/render/terrain";
import {
  globeViewRadiusDeg,
  nearestTileAngle,
  planTileEviction,
  selectTerrainTiles,
  tileFade,
  tileHalfDiagonal,
  type TerrainTileRef,
} from "../src/map/terrainTiles";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

const meta = (west: number, east: number, south: number, north: number, extra: Partial<TerrainTileMeta> = {}): TerrainTileMeta => ({
  version: 1,
  file: `z7-${west}-${south}.webp`,
  zoom: 7,
  tileX: 0,
  tileY: 0,
  tilesX: 8,
  tilesY: 8,
  width: 2048,
  height: 2048,
  bounds: { west, east, south, north },
  minZoom: 6.6,
  maxZoom: 10.8,
  tile: true,
  feather: 0,
  ...extra,
});

// 清单校验
{
  const doc = { version: 1, tiles: [meta(0, 22.5, 33.7, 45.1)] };
  ok(isTerrainTileSet(doc), "合法瓦片清单通过");
  ok(!isTerrainTileSet({ version: 2, tiles: [meta(0, 22.5, 33.7, 45.1)] }), "拒绝版本 2");
  ok(!isTerrainTileSet({ version: 1, tiles: [] }), "拒绝空清单");
  ok(!isTerrainTileSet({ version: 1, tiles: [{ ...meta(0, 22.5, 33.7, 45.1), bounds: undefined }] }), "拒绝缺 bounds");
  ok(!isTerrainTileSet({ version: 1, tiles: [{ ...meta(0, 22.5, 33.7, 45.1), file: "../x.webp" }] }), "拒绝路径穿越");
  ok(!isTerrainTileSet({ version: 1, tiles: [{ ...meta(0, 22.5, 33.7, 45.1), bounds: { west: 10, east: 0, south: 0, north: 1 } }] }), "拒绝倒挂 bounds");
}

// 淡入淡出
{
  const m = meta(0, 22.5, 33.7, 45.1);
  ok(tileFade(6.0, m) === 0, "低于 minZoom 不显示", String(tileFade(6.0, m)));
  ok(tileFade(6.6, m) === 0 && tileFade(7.2, m) === 1, "minZoom 到 +0.6 淡入");
  ok(tileFade(9.6, m) === 1 && tileFade(10.8, m) === 0, "maxZoom 前 1.2 档淡出");
  const mid = tileFade(6.9, m);
  ok(mid > 0 && mid < 1, "淡入中段在 0..1", String(mid));
}

// 角距与视野
{
  const b = { west: 0, east: 20, south: 30, north: 50 };
  ok(nearestTileAngle({ lng: 10, lat: 40 }, b) === 0, "相机在块内角距为 0");
  const east10 = nearestTileAngle({ lng: 30, lat: 40 }, b);
  ok(east10 > 7 && east10 < 9, "向东 10° 经度在 40°N 约 7.7° 角距", String(east10));
  ok(nearestTileAngle({ lng: 350, lat: 40 }, b) > 9, "经度绕圈后仍算最近边");
  const cam = { lng: 105, lat: 35, zoom: 7, w: 1920, h: 1080 };
  const r7 = globeViewRadiusDeg(cam, 1920, 1080);
  const r9 = globeViewRadiusDeg({ ...cam, zoom: 9 }, 1920, 1080);
  ok(r7 > 8 && r7 < 20, `z7 视野半径 ${r7.toFixed(1)}°`);
  ok(r9 < r7, "放大后视野半径变小");
  ok(tileHalfDiagonal(b) > 5 && tileHalfDiagonal(b) < 20, "块半对角在合理区间");
}

// 选块
{
  const refs: TerrainTileRef[] = [
    { id: "a", dir: "d", meta: meta(90, 112.5, 22.5, 33.7) },
    { id: "b", dir: "d", meta: meta(112.5, 135, 22.5, 33.7) },
    { id: "c", dir: "d", meta: meta(-135, -112.5, 50, 61.6) },
  ];
  const cam = { lng: 100, lat: 28, zoom: 7, w: 1920, h: 1080 };
  const hit = selectTerrainTiles(refs, cam, 1920, 1080);
  ok(hit[0]?.id === "a", "最近的块排第一", hit.map((x) => x.id).join(","));
  ok(hit.every((r) => r.id !== "c"), "背面远块被剔除");
  const low = selectTerrainTiles(refs, { ...cam, zoom: 4 }, 1920, 1080);
  ok(low.length === 0, "低缩放不选 z7 瓦片", String(low.length));
  const capped = selectTerrainTiles(
    Array.from({ length: 20 }, (_, i) => ({
      id: String(i),
      dir: "d",
      meta: meta(90 + i * 0.2, 90 + i * 0.2 + 22.5, 22.5, 33.7),
    })),
    cam,
    1920,
    1080,
    5
  );
  ok(capped.length === 5, "候选上限生效", String(capped.length));
}

// 淘汰计划
{
  const used = new Map([
    ["a", 1],
    ["b", 5],
    ["c", 3],
  ]);
  const victims = planTileEviction(["a", "b", "c"], new Set(["a"]), used, 2);
  ok(victims.length === 1 && victims[0] === "c", "先淘汰不可见且最久未用", victims.join(","));
  ok(planTileEviction(["a", "b"], new Set(["a", "b"]), used, 2).length === 0, "不超上限不淘汰");
}

console.log(`第 97 组：地形分块纯函数（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
