# 方舆 v1 数据格式（内部施工规格）

状态：**已接入运行时（2026-11-06），图志边界补充于 2026-11-30**。格式、类型、只读适配器、迁移注册表与写侧 `store/showStore.ts` 均已落地；v1 开关默认开启，写盘目标是 `<库根>/方舆/演出/`。仍未消费的是 §7 的留位字段（面、路线分支、嵌套轨、片段级关键帧、AI）。

> 术语：产品层把「演出册」定义为图志内的动态演出集合；本文中的「故事笔记 / 故事路径」是当前代码与旧数据的兼容叫法，指向一场演出，**不是图志本身**。当前故事笔记还临时承载图志范围与底图，属于待迁移兼容。见 [`00-产品概念.md`](00-产品概念.md)。

## 1. 目标与边界

v1 解决三件事：

1. 演出数据离开故事笔记 frontmatter 的 `轨道:`，进入库内专用数据目录。
2. 演出顺序离开插件 `data.json`，进入演出数据。
3. 为后续的面、路线分支、嵌套轨、片段级关键帧、片段区间留出稳定字段。

### 1.1 按字段分裂的权威

v1 **只搬了轨道与演出顺序**。其余故事字段仍在故事笔记 frontmatter 里。读/写落点如下，任何新功能先在这里确认落点，再动手：

| 字段 | 唯一权威 | 读取顺序 | 写入落点 |
|---|---|---|---|
| `轨道:`（二维轨、轨序） | `方舆/演出/<id>.json` 的 `lanes` | v1 有记录 → 用 JSON；无记录 → **只读回退**故事笔记 `轨道:` | v1 开启时只写 JSON（缺失映射先显式登记）；v1 关闭时只读，**不写笔记** |
| 演出顺序 | `方舆/演出/index.json` 的 `showOrder` | `index.json.showOrder` → `settings.showOrder` 仅旧库只读兜底 | `index.json`；`settings.showOrder` 不再随拖动写入，只在首次迁移时作初始顺序 |
| 片段区间 `range` | `方舆/演出/<id>.json` 的 `clip.range` | v1 片段 → 缺省跟随素材笔记区间 | 只写 JSON，`null` = 恢复跟随素材 |
| 本场素材显隐（眼睛） | `方舆/演出/<id>.json` 的 `clip.hidden` | v1 片段；**不读图层面板的 `hidden` / `rowHidden`** | 只写 JSON，`false` = 删字段 |
| `文字:` | 故事笔记 frontmatter | 主控笔记（`类型: 故事` 优先，其次 `场景`，取最近修改） | 故事笔记 |
| `运镜:` | 故事笔记 frontmatter | 同上 | 故事笔记 |
| `时基:` | 故事笔记 frontmatter | 同上 | 故事笔记 |
| `调度:` | 故事笔记 frontmatter | 同上 | 故事笔记 |
| `画面:` / `声场:` | 故事笔记 frontmatter | 同上；缺省 = 自动 | 故事笔记 |
| 素材自身时间（`存在:`、多段生命） | 素材笔记 frontmatter | 索引解析 | 素材笔记 |

- 「无 v1 记录」是**只读回退**：能在旧库打开，不会往笔记 `轨道:` 写。只有用户显式编辑轨道时，才先登记这场演出、再把轨道写进 JSON；不改 `轨道:` 本身。
- 演出 id 与路径映射的唯一权威是 `index.json.storyMap`；单场文件里的 `id` / `storyPath` 是同一事实的副本。
- 片段区间不复制素材时间：`range: null` 表示「跟随素材笔记」。

未做：面（`faces`）、路线分支（`routeBranches`）、嵌套轨（`nested`）、片段级关键帧（`clip.keyframes`）的渲染/采样；AI 接口只保形不执行。

### 1.2 图志边界与素材解析（目标契约）

- 一场演出必须归属于某个图志；演出册再归属于图志。
- `ClipV1.key`、`ChapterV1.textKey`、`RouteBranchV1.routeKey` 等素材引用，必须在**当前图志素材库**中解析，不能靠全库路径或故事目录隐式获得素材。
- 当前 `ShowV1.storyPath` 与 `ShowIndexV1.storyMap` 是旧数据兼容来源，不表示演出拥有该笔记，也不表示故事笔记是图志。
- 当前 `方舆/演出/index.json` 是全局索引；目标迁移应增加图志／演出册归属，避免把全库演出混成一个无项目边界的列表。
- 图志解耦的候选新增字段（如 `atlasId`、`showBookId`）在正式施工前不得提前写入磁盘；先完成解析、迁移与测试，再升级 schema。

