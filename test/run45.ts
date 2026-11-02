// 第 45 组：聚合态散开（spiderfy）的环带布局。
//
// 布局是这功能唯一能被数学判对的部分：摊开的目的就是把「点不中」变成「点得中」，
// 所以**相邻两颗必须隔得开**、位置必须**确定**（同一组每次摊开长得一样），
// 而且中心那颗不能占在气泡原来的位置上（那里是"收回"的点击区）。
import { SPIDER } from "../src/map/markerSpec";
import { spiderSlots } from "../src/map/render/spider";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`);
  }
}

void main();

async function main() {
  ok(spiderSlots(0).length === 0, "空组没有布局");
  for (const n of [1, 2, 5, 8, 9, 17, 27, 40]) {
    ok(spiderSlots(n).length === n, `${n} 颗成员给出 ${n} 个槽位`, String(spiderSlots(n).length));
  }

  const one = spiderSlots(1)[0];
  ok(Math.abs(Math.hypot(one.dx, one.dy) - SPIDER.ring0) < 1e-6, "单颗落在第一圈半径上", String(Math.hypot(one.dx, one.dy)));
  ok(one.dx < 1e-9 && one.dy < 0, "起始角在正上方（顺时针铺开）", JSON.stringify([one.dx, one.dy]));

  // 半径只增不减，且没有任何一颗落在气泡里
  for (const n of [3, 8, 12, 27]) {
    const slots = spiderSlots(n);
    ok(slots.every((x) => Math.hypot(x.dx, x.dy) >= SPIDER.ring0 - 1e-6), `${n} 颗都至少在第一圈外`, String(Math.min(...slots.map((x) => Math.hypot(x.dx, x.dy)))));
  }

  // 相邻两颗的间距：命中圈（点半径 + hitPad）不许叠成一团
  const worst = (() => {
    let min = Infinity;
    for (const n of [2, 4, 6, 8, 9, 16, 24, 33]) {
      const slots = spiderSlots(n);
      // 只比同圈相邻：跨圈的最小距离由 ringGap 保证，把两者混在一个数里
      // 会让"改 ringGap"这种无关改动误红
      for (let i = 0; i < slots.length; i++) {
        for (let j = i + 1; j < slots.length; j++) {
          if (slots[i].ring !== slots[j].ring) continue;
          const d = Math.hypot(slots[i].dx - slots[j].dx, slots[i].dy - slots[j].dy);
          if (d < min) min = d;
        }
      }
    }
    return min;
  })();
  ok(worst >= 20, "最坏情况下相邻两颗也隔得开（命中不歧义）", worst.toFixed(2));

  // 确定性：同一颗成员每次摊开都在同一个相对位置
  const a = spiderSlots(13);
  const b = spiderSlots(13);
  ok(a.every((x, i) => x.dx === b[i].dx && x.dy === b[i].dy), "布局是纯函数（同输入同输出）");

  // 换圈：超过 perRing 才进第二圈
  const ring1 = spiderSlots(SPIDER.perRing).every((x) => x.ring === 0);
  const ring2 = spiderSlots(SPIDER.perRing + 1);
  ok(ring1, "第一圈装满前不另起一圈");
  ok(ring2[SPIDER.perRing].ring === 1, `第 ${SPIDER.perRing + 1} 颗进第二圈`);
  ok(Math.abs(Math.hypot(ring2[SPIDER.perRing].dx, ring2[SPIDER.perRing].dy) - (SPIDER.ring0 + SPIDER.ringGap)) < 1e-6, "第二圈半径 = ring0 + ringGap");

  // 名字配额：超过 nameCap 就要开始筛，不能一律挂名变成字墙
  ok(SPIDER.nameCap > 0 && SPIDER.nameCap <= SPIDER.perRing, `名字配额不超过一圈 (${SPIDER.nameCap})`);
  ok(SPIDER.hitPad > 0, "散开态有独立的命中半径", String(SPIDER.hitPad));

  console.log(`聚合态散开布局：${pass} 项通过，${fail} 项失败`);
  if (fail) process.exit(1);
}
