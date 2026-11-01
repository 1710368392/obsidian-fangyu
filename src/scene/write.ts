/** 场景笔记的写回（[[16-工具坞与演出台整合]] 批 4）
 *
 *  演出台以前只读：幕 / 节奏 / 镜头都在场景笔记 frontmatter 里，改一个幕要开笔记手改 YAML。
 *  这里收口写回逻辑，UI 只管调。
 *
 *  两条原则：
 *  ① 只整体重写**那一个字段**，不做逐行编辑——YAML 的缩进/引号/转义组合太多，
 *    逐行改迟早写出半截文档；
 *  ② 改镜头时**只动被操作的那一帧**，其余帧原样留在数组里。有些帧写的是
 *    `层级: 中国/陕西` 而不是坐标，解析再写回会把它们全变成显式坐标——那是信息损失。
 */
import { App, parseYaml, stringifyYaml, TFile } from "obsidian";
import { parseYearToken } from "../geo/year";
import { numOr } from "../util/str";
import { parseTempo, textsFromActs } from "./parse";
import type { CameraClip, RawCameraKey, StoryLook, StorySchedule, StorySound, TextMaterial } from "./types";

/** frontmatter 的边界（与索引解析同一套切法） */
const FM_RE = /^---\r?\n([\s\S]*?)\r?\n---/;

async function editSceneFrontmatter(
  app: App,
  path: string,
  mutate: (data: Record<string, any>) => void
): Promise<boolean> {
  const f = app.vault.getAbstractFileByPath(path);
  if (!(f instanceof TFile)) return false;
  const raw = await app.vault.read(f);
  const m = raw.match(FM_RE);
  if (!m) return false;
  const data = (parseYaml(m[1]) ?? {}) as Record<string, any>;
  mutate(data);
  const yaml = stringifyYaml(data).replace(/\n+$/, "");
  await app.vault.modify(f, `---\n${yaml}\n---${raw.slice(m[0].length)}`);
  return true;
}

/** 从一条原始的镜头项里读年份（键名可能是 年 / year / t / at / 时间） */
function yearOfCameraItem(item: any): number | null {
  if (!item || typeof item !== "object") return null;
  for (const k of ["年", "year", "t", "at", "时间"]) {
    if (item[k] == null) continue;
    const y = parseYearToken(String(item[k]));
    if (y != null) return y;
    const n = numOr(item[k]);
    if (n != null) return n;
  }
  return null;
}

/** 拍一帧：把当前视图写进 `镜头:`。同年已有帧就覆盖（同年两个帧采样时先后顺序会打架）。 */
export async function addCameraKey(
  app: App,
  path: string,
  key: { t: number; lng: number; lat: number; zoom: number }
): Promise<boolean> {
  return editSceneFrontmatter(app, path, (data) => {
    const arr: any[] = Array.isArray(data["镜头"]) ? data["镜头"].slice() : [];
    const kept = arr.filter((item) => {
      const y = yearOfCameraItem(item);
      return y == null || Math.abs(y - key.t) > 1e-6;
    });
    kept.push({
      年: key.t,
      // 「纬度, 经度」——与 parseCoord 的读法一致，反着写会让镜头飞到另一个半球
      中心: `${key.lat.toFixed(5)}, ${key.lng.toFixed(5)}`,
      缩放: Number(key.zoom.toFixed(3)),
    });
    kept.sort((a, b) => (yearOfCameraItem(a) ?? 0) - (yearOfCameraItem(b) ?? 0));
    data["镜头"] = kept;
  });
}

/** 删掉某一年的镜头帧；删空了就把整个字段去掉 */
export async function dropCameraKey(app: App, path: string, t: number): Promise<boolean> {
  return editSceneFrontmatter(app, path, (data) => {
    if (!Array.isArray(data["镜头"])) return;
    const kept = data["镜头"].filter((item: any) => {
      const y = yearOfCameraItem(item);
      return y == null || Math.abs(y - t) > 1e-6;
    });
    // 留 `镜头: []` 会让检视显示「0 帧」却看不出是空壳，索性整段删掉
    if (kept.length) data["镜头"] = kept;
    else delete data["镜头"];
  });
}

