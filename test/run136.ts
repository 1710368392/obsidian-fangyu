// 第 136 组：属性面板新增编辑项的纯逻辑（用户选 1+5+8）。
import { formatTagField, formatTagInput, normalizeDatedTextRaw, parseTagInput } from "../src/index/placeFieldsEdit";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else { fail++; console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`); }
}

// ① 沿革原文规整：一行一条 / 分号混用，空行丢掉，规则文字照留
{
  ok(normalizeDatedTextRaw("长安@-202..8\n大兴@582..618") === "长安@-202..8；大兴@582..618", "换行转分号");
  ok(normalizeDatedTextRaw("长安@-202..8；\n\n大兴@582..618；") === "长安@-202..8；大兴@582..618", "丢空行与尾分号");
  ok(normalizeDatedTextRaw("   ") === null, "全空 = 删字段");
}

// ② 标签输入：逗号/中文逗号/空白，去 #，去重保序
{
  const tags = parseTagInput("#三国, 都邑，事件  三国");
  ok(JSON.stringify(tags) === JSON.stringify(["三国", "都邑", "事件"]), "解析去重", JSON.stringify(tags));
  ok(parseTagInput("") .length === 0, "空输入无标签");
}

// ③ 标签 YAML 值与输入框回填
{
  ok(formatTagField(["三国", "都邑"]) === '["三国","都邑"]', "写成 YAML flow sequence");
  ok(formatTagField([]) === null, "空标签 = 删字段");
  ok(formatTagInput(["三国", "都邑"]) === "三国, 都邑", "回填可读");
}

console.log(`\nrun136: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
