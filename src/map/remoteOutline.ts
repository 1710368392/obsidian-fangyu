/** 中国区级离线包（G3）：地级市（admin2）+ 区县（admin3）随插件内置。
 *
 *  数据由 `tools/build-china-admin.mjs` 从阿里云 DataV 构建，含中文名、父级名、
 *  注记锚点与抽稀环；运行时只读本地文件，不再联网。
 *
 *  **许可**：DataV 数据仅适合个人本地使用；公开分发前需换成可分发数据源。
 *  文件格式：{ format: "fangyu-china-admin/1", level: 2|3, units: [...] }
 */

import { App } from "obsidian";
import { wgs84ToGcj02 } from "../geo/gcj02";
import { latToWorldY, lngToWorldX } from "../geo/mercator";

const ADMIN2_FILE = "china-admin2.json";
const ADMIN3_FILE = "china-admin3.json";

/** 一个行政单元：名字 + 父级 + 注记锚点 + 包围盒 + 抽稀环（WGS-84） */
interface RawUnit {
  n: string;
  p?: string;
  c?: string;
  a: [number, number];
  w: number;
  b: [number, number, number, number];
  r: number[][];
}

interface RawPack {
  format?: string;
  level?: number;
  units?: RawUnit[];
}

/** 注记用的单元（坐标已转 GCJ-02） */
export interface AdminUnit {
  name: string;
  /** 省名（市名/区县名都有） */
  province: string;
  /** 所属地级市（仅区县） */
  city?: string;
  anchor: { lng: number; lat: number };
  /** 包围盒面积（度²）：注记优先级 */
  weight: number;
  box: [number, number, number, number];
}

/** 市级：全部单元合并成一条 Path2D（平面）+ 原始环（球面） */
export interface Admin2Data {
  path: Path2D;
  rings: number[][];
  units: AdminUnit[];
}

/** 县级：按地级市分块（每块一个市的所有区县），绘制时按视口裁剪。
 *  按市而不是按省分块：z10 只看得见一两个市，按省会把整省几千个点到都 stroke 一遍。 */
export interface Admin3Block {
  name: string;
  box: [number, number, number, number];
  path: Path2D;
  /** GCJ-02 度坐标环：球面模式逐顶点投影用（平面模式走 Path2D，不用它） */
  rings: number[][];
  units: AdminUnit[];
}

/** WGS-84 → GCJ-02（缓存里存的是原始坐标，偏移只在内存里做，不改文件格式） */
function toGcjRings(rings: number[][]): number[][] {
  return rings.map((ring) => {
    const out: number[] = [];
    for (let i = 0; i < ring.length; i += 2) {
      const [lng, lat] = wgs84ToGcj02(ring[i], ring[i + 1]);
      out.push(lng, lat);
    }
    return out;
  });
}

/** 把 WGS-84 环加进 Path2D（内部转 GCJ-02，和其余图层同一坐标系） */
function addRings(path: Path2D, rings: number[][], out?: number[][]) {
  for (const ring of rings) {
    if (ring.length < 8) continue;
    const conv: number[] = [];
    for (let i = 0; i < ring.length; i += 2) {
      const [lng, lat] = wgs84ToGcj02(ring[i], ring[i + 1]);
      conv.push(lng, lat);
      const x = lngToWorldX(lng, 0);
      const y = latToWorldY(lat, 0);
      if (i === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    }
    path.closePath();
    if (out) out.push(conv);
  }
}

function boxOfRings(rings: number[][]): [number, number, number, number] {
  let minX = 999, maxX = -999, minY = 999, maxY = -999;
  for (const r of rings) {
    for (let i = 0; i < r.length; i += 2) {
      minX = Math.min(minX, r[i]);
      maxX = Math.max(maxX, r[i]);
      minY = Math.min(minY, r[i + 1]);
      maxY = Math.max(maxY, r[i + 1]);
    }
  }
  return [minX, minY, maxX, maxY];
}

/** 读本地包；失败只警告一次，不联网、不写盘 */
let warned = new Set<string>();
async function readPack(app: App, file: string, level: 2 | 3): Promise<RawUnit[] | null> {
  try {
    const path = `${app.vault.configDir}/plugins/fangyu/data/${file}`;
    if (!(await app.vault.adapter.exists(path))) return null;
    const doc = JSON.parse(await app.vault.adapter.read(path)) as RawPack;
    if (doc.format !== "fangyu-china-admin/1" || doc.level !== level || !Array.isArray(doc.units)) {
      if (!warned.has(file)) {
        warned.add(file);
        console.warn(`[fangyu] ${file} 格式不对`);
      }
      return null;
    }
    return doc.units.filter((u) => u && typeof u.n === "string" && Array.isArray(u.r) && u.r.length > 0);
  } catch (e) {
    if (!warned.has(file)) {
      warned.add(file);
      console.error(`[fangyu] ${file} 读取失败`, e);
    }
    return null;
  }
}

function toUnit(u: RawUnit): AdminUnit {
  const [lng, lat] = wgs84ToGcj02(u.a[0], u.a[1]);
  return {
    name: u.n,
    province: u.p ?? "",
    city: u.c,
    anchor: { lng, lat },
    weight: Number.isFinite(u.w) ? u.w : 0.01,
    box: u.b,
  };
}

/** 市级：全部单元合并路径 + 单元注记表 */
export async function loadChinaAdmin2(app: App): Promise<Admin2Data | null> {
  const raw = await readPack(app, ADMIN2_FILE, 2);
  if (!raw?.length) return null;
  const path = new Path2D();
  const rings: number[][] = [];
  const units: AdminUnit[] = [];
  for (const u of raw) {
    addRings(path, u.r, rings);
    units.push(toUnit(u));
  }
  units.sort((a, b) => b.weight - a.weight);
  return { path, rings, units };
}

/** 县级：按省分块。省内所有区县共用一个 Path2D，便于视口裁剪 */
export async function loadChinaAdmin3(app: App): Promise<Admin3Block[] | null> {
  const raw = await readPack(app, ADMIN3_FILE, 3);
  if (!raw?.length) return null;
  const byProvince = new Map<string, { rings: number[][]; units: AdminUnit[] }>();
  for (const u of raw) {
    // 有地级市就按市分块；直辖市/直管县没有 c，退回按省分块
    const key = u.c || u.p || "其他";
    let slot = byProvince.get(key);
    if (!slot) {
      slot = { rings: [], units: [] };
      byProvince.set(key, slot);
    }
    for (const ring of toGcjRings(u.r)) slot.rings.push(ring);
    slot.units.push(toUnit(u));
  }
  const out: Admin3Block[] = [];
  for (const [name, slot] of byProvince) {
    const path = new Path2D();
    for (const ring of slot.rings) {
      for (let i = 0; i < ring.length; i += 2) {
        const x = lngToWorldX(ring[i], 0);
        const y = latToWorldY(ring[i + 1], 0);
        if (i === 0) path.moveTo(x, y);
        else path.lineTo(x, y);
      }
      path.closePath();
    }
    out.push({ name, box: boxOfRings(slot.rings), path, rings: slot.rings, units: slot.units });
  }
  out.sort((a, b) => a.name.localeCompare(b.name, "zh"));
  return out;
}
