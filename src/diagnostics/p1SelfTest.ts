import { Plugin, Platform, requestUrl } from "obsidian";

const OUT_PATH = "工作区/方舆-P-1自检结果.json";
const SDK_URL = "https://map.qq.com/api/gljs?v=1.exp";

function nowMs() {
  return performance.now();
}
function r2(n: number) {
  return Math.round(n * 100) / 100;
}

/** WebGL 能力探测：每种上下文用独立 canvas（同一 canvas 只能有一种上下文） */
function probeWebGL() {
  const out: any = {};
  for (const kind of ["webgl2", "webgl", "experimental-webgl"]) {
    const canvas = document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = 800;
    let gl: any = null;
    let err: string | null = null;
    try {
      gl = canvas.getContext(kind, { failIfMajorPerformanceCaveat: false });
    } catch (e: any) {
      err = String(e && e.message ? e.message : e);
    }
    if (!gl) {
      out[kind] = { ok: false, err };
      continue;
    }
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    out[kind] = {
      ok: true,
      vendor: dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
      renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      glVersion: gl.getParameter(gl.VERSION),
      maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
      maxRenderbuffer: gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
      extCount: (gl.getSupportedExtensions() || []).length,
    };
    // 软件渲染判定
    const rr = String(out[kind].renderer || "").toLowerCase();
    out[kind].softwareLike = /swiftshader|software|llvmpipe|basic render/.test(rr);
  }
  // 故意要求高性能：如果这里失败说明走的是软件渲染
  const strict = document.createElement("canvas");
  try {
    const g = strict.getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    out.hardwareAcceleratedOnly = !!g;
  } catch (e) {
    out.hardwareAcceleratedOnly = false;
  }
  return out;
}

/** 外部脚本加载 + CSP 违规捕获 */
async function loadExternalScript(url: string, timeoutMs = 25000) {
  const violations: any[] = [];
  const onViolation = (e: any) => {
    violations.push({
      directive: e.violatedDirective,
      blockedURI: e.blockedURI,
      sample: (e.sample || "").slice(0, 120),
    });
  };
  document.addEventListener("securitypolicyviolation", onViolation as any);

  // 捕获 SDK 自己的报错（常见：key 缺失）
  const errs: string[] = [];
  const origErr = console.error;
  console.error = (...args: any[]) => {
    try {
      errs.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ").slice(0, 200));
    } catch (e) {
      /* ignore */
    }
    origErr.apply(console, args as any);
  };

  const t0 = nowMs();
  const res: any = await new Promise((resolve) => {
    const s = document.createElement("script");
    s.src = url;
    s.async = true;
    let done = false;
    const finish = (r: any) => {
      if (done) return;
      done = true;
      resolve(r);
    };
    s.onload = () => finish({ ok: true });
    s.onerror = () => finish({ ok: false, err: "script onerror" });
    window.setTimeout(() => finish({ ok: false, err: "timeout " + timeoutMs + "ms" }), timeoutMs);
    document.head.appendChild(s);
  });

  res.loadMs = Math.round(nowMs() - t0);
  await new Promise((r) => window.setTimeout(r, 800));

  res.TMapType = typeof (window as any).TMap;
  res.TMapVersion = (window as any).TMap ? (window as any).TMap.version || null : null;
  res.cspViolations = violations;
  res.sdkConsoleErrors = errs.slice(0, 12);
  res.headLinksFromMapDomain = Array.from(document.head.querySelectorAll("link"))
    .filter((l: any) => /map\.qq\.com|gtimg\.com/.test(l.href || ""))
    .map((l: any) => ({ href: String(l.href).slice(0, 120), sheetLoaded: !!l.sheet }));

  console.error = origErr;
  document.removeEventListener("securitypolicyviolation", onViolation as any);
  return res;
}

