// 「幕」（`节奏.幕:`）的解析：分段/停顿自动推导 + 中文序号
import { parseTempo } from "../src/scene/parse";

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean) => {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  ✗ ${name}`);
  }
};
const eq = (name: string, got: any, want: any) => {
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a === b) pass++;
  else {
    fail++;
    console.error(`  ✗ ${name}\n   got  ${a}\n   want ${b}`);
  }
};

// 1) 只写幕：分段与停顿自动推导
{
  const t = parseTempo({
    幕: [
      { 名称: "群雄逐鹿", 起: 184, 止: 200, 色调: "#e9c88f" },
      { 名称: "三分天下", 起: 207, 止: 214 },
    ],
  })!;
  ok("解析出两幕", t.acts.length === 2);
  ok("幕名保留", t.acts[0].name === "群雄逐鹿" && t.acts[1].name === "三分天下");
  ok("色调只认 hex", t.acts[0].tone === "#e9c88f" && t.acts[1].tone === undefined);
  eq("自动分段 = 幕的起止", t.segments, [
    { from: 184, to: 200, rate: 6 },
    { from: 207, to: 214, rate: 6 },
  ]);
  eq("自动停顿 = 每幕结束停 1.2 秒", t.holds, [
    { year: 200, seconds: 1.2 },
    { year: 214, seconds: 1.2 },
  ]);
}

// 2) 手写了分段/停顿就别覆盖
{
  const t = parseTempo({
    基础速度: 3,
    分段: [{ 起: 184, 止: 280, 速度: 5 }],
    停顿: [{ 年: 208, 秒: 2 }],
    幕: [{ 名称: "全场", 起: 184, 止: 280 }],
  })!;
  eq("手写分段不被覆盖", t.segments, [{ from: 184, to: 280, rate: 5 }]);
  eq("手写停顿不被覆盖", t.holds, [{ year: 208, seconds: 2 }]);
  ok("幕仍然解析", t.acts.length === 1 && t.acts[0].name === "全场");
}

// 3) 英文键也认
{
  const t = parseTempo({ acts: [{ name: "Act I", from: 1, to: 10, tone: "#ffffff" }] })!;
  ok("英文键", t.acts.length === 1 && t.acts[0].name === "Act I");
}

// 4) 脏数据：缺起止/止不大于起 的都丢掉
{
  const t = parseTempo({
    幕: [
      { 名称: "坏", 起: 10 },              // 缺止
      { 名称: "反", 起: 20, 止: 10 },      // 止不大于起
      { 起: 5, 止: 6 },                    // 缺名称
      { 名称: "好", 起: 5, 止: 6 },        // 合法
    ],
  })!;
  ok("只留合法的一幕", t.acts.length === 1 && t.acts[0].name === "好" && t.acts[0].from === 5);
}

// 5) 没有幕的老场景照旧
{
  const t = parseTempo({ 基础速度: 4 })!;
  ok("无幕时空数组", t.acts.length === 0);
  ok("无幕时不自动造停顿", t.holds.length === 0);
}

// 6) 字符串年份（"184"）也认
{
  const t = parseTempo({ 幕: [{ 名称: "甲", 起: "184", 止: "200" }] })!;
  ok("字符串年份", t.acts.length === 1 && t.acts[0].from === 184 && t.acts[0].to === 200);
}

console.log(`幕（acts）解析：${pass} 项通过，${fail} 项失败`);
if (fail > 0) process.exit(1);
