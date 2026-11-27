// 第 97 组：地形分块纯函数（清单校验 / 球面选块 / 淡入淡出 / LRU）。
import { isTerrainTileSet, type TerrainTileMeta } from "../src/map/render/terrain";
import {
  TerrainTileStore,
  globeViewRadiusDeg,
  nearestTileAngle,
  pickTerrainDensity,
  planTileEviction,
  selectTerrainTiles,
  terrainDensity,
  tileDecodeSide,
  tileDecodeSize,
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
  const many = selectTerrainTiles(
    Array.from({ length: 20 }, (_, i) => ({
      id: String(i),
      dir: "d",
      meta: meta(90 + i * 0.2, 90 + i * 0.2 + 22.5, 22.5, 33.7),
    })),
    cam,
    1920,
    1080,
    24.63
  );
  ok(many.length === 20, "当前密度层不受候选上限截断", String(many.length));
  ok(many.every((r) => terrainDensity(r.meta) === 91), "返回的仍是绘制端要用的密度层");
}

// Cube 模式：世界 z7 与中国 z9 可按区域同时加载
{
  const refs: TerrainTileRef[] = [
    {
      id: "world",
      dir: "d",
      meta: meta(90, 112.5, 22.5, 33.7, { file: "world-z7.webp", zoom: 7, group: "world-z7" }),
    },
    {
      id: "worldHome",
      dir: "d",
      meta: meta(-22.5, 0, 7.5, 18.7, { file: "world-z7-home.webp", zoom: 7, group: "world-z7" }),
    },
    {
      id: "china",
      dir: "d",
      meta: meta(101.25, 106.875, 27.059, 31.952, { file: "china-z9.webp", zoom: 9, minZoom: 8.2, maxZoom: 12, group: "china-z9" }),
    },
  ];
  const cam = { lng: 105, lat: 30, zoom: 9.5, w: 1920, h: 1080 };
  const hit = selectTerrainTiles(refs, cam, 1920, 1080, 327.8, new Set(["world-z7", "china-z9"]));
  ok(hit.some((ref) => ref.id === "world") && hit.some((ref) => ref.id === "china"), "高缩放同时加载世界 z7 与中国 z9", hit.map((ref) => ref.id).join(","));
  const abroad = selectTerrainTiles(refs, { lng: 0, lat: 20, zoom: 9.5, w: 1920, h: 1080 }, 1920, 1080, 327.8, new Set(["world-z7", "china-z9"]));
  ok(abroad.some((ref) => ref.id === "worldHome") && !abroad.some((ref) => ref.id === "china"), "国外只加载可见世界 z7，不强行加载中国 z9", abroad.map((ref) => ref.id).join(","));
}

// 绘制端与加载端共用选档
{
  const densities = [22.75, 45.5, 91];
  ok(pickTerrainDensity(24.63, densities) === 45.5, "z6 需求选 z6，不选最近密度");
  ok(pickTerrainDensity(49.25, densities) === 91, "z7 需求选 z7");
  ok(pickTerrainDensity(1, densities) === undefined, "过采样十倍仍不画细节层");
}

