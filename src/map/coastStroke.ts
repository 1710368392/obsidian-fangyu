const EARTH_RADIUS_KM = 6371.0088;
const RAD = Math.PI / 180;

export const MIN_COAST_STROKE_KM2 = 5;

export function ringAreaKm2(ring: readonly number[]): number {
  if (!ring || ring.length < 8) return 0;
  let sum = 0;
  let prevLng = ring[0];
  let prevLat = ring[1];
  for (let i = 2; i < ring.length; i += 2) {
    let lng = ring[i];
    const lat = ring[i + 1];
    while (lng - prevLng > 180) lng -= 360;
    while (lng - prevLng < -180) lng += 360;
    sum += (lng - prevLng) * RAD * (2 + Math.sin(prevLat * RAD) + Math.sin(lat * RAD));
    prevLng = lng;
    prevLat = lat;
  }
  if (ring[0] !== prevLng || ring[1] !== prevLat) {
    let lng = ring[0];
    while (lng - prevLng > 180) lng -= 360;
    while (lng - prevLng < -180) lng += 360;
    sum += (lng - prevLng) * RAD * (2 + Math.sin(prevLat * RAD) + Math.sin(ring[1] * RAD));
  }
  return Math.abs(sum) * EARTH_RADIUS_KM * EARTH_RADIUS_KM * 0.5;
}

export function hasCoastStroke(ring: readonly number[]): boolean {
  return ringAreaKm2(ring) >= MIN_COAST_STROKE_KM2;
}
