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
import type { RawCameraKey } from "./types";

/** frontmatter 的边界（与 index/eventBook.ts 同一套切法） */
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

/* ─────────────────────────── 幕 ─────────────────────────── */

/** 「幕」藏在 `节奏:` 底下（不是顶层）——这是真实笔记的样子，别按顶层写。
 *  create = true 时缺什么建什么。 */
function actsArray(data: Record<string, any>, create = false): any[] | null {
  let tempo = data["节奏"];
  if (!tempo || typeof tempo !== "object" || Array.isArray(tempo)) {
    if (!create) return null;
    tempo = {};
    data["节奏"] = tempo;
  }
  let acts = tempo["幕"];
  if (!Array.isArray(acts)) {
    if (!create) return null;
    acts = [];
    tempo["幕"] = acts;
  }
  return acts;
}

/** 改一幕的字段：只动这一个幕，其余幕原样保留。
 *  patch 的键用笔记里的中文字段名（名称/起/止/色调/层/聚焦/取景/入场）；
 *  值为 undefined 或空串 = 删掉这个键（而不是留个空字符串在 YAML 里）。 */
export async function updateAct(
  app: App,
  path: string,
  idx: number,
  patch: Record<string, any>
): Promise<boolean> {
  return editSceneFrontmatter(app, path, (data) => {
    const acts = actsArray(data);
    if (!acts || !acts[idx]) return;
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === "") delete acts[idx][k];
      else acts[idx][k] = v;
    }
  });
}

/** 删掉一幕 */
export async function dropAct(app: App, path: string, idx: number): Promise<boolean> {
  return editSceneFrontmatter(app, path, (data) => {
    const acts = actsArray(data);
    if (!acts || !acts[idx]) return;
    acts.splice(idx, 1);
  });
}

/* ─────────────────────────── 节奏 ─────────────────────────── */

/** 改 `节奏:` 里的字段：基础速度 / 分段 / 停顿。
 *  没动到的键一律原样留着（`节奏.幕` 就在同一个对象里，别顺手抹了）。 */
export async function updateTempo(
  app: App,
  path: string,
  patch: { 基础速度?: number; 分段?: any[]; 停顿?: any[] }
): Promise<boolean> {
  return editSceneFrontmatter(app, path, (data) => {
    let tempo = data["节奏"];
    if (!tempo || typeof tempo !== "object" || Array.isArray(tempo)) {
      tempo = {};
      data["节奏"] = tempo;
    }
    if (patch.基础速度 != null) tempo["基础速度"] = Number(patch.基础速度.toFixed(3));
    if (patch.分段) {
      const segs = patch.分段.filter((s) => s && s.起 != null && s.止 != null);
      // 空数组就删掉这个键：留 `分段: []` 会让人以为这里有配置
      if (segs.length) tempo["分段"] = segs;
      else delete tempo["分段"];
    }
    if (patch.停顿) {
      const holds = patch.停顿.filter((h) => h && h.年 != null);
      if (holds.length) tempo["停顿"] = holds;
      else delete tempo["停顿"];
    }
  });
}

/** 在 afterIdx 之后插一幕：起 = 前一幕的止，止 = 再往后一幕的起（没有就顺延 20 年） */
export async function addAct(app: App, path: string, afterIdx: number): Promise<boolean> {
  return editSceneFrontmatter(app, path, (data) => {
    const acts = actsArray(data, true)!;
    const prev = acts[afterIdx] as any | undefined;
    const next = acts[afterIdx + 1] as any | undefined;
    const from = prev ? Number(prev["止"] ?? prev["起"] ?? 0) : 0;
    const to = next ? Number(next["起"] ?? from + 20) : from + 20;
    const act: Record<string, any> = { 名称: "新的一幕", 起: from, 止: to > from ? to : from + 20 };
    act.止 = Math.max(Number(act.止), from + 1);
    acts.splice(afterIdx + 1, 0, act);
  });
}
