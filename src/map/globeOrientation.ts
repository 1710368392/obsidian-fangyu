export interface GlobeQuaternion {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface GlobeVec3 {
  x: number;
  y: number;
  z: number;
}

export interface GlobeBasis {
  right: GlobeVec3;
  up: GlobeVec3;
  forward: GlobeVec3;
}

/** 0 = 正交投影；球缘不再有透视压缩。 */
export const GLOBE_CAMERA_DISTANCE = 0;

export function qIdentity(): GlobeQuaternion {
  return { x: 0, y: 0, z: 0, w: 1 };
}

export function qNormalize(q: GlobeQuaternion): GlobeQuaternion {
  const n = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  return { x: q.x / n, y: q.y / n, z: q.z / n, w: q.w / n };
}

export function qMultiply(a: GlobeQuaternion, b: GlobeQuaternion): GlobeQuaternion {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

export function qAxis(x: number, y: number, z: number, angle: number): GlobeQuaternion {
  const len = Math.hypot(x, y, z) || 1;
  const s = Math.sin(angle / 2) / len;
  return { x: x * s, y: y * s, z: z * s, w: Math.cos(angle / 2) };
}

export function qSlerp(a: GlobeQuaternion, b: GlobeQuaternion, t: number): GlobeQuaternion {
  let end = b;
  let cos = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
  if (cos < 0) {
    end = { x: -b.x, y: -b.y, z: -b.z, w: -b.w };
    cos = -cos;
  }
  if (cos > 0.9995) return qNormalize({
    x: a.x + (end.x - a.x) * t,
    y: a.y + (end.y - a.y) * t,
    z: a.z + (end.z - a.z) * t,
    w: a.w + (end.w - a.w) * t,
  });
  const angle = Math.acos(Math.max(-1, Math.min(1, cos)));
  const sa = Math.sin((1 - t) * angle) / Math.sin(angle);
  const sb = Math.sin(t * angle) / Math.sin(angle);
  return qNormalize({
    x: a.x * sa + end.x * sb,
    y: a.y * sa + end.y * sb,
    z: a.z * sa + end.z * sb,
    w: a.w * sa + end.w * sb,
  });
}

export function rotateVector(q: GlobeQuaternion, v: GlobeVec3): GlobeVec3 {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + q.y * tz - q.z * ty,
    y: v.y + q.w * ty + q.z * tx - q.x * tz,
    z: v.z + q.w * tz + q.x * ty - q.y * tx,
  };
}

export function dot(a: GlobeVec3, b: GlobeVec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function cross(a: GlobeVec3, b: GlobeVec3): GlobeVec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function normalize(v: GlobeVec3): GlobeVec3 {
  const n = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / n, y: v.y / n, z: v.z / n };
}

export function geoVector(lng: number, lat: number): GlobeVec3 {
  const la = (lat * Math.PI) / 180;
  const lo = (lng * Math.PI) / 180;
  const c = Math.cos(la);
  return { x: c * Math.sin(lo), y: Math.sin(la), z: c * Math.cos(lo) };
}

export function vectorGeo(v: GlobeVec3): { lng: number; lat: number } {
  const n = normalize(v);
  return {
    lng: (Math.atan2(n.x, n.z) * 180) / Math.PI,
    lat: (Math.asin(Math.max(-1, Math.min(1, n.y))) * 180) / Math.PI,
  };
}

export function basisFromQuaternion(q: GlobeQuaternion): GlobeBasis {
  const n = qNormalize(q);
  return {
    right: rotateVector(n, { x: 1, y: 0, z: 0 }),
    up: rotateVector(n, { x: 0, y: 1, z: 0 }),
    forward: rotateVector(n, { x: 0, y: 0, z: 1 }),
  };
}

export function quaternionFromBasis(basis: GlobeBasis): GlobeQuaternion {
  const m00 = basis.right.x;
  const m01 = basis.up.x;
  const m02 = basis.forward.x;
  const m10 = basis.right.y;
  const m11 = basis.up.y;
  const m12 = basis.forward.y;
  const m20 = basis.right.z;
  const m21 = basis.up.z;
  const m22 = basis.forward.z;
  const trace = m00 + m11 + m22;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    return qNormalize({ w: s / 4, x: (m21 - m12) / s, y: (m02 - m20) / s, z: (m10 - m01) / s });
  }
  if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    return qNormalize({ w: (m21 - m12) / s, x: s / 4, y: (m01 + m10) / s, z: (m02 + m20) / s });
  }
  if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    return qNormalize({ w: (m02 - m20) / s, x: (m01 + m10) / s, y: s / 4, z: (m12 + m21) / s });
  }
  const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
  return qNormalize({ w: (m10 - m01) / s, x: (m02 + m20) / s, y: (m12 + m21) / s, z: s / 4 });
}

export function orientationFromGeo(lng: number, lat: number): GlobeQuaternion {
  const forward = geoVector(lng, lat);
  let right = cross({ x: 0, y: 1, z: 0 }, forward);
  if (Math.hypot(right.x, right.y, right.z) < 1e-8) right = { x: 1, y: 0, z: 0 };
  right = normalize(right);
  const up = normalize(cross(forward, right));
  return quaternionFromBasis({ right, up, forward });
}

export function trackballRotate(q: GlobeQuaternion, dx: number, dy: number, radius: number): GlobeQuaternion {
  const angle = Math.hypot(dx, dy) / Math.max(1, radius);
  if (angle < 1e-8) return q;
  const delta = qAxis(-dy, -dx, 0, angle);
  return qNormalize(qMultiply(q, delta));
}

export const GLOBE_ROLL_STEP = Math.PI / 36;

export function rollOrientation(q: GlobeQuaternion, direction: -1 | 1, step = GLOBE_ROLL_STEP): GlobeQuaternion {
  return qNormalize(qMultiply(q, qAxis(0, 0, 1, -direction * step)));
}

export function rotationBetween(from: GlobeVec3, to: GlobeVec3): GlobeQuaternion {
  const a = normalize(from);
  const b = normalize(to);
  const cos = Math.max(-1, Math.min(1, dot(a, b)));
  if (cos > 0.999999) return qIdentity();
  if (cos < -0.999999) {
    const axis = Math.abs(a.x) < 0.9 ? cross(a, { x: 1, y: 0, z: 0 }) : cross(a, { x: 0, y: 1, z: 0 });
    return qAxis(axis.x, axis.y, axis.z, Math.PI);
  }
  const axis = cross(a, b);
  return qAxis(axis.x, axis.y, axis.z, Math.acos(cos));
}

export function anchorOrientation(
  q: GlobeQuaternion,
  before: { lng: number; lat: number },
  after: { lng: number; lat: number }
): GlobeQuaternion {
  return qNormalize(qMultiply(rotationBetween(geoVector(after.lng, after.lat), geoVector(before.lng, before.lat)), q));
}

export function projectionScale(z: number, distance: number): number {
  if (distance <= 0.1) return 1;
  const d = Math.max(1.2, Math.min(6, distance));
  return Math.sqrt(d * d - 1) / (d - z);
}

export function cameraVectorFromScreen(dx: number, dy: number, r2: number, distance: number): GlobeVec3 {
  if (distance <= 0.1) return { x: dx, y: dy, z: Math.sqrt(Math.max(0, 1 - r2)) };
  const d = Math.max(1.2, Math.min(6, distance));
  const q = Math.sqrt(d * d - 1);
  const a = r2 + q * q;
  const t = (q * (d - Math.sqrt(Math.max(0, d * d - a)))) / a;
  return { x: dx * t, y: dy * t, z: d - q * t };
}
