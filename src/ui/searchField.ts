import { setIcon } from "obsidian";

/** 搜索框（刻度尺式）。2026-10-26 用户在 `工作区/方舆-搜索框预览.html` 五方案里选定 C：
 *  放大镜内嵌 + 命中计数 `n / N` + ↑↓ 逐个跳转 + 一条与底部时间轴同款的刻度带。
 *
 *  组件只管输入、计数显示与跳转手势；**过滤逻辑与「谁算命中」一律留在调用方**，
 *  因为三处的匹配字段不同（层名 / 笔刷名+组 / 标题+路径）。
 *  调用方每次重算命中后回灌 report()，跳到位后回灌 setPos()。
 */
export interface SearchField {
  el: HTMLElement;
  input: HTMLInputElement;
  value(): string;
  /** 重渲染后回填当前查询词（不触发 onChange，避免递归重绘） */
  setValue(q: string): void;
  /** hits = 命中数，total = 候选总数；有查询词时才显示计数与刻度 */
  report(hits: number, total: number): void;
  /** 当前停在第几个命中（0 基） */
  setPos(pos: number, hits: number): number | null;
  focus(): void;
}

export interface SearchFieldOpts {
  placeholder: string;
  /** 刻度带格数，默认 20 */
  ticks?: number;
  /** 类名前缀钩子：三处宿主样式不同（面板 / 工作室 / 弹窗） */
  cls?: string;
  onChange: (q: string) => void;
  onStep?: (dir: 1 | -1) => void;
  /** 不渲染 ↑↓ 跳转按钮（图层面板这类候选很少的场景；键盘 ↑↓ 仍可用） */
  noStep?: boolean;
  /** 两段式 Esc 的第二段：框里已无字时再按 Esc 才回调（图层面板失焦 / 弹窗关闭） */
  onEscape?: () => void;
}

export function makeSearchField(parent: HTMLElement, opts: SearchFieldOpts): SearchField {
  const ticks = opts.ticks ?? 20;
  const el = parent.createDiv({ cls: "fy-srch" + (opts.cls ? " " + opts.cls : "") });
  const box = el.createDiv({ cls: "fy-srch-box" });
  const ico = box.createSpan({ cls: "fy-srch-ico" });
  setIcon(ico, "search");
  const input = box.createEl("input", {
    cls: "fy-srch-input",
    attr: { type: "text", placeholder: opts.placeholder, spellcheck: "false" },
  });
  // 候选很少的场景（图层面板只有几个层）不需要逐个跳：↑↓ 两个按钮不渲染。
  // 命中计数（n / N）留着——搜索时仍有信息量；空计数靠 CSS :empty 收成 0 宽，
  // 免得输入框右侧空出 34px 白条。键盘 ↑↓ 依然可用。
  const nav = box.createDiv({ cls: "fy-srch-nav" });
  const hit = nav.createSpan({ cls: "fy-srch-hit" });
  const prev = opts.noStep ? null : nav.createEl("button", { cls: "fy-srch-step", attr: { title: "上一个命中（↑）" } });
  if (prev) setIcon(prev, "chevron-up");
  const next = opts.noStep ? null : nav.createEl("button", { cls: "fy-srch-step", attr: { title: "下一个命中（↓）" } });
  if (next) setIcon(next, "chevron-down");
  const ruler = el.createDiv({ cls: "fy-srch-ruler" });
  for (let i = 0; i < ticks; i++) ruler.createEl("i");

  let cur = 0;
  let lastHits = 0;
  let lastTotal = 0;
  const cells = Array.from(ruler.children) as HTMLElement[];

  const refresh = () => {
    const q = input.value.trim();
    if (!q) {
      hit.textContent = "";
      // Obsidian 的 removeClass 不认空格分隔的多 token，必须一个个来
      el.removeClass("has-q");
      el.removeClass("is-zero");
      cells.forEach((c) => c.removeClass("lit"));
      return;
    }
    el.addClass("has-q");
    el.toggleClass("is-zero", lastHits === 0);
    hit.textContent = `${lastHits ? cur + 1 : 0} / ${lastHits}`;
    // 刻度带：亮的格数 = 命中占候选总数的比例（至少亮 1 格，全命中则全亮）
    const lit = lastHits > 0 ? Math.min(cells.length, Math.max(1, Math.round((lastHits / Math.max(1, lastTotal)) * cells.length))) : 0;
    cells.forEach((c, i) => c.toggleClass("lit", i < lit));
  };

  input.oninput = () => {
    cur = 0;
    opts.onChange(input.value);
    if (input.value.trim() === "") refresh();
  };
  input.onkeydown = (ev) => {
    // 面板嵌在地图视图里，按键不拦就会被全局快捷键（空格播放 / 方向键步进）吃掉
    ev.stopPropagation();
    if (ev.key === "Escape") {
      ev.preventDefault();
      // 两段式 Esc：有字先清空，已空才交给宿主（图层面板失焦 / 弹窗关闭）
      if (input.value) {
        input.value = "";
        cur = 0;
        opts.onChange("");
        refresh();
      } else {
        opts.onEscape?.();
      }
    } else if (ev.key === "ArrowDown") {
      ev.preventDefault();
      opts.onStep?.(1);
    } else if (ev.key === "ArrowUp") {
      ev.preventDefault();
      opts.onStep?.(-1);
    }
  };
  if (prev) prev.onclick = () => opts.onStep?.(-1);
  if (next) next.onclick = () => opts.onStep?.(1);

  return {
    el,
    input,
    value: () => input.value,
    setValue: (q) => {
      input.value = q;
      if (q.trim()) opts.onChange(q);
      refresh();
    },
    report: (hits, total) => {
      lastHits = hits;
      lastTotal = total;
      if (cur >= hits) cur = hits > 0 ? hits - 1 : 0;
      refresh();
    },
    setPos: (pos, hits) => {
      if (!hits) return null;
      cur = Math.max(0, Math.min(hits - 1, pos));
      lastHits = hits;
      refresh();
      return cur;
    },
    focus: () => input.focus(),
  };
}

/** 在「已经过滤好、顺序即视觉顺序」的命中元素里循环跳位。
 *  返回新的 0 基下标；列表为空返回 -1。调用方在 onGo 里做滚动与高亮。 */
export function stepHits(list: HTMLElement[], dir: 1 | -1, cur: number, onGo: (el: HTMLElement, i: number) => void): number {
  if (!list.length) return -1;
  const n = list.length;
  const i = ((cur + dir) % n + n) % n;
  onGo(list[i], i);
  return i;
}
