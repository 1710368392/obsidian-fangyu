var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/main.ts
var main_exports = {};
__export(main_exports, {
  default: () => FangyuPlugin
});
module.exports = __toCommonJS(main_exports);
var import_obsidian8 = require("obsidian");

// src/map/mapView.ts
var import_obsidian5 = require("obsidian");

// src/geo/mercator.ts
var TILE = 256;
function lngToWorldX(lng, z) {
  return (lng + 180) / 360 * TILE * Math.pow(2, z);
}
function latToWorldY(lat, z) {
  const s = Math.sin(lat * Math.PI / 180);
  const y = 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
  return y * TILE * Math.pow(2, z);
}
function worldXToLng(x, z) {
  return x / (TILE * Math.pow(2, z)) * 360 - 180;
}
function worldYToLat(y, z) {
  const n = Math.PI - 2 * Math.PI * y / (TILE * Math.pow(2, z));
  return 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}
function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}
function easeInOut(t) {
  return t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
}

// src/geo/wrap.ts
function wrapLng(lng) {
  const x = lng % 360;
  if (x >= 180) return x - 360;
  if (x < -180) return x + 360;
  return x;
}
function deltaLng(from, to) {
  return wrapLng(to - from);
}
function visibleWorldCopies(v0, v1) {
  const out = [];
  for (let k = Math.floor(v0 / TILE); k <= Math.floor(v1 / TILE); k++) out.push(k);
  return out;
}
function lngBoxVisible(centerLng, halfLng, box) {
  if (halfLng * 2 >= 360) return true;
  const d0 = deltaLng(centerLng, box[0]);
  const d1 = deltaLng(centerLng, box[2]);
  const a0 = Math.abs(d0);
  const a1 = Math.abs(d1);
  const crossZero = d0 > 0 !== d1 > 0 && a0 + a1 <= 180;
  const dist = crossZero ? 0 : Math.min(a0, a1);
  return dist <= halfLng;
}

// src/geo/gcj02.ts
var PI = Math.PI;
var A = 6378245;
var EE = 0.006693421622965943;
function transformLat(x, y) {
  let ret = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  ret += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3;
  ret += (20 * Math.sin(y * PI) + 40 * Math.sin(y / 3 * PI)) * 2 / 3;
  ret += (160 * Math.sin(y / 12 * PI) + 320 * Math.sin(y * PI / 30)) * 2 / 3;
  return ret;
}
function transformLng(x, y) {
  let ret = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  ret += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3;
  ret += (20 * Math.sin(x * PI) + 40 * Math.sin(x / 3 * PI)) * 2 / 3;
  ret += (150 * Math.sin(x / 12 * PI) + 300 * Math.sin(x / 30 * PI)) * 2 / 3;
  return ret;
}
function outOfChina(lng, lat) {
  return !(lng > 73.66 && lng < 135.05 && lat > 3.86 && lat < 53.55);
}
function wgs84ToGcj02(lng, lat) {
  if (outOfChina(lng, lat)) return [lng, lat];
  let dLat = transformLat(lng - 105, lat - 35);
  let dLng = transformLng(lng - 105, lat - 35);
  const radLat = lat / 180 * PI;
  let magic = Math.sin(radLat);
  magic = 1 - EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = dLat * 180 / (A * (1 - EE) / (magic * sqrtMagic) * PI);
  dLng = dLng * 180 / (A / sqrtMagic * Math.cos(radLat) * PI);
  return [lng + dLng, lat + dLat];
}
function gcj02ToWgs84(lng, lat) {
  if (outOfChina(lng, lat)) return [lng, lat];
  let wLng = lng;
  let wLat = lat;
  for (let i = 0; i < 3; i++) {
    const [gLng, gLat] = wgs84ToGcj02(wLng, wLat);
    wLng += lng - gLng;
    wLat += lat - gLat;
  }
  return [wLng, wLat];
}

// src/map/tileLayer.ts
var import_obsidian = require("obsidian");
var AMAP_PROVIDER = (style) => ({
  id: "amap-" + style,
  name: "\u9AD8\u5FB7\u6805\u683C",
  attribution: "\xA9 \u9AD8\u5FB7\u5730\u56FE",
  url: (z, x, y) => `https://webrd0${(x + y) % 4 + 1}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=${style}&x=${x}&y=${y}&z=${z}`
});
var TileLayer = class {
  constructor(app, provider, onLoad) {
    this.app = app;
    this.provider = provider;
    this.onLoad = onLoad;
    this.cache = /* @__PURE__ */ new Map();
    this.queued = /* @__PURE__ */ new Set();
    this.activeKeys = /* @__PURE__ */ new Set();
    this.failCount = /* @__PURE__ */ new Map();
    this.queue = [];
    this.active = 0;
    this.capacity = 420;
    this.maxConcurrent = 4;
    this.retryAfter = /* @__PURE__ */ new Map();
  }
  setProvider(p) {
    this.provider = p;
    this.clear();
  }
  key(z, x, y) {
    return `${z}/${x}/${y}`;
  }
  get(z, x, y, allowLoad = true) {
    const k = this.key(z, x, y);
    const hit = this.cache.get(k);
    if (hit) {
      this.cache.delete(k);
      this.cache.set(k, hit);
      return hit;
    }
    if (allowLoad && !this.queued.has(k) && (this.failCount.get(k) || 0) < 3 && performance.now() >= (this.retryAfter.get(k) || 0)) {
      this.queued.add(k);
      this.queue.push({ z, x, y, k });
      if (this.queue.length > 120) this.queue.splice(0, this.queue.length - 120);
      this.pump();
    }
    return null;
  }
  /** 只保留当前视野需要的排队任务（动画期间传空集合可清空队列） */
  prune(keep) {
    if (this.queue.length === 0) return;
    this.queue = this.queue.filter((j) => keep.has(j.k));
    const alive = new Set(this.activeKeys);
    for (const j of this.queue) alive.add(j.k);
    for (const k of Array.from(this.queued)) if (!alive.has(k)) this.queued.delete(k);
  }
  pump() {
    while (this.active < this.maxConcurrent && this.queue.length > 0) {
      const job = this.queue.shift();
      this.active++;
      this.activeKeys.add(job.k);
      void this.load(job.z, job.x, job.y, job.k).finally(() => {
        this.active--;
        this.activeKeys.delete(job.k);
        this.queued.delete(job.k);
        this.pump();
      });
    }
  }
  async load(z, x, y, k) {
    try {
      const res = await (0, import_obsidian.requestUrl)({ url: this.provider.url(z, x, y) });
      if (res.status !== 200 || res.arrayBuffer.byteLength < 200) throw new Error("bad tile");
      const blob = new Blob([res.arrayBuffer], { type: "image/png" });
      const bmp = await createImageBitmap(blob);
      this.cache.set(k, bmp);
      while (this.cache.size > this.capacity) {
        const oldest = this.cache.keys().next().value;
        this.cache.delete(oldest);
      }
      this.onLoad();
    } catch (e) {
      const n = (this.failCount.get(k) || 0) + 1;
      this.failCount.set(k, n);
      this.retryAfter.set(k, performance.now() + Math.min(4e3, 300 * Math.pow(2, n - 1)));
    }
  }
  /** 清掉失败计数，让缺块重新排队（导出前用） */
  retryFailed() {
    this.failCount.clear();
    this.retryAfter.clear();
  }
  clear() {
    var _a;
    for (const bmp of this.cache.values()) (_a = bmp.close) == null ? void 0 : _a.call(bmp);
    this.cache.clear();
    this.queue.length = 0;
    this.queued.clear();
    this.activeKeys.clear();
    this.failCount.clear();
    this.retryAfter.clear();
  }
  stats() {
    return {
      cached: this.cache.size,
      pending: this.queue.length + this.active,
      failed: this.failCount.size
    };
  }
};

// src/ui/newPlaceModal.ts
var import_obsidian2 = require("obsidian");
var NewPlaceModal = class extends import_obsidian2.Modal {
  constructor(app, opts) {
    super(app);
    this.opts = opts;
    this.name = "";
    this.exists = "";
    this.hierarchy = "";
    this.layer = opts.defaultLayer;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this.titleEl.setText("\u65B0\u5EFA\u5730\u70B9");
    contentEl.createDiv({
      cls: "fy-modal-coord",
      text: this.opts.coordText || `${this.opts.lat.toFixed(5)}, ${this.opts.lng.toFixed(5)}`
    });
    new import_obsidian2.Setting(contentEl).setName("\u540D\u79F0").addText(
      (t) => t.setPlaceholder("\u4F8B\uFF1A\u79ED\u5F52\u5317\u6CB1\u96A7\u9053").onChange((v) => {
        this.name = v.trim();
      }).inputEl.focus()
    );
    new import_obsidian2.Setting(contentEl).setName("\u56FE\u5C42").addDropdown((d) => {
      for (const l of this.opts.layers) d.addOption(l, l);
      if (!this.opts.layers.includes("\u672A\u5206\u7C7B")) d.addOption("\u672A\u5206\u7C7B", "\u672A\u5206\u7C7B");
      d.setValue(this.layer).onChange((v) => {
        this.layer = v;
      });
    });
    new import_obsidian2.Setting(contentEl).setName("\u5C42\u7EA7").setDesc("\u53EF\u9009\u3002\u7528\u659C\u6760\u5206\u5C42\uFF0C\u51B3\u5B9A\u805A\u5408\u5C42\u7EA7\uFF1A\u4E2D\u56FD/\u6E56\u5317/\u5B9C\u660C").addText(
      (t) => t.setPlaceholder("\u4E2D\u56FD/\u7701/\u5E02").onChange((v) => {
        this.hierarchy = v.trim();
      })
    );
    new import_obsidian2.Setting(contentEl).setName("\u5B58\u5728").setDesc("\u53EF\u9009\u3002\u533A\u95F4\u5199\u6CD5\uFF1A1406.. / 2019..2024 / 1937").addText(
      (t) => t.setPlaceholder("\u81F3\u4ECA").onChange((v) => {
        this.exists = v.trim();
      })
    );
    const bar = contentEl.createDiv({ cls: "fy-modal-actions" });
    const cancel = bar.createEl("button", { text: "\u53D6\u6D88" });
    cancel.onclick = () => this.close();
    const ok = bar.createEl("button", { text: "\u521B\u5EFA", cls: "mod-cta" });
    ok.onclick = () => {
      if (!this.name) {
        this.name = "\u672A\u547D\u540D\u5730\u70B9";
      }
      this.opts.onSubmit({ name: this.name, layer: this.layer, exists: this.exists, hierarchy: this.hierarchy });
      this.close();
    };
    this.scope.register([], "Enter", () => {
      ok.click();
      return false;
    });
  }
  onClose() {
    this.contentEl.empty();
  }
};

// src/settings.ts
var import_obsidian3 = require("obsidian");

// src/map/globe.ts
var PI2 = Math.PI;
var D2R = PI2 / 180;
function globeRadius(zoom) {
  return 256 * Math.pow(2, zoom) / (2 * PI2);
}
function globeProject(lng, lat, cam) {
  const R = globeRadius(cam.zoom);
  const lat0 = cam.lat * D2R;
  const la = lat * D2R;
  const lo = ((lng - cam.lng + 540) % 360 - 180) * D2R;
  const sinLa = Math.sin(la);
  const cosLa = Math.cos(la);
  const sinLo = Math.sin(lo);
  const cosLo = Math.cos(lo);
  const sinLat0 = Math.sin(lat0);
  const cosLat0 = Math.cos(lat0);
  const z = sinLat0 * sinLa + cosLat0 * cosLa * cosLo;
  return {
    x: cam.w / 2 + R * cosLa * sinLo,
    y: cam.h / 2 - R * (cosLat0 * sinLa - sinLat0 * cosLa * cosLo),
    z,
    visible: z > 0
  };
}
function globeUnproject(sx, sy, cam) {
  const R = globeRadius(cam.zoom);
  const dx = (sx - cam.w / 2) / R;
  const dy = (cam.h / 2 - sy) / R;
  const r2 = dx * dx + dy * dy;
  if (r2 > 1) return null;
  const z = Math.sqrt(Math.max(0, 1 - r2));
  const lat0 = cam.lat * D2R;
  const sinLat0 = Math.sin(lat0);
  const cosLat0 = Math.cos(lat0);
  const lat = Math.asin(Math.max(-1, Math.min(1, sinLat0 * z + cosLat0 * dy))) / D2R;
  const lng = cam.lng + Math.atan2(dx, cosLat0 * z - sinLat0 * dy) / D2R;
  return { lng: wrapLng(lng), lat };
}
function rotateCamera(cam, dx, dy, radius) {
  const cosLat = Math.max(0.25, Math.cos(cam.lat * D2R));
  const dLng = -dx / (radius * cosLat) / D2R;
  const dLat = dy / radius / D2R;
  return {
    lng: wrapLng(cam.lng + dLng),
    lat: Math.max(-85, Math.min(85, cam.lat + dLat))
  };
}
var GLOBE_SWITCH_ZOOM = 6.5;
function shouldUseGlobe(zoom, mode, opts) {
  if (!opts.outlineBasemap || opts.imageWorld) return false;
  if (mode === "globe") return true;
  if (mode === "flat") return false;
  return zoom < GLOBE_SWITCH_ZOOM;
}
function limbPen(ctx) {
  let open = false;
  let prev = null;
  return {
    push(p) {
      if (prev) {
        if (prev.visible && p.visible) {
          if (!open) {
            ctx.moveTo(prev.x, prev.y);
            open = true;
          }
          ctx.lineTo(p.x, p.y);
        } else if (prev.visible !== p.visible) {
          const t = prev.z / (prev.z - p.z);
          const hx = prev.x + (p.x - prev.x) * t;
          const hy = prev.y + (p.y - prev.y) * t;
          if (prev.visible) {
            if (!open) {
              ctx.moveTo(prev.x, prev.y);
              open = true;
            }
            ctx.lineTo(hx, hy);
            open = false;
          } else {
            ctx.moveTo(hx, hy);
            ctx.lineTo(p.x, p.y);
            open = true;
          }
        }
      } else if (p.visible) {
        ctx.moveTo(p.x, p.y);
        open = true;
      }
      prev = p;
    },
    isOpen() {
      return open;
    }
  };
}
function traceGlobeRing(ctx, ring, cam) {
  const n = ring.length / 2;
  if (n < 2) return;
  let minLng = 180;
  let maxLng = -180;
  let minLat = 90;
  let maxLat = -90;
  for (let i = 0; i < n; i++) {
    const lng = ring[i * 2];
    const lat = ring[i * 2 + 1];
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  if (!globeBoxVisible(cam, [minLng, minLat, maxLng, maxLat])) return;
  const pts = new Array(n + 1);
  for (let i = 0; i <= n; i++) {
    const j = i % n;
    pts[i] = globeProject(ring[j * 2], ring[j * 2 + 1], cam);
  }
  let start = -1;
  for (let i = 0; i < n; i++) {
    if (pts[i].visible) {
      start = i;
      break;
    }
  }
  if (start < 0) return;
  let gx = 0;
  let gy = 0;
  let gn = 0;
  for (let i = 0; i < n; i++) {
    if (pts[i].visible) {
      gx += pts[i].x;
      gy += pts[i].y;
      gn++;
    }
  }
  gx /= gn;
  gy /= gn;
  const ccx = cam.w / 2;
  const ccy = cam.h / 2;
  const R = globeRadius(cam.zoom);
  const TWO_PI = Math.PI * 2;
  const limbArc = (a0, a1, steps = 4) => {
    const sample = (sweep2, at) => {
      const ang = a0 + sweep2 * at / steps;
      return [ccx + R * Math.cos(ang), ccy + R * Math.sin(ang)];
    };
    const cw = ((a1 - a0) % TWO_PI + TWO_PI) % TWO_PI;
    const ccw = TWO_PI - cw;
    const mid = (sweep2) => sample(sweep2, steps / 2);
    const d = (p) => Math.hypot(p[0] - gx, p[1] - gy);
    const sweep = d(mid(cw)) >= d(mid(ccw)) ? cw : ccw;
    const out = [];
    for (let s = 1; s < steps; s++) out.push(sample(sweep, s));
    return out;
  };
  ctx.beginPath();
  let started = false;
  let outAngle = 0;
  for (let k = 0; k < n; k++) {
    const i = (start + k) % n;
    const a = pts[i];
    const b = pts[i + 1];
    if (a.visible && b.visible) {
      if (!started) {
        ctx.moveTo(a.x, a.y);
        started = true;
      }
      ctx.lineTo(b.x, b.y);
    } else if (a.visible !== b.visible) {
      const t = a.z / (a.z - b.z);
      const hx = a.x + (b.x - a.x) * t;
      const hy = a.y + (b.y - a.y) * t;
      if (a.visible) {
        if (!started) {
          ctx.moveTo(a.x, a.y);
          started = true;
        }
        ctx.lineTo(hx, hy);
        outAngle = Math.atan2(hy - ccy, hx - ccx);
      } else {
        for (const [px, py] of limbArc(outAngle, Math.atan2(hy - ccy, hx - ccx))) {
          ctx.lineTo(px, py);
        }
        ctx.lineTo(hx, hy);
        ctx.lineTo(b.x, b.y);
        started = true;
      }
    }
  }
}
function strokeGlobeLine(ctx, cam, at, samples = 24) {
  const pen = limbPen(ctx);
  for (let i = 0; i <= samples; i++) {
    const [lng, lat] = at(i / samples);
    pen.push(globeProject(lng, lat, cam));
  }
}
function globeGraticule(ctx, cam, step = 30) {
  const R = globeRadius(cam.zoom);
  const seg = Math.max(6, Math.min(72, Math.round(Math.sqrt(R) * 1.2)));
  for (let lng = -180; lng < 180; lng += step) {
    strokeGlobeLine(ctx, cam, (t) => [lng, -90 + t * 180], seg);
  }
  for (const lat of [-80, -60, -30, 0, 30, 60, 80]) {
    strokeGlobeLine(ctx, cam, (t) => [-180 + t * 360, lat], seg * 2);
  }
}
function globeBoxVisible(cam, box) {
  const p = globeProject((box[0] + box[2]) / 2, (box[1] + box[3]) / 2, cam);
  if (p.z > 0) return true;
  const theta = Math.acos(Math.max(-1, Math.min(1, p.z))) / D2R;
  const r = Math.max(box[2] - box[0], box[3] - box[1]) / 2;
  return theta < 90 + r;
}
function clipPolylineToDisk(pts, cx, cy, R) {
  const out = [];
  let cur = [];
  const r2 = R * R;
  const d2 = (p) => (p.x - cx) ** 2 + (p.y - cy) ** 2;
  const flush = () => {
    if (cur.length > 1) out.push(cur);
    cur = [];
  };
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const ia = d2(a) <= r2;
    const ib = d2(b) <= r2;
    if (ia && ib) {
      if (!cur.length) cur.push({ ...a });
      cur.push({ ...b });
      continue;
    }
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const fx = a.x - cx;
    const fy = a.y - cy;
    const qa = dx * dx + dy * dy;
    const qb = 2 * (fx * dx + fy * dy);
    const qc = fx * fx + fy * fy - r2;
    const disc = qb * qb - 4 * qa * qc;
    const roots = [];
    if (disc >= 0 && qa > 0) {
      const sq = Math.sqrt(disc);
      for (const t of [(-qb - sq) / (2 * qa), (-qb + sq) / (2 * qa)]) {
        if (t >= 0 && t <= 1) roots.push(t);
      }
    }
    const at = (t) => ({ x: a.x + dx * t, y: a.y + dy * t });
    if (ia && !ib) {
      if (roots.length) {
        if (!cur.length) cur.push({ ...a });
        cur.push(at(roots[0]));
      }
      flush();
    } else if (!ia && ib) {
      flush();
      cur = roots.length ? [at(roots[0]), { ...b }] : [{ ...b }];
    } else if (roots.length >= 2) {
      flush();
      out.push([at(roots[0]), at(roots[1])]);
    } else {
      flush();
    }
  }
  flush();
  return out;
}

