/** 「这篇笔记被谁引用」反向表：路线途经 / 交战、演出 p: 素材。
 *
 *  只读推导，不落盘、不修复。每次只在属性面板选中一个点时取用；
 *  路线侧按 PlaceIndex 对象缓存，演出侧按 ShowV1 对象缓存（WeakMap），
 *  索引/演出重建后旧缓存自然失效，不做常驻轮询。
 */
import type { PlaceIndex } from "./placeIndex";
import type FangyuPlugin from "../main";
import type { ShowV1 } from "../core/schema/types";

export interface RouteRef {
  path: string;
  name: string;
}

export interface ShowRef {
  storyPath: string;
  name: string;
}

export interface NoteRefs {
  routes: RouteRef[];
  shows: ShowRef[];
}

const norm = (p: string) => p.replace(/\\/g, "/").replace(/^\.\//, "");

interface RouteSide {
  byPath: Map<string, RouteRef[]>;
}

const routeCache = new WeakMap<PlaceIndex, RouteSide>();
const showCache = new WeakMap<ShowV1, Set<string>>();

/** 路线侧：途经站按解析出的 placeId 落到笔记路径；交战按「唯一同名地点」落到路径。 */
function routeSide(index: PlaceIndex): RouteSide {
  const hit = routeCache.get(index);
  if (hit) return hit;

  const idToPath = new Map<string, string>();
  const nameToPaths = new Map<string, Set<string>>();
  for (const p of index.places) {
    const path = norm(p.path);
    idToPath.set(p.id, path);
    for (const n of [p.label, p.title, p.path.split("/").pop()?.replace(/\.md$/i, "")]) {
      if (!n) continue;
      let set = nameToPaths.get(n);
      if (!set) nameToPaths.set(n, (set = new Set()));
      set.add(path);
    }
  }

  const byPath = new Map<string, RouteRef[]>();
  const add = (path: string, r: RouteRef) => {
    let list = byPath.get(path);
    if (!list) byPath.set(path, (list = []));
    if (!list.some((x) => x.path === r.path)) list.push(r);
  };

  for (const r of index.routes) {
    const ref: RouteRef = { path: r.path, name: r.name || r.title || r.path };
    for (const st of r.stops) {
      const path = st.placeId ? idToPath.get(st.placeId) : undefined;
      if (path) add(path, ref);
    }
    for (const e of r.engagements ?? []) {
      for (const side of e.sides) {
        for (const pt of side.path) {
          const set = nameToPaths.get(pt.name);
          // 同名跨多篇时宁可不认，避免把引用记到错的笔记
          if (set && set.size === 1) {
            const path = [...set][0];
            if (path) add(path, ref);
          }
        }
      }
    }
  }

  const out = { byPath };
  routeCache.set(index, out);
  return out;
}

/** 演出侧：扫所有轨道的 `p:` 素材 key，以及 clip.id 里带的 `p:` 路径段。 */
function showSide(show: ShowV1): Set<string> {
  const hit = showCache.get(show);
  if (hit) return hit;

  const paths = new Set<string>();
  for (const lane of show.lanes) {
    for (const clip of lane.clips) {
      if (clip.key.startsWith("p:")) {
        const rest = clip.key.slice(2).replace(/(#\d+)+$/, "");
        if (rest) paths.add(norm(rest));
      }
      const id = clip.id || "";
      const at = id.indexOf("p:");
      if (at >= 0) {
        const rest = id.slice(at + 2).replace(/(#\d+)+$/, "");
        if (rest) paths.add(norm(rest));
      }
    }
  }

  showCache.set(show, paths);
  return paths;
}

/** 某篇笔记被哪些路线、演出引用（只读；路径为空时返回空表）。 */
export function noteRefsOf(plugin: FangyuPlugin, path: string): NoteRefs {
  if (!path) return { routes: [], shows: [] };
  const key = norm(path);
  const routes = routeSide(plugin.index).byPath.get(key) ?? [];

  const shows: ShowRef[] = [];
  for (const s of plugin.allShows()) {
    if (!showSide(s).has(key)) continue;
    shows.push({ storyPath: s.storyPath, name: s.name || s.storyPath });
  }
  return { routes, shows };
}
