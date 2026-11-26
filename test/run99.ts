// 第 99 组：Cube 地形（六面坐标 / 可见面 / LOD / 加载缓存）。
import { readFileSync } from "node:fs";
import {
  CUBE_FACE_ORDER,
  cubeDirection,
  cubeFaceUV,
  directionToGeo,
  geoDirection,
  isCubeManifest,
  pickCubeFaceMeta,
  selectCubeFaces,
  visibleCubeFaces,
  type CubeFace,
  type CubeFaceMeta,
  type CubeManifest,
} from "../src/map/render/cubeTerrain";
import { CubeTerrainStore } from "../src/map/cubeTerrainTiles";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

const close = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps;
const closeVec = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) =>
  close(a.x, b.x) && close(a.y, b.y) && close(a.z, b.z);

const centers: Record<CubeFace, { x: number; y: number; z: number }> = {
  px: { x: 1, y: 0, z: 0 },
  nx: { x: -1, y: 0, z: 0 },
  py: { x: 0, y: 1, z: 0 },
  ny: { x: 0, y: -1, z: 0 },
  pz: { x: 0, y: 0, z: 1 },
  nz: { x: 0, y: 0, z: -1 },
};

for (const face of CUBE_FACE_ORDER) {
  ok(closeVec(cubeDirection(face, 0.5, 0.5), centers[face]), `${face} 面心方向正确`);
  for (const u of [0.01, 0.25, 0.5, 0.75, 0.99]) {
    for (const v of [0.01, 0.25, 0.5, 0.75, 0.99]) {
      const d = cubeDirection(face, u, v);
      const hit = cubeFaceUV(d);
      ok(hit.face === face && close(hit.u, u, 1e-5) && close(hit.v, v, 1e-5), `${face} UV 往返 ${u},${v}`);
    }
  }
}

const edgeCases: Array<[CubeFace, number, number, CubeFace, number, number]> = [
  ["px", 0, 0.3, "pz", 1, 0.3],
  ["px", 1, 0.7, "nz", 0, 0.7],
  ["py", 0.4, 1, "pz", 0.4, 0],
  ["ny", 0.6, 0, "pz", 0.6, 1],
  ["nx", 0, 0.2, "nz", 1, 0.2],
  ["py", 0.8, 0, "nz", 0.2, 0],
];
for (const [a, au, av, b, bu, bv] of edgeCases) {
  ok(closeVec(cubeDirection(a, au, av), cubeDirection(b, bu, bv)), `${a}/${b} 共享边连续`);
}

const south = cubeDirection("ny", 0.5, 0.5);
const southGeo = directionToGeo(south);
ok(close(southGeo.lat, -90), "南极位于 -Y 面中心");
ok(cubeFaceUV(south).face === "ny", "南极方向归入 -Y 面");
ok(closeVec(geoDirection(0, 0), { x: 1, y: 0, z: 0 }), "0°E 赤道对应 +X");
ok(closeVec(geoDirection(90, 0), { x: 0, y: 0, z: 1 }), "90°E 赤道对应 +Z");

const cam = (lng: number, lat: number, zoom = 7.5) => ({ lng, lat, zoom, w: 1920, h: 1080 });
ok(visibleCubeFaces(cam(0, -90)).join(",") === "ny", "南极中心只加载 -Y 面");
ok(visibleCubeFaces(cam(0, 90)).join(",") === "py", "北极中心只加载 +Y 面");
ok(visibleCubeFaces(cam(180, 0)).join(",") === "nx", "背向 +X 时加载 -X");
ok(visibleCubeFaces(cam(0, -80)).length > 1, "接近极区但非正极点时保留球缘相邻面");
ok(visibleCubeFaces(cam(0, 0)).length >= 1 && visibleCubeFaces(cam(0, 0)).length <= 3, "普通视角最多三面");

const faces: CubeFaceMeta[] = CUBE_FACE_ORDER.flatMap((face) => [
  { face, file: `cube-${face}-1024.webp`, size: 1024, minZoom: 0, maxZoom: 5.6, bytes: 100 },
  { face, file: `cube-${face}-${face === "ny" ? 4096 : 2048}.webp`, size: face === "ny" ? 4096 : 2048, minZoom: 5.4, maxZoom: 14, bytes: 200 },
]);
const manifest: CubeManifest = {
  format: "fangyu-terrain-cube/1",
  version: 1,
  faces,
  source: "test",
  license: "test",
  attribution: "test",
  faceOrder: [...CUBE_FACE_ORDER],
  legacyCutLat: -58,
};
ok(isCubeManifest(manifest), "合法 Cube 清单通过");
ok(!isCubeManifest({ ...manifest, version: 2 }), "拒绝版本 2");
ok(!isCubeManifest({ ...manifest, faces: [] }), "拒绝空清单");
ok(!isCubeManifest({ ...manifest, faces: [...faces, faces[0]] }), "拒绝重复面级别");
ok(!isCubeManifest({ ...manifest, faces: [{ ...faces[0], file: "../x.webp" }, ...faces.slice(1)] }), "拒绝路径穿越");
ok(!isCubeManifest({ ...manifest, faces: [{ ...faces[0], size: 1000 }, ...faces.slice(1)] }), "拒绝非二次幂尺寸");
ok(!isCubeManifest({ ...manifest, attribution: "" }), "拒绝缺署名");

