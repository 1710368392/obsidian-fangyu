// 第 107 组：按年代写死的名字表（名称沿革 / 出处沿革共用解析器）。
// 核心：插件不猜名字；不写字段、没命中、年份未定都钉死默认名。
import { readFileSync } from "node:fs";
import {
  allDatedTexts,
  datedTableOf,
  formatDatedSpan,
  parseDatedText,
  textAtYear,
} from "../src/index/datedText";
import { PlaceIndex } from "../src/index/placeIndex";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}`);
  }
}

{
  const empty = parseDatedText("");
  ok(empty.rules.length === 0 && empty.issues.length === 0, "空字段解析成空表");
  ok(textAtYear(empty, 1400, "长安") === "长安", "没写规则时任何年份都钉死默认名");
  ok(textAtYear(undefined, null, "长安") === "长安", "没有表且年份未定也钉死默认名");
  ok(datedTableOf("") === undefined, "空表不挂到地点对象上");
}

{
  const t = parseDatedText("长安@-202..8；常安@9..23；西安@1369..");
  ok(t.rules.length === 3 && t.issues.length === 0, "三条规则全部解析成功");
  ok(textAtYear(t, -202, "默认") === "长安", "起点当年命中第一条");
  ok(textAtYear(t, 8, "默认") === "长安", "止点当年仍命中（闭区间）");
  ok(textAtYear(t, 9, "默认") === "常安", "下一年切到下一条规则");
  ok(textAtYear(t, 22.9, "默认") === "常安", "止点前的小数年仍命中");
  ok(textAtYear(t, 1400, "默认") === "西安", "开放止点一直命中");
  ok(textAtYear(t, 500, "默认") === "默认", "年份空档回退默认名，不自动补名字");
  ok(textAtYear(t, null, "默认") === "默认", "年份未定时钉死默认名，不挑第一条");
  ok(formatDatedSpan(t.rules[0]) === "-202..8", "负数年份按短写法回显");
  ok(
    JSON.stringify(allDatedTexts(t, "长安")) === JSON.stringify(["长安", "常安", "西安"]),
    "搜索文本收到全部写过的名字且去重"
  );
}

{
  const t = parseDatedText(["长安@-202..8", "常安@9..23"]);
  ok(t.rules.length === 2 && t.issues.length === 0, "YAML 列表写法与单行写法等价");
  ok(t.raw === "长安@-202..8；常安@9..23", "列表写法规范化回单行原文");
}

{
  const t = parseDatedText("随便写点什么；长安@904..-202；西安@1369..；大兴@581..");
  ok(t.rules.length === 1, "坏行被跳过，好行保留");
  ok(t.issues.some((i) => i.reason.includes("名字@起..止")), "缺 @ 的行有诊断");
  ok(t.issues.some((i) => i.reason === "起止颠倒"), "倒序区间有诊断");
  ok(t.issues.some((i) => i.reason.includes("只能写最后一条")), "开放区间不在最后有诊断");
  ok(textAtYear(t, 202, "默认") === "默认", "坏行不会渲染出怪名字");
}

{
  const t = parseDatedText("长安@-202..904；常安@9..23");
  ok(t.rules.length === 2 && t.issues.length === 1, "重叠的两条都保留，只报一条诊断");
  ok(t.issues[0].reason.includes("重叠"), "诊断说明重叠");
  ok(textAtYear(t, 10, "默认") === "长安", "重叠按用户书写顺序取先写的那条");
}

{
  const t = parseDatedText("长安@前202..前9");
  ok(t.rules.length === 1 && t.rules[0].start === -202, "沿用年份模块的「前」写法");
  const c = parseDatedText("なし@约184..280");
  ok(c.rules.length === 1 && c.rules[0].start === 184, "沿用年份模块的「约」写法");
}

{
  const files: any[] = [
    { path: "地图/00.md", basename: "00", stat: { mtime: 1, ctime: 1, size: 1024 } },
    { path: "地图/长安.md", basename: "长安", stat: { mtime: 1, ctime: 1, size: 1024 } },
    { path: "地图/多地.md", basename: "多地", stat: { mtime: 1, ctime: 1, size: 1024 } },
  ];
  const caches = new Map<string, any>([
    ["地图/00.md", { frontmatter: { 类型: "场景", 范围: "地图" }, tags: [] }],
    [
      "地图/长安.md",
      {
        frontmatter: {
          类型: "地点",
          坐标: "34.27, 108.95",
          名称: "长安",
          名称沿革: "长安@-202..8；常安@9..23；西安@1369..",
          出处: "汉书",
          出处沿革: "汉书@-202..8；元和志@9..23",
        },
        tags: [],
      },
    ],
    [
      "地图/多地.md",
      {
        frontmatter: {
          类型: "地点",
          名称沿革: "整篇@9..10",
          地点: [
            { 名称: "甲", 坐标: "1, 1", 名称沿革: "甲@1..5" },
            { 名称: "乙", 坐标: "2, 2" },
          ],
        },
        tags: [],
      },
    ],
  ]);
  const app: any = {
    vault: {
      getMarkdownFiles: () => files,
      adapter: { read: async () => "format: fangyu-atlas/1\nschema: 1\natlases: []" },
    },
    metadataCache: {
      getFileCache: (f: any) => caches.get(f.path) ?? null,
      getFirstLinkpathDest: () => null,
    },
  };
  const idx = new PlaceIndex(app);
  await idx.rebuild({ activeScene: "地图/00.md" });
  const changan = idx.places.find((p) => p.title === "长安");
  ok(!!changan?.nameChronicle, "索引把名称沿革挂到地点上");
  ok(changan?.nameChronicle?.rules.length === 3, "文件级规则全部进索引");
  ok(changan?.sourceChronicle?.rules.length === 2, "出处沿革独立成表");
  ok(textAtYear(changan?.nameChronicle, 1400, changan!.label) === "西安", "按年取名走的是索引里的表");
  ok(textAtYear(changan?.nameChronicle, 500, changan!.label) === "长安", "空档年份仍钉死默认名");
  const jia = idx.places.find((p) => p.label === "甲");
  const yi = idx.places.find((p) => p.label === "乙");
  ok(jia?.nameChronicle?.rules[0]?.text === "甲", "列表项自己的规则覆盖文件级");
  ok(yi?.nameChronicle?.rules[0]?.text === "整篇", "列表项没写规则时继承文件级");
}

{
  const mapView = readFileSync("src/map/mapView.ts", "utf8");
  const quickJump = readFileSync("src/ui/quickJump.ts", "utf8");
  const props = readFileSync("src/ui/propsPanel.ts", "utf8");
  const styles = readFileSync("styles.css", "utf8");
  ok(mapView.includes("nameInTimeline(p, this.year"), "地图标签按当前年份取用户写的名字");
  ok(quickJump.includes("allDatedTexts(item.place.nameChronicle"), "快速跳转把旧名纳入搜索");
  ok(props.includes("fy-almanac-rule") && props.includes("formatDatedSpan"), "沿革卡展示规则表");
  ok(styles.includes(".fy-almanac-rule.is-current"), "命中行有高亮样式");
}

console.log(`第 107 组：年代名字表（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
