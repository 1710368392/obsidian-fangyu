/** 地图包：一个图志的可分享快照。
 *
 *  包 = 一个目录：
 *    三国.fangyu/
 *      manifest.json     版本、来源、文件清单
 *      00-场景.md         场景主控（范围/节奏/镜头/图版）
 *      都邑/*.md
 *      战事/*.md
 *
 *  关键决定（见 05-需求澄清 A3/A4）：
 *   - 包内是**副本**，不是指针；manifest 记来源，便于回溯版本
 *   - 包内场景笔记去掉 `范围:`，让它按「自己所在的目录」算范围 —— 这样解压到任何地方都自洽
 */

import { App, DataAdapter, TFile } from "obsidian";
import { safeFileName } from "../export/plate";
import { frontmatterField, setField, stripScope } from "./frontmatter";
import type { LookPreset } from "../store/lookPreset";

const PACK_FORMAT = "fangyu-pack/1";
export const PACK_SCHEMA = 1;

export interface PackManifest {
  format: typeof PACK_FORMAT;
  schema: number;
  app: "fangyu";
  /** 打包时的插件版本 */
  version: string;
  title: string;
  /** 包根内的相对路径；"." 表示包根 */
  scope: string;
  scene: string | null;
  created: string;
  /** 来源库名，纯记录 */
  source: string;
  /** 署名。取场景笔记的 `作者:`；没写就是 null——导入方会看到「未声明」提醒 */
  author?: string | null;
  /** 许可。取场景笔记 `许可:`（如「CC BY-NC 4.0」「仅自用」），null = 未声明 */
  license?: string | null;
  /** 授权补充说明。取场景笔记 `授权:`：能不能改、要不要回署、可否商用 */
  rights?: string | null;
  files: string[];
  /** 场景自带的底图世界；图片已随包，路径相对包根 */
  world?: { id: string; image: string | null };
  /** 指向包外、被剥成纯文字的链接（作者该知道漏了什么） */
  linkedOutside?: Array<{ from: string; target: string }>;
  /** 打包时被跳过的文件（目前只有非 md） */
  skipped: number;
  /** 随包带走的外观（图层 style / icon / alpha）。旧包没有这个字段，导入时安静跳过。 */
  look?: LookPreset;
  /** 随包带走的路线工作台数据（骨架/皮肤/动画）。旧包没有这个字段。 */
  routeStudio?: import("../show/routeStudioModel").RouteStudioData;
}

export interface PackResult {
  /** 包目录（库内相对路径） */
  dir: string;
  files: number;
  skipped: number;
  manifest: PackManifest;
}

/** 逐级建目录（adapter.mkdir 不递归） */
async function ensureDir(adapter: DataAdapter, path: string): Promise<void> {
  if (!path) return;
  const segs = path.split("/").filter(Boolean);
  let cur = "";
  for (const s of segs) {
    cur = cur ? cur + "/" + s : s;
    if (!(await adapter.exists(cur))) await adapter.mkdir(cur);
  }
}

function joinPath(a: string, b: string): string {
  if (!a) return b;
  if (!b) return a;
  return a.replace(/\/$/, "") + "/" + b;
}

/**
 * 把一个范围导成地图包。
 *
 * @param folder 范围内的目录（库内相对路径）
 * @param scenePath 场景笔记路径（在 folder 内）；null 表示没有主控
 * @param destRoot 包落在哪（库内相对路径）
 */
