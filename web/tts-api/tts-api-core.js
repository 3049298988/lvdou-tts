// tts-api-core.js —— 本地 TTS API 共享基座（协议无关核心）
//
// 目标：把「各家 TTS 服务(OpenAI / Azure / Google / ElevenLabs / edge-tts / 简易
// HTTP) 的请求与响应格式」统一抽象为一次 synthesize() 调用，让任何应用只改 baseURL
// 就能对接本项目离线引擎。本文件不含任何具体引擎，只做：路由、参数解析、协议编解码、
// CORS、错误处理。lvdou-tts 与 zhima-tts 两个项目共用这一份核心。
//
// 使用方（每个项目一份 adapter）需实现：
//   adapter.meta         -> { name, sampleRate, formats:[...] }
//   adapter.listVoices() -> [{ id, name, desc? }]
//   adapter.synthesize({ text, format, speed, voiceId })
//        -> Promise<{ pcm: Float32Array }>   // 原始单声道浮点 PCM
//
'use strict';

const SR_DEFAULT = 24000;
const FORMATS = ['wav', 'pcm', 'mp3', 'opus', 'aac', 'flac', 'ogg'];

// 声音 id 归一化：不同厂商有各种别名，统一落到引擎内真实声音。
function normalizeVoice(adapter, raw) {
  const voices = adapter.listVoices();
  if (!raw) return voices[0].id;
  const key = String(raw).trim().toLowerCase();
  const hit = voices.find((v) =>
    v.id.toLowerCase() === key ||
    (v.name && v.name.toLowerCase() === key) ||
    (v.desc && v.desc.toLowerCase() === key));
  if (hit) return hit.id;
  const first = voices[0].id;
  // OpenAI 官方内置音色名（alloy/ash/ballad/coral/echo/fable/onyx/nova/sage/shimmer/verse/marin/cedar）
  const alias = {
    alloy: first, ash: first, ballad: first, coral: first, echo: first, fable: first,
    onyx: first, nova: first, sage: first, shimmer: first, verse: first, marin: first, cedar: first,
    default: first, female: first, male: first,
    'zh-cn-xiaoxiao': first, 'zh-cn-yunxi': first, xiaoxiao: first, yunxi: first,
  };
  return alias[key] || first;
}

function clampSpeed(s) {
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.min(4, Math.max(0.25, n));
}

// 从 SSML 提取可读文本；<break> 转句号。
function stripSsml(ssml) {
  return String(ssml || '')
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<break[^>]*\/?>/gi, '。')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
function ssmlRate(ssml) {
  const m = String(ssml || '').match(/<prosody[^>]*\brate=["']([0-9.]+)(%?)["']/i);
  if (!m) return 1;
  let v = parseFloat(m[1]);
  if (!Number.isFinite(v)) return 1;
  if (m[2] === '%') v = v / 100;
  return clampSpeed(v);
}

// Float32 PCM -> 16bit 单声道 WAV（纯 JS）。
function pcmToWav(pcm, sampleRate = SR_DEFAULT) {
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const dv = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); dv.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true);
  dv.setUint16(22, 1, true); dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  str(36, 'data'); dv.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) {
    const v = Math.max(-1, Math.min(1, pcm[i]));
    dv.setInt16(44 + i * 2, Math.round(v * 32767), true);
  }
  return new Uint8Array(buf);
}

module.exports = { SR_DEFAULT, FORMATS, normalizeVoice, clampSpeed, stripSsml, ssmlRate, pcmToWav };
