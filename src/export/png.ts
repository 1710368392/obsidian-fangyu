/** 导出的字节层：canvas → PNG 字节、帧指纹。不碰视图状态。 */

/** 把离屏画布编码成 PNG 字节；优先 toBlob，失败再退回 dataURL */
export async function canvasPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (blob) return new Uint8Array(await blob.arrayBuffer());
  return dataUrlPngBytes(canvas.toDataURL("image/png"));
}

/** dataURL → 字节（同步，用于已经拿到 dataURL 的场合） */
export function dataUrlPngBytes(url: string): Uint8Array {
  const b64 = url.split(",")[1] ?? "";
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** PNG 字节的 FNV-1a 指纹：不依赖 crypto.subtle，用来比对两次导出的帧 */
export function hashBytes(bytes: Uint8Array): string {
  let h = 2166136261;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}
