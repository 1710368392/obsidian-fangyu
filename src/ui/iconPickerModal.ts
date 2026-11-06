import { App, Modal } from "obsidian";
import { iconDef } from "../map/icons";
import { makeSearchField, stepHits } from "./searchField";
import { styleFangyuModal } from "./modalStyle";

/** 给单个标点选图标：内置 + 自定义，第一格是「无」（= 按分组推导） */
export class IconPickerModal extends Modal {
  private choices: Array<{ id: string; name: string }>;
  /** 可右键删除的那些（自定义图标）；内置图标不在这个集合里 */
  private customIds = new Set<string>();

  constructor(
    app: App,
    private opts: {
      current?: string;
      choices: Array<{ id: string; name: string }>;
      onPick: (id: string) => void;
      /** 自定义图标的 id：只有这些能右键删除，内置的不给删 */
      customIds?: string[];
      /** 可选：删掉一个自定义图标（16 号批 2：图标库入口下架，删除搬进弹窗） */
      onDelete?: (id: string) => Promise<void>;
      /** 可选：现场新建图标，返回新图标 */
      onCreate?: () => Promise<{ id: string; name: string } | null>;
    }
  ) {
    super(app);
    this.choices = [...opts.choices];
    this.customIds = new Set(opts.customIds ?? []);
  }

  onOpen() {
    styleFangyuModal(this);
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("fy-iconpick");
    this.titleEl.setText("设置图标");
    contentEl.createDiv({ cls: "fy-form-desc", text: "「无」= 不覆盖，按图层名自动推导" });

    let query = "";
    let pos = 0;
    /** 当前查询词命中的格（顺序 = 视觉顺序），↑↓ 就在这串里跳 */
    let hitEls: HTMLElement[] = [];

    // 60 多个图标靠翻是翻不动的，搜索框与图层面板 / 工作室 / 选点弹窗同款组件
    const sf = makeSearchField(contentEl, {
      placeholder: "搜索图标（名称 / 键名）…",
      ticks: 12,
      cls: "fy-iconpick-search",
      onChange: (q) => {
        query = q;
        pos = 0;
        draw();
      },
      onStep: (dir) => {
        const i = stepHits(hitEls, dir, pos, (el) => {
          grid.querySelectorAll(".is-hitpos").forEach((n) => n.removeClass("is-hitpos"));
          el.addClass("is-hitpos");
          el.scrollIntoView({ block: "nearest" });
        });
        if (i >= 0) {
          pos = i;
          sf.setPos(i, hitEls.length);
        }
      },
      // Esc 在 Modal 里第一段就关窗（Obsidian 捕获阶段吃掉），这里只是把清空动作交回组件
      onEscape: () => this.close(),
    });

    const grid = contentEl.createDiv({ cls: "fy-icon-grid" });

    const draw = () => {
      grid.empty();
      hitEls = [];
      const q = query.trim().toLowerCase();
      const tile = (key: string, label: string) => {
        const b = grid.createEl("button", { cls: "fy-icon-tile" + (key === (this.opts.current ?? "") ? " is-on" : "") });
        const def = key ? iconDef(key) : null;
        if (def) {
          const NS = "http://www.w3.org/2000/svg";
          const svg = document.createElementNS(NS, "svg");
          svg.setAttribute("viewBox", `0 0 ${def.vb} ${def.vb}`);
          svg.setAttribute("class", "fy-icon-tile-svg");
          const path = document.createElementNS(NS, "path");
          path.setAttribute("d", def.d);
          path.setAttribute("fill", "currentColor");
          svg.appendChild(path);
          b.appendChild(svg);
        } else {
          b.createSpan({ cls: "fy-icon-tile-none", text: "—" });
        }
        b.createSpan({ cls: "fy-icon-tile-lbl", text: label });
        // 自定义图标右键可删（内置的不给删）；删完当场从候选里抹掉
        const deletable = !!key && this.customIds.has(key) && !!this.opts.onDelete;
        b.title = deletable ? `${label} · 右键删除` : label;
        if (deletable) {
          b.addEventListener("contextmenu", (ev) => {
            ev.preventDefault();
            void this.opts.onDelete!(key).then(() => {
              this.choices = this.choices.filter((c) => c.id !== key);
              this.customIds.delete(key);
              if (this.opts.current === key) this.opts.current = "";
              draw();
            });
          });
        }
        b.onclick = () => {
          this.opts.onPick(key);
          this.close();
        };
        return b;
      };

      // 「无」常驻、不算命中：它是取消覆盖的回退口，跟着过滤走会让人找不到
      tile("", "无");
      for (const c of this.choices) {
        if (q && !c.name.toLowerCase().includes(q) && !c.id.toLowerCase().includes(q)) continue;
        hitEls.push(tile(c.id, c.name));
      }

      if (this.opts.onCreate) {
        const add = grid.createEl("button", { cls: "fy-icon-tile is-add" });
        add.createSpan({ cls: "fy-icon-tile-none", text: "＋" });
        add.createSpan({ cls: "fy-icon-tile-lbl", text: "新建" });
        add.title = "导入一个 SVG 当图标";
        add.onclick = async () => {
          const made = await this.opts.onCreate!();
          if (!made) return;
          this.choices.push(made);
          this.customIds.add(made.id); // 新建出来的也是自定义，当场就能右键删
          this.opts.current = made.id;
          // 新建出来就得看得见：先清空查询词，否则它可能被当前过滤藏着
          query = "";
          sf.setValue("");
          draw();
        };
      }

      sf.report(hitEls.length, this.choices.length);
    };

    draw();
    setTimeout(() => sf.focus(), 50);
  }

  onClose() {
    this.contentEl.empty();
  }
}
