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
  gearMeshAngles: [number, number];
  edgeSize: number;
  edgeLeft: number;
  edgeTop: number;
}

export interface EdgeGearMetrics {
  scale: number;
  gearSize: number;
  edgeSize: number;
  edgePitchRadius: number;
  pitchDegrees: number;
  count: number;
  toothWidth: number;
  toothRootWidth: number;
  toothTipWidth: number;
  toothHeight: number;
  toothRadius: number;
  toothPath: string;
  gearPitchRadius: number;
  physicalPitch: number;
}

export const GLOBE_ROLL_ARC_SPAN = 90;
export const GLOBE_ROLL_GEAR_TEETH = 12;
export const GLOBE_ROLL_GEAR_OUTER = 44;
export const GLOBE_ROLL_GEAR_ROOT = 35;
export const GLOBE_ROLL_GEAR_PITCH = (GLOBE_ROLL_GEAR_ROOT + GLOBE_ROLL_GEAR_OUTER) / 2;
export const GLOBE_ROLL_GEAR_ROOT_HALF = 0.36;
export const GLOBE_ROLL_GEAR_TIP_HALF = 0.14;
export const GLOBE_ROLL_MESH_PITCHES = 5;
export const GLOBE_ROLL_MESH_BACKLASH = 0.02;
const EDGE_PITCH_RADIUS = 487;
const EDGE_ARC_RADIUS = 482;
const GLOBE_ROLL_BASE_RADIUS = 480;

export function gearPath(): string {
  const points: string[] = [];
  const step = (Math.PI * 2) / GLOBE_ROLL_GEAR_TEETH;
  for (let i = 0; i < GLOBE_ROLL_GEAR_TEETH; i++) {
    const center = (i + 0.5) * step;
    for (const [offset, radius] of [[-GLOBE_ROLL_GEAR_ROOT_HALF, GLOBE_ROLL_GEAR_ROOT], [-GLOBE_ROLL_GEAR_TIP_HALF, GLOBE_ROLL_GEAR_OUTER], [GLOBE_ROLL_GEAR_TIP_HALF, GLOBE_ROLL_GEAR_OUTER], [GLOBE_ROLL_GEAR_ROOT_HALF, GLOBE_ROLL_GEAR_ROOT]]) {
      const angle = center + offset * step;
      points.push(`${50 + Math.cos(angle) * radius},${50 + Math.sin(angle) * radius}`);
    }
  }
  return `M${points.join("L")}Z`;
}

export function edgeGearMetrics(radius: number): EdgeGearMetrics {
  const scale = radius / GLOBE_ROLL_BASE_RADIUS;
  const gearSize = 84 * scale;
  const edgeSize = radius * (1000 / EDGE_ARC_RADIUS);
  const edgePitchRadius = (EDGE_PITCH_RADIUS / 1000) * edgeSize;
  const gearPitchRadius = (GLOBE_ROLL_GEAR_PITCH / 100) * gearSize;
  const physicalPitch = (Math.PI * 2 * gearPitchRadius) / GLOBE_ROLL_GEAR_TEETH;
  const pitchRadians = physicalPitch / edgePitchRadius;
  const pitchDegrees = (pitchRadians * 180) / Math.PI;
  const count = Math.max(8, Math.floor(GLOBE_ROLL_ARC_SPAN / pitchDegrees));
  const toothHeight = ((gearSize * 0.09) / edgeSize) * 1000;
  const gearRootWidth = physicalPitch * GLOBE_ROLL_GEAR_ROOT_HALF * 2 * (GLOBE_ROLL_GEAR_ROOT / GLOBE_ROLL_GEAR_PITCH);
  const gearTipWidth = physicalPitch * GLOBE_ROLL_GEAR_TIP_HALF * 2 * (GLOBE_ROLL_GEAR_OUTER / GLOBE_ROLL_GEAR_PITCH);
  const gearPitchWidth = physicalPitch * (GLOBE_ROLL_GEAR_ROOT_HALF + GLOBE_ROLL_GEAR_TIP_HALF);
  const backlash = physicalPitch * GLOBE_ROLL_MESH_BACKLASH;
  const rootWidth = ((physicalPitch * (GLOBE_ROLL_GEAR_OUTER / GLOBE_ROLL_GEAR_PITCH) * (1 - GLOBE_ROLL_GEAR_TIP_HALF * 2) - backlash) / edgeSize) * 1000;
  const toothWidth = ((physicalPitch - gearPitchWidth - backlash) / edgeSize) * 1000;
  const tipWidth = (((1 - GLOBE_ROLL_GEAR_ROOT_HALF * 2) * physicalPitch * (GLOBE_ROLL_GEAR_ROOT / GLOBE_ROLL_GEAR_PITCH) - backlash) / edgeSize) * 1000;
  const halfHeight = toothHeight / 2;
  const rootReach = EDGE_PITCH_RADIUS - EDGE_ARC_RADIUS + 0.5;
  const toothPath = [
    `M${-rootReach},${-rootWidth * 0.32}`,
    `L${-halfHeight},${-rootWidth / 2}`,
    `L0,${-toothWidth / 2}`,
    `L${halfHeight},${-tipWidth / 2}`,
    `L${halfHeight},${tipWidth / 2}`,
    `L0,${toothWidth / 2}`,
    `L${-halfHeight},${rootWidth / 2}`,
    `L${-rootReach},${rootWidth * 0.32}`,
    `Q${-rootReach - 0.5},0 ${-rootReach},${-rootWidth * 0.32}`,
    "Z",
  ].join(" ");
  return {
    scale,
    gearSize,
    edgeSize,
    edgePitchRadius,
    pitchDegrees,
    count,
    toothWidth,
    toothRootWidth: rootWidth,
    toothTipWidth: tipWidth,
    toothHeight,
    toothRadius: EDGE_PITCH_RADIUS,
    toothPath,
    gearPitchRadius,
    physicalPitch,
  };
}

