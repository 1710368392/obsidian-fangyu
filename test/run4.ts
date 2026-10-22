// 第四组单测：经度环绕——跨 180° 无缝平移的数学基础（纯函数，不碰 DOM）
import { wrapLng, deltaLng, visibleWorldCopies, lngBoxVisible } from "../src/geo/wrap";

let pass = 0;
let fail = 0;

/** 浮点 epsilon 比较：经度运算允许 1e-9 度（约 0.1 微米）尾差 */
function near(a: number, b: number): boolean {
  return Math.abs(a - b) < 1e-9;
}

function ok(cond: boolean, msg: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log("  ✗ " + msg);
  }
}

// —— wrapLng：归一化到 [-180, 180)，180 归 -180，保证一圈只有一个边界 ——
ok(near(wrapLng(0), 0), "0 → 0");
ok(near(wrapLng(180), -180), "180 → -180");
ok(near(wrapLng(-180), -180), "-180 不动");
ok(near(wrapLng(179.9), 179.9), "179.9 恒等");
ok(near(wrapLng(190), -170), "190 → -170");
ok(near(wrapLng(-190), 170), "-190 → 170");
ok(near(wrapLng(359.9), -0.1), "359.9 → -0.1");
ok(near(wrapLng(-359.9), 0.1), "-359.9 → 0.1");
ok(near(wrapLng(540), -180), "540 → -180（绕一圈半）");
ok(near(wrapLng(-540), -180), "-540 → -180");
ok(near(wrapLng(765), 45), "765 → 45（绕两圈）");

// —— deltaLng：最短有向差 ——
ok(deltaLng(179, -179) === 2, "179→-179 是 +2（向东跨日界线）");
ok(deltaLng(-179, 179) === -2, "-179→179 是 -2（向西）");
ok(deltaLng(10, 20) === 10, "普通正向差");
ok(deltaLng(20, 10) === -10, "普通负向差");
ok(deltaLng(170, -170) === 20, "170→-170 是 +20 不是 -340");
ok(deltaLng(-170, 170) === -20, "-170→170 是 -20 不是 +340");
ok(deltaLng(0, 180) === -180, "0→180 取 -180（一边倒）");
ok(deltaLng(100, 100) === 0, "相同经度差为 0");

// —— visibleWorldCopies：视口跨世界边界时补两侧拷贝 ——
{
  const c = visibleWorldCopies(100, 600); // 世界宽 256，视口横跨 3 份
  ok(c.length === 3 && c[0] === 0 && c[2] === 2, "视口 [100,600] → 拷贝 0,1,2");
}
{
  const c = visibleWorldCopies(-300, 300); // 跨 0 点
  ok(c.length === 4 && c[0] === -2 && c[3] === 1, "视口 [-300,300] → 拷贝 -2..1");
}
{
  const c = visibleWorldCopies(768, 1000); // 完全在拷贝 3 内
  ok(c.length === 1 && c[0] === 3, "单拷贝视口 → 只画一份");
}
{
  const c = visibleWorldCopies(-100, 100); // 骑在 0 边界上
  ok(c.length === 2 && c[0] === -1 && c[1] === 0, "骑界视口 → 拷贝 -1,0");
}

// —— lngBoxVisible：跨 180° 的盒子不误裁 ——
{
  const alaska: [number, number, number, number] = [-175, -10, -120, 60];
  ok(lngBoxVisible(179, 40, alaska), "中心 179° 时阿拉斯加应可见（跨日界线）");
  ok(!lngBoxVisible(0, 40, alaska), "中心 0° 时阿拉斯加应被裁掉");
  const china: [number, number, number, number] = [73, 17, 135, 54];
  ok(lngBoxVisible(105, 30, china), "中国盒子在中心 105° 可见");
  ok(!lngBoxVisible(179, 30, china), "中心 179° 半宽 30° 时中国不可见（东端 135° 差 44°）");
  ok(!lngBoxVisible(179, 10, china), "中心 179° 半宽 10° 时中国不可见");
  ok(!lngBoxVisible(-179, 30, china), "中心 -179° 时中国不可见");
  const fiji: [number, number, number, number] = [177, -20, -178, -13]; // 跨 180° 的国家
  ok(lngBoxVisible(179, 10, fiji), "斐济盒子跨 180°，中心 179° 可见");
  const russia: [number, number, number, number] = [19.6, 41, -169, 82]; // 跨 180° 的大盒子
  ok(lngBoxVisible(100, 30, russia), "俄罗斯跨 180°，中心 100° 时北部边境在视窗内");
  ok(lngBoxVisible(-150, 30, russia), "俄罗斯跨 180°，中心 -150° 时楚科奇在视窗内");
  ok(!lngBoxVisible(-30, 20, russia), "中心 -30° 时俄罗斯主体不可见（只余北欧）");
}

console.log(`\n环绕几何：${pass} 项通过，${fail} 项失败`);
if (fail > 0) process.exit(1);
