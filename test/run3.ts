// 第三组单测：动画系统的时间域 / 映射表 / 轨道采样器（纯数学，不碰 DOM）
import { TimeMap } from "../src/core/anim/timeMap";
import { NEUTRAL, blend, compileTrack, presenceTrack, pulseTrack, sampleTrack } from "../src/core/anim/track";
import { formatSpan, formatYear, parseYearRange, parseYearToken } from "../src/core/geo/year";
import { parseCamera, parsePlateYears, parseTempo } from "../src/core/scene/parse";
import { rewriteLinks } from "../src/pack/pack";
import { sampleCamera } from "../src/map/camera";
import { desaturate, withAlpha } from "../src/util/color";
import { PlaceIndex, parseInterval, routeColorOf } from "../src/index/placeIndex";

let pass = 0;
let fail = 0;

function ok(cond: boolean, msg: string) {
  if (cond) {
    pass++;
  } else {
    fail++;
    console.log(`  ✗ ${msg}`);
  }
}

function near(a: number, b: number, eps: number, msg: string) {
  ok(Math.abs(a - b) <= eps, `${msg}（得到 ${a}，期望 ${b}±${eps}）`);
}

// ---------- 1. 时间域：基础速度 ----------
{
  const m = new TimeMap(180, 300, { rate: 6 });
  near(m.duration, 20, 1e-6, "匀速 120 年 / 6 年每秒 = 20 秒");
  near(m.worldAt(0), 180, 1e-6, "起点");
  near(m.worldAt(20), 300, 1e-6, "终点");
  near(m.worldAt(10), 240, 1e-6, "中点");
  ok(m.worldAt(-5) === 180 && m.worldAt(999) === 300, "越界夹到端点");
}

// ---------- 2. 分段速度 ----------
{
  const m = new TimeMap(184, 280, {
    rate: 6,
    segments: [
      { from: 184, to: 189, rate: 12 },
      { from: 208, to: 209, rate: 2 },
    ],
  });
  // 184→189 用 12：5/12；189→208 用 6：19/6；208→209 用 2：1/2；209→280 用 6：71/6
  const want = 5 / 12 + 19 / 6 + 1 / 2 + 71 / 6;
  near(m.duration, want, 1e-9, "分段总时长");
  // 前 5/12 秒走完 5 年 → 平均 12 年/秒
  near(m.worldAt(5 / 12), 189, 1e-6, "分段边界命中");
  near(m.yearsForMs(1000, 200), 6, 1e-9, "1 秒在 200 年 = 6 年");
  near(m.yearsForMs(1000, 185), 12, 1e-9, "1 秒在 185 年 = 12 年");
}

// ---------- 3. 停顿 ----------
{
  const m = new TimeMap(184, 280, { rate: 6, holds: [{ year: 208, seconds: 2.5 }] });
  const p = m.playAt(208);
  near(m.worldAt(p), 208, 1e-6, "停顿起点仍是 208 年");
  near(m.worldAt(p + 1.25), 208, 1e-6, "停顿中途世界年不动");
  near(m.worldAt(p + 2.5), 208, 1e-6, "停顿结束仍在 208 年");
  ok(m.worldAt(p + 2.5 + 0.01) > 208, "停顿结束后继续前进");
  // 匀速段 24 年 / 6 = 4 秒，加上 2.5 秒停顿
  near(m.duration, (280 - 184) / 6 + 2.5, 1e-9, "总时长含停顿");
}

// ---------- 4. 往返一致 + 单调（这是「不闪不跳」的数学保证）----------
{
  const m = new TimeMap(184, 280, {
    rate: 6,
    segments: [{ from: 208, to: 209, rate: 2 }],
    holds: [{ year: 208, seconds: 2.5 }],
  });
  let worst = 0;
  for (let y = 184; y <= 280; y += 0.1) {
    const back = m.worldAt(m.playAt(y));
    worst = Math.max(worst, Math.abs(back - y));
  }
  ok(worst < 1e-6, `世界年→播放秒→世界年 往返误差 ${worst}`);

  let prev = -Infinity;
  let mono = true;
  for (let i = 0; i <= 2000; i++) {
    const w = m.worldAt((m.duration * i) / 2000);
    if (w < prev - 1e-9) mono = false;
    prev = w;
  }
  ok(mono, "worldAt 全程单调不回退");
}

