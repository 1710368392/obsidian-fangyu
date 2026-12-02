# 离线水系（data/water）

`water.json` 是方舆的河流 / 湖泊底图数据。河流运行时使用烘焙 Cube，湖泊保持矢量，保证任意缩放清晰。

## 来源

- 河流：Natural Earth 1:10m `rivers_lake_centerlines`，只取 `featurecla = River`
- 湖泊：Natural Earth 1:10m `lakes`，取外环
- 授权：**公有领域（public domain）**，不涉及 GPL / CHGIS
- 原始 GeoJSON 不提交（`.water-src/` 已 gitignore）；只提交压缩后的 `water.json`

## 格式

```jsonc
{
  "format": "fangyu-water/1",
  "source": "Natural Earth 1:10m rivers / lakes (public domain)",
  "rivers": [
    {
      "n": "Yangtze",              // 名字（调试/未来注记用）
      "r": 1,                     // scalerank：0 最大，10 最小
      "z": 2.0,                   // 建议显示的最小 zoom
      "b": [90, 20, 122, 35],     // bbox [west, south, east, north]
      "p": [91.2, 30.1, 92.0, 30.4] // 扁平 [lng, lat, ...]
    }
  ],
  "lakes": [
    { "n": "Qinghai Hu", "r": 4, "z": 5.7, "b": [99.6, 36.5, 100.8, 37.3], "p": [/* 闭合外环 */] }
  ]
}
```

- `r` 决定线宽 / 绘制优先级；`z` 决定从哪一级 zoom 开始出现。
- 渲染在 `src/map/render/water.ts`：`showAt()` 按缩放过滤，`rankLimit()` 控制细节档位。
- 河流先画纸色衬底再画蓝线，保证在历史填色和地形上仍然清晰；湖泊只填面 + 细边。

## 重建

```bash
python tools/build-water.py \
  --rivers .water-src/ne_10m_rivers.geojson \
  --lakes  .water-src/ne_10m_lakes.geojson \
  --out    data/water/water.json
```

`tools/build-water.py` 负责 Douglas-Peucker 抽稀（0.008°）、去 Lake Centerline、MultiPolygon 拆分和 bbox 计算。

## 已停用（2026-11-29）

运行时不再绘制河流或湖泊，地形烘焙也不包含水系。`water.json` 仅保留为历史数据源。

海洋与陆地同底合成，使用纸灰 `#EAEDE1`。
