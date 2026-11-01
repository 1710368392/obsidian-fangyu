// 生成插件内置的三国素材包（data/presets/三国.fangyu）。
//
// 数据源：tools/sanguo-legacy.json（从 tools/make_sanguo.py 抽出的 12 都邑 + 25 战事，
// 坐标与正文沿用旧稿，避免重新拍脑袋）。这里只把它们改写成当前数据模型：
// 标点 = 普通 `类型: 地点`，路线 = 一本路线册，演出 = `类型: 故事`。
//
// 所有 note 字段都落在 UI 能写出的形状里：地点用新建地点弹窗的字段，
// 路线用路线工作室写出的 `停靠` / `交战`，故事用演出台的 `文字` / `运镜` / `轨道` / `时基` / `调度`。
// 唯一额外的 `__PACK__` 是导包时替换成目标目录的占位符（谱面里必须写完整笔记路径）。
import fs from "node:fs";
import path from "node:path";
import { dump } from "js-yaml";
const ROOT = path.resolve("data/presets/三国.fangyu");
const PACK = "__PACK__";

const dirOf = new Map();
const placeIcon = { 都邑: "building-2", 战役: "swords", 关隘: "mountain-snow" };
const written = [];

function clean() {
  fs.rmSync(ROOT, { recursive: true, force: true });
  fs.mkdirSync(ROOT, { recursive: true });
}

