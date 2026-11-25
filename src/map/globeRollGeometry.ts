import { globeRadius } from "./globe";

export interface GlobeRollState {
  globeActive: boolean;
  w: number;
  h: number;
  zoom: number;
  exporting?: boolean;
}

export interface GlobeRollLayout {
  visible: boolean;
  left: number;
  top: number;
  width: number;
  height: number;
  scale: number;
  gap: number;
  gearSize: number;
  edgeSize: number;
  edgeLeft: number;
  edgeTop: number;
}

export interface EdgeGearMetrics {
  edgeSize: number;
  edgePitchRadius: number;
  pitchDegrees: number;
  count: number;
  toothWidth: number;
  toothHeight: number;
  toothPath: string;
}

export const GLOBE_ROLL_ARC_SPAN = 90;
export const GLOBE_ROLL_GEAR_TEETH = 12;
export const GLOBE_ROLL_GEAR_OUTER = 44;
export const GLOBE_ROLL_GEAR_ROOT = 35;
const EDGE_PITCH_RADIUS = 492;
const EDGE_ARC_RADIUS = 482;

export function gearPath(): string {
  const points: string[] = [];
  const step = (Math.PI * 2) / GLOBE_ROLL_GEAR_TEETH;
  for (let i = 0; i < GLOBE_ROLL_GEAR_TEETH; i++) {
    const base = i * step;
    for (const [offset, radius] of [[0, GLOBE_ROLL_GEAR_ROOT], [0.18, GLOBE_ROLL_GEAR_OUTER], [0.62, GLOBE_ROLL_GEAR_OUTER], [0.82, GLOBE_ROLL_GEAR_ROOT]]) {
      const angle = base + offset * step;
      points.push(`${50 + Math.cos(angle) * radius},${50 + Math.sin(angle) * radius}`);
    }
  }
  return `M${points.join("L")}Z`;
}

export function edgeGearMetrics(radius: number, scale: number): EdgeGearMetrics {
  const gearSize = 84 * scale;
  const edgeSize = radius * (1000 / EDGE_ARC_RADIUS);
  const edgePitchRadius = (EDGE_PITCH_RADIUS / 1000) * edgeSize;
  const gearPitch = (Math.PI * 2 * GLOBE_ROLL_GEAR_OUTER) / GLOBE_ROLL_GEAR_TEETH;
  const physicalPitch = (gearPitch / 100) * gearSize;
  const pitchRadians = physicalPitch / edgePitchRadius;
  const pitchDegrees = (pitchRadians * 180) / Math.PI;
  const count = Math.max(8, Math.floor(GLOBE_ROLL_ARC_SPAN / pitchDegrees));
  const toothHeight = ((gearSize * 0.13) / edgeSize) * 1000;
  const toothWidth = ((physicalPitch * 0.48) / edgeSize) * 1000;
  const rootWidth = toothWidth * 1.35;
  const bevel = toothHeight * 0.28;
  const halfHeight = toothHeight / 2;
  const toothPath = [
    `M${-halfHeight},${-rootWidth / 2}`,
    `Q${-halfHeight + bevel},${-toothWidth / 2} ${halfHeight},${-toothWidth / 2}`,
    `L${halfHeight},${toothWidth / 2}`,
    `Q${-halfHeight + bevel},${toothWidth / 2} ${-halfHeight},${rootWidth / 2}`,
    `Q${-halfHeight - 2},0 ${-halfHeight},${-rootWidth / 2}`,
    "Z",
  ].join(" ");
  return { edgeSize, edgePitchRadius, pitchDegrees, count, toothWidth, toothHeight, toothPath };
}

export function globeRollLayout(state: GlobeRollState): GlobeRollLayout {
  const radius = globeRadius(state.zoom);
  const scale = Math.max(0.72, Math.min(1.35, radius / 480));
  const metrics = edgeGearMetrics(radius, scale);
  const gearSize = 84 * scale;
  const gap = 10 * scale;
  const width = gearSize;
  const height = gearSize * 2 + gap;
  const left = state.w / 2 + metrics.edgePitchRadius - gearSize * 0.105 - 4 * scale;
  const top = state.h / 2 - height / 2;
  const edgeSize = metrics.edgeSize;
  const edgeLeft = state.w / 2 - edgeSize / 2 + 1;
  const edgeTop = state.h / 2 - edgeSize / 2;
  const visible =
    state.globeActive &&
    !state.exporting &&
    left >= 8 &&
    left + width <= state.w - 8 &&
    top >= 8 &&
    top + height <= state.h - 8;
  return { visible, left, top, width, height, scale, gap, gearSize, edgeSize, edgeLeft, edgeTop };
}

export function edgeToothAngle(index: number, metrics: EdgeGearMetrics, phase: number): number {
  const base = (index - (metrics.count - 1) / 2) * metrics.pitchDegrees;
  const half = GLOBE_ROLL_ARC_SPAN / 2;
  return (((base + phase + half) % GLOBE_ROLL_ARC_SPAN) + GLOBE_ROLL_ARC_SPAN) % GLOBE_ROLL_ARC_SPAN - half;
}

export function edgeToothOpacity(angle: number): number {
  const fade = Math.max(0, 1 - Math.abs(angle) / (GLOBE_ROLL_ARC_SPAN / 2));
  return fade ** 1.6 * 0.82;
}
