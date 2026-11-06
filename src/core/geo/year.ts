/**
 * 年份 / 月份解析与显示。
 *
 * 内部统一用「十进制年」存：1937.5 = 1937 年年中。
 * 但用户输入允许三种写法：
 *   1937          整数年
 *   1937-08       月份（推荐）
 *   1937.08       兼容旧写法：4 位年份 + 两位月份 → 月份
 *   184.6         其它小数 → 十进制年
 *
 * 区间结束若是月份，会补到该月结束（1937-08..1937-11 含 11 月）。
 */

const EPS = 1e-6;
const MONTH = 1 / 12;
const DAY = 1 / 365.2425;

function isMonthBoundary(y: number): boolean {
  return Math.abs(y * 12 - Math.round(y * 12)) < 1e-5;
}

function isWhole(y: number): boolean {
  return Math.abs(y - Math.round(y)) < 1e-6;
}

/** 解析单个年份 token。asEnd=true 时，月份/日期补到区间末尾。 */
export function parseYearToken(raw: string, asEnd = false): number | null {
  let s = String(raw ?? "").trim();
  if (!s) return null;

  s = s
    .replace(/^约\s*/, "")
    .replace(/^公元\s*/, "")
    .replace(/^c\.?\s*/i, "")
    .replace(/^ca\.?\s*/i, "")
    .replace(/\s*年\s*$/, "")
    .replace(/[．]/g, ".")
    .trim();

  let negative = false;
  if (/^前/.test(s)) {
    negative = true;
    s = s.replace(/^前\s*/, "");
  }
  if (/\s*(BC|BCE)$/i.test(s)) {
    negative = true;
    s = s.replace(/\s*(BC|BCE)$/i, "");
  }
  if (/\s*(AD|CE)$/i.test(s)) {
    s = s.replace(/\s*(AD|CE)$/i, "");
  }

  // YYYY-MM 或 YYYY-MM-DD
  let m = s.match(/^(-?\d{1,4})-(\d{1,2})(?:-(\d{1,2}))?$/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3] ?? 1);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    let v = y + (mo - 1) * MONTH + (d - 1) * DAY;
    if (asEnd) v += m[3] ? DAY : MONTH;
    return negative ? -Math.abs(v) : v;
  }

  // 兼容 1937.08：4 位年份 + 两位月份
  m = s.match(/^(\d{3,4})\.(\d{2})$/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    if (mo >= 1 && mo <= 12) {
      let v = y + (mo - 1) * MONTH;
      if (asEnd) v += MONTH;
      return negative ? -v : v;
    }
  }

  // 普通小数年 / 整数年
  if (/^-?\d+(?:\.\d+)?$/.test(s)) {
    const v = Number(s);
    if (!isFinite(v)) return null;
    return negative ? -Math.abs(v) : v;
  }

  return null;
}

/** 年份的不确定标记：`parseYearToken` 早就在丢弃这些前缀（约 / c. / circa），
 *  这里把它们**收回来**而不是当新语法——`约184..280` 在旧版就能解析，只是「约」被扔掉。
 *  后缀另认「前后 / 左右 / 许 / 余」，这是中文史料里最常见的写法。 */
const FUZZY_PRE = /^\s*(?:约|大约|约略|circa|c\.|ca\.|cir\.)\s*/i;
const FUZZY_POST = /\s*(?:前后|左右|许|余上下|余|上下)\s*$/;

/** 剥掉不确定标记，返回干净写法与该端是否模糊 */
function takeFuzzy(raw: string): { text: string; fuzzy: boolean } {
  let s = String(raw ?? "").trim();
  let fuzzy = false;
  if (FUZZY_PRE.test(s)) {
    s = s.replace(FUZZY_PRE, "");
    fuzzy = true;
  }
  if (FUZZY_POST.test(s)) {
    s = s.replace(FUZZY_POST, "");
    fuzzy = true;
  }
  return { text: s.trim(), fuzzy };
}

function findSeparator(s: string): { left: string; right: string } | null {
  for (const sep of ["..", "~", "～", "至", "—", "–", "－"]) {
    const i = s.indexOf(sep);
    // i === 0：`..2024` / `至2024` = 起点不详、只写到止。以前这里要求 i > 0，
    // 这种写法会落到「解析失败 → start/end 双空 → 一直存在」，静默变成永远存在。
    if (i >= 0) return { left: s.slice(0, i), right: s.slice(i + sep.length) };
  }
  // 纯整数年的连字符区间：-221-1912 / 1406-1420
  // 注意 1937-08 是月份，不能当区间
  const m = s.match(/^(-?\d{1,4})\s*-\s*(-?\d{1,4})$/);
  if (m) return { left: m[1], right: m[2] };
  return null;
}

