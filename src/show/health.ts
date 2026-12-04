/** 数据健康检查：只读，不改任何笔记。
 *
 *  扫一遍索引、故事 frontmatter 的 `轨道:`、图层成员表，把“会让人以为插件坏了”的
 *  坏引用和空内容列出来；每条只给定位，修复仍由用户自己改笔记。
 */

import type { CameraClip, TextMaterial } from "../core/scene/types";
import type { ExistIssue, FangyuRoute, Place, PlaceCoordIssue } from "../index/placeIndex";
import type { RangeV1 } from "../core/schema/types";
import { effectiveRangeAt, effectiveSpans } from "./effectiveRange";
import { formatSpansDisplay, isMultiLife, spansOf } from "../core/geo/year";

export type HealthSeverity = "error" | "warn" | "info";

export interface HealthItem {
  key: string;
  severity: HealthSeverity;
  category: string;
  title: string;
  detail?: string;
  /** 定位用：故事 / 路线 / 标点笔记路径 */
  path?: string;
  kind: "scene" | "route" | "place" | "layer" | "coord" | "pack";
  /** 路线 path / 标点 id / 图层名 / 首点 id */
  ref?: string;
  /** 可一键修的项：目前只有「清理失效成员」；不给 fix 的项仍然只报不改。 */
  fix?: { kind: "remove-stale-members"; layerId: string };
}

export interface HealthScene {
  path: string;
  name: string;
  range: { start: number; end: number } | null;
  timebase: number | null;
  texts: TextMaterial[];
  cameras: CameraClip[];
  /** 原始 `轨道:`（未做“删未知键”的归一化） */
  lanes: string[][];
  /** 本场显式覆盖的片段区间（key → range）；体检按同一「有效区间」口径看文字/覆盖 */
  clipRanges?: Record<string, RangeV1>;
  inactive?: boolean;
}

export interface HealthInput {
  places: Place[];
  routes: FangyuRoute[];
  scenes: HealthScene[];
  layers: Array<{ id?: string; name: string; members?: string[] }>;
  memberExists: (path: string) => boolean;
  /** 索引里记下的非法 `存在:` 段（多段写法里某段读不出来） */
  existIssues?: ExistIssue[];
  /** 索引里记下的坐标解析失败 / 越界 / 疑似经纬颠倒 */
  placeIssues?: PlaceCoordIssue[];
  /** `名称沿革:` / `出处沿革:` 里写坏的条目（坏条已跳过，其余照常生效） */
  chronicleIssues?: Array<{ path: string; field: "名称沿革" | "出处沿革"; index: number; segment: string; reason: string }>;
}

export interface HealthReport {
  items: HealthItem[];
  errors: number;
  warns: number;
  infos: number;
}

const EPS = 1e-6;
const clip = (s: string, n = 22) => (s.length > n ? s.slice(0, n) + "…" : s);