## 2. 存储布局

```
<库根>/方舆/演出/
  index.json              # 演出顺序（唯一权威）
  <urlEncodedShowId>.json # 单场演出
```

- 目录不是笔记目录：不创建 `.md`；索引只扫 markdown，天然跳过该目录。
- 单场文件名 = `encodeURIComponent(id)`，避免路径分隔符、空格和中文直接进文件名；路径由 `showFileRelPath()` 生成。
- **当前兼容实现**的 `index.json` 是全局演出索引；目标中演出索引必须带图志／演出册归属，不能把全库演出默认为同一图志。
- `index.json` 只存顺序、映射与诊断字段，不存演出副本：

```json
{
  "schemaVersion": 1,
  "kind": "fangyu.show-index",
  "revision": 12,
  "updatedAt": "2026-11-05T08:00:00Z",
  "showOrder": ["s_1a2b3c4d", "s_5e6f7a8b"],
  "storyMap": {
    "演出/丝路.md": "s_1a2b3c4d",
    "演出/敦煌.md": "s_5e6f7a8b"
  }
}
```

- `storyMap` 的键统一用 `/`（Windows 反斜杠在读入时归一），值是演出 id。
- `revision` 每次写索引递增；`updatedAt` 是生成时间。两者只用于诊断，不参与排序。
- 单场演出文件顶层必须带 `schemaVersion: 1` 与 `kind: "fangyu.show"`。
- 演出 id **一经分配就持久化在 `storyMap` 里**，之后不再按路径重算；`showIdForStoryPath()` 只是映射与演出文件都查不到时的兜底派生。

## 3. 版本规则

| 版本 | 来源 | 识别方式 |
|---|---|---|
| `0` | 故事笔记 frontmatter `轨道:` | 无 `schemaVersion`，但有 `轨道` / `tracks`；或直接传二维数组 |
| `1` | `方舆/演出/*.json` | 必须显式 `schemaVersion: 1` |

- `detectSchemaVersion()` 只认版本号与旧格式特征；两者都不满足直接报错，避免把未知数据误当旧库。
- 旧格式读取结果的 `schemaVersion` 固定为 `0`，同时保留 `sourceFormat: "legacy"`。
- 新格式版本不匹配、字段类型错误：抛 `SchemaVersionError` / `SchemaDataError`，不静默吞掉。
- 未来版本 >1 暂不识别；新增字段必须可选，或放进 `extensions`。

### 3.1 演出 id 的分配与改名

解析顺序固定为三步，前一步命中就不走下一步：

| 顺序 | 依据 | 结果 |
|---|---|---|
| 1 | `index.storyMap[storyPath]` | 直接沿用，`source: "map"` |
| 2 | 已读到的演出文件里 `storyPath` 相同 | 回收该文件的 id，`source: "show-file"` |
| 3 | 兜底派生 `showIdForStoryPath()` | `source: "derived"`，**并置 `suspectedOrphan: true`** |

- 第 3 步的结果必须被报告成「疑似孤儿」：索引里没有这条路径的映射，可能是外部直接改了文件，也可能是新演出。上层确认前不得静默新建演出。
- 改名/移动走显式入口 `moveStoryPath(index, fromPath, toPath)`（`main.ts` 的 `handleStoryRename` 已接 rename 事件）：
  - 只改 `storyMap` 的键、删除旧键、`revision + 1`；**不重算 id**，`showOrder` 不动。
  - 源路径没有映射且没有任何演出文件对得上 → 拒绝，返回 `mapping-missing`，不新建。
  - 目标路径已经映射到**另一个** id → 拒绝，返回 `path-already-mapped`，不合并。
- 改名后单场文件里的 `storyPath` 可能仍是旧值；这是写侧的事，诊断层会以 `story-id-mismatch` 报出来，读取时以映射为准。

### 3.2 索引的多设备冲突策略

原则：**保内容、报冲突、不静默丢顺序**。

- **保内容**：单场演出文件按 id 独立，任何一方都不得用索引覆盖别人的演出文件；索引里永远不存演出正文。
- **报冲突**：`diagnoseShowIndex()` 返回结构化 `issues`（见下表），不抛错、不自动合并、不修复索引。
- **不静默丢顺序**：任何 id 都不会被诊断层删除。重复 id 按首次位置去重；孤儿保留原位；有文件但没入索引的演出追加到末尾；冲突时把双方条目并集保留。