// 南极：当前密度层必须覆盖完整经线圈
{
  const cam6 = { lng: 120, lat: -85, zoom: 6.5, w: 800, h: 600 };
  const cam7 = { lng: 120, lat: -90, zoom: 7.5, w: 800, h: 600 };
  const z6 = Array.from({ length: 8 }, (_, i) => ({
    id: `z6-${i}`,
    dir: "d",
    meta: meta(-180 + i * 45, -135 + i * 45, -85.051129, -79.171335, {
      file: `z6-${i}.webp`,
      zoom: 6,
      minZoom: 5.4,
      maxZoom: 7.5,
    }),
  }));
  const z7 = Array.from({ length: 16 }, (_, i) => ({
    id: `z7-${i}`,
    dir: "d",
    meta: meta(-180 + i * 22.5, -157.5 + i * 22.5, -82.676285, -79.171335, {
      file: `z7-${i}.webp`,
      zoom: 7,
      minZoom: 6.6,
      maxZoom: 10.8,
    }),
  }));
  const hit6 = selectTerrainTiles(z6, cam6, 800, 600, 24.63);
  const hit7 = selectTerrainTiles(z7, cam7, 800, 600, 49.25);
  ok(hit6.length === 8, "南极 z6 一圈 8 块全选", String(hit6.length));
  ok(hit7.length === 16, "南极 z7 一圈 16 块全选", String(hit7.length));
  ok(hit6.every((r) => terrainDensity(r.meta) === pickTerrainDensity(24.63, [45.5])), "z6 选档与绘制端一致");
  ok(hit7.every((r) => terrainDensity(r.meta) === pickTerrainDensity(49.25, [91])), "z7 选档与绘制端一致");
  ok(new Set(hit7.map((r) => r.meta.bounds!.west)).size === 16, "南极 z7 经度无重复缺块");
}

