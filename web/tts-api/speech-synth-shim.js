// speech-synth-shim.js —— 听书 / 网页阅读用「TTS 朗读」接口适配层
//
// 目标：让阅读器、听书插件、划词朗读脚本把本项目的离线引擎当作「系统语音合成
// (Web Speech API)」来用。对外暴露与浏览器原生 window.speechSynthesis 同形的接口：
//
//   speechSynthesis.speak(utterance) / cancel() / pause() / resume()
//   speechSynthesis.getVoices() / speaking / paused / pending / onvoiceschanged
//   new SpeechSynthesisUtterance(text)  →  event target
//
// 听书场景增强：长文本自动按句切分排队；提供 boundary 事件（句/词边界，用于逐句
// 高亮跟读）；支持暂停/继续/取消；rate/pitch 映射到引擎。
//
// 用法（浏览器）：
//   <script src="./tts-api/speech-synth-shim.js"></script>
//   const ss = TTSSpeech.create({ synthesize, voices });  // 注入引擎
//   const u = new SpeechSynthesisUtterance('第一章……');
//   u.rate = 1.2; u.onboundary = e => highlight(e.text, e.charIndex);
//   ss.speak(u);
//
// synthesize(text, { rate, pitch, voiceId }) -> Promise<Float32Array>  // 单声道 PCM 24kHz
(function (global) {
  'use strict';

  const SENTENCE_RE = /[^。！？!?；;\n]+[。！？!?；;\n]?/g;

  let VIDEO_AUDIO_CTX = null;
  function audioCtx() {
    if (!VIDEO_AUDIO_CTX) {
      const AC = global.AudioContext || global.webkitAudioContext;
      VIDEO_AUDIO_CTX = new AC({ sampleRate: 24000 });
    }
    return VIDEO_AUDIO_CTX;
  }

  // —— 事件目标基类（模拟 EventTarget 的子集，兼容 addEventListener / onxxx）——
  class Emitter {
    constructor() { this._listeners = {}; }
    addEventListener(type, fn) { (this._listeners[type] ||= []).push(fn); }
    removeEventListener(type, fn) {
      const a = this._listeners[type]; if (!a) return;
      const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1);
    }
    dispatchEvent(ev) {
      const type = ev.type, arr = (this._listeners[type] || []).slice();
      const handler = this['on' + type];
      if (typeof handler === 'function') arr.unshift(handler);
      for (const fn of arr) { try { fn.call(this, ev); } catch (e) { /* 吞掉监听器异常 */ } }
      return true;
    }
  }

  class SpeechSynthesisVoice {
    constructor(o) {
      this.voiceURI = o.voiceURI; this.name = o.name; this.lang = o.lang || 'zh-CN';
      this.localService = true; this.default = !!o.default;
      this._id = o.id;
    }
  }

  class SpeechSynthesisUtterance extends Emitter {
    constructor(text) {
      super();
      this.text = text == null ? '' : String(text);
      this.lang = 'zh-CN'; this.pitch = 1; this.rate = 1; this.volume = 1; this.voice = null;
    }
  }

  // 一次「朗读任务」= 整段 utterance（可能被切成多句依次合成播放）
  function runUtterance(engine, utter) {
    const ctx = audioCtx();
    // 用 exec 收集每句在原文本中的绝对 index，boundary 的 charIndex 直接用它，
    // 与页面高亮用的 span.start 完全对齐（不因过滤空白句而错位）。
    const sentences = [];
    const re = new RegExp(SENTENCE_RE.source, 'g');
    let mm;
    while ((mm = re.exec(utter.text))) {
      if (mm[0].trim()) sentences.push({ text: mm[0], index: mm.index });
    }
    let cancelled = false, curSource = null, pausedAt = 0, startedAt = 0, speaking = false;
    let progressDone = 0, progressTotal = 0, progressTimer = null;   // 真实播放进度累计（秒）
    let progressCurDur = 0, progressCurStart = 0, progressCurOffset = 0, progressCurLen = 0;  // 当前句进度参数（供暂停/恢复）
    const proxy = { cancelled: false };

    const fire = (type, extra) => utter.dispatchEvent(Object.assign({ type, utterance: utter, charIndex: 0, charLength: 0, name: '' }, extra || {}));

    const waitEnd = (src) => new Promise((res) => { src.onended = () => res('ended'); });

    async function playSentence(text, charOffset) {
      if (proxy.cancelled) return 'cancelled';
      const pcm = await engine.synthesize(text, {
        rate: utter.rate, pitch: utter.pitch, voiceId: utter.voice && utter.voice._id,
      });
      if (proxy.cancelled) return 'cancelled';
      if (!pcm || !pcm.length) return 'ended';
      const dur = pcm.length / 24000;                 // 本句真实时长（秒）
      const buf = ctx.createBuffer(1, pcm.length, 24000);
      buf.copyToChannel(pcm, 0);
      const src = ctx.createBufferSource(); src.buffer = buf;
      const gain = ctx.createGain(); gain.gain.value = Math.max(0, Math.min(1, utter.volume));
      src.connect(gain).connect(ctx.destination);
      curSource = src;
      startedAt = ctx.currentTime;
      // 记录当前句进度参数（供 resume() 重启定时器复用）
      progressCurDur = dur; progressCurStart = startedAt; progressCurOffset = charOffset; progressCurLen = text.length;
      // 句首 boundary：charIndex = 本句在原文本中的绝对位置，charLength = 句长
      fire('boundary', { charIndex: charOffset, charLength: text.length, name: 'sentence' });
      // 真实进度：按音频播放位置（ctx.currentTime - startedAt）/ 本句真实时长，定时上报
      progressTotal += dur;
      if (progressTimer) { clearInterval(progressTimer); progressTimer = null; }
      progressTimer = setInterval(() => {
        if (proxy.cancelled || !curSource) return;
        const inSent = Math.min(dur, Math.max(0, ctx.currentTime - startedAt));
        const elapsed = progressDone + inSent;        // 已播真实秒数
        const ratio = (charOffset + (inSent / dur) * text.length) / (utter.text.length || 1);
        fire('progress', {
          elapsed, duration: progressTotal, ratio: Math.min(1, ratio),
          charIndex: Math.round(charOffset + (inSent / dur) * text.length), sentenceElapsed: inSent,
        });
      }, 100);
      src.start();
      const r = await waitEnd(src);
      if (progressTimer) { clearInterval(progressTimer); progressTimer = null; }
      progressDone += dur;
      curSource = null;
      return r;
    }

    async function loop() {
      if (!speaking) { speaking = true; fire('start'); }
      for (const s of sentences) {
        if (proxy.cancelled) break;
        while (engine.__paused && !proxy.cancelled) {
          await new Promise((r) => setTimeout(r, 80));
          if (curSource && ctx.state === 'running') { try { ctx.suspend(); } catch (e) {} }
        }
        if (curSource && ctx.state === 'suspended') { try { await ctx.resume(); } catch (e) {} }
        const r = await playSentence(s.text, s.index);
        if (r === 'cancelled') { break; }
      }
      speaking = false;
      if (progressTimer) { clearInterval(progressTimer); progressTimer = null; }
      if (proxy.cancelled) { fire('error', { error: 'canceled' }); return; }
      fire('progress', { elapsed: progressTotal, duration: progressTotal, ratio: 1, charIndex: utter.text.length });
      fire('end');
    }
    loop().catch((e) => fire('error', { error: 'synthesis-failed', message: String(e && e.message || e) }));

    return {
      cancel() {
        proxy.cancelled = true; speaking = false;
        if (progressTimer) { clearInterval(progressTimer); progressTimer = null; }
        if (curSource) { try { curSource.stop(); } catch (e) {} curSource = null; }
        try { if (ctx.state === 'suspended') ctx.resume(); } catch (e) {}
      },
      pause() {
        engine.__paused = true;
        fire('pause');
        // 暂停时停掉进度定时器：避免停着也反复 fire('progress')，导致高亮句子被反复锁定/滚动
        if (progressTimer) { clearInterval(progressTimer); progressTimer = null; }
        try { if (ctx.state === 'running') ctx.suspend(); } catch (e) {}
      },
      resume() {
        engine.__paused = false;
        fire('resume');
        try { if (ctx.state === 'suspended') ctx.resume(); } catch (e) {}
        // 恢复播放后重启进度定时器（当前句仍在播放）
        if (!progressTimer && curSource) {
          progressTimer = setInterval(() => {
            if (proxy.cancelled || !curSource) return;
            const inSent = Math.min(progressCurDur, Math.max(0, ctx.currentTime - progressCurStart));
            const elapsed = progressDone + inSent;
            const ratio = (progressCurOffset + (inSent / progressCurDur) * progressCurLen) / (utter.text.length || 1);
            fire('progress', {
              elapsed, duration: progressTotal, ratio: Math.min(1, ratio),
              charIndex: Math.round(progressCurOffset + (inSent / progressCurDur) * progressCurLen), sentenceElapsed: inSent,
            });
          }, 100);
        }
      },
    };
  }

  function create(engine) {
    // engine: { synthesize(text,{rate,pitch,voiceId})->Promise<Float32Array>, voices:[{id,name,lang,default}] }
    engine.__paused = false;
    const queue = [];
    let current = null;

    function next() {
      if (current) return;
      const item = queue.shift();
      if (!item) return;
      current = item;
      item.handle = runUtterance(engine, item.utter);
    }

    const voices = (engine.voices || [{ id: 'default', name: 'Local TTS', lang: 'zh-CN', default: true }])
      .map((v) => new SpeechSynthesisVoice(v));

    const ss = new Emitter();
    ss.getVoices = () => voices.slice();
    ss.speak = (utter) => {
      if (!(utter instanceof SpeechSynthesisUtterance)) utter = new SpeechSynthesisUtterance(utter);
      const item = { utter, handle: null };
      // 包一层：句子全部结束后出队，触发下一个
      const origEnd = utter.onend;
      utter.addEventListener('end', () => { if (current && current.utter === utter) { current = null; } next(); });
      utter.addEventListener('error', () => { if (current && current.utter === utter) { current = null; } next(); });
      queue.push(item);
      next();
      return utter;
    };
    ss.cancel = () => {
      queue.length = 0;
      if (current && current.handle) current.handle.cancel();
      current = null;
    };
    ss.pause = () => { engine.__paused = true; if (current && current.handle) current.handle.pause(); };
    ss.resume = () => { engine.__paused = false; if (current && current.handle) current.handle.resume(); };
    Object.defineProperty(ss, 'speaking', { get: () => !!current });
    Object.defineProperty(ss, 'pending', { get: () => queue.length > 0 });
    Object.defineProperty(ss, 'paused', { get: () => !!engine.__paused });

    return ss;
  }

  global.TTSSpeech = { create };
  global.SpeechSynthesisUtterance = SpeechSynthesisUtterance;
  global.SpeechSynthesisVoice = SpeechSynthesisVoice;
  if (typeof module !== 'undefined' && module.exports) module.exports = global.TTSSpeech;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
