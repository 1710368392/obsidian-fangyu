import { setIcon } from "obsidian";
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
}

export function globeRollLayout(state: GlobeRollState): GlobeRollLayout {
  const radius = globeRadius(state.zoom);
  const scale = Math.max(0.72, Math.min(1.35, radius / 480));
  const buttonWidth = 84 * scale;
  const buttonHeight = 50 * scale;
  const gap = 10 * scale;
  const width = buttonWidth;
  const height = buttonHeight * 2 + gap;
  const left = state.w / 2 + radius + 18 * scale;
  const top = state.h / 2 - height / 2;
  const visible =
    state.globeActive &&
    !state.exporting &&
    left >= 8 &&
    left + width <= state.w - 8 &&
    top >= 8 &&
    top + height <= state.h - 8;
  return { visible, left, top, width, height, scale, gap };
}

interface GlobeRollHost {
  state(): GlobeRollState;
  roll(direction: -1 | 1, degrees: number): void;
}

interface PressState {
  pointerId: number;
  direction: -1 | 1;
  startX: number;
  startY: number;
  cancelled: boolean;
  holding: boolean;
  delay: number;
  repeat: number;
}

export class GlobeRollControls {
  private element: HTMLElement;
  private press: PressState | null = null;
  private key = "";
  private abort = new AbortController();

  constructor(parent: HTMLElement, private host: GlobeRollHost) {
    this.element = parent.createDiv({ cls: "fy-globe-roll" });
    this.element.setAttribute("aria-hidden", "true");
    for (const [direction, label] of [
      [1, "球体逆时针回正"],
      [-1, "球体顺时针回正"],
    ] as const) {
      const button = this.element.createEl("button", {
        cls: "fy-globe-roll-button",
        type: "button",
      });
      setIcon(button, direction === 1 ? "rotate-ccw" : "rotate-cw");
      button.createSpan({ cls: "fy-globe-roll-label", text: direction === 1 ? "逆" : "顺" });
      button.setAttribute("aria-label", label);
      button.title = `${label}；单击 15°，长按连续旋转`;
      button.addEventListener("pointerdown", (event) => this.onDown(event, direction), { signal: this.abort.signal });
      button.addEventListener("pointermove", (event) => this.onMove(event), { signal: this.abort.signal });
      button.addEventListener("pointerup", (event) => this.onUp(event), { signal: this.abort.signal });
      button.addEventListener("pointercancel", () => this.stop(), { signal: this.abort.signal });
      button.addEventListener("lostpointercapture", () => this.stop(), { signal: this.abort.signal });
      button.addEventListener("click", (event) => {
        if (event.detail === 0) this.host.roll(direction, 15);
      }, { signal: this.abort.signal });
    }
    window.addEventListener("blur", () => this.stop(), { signal: this.abort.signal });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.stop();
    }, { signal: this.abort.signal });
    this.sync();
  }

  sync(): void {
    const state = this.host.state();
    const layout = globeRollLayout(state);
    const key = `${state.globeActive ? 1 : 0}|${state.exporting ? 1 : 0}|${state.w}|${state.h}|${state.zoom.toFixed(3)}`;
    if (key === this.key) return;
    this.key = key;
    if (!layout.visible) this.stop();
    this.element.hidden = !layout.visible;
    this.element.setAttribute("aria-hidden", layout.visible ? "false" : "true");
    this.element.style.left = `${layout.left}px`;
    this.element.style.top = `${layout.top}px`;
    this.element.style.width = `${layout.width}px`;
    this.element.style.height = `${layout.height}px`;
    this.element.style.setProperty("--fy-roll-gap", `${layout.gap}px`);
    this.element.style.setProperty("--fy-roll-font", `${26 * layout.scale}px`);
  }

  private onDown(event: PointerEvent, direction: -1 | 1): void {
    if (event.button !== 0 || this.press) return;
    event.preventDefault();
    event.stopPropagation();
    const button = event.currentTarget as HTMLButtonElement;
    button.setPointerCapture(event.pointerId);
    const press: PressState = {
      pointerId: event.pointerId,
      direction,
      startX: event.clientX,
      startY: event.clientY,
      cancelled: false,
      holding: false,
      delay: 0,
      repeat: 0,
    };
    this.press = press;
    press.delay = window.setTimeout(() => {
      if (this.press !== press || press.cancelled) return;
      press.holding = true;
      this.host.roll(press.direction, 3.6);
      press.repeat = window.setInterval(() => {
        if (this.press === press && !press.cancelled) this.host.roll(press.direction, 3.6);
      }, 100);
    }, 180);
  }

  private onMove(event: PointerEvent): void {
    const press = this.press;
    if (!press || press.pointerId !== event.pointerId) return;
    if (Math.hypot(event.clientX - press.startX, event.clientY - press.startY) > 8) {
      press.cancelled = true;
      this.stop();
    }
  }

  private onUp(event: PointerEvent): void {
    const press = this.press;
    if (!press || press.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    const click = !press.holding && !press.cancelled;
    this.stop();
    if (click) this.host.roll(press.direction, 15);
  }

  private stop(): void {
    const press = this.press;
    this.press = null;
    if (!press) return;
    window.clearTimeout(press.delay);
    window.clearInterval(press.repeat);
  }

  dispose(): void {
    this.stop();
    this.abort.abort();
    this.element.remove();
  }
}
