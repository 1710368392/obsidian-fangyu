import { rewriteCoord } from "../src/map/mapView";

let failed = 0;
function check(name: string, cond: boolean, extra?: string) {
  if (cond) {
    console.log("  ok   " + name);
  } else {
    failed++;
    console.log("  FAIL " + name + (extra ? "\n" + extra : ""));
  }
}

// 1. 单坐标：只改坐标行，多行块与正文不动
const p1: any = {
  source: { key: "坐标", field: "coord", index: -1 },
  path: "a.md",
  title: "X",
  label: "X",
  lat: 31.02,
  lng: 110.67,
  crs: "wgs84",
};
const src1 =
  "---\n标签:\n  - 灵感\n坐标: 31.0200, 110.6700\n图层: 场景参考\n备注: |-\n  第一行\n  第二行\n---\n\n![[图.png]]\n正文不动\n";
const out1 = rewriteCoord(src1, p1, 30.5, 111.25) || "";
console.log("[1] 单坐标字段");
check("写入新坐标", out1.includes("坐标: 30.50000, 111.25000"), out1);
check("保留多行块", out1.includes("备注: |-\n  第一行\n  第二行"), out1);
check("保留正文与嵌入", out1.includes("![[图.png]]\n正文不动"), out1);
check("其它字段未变", out1.includes("标签:\n  - 灵感") && out1.includes("图层: 场景参考"), out1);

// 2. 多地点列表：按名称定位，只改命中的那一行
const p2: any = {
  source: { key: "地点", field: "list", index: 1 },
  path: "b.md",
  title: "中国飞天艺术解析",
  label: "云冈石窟",
  lat: 40.109,
  lng: 113.122,
  crs: "wgs84",
};
const src2 =
  "---\n图层: 文化场馆\n地点:\n  - 敦煌莫高窟 | 40.0420, 94.8090\n  - 云冈石窟 | 40.1090, 113.1220\n  - 龙门石窟 | 34.5550, 112.4700\n标签:\n  - 测试\n---\nbody\n";
const out2 = rewriteCoord(src2, p2, 40.2, 113.3) || "";
console.log("[2] 多地点列表");
check("命中行已改", out2.includes("云冈石窟 | 40.20000, 113.30000"), out2);
check("敦煌未动", out2.includes("敦煌莫高窟 | 40.0420, 94.8090"), out2);
check("龙门未动", out2.includes("龙门石窟 | 34.5550, 112.4700"), out2);
check("后续字段未动", out2.includes("标签:\n  - 测试"), out2);

// 3. 中文逗号写法
const p3: any = { ...p1, label: "中文逗号" };
const src3 = "---\n坐标：30.1，110.2\n---\n";
const out3 = rewriteCoord(src3, p3, 29.9, 110.1) || "";
console.log("[3] 全角冒号/逗号");
check("可正确改写", out3.includes("坐标：29.90000, 110.10000"), out3);

// 4. 字段不存在 → 返回 null，不写
const out4 = rewriteCoord("---\n图层: X\n---\n", p1, 30, 110);
console.log("[4] 无坐标字段");
check("返回 null", out4 === null, String(out4));

// 5. 列表里名称对不上时，退回按旧坐标定位（应更新云冈那一行）
const p5: any = { ...p2, label: "不存在的洞窟" };
const out5 = rewriteCoord(src2, p5, 40, 113) || "";
console.log("[5] 名称对不上时按坐标兜底");
check("仍能命中云冈", out5.includes("云冈石窟 | 40.00000, 113.00000"), out5);
check("敦煌不受影响", out5.includes("敦煌莫高窟 | 40.0420, 94.8090"), out5);

// 6. 坐标完全不存在 → 返回 null
const out6 = rewriteCoord(src2, { ...p2, label: "xx", lat: 1.234, lng: 5.678 } as any, 1, 2);
console.log("[6] 名称与坐标都对不上");
check("返回 null", out6 === null, String(out6));

// 7. 三段式（名称 | 坐标 | 年代）：只改坐标段，年代不能丢
const src7 =
  "---\n地点:\n  - 敦煌莫高窟 | 40.0420, 94.8090 | 366..\n  - 云冈石窟 | 40.1090, 113.1220 | 460..\n---\n";
const out7 = rewriteCoord(src7, p2, 40.2, 113.3) || "";
console.log("[7] 三段式条目");
check("坐标段已改", out7.includes("云冈石窟 | 40.20000, 113.30000 | 460.."), out7);
check("年代段保留", out7.includes("| 460.."), out7);
check("相邻项不受影响", out7.includes("敦煌莫高窟 | 40.0420, 94.8090 | 366.."), out7);

console.log(failed === 0 ? "\n全部通过" : `\n${failed} 项失败`);
process.exit(failed === 0 ? 0 : 1);