/** 存在区间 + 两端的不确定标记。`fuzzy*` 只在为真时出现，老调用方照旧只读 start/end。 */
export interface YearRange {
  start: number | null;
  end: number | null;
  /** 起点写法带「约 / 前后 / c.」：年代本身不确定，别当精确边界对待 */
  fuzzyStart?: boolean;
  fuzzyEnd?: boolean;
}

export function parseYearRange(
  v: any,
  openEndBare = false
): YearRange {
  if (v == null) return { start: null, end: null };
  if (typeof v === "number" && isFinite(v)) {
    return { start: v, end: openEndBare ? null : v };
  }

  let s = String(v).trim();
  if (!s) return { start: null, end: null };

  // 「至今」「present」→ 开放区间
  if (/(?:至今|迄今|present|now)\s*$/i.test(s)) {
    s = s.replace(/(?:至今|迄今|present|now)\s*$/i, "..");
  }

  // 1937-08-15 这类单日期，不能被当成连字符区间
  const singleDate = s.match(/^-?\d{1,4}-\d{1,2}(?:-\d{1,2})?$/);
  if (singleDate) {
    const one = parseYearToken(s, false);
    if (one == null) return { start: null, end: null };
    return { start: one, end: openEndBare ? null : one };
  }

  const sep = findSeparator(s);
  if (sep) {
    const L = takeFuzzy(sep.left);
    // 左边空 = 只写了止（`..1945` / `至1945`）：起点不详，结束年份照常生效
    const hasLeft = !!L.text;
    const a = hasLeft ? parseYearToken(L.text, false) : null;
    if (hasLeft && a == null) return { start: null, end: null };
    if (!sep.right.trim()) {
      if (a == null) return { start: null, end: null };
      const out: YearRange = { start: a, end: null };
      if (L.fuzzy) out.fuzzyStart = true;
      return out;
    }
    const R = takeFuzzy(sep.right);
    const b = parseYearToken(R.text, true);
    if (b == null) return { start: null, end: null };
    const out: YearRange = { start: a, end: b };
    if (L.fuzzy) out.fuzzyStart = true;
    if (R.fuzzy) out.fuzzyEnd = true;
    return out;
  }

  const { text, fuzzy } = takeFuzzy(s);
  const one = parseYearToken(text, false);
  if (one == null) return { start: null, end: null };
  const out: YearRange = { start: one, end: openEndBare ? null : one };
  if (fuzzy) {
    out.fuzzyStart = true;
    if (!openEndBare) out.fuzzyEnd = true;
  }
  return out;
}

/** 多段生命：`存在:` 用 `；`（或半角 `;`）分段。
 *  没有分号时完全沿用 `parseYearRange`，单段笔记的行为一个字节都不变；
 *  多段里每段必须写全起止，只有最后一段允许 `起..` 表示仍在延续。 */
export interface ExistSegmentIssue {
  /** 1 基段号（原文顺序） */
  index: number;
  /** 该段原文（已 trim） */
  segment: string;
  reason: string;
}

export interface ExistParse {
  /** 规范化段表（按起点升序，重叠 / 相接按并集合并） */
  spans: YearSpan[];
  /** 包络：首段起点 / 末段终点；单段时与 parseYearRange 同值 */
  envelope: YearSpan;
  /** true = 原文按多段语法处理（≥2 个非空段） */
  multi: boolean;
  issues: ExistSegmentIssue[];
}

function hasRangeSeparator(s: string): boolean {
  if (/(?:至今|迄今|present|now)\s*$/i.test(s)) return true;
  return !!findSeparator(s);
}