判定与恢复：

| 情况 | 判定 | 处理 |
|---|---|---|
| `revision` 比本地记忆的**小** | `revision-regressed`（error） | 视为同步回退：`accept = false`，**不用远端索引覆盖本地顺序** |
| `revision` 相同但顺序不同 | `same-revision-divergent-order`（error） | 视为多设备分叉：`accept = false`，保留并集顺序，提示用户确认 |
| `revision` 更大 | 正常 | `accept = true`，以远端顺序为准；被对方删掉的条目视为有意删除，不复活 |
| 重复 id | `duplicate-order-id`（warning） | 按首次位置去重，条目保留 |
| 顺序里的 id 没有文件 | `orphan-order-id`（warning） | 保留位置，标为缺失演出 |
| 映射指向不存在的文件 | `orphan-story-map`（warning） | 保留映射，报疑似孤儿 |
| 有演出文件但不在顺序里 | `unindexed-show`（warning） | 追加到末尾，不丢 |
| 有演出文件但没有映射 | `show-not-mapped`（warning） | 报疑似孤儿；id 改名后不可稳定 |
| 映射与文件 `storyPath` 不一致 | `story-id-mismatch`（warning） | 读取以映射为准，提示写侧修正 |
| 两个路径映射到同一 id | `story-id-shared`（error） | 拒绝自动处理，提示用户拆分 |
| 索引无法解析 | `invalid-index`（error） | `accept = false`，不返回半成品 |

用户可见的恢复步骤（状态栏 / Notice 只展示 `issues`，不做自动修复）：

1. 只提示、不自动写：先把 `issues` 原样呈现（哪场演出、哪个路径、哪种冲突）。
2. 内容侧：以单场文件为准；缺文件就恢复文件或从备份找回，绝不用索引重建演出。
3. 顺序侧：在「分叉」时并集展示双方的顺序，让用户确认最终顺序；确认后以本地为基准写出一份新索引并 `revision + 1`。
4. 写索引前重新读一遍 `revision`，与上次看到的不同就放弃本次写入（乐观锁），避免二次覆盖。

## 4. 类型与字段

### 4.1 `ShowV1`（单场演出）

| 字段 | 必填 | 类型 | 说明 |
|---|---|---|---|
| `schemaVersion` | 是 | `1` | 版本 |
| `kind` | 是 | `"fangyu.show"` | 文件类型 |
| `id` | 是 | `string` | 稳定演出 id |
| `storyPath` | 是 | `string` | 当前兼容实现中的演出笔记路径；不是图志路径，也不表示素材所有权 |
| `name` | 是 | `string` | 显示名 |
| `timebase` | 否 | `TimebaseV1 \| null` | `null` = 沿用插件默认时基，不写死 |
| `range` | 否 | `RangeV1 \| null` | 演出总区间 |
| `lanes` | 是 | `LaneV1[]` | 数组顺序 = 轨序 |
| `chapters` | 否 | `ChapterV1[]` | 显式章节；旧格式归一为空数组 |
| `faces` | 否 | `FaceGeometryV1[]` | **留位**，当前不消费 |
| `routeBranches` | 否 | `RouteBranchV1[]` | **留位**，当前不消费 |
| `ai` | 否 | `AiHooksV1 \| null` | **接口占位**，默认 `enabled: false` |
| `extensions` | 否 | `Record<string, unknown>` | 未消化实验字段；读取原样保留 |

### 4.2 `LaneV1`

| 字段 | 必填 | 类型 | 说明 |
|---|---|---|---|
| `id` | 是 | `string` | 演出内唯一 |
| `name` | 否 | `string` | 显示名 |
| `clips` | 是 | `ClipV1[]` | 数组顺序 = 轨内顺序 |
| `hidden` | 否 | `boolean` | 行级显隐 |
| `nested` | 否 | `LaneV1[]` | **留位**：嵌套轨，当前不递归渲染 |
| `extensions` | 否 | `Record<string, unknown>` | 保留 |

### 4.3 `ClipV1`

