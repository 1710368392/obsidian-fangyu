/** 画布上的文字编辑框：只管「所见即所得的变换」——
 *  打字改内容、拖动改位置、四角等比缩放、左右手柄改折行宽。
 *  样式数值（字号/字体/描边/阴影…）走工具坞的属性面板，不在这儿挤。
 *
 *  编辑期间画布跳过这条素材（mapView.editingTextId），框本身就是实时预览，
 *  排版用 src/show/textLayout 的同一份算法，保证松手后折行不变。 */

import type { TextMaterial } from "../core/scene/types";
import { boxOf, layoutText, makeMeasurer, textPaintOf } from "../show/textLayout";

export interface TextOverlayHost {
  /** 编辑框挂进这个盒子（相对定位，覆盖在画布上） */
  container(): HTMLElement | null;
  /** 画布 → 容器 的偏移（画布可能不是从容器的 0,0 开始） */
  offset(): { x: number; y: number };
  /** 锚点在画布局部坐标里的位置 */
  anchorOf(t: TextMaterial): { x: number; y: number };
  /** 容器坐标 → 锚点（屏幕 = 0..1；地图 = 经纬度），按素材自己的锚定方式反算 */
  unanchor(t: TextMaterial, x: number, y: number): { x: number; y: number };
  unit(): number;
  /** 跟 drawStoryTexts 一致的自动折行宽度 */
  autoWidth(): number;
  /** 拖动过程中的实时值（不写盘） */
  preview(t: TextMaterial): void;
  /** 松手 / 失焦：写回故事笔记 */
  commit(t: TextMaterial): void;
  /** 位置变了要重画（画布本身在编辑期不画这条，但地图移动时要跟着走） */
  redraw(): void;
}

const MIN_SIZE = 0.2;
const MIN_W = 24;

export class TextEditOverlay {
  private el: HTMLElement | null = null;
  private body: HTMLElement | null = null;
  private working: TextMaterial | null = null;
  private mode: "idle" | "pick" | "edit" = "idle";
  private drag: null | {
    kind: "move" | "corner" | "width";
    x0: number;
    y0: number;
    start: TextMaterial;
    anchor: { x: number; y: number };
    boxW: number;
    corner: number;   // 位掩码：1 左 / 2 右 / 4 上 / 8 下
  } = null;

  constructor(private host: TextOverlayHost) {}

  get active(): boolean {
    return this.mode !== "idle";
  }

  /** 演出台选中某条文字 → 画布上先给它一个「可点」的轮廓。 */
  select(t: TextMaterial | null): void {
    if (!t) { this.close(); return; }
    this.working = { ...t };
    this.mode = "pick";
    this.render();
  }

  /** 进入编辑：露出手柄 + 可以打字。 */
  enter(): void {
    if (!this.working || this.mode === "idle") return;
    this.mode = "edit";
    this.render();
    this.body?.focus();
  }

  close(discard = true): void {
    const commit = this.mode === "edit" && !!this.working && !discard;
    const t = this.working;
    // 先摘标记、后拆 DOM：el.remove() 会同步补发一次 contenteditable 的 blur，
    // 那时 mode/body 还在，它就替我们「提交」了一次。切场一定要关框，
    // 于是上一场的字号被写进了刚切过来的那篇笔记里。
    this.mode = "idle";
    this.body = null;
    this.el?.remove();
    this.el = null;
    this.working = null;
    this.drag = null;
    if (commit && t) this.host.commit(t);
    // 编辑期画布故意跳过这条文字；不收尾重画一次，Esc 之后它会直接从画面上消失
    this.host.redraw();
  }

  /** 地图平移 / 缩放后跟着走（画布每帧调一次） */
  sync(): void {
    if (this.mode !== "idle" && this.working) this.place();
  }

  private paint(): { paint: ReturnType<typeof textPaintOf>; lines: string[]; box: { w: number; h: number } } | null {
    if (!this.working) return null;
    const u = this.host.unit();
    const t = this.working;
    const paint = textPaintOf(t, u, this.host.autoWidth(), "");
    const measure = makeMeasurer(paint);
    const lines = layoutText(t.text, paint, measure);
    return { paint, lines, box: boxOf(lines, paint, measure) };
  }

