// 第 85 组：离线地形晕渲的元数据与屏幕定位。
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import {
  isTerrainMeta,
  isTerrainSetMeta,
  isTerrainTileSet,
  drawTerrainLayer,
  terrainMercHeight,
  terrainRect,
  type TerrainMeta,
  type TerrainSetMeta,
  type TerrainTileSet,
} from "../src/map/render/terrain";
import { latToWorldY, lngToWorldX, worldYToLat } from "../src/geo/mercator";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

const meta: TerrainMeta = {
  version: 1,
  zoom: 6,
  tileX: 41,
  tileY: 18,
  tilesX: 19,
  tilesY: 14,
  width: 4864,
  height: 3584,
};

{
  ok(isTerrainMeta(meta), "合法元数据通过");
  ok(!isTerrainMeta({ ...meta, version: 2 }), "拒绝不支持的版本");
  ok(!isTerrainMeta({ ...meta, width: 0 }), "拒绝零宽图像");
  ok(!isTerrainMeta(null), "拒绝空元数据");
}

{
  const edge = -(Math.atan(Math.sinh(Math.PI)) * 180) / Math.PI;
  const polar: TerrainMeta = {
    ...meta,
    zoom: 7,
    tileX: 96,
    tileY: 120,
    width: 2048,
    height: 2560,
    bounds: { west: 90, east: 112.5, south: -90, north: -82.67 },
    polarEdgeLat: edge,
    polarEdgeY: 2048,
  };
  ok(isTerrainMeta(polar), "带极区扇区的瓦片元数据通过");
  ok(!isTerrainMeta({ ...polar, polarEdgeY: undefined }), "拒绝只有极区纬度没有源图行号");
  ok(!isTerrainMeta({ ...polar, polarEdgeY: 3000 }), "拒绝极区起点超出源图");
  ok(terrainMercHeight(polar) === 2048, "平面模式只取 Mercator 源区");
  const r = terrainRect(polar, { w: 1000, h: 700, zoom: 7, center: { lng: 100, lat: -85 } });
  ok(!!r && r.sh === 2048, "平面矩形高度不含极区扇区", r ? String(r.sh) : "null");

  let drawArgs: number[] = [];
  const ctx = {
    save() {},
    restore() {},
    drawImage(...args: unknown[]) {
      drawArgs = args.slice(1) as number[];
    },
  } as unknown as CanvasRenderingContext2D;
  const image = { width: 1638, height: 2048 } as unknown as CanvasImageSource;
  const view = { w: 2048, h: 2048, zoom: 7, center: { lng: 101.25, lat: worldYToLat(248, 0) } };
  ok(drawTerrainLayer(ctx, { image, meta: polar }, view), "动态解码后的极区瓦片可平面绘制");
  ok(
    drawArgs.length === 8 && Math.abs(drawArgs[2] - 1638) < 1e-6 && Math.abs(drawArgs[3] - 1638.4) < 1e-6,
    "平面源矩形按实际解码尺寸与 Mercator 比例裁剪",
    drawArgs.join(",")
  );
}

{
  const view = { w: 1000, h: 700, zoom: 6, center: { lng: 105, lat: 35 } };
  const r = terrainRect(meta, view);
  ok(!!r, "中国中心能看到地形");
  if (r) {
    ok(r.sw === 4864 && r.sh === 3584, "同级缩放按原像素绘制", `${r.sw}x${r.sh}`);
    const expectX = 41 * 256 - lngToWorldX(105, 0) * 64 + 500;
    const expectY = 18 * 256 - latToWorldY(35, 0) * 64 + 350;
    ok(Math.abs(r.sx - expectX) < 1e-6 && Math.abs(r.sy - expectY) < 1e-6, "屏幕定位按 Web Mercator 对齐");
  }
}

{
  const r7 = terrainRect(meta, { w: 1000, h: 700, zoom: 7, center: { lng: 105, lat: 35 } });
  ok(!!r7 && Math.abs(r7.sw - 9728) < 1e-6, "放大一级图像尺寸翻倍", r7 ? String(r7.sw) : "null");
  const r5 = terrainRect(meta, { w: 1000, h: 700, zoom: 5, center: { lng: 105, lat: 35 } });
  ok(!!r5 && Math.abs(r5.sw - 2432) < 1e-6, "缩小一级图像尺寸减半", r5 ? String(r5.sw) : "null");
  const half = terrainRect(meta, { w: 1000, h: 700, zoom: 6.5, center: { lng: 105, lat: 35 } });
  ok(!!half && Math.abs(half.sw - 4864 * Math.SQRT2) < 1e-6, "小数缩放连续");
  const base = terrainRect(meta, { w: 1000, h: 700, zoom: 6, center: { lng: 105, lat: 35 } });
  const shifted = terrainRect(meta, { w: 1000, h: 700, zoom: 6, center: { lng: 105, lat: 35 } }, 100);
  ok(!!shifted && !!base && Math.abs(shifted.sx - base.sx - 100) < 1e-6, "横向复制偏移只改 X");
}