function mergeExistSpans(arr: YearSpan[]): YearSpan[] {
  if (arr.length <= 1) return arr.slice();
  const sorted = arr.slice().sort((a, b) => (a.start ?? -Infinity) - (b.start ?? -Infinity));
  const out: YearSpan[] = [];
  for (const s of sorted) {
    const cur = out[out.length - 1];
    if (cur && cur.start != null && s.start != null) {
      const curOpen = cur.end == null;
      if (curOpen || s.start <= cur.end! + 1e-9) {
        if (!curOpen) {
          if (s.end == null) {
            cur.end = null;
            cur.fuzzyEnd = undefined;
          } else if (s.end > cur.end!) {
            cur.end = s.end;
            cur.fuzzyEnd = s.fuzzyEnd;
          }
        }
        continue;
      }
    }
    out.push({ ...s });
  }
  return out;
}

export function parseExistSpans(v: any, openEndBare = false): ExistParse {
  const raw = v == null ? "" : String(v).trim();
  const segs = raw ? raw.split(/[；;]/).map((x) => x.trim()).filter(Boolean) : [];
  if (segs.length <= 1) {
    const one = parseYearRange(raw, openEndBare);
    const empty = one.start == null && one.end == null;
    return { spans: empty ? [] : [one], envelope: one, multi: false, issues: [] };
  }

  const issues: ExistSegmentIssue[] = [];
  const ok: YearSpan[] = [];
  const n = segs.length;
  segs.forEach((seg, i) => {
    const last = i === n - 1;
    if (!hasRangeSeparator(seg)) {
      issues.push({ index: i + 1, segment: seg, reason: "多段里每段都要写全起止；单年请写成 `年..年`" });
      return;
    }
    const one = parseYearRange(seg, false);
    if (one.start == null && one.end == null) {
      issues.push({ index: i + 1, segment: seg, reason: "这一段读不出年份" });
      return;
    }
    if (one.start == null && i > 0) {
      issues.push({ index: i + 1, segment: seg, reason: "只有第一段可以写 `..止` 表示起点不详" });
      return;
    }
    if (one.end == null && !last) {
      issues.push({ index: i + 1, segment: seg, reason: "只有最后一段可以写 `起..` 表示仍在延续" });
      return;
    }
    if (one.start != null && one.end != null && one.end < one.start) {
      issues.push({ index: i + 1, segment: seg, reason: "这一段起止颠倒" });
      return;
    }
    ok.push(one);
  });

  const spans = mergeExistSpans(ok);
  const first = spans[0];
  const lastSpan = spans[spans.length - 1];
  const envelope: YearSpan = first
    ? { start: first.start, end: lastSpan.end, fuzzyStart: first.fuzzyStart, fuzzyEnd: lastSpan.fuzzyEnd }
    : { start: null, end: null };
  return { spans, envelope, multi: true, issues };
}

/** 单段 / 多段统一取段表；老 Place 没有 `spans` 时按 start/end 兜底。 */
export interface SpanSource {
  start: number | null;
  end: number | null;
  fuzzyStart?: boolean;
  fuzzyEnd?: boolean;
  spans?: YearSpan[];
}

export function spansOf(p: SpanSource): YearSpan[] {
  if (p.spans && p.spans.length) return p.spans;
  return [{ start: p.start, end: p.end, fuzzyStart: p.fuzzyStart, fuzzyEnd: p.fuzzyEnd }];
}

export function isMultiLife(p: { spans?: YearSpan[] }): boolean {
  return !!p.spans && p.spans.length > 1;
}

export function spanEnvelope(spans: YearSpan[]): YearSpan {
  if (!spans.length) return { start: null, end: null };
  const a = spans[0];
  const b = spans[spans.length - 1];
  return { start: a.start, end: b.end, fuzzyStart: a.fuzzyStart, fuzzyEnd: b.fuzzyEnd };
}

/** 某一年是否落在任一段（端点为闭区间；没有起点但没有止 = 一直存在，只有止则从「有记载之前」算起）。 */
export function inSpans(spans: YearSpan[], y: number): boolean {
  for (const s of spans) {
    if (s.start == null) {
      if (s.end == null || y <= s.end) return true;
      continue;
    }
    if (y < s.start) continue;
    if (s.end == null || y <= s.end) return true;
  }
  return false;
}

/** 单段 / 多段统一的「这一年是否在场」；单段不额外分配数组。 */
export function aliveInSpans(p: SpanSource, y: number): boolean {
  if (p.spans && p.spans.length) return inSpans(p.spans, y);
  if (p.start == null) return p.end == null || y <= p.end;
  return y >= p.start && (p.end == null || y <= p.end);
}

