// tts-api-server.js —— 共享 HTTP 服务基座（多协议兼容）
//
// createServer(adapter, opts) 返回一个 node:http 的 request handler。
// 使用方只需提供 adapter（见 tts-api-core.js 顶部注释）。
//
// 同一套路由同时兼容以下常见 TTS 服务的接口，客户端改 baseURL 即可接入：
//   1) OpenAI 兼容           POST /v1/audio/speech        JSON -> 音频二进制
//   2) Google Cloud TTS       POST /v1/text:synthesize     JSON -> {audioContent: base64}
//   3) Azure / Microsoft      POST /cognitiveservices/v1   SSML -> 音频二进制
//   4) ElevenLabs            POST /v1/text-to-speech/:voiceId  JSON -> 音频二进制
//   5) edge-tts / 通用 GET    GET  /api/tts?text=&voice=&format=   -> 音频二进制
//   6) 简易                   GET/POST /speak?text=         -> 音频二进制
//   7) 模型/声音列表          GET  /v1/voices, /voices, /v1/audio/voices
//   8) 健康检查/能力          GET  /, /health, /v1/models
//
'use strict';

const http = require('http');
const core = require('./tts-api-core.js');

const MIME = {
  wav: 'audio/wav', pcm: 'audio/L16', mp3: 'audio/mpeg', opus: 'audio/opus',
  aac: 'audio/aac', flac: 'audio/flac', ogg: 'audio/ogg', json: 'application/json; charset=utf-8',
};

