/** 南海诸岛小图（inset）。
 *
 *  国标地图的常规做法：主图只框到海南（约 17.5°N），南海诸岛与九段线
 *  另起一个小框放在角落里。好处是主图不再被拉到 3°N，中国能占满画面。
 *
 *  复用同一份 Path2D（z=0 世界坐标），只换一次变换 + 裁剪，不重算几何。
 */

import { latToWorldY, lngToWorldX } from "../geo/mercator";
import { BORDER_CORE_WIDTH, LAND, admin1Border } from "./palette";
import type { Outline } from "./outline";

/** 小图覆盖的经纬范围（含九段线全部） */
const SOUTH_SEA = { minLng: 106.5, maxLng: 121.5, minLat: 2.5, maxLat: 22 };

export interface InsetStyle {
  sea: string;
  land: string;
  line: string;
  label: string;
}

const INSET_LIGHT: InsetStyle = {
  sea: "#eef2f6",
  land: LAND,
  line: admin1Border(0.75),
  label: "#8a8172",
};

/** 小框的位置与大小（默认左下角：居中取景时右下角常被台湾占着） */
export function insetRect(w: number, h: number, align: "left" | "right" = "left") {
  const boxW = Math.round(Math.min(200, Math.max(96, w * 0.17)));
  const boxH = Math.round(boxW * 1.12);
  const pad = Math.round(Math.min(w, h) * 0.035);
  const x = align === "right" ? w - pad - boxW : pad;
  return { x, y: h - pad - boxH, w: boxW, h: boxH };
}

export function drawSouthSeaInset(
  ctx: CanvasRenderingContext2D,
  outline: Outline,
  w: number,
  h: number,
  style: InsetStyle = INSET_LIGHT,
  align: "left" | "right" = "left"
) {
  const box = insetRect(w, h, align);
  const labelH = 18;

  ctx.save();
  // 底：海色，压掉下面的经纬网与陆地
  ctx.fillStyle = style.sea;
  ctx.fillRect(box.x, box.y, box.w, box.h);

  // 裁剪到框内，再按南海范围重新投影
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.w, box.h);
  ctx.clip();

  const x0 = lngToWorldX(SOUTH_SEA.minLng, 0);
  const x1 = lngToWorldX(SOUTH_SEA.maxLng, 0);
  const y0 = latToWorldY(SOUTH_SEA.maxLat, 0);
  const y1 = latToWorldY(SOUTH_SEA.minLat, 0);
  const usableW = box.w - 10;
  const usableH = box.h - labelH - 8;
  const s = Math.min(usableW / (x1 - x0), usableH / (y1 - y0));

  ctx.translate(
    box.x + (box.w - (x1 - x0) * s) / 2 - x0 * s,
    box.y + 4 + (usableH - (y1 - y0) * s) / 2 - y0 * s
  );
  ctx.scale(s, s);

  ctx.lineJoin = "round";
  ctx.fillStyle = style.land;
  ctx.fill(outline.all, "evenodd");
  ctx.strokeStyle = style.line;
  ctx.lineWidth = BORDER_CORE_WIDTH / s;
  ctx.stroke(outline.countryStrokePath);

  ctx.restore();

  // 边框与标注
  ctx.save();
  ctx.strokeStyle = style.line;
  ctx.lineWidth = 0.8;
  ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1);
  ctx.fillStyle = style.label;
  ctx.font = '10px "Songti SC","SimSun",serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillText("南海诸岛", box.x + box.w / 2, box.y + box.h - 4);
  ctx.restore();
}