// ---------- 5. 精度：0.1 年（约一个月）可精确寻址 ----------
{
  const m = new TimeMap(184, 280, { rate: 6 });
  near(m.worldAt(m.playAt(200.1)), 200.1, 1e-9, "200.1 年可精确命中");
  near(m.worldAt(m.playAt(208.7)), 208.7, 1e-9, "208.7 年可精确命中");
  ok(m.playAt(200.1) !== m.playAt(200.2), "相邻 0.1 年落在不同播放秒");
}

// ---------- 6. presence 轨道：出现 / 消失 ----------
{
  const m = new TimeMap(170, 300, { rate: 6 });
  const tr = presenceTrack("赤壁", m, 208, 220);
  const s = (y: number) => sampleTrack(tr, y).opacity;

  near(s(170), 0, 1e-6, "区间起点之前：不可见");
  // 420ms × 6 年/秒 = 2.52 年；出现提前起跑，208 时已立满
  near(s(208 - 2.52), 0, 1e-6, "起跑线：从此开始淡入");
  ok(s(205.6) > 0 && s(205.6) < 1, `出现过程发生在年份之前（205.6 → ${s(205.6)}）`);
  near(s(208), 1, 1e-6, "年份到达时已经立满（停顿时也看得见）");
  near(s(214), 1, 1e-6, "存在期间：完全可见");
  near(s(220), 1, 1e-6, "消失开始：仍是 1");
  // 520ms × 6 年/秒 = 3.12 年
  near(s(220 + 3.12), 0, 1e-6, "消失结束：归零");
  near(s(280), s(220 + 3.12), 1e-6, "区间外取最近帧");

  // 单峰：先升后降，中间不抖
  let up = true;
  let bumps = 0;
  let prev = s(205.5);
  for (let y = 205.5; y <= 223; y += 0.05) {
    const v = s(y);
    if (up && v < prev - 1e-6) {
      up = false;
      bumps++;
    }
    prev = v;
  }
  ok(bumps === 1, `透明度曲线只有一个峰（实际 ${bumps} 次转向）`);
}

// ---------- 6b. 单年事件（存在: 208..208）：先立起来再淡出 ----------
{
  const m = new TimeMap(170, 300, { rate: 6 });
  // 420ms × 6 = 2.52 年出现；520ms × 6 = 3.12 年淡出
  const tr = presenceTrack("e", m, 208, 208, {
    vanish: { toScale: 0.82, saturate: 0.1, ghost: 0.16 },
  });
  const s = (y: number) => sampleTrack(tr, y).opacity;
  near(s(205.4), 0, 1e-6, "单年事件：起跑线之前不可见");
  near(s(208), 1, 1e-6, "单年事件：年份当帧就是满强度");
  ok(s(209.5) > 0.16 && s(209.5) < 1, `单年事件：之后才开始淡出（${s(209.5)}）`);
  near(s(211.12), 0.16, 1e-6, "单年事件：淡出结束停在灰影");
  ok(s(216) === 0.16, "单年事件：之后一直保持灰影");
  const mid = sampleTrack(tr, 206.5);
  ok(mid.aura > 1.5 && mid.auraAlpha > 0.2, `单年事件：淡入时有光环（${mid.aura}/${mid.auraAlpha}）`);
  ok(sampleTrack(tr, 214).auraAlpha <= 0.001, "单年事件：光环最终归零");
}

// ---------- 7. 没写年代 = 一直存在 ----------
{
  const m = new TimeMap(170, 300, { rate: 6 });
  const tr = presenceTrack("洛阳", m, null, null);
  near(sampleTrack(tr, 170).opacity, 1, 1e-6, "起点可见");
  near(sampleTrack(tr, 300).opacity, 1, 1e-6, "终点可见");
}

// ---------- 8. 属性继承：帧里没写的键不该被中间帧截断 ----------
{
  const ct = compileTrack({
    id: "t",
    kind: "presence",
    range: [0, 100],
    keys: [
      { t: 0, props: { opacity: 0 } },
      { t: 50, props: { aura: 2 } }, // 只写了光环
      { t: 100, props: { opacity: 1 } },
    ],
  });
  const mid = sampleTrack(ct, 50);
  near(mid.opacity, 0.5, 1e-6, "中间帧没写透明度 → 从前后最近的定义插值");
  near(mid.aura, 2, 1e-6, "光环在中间帧生效");
  // 只定义过一次的属性：首个定义之前也保持该值（「区间外取最近帧」）
  near(sampleTrack(ct, 0).aura, 2, 1e-6, "首个定义之前取最近帧的值");
  near(sampleTrack(ct, 100).aura, 2, 1e-6, "最后一个定义之后保持该值");
}