  /** 盒子尺寸 = 折行宽（写了框宽就用框宽，否则贴字）；位置按锚点 + 对齐摆放。 */
  private geom(): { left: number; top: number; w: number; h: number; ax: number; ay: number } | null {
    const g = this.paint();
    if (!g || !this.working) return null;
    const off = this.host.offset();
    const a = this.host.anchorOf(this.working);
    const w = this.working.w ? g.paint.maxW : Math.max(24, g.box.w);
    const h = Math.max(g.paint.fontPx, g.box.h);
    const left = this.working.align === "left" ? a.x : this.working.align === "right" ? a.x - w : a.x - w / 2;
    return { left: left + off.x, top: a.y - h / 2 + off.y, w, h, ax: a.x + off.x, ay: a.y + off.y };
  }

  private place(): void {
    const gm = this.geom();
    if (!gm || !this.el) return;
    // 取整一律朝外。贴字（没写框宽）时再留 1px 余量：量字器给的是文字 advance，
    // 向内取整会短掉不到 1px，DOM 就把最后一个字折到第二行，而框高只有一行——
    // 拉伸过程中「字莫名其妙丢一个」就是这么来的。写了框宽时不加余量，
    // 加了会让 DOM 比画布多容纳一个字，编辑看到的行和成片里的行就对不上。
    const slack = this.working?.w ? 0 : 1;
    this.el.style.left = Math.floor(gm.left) + "px";
    this.el.style.top = Math.floor(gm.top) + "px";
    this.el.style.width = Math.ceil(gm.w + slack) + "px";
    this.el.style.height = Math.ceil(gm.h + slack) + "px";
  }

