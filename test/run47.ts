// 第 47 组：路线「站点标记」真被画出来 + 演出聚焦只在运行期覆盖。
//
// 两处都曾被写成「字段有、解析有、UI 有，但消费端没接」：
//  ① stopMarks 从来没有渲染端读它，站点标记是死字段；
//  ② 演出幕直接把 settings.focus 写进用户设置并 saveSettings 落盘，退出后还会把
//    演出留下的脏值带进全库浏览态。
// 这里只盯住两条可观测的硬事实：标记确实落在停靠站屏幕上、颜色跟所在段走；
// 播放一场演出时 settings.focus 一个字都不动、也没有任何写盘调用。
import { renderRoute } from "../src/map/render/routes";
import { SceneRuntime } from "../src/map/sceneRuntime";
import { countryNe } from "../src/map/countryNames";
import { ROUTE_CASING } from "../src/map/palette";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`);
  }
}

type Fill = { x: number; y: number; r: number; style: string };

function makeRecorder() {
  const fills: Fill[] = [];
  const arcs: { x: number; y: number; r: number }[] = [];
  let lastArc: { x: number; y: number; r: number } | null = null;
  const ctx: any = {
    globalAlpha: 1,
    lineWidth: 1,
    strokeStyle: "",
    fillStyle: "",
    font: "",
    textAlign: "",
    textBaseline: "",
    lineJoin: "",
    lineCap: "",
    lineDashOffset: 0,
    save() {},
    restore() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    rect() {},
    stroke() {},
    fill() {
      if (lastArc) fills.push({ x: lastArc.x, y: lastArc.y, r: lastArc.r, style: String(ctx.fillStyle) });
    },
    arc(x: number, y: number, r: number) {
      arcs.push({ x, y, r });
      lastArc = { x, y, r };
    },
    ellipse() {},
    translate() {},
    rotate() {},
    scale() {},
    setLineDash() {},
    fillText() {},
    strokeText() {},
    measureText() {
      return { width: 10 };
    },
    createLinearGradient() {
      return { addColorStop() {} };
    },
    createRadialGradient() {
      return { addColorStop() {} };
    },
  };
  return { ctx, fills, arcs };
}

/** 三站小路线：110,30 → 111,31 → 112,32；每 1° 投 10px，站位置好算。 */
function makeRoute(over: Record<string, unknown> = {}) {
  return {
    path: "routes/a.md",
    id: "a",
    name: "",
    label: false,
    stops: [
      { name: "甲", lat: 30, lng: 110, gLat: 30, gLng: 110, year: null },
      { name: "乙", lat: 31, lng: 111, gLat: 31, gLng: 111, year: null },
      { name: "丙", lat: 32, lng: 112, gLat: 32, gLng: 112, year: null },
    ],
    missing: 0,
    curve: 0,
    dash: "solid",
    arrow: "none",
    flow: 0,
    width: 2.5,
    opacity: 0.8,
    casing: false,
    stopMarks: true,
    start: null,
    end: null,
    segStyles: [{ color: "#b00000" }, { color: "#00b000" }],
    ...over,
  } as any;
}

function makeRouteHost(route: any, zoom = 6) {
  return {
    plugin: { index: { routes: [route] }, settings: { activeScene: "", layers: [] } },
    // 画布放宽到 1600×1200：本组只验绘制语义，不验视口裁剪；
    // 三站投影在 x=1100..1120，须落在视口 + 余量内才会被提交绘制。
    w: 1600,
    h: 1200,
    zoom,
    globeActive: false,
    year: null,
    activeRoute: null,
    routePlay: null,
    stillExport: false,
    flowPhase: 0,
    hiddenRoutes: new Set<string>(),
    project: (pt: { gLng: number; gLat: number }) => ({ x: pt.gLng * 10, y: pt.gLat * 10 }),
    routeColor: () => "#8c6d4f",
    routeHidden: () => false,
    routeHoverDim: () => 1,
    dockLayerOfRoute: () => null,
    routeProgress: () => 0,
    routeRange: (r: any) => ({ start: r.start, end: r.end }),
    routesForDraw: (l: any[]) => l,
    colorOf: () => "#000000",
    hexA: (hex: string) => hex,
    ensureFlow: () => {},
    // 默认认为「没有可见标点」：每站都该画标记（与门控接入前的行为一致）
    stopMarkerVisible: () => false,
  } as any;
}

/** 只把 visibleIds 里的站当成「有可见标点」，其余站仍画标记 */
function makeGateHost(route: any, visibleIds: Set<string>) {
  const host = makeRouteHost(route);
  host.stopMarkerVisible = (stop: { placeId?: string }) => !!stop.placeId && visibleIds.has(stop.placeId);
  return host;
}

void main();

async function main() {
  // ① 站点标记：每一站一颗实心点，颜色跟着「进入该站的那一段」
  {
    const route = makeRoute();
    const rec = makeRecorder();
    renderRoute(rec.ctx, makeRouteHost(route), route);
    const marks = rec.fills.filter((f) => f.style !== ROUTE_CASING);
    ok(marks.length === 3, "三站画出三颗标记", String(marks.length));
    const at = (x: number, y: number) => marks.find((m) => m.x === x && m.y === y);
    ok(!!at(1100, 300) && !!at(1110, 310) && !!at(1120, 320), "标记落在停靠站的屏幕位置上", JSON.stringify(marks));

    // 站 0 没有入站段 → 跟第 0 段；站 1 走第 0 段；站 2 走第 1 段
    ok(at(1100, 300)?.style === "#b00000" && at(1110, 310)?.style === "#b00000", "前两站跟第 0 段颜色");
    ok(at(1120, 320)?.style === "#00b000", "第三站跟第 1 段颜色（逐段样式生效）");

    // 纸色衬底与实心点两层，衬底比实心大一圈
    ok(rec.fills.length === 6, "每颗标记两层（衬底 + 实心）", String(rec.fills.length));
    const casing = rec.fills.filter((f) => f.style === ROUTE_CASING);
    ok(casing.length === 3 && casing.every((c) => marks.some((m) => m.x === c.x && m.y === c.y && c.r > m.r)), "衬底垫在实心点下面且更大一圈");
  }

  // ①b 站点标记门控：只在该站此刻**没有可见标点**时才画
  {
    // 站 0 是内联坐标站（无 placeId）；站 1 的标点不存在（缺站）；站 2 有正常标点且可见
    const route = makeRoute({
      stops: [
        { name: "甲", lat: 30, lng: 110, gLat: 30, gLng: 110, year: null },
        { name: "乙", lat: 31, lng: 111, gLat: 31, gLng: 111, year: null, placeId: "缺站" },
        { name: "丙", lat: 32, lng: 112, gLat: 32, gLng: 112, year: null, placeId: "有站" },
      ],
    });
    const rec = makeRecorder();
    renderRoute(rec.ctx, makeGateHost(route, new Set(["有站"])) , route);
    const marks = rec.fills.filter((f) => f.style !== ROUTE_CASING);
    ok(marks.length === 2, "内联坐标站与缺站照常画标记", String(marks.length));
    ok(!!marks.find((m) => m.x === 1100 && m.y === 300), "内联坐标站（无 placeId）画了标记");
    ok(!!marks.find((m) => m.x === 1110 && m.y === 310), "缺站（placeId 查不到）画了标记");
    ok(!marks.find((m) => m.x === 1120 && m.y === 320), "标点可见的站不再画标记");
  }
  {
    // 三站都有 placeId；中间站被可见点集合收下（图层隐藏 / 单独查看 / 范围过滤等同一分支）
    const route = makeRoute({
      stops: [
        { name: "甲", lat: 30, lng: 110, gLat: 30, gLng: 110, year: null, placeId: "p0" },
        { name: "乙", lat: 31, lng: 111, gLat: 31, gLng: 111, year: null, placeId: "p1" },
        { name: "丙", lat: 32, lng: 112, gLat: 32, gLng: 112, year: null, placeId: "p2" },
      ],
    });
    const rec = makeRecorder();
    renderRoute(rec.ctx, makeGateHost(route, new Set(["p1"])) , route);
    const marks = rec.fills.filter((f) => f.style !== ROUTE_CASING);
    ok(marks.length === 2, "没有可见标点的站照常画标记（隐藏层/被过滤走同一条分支）", String(marks.length));
    ok(!!marks.find((m) => m.x === 1100 && m.y === 300) && !!marks.find((m) => m.x === 1120 && m.y === 320), "被排掉的站各自保留标记");
    ok(!marks.find((m) => m.x === 1110 && m.y === 310), "可见标点的站不叠标记");
  }

  // ② 关掉站点标记就不再画
  {
    const route = makeRoute({ stopMarks: false });
    const rec = makeRecorder();
    renderRoute(rec.ctx, makeRouteHost(route), route);
    ok(rec.fills.length === 0, "stopMarks=false 时一颗标记都不画", String(rec.fills.length));
  }
  {
    const route = makeRoute({ segStyles: [{ color: "#b00000", stopMarks: false }] });
    const rec = makeRecorder();
    renderRoute(rec.ctx, makeRouteHost(route), route);
    ok(rec.fills.length === 2, "段上关掉标记：站 2 仍保留", String(rec.fills.length));
  }

  // ③ 缩放：半径随缩放变大，但不无限膨胀
  {
    const route = makeRoute();
    const small = makeRecorder();
    renderRoute(small.ctx, makeRouteHost(route, 2), route);
    const big = makeRecorder();
    renderRoute(big.ctx, makeRouteHost(route, 17), route);
    const rs = small.fills.find((f) => f.style === "#b00000")!.r;
    const rb = big.fills.find((f) => f.style === "#b00000")!.r;
    ok(rb > rs, "放大后标记变大", `${rs} → ${rb}`);
    ok(rs >= 1.6 && rb <= 5.6, "半径钳在 [1.6, 5.6]", `${rs}, ${rb}`);
  }

  // ④ 演出聚焦：只在内存里覆盖，settings.focus 与写盘都不动
  {
    let writes = 0;
    let refresh = 0;
    const settings: any = { focus: { country: "中国", admin1: "湖北省" }, layers: [], activeScene: "show" };
    const plugin: any = {
      settings,
      index: { storyPath: "show", storyTexts: [], storySchedule: { focus: "法国" }, sceneRange: null },
      _act: null,
      setActFocus(f: any) {
        this._act = f;
      },
      showClipRangesOf() {
        return new Map();
      },
      get effectiveFocus() {
        return this._act ?? this.settings.focus;
      },
      refreshViews() {
        refresh++;
      },
      saveSettings() {
        writes++;
      },
      saveData() {
        writes++;
      },
    };
    const host: any = {
      plugin,
      year: null,
      timeMin: 1000,
      timeMax: 2000,
      player: null,
      routePlay: null,
      activeRoute: null,
      routeInOut: false,
      cameraFollow: false,
      activeCamera: () => null,
      minZoom: 2,
      maxZoom: 17,
      center: { lng: 110, lat: 30 },
      zoom: 6,
      timeRange: null,
      yearField: null,
      timeAlive: null,
      playBtn: null,
      speedBtn: null,
      tracks: null,
      activeAct: null,
      actEnter: null,
      actExit: null,
      showLayers: null,
      actFxRaf: 0,
      stillExport: false,
      panel: { renderLayers() {} },
      visiblePlaces: () => [],
      opacityAt: () => 1,
      stopPlay: () => {},
      stopLegacyPlay: () => {},
      animateTo: () => {},
      invalidate: () => {},
      isViewActive: () => true,
      updateStatus: () => {},
      syncCursorBlocks: () => {},
      pokeActBar: () => {},
    };

    const before = JSON.stringify(settings.focus);
    const rt = new SceneRuntime(host);
    rt.setYear(1200);

    ok(JSON.stringify(settings.focus) === before, "播放一场演出：settings.focus 一个字不动", JSON.stringify(settings.focus));
    ok(writes === 0, "播放期间没有任何 saveSettings / saveData 落盘", String(writes));
    ok(refresh > 0, "仍然走刷新链重取景（幕取景不失效）");
    ok(plugin._act?.country === countryNe("法国"), "运行期聚焦覆盖生效", JSON.stringify(plugin._act));
    ok(plugin.effectiveFocus.country === countryNe("法国"), "渲染/取景读到的是覆盖值");

    // 熄灭：覆盖收回，用户的静态聚焦（哪怕是历史脏值）原样留着，不许静默改写
    plugin.index.storyPath = "";
    rt.setYear(null);
    ok(plugin._act === null, "熄灭后覆盖收回");
    ok(JSON.stringify(settings.focus) === before, "熄灭后 settings.focus 仍是用户原来那一份", JSON.stringify(settings.focus));
    ok(plugin.effectiveFocus.country === "中国", "熄灭后取景回落到静态聚焦", JSON.stringify(plugin.effectiveFocus));
    ok(writes === 0, "熄灭也没有写盘", String(writes));
  }

  console.log(`站点标记与演出聚焦：${pass} 项通过，${fail} 项失败`);
  if (fail) process.exit(1);
}