{
  const far = terrainRect(meta, { w: 1000, h: 700, zoom: 6, center: { lng: -150, lat: 35 } });
  ok(far === null, "视口完全在图像外时剔除");
  ok(terrainRect(meta, { w: 0, h: 700, zoom: 6, center: { lng: 105, lat: 35 } }) === null, "零宽视口不画");
  ok(terrainRect(meta, { w: 1000, h: 700, zoom: NaN, center: { lng: 105, lat: 35 } }) === null, "非法缩放不画");
}

{
  const raw = fs.readFileSync("data/terrain/layers.json", "utf8");
  const set = JSON.parse(raw) as TerrainSetMeta;
  ok(isTerrainSetMeta(set), "随仓库分发的 layers.json 合法");
  ok(set.layers.length >= 1, "至少包含全球层", String(set.layers.length));
  const world = set.layers.find((l) => l.wrap === true);
  const detail = set.layers.find((l) => !l.wrap);
  ok(!!world, "有横向无缝的全球层");
  // 亚洲细节层（relief）与 z7 补丁（relief-cn）已下线：细节改由 z5/z6/z7 瓦片承担，
  // layers.json 里允许只剩全球层。残留的非 wrap 层仍要能通过尺寸校验。
  if (detail) ok(detail.width > 0, "残留细节层尺寸合法");
  if (world) {
    ok(world.zoom === 4 && world.width === 4096 && world.height === 4096, "全球层为 z4 4096×4096", `${world.zoom}/${world.width}x${world.height}`);
    ok(world.tileX === 0 && world.tileY === 0 && world.tilesX === 16 && world.tilesY === 16, "全球层覆盖整张世界图");
    ok(fs.existsSync(`data/terrain/${world.file}`), "全球层文件存在", world.file);
  }
  if (detail) {
    ok(detail.zoom >= 5 && detail.width >= 4096 && detail.height >= 3072, "细节层尺寸足够覆盖中国", `${detail.width}x${detail.height}`);
    ok(fs.existsSync(`data/terrain/${detail.file}`), "细节层文件存在", detail.file);
  }
  ok(!isTerrainSetMeta({ version: 1, layers: [] }), "拒绝空图层清单");
  ok(!isTerrainSetMeta({ version: 1, layers: [{ file: "x.webp" }] }), "拒绝缺元数据的图层");
}

// 分块清单（构建后存在；不存在时视为尚未烘焙，不阻塞其它测试）
{
  const p = "data/terrain/tiles.json";
  if (fs.existsSync(p)) {
    const doc = JSON.parse(fs.readFileSync(p, "utf8")) as TerrainTileSet;
    ok(isTerrainTileSet(doc), "tiles.json 合法");
    ok(doc.tiles.length >= 1, `瓦片数 ${doc.tiles.length}`);
    ok(doc.tiles.every((t) => t.tile === true && t.feather === 0), "瓦片都带 tile/feather=0");
    const polar = doc.tiles.filter((t) => t.polarEdgeY != null);
    ok(polar.length === 28, "南极 z5/z6/z7 共 28 块并入极区扇区", String(polar.length));
    ok(doc.tiles.filter((t) => t.source?.includes("Bedmap3")).length === 95, "南极陆区使用 Bedmap3 500m 冰面高程");
    ok(
      polar.every((t) => t.bounds?.south === -90 && (t.polarEdgeY ?? 0) < t.height && (t.polarEdgeLat ?? 0) < -85),
      "极区瓦片元数据完整"
    );
    let missing = 0;
    for (const t of doc.tiles) if (!fs.existsSync(`data/terrain/tiles/${t.file}`)) missing++;
    ok(missing === 0, "瓦片文件齐全", `缺 ${missing}`);
    const zs = new Set(doc.tiles.map((t) => t.zoom));
    ok(zs.size >= 1, `层级 ${[...zs].join(",")}`);
  }
}