/** TMap 实例化 + 网络侧证据：SDK 到底有没有去请求瓦片 */
async function probeTMapInit() {
  const TMap = (window as any).TMap;
  if (!TMap) return { skipped: true, reason: "TMap 未定义" };

  const net: any[] = [];
  const origFetch = window.fetch;
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  try {
    window.fetch = function (input: any, init?: any) {
      const url = typeof input === "string" ? input : input && input.url;
      if (/map\.qq\.com|gtimg\.com|qq\.com\/ws/.test(String(url))) net.push({ via: "fetch", url: String(url).slice(0, 140) });
      return origFetch.apply(this as any, arguments as any);
    } as any;
    XMLHttpRequest.prototype.open = function (method: string, url: string) {
      if (/map\.qq\.com|gtimg\.com/.test(String(url))) net.push({ via: "xhr", url: String(url).slice(0, 140) });
      return origOpen.apply(this, arguments as any);
    } as any;
  } catch (e) {
    /* ignore */
  }

  const div = document.createElement("div");
  div.style.cssText = "width:800px;height:600px;position:absolute;left:-4000px;top:0;";
  document.body.appendChild(div);

  const out: any = {};
  const t0 = nowMs();
  try {
    const map = new TMap.Map(div, {
      center: new TMap.LatLng(30.9046, 111.2758),
      zoom: 10,
      viewMode: "2D",
    });
    out.ctorMs = Math.round(nowMs() - t0);

    // 尝试监听 idle（不同版本事件名可能不同）
    let idleFired = false;
    try {
      if (typeof map.on === "function") {
        map.on("idle", () => {
          idleFired = true;
        });
      }
    } catch (e) {
      /* ignore */
    }

    await new Promise((r) => window.setTimeout(r, 6000));
    const canvases = Array.from(div.querySelectorAll("canvas")) as HTMLCanvasElement[];
    out.canvasCount = canvases.length;
    out.canvasSize = canvases.length ? canvases[0].width + "x" + canvases[0].height : null;
    if (canvases.length) {
      const cv = canvases[0];
      out.canvasHasWebgl2 = !!cv.getContext("webgl2");
      out.canvasCssSize = cv.style.width + " x " + cv.style.height;
    }
    out.zoom = typeof map.getZoom === "function" ? map.getZoom() : null;
    const c = typeof map.getCenter === "function" ? map.getCenter() : null;
    out.center = c ? { lat: c.lat, lng: c.lng } : null;
    out.idleFired = idleFired;
    out.networkRequests = net.length;
    out.networkSample = net.slice(0, 8);
    out.ok = true;
  } catch (e: any) {
    out.ok = false;
    out.err = String(e && e.message ? e.message : e);
  }

  try {
    window.fetch = origFetch;
    XMLHttpRequest.prototype.open = origOpen;
    XMLHttpRequest.prototype.send = origSend;
  } catch (e) {
    /* ignore */
  }
  div.remove();
  return out;
}

/** img 元素级加载（验证 CSP img-src，且不依赖 CORS） */
function probeImgLoad(url: string, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const img = new Image();
    const t0 = nowMs();
    let done = false;
    const finish = (r: any) => {
      if (done) return;
      done = true;
      resolve(r);
    };
    img.onload = () =>
      finish({ ok: true, ms: Math.round(nowMs() - t0), w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => finish({ ok: false, err: "img onerror", ms: Math.round(nowMs() - t0) });
    window.setTimeout(() => finish({ ok: false, err: "timeout", ms: Math.round(nowMs() - t0) }), timeoutMs);
    img.src = url;
  });
}

/** 瓦片可达性（走 Obsidian 的 requestUrl，绕过 CORS） */
async function probeTiles() {
  const probes: Record<string, string> = {
    tencent_raster_z4: "https://rt0.map.gtimg.com/tile?z=4&x=13&y=6&type=vector&styleid=3",
    tencent_sat_z4: "https://p0.map.gtimg.com/sateTiles/4/6/13/13_6.jpg",
    amap_raster_z4:
      "https://webrd01.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x=13&y=6&z=4",
    tianditu_vec_z4:
      "https://t0.tianditu.gov.cn/vec_w/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=vec&STYLE=default&TILEMATRIXSET=w&FORMAT=tiles&TILEMATRIX=4&TILEROW=6&TILECOL=13",
  };
  const out: any = {};
  for (const [k, url] of Object.entries(probes)) {
    const t0 = nowMs();
    try {
      const resp = await requestUrl({ url, method: "GET", throw: false });
      out[k] = {
        status: resp.status,
        bytes: resp.arrayBuffer.byteLength,
        contentType: resp.headers["content-type"] || resp.headers["Content-Type"] || null,
        ms: Math.round(nowMs() - t0),
      };
    } catch (e: any) {
      out[k] = { status: null, err: String(e && e.message ? e.message : e).slice(0, 160) };
    }
  }
  return out;
}

