/** 球面地形的 GPU 版：一次全屏三角形，片元里做正交反投影，直接采样
 *  全球/亚洲两张晕渲纹理（带 mipmap 与各向异性），输出预乘 alpha 的 RGBA，
 *  再乘到 Canvas 2D 画布上。拖拽时也是全分辨率，不再降档。
 *
 *  WebGL2 不可用、着色器失败或纹理超限时返回 false，调用方退回 CPU 版
 *  （globeTerrain.ts），功能不受影响。
 */
import { globeRadius, type GlobeCam } from "../globe";
import { terrainDetailAlpha } from "../lod";
import type { TerrainLayer } from "./terrain";

type GL = WebGL2RenderingContext;

interface GLTex {
  tex: WebGLTexture;
}

const VERT = `
attribute vec2 a_pos;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAG = `
precision highp float;
uniform sampler2D u_global;
uniform sampler2D u_detail;
uniform vec2 u_res;
uniform float u_R;
uniform float u_camLng;
uniform float u_sinLat0;
uniform float u_cosLat0;
uniform vec4 u_detailBounds;
uniform vec2 u_detailY;
uniform float u_detailFade;
uniform float u_hasDetail;

const float PI = 3.141592653589793;
const float MERC_MIN = -85.05112878;
const float MERC_MAX = 85.05112878;

float mercY(float lat) {
  float l = clamp(lat, MERC_MIN, MERC_MAX);
  return (1.0 - log(tan(PI * 0.25 + radians(l) * 0.5)) / PI) * 0.5;
}

