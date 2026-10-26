/** 竖轨滚动指示（V1，2026-10-26 用户在预览器里选定）。
 *
 *  为什么不用原生滚动条：原生条会吃掉内容宽，右对齐的「程度条 + 计数」整列被推走
 *  （实测 12px）。这里改成——原生条隐藏，画一条**覆盖层**竖轨在滚动盒右缘的
 *  10px 带上：竖基线 + 向内梳齿（短 4 / 长 8px）+ 垂直于基线的横播放头
 *  （20×9，向左出头 10px；常态蓝、碰到/拖动转丹朱）。
 *  这 10px 由 CSS 从滚动容器的右内边距里**预留**出来（styles.css「轨带预留」），
 *  所以梳齿与基线底下的内容是空的；播放头按用户 2026-10-27 选的 B 方案出头，
 *  会压过行尾 4px（不牺牲名字宽度，这是明码标价的代价）。
 *
 *  ★ 不跑常驻 rAF：本项目的血泪规矩是「一切 rAF 循环必须守 isViewActive()」，
 *    后台视图的常驻循环会把主线程打满。所以更新只挂在
 *    scroll / pointer / ResizeObserver 上，重渲染后由调用方 poke 一次 sync()。
 */
const HEAD_H = 9;

export interface ScrollRail {
  /** 轨元素本体（挂在最近的定位祖先上，不在 scroller 里面） */
  el: HTMLElement;
  sync(): void;
  destroy(): void;
}

/** 给一个滚动容器挂竖轨。重复调用同一个元素是安全的（先拆后建）。 */
export function ensureScrollRail(scroller: HTMLElement): ScrollRail | null {
  const prev = (scroller as any).__fyRail;
  if (prev) (prev as ScrollRail).destroy();
  if (!scroller.querySelector) return null;

  const rail = document.createElement("div");
  rail.className = "fy-vrail";
  const comb = document.createElement("div");
  comb.className = "fy-vcomb";
  const base = document.createElement("div");
  base.className = "fy-vbase";
  const head = document.createElement("div");
  head.className = "fy-vhead";
  rail.append(comb, base, head);

  let raf = 0;
  // 轨挂在「滚动容器的定位祖先」上。注意不能用 rail.offsetParent —— 那时 rail 还没入 DOM，
  // 它是 null，会把轨一路挂到 <body> 上：既跑到窗口右缘，又拿不到 .fangyu-view 的 --fy-* 令牌。
  const host = () => (scroller.offsetParent as HTMLElement | null) || scroller.parentElement || document.body;
  const sync = () => {
    const parent = host();
    if (rail.parentElement !== parent) parent.appendChild(rail);
    const sr = scroller.getBoundingClientRect();
    const pr = parent.getBoundingClientRect();
    const h = Math.round(sr.height);
    // 横向贴宿主内右缘（CSS 的 right:0）；内容侧由「轨带预留」让出同样宽的
    // 右内边距，所以轨永远落在空白带里，不会盖住行尾的图标或数字
    rail.style.top = Math.round(sr.top - pr.top) + "px";
    rail.style.height = h + "px";
    const max = scroller.scrollHeight - scroller.clientHeight;
    rail.classList.toggle("is-on", max > 2);
    if (max <= 2) return;
    rail.style.setProperty("--fy-vrail-t", Math.round((scroller.scrollTop / max) * (h - HEAD_H)) + "px");
  };
  // 同一帧内多次触发只算一次（scroll + RO + 重渲染会连着来）
  const queue = () => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      sync();
    });
  };

  const onDown = (ev: PointerEvent) => {
    ev.preventDefault();
    head.classList.add("is-drag");
    head.setPointerCapture?.(ev.pointerId);
    const rr = rail.getBoundingClientRect();
    const max = scroller.scrollHeight - scroller.clientHeight;
    const move = (e: PointerEvent) => {
      const t = Math.max(0, Math.min(rr.height - HEAD_H, e.clientY - rr.top - HEAD_H / 2));
      scroller.scrollTop = Math.round((t / Math.max(1, rr.height - HEAD_H)) * max);
      sync();
    };
    const up = () => {
      head.classList.remove("is-drag");
      head.removeEventListener("pointermove", move);
      head.removeEventListener("pointerup", up);
      head.removeEventListener("pointercancel", up);
    };
    head.addEventListener("pointermove", move);
    head.addEventListener("pointerup", up);
    head.addEventListener("pointercancel", up);
  };
  head.addEventListener("pointerdown", onDown);
  scroller.addEventListener("scroll", queue, { passive: true });

  let ro: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    ro = new ResizeObserver(queue);
    ro.observe(scroller);
    if (scroller.firstElementChild) ro.observe(scroller.firstElementChild);
  }
  sync();

  const api: ScrollRail = {
    el: rail,
    sync, // 调用方（重渲染后）要立刻算一次，别排到下一帧
    destroy: () => {
      if (raf) cancelAnimationFrame(raf);
      scroller.removeEventListener("scroll", queue);
      head.removeEventListener("pointerdown", onDown);
      ro?.disconnect();
      rail.remove();
      delete (scroller as any).__fyRail;
    },
  };
  (scroller as any).__fyRail = api;
  return api;
}

/** 扫一遍根节点，给所有该挂轨的滚动容器挂上（幂等：已挂过的只补一次 sync） */
export function ensureRailsIn(root: HTMLElement | null, selectors = ".fy-layers, .fy-flybody, .fy-dockbody, .fy-pick-list") {
  if (!root) return;
  root.querySelectorAll<HTMLElement>(selectors).forEach((el) => {
    // 只给真能滚的容器挂轨：图层浮窗的 .fy-flybody 其实是 overflow:hidden，
    // 真滚的是里面的 .fy-layers —— 两个都挂会出现一条永远不显示的废轨
    const oy = getComputedStyle(el).overflowY;
    if (oy !== "auto" && oy !== "scroll") return;
    if ((el as any).__fyRail) (el as any).__fyRail.sync();
    else ensureScrollRail(el);
  });
}

/** 改了列表内容（过滤 / 折叠）后补算一次：没挂轨就什么都不做，别在游离节点上建轨 */
export function syncScrollRail(scroller: HTMLElement | null) {
  if (!scroller) return;
  ((scroller as any).__fyRail as ScrollRail | undefined)?.sync();
}
