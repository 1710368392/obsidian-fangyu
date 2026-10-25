// 主轴约束（C 手感层 M2/M5）：Shift 拖标记锁水平/垂直，轴带滞回不抽搐
import { AXIS_DEADZONE, AXIS_HYSTERESIS, constrainToAxis } from "../src/geo/axis";

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean) => {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  ✗ ${name}`);
  }
};

const O = { x: 100, y: 100 };

// 1) 纯水平：y 归位到起点，横坐标跟手
{
  const r = constrainToAxis(O, { x: 250, y: 100 });
  ok("纯水平锁 h", r.axis === "h");
  ok("水平时 y 归位", r.y === 100);
  ok("水平时 x 跟手", r.x === 250);
}

// 2) 纯垂直：x 归位
{
  const r = constrainToAxis(O, { x: 100, y: 260 });
  ok("纯垂直锁 v", r.axis === "v");
  ok("垂直时 x 归位", r.x === 100);
  ok("垂直时 y 跟手", r.y === 260);
}

// 3) 45°：首判取水平（>= 约定，和 PS 的手感一致：先横后竖）
{
  const r = constrainToAxis(O, { x: 150, y: 150 });
  ok("45° 首判为 h", r.axis === "h");
}

// 4) 略偏垂直（60 vs 50）：首判就是 v，不锁错
{
  const r = constrainToAxis(O, { x: 150, y: 160 });
  ok("略偏垂直首判为 v", r.axis === "v");
}

// 5) 滞回：已锁 h，纵向只大 1.4 倍 → 不换轴（避免 45° 附近来回抖）
{
  const r = constrainToAxis(O, { x: 150, y: 170 }, "h");
  ok("滞回内保持 h", r.axis === "h");
  ok("滞回内 y 仍归位", r.y === 100);
}

// 6) 滞回：已锁 h，纵向大 1.6 倍 → 允许换到 v
{
  const r = constrainToAxis(O, { x: 150, y: 180 }, "h");
  ok("超滞回换到 v", r.axis === "v");
  ok("换轴后 x 归位", r.x === 100);
}

// 7) 反向同样成立：已锁 v，横向 1.6 倍 → 换 h
{
  const r = constrainToAxis(O, { x: 180, y: 150 }, "v");
  ok("v→h 换轴", r.axis === "h");
}

// 8) 零位移：轴有值但坐标不动（不能把点瞬间弹飞）
{
  const r = constrainToAxis(O, { x: 100, y: 100 });
  ok("零位移不动", r.x === 100 && r.y === 100);
  ok("零位移仍给轴", r.axis === "h");
}

// 9) 负方向（往左上拖）：轴判定只看绝对值
{
  const r = constrainToAxis(O, { x: 0, y: 95 });
  ok("负方向水平锁 h", r.axis === "h" && r.y === 100 && r.x === 0);
}

// 10) 滞回阈值本身是 1.5（防有人改常量忘了同步文档）
ok("滞回阈值 = 1.5", AXIS_HYSTERESIS === 1.5);

// 11) 起手死区：位移还很小的时候不锁轴，标记必须老实跟手
{
  const r = constrainToAxis(O, { x: 102, y: 102 }, null, 5);
  ok("死区内不锁轴", r.axis === null);
  ok("死区内坐标跟手", r.x === 102 && r.y === 102);
}
{
  // 死区外正常锁：横向 10px 已明显大于死区
  const r = constrainToAxis(O, { x: 110, y: 102 }, null, 5);
  ok("出死区后锁 h", r.axis === "h" && r.y === 100);
}
{
  // 已经锁过轴就不再走死区：否则把鼠标拉回起点附近会突然自由飘一下
  const r = constrainToAxis(O, { x: 102, y: 102 }, "h", 5);
  ok("已锁轴的回到死区仍保持 h", r.axis === "h" && r.y === 100);
}
{
  // 死区阈值是 5
  ok("死区阈值 = 5", AXIS_DEADZONE === 5);
}

// 12) 真正的直线移动：目标 = 标点原位 + 约束后的位移（抓取偏移全程不变）。
//     2026-10-26 用户实测纠正：之前把「鼠标起点」当约束线，标记一按 Shift 就先跳到
//     那条十字线上，且只能贴着十字线滑——不是直线移动。
{
  const marker = { x: 300, y: 200 }; // 标点原位（图钉针尖）
  const press = { x: 310, y: 226 }; // 鼠标按在钉头上，比针尖低 26px
  const mouse = { x: 410, y: 250 }; // 往右下拖
  const dx = mouse.x - press.x;
  const dy = mouse.y - press.y; // (100, 24) → 横向占优，锁 h
  const r = constrainToAxis({ x: 0, y: 0 }, { x: dx, y: dy }, null, 5);
  ok("横向位移占优锁 h", r.axis === "h");
  ok("锁 h 时标记停在原位那一行（不是鼠标那一行）", marker.y + r.y === marker.y);
  ok("锁 h 时横坐标 = 原位 + 位移", marker.x + r.x === 400);
}
{
  // 起手 0 位移：目标必须等于原位（按下那一刻不能跳）
  const marker = { x: 300, y: 200 };
  const r = constrainToAxis({ x: 0, y: 0 }, { x: 0, y: 0 }, null, 5);
  ok("起手不跳", marker.x + r.x === marker.x && marker.y + r.y === marker.y);
}
{
  // 垂直同理：x 停在原位那一列
  const marker = { x: 300, y: 200 };
  const r = constrainToAxis({ x: 0, y: 0 }, { x: 10, y: 90 }, null, 5);
  ok("纵向占优锁 v", r.axis === "v");
  ok("锁 v 时标记停在原位那一列", marker.x + r.x === marker.x);
  ok("锁 v 时纵坐标跟手", marker.y + r.y === 290);
}

console.log(`主轴约束（axis）：${pass} 项通过，${fail} 项失败`);
if (fail) process.exit(1);