{
  const flatRender = fs.readFileSync("src/map/render/flatRender.ts", "utf8");
  ok(flatRender.includes('ctx.clip(land, "evenodd")'), "平面地形裁到矢量陆地，避免羽化 alpha 在海上形成灰边");
  ok(flatRender.includes("const land = frameLand ?? o.all"), "世界轮廓未就绪时地形仍裁到中国陆地");
  ok(!flatRender.includes("HALO_SOLID"), "平面中国海岸不再叠加白衬底，避免厚灰边");
  ok(flatRender.includes('if (fc === "中国" && lv.country > 0.004)'), "平面聚焦中国使用通用国界补绘");
}

{
  const mapView = fs.readFileSync("src/map/mapView.ts", "utf8");
  const exporters = fs.readFileSync("src/export/exporters.ts", "utf8");
  ok(mapView.includes("async awaitTerrainReady("), "视图提供地形就绪等待，导出不再拍空层");
  ok(exporters.includes("await this.host.awaitTerrainReady()"), "图版与截图都等待地形");
  ok(mapView.includes("projectionScale(1, cam.perspective ?? 0)"), "球面选档计入透视中心密度");
  ok(mapView.includes("tileFade(this.zoom, l.meta)"), "地形瓦片启用 min/maxZoom 淡入淡出");
  ok(mapView.includes("releaseTerrainGLBase(layer.id)"), "关闭地形时释放基础 GL 纹理");
}

// build-terrain.py 纯函数：构建指纹与 resume 闸门（不下载、不写地形资产）。
{
  const dir = fs.mkdtempSync(`${process.env.TEMP ?? "/tmp"}/fangyu-build-key-`);
  try {
    const script = `
import importlib.util
import json
import sys
from pathlib import Path

build_path = Path("tools/build-terrain.py").resolve()
sys.path.insert(0, str(build_path.parent))
spec = importlib.util.spec_from_file_location("build_terrain", build_path)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
root = Path(sys.argv[1])
world = root / "world.json"
china = root / "china.json"
world.write_bytes(b"world-v1")
china.write_bytes(b"china-v1")
base = dict(
    z=9,
    bounds={"west": 0.0, "east": 1.0, "south": 40.0, "north": 41.0},
    lighting={"type": "fixed", "azimuth": 315.0, "altitude": 45.0},
    norm=(0.1, 0.9),
    quality=82,
    halo=1,
    world_sha256=mod.file_sha256(world),
    china_sha256=mod.file_sha256(china),
)
key = mod.terrain_build_key(**base)
variants = []
for field, value in (
    ("z", 10),
    ("bounds", {**base["bounds"], "east": 2.0}),
    ("lighting", {**base["lighting"], "altitude": 40.0}),
    ("norm", (0.2, 0.9)),
    ("quality", 80),
    ("halo", 2),
):
    variants.append(mod.terrain_build_key(**{**base, field: value}) != key)
world.write_bytes(b"world-v2")
variants.append(mod.terrain_build_key(**{**base, "world_sha256": mod.file_sha256(world)}) != key)
china.write_bytes(b"china-v2")
variants.append(mod.terrain_build_key(**{**base, "china_sha256": mod.file_sha256(china)}) != key)
missing = root / "missing.json"
missing_hash = mod.file_sha256(missing)
empty = root / "empty.json"
empty.write_bytes(b"")
entry = {"buildKey": key}
tile = root / "tile.webp"
tile.write_bytes(b"webp")
resume = [
    mod.can_resume(entry, entry, tile),
    not mod.can_resume(entry, None, tile),
    not mod.can_resume(entry, {"buildKey": "old"}, tile),
    not mod.can_resume(entry, entry, root / "absent.webp"),
]
tile.write_bytes(b"")
resume.append(not mod.can_resume(entry, entry, tile))
print(json.dumps({
    "stable": key == mod.terrain_build_key(**base) and len(key) == 64,
    "variants": variants,
    "missingDistinct": missing_hash == "missing" and missing_hash != mod.file_sha256(empty),
    "resume": resume,
}))
`;
    const result = JSON.parse(execFileSync("python", ["-c", script, dir], { encoding: "utf8" }));
    ok(result.stable, "buildKey 稳定且为 SHA-256");
    ok(result.variants.length === 8 && result.variants.every(Boolean), "buildKey 覆盖全部指定构建输入");
    ok(result.missingDistinct, "轮廓缺失与空文件指纹不同");
    ok(
      result.resume.length === 5 && result.resume.every(Boolean),
      "resume 仅复用同 buildKey 的非空文件"
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

console.log(`\n地形晕渲：${pass} 项通过，${fail} 项失败`);
if (fail) process.exit(1);