ok(pickCubeFaceMeta(faces, "ny", 4)?.size === 1024, "低缩放选低层");
ok(pickCubeFaceMeta(faces, "ny", 7.5)?.size === 4096, "南极高层为 4096");
ok(pickCubeFaceMeta(faces, "px", 7.5)?.size === 2048, "其他面高层为 2048");
ok(pickCubeFaceMeta(faces, "px", 5.7, 1024)?.size === 1024, "LOD 滞回避免抖动");
ok(selectCubeFaces(manifest, cam(0, -90, 7.5)).length === 1, "南极选块只有一面");

async function storeCase(): Promise<void> {
  const reads: string[] = [];
  const closed: number[] = [];
  let invalidates = 0;
  const store = new CubeTerrainStore(
    "d",
    {
      readBinary: async (p) => { reads.push(p); return new ArrayBuffer(0); },
      invalidate: () => { invalidates++; },
    },
    async () => ({ close: () => closed.push(1) } as unknown as ImageBitmap)
  );
  store.setManifest(manifest);
  store.sync(cam(0, -90, 7.5));
  for (let i = 0; i < 20 && !(store.debug() as { baseReady: boolean }).baseReady; i++) {
    store.sync(cam(0, -90, 7.5));
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  for (let i = 0; i < 20; i++) {
    store.sync(cam(0, -90, 7.5));
    const layers = store.loadedLayers(cam(0, -90, 7.5));
    if (layers[0]?.meta.size === 4096) break;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  ok(reads.every((p) => p.startsWith("d/cube/cube-")), "Cube 文件路径正确");
  ok((store.debug() as { loaded: number }).loaded >= 6, "六面低层预加载完成", String((store.debug() as { loaded: number }).loaded));
  ok((store.debug() as { baseReady: boolean }).baseReady, "低层覆盖完整后才切换");
  const layers = store.loadedLayers(cam(0, -90, 7.5));
  ok(layers.length === 1 && layers[0].meta.face === "ny", "南极只绘制 -Y 面");
  ok(layers[0]?.meta.size === 4096, "南极高层已接管", String(layers[0]?.meta.size));
  ok(invalidates >= 6, "加载完成触发重绘");
  store.clear();
  ok(closed.length >= 6, "清缓存关闭全部位图");
}

storeCase()
  .catch((e) => {
    fail++;
    console.log(`  ✗ Cube store 运行期测试异常  → ${String(e)}`);
  })
  .finally(() => {
    const shader = readFileSync("src/map/render/globeTerrainGL.ts", "utf8");
    const actualCube = JSON.parse(readFileSync("data/terrain/cube.json", "utf8"));
    ok(isCubeManifest(actualCube), "生产 Cube 清单通过严格校验");
ok(shader.includes("float cubeOwner(vec3 d)"), "Cube shader 有明确面归属函数");
ok(shader.includes("abs(cubeOwner(d) - u_cubeFace) > 0.1"), "Cube shader 拒绝非所属面，防止多面叠印");
const cubePassAt = shader.indexOf('if (!("face" in l.meta)) continue;');
const detailPassAt = shader.indexOf("const details: TerrainLayer[] = [];");
ok(cubePassAt >= 0 && detailPassAt > cubePassAt, "Cube 打底先于区域地形，避免 z9 被不透明 Cube 覆盖");
ok(shader.includes("const RELIEF_FRAG"), "地形补光使用独立后处理 shader");
const terrainFrag = shader.slice(shader.indexOf("const FRAG"), shader.indexOf("const RELIEF_FRAG"));
ok(!terrainFrag.includes("cameraRelief"), "颜色 pass 不重复补光");
ok(shader.includes("float alphaWeight(vec4 c)"), "补光邻域按透明度加权，忽略隐藏 RGB");
ok(shader.includes("float supportX = min(") && shader.includes("float supportY = min("), "海岸两侧缺少支撑时抑制梯度");
ok(shader.includes("-gx * 3.5, -gy * 3.5"), "补光增益从 7.0 降到 3.5");
ok(shader.includes("0.84 + 0.16 * smoothstep"), "补光对比度收敛到 16%");
ok(!shader.includes("u_texelSize"), "后处理使用最终屏幕像素尺寸，不再依赖源纹理 metadata");
ok(shader.includes("if (!applyRelief(out))"), "所有地形层合成后只应用一次补光");
ok(shader.includes('outCtx.globalCompositeOperation = "copy"'), "补光结果替换原始合成缓存，静止帧不重复计算");
ok(shader.includes("vec3(-0.42, 0.52, 0.74)"), "相机跟随光方向与纸本样张一致");

console.log(`第 99 组：Cube 地形（${pass} 项通过，${fail} 项失败）`);
    if (fail) process.exit(1);
  });