void main() {
  vec2 p = (gl_FragCoord.xy - u_res * 0.5) / u_R;
  float r2 = dot(p, p);
  if (r2 > 1.0) discard;
  float z = sqrt(1.0 - r2);
  float lat = degrees(asin(clamp(u_sinLat0 * z + u_cosLat0 * p.y, -1.0, 1.0)));
  float lng = u_camLng + degrees(atan(p.x, u_cosLat0 * z - u_sinLat0 * p.y));
  lng = mod(lng + 180.0, 360.0) - 180.0;
  float my = mercY(lat);
  vec2 guv = vec2((lng + 180.0) / 360.0, my);
  vec4 c = texture2D(u_global, guv);
  if (u_hasDetail > 0.5 && lng >= u_detailBounds.x && lng <= u_detailBounds.y && lat >= u_detailBounds.z && lat <= u_detailBounds.w) {
    vec2 duv = vec2(
      (lng - u_detailBounds.x) / (u_detailBounds.y - u_detailBounds.x),
      (my - u_detailY.x) / (u_detailY.y - u_detailY.x)
    );
    vec4 d = texture2D(u_detail, duv);
    float da = d.a * u_detailFade;
    c = vec4(mix(c.rgb, d.rgb, da), max(c.a, da));
  }
  if (c.a <= 0.0) discard;
  gl_FragColor = vec4(c.rgb * c.a, c.a);
}
`;

let glCanvas: HTMLCanvasElement | null = null;
let gl: GL | null = null;
let prog: WebGLProgram | null = null;
let vao: WebGLVertexArrayObject | null = null;
let failed = false;
let lastImage: CanvasImageSource | null = null;
let lastDetail: CanvasImageSource | null = null;
let lastKey = "";
let loc: {
  global: WebGLUniformLocation | null;
  detail: WebGLUniformLocation | null;
  res: WebGLUniformLocation | null;
  R: WebGLUniformLocation | null;
  camLng: WebGLUniformLocation | null;
  sinLat0: WebGLUniformLocation | null;
  cosLat0: WebGLUniformLocation | null;
  detailBounds: WebGLUniformLocation | null;
  detailY: WebGLUniformLocation | null;
  detailFade: WebGLUniformLocation | null;
  hasDetail: WebGLUniformLocation | null;
} | null = null;

const texCache = new WeakMap<CanvasImageSource, GLTex>();

/** 运行状态（window.__fyTerrainGL 可读）：排查 GPU 是否真的接管 */
const diag = { state: "idle" as "idle" | "ok" | "fail", reason: "" };
if (typeof window !== "undefined") (window as any).__fyTerrainGL = diag;

function fail(reason: string): false {
  if (diag.reason !== reason) console.warn(`[fangyu] 地形 GPU 不可用（${reason}），回退 CPU`);
  diag.state = "fail";
  diag.reason = reason;
  return false;
}

function compile(g: GL, type: number, src: string): WebGLShader | null {
  const s = g.createShader(type);
  if (!s) return null;
  g.shaderSource(s, src);
  g.compileShader(s);
  if (!g.getShaderParameter(s, g.COMPILE_STATUS)) {
    console.warn("[fangyu] 地形着色器编译失败", g.getShaderInfoLog(s));
    g.deleteShader(s);
    return null;
  }
  return s;
}

function init(): boolean {
  if (gl) return true;
  if (failed) return false;
  try {
    const c = document.createElement("canvas");
    const g = c.getContext("webgl2", {
      alpha: true,
      premultipliedAlpha: true,
      preserveDrawingBuffer: true,
      antialias: false,
      depth: false,
      stencil: false,
    });
    if (!g) {
      failed = true;
      return fail("no-webgl2");
    }
    const vs = compile(g, g.VERTEX_SHADER, VERT);
    const fs = compile(g, g.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) {
      failed = true;
      return fail("shader");
    }
    const p = g.createProgram();
    if (!p) {
      failed = true;
      return fail("program");
    }
    g.attachShader(p, vs);
    g.attachShader(p, fs);
    g.linkProgram(p);
    g.deleteShader(vs);
    g.deleteShader(fs);
    if (!g.getProgramParameter(p, g.LINK_STATUS)) {
      console.warn("[fangyu] 地形着色器链接失败", g.getProgramInfoLog(p));
      failed = true;
      return fail("link");
    }
    const buf = g.createBuffer();
    const v = g.createVertexArray();
    if (!buf || !v) {
      failed = true;
      return fail("buffer");
    }
    g.bindVertexArray(v);
    g.bindBuffer(g.ARRAY_BUFFER, buf);
    g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
    const aPos = g.getAttribLocation(p, "a_pos");
    g.enableVertexAttribArray(aPos);
    g.vertexAttribPointer(aPos, 2, g.FLOAT, false, 0, 0);
    g.bindVertexArray(null);

    loc = {
      global: g.getUniformLocation(p, "u_global"),
      detail: g.getUniformLocation(p, "u_detail"),
      res: g.getUniformLocation(p, "u_res"),
      R: g.getUniformLocation(p, "u_R"),
      camLng: g.getUniformLocation(p, "u_camLng"),
      sinLat0: g.getUniformLocation(p, "u_sinLat0"),
      cosLat0: g.getUniformLocation(p, "u_cosLat0"),
      detailBounds: g.getUniformLocation(p, "u_detailBounds"),
      detailY: g.getUniformLocation(p, "u_detailY"),
      detailFade: g.getUniformLocation(p, "u_detailFade"),
      hasDetail: g.getUniformLocation(p, "u_hasDetail"),
    };
    c.addEventListener(
      "webglcontextlost",
      (e) => {
        e.preventDefault();
        failed = true;
        gl = null;
        prog = null;
        vao = null;
        loc = null;
      },
      false
    );
    glCanvas = c;
    gl = g;
    prog = p;
    vao = v;
    return true;
  } catch (e) {
    console.warn("[fangyu] WebGL 地形初始化失败", e);
    failed = true;
    return fail("exception");
  }
}

/** 上传纹理：world 用原尺寸（4096），细节层压到 3072（2 倍屏足够）。 */
function upload(
  image: CanvasImageSource,
  meta: { width: number; height: number },
  maxSide: number,
  wrapX: boolean
): GLTex | null {
  const hit = texCache.get(image);
  if (hit) return hit;
  if (!gl) return null;
  const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
  const cap = Math.min(maxSide, maxTex);
  let src = image as TexImageSource;
  let w = meta.width;
  let h = meta.height;
  if (Math.max(w, h) > cap) {
    const s = cap / Math.max(w, h);
    w = Math.max(1, Math.round(w * s));
    h = Math.max(1, Math.round(h * s));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g2 = c.getContext("2d");
    if (!g2) return null;
    g2.imageSmoothingEnabled = true;
    g2.imageSmoothingQuality = "high";
    g2.drawImage(image, 0, 0, w, h);
    src = c;
  }
  const tex = gl.createTexture();
  if (!tex) return null;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapX ? gl.REPEAT : gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.generateMipmap(gl.TEXTURE_2D);
  const aniso = gl.getExtension("EXT_texture_filter_anisotropic");
  if (aniso) {
    const max = gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number;
    gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(16, max));
  }
  const out = { tex };
  texCache.set(image, out);
  return out;
}

const MERC_MIN = -85.05112878;
const MERC_MAX = 85.05112878;
const MY_N = 4096;
const MY_TABLE = new Float32Array(MY_N + 1);
for (let i = 0; i <= MY_N; i++) {
  const lat = MERC_MIN + ((MERC_MAX - MERC_MIN) * i) / MY_N;
  MY_TABLE[i] = (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;
}

function latToMy(lat: number): number {
  const t = ((Math.max(MERC_MIN, Math.min(MERC_MAX, lat)) - MERC_MIN) / (MERC_MAX - MERC_MIN)) * MY_N;
  const i = Math.min(MY_N - 1, Math.floor(t));
  const f = t - i;
  return MY_TABLE[i] * (1 - f) + MY_TABLE[i + 1] * f;
}

/** 把球面地形画进 2D 上下文；失败返回 false，由调用方走 CPU 版。 */
export function drawGlobeTerrainGL(
  ctx: CanvasRenderingContext2D,
  layers: TerrainLayer[] | null | undefined,
  cam: GlobeCam,
  w: number,
  h: number
): boolean {
  if (!layers?.length || w <= 0 || h <= 0) return false;
  const global = layers.find((l) => l.meta.wrap) ?? layers[0];
  if (!global) return false;
  if (!init() || !gl || !glCanvas || !prog || !vao || !loc) return fail("init");

  const detailLayer = layers.find((l) => !l.meta.wrap) ?? null;
  const detailFade = detailLayer ? terrainDetailAlpha(cam.zoom) : 0;
  const gTex = upload(global.image, global.meta, 4096, true);
  if (!gTex) return fail("texture");
  const dTex = detailLayer && detailFade > 0 ? upload(detailLayer.image, detailLayer.meta, 3072, false) : null;

  // 按画布物理像素渲染，等比放大；导出时也走同一套
  const scale = Math.max(1, Math.min(3, ctx.canvas.width / w));
  const W = Math.max(1, Math.round(w * scale));
  const H = Math.max(1, Math.round(h * scale));
  if (glCanvas.width !== W || glCanvas.height !== H) {
    glCanvas.width = W;
    glCanvas.height = H;
  }

  const key = `${W}x${H}|${cam.zoom.toFixed(4)}|${cam.lng.toFixed(4)}|${cam.lat.toFixed(4)}|${detailFade.toFixed(3)}`;
  if (key !== lastKey || lastImage !== global.image || lastDetail !== (detailLayer?.image ?? null)) {
    lastKey = key;
    lastImage = global.image;
    lastDetail = detailLayer?.image ?? null;
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(prog);
    gl.bindVertexArray(vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, gTex.tex);
    gl.uniform1i(loc.global, 0);
    if (dTex && detailLayer) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, dTex.tex);
      gl.uniform1i(loc.detail, 1);
      gl.uniform4f(
        loc.detailBounds,
        detailLayer.meta.bounds?.west ?? 0,
        detailLayer.meta.bounds?.east ?? 0,
        detailLayer.meta.bounds?.south ?? 0,
        detailLayer.meta.bounds?.north ?? 0
      );
      gl.uniform2f(
        loc.detailY,
        latToMy(detailLayer.meta.bounds?.north ?? 0),
        latToMy(detailLayer.meta.bounds?.south ?? 0)
      );
      gl.uniform1f(loc.detailFade, detailFade);
      gl.uniform1f(loc.hasDetail, 1);
    } else {
      gl.uniform1f(loc.hasDetail, 0);
    }
    gl.uniform2f(loc.res, W, H);
    gl.uniform1f(loc.R, globeRadius(cam.zoom) * scale);
    gl.uniform1f(loc.camLng, cam.lng);
    const lat0 = (cam.lat * Math.PI) / 180;
    gl.uniform1f(loc.sinLat0, Math.sin(lat0));
    gl.uniform1f(loc.cosLat0, Math.cos(lat0));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.globalCompositeOperation = "multiply";
  ctx.globalAlpha = global.alpha ?? 0.68;
  ctx.drawImage(glCanvas, 0, 0, w, h);
  ctx.restore();
  diag.state = "ok";
  diag.reason = "";
  return true;
}
