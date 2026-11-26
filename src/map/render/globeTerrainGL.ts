/** 球面地形的 GPU 版：一次全屏三角形，片元里做透视反投影并采样离线晕渲。
 *  所有地形颜色层先合成，再做一次透明度感知的屏幕空间补光；不新增高程／法线资产，
 *  CPU 回退仍使用原彩色晕渲。
 *
 *  WebGL2 不可用、着色器失败或纹理超限时返回 false，调用方退回 CPU 版
 *  （globeTerrain.ts），功能不受影响。
 */
import { globeRadius, type GlobeCam } from "../globe";
import { basisFromQuaternion, orientationFromGeo } from "../globeOrientation";
import { terrainDetailAlpha } from "../lod";
import { cubeFaceIndex, type CubeLayer, type GlobeTerrainLayer } from "./cubeTerrain";
import type { TerrainLayer } from "./terrain";

type GL = WebGL2RenderingContext;

function isTerrainLayer(layer: GlobeTerrainLayer): layer is TerrainLayer {
  return "version" in layer.meta;
}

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
uniform sampler2D u_tex;
uniform vec2 u_res;
uniform float u_R;
uniform vec3 u_right;
uniform vec3 u_up;
uniform vec3 u_forward;
uniform float u_perspective;
/** 0 = 全球 wrap 层；1 = 矩形细节层；2 = 带极区扇区的南极瓦片；3 = Cube 面 */
uniform float u_mode;
uniform float u_cubeFace;
uniform vec4 u_bounds;
uniform vec2 u_detailY;
uniform float u_polarEdgeLat;
uniform float u_polarEdgeY;
uniform float u_fade;
uniform float u_feather;

const float PI = 3.141592653589793;
const float MERC_MIN = -85.05112878;
const float MERC_MAX = 85.05112878;
/** 细节层四边羽化（度）：与 CPU 版同一个值，避免矩形接缝 */
const float FEATHER = 1.5;

float mercY(float lat) {
  float l = clamp(lat, MERC_MIN, MERC_MAX);
  return (1.0 - log(tan(PI * 0.25 + radians(l) * 0.5)) / PI) * 0.5;
}

vec2 cubeUV(float face, vec3 d) {
  float ax = abs(d.x), ay = abs(d.y), az = abs(d.z);
  float m = max(ax, max(ay, az));
  float s, t;
  if (face < 0.5) { s = -d.z; t = -d.y; }
  else if (face < 1.5) { s = d.z; t = -d.y; }
  else if (face < 2.5) { s = d.x; t = d.z; }
  else if (face < 3.5) { s = d.x; t = -d.z; }
  else if (face < 4.5) { s = d.x; t = -d.y; }
  else { s = -d.x; t = -d.y; }
  return vec2((s / m + 1.0) * 0.5, (t / m + 1.0) * 0.5);
}

float cubeOwner(vec3 d) {
  float ax = abs(d.x), ay = abs(d.y), az = abs(d.z);
  if (ax >= ay && ax >= az) return d.x >= 0.0 ? 0.0 : 1.0;
  if (ay >= az) return d.y >= 0.0 ? 2.0 : 3.0;
  return d.z >= 0.0 ? 4.0 : 5.0;
}

