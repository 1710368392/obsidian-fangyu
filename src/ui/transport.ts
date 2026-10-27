/** 共用播放控件（[[16-工具坞与演出台整合]] 批 3）
 *
 *  时间条与演出台头部原本各有一套播放控件（播放 / 前后步 / 倍速），连提示文字都各写各的，
 *  改一处就会漂移。这里把它们同源：字形、步长、提示、年份输入都只有一份。
 *
 *  两边 DOM 形态天生不同（时间条是 createEl 出来的按钮组，演出台整块是 HTML 模板拼的），
 *  所以这里两样都给：DOM 版给时间条，字符串版给演出台。
 */
import { formatYearShort, parseYearToken } from "../geo/year";

/** 播放控件的能力来源：时间条与演出台各自拿自己的 host 适配这一个接口 */
export interface TransportHost {
  isPlaying(): boolean;
  togglePlay(): void;
  stepYear(d: number): void;
  cycleSpeed(): void;
  getSpeed(): number;
  getLoop(): boolean;
  toggleLoop(): void;
  getYear(): number | null;
  setYear(y: number | null): void;
}

/** 播放键字形：播放中显示暂停条 */
export function playGlyph(playing: boolean): string {
  return playing ? "❚❚" : "▶";
}

/** 步长：按住 Shift = 整年，否则 0.1 年（细到月） */
export function stepSpan(ev: { shiftKey: boolean }): number {
  return ev.shiftKey ? 1 : 0.1;
}

/** 提示文字：两边共用一套说法 */
export const TRANSPORT_TITLE = {
  play: "播放 / 暂停（空格）",
  back: "退 0.1 年（按住 Shift 退 1 年）",
  fwd: "进 0.1 年（按住 Shift 进 1 年）",
  speed: "播放倍速",
  loop: "循环播放",
  year: "直接输入年份：360 / 360.5 / 前208，回车生效；留空 = 不限年代",
} as const;

/**
 * 年份框里的输入。
 * @returns 数字 = 跳到这一年；null = 不限年代；undefined = 认不出来（调用方应当还原，别乱改）
 */
export function parseYearText(raw: string): number | null | undefined {
  const s = String(raw ?? "").trim();
  if (!s || s === "全部" || s === "—") return null;
  // 解析本身交给 geo/year 的 parseYearToken：它已经认得 360 / 360.5 / 前208 / 公元前208 /
  // 208BC / 「约184年」/ 全角句点，不必在这里重写一遍
  const y = parseYearToken(s);
  return y == null ? undefined : y;
}

export interface YearField {
  el: HTMLInputElement;
  /** 播放中/别处改了年份时刷新显示；用户正在输入时不打断他 */
  sync(): void;
}

/** 可编辑的年份框（时间条用）。
 *  认不出来的输入一律还原，绝不把年份改成一个莫名其妙的值。 */
export function buildYearField(
  parent: HTMLElement,
  host: Pick<TransportHost, "getYear" | "setYear">,
  cls = ""
): YearField {
  const inp = parent.createEl("input", { cls: ("fy-year-input " + cls).trim(), type: "text" });
  inp.spellcheck = false;
  inp.placeholder = "年份";
  inp.title = TRANSPORT_TITLE.year;

  const paint = () => {
    const y = host.getYear();
    // 不限年代时框里是空的——靠 placeholder 说清楚，否则用户以为它坏了
    if (y == null) {
      inp.value = "";
      inp.placeholder = "全部年代";
    } else {
      inp.value = formatYearShort(y);
      inp.placeholder = "年份";
    }
  };
  const commit = () => {
    const r = parseYearText(inp.value);
    if (r === undefined) {
      paint(); // 认不出来 → 还原，不动当前年份
      return;
    }
    host.setYear(r);
    paint();
  };

  inp.addEventListener("keydown", (ev) => {
    // 输入框里打字不该被地图的快捷键吃掉（空格是播放、方向键是平移）
    ev.stopPropagation();
    if (ev.key === "Enter") {
      ev.preventDefault();
      commit();
      inp.blur();
    } else if (ev.key === "Escape") {
      paint();
      inp.blur();
    }
  });
  inp.addEventListener("blur", commit);
  paint();

  return {
    el: inp,
    sync: () => {
      if (document.activeElement !== inp) paint();
    },
  };
}

/** 年份框的字符串版（演出台整块是 HTML 模板拼的，用不了 createEl） */
export function yearFieldHTML(year: number | null): string {
  const v = year == null ? "" : formatYearShort(year);
  return `<input class="fy-year-input" type="text" data-year-input spellcheck="false" placeholder="年份" title="${TRANSPORT_TITLE.year}" value="${escapeAttr(v)}" />`;
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}
