// 第 69 组：外国二级区索引形状兼容（对象 / 数组包对象 / 键值对数组）。
//
//  ① 构建脚本默认写对象 `{"France":"FRA"}`；
//  ② 历史工具可能把索引包成数组 `[{"France":"FRA"}]`；
//  ③ 读端两种都认，并把非字符串值丢掉；
//  ④ 仓库索引能解析到 FRA，869KB 的 FRA.json 可读且含二级区。
import { readFileSync } from "node:fs";
import { normalizeAdmin2Index } from "../src/map/worldAdmin2";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`);
  }
}

{
  const obj = normalizeAdmin2Index({ France: "FRA" });
  ok(obj.France === "FRA", "对象形状：France → FRA", JSON.stringify(obj));

  const arr = normalizeAdmin2Index([{ France: "FRA" }]);
  ok(arr.France === "FRA", "数组包对象：France → FRA", JSON.stringify(arr));

  const pairs = normalizeAdmin2Index([["France", "FRA"], { Germany: "DEU" }]);
  ok(pairs.France === "FRA" && pairs.Germany === "DEU", "键值对数组 + 对象混合", JSON.stringify(pairs));

  ok(Object.keys(normalizeAdmin2Index(null)).length === 0, "非法输入返回空表");
  ok(normalizeAdmin2Index([{ France: 123 }]).France === undefined, "非字符串值丢弃");
  ok(normalizeAdmin2Index({ France: "" }).France === undefined, "空值丢弃");
}

{
  const raw = JSON.parse(readFileSync("data/world-admin2/index.json", "utf8")) as unknown;
  const iso = normalizeAdmin2Index(raw).France;
  ok(iso === "FRA", "仓库 index.json 解析到 FRA", String(iso));

  const doc = JSON.parse(readFileSync(`data/world-admin2/${iso}.json`, "utf8")) as {
    iso?: string;
    units?: unknown[];
  };
  ok(doc.iso === "FRA", "FRA.json 的 iso 字段正确", String(doc.iso));
  ok(Array.isArray(doc.units) && doc.units.length > 0, "FRA.json 含二级区", String(doc.units?.length ?? 0));
}

console.log(`第 69 组：外国二级区索引兼容（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
