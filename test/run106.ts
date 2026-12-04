// 第 106 组：图志素材成员表、索引过滤与切换入口。
import { readFileSync } from "node:fs";
import { PlaceIndex } from "../src/index/placeIndex";
import {
  ATLAS_PATH,
  SYSTEM_ATLAS_ID,
  addAtlasMember,
  atlasAllowsPath,
  atlasIdForScope,
  copyAtlasImage,
  createAtlasEntry,
  createSystemAtlas,
  emptyAtlasVisual,
  ensureSystemAtlas,
  isLegacySanguoAtlas,
  mergeAtlasVisual,
  mergeLegacySanguoAtlas,
  parseAtlasDoc,
  readAtlasDoc,
  remapAtlasDocPaths,
  seedAtlas,
  writeAtlasDoc,
} from "../src/store/atlasStore";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}`);
  }
}

const atlas = seedAtlas("atlas_test", "测试图志", "地图场景/甲", ["地图场景/甲/长安.md"], ["地图场景/甲/路线册.md"]);
const atlasText = `format: fangyu-atlas/1
schema: 1
atlases:
  - id: atlas_test
    name: 测试图志
    placePaths: [地图场景/甲/长安.md]
    routePaths: [地图场景/甲/路线册.md]
    membershipReady: true
    legacyScope: 地图场景/甲
