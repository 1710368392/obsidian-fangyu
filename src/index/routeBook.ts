/** 路线册：一个场景一篇 Markdown，frontmatter 的 `路线:` 是路线对象列表。
 *
 *  这里只做 YAML 文档级读写；路线对象字段的解释在 placeIndex，写入 UI 在
 *  PropertiesPanel。所有入口都保留正文——用户可以在路线册正文里写图例/说明。
 */

import { parseYaml, stringifyYaml } from "obsidian";

const ROUTE_BOOK_TYPE = "路线册";

export interface RouteBookDoc {
  data: Record<string, any>;
  routes: Record<string, any>[];
  body: string;
  eol: "\n" | "\r\n";
}

const FRONTMATTER_RE = /^---(\r?\n)([\s\S]*?)\r?\n---(?:\r?\n)?/;

export function isRouteBookFrontmatter(fm: Record<string, any> | undefined | null): boolean {
  if (!fm) return false;
  const type = String(fm["类型"] ?? fm["type"] ?? "").trim();
  return type === ROUTE_BOOK_TYPE || type.toLowerCase() === "routebook";
}

export function readRouteBook(content: string): RouteBookDoc | null {
  const m = FRONTMATTER_RE.exec(content);
  if (!m) return null;
  let data: Record<string, any>;
  try {
    data = parseYaml(m[2]) ?? {};
  } catch {
    return null;
  }
  if (!data || typeof data !== "object" || !Array.isArray(data["路线"])) return null;
  const routes = data["路线"].filter((x: any) => x && typeof x === "object" && !Array.isArray(x));
  return {
    data,
    routes,
    body: content.slice(m[0].length),
    eol: m[1] === "\r\n" ? "\r\n" : "\n",
  };
}

export function writeRouteBook(doc: RouteBookDoc): string {
  doc.data["路线"] = doc.routes;
  let yaml: string;
  try {
    yaml = stringifyYaml(doc.data).replace(/\n+$/, "");
  } catch {
    return "";
  }
  const body = doc.body ?? "";
  return `---${doc.eol}${yaml.replace(/\n/g, doc.eol)}${doc.eol}---${doc.eol}${body}`;
}

export function emptyRouteBook(): string {
  return `---\n类型: ${ROUTE_BOOK_TYPE}\n路线: []\n---\n\n# 路线册\n\n> 路线数据由方舆管理；这一段正文可以写图例或说明。\n`;
}

export function newRouteId(): string {
  return "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function routeItemName(item: Record<string, any>): string {
  return String(item?.["名称"] ?? item?.["路线"] ?? item?.name ?? "").trim();
}

export function routeItemId(item: Record<string, any>): string {
  return String(item?.["id"] ?? item?.["ID"] ?? item?.["标识"] ?? "").trim();
}

/** 在册内找路线：id 优先，其次名称（手写册可能还没写 id）。 */
export function findRouteItem(
  doc: RouteBookDoc,
  id: string,
  name?: string
): { item: Record<string, any>; index: number } | null {
  let index = doc.routes.findIndex((it) => routeItemId(it) === id);
  if (index < 0 && name) index = doc.routes.findIndex((it) => routeItemName(it) === name);
  if (index < 0) return null;
  return { item: doc.routes[index], index };
}

/** 改册内一条路线；返回新全文。fn 可返回 false 取消写入。 */
export function updateRouteBookItem(
  content: string,
  id: string,
  fn: (item: Record<string, any>) => void | boolean,
  name?: string
): string | null {
  const doc = readRouteBook(content);
  if (!doc) return null;
  const hit = findRouteItem(doc, id, name);
  if (!hit) return null;
  const result = fn(hit.item);
  if (result === false) return null;
  if (!routeItemId(hit.item)) hit.item["id"] = id;
  const out = writeRouteBook(doc);
  return out || null;
}

/** 追加一条路线；返回新全文。 */
export function appendRouteBookItem(content: string, item: Record<string, any>): string | null {
  const doc = readRouteBook(content);
  if (!doc) return null;
  if (!routeItemId(item)) item["id"] = newRouteId();
  doc.routes.push(item);
  const out = writeRouteBook(doc);
  return out || null;
}

export function removeRouteBookItem(content: string, id: string, name?: string): string | null {
  const doc = readRouteBook(content);
  if (!doc) return null;
  const hit = findRouteItem(doc, id, name);
  if (!hit) return null;
  doc.routes.splice(hit.index, 1);
  const out = writeRouteBook(doc);
  return out || null;
}

/** 路线册里的路线对象 → 方舆解析用的原始路线。字段名保持中文，便于手写。 */
export function routeBookItemToRaw(
  item: Record<string, any>,
  id: string,
  bookPath: string,
  bookTitle: string,
  index: number
): Record<string, any> | null {
  const name = routeItemName(item);
  const stops = item["停靠"] ?? item["途经"] ?? item["stops"] ?? item["路线点"] ?? item["站点"];
  if (!name || !Array.isArray(stops)) return null;
  const pick = (keys: string[]) => {
    for (const k of keys) {
      const v = item[k];
      if (v !== undefined && v !== null && v !== "") return v;
    }
    return undefined;
  };
  const raw: Record<string, any> = {
    path: `${bookPath}#${id}`,
    id,
    bookPath,
    title: `${bookTitle} · ${name}`,
    name,
    nameIndex: index,
    stops,
    world: pick(["世界", "world"]),
    style: pick(["风格", "style"]),
    brushId: pick(["笔刷", "brush"]),
    curve: pick(["曲度", "curve"]),
    dash: pick(["线型", "dash"]),
    dashPattern: pick(["线型图案", "dashPattern"]),
    arrow: pick(["箭头", "arrow"]),
    arrowShape: pick(["箭头形状", "arrowShape"]),
    arrowSpacing: pick(["箭头间距", "arrowSpacing"]),
    flow: pick(["流动", "flow"]),
    flowMode: pick(["流动方式", "flowMode"]),
    texture: pick(["纹理", "texture"]),
    taper: pick(["锥度", "taper"]),
    opacity: pick(["透明度", "opacity"]),
    casing: pick(["衬底", "casing"]),
    glow: pick(["发光", "glow"]),
    label: pick(["标签", "label"]),
    stopMarks: pick(["站点标记", "stopMarks"]),
    width: pick(["线宽", "width"]),
    color: pick(["路线颜色", "颜色", "color"]),
    layer: pick(["挂靠", "分组", "group", "图层", "layer"]),
    segStyles: pick(["线段样式", "segStyles"]),
    exist: pick(["存在", "存续", "existed", "period", "年代"]),
    start: pick(["存在开始", "start"]),
    end: pick(["存在结束", "end"]),
    engagements: pick(["交战", "engagement"]),
  };
  return raw;
}