// src/settings.ts
var LEVEL_LABELS = [
  ["continent", "\u6D32", "\u9646\u5730\u4E0E\u5927\u6D32\u6D77\u5CB8\u7EBF\uFF08\u4E16\u754C\uFF09"],
  ["country", "\u56FD", "\u56FD\u754C\u4E0E\u6D77\u5CB8\u7EBF"],
  ["admin1", "\u7701", "\u4E00\u7EA7\u884C\u653F\u533A\uFF1A\u4E2D\u56FD=\u7701\uFF0C\u5916\u56FD=\u5DDE/\u5927\u533A"],
  ["admin2", "\u5E02", "\u4E8C\u7EA7\u884C\u653F\u533A\uFF1A\u4E2D\u56FD=\u5730\u7EA7\u5E02\uFF08\u9996\u6B21\u4F7F\u7528\u9700\u8054\u7F51\u4E0B\u8F7D\u7EA6 4MB\uFF09"],
  ["admin3", "\u53BF", "\u4E09\u7EA7\u884C\u653F\u533A\uFF1A\u4E2D\u56FD=\u53BF\uFF08\u9996\u6B21\u4F7F\u7528\u9700\u8054\u7F51\u4E0B\u8F7D\u7EA6 10MB\uFF09"]
];
var LEVEL_AVAILABLE = {
  continent: true,
  country: true,
  admin1: true,
  admin2: true,
  admin3: true
};
var DEFAULT_SETTINGS = {
  basemapMode: "outline",
  tileStyle: "8",
  center: { lng: 105, lat: 35 },
  zoom: 4.4,
  screenshotFolder: "\u5DE5\u4F5C\u533A",
  newNoteFolder: "\u5730\u56FE\u573A\u666F",
  defaultLayer: "\u573A\u666F\u53C2\u8003",
  worlds: [],
  outlineLabels: true,
  outlineGraticule: true,
  outlineScaleBar: true,
  outlineInset: true,
  outlineLevels: { continent: false, country: true, admin1: true, admin2: false, admin3: false },
  globeView: "auto",
  focus: { country: "", admin1: "" },
  plateLandscape: false,
  plateLegend: true,
  markerIcons: true,
  activeScene: ""
};
var FangyuSettingTab = class extends import_obsidian3.PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    var _a;
    const { containerEl } = this;
    containerEl.empty();
    new import_obsidian3.Setting(containerEl).setName("\u5E95\u56FE\u6A21\u5F0F").setDesc("\u7B80\u56FE\u53EA\u753B\u56FD\u754C\u7701\u754C\uFF0C\u6CA1\u6709\u9053\u8DEF\u548C\u6CE8\u8BB0\uFF0C\u5B8C\u5168\u79BB\u7EBF\uFF1B\u5728\u7EBF\u5730\u56FE\u7528\u4E8E\u6838\u5BF9\u5177\u4F53\u4F4D\u7F6E\u3002").addDropdown(
      (d) => d.addOption("outline", "\u7B80\u56FE\uFF08\u8F6E\u5ED3 \xB7 \u79BB\u7EBF\uFF09").addOption("online", "\u5728\u7EBF\u5730\u56FE\uFF08\u9AD8\u5FB7\u74E6\u7247\uFF09").setValue(this.plugin.settings.basemapMode).onChange(async (v) => {
        this.plugin.settings.basemapMode = v;
        await this.plugin.saveSettings();
        void this.plugin.applyBasemap();
      })
    );
    containerEl.createEl("h3", { text: "\u7B80\u56FE\u56FE\u9762" });
    const toggles = [
      ["outlineLabels", "\u7701\u540D\u6807\u6CE8", "\u7A7A\u95F4\u591F\u65F6\u663E\u793A\u7701\u540D\u7B80\u79F0\uFF0C\u6324\u4E0D\u4E0B\u5C31\u8DF3\u8FC7\u3002"],
      ["outlineGraticule", "\u7ECF\u7EAC\u7F51", "\u6BCF 10\xB0 \u4E00\u6761\uFF0C\u5F88\u6DE1\u3002"],
      ["outlineScaleBar", "\u6BD4\u4F8B\u5C3A", "\u5DE6\u4E0B\u89D2\uFF0C\u957F\u5EA6\u81EA\u52A8\u53D6\u6574\u3002"],
      ["outlineInset", "\u5357\u6D77\u8BF8\u5C9B\u5C0F\u56FE", "\u5168\u56FD\u5C3A\u5EA6\u4E0B\u5728\u53F3\u4E0B\u89D2\u8865\u4E00\u5757\u5357\u6D77\uFF0C\u4E3B\u56FE\u624D\u6846\u5F97\u6EE1\u3002"]
    ];
    for (const [key, name, desc] of toggles) {
      new import_obsidian3.Setting(containerEl).setName(name).setDesc(desc).addToggle(
        (t) => t.setValue(Boolean(this.plugin.settings[key])).onChange(async (v) => {
          this.plugin.settings[key] = v;
          await this.plugin.saveSettings();
          void this.plugin.applyBasemap();
        })
      );
    }
    new import_obsidian3.Setting(containerEl).setName("\u7403\u4F53\u89C6\u56FE").setDesc(
      `\u81EA\u52A8\uFF1A\u7F29\u653E\u4F4E\u4E8E ${GLOBE_SWITCH_ZOOM} \u753B\u6210\u7403\uFF08\u62D6\u62FD\u65CB\u8F6C\uFF09\uFF0C\u4EE5\u4E0A\u5C55\u6210\u5E73\u9762\u2014\u2014\u7B80\u56FE\u5373\u7403\u4F53\u3002\u4E5F\u53EF\u5F3A\u5236\u59CB\u7EC8\u7403\u4F53\u6216\u59CB\u7EC8\u5E73\u9762\u3002`
    ).addDropdown(
      (d) => d.addOption("auto", "\u81EA\u52A8\uFF08\u7403 \u2194 \u5E73\u9762\uFF09").addOption("globe", "\u59CB\u7EC8\u7403\u4F53").addOption("flat", "\u59CB\u7EC8\u5E73\u9762").setValue(this.plugin.settings.globeView).onChange(async (v) => {
        this.plugin.settings.globeView = v;
        await this.plugin.saveSettings();
        void this.plugin.applyBasemap();
      })
    );
    containerEl.createEl("h3", { text: "\u8FB9\u754C\u6570\u636E" });
    containerEl.createEl("p", {
      text: "\u7B80\u56FE\u6309\u5C42\u7EA7\u753B\u8FB9\u754C\u3002\u5185\u7F6E\u7684\u968F\u63D2\u4EF6\u5206\u53D1\uFF1B\u5E02\u7EA7\u6570\u636E\u8F83\u5927\uFF0C\u9996\u6B21\u4F7F\u7528\u65F6\u8054\u7F51\u4E0B\u8F7D\uFF0C\u4E4B\u540E\u79BB\u7EBF\u3002",
      cls: "setting-item-description"
    });
    const kb = (n) => n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${(n / 1024).toFixed(0)}KB`;
    new import_obsidian3.Setting(containerEl).setName("\u6D32 / \u56FD / \u7701").setDesc("\u5DF2\u5185\u7F6E\uFF1A\u4E16\u754C\u9646\u5730\u4E0E 176 \u56FD\uFF08Natural Earth 1:110m\uFF09+ \u4E2D\u56FD\u7701\u7EA7\uFF08DataV\uFF09\uFF0C\u5171\u7EA6 700KB");
    new import_obsidian3.Setting(containerEl).setName("\u5916\u56FD\u4E00\u7EA7\u884C\u653F\u533A").setDesc("\u5DF2\u5185\u7F6E\uFF1ANatural Earth 50m admin-1\uFF0C881KB\uFF08\u76EE\u524D\u8986\u76D6\u4FC4/\u7F8E/\u5370/\u5370\u5C3C/\u5DF4\u897F/\u52A0/\u5357\u975E/\u6FB3\uFF09");
    const citySetting = new import_obsidian3.Setting(containerEl).setName("\u5E02\uFF08\u4E2D\u56FD\u5730\u7EA7\u5E02\uFF09");
    const refreshCityDesc = async () => {
      const info2 = await this.plugin.admin2CacheInfo();
      citySetting.setDesc(
        info2.cached ? `\u5DF2\u4E0B\u8F7D\u7F13\u5B58\uFF08${kb(info2.size)}\uFF09\u3002\u6570\u636E\u6E90\u66F4\u65B0\u540E\u53EF\u91CD\u65B0\u4E0B\u8F7D\u3002` : "\u672A\u4E0B\u8F7D\u3002\u70B9\u4EAE\u5DE5\u5177\u680F\u7684\u300C\u5E02\u300D\u6216\u5728\u4E0B\u9762\u70B9\u300C\u4E0B\u8F7D\u300D\u3002"
      );
    };
    void refreshCityDesc();
    citySetting.addButton(
      (b) => b.setButtonText("\u4E0B\u8F7D / \u66F4\u65B0").onClick(async () => {
        b.setDisabled(true);
        await this.plugin.redownloadAdmin2();
        b.setDisabled(false);
        void refreshCityDesc();
      })
    ).addButton(
      (b) => b.setButtonText("\u6E05\u9664\u7F13\u5B58").onClick(async () => {
        await this.plugin.clearAdmin2Cache();
        void refreshCityDesc();
      })
    );
    const countySetting = new import_obsidian3.Setting(containerEl).setName("\u53BF\uFF08\u4E2D\u56FD\u53BF\u7EA7\uFF09");
    const refreshCountyDesc = async () => {
      const info2 = await this.plugin.admin3CacheInfo();
      countySetting.setDesc(
        info2.cached ? `\u5DF2\u4E0B\u8F7D\u7F13\u5B58\uFF08${kb(info2.size)}\uFF09\u3002\u6570\u636E\u6E90\u66F4\u65B0\u540E\u53EF\u91CD\u65B0\u4E0B\u8F7D\u3002` : "\u672A\u4E0B\u8F7D\u3002\u70B9\u4EAE\u5DE5\u5177\u680F\u7684\u300C\u53BF\u300D\u6216\u5728\u4E0B\u9762\u70B9\u300C\u4E0B\u8F7D\u300D\uFF08\u6570\u636E\u91CF\u5927\uFF0C\u9700\u8981\u51E0\u5206\u949F\uFF09\u3002"
      );
    };
    void refreshCountyDesc();
    countySetting.addButton(
      (b) => b.setButtonText("\u4E0B\u8F7D / \u66F4\u65B0").onClick(async () => {
        b.setDisabled(true);
        await this.plugin.redownloadAdmin3();
        b.setDisabled(false);
        void refreshCountyDesc();
      })
    ).addButton(
      (b) => b.setButtonText("\u6E05\u9664\u7F13\u5B58").onClick(async () => {
        await this.plugin.clearAdmin3Cache();
        void refreshCountyDesc();
      })
    );
    containerEl.createEl("h3", { text: "\u6807\u8BB0" });
    new import_obsidian3.Setting(containerEl).setName("\u6309\u56FE\u5C42\u663E\u793A\u56FE\u6807").setDesc("\u9662\u6821\u753B\u6821\u820D\u3001\u53E4\u8FF9\u753B\u67F1\u5ECA\u3001\u9910\u9986\u753B\u9910\u5177\u2026\u2026\u592A\u5C0F\u7684\u5730\u65B9\u4ECD\u7528\u5706\u70B9\u3002\u60F3\u5F3A\u5236\u67D0\u4E2A\u5730\u70B9\u7528\u56FE\u6807\uFF0C\u5728\u7B14\u8BB0\u91CC\u5199\u300C\u56FE\u6807: school\u300D\u3002").addToggle(
      (t) => t.setValue(this.plugin.settings.markerIcons).onChange(async (v) => {
        this.plugin.settings.markerIcons = v;
        await this.plugin.saveSettings();
        void this.plugin.applyBasemap();
      })
    );
    containerEl.createEl("h3", { text: "\u56FE\u7248\u5BFC\u51FA" });
    new import_obsidian3.Setting(containerEl).setName("\u7248\u5F0F").setDesc("\u7AD6\u7248\u63A5\u8FD1 A4\uFF0C\u9002\u5408\u8D34\u8FDB\u6587\u6863\uFF1B\u6A2A\u7248\u66F4\u5BBD\uFF0C\u9002\u5408\u505A\u5C01\u9762\u3002").addDropdown(
      (d) => d.addOption("portrait", "\u7AD6\u7248").addOption("landscape", "\u6A2A\u7248").setValue(this.plugin.settings.plateLandscape ? "landscape" : "portrait").onChange(async (v) => {
        this.plugin.settings.plateLandscape = v === "landscape";
        await this.plugin.saveSettings();
      })
    );
    new import_obsidian3.Setting(containerEl).setName("\u663E\u793A\u56FE\u4F8B").setDesc("\u56FE\u7248\u4E0B\u65B9\u5217\u51FA\u56FE\u5C42\u7684\u989C\u8272\u4E0E\u540D\u79F0\u3002").addToggle(
      (t) => t.setValue(this.plugin.settings.plateLegend).onChange(async (v) => {
        this.plugin.settings.plateLegend = v;
        await this.plugin.saveSettings();
      })
    );
    new import_obsidian3.Setting(containerEl).setName("\u5E95\u56FE\u6837\u5F0F").setDesc("\u9AD8\u5FB7\u6805\u683C\u74E6\u7247\u65E0\u9700 key\u3002\u4E24\u79CD\u6837\u5F0F\u7684\u6CE8\u8BB0\u5BC6\u5EA6\u4E0D\u540C\uFF0C\u5207\u6362\u540E\u7ACB\u5373\u751F\u6548\u3002").addDropdown(
      (d) => d.addOption("8", "\u6807\u51C6\uFF08\u542B\u6CE8\u8BB0\uFF09").addOption("7", "\u7B80\u6D01\uFF08\u5C11\u6CE8\u8BB0\uFF09").setValue(this.plugin.settings.tileStyle).onChange(async (v) => {
        this.plugin.settings.tileStyle = v;
        await this.plugin.saveSettings();
      })
    );
    new import_obsidian3.Setting(containerEl).setName("\u65B0\u5EFA\u5730\u70B9\u76EE\u5F55").setDesc("\u5728\u5730\u56FE\u4E0A\u53F3\u952E\u300C\u5728\u6B64\u65B0\u5EFA\u5730\u70B9\u300D\u65F6\uFF0C\u7B14\u8BB0\u5199\u5230\u8FD9\u4E2A\u76EE\u5F55\uFF08\u76F8\u5BF9\u5E93\u6839\u76EE\u5F55\uFF09\u3002").addText(
      (t) => t.setPlaceholder("\u5730\u56FE\u573A\u666F").setValue(this.plugin.settings.newNoteFolder).onChange(async (v) => {
        this.plugin.settings.newNoteFolder = v.trim() || "\u5730\u56FE\u573A\u666F";
        await this.plugin.saveSettings();
      })
    );
    new import_obsidian3.Setting(containerEl).setName("\u9ED8\u8BA4\u56FE\u5C42").setDesc("\u65B0\u5EFA\u5730\u70B9\u65F6\u9884\u9009\u7684\u56FE\u5C42\uFF0C\u53EF\u586B\u4EFB\u610F\u540D\u5B57\uFF08\u4E0D\u5B58\u5728\u4F1A\u81EA\u52A8\u6210\u4E3A\u65B0\u56FE\u5C42\uFF09\u3002").addText(
      (t) => t.setPlaceholder("\u573A\u666F\u53C2\u8003").setValue(this.plugin.settings.defaultLayer).onChange(async (v) => {
        this.plugin.settings.defaultLayer = v.trim() || "\u672A\u5206\u7C7B";
        await this.plugin.saveSettings();
      })
    );
    new import_obsidian3.Setting(containerEl).setName("\u622A\u56FE\u76EE\u5F55").setDesc("\u5BFC\u51FA\u7684\u5730\u56FE\u622A\u56FE\u4E0E\u8BCA\u65AD JSON \u5B58\u653E\u4F4D\u7F6E\uFF08\u76F8\u5BF9\u5E93\u6839\u76EE\u5F55\uFF09\u3002").addText(
      (t) => t.setPlaceholder("\u5DE5\u4F5C\u533A").setValue(this.plugin.settings.screenshotFolder).onChange(async (v) => {
        this.plugin.settings.screenshotFolder = v || "\u5DE5\u4F5C\u533A";
        await this.plugin.saveSettings();
      })
    );
    containerEl.createEl("h3", { text: "\u81EA\u5B9A\u4E49\u4E16\u754C" });
    containerEl.createEl("p", {
      cls: "setting-item-description",
      text: "\u628A\u624B\u7ED8\u56FE\u6216\u626B\u63CF\u56FE\u5F53\u5E95\u56FE\u3002\u7B14\u8BB0\u91CC\u5199\u300C\u4E16\u754C: \u540D\u5B57\u300D+\u300C\u4F4D\u7F6E: 62%, 37%\u300D\u5C31\u80FD\u6302\u4E0A\u53BB\uFF0C\u7F29\u653E\u3001\u62D6\u62FD\u3001\u65F6\u95F4\u8F74\u90FD\u7167\u5E38\u3002"
    });
    const list = containerEl.createDiv({ cls: "fy-worlds" });
    this.renderWorlds(list);
    const addBar = containerEl.createDiv({ cls: "fy-world-add" });
    const nameInput = addBar.createEl("input", { type: "text", placeholder: "\u4E16\u754C\u540D\uFF0C\u5982 \u9B3C\u5B85" });
    const imgInput = addBar.createEl("input", { type: "text", placeholder: "\u5E95\u56FE\u8DEF\u5F84\uFF0C\u5982 \u5DE5\u4F5C\u533A/\u9B3C\u5B85\u5E73\u9762\u56FE.png" });
    const addBtn = addBar.createEl("button", { text: "\u6DFB\u52A0" });
    addBtn.onclick = async () => {
      const name = nameInput.value.trim();
      const image = imgInput.value.trim();
      if (!name) return;
      this.plugin.settings.worlds.push({ id: name, name, image: image || void 0, kind: "image" });
      await this.plugin.saveSettings();
      list.empty();
      this.renderWorlds(list);
      nameInput.value = "";
      imgInput.value = "";
    };
    const info = containerEl.createDiv({ cls: "fy-settings-info" });
    const st = (_a = this.plugin.index) == null ? void 0 : _a.stats;
    info.setText(
      st ? `\u5F53\u524D\u7D22\u5F15\uFF1A${st.total} \u4E2A\u5730\u70B9 \xB7 ${st.layers.length} \u4E2A\u56FE\u5C42 \xB7 \u8017\u65F6 ${st.lastBuildMs}ms` : "\u7D22\u5F15\u5C1A\u672A\u5EFA\u7ACB"
    );
  }
  renderWorlds(list) {
    list.empty();
    const worlds = this.plugin.settings.worlds;
    if (worlds.length === 0) {
      list.createDiv({ cls: "fy-muted", text: "\u8FD8\u6CA1\u6709\u81EA\u5B9A\u4E49\u4E16\u754C" });
      return;
    }
    for (const w of worlds) {
      const row = list.createDiv({ cls: "fy-world-row" });
      row.createSpan({ cls: "fy-world-name", text: w.name });
      row.createSpan({ cls: "fy-world-img", text: w.image || "\uFF08\u672A\u914D\u5E95\u56FE\uFF09" });
      const del = row.createEl("button", { cls: "fy-btn", text: "\u5220\u9664" });
      del.onclick = async () => {
        this.plugin.settings.worlds = worlds.filter((x) => x.id !== w.id);
        await this.plugin.saveSettings();
        list.empty();
        this.renderWorlds(list);
      };
    }
  }
};

// src/map/outline.ts
var cache = null;
var loading = null;
function buildRings(rings, path, out) {
  let weight = 0;
  for (const ring of rings || []) {
    if (!Array.isArray(ring) || ring.length < 6) continue;
    let minX = 180;
    let maxX = -180;
    let minY = 90;
    let maxY = -90;
    const conv = [];
    for (let i = 0; i < ring.length; i += 2) {
      const [lng, lat] = wgs84ToGcj02(ring[i], ring[i + 1]);
      conv.push(lng, lat);
      const x = lngToWorldX(lng, 0);
      const y = latToWorldY(lat, 0);
      if (i === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
      if (ring[i] < minX) minX = ring[i];
      if (ring[i] > maxX) maxX = ring[i];
      if (ring[i + 1] < minY) minY = ring[i + 1];
      if (ring[i + 1] > maxY) maxY = ring[i + 1];
    }
    path.closePath();
    if (out) out.push(conv);
    weight = Math.max(weight, (maxX - minX) * (maxY - minY));
  }
  return weight;
}
async function loadOutline(app) {
  if (cache) return cache;
  if (loading) return loading;
  loading = (async () => {
    var _a, _b, _c, _d;
    try {
      const path = `${app.vault.configDir}/plugins/fangyu/data/china-outline.json`;
      const raw = await app.vault.adapter.read(path);
      const data = JSON.parse(raw);
      const all = new Path2D();
      const provinces = [];
      let minLng = 180;
      let maxLng = -180;
      let minLat = 90;
      let maxLat = -90;
      for (const f of data.features || []) {
        const p = new Path2D();
        const rings = [];
        const weight = buildRings(f.g || [], p, rings);
        if (weight <= 0) continue;
        all.addPath(p);
        let bMinX = 999, bMaxX = -999, bMinY = 999, bMaxY = -999;
        for (const ring of f.g || []) {
          for (let i = 0; i < ring.length; i += 2) {
            bMinX = Math.min(bMinX, ring[i]);
            bMaxX = Math.max(bMaxX, ring[i]);
            bMinY = Math.min(bMinY, ring[i + 1]);
            bMaxY = Math.max(bMaxY, ring[i + 1]);
          }
        }
        const [alng, alat] = wgs84ToGcj02((_b = (_a = f.c) == null ? void 0 : _a[0]) != null ? _b : 0, (_d = (_c = f.c) == null ? void 0 : _c[1]) != null ? _d : 0);
        provinces.push({
          name: f.n,
          short: f.s || f.n,
          path: p,
          rings,
          anchor: { lng: alng, lat: alat },
          weight,
          box: [bMinX, bMinY, bMaxX, bMaxY],
          skipLabel: f.skipLabel
        });
        for (const ring of f.g || []) {
          for (let i = 0; i < ring.length; i += 2) {
            if (ring[i] < minLng) minLng = ring[i];
            if (ring[i] > maxLng) maxLng = ring[i];
            if (ring[i + 1] < minLat) minLat = ring[i + 1];
            if (ring[i + 1] > maxLat) maxLat = ring[i + 1];
          }
        }
      }
      const country = new Path2D();
      const countryRings = [];
      buildRings(data.country || [], country, countryRings);
      let mMinLng = 180;
      let mMaxLng = -180;
      let mMinLat = 90;
      let mMaxLat = -90;
      const scan = (rings) => {
        for (const ring of rings || []) {
          for (let i = 0; i < ring.length; i += 2) {
            const lat = ring[i + 1];
            if (lat < 17.5) continue;
            if (ring[i] < mMinLng) mMinLng = ring[i];
            if (ring[i] > mMaxLng) mMaxLng = ring[i];
            if (lat < mMinLat) mMinLat = lat;
            if (lat > mMaxLat) mMaxLat = lat;
          }
        }
      };
      for (const f of data.features || []) scan(f.g || []);
      scan(data.country || []);
      if (!provinces.length) return null;
      cache = {
        provinces,
        all,
        country,
        countryRings,
        bounds: { minLng, maxLng, minLat, maxLat },
        boundsMain: mMinLat < mMaxLat ? { minLng: mMinLng, maxLng: mMaxLng, minLat: mMinLat, maxLat: mMaxLat } : { minLng, maxLng, minLat, maxLat }
      };
      return cache;
    } catch (e) {
      console.error("[fangyu] \u8F6E\u5ED3\u6570\u636E\u52A0\u8F7D\u5931\u8D25", e);
      try {
        await app.vault.adapter.write(
          `${app.vault.configDir}/plugins/fangyu/outline-error.txt`,
          String((e == null ? void 0 : e.stack) || e)
        );
      } catch (e2) {
      }
      return null;
    } finally {
      loading = null;
    }
  })();
  return loading;
}

// src/map/inset.ts
var SOUTH_SEA = { minLng: 106.5, maxLng: 121.5, minLat: 2.5, maxLat: 22 };
var INSET_LIGHT = {
  sea: "#eef2f6",
  land: "#f8f6f0",
  line: "#8d8474",
  label: "#8a8172"
};
function insetRect(w, h, align = "left") {
  const boxW = Math.round(Math.min(200, Math.max(96, w * 0.17)));
  const boxH = Math.round(boxW * 1.12);
  const pad = Math.round(Math.min(w, h) * 0.035);
  const x = align === "right" ? w - pad - boxW : pad;
  return { x, y: h - pad - boxH, w: boxW, h: boxH };
}
function drawSouthSeaInset(ctx, outline, w, h, style = INSET_LIGHT, align = "left") {
  const box = insetRect(w, h, align);
  const labelH = 18;
  ctx.save();
  ctx.fillStyle = style.sea;
  ctx.fillRect(box.x, box.y, box.w, box.h);
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.w, box.h);
  ctx.clip();
  const x0 = lngToWorldX(SOUTH_SEA.minLng, 0);
  const x1 = lngToWorldX(SOUTH_SEA.maxLng, 0);
  const y0 = latToWorldY(SOUTH_SEA.maxLat, 0);
  const y1 = latToWorldY(SOUTH_SEA.minLat, 0);
  const usableW = box.w - 10;
  const usableH = box.h - labelH - 8;
  const s = Math.min(usableW / (x1 - x0), usableH / (y1 - y0));
  ctx.translate(
    box.x + (box.w - (x1 - x0) * s) / 2 - x0 * s,
    box.y + 4 + (usableH - (y1 - y0) * s) / 2 - y0 * s
  );
  ctx.scale(s, s);
  ctx.lineJoin = "round";
  ctx.fillStyle = style.land;
  ctx.fill(outline.all, "evenodd");
  ctx.strokeStyle = style.line;
  ctx.lineWidth = 0.9 / s;
  ctx.stroke(outline.country);
  ctx.restore();
  ctx.save();
  ctx.strokeStyle = style.line;
  ctx.lineWidth = 0.8;
  ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1);
  ctx.fillStyle = style.label;
  ctx.font = '10px "Songti SC","SimSun",serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillText("\u5357\u6D77\u8BF8\u5C9B", box.x + box.w / 2, box.y + box.h - 4);
  ctx.restore();
}

// src/map/worldOutline.ts
var cache2 = null;
var loading2 = null;
function buildRings2(rings, path, out) {
  for (const ring of rings || []) {
    if (!Array.isArray(ring) || ring.length < 6) continue;
    const conv = [];
    for (let i = 0; i < ring.length; i += 2) {
      const [lng, lat] = wgs84ToGcj02(ring[i], ring[i + 1]);
      conv.push(lng, lat);
      const x = lngToWorldX(lng, 0);
      const y = latToWorldY(lat, 0);
      if (i === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    }
    path.closePath();
    if (out) out.push(conv);
  }
}
var a1Cache = null;
var a1Loading = null;
async function loadWorldAdmin1(app) {
  if (a1Cache) return a1Cache;
  if (a1Loading) return a1Loading;
  a1Loading = (async () => {
    var _a;
    try {
      const path = `${app.vault.configDir}/plugins/fangyu/data/world-admin1.json`;
      const data = JSON.parse(await app.vault.adapter.read(path));
      const byKey = /* @__PURE__ */ new Map();
      for (const a of data.admin1 || []) {
        const p = new Path2D();
        const rings = [];
        buildRings2(a.rings, p, rings);
        byKey.set(`${a.c}/${a.n}`, {
          name: a.n,
          country: a.c,
          box: (_a = a.b) != null ? _a : [-180, -90, 180, 90],
          path: p,
          rings
        });
      }
      a1Cache = { byKey };
      return a1Cache;
    } catch (e) {
      console.error("[fangyu] \u4E16\u754C\u4E00\u7EA7\u884C\u653F\u533A\u52A0\u8F7D\u5931\u8D25", e);
      return null;
    } finally {
      a1Loading = null;
    }
  })();
  return a1Loading;
}
async function loadWorldOutline(app) {
  if (cache2) return cache2;
  if (loading2) return loading2;
  loading2 = (async () => {
    var _a;
    try {
      const path = `${app.vault.configDir}/plugins/fangyu/data/world-outline.json`;
      const data = JSON.parse(await app.vault.adapter.read(path));
      const land = new Path2D();
      const landRings = [];
      buildRings2(data.land || [], land, landRings);
      const countries = [];
      for (const c of data.countries || []) {
        const p = new Path2D();
        const rings = [];
        buildRings2(c.rings, p, rings);
        countries.push({
          name: c.n,
          box: (_a = c.b) != null ? _a : [-180, -90, 180, 90],
          path: p,
          rings
        });
      }
      const byName = /* @__PURE__ */ new Map();
      for (const c of countries) byName.set(c.name, c);
      cache2 = { land, landRings, countries, byName };
      return cache2;
    } catch (e) {
      console.error("[fangyu] \u4E16\u754C\u8FB9\u754C\u52A0\u8F7D\u5931\u8D25", e);
      return null;
    } finally {
      loading2 = null;
    }
  })();
  return loading2;
}

// src/map/remoteOutline.ts
var import_obsidian4 = require("obsidian");
var DATAV = "https://geo.datav.aliyun.com/areas_v3/bound";
var CACHE = "world-cache/admin2-cn.json";
function flatRings3(geom) {
  const out = [];
  const push = (ring) => {
    if (!Array.isArray(ring) || ring.length < 4) return;
    const flat = [];
    for (const pt of ring) {
      flat.push(Math.round(pt[0] * 1e3) / 1e3, Math.round(pt[1] * 1e3) / 1e3);
    }
    if (flat.length >= 8) out.push(flat);
  };
  if (!geom) return out;
  if (geom.type === "Polygon") geom.coordinates.forEach(push);
  else if (geom.type === "MultiPolygon") geom.coordinates.forEach((poly) => poly.forEach(push));
  return out;
}
function flatRings(geom) {
  const out = [];
  const push = (ring) => {
    if (!Array.isArray(ring) || ring.length < 4) return;
    const flat = [];
    for (const pt of ring) {
      flat.push(Math.round(pt[0] * 100) / 100, Math.round(pt[1] * 100) / 100);
    }
    if (flat.length >= 8) out.push(flat);
  };
  if (!geom) return out;
  if (geom.type === "Polygon") geom.coordinates.forEach(push);
  else if (geom.type === "MultiPolygon") geom.coordinates.forEach((poly) => poly.forEach(push));
  return out;
}
function addRings(path, rings) {
  for (const ring of rings) {
    if (ring.length < 8) continue;
    for (let i = 0; i < ring.length; i += 2) {
      const [lng, lat] = wgs84ToGcj02(ring[i], ring[i + 1]);
      const x = lngToWorldX(lng, 0);
      const y = latToWorldY(lat, 0);
      if (i === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    }
    path.closePath();
  }
}
async function fetchJson(url) {
  var _a;
  const res = await (0, import_obsidian4.requestUrl)({ url });
  return (_a = res.json) != null ? _a : JSON.parse(res.text);
}
function cachePath(app) {
  return `${app.vault.configDir}/plugins/fangyu/data/${CACHE}`;
}
function toGcjRings(rings) {
  return rings.map((ring) => {
    const out = [];
    for (let i = 0; i < ring.length; i += 2) {
      const [lng, lat] = wgs84ToGcj02(ring[i], ring[i + 1]);
      out.push(lng, lat);
    }
    return out;
  });
}
async function readAdmin2Cache(app) {
  try {
    const p = cachePath(app);
    if (!await app.vault.adapter.exists(p)) return null;
    const data = JSON.parse(await app.vault.adapter.read(p));
    const rings = data.rings || [];
    const path = new Path2D();
    addRings(path, rings);
    return { path, rings: toGcjRings(rings) };
  } catch (e) {
    return null;
  }
}
async function fetchChinaAdmin2(app, onProgress) {
  try {
    const top = await fetchJson(`${DATAV}/100000_full.json`);
    const provinces = (top.features || []).filter((f) => {
      var _a;
      return (_a = f.properties) == null ? void 0 : _a.adcode;
    });
    const all = [];
    let done = 0;
    for (const p of provinces) {
      const code = p.properties.adcode;
      try {
        const d = await fetchJson(`${DATAV}/${code}_full.json`);
        for (const f of d.features || []) all.push(...flatRings(f.geometry));
      } catch (e) {
      }
      onProgress == null ? void 0 : onProgress(++done, provinces.length);
    }
    if (!all.length) return null;
    const dir = `${app.vault.configDir}/plugins/fangyu/data/world-cache`;
    if (!await app.vault.adapter.exists(dir)) await app.vault.adapter.mkdir(dir);
    await app.vault.adapter.write(cachePath(app), JSON.stringify({ rings: all }));
    const path = new Path2D();
    addRings(path, all);
    return { path, rings: toGcjRings(all) };
  } catch (e) {
    console.error("[fangyu] \u5E02\u7EA7\u8FB9\u754C\u4E0B\u8F7D\u5931\u8D25", e);
    return null;
  }
}
async function fetchChinaAdmin3(app, onProgress) {
  var _a, _b, _c, _d, _e;
  try {
    const top = await fetchJson(`${DATAV}/100000_full.json`);
    const provinces = (top.features || []).filter((f) => {
      var _a2;
      return (_a2 = f.properties) == null ? void 0 : _a2.adcode;
    });
    const provData = [];
    const failures = [];
    let total = 1;
    const cityLists = {};
    for (const p of provinces) {
      const code = p.properties.adcode;
      try {
        cityLists[code] = await fetchJson(`${DATAV}/${code}_full.json`);
      } catch (e) {
        failures.push(`\u7701 ${code}`);
      }
      total++;
    }
    for (const p of provinces) {
      const list = cityLists[p.properties.adcode];
      for (const f of (list == null ? void 0 : list.features) || []) {
        const c = (_a = f.properties) == null ? void 0 : _a.adcode;
        if (c) total++;
      }
    }
    let done = 0;
    for (const p of provinces) {
      const pname = ((_b = p.properties) == null ? void 0 : _b.name) || String((_c = p.properties) == null ? void 0 : _c.adcode);
      const code = p.properties.adcode;
      const list = cityLists[code];
      if (!list) continue;
      const rings = [];
      for (const f of list.features || []) {
        const cadcode = (_d = f.properties) == null ? void 0 : _d.adcode;
        if (!cadcode) continue;
        try {
          const d = await fetchJson(`${DATAV}/${cadcode}_full.json`);
          for (const g of d.features || []) rings.push(...flatRings3(g.geometry));
        } catch (e) {
          failures.push(`${pname}/${((_e = f.properties) == null ? void 0 : _e.name) || cadcode}`);
        }
        onProgress == null ? void 0 : onProgress(++done, total);
      }
      if (!rings.length) continue;
      let minX = 999, maxX = -999, minY = 999, maxY = -999;
      for (const r of rings) {
        for (let i = 0; i < r.length; i += 2) {
          minX = Math.min(minX, r[i]);
          maxX = Math.max(maxX, r[i]);
          minY = Math.min(minY, r[i + 1]);
          maxY = Math.max(maxY, r[i + 1]);
        }
      }
      const box = [minX, minY, maxX, maxY];
      provData.push({ n: pname, b: box, rings });
    }
    if (!provData.length) return null;
    if (failures.length) console.warn("[fangyu] \u53BF\u7EA7\u8FB9\u754C\u4E0B\u8F7D\u5931\u8D25\u7684\u5355\u5143\uFF1A", failures.slice(0, 10));
    const dir = `${app.vault.configDir}/plugins/fangyu/data/world-cache`;
    if (!await app.vault.adapter.exists(dir)) await app.vault.adapter.mkdir(dir);
    await app.vault.adapter.write(
      cachePath3(app),
      JSON.stringify({ format: "fangyu-admin3-cache/1", provinces: provData })
    );
    const result = [];
    for (const pr of provData) {
      const path = new Path2D();
      addRings(path, pr.rings);
      result.push({ name: pr.n, box: pr.b, path });
    }
    return result;
  } catch (e) {
    console.error("[fangyu] \u53BF\u7EA7\u8FB9\u754C\u4E0B\u8F7D\u5931\u8D25", e);
    return null;
  }
}
function cachePath3(app) {
  return `${app.vault.configDir}/plugins/fangyu/data/world-cache/admin3-cn.json`;
}
async function readAdmin3Cache(app) {
  try {
    const p = cachePath3(app);
    if (!await app.vault.adapter.exists(p)) return null;
    const data = JSON.parse(await app.vault.adapter.read(p));
    const out = [];
    for (const pr of data.provinces || []) {
      const path = new Path2D();
      addRings(path, pr.rings);
      out.push({ name: pr.n, box: pr.b, path });
    }
    return out.length ? out : null;
  } catch (e) {
    return null;
  }
}

// src/map/icons.ts
var ICON_VIEWBOX = 256;
var ICON_PATHS = {
  "school": "M176,207.24a119,119,0,0,0,16-7.73V240a8,8,0,0,1-16,0Zm11.76-88.43-56-29.87a8,8,0,0,0-7.52,14.12L171,128l17-9.06Zm64-29.87-120-64a8,8,0,0,0-7.52,0l-120,64a8,8,0,0,0,0,14.12L32,117.87v48.42a15.91,15.91,0,0,0,4.06,10.65C49.16,191.53,78.51,216,128,216a130,130,0,0,0,48-8.76V130.67L171,128l-43,22.93L43.83,106l0,0L25,96,128,41.07,231,96l-18.78,10-.06,0L188,118.94a8,8,0,0,1,4,6.93v73.64a115.63,115.63,0,0,0,27.94-22.57A15.91,15.91,0,0,0,224,166.29V117.87l27.76-14.81a8,8,0,0,0,0-14.12Z",
  "landmark": "M248,208a8,8,0,0,1-8,8H16a8,8,0,0,1,0-16H240A8,8,0,0,1,248,208ZM16.3,98.18a8,8,0,0,1,3.51-9l104-64a8,8,0,0,1,8.38,0l104,64A8,8,0,0,1,232,104H208v64h16a8,8,0,0,1,0,16H32a8,8,0,0,1,0-16H48V104H24A8,8,0,0,1,16.3,98.18ZM144,160a8,8,0,0,0,16,0V112a8,8,0,0,0-16,0Zm-48,0a8,8,0,0,0,16,0V112a8,8,0,0,0-16,0Z",
  "buildings": "M239.73,208H224V96a16,16,0,0,0-16-16H164a4,4,0,0,0-4,4V208H144V32.41a16.43,16.43,0,0,0-6.16-13,16,16,0,0,0-18.72-.69L39.12,72A16,16,0,0,0,32,85.34V208H16.27A8.18,8.18,0,0,0,8,215.47,8,8,0,0,0,16,224H240a8,8,0,0,0,8-8.53A8.18,8.18,0,0,0,239.73,208ZM76,184a8,8,0,0,1-8.53,8A8.18,8.18,0,0,1,60,183.72V168.27A8.19,8.19,0,0,1,67.47,160,8,8,0,0,1,76,168Zm0-56a8,8,0,0,1-8.53,8A8.19,8.19,0,0,1,60,127.72V112.27A8.19,8.19,0,0,1,67.47,104,8,8,0,0,1,76,112Zm40,56a8,8,0,0,1-8.53,8,8.18,8.18,0,0,1-7.47-8.26V168.27a8.19,8.19,0,0,1,7.47-8.26,8,8,0,0,1,8.53,8Zm0-56a8,8,0,0,1-8.53,8,8.19,8.19,0,0,1-7.47-8.26V112.27a8.19,8.19,0,0,1,7.47-8.26,8,8,0,0,1,8.53,8Z",
  "food": "M216,40V224a8,8,0,0,1-16,0V176H152a8,8,0,0,1-8-8,268.75,268.75,0,0,1,7.22-56.88c9.78-40.49,28.32-67.63,53.63-78.47A8,8,0,0,1,216,40Zm-96.11-1.31a8,8,0,1,0-15.78,2.63L111.89,88H88V40a8,8,0,0,0-16,0V88H48.11l7.78-46.68a8,8,0,1,0-15.78-2.63l-8,48A8.17,8.17,0,0,0,32,88a48.07,48.07,0,0,0,40,47.32V224a8,8,0,0,0,16,0V135.32A48.07,48.07,0,0,0,128,88a8.17,8.17,0,0,0-.11-1.31Z",
  "footprints": "M216.06,192v12A36,36,0,0,1,144,204V192a8,8,0,0,1,8-8h56A8,8,0,0,1,216.06,192ZM104,160h-56a8,8,0,0,0-8,8v12A36,36,0,0,0,112,180V168A8,8,0,0,0,104,160ZM76,16C64.36,16,53.07,26.31,44.2,45c-13.93,29.38-18.56,73,.29,96a8,8,0,0,0,6.2,2.93h50.55a8,8,0,0,0,6.2-2.93c18.85-23,14.22-66.65.29-96C98.85,26.31,87.57,16,76,16Zm78.8,152h50.55a8,8,0,0,0,6.2-2.93c18.85-23,14.22-66.65.29-96C202.93,50.31,191.64,40,180,40s-22.89,10.31-31.77,29c-13.93,29.38-18.56,73,.29,96A8,8,0,0,0,154.76,168Z",
  "sword": "M216,32H152a8,8,0,0,0-6.34,3.12l-64,83.21L72,108.69a16,16,0,0,0-22.64,0l-8.69,8.7a16,16,0,0,0,0,22.63l22,22-32,32a16,16,0,0,0,0,22.63l8.69,8.68a16,16,0,0,0,22.62,0l32-32,22,22a16,16,0,0,0,22.64,0l8.69-8.7a16,16,0,0,0,0-22.63l-9.64-9.64,83.21-64A8,8,0,0,0,224,104V40A8,8,0,0,0,216,32Zm-8,68.06-81.74,62.88L115.32,152l50.34-50.34a8,8,0,0,0-11.32-11.31L104,140.68,93.07,129.74,155.94,48H208Z",
  "mountains": "M254.88,195.92l-54.56-92.08A15.87,15.87,0,0,0,186.55,96h0a15.85,15.85,0,0,0-13.76,7.84l-15.64,26.39a4,4,0,0,0,0,4.07l26.8,45.47a8.13,8.13,0,0,1-1.89,10.55,8,8,0,0,1-11.8-2.26L101.79,71.88a16,16,0,0,0-27.58,0L1.11,195.94a8,8,0,0,0,1,9.52A8.23,8.23,0,0,0,8.23,208H247.77a8.29,8.29,0,0,0,6.09-2.55A8,8,0,0,0,254.88,195.92ZM64.43,120,88,80l23.57,40ZM140,52a24,24,0,1,1,24,24A24,24,0,0,1,140,52Z",
  "flag": "M232,56V176a8,8,0,0,1-2.76,6c-15.28,13.23-29.89,18-43.82,18-18.91,0-36.57-8.74-53-16.85C105.87,170,82.79,158.61,56,179.77V224a8,8,0,0,1-16,0V56a8,8,0,0,1,2.77-6h0c36-31.18,68.31-15.21,96.79-1.12C167,62.46,190.79,74.2,218.76,50A8,8,0,0,1,232,56Z"
};
var cache3 = /* @__PURE__ */ new Map();
function iconPath(name) {
  const d = ICON_PATHS[name];
  if (!d) return null;
  let p = cache3.get(name);
  if (!p) {
    try {
      p = new Path2D(d);
    } catch (e) {
      return null;
    }
    cache3.set(name, p);
  }
  return p;
}
var RULES = [
  [/院校|大学|学校|school|study/i, "school"],
  [/文化|古迹|遗址|博物|庙|寺|塔|陵|馆/i, "landmark"],
  [/官方|政务|政府|机关|机关/i, "buildings"],
  [/餐|食|吃|美食|馆子/i, "food"],
  [/足|旅|行程|走过|路线/i, "footprints"],
  [/事件|战|战役|兵|冲突/i, "sword"],
  [/都|京城|宫|邑|府|要塞|关隘/i, "buildings"],
  [/人文|典故|传说|故事|人物/i, "flag"],
  [/自然|山|风景|景区|湖|河|川/i, "mountains"],
  [/标记|旗|节点|据点/i, "flag"]
];
function iconForLayer(layer) {
  for (const [re, name] of RULES) if (re.test(layer)) return name;
  return "";
}

// src/util/color.ts
function parse(color) {
  const c = color.trim();
  if (c.startsWith("#")) {
    const h = c.slice(1);
    if (h.length === 3) {
      const r = parseInt(h[0] + h[0], 16);
      const g = parseInt(h[1] + h[1], 16);
      const b = parseInt(h[2] + h[2], 16);
      return [r, g, b].some(Number.isNaN) ? null : [r, g, b];
    }
    if (h.length >= 6) {
      const r = parseInt(h.slice(0, 2), 16);
      const g = parseInt(h.slice(2, 4), 16);
      const b = parseInt(h.slice(4, 6), 16);
      return [r, g, b].some(Number.isNaN) ? null : [r, g, b];
    }
    return null;
  }
  const m = c.match(/^rgba?\(([^)]+)\)$/i);
  if (m) {
    const parts = m[1].split(",").map((x) => parseFloat(x));
    if (parts.length >= 3 && parts.slice(0, 3).every((v) => isFinite(v))) {
      return [parts[0], parts[1], parts[2]];
    }
  }
  return null;
}
function withAlpha(color, a) {
  const rgb = parse(color);
  if (!rgb) return color;
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;
}
function desaturate(color, sat) {
  if (sat >= 0.995) return color;
  const rgb = parse(color);
  if (!rgb) return color;
  const [r, g, b] = rgb;
  const l = 0.299 * r + 0.587 * g + 0.114 * b;
  const s = Math.max(0, sat);
  const m = (v) => Math.round(l + (v - l) * s);
  return `rgb(${m(r)},${m(g)},${m(b)})`;
}

// src/map/marker.ts
function drawMarker(ctx, m) {
  const base = clamp(4.4 + 2.2 * m.weight, 4.4, 12);
  const r = (m.selected || m.dragging ? base + 3 : base) * m.scale;
  const cy = m.y + m.lift;
  if (m.aura > 0.01 && m.auraAlpha > 4e-3 && m.auraEnabled !== false) {
    ctx.save();
    ctx.globalAlpha = m.alpha * m.auraAlpha;
    ctx.beginPath();
    ctx.arc(m.x, cy, Math.max(1, r * m.aura), 0, Math.PI * 2);
    ctx.strokeStyle = m.color;
    ctx.lineWidth = Math.max(0.9, r * 0.2);
    ctx.stroke();
    ctx.restore();
  }
  ctx.save();
  ctx.globalAlpha = m.alpha;
  const icon = r >= 7 && m.icon ? m.icon : null;
  if (icon) {
    const discR = r * 1.42;
    ctx.save();
    ctx.shadowColor = "rgba(60,52,40,0.16)";
    ctx.shadowBlur = 3;
    ctx.shadowOffsetY = 0.8;
    ctx.beginPath();
    ctx.arc(m.x, cy, discR, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255,255,255,0.97)";
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    ctx.arc(m.x, cy, discR, 0, Math.PI * 2);
    ctx.lineWidth = 1;
    ctx.strokeStyle = m.dragging ? "#185FA5" : withAlpha(m.color, 0.45);
    ctx.stroke();
    const size = discR * 1.2;
    const k = size / ICON_VIEWBOX;
    const half = ICON_VIEWBOX / 2;
    ctx.save();
    ctx.translate(m.x, cy);
    ctx.scale(k, k);
    ctx.translate(-half, -half);
    ctx.fillStyle = m.dragging ? "#185FA5" : m.color;
    ctx.fill(icon);
    ctx.restore();
  } else {
    ctx.beginPath();
    ctx.arc(m.x, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = m.color;
    ctx.fill();
    ctx.lineWidth = m.dragging ? 2.5 : 2;
    ctx.strokeStyle = m.dragging ? "#185FA5" : "#ffffff";
    ctx.stroke();
  }
  if (m.selected || m.dragging) {
    ctx.beginPath();
    ctx.arc(m.x, cy, r + 7, 0, Math.PI * 2);
    ctx.strokeStyle = withAlpha(m.color, 0.5);
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  ctx.restore();
  return true;
}

// src/anim/ease.ts
var C1 = 1.70158;
var C3 = C1 + 1;
var TABLE = {
  linear: (u) => u,
  inOut: (u) => u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2,
  outCubic: (u) => 1 - Math.pow(1 - u, 3),
  inCubic: (u) => u * u * u,
  outQuad: (u) => 1 - (1 - u) * (1 - u),
  inQuad: (u) => u * u,
  outBack: (u) => 1 + C3 * Math.pow(u - 1, 3) + C1 * Math.pow(u - 1, 2),
  inBack: (u) => C3 * u * u * u - C1 * u * u
};
var ALIAS = {
  linear: "linear",
  none: "linear",
  inout: "inOut",
  ease: "inOut",
  outcubic: "outCubic",
  incubic: "inCubic",
  outquad: "outQuad",
  inquad: "inQuad",
  outback: "outBack",
  inback: "inBack"
};
function easeOf(name) {
  var _a;
  if (!name) return TABLE.inOut;
  const k = String(name).trim().toLowerCase().replace(/[-_\s]/g, "");
  const canon = (_a = ALIAS[k]) != null ? _a : Object.prototype.hasOwnProperty.call(TABLE, k) ? k : null;
  return canon ? TABLE[canon] : TABLE.inOut;
}
function ease(name, u) {
  var _a;
  const f = name ? (_a = TABLE[name]) != null ? _a : TABLE.inOut : TABLE.inOut;
  return f(u < 0 ? 0 : u > 1 ? 1 : u);
}

// src/map/camera.ts
function sampleCamera(keys, year, limits) {
  if (!keys.length) return null;
  const first = keys[0];
  const last = keys[keys.length - 1];
  if (year < first.t - 0.5 || year > last.t + 0.5) return null;
  const z = (v) => clamp(v, limits.minZoom, limits.maxZoom);
  if (year <= first.t || keys.length === 1) return { lng: first.lng, lat: first.lat, zoom: z(first.zoom) };
  if (year >= last.t) return { lng: last.lng, lat: last.lat, zoom: z(last.zoom) };
  for (let i = 1; i < keys.length; i++) {
    if (year <= keys[i].t) {
      const a = keys[i - 1];
      const b = keys[i];
      const span = b.t - a.t;
      const u = span > 0 ? clamp((year - a.t) / span, 0, 1) : 1;
      const e = easeOf(b.ease)(u);
      return {
        lng: a.lng + (b.lng - a.lng) * e,
        lat: a.lat + (b.lat - a.lat) * e,
        zoom: z(a.zoom + (b.zoom - a.zoom) * e)
      };
    }
  }
  return null;
}

// src/map/overlay.ts
var SERIF = '"Songti SC","SimSun","Noto Serif CJK SC",serif';
function drawGraticule(ctx, f, step = 10) {
  ctx.save();
  ctx.strokeStyle = "rgba(118,114,102,0.12)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let lng = -180; lng <= 180; lng += step) {
    const x = f.project(lng, 0).x;
    if (x < -2 || x > f.w + 2) continue;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, f.h);
  }
  for (let lat = -80; lat <= 80; lat += step) {
    const y = f.project(0, lat).y;
    if (y < -2 || y > f.h + 2) continue;
    ctx.moveTo(0, y);
    ctx.lineTo(f.w, y);
  }
  ctx.stroke();
  ctx.restore();
}
function drawProvinceLabels(ctx, f, provinces, opts = {}) {
  var _a, _b, _c;
  if (!provinces.length) return;
  const pxPerDeg = 256 * Math.pow(2, f.zoom) / 360;
  const dim = (_a = opts.dim) != null ? _a : 1;
  ctx.save();
  ctx.font = `12px ${SERIF}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = `rgba(122,114,98,${0.8 * dim})`;
  const placed = [];
  for (const m of (_b = opts.markers) != null ? _b : []) {
    const sp = f.project(m.gLng, m.gLat);
    if (sp.visible === false) continue;
    const rr = clamp(4.4 + 2.2 * ((_c = m.weight) != null ? _c : 1), 4.4, 12) * 1.9;
    placed.push([sp.x - rr, sp.y - rr, rr * 2, rr * 2]);
  }
  const sorted = provinces.filter((p) => !p.skipLabel && p.short !== "\u9999\u6E2F" && p.short !== "\u6FB3\u95E8").sort((a, b) => b.weight - a.weight);
  for (const p of sorted) {
    if (Math.sqrt(p.weight) * pxPerDeg < 18) continue;
    const s = f.project(p.anchor.lng, p.anchor.lat);
    if (s.visible === false) continue;
    if (s.x < 24 || s.x > f.w - 24 || s.y < 20 || s.y > f.h - 20) continue;
    const bw = ctx.measureText(p.short).width + 8;
    const bh = 17;
    const box = [s.x - bw / 2, s.y - bh / 2, bw, bh];
    const clash = placed.some(
      (r) => !(box[0] > r[0] + r[2] || box[0] + box[2] < r[0] || box[1] > r[1] + r[3] || box[1] + box[3] < r[1])
    );
    if (clash) continue;
    placed.push(box);
    ctx.fillText(p.short, s.x, s.y);
  }
  ctx.restore();
}
function drawScaleBar(ctx, f, centerLat, alignRight = false) {
  const pxPerDeg = 256 * Math.pow(2, f.zoom) / 360;
  const kmPerDeg = 111.32 * Math.cos(centerLat * Math.PI / 180);
  const kmPerPx = kmPerDeg / pxPerDeg;
  if (!isFinite(kmPerPx) || kmPerPx <= 0) return;
  const target = 110 * kmPerPx;
  const pow = Math.pow(10, Math.floor(Math.log10(target)));
  const n = target / pow;
  const nice = n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10;
  const km = nice * pow;
  const px = km / kmPerPx;
  if (px < 20 || px > f.w * 0.5) return;
  const x0 = alignRight ? f.w - 24 - px : 24;
  const y0 = f.h - 28;
  ctx.save();
  ctx.strokeStyle = "rgba(90,86,76,0.65)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x0 + px, y0);
  ctx.moveTo(x0, y0 - 3.5);
  ctx.lineTo(x0, y0 + 3.5);
  ctx.moveTo(x0 + px, y0 - 3.5);
  ctx.lineTo(x0 + px, y0 + 3.5);
  ctx.stroke();
  ctx.font = `10px ${SERIF}`;
  ctx.fillStyle = "rgba(90,86,76,0.75)";
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  ctx.fillText(`${km.toLocaleString()} \u516C\u91CC`, x0 + px / 2, y0 - 5);
  ctx.restore();
}

// src/anim/timeMap.ts
var DEFAULT_RATE = 6;
var TimeMap = class {
  constructor(min, max, spec) {
    /** 总时长（秒） */
    this.duration = 0;
    this.nodes = [];
    this.holds = [];
    var _a, _b;
    this.min = min;
    this.max = max > min ? max : min + 1;
    this.spec = {
      rate: (spec == null ? void 0 : spec.rate) && spec.rate > 0 ? spec.rate : DEFAULT_RATE,
      segments: (_a = spec == null ? void 0 : spec.segments) != null ? _a : [],
      holds: (_b = spec == null ? void 0 : spec.holds) != null ? _b : []
    };
    this.holds = this.spec.holds.filter((h) => h.seconds > 0).sort((a, b) => a.year - b.year);
    this.build();
  }
  rateAt(year) {
    var _a;
    let r = this.spec.rate;
    for (const s of (_a = this.spec.segments) != null ? _a : []) {
      if (year >= s.from && year < s.to && s.rate > 0) r = s.rate;
    }
    return r;
  }
  holdAt(year) {
    for (const h of this.holds) if (Math.abs(h.year - year) < 1e-9) return h.seconds;
    return 0;
  }
  build() {
    var _a;
    const lo = this.min;
    const hi = this.max;
    const bps = /* @__PURE__ */ new Set([lo, hi]);
    for (const s of (_a = this.spec.segments) != null ? _a : []) {
      if (s.from > lo && s.from < hi) bps.add(s.from);
      if (s.to > lo && s.to < hi) bps.add(s.to);
    }
    for (const h of this.holds) if (h.year > lo && h.year < hi) bps.add(h.year);
    const years = Array.from(bps).sort((a, b) => a - b);
    const nodes = [{ p: 0, w: years[0] }];
    let play = 0;
    for (let i = 1; i < years.length; i++) {
      const a = years[i - 1];
      const b = years[i];
      play += (b - a) / this.rateAt((a + b) / 2);
      nodes.push({ p: play, w: b });
      const hd = this.holdAt(b);
      if (hd > 0) {
        play += hd;
        nodes.push({ p: play, w: b });
      }
    }
    this.nodes = nodes;
    this.duration = play;
  }
  /** 播放秒 → 世界年 */
  worldAt(play) {
    var _a;
    const n = this.nodes;
    if (n.length === 0) return this.min;
    if (play <= 0) return n[0].w;
    if (play >= this.duration) return n[n.length - 1].w;
    let lo = 0;
    let hi = n.length - 1;
    while (lo < hi) {
      const mid = lo + hi >> 1;
      if (n[mid].p < play) lo = mid + 1;
      else hi = mid;
    }
    const i = lo;
    const a = (_a = n[i - 1]) != null ? _a : n[0];
    const b = n[i];
    const span = b.p - a.p;
    if (span <= 1e-9) return b.w;
    const u = (play - a.p) / span;
    return a.w + (b.w - a.w) * u;
  }
  /** 世界年 → 播放秒（落在停顿上时取停顿起点） */
  playAt(year) {
    var _a;
    const n = this.nodes;
    if (n.length === 0) return 0;
    if (year <= n[0].w) return 0;
    if (year >= n[n.length - 1].w) return this.duration;
    let lo = 0;
    let hi = n.length - 1;
    while (lo < hi) {
      const mid = lo + hi >> 1;
      if (n[mid].w < year) lo = mid + 1;
      else hi = mid;
    }
    const i = lo;
    const b = n[i];
    if (Math.abs(b.w - year) < 1e-9) return b.p;
    const a = (_a = n[i - 1]) != null ? _a : n[0];
    const span = b.w - a.w;
    if (span <= 1e-9) return b.p;
    return a.p + (b.p - a.p) * ((year - a.w) / span);
  }
  /** 把「毫秒时长」换算成世界年跨度：按该年所在分段的速率换算。
   *  这样作者写 420ms，实际占用 420ms × 当地速率 的年跨度，
   *  屏幕观感一致，且导出时是确定值。 */
  yearsForMs(ms, atYear) {
    return Math.max(0, ms) / 1e3 * this.rateAt(atYear);
  }
  /** 调试/自检用 */
  get nodeCount() {
    return this.nodes.length;
  }
};

