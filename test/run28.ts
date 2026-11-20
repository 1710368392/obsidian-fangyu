// 第 28 组：演出台的关键帧 / 区间 frontmatter 行级回写
import { load } from "js-yaml";
import { setFieldBlock, setFieldLine } from "../src/ai/extract";
import { keyframeBlockLines } from "../src/show/keyframes";
import type { PlaceKeyframe } from "../src/core/scene/types";

let pass = 0;
let fail = 0;
const check = (name: string, cond: boolean, extra = "") => {
  if (cond) pass++;
  else { fail++; console.error(`  ✗ ${name}${extra ? "\n" + extra : ""}`); }
};
const fmOf = (raw: string): any => {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
  return m ? load(m[1]) : null;
};

const keys: PlaceKeyframe[] = [
  { t: 208, ease: "outCubic", props: { opacity: 1, scale: 1.2, aura: 2.4 } },
  { t: 207.5, ease: "inOut", props: { opacity: 0, auraAlpha: 0.5 } },
];

// 1) 旧块被整块替换；其它字段、正文、键名原样
{
  const src = ["---", "类型: 地点", "存在: 207..208", "关键帧:", "  - 年: 207", "    透明度: 0.2", "分组: 战役", "---", "", "正文保留"].join("\n");
  const out = setFieldBlock(src, ["关键帧", "keyframes"], keyframeBlockLines(keys));
  const fm = fmOf(out);
  check("旧块整块替换", Array.isArray(fm?.关键帧) && fm.关键帧.length === 2, JSON.stringify(fm));
  check("年按升序写回", fm?.关键帧?.[0]?.年 === "207-07" && fm?.关键帧?.[1]?.年 === 208, JSON.stringify(fm?.关键帧));
  check("属性写入", fm?.关键帧?.[1]?.缩放 === 1.2 && fm?.关键帧?.[1]?.光环 === 2.4);
  check("缓动保留", fm?.关键帧?.[1]?.缓动 === "outCubic");
  check("其它字段未动", fm?.存在 === "207..208" && fm?.分组 === "战役");
  check("正文未动", out.endsWith("正文保留"));
  check("没有重复键", (out.match(/^关键帧:/gm) ?? []).length === 1);
}

// 2) 没有关键帧字段 → 插到 frontmatter 末尾
{
  const src = ["---", "类型: 地点", "存在: 208", "---", "正文"].join("\n");
  const out = setFieldBlock(src, ["关键帧", "keyframes"], keyframeBlockLines([keys[0]]));
  const fm = fmOf(out);
  check("无字段时插入", fm?.关键帧?.[0]?.透明度 === 1);
  check("插入后存在还在", fm?.存在 === 208);
}

// 3) 删除块
{
  const src = ["---", "类型: 地点", "关键帧:", "  - 年: 208", "    透明度: 1", "存在: 208", "---", "正文"].join("\n");
  const out = setFieldBlock(src, ["关键帧", "keyframes"], null);
  const fm = fmOf(out);
  check("整块删除", fm && fm.关键帧 === undefined);
  check("删除不误伤后一个字段", fm?.存在 === 208);
}

// 4) 英文别名沿用
{
  const src = ["---", "keyframes:", "  - t: 208", "---"].join("\n");
  const out = setFieldBlock(src, ["关键帧", "keyframes"], keyframeBlockLines([keys[0]]));
  check("别名沿用", /^keyframes:/m.test(out) && !/^关键帧:/m.test(out));
}

// 5) 区间：有则换、无则插
{
  const a = setFieldLine(["---", "类型: 地点", "存在: 200..201", "---"].join("\n"), ["存在", "存续"], "208..209");
  check("区间替换", fmOf(a)?.存在 === "208..209");
  const b = setFieldLine(["---", "类型: 地点", "---"].join("\n"), ["存在", "存续"], "208..209");
  check("区间插入", fmOf(b)?.存在 === "208..209");
}

// 6) CRLF 保持
{
  const src = "---\r\n类型: 地点\r\n---\r\n正文";
  const out = setFieldLine(src, ["存在"], "208");
  check("CRLF 保持", out.includes("\r\n") && !/[^\r]\n/.test(out), JSON.stringify(out));
}

console.log(`run28: ${pass} pass / ${fail} fail`);
if (fail) process.exitCode = 1;
