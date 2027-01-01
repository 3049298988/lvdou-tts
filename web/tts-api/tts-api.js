// tts-api.js —— 浏览器端统一 TTS 客户端（离线网页可直接引用）
//
// 让网页用一套 JS 接口对接任意 TTS 后端：既可以是本项目的本地 API 服务
// (node web/tts-api/tts-server.mjs)，也可以是 OpenAI / Azure / Google /
// ElevenLabs / edge-tts 等云服务。业务代码不关心后端差异。
//
// 用法：
//   <script src="./tts-api/tts-api.js"></script>
//   const tts = new TTSC({ baseURL: 'http://127.0.0.1:8137', protocol: 'openai' });
//   await tts.speak('你好，世界');                    // 合成并播放
//   const blob = await tts.synthesize('你好');        // 拿到 audio Blob
//
// protocol 可选：'openai'(默认) | 'azure' | 'google' | 'elevenlabs' | 'edge' | 'simple'
(function (global) {
  'use strict';

  function encodeQuery(obj) {
    return Object.keys(obj)
      .filter((k) => obj[k] != null)
      .map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(obj[k]))
      .join('&');
  }

  function TTSC(opts) {
    opts = opts || {};
    this.baseURL = (opts.baseURL || '').replace(/\/+$/, '');
    this.protocol = (opts.protocol || 'openai').toLowerCase();
    this.voice = opts.voice || null;
    this.format = opts.format || 'wav';
    this.speed = opts.speed || 1;
    this.headers = opts.headers || {};
    // 惰性解析 fetch：构造时不因环境缺少 fetch 而抛错，调用时再判定（更鲁棒）。
    this.fetch = opts.fetch || (global.fetch ? global.fetch.bind(global) : null);
  }

  // 只负责发起请求并返回 audio Blob（不做播放）。
  TTSC.prototype.synthesize = async function (text, over) {
    over = over || {};
    const voice = over.voice || this.voice;
    const format = over.format || this.format;
    const speed = over.speed || this.speed;
    const base = (over.baseURL != null ? over.baseURL : this.baseURL).replace(/\/+$/, '');
    const protocol = (over.protocol || this.protocol).toLowerCase();
    const headers = Object.assign({}, this.headers, over.headers || {});
    if (!this.fetch) throw new Error('TTSC 需要 fetch，请在支持 fetch 的环境或注入 opts.fetch');
    let url, init;

    if (protocol === 'openai') {
      url = base + '/v1/audio/speech';
      headers['Content-Type'] = 'application/json';
      init = { method: 'POST', headers, body: JSON.stringify({ model: 'tts-1', input: text, voice: voice || 'default', response_format: format, speed: speed }) };
    } else if (protocol === 'azure') {
      url = base + '/cognitiveservices/v1';
      headers['Content-Type'] = 'application/ssml+xml';
      headers['X-Microsoft-OutputFormat'] = format === 'mp3' ? 'audio-24khz-48kbitrate-mono-mp3' : 'riff-24khz-16bit-mono-pcm';
      const ssml = '<speak version="1.0" xml:lang="zh-CN"><voice name="' + (voice || 'zh-CN-XiaoxiaoNeural') + '"><prosody rate="' + speed + '">' + escapeXml(text) + '</prosody></voice></speak>';
      init = { method: 'POST', headers, body: ssml };
    } else if (protocol === 'google') {
      url = base + '/v1/text:synthesize';
      headers['Content-Type'] = 'application/json';
      init = { method: 'POST', headers, body: JSON.stringify({ input: { text }, voice: { languageCode: 'zh-CN', name: voice }, audioConfig: { audioEncoding: 'LINEAR16', speakingRate: speed } }) };
    } else if (protocol === 'elevenlabs') {
      url = base + '/v1/text-to-speech/' + encodeURIComponent(voice || 'default') + '?' + encodeQuery({ output_format: format });
      headers['Content-Type'] = 'application/json';
      init = { method: 'POST', headers, body: JSON.stringify({ text }) };
    } else { // edge / simple -> 通用 GET
      url = base + '/api/tts?' + encodeQuery({ text, voice, format, speed });
      init = { method: 'GET', headers };
    }

    const res = await this.fetch(url, init);
    if (!res.ok) {
      let msg = 'HTTP ' + res.status;
      try { msg = (await res.json()).error.message || msg; } catch (e) {}
      throw new Error('TTS 合成失败: ' + msg);
    }
    // Google 返回 JSON base64，需要解码为二进制 Blob。
    if (protocol === 'google') {
      const j = await res.json();
      const bin = atob(j.audioContent || '');
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new Blob([bytes], { type: 'audio/wav' });
    }
    return await res.blob();
  };

  // 合成并播放，返回可 await 的 Promise；可选 over.onProgress(elapsed, duration, ratio) 提供真实播放进度。
  TTSC.prototype.speak = async function (text, over) {
    const blob = await this.synthesize(text, over);
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    const onProgress = over && over.onProgress;
    if (onProgress) {
      audio.addEventListener('loadedmetadata', () => {
        if (isFinite(audio.duration) && audio.duration > 0) onProgress(0, audio.duration, 0);
      });
      audio.addEventListener('timeupdate', () => {
        if (isFinite(audio.duration) && audio.duration > 0) onProgress(audio.currentTime, audio.duration, audio.currentTime / audio.duration);
      });
    }
    try {
      await audio.play();
    } catch (e) {
      URL.revokeObjectURL(url);
      throw e;
    }
    return new Promise((resolve) => {
      audio.onended = audio.onerror = () => {
        if (onProgress) onProgress(audio.duration || 0, audio.duration || 0, 1);
        URL.revokeObjectURL(url); resolve();
      };
    });
  };

  TTSC.prototype.voices = async function () {
    const res = await this.fetch(this.baseURL + '/v1/voices');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const j = await res.json();
    return j.data || j;
  };

  function escapeXml(s) {
    return String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
  }

  global.TTSC = TTSC;
  if (typeof module !== 'undefined' && module.exports) module.exports = TTSC;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
