/** 场景字段的解析：`动效:` / `关键帧:` / `节奏:` / `镜头:`。
 *
 *  只做 YAML → 结构，不查库、不合并。谁用谁决定「认哪一篇」（见 elect.ts）。
 */

import type { AnimProps } from "../anim/track";
import { parseCoord } from "../geo/coord";
import { parseYearToken } from "../geo/year";
import { normKey, numOr, toStr } from "../util/str";
import type { Act, CameraClip, PlaceFx, PlaceKeyframe, RawCameraKey, StoryLook, StorySchedule, StorySound, TempoData, TextMaterial } from "./types";

const FX_KEYS = ["动效", "动画", "fx", "anim", "animation"];
const KEYFRAME_KEYS = ["关键帧", "keyframes", "frames"];
const TEMPO_KEYS = ["节奏", "tempo", "pacing"];
const ACT_KEYS = ["幕", "幕次", "acts", "chapters"];
const CAMERA_KEYS = ["镜头", "camera", "cameras", "运镜"];
const CAMERA_CLIP_KEYS = ["运镜", "cameraclips", "camerashots", "镜头片段"];
const SCENE_TYPE_KEYS = ["类型", "type", "kind"];
const TEXT_KEYS = ["文字", "字幕", "texts", "text"];
const SCHEDULE_KEYS = ["调度", "schedule"];
const TIMEBASE_KEYS = ["时基", "timebase", "timeBase"];
/** 故事级画面风格 / 声场：两个轻量 frontmatter 字段，默认自动。 */
const STORY_LOOK_KEYS = ["画面", "画面风格", "look", "sceneLook", "fxStyle"];
const STORY_SOUND_KEYS = ["声场", "声音场", "sound", "sceneSound", "ambience"];

export {
  FX_KEYS,
  KEYFRAME_KEYS,
  TEMPO_KEYS,
  ACT_KEYS,
  CAMERA_KEYS,
  CAMERA_CLIP_KEYS,
  SCENE_TYPE_KEYS,
  TEXT_KEYS,
  SCHEDULE_KEYS,
  TIMEBASE_KEYS,
  STORY_LOOK_KEYS,
  STORY_SOUND_KEYS,
};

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

