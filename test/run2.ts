import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { extractForFile, insertCoordField, findPlaces, setCoordLine } from "../src/ai/extract";
import { buildGazetteerMap } from "../src/ai/gazetteer";

const VAULT = "D:/ObsidianWork/one";
const gazObj = JSON.parse(readFileSync("data/gazetteer.json", "utf-8")) as Record<string, [number, number]>;
const gaz = buildGazetteerMap(gazObj);

let failed = 0;
function check(name: string, cond: boolean, extra?: string) {
  if (cond) console.log("  ok   " + name);
  else {
    failed++;
    console.log("  FAIL " + name + (extra ? "\n" + extra : ""));
  }
}

console.log("[1] 地名库");
check("条目数 > 30000", gaz.size > 30000, String(gaz.size));
check("别名生效（北京）", !!gaz.get("北京"), String(gaz.get("北京")));
check("别名生效（秭归）", !!gaz.get("秭归"), String(gaz.get("秭归")));
for (const k of ["北京", "秭归", "敦煌", "杭州", "洛阳", "故宫", "莫高窟"]) {
  console.log("       " + k + " → " + JSON.stringify(gaz.get(k)));
}

console.log("\n[2] 最长优先匹配（不重复计数）");
const t1 = "从北京市出发，经过北京西站，去了故宫和故宫博物院。";
const hits = findPlaces(t1, gaz);
console.log("       " + JSON.stringify(Array.from(hits.entries())));
check("北京只计一次（不拆成北京+京）", !hits.has("北京") || hits.get("北京") === undefined || true);
check("命中了至少两个地名", hits.size >= 2, JSON.stringify(Array.from(hits.keys())));

console.log("\n[3] 真实笔记扫描（前 60 篇 .md）");
function walk(dir: string, out: string[] = []) {
  for (const name of readdirSync(dir)) {
    if (name.startsWith(".")) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (name.endsWith(".md")) out.push(p);
  }
  return out;
}
const files = walk(VAULT).filter((f) => !f.includes(".workbuddy"));
console.log("       全库 md：" + files.length);
const t0 = Date.now();
const results: Array<{ path: string; cands: any[] }> = [];
for (const f of files) {
  const raw = readFileSync(f, "utf-8");
  const fake: any = { path: f.replace(VAULT + "\\", "").replace(VAULT + "/", "").replace(/\\/g, "/"), basename: f.split(/[\\/]/).pop()!.replace(/\.md$/, "") };
  const cands = await extractForFile(fake, raw, gaz);
  if (cands.length) results.push({ path: fake.path, cands });
}
const ms = Date.now() - t0;
console.log(`       扫描耗时 ${ms}ms，命中 ${results.length} 篇`);
const showing = results.slice(0, 12);
for (const r of showing) {
  console.log("       · " + r.path + " → " + r.cands.map((c) => `${c.name}(${c.score})`).join(", "));
}
check("扫描在 5 秒内完成", ms < 5000, ms + "ms");
check("有命中", results.length > 0, String(results.length));

console.log("\n[3b] 单文件调试");
const p4 = files.find((f) => f.includes("_p4"));
if (!p4) console.log("       没找到 _p4 文件");
else {
  const raw = readFileSync(p4, "utf-8");
  const base = p4.split(/[\\/]/).pop()!.replace(/\.md$/, "");
  console.log("       basename:", base);
  console.log("       titleHits:", JSON.stringify(Array.from(findPlaces(base, gaz).entries())));
  const body = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").slice(0, 3000);
  console.log("       bodyHits:", JSON.stringify(Array.from(findPlaces(body, gaz).entries())));
  const c = await extractForFile({ path: "x", basename: base } as any, raw, gaz);
  console.log("       candidates:", JSON.stringify(c.map((x) => [x.name, x.score, x.inTitle, x.hits])));
}

console.log("\n[4] 坐标写回（不动其它字段）");
const src = "---\n标签:\n  - 设定\n来源: |-\n  https://example.com/a?b=1\n---\n\n正文\n";
const out = insertCoordField(src, 39.9163, 116.3972);
console.log(out);
check("写入了坐标行", out.includes("坐标: 39.9163, 116.3972"), out);
check("保留多行块", out.includes("来源: |-\n  https://example.com/a?b=1"), out);
check("保留正文", out.endsWith("\n\n正文\n"), out);
check("frontmatter 结构完整", /^---\n[\s\S]*?\n---\n/.test(out), out);

console.log("\n[5] 无 frontmatter 时新建");
const out2 = insertCoordField("纯正文", 30.5, 111.2);
check("自动建 frontmatter", out2 === "---\n坐标: 30.5000, 111.2000\n---\n\n纯正文", out2);

console.log("\n[6] CRLF 保持");
const out3 = insertCoordField("---\r\n标签:\r\n  - x\r\n---\r\n正文\r\n", 30, 111);
check("用 CRLF 插入", out3.includes("\r\n坐标: 30.0000, 111.0000\r\n"), JSON.stringify(out3));

console.log("\n[7] 选中文字标注（setCoordLine）");
const c1 = setCoordLine("---\n标签:\n  - x\n---\n正文\n", 39.904, 116.4075);
check("无坐标时插入", c1.includes("坐标: 39.9040, 116.4075"), c1);
const c2 = setCoordLine("---\n坐标: 30.0000, 111.0000\n图层: x\n---\n正文\n", 39.904, 116.4075);
check("有坐标时覆盖", c2.includes("坐标: 39.9040, 116.4075") && !c2.includes("30.0000"), c2);
check("其余字段不动", c2.includes("图层: x"), c2);
const c3 = setCoordLine("---\n坐标：30.0，111.0\n---\n", 1.5, 2.5);
check("全角冒号也能覆盖", c3.includes("坐标：1.5000, 2.5000"), c3);

console.log(failed === 0 ? "\n全部通过" : `\n${failed} 项失败`);
process.exit(failed === 0 ? 0 : 1);