export function checkHealth(input: HealthInput): HealthReport {
  const items: HealthItem[] = [];
  const add = (item: Omit<HealthItem, "key">) => {
    const key = `${item.kind}|${item.path ?? ""}|${item.ref ?? ""}|${item.category}|${item.title}`;
    items.push({ ...item, key });
  };

  const placeOfPath = (key: string) => {
    const raw = key.includes("#") ? key.slice(0, key.lastIndexOf("#")) : key;
    return input.places.find((p) => p.id === key || p.path === key || p.path === raw) ?? null;
  };
  const routeOfKey = (key: string) =>
    input.routes.find((r) => r.path === key || r.id === key || r.bookPath === key || r.legacyPath === key) ?? null;
  for (const r of input.routes) {
    if (r.missing > 0) {
      add({
        severity: "error",
        category: "路线",
        title: `路线「${r.name}」有 ${r.missing} 站找不到地点`,
        detail: "检查 `途经:` 里的站名 / 坐标写法，或补建对应地点笔记。",
        path: r.bookPath || r.legacyPath || r.path,
        kind: "route",
        ref: r.path,
      });
    }
  }

  // 非法 `存在:` 段：解析时已丢弃并记录「路径 + 段号 + 原文 + 原因」，这里原样报出来，
  // 不猜用户本来想写什么。
  for (const it of input.existIssues ?? []) {
    add({
      severity: "error",
      category: "存在",
      title: `存在: 第 ${it.index} 段读不出来：${clip(it.segment, 24)}`,
      detail: `${it.reason}。这一段已忽略，其余段照常生效；请到笔记的这一行改。`,
      path: it.path,
      kind: "place",
      ref: it.path,
    });
  }

  // 坐标读不出来 / 越界 / 经纬颠倒：前两种点直接不上图，第三种能读通但多半写反了。
  for (const it of input.placeIssues ?? []) {
    const where = it.index >= 0 ? `地点: 第 ${it.index + 1} 项` : "坐标";
    add({
      severity: it.reason === "swapped" ? "info" : it.reason === "out-of-range" ? "warn" : "error",
      category: "坐标",
      title:
        it.reason === "swapped"
          ? `${where}疑似经纬颠倒：${clip(it.raw, 24)}`
          : `${where}读不出来：${clip(it.raw, 24)}`,
      detail:
        it.reason === "swapped"
          ? "第一个数超过 ±90，已按「经度在前」自动读入；建议把纬度写在前面，免得别的工具读错。"
          : it.reason === "out-of-range"
            ? "数值超过纬度 ±90 / 经度 ±180，这一条不会上图。"
            : "读不出两个数，这一条不会上图；检查逗号两侧是否都是数字。",
      path: it.path,
      kind: "coord",
      ref: it.path,
    });
  }

  // B5 信息提示：写了名字沿革，但所有规则的年份都落在存在区间之外——
  // 这不是错误（笔记合法），只是这条规则永远不会显示，值得让用户知道。
  for (const p of input.places) {
    const rules = p.nameChronicle?.rules ?? [];
    if (!rules.length) continue;
    const spans = p.spans?.length
      ? p.spans
      : p.start == null && p.end == null
        ? []
        : [{ start: p.start, end: p.end }];
    if (!spans.length) continue;
    const usable = rules.some((r) =>
      spans.some((s) => {
        const from = r.start ?? s.start ?? -Infinity;
        const to = r.end ?? s.end ?? Infinity;
        return from <= (s.end ?? Infinity) && to >= (s.start ?? -Infinity);
      })
    );
    if (!usable) {
      add({
        severity: "info",
        category: "沿革",
        title: `「${clip(p.label || p.title)}」的名字沿革落在存在区间外`,
        detail: `存在 ${spans.map((s) => `${s.start ?? "…"}..${s.end ?? "…"}`).join("；")}，沿革 ${p.nameChronicle!.raw}；这段名字永远不会显示。`,
        path: p.path,
        kind: "place",
        ref: p.id,
      });
    }
  }

  // 沿革规则写坏：坏条已跳过，其余照常；这里只报原文与原因，不替用户改。
  for (const it of input.chronicleIssues ?? []) {
    add({
      severity: "warn",
      category: "沿革",
      title: `${it.field} 第 ${it.index} 条有问题：${clip(it.segment, 24)}`,
      detail: `${it.reason}。这一条已跳过，其余规则照常生效。`,
      path: it.path,
      kind: "place",
      ref: it.path,
    });
  }

  for (const scene of input.scenes) {
    if (scene.inactive) {
      add({
        severity: "info",
        category: "素材包",
        title: `未激活素材包里的故事：${scene.name}`,
        detail: "它不在当前图志里；导入或切换图志后才会参与演出。",
        path: scene.path,
        kind: "pack",
        ref: scene.path,
      });
      continue;
    }
    if (!scene.range) {
      add({
        severity: "warn",
        category: "故事",
        title: `故事「${scene.name}」没有 存在: 区间`,
        detail: "演出会退回全库时间域；建议补一行 `存在: 起..止`。",
        path: scene.path,
        kind: "scene",
        ref: scene.path,
      });
    }
    if (scene.timebase == null) {
      add({
        severity: "warn",
        category: "故事",
        title: `故事「${scene.name}」没有 时基`,
        detail: "播放会按默认 1秒=6年 折算；想控制片长请补 `时基: 1秒=N年`。",
        path: scene.path,
        kind: "scene",
        ref: scene.path,
      });
    }

    // 片段覆盖：同一「有效区间」口径的校验（起止颠倒 / 数字非法 / 整段在故事外）
    for (const [key, range] of Object.entries(scene.clipRanges ?? {})) {
      const badNumber =
        (range.start != null && !Number.isFinite(range.start)) || (range.end != null && !Number.isFinite(range.end));
      if (badNumber) {
        add({
          severity: "error",
          category: "片段",
          title: `片段区间不是有效数字：${clip(key, 30)}`,
          path: scene.path,
          kind: "scene",
          ref: scene.path,
        });
      } else if (range.start != null && range.end != null && range.end <= range.start + EPS) {
        add({
          severity: "error",
          category: "片段",
          title: `片段区间起止为零或颠倒：${clip(key, 30)}`,
          detail: `片段 ${range.start} → ${range.end}；它不会在播放里出现。`,
          path: scene.path,
          kind: "scene",
          ref: scene.path,
        });
      } else if (
        scene.range &&
        range.start != null &&
        range.end != null &&
        (range.start > scene.range.end + EPS || range.end < scene.range.start - EPS)
      ) {
        add({
          severity: "warn",
          category: "片段",
          title: `片段覆盖整段在故事区间外：${clip(key, 30)}`,
          detail: `片段 ${range.start}–${range.end}，故事 ${scene.range.start}–${scene.range.end}；播放时看不到它。`,
          path: scene.path,
          kind: "scene",
          ref: scene.path,
        });
      }
      // 多段生命 + 片段覆盖：交集为空时打包不折算（保留原笔记），这里给可定位提示。
      const cut = key.indexOf(":");
      const prefix = cut >= 0 ? key.slice(0, cut) : "";
      const rest = cut >= 0 ? key.slice(cut + 1) : key;
      const mat = prefix === "p" ? placeOfPath(rest) : null;
      const rangesOk =
        !badNumber && !(range.start != null && range.end != null && range.end <= range.start + EPS);
      if (mat && isMultiLife(mat) && rangesOk && range.start != null) {
        const spans = spansOf(mat);
        if (!effectiveSpans(spans, range).length) {
          add({
            severity: "warn",
            category: "片段",
            title: `片段整段落在多段生命的空档里：${clip(key, 30)}`,
            detail: `片段 ${range.start}${range.end != null ? "–" + range.end : ".."}，素材生命期 ${formatSpansDisplay(spans)}；本场这个点不会出现，打包保留原笔记。`,
            path: scene.path,
            kind: "scene",
            ref: scene.path,
          });
        }
      }
    }

    const textIds = new Set<string>();
    for (const t of scene.texts) {
      // 文字也按「有效区间」看：片段的 range 覆盖时，检查的是覆盖后的起止
      const eff = effectiveRangeAt(`t:${t.id}`, { start: t.from, end: t.to }, scene.clipRanges);
      const from = eff.start ?? t.from;
      const to = eff.end ?? t.to;
      if (textIds.has(t.id)) {
        add({
          severity: "error",
          category: "故事",
          title: `故事「${scene.name}」有重复文字 id：${t.id}`,
          detail: "两条文字用同一个 id，轨道会指到其中一条；改掉一个 id。",
          path: scene.path,
          kind: "scene",
          ref: scene.path,
        });
      }
      textIds.add(t.id);
      if (!(to > from + EPS)) {
        add({
          severity: "error",
          category: "文字",
          title: `文字「${clip(t.text)}」起止为零或颠倒`,
          detail: `起 ${from} → 止 ${to}；它不会在播放里出现。`,
          path: scene.path,
          kind: "scene",
          ref: scene.path,
        });
      } else if (scene.range) {
        const outsideEnd = from > scene.range.end + EPS;
        const outsideStart = to < scene.range.start - EPS;
        const partial =
          !outsideEnd && !outsideStart && (from < scene.range.start - EPS || to > scene.range.end + EPS);
        if (outsideStart || outsideEnd) {
          add({
            severity: "warn",
            category: "文字",
            title: `文字「${clip(t.text)}」在故事区间外`,
            detail: `文字 ${from}–${to}，故事 ${scene.range.start}–${scene.range.end}；播放时看不到它。`,
            path: scene.path,
            kind: "scene",
            ref: scene.path,
          });
        } else if (partial) {
          add({
            severity: "warn",
            category: "文字",
            title: `文字「${clip(t.text)}」有一部分在故事区间外`,
            detail: `文字 ${from}–${to}，故事 ${scene.range.start}–${scene.range.end}。`,
            path: scene.path,
            kind: "scene",
            ref: scene.path,
          });
        }
      }
    }

    const camIds = new Set<string>();
    for (const c of scene.cameras) {
      if (camIds.has(c.id)) {
        add({
          severity: "error",
          category: "故事",
          title: `故事「${scene.name}」有重复运镜 id：${c.id}`,
          path: scene.path,
          kind: "scene",
          ref: scene.path,
        });
      }
      camIds.add(c.id);
      if (!(c.to > c.from + EPS)) {
        add({
          severity: "error",
          category: "运镜",
          title: `运镜「${c.name || c.id}」起止为零或颠倒`,
          detail: `起 ${c.from} → 止 ${c.to}。`,
          path: scene.path,
          kind: "scene",
          ref: scene.path,
        });
      }
    }

    const badKeys = new Map<string, number>();
    let blankKeys = 0;
    let keyCount = 0;
    for (const lane of scene.lanes) {
      for (const raw of lane) {
        const key = String(raw ?? "").trim();
        keyCount++;
        if (!key) { blankKeys++; continue; }
        const cut = key.indexOf(":");
        const prefix = cut >= 0 ? key.slice(0, cut) : "";
        const rest = cut >= 0 ? key.slice(cut + 1) : key;
        let ok = false;
        if (!rest) ok = false;
        else if (prefix === "t") ok = textIds.has(rest);
        else if (prefix === "c") ok = camIds.has(rest);
        else if (prefix === "p") ok = !!placeOfPath(rest);
        else if (prefix === "r") ok = !!routeOfKey(rest);
        if (!ok) badKeys.set(key, (badKeys.get(key) ?? 0) + 1);
      }
    }
    if (blankKeys > 0) {
      add({
        severity: "warn",
        category: "轨道",
        title: `故事「${scene.name}」的 轨道: 里有 ${blankKeys} 个空引用`,
        detail: "空字符串不指向任何素材，保存时会被清掉；可以忽略。",
        path: scene.path,
        kind: "scene",
        ref: scene.path,
      });
    }
    for (const [key, n] of badKeys) {
      add({
        severity: "error",
        category: "轨道",
        title: `轨道引用了不存在的素材：${clip(key, 34)}`,
        detail: `在「${scene.name}」里出现 ${n} 次；素材可能已删除，或 id/路径写错。`,
        path: scene.path,
        kind: "scene",
        ref: scene.path,
      });
    }
    if (!scene.texts.length && !scene.cameras.length && keyCount === 0) {
      add({
        severity: "info",
        category: "故事",
        title: `空白演出：${scene.name}`,
        detail: "没有文字、运镜或轨道；新建的空白模板会这样，补素材后即可播放。",
        path: scene.path,
        kind: "scene",
        ref: scene.path,
      });
    }
  }

  for (const l of input.layers) {
    const missing = (l.members ?? []).filter((m) => m && !input.memberExists(m));
    if (missing.length) {
      add({
        severity: "warn",
        category: "图层",
        title: `图层「${l.name}」有 ${missing.length} 个成员路径不存在`,
        detail: missing.slice(0, 3).join(" · ") + (missing.length > 3 ? ` · +${missing.length - 3}` : ""),
        kind: "layer",
        ref: l.name,
        fix: { kind: "remove-stale-members", layerId: l.id ?? l.name },
      });
    }
  }

  const byCoord = new Map<string, Place[]>();
  for (const p of input.places) {
    if (!Number.isFinite(p.gLat) || !Number.isFinite(p.gLng)) continue;
    const key = `${p.gLat.toFixed(4)},${p.gLng.toFixed(4)}`;
    const arr = byCoord.get(key) ?? [];
    arr.push(p);
    byCoord.set(key, arr);
  }
  const coordGroups = Array.from(byCoord.values()).filter((arr) => arr.length > 1);
  coordGroups.slice(0, 24).forEach((arr) => {
    const names = arr.slice(0, 4).map((p) => p.label || p.title).join("、");
    add({
      severity: "info",
      category: "坐标",
      title: `${arr.length} 个地点共用同一坐标`,
      detail: `${names}${arr.length > 4 ? ` 等 ${arr.length} 个` : ""}；点聚合簇时可逐个选。`,
      path: arr[0].path,
      kind: "coord",
      ref: arr[0].id,
    });
  });
  if (coordGroups.length > 24) {
    add({
      severity: "info",
      category: "坐标",
      title: `还有 ${coordGroups.length - 24} 组重复坐标未列出`,
      detail: "列表只展示前 24 组；同坐标不一定是错误。",
      kind: "coord",
    });
  }

  // 重名：路线 `途经:` 按名字解析，重名时「先到先得」——只报出来，不替用户改名。
  const byName = new Map<string, Place[]>();
  for (const p of input.places) {
    const name = (p.label || p.title || "").trim();
    if (!name) continue;
    const arr = byName.get(name) ?? [];
    arr.push(p);
    byName.set(name, arr);
  }
  const nameGroups = Array.from(byName.values()).filter((arr) => arr.length > 1);
  nameGroups.slice(0, 24).forEach((arr) => {
    add({
      severity: "warn",
      category: "重名",
      title: `${arr.length} 个地点同名「${clip(arr[0].label || arr[0].title, 24)}」`,
      detail: "路线 `途经:` 和作用名解析会绑定到索引里最早的一个；改名或在 `途经:` 里写坐标可消除歧义。",
      path: arr[0].path,
      kind: "place",
      ref: arr[0].id,
    });
  });
  if (nameGroups.length > 24) {
    add({
      severity: "warn",
      category: "重名",
      title: `还有 ${nameGroups.length - 24} 组重名未列出`,
      detail: "列表只展示前 24 组。",
      kind: "place",
    });
  }

  const rank: Record<HealthSeverity, number> = { error: 0, warn: 1, info: 2 };
  items.sort((a, b) => rank[a.severity] - rank[b.severity] || a.category.localeCompare(b.category, "zh") || a.title.localeCompare(b.title, "zh"));
  const errors = items.filter((x) => x.severity === "error").length;
  const warns = items.filter((x) => x.severity === "warn").length;
  const infos = items.filter((x) => x.severity === "info").length;
  return { items, errors, warns, infos };
}