/** `动效:` 只读解析：插件**有意不提供写入口**，现有界面不改动效，用户直接手写笔记。
 *  将来要加写入：在 `write/placeAppearance.ts` 增 `fx` 模式并接入 UI；解析仍走这里，
 *  运行时消费在 `map/mapView.ts` 的 `fxOf` / `presenceOpts`。不要在各视图里散写。 */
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
    if (ACT_KEYS.includes(nk)) {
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

/** `取景:` 两种写法：`lat, lng, zoom` 或 `{中心: lat,lng; 缩放: x}` */
function parseViewInput(v: any): { lat: number; lng: number; zoom: number } | undefined {
  if (v && typeof v === "object" && !Array.isArray(v)) {
    let lat: number | undefined;
    let lng: number | undefined;
    let zoom: number | undefined;
    for (const [k, val] of Object.entries(v as Record<string, any>)) {
      const nk = normKey(k);
      if (nk === "中心" || nk === "center") {
        const c = parseCoord(val);
        if (c) {
          lat = c[0];
          lng = c[1];
        }
      } else if (nk === "缩放" || nk === "zoom") zoom = numOr(val);
    }
    if (lat !== undefined && lng !== undefined && zoom !== undefined) return { lat, lng, zoom };
    return undefined;
  }
  const m = String(v).match(/(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)/);
  return m ? { lat: Number(m[1]), lng: Number(m[2]), zoom: Number(m[3]) } : undefined;
}

/** `层: 名 / [名, 名] / 名,名` → 字符串数组（层名优先、id 兜底，原文存） */
function parseLayerInput(v: any): string[] | undefined {
  if (Array.isArray(v)) {
    const out = v.map((x) => toStr(x)).filter(Boolean);
    return out.length ? out : undefined;
  }
  const one = toStr(v);
  const out = one ? one.split(/[,，;；]/).map((x) => x.trim()).filter(Boolean) : [];
  return out.length ? out : undefined;
}

const TEXT_ALIGN: Record<string, TextMaterial["align"]> = {
  left: "left",
  center: "center",
  right: "right",
  左: "left",
  中: "center",
  居中: "center",
  右: "right",
};

const TEXT_ENTER: Record<string, NonNullable<TextMaterial["enter"]>> = {
  fade: "fade",
  grow: "grow",
  flyin: "flyin",
  slide: "slide",
  淡入: "fade",
  放大: "grow",
  飞入: "flyin",
  滑入: "slide",
};

/** 字体预设：图纸宋体 / 黑体 / 等宽。 */
const TEXT_FONT: Record<string, NonNullable<TextMaterial["font"]>> = {
  serif: "serif", 宋: "serif", 宋体: "serif", 图纸: "serif", 衬线: "serif",
  sans: "sans", 黑: "sans", 黑体: "sans", 无衬线: "sans", 雅黑: "sans",
  mono: "mono", 等宽: "mono", monospace: "mono",
};

/** 逗号分词，但括号里的逗号不算分隔（rgba(0,0,0,.5), 3 → 两段） */
function splitArgs(v: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of v) {
    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) {
      if (cur.trim()) out.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const isNum = (s: string) => s !== "" && !isNaN(Number(s));

/** `描边: 颜色, 宽度`（也认 { 颜色:, 宽度: }） */
function parseStroke(v: any): TextMaterial["stroke"] {
  if (!v) return undefined;
  if (typeof v === "object" && !Array.isArray(v)) {
    const o = v as Record<string, any>;
    const color = toStr(o["颜色"] ?? o.color);
    const width = numOr(o["宽度"] ?? o["宽"] ?? o.width);
    if (!color && width == null) return undefined;
    return { color: color || "rgba(247,241,227,0.9)", width: width ?? 2 };
  }
  const parts = splitArgs(String(v));
  if (!parts.length) return undefined;
  const color = parts.find((p) => !isNum(p)) ?? "";
  const width = parts.find(isNum);
  if (!color && width == null) return undefined;
  return { color: color || "rgba(247,241,227,0.9)", width: numOr(width) ?? 2 };
}

/** `阴影: 颜色, 模糊, x, y`（也认 { 颜色:, 模糊:, 偏移: }） */
function parseShadow(v: any): TextMaterial["shadow"] {
  if (!v) return undefined;
  if (typeof v === "object" && !Array.isArray(v)) {
    const o = v as Record<string, any>;
    const off = splitArgs(toStr(o["偏移"] ?? o.offset ?? ""));
    return {
      color: toStr(o["颜色"] ?? o.color) || "rgba(22,24,27,0.45)",
      blur: numOr(o["模糊"] ?? o["blur"]) ?? 6,
      x: numOr(off[0] ?? o.x) ?? 0,
      y: numOr(off[1] ?? o.y) ?? 2,
    };
  }
  const parts = splitArgs(String(v));
  if (!parts.length) return undefined;
  const color = parts.find((p) => !isNum(p)) ?? "rgba(22,24,27,0.45)";
  const nums = parts.filter(isNum).map(Number);
  return { color, blur: nums[0] ?? 6, x: nums[1] ?? 0, y: nums[2] ?? 2 };
}

/** `文字:`：故事里的字幕 / 标题素材。旧写法 `节奏.幕` 由 textsFromActs 兼容。 */
export function parseTexts(v: any): TextMaterial[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: TextMaterial[] = [];
  const used = new Set<string>();
  const asYear = (x: any): number | undefined => (typeof x === "number" ? x : parseYearToken(String(x)) ?? numOr(x));
  for (const raw of v) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    let text = "";
    let from: number | undefined;
    let to: number | undefined;
    let space: TextMaterial["space"] = "screen";
    let x = 0.5;
    let y = 0.86;
    let size = 1;
    let color = "";
    let align: TextMaterial["align"] = "center";
    let enter: TextMaterial["enter"];
    let tone = "";
    let layers: string[] | undefined;
    let focus = "";
    let view: TextMaterial["view"];
    let id = "";
    let anchor: [number, number] | null = null;
    let w: number | undefined;
    let font: TextMaterial["font"];
    let weight: number | undefined;
    let italic = false;
    let lineGap: number | undefined;
    let trackGap: number | undefined;
    let opacity: number | undefined;
    let stroke: TextMaterial["stroke"];
    let shadow: TextMaterial["shadow"];
    let bg = "";
    for (const [k, val] of Object.entries(raw as Record<string, any>)) {
      const nk = normKey(k);
      if (nk === "id" || nk === "键") id = toStr(val);
      else if (nk === "内容" || nk === "文字" || nk === "text" || nk === "名称" || nk === "name") text = toStr(val);
      else if (nk === "起" || nk === "始" || nk === "from" || nk === "start") from = asYear(val);
      else if (nk === "止" || nk === "终" || nk === "至" || nk === "to" || nk === "end") to = asYear(val);
      else if (nk === "位置" || nk === "space" || nk === "anchorSpace") {
        const s = toStr(val).toLowerCase();
        space = /map|地图|geo/i.test(s) ? "map" : "screen";
      } else if (nk === "锚点" || nk === "anchor" || nk === "anchor2") {
        const s = String(val);
        // 「地图, 34.75, 114.05」要和「位置: 地图」一样切成地图坐标；
        // 否则会被当成屏幕 0..1，文字摆到画外。
        if (/地图|map|geo/i.test(s)) space = "map";
        const nums = s.match(/-?\d+(?:\.\d+)?/g);
        if (nums && nums.length >= 2) anchor = [Number(nums[0]), Number(nums[1])];
      } else if (nk === "横" || nk === "x") x = numOr(val) ?? x;
      else if (nk === "纵" || nk === "y") y = numOr(val) ?? y;
      else if (nk === "经度" || nk === "lng") {
        x = numOr(val) ?? x;
        space = "map";
      } else if (nk === "纬度" || nk === "lat") {
        y = numOr(val) ?? y;
        space = "map";
      } else if (nk === "字号" || nk === "size" || nk === "scale") size = numOr(val) ?? size;
      else if (nk === "颜色" || nk === "color") color = toStr(val);
      else if (nk === "对齐" || nk === "align") align = TEXT_ALIGN[normKey(val)] ?? align;
      else if (nk === "入场" || nk === "enter" || nk === "特效") enter = TEXT_ENTER[toStr(val).toLowerCase()] ?? enter;
      else if (nk === "色调" || nk === "tone" || nk === "色") tone = toStr(val);
      else if (nk === "层" || nk === "图层" || nk === "layers") layers = parseLayerInput(val);
      else if (nk === "聚焦" || nk === "focus") focus = toStr(val);
      else if (nk === "取景" || nk === "view" || nk === "机位") view = parseViewInput(val);
      else if (nk === "框宽" || nk === "宽" || nk === "w" || nk === "width") w = numOr(val);
      else if (nk === "字体" || nk === "font" || nk === "fontfamily") font = TEXT_FONT[toStr(val).toLowerCase()] ?? TEXT_FONT[normKey(val)] ?? font;
      else if (nk === "字重" || nk === "weight") weight = numOr(val);
      else if (nk === "粗体" || nk === "加粗" || nk === "bold") weight = val === false ? 400 : 700;
      else if (nk === "斜体" || nk === "italic") italic = val !== false && val !== "false";
      else if (nk === "行距" || nk === "linegap" || nk === "lh") lineGap = numOr(val);
      else if (nk === "字距" || nk === "trackgap" || nk === "letterspacing" || nk === "ls") trackGap = numOr(val);
      else if (nk === "不透明度" || nk === "opacity" || nk === "透明") {
        const raw = numOr(val);
        if (raw != null) opacity = raw > 1 ? raw / 100 : raw;
      } else if (nk === "描边" || nk === "stroke") stroke = parseStroke(val);
      else if (nk === "阴影" || nk === "shadow") shadow = parseShadow(val);
      else if (nk === "背景" || nk === "底" || nk === "bg" || nk === "background") bg = toStr(val);
    }
    if (!text || from === undefined || to === undefined || !(to > from)) continue;
    // 锚点按最终「位置」解释：屏幕 = 横,纵；地图 = 纬度,经度（与取景同一读法）
    if (anchor) {
      if (space === "map") {
        y = anchor[0];
        x = anchor[1];
      } else {
        x = anchor[0];
        y = anchor[1];
      }
    }
    let finalId = id || `t${out.length + 1}`;
    while (used.has(finalId)) finalId = `${finalId}b`;
    used.add(finalId);
    out.push({
      id: finalId,
      text,
      from,
      to,
      space,
      x,
      y,
      size: size > 0 ? size : 1,
      color: color || undefined,
      align,
      enter,
      tone: tone || undefined,
      layers,
      focus: focus || undefined,
      view,
      w: w && w > 8 ? w : undefined,
      font,
      weight: weight && weight >= 100 ? weight : undefined,
      italic: italic || undefined,
      lineGap: lineGap && lineGap >= 0.8 ? lineGap : undefined,
      trackGap: trackGap != null && trackGap !== 0 ? trackGap : undefined,
      opacity: opacity != null ? Math.max(0, Math.min(1, opacity)) : undefined,
      stroke,
      shadow,
      bg: bg || undefined,
    });
  }
  out.sort((a, b) => a.from - b.from || a.id.localeCompare(b.id));
  return out.length ? out : undefined;
}

/** `调度:`：故事级默认上场层 / 聚焦 / 取景。 */
export function parseSchedule(v: any): StorySchedule | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const out: StorySchedule = {};
  for (const [k, val] of Object.entries(v as Record<string, any>)) {
    const nk = normKey(k);
    if (nk === "层" || nk === "图层" || nk === "layers") out.layers = parseLayerInput(val);
    else if (nk === "聚焦" || nk === "focus") out.focus = toStr(val) || undefined;
    else if (nk === "取景" || nk === "view" || nk === "机位") out.view = parseViewInput(val);
  }
  return Object.keys(out).length ? out : undefined;
}