// ---------- 9. 越界安全与无 NaN ----------
{
  const m = new TimeMap(184, 280, { rate: 6 });
  const tr = presenceTrack("五丈原", m, 234, null);
  for (const y of [-9999, 0, 184, 234, 280, 9999, NaN]) {
    const v = sampleTrack(tr, y);
    for (const k of Object.keys(NEUTRAL) as Array<keyof typeof NEUTRAL>) {
      ok(Number.isFinite(v[k]), `y=${y} 时 ${k} 必须是有限数`);
    }
  }
}

// ---------- 10. 光环脉冲 ----------
{
  const m = new TimeMap(184, 280, { rate: 6 });
  const tr = pulseTrack("e", m, 208, { times: 2, period: 600, aura: 2.6 });
  // 600ms × 6 年/秒 = 3.6 年一个周期；峰值对准事件年份，第二次峰值在 +3.6
  const a1 = sampleTrack(tr, 208).auraAlpha;
  const a2 = sampleTrack(tr, 208 + 3.6).auraAlpha;
  ok(a1 > 0.01, `第一次脉冲有光环（${a1}）`);
  ok(a2 > 0.01, `第二次脉冲有光环（${a2}）`);
  ok(sampleTrack(tr, 208 + 20).auraAlpha <= 0.01, "脉冲结束后光环归零");
}

// ---------- 11. 叠加：透明度相乘、光环取最强 ----------
{
  const out = blend(
    { ...NEUTRAL },
    { ...NEUTRAL, opacity: 0.5, aura: 3, auraAlpha: 0.2 },
    { ...NEUTRAL, opacity: 0.8, aura: 1.2, auraAlpha: 0.9 }
  );
  near(out.opacity, 0.4, 1e-9, "透明度相乘");
  ok(out.auraAlpha === 0.9 && out.aura === 1.2, "光环取最强的那一条，而不是相乘");
}

// ---------- 12. 年份 / 月份解析 ----------
{
  near(parseYearToken("1937-08")!, 1937 + 7 / 12, 1e-9, "1937-08 → 8 月月初");
  near(parseYearToken("1937-11", true)!, 1937 + 11 / 12, 1e-9, "1937-11 作为结束 → 补到 12 月月初");
  near(parseYearToken("1937.08")!, 1937 + 7 / 12, 1e-9, "旧写法 1937.08 仍按月份");
  near(parseYearToken("184.6")!, 184.6, 1e-9, "184.6 是十进制年，不是月份");
  near(parseYearToken("前221")!, -221, 1e-9, "「前221」→ -221");
  near(parseYearToken("221 BC")!, -221, 1e-9, "BC 后缀 → 负数");
  ok(parseYearToken("十三月") === null, "非法输入返回 null");

  const r1 = parseYearRange("1937-08..1937-11");
  near(r1.start!, 1937 + 7 / 12, 1e-9, "区间起点是 8 月");
  near(r1.end!, 1937 + 11 / 12, 1e-9, "区间终点含 11 月");
  ok(parseYearRange("1406", true).end === null, "「存在: 1406」默认开放区间");
  near(parseYearRange("1406", false).end!, 1406, 1e-9, "单年不开开放区间时 end=start");
  const r2 = parseYearRange("-221..1912");
  near(r2.start!, -221, 1e-9, "负年区间起点");
  near(r2.end!, 1912, 1e-9, "负年区间终点");
  const r3 = parseYearRange("1406-1420");
  near(r3.start!, 1406, 1e-9, "连字符区间起点");
  near(r3.end!, 1420, 1e-9, "连字符区间终点");
  const r4 = parseYearRange("1937-08", true);
  near(r4.start!, 1937 + 7 / 12, 1e-9, "单独月份不能被当成连字符区间");
  ok(r4.end === null, "单独月份默认开放");
  ok(parseYearRange("1406..至今").end === null, "「至今」→ 开放区间");

  ok(formatYear(1937) === "1937", "整数年显示");
  ok(formatYear(1937 + 7 / 12) === "1937-08", "月份显示");
  ok(formatYear(-221) === "前 221 年", "负年显示");
  ok(formatYear(184.6) === "184.6", "十进制小数年显示");
  ok(formatSpan(1937 + 7 / 12, 1937 + 11 / 12) === "1937-08–1937-11", "月份区间显示");
  ok(formatSpan(1937, null) === "1937 起", "开放区间显示");
}

