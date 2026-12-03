/** 属性面板 · 任务工作台（方案 B）
 *
 *  不重写各类型的字段渲染——把已经生成的 DOM 节点搬进「身份条 + 三页签 + 编号任务卡」，
 *  事件监听器跟着节点走，不会丢。标点 / 路线 / 图层 / 演出对象共用这一层外壳。
 */

export type WorkbenchTab = "stage" | "look" | "data";

export interface WorkbenchMeta {
  kind: string;
  name: string;
  status: string;
  tab: WorkbenchTab;
  onTab: (t: WorkbenchTab) => void;
}

const TABS: Array<[WorkbenchTab, string]> = [
  ["stage", "场中"],
  ["look", "外观"],
  ["data", "数据"],
];

const CARDS: Array<[string, string, RegExp]> = [
  ["01", "它在这一场里吗", /本场|状态|关系|调度/],
  ["02", "什么时候出现", /时间|存在|区间|站点/],
  ["03", "它怎么动", /缓动|动画|关键帧|交战/],
];

function nodeTitle(el: HTMLElement): string {
  if (el.classList.contains("fy-props-sec")) return (el.textContent ?? "").trim();
  const sec = el.querySelector(":scope > .t, :scope > .k, :scope > .fy-props-label, :scope > .fy-props-sec, :scope > .fy-rs-group-h");
  if (sec) return (sec.textContent ?? "").trim();
  return (el.textContent ?? "").trim().slice(0, 16);
}

/** 显式页签优先：路线工作台把「身份/站点/结构」直接标成 data-wb-tab，
 *  避免标题里出现「站点」就被正则抢到「场中」去。 */
function tabOf(el: HTMLElement): WorkbenchTab {
  const t = el.dataset.wbTab;
  if (t === "stage" || t === "look" || t === "data") return t;
  return tabFor(nodeTitle(el));
}

function tabFor(title: string): WorkbenchTab {
  if (/本场|状态|时间|存在|区间|缓动|动画|关键帧|调度|站点|交战|关系|摘要/.test(title)) return "stage";
  if (/外观|位置|内容|入场|图标|颜色|形状|大小|透明|字号|显示名字|预览|权重|笔刷|风格|摘要/.test(title)) return "look";
  return "data";
}

/** 把演出台注入的整块检视器拆成原来的 section 节点，跟地图属性一起参与分组。 */
function unwrapShowBox(container: HTMLElement): void {
  for (const box of Array.from(container.querySelectorAll<HTMLElement>(".fy-props-show"))) {
    const inner = box.querySelector(".insp") ?? box;
    const nodes = Array.from(inner.children) as HTMLElement[];
    // 完整演出检视器外面还套了一层无类名的 showBox；节点要插在它的顶层祖先之前，
    // 否则 insertBefore(reference) 不是 container 的直接子节点会抛错，整块挂载失败。
    let anchor: HTMLElement = box;
    while (anchor.parentElement && anchor.parentElement !== container) anchor = anchor.parentElement;
    for (const n of nodes) {
      // 检视器自带的身份头与外层 `.fy-props-head` 重复，丢掉；字段节点全部保留
      if (n.classList.contains("ins-head")) { n.remove(); continue; }
      container.insertBefore(n, anchor);
    }
    box.remove();
  }
}