| 字段 | 必填 | 类型 | 说明 |
|---|---|---|---|
| `id` | 是 | `string` | 演出内唯一；迁移数据用 `lg:<key>` |
| `key` | 是 | `MaterialKey` | `命名空间:标识` |
| `range` | 否 | `RangeV1 \| null` | **留位**：片段自己的起止；`null` = 继承素材区间 |
| `hidden` | 否 | `boolean` | 片段显隐 |
| `keyframes` | 否 | `ClipKeyframeV1[]` | **留位**：片段级逐帧；`at` 为 0..1 |
| `extensions` | 否 | `Record<string, unknown>` | 保留；已占用的键见下表 |

`extensions` 已占用的键：

| 键 | 类型 | 说明 |
|---|---|---|
| `ghost` | `boolean` | **时间差分虚影**：`true` = 这一条素材（点 / 路线）在它消失的那一年画朱砂虚线残影。缺省 / `false` = 不画。只对当前演出生效；没有演出（纯浏览）时不生效。 |

迁移规则：旧 `轨道:` 只存 key，因此迁移生成的片段一律 `range: null`，不凭空造出区间。

### 4.4 `ChapterV1`

| 字段 | 必填 | 说明 |
|---|---|---|
| `id` | 是 | 演出内唯一 |
| `title` | 否 | 章节名 |
| `range` | 是 | 章节区间 |
| `textKey` | 否 | 关联的文字素材 |
| `laneId` | 否 | 关联轨 |
| `extensions` | 否 | 保留 |

### 4.5 时基 `TimebaseV1`

```ts
{ mode: "fixed"; secondsPerYear: number }
```

- 对应现有「1 秒 = N 年」；`mode` 是为以后扩展时基留的判别位。
- `null` 表示沿用插件默认，不把默认值写进每场演出。
- 非正数、非有限数直接报错。

### 4.6 区间 `RangeV1`

```ts
{ start: number | null; end: number | null; fuzzyStart?: boolean; fuzzyEnd?: boolean }
```

沿用现有 `存在:` 的开放端与「约 / 前后」语义；`start`、`end` 允许单端为空。

### 4.7 素材 key 命名空间

| 前缀 | 含义 | 当前 |
|---|---|---|
| `p:` | 标点 | 已实现 |
| `r:` | 路线 | 已实现 |
| `t:` | 文字 | 已实现 |
| `c:` | 运镜 | 已实现 |
| `f:` | 面 | **留位**，允许出现，读取保留 |
| `b:` | 路线分支 | **留位**，允许出现，读取保留 |

key 语法：`/^[a-z][a-z0-9_-]*:(.+)$/`。未知前缀不丢弃、不猜测含义；消费端按自身支持的命名空间筛选。

### 4.8 点的时间表达（多段生命）

点的时间不复制进演出数据，仍在素材侧；v1 提供统一类型：

```ts
type LifeTimeV1 =
  | { mode: "single"; range: RangeV1 }
  | { mode: "segments"; segments: { id: string; range: RangeV1; label?: string }[] };
```

- `single` 兼容现有单区间；`segments` 支持一个点多段存在。
- 后续写入时由素材侧决定落在哪个 frontmatter 字段；当前不定义磁盘写法，避免演出数据出现第三份时间真源。

### 4.9 AI 接口占位

```ts
{ enabled: boolean; provider?: string; model?: string; prompt?: string; sourceKeys?: MaterialKey[]; targetLaneId?: string }
{ enabled: boolean; provider?: string; model?: string; prompt?: string; mood?: string; targetLaneId?: string }
```

- 分别对应叙事与配乐；形状已绑在 v1，但当前不执行、不联网、不写结果。
- 新增能力只能加可选字段，不能改变 `enabled` 语义。

### 4.10 索引 `ShowIndexV1`

| 字段 | 必填 | 类型 | 说明 |
|---|---|---|---|
| `schemaVersion` | 是 | `1` | 版本 |
| `kind` | 是 | `"fangyu.show-index"` | 文件类型 |
| `showOrder` | 是 | `string[]` | 顺序唯一权威；重复 id 在严格读取时报错 |
| `storyMap` | 否 | `Record<string, string>` | 故事路径（`/`）→ 演出 id；id 持久化落点 |
| `revision` | 否 | `number` | 非负整数，每次写索引递增；冲突诊断用 |
| `updatedAt` | 否 | `string` | 生成时间（ISO），只用于诊断 |
| `extensions` | 否 | `Record<string, unknown>` | 保留 |

索引不存演出内容、不存单场文件的快照。

### 4.11 路线分叉 `RouteBranchV1`（只留位，未消费）

形状固定为：**从主线路线的第 `fromStopIndex` 站分出去，接 `branchKey` 这条支线**。主线与支线都用路线引用（`MaterialKey`），不复制站点。

