/** 场景字段的解析：`动效:` / `关键帧:` / `节奏:` / `镜头:`。
 *
 *  只做 YAML → 结构，不查库、不合并。谁用谁决定「认哪一篇」（见 elect.ts）。
 */

import type { AnimProps } from "../anim/track";
import { parseCoord } from "../geo/coord";
import { parseYearToken } from "../geo/year";
import { normKey, numOr, toStr } from "../util/str";
import type { Act, PlaceFx, PlaceKeyframe, RawCameraKey, TempoData } from "./types";

const FX_KEYS = ["动效", "动画", "fx", "anim", "animation"];
const KEYFRAME_KEYS = ["关键帧", "keyframes", "frames"];
const TEMPO_KEYS = ["节奏", "tempo", "pacing"];
const ACT_KEYS = ["幕", "幕次", "acts", "chapters"];
const CAMERA_KEYS = ["镜头", "camera", "cameras", "运镜"];
const SCENE_TYPE_KEYS = ["类型", "type", "kind"];

export { FX_KEYS, KEYFRAME_KEYS, TEMPO_KEYS, ACT_KEYS, CAMERA_KEYS, SCENE_TYPE_KEYS };

const FX_FIELD: Record<string, string> = {
  原语: "prim",
  prim: "prim",
  primitive: "prim",
  时长: "dur",
  dur: "dur",
  duration: "dur",
  毫秒: "dur",
  延迟: "delay",
  delay: "delay",
  缓动: "ease",
  ease: "ease",
  easing: "ease",
  光环: "aura",
  aura: "aura",
  次数: "times",
  times: "times",
  周期: "period",
  period: "period",
  浮现: "lift",
  lift: "lift",
  缩放: "scale",
  scale: "scale",
  错峰: "stagger",
  stagger: "stagger",
};

const KF_FIELD: Record<string, keyof Omit<AnimProps, "trail">> = {
  透明度: "opacity",
  opacity: "opacity",
  透明: "opacity",
  缩放: "scale",
  scale: "scale",
  光环: "aura",
  aura: "aura",
  光环透明度: "auraAlpha",
  光环透明: "auraAlpha",
  auraalpha: "auraAlpha",
  浮现: "lift",
  lift: "lift",
  饱和: "saturate",
  饱和度: "saturate",
  saturate: "saturate",
};

