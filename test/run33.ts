/** 术语小注：六条解释齐全、模板按钮可点、非法词不生成卡片。 */
import { isTermKey, TERMS, termHintHTML } from "../src/ui/termHint";

let pass = 0;
let fail = 0;
function ok(cond: unknown, label: string) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${label}`);
  } else {
    fail++;
    console.error(`  ✗ ${label}`);
  }
}

const KEYS = ["时基", "轨道", "调度", "运镜", "聚焦", "全部年代"] as const;

console.log("术语小注");
for (const k of KEYS) {
  const t = TERMS[k];
  ok(!!t && t.body.length >= 8, `${k} 有解释`);
  ok(!t.note || t.note.length >= 8, `${k} 的补充说明不是空话`);
}
ok(Object.keys(TERMS).length === KEYS.length, "没有多余的术语条目");
for (const k of KEYS) ok(isTermKey(k), `isTermKey 认 ${k}`);
ok(!isTermKey("场景"), "isTermKey 拒绝非术语");
ok(!isTermKey(""), "isTermKey 拒绝空串");
ok(!isTermKey(null), "isTermKey 拒绝 null");

const html = termHintHTML("时基");
ok(html.includes('class="fy-term"'), "模板按钮带 fy-term");
ok(html.includes('data-term="时基"'), "模板按钮带 data-term");
ok(html.includes('aria-label="解释：时基"'), "模板按钮有无障碍名");
ok(html.includes(">?</button>"), "模板按钮显示 ?");
ok(!/["']\s*on[a-z]+=/i.test(html), "模板按钮没有内联事件");

console.log(`\n${fail ? "失败" : "通过"}：${pass} 项`);
if (fail) process.exit(1);