/** 给 UI 用：把解析后的帧转成写回用的形状（层级已经解析成坐标了，只能写坐标） */
export function cameraKeyOf(t: number, v: { lng: number; lat: number; zoom: number }): RawCameraKey {
  return { t, lng: v.lng, lat: v.lat, zoom: v.zoom };
}

/* ─────────────────────────── 文字 / 调度 ─────────────────────────── */

const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/** 运镜片段 → YAML 项 */
export function cameraToYaml(c: CameraClip): Record<string, any> {
  return {
    id: c.id,
    ...(c.name ? { 名称: c.name } : {}),
    起: round3(c.from),
    止: round3(c.to),
    起景: `${round3(c.start.lat)}, ${round3(c.start.lng)}, ${round3(c.start.zoom)}`,
    止景: `${round3(c.end.lat)}, ${round3(c.end.lng)}, ${round3(c.end.zoom)}`,
    ...(c.ease ? { 缓动: c.ease } : {}),
  };
}

/** 写出完整 `运镜:` 列表。 */
export async function setSceneCameras(app: App, path: string, cameras: CameraClip[]): Promise<boolean> {
  const f = app.vault.getAbstractFileByPath(path);
  if (!(f instanceof TFile)) return false;
  const fm = app.metadataCache.getFileCache(f)?.frontmatter;
  if (!fm) return false;
  const want = cameras.length ? cameras.map(cameraToYaml) : null;
  // 内容没变就别写：processFrontMatter 等不到 changed 事件会一直挂着，把写回队列堵死
  if (same(fm["运镜"], want)) return true;
  await app.fileManager.processFrontMatter(f, (data) => {
    if (want) data["运镜"] = want;
    else delete data["运镜"];
  });
  return true;
}

/** 清掉旧 `镜头:` 关键帧（2026-10-28 起镜头改为可拖拽的 `运镜:` 片段）。 */
export async function clearLegacyCamera(app: App, path: string): Promise<boolean> {
  return editSceneFrontmatter(app, path, (data) => {
    delete data["镜头"];
  });
}

export function newCameraId(cameras: CameraClip[]): string {
  const used = new Set(cameras.map((c) => c.id));
  let id = "cx" + Date.now().toString(36);
  let n = 2;
  while (used.has(id)) id = "cx" + Date.now().toString(36) + n++;
  return id;
}

/** 文字素材 → YAML 项。默认值不写，笔记保持可读。 */
/** frontmatter 里的值是否已经和要写的一致（顺序、数值都要一致才算）。 */
function same(cur: unknown, want: unknown): boolean {
  if (cur === want) return true;
  if (cur == null || want == null) return (cur ?? null) === (want ?? null);
  try {
    return JSON.stringify(cur) === JSON.stringify(want);
  } catch (e) {
    return false;
  }
}

export function textToYaml(t: TextMaterial): Record<string, any> {
  const o: Record<string, any> = {
    id: t.id,
    内容: t.text,
    起: round3(t.from),
    止: round3(t.to),
  };
  if (t.space === "map") {
    o.位置 = "地图";
    o.锚点 = `${round3(t.y)}, ${round3(t.x)}`; // 纬度, 经度
  } else if (Math.abs(t.x - 0.5) > 1e-6 || Math.abs(t.y - 0.86) > 1e-6) {
    o.锚点 = `${round3(t.x)}, ${round3(t.y)}`;
  }
  if (Math.abs(t.size - 1) > 1e-6) o.字号 = round3(t.size);
  if (t.color) o.颜色 = t.color;
  if (t.align !== "center") o.对齐 = t.align === "left" ? "左" : "右";
  if (t.enter) o.入场 = t.enter;
  if (t.tone) o.色调 = t.tone;
  if (t.layers?.length) o.层 = t.layers;
  if (t.focus) o.聚焦 = t.focus;
  if (t.view) o.取景 = `${round3(t.view.lat)}, ${round3(t.view.lng)}, ${round3(t.view.zoom)}`;
  if (t.w) o.框宽 = round3(t.w);
  if (t.font) o.字体 = t.font;
  if (t.weight && t.weight !== 500) o.字重 = t.weight;
  if (t.italic) o.斜体 = true;
  if (t.lineGap) o.行距 = round3(t.lineGap);
  if (t.trackGap) o.字距 = round3(t.trackGap);
  if (t.opacity != null && t.opacity < 1) o.不透明度 = round3(t.opacity);
  if (t.stroke) o.描边 = `${t.stroke.color}, ${round3(t.stroke.width)}`;
  if (t.shadow) o.阴影 = `${t.shadow.color}, ${round3(t.shadow.blur)}, ${round3(t.shadow.x)}, ${round3(t.shadow.y)}`;
  if (t.bg) o.背景 = t.bg;
  return o;
}

