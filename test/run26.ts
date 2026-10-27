// 第 26 组单测：新建标点时「引用笔记」生成的嵌入链接
// 背景（2026-10-27 用户报）：选完笔记后正文里只有 `[[笔记]]`（一个链接），
// 少了前面的 `!`，所以看不到笔记内容。
import { buildEmbedLink } from "../src/ui/embedLink";

let pass = 0;
let fail = 0;
const ok = (cond: boolean, msg: string): void => {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  ✗ ${msg}`);
  }
};

// ① 唯一名字：用 basename，且必须是嵌入
{
  const all = [
    { basename: "测试", path: "地图场景/测试.md" },
    { basename: "另一篇", path: "地图场景/另一篇.md" },
  ];
  const got = buildEmbedLink(all, all[0]);
  ok(got === "![[测试]]", `唯一名 → 期望 ![[测试]]，实际 ${got}`);
  ok(got.startsWith("!["), "必须带 ! 前缀（否则只是一个链接）");
}

// ② 同名两篇：带路径，避免绑错
{
  const all = [
    { basename: "长安", path: "地图场景/唐/长安.md" },
    { basename: "长安", path: "地图场景/汉/长安.md" },
  ];
  const got = buildEmbedLink(all, all[1]);
  ok(got === "![[地图场景/汉/长安]]", `同名 → 期望带路径，实际 ${got}`);
  ok(!got.includes(".md"), "路径里不要带 .md 扩展名");
}

// ③ 名字里有空格 / 括号 / 中文标点：原样保留，不加转义
{
  const all = [{ basename: "甲 (旧) 备注", path: "x/甲 (旧) 备注.md" }];
  const got = buildEmbedLink(all, all[0]);
  ok(got === "![[甲 (旧) 备注]]", `特殊字符 → 实际 ${got}`);
}

// ④ 只有一篇时不该退化成裸链接
{
  const all = [{ basename: "独苗", path: "a/独苗.md" }];
  ok(buildEmbedLink(all, all[0]).startsWith("![[") && buildEmbedLink(all, all[0]).endsWith("]]"), "首尾必须是 ![[ … ]]");
}

console.log(`引用笔记嵌入：${pass} 项通过，${fail} 项失败`);
if (fail) process.exit(1);