// ---------- 13. 节奏 / 镜头的解析 ----------
{
  const tp = parseTempo({
    基础速度: 6,
    分段: [{ 起: 184, 止: 190, 速度: 12 }],
    停顿: [{ 年: "208-01", 秒: 2 }],
  });
  ok(!!tp, "节奏能解析");
  near(tp!.rate, 6, 1e-9, "基础速度");
  near(tp!.segments[0].from, 184, 1e-9, "分段起点");
  near(tp!.segments[0].rate, 12, 1e-9, "分段速度");
  near(tp!.holds[0].year, 208, 1e-9, "停顿年份支持月份写法");

  const cam = parseCamera([
    { 年: "184-06", 中心: "35.0, 111.0", 缩放: 5, 缓动: "outCubic" },
    { 年: 280, 层级: "中国/河南", 缩放: 6 },
  ]);
  ok(!!cam && cam.length === 2, "镜头能解析");
  near(cam![0].t, 184 + 5 / 12, 1e-9, "镜头年份支持月份写法");
  near(cam![0].lat!, 35, 1e-6, "中心纬度");
  near(cam![0].lng!, 111, 1e-6, "中心经度");
  ok(cam![0].zoom === 5 && cam![0].ease === "outCubic", "缩放与缓动");
  ok(cam![1].hierarchy === "中国/河南", "层级镜头保留待解析");

  // parseInterval 是 parseYearRange 的代理，行为一致
  const iv = parseInterval("1937-08..1937-11");
  near(iv.start!, 1937 + 7 / 12, 1e-9, "parseInterval 走同一套解析");
}

// ---------- 14. 动效参数：延迟 / 浮现 ----------
{
  const m = new TimeMap(184, 280, { rate: 6 });
  // 1000ms 延迟在 6 年/秒的速率下 = 6 年
  const tr = presenceTrack("延迟", m, 208, null, {
    appear: { dur: 420, delay: 1000, lift: -12 },
  });
  near(sampleTrack(tr, 208).opacity, 0, 1e-6, "延迟期间不可见");
  near(sampleTrack(tr, 211.4).opacity, 0, 1e-6, "延迟未结束仍不可见");
  // 提前起跑 + 延迟：出现窗口 205.48..208 整体后移 6 年 → 211.48..214
  near(sampleTrack(tr, 211.48).lift, -12, 1e-6, "出现帧从浮现位移起步");
  near(sampleTrack(tr, 214).lift, 0, 1e-6, "出现结束回到原位");
  near(sampleTrack(tr, 214).opacity, 1, 1e-6, "延迟后已立满");
}

// ---------- 15. presence + emphasis 混合 ----------
{
  const m = new TimeMap(184, 280, { rate: 6 });
  const pres = presenceTrack("赤壁", m, 208, 209);
  const em = pulseTrack("赤壁", m, 208, { times: 1, period: 600, aura: 3.2, alpha: 0.9 });
  // 脉冲峰值对准事件年份：208.6 时光环最强；211 已进入淡出，透明度可查
  const oAura = blend({ ...NEUTRAL }, sampleTrack(pres, 208.6), sampleTrack(em, 208.6));
  ok(oAura.aura > 2, `混合后光环来自 emphasis（${oAura.aura}）`);
  const oFade = blend({ ...NEUTRAL }, sampleTrack(pres, 211), sampleTrack(em, 211));
  ok(oFade.opacity > 0 && oFade.opacity < 1, `混合后透明度来自 presence（${oFade.opacity}）`);
}

