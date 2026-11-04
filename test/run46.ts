// 第 46 组：弹窗样式钩子的防漂移检查。
//
// 为什么需要这条测试：Obsidian 把弹窗挂在 body 下，而色板/字阶令牌只铺在
// .fangyu-view / .fy-dock-overlay / .fangyu-modal 三个作用域上。新弹窗忘了挂钩子
// 不会报错、不会白屏，只是里面所有 var(--fy-*) 静默失效（颜色掉成继承值）——
// 这种「看起来正常但色板不跟随主题」的缺陷只能靠断言挡住。
import { readFileSync, readdirSync } from "node:fs";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`);
  }
}

const UI = "src/ui";
const files = readdirSync(UI).filter((f) => f.endsWith(".ts"));

let totalCls = 0;
let totalHook = 0;
for (const f of files) {
  const txt = readFileSync(`${UI}/${f}`, "utf8");
  // 基类名以 Modal 结尾的都算：Modal / SuggestModal / FuzzySuggestModal —— 后两个同样挂 body、
  // 同样吃 var(--fy-*)，2026-11-05 就是被这两个漏掉的（quickJump、sceneSwitch）。
  const ncls =
    (txt.match(/^(?:export )?(?:abstract )?class\s+\w+\s+extends\s+\w*Modal\b/gm) || []).length;
  if (!ncls) continue;
  const nhook = (txt.match(/styleFangyuModal\(this\)/g) || []).length;
  totalCls += ncls;
  totalHook += nhook;
  ok(nhook >= ncls, `${f}：${ncls} 个 Modal 子类都要挂 fangyu-modal 钩子`, `实际 ${nhook} 处`);
  // 钩子必须落在 onOpen 里（构造期 modalEl 可能还没进 DOM，样式照样解析不到）
  const lines = txt.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (!/styleFangyuModal\(this\)/.test(lines[i])) continue;
    let seenOpen = false;
    for (let j = i - 1; j >= Math.max(0, i - 40); j--) {
      if (/^\s*(?:async )?onOpen\s*\(\s*\)/.test(lines[j])) { seenOpen = true; break; }
      if (/^\s*(?:export )?(?:abstract )?class\b/.test(lines[j])) break;
    }
    ok(seenOpen, `${f}:L${i + 1} 钩子应在 onOpen() 内`, lines[i].trim().slice(0, 40));
  }
}
ok(totalCls >= 19, `扫到的 Modal 子类数量合理（当前 ${totalCls}）`, String(totalCls));
// 下限 19 = 16 个 Modal + 3 个 Suggest/FuzzySuggest（2026-11-05 补齐的漏网之鱼）。
// 只升不降：新弹窗让这道断言变大，不该让它变小。

// CSS 侧：钩子类必须在色板与字阶的宿主选择器里
const css = readFileSync("styles.css", "utf8");
const hosts = (css.match(/\.fangyu-modal/g) || []).length;
ok(hosts >= 7, `styles.css 里 .fangyu-modal 至少出现在 6 个色板块 + 1 个字板块`, `当前 ${hosts}`);
ok(!/var\(--fy-[a-z0-9-]+,\s*var\(--fy-/.test(css), "不允许出现 var(--fy-x, var(--fy-x)) 自引用兜底");

console.log(`弹窗样式钩子：${pass} 项通过，${fail} 项失败（Modal 子类 ${totalCls}，钩子 ${totalHook}）`);
if (fail) process.exit(1);