export function globeRollLayout(state: GlobeRollState): GlobeRollLayout {
  const radius = globeRadius(state.zoom);
  const metrics = edgeGearMetrics(radius);
  const { scale, gearSize } = metrics;
  const pitchDistance = metrics.edgePitchRadius + metrics.gearPitchRadius;
  const halfMeshAngle = (GLOBE_ROLL_MESH_PITCHES * metrics.pitchDegrees * Math.PI) / 360;
  const upperAngle = -halfMeshAngle;
  const lowerAngle = halfMeshAngle;
  const centerY = pitchDistance * Math.sin(halfMeshAngle);
  const centerX = pitchDistance * Math.cos(halfMeshAngle);
  const gap = centerY * 2 - gearSize;
  const width = gearSize;
  const height = gearSize * 2 + gap;
  const left = state.w / 2 + 1 + centerX - gearSize / 2;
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
  return {
    visible,
    left,
    top,
    width,
    height,
    scale,
    gap,
    gearSize,
    gearMeshAngles: [(upperAngle * 180) / Math.PI, (lowerAngle * 180) / Math.PI],
    edgeSize,
    edgeLeft,
    edgeTop,
  };
}

export function rackPhaseForGearRotation(metrics: EdgeGearMetrics, degrees: number): number {
  return -degrees * (metrics.gearPitchRadius / metrics.edgePitchRadius);
}

export function rollDirectionGuidePath(direction: -1 | 1): string {
  const startAngle = ((direction === 1 ? 240 : 300) * Math.PI) / 180;
  const sweep = (direction === 1 ? -1 : 1) * Math.PI * (5 / 3);
  const endAngle = startAngle + sweep;
  const radius = 38;
  const tailHalfWidth = 1.1;
  const headHalfWidth = 3.6;
  const steps = 36;
  const point = (angle: number, distance: number) => ({
    x: 50 + Math.cos(angle) * distance,
    y: 50 + Math.sin(angle) * distance,
  });
  const outer: Array<{ x: number; y: number }> = [];
  const inner: Array<{ x: number; y: number }> = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const angle = startAngle + sweep * t;
    const halfWidth = tailHalfWidth + (headHalfWidth - tailHalfWidth) * t;
    outer.push(point(angle, radius + halfWidth));
    inner.push(point(angle, radius - halfWidth));
  }
  const end = point(endAngle, radius);
  const radial = { x: Math.cos(endAngle), y: Math.sin(endAngle) };
  const tangent = {
    x: direction === 1 ? Math.sin(endAngle) : -Math.sin(endAngle),
    y: direction === 1 ? -Math.cos(endAngle) : Math.cos(endAngle),
  };
  const tip = { x: end.x + tangent.x * 12, y: end.y + tangent.y * 12 };
  const wingBase = { x: end.x - tangent.x * 6, y: end.y - tangent.y * 6 };
  const wingOuter = { x: wingBase.x + radial.x * 6.5, y: wingBase.y + radial.y * 6.5 };
  const wingInner = { x: wingBase.x - radial.x * 6.5, y: wingBase.y - radial.y * 6.5 };
  const coord = (value: number) => value.toFixed(3);
  const line = (value: { x: number; y: number }) => `L${coord(value.x)},${coord(value.y)}`;
  return [
    `M${coord(outer[0].x)},${coord(outer[0].y)}`,
    ...outer.slice(1).map(line),
    line(wingOuter),
    line(tip),
    line(wingInner),
    line(inner[steps]),
    ...inner.slice(0, steps).reverse().map(line),
    "Z",
  ].join(" ");
}

export function edgeToothAngle(index: number, metrics: EdgeGearMetrics, phase: number): number {
  const centered = (index - (metrics.count - 1) / 2) * metrics.pitchDegrees;
  const base = centered + metrics.pitchDegrees / 2;
  const half = GLOBE_ROLL_ARC_SPAN / 2;
  return (((base + phase + half) % GLOBE_ROLL_ARC_SPAN) + GLOBE_ROLL_ARC_SPAN) % GLOBE_ROLL_ARC_SPAN - half;
}

export function edgeToothOpacity(angle: number): number {
  const fade = Math.max(0, 1 - Math.abs(angle) / (GLOBE_ROLL_ARC_SPAN / 2));
  return fade ** 1.6 * 0.82;
}