// src/anim/frames.ts
function planFrames(seconds, fps, maxFrames = 3600) {
  const safeFps = Math.max(1, Math.min(120, Math.round(fps) || 24));
  const span = Math.max(0, seconds);
  let count = Math.max(1, Math.round(span * safeFps) + 1);
  let step = 1 / safeFps;
  let capped = false;
  if (count > maxFrames) {
    count = Math.max(2, Math.floor(maxFrames));
    step = span / (count - 1);
    capped = true;
  }
  const offsets = new Array(count);
  for (let i = 0; i < count; i++) offsets[i] = Math.min(span, i * step);
  return { fps: safeFps, count, step, offsets, capped };
}

// src/export/png.ts
async function canvasPngBytes(canvas) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (blob) return new Uint8Array(await blob.arrayBuffer());
  return dataUrlPngBytes(canvas.toDataURL("image/png"));
}
function dataUrlPngBytes(url) {
  var _a;
  const b64 = (_a = url.split(",")[1]) != null ? _a : "";
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function hashBytes(bytes) {
  let h = 2166136261;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

// src/export/plate.ts
function plateLayout(opts) {
  const portrait = opts.portrait;
  const W = portrait ? 1600 : 2263;
  const H = portrait ? 2263 : 1600;
  const M = 96;
  const headH = 150;
  const footH = opts.legend ? 200 : 100;
  const mapX = M;
  const mapY = M + headH;
  const mapW = W - M * 2;
  const mapH = H - mapY - M - footH;
  return { portrait, W, H, M, headH, footH, mapX, mapY, mapW, mapH };
}
var PLATE_SERIF = '"Songti SC","SimSun","Noto Serif CJK SC",serif';
function safeFileName(s) {
  return s.replace(/[\\/:*?"<>|]/g, "_");
}
function plateFileName(title, year) {
  return `\u65B9\u8206\u56FE\u7248-${safeFileName(title)}${year == null ? "" : "-" + year + "\u5E74"}.png`;
}
function stampNow() {
  return (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

// src/anim/player.ts
var Player = class {
  constructor(map, year) {
    this.playing = false;
    /** 倍速：0.25 / 0.5 / 1 / 2 / 4 / 8 */
    this.speed = 1;
    this.loop = false;
    /** 入点/出点（世界年），null = 不限 */
    this.inPoint = null;
    this.outPoint = null;
    /** 降低动效：所有时长归零，只做状态切换 */
    this.reduced = false;
    /** 性能降级：连续低帧率时关光环、关错峰 */
    this.degraded = false;
    this.raf = 0;
    this.anchorPlay = 0;
    this.anchorMs = 0;
    this.lastMs = 0;
    this.lowFrames = 0;
    this.lowSince = 0;
    this.tick = () => {
      if (!this.playing) return;
      if (document.hidden) {
        this.pause();
        return;
      }
      const now = performance.now();
      const dt = now - this.lastMs;
      this.lastMs = now;
      if (dt > 25) {
        if (this.lowSince === 0) this.lowSince = now;
        this.lowFrames++;
        if (!this.degraded && now - this.lowSince > 3e3) this.degraded = true;
      } else if (dt < 20) {
        this.lowSince = 0;
        this.lowFrames = 0;
      }
      const y = this.currentYear();
      const hi = this.hi();
      if (y >= hi - 1e-9) {
        if (this.loop) {
          this.year = this.lo();
          this.reanchor();
          this.emit();
          this.raf = requestAnimationFrame(this.tick);
          return;
        }
        this.year = hi;
        this.playing = false;
        this.raf = 0;
        this.emit();
        return;
      }
      this.year = y;
      this.emit();
      this.raf = requestAnimationFrame(this.tick);
    };
    this.map = map;
    this.year = year != null ? year : map.min;
    this.detectReduced();
  }
  detectReduced() {
    var _a;
    try {
      const m = (_a = window.matchMedia) == null ? void 0 : _a.call(window, "(prefers-reduced-motion: reduce)");
      this.reduced = !!(m == null ? void 0 : m.matches);
    } catch (e) {
      this.reduced = false;
    }
  }
  setMap(map) {
    const wasPlaying = this.playing;
    this.pause();
    this.map = map;
    this.year = this.clampYear(this.year);
    this.reanchor();
    if (wasPlaying) this.play();
    this.emit();
  }
  lo() {
    var _a;
    return (_a = this.inPoint) != null ? _a : this.map.min;
  }
  hi() {
    var _a;
    return (_a = this.outPoint) != null ? _a : this.map.max;
  }
  clampYear(y) {
    const lo = this.lo();
    const hi = this.hi();
    return Math.min(hi, Math.max(lo, y));
  }
  reanchor() {
    this.anchorPlay = this.map.playAt(this.year);
    this.anchorMs = performance.now();
    this.lastMs = this.anchorMs;
  }
  seek(year, silent = false) {
    this.year = this.clampYear(year);
    if (this.playing) this.reanchor();
    if (!silent) this.emit();
  }
  /** 步进：delta 为世界年，可小数（0.1 = 约一个月） */
  step(delta) {
    this.pause();
    this.seek(Math.round((this.year + delta) * 100) / 100);
  }
  play() {
    if (this.playing) return;
    if (this.year >= this.hi() - 1e-9) this.year = this.lo();
    this.playing = true;
    this.reanchor();
    this.lowFrames = 0;
    this.lowSince = performance.now();
    this.emit();
    this.raf = requestAnimationFrame(this.tick);
  }
  pause() {
    if (!this.playing) return;
    this.playing = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.emit();
  }
  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }
  setSpeed(s) {
    const was = this.playing;
    if (was) {
      this.year = this.currentYear();
      this.pause();
    }
    this.speed = s;
    if (was) this.play();
    else this.emit();
  }
  /** 按当前锚点算出此刻的世界年 */
  currentYear() {
    if (!this.playing) return this.year;
    const el = (performance.now() - this.anchorMs) / 1e3;
    return this.map.worldAt(this.anchorPlay + el * this.speed);
  }
  emit() {
    var _a;
    (_a = this.onFrame) == null ? void 0 : _a.call(this, {
      year: this.year,
      playing: this.playing,
      progress: this.map.duration > 0 ? this.map.playAt(this.year) / this.map.duration : 0
    });
  }
  /** 视图关闭 / 不可见时调用 */
  dispose() {
    this.pause();
  }
};

// src/anim/track.ts
var PROP_KEYS = [
  "opacity",
  "scale",
  "aura",
  "auraAlpha",
  "lift",
  "saturate",
  "trail"
];
var NEUTRAL = {
  opacity: 1,
  scale: 1,
  aura: 0,
  auraAlpha: 0,
  lift: 0,
  saturate: 1,
  trail: 0
};
function pushCurve(c, t, v, e) {
  if (c.t.length && Math.abs(c.t[c.t.length - 1] - t) < 1e-9) {
    c.v[c.v.length - 1] = v;
    c.ease[c.ease.length - 1] = e;
    return;
  }
  let i = c.t.length;
  while (i > 0 && c.t[i - 1] > t) i--;
  c.t.splice(i, 0, t);
  c.v.splice(i, 0, v);
  c.ease.splice(i, 0, e);
}
function compileTrack(tr) {
  var _a;
  const keys = tr.keys.slice().sort((a, b) => a.t - b.t);
  const curves = {};
  for (const p of PROP_KEYS) {
    const c = { t: [], v: [], ease: [], cur: 0 };
    for (const k of keys) {
      const v = k.props[p];
      if (v === void 0 || v === null || Number.isNaN(v)) continue;
      pushCurve(c, k.t, Number(v), (_a = k.ease) != null ? _a : "linear");
    }
    if (c.t.length === 0) {
      c.t.push(-Infinity, Infinity);
      c.v.push(NEUTRAL[p], NEUTRAL[p]);
      c.ease.push("linear", "linear");
    } else if (c.t.length === 1) {
      c.t.push(Infinity);
      c.v.push(c.v[0]);
      c.ease.push("linear");
    }
    curves[p] = c;
  }
  return { id: tr.id, kind: tr.kind, range: tr.range, curves };
}
function sampleCurve(c, t) {
  const n = c.t.length;
  if (n === 0) return 0;
  if (t <= c.t[0]) return c.v[0];
  if (t >= c.t[n - 1]) return c.v[n - 1];
  let i = c.cur;
  if (i >= n - 1) i = n - 2;
  if (i < 0) i = 0;
  while (i < n - 2 && c.t[i + 1] <= t) i++;
  while (i > 0 && c.t[i] > t) i--;
  c.cur = i;
  const t0 = c.t[i];
  const t1 = c.t[i + 1];
  const span = t1 - t0;
  if (!(span > 0) || !isFinite(span)) return c.v[i + 1];
  const u = (t - t0) / span;
  const v0 = c.v[i];
  return v0 + (c.v[i + 1] - v0) * ease(c.ease[i + 1], u);
}
var CLAMP = {
  opacity: [0, 1],
  saturate: [0, 1],
  auraAlpha: [0, 1]
};
function sampleTrack(ct, t, out) {
  const o = out != null ? out : { ...NEUTRAL };
  const tt = Number.isFinite(t) ? t : -Infinity;
  for (const p of PROP_KEYS) {
    let v = sampleCurve(ct.curves[p], tt);
    const c = CLAMP[p];
    if (c) v = v < c[0] ? c[0] : v > c[1] ? c[1] : v;
    o[p] = v;
  }
  return o;
}
var DEF = {
  appear: { dur: 420, fromScale: 0.7, aura: 2.2 },
  vanish: { dur: 520, toScale: 0.85, saturate: 0 },
  pulse: { times: 2, period: 600, aura: 2.6, alpha: 0.6 }
};
function appearKeys(t0, map, o = {}) {
  var _a, _b, _c, _d, _e, _f;
  const delay = map.yearsForMs((_a = o.delay) != null ? _a : 0, t0);
  const t = t0 + delay;
  const dur = map.yearsForMs((_b = o.dur) != null ? _b : DEF.appear.dur, t);
  const from = (_c = o.fromScale) != null ? _c : DEF.appear.fromScale;
  const peak = (_d = o.aura) != null ? _d : DEF.appear.aura;
  const e = (_e = o.ease) != null ? _e : "outBack";
  const lift = (_f = o.lift) != null ? _f : 0;
  if (dur <= 0)
    return [{ t, ease: "linear", props: { opacity: 1, scale: 1, aura: 0, auraAlpha: 0, lift: 0 } }];
  return [
    { t, ease: "linear", props: { opacity: 0, scale: from, aura: 0, auraAlpha: 0.85, saturate: 1, lift } },
    { t: t + dur * 0.45, ease: "outCubic", props: { aura: peak, auraAlpha: 0.5, lift: lift * 0.35 } },
    { t: t + dur, ease: e, props: { opacity: 1, scale: 1, aura: peak * 1.18, auraAlpha: 0, lift: 0 } }
  ];
}
function vanishKeys(t0, map, o = {}) {
  var _a, _b, _c, _d, _e, _f, _g;
  const delay = map.yearsForMs((_a = o.delay) != null ? _a : 0, t0);
  const t = t0 + delay;
  const dur = map.yearsForMs((_b = o.dur) != null ? _b : DEF.vanish.dur, t);
  const to = (_c = o.toScale) != null ? _c : DEF.vanish.toScale;
  const sat = (_d = o.saturate) != null ? _d : DEF.vanish.saturate;
  const endOp = Math.max(0, (_e = o.ghost) != null ? _e : 0);
  const e = (_f = o.ease) != null ? _f : "inOut";
  const lift = (_g = o.lift) != null ? _g : 0;
  if (dur <= 0)
    return [{ t, ease: "linear", props: { opacity: endOp, scale: to, saturate: sat, lift } }];
  return [
    { t, ease: "linear", props: { opacity: 1, scale: 1, saturate: 1, lift: 0 } },
    { t: t + dur, ease: e, props: { opacity: endOp, scale: to, saturate: sat, aura: 0, auraAlpha: 0, lift } }
  ];
}
function pulseKeys(t0, map, o = {}) {
  var _a, _b, _c, _d;
  const times = Math.max(1, Math.round((_a = o.times) != null ? _a : DEF.pulse.times));
  const period = map.yearsForMs((_b = o.period) != null ? _b : DEF.pulse.period, t0);
  const peak = (_c = o.aura) != null ? _c : DEF.pulse.aura;
  const alpha = (_d = o.alpha) != null ? _d : DEF.pulse.alpha;
  if (period <= 0) return [];
  const keys = [];
  for (let i = 0; i < times; i++) {
    const b = t0 - period * 0.5 + i * period;
    keys.push({ t: b, ease: "linear", props: { aura: 0, auraAlpha: alpha } });
    keys.push({ t: b + period * 0.5, ease: "outCubic", props: { aura: peak, auraAlpha: alpha * 0.55 } });
    keys.push({ t: b + period, ease: "linear", props: { aura: peak * 1.15, auraAlpha: 0 } });
  }
  return keys;
}
function presenceTrack(id, map, start, end, o = {}) {
  var _a, _b, _c, _d;
  if (start == null) {
    return compileTrack({
      id,
      kind: "presence",
      range: [map.min, map.max],
      keys: [{ t: map.min, props: { opacity: 1, scale: 1 } }]
    });
  }
  const appearDur = map.yearsForMs((_b = (_a = o.appear) == null ? void 0 : _a.dur) != null ? _b : DEF.appear.dur, start);
  const appearFrom = Math.max(map.min, start - appearDur);
  const keys = [];
  if (appearFrom > map.min) {
    keys.push({
      t: map.min,
      props: { opacity: 0, scale: (_d = (_c = o.appear) == null ? void 0 : _c.fromScale) != null ? _d : DEF.appear.fromScale, aura: 0, auraAlpha: 0 }
    });
  }
  keys.push(...appearKeys(appearFrom, map, o.appear));
  if (end != null) {
    keys.push(...vanishKeys(Math.max(end, start), map, o.vanish));
  }
  const range = [map.min, map.max];
  return compileTrack({ id, kind: "presence", range, keys });
}
function pulseTrack(id, map, year, o = {}) {
  const keys = pulseKeys(year, map, o);
  return compileTrack({ id, kind: "emphasis", range: [map.min, map.max], keys: keys.length ? keys : [{ t: year, props: { aura: 0, auraAlpha: 0 } }] });
}
function blend(out, ...srcs) {
  const o = out;
  o.opacity = 1;
  o.scale = 1;
  o.aura = 0;
  o.auraAlpha = 0;
  o.lift = 0;
  o.saturate = 1;
  o.trail = 0;
  for (const s of srcs) {
    o.opacity *= s.opacity;
    o.scale *= s.scale;
    o.lift += s.lift;
    o.saturate *= s.saturate;
    o.trail = Math.max(o.trail, s.trail);
    if (s.auraAlpha > 0 && s.aura * s.auraAlpha > o.aura * o.auraAlpha) {
      o.aura = s.aura;
      o.auraAlpha = s.auraAlpha;
    }
  }
  return o;
}

// src/geo/year.ts
var EPS = 1e-6;
var MONTH = 1 / 12;
var DAY = 1 / 365.2425;
function isMonthBoundary(y) {
  return Math.abs(y * 12 - Math.round(y * 12)) < 1e-5;
}
function isWhole(y) {
  return Math.abs(y - Math.round(y)) < 1e-6;
}
function parseYearToken(raw, asEnd = false) {
  var _a;
  let s = String(raw != null ? raw : "").trim();
  if (!s) return null;
  s = s.replace(/^约\s*/, "").replace(/^公元\s*/, "").replace(/^c\.?\s*/i, "").replace(/^ca\.?\s*/i, "").replace(/\s*年\s*$/, "").replace(/[．]/g, ".").trim();
  let negative = false;
  if (/^前/.test(s)) {
    negative = true;
    s = s.replace(/^前\s*/, "");
  }
  if (/\s*(BC|BCE)$/i.test(s)) {
    negative = true;
    s = s.replace(/\s*(BC|BCE)$/i, "");
  }
  if (/\s*(AD|CE)$/i.test(s)) {
    s = s.replace(/\s*(AD|CE)$/i, "");
  }
  let m = s.match(/^(-?\d{1,4})-(\d{1,2})(?:-(\d{1,2}))?$/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number((_a = m[3]) != null ? _a : 1);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    let v = y + (mo - 1) * MONTH + (d - 1) * DAY;
    if (asEnd) v += m[3] ? DAY : MONTH;
    return negative ? -Math.abs(v) : v;
  }
  m = s.match(/^(\d{3,4})\.(\d{2})$/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    if (mo >= 1 && mo <= 12) {
      let v = y + (mo - 1) * MONTH;
      if (asEnd) v += MONTH;
      return negative ? -v : v;
    }
  }
  if (/^-?\d+(?:\.\d+)?$/.test(s)) {
    const v = Number(s);
    if (!isFinite(v)) return null;
    return negative ? -Math.abs(v) : v;
  }
  return null;
}
function findSeparator(s) {
  for (const sep of ["..", "~", "\uFF5E", "\u81F3", "\u2014", "\u2013", "\uFF0D"]) {
    const i = s.indexOf(sep);
    if (i > 0) return { left: s.slice(0, i), right: s.slice(i + sep.length) };
  }
  const m = s.match(/^(-?\d{1,4})\s*-\s*(-?\d{1,4})$/);
  if (m) return { left: m[1], right: m[2] };
  return null;
}
function parseYearRange(v, openEndBare = false) {
  if (v == null) return { start: null, end: null };
  if (typeof v === "number" && isFinite(v)) {
    return { start: v, end: openEndBare ? null : v };
  }
  let s = String(v).trim();
  if (!s) return { start: null, end: null };
  if (/(?:至今|迄今|present|now)\s*$/i.test(s)) {
    s = s.replace(/(?:至今|迄今|present|now)\s*$/i, "..");
  }
  const singleDate = s.match(/^-?\d{1,4}-\d{1,2}(?:-\d{1,2})?$/);
  if (singleDate) {
    const one2 = parseYearToken(s, false);
    if (one2 == null) return { start: null, end: null };
    return { start: one2, end: openEndBare ? null : one2 };
  }
  const sep = findSeparator(s);
  if (sep) {
    const a = parseYearToken(sep.left, false);
    if (a == null) return { start: null, end: null };
    if (!sep.right.trim()) return { start: a, end: null };
    const b = parseYearToken(sep.right, true);
    if (b == null) return { start: null, end: null };
    return { start: a, end: b };
  }
  const one = parseYearToken(s, false);
  if (one == null) return { start: null, end: null };
  return { start: one, end: openEndBare ? null : one };
}
function formatYear(y) {
  if (!isFinite(y)) return "?";
  const neg = y < 0;
  const ay = Math.abs(y);
  const whole = Math.floor(ay + EPS);
  const frac = ay - whole;
  if (frac > EPS && frac < 1 - EPS) {
    const monthIndex = Math.round(frac * 12);
    if (monthIndex >= 1 && monthIndex <= 11 && Math.abs(frac - monthIndex * MONTH) < 1e-5) {
      const m = monthIndex + 1;
      return neg ? `\u524D ${whole} \u5E74 ${m} \u6708` : `${whole}-${String(m).padStart(2, "0")}`;
    }
  }
  if (frac < EPS) return neg ? `\u524D ${whole} \u5E74` : String(whole);
  return neg ? `\u524D ${ay.toFixed(1)} \u5E74` : ay.toFixed(1);
}
function formatSpan(start, end) {
  if (start == null) return "";
  if (end == null) return `${formatYear(start)} \u8D77`;
  let e = end;
  if (e > start && isMonthBoundary(e) && !isWhole(e)) e -= MONTH;
  const a = formatYear(start);
  const b = formatYear(e);
  return a === b ? a : `${a}\u2013${b}`;
}

// src/map/mapView.ts
var VIEW_TYPE_FANGYU_MAP = "fangyu-map-view";
var PALETTE = ["#378ADD", "#BA7517", "#1D9E75", "#D4537E", "#7F77DD", "#D85A30", "#0F6E56", "#993C1D"];
var GHOST_ALPHA = 0.16;
var SPEEDS = [0.25, 0.5, 1, 2, 4, 8];
function hashId(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
var FangyuMapView = class extends import_obsidian5.ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.center = { lng: 105, lat: 35 };
    this.zoom = 4.4;
    this.minZoom = 2;
    this.maxZoom = 17;
    this.hidden = /* @__PURE__ */ new Set();
    this.layerColors = /* @__PURE__ */ new Map();
    this.selected = null;
    this.w = 0;
    this.h = 0;
    this.dpr = 1;
    this.raf = 0;
    this.needsDraw = true;
    /** 尺寸巡检：RO 在某些布局变化（收起侧栏）下不报事件，用它兜底 */
    this.sizeWatch = 0;
    this.levelBtns = /* @__PURE__ */ new Map();
    /** 世界边界（洲 / 国 两层用），首次需要时才加载 */
    this.world = null;
    this.worldLoading = false;
    /** 外国一级行政区（聚焦系统的第二级下拉用） */
    this.worldAdmin1 = null;
    /** 市级边界（按需下载，首次约 4MB） */
    this.admin2 = null;
    this.admin2Loading = false;
    /** 县级边界（按需下载，按省分块便于视口裁剪） */
    this.admin3 = null;
    this.admin3Loading = false;
    /** 尺寸为 0 时排一次下一帧重试，避免布局未落定时丢掉这次 resize */
    this.resizePending = false;
    this.dragging = false;
    this.moved = false;
    this.lastPointer = { x: 0, y: 0 };
    this.dragMode = "none";
    this.draggingPlace = null;
    this.dragCoord = null;
    this.pinned = false;
    /** null = 不限年代 */
    this.basemap = "outline";
    /** 导出图版时为 true：跳过画布上的出处文字（图版自己画） */
    this.renderingPlate = false;
    /** 静态图版：只画当年存世的点，不留鬼影 */
    this.stillExport = false;
    /** 逐帧导出时为 true：路线流动相位固定，保证两次导出帧一致 */
    this.exportingFrames = false;
    this.outline = null;
    this.currentWorld = "";
    /** 已加载的底图标识（世界 id + 图片路径）；变了才重新读图 */
    this.loadedWorldKey = "";
    this.worldImage = null;
    this.year = null;
    this.timeMin = 1400;
    this.timeMax = 2026;
    // ---- 动画系统（一期）：统一播放头 ----
    this.player = null;
    this.timeMap = null;
    /** place.id → 存在轨道（缓存，索引重建时清空） */
    this.trackCache = /* @__PURE__ */ new Map();
    /** place.id → 强调轨道（pulse / flash），与存在轨道混合 */
    this.emphasisCache = /* @__PURE__ */ new Map();
    this.propsA = { ...NEUTRAL };
    this.propsB = { ...NEUTRAL };
    this.propsC = { ...NEUTRAL };
    this.lastPlaying = false;
    /** 镜头跟随：拖动时间轴/播放时，按 `镜头:` 采样中心与缩放 */
    this.cameraFollow = true;
    /** 当前正在播放的「有日期路线」；它借用统一播放头，不再单开 rAF */
    this.activeRoute = null;
    /** inPoint/outPoint 是否由路线播放设置，停止时归还 */
    this.routeInOut = false;
    this.didFit = false;
    this.fitRetries = 0;
    this.anim = 0;
    this.animGuard = 0;
    this.lastTileInfo = { z: 0, drawn: 0, missing: 0 };
    this.lastMarkerInfo = { mode: "idle", drawn: 0, clusters: 0, tier: 0, ungrouped: 0 };
    this.bubbles = [];
    this.lastFit = null;
    this.interactions = 0;
    // ---------- 路线 ----------
    this.routePlay = null;
    this.flowRaf = 0;
    this.flowPhase = 0;
    /** 被隐藏的路线（按 path） */
    this.hiddenRoutes = /* @__PURE__ */ new Set();
    /** 逐个浏览：飞到下一个地点并选中 */
    this.cursor = -1;
    this.plugin = plugin;
  }
  getViewType() {
    return VIEW_TYPE_FANGYU_MAP;
  }
  getDisplayText() {
    return "\u65B9\u8206\u5730\u56FE";
  }
  getIcon() {
    return "map";
  }
  async onOpen() {
    const root = this.contentEl;
    root.empty();
    root.addClass("fangyu-view");
    this.buildToolbar(root);
    const body = root.createDiv({ cls: "fy-body" });
    this.mapWrap = body.createDiv({ cls: "fy-map-wrap" });
    this.canvas = this.mapWrap.createEl("canvas", { cls: "fy-canvas" });
    this.hudEl = this.mapWrap.createDiv({ cls: "fy-hud" });
    this.emptyEl = this.mapWrap.createDiv({ cls: "fy-empty" });
    this.buildTimeBar();
    this.sidebarEl = body.createDiv({ cls: "fy-sidebar" });
    const layerHead = this.sidebarEl.createDiv({ cls: "fy-section-head" });
    layerHead.createSpan({ text: "\u56FE\u5C42" });
    this.layersEl = this.sidebarEl.createDiv({ cls: "fy-layers" });
    this.routeHead = this.sidebarEl.createDiv({ cls: "fy-section-head is-hidden" });
    this.routeHead.createSpan({ text: "\u8DEF\u7EBF" });
    this.routesEl = this.sidebarEl.createDiv({ cls: "fy-routes" });
    this.previewEl = this.sidebarEl.createDiv({ cls: "fy-preview" });
    const ctx = this.canvas.getContext("2d");
    if (!ctx) {
      new import_obsidian5.Notice("\u65B9\u8206\uFF1A\u65E0\u6CD5\u521B\u5EFA Canvas \u4E0A\u4E0B\u6587");
      return;
    }
    this.ctx = ctx;
    this.tiles = new TileLayer(
      this.app,
      AMAP_PROVIDER(this.plugin.settings.tileStyle),
      () => this.invalidate()
    );
    this.center = { ...this.plugin.settings.center };
    this.zoom = this.plugin.settings.zoom;
    this.bindEvents();
    this.registerKeys();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.mapWrap);
    this.registerDomEvent(window, "resize", () => this.resize());
    this.sizeWatch = window.setInterval(() => this.ensureSize(), 400);
    this.basemap = this.plugin.settings.basemapMode || "outline";
    this.resize();
    this.refresh();
    if (this.plugin.index.places.length === 0) {
      void this.plugin.rebuildIndex();
    }
    if (this.basemap === "outline") void this.ensureOutline();
    if (this.currentWorld) {
      this.fitWorld();
      void this.loadWorldImage();
    }
  }
  /** 只在焦点位于地图视图时接管快捷键，编辑器里的 Ctrl+Z 不受影响 */
  registerKeys() {
    this.scope.register(["Mod"], "z", () => {
      void this.plugin.undoEdit();
      return false;
    });
    this.scope.register(["Mod"], "y", () => {
      void this.plugin.redoEdit();
      return false;
    });
    this.scope.register(["Mod", "Shift"], "z", () => {
      void this.plugin.redoEdit();
      return false;
    });
    this.scope.register([], " ", () => {
      this.togglePlay();
      return false;
    });
    this.scope.register([], "ArrowLeft", () => {
      this.stepYear(-0.1);
      return false;
    });
    this.scope.register([], "ArrowRight", () => {
      this.stepYear(0.1);
      return false;
    });
    this.scope.register(["Shift"], "ArrowLeft", () => {
      this.stepYear(-1);
      return false;
    });
    this.scope.register(["Shift"], "ArrowRight", () => {
      this.stepYear(1);
      return false;
    });
  }
  buildTimeBar() {
    const bar = this.mapWrap.createDiv({ cls: "fy-timebar" });
    this.timeBar = bar;
    const all = bar.createEl("button", { cls: "fy-btn fy-time-all", text: "\u5168\u90E8" });
    all.title = "\u4E0D\u9650\u5E74\u4EE3\uFF0C\u663E\u793A\u5168\u90E8\u5730\u70B9";
    all.onclick = () => {
      all.blur();
      this.setYear(null);
    };
    const play = bar.createEl("button", { cls: "fy-btn fy-time-play", text: "\u25B6" });
    this.playBtn = play;
    play.title = "\u64AD\u653E / \u6682\u505C\uFF08\u7A7A\u683C\uFF09";
    play.onclick = () => {
      play.blur();
      this.togglePlay();
    };
    const prev = bar.createEl("button", { cls: "fy-btn fy-time-step", text: "\u25C0" });
    prev.title = "\u540E\u9000 0.1 \u5E74\uFF08\u6309\u4F4F Shift \u9000 1 \u5E74\uFF09";
    prev.onclick = (ev) => {
      prev.blur();
      this.stepYear(ev.shiftKey ? -1 : -0.1);
    };
    const next = bar.createEl("button", { cls: "fy-btn fy-time-step", text: "\u25B6" });
    next.title = "\u524D\u8FDB 0.1 \u5E74\uFF08\u6309\u4F4F Shift \u8FDB 1 \u5E74\uFF09";
    next.onclick = (ev) => {
      next.blur();
      this.stepYear(ev.shiftKey ? 1 : 0.1);
    };
    this.timeRange = bar.createEl("input", { cls: "fy-range", type: "range" });
    this.timeRange.min = "1400";
    this.timeRange.max = "2026";
    this.timeRange.step = "0.1";
    this.timeRange.value = "2026";
    this.timeRange.oninput = () => {
      var _a;
      (_a = this.player) == null ? void 0 : _a.pause();
      this.setYear(Number(this.timeRange.value));
    };
    this.timeLabel = bar.createDiv({ cls: "fy-year" });
    const sp = bar.createEl("button", { cls: "fy-btn fy-time-speed", text: "1\xD7" });
    this.speedBtn = sp;
    sp.title = "\u64AD\u653E\u500D\u901F";
    sp.onclick = () => {
      sp.blur();
      this.cycleSpeed();
    };
    this.timeAlive = bar.createDiv({ cls: "fy-alive" });
  }
  yearText(y) {
    const s = formatYear(y);
    return /^\d+$/.test(s) ? `${s} \u5E74` : s;
  }
  syncTimeBar() {
    var _a, _b, _c, _d, _e, _f, _g;
    if (!this.timeLabel || !this.timeAlive) return;
    const places = this.plugin.index.visible(this.hidden);
    const y = this.year;
    this.timeLabel.setText(y == null ? "\u5168\u90E8\u5E74\u4EE3" : this.yearText(y));
    if (this.timeRange && y != null) this.timeRange.value = String(y);
    (_b = this.playBtn) == null ? void 0 : _b.setText(((_a = this.player) == null ? void 0 : _a.playing) ? "\u275A\u275A" : "\u25B6");
    (_d = this.playBtn) == null ? void 0 : _d.toggleClass("is-on", !!((_c = this.player) == null ? void 0 : _c.playing));
    (_g = this.speedBtn) == null ? void 0 : _g.setText(`${(_f = (_e = this.player) == null ? void 0 : _e.speed) != null ? _f : 1}\xD7`);
    if (y == null) {
      this.timeAlive.setText(`${places.length} \u4E2A`);
      return;
    }
    let alive = 0;
    for (const p of places) if (this.opacityAt(p, y) > 0.5) alive++;
    this.timeAlive.setText(`\u5F53\u65F6 ${alive} / ${places.length}`);
  }
  // ---------- 播放头 ----------
  togglePlay() {
    var _a;
    if (!this.player) return;
    if (this.routePlay) this.stopLegacyPlay();
    if (this.year == null) this.setYear(this.timeMin);
    const scene = this.plugin.index.sceneRange;
    if (scene && !this.activeRoute && !this.routeInOut) {
      const y = (_a = this.year) != null ? _a : this.timeMin;
      if (y <= scene.end + 1e-9) {
        this.player.inPoint = scene.start;
        this.player.outPoint = scene.end;
        if (y < scene.start) this.setYear(scene.start);
      } else {
        this.player.inPoint = null;
        this.player.outPoint = null;
      }
    }
    this.player.toggle();
    this.syncTimeBar();
    this.renderRoutes();
  }
  stepYear(d) {
    var _a;
    if (!this.player) return;
    this.player.pause();
    const base = (_a = this.year) != null ? _a : this.timeMin;
    const v = Math.round((base + d) * 100) / 100;
    this.setYear(Math.min(this.timeMax, Math.max(this.timeMin, v)));
  }
  cycleSpeed() {
    var _a;
    if (!this.player) return;
    const i = SPEEDS.indexOf(this.player.speed);
    this.player.setSpeed((_a = SPEEDS[(i + 1) % SPEEDS.length]) != null ? _a : 1);
    this.syncTimeBar();
  }
  /** 该地点在这一年的不透明度：走动画采样；没有年代数据或不限年代就是 1 */
  opacityAt(p, y) {
    if (y == null) return 1;
    const tr = this.trackFor(p);
    if (!tr) return 1;
    return sampleTrack(tr, y, this.propsC).opacity;
  }
  /** presence 轨道：
   *   - 写了 `关键帧:` → 完全由关键帧接管
   *   - 否则按 `存在:` 生成出现/消失，`动效:` 只调参数
   */
  trackFor(p) {
    var _a, _b, _c, _d, _e;
    if (!this.timeMap) return null;
    if (p.start == null && !((_a = p.keys) == null ? void 0 : _a.length)) return null;
    let tr = this.trackCache.get(p.id);
    if (tr) return tr;
    if ((_b = p.keys) == null ? void 0 : _b.length) {
      tr = compileTrack({
        id: `${p.id}#kf`,
        kind: "presence",
        range: [this.timeMap.min, this.timeMap.max],
        keys: p.keys.map((k) => ({
          t: k.t,
          ease: k.ease || "inOut",
          props: k.props
        }))
      });
    } else if (p.start != null) {
      const zero = !!((_c = this.player) == null ? void 0 : _c.reduced);
      const fx = p.fx;
      const prim = ((fx == null ? void 0 : fx.prim) || "").toLowerCase();
      const isPulse = prim === "pulse" || prim === "flash";
      const stagger = (fx == null ? void 0 : fx.stagger) && !((_d = this.player) == null ? void 0 : _d.degraded) ? hashId(p.id) % fx.stagger : 0;
      const delay = ((_e = fx == null ? void 0 : fx.delay) != null ? _e : 0) + stagger;
      const appearDur = isPulse ? void 0 : zero ? 0 : fx == null ? void 0 : fx.dur;
      tr = presenceTrack(p.id, this.timeMap, p.start, p.end, {
        appear: {
          dur: appearDur,
          delay,
          ease: (fx == null ? void 0 : fx.ease) || void 0,
          fromScale: prim === "vanish" ? void 0 : fx == null ? void 0 : fx.scale,
          aura: prim === "appear" ? fx == null ? void 0 : fx.aura : void 0,
          lift: fx == null ? void 0 : fx.lift
        },
        vanish: {
          dur: zero ? 0 : void 0,
          toScale: prim === "vanish" ? fx == null ? void 0 : fx.scale : void 0,
          saturate: 0.1,
          ghost: zero ? 0.16 : GHOST_ALPHA,
          lift: fx == null ? void 0 : fx.lift
        }
      });
    } else {
      return null;
    }
    this.trackCache.set(p.id, tr);
    return tr;
  }
  /** emphasis 轨道：`动效: 原语: pulse / flash` 的光环爆点。
   *  它不改透明度，只叠光环，所以和 presence 混合而不是覆盖。 */
  emphasisFor(p) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _i;
    if (!this.timeMap || p.start == null || ((_a = p.keys) == null ? void 0 : _a.length)) return null;
    if (((_b = this.player) == null ? void 0 : _b.reduced) || ((_c = this.player) == null ? void 0 : _c.degraded)) return null;
    const fx = p.fx;
    const prim = ((fx == null ? void 0 : fx.prim) || "").toLowerCase();
    if (prim !== "pulse" && prim !== "flash") return null;
    let tr = this.emphasisCache.get(p.id);
    if (!tr) {
      const stagger = (fx == null ? void 0 : fx.stagger) && !((_d = this.player) == null ? void 0 : _d.degraded) ? hashId(p.id) % fx.stagger : 0;
      const at = p.start + this.timeMap.yearsForMs(((_e = fx == null ? void 0 : fx.delay) != null ? _e : 0) + stagger, p.start);
      tr = pulseTrack(p.id, this.timeMap, at, {
        times: prim === "flash" ? 1 : (_f = fx == null ? void 0 : fx.times) != null ? _f : 2,
        period: prim === "flash" ? (_g = fx == null ? void 0 : fx.dur) != null ? _g : 520 : (_h = fx == null ? void 0 : fx.period) != null ? _h : 600,
        aura: (_i = fx == null ? void 0 : fx.aura) != null ? _i : prim === "flash" ? 3.2 : 2.6,
        alpha: prim === "flash" ? 0.9 : 0.6
      });
      this.emphasisCache.set(p.id, tr);
    }
    return tr;
  }
  aliveAt(p, y) {
    if (p.start == null) return true;
    if (y < p.start) return false;
    if (p.end != null && y > p.end) return false;
    return true;
  }
  /** 根据数据算时间轴范围；一点年代数据都没有就藏起来 */
  updateTimeBounds() {
    var _a, _b, _c, _d, _e;
    const places = this.plugin.index.places;
    let min = Infinity;
    let max = -Infinity;
    let withTime = 0;
    for (const p of places) {
      if (p.start == null) continue;
      withTime++;
      min = Math.min(min, p.start);
      max = Math.max(max, (_a = p.end) != null ? _a : p.start);
    }
    for (const r of this.plugin.index.routes) {
      if (r.start == null) continue;
      withTime++;
      min = Math.min(min, r.start);
      max = Math.max(max, (_b = r.end) != null ? _b : r.start);
    }
    for (const c of this.plugin.index.camera) {
      withTime++;
      min = Math.min(min, c.t);
      max = Math.max(max, c.t);
    }
    const hide = withTime === 0;
    (_c = this.timeBar) == null ? void 0 : _c.toggleClass("is-hidden", hide);
    if (hide || !this.timeRange) return;
    min = Math.floor((min - 6) / 10) * 10;
    max = Math.ceil((max + 4) / 10) * 10;
    if (!(max > min)) max = min + 10;
    this.timeMin = min;
    this.timeMax = max;
    const tempo = this.plugin.index.tempo;
    const scene = this.plugin.index.sceneRange;
    let tempoRate = (_d = tempo == null ? void 0 : tempo.rate) != null ? _d : DEFAULT_RATE;
    let tempoSegments = tempo == null ? void 0 : tempo.segments;
    if (tempo && scene && scene.end > scene.start) {
      tempoRate = DEFAULT_RATE;
      tempoSegments = [{ from: scene.start, to: scene.end, rate: tempo.rate }, ...(_e = tempo.segments) != null ? _e : []];
    }
    this.timeMap = new TimeMap(min, max, {
      rate: tempoRate,
      segments: tempoSegments,
      holds: tempo == null ? void 0 : tempo.holds
    });
    this.trackCache.clear();
    this.emphasisCache.clear();
    if (!this.player) {
      this.player = new Player(this.timeMap, max);
      this.player.onFrame = (s) => {
        this.year = s.year;
        this.applyCamera(s.year);
        if (s.playing !== this.lastPlaying) {
          this.lastPlaying = s.playing;
          this.renderRoutes();
        }
        this.syncTimeBar();
        this.invalidate();
      };
    } else {
      this.player.setMap(this.timeMap);
    }
    this.timeRange.min = String(min);
    this.timeRange.max = String(max);
    if (this.year == null) this.timeRange.value = String(max);
    else if (this.year < min || this.year > max) {
      this.setYear(null);
    } else if (this.cameraFollow) this.applyCamera(this.year);
  }
  async onClose() {
    var _a, _b, _c;
    (_a = this.ro) == null ? void 0 : _a.disconnect();
    if (this.sizeWatch) window.clearInterval(this.sizeWatch);
    if (this.raf) cancelAnimationFrame(this.raf);
    (_b = this.player) == null ? void 0 : _b.dispose();
    this.stopPlay();
    (_c = this.tiles) == null ? void 0 : _c.clear();
  }
  // ---------- UI ----------
  buildToolbar(root) {
    const bar = root.createDiv({ cls: "fy-toolbar" });
    const worlds = this.plugin.settings.worlds || [];
    if (worlds.length > 0) {
      const sel = bar.createEl("select", { cls: "dropdown fy-world-select" });
      sel.createEl("option", { value: "", text: "\u771F\u5B9E\u5730\u7406" });
      for (const w of worlds) sel.createEl("option", { value: w.id, text: w.name });
      sel.value = this.currentWorld;
      sel.onchange = () => this.setWorld(sel.value);
    }
    const baseGroup = bar.createDiv({ cls: "fy-group fy-base-group" });
    const baseBtn = baseGroup.createEl("button", { cls: "fy-btn", text: "\u7B80\u56FE" });
    baseBtn.dataset.mode = "outline";
    baseBtn.setAttr("aria-label", "\u7B80\u56FE\uFF1A\u79BB\u7EBF\u8F6E\u5ED3\u7ED8\u5236\uFF1B\u5173\u95ED\u5219\u7528\u5728\u7EBF\u5730\u56FE");
    this.baseBtn = baseBtn;
    this.syncBaseBtn();
    baseBtn.onclick = () => {
      this.setBasemap(this.basemap === "outline" ? "online" : "outline");
      this.syncBaseBtn();
    };
    const levelGroup = bar.createDiv({ cls: "fy-group fy-level-group" });
    this.levelBtns.clear();
    for (const [key, label, title] of LEVEL_LABELS) {
      const b = levelGroup.createEl("button", { cls: "fy-btn", text: label });
      b.title = LEVEL_AVAILABLE[key] ? title : `${title} \u2014\u2014 \u5C1A\u672A\u5185\u7F6E\u6570\u636E`;
      b.dataset.level = key;
      if (!LEVEL_AVAILABLE[key]) b.addClass("is-disabled"), b.disabled = true;
      b.onclick = () => {
        const lv = this.plugin.settings.outlineLevels;
        lv[key] = !lv[key];
        void this.plugin.saveSettings();
        this.syncLevelBtns();
        this.invalidate();
      };
      this.levelBtns.set(key, b);
    }
    this.syncLevelBtns();
    const focusGroup = bar.createDiv({ cls: "fy-group fy-focus-group" });
    this.focusCountrySel = focusGroup.createEl("select", { cls: "dropdown" });
    this.focusAdmin1Sel = focusGroup.createEl("select", { cls: "dropdown" });
    this.focusCountrySel.onchange = async () => {
      this.plugin.settings.focus = { country: this.focusCountrySel.value, admin1: "" };
      await this.plugin.saveSettings();
      if (this.focusCountrySel.value && this.focusCountrySel.value !== "\u4E2D\u56FD") await this.ensureWorldAdmin1();
      this.syncFocusAdmin1Options();
      this.fitToFocus();
      this.invalidate();
    };
    this.focusAdmin1Sel.onchange = async () => {
      this.plugin.settings.focus.admin1 = this.focusAdmin1Sel.value;
      await this.plugin.saveSettings();
      this.fitToFocus();
      this.invalidate();
    };
    void this.ensureWorld().then(() => {
      this.syncFocusCountryOptions();
      this.syncFocusAdmin1Options();
    });
    this.focusCountrySel.value = this.plugin.settings.focus.country;
    const spacer = bar.createDiv({ cls: "fy-spacer" });
    spacer.style.flex = "1";
    const mk = (icon, title, fn) => {
      const b = bar.createEl("button", { cls: "fy-btn fy-icon-btn" });
      (0, import_obsidian5.setIcon)(b, icon);
      b.title = title;
      b.onclick = fn;
      return b;
    };
    mk("plus", "\u653E\u5927", () => this.zoomBy(0.8));
    mk("minus", "\u7F29\u5C0F", () => this.zoomBy(-0.8));
    mk("maximize", "\u7F29\u653E\u5230\u5168\u90E8\u5730\u70B9", () => this.fitAll());
    this.cameraBtn = mk("video", "\u955C\u5934\u8DDF\u968F\uFF1A\u64AD\u653E/\u62D6\u52A8\u65F6\u6309\u300C\u955C\u5934:\u300D\u53D6\u666F", () => {
      var _a;
      this.cameraFollow = !this.cameraFollow;
      (_a = this.cameraBtn) == null ? void 0 : _a.toggleClass("is-active", this.cameraFollow);
      if (this.cameraFollow && this.year != null) {
        this.applyCamera(this.year);
        this.invalidate();
      }
    });
    this.cameraBtn.toggleClass("is-active", this.cameraFollow);
    this.undoBtn = mk("undo", "\u64A4\u9500\u5750\u6807\u4FEE\u6539 (Ctrl+Z)", () => void this.plugin.undoEdit());
    this.redoBtn = mk("redo", "\u91CD\u505A\u5750\u6807\u4FEE\u6539 (Ctrl+Y)", () => void this.plugin.redoEdit());
    mk("refresh-cw", "\u91CD\u5EFA\u7D22\u5F15", async () => {
      await this.plugin.rebuildIndex();
      this.didFit = false;
      this.refresh();
      new import_obsidian5.Notice(`\u65B9\u8206\uFF1A\u7D22\u5F15 ${this.plugin.index.stats.total} \u4E2A\u5730\u70B9`);
    });
    mk("camera", "\u5BFC\u51FA\u622A\u56FE", async () => {
      const p = await this.exportSnapshot();
      new import_obsidian5.Notice("\u65B9\u8206\uFF1A\u5DF2\u5BFC\u51FA " + p);
    });
  }
  // ---------- 数据 ----------
  refresh() {
    var _a, _b;
    const sw = this.plugin.index.sceneWorld;
    const wantWorld = this.plugin.index.scope ? (_a = sw == null ? void 0 : sw.id) != null ? _a : "" : this.currentWorld;
    this.currentWorld = wantWorld;
    this.plugin.index.activeWorld = wantWorld;
    const worldKey = `${wantWorld}|${wantWorld && sw ? (_b = sw.image) != null ? _b : "" : ""}`;
    if (worldKey !== this.loadedWorldKey) {
      this.loadedWorldKey = worldKey;
      this.worldImage = null;
      this.didFit = false;
      void this.loadWorldImage();
    }
    this.trackCache.clear();
    this.emphasisCache.clear();
    this.assignColors();
    this.renderLayers();
    const places = this.plugin.index.visible(this.hidden);
    this.emptyEl.toggleClass("is-visible", places.length === 0);
    if (places.length === 0) {
      this.emptyEl.empty();
      this.emptyEl.createEl("div", { cls: "fy-empty-title", text: "\u8FD8\u6CA1\u6709\u5E26\u5750\u6807\u7684\u7B14\u8BB0" });
      const pre = this.emptyEl.createEl("pre", { cls: "fy-empty-code" });
      pre.setText("---\n\u7C7B\u578B: \u5730\u70B9\n\u5750\u6807: 30.9046, 111.2758\n\u56FE\u5C42: \u6587\u5316\u573A\u9986\n\u5B58\u5728: 2015..\n---");
      this.emptyEl.createEl("div", {
        cls: "fy-empty-tip",
        text: "\u5728\u4EFB\u610F\u7B14\u8BB0\u7684 frontmatter \u91CC\u52A0\u300C\u5750\u6807\u300D\uFF0C\u4FDD\u5B58\u540E\u81EA\u52A8\u4E0A\u56FE\u3002"
      });
    }
    if (!this.didFit && places.length > 0) {
      this.didFit = true;
      this.fitAll(false);
    }
    this.renderRoutes();
    this.updateTimeBounds();
    this.syncTimeBar();
    this.updateEditButtons();
    this.invalidate();
  }
  updateEditButtons() {
    if (this.undoBtn) {
      this.undoBtn.disabled = !this.plugin.history.canUndo;
      this.undoBtn.toggleClass("is-disabled", !this.plugin.history.canUndo);
    }
    if (this.redoBtn) {
      this.redoBtn.disabled = !this.plugin.history.canRedo;
      this.redoBtn.toggleClass("is-disabled", !this.plugin.history.canRedo);
    }
  }
  assignColors() {
    this.layerColors.clear();
    const names = this.plugin.index.stats.layers.length ? this.plugin.index.stats.layers.map((l) => l.name) : Array.from(new Set(this.plugin.index.places.map((p) => p.layer)));
    names.forEach((name, i) => this.layerColors.set(name, PALETTE[i % PALETTE.length]));
  }
  colorOf(layer) {
    let c = this.layerColors.get(layer);
    if (!c) {
      c = PALETTE[this.layerColors.size % PALETTE.length];
      this.layerColors.set(layer, c);
    }
    return c;
  }
  renderLayers() {
    this.layersEl.empty();
    const layers = this.plugin.index.stats.layers;
    if (layers.length === 0) {
      this.layersEl.createDiv({ cls: "fy-muted", text: "\u6682\u65E0\u56FE\u5C42" });
      return;
    }
    for (const l of layers) {
      const row = this.layersEl.createDiv({ cls: "fy-layer-row" });
      const cb = row.createEl("input", { type: "checkbox" });
      cb.checked = !this.hidden.has(l.name);
      cb.onchange = () => {
        if (cb.checked) this.hidden.delete(l.name);
        else this.hidden.add(l.name);
        this.invalidate();
      };
      const dot = row.createDiv({ cls: "fy-dot" });
      dot.style.background = this.colorOf(l.name);
      row.createSpan({ cls: "fy-layer-name", text: l.name });
      row.createSpan({ cls: "fy-layer-count", text: String(l.count) });
    }
  }
  // ---------- 视图变换 ----------
  project(p) {
    if (this.globeActive) {
      const g = globeProject(p.gLng, p.gLat, this.globeCam());
      return { x: g.x, y: g.y, visible: g.visible };
    }
    const z = Math.round(this.zoom);
    const scale = Math.pow(2, this.zoom - z);
    const dx = deltaLng(this.center.lng, p.gLng) / 360 * TILE * Math.pow(2, z);
    const cy = latToWorldY(this.center.lat, z);
    return {
      x: dx * scale + this.w / 2,
      y: (latToWorldY(p.gLat, z) - cy) * scale + this.h / 2,
      visible: true
    };
  }
  /**
   * 这一帧画不画球——派生属性，不落状态：
   *  「简图」本身就是球体，缩放到阈值以上自动展成平面（GLOBE_SWITCH_ZOOM）。
   *  在线瓦片与图片世界没有球面形态，恒为平面。设置可强制始终球/始终平。
   */
  get globeActive() {
    return shouldUseGlobe(this.zoom, this.plugin.settings.globeView, {
      outlineBasemap: this.basemap === "outline",
      imageWorld: !!this.currentWorld
    });
  }
  /** 球模式的相机：center/zoom 与平面同语义（R = 256·2^z/2π，中心地面尺度连续） */
  globeCam() {
    return { lng: this.center.lng, lat: this.center.lat, zoom: this.zoom, w: this.w, h: this.h };
  }
  unproject(sx, sy) {
    if (this.globeActive) return globeUnproject(sx, sy, this.globeCam());
    const z = Math.round(this.zoom);
    const scale = Math.pow(2, this.zoom - z);
    const cx = lngToWorldX(this.center.lng, z);
    const cy = latToWorldY(this.center.lat, z);
    return {
      lng: wrapLng(worldXToLng(cx + (sx - this.w / 2) / scale, z)),
      lat: worldYToLat(cy + (sy - this.h / 2) / scale, z)
    };
  }
  zoomBy(d) {
    this.animateTo({ ...this.center }, clamp(this.zoom + d, this.minZoom, this.maxZoom), 220);
  }
  /** 视图是否处于激活状态：非激活标签页的 rAF 会被节流，动画会卡死 */
  isViewActive() {
    if (document.hidden) return false;
    const leaf = this.containerEl.closest(".workspace-leaf");
    return !leaf || leaf.classList.contains("mod-active");
  }
  animateTo(center, zoom, ms) {
    if (!this.isViewActive() || ms <= 0) {
      if (this.anim) cancelAnimationFrame(this.anim);
      this.anim = 0;
      this.center = { lng: wrapLng(center.lng), lat: center.lat };
      this.zoom = zoom;
      this.invalidate();
      this.draw();
      return;
    }
    const from = { ...this.center, zoom: this.zoom };
    const dLng = deltaLng(from.lng, center.lng);
    const to = { lng: center.lng, lat: center.lat, zoom };
    const t0 = performance.now();
    if (this.anim) cancelAnimationFrame(this.anim);
    if (this.animGuard) window.clearTimeout(this.animGuard);
    const settle = () => {
      if (!this.anim) return;
      cancelAnimationFrame(this.anim);
      this.anim = 0;
      this.center = { lng: wrapLng(to.lng), lat: to.lat };
      this.zoom = to.zoom;
      this.invalidate();
      this.draw();
    };
    const step = () => {
      const t = clamp((performance.now() - t0) / ms, 0, 1);
      const e = easeInOut(t);
      this.center = {
        lng: wrapLng(from.lng + dLng * e),
        lat: from.lat + (to.lat - from.lat) * e
      };
      this.zoom = from.zoom + (to.zoom - from.zoom) * e;
      this.invalidate();
      if (t < 1) {
        this.anim = requestAnimationFrame(step);
      } else {
        this.anim = 0;
        if (this.animGuard) {
          window.clearTimeout(this.animGuard);
          this.animGuard = 0;
        }
      }
    };
    this.anim = requestAnimationFrame(step);
    this.animGuard = window.setTimeout(settle, ms + 400);
  }
  fitAll(animate = true) {
    var _a;
    const places = this.plugin.index.visible(this.hidden);
    if (this.currentWorld) {
      this.fitWorld();
      return;
    }
    if (this.plugin.index.scope && places.length) {
      this.fitToPlaces(places, animate);
      return;
    }
    if (this.basemap === "outline") {
      if (this.outline) {
        const b = (_a = this.outline.boundsMain) != null ? _a : this.outline.bounds;
        this.fitRetries = 0;
        this.fitToPlaces(
          [
            { gLat: b.minLat, gLng: b.minLng },
            { gLat: b.maxLat, gLng: b.maxLng }
          ],
          animate
        );
        return;
      }
      if (this.fitRetries < 20) {
        this.fitRetries++;
        window.setTimeout(() => this.fitAll(animate), 150);
        return;
      }
    }
    if (places.length === 0) return;
    this.fitToPlaces(places, animate);
  }
  fitToPlaces(places, animate = true) {
    if (places.length === 0) return;
    let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
    for (const p of places) {
      minLat = Math.min(minLat, p.gLat);
      maxLat = Math.max(maxLat, p.gLat);
      minLng = Math.min(minLng, p.gLng);
      maxLng = Math.max(maxLng, p.gLng);
    }
    const nyOf = (lat) => {
      const s = Math.sin(lat * Math.PI / 180);
      return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
    };
    const nyMid = (nyOf(minLat) + nyOf(maxLat)) / 2;
    const centerLat = worldYToLat(nyMid * 256, 0);
    const center = { lng: (minLng + maxLng) / 2, lat: centerLat };
    if (this.w === 0 || this.h === 0) this.resize();
    if (this.w === 0 || this.h === 0) {
      window.setTimeout(() => this.fitToPlaces(places, animate), 80);
      return;
    }
    const spanLng = Math.max(2e-3, maxLng - minLng);
    const zLng = Math.log2(this.w * 0.8 / (spanLng / 360 * TILE));
    const ny = (lat) => {
      const s = Math.sin(lat * Math.PI / 180);
      return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
    };
    const spanY = Math.abs(ny(maxLat) - ny(minLat));
    const zLat = Math.log2(this.h * 0.75 / (Math.max(2e-6, spanY) * TILE));
    const z = clamp(Math.min(zLng, zLat), this.minZoom, 14);
    this.lastFit = { minLng, maxLng, minLat, maxLat, zLng, zLat, z, w: this.w, h: this.h };
    if (animate) this.animateTo(center, z, 420);
    else {
      this.center = { lng: wrapLng(center.lng), lat: center.lat };
      this.zoom = z;
      this.invalidate();
    }
  }
  /** 播放一条路线：有日期就并入统一播放头，没日期才退回独立行进时钟 */
  playRoute(path) {
    var _a;
    const r = this.plugin.index.routes.find((x) => x.path === path);
    if (!r || r.stops.length < 2) return;
    this.stopPlay();
    (_a = this.player) == null ? void 0 : _a.pause();
    if (r.start != null && this.player && this.timeMap) {
      const end = r.end != null && r.end > r.start ? r.end : r.start + Math.max(1, r.stops.length - 1);
      this.activeRoute = path;
      this.routeInOut = true;
      this.player.inPoint = r.start;
      this.player.outPoint = end;
      this.setYear(r.start);
      this.player.play();
      this.syncTimeBar();
      this.renderRoutes();
      this.invalidate();
      return;
    }
    const dur = Math.max(1400, (r.stops.length - 1) * 900);
    this.routePlay = { path, progress: 0, raf: 0, last: performance.now(), dur };
    const step = () => {
      const st = this.routePlay;
      if (!st) return;
      const now = performance.now();
      st.progress = Math.min(1, st.progress + (now - st.last) / st.dur);
      st.last = now;
      this.invalidate();
      if (st.progress < 1) st.raf = requestAnimationFrame(step);
      else {
        this.routePlay = null;
        this.invalidate();
        this.renderRoutes();
      }
    };
    this.routePlay.raf = requestAnimationFrame(step);
    this.renderRoutes();
  }
  /** 只停无日期的旧行进时钟，不碰统一播放头 */
  stopLegacyPlay() {
    if (!this.routePlay) return;
    cancelAnimationFrame(this.routePlay.raf);
    this.routePlay = null;
    this.invalidate();
    this.renderRoutes();
  }
  stopPlay() {
    const had = !!this.routePlay || !!this.activeRoute || this.routeInOut;
    if (this.routePlay) {
      cancelAnimationFrame(this.routePlay.raf);
      this.routePlay = null;
    }
    this.activeRoute = null;
    if (this.routeInOut && this.player) {
      this.player.inPoint = null;
      this.player.outPoint = null;
      this.routeInOut = false;
    }
    if (had) {
      this.invalidate();
      this.renderRoutes();
    }
  }
  isPlaying(path) {
    var _a;
    if (this.routePlay) return this.routePlay.path === path;
    return this.activeRoute === path && !!((_a = this.player) == null ? void 0 : _a.playing);
  }
  /** 路线在某一年的进度：0 = 起点，1 = 终点 */
  routeProgress(r, y) {
    if (r.start == null || y == null) return 0;
    const end = r.end != null && r.end > r.start ? r.end : r.start + 1;
    return clamp((y - r.start) / (end - r.start), 0, 1);
  }
  /** 有「流动」路线时保持一条轻量刷新循环 */
  ensureFlow() {
    if (this.flowRaf) return;
    if (!this.plugin.index.routes.some((r) => r.flow > 0)) return;
    const step = () => {
      if (document.hidden) {
        this.flowRaf = 0;
        return;
      }
      this.flowPhase = (this.flowPhase + 0.55) % 3600;
      if (this.isViewActive()) this.invalidate();
      this.flowRaf = requestAnimationFrame(step);
    };
    this.flowRaf = requestAnimationFrame(step);
  }
  stopFlow() {
    if (this.flowRaf) {
      cancelAnimationFrame(this.flowRaf);
      this.flowRaf = 0;
    }
  }
  /** 每段用二次贝塞尔弯一下，curve=0 就是直线 */
  curveRoute(pts, curve) {
    if (curve <= 0.01 || pts.length < 2) return pts;
    const out = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1) {
        out.push(b);
        continue;
      }
      const nx = -dy / len;
      const ny = dx / len;
      const cx = (a.x + b.x) / 2 + nx * len * curve * 0.42;
      const cy = (a.y + b.y) / 2 + ny * len * curve * 0.42;
      const steps = 20;
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const u = 1 - t;
        out.push({ x: u * u * a.x + 2 * u * t * cx + t * t * b.x, y: u * u * a.y + 2 * u * t * cy + t * t * b.y });
      }
    }
    return out;
  }
  applyDash(ctx, dash) {
    switch (dash) {
      case "dashed":
        ctx.setLineDash([9, 6]);
        ctx.lineCap = "butt";
        break;
      case "dotted":
        ctx.setLineDash([1.5, 5]);
        ctx.lineCap = "round";
        break;
      case "dashdot":
        ctx.setLineDash([12, 4, 3, 4]);
        ctx.lineCap = "butt";
        break;
      case "longdash":
        ctx.setLineDash([18, 8]);
        ctx.lineCap = "butt";
        break;
      case "sparse":
        ctx.setLineDash([2, 10]);
        ctx.lineCap = "round";
        break;
      default:
        ctx.setLineDash([]);
        ctx.lineCap = "round";
    }
  }
  drawArrowHead(ctx, x, y, angle, color, size = 7) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(size, 0);
    ctx.lineTo(-size * 0.55, size * 0.62);
    ctx.lineTo(-size * 0.55, -size * 0.62);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }
  drawRoutes(ctx) {
    const routes = this.plugin.index.routes.filter((r) => !this.hiddenRoutes.has(r.path));
    if (!routes.length) return;
    if (!this.exportingFrames) this.ensureFlow();
    for (const r of routes) {
      let anchors = r.stops.map((s) => this.project(s));
      if (this.globeActive) anchors = anchors.filter((a) => a.visible !== false);
      if (anchors.length < 2) continue;
      const pts = this.curveRoute(anchors, r.curve);
      const isActive = this.activeRoute === r.path;
      const isLegacy = !!this.routePlay && this.routePlay.path === r.path;
      const playing = isActive ? this.routeProgress(r, this.year) : isLegacy ? this.routePlay.progress : 0;
      const spanEnd = r.start != null ? r.end != null && r.end > r.start ? r.end : r.start + 1 : null;
      const inSpan = isActive && this.year != null && spanEnd != null && this.year >= r.start - 1e-9 && this.year <= spanEnd + 1e-9;
      const showProgress = inSpan || isLegacy;
      const R = globeRadius(this.zoom);
      const clipPaths = (list) => this.globeActive ? clipPolylineToDisk(list, this.w / 2, this.h / 2, R) : [list];
      const inDisk = (p) => !this.globeActive || (p.x - this.w / 2) ** 2 + (p.y - this.h / 2) ** 2 <= R * R + 1;
      const strokePaths = (list) => {
        ctx.beginPath();
        for (const sub of list) {
          if (sub.length < 2) continue;
          ctx.moveTo(sub[0].x, sub[0].y);
          for (let i = 1; i < sub.length; i++) ctx.lineTo(sub[i].x, sub[i].y);
        }
      };
      ctx.save();
      strokePaths(clipPaths(pts));
      this.applyDash(ctx, r.dash);
      ctx.lineDashOffset = r.flow && !this.exportingFrames ? -this.flowPhase * r.flow : 0;
      ctx.strokeStyle = this.hexA(r.color, showProgress ? 0.22 : r.flow ? 0.62 : 0.68);
      ctx.lineWidth = r.width;
      ctx.stroke();
      if (showProgress && playing > 1e-3) {
        const total = pts.length - 1;
        const cut = Math.max(1, Math.floor(total * playing));
        ctx.setLineDash([]);
        strokePaths(clipPaths(pts.slice(0, cut + 1)));
        ctx.strokeStyle = this.hexA(r.color, 0.95);
        ctx.lineWidth = r.width + 0.8;
        ctx.stroke();
        const head = pts[cut];
        if (inDisk(head)) {
          ctx.beginPath();
          ctx.arc(head.x, head.y, 5.5, 0, Math.PI * 2);
          ctx.fillStyle = "#ffffff";
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = r.color;
          ctx.stroke();
        }
      }
      ctx.setLineDash([]);
      const tail = pts[pts.length - 1];
      const before = pts[pts.length - 2] || pts[0];
      if ((r.arrow === "end" || r.arrow === "both") && inDisk(tail)) {
        this.drawArrowHead(ctx, tail.x, tail.y, Math.atan2(tail.y - before.y, tail.x - before.x), this.hexA(r.color, 0.95), 7);
      }
      if ((r.arrow === "both" || r.arrow === "start") && inDisk(pts[0])) {
        const second = pts[1] || tail;
        this.drawArrowHead(ctx, pts[0].x, pts[0].y, Math.atan2(pts[0].y - second.y, pts[0].x - second.x), this.hexA(r.color, 0.95), 7);
      }
      ctx.restore();
    }
  }
  renderRoutes() {
    var _a;
    const el = this.routesEl;
    if (!el) return;
    const routes = this.plugin.index.routes;
    el.empty();
    (_a = this.routeHead) == null ? void 0 : _a.toggleClass("is-hidden", routes.length === 0);
    for (const r of routes) {
      const row = el.createDiv({ cls: "fy-route-row" });
      if (this.hiddenRoutes.has(r.path)) row.addClass("is-off");
      const cb = row.createEl("input", { type: "checkbox", cls: "fy-route-cb" });
      cb.checked = !this.hiddenRoutes.has(r.path);
      cb.onclick = (ev) => {
        ev.stopPropagation();
        if (cb.checked) this.hiddenRoutes.delete(r.path);
        else this.hiddenRoutes.add(r.path);
        this.renderRoutes();
        this.invalidate();
      };
      const dot = row.createSpan({ cls: "fy-route-dot" });
      dot.style.background = r.color;
      row.createSpan({ cls: "fy-route-name", text: r.name });
      const meta = row.createSpan({ cls: "fy-route-meta" });
      const span = r.start != null ? formatSpan(r.start, r.end) : "\u65E0\u65E5\u671F \xB7 \u884C\u8FDB";
      meta.setText(`${r.style} \xB7 ${r.stops.length} \u7AD9 \xB7 ${span}${r.missing ? ` \xB7 \u7F3A ${r.missing}` : ""}`);
      const btn = row.createEl("button", { cls: "fy-btn fy-route-play" });
      btn.setText(this.isPlaying(r.path) ? "\u25A0" : "\u25B6");
      btn.title = this.isPlaying(r.path) ? "\u505C\u6B62" : `\u64AD\u653E\u300C${r.name}\u300D`;
      btn.onclick = (ev) => {
        ev.stopPropagation();
        if (this.isPlaying(r.path)) this.stopPlay();
        else this.playRoute(r.path);
        this.renderRoutes();
      };
      row.onclick = () => {
        const stops = r.stops;
        if (stops.length) this.fitToPlaces(stops.map((s) => ({ gLat: s.gLat, gLng: s.gLng })));
      };
    }
  }
  // ---------- 渲染 ----------
  invalidate() {
    this.needsDraw = true;
    if (!this.isViewActive()) {
      this.needsDraw = false;
      this.draw();
      return;
    }
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      if (this.needsDraw) {
        this.needsDraw = false;
        this.draw();
      }
    });
  }
  /** 容器尺寸变了就重排——不依赖任何事件 */
  ensureSize() {
    var _a, _b, _c, _d;
    const w = (_b = (_a = this.mapWrap) == null ? void 0 : _a.clientWidth) != null ? _b : 0;
    const h = (_d = (_c = this.mapWrap) == null ? void 0 : _c.clientHeight) != null ? _d : 0;
    if (w > 0 && h > 0 && (w !== this.w || h !== this.h)) this.resize();
  }
  /** Obsidian 调整视图尺寸时会调这个钩子；RO 在某些布局变化下不报，它是真正的兜底 */
  onResize() {
    this.resize();
  }
  resize() {
    const w = this.mapWrap.clientWidth;
    const h = this.mapWrap.clientHeight;
    if (w <= 0 || h <= 0) {
      if (!this.resizePending) {
        this.resizePending = true;
        requestAnimationFrame(() => {
          this.resizePending = false;
          this.resize();
        });
      }
      return;
    }
    this.w = w;
    this.h = h;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.canvas.style.width = this.w + "px";
    this.canvas.style.height = this.h + "px";
    this.invalidate();
  }
  draw() {
    const ctx = this.ctx;
    if (!ctx || this.w === 0) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = "#eeece7";
    ctx.fillRect(0, 0, this.w, this.h);
    if (this.globeActive) {
      const R = globeRadius(this.zoom);
      ctx.save();
      ctx.beginPath();
      ctx.arc(this.w / 2, this.h / 2, R, 0, Math.PI * 2);
      ctx.fillStyle = "#e8eff5";
      ctx.fill();
      ctx.strokeStyle = "rgba(141,132,116,0.55)";
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();
      ctx.save();
      ctx.beginPath();
      ctx.arc(this.w / 2, this.h / 2, R, 0, Math.PI * 2);
      ctx.clip();
      this.drawGlobe(ctx);
      this.drawRoutes(ctx);
      this.drawMarkers(ctx);
      ctx.restore();
      if (this.plugin.settings.outlineScaleBar) this.drawScaleBar(ctx);
      this.drawHud(ctx);
      return;
    }
    if (this.currentWorld) this.drawWorldImage(ctx);
    else if (this.basemap === "online") this.drawTiles(ctx);
    else this.drawOutline(ctx);
    this.drawRoutes(ctx);
    this.drawMarkers(ctx);
    this.drawHud(ctx);
  }
  drawTiles(ctx) {
    const retinaBoost = this.dpr > 1.1 ? 1 : 0;
    const z = clamp(Math.round(this.zoom) + retinaBoost, 3, 18);
    const scale = Math.pow(2, this.zoom - z);
    const size = TILE * scale;
    const n = Math.pow(2, z);
    const originX = lngToWorldX(this.center.lng, z) - this.w / 2 / scale;
    const originY = latToWorldY(this.center.lat, z) - this.h / 2 / scale;
    const tx0 = Math.floor(originX / TILE);
    const tx1 = Math.floor((originX + this.w / scale) / TILE);
    const ty0 = Math.floor(originY / TILE);
    const ty1 = Math.floor((originY + this.h / scale) / TILE);
    const allowLoad = !this.anim;
    const wanted = /* @__PURE__ */ new Set();
    let drawn = 0;
    let missing = 0;
    for (let tx = tx0; tx <= tx1; tx++) {
      for (let ty = Math.max(0, ty0); ty <= Math.min(n - 1, ty1); ty++) {
        const wx = (tx % n + n) % n;
        if (allowLoad) wanted.add(`${z}/${wx}/${ty}`);
        const bmp = this.tiles.get(z, wx, ty, allowLoad);
        const sx = (tx * TILE - originX) * scale;
        const sy = (ty * TILE - originY) * scale;
        if (!bmp) {
          missing++;
          ctx.fillStyle = "#e6e3dc";
          ctx.fillRect(sx, sy, size + 1, size + 1);
          continue;
        }
        ctx.drawImage(bmp, sx, sy, size + 1, size + 1);
        drawn++;
      }
    }
    this.tiles.prune(wanted);
    this.lastTileInfo = { z, drawn, missing };
    if (drawn === 0 && missing > 0) {
      const text = "\u5E95\u56FE\u52A0\u8F7D\u5931\u8D25 \xB7 \u68C0\u67E5\u7F51\u7EDC\u8FDE\u63A5";
      ctx.font = "13px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const tw = ctx.measureText(text).width;
      ctx.fillStyle = "rgba(255,255,255,0.86)";
      ctx.fillRect(this.w / 2 - tw / 2 - 14, this.h / 2 - 16, tw + 28, 32);
      ctx.fillStyle = "#8a5a2b";
      ctx.fillText(text, this.w / 2, this.h / 2);
    }
  }
  /** 缩放 → 聚合层级（1=国家/大区，2=省，3=市，0=不聚合） */
  tierForZoom(z) {
    if (z < 4) return 1;
    if (z < 6.6) return 2;
    if (z < 9.5) return 3;
    return 0;
  }
  seg(p, tier) {
    const parts = (p.hierarchy || "").split("/").map((s) => s.trim()).filter(Boolean);
    return parts[tier - 1] || "";
  }
  /** 当前缩放对应的有效层级：这一层没人写就往粗一层退 */
  effectiveTier(places) {
    let t = this.tierForZoom(this.zoom);
    while (t > 0) {
      if (places.some((p) => this.seg(p, t))) return t;
      t--;
    }
    return 0;
  }
  /** 图片世界：把底图铺在 z=0 的世界平面上，其余渲染逻辑完全复用 */
  drawWorldImage(ctx) {
    const z = Math.max(0, Math.min(3, Math.round(this.zoom)));
    const scale = Math.pow(2, this.zoom - z);
    const size = TILE * Math.pow(2, z) * scale;
    const originX = lngToWorldX(this.center.lng, z) - this.w / 2 / scale;
    const originY = latToWorldY(this.center.lat, z) - this.h / 2 / scale;
    const sx = (0 - originX) * scale;
    const sy = (0 - originY) * scale;
    ctx.fillStyle = "#1f1d1a";
    ctx.fillRect(0, 0, this.w, this.h);
    if (this.worldImage) {
      ctx.drawImage(this.worldImage, sx, sy, size, size);
    } else {
      ctx.fillStyle = "#2b2926";
      ctx.fillRect(sx, sy, size, size);
      ctx.strokeStyle = "rgba(255,255,255,0.18)";
      ctx.lineWidth = 1;
      for (let i = 1; i < 10; i++) {
        const gx = sx + size * i / 10;
        const gy = sy + size * i / 10;
        ctx.beginPath();
        ctx.moveTo(gx, sy);
        ctx.lineTo(gx, sy + size);
        ctx.moveTo(sx, gy);
        ctx.lineTo(sx + size, gy);
        ctx.stroke();
      }
      ctx.fillStyle = "rgba(255,255,255,0.5)";
      ctx.font = "13px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("\u672A\u914D\u7F6E\u5E95\u56FE \xB7 \u5728\u8BBE\u7F6E\u91CC\u586B\u56FE\u7247\u8DEF\u5F84", sx + size / 2, sy + size / 2);
    }
    ctx.strokeStyle = "rgba(255,255,255,0.25)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(sx, sy, size, size);
    this.lastTileInfo = { z, drawn: this.worldImage ? 1 : 0, missing: 0 };
  }
  /** 简图：陆地、省界、国界、省名、经纬网、比例尺。无道路无注记，不联网 */
  drawOutline(ctx) {
    var _a, _b, _c, _d;
    ctx.fillStyle = "#e8eff5";
    ctx.fillRect(0, 0, this.w, this.h);
    const o = this.outline;
    if (!o) {
      void this.ensureOutline();
      ctx.fillStyle = "#8b9098";
      ctx.font = "13px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("\u8F6E\u5ED3\u6570\u636E\u52A0\u8F7D\u4E2D\u2026", this.w / 2, this.h / 2);
      this.lastTileInfo = { z: this.zoom, drawn: 1, missing: 0 };
      return;
    }
    const scale = Math.pow(2, this.zoom);
    const ox = this.w / 2 - lngToWorldX(this.center.lng, 0) * scale;
    const oy = this.h / 2 - latToWorldY(this.center.lat, 0) * scale;
    const copies = visibleWorldCopies(
      lngToWorldX(this.center.lng, 0) - this.w / 2 / scale,
      lngToWorldX(this.center.lng, 0) + this.w / 2 / scale
    );
    const focus = this.plugin.settings.focus;
    const fc = focus.country;
    const fa = focus.admin1;
    const lv = this.plugin.settings.outlineLevels;
    if (fa) {
      const prov = (_a = this.outline) == null ? void 0 : _a.provinces.find((p) => p.name === fa);
      const foreign = fc && fc !== "\u4E2D\u56FD" ? (_b = this.worldAdmin1) == null ? void 0 : _b.byKey.get(`${fc}/${fa}`) : void 0;
      const path = (_c = prov == null ? void 0 : prov.path) != null ? _c : foreign == null ? void 0 : foreign.path;
      if (this.plugin.settings.outlineGraticule) this.drawGraticule(ctx);
      if (path) {
        for (const k of copies) {
          ctx.save();
          ctx.translate(ox + k * TILE * scale, oy);
          ctx.scale(scale, scale);
          ctx.lineJoin = "round";
          ctx.fillStyle = "#f8f6f0";
          ctx.fill(path, "evenodd");
          ctx.strokeStyle = "#8d8474";
          ctx.lineWidth = 1.6 / scale;
          ctx.stroke(path);
          if (lv.admin3 && this.admin3) {
            const pr = this.admin3.find((x) => x.name === fa);
            if (pr) {
              ctx.save();
              ctx.clip(path, "evenodd");
              ctx.strokeStyle = "rgba(150,142,126,0.22)";
              ctx.lineWidth = 0.5 / scale;
              ctx.stroke(pr.path);
              ctx.restore();
            }
          }
          if (lv.admin2) {
            if (!this.admin2 && !this.admin2Loading) void this.ensureAdmin2();
            if (this.admin2) {
              ctx.save();
              ctx.clip(path, "evenodd");
              ctx.strokeStyle = "rgba(150,142,126,0.3)";
              ctx.lineWidth = 0.8 / scale;
              ctx.stroke(this.admin2.path);
              ctx.restore();
            }
          }
          ctx.restore();
        }
      }
      if (this.plugin.settings.outlineScaleBar) this.drawScaleBar(ctx);
      this.lastTileInfo = { z: this.zoom, drawn: 1, missing: 0 };
      return;
    }
    if (fc && fc !== "\u4E2D\u56FD") {
      const c = (_d = this.world) == null ? void 0 : _d.byName.get(fc);
      if (this.plugin.settings.outlineGraticule) this.drawGraticule(ctx);
      if (c) {
        for (const k of copies) {
          ctx.save();
          ctx.translate(ox + k * TILE * scale, oy);
          ctx.scale(scale, scale);
          ctx.lineJoin = "round";
          ctx.fillStyle = "#f8f6f0";
          ctx.fill(c.path, "evenodd");
          ctx.strokeStyle = "#8d8474";
          ctx.lineWidth = 1.6 / scale;
          ctx.stroke(c.path);
          if (lv.admin1 && this.worldAdmin1) {
            ctx.save();
            ctx.clip(c.path, "evenodd");
            ctx.strokeStyle = "rgba(120,113,98,0.55)";
            ctx.lineWidth = 1.1 / scale;
            for (const a of this.worldAdmin1.byKey.values()) {
              if (a.country === fc) ctx.stroke(a.path);
            }
            ctx.restore();
          }
          ctx.restore();
        }
      }
      if (this.plugin.settings.outlineScaleBar) this.drawScaleBar(ctx);
      this.lastTileInfo = { z: this.zoom, drawn: 1, missing: 0 };
      return;
    }
    const pxPerDeg = 256 * Math.pow(2, this.zoom) / 360;
    const spanLng = this.w / pxPerDeg;
    const bottomLat = worldYToLat(latToWorldY(this.center.lat, 0) + this.h / 2 / Math.pow(2, this.zoom), 0);
    const showInset = this.plugin.settings.outlineInset !== false && !this.currentWorld && spanLng > 45 && spanLng < 120 && // 世界视角（跨度几百上千度）不裁，否则整条南半球被切掉
    bottomLat < 20 && !fa && // 聚焦到省时不裁不出小图
    // 中国得真在画面里：跨 180° 后用最短差值判断，中心拖到太平洋时不出小图
    lngBoxVisible(this.center.lng, spanLng / 2, [
      o.boundsMain.minLng,
      o.boundsMain.minLat,
      o.boundsMain.maxLng,
      o.boundsMain.maxLat
    ]);
    const cutY = oy + latToWorldY(17.5, 0) * scale;
    if (showInset) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, this.w, Math.max(0, Math.min(this.h, cutY)));
      ctx.clip();
    }
    const lv0 = this.plugin.settings.outlineLevels;
    const anyLevel = lv0.continent || lv0.country || lv0.admin1 || lv0.admin2 || lv0.admin3;
    if (!this.currentWorld && !fc && (lv0.continent || lv0.country) && this.zoom <= 7) {
      if (!this.world && !this.worldLoading) void this.ensureWorld();
      const wd = this.world;
      if (wd) {
        const halfLng = this.w / 2 / pxPerDeg;
        const zs = Math.pow(2, this.zoom);
        const maxLat = worldYToLat(latToWorldY(this.center.lat, 0) - this.h / 2 / zs, 0);
        const minLat = worldYToLat(latToWorldY(this.center.lat, 0) + this.h / 2 / zs, 0);
        for (const k of copies) {
          ctx.save();
          ctx.translate(ox + k * TILE * scale, oy);
          ctx.scale(scale, scale);
          ctx.lineJoin = "round";
          ctx.fillStyle = "#f8f6f0";
          ctx.fill(wd.land, "evenodd");
          if (lv0.continent) {
            ctx.strokeStyle = "#c9c2b4";
            ctx.lineWidth = 0.9 / scale;
            ctx.stroke(wd.land);
          }
          if (lv0.country) {
            ctx.strokeStyle = "rgba(150,142,126,0.55)";
            ctx.lineWidth = 0.8 / scale;
            for (const c of wd.countries) {
              const [, b, , y2] = c.box;
              if (!lngBoxVisible(this.center.lng, halfLng, c.box)) continue;
              if (y2 < minLat || b > maxLat) continue;
              ctx.stroke(c.path);
            }
          }
          ctx.restore();
        }
      }
    }
    if (anyLevel) {
      for (const k of copies) {
        ctx.save();
        ctx.translate(ox + k * TILE * scale, oy);
        ctx.scale(scale, scale);
        ctx.lineJoin = "round";
        ctx.fillStyle = "#f8f6f0";
        ctx.fill(o.all, "evenodd");
        ctx.restore();
      }
    }
    if (this.plugin.settings.outlineGraticule) this.drawGraticule(ctx);
    for (const k of copies) {
      ctx.save();
      ctx.translate(ox + k * TILE * scale, oy);
      ctx.scale(scale, scale);
      ctx.lineJoin = "round";
      if (lv.admin1) {
        ctx.strokeStyle = "rgba(150,142,126,0.42)";
        ctx.lineWidth = 0.7 / scale;
        for (const p of o.provinces) ctx.stroke(p.path);
      }
      if (lv.admin3 && this.zoom >= 7) {
        if (!this.admin3 && !this.admin3Loading) void this.ensureAdmin3();
        if (this.admin3) {
          const halfLng3 = this.w / 2 / pxPerDeg;
          const zs3 = Math.pow(2, this.zoom);
          const maxLat3 = worldYToLat(latToWorldY(this.center.lat, 0) - this.h / 2 / zs3, 0);
          const minLat3 = worldYToLat(latToWorldY(this.center.lat, 0) + this.h / 2 / zs3, 0);
          ctx.strokeStyle = "rgba(150,142,126,0.22)";
          ctx.lineWidth = 0.5 / scale;
          for (const pr of this.admin3) {
            const [, b, , y2] = pr.box;
            if (!lngBoxVisible(this.center.lng, halfLng3, pr.box)) continue;
            if (y2 < minLat3 || b > maxLat3) continue;
            ctx.stroke(pr.path);
          }
        }
      }
      if (lv.admin2 && this.zoom >= 5.5) {
        if (!this.admin2 && !this.admin2Loading) void this.ensureAdmin2();
        if (this.admin2) {
          ctx.strokeStyle = "rgba(150,142,126,0.28)";
          ctx.lineWidth = 0.6 / scale;
          ctx.stroke(this.admin2.path);
        }
      }
      if (lv.country) {
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 3.4 / scale;
        ctx.stroke(o.country);
        ctx.strokeStyle = "#8d8474";
        ctx.lineWidth = 1.7 / scale;
        ctx.stroke(o.country);
      } else if (lv.admin1) {
        ctx.strokeStyle = "#a49b8b";
        ctx.lineWidth = 1.1 / scale;
        ctx.stroke(o.country);
      }
      ctx.restore();
    }
    if (lv.admin1 && this.plugin.settings.outlineLabels) this.drawProvinceLabels(ctx);
    if (showInset) ctx.restore();
    if (this.plugin.settings.outlineScaleBar) this.drawScaleBar(ctx, showInset);
    if (showInset && lv.country) drawSouthSeaInset(ctx, o, this.w, this.h);
    this.lastTileInfo = { z: this.zoom, drawn: 1, missing: 0 };
  }
  /** 球模式：整颗地球（正交投影）。center/zoom 与平面同语义——
   *  R = 256·2^z/2π，相机正下方的地面尺度与 Mercator 一致，第三期做
   *  球↔平面自动过渡时不需要在切换瞬间修正相机。 */
  drawGlobe(ctx) {
    var _a, _b, _c;
    const cam = this.globeCam();
    const o = this.outline;
    if (!o) {
      void this.ensureOutline();
      ctx.fillStyle = "#8b9098";
      ctx.font = "13px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("\u8F6E\u5ED3\u6570\u636E\u52A0\u8F7D\u4E2D\u2026", this.w / 2, this.h / 2);
      this.lastTileInfo = { z: this.zoom, drawn: 1, missing: 0 };
      return;
    }
    const lv = this.plugin.settings.outlineLevels;
    const focus = this.plugin.settings.focus;
    const fc = focus.country;
    const fa = focus.admin1;
    if (fa) {
      const prov = o.provinces.find((p) => p.name === fa);
      const foreign = fc && fc !== "\u4E2D\u56FD" ? (_a = this.worldAdmin1) == null ? void 0 : _a.byKey.get(`${fc}/${fa}`) : void 0;
      const rings = (_b = prov == null ? void 0 : prov.rings) != null ? _b : foreign == null ? void 0 : foreign.rings;
      if (this.plugin.settings.outlineGraticule) this.drawGlobeGraticule(ctx, cam);
      if (rings) {
        ctx.save();
        ctx.fillStyle = "#f8f6f0";
        ctx.strokeStyle = "#8d8474";
        ctx.lineWidth = 1.6;
        ctx.lineJoin = "round";
        ctx.beginPath();
        for (const ring of rings) traceGlobeRing(ctx, ring, cam);
        ctx.fill("evenodd");
        ctx.stroke();
        ctx.restore();
      }
      this.lastTileInfo = { z: this.zoom, drawn: 1, missing: 0 };
      return;
    }
    if (fc && fc !== "\u4E2D\u56FD") {
      const c = (_c = this.world) == null ? void 0 : _c.byName.get(fc);
      if (this.plugin.settings.outlineGraticule) this.drawGlobeGraticule(ctx, cam);
      if (c) {
        ctx.save();
        ctx.fillStyle = "#f8f6f0";
        ctx.strokeStyle = "#8d8474";
        ctx.lineWidth = 1.6;
        ctx.lineJoin = "round";
        ctx.beginPath();
        for (const ring of c.rings) traceGlobeRing(ctx, ring, cam);
        ctx.fill("evenodd");
        ctx.stroke();
        if (lv.admin1 && this.worldAdmin1) {
          ctx.strokeStyle = "rgba(120,113,98,0.55)";
          ctx.lineWidth = 1.1;
          for (const a of this.worldAdmin1.byKey.values()) {
            if (a.country !== fc) continue;
            ctx.beginPath();
            for (const ring of a.rings) traceGlobeRing(ctx, ring, cam);
            ctx.stroke();
          }
        }
        ctx.restore();
      }
      this.lastTileInfo = { z: this.zoom, drawn: 1, missing: 0 };
      return;
    }
    if ((lv.continent || lv.country) && this.zoom <= 7) {
      if (!this.world && !this.worldLoading) void this.ensureWorld();
      const wd = this.world;
      if (wd) {
        ctx.save();
        ctx.fillStyle = "#f8f6f0";
        ctx.beginPath();
        for (const ring of wd.landRings) traceGlobeRing(ctx, ring, cam);
        ctx.fill("evenodd");
        if (lv.continent) {
          ctx.strokeStyle = "#c9c2b4";
          ctx.lineWidth = 0.9;
          ctx.stroke();
        }
        if (lv.country) {
          ctx.strokeStyle = "rgba(150,142,126,0.55)";
          ctx.lineWidth = 0.8;
          for (const c of wd.countries) {
            if (!globeBoxVisible(cam, c.box)) continue;
            ctx.beginPath();
            for (const ring of c.rings) traceGlobeRing(ctx, ring, cam);
            ctx.stroke();
          }
        }
        ctx.restore();
      }
    }
    if (lv.country || lv.admin1 || lv.admin2 || lv.admin3) {
      ctx.save();
      ctx.fillStyle = "#f8f6f0";
      ctx.beginPath();
      for (const ring of o.countryRings) traceGlobeRing(ctx, ring, cam);
      ctx.fill("evenodd");
      ctx.restore();
    }
    if (this.plugin.settings.outlineGraticule) this.drawGlobeGraticule(ctx, cam);
    if (lv.admin1) {
      ctx.save();
      ctx.strokeStyle = "rgba(150,142,126,0.42)";
      ctx.lineWidth = 0.7;
      ctx.lineJoin = "round";
      for (const p of o.provinces) {
        ctx.beginPath();
        for (const ring of p.rings) traceGlobeRing(ctx, ring, cam);
        ctx.stroke();
      }
      ctx.restore();
    }
    if (lv.admin2 && this.zoom >= 5.5) {
      if (!this.admin2 && !this.admin2Loading) void this.ensureAdmin2();
      if (this.admin2) {
        ctx.save();
        ctx.strokeStyle = "rgba(150,142,126,0.28)";
        ctx.lineWidth = 0.6;
        ctx.lineJoin = "round";
        ctx.beginPath();
        for (const ring of this.admin2.rings) traceGlobeRing(ctx, ring, cam);
        ctx.stroke();
        ctx.restore();
      }
    }
    if (lv.country || lv.admin1) {
      ctx.save();
      ctx.lineJoin = "round";
      ctx.beginPath();
      for (const ring of o.countryRings) traceGlobeRing(ctx, ring, cam);
      if (lv.country) {
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 3.4;
        ctx.stroke();
        ctx.strokeStyle = "#8d8474";
        ctx.lineWidth = 1.7;
      } else {
        ctx.strokeStyle = "#a49b8b";
        ctx.lineWidth = 1.1;
      }
      ctx.stroke();
      ctx.restore();
    }
    if (lv.admin1 && this.plugin.settings.outlineLabels) this.drawProvinceLabels(ctx);
    this.lastTileInfo = { z: this.zoom, drawn: 1, missing: 0 };
  }
  /** 球面经纬网：与平面那套（直线、10°）不同，按 30° 采样成折线，过地平线自然断开 */
  drawGlobeGraticule(ctx, cam) {
    ctx.save();
    ctx.strokeStyle = "rgba(118,114,102,0.12)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    globeGraticule(ctx, cam);
    ctx.stroke();
    ctx.restore();
  }
  /** 每 10° 一条，极淡 */
  /** 覆盖物都只要「尺寸 + 投影」，实现放 overlay.ts，网页版图志也能复用 */
  frame() {
    return {
      w: this.w,
      h: this.h,
      zoom: this.zoom,
      project: (lng, lat) => this.project({ gLng: lng, gLat: lat })
    };
  }
  drawGraticule(ctx) {
    drawGraticule(ctx, this.frame());
  }
  /** 省名：按面积从大到小放，放不下就跳过 */
  drawProvinceLabels(ctx) {
    var _a;
    const o = this.outline;
    if (!o) return;
    drawProvinceLabels(ctx, this.frame(), o.provinces, {
      dim: ((_a = this.player) == null ? void 0 : _a.playing) ? 0.3 : 1,
      markers: this.plugin.index.visible(this.hidden)
    });
  }
  /** 左下角比例尺，长度取 1/2/5 ×10ⁿ 公里 */
  drawScaleBar(ctx, alignRight = false) {
    drawScaleBar(ctx, this.frame(), this.center.lat, alignRight);
  }
  drawMarkers(ctx) {
    var _a;
    const places = this.plugin.index.visible(this.hidden);
    this.lastMarkerInfo = {
      mode: places.length ? "idle" : "empty",
      drawn: 0,
      clusters: 0,
      tier: 0,
      ungrouped: 0
    };
    this.bubbles = [];
    if (places.length === 0) return;
    const tier = this.effectiveTier(places);
    this.lastMarkerInfo.tier = tier;
    if (tier === 0 || ((_a = this.player) == null ? void 0 : _a.playing) || this.year != null) {
      this.lastMarkerInfo.mode = "point";
      for (const p of places) {
        if (this.stillExport && this.year != null && !this.aliveAt(p, this.year)) continue;
        this.drawPoint(ctx, p, this.project(p));
      }
      return;
    }
    this.lastMarkerInfo.mode = "group";
    this.drawGroups(ctx, places, tier);
  }
  /** 取该地点在当前 playhead 下的动画属性：presence（透明度/缩放）与 emphasis（光环）混合 */
  propsFor(p) {
    if (this.stillExport) return NEUTRAL;
    const out = this.propsA;
    const y = this.year;
    if (y == null || !Number.isFinite(y) || !this.timeMap) return blend(out);
    const tr = this.trackFor(p);
    const em = this.emphasisFor(p);
    if (!tr && !em) return blend(out);
    const pres = this.propsB;
    if (tr) sampleTrack(tr, y, pres);
    else Object.assign(pres, NEUTRAL);
    const emph = this.propsC;
    if (em) sampleTrack(em, y, emph);
    else Object.assign(emph, NEUTRAL);
    return blend(out, pres, emph);
  }
  /** 饱和度：1 原色，0 全灰 */
  satColor(hex, sat) {
    return desaturate(hex, sat);
  }
  drawPoint(ctx, p, s) {
    var _a, _b;
    if (s.visible === false) return;
    if (s.x < -20 || s.y < -20 || s.x > this.w + 20 || s.y > this.h + 20) return;
    const isDragging = this.draggingPlace && this.draggingPlace.id === p.id && this.dragCoord;
    const dragged = isDragging ? this.project({ gLng: this.dragCoord.lng, gLat: this.dragCoord.lat }) : null;
    if (isDragging && (!dragged || dragged.visible === false)) return;
    const pos = dragged != null ? dragged : s;
    const a = this.propsFor(p);
    const alpha = isDragging ? 1 : a.opacity;
    if (alpha <= 4e-3) return;
    const iconName = p.icon && iconPath(p.icon) ? p.icon : this.plugin.settings.markerIcons ? iconForLayer(p.layer) : "";
    const drew = drawMarker(ctx, {
      x: pos.x,
      y: pos.y,
      color: desaturate(this.colorOf(p.layer), a.saturate),
      alpha,
      scale: a.scale,
      lift: a.lift,
      aura: a.aura,
      auraAlpha: a.auraAlpha,
      weight: (_a = p.weight) != null ? _a : 1,
      icon: iconName ? iconPath(iconName) : null,
      selected: !!(this.selected && this.selected.id === p.id),
      dragging: !!isDragging,
      auraEnabled: !((_b = this.player) == null ? void 0 : _b.degraded)
    });
    if (drew) this.lastMarkerInfo.drawn++;
  }
  /** 按层级分段聚合：同省的合成一个带名字的气泡 */
  drawGroups(ctx, places, tier) {
    const y = this.year;
    const groups = /* @__PURE__ */ new Map();
    const rest = [];
    for (const p of places) {
      const k = this.seg(p, tier);
      if (!k) {
        rest.push(p);
        continue;
      }
      const arr = groups.get(k) || [];
      arr.push(p);
      groups.set(k, arr);
    }
    for (const [key, arr] of groups) {
      let sx = 0;
      let sy = 0;
      let nVis = 0;
      for (const p of arr) {
        const s = this.project(p);
        if (s.visible === false) continue;
        sx += s.x;
        sy += s.y;
        nVis++;
      }
      if (nVis === 0) continue;
      const cx = sx / nVis;
      const cy = sy / nVis;
      if (arr.length === 1) {
        this.drawPoint(ctx, arr[0], { x: cx, y: cy });
        continue;
      }
      let op = 0;
      let n = 0;
      const aliveArr = [];
      for (const q of arr) {
        const o = this.opacityAt(q, y);
        if (o > op) op = o;
        if (o > 0.5) {
          n++;
          aliveArr.push(q);
        }
      }
      if (op <= 4e-3) continue;
      const counts = /* @__PURE__ */ new Map();
      for (const p of n > 0 ? aliveArr : arr) counts.set(p.layer, (counts.get(p.layer) || 0) + 1);
      let layer = arr[0].layer;
      let best = 0;
      for (const [k, v] of counts) {
        if (v > best) {
          best = v;
          layer = k;
        }
      }
      const color = this.colorOf(layer);
      const r = Math.min(26, 11 + Math.sqrt(Math.max(1, n)) * 3.2);
      ctx.save();
      ctx.globalAlpha = op;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = n > 0 ? "rgba(255,255,255,0.9)" : "rgba(150,148,142,0.25)";
      ctx.fill();
      ctx.lineWidth = n > 0 ? 1.2 : 1;
      ctx.strokeStyle = n > 0 ? this.hexA(color, 0.9) : "rgba(150,148,142,0.5)";
      ctx.stroke();
      ctx.fillStyle = n > 0 ? color : "rgba(90,90,88,0.75)";
      ctx.font = `600 ${Math.min(12, r * 0.92)}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(n > 0 ? n : arr.length), cx, cy + 0.5);
      ctx.font = "500 12px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(255,255,255,0.92)";
      ctx.strokeText(key, cx, cy + r + 3);
      ctx.fillStyle = n > 0 ? "#2c2c2a" : "rgba(90,90,88,0.8)";
      ctx.fillText(key, cx, cy + r + 3);
      ctx.restore();
      this.bubbles.push({ x: cx, y: cy, r, key, places: arr });
      this.lastMarkerInfo.drawn++;
    }
    for (const p of rest) this.drawPoint(ctx, p, this.project(p));
    this.lastMarkerInfo.clusters = this.bubbles.length;
    this.lastMarkerInfo.ungrouped = rest.length;
  }
  drawHud(ctx) {
    if (this.exportingFrames) return;
    const n = this.plugin.index.visible(this.hidden).length;
    const yearPart = this.year == null ? "" : ` \xB7 ${this.yearText(this.year)}`;
    const t = this.lastTileInfo;
    const offline = t.drawn === 0 && t.missing > 0 ? " \xB7 \u5E95\u56FE\u79BB\u7EBF" : "";
    const basePart = this.currentWorld || this.basemap === "outline" ? "" : ` \xB7 \u74E6\u7247 ${t.drawn}/${t.drawn + t.missing}${offline}`;
    this.hudEl.setText(`${n} \u4E2A\u5730\u70B9${yearPart} \xB7 \u7F29\u653E ${this.zoom.toFixed(1)}${basePart}`);
    ctx.font = "11px system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "bottom";
    if (this.renderingPlate) return;
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    const credit = this.currentWorld ? `\u65B9\u8206 \xB7 ${this.currentWorld}` : this.basemap === "outline" ? "\u8FB9\u754C\u6570\u636E DataV.GeoAtlas \xB7 \u65B9\u8206" : "\xA9 \u9AD8\u5FB7\u5730\u56FE \xB7 \u65B9\u8206";
    ctx.fillText(credit, 10, this.h - 6);
  }
  hexA(hex, a) {
    return withAlpha(hex, a);
  }
  // ---------- 交互 ----------
  bindEvents() {
    const c = this.canvas;
    c.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      const rect = c.getBoundingClientRect();
      const hit = this.hitTest(ev.clientX - rect.left, ev.clientY - rect.top);
      this.dragging = true;
      this.moved = false;
      this.lastPointer = { x: ev.clientX, y: ev.clientY };
      this.dragMode = hit ? "place" : "pan";
      this.draggingPlace = hit;
      this.dragCoord = hit ? { lat: hit.gLat, lng: hit.gLng } : null;
      c.setPointerCapture(ev.pointerId);
      c.addClass("is-dragging");
    });
    c.addEventListener("pointermove", (ev) => {
      const rect = c.getBoundingClientRect();
      const mx = ev.clientX - rect.left;
      const my = ev.clientY - rect.top;
      if (!this.dragging) {
        const over = this.hitTest(mx, my);
        c.toggleClass("is-over-marker", !!over);
        return;
      }
      const dx = ev.clientX - this.lastPointer.x;
      const dy = ev.clientY - this.lastPointer.y;
      if (Math.abs(dx) + Math.abs(dy) > 2) this.moved = true;
      if (this.moved) this.interactions++;
      this.lastPointer = { x: ev.clientX, y: ev.clientY };
      if (this.dragMode === "place" && this.draggingPlace) {
        const p = this.unproject(mx, my);
        if (!p) return;
        this.dragCoord = { lat: p.lat, lng: p.lng };
        this.hudEl.setText(
          `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)} \xB7 \u677E\u624B\u5199\u56DE\u7B14\u8BB0`
        );
        this.invalidate();
        return;
      }
      if (this.globeActive) {
        const c2 = rotateCamera(this.center, dx, dy, globeRadius(this.zoom));
        this.center = { lng: c2.lng, lat: c2.lat };
        this.invalidate();
        return;
      }
      const z = Math.round(this.zoom);
      const scale = Math.pow(2, this.zoom - z);
      const wx = lngToWorldX(this.center.lng, z) - dx / scale;
      const wy = latToWorldY(this.center.lat, z) - dy / scale;
      this.center = { lng: wrapLng(worldXToLng(wx, z)), lat: worldYToLat(wy, z) };
      this.invalidate();
    });
    const end = (ev) => {
      if (!this.dragging) return;
      this.dragging = false;
      c.removeClass("is-dragging");
      try {
        c.releasePointerCapture(ev.pointerId);
      } catch (e) {
      }
      if (this.dragMode === "place" && this.draggingPlace && this.dragCoord && this.moved) {
        void this.commitPlaceCoord(this.draggingPlace, this.dragCoord.lat, this.dragCoord.lng);
        this.dragMode = "none";
        this.draggingPlace = null;
        this.dragCoord = null;
        return;
      }
      this.dragMode = "none";
      this.draggingPlace = null;
      this.dragCoord = null;
      if (!this.moved) this.handleClick(ev);
    };
    c.addEventListener("pointerup", end);
    c.addEventListener("pointercancel", end);
    c.addEventListener("contextmenu", (ev) => {
      ev.preventDefault();
      const rect = c.getBoundingClientRect();
      const p = this.unproject(ev.clientX - rect.left, ev.clientY - rect.top);
      if (!p) return;
      let lat = p.lat;
      let lng = p.lng;
      if (!this.currentWorld) [lng, lat] = gcj02ToWgs84(p.lng, p.lat);
      const menu = new import_obsidian5.Menu();
      menu.addItem(
        (i) => i.setTitle("\u5728\u6B64\u65B0\u5EFA\u5730\u70B9").setIcon("map-pin").onClick(() => this.openNewPlaceModal(lat, lng))
      );
      menu.addItem(
        (i) => i.setTitle("\u590D\u5236\u5750\u6807").setIcon("clipboard").onClick(() => {
          void navigator.clipboard.writeText(`${lat.toFixed(5)}, ${lng.toFixed(5)}`);
          new import_obsidian5.Notice("\u5DF2\u590D\u5236\u5750\u6807");
        })
      );
      menu.showAtPosition({ x: ev.clientX, y: ev.clientY });
    });
    c.addEventListener(
      "wheel",
      (ev) => {
        ev.preventDefault();
        const rect = c.getBoundingClientRect();
        const mx = ev.clientX - rect.left;
        const my = ev.clientY - rect.top;
        const before = this.unproject(mx, my);
        const dz = -ev.deltaY * 22e-4;
        this.interactions++;
        this.zoom = clamp(this.zoom + dz, this.minZoom, this.maxZoom);
        const after = this.unproject(mx, my);
        if (before && after) {
          this.center = {
            lng: wrapLng(this.center.lng + deltaLng(after.lng, before.lng)),
            lat: this.center.lat + (before.lat - after.lat)
          };
        }
        this.invalidate();
      },
      { passive: false }
    );
    c.addEventListener("dblclick", (ev) => {
      const rect = c.getBoundingClientRect();
      const mx = ev.clientX - rect.left;
      const my = ev.clientY - rect.top;
      const p = this.unproject(mx, my);
      if (!p) return;
      this.animateTo(p, clamp(this.zoom + 1.4, this.minZoom, this.maxZoom), 260);
    });
  }
  hitTest(mx, my) {
    if (this.bubbles.length > 0 || this.effectiveTier(this.plugin.index.visible(this.hidden)) > 0) return null;
    const places = this.plugin.index.visible(this.hidden);
    let best = null;
    let bestD = 13;
    for (const p of places) {
      const s = this.project(p);
      if (s.visible === false) continue;
      const d = Math.hypot(s.x - mx, s.y - my);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }
  handleClick(ev) {
    const rect = this.canvas.getBoundingClientRect();
    const mx = ev.clientX - rect.left;
    const my = ev.clientY - rect.top;
    const bubble = this.bubbles.find((b) => Math.hypot(b.x - mx, b.y - my) <= b.r + 4);
    if (bubble) {
      this.fitToPlaces(bubble.places);
      return;
    }
    const hit = this.hitTest(mx, my);
    if (!hit && this.pinned) return;
    this.select(hit);
  }
  select(p) {
    this.selected = p;
    this.invalidate();
    if (!p) {
      this.previewEl.empty();
      return;
    }
    void this.renderPreview(p);
  }
  flyNext() {
    const places = this.plugin.index.visible(this.hidden);
    if (places.length === 0) return null;
    this.cursor = (this.cursor + 1) % places.length;
    const p = places[this.cursor];
    this.animateTo({ lng: p.gLng, lat: p.gLat }, Math.max(11.5, this.zoom), 460);
    this.select(p);
    return p.title;
  }
  async renderPreview(p) {
    const el = this.previewEl;
    el.empty();
    const head = el.createDiv({ cls: "fy-preview-head" });
    const dot = head.createDiv({ cls: "fy-dot" });
    dot.style.background = this.colorOf(p.layer);
    head.createSpan({ cls: "fy-preview-title", text: p.label || p.title });
    const chips = el.createDiv({ cls: "fy-chips" });
    chips.createSpan({ cls: "fy-chip", text: p.layer });
    if (p.label && p.label !== p.title) chips.createSpan({ cls: "fy-chip", text: `\u6765\u81EA\u300A${p.title}\u300B` });
    if (p.hierarchy) chips.createSpan({ cls: "fy-chip", text: p.hierarchy });
    if (p.start != null) {
      chips.createSpan({ cls: "fy-chip", text: formatSpan(p.start, p.end) });
    }
    chips.createSpan({ cls: "fy-chip fy-chip-mono", text: `${p.lat.toFixed(4)}, ${p.lng.toFixed(4)}` });
    if (p.crs === "gcj02") chips.createSpan({ cls: "fy-chip", text: "GCJ-02" });
    if (this.year != null) {
      const alive = this.aliveAt(p, this.year);
      chips.createSpan({
        cls: alive ? "fy-chip fy-chip-ok" : "fy-chip fy-chip-dim",
        text: alive ? `${this.yearText(this.year)}\u65F6\u5B58\u5728` : `${this.yearText(this.year)}\u65F6\u5C1A\u4E0D\u5B58\u5728`
      });
    }
    const body = el.createDiv({ cls: "fy-preview-body markdown-rendered" });
    const file = this.app.vault.getAbstractFileByPath(p.path);
    if (file instanceof import_obsidian5.TFile) {
      const raw = await this.app.vault.cachedRead(file);
      const text = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
      await import_obsidian5.MarkdownRenderer.render(this.app, text, body, p.path, this);
    }
    const actions = el.createDiv({ cls: "fy-preview-actions" });
    const open = actions.createEl("button", { cls: "fy-btn", text: "\u6253\u5F00\u7B14\u8BB0" });
    open.onclick = () => {
      if (file instanceof import_obsidian5.TFile) void this.app.workspace.getLeaf(true).openFile(file);
    };
    const focus = actions.createEl("button", { cls: "fy-btn", text: "\u5C45\u4E2D" });
    focus.onclick = () => this.animateTo({ lng: p.gLng, lat: p.gLat }, Math.max(this.zoom, 11), 320);
    const pin = actions.createEl("button", {
      cls: this.pinned ? "fy-btn is-active" : "fy-btn",
      text: this.pinned ? "\u5DF2\u9489\u4F4F" : "\u9489\u4F4F"
    });
    pin.onclick = () => {
      this.pinned = !this.pinned;
      pin.setText(this.pinned ? "\u5DF2\u9489\u4F4F" : "\u9489\u4F4F");
      pin.toggleClass("is-active", this.pinned);
    };
  }
  // ---------- 编辑 ----------
  openNewPlaceModal(lat, lng) {
    const layers = this.plugin.index.stats.layers.map((l) => l.name);
    const coordText = this.currentWorld ? `${(lngToWorldX(lng, 0) / TILE * 100).toFixed(1)}%, ${(latToWorldY(lat, 0) / TILE * 100).toFixed(1)}%` : void 0;
    new NewPlaceModal(this.app, {
      lat,
      lng,
      coordText,
      layers,
      defaultLayer: this.plugin.settings.defaultLayer || layers[0] || "\u672A\u5206\u7C7B",
      onSubmit: (d) => void this.createPlace(lat, lng, d)
    }).open();
  }
  async createPlace(lat, lng, d) {
    const folder = (this.plugin.settings.newNoteFolder || "\u5730\u56FE\u573A\u666F").replace(/\/$/, "");
    if (folder && !await this.app.vault.adapter.exists(folder)) {
      await this.app.vault.adapter.mkdir(folder);
    }
    const safe = d.name.replace(/[\\/:*?"<>|]/g, "_").slice(0, 60) || "\u672A\u547D\u540D\u5730\u70B9";
    let path = folder ? `${folder}/${safe}.md` : `${safe}.md`;
    let i = 2;
    while (await this.app.vault.adapter.exists(path)) {
      path = folder ? `${folder}/${safe} ${i++}.md` : `${safe} ${i++}.md`;
    }
    const lines = ["---", "\u7C7B\u578B: \u5730\u70B9"];
    if (this.currentWorld) {
      const px = lngToWorldX(lng, 0) / TILE * 100;
      const py = latToWorldY(lat, 0) / TILE * 100;
      lines.push(`\u4E16\u754C: ${this.currentWorld}`, `\u4F4D\u7F6E: ${px.toFixed(1)}%, ${py.toFixed(1)}%`);
    } else {
      lines.push(`\u5750\u6807: ${lat.toFixed(5)}, ${lng.toFixed(5)}`);
    }
    lines.push(`\u56FE\u5C42: ${d.layer}`);
    if (d.hierarchy) lines.push(`\u5C42\u7EA7: ${d.hierarchy}`);
    if (d.exists) lines.push(`\u5B58\u5728: ${d.exists}`);
    lines.push("---", "", "");
    await this.app.vault.create(path, lines.join("\n"));
    await new Promise((r) => window.setTimeout(r, 260));
    await this.plugin.rebuildIndex();
    const created = this.plugin.index.places.find((p) => p.path === path);
    if (created) {
      this.select(created);
      this.animateTo({ lng: created.gLng, lat: created.gLat }, Math.max(this.zoom, 12), 320);
    }
    new import_obsidian5.Notice("\u5DF2\u521B\u5EFA\uFF1A" + path);
  }
  /** 命令面板用：在真实地理与自定义世界之间轮换 */
  cycleWorld() {
    const ids = ["", ...(this.plugin.settings.worlds || []).map((w) => w.id)];
    const i = ids.indexOf(this.currentWorld);
    const next = ids[(i + 1) % ids.length];
    const sel = this.contentEl.querySelector(".fy-world-select");
    if (sel) sel.value = next;
    this.setWorld(next);
    new import_obsidian5.Notice("\u65B9\u8206\uFF1A\u5E95\u56FE \u2192 " + (next || "\u771F\u5B9E\u5730\u7406"));
  }
  /** 切换底图世界：空字符串 = 真实地理 */
  setWorld(id) {
    this.currentWorld = id;
    this.plugin.index.activeWorld = id;
    this.worldImage = null;
    this.didFit = false;
    this.selected = null;
    this.previewEl.empty();
    this.refresh();
    if (id) this.fitWorld();
    void this.loadWorldImage();
  }
  /** 设置里改底图模式后调用 */
  applyBasemapMode() {
    const next = this.plugin.settings.basemapMode || "outline";
    if (next === this.basemap) {
      this.invalidate();
      return;
    }
    this.basemap = next;
    if (next === "outline") void this.ensureOutline();
    this.syncBaseBtn();
    this.invalidate();
  }
  /** 设置面板用：注入/清空市级边界（下载或清缓存后调用） */
  setAdmin2(data) {
    this.admin2 = data;
    this.invalidate();
  }
  /** 设置面板用：注入/清空县级边界 */
  setAdmin3(list) {
    this.admin3 = list;
    this.invalidate();
  }
  /** 首次点亮「县」时联网拉一次（约 1 + 34 + 330 次请求），之后走磁盘缓存 */
  async ensureAdmin3() {
    if (this.admin3 || this.admin3Loading) return;
    this.admin3Loading = true;
    const cached = await readAdmin3Cache(this.app);
    if (cached) {
      this.admin3 = cached;
      this.admin3Loading = false;
      this.invalidate();
      return;
    }
    const n = new import_obsidian5.Notice("\u65B9\u8206\uFF1A\u9996\u6B21\u4F7F\u7528\u53BF\u7EA7\u8FB9\u754C\uFF0C\u6B63\u5728\u4E0B\u8F7D\uFF08\u7EA6 10MB\uFF0C\u51E0\u5206\u949F\uFF09\u2026", 0);
    const list = await fetchChinaAdmin3(
      this.app,
      (d, t) => n.setMessage(`\u65B9\u8206\uFF1A\u4E0B\u8F7D\u53BF\u7EA7\u8FB9\u754C ${d}/${t}`)
    );
    n.hide();
    this.admin3Loading = false;
    if (list) {
      this.admin3 = list;
      this.invalidate();
    } else {
      new import_obsidian5.Notice("\u65B9\u8206\uFF1A\u53BF\u7EA7\u8FB9\u754C\u4E0B\u8F7D\u5931\u8D25\uFF0C\u68C0\u67E5\u7F51\u7EDC\u540E\u91CD\u8BD5");
    }
  }
  /** 首次点亮「市」时联网拉一次，之后走磁盘缓存 */
  async ensureWorldAdmin1ForTest() {
    await this.ensureWorldAdmin1();
  }
  async ensureAdmin2() {
    if (this.admin2 || this.admin2Loading) return;
    this.admin2Loading = true;
    const cached = await readAdmin2Cache(this.app);
    if (cached) {
      this.admin2 = cached;
      this.admin2Loading = false;
      this.invalidate();
      return;
    }
    const n = new import_obsidian5.Notice("\u65B9\u8206\uFF1A\u9996\u6B21\u4F7F\u7528\u5E02\u7EA7\u8FB9\u754C\uFF0C\u6B63\u5728\u4E0B\u8F7D\uFF08\u7EA6 4MB\uFF09\u2026", 0);
    const path = await fetchChinaAdmin2(this.app, (d, t) => n.setMessage(`\u65B9\u8206\uFF1A\u4E0B\u8F7D\u5E02\u7EA7\u8FB9\u754C ${d}/${t}`));
    n.hide();
    this.admin2Loading = false;
    if (path) {
      this.admin2 = path;
      this.invalidate();
    } else {
      new import_obsidian5.Notice("\u65B9\u8206\uFF1A\u5E02\u7EA7\u8FB9\u754C\u4E0B\u8F7D\u5931\u8D25\uFF0C\u68C0\u67E5\u7F51\u7EDC\u540E\u91CD\u8BD5");
    }
  }
  async ensureWorld() {
    if (this.world || this.worldLoading) return;
    this.worldLoading = true;
    this.world = await loadWorldOutline(this.app);
    this.worldLoading = false;
    this.invalidate();
  }
  async ensureOutline() {
    if (this.outline) return;
    this.outline = await loadOutline(this.app);
    if (!this.outline) {
      new import_obsidian5.Notice("\u65B9\u8206\uFF1A\u8F6E\u5ED3\u6570\u636E\u7F3A\u5931\uFF08data/china-outline.json\uFF09");
      this.invalidate();
      return;
    }
    if (!this.currentWorld && this.basemap === "outline") this.fitAll(false);
    this.invalidate();
  }
  /** 聚焦第一级：不聚焦 / 中国 / 世界各国 */
  syncFocusCountryOptions() {
    var _a;
    const sel = this.focusCountrySel;
    if (!sel) return;
    sel.empty();
    sel.createEl("option", { value: "", text: "\u805A\u7126\uFF1A\u5168\u56FE" });
    sel.createEl("option", { value: "\u4E2D\u56FD", text: "\u4E2D\u56FD" });
    const names = (((_a = this.world) == null ? void 0 : _a.countries) || []).map((c) => c.name).sort((a, b) => a.localeCompare(b, "zh"));
    for (const n of names) sel.createEl("option", { value: n, text: n });
    sel.value = this.plugin.settings.focus.country || "";
  }
  /** 聚焦第二级：聚焦国家的一级行政区；不聚焦国家时没有意义 */
  syncFocusAdmin1Options() {
    var _a;
    const sel = this.focusAdmin1Sel;
    if (!sel) return;
    const fc = this.plugin.settings.focus.country;
    sel.empty();
    sel.createEl("option", { value: "", text: fc ? "\u5168\u90E8" : "\u5148\u9009\u56FD\u5BB6" });
    if (!fc) {
      sel.disabled = true;
      return;
    }
    sel.disabled = false;
    if (fc === "\u4E2D\u56FD") {
      for (const p of ((_a = this.outline) == null ? void 0 : _a.provinces) || []) sel.createEl("option", { value: p.name, text: p.name });
    } else if (this.worldAdmin1) {
      const names = [];
      for (const a of this.worldAdmin1.byKey.values()) if (a.country === fc) names.push(a.name);
      names.sort((a, b) => a.localeCompare(b, "zh"));
      for (const n of names) sel.createEl("option", { value: n, text: n });
    }
    sel.value = this.plugin.settings.focus.admin1 || "";
  }
  /** 聚焦变化后取景到对应范围 */
  /** 聚焦变化后取景到对应范围 */
  fitToFocus() {
    var _a, _b, _c, _d;
    const { country, admin1 } = this.plugin.settings.focus;
    const corners = (b) => this.fitToPlaces(
      [
        { gLat: b[1], gLng: b[0] },
        { gLat: b[3], gLng: b[2] }
      ],
      false
    );
    if (admin1) {
      const p = (_a = this.outline) == null ? void 0 : _a.provinces.find((x) => x.name === admin1);
      if (p) return corners(p.box);
      const a = (_b = this.worldAdmin1) == null ? void 0 : _b.byKey.get(`${country}/${admin1}`);
      if (a) return corners(a.box);
    }
    if (country === "\u4E2D\u56FD") {
      const b = (_c = this.outline) == null ? void 0 : _c.boundsMain;
      if (b) return corners([b.minLng, b.minLat, b.maxLng, b.maxLat]);
    }
    if (country) {
      const c = (_d = this.world) == null ? void 0 : _d.byName.get(country);
      if (c) return corners(c.box);
    }
    this.fitAll(false);
  }
  async ensureWorldAdmin1() {
    if (this.worldAdmin1) return;
    this.worldAdmin1 = await loadWorldAdmin1(this.app);
    this.syncFocusAdmin1Options();
  }
  /** 详细度按钮的亮灭与设置保持一致 */
  syncLevelBtns() {
    const lv = this.plugin.settings.outlineLevels;
    for (const [key, b] of this.levelBtns) b.toggleClass("is-active", !!lv[key]);
  }
  /** 简图开关的亮灭与 basemap 保持一致 */
  syncBaseBtn() {
    var _a;
    (_a = this.baseBtn) == null ? void 0 : _a.toggleClass("is-active", this.basemap === "outline");
  }
  setBasemap(mode) {
    this.basemap = mode;
    this.syncBaseBtn();
    this.plugin.settings.basemapMode = mode;
    void this.plugin.saveSettings();
    if (mode === "outline") void this.ensureOutline();
    this.invalidate();
  }
  /** 图片世界：让整张底图铺满视野 */
  fitWorld() {
    if (this.w === 0 || this.h === 0) this.resize();
    const target = Math.min(this.w, this.h) * 0.92;
    const z = clamp(Math.log2(Math.max(1, target) / TILE), 0, 8);
    this.animateTo({ lng: 0, lat: 0 }, z, 0);
  }
  async loadWorldImage() {
    var _a, _b;
    if (!this.currentWorld) {
      this.invalidate();
      return;
    }
    const sw = this.plugin.index.sceneWorld;
    let imagePath = null;
    if (sw && sw.id === this.currentWorld && sw.image) {
      const dir = sw.source.split("/").slice(0, -1).join("/");
      imagePath = sw.image.includes("/") || !dir ? sw.image : `${dir}/${sw.image}`;
    } else {
      imagePath = (_b = (_a = this.plugin.settings.worlds.find((w) => w.id === this.currentWorld)) == null ? void 0 : _a.image) != null ? _b : null;
    }
    if (!imagePath) {
      this.invalidate();
      return;
    }
    try {
      const buf = await this.app.vault.adapter.readBinary(imagePath);
      this.worldImage = await createImageBitmap(new Blob([buf]));
    } catch (e) {
      new import_obsidian5.Notice("\u65B9\u8206\uFF1A\u5E95\u56FE\u52A0\u8F7D\u5931\u8D25 \u2192 " + imagePath);
      this.worldImage = null;
    }
    this.invalidate();
  }
  /** 命令面板用的层级跳转 */
  setZoomLevel(z) {
    if (this.w === 0 || this.h === 0) this.resize();
    this.animateTo({ ...this.center }, clamp(z, this.minZoom, this.maxZoom), 380);
  }
  /** 按 `镜头:` 采样中心与缩放。没有镜头数据 / 关闭跟随时不动。
   *  只在镜头关键帧覆盖的年份区间内生效：超出后松开镜头，用户可自由查看其它年代。 */
  applyCamera(y) {
    if (!this.cameraFollow) return;
    const hit = sampleCamera(this.plugin.index.camera, y, {
      minZoom: this.minZoom,
      maxZoom: this.maxZoom
    });
    if (!hit) return;
    this.center = { lng: hit.lng, lat: hit.lat };
    this.zoom = hit.zoom;
  }
  /** 设定时间轴年份（null = 全部年代） */
  setYear(y) {
    var _a, _b;
    if (y != null && this.routeInOut && this.player) {
      const lo = (_a = this.player.inPoint) != null ? _a : -Infinity;
      const hi = (_b = this.player.outPoint) != null ? _b : Infinity;
      if (y < lo - 1e-9 || y > hi + 1e-9) {
        this.player.pause();
        this.stopPlay();
      }
    }
    if (y == null) this.stopPlay();
    this.year = y;
    if (y != null && this.player) this.player.seek(y, true);
    if (y != null) this.applyCamera(y);
    if (this.timeRange && y != null) this.timeRange.value = String(y);
    this.syncTimeBar();
    this.invalidate();
  }
  async commitPlaceCoord(p, gLat, gLng) {
    const file = this.app.vault.getAbstractFileByPath(p.path);
    if (!(file instanceof import_obsidian5.TFile)) return;
    if (p.world) {
      const before2 = await this.app.vault.read(file);
      const px = lngToWorldX(gLng, 0) / TILE;
      const py = latToWorldY(gLat, 0) / TILE;
      const after2 = rewriteCoord(before2, p, 0, 0, { x: px, y: py });
      if (!after2) {
        new import_obsidian5.Notice("\u65B9\u8206\uFF1A\u6CA1\u627E\u5230\u300C\u4F4D\u7F6E\u300D\u5B57\u6BB5\uFF0C\u672A\u5199\u5165");
        return;
      }
      await this.app.vault.modify(file, after2);
      this.plugin.index.updateLocalWorld(p, px, py);
      this.select(p);
      new import_obsidian5.Notice(
        `\u5DF2\u66F4\u65B0\u300C${p.label || p.title}\u300D\uFF1A${(px * 100).toFixed(1)}%, ${(py * 100).toFixed(1)}% \xB7 Ctrl+Z \u53EF\u64A4\u9500`
      );
      return;
    }
    let lat = gLat;
    let lng = gLng;
    if (p.crs === "wgs84") [lng, lat] = gcj02ToWgs84(gLng, gLat);
    const beforeLat = p.lat;
    const beforeLng = p.lng;
    const before = await this.app.vault.read(file);
    const after = rewriteCoord(before, p, lat, lng);
    if (!after) {
      new import_obsidian5.Notice("\u65B9\u8206\uFF1A\u6CA1\u627E\u5230\u5750\u6807\u5B57\u6BB5\uFF0C\u672A\u5199\u5165");
      return;
    }
    await this.app.vault.modify(file, after);
    this.plugin.index.updateLocal(p, lat, lng);
    this.plugin.recordEdit({
      path: p.path,
      source: { ...p.source },
      label: p.label,
      title: p.title,
      crs: p.crs,
      lat,
      lng,
      before: { lat: beforeLat, lng: beforeLng },
      after: { lat, lng },
      at: Date.now()
    });
    this.select(p);
    new import_obsidian5.Notice(`\u5DF2\u66F4\u65B0\u300C${p.label || p.title}\u300D\uFF1A${lat.toFixed(5)}, ${lng.toFixed(5)} \xB7 Ctrl+Z \u53EF\u64A4\u9500`);
  }
  /** 把当前年代的存在清单导出成一篇笔记 */
  async exportNarrative() {
    if (this.year == null) {
      new import_obsidian5.Notice("\u65B9\u8206\uFF1A\u5148\u628A\u65F6\u95F4\u8F74\u62D6\u5230\u67D0\u4E00\u5E74\uFF0C\u518D\u5BFC\u51FA");
      return null;
    }
    const y = this.year;
    const alive = this.plugin.index.visible(this.hidden).filter((p) => this.aliveAt(p, y)).sort((a, b) => {
      var _a, _b;
      return ((_a = a.start) != null ? _a : 0) - ((_b = b.start) != null ? _b : 0);
    });
    const lines = [
      "---",
      "\u6807\u7B7E:",
      "  - \u65B9\u8206",
      "  - \u53D9\u4E8B",
      `\u5E74\u4EE3: ${y}`,
      `\u751F\u6210: ${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}`,
      "---",
      "",
      `# ${this.yearText(y)} \xB7 \u5F53\u65F6\u5B58\u5728\u7684 ${alive.length} \u5904`,
      ""
    ];
    if (alive.length === 0) {
      lines.push("\uFF08\u8FD9\u4E00\u5E74\uFF0C\u5730\u56FE\u4E0A\u6CA1\u6709\u4EFB\u4F55\u5730\u70B9\u5B58\u5728\uFF09");
    } else {
      lines.push("| \u5730\u70B9 | \u5C42\u7EA7 | \u5B58\u7EED | \u7B14\u8BB0 |", "|---|---|---|---|");
      for (const p of alive) {
        const span = formatSpan(p.start, p.end) || "\u2014";
        const link = p.path.replace(/\.md$/, "");
        lines.push(`| ${p.label || p.title} | ${p.hierarchy || "\u2014"} | ${span} | [[${link}\\|${p.title}]] |`);
      }
    }
    lines.push("", "> \u7531\u65B9\u8206\u6309\u65F6\u95F4\u8F74\u5BFC\u51FA\uFF0C\u53EF\u76F4\u63A5\u6539\u52A8\u3002", "");
    const dir = (this.plugin.settings.screenshotFolder || "\u5DE5\u4F5C\u533A").replace(/\/$/, "");
    if (dir && !await this.app.vault.adapter.exists(dir)) await this.app.vault.adapter.mkdir(dir);
    const path = `${dir ? dir + "/" : ""}\u65B9\u8206-${y}\u5E74\u53D9\u4E8B.md`;
    await this.app.vault.adapter.write(path, lines.join("\n"));
    await this.app.workspace.openLinkText(path, "", false);
    return path;
  }
  /**
   * 导出「图版」：留白 + 标题 + 图例 + 出处。
   * 做法是先把地图按图版内框尺寸离屏重绘一遍（2×），而不是把屏幕截图放大。
   */
  async exportPlate(opts = {}) {
    var _a, _b, _c, _d;
    const st = this.plugin.settings;
    if (!this.currentWorld && this.basemap === "outline" && !this.outline) {
      await this.ensureOutline();
    }
    const national = !this.plugin.index.scope && !this.currentWorld && this.basemap === "outline";
    const { W, H, M, mapX, mapY, mapW, mapH } = plateLayout({
      portrait: national ? false : !st.plateLandscape,
      legend: st.plateLegend
    });
    const year = (_a = opts.year) != null ? _a : this.year;
    const savedYear = this.year;
    if (opts.year !== void 0) this.year = opts.year;
    const off = document.createElement("canvas");
    off.width = Math.max(1, Math.round(mapW * 2));
    off.height = Math.max(1, Math.round(mapH * 2));
    const octx = off.getContext("2d");
    if (!octx) throw new Error("\u65E0\u6CD5\u521B\u5EFA\u79BB\u5C4F\u753B\u5E03");
    const saveCtx = this.ctx;
    const saveW = this.w;
    const saveH = this.h;
    const saveDpr = this.dpr;
    const saveCenter = { ...this.center };
    const saveZoom = this.zoom;
    this.ctx = octx;
    this.w = mapW;
    this.h = mapH;
    this.dpr = 2;
    const vis = this.plugin.index.visible(this.hidden);
    if (national && this.outline) {
      const b = (_b = this.outline.boundsMain) != null ? _b : this.outline.bounds;
      this.fitToPlaces(
        [
          { gLat: b.minLat, gLng: b.minLng },
          { gLat: b.maxLat, gLng: b.maxLng }
        ],
        false
      );
    } else if (vis.length) {
      this.fitToPlaces(vis, false);
    }
    this.renderingPlate = true;
    this.stillExport = true;
    this.draw();
    this.stillExport = false;
    this.renderingPlate = false;
    this.ctx = saveCtx;
    this.w = saveW;
    this.h = saveH;
    this.dpr = saveDpr;
    this.center = saveCenter;
    this.zoom = saveZoom;
    this.invalidate();
    const plate = document.createElement("canvas");
    plate.width = W;
    plate.height = H;
    const p = plate.getContext("2d");
    if (!p) throw new Error("\u65E0\u6CD5\u521B\u5EFA\u56FE\u7248\u753B\u5E03");
    p.fillStyle = "#fbfaf6";
    p.fillRect(0, 0, W, H);
    p.drawImage(off, mapX, mapY, mapW, mapH);
    p.strokeStyle = "#cfc7b8";
    p.lineWidth = 1.5;
    p.strokeRect(mapX + 0.5, mapY + 0.5, mapW - 1, mapH - 1);
    const serif = PLATE_SERIF;
    const title = opts.title || this.currentWorld || "\u4E2D\u56FD";
    p.textAlign = "left";
    p.textBaseline = "alphabetic";
    p.fillStyle = "#2f2b25";
    p.font = `500 54px ${serif}`;
    p.fillText(title, M, M + 62);
    const n = vis.filter((p2) => year == null || this.aliveAt(p2, year)).length;
    const sub = `${year == null ? "\u5168\u90E8\u5E74\u4EE3" : this.yearText(year)} \xB7 \u5B58 ${n} \u5904`;
    p.fillStyle = "#8a8172";
    p.font = `24px ${serif}`;
    p.fillText(sub, M, M + 102);
    p.textAlign = "right";
    p.fillStyle = "#a89f8c";
    p.font = `20px ${serif}`;
    p.fillText("\u65B9\u8206 \u5236", W - M, M + 62);
    if (st.plateLegend) {
      const ly = mapY + mapH + 58;
      p.textAlign = "left";
      p.font = `20px ${serif}`;
      let lx = M;
      for (const [name, color] of this.layerColors) {
        const tw = p.measureText(name).width;
        if (lx + 22 + tw > W - M) break;
        p.fillStyle = color;
        p.beginPath();
        p.arc(lx + 7, ly - 7, 7, 0, Math.PI * 2);
        p.fill();
        p.fillStyle = "#5f5a50";
        p.fillText(name, lx + 22, ly);
        lx += 22 + tw + 34;
      }
    }
    p.textAlign = "left";
    p.fillStyle = "#a89f8c";
    p.font = `17px ${serif}`;
    const credit = this.currentWorld ? "\u5E95\u56FE\uFF1A\u81EA\u6709\u56FE\u7247" : this.basemap === "outline" ? "\u8FB9\u754C\u6570\u636E\uFF1ADataV.GeoAtlas" : "\u5E95\u56FE\uFF1A\xA9 \u9AD8\u5FB7\u5730\u56FE";
    p.fillText(`${credit} \xB7 ${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}`, M, H - M + 10);
    const buf = dataUrlPngBytes(plate.toDataURL("image/png"));
    const dir = ((_d = (_c = opts.dir) != null ? _c : st.screenshotFolder) != null ? _d : "\u5DE5\u4F5C\u533A").replace(/\/$/, "");
    if (dir && !await this.app.vault.adapter.exists(dir)) await this.app.vault.adapter.mkdir(dir);
    const path = `${dir ? dir + "/" : ""}${plateFileName(title, year)}`;
    await this.app.vault.adapter.writeBinary(path, buf.buffer);
    if (opts.year !== void 0) {
      this.year = savedYear;
      this.syncTimeBar();
      this.invalidate();
    }
    return path;
  }
  /**
   * 批量导出图版：同一套版式，只换年份。
   *
   * 年份来自场景笔记的 `图版:`（`[184, 208, 234, 280]` 或 `每20年`）。
   * 版式由 plateLayout 固定，所以一组图拼进设定集时尺度和图例是对齐的。
   */
  async exportPlateBatch(opts = {}) {
    var _a, _b;
    const years = (_a = opts.years) != null ? _a : this.plugin.index.plateYears;
    if (!years || !years.length) {
      new import_obsidian5.Notice("\u65B9\u8206\uFF1A\u6CA1\u6709\u53EF\u5BFC\u51FA\u7684\u5E74\u4EFD \u2014\u2014 \u5728\u573A\u666F\u7B14\u8BB0\u91CC\u5199 `\u56FE\u7248: [184, 208, 234, 280]` \u6216 `\u56FE\u7248: \u6BCF20\u5E74`");
      throw new Error("\u65B9\u8206\uFF1A\u56FE\u7248\u5E74\u4EFD\u4E3A\u7A7A");
    }
    const src = this.plugin.index.sceneSource || this.plugin.index.plateSource;
    const title = opts.title || (src ? src.split("/").slice(-2, -1)[0] || "\u56FE\u7248" : "\u56FE\u7248");
    const base = (this.plugin.settings.screenshotFolder || "\u5DE5\u4F5C\u533A").replace(/\/$/, "");
    const dir = `${base ? base + "/" : ""}\u65B9\u8206\u56FE\u7248-${safeFileName(title)}-${stampNow()}`;
    const saved = this.year;
    let done = 0;
    try {
      for (const y of years) {
        await this.exportPlate({ year: y, title, dir });
        done++;
        (_b = this.hudEl) == null ? void 0 : _b.setText(`\u56FE\u7248 ${done}/${years.length} \xB7 ${this.yearText(y)}`);
        await new Promise((r) => window.setTimeout(r, 0));
      }
    } finally {
      this.year = saved;
      this.syncTimeBar();
      this.invalidate();
    }
    new import_obsidian5.Notice(`\u65B9\u8206\uFF1A\u5DF2\u5BFC\u51FA ${done} \u5F20\u56FE\u7248 \u2192 ${dir}`);
    return dir;
  }
  // ---------- 导出 ----------
  /**
   * 三期：固定步长导出 PNG 帧序列。
   *
   * 关键约束：
   *   - 时间按 TimeMap 的「播放秒」等步长采样，再映射回世界年（尊重分段速度/停顿）
   *   - 镜头、轨道、路线生长全部由世界年决定；流动相位固定为 0
   *   - 不依赖实时 rAF / Date.now，同一份配置在同一台机器上应得到相同帧
   *   - 在线底图会缺帧，只警告不阻塞；可复现导出请用简图或图片世界
   */
  async exportFrames(opts = {}) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _i, _j, _k, _l, _m, _n, _o;
    let map = this.timeMap;
    if (!map) {
      await this.plugin.index.rebuild();
      this.refresh();
      map = this.timeMap;
    }
    if (!map) {
      new import_obsidian5.Notice("\u65B9\u8206\uFF1A\u8FD8\u6CA1\u6709\u65F6\u95F4\u8F74\uFF0C\u5148\u7ED9\u7B14\u8BB0\u5199 `\u5B58\u5728:`");
      throw new Error("\u65B9\u8206\uFF1A\u6CA1\u6709\u53EF\u7528\u7684\u65F6\u95F4\u8F74");
    }
    const scene = this.plugin.index.sceneRange;
    const from = (_c = (_b = (_a = this.player) == null ? void 0 : _a.inPoint) != null ? _b : scene == null ? void 0 : scene.start) != null ? _c : map.min;
    const to = (_f = (_e = (_d = this.player) == null ? void 0 : _d.outPoint) != null ? _e : scene == null ? void 0 : scene.end) != null ? _f : map.max;
    if (!(to > from)) {
      new import_obsidian5.Notice("\u65B9\u8206\uFF1A\u573A\u666F\u5165\u70B9/\u51FA\u70B9\u65E0\u6548\uFF0C\u65E0\u6CD5\u5BFC\u51FA");
      throw new Error(`\u65B9\u8206\uFF1A\u65E0\u6548\u533A\u95F4 ${from}..${to}`);
    }
    const p0 = map.playAt(from);
    const p1 = map.playAt(to);
    const plan = planFrames(Math.max(0, p1 - p0), (_g = opts.fps) != null ? _g : 24, (_h = opts.maxFrames) != null ? _h : 3600);
    if (plan.capped) {
      const actual = plan.offsets.length > 1 ? (plan.count - 1) / Math.max(1e-9, plan.offsets[plan.count - 1]) : 0;
      new import_obsidian5.Notice(`\u65B9\u8206\uFF1A\u5E27\u6570\u8D85\u8FC7\u4E0A\u9650\uFF0C\u5DF2\u538B\u7F29\u5230 ${plan.count} \u5E27\uFF08\u7EA6 ${actual.toFixed(1)} fps\uFF09`);
    }
    if (this.basemap === "online" && !this.currentWorld) {
      new import_obsidian5.Notice("\u65B9\u8206\uFF1A\u5728\u7EBF\u5E95\u56FE\u9010\u5E27\u5BFC\u51FA\u53EF\u80FD\u7F3A\u5757\uFF1B\u8981\u53EF\u590D\u73B0\u8BF7\u5148\u5207\u5230\u7B80\u56FE\u6216\u56FE\u7247\u4E16\u754C");
    }
    if (!this.currentWorld && this.basemap === "outline" && !this.outline) await this.ensureOutline();
    if (this.currentWorld && !this.worldImage) await this.loadWorldImage();
    const W = Math.max(320, Math.round((_i = opts.width) != null ? _i : 1280));
    const H = Math.max(180, Math.round((_j = opts.height) != null ? _j : 720));
    if (this.anim) {
      cancelAnimationFrame(this.anim);
      this.anim = 0;
    }
    this.stopFlow();
    this.stopLegacyPlay();
    (_k = this.player) == null ? void 0 : _k.pause();
    const off = document.createElement("canvas");
    off.width = W;
    off.height = H;
    const octx = off.getContext("2d");
    if (!octx) throw new Error("\u65B9\u8206\uFF1A\u65E0\u6CD5\u521B\u5EFA\u79BB\u5C4F\u753B\u5E03");
    const save = {
      ctx: this.ctx,
      w: this.w,
      h: this.h,
      dpr: this.dpr,
      center: { ...this.center },
      zoom: this.zoom,
      year: this.year,
      selected: this.selected,
      cameraFollow: this.cameraFollow,
      renderingPlate: this.renderingPlate,
      exportingFrames: this.exportingFrames,
      flowPhase: this.flowPhase,
      degraded: !!((_l = this.player) == null ? void 0 : _l.degraded),
      lastFit: this.lastFit
    };
    const st = this.plugin.settings;
    const base = (st.screenshotFolder || "\u5DE5\u4F5C\u533A").replace(/\/$/, "");
    if (base && !await this.app.vault.adapter.exists(base)) await this.app.vault.adapter.mkdir(base);
    const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const folder = `${base ? base + "/" : ""}\u65B9\u8206\u5E27-${stamp}`;
    if (!await this.app.vault.adapter.exists(folder)) await this.app.vault.adapter.mkdir(folder);
    const years = [];
    const hashes = [];
    let written = 0;
    this.ctx = octx;
    this.w = W;
    this.h = H;
    this.dpr = 1;
    this.selected = null;
    this.cameraFollow = true;
    this.exportingFrames = true;
    this.renderingPlate = true;
    this.flowPhase = 0;
    if (this.player) this.player.degraded = false;
    try {
      const cam = this.plugin.index.camera;
      const covered = cam.length > 0 && from >= cam[0].t - 0.5 && to <= cam[cam.length - 1].t + 0.5;
      if (!covered && !this.currentWorld) {
        const vis = this.plugin.index.visible(this.hidden);
        if (vis.length) this.fitToPlaces(vis, false);
      }
      for (let i = 0; i < plan.count; i++) {
        const year = map.worldAt(p0 + plan.offsets[i]);
        years.push(year);
        this.year = year;
        this.applyCamera(year);
        this.draw();
        const bytes = await canvasPngBytes(off);
        hashes.push(hashBytes(bytes));
        await this.app.vault.adapter.writeBinary(
          `${folder}/frame-${String(i + 1).padStart(5, "0")}.png`,
          bytes.buffer
        );
        written++;
        if (i % 8 === 0) {
          (_m = this.hudEl) == null ? void 0 : _m.setText(`\u5BFC\u51FA\u5E27 ${i + 1}/${plan.count} \xB7 ${Math.round(100 * (i + 1) / plan.count)}%`);
          await new Promise((r) => window.setTimeout(r, 0));
        }
      }
      const manifest = {
        format: "fangyu-frames/1",
        app: "fangyu",
        version: this.plugin.manifest.version,
        fps: plan.fps,
        stepSeconds: plan.step,
        capped: plan.capped,
        frames: plan.count,
        width: W,
        height: H,
        seconds: (_n = plan.offsets[plan.count - 1]) != null ? _n : 0,
        fromYear: from,
        toYear: to,
        scene: this.plugin.index.sceneSource || null,
        tempoSource: this.plugin.index.tempoSource || null,
        cameraSource: this.plugin.index.cameraSource || null,
        tempo: map.spec,
        camera: this.plugin.index.camera,
        basemap: this.basemap,
        globeMode: this.globeActive,
        globeView: this.plugin.settings.globeView,
        world: this.currentWorld,
        reducedMotion: !!((_o = this.player) == null ? void 0 : _o.reduced),
        hiddenLayers: Array.from(this.hidden),
        hiddenRoutes: Array.from(this.hiddenRoutes),
        frameYears: years.map((y) => Number(y.toFixed(6))),
        frameHashes: hashes
      };
      await this.app.vault.adapter.write(`${folder}/manifest.json`, JSON.stringify(manifest, null, 2));
    } finally {
      this.ctx = save.ctx;
      this.w = save.w;
      this.h = save.h;
      this.dpr = save.dpr;
      this.center = save.center;
      this.zoom = save.zoom;
      this.year = save.year;
      this.selected = save.selected;
      this.cameraFollow = save.cameraFollow;
      this.renderingPlate = save.renderingPlate;
      this.exportingFrames = save.exportingFrames;
      this.flowPhase = save.flowPhase;
      this.lastFit = save.lastFit;
      if (this.player) this.player.degraded = save.degraded;
      this.syncTimeBar();
      this.invalidate();
      this.renderRoutes();
    }
    new import_obsidian5.Notice(`\u65B9\u8206\uFF1A\u5DF2\u5BFC\u51FA ${written} \u5E27 \u2192 ${folder}`);
    return folder;
  }
  async exportSnapshot() {
    var _a, _b, _c;
    if (this.w === 0 || this.h === 0) {
      this.resize();
      if (this.w === 0 || this.h === 0) {
        await new Promise((r) => window.setTimeout(r, 350));
        this.resize();
      }
    }
    if (!this.currentWorld && this.basemap === "outline" && !this.outline) {
      await this.ensureOutline();
    }
    if (this.anim) {
      cancelAnimationFrame(this.anim);
      this.anim = 0;
    }
    this.draw();
    const start = performance.now();
    while ((this.lastTileInfo.missing > 0 || this.tiles.stats().pending > 0) && performance.now() - start < 12e3) {
      await new Promise((r) => window.setTimeout(r, 150));
      this.draw();
    }
    if (this.lastTileInfo.missing > 0) {
      this.tiles.retryFailed();
      const start2 = performance.now();
      while (this.lastTileInfo.missing > 0 && performance.now() - start2 < 8e3) {
        await new Promise((r) => window.setTimeout(r, 200));
        this.draw();
      }
    }
    this.draw();
    const bytes = dataUrlPngBytes(this.canvas.toDataURL("image/png"));
    const folder = this.plugin.settings.screenshotFolder.replace(/\/$/, "");
    const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const dir = folder || "";
    if (dir && !await this.app.vault.adapter.exists(dir)) {
      await this.app.vault.adapter.mkdir(dir);
    }
    const path = `${dir ? dir + "/" : ""}\u65B9\u8206\u622A\u56FE-${stamp}.png`;
    await this.app.vault.adapter.writeBinary(path, bytes.buffer);
    const diag = {
      at: (/* @__PURE__ */ new Date()).toISOString(),
      view: { center: this.center, zoom: this.zoom, size: [this.w, this.h], dpr: this.dpr, globeMode: this.globeActive, globeView: this.plugin.settings.globeView, basemap: this.basemap },
      world: { current: this.currentWorld, active: this.plugin.index.activeWorld, hasImage: !!this.worldImage },
      scene: {
        scope: (_b = (_a = this.plugin.index.scope) == null ? void 0 : _a.folder) != null ? _b : null,
        world: this.plugin.index.sceneWorld,
        source: this.plugin.index.sceneSource || null
      },
      index: this.plugin.index.stats,
      visible: this.plugin.index.visible(this.hidden).length,
      hiddenLayers: Array.from(this.hidden),
      tiles: { ...this.lastTileInfo, ...this.tiles.stats() },
      markers: this.lastMarkerInfo,
      groups: this.bubbles.map((b) => ({ key: b.key, n: b.places.length })),
      routes: this.plugin.index.routes.map((r) => ({ name: r.name, stops: r.stops.length, missing: r.missing, pts: r.stops.map((s) => [Number(s.gLng.toFixed(3)), Number(s.gLat.toFixed(3))]) })),
      preview: this.selected ? {
        path: this.selected.path,
        nodes: this.previewEl.childElementCount,
        imgs: this.previewEl.querySelectorAll("img").length,
        textLen: (this.previewEl.textContent || "").length,
        head: (this.previewEl.textContent || "").slice(0, 160)
      } : null,
      selected: ((_c = this.selected) == null ? void 0 : _c.path) || null,
      lastFit: this.lastFit,
      interactions: this.interactions,
      year: this.year,
      aliveAtYear: this.year == null ? null : this.plugin.index.visible(this.hidden).filter((p) => this.aliveAt(p, this.year)).length,
      editStack: { undo: this.plugin.history.canUndo, redo: this.plugin.history.canRedo },
      layerColors: Object.fromEntries(this.layerColors),
      canvasTainted: false
    };
    await this.app.vault.adapter.write(
      `${dir ? dir + "/" : ""}\u65B9\u8206\u622A\u56FE-${stamp}.json`,
      JSON.stringify(diag, null, 2)
    );
    return path;
  }
  // ---------- 状态 ----------
  getState() {
    return {
      center: this.center,
      zoom: this.zoom,
      hidden: Array.from(this.hidden),
      year: this.year,
      world: this.currentWorld
    };
  }
  async setState(state) {
    if (!state) return;
    const scopeActive = !!this.plugin.index.scope;
    if (!scopeActive) {
      if (state.center) this.center = state.center;
      if (typeof state.zoom === "number") this.zoom = state.zoom;
    } else {
      this.didFit = false;
    }
    if (Array.isArray(state.hidden)) this.hidden = new Set(state.hidden);
    if (typeof state.world === "string" && state.world !== this.currentWorld) {
      this.setWorld(state.world);
    }
    if (typeof state.year === "number") {
      this.year = state.year;
      if (this.timeRange) this.timeRange.value = String(state.year);
      this.syncTimeBar();
    }
    this.invalidate();
    if (scopeActive) {
      this.setYear(null);
      this.refresh();
    }
  }
};
function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function rewriteCoord(content, place, lat, lng, percent) {
  const coordText = percent ? `${(percent.x * 100).toFixed(1)}%, ${(percent.y * 100).toFixed(1)}%` : `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  if (place.source.field === "coord") {
    const re = new RegExp(`^(\\s*${escapeRe(place.source.key)}\\s*[:\uFF1A]\\s*).*$`, "m");
    if (!re.test(content)) return null;
    return content.replace(re, (_m, p1) => p1 + coordText);
  }
  const lines = content.split("\n");
  const headRe = new RegExp(`^\\s*${escapeRe(place.source.key)}\\s*[:\uFF1A]`);
  const headIdx = lines.findIndex((l) => headRe.test(l));
  if (headIdx < 0) return null;
  const label = place.label && place.label !== place.title ? place.label : null;
  const oldCoord = `${place.lat.toFixed(4)}`;
  for (let i = headIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === "") continue;
    if (!/^\s*-/.test(line)) break;
    const hitLabel = label ? line.includes(label) : false;
    const hitCoord = line.includes(oldCoord);
    if (!hitLabel && !hitCoord) continue;
    if (line.includes("|")) {
      const segs = line.split("|");
      if (segs.length >= 2) {
        segs[1] = ` ${coordText} `;
        lines[i] = segs.join("|");
      }
    } else {
      lines[i] = line.replace(/-?\d+(?:\.\d+)?\s*[,，]\s*-?\d+(?:\.\d+)?/, coordText);
    }
    return lines.join("\n");
  }
  return null;
}

// src/geo/coord.ts
function parseCoord(v) {
  var _a, _b, _c;
  let a = null;
  let b = null;
  if (v == null) return null;
  if (Array.isArray(v) && v.length >= 2) {
    a = Number(v[0]);
    b = Number(v[1]);
  } else if (typeof v === "object") {
    const lat = Number((_a = v.lat) != null ? _a : v.latitude);
    const lng = Number((_c = (_b = v.lng) != null ? _b : v.lon) != null ? _c : v.longitude);
    if (isFinite(lat) && isFinite(lng)) return normalize(lat, lng);
    return null;
  } else {
    const s = String(v).replace(/[，、;；]/g, ",").trim();
    const m = s.match(/(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)/);
    if (!m) return null;
    a = Number(m[1]);
    b = Number(m[2]);
  }
  if (a == null || b == null || !isFinite(a) || !isFinite(b)) return null;
  return normalize(a, b);
}
function normalize(a, b) {
  if (Math.abs(a) <= 90 && Math.abs(b) <= 180) return [a, b];
  if (Math.abs(a) <= 180 && Math.abs(b) <= 90) return [b, a];
  return null;
}
function parsePercentPair(v) {
  if (v == null) return null;
  let a = null;
  let b = null;
  if (Array.isArray(v) && v.length >= 2) {
    a = Number(String(v[0]).replace("%", ""));
    b = Number(String(v[1]).replace("%", ""));
  } else if (typeof v === "object") {
    a = Number(String(v.x).replace("%", ""));
    b = Number(String(v.y).replace("%", ""));
  } else {
    const m = String(v).match(/(-?\d+(?:\.\d+)?)\s*%?\s*[,，]\s*(-?\d+(?:\.\d+)?)\s*%?/);
    if (!m) return null;
    a = Number(m[1]);
    b = Number(m[2]);
  }
  if (a == null || b == null || !isFinite(a) || !isFinite(b)) return null;
  const nx = a > 1 ? a / 100 : a;
  const ny = b > 1 ? b / 100 : b;
  if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return null;
  return [nx, ny];
}

// src/util/str.ts
function toStr(v) {
  if (v == null) return "";
  if (Array.isArray(v)) return v.map(toStr).join("/");
  return String(v).trim();
}
var normKey = (k) => String(k).trim().toLowerCase().replace(/[\s_-]/g, "");
function numOr(v) {
  const n = Number(v);
  return isFinite(n) ? n : void 0;
}

// src/scene/parse.ts
var FX_KEYS = ["\u52A8\u6548", "\u52A8\u753B", "fx", "anim", "animation"];
var KEYFRAME_KEYS = ["\u5173\u952E\u5E27", "keyframes", "frames"];
var TEMPO_KEYS = ["\u8282\u594F", "tempo", "pacing"];
var CAMERA_KEYS = ["\u955C\u5934", "camera", "cameras", "\u8FD0\u955C"];
var SCENE_TYPE_KEYS = ["\u7C7B\u578B", "type", "kind"];
var FX_FIELD = {
  \u539F\u8BED: "prim",
  prim: "prim",
  primitive: "prim",
  \u65F6\u957F: "dur",
  dur: "dur",
  duration: "dur",
  \u6BEB\u79D2: "dur",
  \u5EF6\u8FDF: "delay",
  delay: "delay",
  \u7F13\u52A8: "ease",
  ease: "ease",
  easing: "ease",
  \u5149\u73AF: "aura",
  aura: "aura",
  \u6B21\u6570: "times",
  times: "times",
  \u5468\u671F: "period",
  period: "period",
  \u6D6E\u73B0: "lift",
  lift: "lift",
  \u7F29\u653E: "scale",
  scale: "scale",
  \u9519\u5CF0: "stagger",
  stagger: "stagger"
};
var KF_FIELD = {
  \u900F\u660E\u5EA6: "opacity",
  opacity: "opacity",
  \u900F\u660E: "opacity",
  \u7F29\u653E: "scale",
  scale: "scale",
  \u5149\u73AF: "aura",
  aura: "aura",
  \u5149\u73AF\u900F\u660E\u5EA6: "auraAlpha",
  \u5149\u73AF\u900F\u660E: "auraAlpha",
  auraalpha: "auraAlpha",
  \u6D6E\u73B0: "lift",
  lift: "lift",
  \u9971\u548C: "saturate",
  \u9971\u548C\u5EA6: "saturate",
  saturate: "saturate"
};
function parseFx(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return void 0;
  const out = {};
  for (const [k, val] of Object.entries(v)) {
    const key = FX_FIELD[normKey(k)];
    if (!key) continue;
    if (key === "prim" || key === "ease") {
      const s = toStr(val);
      if (s) out[key] = s;
    } else {
      const n = numOr(val);
      if (n !== void 0) out[key] = n;
    }
  }
  return Object.keys(out).length ? out : void 0;
}
function parseKeyframes(v) {
  var _a;
  if (!Array.isArray(v)) return void 0;
  const out = [];
  for (const raw of v) {
    if (!raw || typeof raw !== "object") continue;
    let t;
    let ease2;
    const props = {};
    for (const [k, val] of Object.entries(raw)) {
      const nk = normKey(k);
      if (nk === "\u5E74" || nk === "year" || nk === "t" || nk === "at" || nk === "\u65F6\u95F4") {
        t = (_a = parseYearToken(String(val))) != null ? _a : numOr(val);
        continue;
      }
      if (nk === "\u7F13\u52A8" || nk === "ease" || nk === "easing") {
        ease2 = toStr(val) || void 0;
        continue;
      }
      const pk = KF_FIELD[nk];
      if (!pk) continue;
      const n = numOr(val);
      if (n !== void 0) props[pk] = n;
    }
    if (t === void 0) continue;
    out.push({ t, ease: ease2, props });
  }
  return out.length ? out : void 0;
}
function parseTempo(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return void 0;
  const data = { rate: 6, segments: [], holds: [] };
  let any = false;
  const asYear = (x) => {
    var _a;
    return typeof x === "number" ? x : (_a = parseYearToken(String(x))) != null ? _a : numOr(x);
  };
  for (const [k, val] of Object.entries(v)) {
    const nk = normKey(k);
    if (nk === "\u57FA\u7840\u901F\u5EA6" || nk === "\u901F\u5EA6" || nk === "rate" || nk === "base") {
      const n = numOr(val);
      if (n !== void 0 && n > 0) {
        data.rate = n;
        any = true;
      }
      continue;
    }
    if (nk === "\u5206\u6BB5" || nk === "segments" || nk === "\u6BB5") {
      if (!Array.isArray(val)) continue;
      for (const raw of val) {
        if (!raw || typeof raw !== "object") continue;
        let from;
        let to;
        let rate;
        for (const [sk, sv] of Object.entries(raw)) {
          const snk = normKey(sk);
          if (snk === "\u8D77" || snk === "\u59CB" || snk === "from" || snk === "start") from = asYear(sv);
          else if (snk === "\u6B62" || snk === "\u7EC8" || snk === "\u81F3" || snk === "to" || snk === "end") to = asYear(sv);
          else if (snk === "\u901F\u5EA6" || snk === "rate" || snk === "\u500D") rate = numOr(sv);
        }
        if (from !== void 0 && to !== void 0 && rate && rate > 0 && to > from) {
          data.segments.push({ from, to, rate });
          any = true;
        }
      }
      continue;
    }
    if (nk === "\u505C\u987F" || nk === "\u505C\u7559" || nk === "\u505C" || nk === "holds" || nk === "pause") {
      if (!Array.isArray(val)) continue;
      for (const raw of val) {
        if (!raw || typeof raw !== "object") continue;
        let year;
        let sec;
        for (const [sk, sv] of Object.entries(raw)) {
          const snk = normKey(sk);
          if (snk === "\u5E74" || snk === "year" || snk === "at") year = asYear(sv);
          else if (snk === "\u79D2" || snk === "seconds" || snk === "sec" || snk === "\u65F6\u957F") sec = numOr(sv);
        }
        if (year !== void 0 && sec !== void 0 && sec > 0) {
          data.holds.push({ year, seconds: sec });
          any = true;
        }
      }
    }
  }
  return any ? data : void 0;
}
function parseCamera(v) {
  var _a;
  if (!Array.isArray(v)) return void 0;
  const out = [];
  for (const raw of v) {
    if (!raw || typeof raw !== "object") continue;
    let t;
    let lng;
    let lat;
    let hierarchy;
    let zoom;
    let ease2;
    for (const [k, val] of Object.entries(raw)) {
      const nk = normKey(k);
      if (nk === "\u5E74" || nk === "year" || nk === "t" || nk === "at" || nk === "\u65F6\u95F4") {
        t = (_a = parseYearToken(String(val))) != null ? _a : numOr(val);
      } else if (nk === "\u4E2D\u5FC3" || nk === "center" || nk === "\u5750\u6807" || nk === "coord") {
        const c = parseCoord(val);
        if (c) {
          lat = c[0];
          lng = c[1];
        }
      } else if (nk === "\u5C42\u7EA7" || nk === "hierarchy" || nk === "\u533A\u57DF" || nk === "region") {
        hierarchy = toStr(val) || void 0;
      } else if (nk === "\u7F29\u653E" || nk === "zoom") {
        zoom = numOr(val);
      } else if (nk === "\u7F13\u52A8" || nk === "ease" || nk === "easing") {
        const e = toStr(val);
        if (e) ease2 = e;
      }
    }
    if (t === void 0) continue;
    if (lng === void 0 && !hierarchy) continue;
    out.push({ t, lng, lat, hierarchy, zoom, ease: ease2 });
  }
  out.sort((a, b) => a.t - b.t);
  return out.length ? out : void 0;
}
function parsePlateYears(v, range) {
  if (v == null) return null;
  const asYear = (x) => {
    if (typeof x === "number") return isFinite(x) ? x : null;
    return parseYearToken(String(x));
  };
  const round = (n) => Math.round(n * 1e3) / 1e3;
  if (Array.isArray(v)) {
    const out = [];
    for (const x of v) {
      const y = asYear(x);
      if (y != null) out.push(y);
    }
    return out.length ? out.sort((a, b) => a - b) : null;
  }
  const s = toStr(v);
  const m = s.match(/^每\s*(\d+(?:\.\d+)?)\s*年$/);
  if (m) {
    const step = Number(m[1]);
    if (!(step > 0) || !range || !(range.end > range.start)) return null;
    const out = [];
    for (let y = range.start; y <= range.end + 1e-9 && out.length < 60; y += step) out.push(round(y));
    const last = out[out.length - 1];
    if (last == null || last < range.end - 1e-6) out.push(round(range.end));
    return out.length ? out : null;
  }
  const one = asYear(s);
  return one == null ? null : [one];
}
function parseSceneWorld(v, img) {
  const id = toStr(v);
  const image = toStr(img) || null;
  if (!id && !image) return null;
  const fallback = image ? (image.split("/").pop() || "").replace(/\.[^.]+$/, "") : "";
  return { id: id || fallback, image };
}

// src/scene/elect.ts
function electPreferred(arr) {
  var _a;
  if (!arr.length) return null;
  return (_a = arr.slice().sort(
    (a, b) => Number(b.scene) - Number(a.scene) || b.mtime - a.mtime || a.source.localeCompare(b.source)
  )[0]) != null ? _a : null;
}
function electLatest(arr) {
  var _a;
  if (!arr.length) return null;
  return (_a = arr.slice().sort((a, b) => b.mtime - a.mtime || a.source.localeCompare(b.source))[0]) != null ? _a : null;
}
function pickScene(tempoCandidates, cameraCandidates, sceneCandidates, resolveCamera2) {
  var _a, _b, _c, _d, _e;
  const tempoBest = electPreferred(tempoCandidates);
  const cameraBest = electPreferred(cameraCandidates);
  const sceneBest = electLatest(sceneCandidates);
  return {
    tempo: (_a = tempoBest == null ? void 0 : tempoBest.tempo) != null ? _a : null,
    tempoSource: (_b = tempoBest == null ? void 0 : tempoBest.source) != null ? _b : "",
    camera: resolveCamera2((_c = cameraBest == null ? void 0 : cameraBest.keys) != null ? _c : []),
    cameraSource: (_d = cameraBest == null ? void 0 : cameraBest.source) != null ? _d : "",
    sceneRange: sceneBest ? { start: sceneBest.start, end: sceneBest.end } : null,
    sceneSource: (_e = sceneBest == null ? void 0 : sceneBest.source) != null ? _e : ""
  };
}

// src/index/placeIndex.ts
var COORD_KEYS = ["\u5750\u6807", "\u7ECF\u7EAC\u5EA6", "coordinates", "coordinate", "location", "geo"];
var WORLD_KEYS = ["\u4E16\u754C", "world"];
var POS_KEYS = ["\u4F4D\u7F6E", "position", "pos"];
var PLACES_KEYS = ["\u5730\u70B9", "\u591A\u5904", "places", "locations", "sites"];
var LAYER_KEYS = ["\u56FE\u5C42", "\u7C7B\u522B", "layer", "category"];
var HIERARCHY_KEYS = ["\u5C42\u7EA7", "\u5F52\u5C5E", "hierarchy", "region"];
var EXIST_KEYS = ["\u5B58\u5728", "\u5B58\u7EED", "existed", "period", "\u5E74\u4EE3"];
var PLATE_KEYS = ["\u56FE\u7248", "plates", "plateYears"];
var SCOPE_KEYS = ["\u8303\u56F4", "scope", "folder"];
var BASEMAP_KEYS = ["\u5E95\u56FE", "basemap", "image", "\u5730\u56FE\u56FE\u7247"];
var FALLBACK_LAYER = "\u672A\u5206\u7C7B";
function pick(fm, keys) {
  for (const k of keys) {
    const v = fm[k];
    if (v !== void 0 && v !== null && v !== "") return v;
  }
  return void 0;
}
function pickWithKey(fm, keys) {
  for (const k of keys) {
    const v = fm[k];
    if (v !== void 0 && v !== null && v !== "") return { key: k, value: v };
  }
  return null;
}
function parseInterval(v, openEndBare = false) {
  return parseYearRange(v, openEndBare);
}
function parsePlaceList(v) {
  var _a, _b, _c, _d, _e, _f;
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const raw of v) {
    if (raw == null) continue;
    if (typeof raw === "string") {
      const s = raw.trim();
      let name = "";
      let coordRaw = s;
      let interval = { start: null, end: null };
      let hierarchy = "";
      if (s.includes("|")) {
        const parts = s.split("|").map((x) => x.trim());
        name = parts[0];
        coordRaw = parts[1] || "";
        if (parts[2]) interval = parseInterval(parts[2], true);
        if (parts[3]) hierarchy = parts[3];
      } else {
        const m = s.match(/^(.*?)[\s：:]+(-?\d+(?:\.\d+)?)\s*[,，]\s*(-?\d+(?:\.\d+)?)$/);
        if (m) {
          name = m[1].trim();
          coordRaw = `${m[2]},${m[3]}`;
        }
      }
      const c = parseCoord(coordRaw);
      if (c) out.push({ name, coord: c, interval, hierarchy: hierarchy || void 0 });
      continue;
    }
    if (typeof raw === "object") {
      const c = parseCoord((_c = (_b = (_a = raw.\u5750\u6807) != null ? _a : raw.coord) != null ? _b : raw.location) != null ? _c : raw.coordinates);
      if (!c) continue;
      const layer = (_d = raw.\u56FE\u5C42) != null ? _d : raw.layer;
      out.push({
        name: toStr((_e = raw.\u540D\u79F0) != null ? _e : raw.name),
        coord: c,
        layer: layer ? toStr(layer) : void 0,
        hierarchy: raw.\u5C42\u7EA7 ? toStr(raw.\u5C42\u7EA7) : void 0,
        interval: parseInterval((_f = raw.\u5B58\u5728) != null ? _f : raw.existed, true)
      });
    }
  }
  return out;
}
var ROUTE_COLORS = ["#8c6d4f", "#5b7d8c", "#7d6b8c", "#6d8c6b", "#8c5b5b"];
var ROUTE_PRESETS = {
  // —— 行进 ——
  \u884C\u519B: { curve: 0.18, dash: "solid", arrow: "end", flow: 0, width: 1.6, desc: "\u9646\u8DEF\u63A8\u8FDB\uFF0C\u5B9E\u7EBF\u5E26\u7EC8\u70B9\u7BAD\u5934" },
  \u6025\u884C: { curve: 0.1, dash: "dashed", arrow: "end", flow: 1.6, width: 1.8, desc: "\u957F\u9014\u5954\u88AD\uFF0C\u865A\u7EBF\u5FEB\u6D41" },
  \u8FDB\u653B: { curve: 0.06, dash: "solid", arrow: "end", flow: 0, width: 2.3, desc: "\u6B63\u9762\u8FDB\u653B\uFF0C\u7C97\u76F4" },
  \u64A4\u9000: { curve: 0.22, dash: "dashed", arrow: "start", flow: 0, width: 1.6, desc: "\u7BAD\u5934\u6307\u5411\u8D77\u70B9\uFF0C\u8868\u793A\u64A4\u51FA" },
  \u5408\u56F4: { curve: 0.35, dash: "solid", arrow: "both", flow: 0, width: 1.7, desc: "\u5305\u6284\u5408\u56F4\uFF0C\u53CC\u5411\u7BAD\u5934" },
  \u5BF9\u5CD9: { curve: 0.05, dash: "solid", arrow: "both", flow: 0, width: 1.3, desc: "\u4E24\u519B\u5BF9\u5792\uFF0C\u77ED\u800C\u76F4" },
  \u8865\u7ED9: { curve: 0.2, dash: "dashed", arrow: "end", flow: 0.8, width: 1.2, desc: "\u540E\u52E4\u7EBF\uFF0C\u7EC6\u865A\u7EBF\u6162\u6D41" },
  // —— 交通 ——
  \u9A7F\u9053: { curve: 0.12, dash: "dashdot", arrow: "end", flow: 1.2, width: 1.4, desc: "\u4F20\u4FE1\u9A7F\u8DEF\uFF0C\u70B9\u5212\u7EBF" },
  \u94C1\u8DEF: { curve: 0.08, dash: "longdash", arrow: "none", flow: 0.6, width: 1.6, desc: "\u94C1\u9053\uFF0C\u957F\u865A\u7EBF\u65E0\u7BAD\u5934" },
  \u822A\u7EBF: { curve: 0.72, dash: "dotted", arrow: "end", flow: 1.8, width: 1.4, desc: "\u7A7A\u4E2D\u822A\u7EBF\uFF0C\u5927\u5F27\u70B9\u7EBF" },
  \u6C34\u8DEF: { curve: 0.28, dash: "solid", arrow: "none", flow: 0, width: 2, desc: "\u6CB3\u9053\u8FD0\u6CB3\uFF0C\u7C97\u5B9E\u7EBF\u65E0\u7BAD\u5934" },
  \u5546\u8DEF: { curve: 0.3, dash: "dotted", arrow: "both", flow: 0, width: 1.4, desc: "\u53CC\u5411\u8D38\u6613\uFF0C\u70B9\u7EBF" },
  // —— 人文 ——
  \u8FC1\u5F99: { curve: 0.55, dash: "dashed", arrow: "end", flow: 0.6, width: 2.2, desc: "\u4EBA\u53E3\u8FC1\u79FB\uFF0C\u7C97\u5F27\u7EBF\u6162\u6D41" },
  \u671D\u5723: { curve: 0.32, dash: "sparse", arrow: "end", flow: 0.4, width: 1.5, desc: "\u671D\u5723\u8DEF\uFF0C\u7A00\u758F\u957F\u70B9" },
  \u5DE1\u5E78: { curve: 0.26, dash: "dashed", arrow: "both", flow: 0, width: 1.5, desc: "\u5F80\u8FD4\u5DE1\u6E38" },
  \u4F20\u627F: { curve: 0.4, dash: "dashed", arrow: "end", flow: 0, width: 1.4, desc: "\u6587\u5316\u4F20\u64AD\uFF0C\u5F27\u7EBF\u865A\u7EBF" },
  // —— 关系 ——
  \u5173\u7CFB: { curve: 0.3, dash: "dotted", arrow: "both", flow: 0, width: 1.3, desc: "\u4E24\u5730\u5173\u8054\uFF0C\u70B9\u7EBF\u53CC\u5411" },
  \u5F71\u54CD: { curve: 0.42, dash: "dashed", arrow: "none", flow: 0, width: 1.2, desc: "\u5F71\u54CD\u6240\u53CA\uFF0C\u65E0\u7BAD\u5934" }
};
var ROUTE_NAME_KEYS = ["\u8DEF\u7EBF", "route"];
var STOPS_KEYS = ["\u9014\u7ECF", "stops", "\u8DEF\u7EBF\u70B9", "\u7AD9\u70B9"];
var PlaceIndex = class {
  constructor(app) {
    this.app = app;
    this.places = [];
    this.routes = [];
    /** 场景主控笔记的 `节奏:`；null = 没写，用默认匀速 */
    this.tempo = null;
    this.tempoSource = "";
    /** 当前生效的范围（来自激活场景笔记的 `范围:`，缺省用它所在目录）；null = 全库 */
    this.scope = null;
    /** 激活场景自带的底图世界（手绘平面图等）；null = 真实地理 */
    this.sceneWorld = null;
    /** 库里所有 `类型: 场景` 的笔记，供切换用 */
    this.sceneNotes = [];
    /** 场景笔记里的 `图版:`：批量导出图版用的年份列表 */
    this.plateYears = null;
    this.plateSource = "";
    /** 场景主控笔记自己的 `存在:`：全局播放时当默认入点/出点，让一场戏能自动停 */
    this.sceneRange = null;
    this.sceneSource = "";
    /** 场景主控笔记的 `镜头:`，已解析成世界坐标 */
    this.camera = [];
    this.cameraSource = "";
    /** 当前展示的世界（空字符串 = 真实地理） */
    this.activeWorld = "";
    this.stats = { total: 0, layers: [], skipped: 0, lastBuildMs: 0 };
    this.timer = null;
  }
  async rebuild(opts = {}) {
    var _a, _b, _c, _d, _e;
    const activeScene = (_a = opts.activeScene) != null ? _a : "";
    const t0 = performance.now();
    const files = this.app.vault.getMarkdownFiles();
    const out = [];
    const backlinks = /* @__PURE__ */ new Map();
    for (const f of files) {
      const c = this.app.metadataCache.getFileCache(f);
      for (const l of (c == null ? void 0 : c.links) || []) {
        const dest = this.app.metadataCache.getFirstLinkpathDest(l.link, f.path);
        if (dest) backlinks.set(dest.path, (backlinks.get(dest.path) || 0) + 1);
      }
    }
    let curWeight = 1;
    let curIcon = "";
    const rawRoutes = [];
    let skipped = 0;
    const tempoCandidates = [];
    const cameraCandidates = [];
    const sceneCandidates = [];
    const sceneNotes = [];
    let activeScope = null;
    let activeWorld = null;
    const plateCandidates = [];
    const packRootOf = (path) => {
      const i = path.indexOf(".fangyu/");
      return i < 0 ? null : path.slice(0, i + ".fangyu".length);
    };
    const activePack = packRootOf(activeScene);
    for (const file of files) {
      const pack = packRootOf(file.path);
      if (pack && pack !== activePack) continue;
      const cache5 = this.app.metadataCache.getFileCache(file);
      const fm = cache5 == null ? void 0 : cache5.frontmatter;
      if (!fm) continue;
      const tags = Array.isArray(fm.tags) ? fm.tags.map((t) => String(t)) : fm.tag ? [String(fm.tag)] : Array.isArray(cache5 == null ? void 0 : cache5.tags) ? cache5.tags.map((t) => t.tag.replace(/^#/, "")) : [];
      const crsRaw = String(pick(fm, ["\u5750\u6807\u7CFB", "crs", "coord_system"]) || "wgs84").toLowerCase();
      const isGcj = /gcj|火星|高德|腾讯|amap|tencent/.test(crsRaw);
      const baseLayer = toStr(pick(fm, LAYER_KEYS)) || deriveLayer(tags) || FALLBACK_LAYER;
      const baseIv = parseInterval(pick(fm, EXIST_KEYS), true);
      const baseHierarchy = toStr(pick(fm, HIERARCHY_KEYS));
      const typeStr = toStr(pick(fm, SCENE_TYPE_KEYS));
      const isScene = /场景|scene/i.test(typeStr);
      if (isScene) {
        const ownFolder = file.path.split("/").slice(0, -1).join("/");
        const rawScope = toStr(pick(fm, SCOPE_KEYS)).replace(/\/$/, "");
        const folder = rawScope || ownFolder;
        sceneNotes.push({
          path: file.path,
          name: toStr(pick(fm, ["\u540D\u79F0", "name"])) || file.basename,
          folder,
          mtime: file.stat.mtime
        });
        if (activeScene && file.path === activeScene) {
          activeScope = { folder, source: file.path };
          const w = parseSceneWorld(pick(fm, WORLD_KEYS), pick(fm, BASEMAP_KEYS));
          if (w) activeWorld = { ...w, source: file.path };
        }
      }
      if (isScene && baseIv.start != null) {
        sceneCandidates.push({
          start: baseIv.start,
          end: (_b = baseIv.end) != null ? _b : baseIv.start,
          source: file.path,
          mtime: file.stat.mtime
        });
      }
      const tp = parseTempo(pick(fm, TEMPO_KEYS));
      if (tp) tempoCandidates.push({ tempo: tp, source: file.path, mtime: file.stat.mtime, scene: isScene });
      const cam = parseCamera(pick(fm, CAMERA_KEYS));
      if (cam) cameraCandidates.push({ keys: cam, source: file.path, mtime: file.stat.mtime, scene: isScene });
      const plateRaw = pick(fm, PLATE_KEYS);
      if (plateRaw != null) {
        plateCandidates.push({
          raw: plateRaw,
          range: baseIv.start != null ? { start: baseIv.start, end: (_c = baseIv.end) != null ? _c : baseIv.start } : null,
          source: file.path,
          mtime: file.stat.mtime,
          scene: isScene
        });
      }
      const fx = parseFx(pick(fm, FX_KEYS));
      const kfs = parseKeyframes(pick(fm, KEYFRAME_KEYS));
      const manual = Number(pick(fm, ["\u6743\u91CD", "weight"]));
      if (isFinite(manual) && manual > 0) {
        curWeight = manual;
      } else {
        const inl = backlinks.get(file.path) || 0;
        const kb = file.stat.size / 1024;
        curWeight = 1 + Math.log10(1 + inl) * 1.1 + Math.log10(1 + kb / 2) * 0.55;
      }
      curIcon = toStr(pick(fm, ["\u56FE\u6807", "icon"]));
      const routeName = toStr(pick(fm, ROUTE_NAME_KEYS));
      const rawStops = pick(fm, STOPS_KEYS);
      if (routeName && Array.isArray(rawStops)) {
        const num = (v) => {
          const n = Number(v);
          return isFinite(n) ? n : void 0;
        };
        const flowNum = (v) => {
          if (v === true || /^(是|true|yes|开)$/i.test(String(v))) return 1;
          if (v === false || /^(否|false|no|关)$/i.test(String(v))) return 0;
          const n = Number(v);
          return isFinite(n) ? n : void 0;
        };
        rawRoutes.push({
          path: file.path,
          title: file.basename,
          name: routeName,
          stops: rawStops,
          style: toStr(pick(fm, ["\u98CE\u683C", "style"])) || void 0,
          curve: num(pick(fm, ["\u66F2\u5EA6", "curve"])),
          dash: toStr(pick(fm, ["\u7EBF\u578B", "dash"])) || void 0,
          arrow: toStr(pick(fm, ["\u7BAD\u5934", "arrow"])) || void 0,
          flow: flowNum(pick(fm, ["\u6D41\u52A8", "flow"])),
          width: num(pick(fm, ["\u7EBF\u5BBD", "width"])),
          color: toStr(pick(fm, ["\u8DEF\u7EBF\u989C\u8272", "\u989C\u8272", "color"])) || void 0,
          start: baseIv.start,
          end: baseIv.end
        });
      }
      const push = (coord, label, layer, iv, src, hierarchy) => {
        const [lat, lng] = coord;
        const [gLng, gLat] = isGcj ? [lng, lat] : wgs84ToGcj02(lng, lat);
        out.push({
          id: `${file.path}#${out.length}`,
          path: file.path,
          title: file.basename,
          label: label || file.basename,
          lat,
          lng,
          gLat,
          gLng,
          layer: layer || baseLayer,
          hierarchy: hierarchy || baseHierarchy,
          crs: isGcj ? "gcj02" : "wgs84",
          start: iv ? iv.start : baseIv.start,
          end: iv ? iv.end : baseIv.end,
          tags,
          mtime: file.stat.mtime,
          weight: curWeight,
          icon: curIcon || void 0,
          fx,
          keys: kfs,
          source: src || { key: "\u5750\u6807", field: "coord", index: -1 }
        });
      };
      let any = false;
      const worldName = toStr(pick(fm, WORLD_KEYS));
      if (worldName) {
        const pos = parsePercentPair(pick(fm, POS_KEYS));
        if (pos) {
          const [px, py] = pos;
          out.push({
            id: `${file.path}#w`,
            path: file.path,
            title: file.basename,
            label: file.basename,
            lat: worldYToLat(py * 256, 0),
            lng: worldXToLng(px * 256, 0),
            gLat: worldYToLat(py * 256, 0),
            gLng: worldXToLng(px * 256, 0),
            layer: baseLayer,
            hierarchy: baseHierarchy,
            crs: "wgs84",
            start: baseIv.start,
            end: baseIv.end,
            tags,
            mtime: file.stat.mtime,
            world: worldName,
            px,
            py,
            weight: curWeight,
            icon: curIcon || void 0,
            fx,
            keys: kfs,
            source: { key: "\u4F4D\u7F6E", field: "coord", index: -1 }
          });
          any = true;
        } else skipped++;
      }
      const coordHit = pickWithKey(fm, COORD_KEYS);
      if (coordHit) {
        const coord = parseCoord(coordHit.value);
        if (coord) {
          push(coord, "", void 0, void 0, { key: coordHit.key, field: "coord", index: -1 });
          any = true;
        } else skipped++;
      }
      const listHit = pickWithKey(fm, PLACES_KEYS);
      if (listHit) {
        parsePlaceList(listHit.value).forEach((item, i) => {
          push(item.coord, item.name || "", item.layer, item.interval, {
            key: listHit.key,
            field: "list",
            index: i
          }, item.hierarchy);
          any = true;
        });
      }
      if (!any) continue;
    }
    if (activeScope) {
      const prefix = activeScope.folder + "/";
      out.splice(0, out.length, ...out.filter((p) => p.path.startsWith(prefix)));
      rawRoutes.splice(0, rawRoutes.length, ...rawRoutes.filter((r) => r.path.startsWith(prefix)));
    }
    this.scope = activeScope;
    this.sceneWorld = activeWorld;
    this.sceneNotes = sceneNotes;
    out.sort((a, b) => b.mtime - a.mtime);
    this.places = out;
    this.routes = resolveRoutes(rawRoutes, out);
    const onlyActive = (arr) => activeScope ? arr.filter((x) => x.source === activeScope.source) : arr;
    const scene = pickScene(
      onlyActive(tempoCandidates),
      onlyActive(cameraCandidates),
      onlyActive(sceneCandidates),
      (raw) => resolveCamera(raw, out)
    );
    this.tempo = scene.tempo;
    this.tempoSource = scene.tempoSource;
    this.camera = scene.camera;
    this.cameraSource = scene.cameraSource;
    this.sceneRange = scene.sceneRange;
    const plateBest = electPreferred(plateCandidates);
    this.plateYears = plateBest ? parsePlateYears(plateBest.raw, (_d = plateBest.range) != null ? _d : scene.sceneRange) : null;
    this.plateSource = (_e = plateBest == null ? void 0 : plateBest.source) != null ? _e : "";
    this.sceneSource = scene.sceneSource;
    const counts = /* @__PURE__ */ new Map();
    for (const p of out) counts.set(p.layer, (counts.get(p.layer) || 0) + 1);
    this.stats = {
      total: out.length,
      layers: Array.from(counts.entries()).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
      skipped,
      lastBuildMs: Math.round(performance.now() - t0)
    };
    return this.stats;
  }
  /** 笔记改动后延迟重建，避免频繁扫描 */
  scheduleRebuild(onDone, delay = 600) {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(async () => {
      this.timer = null;
      await this.rebuild();
      onDone == null ? void 0 : onDone();
    }, delay);
  }
  visible(hidden) {
    const w = this.activeWorld;
    return this.places.filter((p) => (p.world || "") === w && !hidden.has(p.layer));
  }
  /** 图片世界的拖拽写回 */
  updateLocalWorld(p, px, py) {
    p.px = px;
    p.py = py;
    p.lat = p.gLat = worldYToLat(py * 256, 0);
    p.lng = p.gLng = worldXToLng(px * 256, 0);
  }
  /** 拖拽写库后同步内存，避免等重建导致的跳回 */
  updateLocal(p, lat, lng) {
    p.lat = lat;
    p.lng = lng;
    const [gLng, gLat] = p.crs === "gcj02" ? [lng, lat] : wgs84ToGcj02(lng, lat);
    p.gLng = gLng;
    p.gLat = gLat;
  }
  find(path) {
    return this.places.find((p) => p.path === path);
  }
};
function deriveLayer(tags) {
  const known = ["\u5B98\u65B9\u5EFA\u7B51", "\u6587\u5316\u573A\u9986", "\u5B9D\u85CF\u9910\u9986", "\u4E2A\u4EBA\u8DB3\u8FF9", "\u5386\u53F2\u4E8B\u4EF6"];
  for (const t of tags) {
    const hit = known.find((k) => t === k || t.includes(k));
    if (hit) return hit;
  }
  return null;
}
function parseStop(raw) {
  var _a, _b, _c, _d;
  if (typeof raw === "string") {
    const parts = raw.split("|").map((x) => x.trim());
    if (!parts[0]) return null;
    return { name: parts[0], date: parts[1] || void 0, note: parts[2] || void 0 };
  }
  if (raw && typeof raw === "object") {
    const name = toStr((_b = (_a = raw.\u540D\u79F0) != null ? _a : raw.name) != null ? _b : raw.\u5730\u70B9);
    if (!name) return null;
    return {
      name,
      date: toStr((_c = raw.\u65E5\u671F) != null ? _c : raw.date) || void 0,
      note: toStr((_d = raw.\u5907\u6CE8) != null ? _d : raw.note) || void 0
    };
  }
  return null;
}
function resolveRoutes(raws, places) {
  const byName = /* @__PURE__ */ new Map();
  for (const p of places) {
    if (p.label && !byName.has(p.label)) byName.set(p.label, p);
    if (!byName.has(p.title)) byName.set(p.title, p);
    const base = (p.path.replace(/\.md$/, "").split("/").pop() || "").trim();
    if (base && !byName.has(base)) byName.set(base, p);
    const bare = base.replace(/^\d+[-_.、\s]*/, "").trim();
    if (bare && !byName.has(bare)) byName.set(bare, p);
  }
  const out = [];
  raws.forEach((r, i) => {
    var _a, _b, _c, _d, _e;
    const stops = [];
    let missing = 0;
    for (const raw of r.stops) {
      const st = parseStop(raw);
      if (!st) {
        missing++;
        continue;
      }
      const bare = st.name.replace(/[（(].*?[)）]/g, "").trim();
      let hit = byName.get(st.name) || byName.get(bare);
      if (!hit) {
        let best = null;
        let bestLen = Infinity;
        for (const p of places) {
          for (const cand of [p.label, p.title]) {
            if (cand && cand.length > st.name.length && cand.includes(st.name) && cand.length < bestLen) {
              best = p;
              bestLen = cand.length;
            }
          }
        }
        hit = best || void 0;
      }
      if (!hit) {
        missing++;
        continue;
      }
      stops.push({
        name: st.name,
        date: st.date,
        year: st.date ? parseYearToken(st.date, false) : null,
        note: st.note,
        lat: hit.lat,
        lng: hit.lng,
        gLat: hit.gLat,
        gLng: hit.gLng,
        placeId: hit.id
      });
    }
    if (stops.length >= 2) {
      const style = toStr(r.style) || "\u884C\u519B";
      const preset = ROUTE_PRESETS[style] || ROUTE_PRESETS["\u884C\u519B"];
      const years = stops.map((s) => s.year).filter((y) => y != null && isFinite(y));
      const derivedStart = years.length ? Math.min(...years) : null;
      const derivedEnd = years.length ? Math.max(...years) : null;
      let start = (_a = r.start) != null ? _a : derivedStart;
      let end = (_b = r.end) != null ? _b : derivedEnd;
      if (start != null && (end == null || end <= start)) end = start + Math.max(1, stops.length - 1);
      out.push({
        path: r.path,
        title: r.title,
        name: r.name,
        color: toStr(r.color) || ROUTE_COLORS[i % ROUTE_COLORS.length],
        stops,
        missing,
        style,
        curve: (_c = r.curve) != null ? _c : preset.curve,
        dash: r.dash || preset.dash,
        arrow: r.arrow || preset.arrow,
        flow: (_d = r.flow) != null ? _d : preset.flow,
        width: (_e = r.width) != null ? _e : preset.width,
        start,
        end
      });
    }
  });
  return out;
}
function resolveCamera(raw, places) {
  const out = [];
  for (const k of raw) {
    let lng = k.lng;
    let lat = k.lat;
    let zoom = k.zoom;
    if ((lng == null || lat == null) && k.hierarchy) {
      const hits = places.filter((p) => {
        const h = p.hierarchy || "";
        return h === k.hierarchy || h.startsWith(`${k.hierarchy}/`);
      });
      if (!hits.length) continue;
      let minLng = Infinity;
      let maxLng = -Infinity;
      let minLat = Infinity;
      let maxLat = -Infinity;
      for (const p of hits) {
        minLng = Math.min(minLng, p.lng);
        maxLng = Math.max(maxLng, p.lng);
        minLat = Math.min(minLat, p.lat);
        maxLat = Math.max(maxLat, p.lat);
      }
      lng = (minLng + maxLng) / 2;
      lat = (minLat + maxLat) / 2;
      if (zoom == null) {
        const span = Math.max(maxLng - minLng, (maxLat - minLat) * 1.4, 0.02);
        zoom = Math.max(3, Math.min(12, Math.log2(320 / span)));
      }
    }
    if (lng == null || lat == null) continue;
    out.push({ t: k.t, lng, lat, zoom: zoom != null ? zoom : 6, ease: k.ease });
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}

// src/edit/history.ts
var EditHistory = class {
  constructor(app) {
    this.app = app;
    this.undoStack = [];
    this.redoStack = [];
    this.limit = 60;
  }
  push(op) {
    this.undoStack.push(op);
    while (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack.length = 0;
  }
  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }
  peekUndo() {
    return this.undoStack[this.undoStack.length - 1] || null;
  }
  peekRedo() {
    return this.redoStack[this.redoStack.length - 1] || null;
  }
  takeUndo() {
    const op = this.undoStack.pop();
    if (!op) return null;
    this.redoStack.push(op);
    return op;
  }
  takeRedo() {
    const op = this.redoStack.pop();
    if (!op) return null;
    this.undoStack.push(op);
    return op;
  }
  clear() {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }
};

// src/ai/gazetteer.ts
var SUFFIXES = [
  "\u7279\u522B\u884C\u653F\u533A",
  "\u81EA\u6CBB\u533A",
  "\u81EA\u6CBB\u5DDE",
  "\u81EA\u6CBB\u53BF",
  "\u5730\u533A",
  "\u65B0\u533A",
  "\u7701",
  "\u5E02",
  "\u53BF",
  "\u533A",
  "\u5DDE",
  "\u65D7",
  "\u76DF"
];
var cache4 = null;
var cacheApp = null;
function buildGazetteerMap(obj) {
  const map = /* @__PURE__ */ new Map();
  for (const [k, v] of Object.entries(obj)) {
    if (Array.isArray(v) && v.length === 2) map.set(k, v);
  }
  for (const [k, v] of Array.from(map.entries())) {
    for (const s of SUFFIXES) {
      if (k.length > s.length + 1 && k.endsWith(s)) {
        const alias = k.slice(0, -s.length);
        if (!map.has(alias)) map.set(alias, v);
      }
    }
  }
  return map;
}
async function loadGazetteer(app) {
  if (cache4 && cacheApp === app) return cache4;
  const path = `${app.vault.configDir}/plugins/fangyu/data/gazetteer.json`;
  const raw = await app.vault.adapter.read(path);
  const obj = JSON.parse(raw);
  const map = buildGazetteerMap(obj);
  cache4 = map;
  cacheApp = app;
  return map;
}

// src/ai/extract.ts
function insertCoordField(content, lat, lng) {
  const crlf = /\r\n/.test(content);
  const nl = crlf ? "\r\n" : "\n";
  const line = `\u5750\u6807: ${lat.toFixed(4)}, ${lng.toFixed(4)}`;
  const m = /^---\r?\n[\s\S]*?\r?\n---/.exec(content);
  if (m) {
    const fmEnd = content.lastIndexOf("---", m.index + m[0].length);
    const head = content.slice(0, fmEnd).replace(/\r?\n$/, "");
    const tail = content.slice(fmEnd);
    return head + nl + line + nl + tail;
  }
  return `---${nl}${line}${nl}---${nl}${nl}${content}`;
}
function stripFrontmatter(content) {
  return content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
}
var MAX_BODY = 3e3;
var MAX_PER_NOTE = 3;
var FAMOUS_2CHAR = /* @__PURE__ */ new Set([
  "\u5317\u4EAC",
  "\u4E0A\u6D77",
  "\u5929\u6D25",
  "\u91CD\u5E86",
  "\u5E7F\u5DDE",
  "\u6DF1\u5733",
  "\u676D\u5DDE",
  "\u5357\u4EAC",
  "\u6B66\u6C49",
  "\u6210\u90FD",
  "\u897F\u5B89",
  "\u82CF\u5DDE",
  "\u957F\u6C99",
  "\u90D1\u5DDE",
  "\u9752\u5C9B",
  "\u53A6\u95E8",
  "\u798F\u5DDE",
  "\u6606\u660E",
  "\u8D35\u9633",
  "\u5357\u5B81",
  "\u6D77\u53E3",
  "\u4E09\u4E9A",
  "\u62C9\u8428",
  "\u5170\u5DDE",
  "\u897F\u5B81",
  "\u94F6\u5DDD",
  "\u957F\u6625",
  "\u6C88\u9633",
  "\u5927\u8FDE",
  "\u6D4E\u5357",
  "\u5408\u80A5",
  "\u5357\u660C",
  "\u592A\u539F",
  "\u6D1B\u9633",
  "\u5F00\u5C01",
  "\u626C\u5DDE",
  "\u7ECD\u5174",
  "\u5609\u5174",
  "\u6E56\u5DDE",
  "\u6E29\u5DDE",
  "\u5B81\u6CE2",
  "\u65E0\u9521",
  "\u5E38\u5DDE",
  "\u5F90\u5DDE",
  "\u4F5B\u5C71",
  "\u4E1C\u839E",
  "\u73E0\u6D77",
  "\u6C55\u5934",
  "\u6842\u6797",
  "\u5927\u7406",
  "\u4E3D\u6C5F",
  "\u5E73\u9065",
  "\u6566\u714C",
  "\u6CF0\u5C71",
  "\u9EC4\u5C71",
  "\u5E90\u5C71",
  "\u534E\u5C71",
  "\u8861\u5C71",
  "\u5CE8\u7709",
  "\u897F\u6E56",
  "\u592A\u6E56",
  "\u6545\u5BAB",
  "\u5929\u575B",
  "\u957F\u57CE",
  "\u9999\u5C71"
]);
var STOPWORDS = /* @__PURE__ */ new Set([
  "\u96EA\u5C71",
  "\u9AD8\u539F",
  "\u76C6\u5730",
  "\u5E73\u539F",
  "\u6CB3\u8C37",
  "\u5C71\u53E3",
  "\u8349\u539F",
  "\u6C99\u6F20",
  "\u4E18\u9675",
  "\u6D77\u5C9B",
  "\u534A\u5C9B",
  "\u5927\u9646",
  "\u9057\u5740",
  "\u53E4\u57CE",
  "\u65B0\u6751",
  "\u4E1C\u6751",
  "\u897F\u6751",
  "\u5357\u5C71",
  "\u5317\u5C71"
]);
function findPlaces(text, gaz) {
  const counts = /* @__PURE__ */ new Map();
  let i = 0;
  while (i < text.length) {
    let hit = "";
    const maxLen = Math.min(8, text.length - i);
    for (let len = maxLen; len >= 2; len--) {
      const sub = text.substr(i, len);
      if (gaz.has(sub)) {
        hit = sub;
        break;
      }
    }
    if (hit) {
      counts.set(hit, (counts.get(hit) || 0) + 1);
      i += hit.length;
    } else {
      i++;
    }
  }
  return counts;
}
async function extractForFile(file, raw, gaz) {
  const body = stripFrontmatter(raw).slice(0, MAX_BODY);
  const title = file.basename;
  const titleHits = findPlaces(title, gaz);
  const bodyHits = findPlaces(body, gaz);
  const all = /* @__PURE__ */ new Map();
  for (const [k, v] of bodyHits) all.set(k, { hits: v, inTitle: false });
  for (const [k, v] of titleHits) {
    const cur = all.get(k);
    all.set(k, { hits: (cur ? cur.hits : 0) + v, inTitle: true });
  }
  const out = [];
  for (const [name, info] of all) {
    if (STOPWORDS.has(name)) continue;
    const score = (info.inTitle ? 3 : 0) + Math.min(info.hits, 3);
    if (name.length === 2 && !FAMOUS_2CHAR.has(name)) continue;
    if (!info.inTitle && info.hits < 2) continue;
    const coord = gaz.get(name);
    if (!coord) continue;
    out.push({
      path: file.path,
      basename: file.basename,
      name,
      lat: coord[0],
      lng: coord[1],
      score,
      inTitle: info.inTitle,
      hits: info.hits
    });
  }
  out.sort((a, b) => b.score - a.score || b.hits - a.hits);
  return out.slice(0, MAX_PER_NOTE);
}

// src/ui/batchCoordModal.ts
var import_obsidian6 = require("obsidian");
var BatchCoordModal = class extends import_obsidian6.Modal {
  constructor(app, rows, onApply) {
    super(app);
    this.rows = rows;
    this.onApply = onApply;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("fy-batch");
    this.titleEl.setText("\u6279\u91CF\u5750\u6807\u5316");
    const total = this.rows.length;
    const okCount = () => this.rows.filter((r) => r.checked).length;
    contentEl.createDiv({
      cls: "fy-batch-hint",
      text: `\u626B\u63CF\u5230 ${total} \u7BC7\u7B14\u8BB0\u542B\u53EF\u8BC6\u522B\u5730\u540D\u3002\u52FE\u9009\u540E\u5199\u5165\u300C\u5750\u6807\u300D\u5B57\u6BB5\uFF0C\u5176\u4F59 frontmatter \u4E0D\u52A8\u3002`
    });
    const toolbar = contentEl.createDiv({ cls: "fy-batch-toolbar" });
    const btnAll = toolbar.createEl("button", { cls: "fy-btn", text: "\u5168\u9009" });
    const btnNone = toolbar.createEl("button", { cls: "fy-btn", text: "\u5168\u4E0D\u9009" });
    const counter = toolbar.createSpan({ cls: "fy-batch-count" });
    const list = contentEl.createDiv({ cls: "fy-batch-list" });
    const refreshCount = () => {
      counter.setText(`\u5DF2\u9009 ${okCount()} / ${total}`);
      applyBtn.setText(`\u5199\u5165 ${okCount()} \u6761`);
      applyBtn.disabled = okCount() === 0;
    };
    for (const row of this.rows) {
      const item = list.createDiv({ cls: "fy-batch-row" });
      const cb = item.createEl("input", { type: "checkbox" });
      cb.checked = row.checked;
      cb.onchange = () => {
        row.checked = cb.checked;
        refreshCount();
      };
      const name = item.createDiv({ cls: "fy-batch-name" });
      name.createSpan({ text: row.file.basename });
      name.createSpan({ cls: "fy-batch-path", text: row.file.parent ? row.file.parent.path : "/" });
      const sel = item.createEl("select", { cls: "dropdown" });
      row.candidates.forEach((c, i) => {
        sel.createEl("option", {
          value: String(i),
          text: `${c.name} \xB7 ${c.lat.toFixed(3)}, ${c.lng.toFixed(3)}${c.inTitle ? " \xB7\u6807\u9898" : ""}`
        });
      });
      sel.value = String(row.chosen);
      sel.onchange = () => {
        row.chosen = Number(sel.value);
        if (!row.checked) {
          row.checked = true;
          cb.checked = true;
          refreshCount();
        }
      };
      if (row.candidates.length > 1) {
        sel.title = "\u591A\u4E2A\u5019\u9009\uFF0C\u53EF\u5207\u6362";
      }
    }
    btnAll.onclick = () => {
      this.rows.forEach((r) => r.checked = true);
      list.querySelectorAll("input[type=checkbox]").forEach((el) => el.checked = true);
      refreshCount();
    };
    btnNone.onclick = () => {
      this.rows.forEach((r) => r.checked = false);
      list.querySelectorAll("input[type=checkbox]").forEach((el) => el.checked = false);
      refreshCount();
    };
    const actions = contentEl.createDiv({ cls: "fy-modal-actions" });
    const cancel = actions.createEl("button", { text: "\u53D6\u6D88" });
    cancel.onclick = () => this.close();
    const applyBtn = actions.createEl("button", { text: "\u5199\u5165 0 \u6761", cls: "mod-cta" });
    applyBtn.onclick = () => {
      this.close();
      this.onApply(this.rows.filter((r) => r.checked));
    };
    refreshCount();
    const warn = contentEl.createDiv({ cls: "fy-batch-warn" });
    warn.setText("\u63D0\u793A\uFF1A\u5730\u540D\u5E93\u6765\u81EA Wikidata\uFF08\u7EA6 3.6 \u4E07\u6761\uFF09\uFF0C\u53EA\u505A\u540D\u79F0\u5339\u914D\uFF0C\u4E0D\u7406\u89E3\u4E0A\u4E0B\u6587\u3002\u540C\u540D\u5730\u70B9\u53EF\u80FD\u9009\u9519\uFF0C\u8BF7\u626B\u4E00\u773C\u518D\u786E\u8BA4\u3002");
  }
  onClose() {
    this.contentEl.empty();
  }
};

// src/ui/sceneSwitchModal.ts
var import_obsidian7 = require("obsidian");
var SceneSwitchModal = class extends import_obsidian7.SuggestModal {
  constructor(app, items, onPick) {
    super(app);
    this.items = items;
    this.onPick = onPick;
    this.setPlaceholder("\u9009\u62E9\u56FE\u5FD7\u8303\u56F4\uFF08\u8F93\u5165\u53EF\u7B5B\u9009\uFF1B\u7B2C\u4E00\u9879\u6062\u590D\u5168\u5E93\uFF09");
  }
  getSuggestions(query) {
    const q = query.trim().toLowerCase();
    if (!q) return this.items;
    return this.items.filter(
      (i) => i.name.toLowerCase().includes(q) || i.folder.toLowerCase().includes(q)
    );
  }
  renderSuggestion(item, el) {
    el.createDiv({ text: item.name });
    el.createEl("small", { text: item.folder ? `\u8303\u56F4\uFF1A${item.folder}` : "\u6240\u6709\u7B14\u8BB0" });
  }
  onChooseSuggestion(item) {
    this.onPick(item);
  }
};

// src/pack/pack.ts
var PACK_FORMAT = "fangyu-pack/1";
var PACK_SCHEMA = 1;
async function ensureDir(adapter, path) {
  if (!path) return;
  const segs = path.split("/").filter(Boolean);
  let cur = "";
  for (const s of segs) {
    cur = cur ? cur + "/" + s : s;
    if (!await adapter.exists(cur)) await adapter.mkdir(cur);
  }
}
function joinPath(a, b) {
  if (!a) return b;
  if (!b) return a;
  return a.replace(/\/$/, "") + "/" + b;
}
function setField(content, key, value) {
  const re = new RegExp(`^\\s*${key}\\s*[:\uFF1A].*$`, "m");
  if (re.test(content)) return content.replace(re, `${key}: ${value}`);
  if (/^---\r?\n/.test(content)) return content.replace(/^---\r?\n/, `---
${key}: ${value}
`);
  return content;
}
function stripScope(content) {
  return content.split(/\r?\n/).filter((line) => !/^\s*范围\s*[:：]/.test(line)).join("\n");
}
async function exportPack(app, opts) {
  var _a;
  const scope = opts.folder.replace(/\/$/, "");
  const prefix = scope + "/";
  const pick2 = app.vault.getFiles().filter((f) => f.path.startsWith(prefix) && f.extension === "md").sort((a, b) => a.path.localeCompare(b.path));
  if (!pick2.length) throw new Error(`\u65B9\u8206\uFF1A${scope} \u91CC\u6CA1\u6709\u7B14\u8BB0\u53EF\u4EE5\u6253\u5305`);
  const dir = joinPath(opts.destRoot, packFolderName(opts.title));
  await ensureDir(app.vault.adapter, dir);
  const files = [];
  const linkedOutside = [];
  const copied = /* @__PURE__ */ new Set();
  let skipped = 0;
  const inScope = (path) => path.startsWith(prefix);
  const world = (_a = opts.world) != null ? _a : null;
  const worldExt = (world == null ? void 0 : world.image) ? (world.image.split(".").pop() || "png").toLowerCase() : "";
  const worldName = (world == null ? void 0 : world.image) ? `\u5E95\u56FE.${worldExt}` : null;
  for (const f of pick2) {
    const rel = f.path.slice(prefix.length);
    const dest = joinPath(dir, rel);
    await ensureDir(app.vault.adapter, dest.split("/").slice(0, -1).join("/"));
    let text = await app.vault.read(f);
    if (opts.scenePath && f.path === opts.scenePath) {
      text = stripScope(text);
      if (worldName) text = setField(text, "\u5E95\u56FE", worldName);
    }
    text = await rewriteLinks(app, text, f.path, rel, dir, inScope, linkedOutside, copied, (rel2) => {
      if (!files.includes(rel2)) files.push(rel2);
    });
    await app.vault.adapter.write(dest, text);
    files.push(rel);
  }
  const ASSET_EXT = /* @__PURE__ */ new Set(["png", "jpg", "jpeg", "webp", "gif", "svg"]);
  const assets = app.vault.getFiles().filter(
    (f) => f.path.startsWith(prefix) && ASSET_EXT.has(f.extension.toLowerCase()) && !f.path.includes(".fangyu/")
  );
  for (const f of assets) {
    const rel = f.path.slice(prefix.length);
    const dest = joinPath(dir, rel);
    await ensureDir(app.vault.adapter, dest.split("/").slice(0, -1).join("/"));
    const buf = await app.vault.readBinary(f);
    await app.vault.adapter.writeBinary(dest, buf);
    files.push(rel);
  }
  if ((world == null ? void 0 : world.image) && worldName) {
    const src = world.image.includes("/") ? world.image : `${world.source.split("/").slice(0, -1).join("/")}/${world.image}`;
    if (await app.vault.adapter.exists(src)) {
      const buf = await app.vault.readBinary(app.vault.getAbstractFileByPath(src));
      await app.vault.adapter.writeBinary(joinPath(dir, worldName), buf);
      files.push(worldName);
    } else {
      skipped++;
    }
  }
  const manifest = {
    format: PACK_FORMAT,
    schema: PACK_SCHEMA,
    app: "fangyu",
    version: opts.version,
    title: opts.title,
    scope: ".",
    scene: opts.scenePath ? opts.scenePath.slice(prefix.length) : null,
    created: (/* @__PURE__ */ new Date()).toISOString(),
    source: app.vault.getName(),
    files,
    world: world ? { id: world.id, image: worldName } : void 0,
    linkedOutside: linkedOutside.length ? linkedOutside : void 0,
    skipped
  };
  await app.vault.adapter.write(
    joinPath(dir, "manifest.json"),
    JSON.stringify(manifest, null, 2)
  );
  return { dir, files: files.length, skipped, manifest };
}
function packFolderName(title) {
  return `${safeFileName(title)}.fangyu`;
}
var IMAGE_EXT = /* @__PURE__ */ new Set(["png", "jpg", "jpeg", "webp", "gif", "svg"]);
var LINK_RE = /(!?)\[\[([^\]]+)\]\]/g;
function splitLink(inner) {
  const bar = inner.indexOf("|");
  const left = bar >= 0 ? inner.slice(0, bar) : inner;
  const alias = bar >= 0 ? inner.slice(bar + 1) : "";
  const hash = left.indexOf("#");
  const target = (hash >= 0 ? left.slice(0, hash) : left).trim();
  return { target, alias: alias || left.trim() };
}
async function rewriteLinks(app, text, sourcePath, relFrom, packDir, inScope, linkedOutside, copied, addFile) {
  var _a;
  const matches = Array.from(text.matchAll(LINK_RE));
  if (!matches.length) return text;
  let out = "";
  let last = 0;
  for (const m of matches) {
    const [raw, bang, inner] = m;
    const start = (_a = m.index) != null ? _a : 0;
    out += text.slice(last, start);
    last = start + raw.length;
    const { target, alias } = splitLink(inner);
    if (!target) {
      out += raw;
      continue;
    }
    const dest = app.metadataCache.getFirstLinkpathDest(target, sourcePath);
    if (dest && inScope(dest.path)) {
      out += raw;
      continue;
    }
    const ext = (target.split(".").pop() || "").toLowerCase();
    if (bang && dest && IMAGE_EXT.has(ext)) {
      const base = dest.name || dest.path.split("/").pop() || "img";
      const rel = `\u9644\u4EF6/${base}`;
      if (!copied.has(rel)) {
        await ensureDir(app.vault.adapter, `${packDir}/\u9644\u4EF6`);
        const buf = await app.vault.readBinary(dest);
        await app.vault.adapter.writeBinary(`${packDir}/${rel}`, buf);
        copied.add(rel);
        addFile(rel);
      }
      out += `![[${rel}]]`;
      continue;
    }
    linkedOutside.push({ from: relFrom, target });
    out += alias || target;
  }
  out += text.slice(last);
  return out;
}

