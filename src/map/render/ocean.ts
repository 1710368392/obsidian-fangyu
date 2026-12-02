const patterns = new Map<string, CanvasPattern | null>();

function hashSeed(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function randomGenerator(seed: number): () => number {
  let value = seed;
  return () => {
    value += 0x6d2b79f5;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rgb(hex: string): [number, number, number] {
  const value = hex.replace("#", "");
  const full = value.length === 3 ? value.split("").map((c) => c + c).join("") : value;
  const n = Number.parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function oceanFillStyle(ctx: CanvasRenderingContext2D, color: string): string | CanvasPattern {
  const cached = patterns.get(color);
  if (cached !== undefined) return cached ?? color;
  if (typeof document === "undefined") return color;

  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const g = canvas.getContext("2d");
  if (!g) return color;
  const [r, green, b] = rgb(color);
  g.fillStyle = color;
  g.fillRect(0, 0, canvas.width, canvas.height);

  const random = randomGenerator(hashSeed(color));
  for (let i = 0; i < 58; i++) {
    const x = random() * canvas.width;
    const y = random() * canvas.height;
    const radius = 28 + random() * 150;
    const warm = random() > 0.55;
    const dr = Math.round((random() - 0.5) * 14);
    const dg = Math.round((random() - 0.5) * 12 + (warm ? 5 : 0));
    const db = Math.round((random() - 0.5) * 14 + (warm ? -3 : 5));
    const gradient = g.createRadialGradient(x, y, 0, x, y, radius);
    const alpha = 0.05 + random() * 0.11;
    gradient.addColorStop(0, `rgba(${r + dr},${green + dg},${b + db},${alpha})`);
    gradient.addColorStop(1, `rgba(${r + dr},${green + dg},${b + db},0)`);
    g.fillStyle = gradient;
    g.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }

  const pattern = ctx.createPattern(canvas, "repeat");
  patterns.set(color, pattern);
  return pattern ?? color;
}