// ---------- 16. 索引：场景主控 / 镜头 / 路线日期 ----------
{
  const files: any[] = [];
  const caches = new Map<string, any>();
  const app: any = {
    vault: { getMarkdownFiles: () => files },
    metadataCache: {
      getFileCache: (f: any) => caches.get(f.path) ?? null,
      getFirstLinkpathDest: (): any => null,
    },
  };
  const add = (path: string, fm: any, mtime: number) => {
    const basename = path.replace(/\.md$/, "").split("/").pop()!;
    files.push({ path, basename, stat: { mtime, size: 2048 } });
    caches.set(path, { frontmatter: fm, links: [], tags: [] });
  };

  add(
    "场景.md",
    {
      类型: "场景",
      存在: "184..280",
      节奏: { 基础速度: 3, 停顿: [{ 年: 208, 秒: 1 }] },
      镜头: [
        { 年: 184, 层级: "中国/河南", 缩放: 5 },
        { 年: 280, 中心: "30.5, 110.5", 缩放: 6 },
      ],
    },
    100
  );
  // 更新、但不是场景主控 → 不能抢走节奏
  add("普通笔记.md", { 类型: "笔记", 节奏: { 基础速度: 9 } }, 900);
  add("城A.md", { 类型: "地点", 坐标: "34.75, 114.05", 层级: "中国/河南/郑州", 存在: "184..280" }, 300);
  add("城B.md", { 类型: "地点", 坐标: "30.0, 104.0", 层级: "中国/四川", 存在: "200..250" }, 300);
  // 模糊年代：只有起点带「约」，且层级避开河南/四川，不扰动上面两条镜头的中心断言
  add("城C.md", { 类型: "地点", 坐标: "25.6, 103.8", 层级: "中国/云南", 存在: "约200..250" }, 300);
  add(
    "路线.md",
    { 类型: "路线", 路线: "测试路", 途经: ["城A | 200-03 | 出发", "城B | 208-07"] },
    300
  );

  const idx = new PlaceIndex(app);
  await idx.rebuild();
  ok(idx.tempo?.rate === 3, "场景笔记的节奏生效，不被更新的普通笔记覆盖");
  ok(idx.tempoSource === "场景.md", "tempoSource 指向场景笔记");
  ok(idx.sceneRange?.start === 184 && idx.sceneRange?.end === 280, "场景区间来自 `类型: 场景` 的 `存在:`");
  ok(idx.sceneSource === "场景.md", "sceneSource 指向场景笔记");
  ok(idx.places.length === 3, "场景笔记与路线笔记不产生地点");

  // 模糊年代落到 Place（渲染端读的就是这两个标记）
  const pc = idx.places.find((p: any) => p.path === "城C.md")!;
  const pa = idx.places.find((p: any) => p.path === "城A.md")!;
  near(pc.start!, 200, 1e-9, "「约200..250」仍按数值解析起点");
  ok(pc.fuzzyStart === true && !pc.fuzzyEnd, "「约」只标在起点那一端（Place 层）");
  ok(!pa.fuzzyStart && !pa.fuzzyEnd, "不带标记的地点不该被标成约数");
  ok(idx.camera.length === 2, "镜头解析出两条");
  near(idx.camera[0].lat, 34.75, 1e-6, "层级镜头取该层级地点的纬度中心");
  near(idx.camera[0].lng, 114.05, 1e-6, "层级镜头取该层级地点的经度中心");
  ok(idx.camera[0].zoom === 5, "层级镜头保留手工缩放");
  near(idx.camera[1].lng, 110.5, 1e-6, "显式中心镜头");

  const route = idx.allRoutes[0];
  ok(!!route, "路线解析成功");
  near(route.start!, 200 + 2 / 12, 1e-9, "路线起点取首站日期（月份落到月初）");
  near(route.end!, 208 + 6 / 12, 1e-9, "路线终点取末站日期");
}

// ---------- 场景图版年份（批量导出用） ----------
{
  const r = { start: 184, end: 280 };
  const list = parsePlateYears([184, 208, 234, 280], r);
  ok(!!list && list.length === 4 && list[0] === 184 && list[3] === 280, "图版年份：显式列表");
  near(parsePlateYears("208-07", r)![0], 208 + 6 / 12, 1e-9, "图版年份：支持月份写法");
  const step = parsePlateYears("每20年", { start: 184, end: 260 })!;
  ok(step[0] === 184, "图版年份：每 N 年从场景起点开始");
  ok(step[step.length - 1] === 260, "图版年份：每 N 年补上场景终点");
  ok(parsePlateYears("每20年", null) === null, "图版年份：没有场景区间时无法按步长生成");
  ok(parsePlateYears(null, r) === null, "图版年份：没写就是 null");
  ok(parsePlateYears("每0年", r) === null, "图版年份：非法步长返回 null");
}