function readBody(req, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('请求体过大')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
function parseJson(buf) { try { return JSON.parse(buf.toString('utf8') || '{}'); } catch { return null; } }

function createServer(adapter, opts = {}) {
  const meta = adapter.meta || {};
  const sampleRate = meta.sampleRate || core.SR_DEFAULT;
  const defaultFormat = 'wav';
  const logger = opts.log === false ? null : (opts.log || ((...a) => console.log('[tts-api]', ...a)));

  // 把 adapter 的 PCM 结果按请求格式编码。当前引擎只产出单声道 24k PCM：
  // wav/pcm 可无损输出；其余格式（mp3/aac/opus/ogg/flac）需要外部编码器，
  // 未安装时降级为 wav 并在响应头 X-TTS-Note 说明。
  async function encode(result, format) {
    const pcm = result.pcm;
    const f = (format || defaultFormat).toLowerCase();
    if (f === 'wav' || f === 'riff') {
      return { body: Buffer.from(core.pcmToWav(pcm, sampleRate)), mime: MIME.wav, fmt: 'wav' };
    }
    if (f === 'pcm' || f === 's16le' || f === 'raw') {
      const b = Buffer.alloc(pcm.length * 2);
      for (let i = 0; i < pcm.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, pcm[i])) * 32767), i * 2);
      return { body: b, mime: MIME.pcm, fmt: 'pcm' };
    }
    // 其他格式：尝试可选编码器（opts.encoder），否则降级 wav
    if (typeof opts.encoder === 'function') {
      const out = await opts.encoder(pcm, sampleRate, f);
      if (out && out.body) return { body: out.body, mime: MIME[f] || 'application/octet-stream', fmt: f };
    }
    return { body: Buffer.from(core.pcmToWav(pcm, sampleRate)), mime: MIME.wav, fmt: 'wav', downgraded: true };
  }

  function sendAudio(res, enc, extraNote) {
    const headers = {
      'Content-Type': enc.mime,
      'Content-Length': enc.body.length,
      'Cache-Control': 'no-store',
      'X-TTS-Format': enc.fmt,
      'X-TTS-SampleRate': String(sampleRate),
      'X-TTS-Engine': meta.name || 'tts',
    };
    if (enc.downgraded) headers['X-TTS-Note'] = `requested format unavailable, returned ${enc.fmt}`;
    if (extraNote) headers['X-TTS-Note'] = extraNote;
    res.writeHead(200, headers);
    res.end(enc.body);
  }
  function sendJson(res, code, obj) {
    const body = Buffer.from(JSON.stringify(obj));
    res.writeHead(code, { 'Content-Type': MIME.json, 'Content-Length': body.length, 'Cache-Control': 'no-store' });
    res.end(body);
  }
  function fail(res, code, msg, type = 'invalid_request_error') {
    sendJson(res, code, { error: { message: msg, type } });
  }

  async function synth(p) {
    const text = String(p.text || '').trim();
    if (!text) throw Object.assign(new Error('缺少待合成文本 text/input'), { status: 400 });
    return adapter.synthesize({
      text,
      format: p.format,
      speed: core.clampSpeed(p.speed),
      voiceId: core.normalizeVoice(adapter, p.voice),
    });
  }

  const voicesPayload = () => adapter.listVoices().map((v) => ({
    id: v.id, name: v.name, description: v.desc || '', supported: true,
  }));

  async function handle(req, res) {
    // CORS
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Expose-Headers', 'X-TTS-Format, X-TTS-SampleRate, X-TTS-Engine, X-TTS-Note');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const q = Object.fromEntries(url.searchParams.entries());

    try {
      // —— 元信息 / 列表 ——
      if ((path === '/' || path === '/v1' || path === '/help') && req.method === 'GET') {
        return sendJson(res, 200, {
          name: meta.name || 'local-tts', engine_sample_rate: sampleRate,
          voices: voicesPayload(),
          endpoints: [
            'POST /v1/audio/speech            (OpenAI 兼容)',
            'POST /v1/text:synthesize         (Google Cloud TTS)',
            'POST /cognitiveservices/v1       (Azure, SSML)',
            'POST /v1/text-to-speech/:voice   (ElevenLabs)',
            'GET  /api/tts?text=&voice=&format=',
            'GET  /speak?text=',
            'GET  /v1/voices',
          ],
        });
      }
      if (path === '/health' || (path === '/v1/models' && req.method === 'GET')) {
        return sendJson(res, 200, { status: 'ok', engine: meta.name || 'local-tts', sampleRate });
      }
      if (['/v1/voices', '/voices', '/v1/audio/voices'].includes(path) && req.method === 'GET') {
        return sendJson(res, 200, { object: 'list', data: voicesPayload() });
      }

      // —— Azure 兼容声音列表：GET /tts/cognitiveservices/voices/list ——
      if (path === '/tts/cognitiveservices/voices/list' && req.method === 'GET') {
        const list = adapter.listVoices().map((v) => ({
          Name: `Local TTS Voice (zh-CN, ${v.id})`, DisplayName: v.name, LocalName: v.name,
          ShortName: v.id, Gender: 'Neutral', Locale: 'zh-CN', LocaleName: 'Chinese (Mandarin, Simplified)',
          SampleRateHertz: String(sampleRate), VoiceType: 'Neural', Status: 'GA',
        }));
        return sendJson(res, 200, list);
      }

      // —— 1) OpenAI 兼容：POST /v1/audio/speech ——
      if (path === '/v1/audio/speech' && req.method === 'POST') {
        const body = parseJson(await readBody(req));
        if (!body) return fail(res, 400, '无效的 JSON');
        const out = await synth({ text: body.input, voice: body.voice, speed: body.speed, format: body.response_format });
        return sendAudio(res, await encode(out, body.response_format));
      }

      // —— 2) Google Cloud TTS：POST /v1/text:synthesize ——
      if (path === '/v1/text:synthesize' && req.method === 'POST') {
        const body = parseJson(await readBody(req));
        if (!body) return fail(res, 400, '无效的 JSON');
        const text = (body.input && (body.input.text || body.input.ssml)) || body.text;
        const isSsml = !!(body.input && body.input.ssml);
        const format = (body.audioConfig && body.audioConfig.audioEncoding || '').toUpperCase();
        // Google：LINEAR16 会附带 WAV 头；MP3/OGG_OPUS 等为容器封装。
        const fmt = format.includes('MP3') ? 'mp3' : format.includes('OGG') || format.includes('OPUS') ? 'ogg' : 'wav';
        const speed = body.audioConfig && body.audioConfig.speakingRate;
        const voice = body.voice && (body.voice.name || body.voice.languageCode);
        const cleanText = isSsml ? core.stripSsml(text) : text;
        if (core.stripSsml(cleanText) === '') return fail(res, 400, '空文本');
        const out = await synth({ text: cleanText, voice, speed, format: fmt });
        const enc = await encode(out, fmt);
        // Google 返回 base64 内联
        return sendJson(res, 200, { audioContent: enc.body.toString('base64') });
      }

      // —— 3) Azure / Microsoft：POST /cognitiveservices/v1（body 是 SSML）——
      if ((path === '/cognitiveservices/v1' || path === '/azure/tts') && req.method === 'POST') {
        const raw = (await readBody(req)).toString('utf8');
        const text = core.stripSsml(raw);
        if (!text) return fail(res, 400, 'SSML 中没有可合成文本');
        const voice = (raw.match(/<voice[^>]*\bname=["']([^"']+)["']/i) || [])[1];
        const fmtHeader = (req.headers['x-microsoft-outputformat'] || 'riff-24khz-16bit-mono-pcm').toLowerCase();
        const fmt = fmtHeader.includes('mp3') ? 'mp3' : fmtHeader.includes('riff') ? 'wav' : (fmtHeader.includes('raw') || fmtHeader.includes('pcm')) ? 'pcm' : 'wav';
        const out = await synth({ text, voice, speed: core.ssmlRate(raw), format: fmt });
        return sendAudio(res, await encode(out, fmt));
      }

      // —— 4) ElevenLabs：POST /v1/text-to-speech/:voiceId ——
      const el = path.match(/^\/v1\/text-to-speech\/([^/]+)$/);
      if (el && req.method === 'POST') {
        const voice = decodeURIComponent(el[1]);
        const body = parseJson(await readBody(req)) || {};
        // ElevenLabs output_format 形如 mp3_44100_128 / pcm_16000 / wav_44100，取 codec 前缀。
        const of = String(q.output_format || body.output_format || 'wav').toLowerCase();
        const format = of.startsWith('mp3') ? 'mp3' : (of.startsWith('pcm') || of.startsWith('ulaw') || of.startsWith('mulaw')) ? 'pcm' : 'wav';
        const out = await synth({ text: body.text, voice, format });
        return sendAudio(res, await encode(out, format));
      }

      // —— 5) edge-tts / 通用 GET：GET /api/tts?text= ——
      if ((path === '/api/tts' || path === '/tts' || path === '/edge-tts') && (req.method === 'GET' || req.method === 'POST')) {
        let p = { ...q };
        if (req.method === 'POST') { Object.assign(p, (parseJson(await readBody(req)) || {})); }
        const fmt = (p.format || 'wav').toLowerCase();
        const out = await synth({ text: p.text || p.input, voice: p.voice, speed: p.rate || p.speed, format: fmt });
        return sendAudio(res, await encode(out, fmt));
      }

      // —— 6) 简易：GET/POST /speak ——
      if (path === '/speak' && (req.method === 'GET' || req.method === 'POST')) {
        let p = { ...q };
        if (req.method === 'POST') {
          const ct = (req.headers['content-type'] || '').toLowerCase();
          if (ct.includes('application/json')) Object.assign(p, parseJson(await readBody(req)) || {});
          else if (ct.includes('x-www-form-urlencoded')) Object.assign(p, Object.fromEntries(new URLSearchParams((await readBody(req)).toString('utf8'))));
          else { const raw = (await readBody(req)).toString('utf8'); p.text = core.stripSsml(raw); }
        }
        const fmt = (p.format || 'wav').toLowerCase();
        const out = await synth({ text: p.text, voice: p.voice, speed: p.speed, format: fmt });
        return sendAudio(res, await encode(out, fmt));
      }

      return fail(res, 404, `未找到路由: ${req.method} ${path}`);
    } catch (e) {
      if (logger) logger('error', req.method, path, e && e.message);
      const code = e && e.status ? e.status : 500;
      return fail(res, code, e && e.message ? e.message : 'internal error');
    }
  }

  const server = http.createServer((req, res) => { handle(req, res); });
  server.engineAdapter = adapter;
  return server;
}

module.exports = { createServer, MIME };
