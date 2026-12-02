// Obsidian CDP 调试客户端（node REPL 用）：连接 --remote-debugging-port=9222 的
// Electron 页面，执行 JS / 截图。用法：
//   const { cdpEval, cdpScreenshot } = await import(pathToFileURL('D:/ObsidianWork/fangyu-dev/tools/cdp-client.mjs').href);
//   const v = await cdpEval(`app.workspace...`);
import net from 'node:net';
import crypto from 'node:crypto';
import http from 'node:http';

const httpJson = (url) => new Promise((res, rej) => {
  http.get(url, (r) => { let s = ''; r.on('data', (c) => (s += c)); r.on('end', () => res(JSON.parse(s))); }).on('error', rej);
});

class CDP {
  constructor(wsUrl) {
    const m = wsUrl.match(/^ws:\/\/([^:/]+):(\d+)(\/.*)$/);
    this.host = m[1]; this.port = +m[2]; this.path = m[3];
    this.id = 0; this.pending = new Map(); this.buf = Buffer.alloc(0);
  }
  connect() {
    return new Promise((res, rej) => {
      const key = crypto.randomBytes(16).toString('base64');
      this.sock = net.connect(this.port, this.host, () => {
        this.sock.write(`GET ${this.path} HTTP/1.1\r\nHost: ${this.host}:${this.port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
      });
      let headerDone = false; let header = Buffer.alloc(0);
      this.sock.on('data', (chunk) => {
        if (!headerDone) {
          header = Buffer.concat([header, chunk]);
          const idx = header.indexOf('\r\n\r\n');
          if (idx < 0) return;
          const head = header.slice(0, idx).toString();
          if (!/101/.test(head.split('\r\n')[0])) return rej(new Error('upgrade failed'));
          headerDone = true;
          this.buf = header.slice(idx + 4);
          res();
        } else this.buf = Buffer.concat([this.buf, chunk]);
        this.drain();
      });
      this.sock.on('error', rej);
    });
  }
  drain() {
    while (true) {
      const b = this.buf;
      if (b.length < 2) return;
      const opcode = b[0] & 0x0f;
      let len = b[1] & 0x7f; let off = 2;
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (b.length < 10) return; len = Number(b.readBigUInt64BE(2)); off = 10; }
      if (b.length < off + len) return;
      const payload = b.slice(off, off + len);
      this.buf = b.slice(off + len);
      if (opcode === 9) { this.sock.write(this.frame(0x0a, payload)); continue; }
      if (opcode === 8) { this.sock.end(); continue; }
      if (opcode === 1) {
        const msg = JSON.parse(payload.toString());
        if (msg.id && this.pending.has(msg.id)) { this.pending.get(msg.id)(msg); this.pending.delete(msg.id); }
      }
    }
  }
  frame(opcode, payload) {
    const len = payload.length;
    const mask = crypto.randomBytes(4);
    let head;
    if (len < 126) head = Buffer.from([0x81, 0x80 | len]);
    else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x81; head[1] = 0x80 | 126; head.writeUInt16BE(len, 2); }
    else { head = Buffer.alloc(10); head[0] = 0x81; head[1] = 0x80 | 127; head.writeBigUInt64BE(BigInt(len), 2); }
    const masked = Buffer.from(payload);
    for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i % 4];
    return Buffer.concat([head, mask, masked]);
  }
  send(method, params = {}) {
    return new Promise((res) => {
      const i = ++this.id;
      this.pending.set(i, res);
      this.sock.write(this.frame(1, Buffer.from(JSON.stringify({ id: i, method, params }))));
    });
  }
}

async function withPage(fn, { pick } = {}) {
  const pages = await httpJson('http://127.0.0.1:9222/json');
  const page = (pick ? pages.find(pick) : null) ?? pages.find((p) => p.type === 'page' && p.title.includes('Obsidian')) ?? pages.find((p) => p.type === 'page');
  if (!page) throw new Error('no obsidian page target');
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.connect();
  try {
    return await fn(cdp, page);
  } finally {
    try { cdp.sock.end(); } catch {}
  }
}

export async function cdpEval(expr) {
  return withPage(async (cdp) => {
    const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) return { __exception: (r.result.exceptionDetails.exception?.description || '').slice(0, 500) };
    return r.result?.result?.value;
  });
}

/** 指定页面（例如设置窗口）执行 JS。 */
export async function cdpEvalOn(pick, expr) {
  return withPage(
    async (cdp) => {
      const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.result?.exceptionDetails) return { __exception: (r.result.exceptionDetails.exception?.description || '').slice(0, 500) };
      return r.result?.result?.value;
    },
    { pick }
  );
}

export async function cdpScreenshot() {
  return withPage(async (cdp) => {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
    return Buffer.from(r.result?.data ?? r.data, 'base64');
  });
}

/** 指定页面截图。 */
export async function cdpScreenshotOn(pick) {
  return withPage(
    async (cdp) => {
      const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
      return Buffer.from(r.result?.data ?? r.data, 'base64');
    },
    { pick }
  );
}

export { httpJson };
