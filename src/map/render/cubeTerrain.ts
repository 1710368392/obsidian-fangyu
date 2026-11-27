import type { GlobeCam } from "../globe";
import type { TerrainLayer, TerrainLighting } from "./terrain";

export type GlobeTerrainLayer = TerrainLayer | CubeLayer;

export const CUBE_FACE_ORDER = ["px", "nx", "py", "ny", "pz", "nz"] as const;
export type CubeFace = (typeof CUBE_FACE_ORDER)[number];

export interface CubeFaceMeta {
  face: CubeFace;
  file: string;
  size: number;
  minZoom: number;
  maxZoom: number;
  bytes?: number;
}

export interface CubeManifest {
  format: "fangyu-terrain-cube/1";
  version: 1;
  faces: CubeFaceMeta[];
  source: string;
  license: string;
  attribution: string;
  norm?: [number, number];
  lighting?: TerrainLighting;
  generatedAt?: string;
  sourceSha256?: string;
  faceOrder?: CubeFace[];
  legacyCutLat?: number;
}

export interface CubeLayer {
  id: string;
  image: CanvasImageSource;
  meta: CubeFaceMeta;
  alpha?: number;
  composite?: "source-over";
}

export interface CubeVec3 {
  x: number;
  y: number;
  z: number;
}

const FACE_INDEX = new Map<CubeFace, number>(CUBE_FACE_ORDER.map((face, i) => [face, i]));
const OPPOSITE: Record<CubeFace, CubeFace> = { px: "nx", nx: "px", py: "ny", ny: "py", pz: "nz", nz: "pz" };
const FACE_NORMALS: Record<CubeFace, CubeVec3> = {
  px: { x: 1, y: 0, z: 0 },
  nx: { x: -1, y: 0, z: 0 },
  py: { x: 0, y: 1, z: 0 },
  ny: { x: 0, y: -1, z: 0 },
  pz: { x: 0, y: 0, z: 1 },
  nz: { x: 0, y: 0, z: -1 },
};

export function isCubeFace(value: unknown): value is CubeFace {
  return typeof value === "string" && FACE_INDEX.has(value as CubeFace);
}

export function isCubeManifest(value: unknown): value is CubeManifest {
  if (!value || typeof value !== "object") return false;
  const doc = value as Partial<CubeManifest>;
  if (doc.format !== "fangyu-terrain-cube/1" || doc.version !== 1) return false;
  if (!Array.isArray(doc.faces) || doc.faces.length === 0) return false;
  if (typeof doc.source !== "string" || !doc.source) return false;
  if (typeof doc.license !== "string" || !doc.license) return false;
  if (typeof doc.attribution !== "string" || !doc.attribution) return false;
  const seen = new Set<string>();
  for (const raw of doc.faces) {
    if (!raw || typeof raw !== "object") return false;
    const face = raw as Partial<CubeFaceMeta>;
    if (!isCubeFace(face.face)) return false;
    if (typeof face.file !== "string" || !face.file || /[\\/]/.test(face.file) || !/\.webp$/i.test(face.file)) return false;
    if (!Number.isInteger(face.size) || (face.size ?? 0) < 256 || (face.size ?? 0) > 4096) return false;
    if ((face.size ?? 0) & ((face.size ?? 0) - 1)) return false;
    if (!Number.isFinite(face.minZoom) || !Number.isFinite(face.maxZoom) || (face.minZoom ?? 0) >= (face.maxZoom ?? 0)) return false;
    if (face.bytes != null && (!Number.isInteger(face.bytes) || face.bytes <= 0)) return false;
    const id = `${face.face}:${face.size}`;
    if (seen.has(id)) return false;
    seen.add(id);
  }
  return true;
}

export function geoDirection(lng: number, lat: number): CubeVec3 {
  const la = (lat * Math.PI) / 180;
  const lo = (lng * Math.PI) / 180;
  const c = Math.cos(la);
  return { x: c * Math.cos(lo), y: Math.sin(la), z: c * Math.sin(lo) };
}