// ---------- 17. 场景范围：只收范围内的地点与路线 ----------
{
  const files: any[] = [];
  const caches = new Map<string, any>();
  const app: any = {
    vault: { getMarkdownFiles: () => files },
    metadataCache: {
      getFileCache: (f: any) => caches.get(f.path) ?? null,
      getFirstLinkpathDest: (): any => null,
    },
  };
  const add = (path: string, fm: any, mtime: number) => {
    const basename = path.replace(/\.md$/, "").split("/").pop()!;
    files.push({ path, basename, stat: { mtime, size: 2048 } });
    caches.set(path, { frontmatter: fm, links: [], tags: [] });
  };

  add("地图场景/三国/00-场景.md", { 类型: "场景", 存在: "184..280", 范围: "地图场景/三国" }, 200);
  add("地图场景/三国/城A.md", { 类型: "地点", 坐标: "34.75, 114.05", 存在: "184..280" }, 300);
  add("地图场景/三国/城C.md", { 类型: "地点", 坐标: "30.5, 114.3", 存在: "184..280" }, 300);
  add(
    "地图场景/三国/路线.md",
    { 类型: "路线", 路线: "R", 途经: ["城A | 200-03 | 出发", "城C | 208-07"] },
    300
  );
  add("别的地方/城B.md", { 类型: "地点", 坐标: "30.0, 104.0", 存在: "190..200" }, 300);

  const all = new PlaceIndex(app);
  await all.rebuild();
  ok(all.places.length === 3, "全库：三处地点都在");
  ok(all.scope === null, "全库：没有范围");
  ok(all.sceneNotes.length === 1, "全库：场景笔记清单里有它");

  const scoped = new PlaceIndex(app);
  await scoped.rebuild({ activeScene: "地图场景/三国/00-场景.md" });
  ok(scoped.places.length === 2, "范围内：只收目录里的点");
  ok(scoped.places[0].path.startsWith("地图场景/三国/"), "范围内：留下的是三国那条");
  ok(scoped.routes.length === 0, "老路线已停用：不再进入活动索引");
  ok(scoped.scope?.folder === "地图场景/三国", "范围取自 `范围:` 字段");
  ok(scoped.sceneRange?.start === 184 && scoped.sceneRange?.end === 280, "范围内：场景区间仍在");
}

// ---------- 18. 打包：包外链接的处理 ----------
{
  // 极简 vault：链接解析 + 二进制读 + 写盘记录
  const table: Record<string, any> = {
    "场景/笔记A.md": { path: "场景/笔记A.md", name: "笔记A.md" },
    "场景/笔记B.md": { path: "场景/笔记B.md", name: "笔记B.md" },
    "场景/图内.png": { path: "场景/图内.png", name: "图内.png" },
    "多媒体引用/照片.jpg": { path: "多媒体引用/照片.jpg", name: "照片.jpg" },
  };
  const written: Record<string, any> = {};
  const app: any = {
    metadataCache: {
      // 真实 Obsidian 认「不带扩展名的名字」，这里也要照做
      getFirstLinkpathDest: (target: string) =>
        Object.values(table).find(
          (f) =>
            f.path === target ||
            f.name === target ||
            f.path.split("/").pop()!.replace(/\.[^.]+$/, "") === target
        ) ?? null,
    },
    vault: {
      readBinary: async (f: any) => new TextEncoder().encode("bytes:" + f.path),
      adapter: {
        exists: async (p: string) => p in written,
        mkdir: async (): Promise<void> => undefined,
        writeBinary: async (p: string, b: any) => {
          written[p] = b;
        },
      },
    },
  };

  const linkedOutside: Array<{ from: string; target: string }> = [];
  const copied = new Set<string>();
  const added: string[] = [];
  const inScope = (p: string) => p.startsWith("场景/");

  const src = [
    "包内：[[笔记B]]",
    "包外带别名：[[外部笔记|别名文字]]",
    "包外无别名：[[外部笔记二]]",
    "包内图：![[图内.png]]",
    "包外图：![[照片.jpg]]",
    "自链接：[[#小节]]",
    "重复外图：![[照片.jpg]]",
  ].join("\n");

  const out = await rewriteLinks(
    app,
    src,
    "场景/笔记A.md",
    "笔记A.md",
    "包/名字.fangyu",
    inScope,
    linkedOutside,
    copied,
    (rel) => added.push(rel)
  );

  ok(out.includes("[[笔记B]]"), "包内链接原样保留");
  ok(out.includes("![[图内.png]]"), "包内图片原样保留");
  ok(out.includes("[[#小节]]"), "自链接原样保留");
  ok(out.includes("别名文字") && !out.includes("[[外部笔记|"), "包外链接优先用别名剥成文字");
  ok(out.includes("外部笔记二") && !out.includes("[[外部笔记二]]"), "包外链接无别名时用路径文字");
  ok(out.includes("![[附件/照片.jpg]]"), "包外图片改写为 附件/ 路径");
  ok(written["包/名字.fangyu/附件/照片.jpg"] instanceof Uint8Array, "包外图片已抄进包里");
  ok(added.filter((x) => x === "附件/照片.jpg").length === 1, "同一张外图只登记一次");
  ok(copied.size === 1, "同一张外图只复制一次");
  ok(linkedOutside.length === 2, `包外笔记链接各记一条（实际 ${linkedOutside.length}）`);
  ok(linkedOutside[0].from === "笔记A.md", "记录用的是包内相对路径");
  ok(linkedOutside[0].target === "外部笔记", "记录保留原始链接目标");
  ok(!out.includes("[[外部笔记]]"), "剥掉的链接不残留双层方括号");
  ok(out.split("\n").length === src.split("\n").length, "行数不变（只改行内链接）");
}

