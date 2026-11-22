# 历史政区包（data/history）

两份包共用同一套 schema：`china.json`（中国历代，当前重点）与 `world.json`（世界粗粒度，先留接口）。
渲染只读，不写笔记；边界是**简化示意**，不是学术边界，也不用于任何现代政治主张。

## 1. 包结构

```jsonc
{
  "id": "china",
  "name": "中国 · 历代（示意）",
  "version": 2,
  "scope": "cn",              // cn | world
  "bounds": { "west": 73, "east": 135, "south": 18, "north": 54 },
  "range": { "from": -5000, "to": 3000 },
  "defaultYear": -403,
  "periods": [
    { "name": "战国", "from": -475, "to": -222 }
  ],
  "keyframes": [
    {
      "year": -403,
      "label": "前403 · 战国",
      "features": [ /* 见下 */ ]
    }
  ],
  "legend": [ { "line": "solid", "label": "实控" } ],
  "events": [ { "year": -403, "title": "三家分晋", "text": "……", "note": "笔记路径（可选）" } ],
  "sources": [ { "name": "……", "license": "CC0-1.0", "note": "……" } ]
}
```

- `periods` 只负责**时期分段**（时间条上缘的时期带）。`from` / `to` 含端点，按升序排列，不要重叠。
- `keyframes` 负责**某一年画什么**。年份落在两帧之间时沿用上一帧；超过 `until` 或包范围则不画。
- `range` 是时期带的完整跨度；`defaultYear` 是打开历史层时的起始年。

## 2. 要素（features）

```jsonc
{
  "id": "qin",                 // 帧内唯一
  "name": "秦",
  "kind": "state",             // state | vassal | tribe | zhou | region
  "color": "#b5452f",          // #rrggbb
  "rings": [[108,34, 109,34, 109,35]],  // 扁平 [lng, lat, ...]，每环至少 3 点
  "label": [108.9, 34.3],      // 名字落点
  "line": "solid"              // solid | dashed | dotted | dashdot
}
```

| kind | 用途 | 画法 |
|---|---|---|
| `state` | 政权 / 实控 | 填色 + 实线 |
| `vassal` | 藩属 | 浅填色 + 虚线 |
| `tribe` | 部落 | 更浅填色 + 点线 |
| `zhou` | 名义归属 | 浅填色 + 点划线 |
| `region` | 州 / 道 / 路 / 省等区域划分 | 细线 + 小字；**可以没有 `rings`，只给 `label`** |

`region` 是给「区域划分」留的口子：

- 有 `rings`：画细边界线（`fillAlpha` 很低），压政权面之上。
- 没有 `rings`：只画区域名，适合先补名称、后补边界。
- 必须有 `label`，否则校验不通过；其他 kind 仍然必须有非空 `rings`。

世界包以后要补内容，只要按同一 schema 往 `world.json` 里加 `periods` / `keyframes` / `features`，渲染与时期带不用改代码。

## 3. 中国优先

- `china.json`：当前 17 个时期、18 个关键帧（前 3000 — 1820），国名 / 版图随帧变化。
- `world.json`：8 个时期，粗粒度政权范围；先保证接口跑通，不投入内容。
- 近现代（1912 以后）暂时没有关键帧，时期带上会显示为半透明；点它会提示「暂无关键帧」，不会假装有数据。

## 4. 改完怎么验

```bash
npx tsc --noEmit
npm test          # run87 校验 schema，run88 播放起点，run89 时期带比例尺
npm run deploy
```

新增或修改包后，至少跑一次 `npm test`；`run87` 会检查版本、bounds、时期、关键帧、要素 id / 颜色 / 环、region 落点等。
