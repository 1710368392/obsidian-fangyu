/* 基准探针：在 Obsidian 渲染进程里跑，由 bench/run.mjs 注入。
 *
 *  前提：当前库是 bench/gen-vault.mjs 生成的合成库，插件 fangyu 已启用。
 *  只读运行时代码：通过实例级包装测量 rebuild / draw，不改仓库源码。
 *
 *  返回一个 JSON 字符串。__BENCH_N__ 由 run.mjs 替换成标点总数。
 */
(async () => {
  const N = __BENCH_N__;
  const out = { n: N, at: new Date().toISOString(), errors: [] };
  const p = app.plugins.plugins.fangyu;
  const now = () => performance.now();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // 窗口被别的库挡住时 rAF 会停摆；用超时兜底，保证基准不会永远挂住
  const tick = () => Promise.race([new Promise((r) => requestAnimationFrame(r)), sleep(40)]);
  const raf2 = () =>
    new Promise((r) => {
      let done = false;
      const fin = () => {
        if (!done) {
          done = true;
          r();
        }
      };
      requestAnimationFrame(() => requestAnimationFrame(fin));
      setTimeout(fin, 120);
    });
  const waitFor = async (fn, timeout = 20000, step = 16) => {
    const t0 = now();
    while (now() - t0 < timeout) {
      try {
        if (fn()) return true;
      } catch (e) {
        /* 等下一轮 */
      }
      await sleep(step);
    }
    return false;
  };
  const stat = (arr) => {
    if (!arr.length) return null;
    const a = arr.slice().sort((x, y) => x - y);
    const q = (f) => a[Math.min(a.length - 1, Math.max(0, Math.floor(f * (a.length - 1))))];
    const mean = a.reduce((s, x) => s + x, 0) / a.length;
    return { n: a.length, mean, p50: q(0.5), p95: q(0.95), max: a[a.length - 1] };
  };

  // ---- 打开地图视图并等尺寸就绪 ----
  let leaves = app.workspace.getLeavesOfType("fangyu-map-view");
  if (!leaves.length) {
    try {
      await p.activateView();
    } catch (e) {
      out.errors.push("activateView: " + String(e));
    }
    await waitFor(() => app.workspace.getLeavesOfType("fangyu-map-view").length > 0, 20000, 100);
    leaves = app.workspace.getLeavesOfType("fangyu-map-view");
  }
  if (!leaves.length) {
    out.fatal = "no map view";
    return JSON.stringify(out);
  }
  const v = leaves[0].view;
  await waitFor(() => v.canvas && (v.w || 0) > 0 && (v.h || 0) > 0, 25000, 50);
  try {
    app.workspace.setActiveLeaf(leaves[0], { focus: false });
  } catch (e) {
    try {
      app.workspace.setActiveLeaf(leaves[0], true);
    } catch (e2) {}
  }
  await raf2();
  await sleep(400);
  // 底图/轮廓未就绪时 fitAll 会每 150ms 重试一次，中途改取景会污染拖动测量；先等它落定
  await waitFor(() => v.basemap !== "outline" || !!v.outline, 25000, 100);
  await sleep(500);

  // 兜底：上一次探针把库切进了演出态，插件卸载时又把 settings 写回 data.json，
  // 会让下一轮 reload 带着 activeScene 起（画面只剩谱面引用的点，污染「满屏」测量）。
  // 先自愈回无接管态，再开始量。
  try {
    if (v.showHold && v.showHold()) {
      await p.switchScope("", "");
      await raf2();
      await sleep(500);
    }
  } catch (e) {
    out.errors.push("clearHold: " + String(e));
  }
  out.holdAtStart = !!(v.showHold && v.showHold());

  // ---- 实例级计时包装 ----
  const B = window.__fyBench || (window.__fyBench = { rebuilds: [], draws: [], tag: null });
  B.rebuilds.length = 0;
  B.draws.length = 0;
  if (!p.index.__benchWrapped) {
    const orig = p.index.rebuild.bind(p.index);
    p.index.rebuild = async function (...args) {
      const t0 = now();
      const r = await orig(...args);
      B.rebuilds.push({ t0, ms: now() - t0, total: p.index.stats.total });
      return r;
    };
    p.index.__benchWrapped = true;
  }
  if (!v.__benchWrapped) {
    const od = v.draw.bind(v);
    v.draw = function (...a) {
      const t0 = now();
      const tag = B.tag;
      od(...a);
      B.draws.push({ t0, ms: now() - t0, tag });
    };
    v.__benchWrapped = true;
  }

  // 单次自检：确认一次手动 draw 只计入一条（防止重复包装）
  B.draws.length = 0;
  B.tag = "self";
  v.draw();
  B.tag = null;
  out.selfTest = B.draws.map((d) => d.tag);

  out.stats = { ...p.index.stats };
  out.counts = {
    places: p.index.places.length,
    routes: p.index.routes.length,
    scenes: p.index.sceneNotes.length,
    notes: app.vault.getMarkdownFiles().length,
  };
  out.view = { w: v.w, h: v.h, zoom: v.zoom };

  // ---- ① 全量索引重建（metadata 已热；冷启动由 run.mjs 单独计） ----
  const warm = [];
  for (let i = 0; i < 3; i++) {
    const t0 = now();
    await p.rebuildIndex();
    warm.push(now() - t0);
    await sleep(120);
  }
  out.rebuildWarm = warm;

  // ---- ②④ 改一处笔记属性 → 重建 → 画面更新 ----
  const notes = app.vault
    .getMarkdownFiles()
    .filter((f) => f.path.startsWith("图志/点位/"))
    .sort((a, b) => a.path.localeCompare(b.path));
  out.edit = {
    rebuild: [], waitMeta: [], drawLatency: [], drawMs: [], e2e: [], samples: 0, error: null,
  };
  if (notes.length) {
    const f = notes[0];
    const baseText = await app.vault.read(f);
    let text = baseText;
    for (let i = 0; i < 3; i++) {
      const next = text.replace(/^分组: (.*)$/m, (m, l) =>
        l === "层01甲" ? "分组: 层01" : "分组: 层01甲"
      );
      if (next === text) {
        out.edit.error = "分组 字段没匹配到";
        break;
      }
      text = next;
      B.rebuilds.length = 0;
      B.draws.length = 0;
      const t0 = now();
      await app.vault.modify(f, text);
      let rb = null;
      await waitFor(() => {
        rb = B.rebuilds.find((r) => r.t0 >= t0);
        return !!rb;
      }, 20000, 16);
      if (!rb) {
        out.edit.error = "没等到重建";
        break;
      }
      const rbEnd = rb.t0 + rb.ms;
      let dr = null;
      await waitFor(() => {
        dr = B.draws.find((d) => d.t0 >= rbEnd);
        return !!dr;
      }, 20000, 16);
      out.edit.rebuild.push(rb.ms);
      out.edit.waitMeta.push(rb.t0 - t0);
      out.edit.drawLatency.push(dr ? dr.t0 - rbEnd : null);
      out.edit.drawMs.push(dr ? dr.ms : null);
      out.edit.e2e.push(dr ? dr.t0 + dr.ms - t0 : null);
      out.edit.samples++;
      await sleep(500);
    }
    await app.vault.modify(f, baseText);
    await sleep(900);
  }

  // ---- ③ 拖动/平移一帧绘制 ----
  const drawFrames = async (label, prep) => {
    prep();
    await raf2();
    // 取景落定后锁定 zoom：fixture 加载/重试可能在循环中途把取景重置（fitAll 重试），
    // 那样量到的就不是这一档视口了。每帧重设 center 时连 zoom 一起固定。
    const z = v.zoom;
    B.draws.length = 0;
    const base = { lng: v.center.lng, lat: v.center.lat };
    const ms = [];
    for (let i = 0; i < 30; i++) {
      v.center = { lng: base.lng + i * 0.35, lat: base.lat + i * 0.06 };
      v.zoom = z;
      const before = B.draws.length;
      B.tag = "manual";
      v.draw();
      B.tag = null;
      const added = B.draws.slice(before);
      if (added.length) ms.push(added[0].ms);
      await tick();
    }
    const s = stat(ms);
    out[label] = s
      ? { ...s, zoom: +Number(z).toFixed(2), visible: v.framePlaces ? v.framePlaces.length : null }
      : null;
  };
  await drawFrames("dragFull", () => {
    try {
      v.fitAll(false);
    } catch (e) {
      out.errors.push("fitAll: " + String(e));
    }
  });
  await drawFrames("dragEmpty", () => {
    v.center = { lng: -150, lat: -30 };
    v.zoom = Math.max(v.minZoom ?? 2, 4.2);
  });
  // 密集区满屏：zoom 12 正对北京（约 10% 的点压在这一小片，逼出标签/聚合开销）
  await drawFrames("dragDense", () => {
    v.center = { lng: 116.4, lat: 39.9 };
    v.zoom = 12;
  });

  // ---- 归因：一帧里各绘制段各占多少（实例级包装，测完还原；不改源码） ----
  const profDraw = async (label, prep, frames = 10) => {
    prep();
    await raf2();
    const names = [
      "drawPaperGrid", "planPlaceLabels", "drawWorldImage", "drawOutline", "drawTiles",
      "drawGlobe", "drawStack", "drawPlaceLabels", "drawEngagements", "drawMood", "drawHud",
    ];
    const acc = {};
    const wrapped = [];
    for (const nm of names) {
      const fn = v[nm];
      if (typeof fn !== "function" || fn.__benchProf) continue;
      const orig = fn.bind(v);
      const w = function (...a) {
        const t0 = now();
        const r = orig(...a);
        const d = now() - t0;
        const a2 = (acc[nm] = acc[nm] || { sum: 0, n: 0, max: 0 });
        a2.sum += d;
        a2.n++;
        if (d > a2.max) a2.max = d;
        return r;
      };
      w.__benchProf = true;
      w.__benchOrig = fn;
      v[nm] = w;
      wrapped.push(nm);
    }
    B.draws.length = 0;
    const z = v.zoom;
    const base = { lng: v.center.lng, lat: v.center.lat };
    const ms = [];
    for (let i = 0; i < frames; i++) {
      v.center = { lng: base.lng + i * 0.2, lat: base.lat };
      v.zoom = z;
      const before = B.draws.length;
      B.tag = "prof";
      v.draw();
      B.tag = null;
      const added = B.draws.slice(before);
      if (added.length) ms.push(added[0].ms);
      await tick();
    }
    for (const nm of wrapped) v[nm] = v[nm].__benchOrig;
    const parts = {};
    for (const k of Object.keys(acc)) {
      const a = acc[k];
      parts[k] = {
        mean: +(a.sum / Math.max(1, a.n)).toFixed(2),
        max: +a.max.toFixed(2),
        n: a.n,
      };
    }
    out[label] = {
      total: stat(ms),
      parts,
      labels: v.labelPlaced ? v.labelPlaced.length : null,
      visiblePlaces: v.framePlaces ? v.framePlaces.length : null,
      zoom: +Number(v.zoom).toFixed(2),
    };
  };
  const fitAll = () => {
    try {
      v.fitAll(false);
    } catch (e) {
      out.errors.push("fitAll: " + String(e));
    }
  };
  const dense = () => {
    v.center = { lng: 116.4, lat: 39.9 };
    v.zoom = 12;
  };
  const ocean = () => {
    v.center = { lng: -150, lat: -30 };
    v.zoom = Math.max(v.minZoom ?? 2, 4.2);
  };
  await profDraw("profFull", fitAll);
  await profDraw("profDense", dense);
  await profDraw("profEmpty", ocean);

  // ---- 消融：分别停掉「路线绘制」「标点落笔」，看一帧里两块各占多少 ----
  // 不是精确归因（只是把对应调用换成空函数，投影/筛选仍会跑），用来给 top3 排序用。
  const ablate = async (label, prep, frames = 6) => {
    prep();
    await raf2();
    const variants = [
      ["base", []],
      ["noRoutes", ["drawOneRoute"]],
      ["noPoints", ["drawPoint"]],
      ["noBoth", ["drawOneRoute", "drawPoint"]],
    ];
    const res = {};
    for (const [name, kill] of variants) {
      const saved = {};
      for (const k of kill) {
        saved[k] = v[k];
        v[k] = () => {};
      }
      const base = { lng: v.center.lng, lat: v.center.lat };
      const z = v.zoom;
      const ms = [];
      for (let i = 0; i < frames; i++) {
        v.center = { lng: base.lng + i * 0.1, lat: base.lat };
        v.zoom = z;
        const before = B.draws.length;
        B.tag = "abl";
        v.draw();
        B.tag = null;
        const added = B.draws.slice(before);
        if (added.length) ms.push(added[0].ms);
        await tick();
      }
      for (const k of kill) v[k] = saved[k];
      res[name] = stat(ms);
    }
    out[label] = { ...res, visiblePlaces: v.framePlaces ? v.framePlaces.length : null };
  };
  await ablate("ablDense", dense);
  await ablate("ablEmpty", ocean);
  await ablate("ablFull", fitAll);

  // ---- 每帧的「可见集」计算成本 + 一帧里被算几次 ----
  // visiblePlaces() 每帧被 drawStack / planPlaceLabels 各调用一次；每次都从全库重新过滤。
  const timeCalls = (fn, n = 5) => {
    const a = [];
    for (let i = 0; i < n; i++) {
      const t = now();
      fn();
      a.push(now() - t);
    }
    return stat(a);
  };
  let calls = 0;
  const ovp = v.visiblePlaces.bind(v);
  v.visiblePlaces = function (...a) {
    calls++;
    return ovp(...a);
  };
  v.draw();
  v.visiblePlaces = ovp;
  out.overhead = {
    basePlaces: p.index.places.length,
    visible: v.visiblePlaces().length,
    visiblePlacesMs: timeCalls(() => v.visiblePlaces()),
    indexVisibleMs: timeCalls(() => p.index.visible(new Set())),
    callsPerFrame: calls,
  };

  // ---- 接管态（开着故事/谱面）下再量一组：画面只剩谱面里的点，但 visiblePlaces() 仍扫全库 ----
  out.hold = { visible: null, ok: false };
  try {
    await p.switchScope("图志/故事.md", "基准演出");
    await waitFor(() => (p.index.stats.total || 0) >= N, 30000, 100);
    await raf2();
    await sleep(400);
    out.hold.visible = v.visiblePlaces ? v.visiblePlaces().length : null;
    out.hold.ok = true;
  } catch (e) {
    out.errors.push("switchScope: " + String(e));
  }
  if (out.hold.ok) {
    await drawFrames("dragHold", () => {
      v.center = { lng: 113, lat: 33 };
      v.zoom = 5.5;
    });
    out.hold.total = p.index.stats.total;
  }

  // ---- ⑤ 打开演出台 → 谱面首屏可交互 ----
  const open = [];
  if (v.tracks && typeof v.openShowEditor === "function") {
    if (v.tracks.visible) {
      v.toggleTracks();
      await sleep(400);
    }
    for (let i = 0; i < 3; i++) {
      const t0 = now();
      v.openShowEditor();
      await waitFor(
        () =>
          document.querySelector(".fy-show:not(.is-hidden) .fy-show-score .bar[data-bar]") !== null,
        25000,
        16
      );
      await raf2();
      open.push(now() - t0);
      v.toggleTracks();
      await raf2();
      await sleep(350);
    }
  } else {
    out.errors.push("showEditor 不可用");
  }
  out.showOpen = open;

  // ---- ⑥ 内存粗估 ----
  out.memory = {
    heap: performance.memory
      ? {
          used: performance.memory.usedJSHeapSize,
          total: performance.memory.totalJSHeapSize,
          limit: performance.memory.jsHeapSizeLimit,
        }
      : null,
    placesJson: JSON.stringify(p.index.places).length,
    routesJson: JSON.stringify(p.index.routes).length,
    trackCache: v.trackCache ? v.trackCache.size : null,
    emphasisCache: v.emphasisCache ? v.emphasisCache.size : null,
    canvases: document.querySelectorAll("canvas").length,
    mapDom: v.mapWrap ? v.mapWrap.querySelectorAll("*").length : null,
  };

  out.lastDrawMs = v.lastDrawMs;
  out.hidden = document.hidden;

  // 收尾还原：不把演出态留给下一轮（插件卸载时会把 settings 写回 data.json）
  try {
    await p.switchScope("", "");
    await sleep(300);
  } catch (e) {
    out.errors.push("restoreScene: " + String(e));
  }
  return JSON.stringify(out);
})();