  private render(): void {
    const gm = this.geom();
    const g = this.paint();
    if (!gm || !g || !this.working) return;
    const root = this.host.container();
    if (!root) return;
    if (!this.el) {
      this.el = document.createElement("div");
      this.el.className = "fy-tx-edit";
      // 双击＝进打字态（画布上、框上都算）；单击只是选中，按住中间拖＝移动
      this.el.addEventListener("dblclick", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.enter();
      });
      root.appendChild(this.el);
    }
    const editing = this.mode === "edit";
    this.el.classList.toggle("is-edit", editing);
    this.el.classList.toggle("is-pick", !editing);
    const p = g.paint;
    this.el.style.setProperty("--tx", p.fill);
    // 换 innerHTML 会把旧盒子摘走，浏览器当场补发一次 blur；先把 this.body 摘干净，
    // 那次假失焦才不会被当成「用户点了别处」而把中间态写进笔记。
    const hadFocus = !!this.body && document.activeElement === this.body;
    this.body = null;
    this.el.innerHTML = `
      <div class="fy-tx-box">
        ${editing ? "" : g.lines.map((l) => `<div>${escapeHtml(l)}</div>`).join("")}
      </div>
      ${`<button class="th nw" data-th="5"></button><button class="th ne" data-th="6"></button><button class="th sw" data-th="9"></button><button class="th se" data-th="10"></button><button class="th w" data-th="16"></button><button class="th e" data-th="32"></button>`}
    `;
    const boxEl = this.el.querySelector(".fy-tx-box") as HTMLElement | null;
    if (boxEl) {
      // 字体栈里带双引号（"Songti SC"），拼进 innerHTML 的 style="…" 会在第一个引号处截断，
      // font / 行高 / 颜色 / 描边 / 底衬全丢，框里的字永远吃继承字号——拖角放大只动框不动字。
      // cssText 是属性赋值，不经过 HTML 解析，引号随它去。
      boxEl.style.cssText =
        `font:${p.italic ? "italic " : ""}${p.weight} ${p.fontPx}px ${p.fontCss};` +
        `line-height:${p.lineH}px;letter-spacing:${p.trackPx}px;text-align:${p.align};` +
        `color:${p.fill};opacity:${p.opacity}` +
        (p.bg ? `;background:${p.bg}` : "") +
        (p.stroke ? `;-webkit-text-stroke:${p.stroke.width}px ${p.stroke.color}` : "") +
        (p.shadow ? `;text-shadow:${p.shadow.x}px ${p.shadow.y}px ${p.shadow.blur}px ${p.shadow.color}` : "");
    }
    if (editing) {
      const box = boxEl;
      if (box) {
        box.setAttribute("contenteditable", "plaintext-only");
        box.textContent = this.working?.text ?? "";
        box.addEventListener("input", () => this.onInput(box.textContent ?? ""));
        box.addEventListener("keydown", (e) => {
          const k = e as KeyboardEvent;
          if (k.key === "Escape") {
            k.stopPropagation();
            this.close(true);   // Esc = 取消：不提交，把这次编辑整个丢掉（点别处才算落定）
          }
        });
        box.addEventListener("blur", () => {
          // 只认「当前这个盒子」的失焦：render() 换掉的旧盒子补发的那一次不算
          if (box !== this.body) return;
          this.blur();
        });
        this.body = box;
        if (hadFocus) box.focus();   // 拖角 / 改样式会重渲染，别把用户的光标踢出去
      }
    } else {
      this.body = null;
    }
    this.place();
  }

  /** 供宿主调用：把编辑框上的指针事件接过来。 */
  onPointerDown(ev: PointerEvent): boolean {
    if (!this.el || !this.working) return false;
    const t = ev.target as HTMLElement;
    if (!this.el.contains(t)) return false;
    ev.preventDefault();
    ev.stopPropagation();
    if (t.dataset.th) {
      // 位掩码：1 左 / 2 右 / 4 上 / 8 下（四角 = 两个位），16 = 左手柄改宽、32 = 右手柄改宽
      const th = Number(t.dataset.th);
      this.beginDrag(ev, th & 16 || th & 32 ? "width" : "corner", th);
      return true;
    }
    if (this.mode === "pick") {
      // 选中态下单击不再直接进打字：按住中间拖＝移动素材，要改字请双击
      this.beginDrag(ev, "move", 0);
      return true;
    }
    if (t.closest(".fy-tx-box")) return true;   // 打字区，交给 contenteditable
    this.beginDrag(ev, "move", 0);
    return true;
  }

  private beginDrag(ev: PointerEvent, kind: "move" | "corner" | "width", corner: number): void {
    if (!this.working) return;
    const gm = this.geom();
    const g = this.paint();
    if (!gm || !g) return;
    const start: TextMaterial = { ...this.working };
    this.drag = { kind, x0: ev.clientX, y0: ev.clientY, start, anchor: { x: gm.ax, y: gm.ay }, boxW: gm.w, corner };
    const move = (e: PointerEvent) => this.onDragMove(e);
    const up = (e: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      this.drag = null;
      if (this.working) this.host.commit(this.working);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  private onDragMove(ev: PointerEvent): void {
    const d = this.drag;
    if (!d || !this.working) return;
    const dx = ev.clientX - d.x0;
    const dy = ev.clientY - d.y0;
    const u = this.host.unit();
    if (d.kind === "move") {
      const a = this.host.unanchor(this.working, d.anchor.x + dx - this.host.offset().x, d.anchor.y + dy - this.host.offset().y);
      this.working = { ...this.working, x: a.x, y: a.y };
    } else if (d.kind === "width") {
      const right = (d.corner & 32) !== 0;
      const base = d.start.w ? d.start.w * u : d.boxW;
      const next = Math.max(MIN_W, base + (right ? dx : -dx));
      this.working = { ...this.working, w: Math.round((next / u) * 1000) / 1000 };
    } else {
      // 四角：沿「拖角方向」的投影等比缩放（对角相加会互相抵消），字号和框宽一起变
      const sx = (d.corner & 2) !== 0 ? 1 : -1;
      const sy = (d.corner & 8) !== 0 ? 1 : -1;
      const along = (dx * sx + dy * sy) / Math.SQRT2;
      const span = Math.max(60, d.boxW / 2 + (d.start.size || 1) * 24);
      const ratio = Math.max(0.2, 1 + along / span);
      // 只封下限，不封上限：放大到超出窗口是允许的（用户拍板），
      // 贴字不折行，所以再大也还是同一行。
      const size = clampNum(d.start.size * ratio, MIN_SIZE, Number.POSITIVE_INFINITY);
      const scale = size / (d.start.size || 1);
      this.working = {
        ...this.working,
        size: Math.round(size * 1000) / 1000,
        w: d.start.w ? Math.round(d.start.w * scale * 1000) / 1000 : undefined,
      };
    }
    this.render();
    this.host.preview(this.working);
  }

  /** 打字改内容（编辑框里 input 事件转过来） */
  onInput(text: string): void {
    if (!this.working) return;
    this.working = { ...this.working, text };
    this.place();
    this.host.preview(this.working);
  }

  blur(): void {
    // 按手柄时 pointerdown 的 preventDefault 会让 contenteditable 失焦，
    // 这时候不能提交：否则框会退回待点状态，手柄被拆掉，拖拽直接废掉
    if (this.drag) return;
    if (this.mode === "edit" && this.working) this.host.commit(this.working);
  }
}

function clampNum(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function escapeHtml(s: string): string {
  return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
}