void main() {
  vec2 p = (gl_FragCoord.xy - u_res * 0.5) / u_R;
  float r2 = dot(p, p);
  if (r2 > 1.0) discard;
  vec3 camera;
  if (u_perspective > 0.1) {
    float d = clamp(u_perspective, 1.2, 6.0);
    float q = sqrt(d * d - 1.0);
    float a = r2 + q * q;
    float t = q * (d - sqrt(max(0.0, d * d - a))) / a;
    camera = vec3(p * t, d - q * t);
  } else {
    camera = vec3(p, sqrt(1.0 - r2));
  }
  vec3 world = normalize(u_right * camera.x + u_up * camera.y + u_forward * camera.z);
  float lat = degrees(asin(clamp(world.y, -1.0, 1.0)));
  float lng = degrees(atan(world.x, world.z));
  lng = mod(lng + 180.0, 360.0) - 180.0;
  float my = mercY(lat);
  vec4 c;
  if (u_mode < 0.5) {
    if (lat < -85.05112878 || lat > 85.05112878) discard;
    vec2 uv = vec2((lng + 180.0) / 360.0, my);
    c = texture2D(u_tex, uv);
  } else if (u_mode < 2.5) {
    if (lng < u_bounds.x || lng > u_bounds.y || lat < u_bounds.z || lat > u_bounds.w) discard;
    vec2 uv;
    if (u_mode > 1.5) {
      float v;
      if (lat >= u_polarEdgeLat) {
        v = (my - u_detailY.x) / (u_detailY.y - u_detailY.x) * u_polarEdgeY;
      } else {
        float r = (lat + 90.0) / (u_polarEdgeLat + 90.0);
        v = u_polarEdgeY + (1.0 - r) * (1.0 - u_polarEdgeY);
      }
      uv = vec2((lng - u_bounds.x) / (u_bounds.y - u_bounds.x), v);
    } else {
      uv = vec2(
        (lng - u_bounds.x) / (u_bounds.y - u_bounds.x),
        (my - u_detailY.x) / (u_detailY.y - u_detailY.x)
      );
    }
    c = texture2D(u_tex, uv);
    float edge = min(min(lng - u_bounds.x, u_bounds.y - lng), min(lat - u_bounds.z, u_bounds.w - lat));
    float t = u_feather > 0.0001 ? clamp(edge / u_feather, 0.0, 1.0) : 1.0;
    c.a *= u_fade * t * t * (3.0 - 2.0 * t);
  } else {
    vec3 d = vec3(world.z, world.y, world.x);
    if (abs(cubeOwner(d) - u_cubeFace) > 0.1) discard;
    vec2 uv = cubeUV(u_cubeFace, d);
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) discard;
    c = texture2D(u_tex, uv);
    c.a *= u_fade;
  }
  if (c.a <= 0.0) discard;
  gl_FragColor = vec4(c.rgb * c.a, c.a);
}
`;

const RELIEF_FRAG = `
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_res;

float alphaWeight(vec4 c) {
  return smoothstep(0.02, 0.25, c.a);
}

