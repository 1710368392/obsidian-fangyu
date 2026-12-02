/** 数据健康检查弹窗：只读报告 + 定位 / 本次忽略 / 重新检查。
 *  修复留给用户改笔记，这里不动文件。 */

import { App, Modal } from "obsidian";
import type { HealthItem, HealthReport, HealthSeverity } from "../show/health";
import { styleFangyuModal } from "./modalStyle";

export interface HealthModalOpts {
  report: HealthReport;
  onRecheck: () => HealthReport;
  onLocate: (item: HealthItem) => void;
  /** 只对带 `fix` 的项出现：目前是清理图层成员表里的失效路径 */
  onFix?: (item: HealthItem) => void;
}

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: unknown): string => String(s ?? "").replace(/[&<>"']/g, (c) => ESC[c]);
type Filter = "all" | HealthSeverity;

export class HealthModal extends Modal {
  private report: HealthReport;
  private filter: Filter = "all";
  private dismissed = new Set<string>();

  constructor(app: App, private opts: HealthModalOpts) {
    super(app);
    this.report = opts.report;
  }

  onOpen(): void {
    styleFangyuModal(this);
    this.modalEl.addClass("fy-health-modal");
    this.titleEl.setText("数据健康检查");
    this.contentEl.addClass("fy-health-content");
    this.contentEl.addEventListener("click", (ev) => this.onClick(ev));
    this.render();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private visibleItems(): HealthItem[] {
    return this.report.items.filter((x) => !this.dismissed.has(x.key));
  }

  private render(): void {
    const all = this.visibleItems();
    const errors = all.filter((x) => x.severity === "error").length;
    const warns = all.filter((x) => x.severity === "warn").length;
    const infos = all.filter((x) => x.severity === "info").length;
    const filtered = this.filter === "all" ? all : all.filter((x) => x.severity === this.filter);
    const rows = filtered.length
      ? filtered
          .map(
            (x) => `<div class="health-row ${x.severity}">
              <span class="dot"></span>
              <div class="main">
                <div class="tt">${esc(x.title)}</div>
                ${x.detail ? `<div class="dd">${esc(x.detail)}</div>` : ""}
                <div class="meta">${esc(x.category)}${x.path ? ` · ${esc(x.path)}` : ""}</div>
              </div>
              <button class="health-btn" data-locate="${esc(x.key)}">定位</button>
              ${x.fix ? `<button class="health-btn" data-fix="${esc(x.key)}">清理</button>` : ""}
              <button class="health-btn ghost" data-ignore="${esc(x.key)}">忽略</button>
            </div>`
          )
          .join("")
      : `<div class="health-empty">${all.length ? "这个筛选下没有项。" : "没有发现问题：索引、演出轨道和图层成员都能对上。"}</div>`;
    const btn = (f: Filter, label: string, n: number) =>
      `<button class="health-filter ${this.filter === f ? "on" : ""}" data-filter="${f}">${label} <em>${n}</em></button>`;
    this.contentEl.innerHTML = `<div class="fy-health">
      <div class="health-sum">
        <span class="s error">${errors} 错误</span>
        <span class="s warn">${warns} 警告</span>
        <span class="s info">${infos} 提示</span>
        ${this.dismissed.size ? `<span class="s dim">已忽略 ${this.dismissed.size}</span>` : ""}
        <span class="sp"></span>
        <button class="health-btn ghost" data-recheck>重新检查</button>
      </div>
      <div class="health-filters">${btn("all", "全部", all.length)}${btn("error", "错误", errors)}${btn("warn", "警告", warns)}${btn("info", "提示", infos)}</div>
      <div class="health-list">${rows}</div>
      <div class="health-note">默认只读：不自动改笔记，也不替用户改写演出 <code>p:</code> / <code>clip.id</code>。只有带「清理」的失效成员项会从图层成员表里摘掉那一条旧路径。点「定位」跳到对应笔记 / 地图对象，改完可重新检查。忽略只在本窗口有效。</div>
    </div>`;
  }

  private onClick(ev: MouseEvent): void {
    const t = ev.target as HTMLElement;
    const f = t.closest("[data-filter]") as HTMLElement | null;
    if (f) {
      this.filter = (f.dataset.filter as Filter) || "all";
      this.render();
      return;
    }
    if (t.closest("[data-recheck]")) {
      this.report = this.opts.onRecheck();
      this.render();
      return;
    }
    const locate = t.closest("[data-locate]") as HTMLElement | null;
    if (locate) {
      const item = this.report.items.find((x) => x.key === locate.dataset.locate);
      if (item) this.opts.onLocate(item);
      return;
    }
    const fix = t.closest("[data-fix]") as HTMLElement | null;
    if (fix) {
      const item = this.report.items.find((x) => x.key === fix.dataset.fix);
      if (item?.fix) {
        this.opts.onFix?.(item);
        this.report = this.opts.onRecheck();
        this.render();
      }
      return;
    }
    const ignore = t.closest("[data-ignore]") as HTMLElement | null;
    if (ignore) {
      const key = ignore.dataset.ignore;
      if (key) this.dismissed.add(key);
      this.render();
    }
  }
}