| 字段 | 必填 | 类型 | 说明 |
|---|---|---|---|
| `id` | 是 | `string` | 分支标识；同一演出 / 同一路线内唯一 |
| `routeKey` | 是 | `MaterialKey` | 主线路线引用，通常 `r:...` |
| `fromStopIndex` | 是 | `number` | 从主线第几站分出去；0 基，与路线 `stops` 数组下标一致（数组顺序就是停靠顺序，不另建第二套站点模型） |
| `branchKey` | 是 | `MaterialKey` | 支线路线引用，通常 `b:...`（或 `r:...`，由后续消费端约定） |
| `label` | 否 | `string` | 展示名 |
| `extensions` | 否 | `Record<string, unknown>` | 未消化实验字段，读取原样保留 |

同一形状在两处声明，**都未消费**：

- 演出数据：`ShowV1.routeBranches?: RouteBranchV1[]`（`parseShowV1` 校验并保形，`toUnifiedShow` 原样带进 `UnifiedShow.routeBranches`，但没有渲染 / 采样 / 打包代码读取它）。
- 路线数据：`FangyuRoute.routeBranches?: RouteBranchV1[]`（`src/index/placeIndex.ts`）。当前 frontmatter 没有对应写法，索引不解析、不校验，字段恒为 `undefined`。

**未消费的证据**：全仓只有 `core/schema`（类型、解析、归一）和上面这一处类型声明引用 `routeBranches`；地图渲染、路线几何、演出采样、打包导出均不读该字段。含字段与不含字段的路线，几何与采样结果逐值相同。

非法口径：

- `routeBranches` 存在但不是数组 → `SchemaDataError`（`routeBranches: 必须是数组`）。
- 分支缺 `id` / `routeKey` / `branchKey`，或 `fromStopIndex` 不是非负整数 → `SchemaDataError`，带具体下标路径。
- 分支对象上的未知字段忽略，不复制进结果；要跨版本保留必须放 `extensions`。
- 不含 `routeBranches` 的旧数据完全不受影响，归一时为 `[]`。

## 5. 归一内存模型

`readShow()` 把两种来源都变成 `UnifiedShow`：

- 旧格式：`轨道:` → `LaneV1[]`，`空轨保留`，key 原样，片段 `range: null`，`schemaVersion: 0`。
- 新格式：直接解析 v1，顺序由 `index.json` 注入；取值优先 `storyMap`（当前实现由迁移/写侧调用 `resolveShowId()` 决定 id）；`schemaVersion: 1`。
- 读取端只看 `UnifiedShow`，不关心来源。

### 特性开关

- 运行时开关是插件设置 `settings.schemaV1`：**缺省 = 开启**；只有显式 `false` 才关闭（`src/main.ts` 的 `showLanesOf` / `showRankOf` / `showLaneTarget` 都以 `=== false` 判关）。
- 关闭时忽略 v1 索引与单场文件，行为回到旧读法；已写下的演出文件保留、不回删。轨道/顺序编辑**一律只读**（`showEditLocked`），避免改动落不到任何可读位置。开回 v1 后，已有映射立即恢复可写。
- 开启时：有 v1 演出且可解析 → 读 v1；没有 v1 → 只读回退旧格式；有 v1 但损坏 → 抛错并进 `showIssues`，不静默回退。
- 原型期的 `enableSchemaV1` 形参已不再由视图传入；判断一律走 `settings.schemaV1`。

## 6. 迁移注册表

- 只允许 `from → from + 1` 的单步；按 `from` 升序执行。
- 缺步骤、起始版本高于目标版本、步骤抛错：立即中止。
- 失败返回**调用方传入的原文对象**（`original`），不返回半成品；步骤在克隆副本上跑，污染不了原文。
- 空实现步骤（identity）是合法步骤，用于占位未来版本。
- `runMigrations()` 本身仍是纯内存函数；写盘在 `store/showStore.ts`（`ensureShowData` / `adoptStory` / `writeShow*`）。

升级路径（已落地）：

