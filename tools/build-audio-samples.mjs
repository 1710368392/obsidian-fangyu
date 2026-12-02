#!/usr/bin/env node
/** 生成音效库的首批采样（WAV，44.1k/16bit/单声道）。
 *
 *  说明：这批是离线渲染的采样，不是现场录音——先证明“采样播放”这条链路与库结构；
 *  以后把同名的 CC0 录音文件放进 data/audio/ 并更新 manifest.json 即可替换，不改代码。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const RATE = 44100;
const OUT = path.join(process.cwd(), "data", "audio");
mkdirSync(OUT, { recursive: true });

function wav(name, seconds, render) {
  const n = Math.floor(RATE * seconds);
  const data = new Float32Array(n);
  for (let i = 0; i < n; i++) data[i] = render(i / RATE, i, n);
  let peak = 0;
  for (const v of data) peak = Math.max(peak, Math.abs(v));
  const norm = peak > 0 ? 0.9 / peak : 0;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(RATE, 24);
  buf.writeUInt32LE(RATE * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const v = Math.max(-1, Math.min(1, data[i] * norm));
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  writeFileSync(path.join(OUT, name), buf);
  console.log(name, (buf.length / 1024).toFixed(1) + "KB");
}

const noise = (seed) => {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff * 2 - 1;
  };
};
const env = (t, a, d) => Math.min(1, t / a) * Math.exp(-t * d);
const sine = (t, f) => Math.sin(2 * Math.PI * f * t);

// 都邑：钟 + 低音木鱼
wav("city.wav", 1.6, (t) => {
  const bell = 0.6 * env(t, 0.004, 2.4) * (sine(t, 392) + 0.5 * sine(t, 587) + 0.25 * sine(t, 784));
  const wood = 0.35 * env(t, 0.001, 18) * sine(t, 180);
  return bell + wood;
});

// 交战：鼓点 + 噪声冲击
wav("battle.wav", 1.2, (t, i) => {
  const rnd = noise(12345 + i);
  const thump = Math.sin(2 * Math.PI * 62 * t) * env(t, 0.002, 9);
  const hit = rnd() * env(t, 0.001, 22) * 0.55;
  return thump * 0.8 + hit;
});

// 关隘：短促号角
wav("pass.wav", 1.1, (t) => {
  const f = 196 + 8 * Math.sin(2 * Math.PI * 5 * t);
  const saw = ((t * f) % 1) * 2 - 1;
  return (saw * 0.35 + sine(t, f) * 0.5) * env(t, 0.05, 3.2);
});

// 水战：水声 + 木撞
wav("navy.wav", 1.4, (t, i) => {
  const rnd = noise(777 + i);
  const splash = rnd() * env(t, 0.02, 4) * 0.5;
  return splash + 0.3 * env(t, 0.001, 20) * sine(t, 140);
});

// 会战：金属撞击
wav("clash.wav", 1.0, (t, i) => {
  const rnd = noise(4242 + i);
  const metal = (sine(t, 1240) + 0.7 * sine(t, 1870) + 0.4 * sine(t, 2630)) * env(t, 0.001, 7);
  return metal * 0.5 + rnd() * env(t, 0.001, 30) * 0.4;
});

// 开场：大锣
wav("title.wav", 2.6, (t, i) => {
  const rnd = noise(99 + i);
  const gong = (sine(t, 98) + 0.6 * sine(t, 147) + 0.4 * sine(t, 233) + 0.25 * sine(t, 371)) * env(t, 0.01, 1.1);
  return gong * 0.6 + rnd() * env(t, 0.005, 2.2) * 0.15;
});

// 纸页（环境/写作）
wav("paper.wav", 1.8, (t, i) => {
  const rnd = noise(2024 + i);
  const gate = Math.sin(2 * Math.PI * 3 * t) > 0.2 ? 1 : 0;
  return rnd() * gate * env(t, 0.005, 3.5) * 0.4;
});

// 风（环境，可循环）
wav("wind.wav", 4, (t, i) => {
  const rnd = noise(555 + i);
  const slow = 0.5 + 0.5 * Math.sin(2 * Math.PI * 0.13 * t);
  return rnd() * (0.18 + 0.22 * slow);
});

// 火（环境，可循环）
wav("fire.wav", 4, (t, i) => {
  const rnd = noise(808 + i);
  const crack = Math.random() < 0.002 ? 0.8 : 0;
  return rnd() * 0.18 + crack * rnd();
});

// 江（环境，可循环）
wav("river.wav", 4, (t, i) => {
  const rnd = noise(303 + i);
  const swell = 0.6 + 0.4 * Math.sin(2 * Math.PI * 0.21 * t);
  return rnd() * 0.22 * swell;
});

// 石/殿（环境，可循环）
wav("stone.wav", 4, (t, i) => {
  const rnd = noise(606 + i);
  return rnd() * 0.11 + sine(t, 55) * 0.05;
});
