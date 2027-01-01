// speech-engine-lvdou.js —— 用绿豆引擎驱动 speech-synth-shim（听书朗读）。
// 引用需在其之前加载 speech-synth-shim.js，然后：
//   <script type="module">
//     import { engine } from './tts-api/speech-engine-lvdou.js';
//     const ss = TTSSpeech.create(engine);
//   </script>
import { PLAIN, SR, VOICES, say, setReader, toReading } from '../js/engine.js';

// 复用页面已有的 fetch 读取 wasm/model（浏览器环境默认即可，无需 setReader）。
// 若在离线包/自定义环境，可自行 setReader。

function voiceById(id) {
  return VOICES.find((v) => v.id === id) || VOICES[0];
}

// 参数映射（绿豆原生支持全部三项）：
//   rate  0.5–2（默认1）  -> 引擎 speed（1 = 原速）
//   pitch 0.5–2（默认1）  -> 半音偏移 (pitch-1)*12，叠加到声音自身 pitch 上
//   volume 0–1           -> 由 shim 在播放端调 gain，不参与合成
// caps 声明供面板做能力对齐。
function toVoice(rate, pitch, voiceId) {
  const v = voiceById(voiceId);
  const speed = Math.min(2, Math.max(0.5, rate || 1));
  const semis = pitch && pitch !== 1 ? Math.round((pitch - 1) * 12) : 0;
  return Object.assign({}, PLAIN, v.v, { speed, pitch: (v.v.pitch || 0) + semis });
}

export const engine = {
  meta: { name: 'lvdou-tts', sampleRate: SR },
  caps: { rate: true, pitch: true, volume: true, timeStretch: false, note: '绿豆原生 support 语速/音高' },
  voices: VOICES.map((v, i) => ({ id: v.id, name: v.name, lang: 'zh-CN', default: i === 0 })),
  async synthesize(text, { rate = 1, pitch = 1, voiceId } = {}) {
    const reading = await toReading(text);
    const out = await say(reading, toVoice(rate, pitch, voiceId));
    if (!out || !out.pcm) throw new Error('合成失败');
    return out.pcm; // Float32Array @ SR(24000)
  },
};
