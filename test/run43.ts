// 第 43 组：标点名字上图的排印决策。
//
// 名字是这一批里最容易"看起来对、其实随机"的功能：谁出、挪到哪个锚位、
// 什么时候让位，全是阈值。所以这里把 `planPlaceLabels` 当纯函数测——
// 假量宽（按字数算），假投影（gLng/gLat 直接当屏幕坐标），只验规则。
import { Place } from "../src/index/placeIndex";
import { LABEL, breaksOut, labelSize, markerRadius } from "../src/map/markerSpec";
import { PlaceLabelCtx, planPlaceLabels } from "../src/map/render/placeLabels";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`);
  }
}

/** 假点：只需要名字规则用到的那几个字段 */
function mk(id: string, x: number, y: number, weight = 1): Place {
  return { id, path: `${id}.md`, title: id, label: id, gLng: x, gLat: y, weight, layer: id } as unknown as Place;
}

/** 假量宽：一个字一个 size，好算也够真 */
const measure = { width: (t: string, size: number) => t.length * size };

function ctxOf(places: Place[], over: Partial<PlaceLabelCtx> = {}): PlaceLabelCtx {
  return {
    w: 1000,
    h: 800,
    globeActive: false,
    playing: false,
    degraded: false,
    tier: 0,
    selectedId: null,
    hoverId: null,
    visiblePlaces: () => places,
    opacityOf: () => 1,
    labelOf: (p) => (p as Place).label || (p as Place).title,
    project: (p) => ({ x: p.gLng, y: p.gLat }),
    placed: [],
    ...over,
  };
}

void main();

async function main() {
  // ---- 1. 权重档位：谁配有名 ------------------------------------------------
  const spread = [mk("a", 100, 100, 3), mk("b", 400, 300, 2), mk("c", 700, 500, 1)];
  let plan = planPlaceLabels(ctxOf(spread), measure);
  ok(plan.length === 2, "散点态：权重 3 与 2 出名字，权重 1 不出", String(plan.length));
  ok(plan.every((L) => L.place.id === "a" || L.place.id === "b"), "出的就是那两个", plan.map((L) => L.place.id).join());
  ok(plan[0].place.id === "a", "权重 3 排在前面先占位", plan[0].place.id);

  // 选中与悬停是状态，压过权重
  plan = planPlaceLabels(ctxOf(spread, { selectedId: "c" }), measure);
  ok(plan.some((L) => L.place.id === "c"), "选中的权重 1 有点出名字");
  plan = planPlaceLabels(ctxOf(spread, { hoverId: "c" }), measure);
  ok(plan.some((L) => L.place.id === "c"), "悬停的权重 1 有点出名字");

  // ---- 2. 聚合态：只有破格者报名字 ------------------------------------------
  const agg = [mk("a", 100, 100, 3), mk("b", 400, 300, 2), mk("c", 700, 500, 1)];
  plan = planPlaceLabels(ctxOf(agg, { tier: 2 }), measure);
  ok(plan.length === 1 && plan[0].place.id === "a", "聚合态只有权重 3 破格出名", plan.map((L) => L.place.id).join());
  plan = planPlaceLabels(ctxOf(agg, { tier: 2, selectedId: "b" }), measure);
  ok(plan.some((L) => L.place.id === "b"), "聚合态里被选中的成员也挂名字（标记会单独拎出气泡）");

  // breaksOut 与档位表必须一致（marks.ts 分组用的是同一个函数）
  ok(breaksOut(3) && !breaksOut(2), "破格阈值就是 mustWeight", `${LABEL.mustWeight}`);
  ok(breaksOut(LABEL.mustWeight), "breaksOut 与 mustWeight 同源");

  // ---- 3. 锚位：撞了换下一个，四个都占就放弃 --------------------------------
  // 同一点位叠 N 个权重 3：四个锚位（右/左/下/上）各放一个，第五个开始放不下
  const pile = [mk("p1", 500, 400, 3), mk("p2", 500, 400, 3), mk("p3", 500, 400, 3), mk("p4", 500, 400, 3)];
  plan = planPlaceLabels(ctxOf(pile), measure);
  ok(plan.length === 4, "同一处四个点正好占满四个锚位", String(plan.length));
  const anchors = plan.map((L) => L.anchor);
  ok(new Set(anchors).size === 4, "四个名字落在四个不同锚位", anchors.join("|"));
  ok(plan[0].box[0] > 500, "第一个名字在点的右侧", JSON.stringify(plan[0].box));
  ok(plan[1].box[0] + plan[1].box[2] < 500, "第二个让到左侧", JSON.stringify(plan[1].box));
  plan = planPlaceLabels(ctxOf([...pile, mk("p5", 500, 400, 3)]), measure);
  ok(plan.length === 4, "锚位占满后第五个名字安静放弃", String(plan.length));

  // 已有的占位框（比如省名）会把第一个锚位挤掉
  const blocked = ctxOf([mk("x", 500, 400, 3)], { placed: [[505, 380, 200, 40]] });
  plan = planPlaceLabels(blocked, measure);
  ok(plan.length === 1 && plan[0].box[0] < 500, "右侧被占就换左侧", JSON.stringify(plan[0].box));

  // ---- 4. 出屏不留半截字 ----------------------------------------------------
  const edge = planPlaceLabels(ctxOf([mk("e", 998, 400, 3)]), measure);
  ok(edge.length === 1 && edge[0].box[0] + edge[0].box[2] <= 1000 - LABEL.edgePad, "贴右缘的点把名字挪进屏内", JSON.stringify(edge[0]?.box));
  const off = planPlaceLabels(ctxOf([mk("o", 4000, 400, 3)]), measure);
  ok(off.length === 0, "屏幕外的点不占位");

  // ---- 5. 透明度闸与播放压暗 ------------------------------------------------
  const faint = planPlaceLabels(ctxOf([mk("f", 300, 300, 3)], { opacityOf: () => LABEL.minAlpha - 0.01 }), measure);
  ok(faint.length === 1, "灰影点仍带名字（2026-11-16 改拍）", String(faint.length));
  ok(faint[0].alpha < LABEL.minAlpha * LABEL.alphaMust, "灰影名字明显更淡", String(faint[0]?.alpha));
  const gone = planPlaceLabels(ctxOf([mk("f", 300, 300, 3)], { opacityOf: () => LABEL.ghostAlpha - 0.01 }), measure);
  ok(gone.length === 0, "淡到 ghostAlpha 以下才不带名字");
  const selFaint = planPlaceLabels(ctxOf([mk("f", 300, 300, 3)], { opacityOf: () => 0.1, selectedId: "f" }), measure);
  ok(selFaint.length === 1, "但选中的点例外（状态必须看得见）");
  const play = planPlaceLabels(ctxOf([mk("a", 300, 300, 3)], { playing: true }), measure);
  ok(Math.abs(play[0].alpha - LABEL.alphaMust * LABEL.playDim) < 1e-6, "播放中名字压到 playDim 档", String(play[0].alpha));
  ok(play[0].alpha > 0 && play[0].alpha <= 1, "名字浓度始终在 0..1", String(play[0].alpha));

  // ---- 6. 降级档：文字是这一帧最贵的一笔 ------------------------------------
  const deg = planPlaceLabels(
    ctxOf([mk("a", 100, 100, 3), mk("b", 400, 300, 2)], { degraded: true }),
    measure
  );
  ok(deg.length === 1 && deg[0].place.id === "a", "低帧率只保权重 3");

  // ---- 7. 半径 / 字号 / 避让框：一处公式 ------------------------------------
  // 注记避让以前自己抄了一遍半径公式，这里钉住"改一处两边都动"
  for (const w of [0, 1, 2, 3, 4, 9]) {
    const legacy = Math.max(4.4, Math.min(12, 4.4 + 2.2 * w));
    ok(markerRadius(w) === legacy, `权重 ${w} 的半径与收口前一致`, `${markerRadius(w)} vs ${legacy}`);
  }
  ok(markerRadius(2, 20) === 20, "层/笔记给了大小就不吃权重");
  ok(labelSize(1) >= LABEL.sizeBase && labelSize(9) <= LABEL.sizeMax, "字号钳在 [sizeBase, sizeMax]");
  ok(labelSize(3) > labelSize(2), "权重越高字号越大");
  ok(LABEL.discSlack > 0 && LABEL.gap > 0, "名字让开的是白盘不是光点");
  const large = planPlaceLabels(ctxOf([mk("big", 500, 400, 3)], { markerFootprintOf: () => 100 }), measure);
  ok(large.length === 1 && large[0].box[0] >= 600, "名字避让使用真实标点外缘而不是权重半径", JSON.stringify(large[0]?.box));
  const shifted = planPlaceLabels(
    ctxOf([mk("drag", 500, 400, 3)], { project: () => ({ x: 620, y: 450 }) }),
    measure
  );
  ok(shifted.length === 1 && shifted[0].box[0] >= 620, "名字使用拖拽/入场后的实际屏幕位置", JSON.stringify(shifted[0]?.box));

  // ---- 8. 每个名字都真的占了位 ----------------------------------------------
  const c8 = ctxOf([mk("a", 200, 200, 3), mk("b", 600, 400, 3)], { placed: [] });
  plan = planPlaceLabels(c8, measure);
  ok(c8.placed.length === plan.length, "占位表里只有最终胜出的名字", `${c8.placed.length} vs ${plan.length}`);
  for (let i = 0; i < plan.length; i++) {
    for (let j = i + 1; j < plan.length; j++) {
      const A = plan[i].box;
      const B = plan[j].box;
      ok(
        A[0] > B[0] + B[2] || A[0] + A[2] < B[0] || A[1] > B[1] + B[3] || A[1] + A[3] < B[1],
        `第 ${i} 与第 ${j} 个名字不重叠`,
        JSON.stringify([A, B])
      );
    }
  }

  console.log(`标点名字上图：${pass} 项通过，${fail} 项失败`);
  if (fail) process.exit(1);
}
