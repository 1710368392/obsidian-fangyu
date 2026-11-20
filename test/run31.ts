// 第 31 组：内置三国素材包的完整性。
//
// 这组测试盯的是「用户能打开、能播、能改」：
//  - 地点坐标合法，路线每一站都能解析，故事的文字/运镜/轨道引用闭合；
//  - 所有引用写法都落在 UI 写得出的形状里（p:路径#0 / r:册#id / t:id / c:id）；
//  - 旧 `p:` id 能按路径归一到稳定 id。
import fs from "node:fs";
import path from "node:path";
import { parseYaml } from "obsidian";
import { parseCameraClips, parseSchedule, parseTexts, parseTimebase } from "../src/core/scene/parse";
import { normalizePlaceKey, parseLanes } from "../src/core/scene/lanes";
import { readRouteBook } from "../src/index/routeBook";
import { parseEngagements } from "../src/index/engagements";
import { frontmatterField, setField, stripScope } from "../src/pack/frontmatter";
import { iconDef } from "../src/map/icons";

let pass = 0;
let fail = 0;
const check = (name: string, cond: boolean, extra = "") => {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  ✗ ${name}${extra ? "\n" + extra : ""}`);
  }
};

const ROOT = path.resolve("data/presets/三国.fangyu");
const PACK = "__PACK__";

function walk(abs: string, rel = ""): string[] {
  const out: string[] = [];
  for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
    const r = rel ? `${rel}/${ent.name}` : ent.name;
    if (ent.isDirectory()) out.push(...walk(path.join(abs, ent.name), r));
    else out.push(r.replace(/\\/g, "/"));
  }
  return out.sort((a, b) => a.localeCompare(b, "zh"));
}

function front(text: string): { fm: Record<string, any>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n)?/.exec(text);
  if (!m) return { fm: {}, body: text };
  return { fm: parseYaml(m[1]) ?? {}, body: text.slice(m[0].length).trim() };
}

const files = walk(ROOT);
const mdFiles = files.filter((f) => f.toLowerCase().endsWith(".md"));
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));

// 1) 清单与文件对得上
{
  check("manifest 是 fangyu-pack/1", manifest.format === "fangyu-pack/1" && manifest.schema === 1);
  check("manifest 标题/主演出存在", manifest.title === "三国" && mdFiles.includes(manifest.scene), String(manifest.scene));
  const listed = new Set<string>(Array.isArray(manifest.files) ? manifest.files : []);
  for (const f of listed) check(`清单文件存在：${f}`, files.includes(f));
  for (const f of mdFiles) check(`笔记进清单：${f}`, listed.has(f));
  check("没有把 manifest 自己列进 files", !listed.has("manifest.json"));
}

// 2) 地点：坐标 / 分组 / 层级 / 图标
const places = new Map<string, { rel: string; fm: Record<string, any>; body: string }>();
// 图标键**只在注册表里查**，不再抄一份名单：抄来的名单会停在旧时代，
// 把「包里的图标键其实渲染不出来」这种坏状态当成期望钉死（2026-11-02 就踩到了）。
for (const rel of mdFiles) {
  const { fm, body } = front(fs.readFileSync(path.join(ROOT, rel), "utf8"));
  const type = String(fm["类型"] ?? "");
  check(`没有废弃的事件类型：${rel}`, type !== "事件", String(type));
  if (type === "地点") {
    const name = path.basename(rel, ".md");
    check(`地点名唯一：${name}`, !places.has(name), name);
    places.set(name, { rel, fm, body });
    const coord = String(fm["坐标"] ?? "").match(/^(-?\d+(?:\.\d+)?)\s*[,，]\s*(-?\d+(?:\.\d+)?)$/);
    check(`坐标合法：${name}`, !!coord, String(fm["坐标"]));
    check(`分组在都邑/战役/关隘：${name}`, ["都邑", "战役", "关隘"].includes(String(fm["图层"] ?? fm["分组"] ?? "")), String(fm["图层"] ?? fm["分组"]));
    check(`层级非空：${name}`, String(fm["层级"] ?? "").trim().length > 0, String(fm["层级"]));
    check(`存在非空：${name}`, String(fm["存在"] ?? "").trim().length > 0, String(fm["存在"]));
    check(`图标能解析：${name}`, !!iconDef(String(fm["图标"] ?? "")), String(fm["图标"]));
  }
}
check("地点总数 48", places.size === 48, String(places.size));
const layerOf = (p: { fm: Record<string, unknown> }) => String(p.fm["图层"] ?? p.fm["分组"] ?? "");
check("都邑 12", [...places.values()].filter((p) => layerOf(p) === "都邑").length === 12);
check("战役 26", [...places.values()].filter((p) => layerOf(p) === "战役").length === 26);
check("关隘 10", [...places.values()].filter((p) => layerOf(p) === "关隘").length === 10);

// 3) 路线册：每条 >=2 站，站名/内联坐标都能解析，交战 DSL 能读
const routeBookRel = mdFiles.find((f) => {
  const { fm } = front(fs.readFileSync(path.join(ROOT, f), "utf8"));
  return String(fm["类型"] ?? "") === "路线册";
});
const routeBookText = routeBookRel ? fs.readFileSync(path.join(ROOT, routeBookRel), "utf8") : "";
const doc = readRouteBook(routeBookText);
check("路线册可读", !!doc);
const routeIds = new Set<string>();
if (doc) {
  check("路线 10 条", doc.routes.length === 10, String(doc.routes.length));
  for (const r of doc.routes) {
    const id = String(r["id"] ?? "");
    const name = String(r["名称"] ?? "");
    check(`路线 id 非空且唯一：${name}`, !!id && !routeIds.has(id), id);
    routeIds.add(id);
    const stops = Array.isArray(r["停靠"]) ? r["停靠"] : [];
    check(`路线站点 >=2：${name}`, stops.length >= 2, String(stops.length));
    for (const stop of stops) {
      const s = String(stop);
      const whole = /^\[\[(.+?)\]\](?:\s*\|\s*(.*))?$/.exec(s.trim());
      if (whole) {
        const target = whole[1].split("#")[0].split("|")[0].trim();
        const base = target.split("/").pop() || target;
        check(`引用站能对上地点：${name} · ${base}`, places.has(base), s);
      } else {
        const parts = s.split("|").map((x) => x.trim());
        const cm = parts[1]?.match(/^(-?\d+(?:\.\d+)?)\s*[,，]\s*(-?\d+(?:\.\d+)?)$/);
        check(`内联站坐标合法：${name} · ${parts[0]}`, !!cm, s);
      }
    }
    const fights = parseEngagements(r["交战"]);
    check(`交战可解析：${name}`, (r["交战"] ? fights.length >= 1 : true));
    for (const f of fights) {
      check(`交战至少两方：${name}`, f.sides.length >= 2, String(f.sides.length));
      for (const side of f.sides) {
        check(`交战方有路径：${name} · ${side.name}`, side.path.length > 0);
      }
    }
  }
}

// 4) 故事：时基 / 文字 / 运镜 / 轨道引用闭合
const storyRels = mdFiles.filter((f) => {
  const { fm } = front(fs.readFileSync(path.join(ROOT, f), "utf8"));
  return String(fm["类型"] ?? "") === "故事";
});
check("故事 5 场", storyRels.length === 5, String(storyRels.length));
const layerNames = new Set<string>((manifest?.preset?.layers ?? []).map((l: any) => String(l.name)));

for (const rel of storyRels) {
  const { fm } = front(fs.readFileSync(path.join(ROOT, rel), "utf8"));
  const name = String(fm["名称"] ?? rel);
  const span = String(fm["存在"] ?? "").match(/^(-?\d+(?:\.\d+)?)\.\.(-?\d+(?:\.\d+)?)$/);
  check(`故事有存在区间：${name}`, !!span, String(fm["存在"]));
  const t0 = span ? Number(span[1]) : 0;
  const t1 = span ? Number(span[2]) : 0;
  const timebase = parseTimebase(fm["时基"]);
  check(`时基合法：${name}`, timebase != null && timebase > 0, String(fm["时基"]));

  const texts = parseTexts(fm["文字"]) ?? [];
  const cams = parseCameraClips(fm["运镜"]) ?? [];
  const rawTexts = Array.isArray(fm["文字"]) ? fm["文字"].length : 0;
  const rawCams = Array.isArray(fm["运镜"]) ? fm["运镜"].length : 0;
  check(`文字全部可解析：${name}`, texts.length === rawTexts, `${texts.length}/${rawTexts}`);
  check(`运镜全部可解析：${name}`, cams.length === rawCams, `${cams.length}/${rawCams}`);
  for (const t of texts) {
    check(`文字在故事区间内：${name} · ${t.text}`, t.from >= t0 - 1e-6 && t.to <= t1 + 1e-6, `${t.from}..${t.to} / ${t0}..${t1}`);
  }
  for (const c of cams) {
    check(`运镜在故事区间内：${name} · ${c.name}`, c.from >= t0 - 1e-6 && c.to <= t1 + 1e-6, `${c.from}..${c.to}`);
  }

  const lanes = parseLanes(fm["轨道"]);
  const keys = lanes.flat();
  check(`故事有轨道：${name}`, lanes.length > 0 && keys.length > 0);
  const textIds = new Set(texts.map((t) => "t:" + t.id));
  const camIds = new Set(cams.map((c) => "c:" + c.id));
  for (const key of keys) {
    if (key.startsWith("t:")) check(`轨道文字引用存在：${name} · ${key}`, textIds.has(key), key);
    else if (key.startsWith("c:")) check(`轨道运镜引用存在：${name} · ${key}`, camIds.has(key), key);
    else if (key.startsWith("p:")) {
      const raw = key.slice(2);
      check(`轨道地点带包占位：${name} · ${key}`, raw.startsWith(`${PACK}/`), raw);
      const rest = raw.slice(PACK.length + 1);
      const cut = rest.lastIndexOf("#");
      const relPath = cut >= 0 ? rest.slice(0, cut) : rest;
      check(`轨道地点文件存在：${name} · ${relPath}`, mdFiles.includes(relPath), relPath);
      check(`轨道地点用稳定尾号 #0：${name} · ${key}`, cut >= 0 && rest.slice(cut + 1) === "0", key);
    } else if (key.startsWith("r:")) {
      const raw = key.slice(2);
      check(`轨道路线带包占位：${name} · ${key}`, raw.startsWith(`${PACK}/${routeBookRel}`), raw);
      const id = raw.slice(raw.lastIndexOf("#") + 1);
      check(`轨道路线 id 存在：${name} · ${id}`, routeIds.has(id), id);
    } else {
      check(`轨道键类型合法：${name} · ${key}`, false, key);
    }
  }
  // 每条文字/运镜都进轨：用户打开演出台就能看到，不需要再拖一次
  for (const t of texts) check(`文字进轨：${name} · ${t.text}`, keys.includes("t:" + t.id));
  for (const c of cams) check(`运镜进轨：${name} · ${c.name}`, keys.includes("c:" + c.id));

  const schedule = parseSchedule(fm["调度"]);
  check(`调度可解析：${name}`, !!schedule, String(fm["调度"]));
  for (const l of schedule?.layers ?? []) check(`调度层在预置层里：${name} · ${l}`, layerNames.has(l), l);
}

