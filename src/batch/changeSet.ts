/** 表单值 → 批量补丁集的纯函数（UI 与单测共用同一套构造口径）。 */

import type { PlaceChangeSet, RouteChangeSet } from "./patchNotes";

export interface PlaceChangeInput {
  layerMode: "" | "set";
  layer: string;
  typeMode: "" | "set";
  type: string;
  existsMode: "" | "set" | "clear";
  exists: string;
  colorMode: "" | "set" | "clear";
  color: string;
  shapeMode: "" | "set" | "clear";
  shape: string;
  sizeMode: "" | "set" | "clear";
  size: string;
  opacityMode: "" | "set" | "clear";
  opacity: string;
  labelSizeMode: "" | "set" | "clear";
  labelSize: string;
  iconMode: "" | "set" | "clear";
  icon: string;
  allowCollapse: boolean;
}

export interface RouteChangeInput {
  layerMode: "" | "set";
  layer: string;
  styleMode: "" | "set" | "clear";
  style: string;
  brushMode: "" | "set" | "clear";
  brush: string;
}

export function buildPlaceChange(f: PlaceChangeInput): PlaceChangeSet {
  const c: PlaceChangeSet = { allowCollapse: f.allowCollapse };
  if (f.layerMode === "set") c.layer = { value: f.layer.trim() };
  if (f.typeMode === "set") c.type = { value: f.type.trim() };
  if (f.existsMode === "clear") c.exists = { mode: "clear" };
  if (f.existsMode === "set") c.exists = { mode: "set", value: f.exists.trim() };
  if (f.colorMode) c.color = f.colorMode === "clear" ? { mode: "clear" } : { mode: "set", value: f.color.trim() };
  if (f.shapeMode) c.shape = f.shapeMode === "clear" ? { mode: "clear" } : { mode: "set", value: f.shape };
  if (f.sizeMode) c.size = f.sizeMode === "clear" ? { mode: "clear" } : { mode: "set", value: Number(f.size) };
  if (f.opacityMode) c.opacity = f.opacityMode === "clear" ? { mode: "clear" } : { mode: "set", value: Number(f.opacity) };
  if (f.labelSizeMode) c.labelSize = f.labelSizeMode === "clear" ? { mode: "clear" } : { mode: "set", value: Number(f.labelSize) };
  if (f.iconMode) c.icon = f.iconMode === "clear" ? { mode: "clear" } : { mode: "set", value: f.icon.trim() };
  return c;
}

export function buildRouteChange(f: RouteChangeInput): RouteChangeSet {
  const c: RouteChangeSet = {};
  if (f.layerMode === "set") c.layer = { value: f.layer.trim() };
  if (f.styleMode) c.style = f.styleMode === "clear" ? { mode: "clear" } : { mode: "set", value: f.style };
  if (f.brushMode) c.brush = f.brushMode === "clear" ? { mode: "clear" } : { mode: "set", value: f.brush };
  return c;
}
