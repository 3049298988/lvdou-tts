// adapter-lvdou.mjs —— 把 lvdou 的现有合成引擎包装成共享基座要求的 adapter。
// engine.js 是 ESM，本适配器也是 ESM；共享核心/服务用 createRequire 引入。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SR, PLAIN, VOICES, say, setReader, toReading } from '../js/engine.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, '..');

// 让 engine.js 在 Node 里直接从磁盘读 wasm/model（它默认用 fetch）。
setReader(async (url) => new Uint8Array(fs.readFileSync(path.join(WEB, url.split('?')[0]))));

// 把声音旋钮与统一参数合并：adapter 只对外暴露「声音选择 + 语速」，
// 其余高级旋钮保留引擎默认（如需可通过 extra 透传）。
function buildVoice(voiceId, speed) {
  const v = VOICES.find((x) => x.id === voiceId) || VOICES[0];
  return Object.assign({}, PLAIN, v.v, { speed });
}

let ready = null;
const ensureReady = () => (ready ||= toReading('绿豆').then(() => true));

export const adapter = {
  meta: { name: 'lvdou-tts', sampleRate: SR, formats: ['wav', 'pcm'] },
  listVoices() {
    return VOICES.map((v) => ({ id: v.id, name: v.name, desc: v.id }));
  },
  synthesize({ text, speed = 1, voiceId } = {}) {
    // 串行锁：WASM 是单实例共享内存，say() 内部会 await，并发调用会交错踩内存。
    // 用 Promise 链把合成排队，保证同一时刻只有一个合成占用引擎。
    const job = () => this.__doSynth({ text, speed, voiceId });
    this.__chain = (this.__chain || Promise.resolve()).then(job, job);
    return this.__chain;
  },
  async __doSynth({ text, speed, voiceId }) {
    await ensureReady();
    const voice = buildVoice(voiceId, speed);
    const reading = await toReading(text);
    const out = await say(reading, voice);
    if (!out || !out.pcm) throw new Error('合成失败：没有产生音频');
    return { pcm: out.pcm };
  },
};
