// 路线停靠块的结构化改写：只动列表行、保留其余字段与引号/日期
import { appendStopItem, removeStopItem, updateInlineStopCoord } from "../src/index/routeStops";

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean) => {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  ✗ ${name}`);
  }
};

const base = `---
类型: 路线
路线: 测试
存在: 200..209
停靠:
  - "[[江陵]] | 208"
  - "樊城 | 30.1000, 111.2000 | 208..209"
  - "新野 | 32.5000, 112.3000"
---
正文
`;

{
  const next = appendStopItem(base, "襄阳 | 32.0000, 112.1000");
  ok("追加停靠：返回内容", !!next);
  ok("追加停靠：保留原有站", !!next?.includes(`"[[江陵]] | 208"`) && !!next?.includes(`"樊城 | 30.1000, 111.2000 | 208..209"`));
  ok("追加停靠：插在列表末尾", !!next?.includes(`"新野 | 32.5000, 112.3000"\n  - "襄阳 | 32.0000, 112.1000"\n---`));
  ok("追加停靠：正文不动", !!next?.endsWith("---\n正文\n"));
}

{
  const next = updateInlineStopCoord(base, 1, 30.5555, 111.6666);
  ok("改内联坐标：成功", !!next);
  ok("改内联坐标：只换第二段", !!next?.includes(`"樊城 | 30.5555, 111.6666 | 208..209"`));
  ok("改内联坐标：引用站不动", !!next?.includes(`"[[江陵]] | 208"`));
  const ref = updateInlineStopCoord(base, 0, 1, 2);
  ok("改引用站：拒绝", ref === null);
}

{
  const next = removeStopItem(base, 0);
  ok("删站：成功", !!next);
  ok("删站：引用行消失", !!next && !next.includes("[[江陵]]"));
  ok("删站：其余站保留", !!next?.includes("樊城") && !!next?.includes("新野"));
  ok("删站：正文与字段保留", !!next?.includes("正文") && !!next?.includes("存在: 200..209"));
}

{
  const noBlock = `---
类型: 路线
路线: 无停靠
---
正文
`;
  const next = appendStopItem(noBlock, "A | 1.0000, 2.0000");
  ok("无停靠键：新建块", !!next?.includes("停靠:\n  - \"A | 1.0000, 2.0000\"\n---"));
}

{
  const arrayForm = `---
类型: 路线
路线: 行内数组
停靠: ["A", "B"]
---
`;
  ok("行内数组：拒绝追加", appendStopItem(arrayForm, "C") === null);
  ok("行内数组：拒绝删除", removeStopItem(arrayForm, 0) === null);
  ok("行内数组：拒绝改坐标", updateInlineStopCoord(arrayForm, 0, 1, 2) === null);
}

{
  const crlf = base.replace(/\n/g, "\r\n");
  const next = appendStopItem(crlf, "D | 3.0000, 4.0000");
  ok("CRLF：保留换行风格", !!next?.includes("\r\n  - \"D | 3.0000, 4.0000\"\r\n---"));
}

{
  const unquoted = `---
类型: 路线
路线: 裸写
停靠:
  - 樊城 | 30.1, 111.2 | 208
---
`;
  const next = updateInlineStopCoord(unquoted, 0, 31.23456, 112.34567);
  ok("裸写坐标：可改且保留日期", next?.includes("樊城 | 31.2346, 112.3457 | 208") === true);
}

console.log(`\n路线停靠块：${pass} 项通过，${fail} 项失败`);
if (fail) process.exit(1);