// ---------- 19. 镜头采样（视图与网页版共用） ----------
{
  const keys = [
    { t: 184, lng: 112.5, lat: 34.5, zoom: 4 },
    { t: 208, lng: 113.9, lat: 30, zoom: 6.2, ease: "linear" as const },
    { t: 219, lng: 108, lat: 33, zoom: 5.6 },
  ];
  const lim = { minZoom: 3, maxZoom: 8 };

  const first = sampleCamera(keys, 184, lim)!;
  ok(first.lng === 112.5 && first.zoom === 4, "年份等于首个关键帧：直接落位");
  const mid = sampleCamera(keys, 196, lim)!;
  near(mid.lng, (112.5 + 113.9) / 2, 1e-9, "线性缓动：经度取中点");
  near(mid.lat, (34.5 + 30) / 2, 1e-9, "线性缓动：纬度取中点");
  near(mid.zoom, (4 + 6.2) / 2, 1e-9, "线性缓动：缩放取中点");
  ok(sampleCamera(keys, 170, lim) === null, "关键帧覆盖区之外不抢镜头");
  ok(sampleCamera(keys, 230, lim) === null, "末尾之后也不抢镜头");
  ok(sampleCamera([], 200, lim) === null, "没有镜头数据返回 null");

  const clamped = sampleCamera([{ t: 200, lng: 110, lat: 30, zoom: 20 }], 200, lim)!;
  ok(clamped.zoom === 8, "缩放被夹到上限");
  const single = sampleCamera([{ t: 200, lng: 110, lat: 30, zoom: 5 }], 200.3, lim)!;
  ok(single.zoom === 5, "只有一帧时就一直用这一帧");
  ok(sampleCamera([{ t: 200, lng: 110, lat: 30, zoom: 5 }], 201, lim) === null, "单帧的咬合区也只有半年的余量");
}

// ---------- 20. 颜色：加透明度 / 降饱和 ----------
{
  ok(withAlpha("#378ADD", 0.5) === "rgba(55,138,221,0.5)", "#rrggbb 加透明度");
  ok(withAlpha("#f80", 1) === "rgba(255,136,0,1)", "#rgb 缩写也能解析");
  // 旧实现只认 #hex：颜色一旦被降饱和成 rgb(...)，再加透明度会拼出 rgba(NaN,…)，描边直接消失
  ok(withAlpha("rgb(55,138,221)", 0.4) === "rgba(55,138,221,0.4)", "rgb(...) 也能加透明度（旧实现在这里会 NaN）");
  ok(desaturate("#378ADD", 1) === "#378ADD", "饱和度为 1 时原样返回");
  const grey = desaturate("#378ADD", 0);
  ok(/^rgb\(\d+,\d+,\d+\)$/.test(grey), `降饱和输出 rgb()（${grey}）`);
  const m = grey.match(/rgb\((\d+),(\d+),(\d+)\)/)!;
  ok(m[1] === m[2] && m[2] === m[3], "饱和度为 0 时三分量相等（真灰）");
  ok(withAlpha("not-a-color", 0.5) === "not-a-color", "认不出来时原样返回，不产生 NaN");
}

