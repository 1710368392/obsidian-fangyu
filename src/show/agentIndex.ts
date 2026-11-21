/** Agent 索引：把当前图志压成一份只读 JSON，供外部 Agent / 零依赖 CLI 查询。
 *
 *  边界：只含库内相对路径（不含库根、盘符、用户名）；不写笔记、不联网、不改数据。
 *  形状一旦发布就按 `version` 演进，新增字段只能追加，不能改既有字段含义。
 */

export interface AgentSpanSource {
  start: number | null;
  end: number | null;
  fuzzyStart?: boolean;
  fuzzyEnd?: boolean;
}

export interface AgentPlaceSource {
  id: string;
  path: string;
  label: string;
  name?: string;
  layer: string;
  hierarchy?: string;
  lat: number;
  lng: number;
  start: number | null;
  end: number | null;
  spans?: AgentSpanSource[];
  fuzzyStart?: boolean;
  fuzzyEnd?: boolean;
  tags?: string[];
  world?: string;
  px?: number;
  py?: number;
}

export interface AgentRouteStopSource {
  name: string;
  lat: number;
  lng: number;
  year?: number | null;
  placeId?: string;
}

export interface AgentEngagementSideSource {
  name: string;
  start: number;
  end: number;
  outcome?: string;
  kind?: string;
}

export interface AgentEngagementSource {
  clash: number;
  sides: AgentEngagementSideSource[];
}

export interface AgentRouteSource {
  id: string;
  name: string;
  path: string;
  bookPath?: string;
  legacyPath?: string;
  layer?: string;
  style: string;
  start: number | null;
  end: number | null;
  stops: AgentRouteStopSource[];
  engagements?: AgentEngagementSource[];
}

export interface AgentTextSource {
  id: string;
  text: string;
  from: number;
  to: number;
  layers?: string[];
  focus?: string;
}

export interface AgentCameraSource {
  id: string;
  name?: string;
  from: number;
  to: number;
}

export interface AgentStorySource {
  path: string;
  name: string;
  range?: { start: number; end: number } | null;
  timebase?: number | null;
  inactive?: boolean;
  /** 故事默认上场层（`调度.层`） */
  layers?: string[];
  texts?: AgentTextSource[];
  cameras?: AgentCameraSource[];
}

export interface AgentLayer {
  name: string;
  places: number;
  routes: number;
}

export interface AgentPlace {
  id: string;
  name: string;
  note: string;
  layer: string;
  hierarchy?: string;
  lat: number;
  lng: number;
  from: number | null;
  to: number | null;
  /** 每段 [起, 止]；开区间端点为 null */
  spans: Array<[number | null, number | null]>;
  fuzzyStart?: boolean;
  fuzzyEnd?: boolean;
  tags?: string[];
  world?: string;
  x?: number;
  y?: number;
}

export interface AgentRoute {
  id: string;
  name: string;
  note: string;
  layer?: string;
  style: string;
  from: number | null;
  to: number | null;
  stops: Array<{ name: string; lat: number; lng: number; year?: number; place?: string }>;
  engagements?: Array<{
    clash: number;
    sides: Array<{ name: string; from: number; to: number; outcome?: string; kind?: string }>;
  }>;
}

export interface AgentStory {
  name: string;
  note: string;
  from: number | null;
  to: number | null;
  timebase: number | null;
  inactive?: boolean;
  layers?: string[];
  texts: Array<{ id: string; text: string; from: number; to: number; layers?: string[]; focus?: string }>;
  cameras: Array<{ id: string; name?: string; from: number; to: number }>;
}

export interface AgentIndex {
  version: 1;
  generatedAt: string;
  pluginVersion: string;
  /** 当前激活的故事；没有就是 null */
  activeStory: { name: string; note: string } | null;
  counts: { places: number; routes: number; stories: number; layers: number };
  layers: AgentLayer[];
  places: AgentPlace[];
  routes: AgentRoute[];
  stories: AgentStory[];
}