export function directionToGeo(d: CubeVec3): { lng: number; lat: number } {
  const len = Math.hypot(d.x, d.y, d.z) || 1;
  const x = d.x / len;
  const y = d.y / len;
  const z = d.z / len;
  return {
    lng: (Math.atan2(z, x) * 180) / Math.PI,
    lat: (Math.asin(Math.max(-1, Math.min(1, y))) * 180) / Math.PI,
  };
}

export function cubeDirection(face: CubeFace, u: number, v: number): CubeVec3 {
  const s = 2 * u - 1;
  const t = 2 * v - 1;
  let d: CubeVec3;
  switch (face) {
    case "px": d = { x: 1, y: -t, z: -s }; break;
    case "nx": d = { x: -1, y: -t, z: s }; break;
    case "py": d = { x: s, y: 1, z: t }; break;
    case "ny": d = { x: s, y: -1, z: -t }; break;
    case "pz": d = { x: s, y: -t, z: 1 }; break;
    case "nz": d = { x: -s, y: -t, z: -1 }; break;
  }
  const len = Math.hypot(d.x, d.y, d.z) || 1;
  return { x: d.x / len, y: d.y / len, z: d.z / len };
}

export function cubeFaceUV(d: CubeVec3): { face: CubeFace; u: number; v: number } {
  const ax = Math.abs(d.x);
  const ay = Math.abs(d.y);
  const az = Math.abs(d.z);
  let face: CubeFace;
  let m: number;
  let sc: number;
  let tc: number;
  if (ax >= ay && ax >= az) {
    if (d.x >= 0) {
      face = "px"; m = ax; sc = -d.z; tc = -d.y;
    } else {
      face = "nx"; m = ax; sc = d.z; tc = -d.y;
    }
  } else if (ay >= az) {
    if (d.y >= 0) {
      face = "py"; m = ay; sc = d.x; tc = d.z;
    } else {
      face = "ny"; m = ay; sc = d.x; tc = -d.z;
    }
  } else if (d.z >= 0) {
    face = "pz"; m = az; sc = d.x; tc = -d.y;
  } else {
    face = "nz"; m = az; sc = -d.x; tc = -d.y;
  }
  m = Math.max(1e-12, m);
  return {
    face,
    u: Math.max(0, Math.min(1, (sc / m + 1) / 2)),
    v: Math.max(0, Math.min(1, (tc / m + 1) / 2)),
  };
}

export function cubeFaceIndex(face: CubeFace): number {
  return FACE_INDEX.get(face) ?? 0;
}

export function visibleCubeFaces(cam: GlobeCam): CubeFace[] {
  const c = geoDirection(cam.lng, cam.lat);
  const entries = CUBE_FACE_ORDER.map((face) => ({
    face,
    dot: FACE_NORMALS[face].x * c.x + FACE_NORMALS[face].y * c.y + FACE_NORMALS[face].z * c.z,
  }));
  const axis = entries.reduce((best, item) => (Math.abs(item.dot) > Math.abs(best.dot) ? item : best));
  if (Math.abs(axis.dot) > 0.999) return [axis.dot >= 0 ? axis.face : OPPOSITE[axis.face]];
  return entries.filter((item) => item.dot > -0.25).map((item) => item.face);
}

export function pickCubeFaceMeta(
  faces: CubeFaceMeta[],
  face: CubeFace,
  zoom: number,
  currentSize = 0
): CubeFaceMeta | null {
  const all = faces
    .filter((f) => f.face === face)
    .sort((a, b) => a.size - b.size);
  const current = all.find((f) => f.size === currentSize);
  if (current && zoom >= current.minZoom - 0.15 && zoom <= current.maxZoom + 0.15) return current;
  const candidates = all.filter((f) => zoom >= f.minZoom && zoom <= f.maxZoom);
  if (!candidates.length) return null;
  return candidates[candidates.length - 1];
}

export function selectCubeFaces(manifest: CubeManifest, cam: GlobeCam): CubeFaceMeta[] {
  const out: CubeFaceMeta[] = [];
  for (const face of visibleCubeFaces(cam)) {
    const meta = pickCubeFaceMeta(manifest.faces, face, cam.zoom);
    if (meta) out.push(meta);
  }
  return out;
}