/** 在 processFrontMatter 的 data 上落 `文字:`（含旧 `节奏.幕` 的折叠与摘除）。
 *  返回真正写进去的列表——首次写回可能把旧幕并进来了，跟传进来的不一定一样。 */
function applyTextsField(data: Record<string, any>, texts: TextMaterial[]): TextMaterial[] {
  let out = texts;
  const tempo = data["节奏"];
  const legacy = tempo && typeof tempo === "object" && !Array.isArray(tempo) && Array.isArray(tempo["幕"]) ? tempo["幕"] : null;
  // 第一次把旧幕折成文字：UI 可能还没拿到旧幕（索引差半拍），这里兜底合并，
  // 免得「加一条新文字」把旧幕全冲掉。
  if (!Array.isArray(data["文字"]) && legacy?.length) {
    const old = textsFromActs(parseTempo({ 基础速度: tempo["基础速度"], 幕: legacy })?.acts ?? []);
    const legacyIds = new Set(old.map((t) => t.id));
    // UI 已经拿到旧幕（id 对得上）= 这一份就是完整列表，别再合并；
    // 索引差半拍、UI 只带着新文字时才把旧幕补进来，防止冲掉旧内容。
    if (!out.some((t) => legacyIds.has(t.id))) out = [...old, ...out];
  }
  if (out.length) data["文字"] = out.map(textToYaml);
  else delete data["文字"];
  if (tempo && typeof tempo === "object" && !Array.isArray(tempo)) {
    // 旧笔记的分段/停顿可能是解析时从幕推出来的（没显式写）：
    // 摘幕之前先按同样的规则落成显式字段，播放手感才不会变。
    // 只按旧幕落，不把刚加的文字算进去——新文字不该凭空多一个停顿。
    if (legacy?.length) {
      const acts = parseTempo({ 基础速度: tempo["基础速度"], 幕: legacy })?.acts ?? [];
      const rate = numOr(tempo["基础速度"]) ?? 6;
      if (!Array.isArray(tempo["分段"])) {
        tempo["分段"] = acts.map((a) => ({ 起: round3(a.from), 止: round3(a.to), 速度: rate }));
      }
      if (!Array.isArray(tempo["停顿"])) {
        tempo["停顿"] = acts.map((a) => ({ 年: round3(a.to), 秒: 1.2 }));
      }
    }
    delete tempo["幕"];
    if (!Object.keys(tempo).length) delete data["节奏"];
  }
  return out;
}

/** 写出完整 `文字:` 列表，并摘掉旧的 `节奏.幕`（幕 = 文字素材，不能两套并存）。
 *  返回实际写入的列表（首次写回会把旧幕并进来）；失败返回 null。 */
