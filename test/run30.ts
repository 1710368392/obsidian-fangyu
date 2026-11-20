// 第 30 组：通用轨道（一轨多条 / 轨序定层级 / 文字自动打包）
import { compactLanes, flattenLanes, normalizeStoryLanes, parseLanes } from "../src/core/scene/lanes";

let pass = 0;
let fail = 0;
const check = (name: string, cond: boolean, extra = "") => {
  if (cond) pass++;
  else { fail++; console.error(`  ✗ ${name}${extra ? "\n" + extra : ""}`); }
};

// 1) 旧一维 = 每条素材一轨；新二维原样
{
  const flat = parseLanes(["p:a", "r:b", "p:a"]);
  check("旧一维每条一轨", flat.length === 2 && flat[0][0] === "p:a" && flat[1][0] === "r:b", JSON.stringify(flat));
  const nested = parseLanes([["p:a", "t:t1"], ["r:b"]]);
  check("新二维保持同轨多条", nested.length === 2 && nested[0].length === 2 && nested[0][1] === "t:t1", JSON.stringify(nested));
  check("拍平", flattenLanes(nested).join("|") === "p:a|t:t1|r:b");
}

// 2) 四个文字按时间打包：重叠的北伐单独占上轨，其余共轨
{
  const texts = [
    { id: "t1", from: 183.667, to: 202.5 },
    { id: "t2", from: 219.667, to: 226.667 },
    { id: "t3", from: 196.417, to: 213.417 },
    { id: "t4", from: 249, to: 280 },
  ];
  const lanes = normalizeStoryLanes(undefined, texts);
  check("文字自动打包成两轨", lanes.length === 2, JSON.stringify(lanes));
  check("上轨是被挤出来的北伐", lanes[0].join(",") === "t:t3", JSON.stringify(lanes));
  check("下轨按时间放三条", lanes[1].join(",") === "t:t1,t:t2,t:t4", JSON.stringify(lanes));
  // 同轨不重叠
  for (const lane of lanes) {
    const spans = lane.map((k) => texts.find((t) => "t:" + t.id === k)!);
    for (let i = 0; i < spans.length; i++) {
      for (let j = i + 1; j < spans.length; j++) {
        check(`同轨不重叠 ${lane[i]}/${lane[j]}`, spans[i].to <= spans[j].from || spans[j].to <= spans[i].from);
      }
    }
  }
}

// 3) 已有旧轨道 → 文字轨补在最上面，旧素材不丢
{
  const lanes = normalizeStoryLanes(["p:a", "r:b"], [{ id: "t1", from: 200, to: 210 }]);
  check("文字轨在上", lanes[0][0] === "t:t1", JSON.stringify(lanes));
  check("旧轨原样保留", lanes[1][0] === "p:a" && lanes[2][0] === "r:b", JSON.stringify(lanes));
}

// 4) 已写进轨道的文字不重复补
{
  const lanes = normalizeStoryLanes([["t:t1", "p:a"]], [{ id: "t1", from: 200, to: 210 }]);
  check("已有文字不重复", lanes.length === 1 && lanes[0].length === 2, JSON.stringify(lanes));
}

// 5) 三个不重叠文字共用一轨
{
  const lanes = normalizeStoryLanes(undefined, [
    { id: "a", from: 184, to: 200 },
    { id: "b", from: 208, to: 210 },
    { id: "c", from: 220, to: 280 },
  ]);
  check("不重叠共一轨", lanes.length === 1 && lanes[0].length === 3, JSON.stringify(lanes));
}

// 6) 运镜片段也能自动补进通用轨
{
  const lanes = normalizeStoryLanes(undefined, [{ id: "t1", from: 184, to: 200 }], [{ id: "c1", from: 190, to: 210 }]);
  check("文字/镜头按时间打包", lanes.length === 2 && flattenLanes(lanes).includes("c:c1"), JSON.stringify(lanes));
}

// 7) 保存前压缩空轨：内部空行保留，末尾只留一条落点
{
  const lanes = compactLanes([["t:a"], [], ["t:b"], [], []]);
  check(
    "内部空轨保留、尾部只留一条落点",
    lanes.length === 4 && lanes[0][0] === "t:a" && lanes[1].length === 0 && lanes[2][0] === "t:b" && lanes[3].length === 0,
    JSON.stringify(lanes)
  );
  const allEmpty = compactLanes([[], []]);
  check("全空仍留一条落点", allEmpty.length === 1 && allEmpty[0].length === 0, JSON.stringify(allEmpty));
}

console.log(`\n通用轨道：${pass} 项通过，${fail} 项失败`);
if (fail) process.exit(1);