// src/main.ts
var FangyuPlugin = class extends import_obsidian8.Plugin {
  async onload() {
    await this.loadSettings();
    this.index = new PlaceIndex(this.app);
    this.history = new EditHistory(this.app);
    this.registerView(VIEW_TYPE_FANGYU_MAP, (leaf) => new FangyuMapView(leaf, this));
    this.addRibbonIcon("map", "\u6253\u5F00\u65B9\u8206\u5730\u56FE", () => void this.activateView());
    this.addCommand({
      id: "open-map",
      name: "\u6253\u5F00\u5730\u56FE",
      callback: () => void this.activateView()
    });
    this.addCommand({
      id: "rebuild-index",
      name: "\u91CD\u5EFA\u5730\u70B9\u7D22\u5F15",
      callback: async () => {
        const st = await this.rebuildIndex();
        new import_obsidian8.Notice(`\u65B9\u8206\uFF1A${st.total} \u4E2A\u5730\u70B9\uFF0C${st.layers.length} \u4E2A\u56FE\u5C42\uFF0C${st.lastBuildMs}ms`);
      }
    });
    this.addCommand({
      id: "export-screenshot",
      name: "\u5BFC\u51FA\u5F53\u524D\u5730\u56FE\u622A\u56FE",
      callback: async () => {
        const log = (m) => this.app.vault.adapter.write(`${this.app.vault.configDir}/plugins/fangyu/last-error.txt`, m);
        try {
          const view = await this.ensureView();
          if (!view) {
            await log("ensureView \u2192 null");
            new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u5730\u56FE\u89C6\u56FE\u521B\u5EFA\u5931\u8D25");
            return;
          }
          const p = await view.exportSnapshot();
          new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u5DF2\u5BFC\u51FA " + p);
        } catch (e) {
          await log("EX " + ((e == null ? void 0 : e.stack) || e));
          console.error("[fangyu] \u622A\u56FE\u5BFC\u51FA\u5931\u8D25", e);
          new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u622A\u56FE\u5BFC\u51FA\u5931\u8D25\uFF0C\u8BE6\u89C1\u63A7\u5236\u53F0");
        }
      }
    });
    this.addCommand({
      id: "fit-all",
      name: "\u7F29\u653E\u5230\u5168\u90E8\u5730\u70B9",
      callback: () => {
        void this.mapView().then((v) => v == null ? void 0 : v.fitAll());
      }
    });
    this.addCommand({
      id: "fly-next",
      name: "\u9010\u4E2A\u6D4F\u89C8\u5730\u70B9",
      callback: () => {
        void this.mapView().then((v) => {
          const t = v == null ? void 0 : v.flyNext();
          if (t) new import_obsidian8.Notice("\u65B9\u8206\uFF1A" + t);
        });
      }
    });
    this.addCommand({
      id: "undo-edit",
      name: "\u64A4\u9500\u4E0A\u6B21\u5750\u6807\u4FEE\u6539",
      callback: () => void this.undoEdit()
    });
    this.addCommand({
      id: "redo-edit",
      name: "\u91CD\u505A\u5750\u6807\u4FEE\u6539",
      callback: () => void this.redoEdit()
    });
    const levels = [
      ["level-globe", "\u89C6\u89D2\uFF1A\u5730\u7403", 2.2],
      ["level-asia", "\u89C6\u89D2\uFF1A\u4E9A\u6D32", 3.4],
      ["level-china", "\u89C6\u89D2\uFF1A\u4E2D\u56FD", 4.6],
      ["level-province", "\u89C6\u89D2\uFF1A\u7701", 7.2],
      ["level-city", "\u89C6\u89D2\uFF1A\u5E02", 10.4]
    ];
    for (const [id, name, z] of levels) {
      this.addCommand({
        id,
        name,
        callback: () => void this.mapView().then((v) => v == null ? void 0 : v.setZoomLevel(z))
      });
    }
    this.addCommand({
      id: "all-years",
      name: "\u663E\u793A\u5168\u90E8\u5E74\u4EE3",
      callback: () => {
        void this.mapView().then((v) => v == null ? void 0 : v.setYear(null));
      }
    });
    this.addCommand({
      id: "this-year",
      name: "\u8DF3\u5230\u73B0\u5728",
      callback: () => {
        void this.mapView().then((v) => v == null ? void 0 : v.setYear((/* @__PURE__ */ new Date()).getFullYear()));
      }
    });
    this.addCommand({
      id: "batch-geocode",
      name: "AI\uFF1A\u6279\u91CF\u8BC6\u522B\u5730\u540D\u5E76\u5199\u5750\u6807",
      callback: () => void this.runBatchGeocode()
    });
    this.addCommand({
      id: "export-narrative",
      name: "\u5BFC\u51FA\u5F53\u524D\u5E74\u4EE3\u7684\u53D9\u4E8B\u7B14\u8BB0",
      callback: () => void this.exportNarrative()
    });
    this.addCommand({
      id: "cycle-world",
      name: "\u5207\u6362\u5E95\u56FE\u4E16\u754C",
      callback: () => void this.mapView().then((v) => v == null ? void 0 : v.cycleWorld())
    });
    this.addCommand({
      id: "cycle-globe-view",
      name: "\u5207\u6362\u7403\u4F53\u89C6\u56FE\u6A21\u5F0F\uFF08\u81EA\u52A8 / \u59CB\u7EC8\u7403\u4F53 / \u59CB\u7EC8\u5E73\u9762\uFF09",
      callback: async () => {
        const order = ["auto", "globe", "flat"];
        const next = order[(order.indexOf(this.settings.globeView) + 1) % order.length];
        this.settings.globeView = next;
        await this.saveSettings();
        const label = next === "auto" ? "\u81EA\u52A8\uFF08\u7403 \u2194 \u5E73\u9762\uFF09" : next === "globe" ? "\u59CB\u7EC8\u7403\u4F53" : "\u59CB\u7EC8\u5E73\u9762";
        new import_obsidian8.Notice(`\u65B9\u8206\uFF1A\u7403\u4F53\u89C6\u56FE \u2192 ${label}`);
      }
    });
    this.addCommand({
      id: "rebuild-view",
      name: "\u91CD\u5EFA\u5730\u56FE\u89C6\u56FE",
      callback: async () => {
        const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_FANGYU_MAP);
        for (const l of leaves) l.detach();
        await new Promise((r) => window.setTimeout(r, 300));
        await this.ensureView();
      }
    });
    this.addCommand({
      id: "export-plate",
      name: "\u5BFC\u51FA\u56FE\u7248\uFF08\u5E26\u6807\u9898\u56FE\u4F8B\uFF09",
      callback: async () => {
        const view = await this.ensureView();
        if (!view) {
          new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u5730\u56FE\u89C6\u56FE\u521B\u5EFA\u5931\u8D25");
          return;
        }
        try {
          const p = await view.exportPlate();
          new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u5DF2\u5BFC\u51FA " + p);
        } catch (e) {
          console.error("[fangyu] \u56FE\u7248\u5BFC\u51FA\u5931\u8D25", e);
          try {
            await this.app.vault.adapter.write(
              `${this.app.vault.configDir}/plugins/fangyu/plate-error.txt`,
              String((e == null ? void 0 : e.stack) || e)
            );
          } catch (e2) {
          }
          new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u56FE\u7248\u5BFC\u51FA\u5931\u8D25\uFF0C\u8BE6\u89C1\u63A7\u5236\u53F0");
        }
      }
    });
    this.addCommand({
      id: "export-plates",
      name: "\u6279\u91CF\u5BFC\u51FA\u56FE\u7248\uFF08\u6309\u573A\u666F\u7684 `\u56FE\u7248:` \u5E74\u4EFD\uFF09",
      callback: async () => {
        const view = await this.ensureView();
        if (!view) {
          new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u5730\u56FE\u89C6\u56FE\u521B\u5EFA\u5931\u8D25");
          return;
        }
        try {
          const p = await view.exportPlateBatch();
          new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u56FE\u7248\u5DF2\u5BFC\u51FA \u2192 " + p);
        } catch (e) {
          console.error("[fangyu] \u6279\u91CF\u56FE\u7248\u5BFC\u51FA\u5931\u8D25", e);
          try {
            await this.app.vault.adapter.write(
              `${this.app.vault.configDir}/plugins/fangyu/plates-error.txt`,
              String((e == null ? void 0 : e.stack) || e)
            );
          } catch (e2) {
          }
          new import_obsidian8.Notice("\u65B9\u8206\uFF1A" + ((e == null ? void 0 : e.message) || "\u6279\u91CF\u56FE\u7248\u5BFC\u51FA\u5931\u8D25\uFF0C\u8BE6\u89C1\u63A7\u5236\u53F0"));
        }
      }
    });
    this.addCommand({
      id: "export-pack",
      name: "\u5BFC\u51FA\u5730\u56FE\u5305\uFF08\u5F53\u524D\u573A\u666F \u2192 <\u573A\u666F>.fangyu\uFF09",
      callback: async () => {
        const scope = this.index.scope;
        if (!this.settings.activeScene || !scope) {
          new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u5148\u5207\u5230\u4E00\u4E2A\u573A\u666F\u518D\u6253\u5305\uFF08\u547D\u4EE4\u300C\u5207\u6362\u56FE\u5FD7\u8303\u56F4\u300D\uFF09");
          return;
        }
        try {
          const title = scope.folder.split("/").filter(Boolean).pop() || "\u56FE\u5FD7";
          const base = (this.settings.screenshotFolder || "\u5DE5\u4F5C\u533A").replace(/\/$/, "");
          const r = await exportPack(this.app, {
            folder: scope.folder,
            scenePath: this.index.sceneSource || null,
            title,
            version: this.manifest.version,
            destRoot: `${base ? base + "/" : ""}\u65B9\u8206\u5305`,
            world: this.index.sceneWorld
          });
          new import_obsidian8.Notice(`\u65B9\u8206\uFF1A\u5DF2\u6253\u5305 ${r.files} \u7BC7 \u2192 ${r.dir}`);
        } catch (e) {
          console.error("[fangyu] \u6253\u5305\u5931\u8D25", e);
          new import_obsidian8.Notice("\u65B9\u8206\uFF1A" + ((e == null ? void 0 : e.message) || "\u6253\u5305\u5931\u8D25"));
        }
      }
    });
    this.addCommand({
      id: "focus-reset",
      name: "\u805A\u7126\uFF1A\u91CD\u7F6E\u4E3A\u5168\u56FE",
      callback: async () => {
        this.settings.focus = { country: "", admin1: "" };
        await this.saveSettings();
        for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_FANGYU_MAP)) {
          const v = leaf.view;
          if (v instanceof FangyuMapView) {
            v.syncFocusCountryOptions();
            v.syncFocusAdmin1Options();
            v.fitToFocus();
            v.invalidate();
          }
        }
        new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u805A\u7126\u5DF2\u91CD\u7F6E\u4E3A\u5168\u56FE");
      }
    });
    this.addCommand({
      id: "switch-scene",
      name: "\u5207\u6362\u56FE\u5FD7\u8303\u56F4\uFF08\u5168\u5E93 / \u67D0\u4E2A\u573A\u666F\uFF09",
      callback: () => {
        const items = [{ path: "", name: "\u5168\u5E93\u4E00\u56FE", folder: "" }];
        for (const s of this.index.sceneNotes) {
          items.push({ path: s.path, name: s.name, folder: s.folder });
        }
        if (items.length === 1) {
          new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u8FD8\u6CA1\u53D1\u73B0 `\u7C7B\u578B: \u573A\u666F` \u7684\u7B14\u8BB0");
          return;
        }
        new SceneSwitchModal(this.app, items, (c) => void this.switchScope(c.path, c.name)).open();
      }
    });
    this.addCommand({
      id: "export-frames",
      name: "\u5BFC\u51FA\u5E27\u5E8F\u5217\uFF08PNG 1280\xD7720 / 24fps\uFF09",
      callback: async () => {
        const view = await this.ensureView();
        if (!view) {
          new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u5730\u56FE\u89C6\u56FE\u521B\u5EFA\u5931\u8D25");
          return;
        }
        try {
          const p = await view.exportFrames({ fps: 24, width: 1280, height: 720 });
          new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u5DF2\u5BFC\u51FA\u5E27\u5E8F\u5217 " + p);
        } catch (e) {
          console.error("[fangyu] \u5E27\u5E8F\u5217\u5BFC\u51FA\u5931\u8D25", e);
          try {
            await this.app.vault.adapter.write(
              `${this.app.vault.configDir}/plugins/fangyu/frames-error.txt`,
              String((e == null ? void 0 : e.stack) || e)
            );
          } catch (e2) {
          }
          new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u5E27\u5E8F\u5217\u5BFC\u51FA\u5931\u8D25\uFF0C\u8BE6\u89C1\u63A7\u5236\u53F0");
        }
      }
    });
    this.addSettingTab(new FangyuSettingTab(this.app, this));
    this.registerEvent(
      this.app.metadataCache.on("changed", () => {
        this.index.scheduleRebuild(() => this.refreshViews());
      })
    );
    this.registerEvent(
      this.app.vault.on("delete", () => this.index.scheduleRebuild(() => this.refreshViews()))
    );
    this.registerEvent(
      this.app.vault.on("rename", () => this.index.scheduleRebuild(() => this.refreshViews()))
    );
    if (this.app.workspace.layoutReady) {
      await this.rebuildIndex();
    } else {
      this.app.workspace.onLayoutReady(() => void this.rebuildIndex());
    }
  }
  /** 底图模式变了：通知打开的视图重画 */
  async applyBasemap() {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_FANGYU_MAP)) {
      const v = leaf.view;
      if (v instanceof FangyuMapView) v.applyBasemapMode();
    }
  }
  async rebuildIndex() {
    const stats = await this.index.rebuild({ activeScene: this.settings.activeScene });
    this.refreshViews();
    return stats;
  }
  /** 市级边界缓存状态（给设置面板显示） */
  async admin2CacheInfo() {
    const p = `${this.app.vault.configDir}/plugins/fangyu/data/world-cache/admin2-cn.json`;
    try {
      if (!await this.app.vault.adapter.exists(p)) return { cached: false, size: 0 };
      const text = await this.app.vault.adapter.read(p);
      return { cached: true, size: text.length };
    } catch (e) {
      return { cached: false, size: 0 };
    }
  }
  async admin3CacheInfo() {
    const p = `${this.app.vault.configDir}/plugins/fangyu/data/world-cache/admin3-cn.json`;
    try {
      if (!await this.app.vault.adapter.exists(p)) return { cached: false, size: 0 };
      const text = await this.app.vault.adapter.read(p);
      return { cached: true, size: text.length };
    } catch (e) {
      return { cached: false, size: 0 };
    }
  }
  async redownloadAdmin3() {
    const n = new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u91CD\u65B0\u4E0B\u8F7D\u53BF\u7EA7\u8FB9\u754C\u2026", 0);
    const list = await fetchChinaAdmin3(
      this.app,
      (d, t) => n.setMessage(`\u65B9\u8206\uFF1A\u91CD\u65B0\u4E0B\u8F7D\u53BF\u7EA7\u8FB9\u754C ${d}/${t}`)
    );
    n.hide();
    if (!list) {
      new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u53BF\u7EA7\u8FB9\u754C\u4E0B\u8F7D\u5931\u8D25\uFF0C\u68C0\u67E5\u7F51\u7EDC\u540E\u91CD\u8BD5");
      return false;
    }
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_FANGYU_MAP)) {
      const v = leaf.view;
      if (v instanceof FangyuMapView) v.setAdmin3(list);
    }
    new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u53BF\u7EA7\u8FB9\u754C\u5DF2\u66F4\u65B0");
    return true;
  }
  async clearAdmin3Cache() {
    const p = `${this.app.vault.configDir}/plugins/fangyu/data/world-cache/admin3-cn.json`;
    try {
      if (await this.app.vault.adapter.exists(p)) await this.app.vault.adapter.remove(p);
    } catch (e) {
      console.error("[fangyu] \u6E05\u9664\u53BF\u7EA7\u7F13\u5B58\u5931\u8D25", e);
    }
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_FANGYU_MAP)) {
      const v = leaf.view;
      if (v instanceof FangyuMapView) v.setAdmin3(null);
    }
    new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u53BF\u7EA7\u8FB9\u754C\u7F13\u5B58\u5DF2\u6E05\u9664");
  }
  /** 重新下载市级边界并推给打开的视图 */
  async redownloadAdmin2() {
    const n = new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u91CD\u65B0\u4E0B\u8F7D\u5E02\u7EA7\u8FB9\u754C\u2026", 0);
    const path = await fetchChinaAdmin2(this.app, (d, t) => n.setMessage(`\u65B9\u8206\uFF1A\u91CD\u65B0\u4E0B\u8F7D\u5E02\u7EA7\u8FB9\u754C ${d}/${t}`));
    n.hide();
    if (!path) {
      new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u5E02\u7EA7\u8FB9\u754C\u4E0B\u8F7D\u5931\u8D25\uFF0C\u68C0\u67E5\u7F51\u7EDC\u540E\u91CD\u8BD5");
      return false;
    }
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_FANGYU_MAP)) {
      const v = leaf.view;
      if (v instanceof FangyuMapView) v.setAdmin2(path);
    }
    new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u5E02\u7EA7\u8FB9\u754C\u5DF2\u66F4\u65B0");
    return true;
  }
  /** 清掉市级缓存 */
  async clearAdmin2Cache() {
    const p = `${this.app.vault.configDir}/plugins/fangyu/data/world-cache/admin2-cn.json`;
    try {
      if (await this.app.vault.adapter.exists(p)) await this.app.vault.adapter.remove(p);
    } catch (e) {
      console.error("[fangyu] \u6E05\u9664\u5E02\u7EA7\u7F13\u5B58\u5931\u8D25", e);
    }
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_FANGYU_MAP)) {
      const v = leaf.view;
      if (v instanceof FangyuMapView) v.setAdmin2(null);
    }
    new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u5E02\u7EA7\u8FB9\u754C\u7F13\u5B58\u5DF2\u6E05\u9664");
  }
  /** 切换图志范围：写设置 → 重建索引 → 打开的视图重新取景 */
  async switchScope(path, name) {
    this.settings.activeScene = path;
    await this.saveSettings();
    const st = await this.index.rebuild({ activeScene: path });
    this.refreshViews();
    const cut = path.indexOf(".fangyu/");
    if (cut > 0) {
      try {
        const root = path.slice(0, cut + ".fangyu".length);
        const mf = JSON.parse(await this.app.vault.adapter.read(`${root}/manifest.json`));
        if (Number(mf == null ? void 0 : mf.schema) > PACK_SCHEMA) {
          new import_obsidian8.Notice(`\u65B9\u8206\uFF1A\u8FD9\u4E2A\u5305\u662F v${mf.schema} \u683C\u5F0F\uFF0C\u5F53\u524D\u63D2\u4EF6\u53EA\u652F\u6301\u5230 v${PACK_SCHEMA}\uFF0C\u53EF\u80FD\u6709\u5B57\u6BB5\u8BFB\u4E0D\u51FA\u6765`);
        }
      } catch (e) {
      }
    }
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_FANGYU_MAP)) {
      const v = leaf.view;
      if (!(v instanceof FangyuMapView)) continue;
      v.setYear(null);
      if (path && this.index.places.length) v.fitToPlaces(this.index.places, false);
      else v.fitAll(false);
    }
    new import_obsidian8.Notice(path ? `\u65B9\u8206\uFF1A\u8303\u56F4 \u2192 ${name}\uFF08${st.total} \u70B9\uFF09` : `\u65B9\u8206\uFF1A\u8303\u56F4 \u2192 \u5168\u5E93\uFF08${st.total} \u70B9\uFF09`);
  }
  /**
   * 应用一次坐标修改（撤销/重做共用）。
   * 只做行级替换，不重排 YAML。
   */
  async applyEdit(op, dir) {
    const file = this.app.vault.getAbstractFileByPath(op.path);
    if (!(file instanceof import_obsidian8.TFile)) {
      new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u539F\u7B14\u8BB0\u5DF2\u4E0D\u5B58\u5728\uFF0C\u65E0\u6CD5" + (dir === "undo" ? "\u64A4\u9500" : "\u91CD\u505A"));
      return false;
    }
    const current = dir === "undo" ? op.after : op.before;
    const target = dir === "undo" ? op.before : op.after;
    const content = await this.app.vault.read(file);
    const next = rewriteCoord(content, { ...op, lat: current.lat, lng: current.lng }, target.lat, target.lng);
    if (!next) {
      new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u6CA1\u627E\u5230\u5750\u6807\u5B57\u6BB5\uFF0C\u672A\u5199\u5165");
      return false;
    }
    await this.app.vault.modify(file, next);
    const place = this.index.places.find(
      (p) => p.path === op.path && p.source.field === op.source.field && p.source.index === op.source.index
    );
    if (place) {
      this.index.updateLocal(place, target.lat, target.lng);
      this.refreshViews();
    } else {
      await this.index.scheduleRebuild(() => this.refreshViews());
    }
    const label = op.label || op.title;
    new import_obsidian8.Notice(
      `${dir === "undo" ? "\u5DF2\u64A4\u9500" : "\u5DF2\u91CD\u505A"}\u300C${label}\u300D\u2192 ${target.lat.toFixed(5)}, ${target.lng.toFixed(5)}`
    );
    return true;
  }
  async undoEdit() {
    const op = this.history.takeUndo();
    if (!op) {
      new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u6CA1\u6709\u53EF\u64A4\u9500\u7684\u5750\u6807\u4FEE\u6539");
      return;
    }
    await this.applyEdit(op, "undo");
  }
  async redoEdit() {
    const op = this.history.takeRedo();
    if (!op) {
      new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u6CA1\u6709\u53EF\u91CD\u505A\u7684\u5750\u6807\u4FEE\u6539");
      return;
    }
    await this.applyEdit(op, "redo");
  }
  /** 视图里拖完一个点后记账 */
  recordEdit(op) {
    this.history.push(op);
    this.refreshViews();
  }
  /** 扫描全库，用离线地名库找候选，交给用户确认后再写 */
  async runBatchGeocode() {
    let gaz;
    try {
      gaz = await loadGazetteer(this.app);
    } catch (e) {
      new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u5730\u540D\u5E93\u7F3A\u5931\uFF0C\u68C0\u67E5 .obsidian/plugins/fangyu/data/gazetteer.json");
      return;
    }
    const withCoord = new Set(this.index.places.map((p) => p.path));
    const files = this.app.vault.getMarkdownFiles();
    const rows = [];
    const t0 = performance.now();
    for (const f of files) {
      if (withCoord.has(f.path)) continue;
      if (f.path.startsWith(this.app.vault.configDir + "/")) continue;
      try {
        const raw = await this.app.vault.cachedRead(f);
        const found = await extractForFile(f, raw, gaz);
        if (found.length) rows.push({ file: f, candidates: found, chosen: 0, checked: true });
      } catch (e) {
      }
    }
    const ms = Math.round(performance.now() - t0);
    try {
      await this.app.vault.adapter.write(
        `${this.app.vault.configDir}/plugins/fangyu/last-batch.json`,
        JSON.stringify(
          {
            at: (/* @__PURE__ */ new Date()).toISOString(),
            gazetteerEntries: gaz.size,
            files: files.length,
            matched: rows.length,
            ms,
            rows: rows.slice(0, 40).map((r) => ({
              path: r.file.path,
              picks: r.candidates.map((c) => `${c.name}(${c.score})`)
            }))
          },
          null,
          2
        )
      );
    } catch (e) {
      console.error("[fangyu] \u5199\u626B\u63CF\u8BCA\u65AD\u5931\u8D25", e);
    }
    if (rows.length === 0) {
      new import_obsidian8.Notice(`\u65B9\u8206\uFF1A\u626B\u4E86 ${files.length} \u7BC7\uFF0C\u6CA1\u627E\u5230\u53EF\u8BC6\u522B\u7684\u5199\u6CD5\uFF08${ms}ms\uFF09`);
      return;
    }
    new BatchCoordModal(this.app, rows, async (chosen) => {
      let n = 0;
      for (const r of chosen) {
        const c = r.candidates[r.chosen];
        try {
          const raw = await this.app.vault.read(r.file);
          await this.app.vault.modify(r.file, insertCoordField(raw, c.lat, c.lng));
          n++;
        } catch (e) {
          console.error("[fangyu] \u5199\u5750\u6807\u5931\u8D25", r.file.path, e);
        }
      }
      await this.rebuildIndex();
      new import_obsidian8.Notice(`\u65B9\u8206\uFF1A\u5DF2\u5199\u5165 ${n} \u6761\u5750\u6807`);
    }).open();
  }
  /** 取视图；没有就新建一个（导出这类命令不该要求用户先手动打开） */
  async ensureView() {
    const existing = await this.mapView();
    if (existing) return existing;
    const leaf = this.app.workspace.getLeaf("tab");
    await leaf.setViewState({ type: VIEW_TYPE_FANGYU_MAP, active: true });
    return leaf.view instanceof FangyuMapView ? leaf.view : null;
  }
  async exportNarrative() {
    const v = await this.mapView();
    if (!v) {
      new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u8BF7\u5148\u6253\u5F00\u5730\u56FE");
      return;
    }
    const p = await v.exportNarrative();
    if (p) new import_obsidian8.Notice("\u65B9\u8206\uFF1A\u5DF2\u751F\u6210 " + p);
  }
  refreshViews() {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_FANGYU_MAP)) {
      const v = leaf.view;
      if (v instanceof FangyuMapView) v.refresh();
    }
  }
  /**
   * 取地图视图。Obsidian 恢复工作区时标签页可能是「延迟视图」，
   * 此时 leaf.view 不是真正的视图，必须先 loadIfDeferred()。
   */
  async mapView() {
    const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_FANGYU_MAP)[0];
    if (!leaf) return null;
    const l = leaf;
    if (typeof l.loadIfDeferred === "function" && !(leaf.view instanceof FangyuMapView)) {
      try {
        await l.loadIfDeferred();
      } catch (e) {
      }
    }
    return leaf.view instanceof FangyuMapView ? leaf.view : null;
  }
  async activateView() {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE_FANGYU_MAP)[0] || null;
    if (!leaf) {
      leaf = workspace.getLeaf(true);
      await leaf.setViewState({ type: VIEW_TYPE_FANGYU_MAP, active: true });
    }
    workspace.revealLeaf(leaf);
  }
  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    const lv = this.settings.outlineLevels || {};
    if ("province" in lv || "city" in lv || "county" in lv) {
      this.settings.outlineLevels = {
        continent: !!lv.continent,
        country: lv.country !== false,
        admin1: lv.province !== false,
        admin2: !!lv.city,
        admin3: !!lv.county
      };
      await this.saveData(this.settings);
    }
  }
  async saveSettings() {
    await this.saveData(this.settings);
    this.refreshViews();
  }
};
