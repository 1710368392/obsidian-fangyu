import { clamp, latToWorldY, lngToWorldX, TILE } from "../../geo/mercator";
import { TileLayer } from "../tileLayer";

export interface TileRenderCtx {
  readonly w: number;
  readonly h: number;
  readonly dpr: number;
  readonly zoom: number;
  readonly center: { lng: number; lat: number };
  /** 非 0 = 正在飞行动画：期间不排新瓦片任务，避免快速飞行时队列爆掉 */
  readonly anim: number;
  readonly tiles: TileLayer;
  /** 空屏持续够久才显示「加载失败」，避免快速缩放时闪一下错误提示 */
  readonly showError: boolean;
  reportTile(z: number, drawn: number, missing: number): void;
}

export interface WorldImageRenderCtx {
  readonly w: number;
  readonly h: number;
  readonly zoom: number;
  readonly center: { lng: number; lat: number };
  readonly worldImage: ImageBitmap | null;
  reportTile(z: number, drawn: number, missing: number): void;
}

/** 缩放 → 聚合层级（1=国家/大区，2=省，3=市，0=不聚合） */
export function tierForZoom(z: number): number {
  if (z < 4.0) return 1;
  if (z < 6.6) return 2;
  if (z < 9.5) return 3;
  return 0;
}

/** 聚合早晚偏移：正数把等效 zoom 调小 = 更早抱团，负数更晚散开。
 *  只作用于标点分档，不改底图瓦片的取层逻辑（那里仍用 tierForZoom 原值）。 */
export function tierForZoomBiased(z: number, bias: number): number {
  return tierForZoom(z - bias);
}

export function renderTiles(ctx: CanvasRenderingContext2D, p: TileRenderCtx): void {
  // 高德不提供 512px 高清瓦片，高分屏改为多取一级再缩半画
  const retinaBoost = p.dpr > 1.1 ? 1 : 0;
  const z = clamp(Math.round(p.zoom) + retinaBoost, 3, 18);
  const scale = Math.pow(2, p.zoom - z);
  const size = TILE * scale;
  const n = Math.pow(2, z);
  const originX = lngToWorldX(p.center.lng, z) - p.w / 2 / scale;
  const originY = latToWorldY(p.center.lat, z) - p.h / 2 / scale;

  const tx0 = Math.floor(originX / TILE);
  const tx1 = Math.floor((originX + p.w / scale) / TILE);
  const ty0 = Math.floor(originY / TILE);
  const ty1 = Math.floor((originY + p.h / scale) / TILE);

  // 动画期间不排新任务，且清掉过期队列，避免快速飞行时队列爆掉
  const allowLoad = !p.anim;
  const wanted = new Set<string>();

  let drawn = 0;
  let missing = 0;

  for (let tx = tx0; tx <= tx1; tx++) {
    for (let ty = Math.max(0, ty0); ty <= Math.min(n - 1, ty1); ty++) {
      const wx = ((tx % n) + n) % n;
      if (allowLoad) wanted.add(`${z}/${wx}/${ty}`);
      const bmp = p.tiles.get(z, wx, ty, allowLoad);
      const sx = (tx * TILE - originX) * scale;
      const sy = (ty * TILE - originY) * scale;
      if (!bmp) {
        missing++;
        ctx.fillStyle = "#e6e3dc";
        ctx.fillRect(sx, sy, size + 1, size + 1);
        continue;
      }
      ctx.drawImage(bmp, sx, sy, size + 1, size + 1);
      drawn++;
    }
  }
  p.tiles.prune(wanted);
  p.reportTile(z, drawn, missing);

  // 整屏一张都没加载出来：持续一段时间才提示，别把正常的加载间隙误报成断网
  if (p.showError && drawn === 0 && missing > 0) {
    const text = "底图加载失败 · 检查网络连接";
    ctx.font = "13px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const tw = ctx.measureText(text).width;
    ctx.fillStyle = "rgba(255,255,255,0.86)";
    ctx.fillRect(p.w / 2 - tw / 2 - 14, p.h / 2 - 16, tw + 28, 32);
    ctx.fillStyle = "#8a5a2b";
    ctx.fillText(text, p.w / 2, p.h / 2);
  }
}

/** 图片世界：把底图铺在 z=0 的世界平面上，其余渲染逻辑完全复用 */
export function renderWorldImage(ctx: CanvasRenderingContext2D, p: WorldImageRenderCtx): void {
  const z = Math.max(0, Math.min(3, Math.round(p.zoom)));
  const scale = Math.pow(2, p.zoom - z);
  const size = TILE * Math.pow(2, z) * scale;
  const originX = lngToWorldX(p.center.lng, z) - p.w / 2 / scale;
  const originY = latToWorldY(p.center.lat, z) - p.h / 2 / scale;
  const sx = (0 - originX) * scale;
  const sy = (0 - originY) * scale;

  ctx.fillStyle = "#1f1d1a";
  ctx.fillRect(0, 0, p.w, p.h);

  if (p.worldImage) {
    ctx.drawImage(p.worldImage, sx, sy, size, size);
  } else {
    ctx.fillStyle = "#2b2926";
    ctx.fillRect(sx, sy, size, size);
    ctx.strokeStyle = "rgba(255,255,255,0.18)";
    ctx.lineWidth = 1;
    for (let i = 1; i < 10; i++) {
      const gx = sx + (size * i) / 10;
      const gy = sy + (size * i) / 10;
      ctx.beginPath();
      ctx.moveTo(gx, sy);
      ctx.lineTo(gx, sy + size);
      ctx.moveTo(sx, gy);
      ctx.lineTo(sx + size, gy);
      ctx.stroke();
    }
    ctx.fillStyle = "rgba(255,255,255,0.5)";
    ctx.font = "13px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("未配置底图 · 在设置里填图片路径", sx + size / 2, sy + size / 2);
  }

  ctx.strokeStyle = "rgba(255,255,255,0.25)";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(sx, sy, size, size);
  p.reportTile(z, p.worldImage ? 1 : 0, 0);
}
