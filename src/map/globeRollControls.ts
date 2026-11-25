import { setIcon } from "obsidian";
import {
  edgeGearMetrics,
  edgeToothAngle,
  edgeToothOpacity,
  gearPath,
  globeRollLayout,
  GLOBE_ROLL_ARC_SPAN,
  GLOBE_ROLL_GEAR_OUTER,
  type EdgeGearMetrics,
  type GlobeRollState,
} from "./globeRollGeometry";

interface GlobeRollHost {
  state(): GlobeRollState;
  rollFrame(deltaDegrees: number): void;
}

interface PressState {
  pointerId: number;
  direction: -1 | 1;
  gearIndex: number;
  startX: number;
  startY: number;
  cancelled: boolean;
  holding: boolean;
  delay: number;
  repeat: number;
}

const SVG_NS = "http://www.w3.org/2000/svg";
const EDGE_ARC_RADIUS = 482;

function svgElement<T extends keyof SVGElementTagNameMap>(tag: T): SVGElementTagNameMap[T] {
  return document.createElementNS(SVG_NS, tag);
}

export class GlobeRollControls {
  private element: HTMLElement;
  private edgeSvg: SVGSVGElement;
  private edgeArc: SVGPathElement;
  private edgeTeeth: SVGGElement;
  private toothElements: SVGPathElement[] = [];
  private buttons: HTMLButtonElement[] = [];
  private metrics: EdgeGearMetrics | null = null;
  private gearSize = 84;
  private press: PressState | null = null;
  private key = "";
  private abort = new AbortController();
  private globeAngle = 0;
  private targetGlobeAngle = 0;
  private edgePhase = 0;
  private targetEdgePhase = 0;
  private gearAngles = [0, 0];
  private targetGearAngles = [0, 0];
  private raf = 0;

