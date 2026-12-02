/** 骨架的笔记层镜像：把工作台数据写进 `方舆/骨架/<atlasId>.md`，也能读回来。
 *
 *  为什么不是直接写进路线册：骨架连接的是**标点**，不是路线册里的某条路线；硬塞进路线册
 *  会造出一个既不属于路线、也不属于标点的孤儿字段。图志级骨架表既满足「跟着库走」，
 *  又不污染路线数据。设置里的 routeStudios 仍是工作副本，笔记是备份与迁移载体。
 */

import { dump as yamlDump, load as yamlLoad } from "js-yaml";
import {
  normalizeRouteStudio, type RouteSkeleton, type RouteStudioData,
} from "./routeStudioModel";

export const SKELETON_NOTE_DIR = "方舆/骨架";
export const SKELETON_NOTE_TYPE = "骨架表";

export function skeletonNotePath(atlasId: string): string {
  const safe = (atlasId || "atlas").replace(/[^a-zA-Z0-9_-]/g, "_");
  return `${SKELETON_NOTE_DIR}/${safe}.md`;
}

const round5 = (n: number) => Math.round(n * 1e5) / 1e5;

/** 写盘文本：frontmatter 里只放骨架（皮肤/动画按骨架 id 跟随）。 */
export function skeletonNoteText(atlasId: string, studio: RouteStudioData): string {
  const doc = {
    类型: SKELETON_NOTE_TYPE,
    图志: atlasId,
    骨架: studio.skeletons.map((s) => ({
      id: s.id,
      名称: s.name,
      预设: s.presetId,
      起点: s.fromId,
      终点: s.toId,
      途经: s.viaIds,
      采样: s.points.map((p) => [round5(p.lng), round5(p.lat)]),
      创建: s.createdAt,
      皮肤: (studio.skins[s.id] ?? []).map((l) => ({
        id: l.id, 名称: l.name, 颜色: l.color, 线宽: l.width,
        透明度: l.opacity, 线型: l.dash, 开: l.on,
      })),
      动画: (studio.anims[s.id] ?? []).map((a) => ({
        id: a.id, 模式: a.mode, 起: a.from, 止: a.to,
      })),
    })),
  };
  return `---\n${yamlDump(doc, { lineWidth: 200, noRefs: true })}---\n\n# 骨架 · ${atlasId}\n\n由方舆导出，可直接改；改完用命令「从笔记恢复骨架」读回。\n`;
}

export interface ParsedSkeletonNote {
  atlasId: string;
  studio: RouteStudioData;
}

/** 读回：类型不对、没有骨架表就返回 null；坏项交给 normalize 丢掉。 */
export function parseSkeletonNote(text: string): ParsedSkeletonNote | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return null;
  let fm: Record<string, unknown>;
  try {
    const raw = yamlLoad(m[1]);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    fm = raw as Record<string, unknown>;
  } catch {
    return null;
  }
  if (String(fm["类型"] ?? "") !== SKELETON_NOTE_TYPE) return null;
  const atlasId = String(fm["图志"] ?? "");
  if (!atlasId) return null;
  const list = Array.isArray(fm["骨架"]) ? fm["骨架"] : [];
  const skeletons: RouteSkeleton[] = [];
  const skins: RouteStudioData["skins"] = {};
  const anims: RouteStudioData["anims"] = {};
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  for (const item of list) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const o = item as Record<string, unknown>;
    const id = str(o["id"]);
    if (!id) continue;
    const points: RouteSkeleton["points"] = [];
    for (const p of Array.isArray(o["采样"]) ? o["采样"] : []) {
      if (!Array.isArray(p) || p.length < 2) continue;
      const lng = Number(p[0]);
      const lat = Number(p[1]);
      if (Number.isFinite(lng) && Number.isFinite(lat)) points.push({ lng, lat });
    }
    if (points.length < 2) continue;
    skeletons.push({
      id,
      name: str(o["名称"]) || "未命名骨架",
      presetId: str(o["预设"]) || "smooth",
      fromId: str(o["起点"]),
      toId: str(o["终点"]),
      viaIds: (Array.isArray(o["途经"]) ? o["途经"] : []).filter((v): v is string => typeof v === "string" && !!v),
      points,
      createdAt: num(o["创建"], 0),
    });
    const skinList = Array.isArray(o["皮肤"]) ? o["皮肤"] : [];
    if (skinList.length) {
      skins[id] = skinList.map((l, i) => {
        const x = (l ?? {}) as Record<string, unknown>;
        const dash = str(x["线型"]);
        return {
          id: str(x["id"]) || `skin_${i}`,
          name: str(x["名称"]) || `层 ${i + 1}`,
          color: /^#[0-9a-f]{6}$/i.test(str(x["颜色"])) ? str(x["颜色"]) : "#1b3fa0",
          width: num(x["线宽"], 2.4),
          opacity: num(x["透明度"], 1),
          dash: dash === "dashed" || dash === "dotted" ? dash : "solid",
          on: x["开"] !== false,
        };
      });
    }
    const animList = Array.isArray(o["动画"]) ? o["动画"] : [];
    if (animList.length) {
      anims[id] = animList.map((a, i) => {
        const x = (a ?? {}) as Record<string, unknown>;
        const from = num(x["起"], 0);
        const to = num(x["止"], from + 1);
        return {
          id: str(x["id"]) || `anim_${i}`,
          mode: x["模式"] === "grow" ? "grow" : "travel",
          from: Math.min(from, to),
          to: Math.max(from, to),
        };
      });
    }
  }
  return { atlasId, studio: normalizeRouteStudio({ skeletons, skins, anims }) };
}

export interface SkeletonMergeResult {
  studio: RouteStudioData;
  added: number;
  updated: number;
}

/** 笔记为真源：同 id 覆盖设置里的那条（皮肤/动画一起），没有的补进来；
 *  设置里多出来的（还没导出过）保留不动。 */
export function mergeSkeletonNote(
  local: RouteStudioData,
  incoming: RouteStudioData
): SkeletonMergeResult {
  const studio: RouteStudioData = {
    customPresets: local.customPresets.map((p) => ({ ...p })),
    skeletons: local.skeletons.map((s) => ({ ...s, points: s.points.slice(), viaIds: s.viaIds.slice() })),
    skins: { ...local.skins },
    anims: { ...local.anims },
    activeSkeleton: local.activeSkeleton,
  };
  let added = 0;
  let updated = 0;
  for (const sk of incoming.skeletons) {
    const i = studio.skeletons.findIndex((s) => s.id === sk.id);
    if (i >= 0) {
      studio.skeletons[i] = { ...sk, points: sk.points.slice(), viaIds: sk.viaIds.slice() };
      updated++;
    } else {
      studio.skeletons.push({ ...sk, points: sk.points.slice(), viaIds: sk.viaIds.slice() });
      added++;
    }
    if (incoming.skins[sk.id]) studio.skins[sk.id] = incoming.skins[sk.id].map((l) => ({ ...l }));
    if (incoming.anims[sk.id]) studio.anims[sk.id] = incoming.anims[sk.id].map((a) => ({ ...a }));
  }
  if (!studio.activeSkeleton && studio.skeletons.length) studio.activeSkeleton = studio.skeletons[0].id;
  return { studio, added, updated };
}