export async function exportPack(
  app: App,
  opts: {
    folder: string;
    scenePath: string | null;
    title: string;
    version: string;
    destRoot: string;
    /** 场景自带的底图世界（图片会一起打进包根） */
    world?: { id: string; image: string | null; source: string } | null;
    /** v1 轨道：笔记里的 `轨道:` 可能落后（v1 开启后不再写笔记），打包副本用这份覆盖。 */
    lanesOf?: (storyPath: string) => string[][] | null;
    /** 片段区间覆盖：素材笔记 → 有效的 `存在:` 写法（只写进包内副本，原笔记不动）。
     *  包格式没有片段区间字段，覆盖只能折算成副本笔记上的区间。 */
    overrideOf?: (notePath: string) => string | null;
    /** 随包带走的外观；不传就导出纯内容包，兼容旧行为。 */
    look?: LookPreset;
    /** 随包带走的路线工作台数据；不传 = 包里没有骨架。 */
    routeStudio?: import("../show/routeStudioModel").RouteStudioData;
  }
): Promise<PackResult> {
  const scope = opts.folder.replace(/\/$/, "");
  const prefix = scope + "/";
  const pick = app.vault
    .getFiles()
    .filter((f: TFile) => f.path.startsWith(prefix) && f.extension === "md")
    .sort((a, b) => a.path.localeCompare(b.path));

  if (!pick.length) throw new Error(`方舆：${scope} 里没有笔记可以打包`);

  const dir = joinPath(opts.destRoot, packFolderName(opts.title));
  await ensureDir(app.vault.adapter, dir);

  const files: string[] = [];
  const linkedOutside: Array<{ from: string; target: string }> = [];
  const copied = new Set<string>();
  let skipped = 0;
  /** 出处与许可从主控场景笔记读出来，只进 manifest，不另存一份数据 */
  let credit: { author: string | null; license: string | null; rights: string | null } = {
    author: null,
    license: null,
    rights: null,
  };

  const inScope = (path: string) => path.startsWith(prefix);

  // 底图：包内固定叫「底图.<ext>」，场景笔记里的 `底图:` 改写为这个相对名，
  // 于是包解压到任何目录都能找到自己的底图
  const world = opts.world ?? null;
  const worldExt = world?.image ? (world.image.split(".").pop() || "png").toLowerCase() : "";
  const worldName = world?.image ? `底图.${worldExt}` : null;

  for (const f of pick) {
    const rel = f.path.slice(prefix.length);
    const dest = joinPath(dir, rel);
    await ensureDir(app.vault.adapter, dest.split("/").slice(0, -1).join("/"));

    let text = await app.vault.read(f);
    // 多场景包：每篇 `类型: 场景` 都要剥掉 `范围:`，否则包里的第二个场景会指回原库目录
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
    if (fm && /^\s*类型\s*[:：]\s*(场景|故事)\s*$/m.test(fm[1])) text = stripScope(text);
    // v1 单一真源：副本按演出文件里的轨道写，原笔记的 `轨道:` 只当兼容读、不跟着改。
    const lanes = opts.lanesOf?.(f.path);
    if (lanes) text = setLanesField(text, lanes);
    // 片段覆盖折算进副本的 `存在:`：包解压后没有演出文件，覆盖只能落在笔记上
    const override = opts.overrideOf?.(f.path);
    if (override) text = setField(text, "存在", override);
    if (opts.scenePath && f.path === opts.scenePath && worldName) {
      text = setField(text, "底图", worldName);
    }
    if (opts.scenePath && f.path === opts.scenePath) {
      credit = {
        author: frontmatterField(text, "作者"),
        license: frontmatterField(text, "许可"),
        rights: frontmatterField(text, "授权"),
      };
    }

    // 链接处理：
    //   指向包内的笔记 → 原样保留（包内结构一致）
    //   指向包外的**图片嵌入** → 抄进 附件/ 并改写（图片是内容，不该丢）
    //   指向包外的笔记链接 → 剥成纯文字，记进 manifest.linkedOutside
    text = await rewriteLinks(app, text, f.path, rel, dir, inScope, linkedOutside, copied, (rel2) => {
      if (!files.includes(rel2)) files.push(rel2);
    });
    await app.vault.adapter.write(dest, text);
    files.push(rel);
  }

  // 范围内的图片附件一起带走（底图、示意图）。只收图片：
  // 包是数据，成片（mp4）和图版是产物，塞进来只会让包变重
  const ASSET_EXT = new Set(["png", "jpg", "jpeg", "webp", "gif", "svg"]);
  const assets = app.vault
    .getFiles()
    .filter(
      (f: TFile) =>
        f.path.startsWith(prefix) &&
        ASSET_EXT.has(f.extension.toLowerCase()) &&
        !f.path.includes(".fangyu/")
    );
  for (const f of assets) {
    const rel = f.path.slice(prefix.length);
    const dest = joinPath(dir, rel);
    await ensureDir(app.vault.adapter, dest.split("/").slice(0, -1).join("/"));
    const buf = await app.vault.readBinary(f);
    await app.vault.adapter.writeBinary(dest, buf);
    files.push(rel);
  }

  if (world?.image && worldName) {
    const src = world.image.includes("/")
      ? world.image
      : `${world.source.split("/").slice(0, -1).join("/")}/${world.image}`;
    if (await app.vault.adapter.exists(src)) {
      const buf = await app.vault.readBinary(app.vault.getAbstractFileByPath(src) as TFile);
      await app.vault.adapter.writeBinary(joinPath(dir, worldName), buf);
      files.push(worldName);
    } else {
      skipped++;
    }
  }

  const manifest: PackManifest = {
    format: PACK_FORMAT,
    schema: PACK_SCHEMA,
    app: "fangyu",
    version: opts.version,
    title: opts.title,
    scope: ".",
    scene: opts.scenePath ? opts.scenePath.slice(prefix.length) : null,
    created: new Date().toISOString(),
    source: app.vault.getName(),
    author: credit.author,
    license: credit.license,
    rights: credit.rights,
    files,
    world: world ? { id: world.id, image: worldName } : undefined,
    linkedOutside: linkedOutside.length ? linkedOutside : undefined,
    skipped,
    look: opts.look,
    routeStudio: opts.routeStudio,
  };
  await app.vault.adapter.write(
    joinPath(dir, "manifest.json"),
    JSON.stringify(manifest, null, 2)
  );

  return { dir, files: files.length, skipped, manifest };
}

