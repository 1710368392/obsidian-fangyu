// 第 27 组单测：地图卡片的摘要提取（含「正文只有一个嵌入」的情形）
// 背景（2026-10-27）：笔记「混乱图书馆」正文只有 `![[斑驳印章文字]]`，
// 老实现把嵌入整段删掉 → 摘要为空 → 卡片显示「这篇笔记没有正文」。
import { parseExcerptBody } from "../src/ui/excerpt";

let pass = 0;
let fail = 0;
const ok = (cond: boolean, msg: string): void => {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  ✗ ${msg}`);
  }
};

const FM = "---\n类型: 地点\n坐标: 38.86574, 112.13626\n---\n";

// ① 正文只有嵌入：文本为空，但要把嵌入目标交出来（调用方据此跟进去）
{
  const r = parseExcerptBody(`${FM}\n![[斑驳印章文字]]\n`);
  ok(r.text === "", `只有嵌入 → 文本应为空，实际 ${JSON.stringify(r.text)}`);
  ok(r.embeds.join("|") === "斑驳印章文字", `应捕获嵌入目标，实际 ${r.embeds.join("|")}`);
}

// ② 有正文 + 嵌入：文本取正文，嵌入照样列出
{
  const r = parseExcerptBody(`${FM}\n北沱隧道 2021 年通车。\n\n![[示意图.png]]\n`);
  ok(r.text === "北沱隧道 2021 年通车。", `正文应保留，实际 ${JSON.stringify(r.text)}`);
  ok(r.embeds.join("|") === "示意图.png", `图片嵌入也要列出（由调用方按扩展名过滤），实际 ${r.embeds.join("|")}`);
}

// ③ 小节嵌入 / 别名嵌入：目标只取笔记名
{
  const r = parseExcerptBody(`${FM}\n![[人物志#出身]]\n![[人物志|小传]]\n`);
  ok(r.embeds.every((x) => x === "人物志"), `小节/别名应归一到笔记名，实际 ${r.embeds.join("|")}`);
  ok(r.embeds.length === 1, `同一目标应去重，实际 ${r.embeds.length} 个`);
}

// ④ 普通链接保留可读文字
{
  const r = parseExcerptBody(`${FM}\n参见 [[长安|京城]] 与 [[洛阳]]。\n`);
  ok(r.text === "参见 京城 与 洛阳。", `链接应替换成别名/名字，实际 ${JSON.stringify(r.text)}`);
}

// ⑤ 标题的 # 要去掉、连续空行压成一行
{
  const r = parseExcerptBody(`${FM}\n## 斑驳印章文字\n\n第一段\n\n\n第二段\n`);
  ok(r.text === "斑驳印章文字\n第一段\n第二段", `标题# 与空行处理异常，实际 ${JSON.stringify(r.text)}`);
}

console.log(`摘要提取：${pass} 项通过，${fail} 项失败`);
if (fail) process.exit(1);
