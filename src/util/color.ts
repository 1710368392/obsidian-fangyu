/** 颜色小工具：给颜色加透明度、降饱和。
 *
 *  原来的实现只认 `#rrggbb`，一旦颜色已经被降饱和成 `rgb(...)`，
 *  再加透明度就会拼出 `rgba(NaN,…)` —— 浏览器直接忽略，描边消失。这里一并兼容。
 */

function parse(color: string): [number, number, number] | null {
  const c = color.trim();
  if (c.startsWith("#")) {
    const h = c.slice(1);
    if (h.length === 3) {
      const r = parseInt(h[0] + h[0], 16);
      const g = parseInt(h[1] + h[1], 16);
      const b = parseInt(h[2] + h[2], 16);
      return [r, g, b].some(Number.isNaN) ? null : [r, g, b];
    }
    if (h.length >= 6) {
      const r = parseInt(h.slice(0, 2), 16);
      const g = parseInt(h.slice(2, 4), 16);
      const b = parseInt(h.slice(4, 6), 16);
      return [r, g, b].some(Number.isNaN) ? null : [r, g, b];
    }
    return null;
  }
  const m = c.match(/^rgba?\(([^)]+)\)$/i);
  if (m) {
    const parts = m[1].split(",").map((x) => parseFloat(x));
    if (parts.length >= 3 && parts.slice(0, 3).every((v) => isFinite(v))) {
      return [parts[0], parts[1], parts[2]];
    }
  }
  return null;
}

/** 加透明度；认不出来就原样返回（总比 NaN 强） */
export function withAlpha(color: string, a: number): string {
  const rgb = parse(color);
  if (!rgb) return color;
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;
}

/** 降饱和：0 = 全灰，1 = 原色（保留亮度） */
export function desaturate(color: string, sat: number): string {
  if (sat >= 0.995) return color;
  const rgb = parse(color);
  if (!rgb) return color;
  const [r, g, b] = rgb;
  const l = 0.299 * r + 0.587 * g + 0.114 * b;
  const s = Math.max(0, sat);
  const m = (v: number) => Math.round(l + (v - l) * s);
  return `rgb(${m(r)},${m(g)},${m(b)})`;
}
