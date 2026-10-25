// 拖拽直线约束（C 手感层）：Shift = 沿 8 向射线走直线，抓取偏移不变
import { AXIS_DEADZONE, angleLabel, constrainToRay, snapTo8 } from "../src/geo/axis";

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean) => {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  ✗ ${name}`);
  }
};
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
const DEG = Math.PI / 180;

const O = { x: 0, y: 0 }; // origin=(0,0) 时返回值就是「约束后的位移」

// 1) 纯水平：一点不偏
{
  const r = constrainToRay(O, { x: 100, y: 0 });
  ok("右拖 → 0°", r.angle !== null && near(r.angle, 0));
  ok("右拖 y 归零", near(r.y, 0) && near(r.x, 100));
}

// 2) 纯垂直
{
  const r = constrainToRay(O, { x: 0, y: 100 });
  ok("下拖 → 90°", r.angle !== null && near(r.angle, 90 * DEG));
  ok("下拖 x 归零", near(r.x, 0) && near(r.y, 100));
}

// 3) 右下 42° → 吸附到 45°，投影长度按 (100,90) 在 45° 上算 = 190·cos45 = 134.35，分量各 95
{
  const r = constrainToRay(O, { x: 100, y: 90 });
  ok("右下 → 45°", r.angle !== null && near(r.angle, 45 * DEG));
  ok("45° 投影两端相等", near(r.x, r.y));
  ok("45° 投影分量 = 95", near(r.x, 95));
}

// 4) 定向后锁死：已经 0° 了，鼠标往上偏也不再改角度（这就是「拖到一半不会被硬切」）
{
  const r = constrainToRay(O, { x: 100, y: 50 }, 0);
  ok("已锁 0° 不变", r.angle !== null && near(r.angle, 0));
  ok("已锁 0° 时 y 仍归零", near(r.y, 0) && near(r.x, 100));
}

// 5) 沿射线往回拖：角度不变，标记原路返回（可以拖到起点另一侧）
{
  const r = constrainToRay(O, { x: -50, y: 20 }, 0);
  ok("回拖保持 0°", r.angle !== null && near(r.angle, 0));
  ok("回拖到负方向", near(r.x, -50) && near(r.y, 0));
}

// 6) 死区：还没定向且位移很小 → 不约束，标记跟手
{
  const r = constrainToRay(O, { x: 2, y: 2 }, null, AXIS_DEADZONE);
  ok("死区内不锁方向", r.angle === null);
  ok("死区内坐标原样", near(r.x, 2) && near(r.y, 2));
}

// 7) 已定向后回到死区：不松手就不该「自由飘」
{
  const r = constrainToRay(O, { x: 2, y: 1 }, 0, AXIS_DEADZONE);
  ok("已定向时死区不生效", r.angle !== null && near(r.angle, 0));
  ok("已定向时仍吸附在射线上", near(r.y, 0));
}

// 8) 恰好越过死区就定向
{
  const r = constrainToRay(O, { x: 6, y: 0 }, null, AXIS_DEADZONE);
  ok("越过死区即定向", r.angle !== null && near(r.angle, 0));
}

// 9) 8 向的边界：22.5° 之前算水平，之后算 45°
{
  ok("21.8° → 水平", near(snapTo8(100, 40), 0));
  ok("31° → 45°", near(snapTo8(100, 60), 45 * DEG));
  ok("67.5°+ → 90°", near(snapTo8(40, 100), 90 * DEG));
}

// 10) 8 个方向全覆盖
{
  const cases: Array<[number, number, number]> = [
    [1, 0, 0],
    [1, 1, 45],
    [0, 1, 90],
    [-1, 1, 135],
    [-1, 0, 180],
    [-1, -1, 225],
    [0, -1, 270],
    [1, -1, 315],
  ];
  let allOk = true;
  for (const [dx, dy, deg] of cases) {
    const a = ((snapTo8(dx, dy) / DEG) % 360 + 360) % 360;
    if (!near(a, deg)) {
      allOk = false;
      console.error(`    ${dx},${dy} 期望 ${deg}° 实得 ${a}°`);
    }
  }
  ok("8 向全部正确", allOk);
}

// 11) 角度的人话标签
{
  ok("0° 是水平", angleLabel(0) === "水平");
  ok("180° 也是水平", angleLabel(180 * DEG) === "水平");
  ok("90° 是垂直", angleLabel(90 * DEG) === "垂直");
  ok("270° 也是垂直", angleLabel(270 * DEG) === "垂直");
  ok("45° 显示为 45°", angleLabel(45 * DEG) === "45°");
  ok("135° 显示为 135°", angleLabel(135 * DEG) === "135°");
}

// 12) 真正的直线移动：标记位置 = 原位 + 约束位移，抓取偏移不变
{
  const marker = { x: 300, y: 200 }; // 标点原位（针尖）
  const press = { x: 310, y: 226 }; // 鼠标按在钉头上，比针尖低 26px
  const mouse = { x: 410, y: 250 };
  const dx = mouse.x - press.x;
  const dy = mouse.y - press.y; // (100,24) → 12.7°，吸附到 0°
  const r = constrainToRay(O, { x: dx, y: dy }, null, AXIS_DEADZONE);
  ok("小角度吸附到水平", r.angle !== null && near(r.angle, 0));
  ok("标记停在原位那一行", near(marker.y + r.y, marker.y));
  ok("横坐标 = 原位 + 位移", near(marker.x + r.x, 400));
}
{
  // 起手 0 位移：目标必须等于原位（按下那一刻不能跳）
  const marker = { x: 300, y: 200 };
  const r = constrainToRay(O, { x: 0, y: 0 }, null, AXIS_DEADZONE);
  ok("起手不跳", near(marker.x + r.x, marker.x) && near(marker.y + r.y, marker.y));
}

console.log(`拖拽直线约束（ray）：${pass} 项通过，${fail} 项失败`);
if (fail) process.exit(1);
