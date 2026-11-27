// 第 98 组：地形大洲包 .fypack 的解析、安装、列出、卸载与坏包拒绝。
import {
  PACK_FORMAT,
  REGIONS_FORMAT,
  availableTerrainPacks,
  installTerrainPack,
  listInstalledTerrainPacks,
  parseTerrainPack,
  removeInstalledTerrainPack,
  terrainPackSources,
} from "../src/map/terrainPack";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

const enc = new TextEncoder();
const WEBP = new Uint8Array([82, 73, 70, 70, 4, 0, 0, 0, 87, 69, 66, 80]); // RIFF....WEBP
const LIGHTING = { type: "fixed", azimuth: 315, altitude: 45 };
const SOURCE = "AWS Terrain Tiles (public domain)";
const LICENSE = "public domain elevation; rendered hillshade generated for Fangyu";
const PACK_META = {
  lighting: LIGHTING,
  source: SOURCE,
  license: LICENSE,
  normByGroup: { "europe-z9": [0.12, 0.88] },
  description: "欧洲离线地形",
};

function makePack(over: Record<string, unknown> = {}, webp: Uint8Array = WEBP): ArrayBuffer {
  const tile = {
    file: "z9-europe-x1-y2.webp",
    version: 1,
    zoom: 9,
    tileX: 16,
    tileY: 32,
    tilesX: 8,
    tilesY: 8,
    width: 2048,
    height: 2048,
    bounds: { west: 0, east: 5.625, south: 40, north: 44 },
    minZoom: 8.2,
    maxZoom: 12,
    tile: true,
    feather: 0,
  };
  const header = {
    format: PACK_FORMAT,
    id: "europe",
    name: "欧洲 z9",
    zoom: 9,
    bytes: webp.byteLength,
    tiles: [{ ...tile, offset: 0, length: webp.byteLength }],
    ...PACK_META,
    ...over,
  };
  const h = enc.encode(JSON.stringify(header));
  const buf = new ArrayBuffer(10 + h.byteLength + webp.byteLength);
  const v = new DataView(buf);
  for (const [i, c] of enc.encode("FYTP").entries()) v.setUint8(i, c);
  v.setUint16(4, 1, true);
  v.setUint32(6, h.byteLength, true);
  new Uint8Array(buf, 10, h.byteLength).set(h);
  new Uint8Array(buf, 10 + h.byteLength, webp.byteLength).set(webp);
  return buf;
}

// 解析
{
  const doc = parseTerrainPack(makePack());
  ok(doc.id === "europe" && doc.tiles.length === 1, "合法包可解析");
  ok(doc.tiles[0].bounds?.west === 0, "瓦片 bounds 保留");
  ok(JSON.stringify(doc.lighting) === JSON.stringify(LIGHTING), "包头 lighting 保留");
  ok(doc.source === SOURCE && doc.license === LICENSE, "包头 source/license 保留");
  ok(JSON.stringify(doc.normByGroup) === JSON.stringify(PACK_META.normByGroup), "包头扩展元数据保留");
}
{
  const bad = (buf: ArrayBuffer, re: RegExp, msg: string) => {
    let err = "";
    try {
      parseTerrainPack(buf);
    } catch (e) {
      err = e instanceof Error ? e.message : String(e);
    }
    ok(re.test(err), msg, err);
  };
  bad(new ArrayBuffer(4), /太小/, "拒绝过短");
  const magic = makePack();
  new DataView(magic).setUint8(0, 0);
  bad(magic, /magic/, "拒绝 magic 不符");
  bad(makePack({ id: "../x" }), /id 非法/, "拒绝 id 路径穿越");
  bad(
    makePack({
      tiles: [
        {
          file: "../a.webp",
          version: 1,
          zoom: 9,
          tileX: 0,
          tileY: 0,
          width: 8,
          height: 8,
          bounds: { west: 0, east: 1, south: 0, north: 1 },
          offset: 0,
          length: WEBP.byteLength,
        },
      ],
    }),
    /路径/,
    "拒绝文件名路径穿越"
  );
  bad(
    makePack({
      tiles: [
        {
          file: "a.webp",
          version: 1,
          zoom: 9,
          tileX: 0,
          tileY: 0,
          width: 8,
          height: 8,
          bounds: { west: 0, east: 1, south: 0, north: 1 },
          offset: 0,
          length: 9999,
        },
      ],
    }),
    /越界/,
    "拒绝瓦片越界"
  );
  const badWebp = new Uint8Array(WEBP);
  badWebp[8] = 0;
  let err = "";
  const fakeApp = { vault: { configDir: ".obsidian", adapter: fakeAdapter() } } as any;
  try {
    await installTerrainPack(fakeApp, makePack({}, badWebp));
  } catch (e) {
    err = e instanceof Error ? e.message : String(e);
  }
  ok(/WebP/.test(err), "安装时拒绝非 WebP 数据", err);
}

