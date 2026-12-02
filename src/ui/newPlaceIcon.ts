import { addIcon } from "obsidian";

export const NEW_PLACE_ICON = "fangyu-map-pin-plus";

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/><path d="M18 2v4M16 4h4"/></svg>`;

export function ensureNewPlaceIcon(): void {
  addIcon(NEW_PLACE_ICON, SVG);
}