export async function setSceneTexts(app: App, path: string, texts: TextMaterial[]): Promise<TextMaterial[] | null> {
  const f = app.vault.getAbstractFileByPath(path);
  if (!(f instanceof TFile)) return null;
  const cached = app.metadataCache.getFileCache(f)?.frontmatter;
  if (!cached) return null;
  const legacy = cached["节奏"];
  const hasLegacyActs = !!legacy && typeof legacy === "object" && !Array.isArray(legacy) && Array.isArray(legacy["幕"]);
  // 没变化就不写（还有旧 `节奏.幕` 要折叠时例外）：processFrontMatter 等不到
  // changed 事件会一直挂着，演出台的写回队列会被这一条堵死
  if (!hasLegacyActs && same(cached["文字"], texts.length ? texts.map(textToYaml) : null)) return texts;
  let saved = texts;
  await app.fileManager.processFrontMatter(f, (data) => {
    saved = applyTextsField(data, texts);
  });
  return saved;
}

/** 写故事级默认调度（`调度:`）。空对象 = 整段删掉。 */
export async function setStorySchedule(app: App, path: string, schedule: StorySchedule): Promise<boolean> {
  const f = app.vault.getAbstractFileByPath(path);
  if (!(f instanceof TFile)) return false;
  if (!app.metadataCache.getFileCache(f)?.frontmatter) return false;
  await app.fileManager.processFrontMatter(f, (data) => {
    const out: Record<string, any> = {};
    if (schedule.layers?.length) out["层"] = schedule.layers;
    if (schedule.focus) out["聚焦"] = schedule.focus;
    if (schedule.view) out["取景"] = `${round3(schedule.view.lat)}, ${round3(schedule.view.lng)}, ${round3(schedule.view.zoom)}`;
    if (Object.keys(out).length) data["调度"] = out;
    else delete data["调度"];
  });
  return true;
}

/** 写故事固定时基：1 秒 = N 年。null = 删掉，回到旧节奏。
 *  不碰 `节奏:`——旧分段/停顿留在笔记里，撤销时基就恢复。 */
export async function setStoryTimebase(app: App, path: string, n: number | null): Promise<boolean> {
  if (n != null && (!isFinite(n) || n <= 0)) return false;
  return editSceneFrontmatter(app, path, (data) => {
    if (n == null) delete data["时基"];
    else data["时基"] = `1秒=${round3(n)}年`;
  });
}

const STORY_LOOK_LABEL: Record<Exclude<StoryLook, "auto">, string> = {
  inkFire: "墨火",
  goldStone: "金石",
  river: "江河水师",
  cavalry: "铁骑尘土",
};
const STORY_SOUND_LABEL: Record<Exclude<StorySound, "auto">, string> = {
  ink: "墨",
  fire: "火",
  river: "河",
  wind: "风",
  stone: "石",
};

/** 写故事级画面风格；null/auto = 删掉字段，回到自动。 */
export async function setStoryLook(
  app: App,
  path: string,
  look: Exclude<StoryLook, "auto"> | null
): Promise<boolean> {
  return editSceneFrontmatter(app, path, (data) => {
    if (!look) delete data["画面"];
    else data["画面"] = STORY_LOOK_LABEL[look];
  });
}

/** 写故事级声场；null/auto = 删掉字段，回到自动。 */
export async function setStorySound(
  app: App,
  path: string,
  sound: Exclude<StorySound, "auto"> | null
): Promise<boolean> {
  return editSceneFrontmatter(app, path, (data) => {
    if (!sound) delete data["声场"];
    else data["声场"] = STORY_SOUND_LABEL[sound];
  });
}

/** 生成不会撞车的文字 id。新 id 用时间戳前缀，和旧幕迁移出的 t1/t2 分开，
 *  首次写回时才能判断「UI 是否已经拿到旧幕」。 */
export function newTextId(texts: TextMaterial[]): string {
  const used = new Set(texts.map((t) => t.id));
  let id = "tx" + Date.now().toString(36);
  let n = 2;
  while (used.has(id)) id = "tx" + Date.now().toString(36) + n++;
  return id;
}

/* ─────────────────────────── 谱面素材 ─────────────────────────── */

