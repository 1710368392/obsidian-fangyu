export type EaseName =
  | "linear"
  | "inOut"
  | "outCubic"
  | "inCubic"
  | "outQuad"
  | "inQuad"
  | "outBack"
  | "inBack";

const C1 = 1.70158;
const C3 = C1 + 1;

const TABLE: Record<EaseName, (u: number) => number> = {
  linear: (u) => u,
  inOut: (u) => (u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2),
  outCubic: (u) => 1 - Math.pow(1 - u, 3),
  inCubic: (u) => u * u * u,
  outQuad: (u) => 1 - (1 - u) * (1 - u),
  inQuad: (u) => u * u,
  outBack: (u) => 1 + C3 * Math.pow(u - 1, 3) + C1 * Math.pow(u - 1, 2),
  inBack: (u) => C3 * u * u * u - C1 * u * u,
};

const ALIAS: Record<string, EaseName> = {
  linear: "linear",
  none: "linear",
  inout: "inOut",
  ease: "inOut",
  outcubic: "outCubic",
  incubic: "inCubic",
  outquad: "outQuad",
  inquad: "inQuad",
  outback: "outBack",
  inback: "inBack",
};

export function easeOf(name?: string | null): (u: number) => number {
  if (!name) return TABLE.inOut;
  const k = String(name).trim().toLowerCase().replace(/[-_\s]/g, "");
  const canon = ALIAS[k] ?? (Object.prototype.hasOwnProperty.call(TABLE, k) ? (k as EaseName) : null);
  return canon ? TABLE[canon] : TABLE.inOut;
}

export function ease(name: EaseName | undefined, u: number): number {
  const f = name ? TABLE[name] ?? TABLE.inOut : TABLE.inOut;
  return f(u < 0 ? 0 : u > 1 ? 1 : u);
}

export const DEFAULT_EASE: EaseName = "inOut";