function fakeAdapter() {
  const files = new Map<string, string | ArrayBuffer>();
  return {
    files,
    async exists(p: string) {
      for (const k of files.keys()) if (k === p || k.startsWith(p + "/")) return true;
      return false;
    },
    async mkdir() {},
    async read(p: string) {
      const v = files.get(p);
      if (v == null) throw new Error("missing " + p);
      return typeof v === "string" ? v : new TextDecoder().decode(v);
    },
    async readBinary(p: string) {
      const v = files.get(p);
      if (v == null) throw new Error("missing " + p);
      return typeof v === "string" ? enc.encode(v).buffer : v;
    },
    async write(p: string, t: string) {
      files.set(p, t);
    },
    async writeBinary(p: string, b: ArrayBuffer) {
      files.set(p, b);
    },
    async remove(p: string) {
      files.delete(p);
    },
    async rmdir(p: string) {
      for (const k of [...files.keys()]) if (k === p || k.startsWith(p + "/")) files.delete(k);
    },
  };
}

const adapter = fakeAdapter();
const app = { vault: { configDir: ".obsidian", adapter } } as any;
const root = ".obsidian/plugins/fangyu/user-terrain";
const builtin = ".obsidian/plugins/fangyu/data/terrain";

{
  const rec = await installTerrainPack(app, makePack());
  ok(rec.id === "europe" && rec.tiles === 1, "安装返回包信息", JSON.stringify(rec));
  ok(adapter.files.has(`${root}/europe/tiles/z9-europe-x1-y2.webp`), "瓦片写入 user-terrain");
  ok(adapter.files.has(`${root}/europe/tiles.json`), "包内清单写入");
  const installed = JSON.parse(adapter.files.get(`${root}/europe/tiles.json`) as string);
  ok(JSON.stringify(installed.lighting) === JSON.stringify(LIGHTING), "安装清单写出 lighting");
  ok(installed.source === SOURCE && installed.license === LICENSE, "安装清单写出 source/license");
  ok(
    JSON.stringify(installed.normByGroup) === JSON.stringify(PACK_META.normByGroup) &&
      installed.description === PACK_META.description,
    "安装清单不丢包头扩展元数据"
  );
  ok(installed.tiles[0].offset === undefined && installed.tiles[0].length === undefined, "安装瓦片不写 blob 偏移");
  const idx = JSON.parse(adapter.files.get(`${root}/installed.json`) as string);
  ok(idx.packs?.[0]?.id === "europe", "installed.json 更新");
  const list = await listInstalledTerrainPacks(app);
  ok(list.length === 1 && list[0].name === "欧洲 z9", "列出已安装包");
  const sources = await terrainPackSources(app);
  ok(sources.length === 1 && sources[0].pack === "europe" && sources[0].tiles.length === 1, "运行期来源可读");
}

{
  adapter.files.set(
    `${builtin}/regions.json`,
    JSON.stringify({
      format: REGIONS_FORMAT,
      regions: [{ key: "europe", name: "欧洲", zoom: 9, tiles: 1, bytes: 12, file: "europe.fypack" }],
    })
  );
  const avail = await availableTerrainPacks(app);
  ok(avail.length === 1 && avail[0].file === "europe.fypack", "可下载清单可读");
}

{
  await removeInstalledTerrainPack(app, "europe");
  ok(!adapter.files.has(`${root}/europe/tiles/z9-europe-x1-y2.webp`), "卸载删除瓦片");
  ok(!adapter.files.has(`${root}/europe/tiles.json`), "卸载删除包清单");
  const list = await listInstalledTerrainPacks(app);
  ok(list.length === 0, "卸载后已安装列表为空");
}

console.log(`第 98 组：地形大洲包（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