/** 把现有节点搬进工作台外壳。重复调用是幂等的：已有外壳时只更新头部信息。 */
export function mountWorkbench(container: HTMLElement, meta: WorkbenchMeta): void {
  const old = container.querySelector(":scope > .fy-wb");
  if (old) {
    const badge = old.querySelector(".fy-wb-kind");
    if (badge) badge.textContent = meta.kind;
    const status = old.querySelector(".fy-wb-status");
    if (status) status.textContent = meta.status;
    return;
  }

  unwrapShowBox(container);
  // renderShowProps 借用的空壳 div：内容搬走后清掉，别在数据页签里留空块
  for (const d of Array.from(container.querySelectorAll<HTMLElement>(":scope > div:not([class])"))) {
    if (!d.children.length && !d.textContent?.trim()) d.remove();
  }
  const kids = Array.from(container.children) as HTMLElement[];
  if (!kids.length) return;

  const head = kids.find((n) => n.classList.contains("fy-props-head") || n.classList.contains("ins-head")) ?? null;
  const actions = kids.filter((n) => n.classList.contains("fy-props-actions"));
  const body = kids.filter((n) => n !== head && !actions.includes(n));

  // 头部：补一个类型徽章和状态读数（原节点不动，事件不丢）
  if (head) {
    if (!head.querySelector(".fy-wb-kind")) {
      const badge = document.createElement("span");
      badge.className = "fy-wb-kind";
      badge.textContent = meta.kind;
      head.prepend(badge);
    }
    if (!head.querySelector(".fy-wb-status") && meta.status) {
      const st = document.createElement("span");
      st.className = "fy-wb-status";
      st.textContent = meta.status;
      head.appendChild(st);
    }
  }
  for (const a of actions) container.appendChild(a);

  const wb = document.createElement("div");
  wb.className = "fy-wb";
  const tabs = document.createElement("div");
  tabs.className = "fy-wb-tabs";
  const panels = document.createElement("div");
  panels.className = "fy-wb-panels";

  const groups: Record<WorkbenchTab, HTMLElement[]> = { stage: [], look: [], data: [] };
  for (const n of body) groups[tabOf(n)].push(n);

  for (const [id, label] of TABS) {
    const btn = document.createElement("button");
    btn.className = "fy-wb-tab";
    btn.dataset.wbTab = id;
    btn.textContent = label;
    btn.setAttribute("aria-selected", String(id === meta.tab));
    btn.toggleClass("is-on", id === meta.tab);
    btn.onclick = () => {
      meta.onTab(id);
      wb.querySelectorAll<HTMLElement>(".fy-wb-tab").forEach((b) => {
        const on = b.dataset.wbTab === id;
        b.toggleClass("is-on", on);
        b.setAttribute("aria-selected", String(on));
      });
      wb.querySelectorAll<HTMLElement>(".fy-wb-panel").forEach((p) => p.toggleClass("is-on", p.dataset.wbPanel === id));
    };
    tabs.appendChild(btn);

    const panel = document.createElement("div");
    panel.className = "fy-wb-panel";
    panel.dataset.wbPanel = id;
    panel.toggleClass("is-on", id === meta.tab);
    if (id === "stage") {
      const buckets = new Map<string, HTMLElement[]>();
      for (const n of groups.stage) {
        const title = nodeTitle(n);
        const card = CARDS.find(([, , re]) => re.test(title))?.[0] ?? "02";
        if (!buckets.has(card)) buckets.set(card, []);
        buckets.get(card)!.push(n);
      }
      for (const [num, question] of CARDS) {
        const items = buckets.get(num);
        if (!items?.length) continue;
        const card = document.createElement("div");
        card.className = "fy-wb-card";
        const q = document.createElement("div");
        q.className = "fy-wb-q";
        const i = document.createElement("i");
        i.textContent = num;
        q.appendChild(i);
        q.appendChild(document.createTextNode(question));
        card.appendChild(q);
        const box = document.createElement("div");
        box.className = "fy-wb-cardbody";
        for (const n of items) box.appendChild(n);
        card.appendChild(box);
        panel.appendChild(card);
      }
    } else {
      for (const n of groups[id]) panel.appendChild(n);
    }
    panels.appendChild(panel);
  }

  wb.appendChild(tabs);
  wb.appendChild(panels);
  container.insertBefore(wb, actions[0] ?? null);
  if (!head) {
    // 文字 / 运镜 / 调度没有地图那套身份头，补一条同构的，保证四类素材外观一致
    const h = document.createElement("div");
    h.className = "fy-props-head";
    const badge = document.createElement("span");
    badge.className = "fy-wb-kind";
    badge.textContent = meta.kind;
    const title = document.createElement("span");
    title.className = "fy-props-title";
    title.textContent = meta.name;
    const st = document.createElement("span");
    st.className = "fy-wb-status";
    st.textContent = meta.status;
    h.append(badge, title, st);
    container.insertBefore(h, wb);
  }
}