/** 数据侧性能：过滤 / 聚合 / GeoJSON 构建 */
function probeDataPerf(n: number) {
  const pts: any[] = [];
  for (let i = 0; i < n; i++) {
    pts.push({
      lat: 18 + Math.random() * 36,
      lng: 73 + Math.random() * 62,
      start: 1000 + Math.floor(Math.random() * 800),
      end: Math.random() > 0.15 ? 3000 : 1500 + Math.floor(Math.random() * 500),
      layer: i % 5,
    });
  }

  const t0 = nowMs();
  const visible = pts.filter((p) => p.start <= 1900 && p.end >= 1900);
  const filterMs = nowMs() - t0;

  const t1 = nowMs();
  const grid = new Map<string, number>();
  for (const p of visible) {
    const k = Math.floor(p.lat * 2) + "," + Math.floor(p.lng * 2);
    grid.set(k, (grid.get(k) || 0) + 1);
  }
  const clusterMs = nowMs() - t1;

  const t2 = nowMs();
  const fc = {
    type: "FeatureCollection",
    features: pts.map((p) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [r2(p.lng), r2(p.lat)] },
      properties: { layer: p.layer, start: p.start, end: p.end },
    })),
  };
  const json = JSON.stringify(fc);
  const geojsonMs = nowMs() - t2;

  return {
    points: n,
    visibleAt1900: visible.length,
    filterMs: r2(filterMs),
    clusterMs: r2(clusterMs),
    buckets: grid.size,
    geojsonBuildMs: r2(geojsonMs),
    geojsonKB: Math.round(json.length / 1024),
  };
}

/** WebGL 绘制基线：N 个点、60 帧 */
function probeDrawPerf(count: number): Promise<any> {
  return new Promise((resolve) => {
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 800;
    const gl: any = canvas.getContext("webgl2") || canvas.getContext("webgl");
    if (!gl) {
      resolve({ skipped: true, reason: "无 WebGL 上下文" });
      return;
    }

    const vsSrc = "attribute vec2 a; void main(){ gl_Position = vec4(a, 0.0, 1.0); gl_PointSize = 5.0; }";
    const fsSrc = "precision mediump float; void main(){ gl_FragColor = vec4(0.22, 0.54, 0.85, 1.0); }";

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        throw new Error("shader: " + gl.getShaderInfoLog(sh));
      }
      return sh;
    };

    try {
      const prog = gl.createProgram();
      gl.attachShader(prog, compile(gl.VERTEX_SHADER, vsSrc));
      gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsSrc));
      gl.linkProgram(prog);
      gl.useProgram(prog);

      const data = new Float32Array(count * 2);
      for (let i = 0; i < count * 2; i++) data[i] = Math.random() * 2 - 1;
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, "a");
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(1, 1, 1, 1);

      const frames: number[] = [];
      const run = () => {
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawArrays(gl.POINTS, 0, count);
        gl.finish();
      };
      for (let i = 0; i < 5; i++) run();

      const tAll = nowMs();
      for (let i = 0; i < 40; i++) {
        const a = nowMs();
        run();
        frames.push(nowMs() - a);
      }
      const total = nowMs() - tAll;
      const avg = total / 40;
      const sorted = frames.slice().sort((a, b) => a - b);
      const p95 = sorted[Math.floor(sorted.length * 0.95)];
      resolve({
        points: count,
        avgFrameMs: r2(avg),
        p95FrameMs: r2(p95),
        maxFrameMs: r2(Math.max(...frames)),
        headroomFrames: Math.floor(16.6 / avg),
        note: "gl.finish() 强制同步，含 GPU 完成时间",
      });
    } catch (e: any) {
      resolve({ skipped: true, reason: String(e && e.message ? e.message : e) });
    }
  });
}

/** 对照：DOM 标记的成本 */
function probeDomMarkers(count: number) {
  const host = document.createElement("div");
  host.style.cssText = "position:absolute;left:-5000px;top:0;width:1200px;height:800px;";
  document.body.appendChild(host);
  const t0 = nowMs();
  for (let i = 0; i < count; i++) {
    const d = document.createElement("div");
    d.style.cssText =
      "position:absolute;width:8px;height:8px;border-radius:50%;background:#378ADD;left:" +
      Math.random() * 1200 +
      "px;top:" +
      Math.random() * 800 +
      "px;";
    host.appendChild(d);
  }
  const ms = nowMs() - t0;
  host.remove();
  return { elements: count, createMs: r2(ms), perMarkerMs: r2(ms / count) };
}

export default class FangyuSelfTest extends Plugin {
  private result: any = {
    startedAt: new Date().toISOString(),
    steps: {},
    notes: [],
  };
  private running = false;

  private async flush() {
    try {
      await this.app.vault.adapter.write(OUT_PATH, JSON.stringify(this.result, null, 2));
    } catch (e) {
      console.error("[fangyu] 写结果失败", e);
    }
  }

  private step(key: string, data: any) {
    this.result.steps[key] = data;
    this.result.lastStep = key;
    this.result.updatedAt = new Date().toISOString();
    this.flush();
  }

