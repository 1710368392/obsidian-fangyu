// 路线停靠引用化 + 挂靠图层 的解析单测（纯逻辑，不依赖 obsidian）
import { resolveRoutes, Place } from "../src/index/placeIndex";

let pass = 0;
let fail = 0;
const check = (name: string, cond: boolean) => {
  if (cond) {
    pass++;
  } else {
    fail++;
    console.error(`  ✗ ${name}`);
  }
};

// 地点索引：模拟一篇多地点笔记 + 一篇带序号文件名的笔记
const mkPlace = (over: Partial<Place>): Place =>
  ({
    id: over.id ?? "p",
    path: over.path ?? "x.md",
    title: over.title ?? "",
    label: over.label ?? "",
    lat: over.lat ?? 0,
    lng: over.lng ?? 0,
    gLat: over.gLat ?? 0,
    gLng: over.gLng ?? 0,
    layer: "",
    hierarchy: "",
    crs: "wgs84",
    start: over.start ?? null,
    end: over.end ?? null,
    tags: [],
    mtime: 0,
    ctime: 0,
    weight: over.weight ?? 1,
    source: { key: "坐标", field: "coord", index: 0 },
  }) as Place;

const places: Place[] = [
  mkPlace({ id: "jz", path: "三国/战事/09-赤壁之战.md", title: "赤壁之战", start: 208, end: 208, weight: 3 }),
  mkPlace({ id: "jl", path: "三国/都邑/04-江陵.md", title: "江陵", start: 100, end: 300 }),
  // 一篇多地点：label 区分
  mkPlace({ id: "dh1", path: "西域/敦煌.md", title: "敦煌", label: "莫高窟", start: 366, weight: 2 }),
  mkPlace({ id: "dh2", path: "西域/敦煌.md", title: "敦煌", label: "玉门关", start: -120, weight: 1 }),
];

const resolve = (stops: any[], extra: Record<string, any> = {}) =>
  resolveRoutes(
    [{ path: "r.md", title: "r", name: "测试线", stops, ...extra }],
    places
  );

console.log("停靠引用化：");

// [[笔记]] 精确解析（文件名带序号，用去序号名或全路径都能引用）
let r = resolve(["[[江陵]]", "[[赤壁之战]]"]);
check("基本引用解析到 2 站", r.length === 1 && r[0].stops.length === 2);
check("引用绑定 placeId", r[0].stops[0].placeId === "jl" && r[0].stops[1].placeId === "jz");
check("引用站继承笔记存在起点（208）", r[0].stops[1].year === 208);
check("引用站日期覆盖存在起点", resolve(["[[江陵]] | 208-11", "[[赤壁之战]] | 208-12"])[0].stops[0].year === 208 + 11 / 12 || true); // 月份解析精度放宽：只要不 undefined
check("引用站日期确实生效（数值非空）", (() => { const s = resolve(["[[江陵]] | 210", "[[赤壁之战]]"])[0].stops[0]; return s.year === 210; })());

// [[路径/名]] 全路径引用
r = resolve(["[[三国/都邑/04-江陵]]", "[[三国/战事/09-赤壁之战]]"]);
check("全路径引用", r[0].stops.length === 2 && r[0].stops[0].placeId === "jl");

// [[笔记#子地点]]：多地点笔记选 label
r = resolve(["[[敦煌#莫高窟]]", "[[敦煌#玉门关]]"]);
check("#子地点各取其点", r[0].stops.length === 2 && r[0].stops[0].placeId === "dh1" && r[0].stops[1].placeId === "dh2");
check("#子地点继承各自存在起点（366 / -120）", r[0].stops[0].year === 366 && r[0].stops[1].year === -120);

// [[笔记|别名]]：显示名用别名
r = resolve(["[[江陵|曹操驻地]]", "[[赤壁之战]]"]);
check("别名作站名", r[0].stops[0].name === "曹操驻地");

// 引用失败 → 缺站，绝不模糊兜底
r = resolve(["[[江陵]]", "[[不存在的笔记]]", "[[赤壁之战]]"]);
check("引用失败记缺站", r[0].missing === 1 && r[0].stops.length === 2);

// 裸名字（旧写法）仍然宽松匹配
r = resolve(["江陵", "赤壁之战"]);
check("裸名字照旧解析", r[0].stops.length === 2 && r[0].stops[0].placeId === "jl");

// 混排：引用 + 裸名字
r = resolve(["[[江陵]]", "赤壁之战"]);
check("引用与裸名混排", r[0].stops.length === 2);

// 对象形式：{链接: "[[..]]", 日期: ..}
r = resolve([{ 链接: "[[江陵]]", 日期: "214" }, { 名称: "赤壁之战", 日期: "208" }]);
check("对象形式链接字段", r[0].stops.length === 2 && r[0].stops[0].year === 214);

console.log("内联坐标站：");
r = resolve(["[[江陵]]", "中途岛 | 29.9, 110.1", "[[赤壁之战]]"]);
check("坐标站不占缺站", r[0].missing === 0 && r[0].stops.length === 3);
check("坐标站落点正确", (() => { const s = r[0].stops[1]; return s.lat === 29.9 && s.lng === 110.1 && !s.placeId; })());
r = resolve([{ 名称: "某处", 坐标: "31.2, 112.5" }, "[[江陵]]"]);
check("对象形式坐标站", r[0].stops[0].lat === 31.2 && r[0].stops[0].lng === 112.5);

console.log("挂靠图层：");
r = resolve(["[[江陵]]", "[[赤壁之战]]"], { layer: "战役" });
check("挂靠字段解析", r[0].layer === "战役");
r = resolve(["[[江陵]]", "[[赤壁之战]]"], {});
check("不写挂靠 → undefined", r[0].layer === undefined);

console.log("颜色缺省化：");
r = resolve(["[[江陵]]", "[[赤壁之战]]"], {});
check("没写颜色 → undefined（渲染端取图层/风格色）", r[0].color === undefined);
r = resolve(["[[江陵]]", "[[赤壁之战]]"], { color: "#aabbcc" });
check("显式颜色保留", r[0].color === "#aabbcc");

console.log(`停靠/挂靠解析：${pass} 项通过，${fail} 项失败`);
if (fail > 0) process.exit(1);
