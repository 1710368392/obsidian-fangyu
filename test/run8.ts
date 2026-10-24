// frontmatter 行级改写（setFieldLine）的单测：只动目标行，别的字节一律不碰
import { moveListBlockItem, setFieldLine } from "../src/ai/extract";

let pass = 0;
let fail = 0;
const check = (name: string, cond: boolean) => {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  ✗ ${name}`);
  }
};
const eq = (name: string, got: string, want: string) => {
  if (got === want) pass++;
  else {
    fail++;
    console.error(`  ✗ ${name}\n--- got ---\n${JSON.stringify(got)}\n--- want ---\n${JSON.stringify(want)}`);
  }
};

// 1) 改已有中文键：只换值，缩进与注释原样
{
  const src = ["---", "类型: 地点", "  图标: school", "分组: 战役", "---", "正文"].join("\n");
  const out = setFieldLine(src, ["图标", "icon"], "castle");
  eq("改中文键（保留缩进）", out, ["---", "类型: 地点", "  图标: castle", "分组: 战役", "---", "正文"].join("\n"));
}

// 2) 改英文别名
{
  const src = ["---", "type: place", "icon: school", "---", "body"].join("\n");
  const out = setFieldLine(src, ["图标", "icon"], "waves");
  eq("改英文别名", out, ["---", "type: place", "icon: waves", "---", "body"].join("\n"));
}

// 3) 没有这一行 → 插在 frontmatter 末尾
{
  const src = ["---", "类型: 地点", "---", "正文"].join("\n");
  const out = setFieldLine(src, ["图标", "icon"], "jar");
  eq("插入新键", out, ["---", "类型: 地点", "图标: jar", "---", "正文"].join("\n"));
}

// 4) value=null → 删掉这一行
{
  const src = ["---", "类型: 地点", "图标: school", "分组: 战役", "---", "正文"].join("\n");
  const out = setFieldLine(src, ["图标", "icon"], null);
  eq("删除键", out, ["---", "类型: 地点", "分组: 战役", "---", "正文"].join("\n"));
}

// 5) 没有 frontmatter → 造一个
{
  const out = setFieldLine("只有正文", ["图标"], "flag");
  eq("无 frontmatter 时插入", out, ["---", "图标: flag", "---", "", "只有正文"].join("\n"));
}

// 6) 删不存在的键 → 原样
{
  const src = ["---", "类型: 地点", "---", "正文"].join("\n");
  eq("删不存在的键不动文件", setFieldLine(src, ["图标"], null), src);
}

// 7) CRLF 保持
{
  const src = "---\r\n图标: school\r\n---\r\n正文";
  const out = setFieldLine(src, ["图标"], "book");
  eq("CRLF 保持", out, "---\r\n图标: book\r\n---\r\n正文");
}

// 8) 正文里同名的行不许被改
{
  const src = ["---", "类型: 地点", "---", "图标: 这是正文里的一行"].join("\n");
  const out = setFieldLine(src, ["图标"], "castle");
  check("正文同名行不动", out.includes("图标: 这是正文里的一行"));
  check("frontmatter 里加了一行", out.includes("\n图标: castle\n"));
}

// 9) 多个别名里命中第二个
{
  const src = ["---", "icon: school", "---", ""].join("\n");
  eq("别名命中", setFieldLine(src, ["图标", "icon"], "tree"), ["---", "icon: tree", "---", ""].join("\n"));
}

// 10) 不相关的键名不受影响（图标集 ≠ 图标）
{
  const src = ["---", "图标集: roma", "---", ""].join("\n");
  const out = setFieldLine(src, ["图标"], "flag");
  check("前缀相同的键不被误改", out.includes("图标集: roma"));
  check("新键插在后面", out.includes("\n图标: flag\n"));
}

// ---------- moveListBlockItem（路线「停靠:」块换位）----------
{
  const route = [
    "---",
    "类型: 路线",
    "路线: 长江航运",
    "风格: 水陆",
    "停靠:",
    '  - "[[宜昌]] | 1896"',
    '  - "[[武汉]] | 1899"',
    '  - "[[上海]] | 2024"',
    "---",
    "正文",
  ].join("\n");
  const up = moveListBlockItem(route, ["停靠", "途经", "stops"], 0, 2);
  const upBlock = up.split("\n").slice(5, 8);
  eq("块内上移：顺序对", upBlock.join("|"), [
    '  - "[[武汉]] | 1899"',
    '  - "[[上海]] | 2024"',
    '  - "[[宜昌]] | 1896"',
  ].join("|"));
  check("块外不动", up.startsWith("---\n类型: 路线") && up.endsWith("---\n正文"));

  const down = moveListBlockItem(route, ["停靠"], 2, 0);
  eq("块内下移：顺序对", down.split("\n").slice(5, 8).join("|"), [
    '  - "[[上海]] | 2024"',
    '  - "[[宜昌]] | 1896"',
    '  - "[[武汉]] | 1899"',
  ].join("|"));

  eq("找不到键原样返回", moveListBlockItem("---\n类型: 地点\n---\n", ["停靠"], 0, 1), "---\n类型: 地点\n---\n");
  eq("越界原样返回", moveListBlockItem(route, ["停靠"], 0, 9), moveListBlockItem(route, ["停靠"], 0, 9));

  const crlf = ["---", "停靠:", '  - "A"', '  - "B"', "---", "x"].join("\r\n");
  const out2 = moveListBlockItem(crlf, ["停靠"], 0, 1);
  check("CRLF 保持", out2.includes('  - "B"\r\n  - "A"'));
}

console.log(`frontmatter 改写：${pass} 项通过，${fail} 项失败`);
if (fail > 0) process.exit(1);