// 5) 预置层定义与包内目录一致
{
  const defs = manifest?.preset?.layers ?? [];
  check("预置层 4 个", defs.length === 4, String(defs.length));
  for (const l of defs) {
    const dir = String(l.dir ?? "");
    check(`层目录有笔记：${l.name}`, mdFiles.some((f) => f.startsWith(dir + "/")), dir);
    check(`层图标能解析：${l.name}`, !!iconDef(String(l.icon ?? "")), String(l.icon));
  }
}

// 6) 旧 `p:` 引用归一
{
  const refs = [{ id: "a/洛阳.md#0", path: "a/洛阳.md", legacyIds: ["a/洛阳.md#97"] }];
  check("旧 id 命中 legacyIds", normalizePlaceKey("p:a/洛阳.md#97", refs) === "p:a/洛阳.md#0");
  check("任意旧尾号按路径归一", normalizePlaceKey("p:a/洛阳.md#123", refs) === "p:a/洛阳.md#0");
  check("未知地点原样保留", normalizePlaceKey("p:missing.md#1", refs) === "p:missing.md#1");
  check("非 p 键不动", normalizePlaceKey("t:t1", refs) === "t:t1");
}

// 7) 出处与许可：manifest 必须显式带键，且值能从场景笔记复现（重新打包才不会丢）
{
  for (const k of ["author", "license", "rights"]) {
    check(`manifest 带 ${k} 键`, Object.prototype.hasOwnProperty.call(manifest, k), JSON.stringify(manifest[k]));
  }
  check("三国包声明了作者", typeof manifest.author === "string" && (manifest.author as string).length > 0);
  const sceneText = fs.readFileSync(path.join(ROOT, manifest.scene), "utf8");
  check(
    "作者可在场景笔记里复现",
    frontmatterField(sceneText, "作者") === manifest.author,
    `${frontmatterField(sceneText, "作者")} vs ${manifest.author}`
  );
  check("许可未声明时是 null 而不是缺键", manifest.license === null);
}

// 8) frontmatter 工具（纯字符串；包与场景笔记共用同一套宽松匹配）
{
  const t = '---\n类型: 故事\n作者: "张三"\n许可：CC BY-NC 4.0\n授权:\n---\n正文\n作者: 不算';
  check("半角冒号 + 引号值", frontmatterField(t, "作者") === "张三");
  check("全角冒号", frontmatterField(t, "许可") === "CC BY-NC 4.0");
  check("空值按未声明", frontmatterField(t, "授权") === null);
  check("缺键 → null", frontmatterField(t, "不存在") === null);
  check("没有 frontmatter → null", frontmatterField("正文而已", "作者") === null);
  check("不越界读正文同名行", frontmatterField(t, "作者") === "张三" && t.split("---")[2].includes("作者: 不算"));
  check("setField 覆盖已有行", setField(t, "作者", "李四").includes("作者: 李四"));
  check("stripScope 只去范围行", !stripScope("---\n范围: a/b\n类型: 故事\n---\n").includes("范围"));
}

if (fail) {
  console.error(`run31: ${pass} 通过, ${fail} 失败`);
  process.exit(1);
}
console.log(`run31: ${pass} 项通过`);