`;

ok(parseAtlasDoc(atlasText)?.atlases[0]?.id === "atlas_test", "解析图志成员表");
ok(parseAtlasDoc(atlasText)?.atlases[0]?.scopePaths === undefined, "旧图志未设置范围保持不限");
ok(parseAtlasDoc("format: fangyu-atlas/2\nschema: 1\natlases: []") === null, "拒绝未知图志格式");
ok(atlasIdForScope("地图场景/甲") === atlasIdForScope("地图场景/甲/"), "范围 id 归一化后稳定");
ok(atlas.placePaths.length === 1 && atlas.routePaths.length === 1 && atlas.membershipReady, "seedAtlas 生成显式成员");
const blank = createAtlasEntry("战国", "地图场景/战国", "atlas_blank");
ok(blank.id === "atlas_blank" && blank.name === "战国", "新建空白图志保留名称与稳定 id");
ok(blank.placePaths.length === 0 && blank.routePaths.length === 0 && blank.membershipReady, "新建图志不强制导入素材或演出");
const blankRoot = createAtlasEntry("库根图", "", "atlas_root");
ok(blankRoot.defaultFolder === "", "新建素材目录留白 = 库根");
ok(blankRoot.visual?.layers.length === 0 && blankRoot.visual?.layerGroups.length === 0, "新建图志不继承其他图志图层");
const scopedAtlas = createAtlasEntry("范围图", "", "atlas_scope", emptyAtlasVisual(), ["目录/甲", "单篇.md"], {
  id: "world_scope",
  path: "方舆/图志资产/atlas_scope/底图.png",
});
ok(atlasAllowsPath(scopedAtlas, "目录/甲/笔记.md"), "文件夹范围允许其下笔记");
ok(atlasAllowsPath(scopedAtlas, "单篇.md"), "文件范围允许精确笔记");
ok(!atlasAllowsPath(scopedAtlas, "目录/乙/笔记.md"), "范围外笔记不可导入");
ok(!atlasAllowsPath(createAtlasEntry("空范围", "", "atlas_empty_scope"), "任意.md"), "空范围不允许任何已有笔记");
ok(scopedAtlas.image?.id === "world_scope", "图志保存图片底图世界");
const emptyVisual = emptyAtlasVisual();
ok(emptyVisual.layers.length === 0 && emptyVisual.basemapMode === "outline", "空图志使用默认底图与空图层");
ok(emptyVisual.historyLayer === false && emptyVisual.waterLayer === true, "空图志不继承历史层并使用默认水系");
const visualA = emptyAtlasVisual();
visualA.layers.push({ id: "L1", name: "甲层", order: 1, filter: {}, style: {}, alpha: 1, hidden: false, locked: false });
visualA.terrainStrength = "soft";
visualA.routeOrder = { "路线/甲.md": 1 };
visualA.rowHidden = { L1: true };
const visualB = emptyAtlasVisual();
visualB.layers.push({ id: "L1", name: "甲层", order: 1, filter: {}, style: {}, alpha: 1, hidden: false, locked: false });
visualB.layers.push({ id: "L2", name: "乙层", order: 2, filter: {}, style: {}, alpha: 1, hidden: false, locked: false });
visualB.terrainStrength = "strong";
visualB.routeOrder = { "路线/乙.md": 2 };
visualB.rowHidden = { L2: true };
const mergedVisual = mergeAtlasVisual(visualA, visualB);
ok(mergedVisual.layers.length === 2, "合并图层按 id 去重");
ok(mergedVisual.terrainStrength === "strong", "视觉合并非集合字段以迁移来源为准");
ok(mergedVisual.routeOrder["路线/甲.md"] === 1 && mergedVisual.routeOrder["路线/乙.md"] === 2, "路线顺序记录合并");
ok(mergedVisual.rowHidden.L1 === true && mergedVisual.rowHidden.L2 === true, "行显隐记录合并");
const system = createSystemAtlas();
ok(system.id === SYSTEM_ATLAS_ID && system.source === "library", "系统地球壹号是动态全库图志");
const systemDoc = { format: "fangyu-atlas/1" as const, schema: 1 as const, atlases: [atlas] };
ok(ensureSystemAtlas(systemDoc) && systemDoc.atlases[0].id === SYSTEM_ATLAS_ID, "成员表自动补建系统图志");
ok(!ensureSystemAtlas(systemDoc), "系统图志不会重复创建");
const legacyVisual = emptyAtlasVisual();
legacyVisual.layers.push({ id: "L3", name: "三国层", order: 3, filter: {}, style: {}, alpha: 1, hidden: false, locked: false });
const legacySanguoId = atlasIdForScope("地图场景/三国");
const legacySanguo = seedAtlas(legacySanguoId, "三国", "地图场景/三国", ["地图场景/三国/长安.md"], [], legacyVisual);
const sameNameNewAtlas = seedAtlas("atlas_user_sanguo", "三国", "地图场景/三国", [], [], emptyAtlasVisual());
ok(isLegacySanguoAtlas(legacySanguo), "只认固定 id 的旧三国图志");
ok(!isLegacySanguoAtlas(sameNameNewAtlas), "用户后建同名同范围图志不会被误迁移");
const migrationDoc = { format: "fangyu-atlas/1" as const, schema: 1 as const, atlases: [createSystemAtlas(visualA), legacySanguo] };
const migration = mergeLegacySanguoAtlas(migrationDoc);
ok(migration?.changed === true && migration.legacyId === legacySanguoId, "三国图志执行合并迁移");
ok(!migrationDoc.atlases.some((a) => a.id === legacySanguoId), "迁移后删除遗留三国图志条目");
ok(migrationDoc.atlases[0]?.visual?.layers.some((l) => l.id === "L3") === true, "三国图层并入地球壹号");
ok(migrationDoc.atlases[0]?.source === "library", "地球壹号仍保持动态全库来源");

const files: any[] = [];
const caches = new Map<string, any>();
const add = (path: string, fm: any, mtime = 1) => {
  files.push({ path, basename: path.replace(/\.md$/, "").split("/").pop(), stat: { mtime, size: 1024 } });
  caches.set(path, { frontmatter: fm, links: [], tags: [] });
};
add("地图场景/甲/00-场景.md", { 类型: "场景", 范围: "地图场景/甲", 存在: "184..280" });
add("地图场景/甲/长安.md", { 类型: "地点", 坐标: "34.27, 108.95", 存在: "184..280" });
add("地图场景/甲/路线册.md", { 类型: "路线册", 路线: [{ id: "r1", 名称: "甲线", 停靠: ["长安 | 34.27, 108.95", "洛阳 | 34.62, 112.45"] }] });
add("地图场景/乙/洛阳.md", { 类型: "地点", 坐标: "34.62, 112.45", 存在: "184..280" });
add("图片/殿.md", { 类型: "地点", 世界: "world_img", 位置: "31%, 67%", 存在: "184..280" });
add("图片/路线册.md", { 类型: "路线册", 路线: [{ id: "ri", 名称: "图内线", 世界: "world_img", 停靠: ["甲 | 10%, 20%", "乙 | 30%, 40%"] }] });

const disk = new Map<string, string>([[ATLAS_PATH, atlasText]]);
const binary = new Map<string, ArrayBuffer>([["图片/底图.png", new ArrayBuffer(8)]]);
const app: any = {
  vault: {
    getMarkdownFiles: () => files,
    adapter: {
      read: async (path: string) => {
        if (disk.has(path)) return disk.get(path);
        throw new Error("not found");
      },
      write: async (path: string, text: string) => {
        disk.set(path, text);
      },
      readBinary: async (path: string) => {
        if (binary.has(path)) return binary.get(path);
        throw new Error("not found");
      },
      writeBinary: async (path: string, data: ArrayBuffer) => {
        binary.set(path, data);
      },
      exists: async (path: string) => path === "方舆" || disk.has(path) || binary.has(path),
      mkdir: async () => undefined,
    },
  },
  metadataCache: {
    getFileCache: (f: any) => caches.get(f.path) ?? null,
    getFirstLinkpathDest: () => null,
  },
};

{
  const idx = new PlaceIndex(app);
  await idx.rebuild({ atlasId: "atlas_test" });
  ok(idx.places.length === 1 && idx.places[0].path === "地图场景/甲/长安.md", "索引按图志 placePaths 过滤");
  ok(idx.allRoutes.length === 2 && idx.allRoutes.some((r: any) => r.bookPath === "地图场景/甲/路线册.md"), "全量路线镜像保留图志成员（活动索引不再收录）");
  ok(idx.allPlaces.length === 3, "allPlaces 保留过滤前全库地点");
  ok(idx.atlas?.id === "atlas_test", "索引暴露当前图志成员表");
}

{
  const imageAtlas = createAtlasEntry("图片图", "", "atlas_image", emptyAtlasVisual(), [], {
    id: "world_img",
    path: "方舆/图志资产/atlas_image/底图.png",
  });
  imageAtlas.placePaths = ["图片/殿.md"];
  imageAtlas.routePaths = ["图片/路线册.md"];
  await writeAtlasDoc(app, { format: "fangyu-atlas/1", schema: 1, atlases: [imageAtlas] });
  const idx = new PlaceIndex(app);
  await idx.rebuild({ atlasId: "atlas_image" });
  ok(idx.places.length === 1 && idx.places[0].world === "world_img", "图片图志只收录对应图片世界标点");
  ok(idx.places[0].crs === "none", "图片世界标点不使用地理坐标系");
  const imgRoute = idx.allRoutes.find((r: any) => r.world === "world_img");
  ok(!!imgRoute, "图片路线仍在全量镜像里（老路线停用后不进活动索引）");
  ok(imgRoute?.stops[0].kind === "coord" && imgRoute?.stops[0].world === "world_img", "图片路线解析百分比坐标");
  ok(idx.atlasWorld?.id === "world_img", "索引暴露图志图片底图世界");
}

{
  const copied = await copyAtlasImage(app, "atlas_copy", "图片/底图.png");
  const copiedAgain = await copyAtlasImage(app, "atlas_copy", "图片/底图.png");
  ok(copied?.id === "world_atlas_copy" && copied.path.includes("/底图-") && copied.path.endsWith(".png"), "图片底图复制到图志资产目录");
  ok(binary.has(copied?.path ?? ""), "复制后的图片二进制存在");
  ok(!!copied && !!copiedAgain && copied.path !== copiedAgain.path, "重复选择图片生成独立文件，不覆盖旧底图");
}

{
  const idx = new PlaceIndex(app);
  await idx.rebuild({ activeScene: "地图场景/甲/00-场景.md" });
  ok(idx.places.length === 1 && idx.places[0].path === "地图场景/甲/长安.md", "无 atlasId 时回退旧目录 scope");
  ok(idx.atlas === null, "兼容模式不伪造图志成员表");
}

{
  await writeAtlasDoc(app, { format: "fangyu-atlas/1", schema: 1, atlases: [scopedAtlas] });
  const before = await readAtlasDoc(app);
  ok(before?.atlases.length === 1, "读取磁盘图志成员表");
  ok(await addAtlasMember(app, "atlas_scope", "place", "目录/甲/长安.md"), "范围内笔记显式导入写入成员");
  ok(await addAtlasMember(app, "atlas_scope", "place", "目录/甲/长安.md"), "重复导入幂等");
  const after = await readAtlasDoc(app);
  ok(after?.atlases[0]?.placePaths.includes("目录/甲/长安.md") === true, "导入结果写入当前图志成员");
  ok(after?.atlases[0]?.placePaths.filter((p) => p === "目录/甲/长安.md").length === 1, "成员不重复");
}

{
  await writeAtlasDoc(app, { format: "fangyu-atlas/1", schema: 1, atlases: [system] });
  const idx = new PlaceIndex(app);
  await idx.rebuild({ atlasId: SYSTEM_ATLAS_ID, activeScene: "地图场景/甲/00-场景.md" });
  ok(idx.places.length === 2 && idx.allRoutes.length === 2, "系统地球壹号全量路线镜像可用（活动索引已停用路线）");
  ok(idx.allRoutes.length === 2, "全库路线镜像可用于图志列表计数");
  ok(idx.scope === null && idx.atlas?.source === "library", "系统全库图志不受目录 scope 限制");
  ok(await addAtlasMember(app, SYSTEM_ATLAS_ID, "place", "地图场景/乙/洛阳.md"), "系统全库图志接受新素材");
  const after = await readAtlasDoc(app);
  ok(after?.atlases[0]?.placePaths.length === 0, "系统全库图志不维护静态成员副本");
}

{
  const renameVisual = emptyAtlasVisual();
  renameVisual.layers.push({
    id: "L1",
    name: "甲层",
    order: 1,
    filter: { dir: "目录/甲" },
    style: {},
    alpha: 1,
    hidden: false,
    locked: false,
    members: ["目录/甲/长安.md"],
  });
  renameVisual.routeOrder = { "目录/甲/路线册.md": 1 };
  const renameAtlas = createAtlasEntry("改名图", "目录/甲", "atlas_rename", renameVisual, ["目录/甲"], {
    id: "world_rename",
    path: "方舆/图志资产/atlas_rename/底图.png",
  });
  renameAtlas.placePaths = ["目录/甲/长安.md"];
  renameAtlas.routePaths = ["目录/甲/路线册.md"];
  const renameDoc = { format: "fangyu-atlas/1" as const, schema: 1 as const, atlases: [renameAtlas] };
  ok(remapAtlasDocPaths(renameDoc, "目录/甲", "目录/乙"), "rename 命中图志路径引用");
  ok(renameAtlas.placePaths[0] === "目录/乙/长安.md" && renameAtlas.routePaths[0] === "目录/乙/路线册.md", "rename 同步素材成员");
  ok(renameAtlas.scopePaths?.[0] === "目录/乙" && renameAtlas.defaultFolder === "目录/乙", "rename 同步范围与默认目录");
  ok(renameAtlas.visual?.layers[0]?.members?.[0] === "目录/乙/长安.md", "rename 同步图层成员");
  ok(renameAtlas.visual?.layers[0]?.filter.dir === "目录/乙", "rename 同步图层目录过滤");
  ok(renameAtlas.visual?.routeOrder["目录/乙/路线册.md"] === 1, "rename 同步路线顺序键");
}

const statusBar = readFileSync("src/ui/statusBar.ts", "utf8");
const mapView = readFileSync("src/map/mapView.ts", "utf8");
const switcher = readFileSync("src/ui/atlasSwitcher.ts", "utf8");
const editor = readFileSync("src/ui/atlasEditor.ts", "utf8");
const styles = readFileSync("styles.css", "utf8");
const newPlaceFlow = readFileSync("src/ui/newPlaceFlow.ts", "utf8");
const presetSource = readFileSync("src/pack/preset.ts", "utf8");
const presetBrowser = readFileSync("src/ui/presetBrowser.ts", "utf8");
ok(statusBar.includes("fy-sb-atlas-btn") && statusBar.includes("openAtlasSwitcher"), "左上角图志名是按钮并接切换入口");
ok(mapView.includes("new AtlasSwitcherModal") && mapView.includes("index.atlas?.name"), "地图视图打开图志弹窗并显示当前图志名");
ok(switcher.includes("onEdit") && switcher.includes("onDelete") && switcher.includes("onNew"), "图志列表支持切换、编辑、删除与新建");
ok(switcher.includes("onImport") && switcher.includes("导入素材包"), "图志弹窗提供素材包导入按钮");
ok(!statusBar.includes("预置素材包"), "素材包入口不再放在地图更多菜单");
ok(!mapView.includes("buildEmptyCta") && !mapView.includes("syncEmptyCta"), "空图志不显示导入起步卡");
ok(!presetBrowser.includes("PresetIntroModal") && presetBrowser.includes("导入到当前图志"), "素材包只保留手动导入，不弹首次提示");
ok(switcher.includes("count.places") && switcher.includes("count.routes"), "图志列表右侧显示真实点线与路线数");
ok(editor.includes("图片底图") && editor.includes("素材范围") && editor.includes("新建素材默认目录"), "图志弹窗包含图片底图、范围与默认目录");
ok(editor.includes("nameInput.disabled = false") && editor.includes("nameInput.readOnly = false"), "图志名输入框显式保持可编辑");
ok(styles.includes('.modal.fangyu-modal .fy-atlas-field input[type="text"]') && styles.includes("cursor: text"), "图志输入框有明确可编辑样式并覆盖主题规则");
ok(newPlaceFlow.includes("is-out-of-scope") && newPlaceFlow.includes("scopePaths"), "新建标点文件树限制当前图志范围");
ok(presetSource.includes('plugin.addAtlasMember("place", path)') && presetSource.includes('plugin.addAtlasMember("route", path)'), "整合包导入写入当前图志成员");
ok(!presetSource.includes("browsePackScope") && presetSource.includes('plugin.settings.activeScene = ""'), "整合包导入不创建或切换图志");
const mainSource = readFileSync("src/main.ts", "utf8");
ok(mainSource.includes("if (scopePaths !== undefined)"), "编辑旧图志时保留未设置的范围");
ok(mainSource.includes("atlasAllowsPath(this.index.atlas, f.path)"), "批量坐标化遵守当前图志范围");
ok(mainSource.includes("this.remapAtlasPaths(oldPath, file.path)"), "vault rename 接入图志路径重映射");
ok(mainSource.includes("r.bookPath ?? r.path"), "旧目录迁移使用路线册路径作为成员");
ok(mainSource.includes("private enqueueAtlas"), "图志写操作走串行队列");
ok(mainSource.includes("const atlasId = this.settings.activeAtlasId || SYSTEM_ATLAS_ID"), "切换故事保留当前图志");
ok(mapView.includes("const atlasId = this.plugin.settings.activeAtlasId || SYSTEM_ATLAS_ID"), "演出台切场保留当前图志");
ok(mapView.includes('else if (this.plugin.index.atlasWorld) this.fitWorld()'), "空图片图志按底图取景");
ok(mapView.includes("worldSwitchLocked") && mapView.includes('atlas?.source === "library"'), "图片图志与地球壹号锁定底图");

console.log(`第 106 组：图志素材成员（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