/** 包目录名：<标题>.fangyu */
export function packFolderName(title: string): string {
  return `${safeFileName(title)}.fangyu`;
}

/** 用 v1 轨道覆盖副本的 `轨道:`（空 = 删掉该字段）；只改包内副本，不碰原笔记。
 *  写成一行 flow 序列（合法 YAML），避免自己拼缩进。 */
export function setLanesField(content: string, lanes: string[][]): string {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content);
  if (!fm) return content;
  const body = fm[1].split(/\r?\n/);
  const out: string[] = [];
  const want = lanes.some((l) => l.length) ? `轨道: ${JSON.stringify(lanes)}` : null;
  let replaced = false;
  for (let i = 0; i < body.length; i++) {
    if (!/^\s*轨道\s*[:：]/.test(body[i])) {
      out.push(body[i]);
      continue;
    }
    replaced = true;
    let j = i + 1;
    while (j < body.length && (/^\s+\S/.test(body[j]) || /^\s*-\s/.test(body[j]))) j++;
    if (want) out.push(want);
    i = j - 1;
  }
  if (!replaced && want) out.push(want);
  return content.replace(fm[0], `---\n${out.join("\n")}\n---`);
}

const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "webp", "gif", "svg"]);
const LINK_RE = /(!?)\[\[([^\]]+)\]\]/g;

function splitLink(inner: string): { target: string; alias: string } {
  const bar = inner.indexOf("|");
  const left = bar >= 0 ? inner.slice(0, bar) : inner;
  const alias = bar >= 0 ? inner.slice(bar + 1) : "";
  const hash = left.indexOf("#");
  const target = (hash >= 0 ? left.slice(0, hash) : left).trim();
  return { target, alias: alias || left.trim() };
}

/**
 * 把包外链接处理成包内自洽的形态。
 * 纯函数以外的副作用只有：往包里抄图片、往 files 里登记。
 */
export async function rewriteLinks(
  app: App,
  text: string,
  sourcePath: string,
  relFrom: string,
  packDir: string,
  inScope: (path: string) => boolean,
  linkedOutside: Array<{ from: string; target: string }>,
  copied: Set<string>,
  addFile: (rel: string) => void
): Promise<string> {
  const matches = Array.from(text.matchAll(LINK_RE));
  if (!matches.length) return text;

  let out = "";
  let last = 0;
  for (const m of matches) {
    const [raw, bang, inner] = m;
    const start = m.index ?? 0;
    out += text.slice(last, start);
    last = start + raw.length;

    const { target, alias } = splitLink(inner);
    if (!target) {
      out += raw; // [[#标题]] 自链接
      continue;
    }

    const dest = app.metadataCache.getFirstLinkpathDest(target, sourcePath);
    if (dest && inScope(dest.path)) {
      out += raw;
      continue;
    }

    // 图片嵌入：抄进包里，路径改成 附件/<文件名>
    const ext = (target.split(".").pop() || "").toLowerCase();
    if (bang && dest && IMAGE_EXT.has(ext)) {
      const base = dest.name || dest.path.split("/").pop() || "img";
      const rel = `附件/${base}`;
      if (!copied.has(rel)) {
        await ensureDir(app.vault.adapter, `${packDir}/附件`);
        const buf = await app.vault.readBinary(dest);
        await app.vault.adapter.writeBinary(`${packDir}/${rel}`, buf);
        copied.add(rel);
        addFile(rel);
      }
      out += `![[${rel}]]`;
      continue;
    }

    // 其余包外链接：剥成纯文字，记一笔
    linkedOutside.push({ from: relFrom, target });
    out += alias || target;
  }
  out += text.slice(last);
  return out;
}
