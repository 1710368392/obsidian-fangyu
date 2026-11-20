/** 一键运镜：把选中的路线 / 标点折成 1–3 段普通 `运镜:`。
 *
 *  三种模式：
 *   - follow：按路线站序分段推进，起景覆盖本段，止景聚焦段末；
 *   - sweep：一镜从首点扫到尾点，缩放不变；
 *   - fixed：一镜固定图幅，适合把一段地图当背景。
 *
 *  输出不含 id（由调用方按当前故事发号），也不碰 DOM / 文件。
 */

import type { CameraClip } from "../core/scene/types";
import { fitView, validPoints, type GeoPoint } from "./cameraFit";

export type AutoCamMode = "follow" | "sweep" | "fixed";

export interface AutoCamPoint extends GeoPoint {
  /** 到站年；没有就按站序均分时间 */
  t?: number | null;
  name?: string;
}

export interface AutoCamInput {
  mode: AutoCamMode;
  start: number;
  end: number;
  points: AutoCamPoint[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function clipOf(
  from: number,
  to: number,
  start: CameraClip["start"],
  end: CameraClip["start"],
  name: string
): CameraClip {
  return {
    id: "",
    name,
    from: round2(from),
    to: round2(to),
    start,
    end,
    ease: "inOut",
  };
}

function fixedCameras(start: number, end: number, pts: GeoPoint[]): CameraClip[] {
  const view = fitView(pts);
  if (!view) return [];
  return [clipOf(start, end, view, view, "固定图幅")];
}

function sweepCameras(start: number, end: number, pts: AutoCamPoint[]): CameraClip[] {
  const all = fitView(pts);
  if (!all) return [];
  const first = pts[0];
  const last = pts[pts.length - 1];
  const zoom = Math.min(18, all.zoom + 0.3);
  const startView = { lat: first.lat, lng: first.lng, zoom };
  const endView = { lat: last.lat, lng: last.lng, zoom };
  return [clipOf(start, end, startView, endView, "扫过点位")];
}

/** 分段：2 点 1 段，3–4 点 2 段，5 点以上 3 段；段末年优先用站点年。 */
function followCameras(start: number, end: number, pts: AutoCamPoint[]): CameraClip[] {
  const span = Math.max(1e-6, end - start);
  const nSeg = pts.length >= 5 ? 3 : pts.length >= 3 ? 2 : 1;
  const out: CameraClip[] = [];
  let prevTo = start;
  for (let i = 0; i < nSeg; i++) {
    const last = i === nSeg - 1;
    const startIdx = Math.floor((i * (pts.length - 1)) / nSeg);
    const endIdx = Math.max(startIdx + 1, Math.floor(((i + 1) * (pts.length - 1)) / nSeg));
    const endT = pts[endIdx]?.t;
    const naturalTo = last
      ? end
      : typeof endT === "number" && Number.isFinite(endT)
      ? Math.min(end, Math.max(start, endT))
      : start + (span * (endIdx / (pts.length - 1)));
    const from = i === 0 ? start : prevTo;
    const to = Math.max(from + 0.1, naturalTo);
    const cover = fitView(pts.slice(0, endIdx + 1));
    const focus = fitView([pts[endIdx]], 0.6);
    if (!cover || !focus) continue;
    out.push(clipOf(from, Math.min(end, to), cover, focus, `跟随路线 ${i + 1}/${nSeg}`));
    prevTo = Math.min(end, to);
    if (prevTo >= end - 1e-6 && i < nSeg - 1) break;
  }
  return out.length ? out : fixedCameras(start, end, pts);
}

export function buildAutoCameras(input: AutoCamInput): CameraClip[] {
  const start = Math.min(input.start, input.end);
  const end = Math.max(input.start, input.end);
  if (!(end - start > 1e-6)) return [];
  const pts = input.points.filter(
    (p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 85 && Math.abs(p.lng) <= 180
  );
  if (!validPoints(pts).length) return [];
  if (input.mode === "fixed") return fixedCameras(start, end, pts);
  if (input.mode === "sweep") return sweepCameras(start, end, pts);
  if (pts.length < 2) return fixedCameras(start, end, pts);
  return followCameras(start, end, pts);
}
