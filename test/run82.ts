// 第 82 组：时间差分鬼影（上一年在场、今年消失的点/路线）。
import { ghostPlaces, ghostRoutes, routeAliveAt } from "../src/map/render/timeGhost";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

{
  ok(routeAliveAt({ start: 200, end: 205 }, 200), "起点年算在场");
  ok(routeAliveAt({ start: 200, end: 205 }, 205), "终点年算在场");
  ok(!routeAliveAt({ start: 200, end: 205 }, 206), "过了终点年不在场");
  ok(!routeAliveAt({ start: 200, end: 205 }, 199), "还没到起点年不在场");
  ok(routeAliveAt({ start: null, end: null }, 100), "没写年代 = 一直在场");
  ok(routeAliveAt({ start: null, end: 1945 }, 1900), "只写终点");
  ok(!routeAliveAt({ start: null, end: 1945 }, 1946), "只写终点的截断");
  ok(routeAliveAt({ start: 1900, end: null }, 2026), "只写起点");
}

{
  const routes = [
    { id: "dead", start: 200, end: 205 },
    { id: "alive", start: 200, end: 220 },
    { id: "new", start: 205, end: 220 },
    { id: "open", start: 200, end: null },
    { id: "undated", start: null, end: null },
  ];
  const at206 = ghostRoutes(routes, 206).map((r) => r.id);
  ok(at206.length === 1 && at206[0] === "dead", "只挑上一年在场、今年消失的路线", at206.join(","));
  ok(ghostRoutes(routes, 200).length === 0, "当年刚出现的路线不算鬼影");
  ok(ghostRoutes(routes, 221).map((r) => r.id).join(",") === "alive,new", "终点年之后才变鬼影");
  ok(ghostRoutes(routes, 208, 2).length === 0, "对比步长可调");
}

type P = { id: string; spans: Array<[number, number]> };
const aliveIn = (p: P, y: number): boolean => p.spans.some(([a, b]) => y >= a && y <= b);

{
  const places: P[] = [
    { id: "dead", spans: [[180, 200]] },
    { id: "alive", spans: [[180, 220]] },
    { id: "new", spans: [[205, 220]] },
    { id: "gap", spans: [[180, 190], [210, 220]] },
  ];
  const at201 = ghostPlaces(places, aliveIn, 201).map((p) => p.id);
  ok(at201.length === 1 && at201[0] === "dead", "只挑上一年在场、今年消失的点", at201.join(","));
  ok(ghostPlaces(places, aliveIn, 199).length === 0, "还没死的点不算鬼影");
  ok(ghostPlaces(places, aliveIn, 206).length === 0, "刚出现的新点不算鬼影");
  const at221 = ghostPlaces(places, aliveIn, 221).map((p) => p.id);
  ok(
    at221.length === 3 && at221.includes("alive") && at221.includes("new") && at221.includes("gap"),
    "终点年次年同时收掉多段生命的末段",
    at221.join(",")
  );
  ok(ghostPlaces(places, aliveIn, 195).length === 0, "多段生命空档期不算刚死");
}

console.log(`\n时间差分鬼影：${pass} 项通过，${fail} 项失败`);
if (fail) process.exit(1);