/** 旧 `节奏.幕` → 文字素材。幕名就是字幕内容，调度字段原样变成覆盖。
 *  这里只做读时兼容；真正写回时 setSceneTexts 会顺手删掉 `节奏.幕`。 */
export function textsFromActs(acts: Act[] | undefined): TextMaterial[] {
  if (!acts?.length) return [];
  return acts
    .map((a, i) => ({
      id: `t${i + 1}`,
      text: a.name,
      from: a.from,
      to: a.to,
      space: "screen" as const,
      x: 0.5,
      y: 0.86,
      size: 1,
      align: "center" as const,
      enter: a.enter,
      tone: a.tone,
      layers: a.layers,
      focus: a.focusText,
      view: a.view,
    }))
    .sort((a, b) => a.from - b.from || a.id.localeCompare(b.id));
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

/** `时基:`：固定换算，1 秒 = N 年。写成 `1秒=2.6年` 或直接写 2.6 都认。
 *  有它就忽略 `节奏.分段 / 停顿`——固定比例和变速是两套时间观，不能同时生效。 */
/** 故事级画面风格；null/auto = 不覆盖。中英文值都认，写回统一用中文。 */
export function parseStoryLook(v: any): StoryLook | null {
  const s = toStr(v).trim().toLowerCase();
  if (!s || /自动|跟随|auto|default/.test(s)) return null;
  if (/墨火|inkfire|ink\s*&?\s*fire|fire/.test(s)) return "inkFire";
  if (/金石|goldstone|gold/.test(s)) return "goldStone";
  if (/江河|水师|river|water/.test(s)) return "river";
  if (/铁骑|尘土|cavalry|dust/.test(s)) return "cavalry";
  return null;
}

/** 故事级声场；null/auto = 跟随故事名自动推断。 */
export function parseStorySound(v: any): StorySound | null {
  const s = toStr(v).trim().toLowerCase();
  if (!s || /自动|跟随|auto|default/.test(s)) return null;
  if (/墨|ink/.test(s)) return "ink";
  if (/火|fire/.test(s)) return "fire";
  if (/河|水|river|water/.test(s)) return "river";
  if (/风|wind/.test(s)) return "wind";
  if (/石|金|stone/.test(s)) return "stone";
  return null;
}

export function parseTimebase(v: any): number | null {
  if (v == null) return null;
  if (typeof v === "number") return isFinite(v) && v > 0 ? v : null;
  const s = toStr(v);
  if (!s) return null;
  const eq = s.match(/=\s*(\d+(?:\.\d+)?)/);
  const n = eq ? Number(eq[1]) : Number(s);
  return isFinite(n) && n > 0 ? n : null;
}

/** `运镜:`：运镜片段列表。每段 = 起止年份 + 起景/止景 + 缓动。 */
export function parseCameraClips(v: any): CameraClip[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: CameraClip[] = [];
  const used = new Set<string>();
  const asYear = (x: any): number | undefined => (typeof x === "number" ? x : parseYearToken(String(x)) ?? numOr(x));
  for (const raw of v) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    let id = "";
    let name = "";
    let from: number | undefined;
    let to: number | undefined;
    let start: CameraClip["start"] | undefined;
    let end: CameraClip["end"] | undefined;
    let ease = "";
    for (const [k, val] of Object.entries(raw as Record<string, any>)) {
      const nk = normKey(k);
      if (nk === "id" || nk === "键") id = toStr(val);
      else if (nk === "名称" || nk === "name" || nk === "标题") name = toStr(val);
      else if (nk === "起" || nk === "始" || nk === "from" || nk === "start") from = asYear(val);
      else if (nk === "止" || nk === "终" || nk === "至" || nk === "to" || nk === "end") to = asYear(val);
      else if (nk === "起景" || nk === "startview" || nk === "fromview" || nk === "起点") start = parseViewInput(val);
      else if (nk === "止景" || nk === "endview" || nk === "toview" || nk === "终点") end = parseViewInput(val);
      else if (nk === "缓动" || nk === "ease" || nk === "easing") ease = toStr(val);
    }
    if (from === undefined || to === undefined || !(to > from)) continue;
    const sv = start ?? end;
    const ev = end ?? start;
    if (!sv || !ev) continue;
    let finalId = id || `c${out.length + 1}`;
    while (used.has(finalId)) finalId = `${finalId}b`;
    used.add(finalId);
    out.push({ id: finalId, name: name || "镜头", from, to, start: sv, end: ev, ease: ease || undefined });
  }
  out.sort((a, b) => a.from - b.from || a.id.localeCompare(b.id));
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
