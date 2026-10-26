// 第六组单测：图层栈纯逻辑（方案 B P0）——匹配 / B1 归属 / 首次迁移 / 自愈重排
import { ensureTypeLayers, isRouteLocked, layerMatches, reorderAutoLayers, resolveLayerOf, routeLayerOf } from "../src/map/layers";
import type { DockLayer } from "../src/settings";
import type { Place } from "../src/index/placeIndex";

let pass = 0;
let fail = 0;

function ok(cond: boolean, msg: string): void {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  ✗ ${msg}`);
  }
}

function place(over: Partial<Place>): Place {
  return {
    id: "p1",
    path: "地图场景/三国/都邑/洛阳.md",
    title: "洛阳",
    label: "",
    lat: 34.6,
    lng: 112.4,
    gLat: 34.6,
    gLng: 112.4,
    layer: "都邑",
    hierarchy: "中国/河南/洛阳",
    crs: "wgs84",
    start: 200,
    end: 300,
    tags: ["三国", "都城"],
    mtime: 0,
    weight: 1,
    source: { key: "坐标", field: "coord", index: 0 },
    ...over,
  } as Place;
}

function layer(over: Partial<DockLayer> & { id: string }): DockLayer {
  return {
    name: over.id,
    order: 0,
    filter: {},
    style: {},
    alpha: 1,
    hidden: false,
    locked: false,
    ...over,
  };
}

// ---------- layerMatches ----------

{
  const p = place({});
  ok(!layerMatches({}, p), "空 filter 不匹配任何点（新建层必须是空的）");
  // 空层要收点只能靠成员表（右键「添加到…」/引入标点走的就是这条路）
  ok(layerMatches({}, p, [p.path]), "成员表命中：空规则层靠收纳收点");
  ok(!layerMatches({}, p, ["别处的笔记.md"]), "成员表里没有就不算");
  ok(layerMatches({ type: "都邑" }, p), "type 命中");
  ok(!layerMatches({ type: "战役" }, p), "type 不命中");
  ok(layerMatches({ tag: "三国" }, p), "tag 命中");
  ok(!layerMatches({ tag: "魏晋" }, p), "tag 不命中");
  ok(layerMatches({ dir: "地图场景/三国" }, p), "dir 前缀命中");
  ok(!layerMatches({ dir: "地图场景/魏" }, p), "dir 前缀不命中（不能半段匹配）");
  ok(layerMatches({ type: "都邑", tag: "三国", dir: "地图场景/三国" }, p), "三条件 AND 全中");
  ok(!layerMatches({ type: "都邑", tag: "魏晋" }, p), "AND 有一个不中就不匹配");
}

// ---------- resolveLayerOf（B1 上层优先） ----------

{
  const p = place({});
  // 兜底层靠成员表收点（空 filter 已经不再匹配全部）
  const all = layer({ id: "all", order: 1, filter: {}, members: [p.path] });
  const type = layer({ id: "ty", order: 5, filter: { type: "都邑" } });
  ok(resolveLayerOf([all, type], p)?.id === "ty", "order 大的层赢（上层优先）");
  ok(resolveLayerOf([type, all], p)?.id === "ty", "与数组顺序无关，只认 order");
  ok(resolveLayerOf([layer({ id: "x", order: 9, filter: { type: "战役" } }), all], p)?.id === "all", "高 order 不命中时退到下一个");
  ok(resolveLayerOf([layer({ id: "x", order: 9, filter: { type: "战役" } })], p) === null, "谁都不命中返回 null");
  // 空层（新建图层）在栈顶也不能抢点：这是 2026-10-24「新建图层 59 点」那个 bug
  ok(resolveLayerOf([layer({ id: "empty", order: 99, filter: {} }), type], p)?.id === "ty", "空层在栈顶也不抢别人的人");
  // order 相同：按数组序取第一个（稳定、可复现）
  const a = layer({ id: "a", order: 3, filter: { tag: "三国" } });
  const b = layer({ id: "b", order: 3, filter: { tag: "三国" } });
  ok(resolveLayerOf([a, b], p)?.id === "a", "order 打平取数组序第一个（可复现）");
}

// ---------- ensureTypeLayers（迁移 + 新类型补层） ----------

{
  // 首次迁移：["都邑", "战役", "寻访"] → 第一个类型在最上面（order 最大）
  const ls: DockLayer[] = [];
  const added = ensureTypeLayers(ls, ["都邑", "战役", "寻访"], (() => {
    let n = 0;
    return () => `L${++n}`;
  })());
  ok(ls.length === 3, "三个类型补三层");
  ok(added.length === 3 && added[0] === "L1", "返回新补的 id");
  const byName = new Map(ls.map((l) => [l.name, l]));
  ok((byName.get("都邑")?.order ?? 0) > (byName.get("战役")?.order ?? 0), "第一个类型 order 最大（栈顶）");
  ok((byName.get("战役")?.order ?? 0) > (byName.get("寻访")?.order ?? 0), "按传入序递减");
  ok(ls.every((l) => l.alpha === 1 && !l.hidden && !l.locked), "新层默认全显不锁");

  // 已有专属层的类型不重复补
  const again = ensureTypeLayers(ls, ["都邑", "战役", "寻访"], () => "X");
  ok(again.length === 0 && ls.length === 3, "已有层不重复补");

  // 新出现的类型补到栈顶（order 比现有都大）
  const ls2: DockLayer[] = [layer({ id: "a", order: 10, filter: { type: "都邑" } })];
  const add2 = ensureTypeLayers(ls2, ["都邑", "战役"], () => "new");
  ok(add2.length === 1 && ls2.length === 2, "只补缺的");
  ok(ls2[1].order > 10 && ls2[1].filter.type === "战役", "新类型补到栈顶");

  // 用户自建的空层（无规则）不算类型的专属层——类型仍要补
  const ls3: DockLayer[] = [layer({ id: "all", order: 99, filter: {} })];
  const add3 = ensureTypeLayers(ls3, ["都邑"], () => "n");
  ok(add3.length === 1 && ls3.length === 2, "空 filter 层不挡住类型补层");
}

// ---------- reorderAutoLayers（自愈：只动 auto 层，幂等） ----------

{
  // 早期迁移的旧档：order 递增，最后一个类型压在栈顶（与 stats 顺序相反）
  const ls: DockLayer[] = [
    layer({ id: "a", order: 2, name: "战役", filter: { type: "战役" }, auto: true }),
    layer({ id: "b", order: 3, name: "都邑", filter: { type: "都邑" }, auto: true }),
    layer({ id: "c", order: 4, name: "院校", filter: { type: "院校" }, auto: true }),
  ];
  const stats = ["战役", "都邑", "院校"]; // 数量降序：第一个该在栈顶
  const changed = reorderAutoLayers(ls, stats);
  ok(changed, "顺序不对时报告有改动");
  ok(ls[0].order === 4 && ls[1].order === 3 && ls[2].order === 2, "stats 第一个拿最高 order（战役上栈顶）");
  ok(!reorderAutoLayers(ls, stats), "幂等：再跑一遍无改动");
  // 用户自建的层不碰
  const withUser: DockLayer[] = [...ls, layer({ id: "u", order: 50, filter: {} })];
  reorderAutoLayers(withUser, stats);
  ok(withUser[3].order === 50, "非 auto 层的 order 不动");
  // 类型没了（笔记删空）：沉到 auto 块底部
  const ls2: DockLayer[] = [
    layer({ id: "x", order: 5, name: "都邑", filter: { type: "都邑" }, auto: true }),
    layer({ id: "y", order: 6, name: "鬼宅", filter: { type: "鬼宅" }, auto: true }),
  ];
  reorderAutoLayers(ls2, ["都邑"]);
  ok(ls2[0].order === 6 && ls2[1].order === 5, "stats 里没类型的层沉底");
  // 少于两个 auto 层：什么都不做
  ok(!reorderAutoLayers([layer({ id: "z", order: 1, auto: true })], ["战役"]), "只有一个 auto 层不动");
}

// 路线的挂靠层与锁定（地图拾取/拖动的前置判断）
{
  const ls: DockLayer[] = [
    layer({ id: "行军", order: 3, filter: { type: "行军" } }),
    layer({ id: "水战线", name: "水线", order: 5, filter: { type: "水战" }, locked: true }),
    layer({ id: "空", order: 6, filter: {}, locked: true }),
  ];
  ok(routeLayerOf(ls, "水线")?.id === "水战线", "挂靠按层名命中");
  ok(routeLayerOf(ls, "行军")?.id === "行军", "没同名层时按 filter.type 兜底");
  ok(routeLayerOf(ls, undefined) === null, "不挂靠 → 没有层");
  ok(routeLayerOf(ls, "已经删掉的层") === null, "挂靠名找不到层 → null");
  ok(isRouteLocked(ls, "水线"), "锁定层让挂靠在它上面的路线锁死");
  ok(!isRouteLocked(ls, "行军"), "未锁定的层不影响路线");
  ok(!isRouteLocked(ls, undefined), "不挂靠的路线永远可编辑");
  ok(!isRouteLocked(ls, "已经删掉的层"), "挂靠层被删（找不到层）视为未锁定");
}

console.log(`图层栈逻辑：${pass} 项通过，${fail} 项失败`);
if (fail > 0) throw new Error("图层栈逻辑测试失败");