  async onload() {
    console.log("[fangyu] loaded, obsidian ready hook");

    this.addCommand({
      id: "fangyu-run-selftest",
      name: "运行 P-1 环境自检",
      callback: () => this.run(),
    });

    this.app.workspace.onLayoutReady(() => {
      window.setTimeout(async () => {
        // 只在结果文件不存在时自动跑一次，避免每次启动都拉 2.2MB SDK
        const exists = await this.app.vault.adapter.exists(OUT_PATH);
        if (!exists) await this.run();
        else console.log("[fangyu] 已有自检结果，跳过自动运行（可用命令重跑）");
      }, 2000);
    });
  }

  async run() {
    if (this.running) return;
    this.running = true;

    try {
      this.step("env", {
        obsidianVersion: (this.app as any).version || null,
        isDesktopApp: Platform.isDesktopApp,
        isMobile: Platform.isMobile,
        platformName: Platform.isWin ? "win" : Platform.isMacOS ? "mac" : "other",
        userAgent: navigator.userAgent,
        devicePixelRatio: window.devicePixelRatio,
        hardwareConcurrency: navigator.hardwareConcurrency,
        deviceMemoryGB: (navigator as any).deviceMemory || null,
        vaultFiles: this.app.vault.getMarkdownFiles().length,
      });

      this.step("webgl", probeWebGL());
      await this.flush();

      // 外部 SDK + CSP
      const sdk = await loadExternalScript(SDK_URL);
      this.step("externalSdk", sdk);
      await this.flush();

      // TMap 实例化
      const tmap = await probeTMapInit();
      this.step("tmapInit", tmap);
      await this.flush();

      // 瓦片可达性
      const tiles = await probeTiles();
      this.step("tiles", tiles);
      await this.flush();

      // DOM 层图片加载（CSP img-src + CORS 无关）
      this.step(
        "imgLoad",
        await probeImgLoad(
          "https://webrd01.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x=13&y=6&z=4"
        )
      );
      await this.flush();

      // 数据侧性能
      const dataPerf = [5000, 20000, 50000].map((n) => probeDataPerf(n));
      this.step("dataPerf", dataPerf);
      await this.flush();

      // 绘制性能
      const draw2k = await probeDrawPerf(2000);
      this.step("draw2k", draw2k);
      const draw20k = await probeDrawPerf(20000);
      this.step("draw20k", draw20k);
      const draw100k = await probeDrawPerf(100000);
      this.step("draw100k", draw100k);

      // DOM 对照
      this.step("domMarkers2k", probeDomMarkers(2000));

      this.result.finishedAt = new Date().toISOString();
      this.result.summary = this.buildSummary();
      await this.flush();
      console.log("[fangyu] 自检完成", this.result.summary);
    } catch (e: any) {
      this.result.fatal = String(e && e.stack ? e.stack : e);
      await this.flush();
      console.error("[fangyu] 自检异常", e);
    } finally {
      this.running = false;
    }
  }

  buildSummary() {
    const s = this.result.steps;
    const gl = s.webgl || {};
    const hasGl2 = !!(gl.webgl2 && gl.webgl2.ok);
    const hasGl1 = !!(gl.webgl && gl.webgl.ok);
    const sdkOk = !!(s.externalSdk && s.externalSdk.ok && s.externalSdk.TMapType !== "undefined");
    const violations = (s.externalSdk && s.externalSdk.cspViolations) || [];
    return {
      webgl2: hasGl2,
      webgl1: hasGl1,
      renderer: (gl.webgl2 && gl.webgl2.renderer) || (gl.webgl && gl.webgl.renderer) || null,
      hardwareAcceleratedOnly: gl.hardwareAcceleratedOnly,
      externalSdkLoaded: sdkOk,
      cspViolationCount: violations.length,
      tmapInitOk: !!(s.tmapInit && s.tmapInit.ok),
      tilesOk: Object.keys(s.tiles || {}).filter((k) => (s.tiles[k].status || 0) === 200),
      draw20kMs: (s.draw20k && s.draw20k.avgFrameMs) ?? null,
      draw100kMs: (s.draw100k && s.draw100k.avgFrameMs) ?? null,
      tmapNetworkRequests: (s.tmapInit && s.tmapInit.networkRequests) ?? null,
      imgLoadOk: !!(s.imgLoad && s.imgLoad.ok),
      data20kMs:
        (s.dataPerf || []).find((d: any) => d.points === 20000)?.geojsonBuildMs || null,
    };
  }
}
