// 第四组单测：经度环绕——跨 180° 无缝平移的数学基础（纯函数，不碰 DOM）
import { wrapLng, deltaLng, visibleWorldCopies, lngBoxVisible, lngSpanOfRings } from "../src/geo/wrap";
import { gcAngleDeg, gcPointAt } from "../src/geo/greatcircle";
import { decimateRing } from "../src/map/lod";

let pass = 0;
let fail = 0;

/** 浮点 epsilon 比较：经度运算允许 1e-9 度（约 0.1 微米）尾差 */
function near(a: number, b: number, eps = 1e-9): boolean {
  return Math.abs(a - b) < eps;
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

// ---------- lngSpanOfRings：主集群（海外属地不参与） ----------
{
  // 单簇国家：行为与旧实现一致（中心 = 占用弧中点，半宽 = 最远角距）
  const cn = lngSpanOfRings([[110, 20, 120, 20, 120, 30, 110, 30]]);
  ok(near(cn.centerLng, 115) && near(cn.halfSpanLng, 5), "单簇：中心/半宽即包围盒");
  ok(cn.latMin === 20 && cn.latMax === 30, "单簇：纬度范围即包围盒");

  // 跨日界单簇（斐济）：最大间隙是环绕空隙，行为不变
  const fj = lngSpanOfRings([[177, -18, 179, -17, -179, -16, -178, -19]]);
  ok(near(fj.centerLng, 179.5, 2) || near(fj.centerLng, -179.5, 2), `斐济跨日界单簇中心正确（${fj.centerLng.toFixed(1)}）`);

  // 俄罗斯：密集单簇横跨日界，中心应落在本土（约 100°E），不被 360° 盒子坑
  const rus: number[] = [];
  for (let i = 0; i < 30; i++) rus.push(19 + i * 5.9, 41 + (i % 10) * 4); // 19°E → 190°E
  const ru = lngSpanOfRings([rus]);
  ok(near(ru.centerLng, 104.5, 15), `俄罗斯跨日界中心落在本土（${ru.centerLng.toFixed(1)}）`);
  ok(near(ru.halfSpanLng, 82.6, 1), `俄罗斯半宽约 82.6°（${ru.halfSpanLng.toFixed(1)}；每 2 点抽样，东西端落在 184.2 而非 190.1）`);

  // 法国：本土（0~10°E，20 个点）+ 法属圭亚那（-54~-51，4 个点，隔 46° 洋）
  // 旧实现取整弧中心 = -22.5°E（大西洋）——聚焦法国取景落洋里就是这么来的
  const metro: number[] = [];
  for (let i = 0; i < 10; i++) metro.push(i - 0.5, 42 + i);
  for (let i = 0; i < 10; i++) metro.push(i + 0.5, 51 - i);
  const guiana = [-54, 2, -51, 2, -51, 5, -54, 5];
  const fr = lngSpanOfRings([metro, guiana]);
  ok(Math.abs(fr.centerLng) < 6, `法国中心落在本土（${fr.centerLng.toFixed(1)}°E，不是大西洋）`);
  ok(fr.halfSpanLng < 8, `法国半宽只算本土（${fr.halfSpanLng.toFixed(1)}°，不是 32°）`);
  ok(fr.latMin > 40 && fr.latMax <= 51, `法国纬度不含圭亚那（${fr.latMin.toFixed(0)}~${fr.latMax.toFixed(0)}）`);

  // 美国：本土（-124~-67，20 个点）+ 阿拉斯加（-168~-141，4 个点，隔 17°）
  const mainland: number[] = [];
  for (let i = 0; i < 20; i++) mainland.push(-124 + i * 3, 25 + (i % 5));
  const alaska = [-168, 55, -141, 55, -141, 71, -168, 71];
  const us = lngSpanOfRings([mainland, alaska]);
  ok(near(us.centerLng, -95.5, 6), `美国中心落在本土（${us.centerLng.toFixed(1)}）`);
  ok(us.latMax <= 49, `美国纬度不含阿拉斯加（latMax=${us.latMax.toFixed(0)}）`);

  // 日本列岛：本州+北海道间隙 < 10°，不能切（切了取景会只剩本州）
  const jp = lngSpanOfRings([[138, 34, 140, 35, 142, 36, 140, 43, 145, 44]]);
  ok(near(jp.centerLng, 141.5, 2), `日本列岛不切簇（center=${jp.centerLng.toFixed(1)}）`);

  // 空环
  const e = lngSpanOfRings([]);
  ok(e.centerLng === 0 && e.halfSpanLng === 0 && e.latMin === -90, "空环返回默认值");
}

// ---------- 大圆：角距与插值（R6.4） ----------
{
  ok(near(gcAngleDeg(0, 0, 0, 90), 90, 1e-6), "赤道上 90° 经差 = 90° 角距");
  ok(near(gcAngleDeg(30, 110, 30, 110), 0, 1e-9), "同一点角距为 0");
  // 西安 → 敦煌：约 12.8°（≈1420km），正是"长线走大圆"的典型距离
  ok(near(gcAngleDeg(34.34, 108.94, 40.14, 94.66), 12.8, 0.5), "西安→敦煌约 12.8°");
  const mid = gcPointAt(0, 0, 0, 90, 0.5);
  ok(near(mid.lat, 0, 1e-6) && near(mid.lng, 45, 1e-6), "赤道上 0→90° 的中点是 45°E");
  // 跨日界：170°E → 170°W 走短弧，中点在 180°（±180 都算对）
  const am = gcPointAt(0, 170, 0, -170, 0.5);
  ok(near(Math.abs(am.lng), 180, 1e-6) && near(am.lat, 0, 1e-6), "跨日界中点落在 ±180°");
  const e0 = gcPointAt(34.34, 108.94, 40.14, 94.66, 0);
  const e1 = gcPointAt(34.34, 108.94, 40.14, 94.66, 1);
  ok(near(e0.lat, 34.34, 1e-6) && near(e0.lng, 108.94, 1e-6), "t=0 回到起点");
  ok(near(e1.lat, 40.14, 1e-6) && near(e1.lng, 94.66, 1e-6), "t=1 到达终点");
}

// ---------- 环抽稀（F2 LOD） ----------
{
  ok(decimateRing([0, 0, 1, 1]).length === 4, "点数太少时原样返回");
  // 密集点（步长 0.001°）→ 抽稀到只剩首末（eps=0.02°）
  const dense: number[] = [];
  for (let i = 0; i < 100; i++) dense.push(i * 0.001, 0);
  const d1 = decimateRing(dense, 0.02);
  ok(d1.length / 2 <= 8, `密集点被抽稀（100 点 → ${d1.length / 2} 点）`);
  ok(d1[0] === 0 && d1[d1.length - 2] === 99 * 0.001, "首末点保留");
  // 拐角（长边）必须保留：eps 小于边长
  const corner = [0, 0, 1, 0, 1, 1];
  const d2 = decimateRing(corner, 0.02);
  ok(d2.length === 6, "拐角三角原样保留（三边都 > eps）");
  // eps=0 全保留
  ok(decimateRing(dense, 0).length === dense.length, "eps=0 时一个点都不丢");
}

console.log(`\n环绕几何：${pass} 项通过，${fail} 项失败`);
if (fail > 0) process.exit(1);