1. v0 旧库：**只读回退**，不自动迁移。
2. 首次迁移：索引不存在时，`ensureShowData` 读故事笔记的 `轨道:`，逐场写单场文件（先）、最后写 `index.json`（后）；已有文件与已有 id 映射一律不覆盖；中途失败删掉本次新建文件。
3. 反向一次性命令：命令面板「把演出数据写回故事笔记（一次性）」= **显式迁移出口**，把 v1 轨道路径写回故事笔记 `轨道:`，先预览再确认，整批可 Ctrl+Z；它只写笔记、不改演出文件。保留原因：关闭 v1 / 导出走人时可带走可读数据。日常编辑不再走这条路径。
4. 未来 v1→v2：在注册表追加 `1→2`；旧 v1 仍按 v1 读，直到显式升级。

写侧必须满足的约束（`showStore.ts` 已实现）：

- 幂等：同一场重复迁移不产生第二个 id（id 以 `storyMap` 为先）。
- 原子顺序：单场文件成功后才更新索引；索引最后写。
- 回滚：失败删掉本次新建的单场文件，不留半迁移；旧格式仍可读。
- 已有数据不覆盖：已有演出文件与已有 id 映射一律不覆盖。

## 7. 留位字段的语义

| 留位 | 位置 | 语义 | 当前行为 |
|---|---|---|---|
| 面的几何 | `ShowV1.faces` | 环（外环 / 洞），坐标为 `{lng,lat}` | 只保形；不渲染、不命中、不参与打包 |
| 路线分支 | `ShowV1.routeBranches` / `FangyuRoute.routeBranches` | 从主线 `routeKey` 的第 `fromStopIndex` 站分出去，走 `branchKey` 这条支线（路线引用，不复制站点） | 只保形；不画分支、不做 UI、不校验、不采样、不改打包格式 |
| 嵌套轨 | `LaneV1.nested` | 轨中轨，用于以后分组/折叠 | 只保形；不递归渲染、不参与排序 |
| 片段级关键帧 | `ClipV1.keyframes` | `at` 为片段内 0..1；核心四值走固定字段，标点/路线/文字的其他属性走 `extensions` | 已接入（2026-12-02）：支持标点 / 路线 / 文字，按场隔离；演出台检视器可编辑并进撤销栈。采样已接进渲染：标点六值、路线透明度/线宽/流速/曲度、文字透明度/缩放/横向与纵向位移 |
| 片段区间 | `ClipV1.range` | 片段自己的起止；`null` = 继承素材 | 只保形；不改现有区间写入 |
| AI 叙事/配乐 | `ShowV1.ai` | 明确的 provider/model/prompt/目标轨字段 | 只保形；不联网、不执行 |

## 8. 兼容规则

1. 旧格式永远可读；任何新功能不得让旧库读不出来。
2. v1 核心字段缺失/类型错 → 报错；可选字段缺失 → 用默认值。
3. 未知顶层字段忽略；想跨版本保留的实验字段必须放 `extensions`。
4. 未知素材前缀保留，不丢弃、不猜测。
5. 留位字段只保证「能存、能读回」，不保证当前版本有行为。
6. 顺序只有 `index.json` 一份权威；单场文件不存 `order`，避免双源。id 只有 `storyMap` 一份权威，单场文件里的 `id` 是同一份事实的副本。
7. 含未消费留位字段的数据必须与不含时行为一致：解析结果多出该字段，渲染 / 采样 / 导出结果不变。

## 9. 最大风险

1. **改名绕过了映射入口**：外部直接移动笔记（或 rename 事件没触发）时映射不会更新，只能退化成「疑似孤儿」；单场文件里的 `storyPath` 也可能长期滞后。读取端只能报告，不能自愈。
2. **顺序单文件冲突**：`index.json` 在多设备同时重排时仍是单点冲突；`revision` 能发现回退与分叉，但防不住并发写入，写侧必须自己带乐观锁。
3. **告警消费端只有状态栏 / Notice**：`issues` 已在状态栏与 `Notice` 展示，但还没有「逐条定位 + 确认后修复」的 UI；如果后续直接接读写而不展示这些告警，冲突会重新变成静默。
4. **点时间仍是第三份真源**：多段生命写在素材侧，演出数据不复制；后续如果图数据也存时间，必须先定义唯一权威。
5. **片段区间与多段区间语义重叠**：`ClipV1.range` 与 `LifeTimeV1.segments` 都可能表达区间；施工前必须定「片段裁剪」与「素材存在」谁覆盖谁。
6. **严格解析 vs 前向兼容**：v1 校验偏严；未来加字段必须可选或进 `extensions`，否则旧客户端会拒绝新文件。
7. **文件名编码**：id 用 URL 编码进文件名，可逆但不利于人工排查；迁移轮应同时写 `id` / `storyPath` 以便定位。