export interface AgentIndexInput {
  places: AgentPlaceSource[];
  routes: AgentRouteSource[];
  stories: AgentStorySource[];
  /** 设置页里的图层顺序；索引里出现但设置里没有的层自动追加 */
  layers?: string[];
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function placeSpans(src: AgentPlaceSource): AgentSpanSource[] {
  if (src.spans?.length) return src.spans;
  return [{ start: src.start, end: src.end, fuzzyStart: src.fuzzyStart, fuzzyEnd: src.fuzzyEnd }];
}

function layerTable(input: AgentIndexInput): AgentLayer[] {
  const placeCount = new Map<string, number>();
  const routeCount = new Map<string, number>();
  for (const p of input.places) placeCount.set(p.layer, (placeCount.get(p.layer) ?? 0) + 1);
  for (const r of input.routes) {
    if (!r.layer) continue;
    routeCount.set(r.layer, (routeCount.get(r.layer) ?? 0) + 1);
  }
  const names: string[] = [];
  const seen = new Set<string>();
  for (const name of [...(input.layers ?? []), ...input.places.map((p) => p.layer), ...input.routes.map((r) => r.layer ?? "")]) {
    if (!name || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  return names.map((name) => ({
    name,
    places: placeCount.get(name) ?? 0,
    routes: routeCount.get(name) ?? 0,
  }));
}

export function buildAgentIndex(
  input: AgentIndexInput,
  meta: { pluginVersion: string; generatedAt?: string; activeStory?: { name: string; note: string } | null }
): AgentIndex {
  const places: AgentPlace[] = input.places
    .slice()
    .sort((a, b) => byText(a.id, b.id))
    .map((src) => {
      const spans = placeSpans(src);
      const out: AgentPlace = {
        id: src.id,
        name: src.label,
        note: src.path,
        layer: src.layer,
        lat: src.lat,
        lng: src.lng,
        from: src.start,
        to: src.end,
        spans: spans.map((s) => [s.start, s.end]),
      };
      if (src.hierarchy) out.hierarchy = src.hierarchy;
      if (src.fuzzyStart || spans.some((s) => s.fuzzyStart)) out.fuzzyStart = true;
      if (src.fuzzyEnd || spans.some((s) => s.fuzzyEnd)) out.fuzzyEnd = true;
      if (src.tags?.length) out.tags = src.tags.slice();
      if (src.world) {
        out.world = src.world;
        if (typeof src.px === "number" && Number.isFinite(src.px)) out.x = src.px;
        if (typeof src.py === "number" && Number.isFinite(src.py)) out.y = src.py;
      }
      return out;
    });

  const routes: AgentRoute[] = input.routes
    .slice()
    .sort((a, b) => byText(a.id, b.id))
    .map((src) => {
      const out: AgentRoute = {
        id: src.id,
        name: src.name,
        note: src.bookPath || src.legacyPath || src.path,
        style: src.style,
        from: src.start,
        to: src.end,
        stops: src.stops.map((st) => {
          const stop: AgentRoute["stops"][number] = { name: st.name, lat: st.lat, lng: st.lng };
          if (typeof st.year === "number" && Number.isFinite(st.year)) stop.year = st.year;
          if (st.placeId) stop.place = st.placeId;
          return stop;
        }),
      };
      if (src.layer) out.layer = src.layer;
      if (src.engagements?.length) {
        out.engagements = src.engagements.map((e) => ({
          clash: e.clash,
          sides: e.sides.map((s) => {
            const side: { name: string; from: number; to: number; outcome?: string; kind?: string } = {
              name: s.name,
              from: s.start,
              to: s.end,
            };
            if (s.outcome) side.outcome = s.outcome;
            if (s.kind) side.kind = s.kind;
            return side;
          }),
        }));
      }
      return out;
    });

  const stories: AgentStory[] = input.stories
    .slice()
    .sort((a, b) => byText(a.path, b.path))
    .map((src) => {
      const out: AgentStory = {
        name: src.name,
        note: src.path,
        from: src.range?.start ?? null,
        to: src.range?.end ?? null,
        timebase: src.timebase ?? null,
        texts: (src.texts ?? []).map((t) => {
          const text: AgentStory["texts"][number] = { id: t.id, text: t.text, from: t.from, to: t.to };
          if (t.layers?.length) text.layers = t.layers.slice();
          if (t.focus) text.focus = t.focus;
          return text;
        }),
        cameras: (src.cameras ?? []).map((c) => {
          const cam: AgentStory["cameras"][number] = { id: c.id, from: c.from, to: c.to };
          if (c.name) cam.name = c.name;
          return cam;
        }),
      };
      if (src.inactive) out.inactive = true;
      if (src.layers?.length) out.layers = src.layers.slice();
      return out;
    });

  const layers = layerTable(input);
  return {
    version: 1,
    generatedAt: meta.generatedAt ?? new Date().toISOString(),
    pluginVersion: meta.pluginVersion,
    activeStory: meta.activeStory ?? null,
    counts: {
      places: places.length,
      routes: routes.length,
      stories: stories.length,
      layers: layers.length,
    },
    layers,
    places,
    routes,
    stories,
  };
}
