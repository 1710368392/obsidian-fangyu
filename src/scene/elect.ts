/** 场景主控的选举：一个库可能有多篇写了 `节奏:` / `镜头:`，必须只认一篇。
 *
 *  规则（v4）：
 *   1. 带 `类型: 场景` 的优先
 *   2. 同权重取最近修改
 *   3. 仍然并列取路径字典序最小 —— 保证任何机器上结果一致，导出才可复现
 */

import type { RawCameraKey, TempoData } from "../core/scene/types";

export interface SceneLike {
  source: string;
  mtime: number;
  scene: boolean;
}

export interface TempoCandidate extends SceneLike {
  tempo: TempoData;
}

export interface CameraCandidate extends SceneLike {
  keys: RawCameraKey[];
}

export interface SceneRangeCandidate {
  start: number;
  end: number;
  source: string;
  mtime: number;
}

/** 带场景标记的优先，其次最近修改，最后按路径定序 */
export function electPreferred<T extends SceneLike>(arr: T[]): T | null {
  if (!arr.length) return null;
  return (
    arr
      .slice()
      .sort(
        (a, b) =>
          Number(b.scene) - Number(a.scene) || b.mtime - a.mtime || a.source.localeCompare(b.source)
      )[0] ?? null
  );
}

/** 只按最近修改定序（用于场景本身的年代区间） */
function electLatest<T extends { source: string; mtime: number }>(arr: T[]): T | null {
  if (!arr.length) return null;
  return arr.slice().sort((a, b) => b.mtime - a.mtime || a.source.localeCompare(b.source))[0] ?? null;
}

export interface SceneBundle<R> {
  tempo: TempoData | null;
  tempoSource: string;
  camera: R[];
  cameraSource: string;
  sceneRange: { start: number; end: number } | null;
  sceneSource: string;
}

/** 把三类候选合成一份场景配置。S1 的 `范围:` 从这里出去。 */
export function pickScene<R>(
  tempoCandidates: TempoCandidate[],
  cameraCandidates: CameraCandidate[],
  sceneCandidates: SceneRangeCandidate[],
  resolveCamera: (raw: RawCameraKey[]) => R[]
): SceneBundle<R> {
  const tempoBest = electPreferred(tempoCandidates);
  const cameraBest = electPreferred(cameraCandidates);
  const sceneBest = electLatest(sceneCandidates);
  return {
    tempo: tempoBest?.tempo ?? null,
    tempoSource: tempoBest?.source ?? "",
    camera: resolveCamera(cameraBest?.keys ?? []),
    cameraSource: cameraBest?.source ?? "",
    sceneRange: sceneBest ? { start: sceneBest.start, end: sceneBest.end } : null,
    sceneSource: sceneBest?.source ?? "",
  };
}