  constructor(parent: HTMLElement, private host: GlobeRollHost) {
    this.edgeSvg = svgElement("svg");
    this.edgeSvg.addClass("fy-globe-roll-edge");
    this.edgeSvg.setAttribute("viewBox", "0 0 1000 1000");
    this.edgeSvg.setAttribute("aria-hidden", "true");
    this.edgeArc = svgElement("path");
    this.edgeArc.addClass("fy-globe-roll-arc");
    this.edgeTeeth = svgElement("g");
    this.edgeSvg.appendChild(this.edgeArc);
    this.edgeSvg.appendChild(this.edgeTeeth);
    parent.appendChild(this.edgeSvg);

    this.element = parent.createDiv({ cls: "fy-globe-roll" });
    this.element.setAttribute("aria-hidden", "true");
    for (const [gearIndex, direction, label] of [[0, 1, "球体逆时针回正"], [1, -1, "球体顺时针回正"]] as const) {
      const button = this.element.createEl("button", { cls: "fy-globe-roll-button", type: "button" });
      const gear = svgElement("svg");
      gear.addClass("fy-globe-roll-gear");
      gear.setAttribute("viewBox", "0 0 100 100");
      gear.setAttribute("aria-hidden", "true");
      const rotor = svgElement("g");
      rotor.addClass("fy-globe-roll-rotor");
      const body = svgElement("path");
      body.addClass("fy-globe-roll-body");
      body.setAttribute("d", gearPath());
      rotor.appendChild(body);
      gear.appendChild(rotor);
      button.appendChild(gear);
      const hub = button.createSpan({ cls: "fy-globe-roll-hub" });
      setIcon(hub, direction === 1 ? "rotate-ccw" : "rotate-cw");
      hub.createSpan({ cls: "fy-globe-roll-label", text: direction === 1 ? "逆" : "顺" });
      button.setAttribute("aria-label", label);
      button.title = `${label}；单击 15°，长按连续旋转`;
      button.addEventListener("pointerdown", (event) => this.onDown(event, direction, gearIndex), { signal: this.abort.signal });
      button.addEventListener("pointermove", (event) => this.onMove(event), { signal: this.abort.signal });
      button.addEventListener("pointerup", (event) => this.onUp(event), { signal: this.abort.signal });
      button.addEventListener("pointercancel", () => this.stop(), { signal: this.abort.signal });
      button.addEventListener("lostpointercapture", () => this.stop(), { signal: this.abort.signal });
      button.addEventListener("click", (event) => {
        if (event.detail === 0) this.rotate(direction, 15, gearIndex);
      }, { signal: this.abort.signal });
      this.buttons.push(button);
    }
    window.addEventListener("blur", () => this.stop(), { signal: this.abort.signal });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.stop();
    }, { signal: this.abort.signal });
    this.sync();
  }

  rotate(direction: -1 | 1, degrees: number, gearIndex = direction === 1 ? 0 : 1): void {
    if (!this.host.state().globeActive) return;
    this.targetGlobeAngle += direction * degrees;
    this.targetGearAngles[gearIndex] += direction * degrees;
    const pitchRatio = this.metrics
      ? ((GLOBE_ROLL_GEAR_OUTER / 100) * this.gearSize) / this.metrics.edgePitchRadius
      : GLOBE_ROLL_GEAR_OUTER / 492;
    this.targetEdgePhase += -direction * degrees * pitchRatio;
    if (!this.raf) this.raf = requestAnimationFrame(() => this.tick());
  }

  sync(): void {
    const state = this.host.state();
    const layout = globeRollLayout(state);
    const key = `${state.globeActive ? 1 : 0}|${state.exporting ? 1 : 0}|${state.w}|${state.h}|${state.zoom.toFixed(3)}`;
    if (key === this.key) return;
    this.key = key;
    this.gearSize = layout.gearSize;
    if (!layout.visible) this.stop();
    this.element.hidden = !layout.visible;
    this.edgeSvg.style.display = layout.visible ? "" : "none";
    this.element.setAttribute("aria-hidden", layout.visible ? "false" : "true");
    this.element.style.left = `${layout.left}px`;
    this.element.style.top = `${layout.top}px`;
    this.element.style.width = `${layout.width}px`;
    this.element.style.height = `${layout.height}px`;
    this.element.style.setProperty("--fy-roll-gap", `${layout.gap}px`);
    this.edgeSvg.style.left = `${layout.edgeLeft}px`;
    this.edgeSvg.style.top = `${layout.edgeTop}px`;
    this.edgeSvg.style.width = `${layout.edgeSize}px`;
    this.edgeSvg.style.height = `${layout.edgeSize}px`;
    this.rebuildEdgeGear(layout.scale);
  }

  private rebuildEdgeGear(scale: number): void {
    const state = this.host.state();
    const radius = (256 * 2 ** state.zoom) / (2 * Math.PI);
    const metrics = edgeGearMetrics(radius, scale);
    this.metrics = metrics;
    this.edgeTeeth.replaceChildren();
    this.toothElements = [];
    for (let i = 0; i < metrics.count; i++) {
      const tooth = svgElement("path");
      tooth.addClass("fy-globe-roll-tooth");
      tooth.setAttribute("d", metrics.toothPath);
      this.edgeTeeth.appendChild(tooth);
      this.toothElements.push(tooth);
    }
    const a0 = (-GLOBE_ROLL_ARC_SPAN / 2) * (Math.PI / 180);
    const a1 = (GLOBE_ROLL_ARC_SPAN / 2) * (Math.PI / 180);
    this.edgeArc.setAttribute(
      "d",
      `M${500 + Math.cos(a0) * EDGE_ARC_RADIUS},${500 + Math.sin(a0) * EDGE_ARC_RADIUS} ` +
        `A${EDGE_ARC_RADIUS},${EDGE_ARC_RADIUS} 0 0 1 ` +
        `${500 + Math.cos(a1) * EDGE_ARC_RADIUS},${500 + Math.sin(a1) * EDGE_ARC_RADIUS}`,
    );
    this.apply();
  }

  private apply(): void {
    const metrics = this.metrics;
    if (metrics) {
      for (let i = 0; i < this.toothElements.length; i++) {
        const angle = edgeToothAngle(i, metrics, this.edgePhase);
        const rad = (angle * Math.PI) / 180;
        const radius = EDGE_ARC_RADIUS + metrics.toothHeight / 2 - 1.5;
        const x = 500 + Math.cos(rad) * radius;
        const y = 500 + Math.sin(rad) * radius;
        const tooth = this.toothElements[i];
        tooth.setAttribute("transform", `translate(${x} ${y}) rotate(${angle})`);
        tooth.setAttribute("opacity", edgeToothOpacity(angle).toFixed(3));
      }
    }
    this.buttons.forEach((button, index) => {
      const rotor = button.querySelector(".fy-globe-roll-rotor");
      if (rotor) (rotor as SVGGElement).style.transform = `rotate(${this.gearAngles[index]}deg)`;
    });
  }

  private tick(): void {
    const current = [this.globeAngle, this.edgePhase, this.gearAngles[0], this.gearAngles[1]];
    const target = [this.targetGlobeAngle, this.targetEdgePhase, this.targetGearAngles[0], this.targetGearAngles[1]];
    const next = current.map((value, index) => {
      const delta = target[index] - value;
      return Math.abs(delta) < 0.02 ? target[index] : value + delta * 0.24;
    });
    const globeDelta = next[0] - current[0];
    if (Math.abs(globeDelta) > 0.0001) this.host.rollFrame(globeDelta);
    [this.globeAngle, this.edgePhase, this.gearAngles[0], this.gearAngles[1]] = next;
    this.apply();
    if (next.some((value, index) => Math.abs(value - target[index]) >= 0.02)) {
      this.raf = requestAnimationFrame(() => this.tick());
    } else {
      this.raf = 0;
    }
  }

  private onDown(event: PointerEvent, direction: -1 | 1, gearIndex: number): void {
    if (event.button !== 0 || this.press) return;
    event.preventDefault();
    event.stopPropagation();
    const button = event.currentTarget as HTMLButtonElement;
    try { button.setPointerCapture(event.pointerId); } catch {}
    const press: PressState = {
      pointerId: event.pointerId,
      direction,
      gearIndex,
      startX: event.clientX,
      startY: event.clientY,
      cancelled: false,
      holding: false,
      delay: 0,
      repeat: 0,
    };
    this.press = press;
    button.addClass("is-driving");
    press.delay = window.setTimeout(() => {
      if (this.press !== press || press.cancelled) return;
      press.holding = true;
      this.rotate(press.direction, 3.6, press.gearIndex);
      press.repeat = window.setInterval(() => {
        if (this.press === press && !press.cancelled) this.rotate(press.direction, 3.6, press.gearIndex);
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
    if (click) this.rotate(press.direction, 15, press.gearIndex);
  }

  private stop(): void {
    const press = this.press;
    this.press = null;
    this.buttons.forEach((button) => button.removeClass("is-driving"));
    if (!press) return;
    window.clearTimeout(press.delay);
    window.clearInterval(press.repeat);
  }

  dispose(): void {
    this.stop();
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.abort.abort();
    this.element.remove();
    this.edgeSvg.remove();
  }
}