float luma(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

vec4 cameraRelief(vec4 c, vec2 uv) {
  if (c.a < 0.01) return c;
  vec2 px = 1.0 / u_res;
  vec4 tl = texture2D(u_tex, uv + vec2(-px.x, px.y));
  vec4 tc = texture2D(u_tex, uv + vec2(0.0, px.y));
  vec4 tr = texture2D(u_tex, uv + vec2(px.x, px.y));
  vec4 ml = texture2D(u_tex, uv + vec2(-px.x, 0.0));
  vec4 mr = texture2D(u_tex, uv + vec2(px.x, 0.0));
  vec4 bl = texture2D(u_tex, uv + vec2(-px.x, -px.y));
  vec4 bc = texture2D(u_tex, uv + vec2(0.0, -px.y));
  vec4 br = texture2D(u_tex, uv + vec2(px.x, -px.y));

  float wtl = alphaWeight(tl), wtc = alphaWeight(tc), wtr = alphaWeight(tr);
  float wml = alphaWeight(ml), wc = alphaWeight(c), wmr = alphaWeight(mr);
  float wbl = alphaWeight(bl), wbc = alphaWeight(bc), wbr = alphaWeight(br);
  float ltl = luma(tl.rgb) * wtl, ltc = luma(tc.rgb) * wtc, ltr = luma(tr.rgb) * wtr;
  float lml = luma(ml.rgb) * wml, lc = luma(c.rgb) * wc, lmr = luma(mr.rgb) * wmr;
  float lbl = luma(bl.rgb) * wbl, lbc = luma(bc.rgb) * wbc, lbr = luma(br.rgb) * wbr;

  float supportX = min(wml + 0.5 * (wtl + wbl), wmr + 0.5 * (wtr + wbr));
  float supportY = min(wtc + 0.5 * (wtl + wtr), wbc + 0.5 * (wbl + wbr));
  float gx = (-ltl + ltr - 2.0 * lml + 2.0 * lmr - lbl + lbr) / max(supportX * 4.0, 0.001);
  float gy = (ltl + 2.0 * ltc + ltr - lbl - 2.0 * lbc - lbr) / max(supportY * 4.0, 0.001);
  gx *= smoothstep(0.05, 0.5, supportX);
  gy *= smoothstep(0.05, 0.5, supportY);

  float weightSum = 4.0 * wc + 2.0 * (wml + wmr + wtc + wbc) + wtl + wtr + wbl + wbr;
  float filteredLuma = (4.0 * lc + 2.0 * (lml + lmr + ltc + lbc) + ltl + ltr + lbl + lbr) / max(weightSum, 0.001);
  vec3 normal = normalize(vec3(-gx * 3.5, -gy * 3.5, 1.0));
  vec3 lightCamera = normalize(vec3(-0.42, 0.52, 0.74));
  float hs = max(0.0, dot(normal, lightCamera));
  float shade = 0.84 + 0.16 * smoothstep(0.08, 0.92, hs);
  c.rgb = mix(c.rgb, vec3(filteredLuma), 0.03) * shade;
  return c;
}

void main() {
  vec2 uv = vec2(gl_FragCoord.x / u_res.x, 1.0 - gl_FragCoord.y / u_res.y);
  vec4 c = texture2D(u_tex, uv);
  if (c.a <= 0.0) discard;
  c = cameraRelief(c, uv);
  gl_FragColor = vec4(c.rgb * c.a, c.a);
}
`;

let glCanvas: HTMLCanvasElement | null = null;
let gl: GL | null = null;
let prog: WebGLProgram | null = null;
let reliefProg: WebGLProgram | null = null;
let vao: WebGLVertexArrayObject | null = null;
let reliefVao: WebGLVertexArrayObject | null = null;
let failed = false;
/** 地形合成与补光缓存：相机/图层不变时直接复用最终结果，静止帧只付一次 drawImage。
 *  按 2 倍屏封顶（纹理本身也到不了 3 倍屏的细节），控制离屏内存。 */
let out: HTMLCanvasElement | null = null;
let outCtx: CanvasRenderingContext2D | null = null;
let reliefTex: WebGLTexture | null = null;
let outKey = "";
let outImages: CanvasImageSource[] = [];
let loc: {
  tex: WebGLUniformLocation | null;
  res: WebGLUniformLocation | null;
  R: WebGLUniformLocation | null;
  right: WebGLUniformLocation | null;
  up: WebGLUniformLocation | null;
  forward: WebGLUniformLocation | null;
  perspective: WebGLUniformLocation | null;
  mode: WebGLUniformLocation | null;
  cubeFace: WebGLUniformLocation | null;
  bounds: WebGLUniformLocation | null;
  detailY: WebGLUniformLocation | null;
  polarEdgeLat: WebGLUniformLocation | null;
  polarEdgeY: WebGLUniformLocation | null;
  fade: WebGLUniformLocation | null;
  feather: WebGLUniformLocation | null;
} | null = null;

let reliefLoc: {
  tex: WebGLUniformLocation | null;
  res: WebGLUniformLocation | null;
} | null = null;

/** 纹理按稳定 layer id 缓存；瓦片淘汰时显式释放。 */
const texCache = new Map<string, GLTex>();

/** 运行状态（window.__fyTerrainGL 可读）：排查 GPU 是否真的接管 */
const diag = { state: "idle" as "idle" | "ok" | "fail", reason: "", passes: 0, cache: false, relief: false };
if (typeof window !== "undefined") (window as any).__fyTerrainGL = diag;

function fail(reason: string): false {
  if (diag.reason !== reason) console.warn(`[fangyu] 地形 GPU 不可用（${reason}），回退 CPU`);
  diag.state = "fail";
  diag.reason = reason;
  diag.relief = false;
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
    const reliefFs = compile(g, g.FRAGMENT_SHADER, RELIEF_FRAG);
    if (!vs || !fs || !reliefFs) {
      g.deleteShader(vs);
      g.deleteShader(fs);
      g.deleteShader(reliefFs);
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
    const rp = g.createProgram();
    const reliefVs = compile(g, g.VERTEX_SHADER, VERT);
    if (!rp || !reliefVs) {
      failed = true;
      return fail("relief-program");
    }
    g.attachShader(rp, reliefVs);
    g.attachShader(rp, reliefFs);
    g.linkProgram(rp);
    g.deleteShader(reliefVs);
    g.deleteShader(reliefFs);
    if (!g.getProgramParameter(rp, g.LINK_STATUS)) {
      console.warn("[fangyu] 地形补光着色器链接失败", g.getShaderInfoLog(rp));
      failed = true;
      return fail("relief-link");
    }
    const buf = g.createBuffer();
    const v = g.createVertexArray();
    const rv = g.createVertexArray();
    if (!buf || !v || !rv) {
      failed = true;
      return fail("buffer");
    }
    g.bindVertexArray(v);
    g.bindBuffer(g.ARRAY_BUFFER, buf);
    g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
    const aPos = g.getAttribLocation(p, "a_pos");
    g.enableVertexAttribArray(aPos);
    g.vertexAttribPointer(aPos, 2, g.FLOAT, false, 0, 0);
    g.bindVertexArray(rv);
    const reliefPos = g.getAttribLocation(rp, "a_pos");
    g.enableVertexAttribArray(reliefPos);
    g.vertexAttribPointer(reliefPos, 2, g.FLOAT, false, 0, 0);
    g.bindVertexArray(null);

    loc = {
      tex: g.getUniformLocation(p, "u_tex"),
      res: g.getUniformLocation(p, "u_res"),
      R: g.getUniformLocation(p, "u_R"),
      right: g.getUniformLocation(p, "u_right"),
      up: g.getUniformLocation(p, "u_up"),
      forward: g.getUniformLocation(p, "u_forward"),
      perspective: g.getUniformLocation(p, "u_perspective"),
      mode: g.getUniformLocation(p, "u_mode"),
      cubeFace: g.getUniformLocation(p, "u_cubeFace"),
      bounds: g.getUniformLocation(p, "u_bounds"),
      detailY: g.getUniformLocation(p, "u_detailY"),
      polarEdgeLat: g.getUniformLocation(p, "u_polarEdgeLat"),
      polarEdgeY: g.getUniformLocation(p, "u_polarEdgeY"),
      fade: g.getUniformLocation(p, "u_fade"),
      feather: g.getUniformLocation(p, "u_feather"),
    };
    reliefLoc = {
      tex: g.getUniformLocation(rp, "u_tex"),
      res: g.getUniformLocation(rp, "u_res"),
    };
    c.addEventListener(
      "webglcontextlost",
      (e) => {
        e.preventDefault();
        failed = true;
        gl = null;
        prog = null;
        reliefProg = null;
        vao = null;
        reliefVao = null;
        loc = null;
        reliefLoc = null;
        reliefTex = null;
        texCache.clear();
        out = null;
        outCtx = null;
        outKey = "";
        outImages = [];
      },
      false
    );
    glCanvas = c;
    gl = g;
    prog = p;
    reliefProg = rp;
    vao = v;
    reliefVao = rv;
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
  wrapX: boolean,
  key: string
): GLTex | null {
  const hit = texCache.get(key);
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
  texCache.set(key, out);
  return out;
}

/** 瓦片淘汰时释放对应 GL 纹理（基础层不要调）。 */
export function releaseTerrainGLTile(id: string): void {
  const hit = texCache.get(id);
  if (!hit) return;
  texCache.delete(id);
  try {
    gl?.deleteTexture(hit.tex);
  } catch {
    /* 上下文已丢失 */
  }
}

function uploadRelief(image: HTMLCanvasElement): WebGLTexture | null {
  if (!gl) return null;
  if (!reliefTex) reliefTex = gl.createTexture();
  if (!reliefTex) return null;
  gl.bindTexture(gl.TEXTURE_2D, reliefTex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return reliefTex;
}

function applyRelief(image: HTMLCanvasElement): boolean {
  if (!gl || !reliefProg || !reliefVao || !reliefLoc) return false;
  const tex = uploadRelief(image);
  if (!tex) return false;
  gl.viewport(0, 0, image.width, image.height);
  gl.disable(gl.BLEND);
  gl.disable(gl.DEPTH_TEST);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.useProgram(reliefProg);
  gl.bindVertexArray(reliefVao);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.uniform1i(reliefLoc.tex, 0);
  gl.uniform2f(reliefLoc.res, image.width, image.height);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.bindVertexArray(null);
  return true;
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
  layers: GlobeTerrainLayer[] | null | undefined,
  cam: GlobeCam,
  w: number,
  h: number
): boolean {
  if (!layers?.length || w <= 0 || h <= 0) return false;
  if (!init() || !gl || !glCanvas || !prog || !vao || !loc) return fail("init");

  const scale = Math.max(1, Math.min(2, ctx.canvas.width / w));
  const W = Math.max(1, Math.round(w * scale));
  const H = Math.max(1, Math.round(h * scale));
  if (glCanvas.width !== W || glCanvas.height !== H) {
    glCanvas.width = W;
    glCanvas.height = H;
  }

  // 全球打底层：只有 meta.wrap 的才是「一整张地球」。以前这里写
  // `?? layers[0]` 兜底，一旦哪天只装了瓦片包、没有 layers.json 的全球图，
  // 第一块瓦片就会被当成全球图铺满整颗球（0° 经度起算的 4096 网格全错位）。
  // 没有全球层就不铺底，剩下每块各按自己的 bounds 画。
  const global = layers.find((l): l is TerrainLayer => isTerrainLayer(l) && !!l.meta.wrap);
  const passes: Array<{ layer: GlobeTerrainLayer; tex: GLTex; mode: 0 | 1 | 2 | 3 }> = [];
  if (global) {
    const gTex = upload(global.image, global.meta, 4096, true, global.id ?? "global");
    if (!gTex) return fail("texture");
    passes.push({ layer: global, tex: gTex, mode: 0 });
  }
  // Cube 是完整球面打底，必须先于中国 z9 / 用户大洲包；否则不透明 Cube
  // 会把已经画好的区域细节整层盖住。
  for (const l of layers) {
    if (!("face" in l.meta)) continue;
    const a = l.alpha ?? 0.92;
    if (a <= 0.004) continue;
    const tex = upload(l.image, { width: l.meta.size, height: l.meta.size }, 4096, false, (l as CubeLayer).id);
    if (tex) passes.push({ layer: l, tex, mode: 3 });
  }
  // 区域细节叠在 Cube 之上；旧 Mercator 回退仍保持全球层在前的顺序。
  const details: TerrainLayer[] = [];
  for (const l of layers) {
    if (!isTerrainLayer(l)) continue;
    if (l.meta.wrap || !l.meta.bounds) continue;
    const a = l.alpha ?? 0.92 * terrainDetailAlpha(cam.zoom);
    if (a <= 0.004) continue;
    details.push(l);
  }
  // 当前屏幕在球面上覆盖的角半径（度）：只用来做「层离得太远」的粗筛。
  // 以前这里还有一条 coversView：视野被更细的层几何覆盖时，整层跳过。已删——
  // bounds 覆盖不等于内容覆盖（一块 z7 可能 88% 是海、alpha≈0），拿它当依据
  // 会把底下的 z6/z5 也一起省掉，那片区域就直接露出全球底图。
  const viewDeg = (Math.atan2(Math.max(w, h) / 2, globeRadius(cam.zoom)) * 180) / Math.PI;
  for (let i = 0; i < details.length; i++) {
    const l = details[i];
    const b = l.meta.bounds!;
    // 与可视半球粗筛：矩形离相机超过 100° 时整层跳过（球背面，画了也全 discard）
    const clat = Math.max(b.south, Math.min(b.north, cam.lat));
    const dl = Math.abs(clat - cam.lat);
    const clng = Math.max(b.west, Math.min(b.east, cam.lng));
    let dlng = Math.abs(clng - cam.lng);
    if (dlng > 180) dlng = 360 - dlng;
    const d = Math.sqrt((dlng * Math.cos((clat * Math.PI) / 180)) ** 2 + dl ** 2);
    if (d > 100) continue;
    const tex = upload(l.image, l.meta, 3072, false, l.id ?? `detail:${i}`);
    const mode = l.meta.polarEdgeLat != null && l.meta.polarEdgeY != null ? 2 : 1;
    if (tex) passes.push({ layer: l, tex, mode });
  }
  // 一层都没绑上（只有纯海块 / 纹理超限）：这一帧不画地形，交给下一帧
  if (!passes.length) return false;

  // 合成缓存：相机与图层都没变时，多遍结果直接复用。拖拽时每帧仍会走
  // 全部 pass（约 5ms），静止/悬停重绘只付一次 drawImage。
  const q = cam.orientation;
  const orientationKey = q ? `${q.x.toFixed(5)},${q.y.toFixed(5)},${q.z.toFixed(5)},${q.w.toFixed(5)}` : `${cam.lng},${cam.lat}`;
  const key = `${W}x${H}|${cam.zoom.toFixed(4)}|${orientationKey}|${(cam.perspective ?? 0).toFixed(3)}|${passes
    .map((p) => `${p.mode}:${p.layer.id ?? ""}:${(p.layer.alpha ?? 0).toFixed(3)}:${p.layer.composite ?? ""}`)
    .join("|")}`;
  const sameImages =
    passes.length === outImages.length && passes.every((p, i) => p.layer.image === outImages[i]);
  const cacheHit = key === outKey && sameImages && !!out && !!outCtx && out.width === W && out.height === H;
  diag.passes = passes.length;
  diag.cache = cacheHit;
  if (!cacheHit) {
    if (!out) {
      out = document.createElement("canvas");
      outCtx = out.getContext("2d");
    }
    if (!outCtx) return false;
    if (out.width !== W || out.height !== H) {
      out.width = W;
      out.height = H;
    }
    outCtx.globalCompositeOperation = "source-over";
    outCtx.globalAlpha = 1;
    outCtx.clearRect(0, 0, W, H);

    gl.viewport(0, 0, W, H);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(prog);
    gl.bindVertexArray(vao);
    const basis = basisFromQuaternion(cam.orientation ?? orientationFromGeo(cam.lng, cam.lat));
    for (const pass of passes) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, pass.tex.tex);
      gl.uniform1i(loc.tex, 0);
      gl.uniform2f(loc.res, W, H);
      gl.uniform1f(loc.R, globeRadius(cam.zoom) * scale);
      gl.uniform3f(loc.right, basis.right.x, basis.right.y, basis.right.z);
      gl.uniform3f(loc.up, basis.up.x, basis.up.y, basis.up.z);
      gl.uniform3f(loc.forward, basis.forward.x, basis.forward.y, basis.forward.z);
      gl.uniform1f(loc.perspective, cam.perspective ?? 0);
      gl.uniform1f(loc.mode, pass.mode);
      const cubeFace = pass.mode === 3 ? (pass.layer as CubeLayer).meta.face : null;
      gl.uniform1f(loc.cubeFace, pass.mode === 3 ? cubeFaceIndex(cubeFace!) : 0);
      if (pass.mode === 1) {
        const meta = (pass.layer as TerrainLayer).meta;
        const b = meta.bounds!;
        gl.uniform4f(loc.bounds, b.west, b.east, b.south, b.north);
        gl.uniform2f(loc.detailY, latToMy(b.north), latToMy(b.south));
        gl.uniform1f(loc.feather, meta.feather ?? 1.5);
      } else if (pass.mode === 2) {
        const meta = (pass.layer as TerrainLayer).meta;
        const b = meta.bounds!;
        const edgeLat = meta.polarEdgeLat!;
        const edgeY = meta.polarEdgeY!;
        gl.uniform4f(loc.bounds, b.west, b.east, b.south, b.north);
        gl.uniform2f(loc.detailY, latToMy(b.north), latToMy(edgeLat));
        gl.uniform1f(loc.polarEdgeLat, edgeLat);
        gl.uniform1f(loc.polarEdgeY, edgeY / meta.height);
        gl.uniform1f(loc.feather, meta.feather ?? 0);
      }
      gl.uniform1f(loc.fade, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      outCtx.save();
      outCtx.imageSmoothingEnabled = true;
      outCtx.imageSmoothingQuality = "high";
      outCtx.globalCompositeOperation = pass.mode === 0 ? "multiply" : pass.layer.composite ?? "source-over";
      outCtx.globalAlpha = pass.layer.alpha ?? (pass.mode === 0 ? 0.68 : 0.92);
      outCtx.drawImage(glCanvas, 0, 0);
      outCtx.restore();
    }
    if (!applyRelief(out)) return fail("relief");
    diag.relief = true;
    outCtx.save();
    outCtx.globalCompositeOperation = "copy";
    outCtx.drawImage(glCanvas, 0, 0);
    outCtx.restore();
    gl.bindVertexArray(null);
    outKey = key;
    outImages = passes.map((p) => p.layer.image);
  }

  if (!out) return false;
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(out, 0, 0, w, h);
  ctx.restore();
  diag.state = "ok";
  diag.reason = "";
  return true;
}