export function parseFx(v: any): PlaceFx | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const out: PlaceFx = {};
  for (const [k, val] of Object.entries(v as Record<string, any>)) {
    const key = FX_FIELD[normKey(k)];
    if (!key) continue;
    if (key === "prim" || key === "ease") {
      const s = toStr(val);
      if (s) (out as any)[key] = s;
    } else {
      const n = numOr(val);
      if (n !== undefined) (out as any)[key] = n;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

export function parseKeyframes(v: any): PlaceKeyframe[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: PlaceKeyframe[] = [];
  for (const raw of v) {
    if (!raw || typeof raw !== "object") continue;
    let t: number | undefined;
    let ease: string | undefined;
    const props: Partial<Omit<AnimProps, "trail">> = {};
    for (const [k, val] of Object.entries(raw as Record<string, any>)) {
      const nk = normKey(k);
      if (nk === "年" || nk === "year" || nk === "t" || nk === "at" || nk === "时间") {
        t = parseYearToken(String(val)) ?? numOr(val);
        continue;
      }
      if (nk === "缓动" || nk === "ease" || nk === "easing") {
        ease = toStr(val) || undefined;
        continue;
      }
      const pk = KF_FIELD[nk];
      if (!pk) continue;
      const n = numOr(val);
      if (n !== undefined) (props as any)[pk] = n;
    }
    if (t === undefined) continue;
    out.push({ t, ease, props });
  }
  return out.length ? out : undefined;
}

export function parseTempo(v: any): TempoData | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const data: TempoData = { rate: 6, segments: [], holds: [], acts: [] };
  let any = false;
  const asYear = (x: any): number | undefined => (typeof x === "number" ? x : parseYearToken(String(x)) ?? numOr(x));

  for (const [k, val] of Object.entries(v as Record<string, any>)) {
    const nk = normKey(k);

    if (nk === "基础速度" || nk === "速度" || nk === "rate" || nk === "base") {
      const n = numOr(val);
      if (n !== undefined && n > 0) {
        data.rate = n;
        any = true;
      }
      continue;
    }

    if (nk === "分段" || nk === "segments" || nk === "段") {
      if (!Array.isArray(val)) continue;
      for (const raw of val) {
        if (!raw || typeof raw !== "object") continue;
        let from: number | undefined;
        let to: number | undefined;
        let rate: number | undefined;
        for (const [sk, sv] of Object.entries(raw as Record<string, any>)) {
          const snk = normKey(sk);
          if (snk === "起" || snk === "始" || snk === "from" || snk === "start") from = asYear(sv);
          else if (snk === "止" || snk === "终" || snk === "至" || snk === "to" || snk === "end") to = asYear(sv);
          else if (snk === "速度" || snk === "rate" || snk === "倍") rate = numOr(sv);
        }
        if (from !== undefined && to !== undefined && rate && rate > 0 && to > from) {
          data.segments.push({ from, to, rate });
          any = true;
        }
      }
      continue;
    }

    if (nk === "停顿" || nk === "停留" || nk === "停" || nk === "holds" || nk === "pause") {
      if (!Array.isArray(val)) continue;
      for (const raw of val) {
        if (!raw || typeof raw !== "object") continue;
        let year: number | undefined;
        let sec: number | undefined;
        for (const [sk, sv] of Object.entries(raw as Record<string, any>)) {
          const snk = normKey(sk);
          if (snk === "年" || snk === "year" || snk === "at") year = asYear(sv);
          else if (snk === "秒" || snk === "seconds" || snk === "sec" || snk === "时长") sec = numOr(sv);
        }
        if (year !== undefined && sec !== undefined && sec > 0) {
          data.holds.push({ year, seconds: sec });
          any = true;
        }
      }
      continue;
    }

    // 幕：名称 / 起 / 止 / 色调 / 层 / 聚焦 / 取景 / 入场（2026-10-25 分镜语法）
    if (nk === "幕" || nk === "幕次" || nk === "acts" || nk === "chapters") {
      if (!Array.isArray(val)) continue;
      const ENTERS = ["fade", "grow", "flyin", "slide"];
      for (const raw of val) {
        if (!raw || typeof raw !== "object") continue;
        let name = "";
        let from: number | undefined;
        let to: number | undefined;
        let tone = "";
        let layers: string[] | undefined;
        let focusText = "";
        let view: { lat: number; lng: number; zoom: number } | undefined;
        let enter = "";
        for (const [sk, sv] of Object.entries(raw as Record<string, any>)) {
          const snk = normKey(sk);
          if (snk === "名称" || snk === "name" || snk === "标题") name = toStr(sv);
          else if (snk === "起" || snk === "始" || snk === "from" || snk === "start") from = asYear(sv);
          else if (snk === "止" || snk === "终" || snk === "至" || snk === "to" || snk === "end") to = asYear(sv);
          else if (snk === "色调" || snk === "色" || snk === "tone" || snk === "color") tone = toStr(sv);
          else if (snk === "层" || snk === "图层" || snk === "layers") {
            // 层名优先 id 兜底：收字符串（单层）或数组；原文存，运行时映射
            if (Array.isArray(sv)) layers = sv.map((x) => toStr(x)).filter(Boolean);
            else {
              const one = toStr(sv);
              if (one) layers = one.split(/[,，;；]/).map((x) => x.trim()).filter(Boolean);
            }
          } else if (snk === "聚焦" || snk === "focus") focusText = toStr(sv);
          else if (snk === "取景" || snk === "view" || snk === "机位") {
            // 两种写法：`34.5, 112.5, 6.2`（lat,lng,zoom）或 `{中心: lat,lng; 缩放: 6.2}`
            if (sv && typeof sv === "object" && !Array.isArray(sv)) {
              let vLat: number | undefined;
              let vLng: number | undefined;
              let vZoom: number | undefined;
              for (const [vk, vv] of Object.entries(sv as Record<string, any>)) {
                const vnk = normKey(vk);
                if (vnk === "中心" || vnk === "center") {
                  const c = parseCoord(vv);
                  if (c) {
                    vLat = c[0];
                    vLng = c[1];
                  }
                } else if (vnk === "缩放" || vnk === "zoom") vZoom = numOr(vv);
              }
              if (vLat !== undefined && vLng !== undefined && vZoom !== undefined) {
                view = { lat: vLat, lng: vLng, zoom: vZoom };
              }
            } else {
              const m = String(sv).match(/(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)/);
              if (m) view = { lat: Number(m[1]), lng: Number(m[2]), zoom: Number(m[3]) };
            }
          } else if (snk === "入场" || snk === "enter" || snk === "特效") {
            const e = toStr(sv).toLowerCase();
            if (ENTERS.includes(e)) enter = e;
          }
        }
        if (name && from !== undefined && to !== undefined && to > from) {
          data.acts.push({
            name,
            from,
            to,
            tone: tone || undefined,
            layers: layers?.length ? layers : undefined,
            focusText: focusText || undefined,
            view,
            enter: (enter || undefined) as Act["enter"],
          });
          any = true;
        }
      }
    }
  }

  // 写了幕但没写分段：用幕的起止生成分段（同一速率），别让用户抄两遍
  if (data.acts.length && !data.segments.length) {
    data.segments = data.acts.map((a) => ({ from: a.from, to: a.to, rate: data.rate }));
    any = true;
  }
  // 写了幕但没写停顿：每幕结束停一拍（1.2 秒）
  if (data.acts.length && !data.holds.length) {
    data.holds = data.acts.map((a) => ({ year: a.to, seconds: 1.2 }));
    any = true;
  }
  return any ? data : undefined;
}

export function parseCamera(v: any): RawCameraKey[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: RawCameraKey[] = [];
  for (const raw of v) {
    if (!raw || typeof raw !== "object") continue;
    let t: number | undefined;
    let lng: number | undefined;
    let lat: number | undefined;
    let hierarchy: string | undefined;
    let zoom: number | undefined;
    let ease: RawCameraKey["ease"];

    for (const [k, val] of Object.entries(raw as Record<string, any>)) {
      const nk = normKey(k);
      if (nk === "年" || nk === "year" || nk === "t" || nk === "at" || nk === "时间") {
        t = parseYearToken(String(val)) ?? numOr(val);
      } else if (nk === "中心" || nk === "center" || nk === "坐标" || nk === "coord") {
        const c = parseCoord(val);
        if (c) {
          lat = c[0];
          lng = c[1];
        }
      } else if (nk === "层级" || nk === "hierarchy" || nk === "区域" || nk === "region") {
        hierarchy = toStr(val) || undefined;
      } else if (nk === "缩放" || nk === "zoom") {
        zoom = numOr(val);
      } else if (nk === "缓动" || nk === "ease" || nk === "easing") {
        const e = toStr(val);
        if (e) ease = e as RawCameraKey["ease"];
      }
    }

    if (t === undefined) continue;
    if (lng === undefined && !hierarchy) continue;
    out.push({ t, lng, lat, hierarchy, zoom, ease });
  }
  out.sort((a, b) => a.t - b.t);
  return out.length ? out : undefined;
}

/** 解析 `图版:`：显式年份列表，或「每 N 年」按场景区间自动生成。
 *  批量出图版只换年份、不换版式，所以这里只产世界年，不碰渲染。 */
export function parsePlateYears(
  v: any,
  range: { start: number; end: number } | null
): number[] | null {
  if (v == null) return null;
  const asYear = (x: any): number | null => {
    if (typeof x === "number") return isFinite(x) ? x : null;
    return parseYearToken(String(x));
  };
  const round = (n: number) => Math.round(n * 1000) / 1000;

  if (Array.isArray(v)) {
    const out: number[] = [];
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
    const out: number[] = [];
    for (let y = range.start; y <= range.end + 1e-9 && out.length < 60; y += step) out.push(round(y));
    const last = out[out.length - 1];
    if (last == null || last < range.end - 1e-6) out.push(round(range.end));
    return out.length ? out : null;
  }

  const one = asYear(s);
  return one == null ? null : [one];
}

/** 场景自己的底图世界：`世界: 鬼宅` + `底图: 图片路径`（相对路径按场景笔记所在目录解析） */
export interface SceneWorld {
  id: string;
  image: string | null;
}

export function parseSceneWorld(v: any, img: any): SceneWorld | null {
  const id = toStr(v);
  const image = toStr(img) || null;
  if (!id && !image) return null;
  const fallback = image ? (image.split("/").pop() || "").replace(/\.[^.]+$/, "") : "";
  return { id: id || fallback, image };
}