/** 写出通用轨道：二维数组，一条轨可以放多条素材。空轨/空列表 = 删掉字段。 */
export async function setSceneLanes(app: App, path: string, lanes: string[][]): Promise<boolean> {
  const f = app.vault.getAbstractFileByPath(path);
  if (!(f instanceof TFile)) return false;
  const cached = app.metadataCache.getFileCache(f)?.frontmatter;
  if (!cached) return false;
  // 空轨是有效的一层（拖到下面「假装」的层落下来就是它），只清脏 key 不丢空层
  const clean = lanes.map((lane) => lane.map((k) => String(k)).filter(Boolean));
  const want = clean.some((lane) => lane.length) ? clean : null;
  if (same(cached["轨道"], want)) return true;
  await app.fileManager.processFrontMatter(f, (data) => {
    if (want) data["轨道"] = want;
    else delete data["轨道"];
  });
  return true;
}

/** 一次 `processFrontMatter` 同时落 `文字:` / `运镜:` / `轨道:`（传哪个落哪个）。
 *  拖一次素材本来要写两次：两次 changed、两个「索引还没追上来就又改一次」的竞态窗口，
 *  而我们被这类窗口咬过（连改丢编辑、半提交）。实测合并能省掉第二次写的全部开销。 */
export async function setSceneStoryFields(
  app: App,
  path: string,
  fields: { texts?: TextMaterial[]; cameras?: CameraClip[]; lanes?: string[][] }
): Promise<{ ok: boolean; texts: TextMaterial[] }> {
  const f = app.vault.getAbstractFileByPath(path);
  if (!(f instanceof TFile)) return { ok: false, texts: fields.texts ?? [] };
  const fm = app.metadataCache.getFileCache(f)?.frontmatter;
  if (!fm) return { ok: false, texts: fields.texts ?? [] };

  const legacy = fm["节奏"];
  const hasLegacyActs = !!legacy && typeof legacy === "object" && !Array.isArray(legacy) && Array.isArray(legacy["幕"]);
  const wantTexts = fields.texts ? (fields.texts.length ? fields.texts.map(textToYaml) : null) : undefined;
  const doTexts = !!fields.texts && (hasLegacyActs || !same(fm["文字"], wantTexts ?? null));
  const wantCams = fields.cameras ? (fields.cameras.length ? fields.cameras.map(cameraToYaml) : null) : undefined;
  const doCams = !!fields.cameras && !same(fm["运镜"], wantCams ?? null);
  // 空轨是有效的一层，只清脏 key 不丢空层
  const cleanLanes = fields.lanes ? fields.lanes.map((lane) => lane.map((k) => String(k)).filter(Boolean)) : null;
  const wantLanes = cleanLanes ? (cleanLanes.some((lane) => lane.length) ? cleanLanes : null) : undefined;
  const doLanes = !!fields.lanes && !same(fm["轨道"], wantLanes ?? null);
  if (!doTexts && !doCams && !doLanes) return { ok: true, texts: fields.texts ?? [] };

  let saved = fields.texts ?? [];
  await app.fileManager.processFrontMatter(f, (data) => {
    if (doTexts && fields.texts) saved = applyTextsField(data, fields.texts);
    if (doCams) {
      if (wantCams) data["运镜"] = wantCams;
      else delete data["运镜"];
    }
    if (doLanes) {
      if (wantLanes) data["轨道"] = wantLanes;
      else delete data["轨道"];
    }
  });
  return { ok: true, texts: saved };
}

/** 演出台谱面里的素材列表（旧一维写法，保留给迁移/兼容调用）。 */
export async function setSceneTracks(app: App, path: string, keys: string[]): Promise<boolean> {
  const f = app.vault.getAbstractFileByPath(path);
  if (!(f instanceof TFile)) return false;
  if (!app.metadataCache.getFileCache(f)?.frontmatter) return false;
  // processFrontMatter 会等 metadataCache 一起更新；用 vault.modify 自己写的话，
  // 文件一变触发的索引重建可能先读到旧缓存，刚拖进来的轨道会闪一下消失。
  await app.fileManager.processFrontMatter(f, (data) => {
    const next = keys.map((k) => String(k)).filter(Boolean);
    if (next.length) data["轨道"] = next;
    else delete data["轨道"];
  });
  return true;
}