// ---------- 21. 路线配色：按风格族稳定取色（导出可复现） ----------
{
  const files: any[] = [];
  const caches = new Map<string, any>();
  const app: any = {
    vault: { getMarkdownFiles: () => files },
    metadataCache: {
      getFileCache: (f: any) => caches.get(f.path) ?? null,
      getFirstLinkpathDest: (): any => null,
    },
  };
  const addRoute = (path: string, name: string, style: string | undefined, extra: any = {}) => {
    files.push({ path, basename: name, stat: { mtime: 300, size: 2048 } });
    caches.set(path, { frontmatter: { 类型: "路线", 路线: name, 途经: ["城A", "城B"], ...(style ? { 风格: style } : {}), ...extra }, links: [], tags: [] });
  };
  // 两座站点笔记：途经要能解析到地点（≥2 站）路线才入列
  for (const [p, lng, lat] of [["城A.md", 114.05, 34.75], ["城B.md", 104.0, 30.0]] as const) {
    files.push({ path: p, basename: p.replace(".md", ""), stat: { mtime: 300, size: 2048 } });
    caches.set(p, { frontmatter: { 类型: "地点", 坐标: `${lat}, ${lng}` }, links: [], tags: [] });
  }
  // 2026-10-24 起 color 语义变化：没写「颜色」的路线不再预填风格色（undefined），
  // 颜色决策统一移到渲染端 routeColor()（显式色 → 挂靠图层色 → routeColorOf(风格)）。
  // 这里改测「显式色保留 + 缺省 undefined + routeColorOf 的族映射」。
  const colorsOf = (idx: any) => new Map(idx.allRoutes.map((r: any) => [r.name, r.color]));

  // 基线：三条不同族的路线
  addRoute("r1.md", "北伐", "行军");
  addRoute("r2.md", "漕运", "水路");
  addRoute("r3.md", "南渡", "迁徙");
  const base = new PlaceIndex(app);
  await base.rebuild();
  const c0 = colorsOf(base);
  ok(c0.get("北伐") === undefined && c0.get("漕运") === undefined && c0.get("南渡") === undefined, "未写颜色 → 不预填（渲染端取）");
  ok(routeColorOf("行军") === "#8c6d4f", "行军族 = 暖褐");
  ok(routeColorOf("水路") === "#5b7d8c", "交通族 = 青");
  ok(routeColorOf("迁徙") === "#7d6b8c", "人文族 = 紫");
  ok(routeColorOf("行军") !== routeColorOf("水路") && routeColorOf("水路") !== routeColorOf("迁徙"), "族与族不同色");

  // 显式色：写了就保留
  addRoute("rx.md", "御道", "行军", { 颜色: "#123456" });
  const withExplicit = new PlaceIndex(app);
  await withExplicit.rebuild();
  ok(colorsOf(withExplicit).get("御道") === "#123456", "显式颜色保留");

  // 同族同色：急行也是行进族（routeColorOf 层面）
  ok(routeColorOf("急行") === routeColorOf("行军"), "同族同色（急行与行军都是行进族）");

  // 稳定性：在中间插一条路线，原有路线颜色不许变（旧的下标法这里全乱）
  files.splice(1, 0, { path: "r0.md", basename: "奇袭", stat: { mtime: 300, size: 2048 } });
  caches.set("r0.md", { frontmatter: { 类型: "路线", 路线: "奇袭", 途经: ["城A", "城B"], 风格: "进攻" }, links: [], tags: [] });
  const after = new PlaceIndex(app);
  await after.rebuild();
  const c2 = colorsOf(after);
  ok(c2.get("北伐") === c0.get("北伐") && c2.get("御道") === "#123456",
    "插入新路线后，原有路线颜色语义不变");

  // frontmatter 显式颜色优先；未知风格按行进兜底
  ok(routeColorOf("不存在之风") === "#8c6d4f", "未知风格按行进族兜底");
}

// 模糊年代（2026-11-01）：「约 / 前后 / c.」以前被 parseYearToken 默默扔掉，现在收回来
{
  const a = parseYearRange("约184..280");
  ok(a.start === 184 && a.end === 280 && a.fuzzyStart === true && !a.fuzzyEnd, "约只落在起点");
  const b = parseYearRange("184..约280");
  ok(b.fuzzyEnd === true && !b.fuzzyStart, "约只落在终点");
  const c = parseYearRange("221 前后");
  ok(c.start === 221 && c.fuzzyStart === true && c.fuzzyEnd === true, "单值「前后」两端都算约");
  const d = parseYearRange("c. 208..210");
  ok(d.fuzzyStart === true, "西文 c. 前缀也认");
  const e = parseYearRange("约前221..前206");
  ok(e.start === -221 && e.fuzzyStart === true, "公元前带「约」不串味");
  const f = parseYearRange("184..280");
  ok(!f.fuzzyStart && !f.fuzzyEnd, "不带标记不该被判成约");
  const g = parseYearRange("1937-08");
  ok(g.start != null && !g.fuzzyStart, "月份写法不被 fuzzy 逻辑误伤");
  ok(formatSpan({ start: 184, end: 280, fuzzyStart: true }) === "约184–280", "显示只标在不确定那一端");
  ok(formatSpan({ start: 208, end: 208, fuzzyStart: true, fuzzyEnd: true }) === "约208", "单值不写成「约208–约208」");
  ok(formatSpan(184, 280) === "184–280", "旧的两参调用行为不变");
}

console.log(`  动画系统：${pass} 项通过，${fail} 项失败`);
if (fail > 0) process.exit(1);
