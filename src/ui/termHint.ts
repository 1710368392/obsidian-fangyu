/** 术语小注：时基 / 轨道 / 调度 / 运镜 / 聚焦 / 全部年代。
 *
 *  不新增文档页：文字旁一个 ?，点开一张纸片解释；Esc / 点别处收起。
 *  ? 由模板字符串（演出台）或 decorateTerm（状态栏 DOM）生成，点击统一走
 *  各根节点上的委托 —— 演出台每次 render() 都会重写 innerHTML，按钮不能自己挂监听。
 */

export type TermKey = "时基" | "轨道" | "调度" | "运镜" | "聚焦" | "全部年代";

interface TermInfo {
  body: string;
  note?: string;
}

export const TERMS: Record<TermKey, TermInfo> = {
  时基: {
    body: "整场演出的时间换算：1 秒等于多少年。",
    note: "改它只会同时改播放速度和秒数显示，素材的年代区间不动。写在故事笔记的 时基:。",
  },
  轨道: {
    body: "谱面上横着一行就是一轨，一条轨可以放多条素材。",
    note: "上面的轨压住下面的轨；上下拖素材可以换轨。演出台只保存有内容的轨。",
  },
  调度: {
    body: "整场演出的默认取景：上场哪些图层、聚焦哪里、镜头停在哪。",
    note: "每条文字素材可以单独覆盖调度；写在故事笔记的 调度:。",
  },
  运镜: {
    body: "一段镜头运动：从起景推到止景，按缓动曲线走。",
    note: "把运镜拖到谱面上，就能控制演出中什么时候推近、什么时候拉远。",
  },
  聚焦: {
    body: "只画选中地区，地图数据本身不受影响。",
    note: "点状态栏的「聚焦」可以选国家或省；点旁边的 × 回到全世界。",
  },
  全部年代: {
    body: "不按单一年份过滤，所有年代的标点、路线一起显示。",
    note: "在时间轴或年份框里填一个年份，就进入那一年；留空就回到全部年代。",
  },
};

export function isTermKey(v: unknown): v is TermKey {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(TERMS, v);
}

/** 演出台模板里用：一个内联的圆形 ? */
export function termHintHTML(term: TermKey): string {
  return `<button type="button" class="fy-term" data-term="${term}" title="${term}：点一下看解释" aria-label="解释：${term}">?</button>`;
}

/** 状态栏这类 DOM 构建处用：把已有的 button 装饰成 ? */
export function decorateTerm(el: HTMLElement, term: TermKey): HTMLElement {
  el.addClass("fy-term");
  el.setAttribute("data-term", term);
  el.setAttribute("aria-label", `解释：${term}`);
  el.title = `${term}：点一下看解释`;
  el.setText("?");
  return el;
}

let active: { card: HTMLElement; off: () => void } | null = null;

export function closeTermCard(): void {
  if (!active) return;
  const { card, off } = active;
  active = null;
  off();
  card.remove();
}

/** 在按钮旁打开解释卡；同一时间只留一张。 */
export function openTermCard(term: TermKey, anchor: HTMLElement): void {
  closeTermCard();
  const doc = anchor.ownerDocument;
  const win = doc.defaultView ?? window;
  const info = TERMS[term];

  const card = doc.createElement("div");
  card.className = "fy-term-card";
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-label", `${term}：解释`);

  const head = card.createDiv({ cls: "hd" });
  head.createSpan({ cls: "q", text: "?" });
  head.createSpan({ cls: "nm", text: term });
  const x = head.createEl("button", { cls: "x", text: "×" });
  x.setAttribute("aria-label", "关闭解释");
  card.createDiv({ cls: "bd", text: info.body });
  if (info.note) card.createDiv({ cls: "nt", text: info.note });
  card.createDiv({ cls: "tip", text: "Esc 或点空白处收起" });
  doc.body.appendChild(card);

  const vw = win.innerWidth || doc.documentElement.clientWidth;
  const vh = win.innerHeight || doc.documentElement.clientHeight;
  const r = anchor.getBoundingClientRect();
  const w = card.offsetWidth;
  const h = card.offsetHeight;
  const left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, vw - w - 8));
  let top = r.bottom + 8;
  if (top + h > vh - 8 && r.top - h - 8 >= 8) top = r.top - h - 8;
  card.style.left = `${Math.round(left)}px`;
  card.style.top = `${Math.round(Math.max(8, top))}px`;

  const onDown = (ev: Event) => {
    const t = ev.target as Node | null;
    if (t && (card.contains(t) || anchor.contains(t))) return;
    closeTermCard();
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    ev.stopPropagation();
    closeTermCard();
  };
  const onScroll = (ev: Event) => {
    if (ev.target instanceof Node && card.contains(ev.target)) return;
    closeTermCard();
  };
  const onResize = () => closeTermCard();
  x.onclick = (ev) => {
    ev.stopPropagation();
    closeTermCard();
  };
  doc.addEventListener("pointerdown", onDown, true);
  win.addEventListener("keydown", onKey, true);
  win.addEventListener("scroll", onScroll, true);
  win.addEventListener("resize", onResize);

  active = {
    card,
    off: () => {
      doc.removeEventListener("pointerdown", onDown, true);
      win.removeEventListener("keydown", onKey, true);
      win.removeEventListener("scroll", onScroll, true);
      win.removeEventListener("resize", onResize);
    },
  };
}

const wired = new WeakSet<HTMLElement>();

/** 在一个常驻根节点上挂一次委托；根内后续重绘出来的 ? 照样能点。 */
export function bindTermHints(root: HTMLElement): void {
  if (wired.has(root)) return;
  wired.add(root);
  root.addEventListener("click", (ev) => {
    const target = ev.target as HTMLElement | null;
    const btn = (target?.closest?.(".fy-term") ?? null) as HTMLElement | null;
    if (!btn || !root.contains(btn)) return;
    const term = btn.getAttribute("data-term");
    if (!isTermKey(term)) return;
    ev.preventDefault();
    ev.stopPropagation();
    openTermCard(term, btn);
  });
}