/** 这一年所在段的起点（涟漪等「刚刚出现」判定用）；不在任何段返回 null。 */
export function segmentStartAt(p: SpanSource, y: number): number | null {
  const spans = p.spans && p.spans.length ? p.spans : [{ start: p.start, end: p.end }];
  for (const s of spans) {
    if (s.start == null) return null;
    if (y >= s.start - 1e-9 && (s.end == null || y <= s.end + 1e-9)) return s.start;
  }
  return null;
}

/** 界面显示：`45–190；220–534`（段之间用中文分号，和笔记写法一致）。 */
export function formatSpansDisplay(spans: YearSpan[]): string {
  return spans.map((s) => formatSpan(s)).join("；");
}

/** 写回 / 打包用的规范写法：每段都写 `起..止`，开放段写 `起..`。 */
export function formatSpansField(spans: YearSpan[]): string {
  return spans
    .map((s) => {
      const a = s.start == null ? "" : formatYearShort(s.start);
      if (s.end == null) return `${a}..`;
      return `${a}..${formatYearShort(s.end)}`;
    })
    .join("；");
}

/** 显示一个年份：整数年 / 月份 / 小数年。 */
export function formatYear(y: number): string {
  if (!isFinite(y)) return "?";
  const neg = y < 0;
  const ay = Math.abs(y);
  // 沿数轴切年，不能先取绝对值：解析端是 `-Y-mm → -Y + (m-1)/12`（月往前推），
  // 按绝对值切会把 -82.417 写成 "-82-06"，读回来变成 -81.583（负年份拖一次漂 5/6 年）。
  const whole = Math.floor(y + EPS);
  const frac = y - whole;
  const dispYear = Math.abs(whole);

  // 月份边界：0 = 1 月，1/12 = 2 月……
  if (frac > EPS && frac < 1 - EPS) {
    const monthIndex = Math.round(frac * 12);
    if (monthIndex >= 1 && monthIndex <= 11 && Math.abs(frac - monthIndex * MONTH) < 1e-5) {
      const m = monthIndex + 1;
      return neg ? `前 ${dispYear} 年 ${m} 月` : `${whole}-${String(m).padStart(2, "0")}`;
    }
  }

  if (frac < EPS) return neg ? `前 ${dispYear} 年` : String(whole);
  return neg ? `前 ${ay.toFixed(1)} 年` : ay.toFixed(1);
}

/** 显示一个存在区间；结束若是月份，退到该月月初再显示。 */
/** 紧凑年份：时间轴标签与 `存在:` 回写用的短写法。
 *
 *  月份判定完全复用 formatYear（只有真的落在月界上才写 `YYYY-MM`），
 *  这里只把 BCE 的「前 221 年 3 月」压成 "-221-03"。
 *  注意别自己算 `frac * 12` 当月份：解析端是 `月 m → (m-1)/12`，
 *  少加那个 1 会把 208-07 写成 208-06（时间轴与拖拽回写都踩过）。 */
export function formatYearShort(v: number): string {
  const s = formatYear(v);
  return s.replace(/^前 (\d+) 年(?: (\d+) 月)?$/, (_all, y, mo) => `-${y}${mo ? "-" + String(mo).padStart(2, "0") : ""}`);
}

/** 存在区间（含可选的不确定标记）。既能传 (start, end) 两个数，也能直接传解析出来的区间对象，
 *  这样带「约」的写法在悬浮卡 / 属性页 / 图版注记里都会照原样显示，不用每个调用点自己拼。 */
export type YearSpan = YearRange;

export function formatSpan(start: number | null | YearSpan, end?: number | null): string {
  const s = typeof start === "object" && start !== null ? start : { start: start as number | null, end: end ?? null };
  const fs = !!(s as YearSpan).fuzzyStart;
  const fe = !!(s as YearSpan).fuzzyEnd;
  if (s.start == null) {
    if (s.end == null) return "";
    return `${fe ? "约" : ""}截至 ${formatYear(s.end)}`;
  }
  if (s.end == null) return `${fs ? "约" : ""}${formatYear(s.start)} 起`;
  let e = s.end;
  if (e > s.start && isMonthBoundary(e) && !isWhole(e)) e -= MONTH;
  const a = `${fs ? "约" : ""}${formatYear(s.start)}`;
  const b = `${fe ? "约" : ""}${formatYear(e)}`;
  return a === b ? a : `${a}–${b}`;
}
