// 第 108 组：已有笔记再建点时，三按钮弹窗（覆盖 / 仅迁移 / ×取消）。
// 迁移只走坐标写回链，不打开字段表单、不写图层层级等其它字段。
import { readFileSync } from "node:fs";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}`);
  }
}

const flow = readFileSync("src/ui/newPlaceFlow.ts", "utf8");
const mapView = readFileSync("src/map/mapView.ts", "utf8");

{
  ok(flow.includes("altLabel?: string") && flow.includes("onAlt?: () => void"), "确认弹窗支持第二个操作按钮");
  ok(
    flow.includes("this.opts.altLabel || this.opts.cancelLabel || \"取消\""),
    "次要按钮优先显示迁移文案，没给时仍是取消"
  );
  ok(flow.includes("if (this.opts.onAlt) this.opts.onAlt()"), "点次要按钮执行迁移，不再调取消");
  ok(flow.includes("if (!this.proceeded) this.opts.onCancel?.()"), "右上角 × / Esc 关闭仍走取消");
  ok(flow.includes("this.proceeded = true;\n      this.close();"), "按钮点击后先关窗，避免重复触发");
}

{
  ok(flow.includes('altLabel: "迁移到这里"'), "已是点时提供迁移按钮");
  ok(flow.includes("host.migratePlace(file, lat, lng)"), "迁移按钮接到独立写回入口");
  ok(flow.includes("host.pickMapPoint(`点选「${info.title}」的新位置（Esc 取消）`, apply)"), "迁移也要先点位置");
  ok(flow.includes("if (seed) apply(seed.lng, seed.lat)"), "有种子坐标时迁移不再点选");
  const altBlock = flow.slice(flow.indexOf('altLabel: "迁移到这里"'), flow.indexOf("onOk: pick"));
  ok(!altBlock.includes("injectPlace") && !altBlock.includes("NewPlaceModal"), "迁移分支不打开注入表单");
  ok(flow.includes("okLabel: info.hasTopCoord ? \"覆盖坐标\" : \"仍要再添加一个点\""), "原覆盖分支保留");
}

{
  ok(mapView.includes("migratePlace: async (file, lat, lng)"), "地图宿主提供迁移实现");
  ok(mapView.includes("await v.commitPlaceCoord(target, lat, lng)"), "迁移复用已验证的坐标写回链");
  ok(
    mapView.includes("places.find((p) => p.source.field === \"coord\") ?? places[places.length - 1]"),
    "迁移目标与覆盖一致：顶层坐标优先，否则最后一个列表点"
  );
  ok(mapView.includes("v.clearPendingSpot()"), "迁移后清掉候选点");
  ok(
    mapView.indexOf("migratePlace: async") < mapView.indexOf("v.commitPlaceCoord(target"),
    "迁移实现在宿主对象内"
  );
}

console.log(`第 108 组：迁移按钮（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
