// 标点样式覆盖块（批1）：`样式:` 解析 + 行级拼接写回（不动 frontmatter 其余字节）
import { parsePlaceStyle } from "../src/index/placeIndex";
import { spliceStyleBlock, styleBlockLines } from "../src/index/styleBlock";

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

// 1) 解析：中文全键
{
  const s = parsePlaceStyle({ 颜色: "#c25b4e", 形状: "菱", 大小: 9, 描边: "关", 图标: "都城" })!;
  ok("中文全键解析", !!s);
  eq("各键就位", s, { color: "#c25b4e", shape: "diamond", size: 9, stroke: false, icon: "都城" });
}

// 2) 英文别名 + 枚举校验 + 钳制
{
  const s = parsePlaceStyle({ color: "#abc", shape: "square", size: 99, stroke: true })!;
  ok("英文别名", s.color === "#abc" && s.shape === "square" && s.stroke === true);
  ok("大小钳到 24", s.size === 24);
  const t = parsePlaceStyle({ size: 2 })!;
  ok("大小钳到 3", t.size === 3);
  const bad = parsePlaceStyle({ 颜色: "红", 形状: "爆炸", 大小: -5 });
  ok("非法值逐键丢弃", bad === undefined);
  const luodian = parsePlaceStyle({ 形状: "落点" });
  ok("落点 = 无覆盖（整块回落层默认）", luodian === undefined);
  ok("非对象 → undefined", parsePlaceStyle("圆") === undefined && parsePlaceStyle(null) === undefined);
  ok("空对象 → undefined", parsePlaceStyle({}) === undefined);
}

// 2b) 透明度 / 字号：解析钳制 + 块写读回环
{
  const s = parsePlaceStyle({ 透明度: 0.4, 字号: 18 })!;
  eq("透明度/字号解析", s, { opacity: 0.4, labelSize: 18 });
  ok("透明度钳到 0", parsePlaceStyle({ opacity: -1 })!.opacity === 0);
  ok("透明度钳到 1", parsePlaceStyle({ opacity: 2 })!.opacity === 1);
  ok("字号钳到 8", parsePlaceStyle({ labelSize: 4 })!.labelSize === 8);
  ok("字号钳到 24", parsePlaceStyle({ labelSize: 30 })!.labelSize === 24);
  eq("块行包含新键", styleBlockLines({ opacity: 0.5, labelSize: 16 }), ["样式:", "  透明度: 0.5", "  字号: 16"]);
}

// 3) 拼接：插进有手写多行块的 frontmatter，其余字节原样
{
  const doc = [
    "---",
    "类型: 地点",
    "坐标: 30.9, 111.2",
    "来源: |-",
    "  手写的",
    "    多行块，缩进不能动",
    "---",
    "",
    "# 正文",
  ];
  const out = spliceStyleBlock(doc, { color: "#c25b4e", shape: "circle" })!;
  ok("块插在 frontmatter 末尾（--- 之前）", out[6] === "样式:" && out[7] === '  颜色: "#c25b4e"' && out[8] === "  形状: 圆" && out[9] === "---");
  ok("多行块字节原样", out.slice(3, 6).join("\n") === "来源: |-\n  手写的\n    多行块，缩进不能动");
  ok("正文不动", out[out.length - 1] === "# 正文");
  // 幂等：同内容再写一遍 → null
  ok("幂等（第二遍 null）", spliceStyleBlock(out, { color: "#c25b4e", shape: "circle" }) === null);
}

// 4) 替换已有块：只动块内行
{
  const doc = ["---", "类型: 地点", "样式:", "  颜色: '#5b7fb4'", "  大小: 6", "坐标: 30.9, 111.2", "---"];
  const out = spliceStyleBlock(doc, { color: "#c25b4e", size: 9 })!;
  eq("块被整体替换", out.slice(2, 5), ["样式:", '  颜色: "#c25b4e"', "  大小: 9"]);
  ok("块外行不动", out[1] === "类型: 地点" && out[5] === "坐标: 30.9, 111.2");
  // 删除：null 样式 → 整块消失
  const del = spliceStyleBlock(out, null)!;
  eq("删除还原", del, ["---", "类型: 地点", "坐标: 30.9, 111.2", "---"]);
  ok("删完再删 = null", spliceStyleBlock(del, null) === null);
}

// 5) 空样式对象 = 删除；英文键名也认；无 frontmatter → null
{
  const doc = ["---", "样式:", "  大小: 6", "---"];
  eq("空样式对象按删除", spliceStyleBlock(doc, {}), ["---", "---"]);
  const en = ["---", "style:", "  size: 6", "---"];
  ok("英文键名也识别", spliceStyleBlock(en, { size: 7 })![1] === "样式:");
  ok("无 frontmatter → null", spliceStyleBlock(["# 纯正文"], { color: "#fff" }) === null);
}

// 6) 写出的行可被 parsePlaceStyle 读回（round-trip，模拟 Obsidian 的 YAML 值）
{
  const lines = styleBlockLines({ color: "#c25b4e", shape: "diamond", size: 8, stroke: false, icon: "都城" });
  const read: Record<string, any> = {};
  for (const l of lines.slice(1)) {
    const m = l.trim().match(/^(颜色|形状|大小|描边|图标):\s*(.*)$/);
    if (!m) continue;
    let v: any = m[2];
    if (m[1] === "大小") v = Number(v);
    if (m[1] === "描边") v = v === "开" ? true : false;
    else if (typeof v === "string") v = v.replace(/^"(.*)"$/, "$1");
    read[m[1]] = v;
  }
  const back = parsePlaceStyle(read)!;
  eq(
    "round-trip 各键一致",
    [back.color, back.shape, back.size, back.stroke, back.icon],
    ["#c25b4e", "diamond", 8, false, "都城"],
  );
}

// 7) 整块重写保留未知子键（防将来新增子键被旧路径抹掉）
{
  const doc = ["---", "类型: 地点", "样式:", "  颜色: '#5b7fb4'", "  雾化: 3", "  大小: 6", "---"];
  const out = spliceStyleBlock(doc, { color: "#c25b4e", size: 9 })!;
  eq("认识的子键被覆盖、未知子键原样保留", out.slice(2, 7), [
    "样式:",
    '  颜色: "#c25b4e"',
    "  大小: 9",
    "  雾化: 3",
    "---",
  ]);
  ok("未知子键在时仍幂等", spliceStyleBlock(out, { color: "#c25b4e", size: 9 }) === null);
  // 清空认识的子键：未知子键不能跟着块一起被删
  const cleared = spliceStyleBlock(out, null)!;
  eq("清样式后未知子键仍在", cleared, ["---", "类型: 地点", "样式:", "  雾化: 3", "---"]);
  ok("清完再清 = null", spliceStyleBlock(cleared, null) === null);
}

console.log(`标点样式覆盖块：${pass} 项通过，${fail} 项失败`);
if (fail > 0) process.exit(1);
