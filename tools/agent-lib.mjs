/** Agent 索引的查询核心：CLI 与测试共用，零依赖、只读、离线。
 *
 *  这里只做过滤与投影，不修改传入的索引对象；所有输入先过 normalizeAgentIndex。
 */

export const AGENT_INDEX_VERSION = 1;

const norm = (s) => String(s ?? "").trim().toLowerCase();

function assertString(value, where) {
  if (typeof value !== "string") throw new Error(`${where} 必须是字符串`);
}

/** 校验索引形状；不认识的版本直接拒绝，避免把旧结构当新结构读。 */
export function normalizeAgentIndex(doc) {
  if (!doc || doc.version !== AGENT_INDEX_VERSION) {
    throw new Error(`不支持的 Agent 索引版本：${doc && doc.version != null ? doc.version : "无"}`);
  }
  for (const key of ["places", "routes", "stories"]) {
    if (!Array.isArray(doc[key])) throw new Error(`Agent 索引缺少 ${key} 数组`);
  }
  for (const p of doc.places) {
    if (!p || typeof p !== "object") throw new Error("places 里有非对象项");
    assertString(p.id, "places[].id");
    assertString(p.name, "places[].name");
    assertString(p.note, "places[].note");
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) throw new Error(`标点「${p.name}」坐标不是有限数`);
    if (!Array.isArray(p.spans)) throw new Error(`标点「${p.name}」缺少 spans 数组`);
  }
  for (const r of doc.routes) {
    if (!r || typeof r !== "object") throw new Error("routes 里有非对象项");
    assertString(r.id, "routes[].id");
    assertString(r.name, "routes[].name");
    assertString(r.note, "routes[].note");
    if (!Array.isArray(r.stops)) throw new Error(`路线「${r.name}」缺少 stops 数组`);
  }
  for (const s of doc.stories) {
    if (!s || typeof s !== "object") throw new Error("stories 里有非对象项");
    assertString(s.name, "stories[].name");
    assertString(s.note, "stories[].note");
    if (!Array.isArray(s.texts) || !Array.isArray(s.cameras)) throw new Error(`故事「${s.name}」缺少 texts/cameras 数组`);
  }
  return doc;
}

/** 年份是否落在 [from, to]；null 端表示不限。 */
export function openAlive(from, to, year) {
  return (from == null || year >= from) && (to == null || year <= to);
}

/** 标点多段生命：任一段命中即在场。 */
export function placeAlive(place, year) {
  const spans = place.spans && place.spans.length ? place.spans : [[place.from, place.to]];
  for (const span of spans) {
    if (openAlive(span[0], span[1], year)) return true;
  }
  return false;
}

export function routeAlive(route, year) {
  return openAlive(route.from, route.to, year);
}

/** 故事本身覆盖这一年，或任一文字卡覆盖这一年。
 *  没有 `存在:` 的故事不当作「一直存在」——只有文字卡能证明它在场。 */
export function storyAlive(story, year) {
  if (story.from == null && story.to == null) {
    return (story.texts ?? []).some((t) => openAlive(t.from, t.to, year));
  }
  if (openAlive(story.from, story.to, year)) return true;
  return (story.texts ?? []).some((t) => openAlive(t.from, t.to, year));
}

function placeNameHit(place, needle) {
  return (
    norm(place.name) === needle ||
    norm(place.id) === needle ||
    norm(place.note) === needle ||
    norm(place.name).includes(needle) ||
    norm(place.note).includes(needle)
  );
}

function placeSearchHit(place, keyword) {
  if (!keyword) return true;
  return [place.id, place.name, place.note, place.layer, place.hierarchy, ...(place.tags ?? [])]
    .filter(Boolean)
    .some((v) => norm(v).includes(keyword));
}

function routeSearchHit(route, keyword) {
  if (!keyword) return true;
  return [route.id, route.name, route.note, route.layer, route.style, ...(route.stops ?? []).map((s) => s.name)]
    .filter(Boolean)
    .some((v) => norm(v).includes(keyword));
}

function storySearchHit(story, keyword) {
  if (!keyword) return true;
  return [story.name, story.note, ...(story.texts ?? []).map((t) => t.text)]
    .filter(Boolean)
    .some((v) => norm(v).includes(keyword));
}

/**
 * 组合查询：
 *   year   只看这一年还在的点 / 路线 / 故事
 *   place  按标点名 / 笔记路径 / id 匹配；路线看是否经过匹配到的点，故事看文字是否提到
 *   layer  只看该图层下的点 / 路线（故事不做图层过滤）
 *   search 在名称、路径、文字里做包含匹配
 *   limit  每个列表最多返回多少条；0 = 不限
 */
export function queryAgentIndex(index, input = {}) {
  const query = {
    year: Number.isFinite(input.year) ? input.year : null,
    place: norm(input.place),
    layer: norm(input.layer),
    search: norm(input.search),
    limit: Number.isFinite(input.limit) ? Math.max(0, Math.floor(input.limit)) : 30,
  };

  const matchedPlaces = query.place ? index.places.filter((p) => placeNameHit(p, query.place)) : [];
  const matchedIds = new Set(matchedPlaces.map((p) => p.id));
  const matchedNames = new Set(matchedPlaces.map((p) => norm(p.name)));

  const places = index.places.filter((p) => {
    if (query.place && !placeNameHit(p, query.place)) return false;
    if (query.year != null && !placeAlive(p, query.year)) return false;
    if (query.layer && norm(p.layer) !== query.layer) return false;
    return placeSearchHit(p, query.search);
  });

  const routes = index.routes.filter((r) => {
    if (query.place) {
      const routeHit =
        norm(r.name).includes(query.place) ||
        norm(r.note).includes(query.place) ||
        (r.stops ?? []).some((s) => matchedIds.has(s.place) || matchedNames.has(norm(s.name)));
      if (!routeHit) return false;
    }
    if (query.year != null && !routeAlive(r, query.year)) return false;
    if (query.layer && norm(r.layer) !== query.layer) return false;
    return routeSearchHit(r, query.search);
  });

  const stories = index.stories.filter((s) => {
    if (query.place) {
      const storyHit =
        norm(s.name).includes(query.place) ||
        norm(s.note).includes(query.place) ||
        [...matchedNames].some((name) => (s.texts ?? []).some((t) => norm(t.text).includes(name)));
      if (!storyHit) return false;
    }
    if (query.year != null && !storyAlive(s, query.year)) return false;
    if (query.layer) {
      const layerHit =
        (s.layers ?? []).some((l) => norm(l) === query.layer) ||
        (s.texts ?? []).some((t) => (t.layers ?? []).some((l) => norm(l) === query.layer));
      if (!layerHit) return false;
    }
    return storySearchHit(s, query.search);
  });

  const totals = { places: places.length, routes: routes.length, stories: stories.length, total: places.length + routes.length + stories.length };
  const take = (arr) => (query.limit > 0 ? arr.slice(0, query.limit) : arr);
  return {
    query,
    totals,
    places: take(places),
    routes: take(routes),
    stories: take(stories),
  };
}
