/** 首次使用的三步教练层：不挡地图，只标一个控件 + 一张纸面说明卡。
 *  只负责画和步进；“什么时候该出现”由 mapView 决定。 */

export interface TourRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface FirstRunStep {
  kicker: string;
  title: string;
  body: string;
  /** 返回视口坐标；null = 这一步没有可标记的目标，只显示卡片 */
  rect: () => TourRect | null;
  /** 卡片相对目标的位置；auto 会优先放下面，放不下放上面 */
  placement?: "top" | "bottom" | "auto";
}

export interface FirstRunTourOptions {
  parent: HTMLElement;
  steps: FirstRunStep[];
  onDone: () => void;
}

export class FirstRunTour {
  private root: HTMLElement;
  private ring: HTMLElement;
  private card: HTMLElement;
  private idx = 0;
  private raf = 0;
  private readonly steps: FirstRunStep[];

  constructor(private opts: FirstRunTourOptions) {
    this.steps = opts.steps;
    this.root = opts.parent.createDiv({ cls: "fy-tour" });
    this.root.setAttr("aria-hidden", "false");
    this.ring = this.root.createDiv({ cls: "fy-tour-ring" });
    this.card = this.root.createDiv({ cls: "fy-tour-card" });
    this.render();
    this.place();
    this.raf = requestAnimationFrame(() => this.follow());
  }

  private follow() {
    this.raf = 0;
    if (!this.root.isConnected) return;
    this.place();
    this.raf = requestAnimationFrame(() => this.follow());
  }

  private render() {
    const s = this.steps[this.idx];
    const n = this.steps.length;
    const last = this.idx === n - 1;
    this.card.innerHTML = `
      <div class="k">${escapeHtml(s.kicker)} <em>${String(this.idx + 1).padStart(2, "0")} / ${String(n).padStart(2, "0")}</em></div>
      <div class="t">${escapeHtml(s.title)}</div>
      <div class="b">${escapeHtml(s.body)}</div>
      <div class="a">
        <button class="skip" data-tour-skip>跳过</button>
        <span class="dots">${this.steps.map((_, i) => `<i class="${i === this.idx ? "on" : ""}"></i>`).join("")}</span>
        <button class="next" data-tour-next>${last ? "开始使用" : "下一步"}</button>
      </div>`;
    this.card.querySelector("[data-tour-next]")?.addEventListener("click", () => this.next());
    this.card.querySelector("[data-tour-skip]")?.addEventListener("click", () => this.finish());
    this.place();
  }

  private place() {
    const s = this.steps[this.idx];
    const rect = s.rect?.() ?? null;
    const parent = this.opts.parent.getBoundingClientRect();
    if (!rect) {
      this.ring.addClass("is-off");
      this.card.style.left = Math.max(12, parent.width / 2 - 170) + "px";
      this.card.style.top = "24%";
      return;
    }
    // rect 是视口坐标 → 教练层在 parent 内绝对定位
    const left = rect.left - parent.left;
    const top = rect.top - parent.top;
    this.ring.removeClass("is-off");
    this.ring.style.left = Math.max(0, left - 6) + "px";
    this.ring.style.top = Math.max(0, top - 6) + "px";
    this.ring.style.width = Math.max(8, rect.width + 12) + "px";
    this.ring.style.height = Math.max(8, rect.height + 12) + "px";
    const cardW = 340;
    const cx = Math.min(Math.max(8, left + rect.width / 2 - cardW / 2), Math.max(8, parent.width - cardW - 8));
    const below = top + rect.height + 14;
    const above = top - 180;
    const placement = s.placement === "auto" || !s.placement ? (below + 180 < parent.height ? "bottom" : "top") : s.placement;
    this.card.style.left = cx + "px";
    this.card.style.top = Math.max(8, placement === "top" ? above : below) + "px";
  }

  private next() {
    if (this.idx >= this.steps.length - 1) {
      this.finish();
      return;
    }
    this.idx++;
    this.render();
  }

  private finish() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.root.remove();
    this.opts.onDone();
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.root.remove();
  }
}

function escapeHtml(s: string): string {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
}