function note(rel, fm, body) {
  const p = path.join(ROOT, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const head = dump(fm, { lineWidth: -1, noRefs: true, quotingType: '"' });
  fs.writeFileSync(p, `---\n${head}---\n\n${body.trim()}\n`, "utf8");
  written.push(rel);
}

function placeMeta(p) {
  dirOf.set(p.title, p.dir);
  return p;
}

function placeNote(p) {
  const fm = {
    类型: "地点",
    坐标: `${p.lat}, ${p.lng}`,
    分组: p.dir,
    层级: p.hierarchy,
    存在: p.exists,
    图标: p.icon,
    权重: p.weight,
  };
  if (p.preview) {
    fm.预览 = "悬停";
    fm.预览层级 = "省";
  }
  fm.标签 = ["三国"];
  const meta = [
    p.summary,
    p.faction ? `势力：${p.faction}` : "",
    `出处：${p.source}`,
    p.remark ? `备注：${p.remark}` : "",
  ].filter(Boolean);
  const body = `# ${p.title}

${p.body}

> ${meta.join("\n>\n> ")}`;
  note(`${p.dir}/${p.title}.md`, fm, body);
}

const legacy = JSON.parse(fs.readFileSync("tools/sanguo-legacy.json", "utf8"));

const capitals = legacy.CAPITALS.map((r) => {
  const [, title, , lat, lng, dir, hierarchy, , faction, summary, source, remark, weight, body] = r;
  const exists = {
    洛阳: "184..280",
    长安: "184..280",
    邺城: "184..280",
    许都: "196..280",
    襄阳: "184..280",
    江陵: "184..280",
    建业: "211..280",
    成都: "184..280",
    汉中: "184..280",
    寿春: "184..280",
    下邳: "184..280",
    合肥: "184..280",
  }[title];
  return placeMeta({
    title, lat, lng, dir, hierarchy, exists,
    icon: placeIcon[dir], weight, preview: true,
    faction, summary, source, remark, body,
  });
});

const battles = legacy.BATTLES.map((r) => {
  const [, title, , lat, lng, dir, hierarchy, exists, faction, summary, source, remark, weight, body] = r;
  const span = title === "麦城之败" ? "219..219" : exists;
  return placeMeta({
    title, lat, lng, dir, hierarchy, exists: span,
    icon: placeIcon[dir], weight, preview: false,
    faction, summary, source, remark, body,
  });
});

battles.push(placeMeta({
  title: "乌巢", lat: 35.05, lng: 114.35, dir: "战役",
  hierarchy: "中国/河南/新乡", exists: "200..200", icon: "swords", weight: 2,
  preview: false, faction: "袁绍",
  summary: "袁军屯粮处，被曹操奇袭焚毁，官渡胜负由此而定",
  source: "三国志·魏书·武帝纪、袁绍传",
  remark: "乌巢在今河南封丘、延津一带，具体位置有异说；此处取封丘附近。",
  body: "建安五年（200）十月，袁绍遣淳于琼等将兵万余护运粮草，屯于乌巢。许攸叛投曹操，告以乌巢虚实，劝其轻兵袭之。曹操留曹洪、荀攸守营，自将步骑五千，用袁军旗号，夜从小道疾进。至乌巢，围屯纵火，营中大乱。袁绍闻讯不救乌巢而攻曹营，张郃、高览遂降。乌巢一炬，袁军胆破，官渡之局遂定。",
}));

const passes = [
  {
    title: "虎牢关", lat: 34.845, lng: 113.23, hierarchy: "中国/河南/郑州",
    summary: "洛阳东门户，关东联军与董卓相拒于此", source: "后汉书·董卓传、三国志·魏书·武帝纪",
    remark: "古虎牢关在今荥阳市汜水镇；《三国演义》「三英战吕布」即以此为舞台。",
    body: "虎牢关扼成皋之险，北临黄河，南连嵩山，是洛阳东出的第一道门户。初平元年（190）关东州郡起兵讨董，董卓遣兵拒守虎牢，联军屯于酸枣、河内一带，终不能西进。此后虎牢仍是洛阳与中原之间的锁钥。",
  },
  {
    title: "潼关", lat: 34.54, lng: 110.25, hierarchy: "中国/陕西/渭南",
    summary: "关中门户，211 年曹操破马超于此", source: "三国志·魏书·武帝纪、马超传",
    remark: "古潼关在今潼关县北，黄河与渭水交汇处。",
    body: "潼关西接关中，东临崤函，是长安与洛阳之间的咽喉。建安十六年（211）马超、韩遂等据关中反，曹操自潼关北渡黄河，设疑兵诱敌，终破关中联军。此后潼关长期为曹魏西线重防。",
  },
  {
    title: "函谷关", lat: 34.63, lng: 110.92, hierarchy: "中国/河南/三门峡",
    summary: "崤函古道上的秦汉故关，洛阳西面的第二重门", source: "史记·秦始皇本纪、后汉书·郡国志",
    remark: "秦函谷关在今灵宝市北，汉函谷关在新安县东；此处取秦关故址。",
    body: "函谷关因深险如函得名，战国时秦据此以拒山东诸侯。东汉建都洛阳后，函谷关仍是西去长安的必经之地。关城依崤山、黄河之险，与潼关一东一西，共同锁住关中与中原之间的通道。",
  },
  {
    title: "剑门关", lat: 32.21, lng: 105.57, hierarchy: "中国/四川/广元",
    summary: "蜀北天险，剑阁道上的最后一道关门", source: "三国志·蜀书·姜维传、华阳国志",
    remark: "剑门关在今剑阁县北剑门山，古剑阁道即由此入蜀。",
    body: "剑门关两崖相峙，峰壁如剑，古称「剑门天下险」。刘备入蜀后在此设关，姜维北伐亦以剑阁为退守根本。263 年钟会大军攻剑阁，姜维列营守险，钟会不能克；邓艾遂另出阴平，绕过这道天险。",
  },
  {
    title: "阳平关", lat: 33.15, lng: 106.30, hierarchy: "中国/陕西/汉中",
    summary: "汉中西门户，曹操、刘备争汉中的要冲", source: "三国志·魏书·武帝纪、蜀书·先主传",
    remark: "古阳平关在今勉县西，与定军山隔汉水相望。",
    body: "阳平关扼汉中入关中的西道，历来为汉中西面门户。建安二十年（215）曹操征张鲁，张鲁弟张卫守阳平关，曹操攻之不能拔，后因夜有野麋突营，军中惊扰，遂乘势破关。219 年刘备取汉中，也以阳平关为进兵基地。",
  },
  {
    title: "葭萌关", lat: 32.40, lng: 105.85, hierarchy: "中国/四川/广元",
    summary: "刘备入蜀的落脚点，蜀北另一座门户", source: "三国志·蜀书·先主传、刘璋传",
    remark: "葭萌故城在今广元市昭化区，嘉陵江与白龙江交汇处。",
    body: "建安十六年（211）刘璋迎刘备入蜀，使屯葭萌以御张鲁。刘备在此广树恩德、收揽人心，次年即回师南下，攻取涪城、雒城。葭萌关因此成为刘备取蜀的起点，也是蜀汉北防的重要支点。",
  },
  {
    title: "陈仓", lat: 34.36, lng: 107.15, hierarchy: "中国/陕西/宝鸡",
    summary: "关中入汉中的古道要冲，228 年诸葛亮围城不克", source: "三国志·蜀书·诸葛亮传、魏书·郝昭传",
    remark: "陈仓故城在今宝鸡市东，是褒斜道、陈仓道的交会处。",
    body: "陈仓道自关中经陈仓南下，是越过秦岭入汉中的古道之一。建兴六年（228）冬，诸葛亮闻魏军东下，出兵散关，围陈仓。魏将郝昭以千人守城，亮攻之二十余日不能克，粮尽而还。此役之后，陈仓成为曹魏西线的重要据点。",
  },
  {
    title: "祁山", lat: 34.05, lng: 105.25, hierarchy: "中国/甘肃/陇南",
    summary: "诸葛亮北伐的西路出军地，六出祁山之名由此而来", source: "三国志·蜀书·诸葛亮传、魏书·张郃传",
    remark: "祁山在今礼县东，西汉水北岸；「六出祁山」是后世概括，实际出祁山次数有限。",
    body: "祁山位于陇右，西接羌胡，东临关中，是蜀军自汉中北上的一条重要通道。建兴六年（228）诸葛亮出祁山，南安、天水、安定三郡响应，关中震动。此后蜀汉多次由此方向北伐，祁山遂成为三国故事中最著名的地名之一。",
  },
  {
    title: "斜谷", lat: 34.05, lng: 107.55, hierarchy: "中国/陕西/宝鸡",
    summary: "褒斜道北口，234 年诸葛亮由斜谷出五丈原", source: "三国志·蜀书·诸葛亮传、魏书·武帝纪",
    remark: "斜谷在今眉县西南，褒斜道连接汉中与关中。",
    body: "斜谷是褒斜道的北端出口，谷道沿斜水而行，南接褒中，北出眉县。建兴十二年（234）诸葛亮悉众由斜谷出，据武功五丈原，与司马懿隔渭水相持。此前曹操也曾由斜谷临汉中，可见这条谷道在魏蜀之间的分量。",
  },
  {
    title: "濡须口", lat: 31.60, lng: 118.00, hierarchy: "中国/安徽/芜湖",
    summary: "曹操与孙权反复争夺的长江渡口，濡须坞即在此", source: "三国志·吴书·吴主传、魏书·武帝纪",
    remark: "濡须口在今无为市东南，连通巢湖与长江。",
    body: "濡须水自巢湖入江，是江淮之间的重要水道。孙权在此夹水立坞，以拒曹操。建安十八年（213）曹操攻濡须，相持月余，见吴军舟船器仗军伍整肃，叹「生子当如孙仲谋」，遂引军还。此后魏吴多次在此交锋，濡须口始终是江东的门户。",
  },
].map((p) => placeMeta({
  ...p, dir: "关隘", exists: "184..280", icon: "mountain-snow", weight: 2,
  preview: true, faction: "", body: p.body,
}));

const allPlaces = [...capitals, ...battles, ...passes];
for (const p of allPlaces) dirOf.set(p.title, p.dir);

for (const p of allPlaces) placeNote(p);

// ---------- 路线册 ----------
const routeDefs = [
  {
    id: "huangjin", name: "黄巾之乱", brush: "sprint", style: "行军", span: "184..185",
    stops: ["[[洛阳]] | 184", "宛城 | 33.0057, 112.5343 | 184", "[[黄巾起义]] | 184"],
    fights: ["皇甫嵩 | 洛阳 > 宛城@33.0057,112.5343 > 黄巾起义 | 184..184 | 胜 ; 黄巾 | 黄巾起义 | 184..184 | 败"],
    body: "官军自洛阳分道出击，皇甫嵩北上广宗，朱儁南下南阳。黄巾主力当年即被压平。",
  },
  {
    id: "dongzhuo", name: "董卓入关", brush: "march", style: "行军", span: "190..192",
    stops: ["[[洛阳]] | 190", "[[潼关]] | 190", "[[长安]] | 190"],
    fights: ["董卓 | 洛阳 > 潼关 > 长安 | 190..190 | 胜 ; 关东联军 | 洛阳 | 190..190 | 败"],
    body: "董卓挟献帝西迁，经潼关入关中。关东联军屯于洛阳以东，终未能西追。",
  },
  {
    id: "guandu", name: "曹操定北方", brush: "march", style: "行军", span: "199..207",
    stops: ["[[许都]] | 199", "[[官渡之战]] | 200", "[[乌巢]] | 200", "[[邺城]] | 204", "[[白狼山之战]] | 207"],
    fights: ["曹操 | 许都 > 官渡 > 乌巢 | 199..200 | 胜 ; 袁绍 | 邺城 > 官渡 | 199..200 | 败 | 骑"],
    body: "官渡一把火烧掉袁绍的粮，曹操乘胜收河北；七年后出白狼山，北方尽归曹氏。",
  },
  {
    id: "chibi", name: "赤壁南征", brush: "canal", style: "水路", span: "207..210",
    stops: ["[[许都]] | 208", "[[襄阳]] | 208", "[[长坂坡之战]] | 208", "[[江陵]] | 208", "[[赤壁之战]] | 208"],
    fights: ["曹操 | 许都 > 襄阳 > 江陵 > 赤壁 | 207.5..208.5 | 败 | 骑 ; 孙刘 | 柴桑@29.71,116.0 > 赤壁 | 208..208.5 | 胜 | 水"],
    body: "曹操自许都南下，过襄阳、追长坂、取江陵，顺江东下，却在赤壁被一把火烧回北方。",
  },
  {
    id: "guanyu", name: "关羽北伐", brush: "encircle", style: "进攻", span: "219..219",
    stops: ["[[江陵]] | 219", "[[水淹七军]] | 219", "[[麦城之败]] | 219"],
    fights: ["关羽 | 江陵 > 水淹七军 > 麦城 | 219..219.5 | 败 ; 魏军 | 水淹七军 | 219..219.5 | 胜"],
    body: "关羽自江陵北伐，水淹七军、威震华夏；吕蒙白衣渡江，后方一失，麦城成了终点。",
  },
  {
    id: "yiling", name: "夷陵之战", brush: "fire", style: "进攻", span: "221..222",
    stops: ["[[成都]] | 221", "白帝城 | 31.0435, 109.5705 | 221", "[[夷陵之战]] | 221", "[[江陵]] | 222"],
    fights: ["刘备 | 成都 > 白帝城@31.0435,109.5705 > 夷陵 | 221..222 | 败 ; 陆逊 | 江陵 > 夷陵 | 221.2..222 | 胜"],
    body: "刘备自成都东下为关羽复仇，陆逊以逸待劳，一把火烧了连营七百里。",
  },
  {
    id: "nanzheng", name: "南征四郡", brush: "migrate", style: "行军", span: "225..225",
    stops: ["[[成都]] | 225", "越嶲 | 27.9000, 102.2600 | 225", "[[南征四郡]] | 225"],
    fights: ["诸葛亮 | 成都 > 越嶲@27.9,102.26 > 南征四郡 | 225..225 | 胜 ; 孟获 | 南征四郡 | 225..225 | 败"],
    body: "诸葛亮五月渡泸，深入不毛，南中既定，蜀汉后方才安稳。",
  },
  {
    id: "beifa", name: "诸葛北伐", brush: "sprint", style: "行军", span: "228..234",
    stops: ["[[汉中]] | 228", "[[祁山]] | 228", "[[街亭之战]] | 228", "[[陈仓]] | 228", "[[五丈原]] | 234"],
    fights: ["诸葛亮 | 汉中 > 祁山 > 街亭之战 | 228..228 | 败 ; 魏军 | 街亭之战 | 228..228 | 胜"],
    body: "出祁山、守街亭、围陈仓，最后停在五丈原。这条线是蜀汉北伐的全部希望。",
  },
  {
    id: "mieshu", name: "灭蜀", brush: "ambush", style: "进攻", span: "263..263",
    stops: ["[[洛阳]] | 263", "阴平 | 32.9443, 104.6778 | 263", "[[剑阁之战]] | 263", "[[成都]] | 263"],
    fights: ["邓艾 | 洛阳 > 阴平@32.9443,104.6778 > 成都 | 263..263 | 胜 ; 蜀汉 | 成都 | 263..263 | 败"],
    body: "钟会走剑阁，邓艾走阴平。天险被绕过，成都开门。",
  },
  {
    id: "miewu", name: "灭吴", brush: "canal", style: "水路", span: "279..280",
    stops: ["[[襄阳]] | 279", "[[江陵]] | 279", "[[建业]] | 280"],
    fights: ["王濬 | 襄阳 > 江陵 > 建业 | 279..280 | 胜 | 水 ; 吴 | 建业 | 279..280 | 败"],
    body: "王濬楼船自益州顺流而下，过江陵、抵建业，金陵王气至此而终。",
  },
];

const routeBook = {
  类型: "路线册",
  名称: "三国路线册",
  标签: ["三国"],
  路线: routeDefs.map((r) => ({
    id: r.id,
    名称: r.name,
    笔刷: r.brush,
    风格: r.style,
    挂靠: "路线",
    存在: r.span,
    停靠: r.stops,
    交战: r.fights,
  })),
};
const routeBookBody = `# 三国路线册

一个场景一篇路线册；这里收了 ${routeDefs.length} 条线，覆盖黄巾到灭吴。
路线工作室里可以逐站改坐标、反向、拆分、换笔刷；每条的「交战」在播放到年份时会演出部队推进与会战。

${routeDefs.map((r) => `- **${r.name}**：${r.body}`).join("\n")}
`;
note("路线/三国路线册.md", routeBook, routeBookBody);

// ---------- 演出 ----------
const P = (title) => {
  const dir = dirOf.get(title);
  if (!dir) throw new Error("no place: " + title);
  return `p:${PACK}/${dir}/${title}.md#0`;
};
const R = (id) => `r:${PACK}/路线/三国路线册.md#${id}`;
const T = (id) => `t:${id}`;
const C = (id) => `c:${id}`;

function txt(id, content, from, to, o = {}) {
  const fm = {
    id,
    内容: content,
    起: from,
    止: to,
    锚点: o.map ? `${o.map[0]}, ${o.map[1]}` : o.anchor ?? "0.5, 0.84",
    字号: o.size ?? 1.15,
    颜色: o.color ?? "#2b2b2b",
    对齐: o.align ?? "center",
    入场: o.enter ?? "fade",
    色调: o.tone ?? "#e9c88f",
  };
  if (o.map) fm.位置 = "地图";
  return fm;
}

function cam(id, name, from, to, start, end, ease = "inOut") {
  return {
    id,
    名称: name,
    起: from,
    止: to,
    起景: `${start[0]}, ${start[1]}, ${start[2]}`,
    止景: `${end[0]}, ${end[1]}, ${end[2]}`,
    缓动: ease,
  };
}

const stories = [];

stories.push({
  file: "00-三国·总览.md",
  name: "三国 · 总览",
  span: "184..280",
  timebase: "1秒=4年",
  texts: [
    txt("t0", "三国 · 184—280", 184, 188, { anchor: "0.5, 0.16", size: 2.0, color: "#2b2b2b", enter: "grow", tone: "#e9c88f" }),
    txt("t1", "群雄逐鹿", 188, 200, { size: 1.55, color: "#2b2b2b", enter: "fade", tone: "#e9c88f" }),
    txt("t2", "官渡定北方", 200, 208, { size: 1.3, color: "#3a342b", enter: "fade", tone: "#d9c3a0" }),
    txt("t3", "赤壁分天下", 208, 220, { size: 1.35, color: "#1f3b4d", enter: "fade", tone: "#a9bcd2" }),
    txt("t4", "三国鼎立", 220, 234, { size: 1.3, color: "#2b2b2b", enter: "fade", tone: "#b9c7b4" }),
    txt("t5", "秋风五丈原", 234, 249, { size: 1.25, color: "#3a3d4a", enter: "fade", tone: "#8e93a8" }),
    txt("t6", "魏晋代汉", 249, 263, { size: 1.25, color: "#3a3d4a", enter: "fade", tone: "#9aa3b2" }),
    txt("t7", "三国归晋", 263, 280, { size: 1.5, color: "#1f2a33", enter: "fade", tone: "#7f93ad" }),
  ],
  cameras: [
    cam("c1", "华北起幅", 184, 208, [38.0, 113.0, 4.0], [33.0, 113.5, 5.2], "outCubic"),
    cam("c2", "赤壁推近", 208, 220, [31.0, 112.0, 5.0], [29.73, 113.93, 6.4], "outCubic"),
    cam("c3", "西望成都", 220, 240, [31.0, 110.0, 5.2], [31.0, 105.5, 5.6], "inOut"),
    cam("c4", "回到中原", 240, 263, [34.5, 108.0, 5.0], [34.5, 112.0, 5.2], "inOut"),
    cam("c5", "顺江而下", 263, 280, [33.0, 112.0, 5.0], [32.0, 118.5, 5.4], "outCubic"),
  ],
  lanes: [
    [T("t0"), T("t1"), T("t2"), T("t3"), T("t4"), T("t5"), T("t6"), T("t7")],
    [C("c1"), C("c2"), C("c3"), C("c4"), C("c5")],
    [P("洛阳")], [P("许都")], [P("邺城")], [P("襄阳")], [P("江陵")], [P("汉中")], [P("成都")], [P("建业")],
    [R("huangjin")], [R("dongzhuo")], [R("guandu")], [R("chibi")], [R("beifa")], [R("miewu")],
  ],
  schedule: { 聚焦: "中国", 取景: "34.0, 110.0, 4.2", 层: ["都邑", "战役", "关隘", "路线"] },
  plate: [184, 208, 234, 280],
  plateNo: 1,
  caption: "三国疆域及主要都邑、战事、关隘分布",
  body: `# 三国 · 总览

184 年黄巾起事，280 年王濬下建业，九十六年走一遍。
文字按幕换，镜头从华北起幅，赤壁推近，北伐时西移，最后顺江收束到建业。
按空格播放，或拖动年份滑杆。谱面里每条素材都可以拖、可以拉长、可以换轨。`,
});

stories.push({
  file: "01-官渡之战.md",
  name: "官渡之战",
  span: "199..202",
  timebase: "1秒=0.25年",
  texts: [
    txt("t1", "199 · 袁绍并四州，南下", 199, 200, { size: 1.2, color: "#3a342b", enter: "slide", tone: "#d9c3a0" }),
    txt("t2", "200 · 曹操扼官渡，粮尽", 200, 200.5, { size: 1.2, color: "#3a342b", enter: "fade", tone: "#d9c3a0" }),
    txt("t3", "200 · 乌巢火起", 200.5, 201, { size: 1.3, color: "#8a2f22", enter: "grow", tone: "#d9a07a" }),
    txt("t4", "200 · 袁军崩溃，北方易主", 201, 202, { size: 1.2, color: "#3a342b", enter: "fade", tone: "#c9b28e" }),
    txt("m1", "乌巢", 200.4, 201.8, { map: [35.05, 114.35], size: 0.82, color: "#8a2f22", enter: "fade", tone: "#d9a07a" }),
  ],
  cameras: [
    cam("c1", "从河北到官渡", 199, 200, [38.0, 115.0, 4.6], [35.0, 114.3, 6.6], "outCubic"),
    cam("c2", "转向乌巢", 200, 202, [35.0, 114.3, 6.6], [36.3, 114.4, 5.6], "inOut"),
  ],
  lanes: [
    [T("t1"), T("t2"), T("t3"), T("t4")],
    [T("m1")],
    [C("c1"), C("c2")],
    [P("许都")], [P("官渡之战")], [P("乌巢")], [P("邺城")], [R("guandu")],
  ],
  schedule: { 聚焦: "中国", 取景: "35.0, 114.2, 5.8", 层: ["战役", "都邑", "路线"] },
  plate: [200],
  plateNo: 2,
  caption: "官渡之战：曹操奇袭乌巢，袁绍十万众一朝崩溃",
  body: `# 官渡之战

三年，十二秒。袁绍从河北压下来，曹操在官渡顶住；乌巢一烧，胜负就定了。
地图锚点的「乌巢」会跟着镜头走，适合对照屯粮位置。`,
});

stories.push({
  file: "02-赤壁之战.md",
  name: "赤壁之战",
  span: "207..210",
  timebase: "1秒=0.25年",
  texts: [
    txt("t1", "207 · 曹操北征乌桓，还师", 207, 207.5, { size: 1.15, color: "#3a342b", enter: "fade", tone: "#d9c3a0" }),
    txt("t2", "208 · 刘表卒，曹军南下", 207.5, 208, { size: 1.15, color: "#3a342b", enter: "slide", tone: "#a9bcd2" }),
    txt("t3", "208 · 孙刘联盟，逆江拒曹", 208, 208.4, { size: 1.2, color: "#1f3b4d", enter: "fade", tone: "#a9bcd2" }),
    txt("t4", "208 · 黄盖诈降，火攻赤壁", 208.4, 208.8, { size: 1.35, color: "#b03a2e", enter: "grow", tone: "#d98a6a" }),
    txt("t5", "209 · 曹操北还，三分初成", 208.8, 210, { size: 1.2, color: "#1f3b4d", enter: "fade", tone: "#a9bcd2" }),
    txt("m1", "赤壁", 208.3, 209.0, { map: [29.7265, 113.9309], size: 0.82, color: "#1f6f8b", enter: "fade", tone: "#d98a6a" }),
  ],
  cameras: [
    cam("c1", "从塞外到荆州", 207, 208, [40.8, 119.9, 4.0], [34.0, 113.0, 5.2], "outCubic"),
    cam("c2", "顺江而下", 208, 208.5, [34.0, 113.0, 5.2], [30.0, 112.5, 6.4], "inOut"),
    cam("c3", "对准赤壁", 208.5, 210, [30.0, 112.5, 6.4], [29.73, 113.93, 7.4], "outCubic"),
  ],
  lanes: [
    [T("t1"), T("t2"), T("t3"), T("t4"), T("t5")],
    [T("m1")],
    [C("c1"), C("c2"), C("c3")],
    [P("襄阳")], [P("长坂坡之战")], [P("江陵")], [P("赤壁之战")], [R("chibi")],
  ],
  schedule: { 聚焦: "中国", 取景: "30.0, 112.8, 5.6", 层: ["战役", "都邑", "路线"] },
  plate: [208],
  plateNo: 3,
  caption: "赤壁之战：孙刘联军火攻曹军，三分之势初成",
  body: `# 赤壁之战

从白狼山回师的曹操，转头南下荆州。长坂坡追刘备，江陵取军实，然后顺江东下。
赤壁的火光一起，曹操北还，孙刘各据一方。`,
});

stories.push({
  file: "03-诸葛北伐.md",
  name: "诸葛北伐",
  span: "227..234",
  timebase: "1秒=0.5年",
  texts: [
    txt("t1", "227 · 出师表", 227, 228, { size: 1.25, color: "#2b2b2b", enter: "fade", tone: "#b9c7b4" }),
    txt("t2", "228 · 一出祁山，街亭失守", 228, 228.5, { size: 1.2, color: "#3a3d4a", enter: "slide", tone: "#a9bcd2" }),
    txt("t3", "228 · 冬，围陈仓不克", 228.5, 231, { size: 1.15, color: "#3a3d4a", enter: "fade", tone: "#9aa3b2" }),
    txt("t4", "231 · 四出祁山，粮尽退军", 231, 233, { size: 1.15, color: "#3a3d4a", enter: "fade", tone: "#8e93a8" }),
    txt("t5", "234 · 五丈原，星落", 233, 234, { size: 1.35, color: "#2b2b2b", enter: "grow", tone: "#8e93a8" }),
    txt("m1", "五丈原", 233.4, 234, { map: [34.30, 107.61], size: 0.82, color: "#3a3d4a", enter: "fade", tone: "#8e93a8" }),
  ],
  cameras: [
    cam("c1", "汉中出祁山", 227, 228, [33.08, 107.03, 5.6], [34.05, 105.25, 6.8], "outCubic"),
    cam("c2", "街亭与陈仓", 228, 231, [35.0, 105.98, 6.8], [34.36, 107.15, 6.4], "inOut"),
    cam("c3", "五丈原", 231, 234, [34.36, 107.15, 6.4], [34.30, 107.61, 7.2], "inOut"),
  ],
  lanes: [
    [T("t1"), T("t2"), T("t3"), T("t4"), T("t5")],
    [T("m1")],
    [C("c1"), C("c2"), C("c3")],
    [P("汉中")], [P("祁山")], [P("街亭之战")], [P("陈仓")], [P("五丈原")], [R("beifa")],
  ],
  schedule: { 取景: "34.0, 106.5, 5.6", 层: ["战役", "关隘", "都邑", "路线"] },
  plate: [234],
  plateNo: 4,
  caption: "诸葛北伐：出祁山、守街亭、屯五丈原",
  body: `# 诸葛北伐

227 年上《出师表》，228 年出祁山，街亭一失，第一次北伐退兵。
此后围陈仓、出祁山，最后停在五丈原。镜头跟着汉中—祁山—街亭—陈仓—五丈原走。`,
});

stories.push({
  file: "04-三分归晋.md",
  name: "三分归晋",
  span: "262..280",
  timebase: "1秒=1.2年",
  texts: [
    txt("t1", "263 · 邓艾偷渡阴平，蜀汉亡", 262, 264, { size: 1.2, color: "#3a3d4a", enter: "slide", tone: "#9aa3b2" }),
    txt("t2", "265 · 司马炎代魏", 264, 270, { size: 1.2, color: "#3a3d4a", enter: "fade", tone: "#9aa3b2" }),
    txt("t3", "279 · 六路伐吴", 270, 279, { size: 1.2, color: "#1f3b4d", enter: "fade", tone: "#a9bcd2" }),
    txt("t4", "280 · 王濬下建业，三国归晋", 279, 280, { size: 1.4, color: "#1f2a33", enter: "grow", tone: "#7f93ad" }),
  ],
  cameras: [
    cam("c1", "洛阳到阴平", 262, 264, [34.5, 112.0, 4.8], [33.0, 105.0, 5.4], "outCubic"),
    cam("c2", "从成都回洛阳", 264, 270, [33.0, 105.0, 5.4], [34.5, 112.0, 5.0], "inOut"),
    cam("c3", "顺江到建业", 270, 280, [34.5, 112.0, 5.0], [32.0, 118.7, 5.2], "outCubic"),
  ],
  lanes: [
    [T("t1"), T("t2"), T("t3"), T("t4")],
    [C("c1"), C("c2"), C("c3")],
    [P("洛阳")], [P("邓艾偷渡阴平")], [P("剑阁之战")], [P("成都")], [P("建业")], [R("mieshu")], [R("miewu")],
  ],
  schedule: { 聚焦: "中国", 取景: "33.0, 110.0, 4.4", 层: ["战役", "都邑", "路线"] },
  plate: [280],
  plateNo: 5,
  caption: "三分归晋：邓艾入成都，王濬下建业",
  body: `# 三分归晋

263 年邓艾绕开剑阁，刘禅出降；265 年司马炎代魏；280 年王濬的楼船到建业。
从洛阳出发，西到阴平、成都，再顺江回到建业，九十六年的分裂收了尾。`,
});

for (const s of stories) {
  const fm = {
    类型: "故事",
    名称: s.name,
    存在: s.span,
    时基: s.timebase,
    文字: s.texts,
    运镜: s.cameras,
    轨道: s.lanes,
    调度: s.schedule,
    图版: s.plate,
    图版编号: s.plateNo,
    图注: s.caption,
    标签: ["三国"],
  };
  note(s.file, fm, s.body);
}

// ---------- 导览 ----------
const guideBody = `# 三国 · 素材包导览

这是一份可以直接改的三国图志：**${allPlaces.length} 个标点、${routeDefs.length} 条路线、${stories.length} 场演出**。
全部是普通的 Obsidian 笔记——没有隐藏数据库，导入后就能拖点、改站、改字、重新排轨。

## 先逛一圈

- 导入后默认进入「只浏览」：地图显示本包全部标点与路线，但不点亮故事。
- 点演出册里的任一场 → 进入演出态；再点一次当前故事 → 熄灭演出，回到只浏览。
- 点标点看正文与出处；右键空白处可以自己加一个。
- 顶部「切换图志范围」可以回全库，或切到别处的故事。

## 演出册

${stories.map((s) => `- [[${s.file.replace(/\.md$/, "")}]] —— ${s.span} · ${s.timebase} · ${s.texts.filter((t) => !String(t.id).startsWith("m")).length} 条文字 / ${s.cameras.length} 段运镜`).join("\n")}

## 路线

- [[三国路线册]] —— ${routeDefs.map((r) => r.name).join("、")}

## 标点

- **都邑**：${capitals.map((p) => `[[${p.title}]]`).join("、")}
- **战役**：${battles.map((p) => `[[${p.title}]]`).join("、")}
- **关隘**：${passes.map((p) => `[[${p.title}]]`).join("、")}

## 怎么改

- 标点：拖动标记改坐标；右键 → 新建地点；图层面板里改颜色/图标/显隐。
- 路线：双击路线进路线工作室，逐站改、反向、拆分、换笔刷；「交战」在年份播放时会动。
- 演出：演出台里拖素材换轨、拉长改时间、眼睛隐藏、加文字/运镜；所有改动写回笔记。
- 想从空白开始：把本包复制一份，删掉不需要的笔记，再切到这个文件夹。
`;
note("导览.md", { 标签: ["三国"] }, guideBody);

// ---------- manifest ----------
const manifest = {
  format: "fangyu-pack/1",
  schema: 1,
  app: "fangyu",
  version: "0.6.0",
  title: "三国",
  scope: ".",
  scene: "00-三国·总览.md",
  created: new Date().toISOString(),
  source: "fangyu-preset",
  files: written.slice().sort((a, b) => a.localeCompare(b, "zh")),
  skipped: 0,
  description: `${allPlaces.length} 个标点 · ${routeDefs.length} 条路线 · ${stories.length} 场演出。从 184 黄巾起事到 280 三国归晋，全部是普通笔记，导入后可以直接改。`,
  guide: "导览.md",
  preset: {
    id: "sanguo",
    order: 1,
    accent: "#8c6d4f",
    layers: [
      { name: "都邑", dir: "都邑", color: "#b08442", icon: "building-2", order: 4 },
      { name: "战役", dir: "战役", color: "#b0563f", icon: "swords", order: 3 },
      { name: "关隘", dir: "关隘", color: "#6d8c6b", icon: "mountain-snow", order: 2 },
      { name: "路线", dir: "路线", color: "#5b7d8c", icon: "flag", order: 1 },
    ],
  },
};
fs.writeFileSync(path.join(ROOT, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");

console.log(`generated ${written.length + 1} files → ${ROOT}`);
console.log(`places ${allPlaces.length}, routes ${routeDefs.length}, stories ${stories.length}`);
