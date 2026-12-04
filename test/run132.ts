// 第 132 组：废弃图层角色收敛（role: trace → routeTrace，stage/note 删除，event 保留）。
import { migrateLegacyLayerRoles, type DockLayer } from "../src/settings";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else { fail++; console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`); }
}

const layer = (patch: Record<string, unknown>): DockLayer =>
  ({ id: "L1", name: "层", order: 1, style: {}, alpha: 1, hidden: false, locked: false, ...patch } as unknown as DockLayer);

// ① trace → routeTrace
{
  const l = layer({ role: "trace" });
  ok(migrateLegacyLayerRoles([l]) === true, "trace 触发迁移");
  ok(l.routeTrace === true, "trace 转成 routeTrace");
  ok(!("role" in l), "role 被删除");
}

// ② 已经是 routeTrace: true 的，不重复写、不报改动
{
  const l = layer({ role: "trace", routeTrace: true });
  ok(migrateLegacyLayerRoles([l]) === true, "仍算改动（role 要删）");
  ok(l.routeTrace === true && !("role" in l), "值不变、role 清掉");
}

// ③ event 保留
{
  const l = layer({ role: "event" });
  ok(migrateLegacyLayerRoles([l]) === false, "event 不算改动");
  ok(l.role === "event", "event 原样保留");
}

// ④ stage / note 直接删
{
  const a = layer({ role: "stage" });
  const b = layer({ role: "note" });
  ok(migrateLegacyLayerRoles([a, b]) === true, "stage/note 触发改动");
  ok(!("role" in a) && !("role" in b), "stage/note 被删除");
}

// ⑤ 干净数据：不产生改动（避免每次启动都写盘）
{
  const l = layer({ routeTrace: true });
  ok(migrateLegacyLayerRoles([l]) === false, "干净数据不写盘");
}

// ⑥ 空数组安全
{
  ok(migrateLegacyLayerRoles([]) === false, "空数组返回 false");
}

console.log(`\nrun132: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