// 动态解码尺寸
{
  const z6 = meta(-180, -135, -85.051129, -79.171335, { zoom: 6, minZoom: 5.4, maxZoom: 7.5 });
  const z7 = meta(-180, -157.5, -82.676285, -79.171335, { zoom: 7, minZoom: 6.6, maxZoom: 10.8 });
  const cam6 = { lng: 120, lat: -85, zoom: 6.5, w: 800, h: 600 };
  const cam7 = { lng: 120, lat: -85, zoom: 7.5, w: 800, h: 600 };
  const side6 = tileDecodeSide(z6, cam6, 800, 600);
  const side7 = tileDecodeSide(z7, cam7, 800, 600);
  ok(side6 === 1024, "南极 z6 解码到 1024", String(side6));
  ok(side7 === 1024, "南极 z7 解码到 1024", String(side7));
  ok(tileDecodeSide(z7, { ...cam7, zoom: 7.7 }, 800, 600, side7) === side7, "跨档边界 ±15% 滞回避免尺寸抖动");
  ok(tileDecodeSide(z7, { ...cam7, zoom: 8.5 }, 800, 600, side7) > side7, "投影变大后升级解码尺寸");
  const extended: TerrainTileMeta = {
    ...z7,
    height: 2560,
    bounds: { west: 90, east: 112.5, south: -90, north: -82.676285 },
    polarEdgeLat: -(Math.atan(Math.sinh(Math.PI)) * 180) / Math.PI,
    polarEdgeY: 2048,
  };
  const size = tileDecodeSize(extended, cam7, 800, 600);
  ok(size.height === 2048 && size.width === 1638, "非方形极区瓦片解码保持宽高比", `${size.width}x${size.height}`);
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

async function storeCase(): Promise<void> {
  const tile = meta(90, 112.5, -82.676285, -79.171335, {
    file: "z7-south.webp",
    zoom: 7,
    minZoom: 6.6,
    maxZoom: 10.8,
  });
  const decoded: number[] = [];
  const closed: number[] = [];
  const evicted: string[] = [];
  let invalidates = 0;
  const store = new TerrainTileStore(
    {
      readBinary: async () => new ArrayBuffer(0),
      invalidate: () => invalidates++,
      onEvict: (id) => evicted.push(id),
    },
    async (_buf, width, height) => {
      decoded.push(Math.max(width, height));
      return {
        width,
        height,
        close: () => closed.push(Math.max(width, height)),
      } as unknown as ImageBitmap;
    }
  );
  const cam = { lng: 120, lat: -85, zoom: 7.5, w: 800, h: 600 };
  store.setSources([{ dir: "d", tiles: [tile] }]);
  store.sync(cam, 800, 600, true, 49.25);
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  ok(decoded[0] === 1024, "缓存按投影尺寸解码", decoded.join(","));
  ok((store.debug() as { loaded: number }).loaded === 1, "解码完成后进入缓存");

  store.sync({ ...cam, zoom: 8.5 }, 800, 600, true, 49.25);
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  ok(decoded.length === 2 && decoded[1] > decoded[0], "投影变大触发重新解码", decoded.join(","));
  ok(closed.includes(1024), "旧解码位图被关闭");
  ok(evicted.includes("tile:builtin:z7-south.webp"), "重解码前通知渲染端释放旧 GL 纹理");
  ok(invalidates >= 2, "新纹理提交后请求重绘", String(invalidates));

  const latest = decoded[decoded.length - 1];
  store.clear();
  ok(closed.includes(latest), "清缓存时关闭最新位图");
}

async function staleCase(): Promise<void> {
  const tile = meta(90, 112.5, -82.676285, -79.171335, {
    file: "z7-south.webp",
    zoom: 7,
    minZoom: 6.6,
    maxZoom: 10.8,
  });
  const decoded: number[] = [];
  const closed: number[] = [];
  let resolveFirst: ((image: ImageBitmap) => void) | undefined;
  const fake = (side: number): ImageBitmap => ({
    width: side,
    height: side,
    close: () => closed.push(side),
  } as unknown as ImageBitmap);
  const store = new TerrainTileStore(
    {
      readBinary: async () => new ArrayBuffer(0),
      invalidate: () => {},
      onEvict: () => {},
    },
    async (_buf, width, height) => {
      const side = Math.max(width, height);
      decoded.push(side);
      if (decoded.length === 1) return await new Promise<ImageBitmap>((resolve) => (resolveFirst = resolve));
      return fake(side);
    }
  );
  const cam = { lng: 120, lat: -85, zoom: 7.5, w: 800, h: 600 };
  store.setSources([{ dir: "d", tiles: [tile] }]);
  store.sync(cam, 800, 600, true, 49.25);
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  ok(decoded.length === 1 && !!resolveFirst, "第一次解码已挂起");

  store.sync({ ...cam, zoom: 8.5 }, 800, 600, true, 49.25);
  resolveFirst!(fake(1024));
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  ok(closed.includes(1024), "过期的旧尺寸解码结果被关闭");
  ok((store.debug() as { loaded: number }).loaded === 0, "旧尺寸结果没有回写缓存");

  store.sync({ ...cam, zoom: 8.5 }, 800, 600, true, 49.25);
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  ok(decoded.length === 2 && decoded[1] === 2048, "随后按新尺寸重新解码", decoded.join(","));
  const debug = store.debug() as { sides: Record<string, number> };
  ok(debug.sides["tile:builtin:z7-south.webp"] === 2048, "缓存只保留最新解码尺寸");
  store.clear();
}

async function concurrencyCase(): Promise<void> {
  let reads = 0;
  const pending = new Promise<ArrayBuffer>(() => {});
  const store = new TerrainTileStore({
    readBinary: () => { reads++; return pending; },
    invalidate: () => {},
  });
  store.setSources([{
    dir: "d",
    tiles: Array.from({ length: 12 }, (_, i) => meta(90, 112.5, 22.5, 33.7, { file: `pending-${i}.webp` })),
  }]);
  const cam = { lng: 100, lat: 28, zoom: 7, w: 1920, h: 1080 };
  store.sync(cam, 1920, 1080, true, 24.63);
  store.sync(cam, 1920, 1080, true, 24.63);
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  ok(reads === 3, "连续同步仍遵守 3 个解码并发上限", String(reads));
  store.clear();
}

Promise.all([storeCase(), staleCase(), concurrencyCase()])
  .catch((e) => {
    fail++;
    console.log(`  ✗ 瓦片缓存运行期测试异常  → ${String(e)}`);
  })
  .finally(() => {
    console.log(`第 97 组：地形分块纯函数（${pass} 项通过，${fail} 项失败）`);
    if (fail) process.exit(1);
  });
