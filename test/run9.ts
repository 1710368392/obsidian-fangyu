// 折线按弧长切片（路线生长 / 尾段高亮的底座）
import { slicePolyline, polyLength } from "../src/geo/polyline";

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean) => {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  ✗ ${name}`);
  }
};
const near = (name: string, got: number, want: number, tol = 0.01) => {
  if (Math.abs(got - want) <= tol) pass++;
  else {
    fail++;
    console.error(`  ✗ ${name}（got ${got.toFixed(3)} want ${want.toFixed(3)}）`);
  }
};

// 一条 100px 的直线 + 一个拐点：容易看出按长度切和按顶点切的区别
const L = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
];
near("总长 200", polyLength(L), 200);

{
  const half = slicePolyline(L, 0, 0.5);
  near("切一半：长度 100", polyLength(half), 100);
  ok("切一半：起点不动", half[0].x === 0 && half[0].y === 0);
  ok("切一半：终点落在拐点上", Math.abs(half[half.length - 1].x - 100) < 1e-6 && Math.abs(half[half.length - 1].y - 0) < 1e-6);
}

{
  const tail = slicePolyline(L, 0.82, 1);
  near("尾段 18%：长度 36", polyLength(tail), 36, 0.05);
  ok("尾段：终点就是原终点", tail[tail.length - 1].x === 100 && tail[tail.length - 1].y === 100);
  // 总长 200，0.82 → 164px → 第二段 64px 处
  ok("尾段：起点在第二段 64px 处", Math.abs(tail[0].x - 100) < 1e-6 && Math.abs(tail[0].y - 64) < 0.5);
}

{
  // 顶点不均匀：第二段比第一段长 9 倍，按长度切一半应落在长段中间
  const uneven = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 110, y: 0 },
  ];
  const half = slicePolyline(uneven, 0, 0.5);
  // 总长 110（10 + 100），一半 = 55
  near("不均匀折线：一半 = 55", polyLength(half), 55);
  ok("不均匀折线：落点在长段中间而不是第一个顶点", half[half.length - 1].x > 50);
}

{
  const full = slicePolyline(L, 0, 1);
  near("0..1 全长不变", polyLength(full), 200);
  const empty = slicePolyline(L, 0.5, 0.5);
  near("from==to 长度为 0", polyLength(empty), 0);
}

{
  // 退化输入不该崩、不该 NaN
  ok("空数组返回空", slicePolyline([], 0, 1).length === 0);
  const one = slicePolyline([{ x: 3, y: 4 }], 0, 1);
  ok("单点原样返回", one.length === 1 && one[0].x === 3);
  const dup = slicePolyline([{ x: 0, y: 0 }, { x: 0, y: 0 }], 0, 0.5);
  ok("重合点不出 NaN", dup.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
}

{
  // 参数越界要夹住
  const over = slicePolyline(L, -1, 2);
  near("越界参数被夹到 0..1", polyLength(over), 200);
}

console.log(`折线切片：${pass} 项通过，${fail} 项失败`);
if (fail > 0) process.exit(1);
