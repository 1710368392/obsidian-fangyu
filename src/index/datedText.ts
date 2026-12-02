/** 带年代的文案规则表：`名称沿革:` / `出处沿革:` 共用的只读解析。
 *
 *  写法：`名字@起..止；名字@起..；名字@..止`，也接受 YAML 列表（每项一条）。
 *  区间解析全部复用 `core/geo/year`，不在本模块另立一套年份语法。
 *
 *  铁律：表里写什么就显示什么，插件不猜、不补、不改名。
 *  没写字段 / 某年没有规则命中 / 年份未定 → 一律回退默认名，行为与旧版完全一致。
 *  规则写坏（重叠、倒序、年份读不出）只记 issue 交给体检，绝不静默删掉用户写的一条。
 */
import { formatYearShort, parseYearRange } from "../core/geo/year";

export interface DatedTextRule {
  /** `长安` —— @ 前面的那一段，原样 trim */
  text: string;
  start: number | null;
  end: number | null;
  /** 用户写的整条原文，诊断与沿革卡回显用 */
  raw: string;
  /** 1 基序号，按用户书写顺序 */
  index: number;
}

export interface DatedTextIssue {
  index: number;
  segment: string;
  reason: string;
}

export interface DatedTextTable {
  rules: DatedTextRule[];
  issues: DatedTextIssue[];
  /** 规范化后的原文；数组写法按 `；` 拼回，便于回显 */
  raw: string;
}

function segmentsOf(v: unknown): string[] {
  if (v == null) return [];
  if (Array.isArray(v)) return v.map((x) => String(x ?? "").trim()).filter(Boolean);
  const s = String(v).trim();
  if (!s) return [];
  return s.split(/[；;\n]/).map((x) => x.trim()).filter(Boolean);
}

function overlaps(a: DatedTextRule, s: number | null, e: number | null): boolean {
  const as = a.start ?? -Infinity;
  const ae = a.end ?? Infinity;
  const bs = s ?? -Infinity;
  const be = e ?? Infinity;
  return as <= be && bs <= ae;
}

/** 解析一张规则表。坏行只记 issue 并跳过；已有规则一律保留。 */
export function parseDatedText(v: unknown): DatedTextTable {
  const segs = segmentsOf(v);
  const rules: DatedTextRule[] = [];
  const issues: DatedTextIssue[] = [];
  segs.forEach((seg, i) => {
    const issue = (reason: string) => issues.push({ index: i + 1, segment: seg, reason });
    // 名字里不会有 @；年份里也没有。最后一个 @ 用来切开，允许名字里带半角 @ 的怪写法。
    const at = seg.lastIndexOf("@");
    if (at <= 0) return issue("要写成「名字@起..止」");
    const text = seg.slice(0, at).trim();
    const rangeText = seg.slice(at + 1).trim();
    if (!text) return issue("@ 前面没有名字");
    if (!rangeText) return issue("@ 后面没有年份");
    const r = parseYearRange(rangeText, false);
    if (r.start == null && r.end == null) return issue("读不出年份");
    if (r.start != null && r.end != null && r.end < r.start) return issue("起止颠倒");
    if (r.end == null && rules.some((x) => x.end == null)) return issue("开放的「起..」只能写最后一条");
    const clash = rules.find((x) => overlaps(x, r.start, r.end));
    if (clash) issue(`与第 ${clash.index} 条年份重叠；按书写顺序取先写的那条`);
    rules.push({ text, start: r.start, end: r.end, raw: seg, index: i + 1 });
  });
  return { rules, issues, raw: segs.join("；") };
}

/** 有内容才挂到 Place 上；空表不挂，老对象的形状保持不变。 */
export function datedTableOf(v: unknown): DatedTextTable | undefined {
  const t = parseDatedText(v);
  return t.rules.length || t.issues.length ? t : undefined;
}

/** 某一年显示什么。没有年份 = 用户没定年 → 钉死默认名。 */
export function textAtYear(
  table: DatedTextTable | undefined,
  year: number | null | undefined,
  fallback: string
): string {
  if (!table || !table.rules.length || year == null || !isFinite(year)) return fallback;
  for (const r of table.rules) {
    if ((r.start == null || year >= r.start) && (r.end == null || year <= r.end)) return r.text;
  }
  return fallback;
}

/** 快速跳转用：默认名 + 表里写过的所有名字，去重。 */
export function allDatedTexts(table: DatedTextTable | undefined, fallback: string): string[] {
  const out: string[] = [];
  const add = (s: string) => {
    const v = s.trim();
    if (v && !out.includes(v)) out.push(v);
  };
  add(fallback);
  for (const r of table?.rules ?? []) add(r.text);
  return out;
}

/** 规则表的年份列：`前202..904` / `9..` / `..1945` */
export function formatDatedSpan(r: DatedTextRule): string {
  const a = r.start == null ? "" : formatYearShort(r.start);
  const b = r.end == null ? "" : formatYearShort(r.end);
  return `${a}..${b}`;
}
