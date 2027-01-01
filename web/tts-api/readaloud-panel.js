// readaloud-panel.js —— 听书 / 网页阅读朗读面板 + 可选接管 window.speechSynthesis
//
// 页面里：
//   <script src="./tts-api/speech-synth-shim.js"></script>
//   <script type="module" src="./tts-api/readaloud-panel.js"></script>
// 模块会 import 对应引擎 bridge，创建 TTSSpeech 实例，注入一个朗读面板。
// 若 URL 带 ?tts=local，则用本地引擎「替换」window.speechSynthesis，
// 使一切依赖 Web Speech API 的阅读器/划词朗读插件自动改用离线引擎。
//
// 两个项目共用本文件，引擎默认按页面自动探测；也可显式指定：
//   - 页面里：<script>window.TTS_ENGINE = 'speech-engine-zhima.js'</script>（放在本模块之前）
//   - 或 URL：?tts-engine=zhima
// 引擎桥与新文件同目录（./tts-api/），用 import.meta.url 定位，避免 currentScript 为 null 的问题。
(async function () {
  'use strict';
  if (typeof document === 'undefined') return;

  const HERE = new URL('./', import.meta.url); // .../tts-api/
  const qs = new URLSearchParams(location.search);

  // 1) 解析引擎文件名：显式全局 > URL 参数 > 按页面特征自动探测 > 默认绿豆
  function detectEngineFile() {
    // 显式优先：window.TTS_ENGINE（页面内联设置） > URL ?tts-engine=
    // 无显式配置时用同目录可用的第一个引擎（探测引擎桥文件是否存在，不做文本猜测）。
    if (typeof window.TTS_ENGINE === 'string' && window.TTS_ENGINE) return window.TTS_ENGINE;
    const q = qs.get('tts-engine');
    if (q) return /zhima/i.test(q) ? 'speech-engine-zhima.js' : /lvdou/i.test(q) ? 'speech-engine-lvdou.js' : q;
    return 'speech-engine-lvdou.js';
  }

  // 允许页面直接注入已构造好的引擎对象（扩展自定义引擎/测试用），优先于文件加载。
  let engine = (window.TTS_ENGINE_OBJ && typeof window.TTS_ENGINE_OBJ.synthesize === 'function')
    ? window.TTS_ENGINE_OBJ : null;

  const engineFile = detectEngineFile();
  // 解析引擎 URL：显式配置的多为页面相对路径（相对 document.baseURI）；
  // 默认回退值相对本模块目录（HERE）。绝对 URL 直接使用。
  function resolveEngineUrl(f) {
    if (/^[a-z]+:\/\//i.test(f) || f.startsWith('//')) return f;
    const fromPage = /^(\.\/|\/|[^/])/.test(f);
    const base = (typeof window.TTS_ENGINE === 'string' && window.TTS_ENGINE === f) ||
      qs.get('tts-engine') ? document.baseURI : HERE.href;
    return new URL(f, base).href;
  }
  let loadErr = null;
  if (!engine) {
    try {
      engine = (await import(resolveEngineUrl(engineFile))).engine;
    } catch (e) {
      loadErr = e; console.error('[readaloud] 引擎加载失败：' + engineFile, e);
    }
  }

  // 引擎不可用时，仍渲染一个提示面板（不静默消失）。
  if (loadErr || !engine || typeof engine.synthesize !== 'function') {
    mountErrorPanel(engineFile, loadErr);
    return;
  }

  const ss = window.TTSSpeech.create(engine);

  // —— 引擎加载失败时的降级面板 ——
  function mountErrorPanel(file, err) {
    const box = document.createElement('section');
    box.className = 'ra';
    box.innerHTML = '<h2>听书 · 网页朗读</h2>' +
      '<p class="sub" style="color:#c62828">朗读引擎未能加载（' + (file || '?') + '）。' +
      '请确认通过 HTTP 打开页面（而非 file://），且 <code>' + (err && err.message || '') + '</code>。</p>';
    const put = () => (document.querySelector('footer') || document.body).before(box);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', put); else put();
  }

  // 可选接管：把 Web Speech API 指向本地引擎（阅读器插件无需改动）。
  const params = new URLSearchParams(location.search);
  if (params.get('tts') === 'local' || params.get('tts') === 'engine') {
    try {
      Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => ss });
      window.dispatchEvent(new Event('voiceschanged'));
      console.info('[readaloud] 已接管 window.speechSynthesis -> 本地离线引擎');
    } catch (e) { console.warn('[readaloud] 接管 speechSynthesis 失败', e); }
  }

  // —— 面板 UI ——
  const css = `
  .ra{margin:72px auto;max-width:860px;padding:28px;border-radius:16px;background:#f6f7f4;border:1px solid #e4e6e0;font:15px/1.7 system-ui,sans-serif;color:#222}
  .ra h2{margin:0 0 4px;font-size:22px;font-weight:700}
  .ra p.sub{margin:0 0 16px;color:#6a6661;font-size:14px}
  .ra textarea{width:100%;min-height:120px;padding:14px;border:1px solid #cccec8;border-radius:12px;font:inherit;resize:vertical}
  .ra .rows{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:12px 0}
  .ra select,.ra input[type=range]{height:36px}
  .ra select{padding:6px 10px;border:1px solid #cccec8;border-radius:10px;font:inherit;background:#fff}
  .ra button{padding:9px 16px;border:1px solid #cccec8;border-radius:10px;background:#fff;font:inherit;cursor:pointer}
  .ra button.go{background:#222;color:#fff;border-color:#222}
  .ra button:disabled{opacity:.45;cursor:default}
  .ra .body{margin:10px 0 0;padding:14px 16px;border-radius:12px;background:#fff;border:1px solid #e4e6e0;max-height:260px;overflow:auto;line-height:2}
  .ra .s{transition:background .15s;border-radius:4px}
  .ra .s.on{background:#ffe9a8}
  .ra code{background:#e9ebe4;padding:1px 5px;border-radius:5px;font-size:13px}
  .ra .ra-status{min-height:18px;margin-top:8px;font-size:13px;color:#c62828}
  `;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  const sec = document.createElement('section');
  sec.className = 'ra';
  sec.innerHTML = `
    <h2>听书 · 网页朗读</h2>
    <p class="sub">用本项目离线引擎把长文本读出来：自动按句排队、逐句高亮、可暂停继续。也兼容阅读器调用的 Web Speech API。</p>
    <textarea id="raText">把一段较长的文字粘贴到这里，点“开始朗读”。引擎会自己断句，一句一句地念，并在下面高亮当前句子。\n你可以随时暂停、继续或停止。这个接口同时兼容浏览器原生 speechSynthesis 的用法。</textarea>
    <div class="rows">
      <select id="raVoice"></select>
      <label>语速 <input id="raRate" type="range" min="0.5" max="2" step="0.1" value="1"><output id="raRateVal">1.0×</output></label>
      <label id="raPitchWrap">音高 <input id="raPitch" type="range" min="0.5" max="2" step="0.1" value="1"><output id="raPitchVal">原样</output></label>
      <button id="raPlay" class="go">开始朗读</button>
      <button id="raPause" disabled>暂停</button>
      <button id="raStop" disabled>停止</button>
    </div>
    <div class="ra-status" id="raCaps" style="color:#6a6661"></div>
    <div class="body" id="raBody"></div>
    <div class="ra-status" id="raStatus" role="status"></div>
    <p class="sub" style="margin-top:14px">接入阅读器/插件：在网址后加 <code>?tts=local</code> 让一切 <code>window.speechSynthesis</code> 调用改走本地引擎。</p>`;
  const mount = () => (document.querySelector('footer') || document.body).before(sec);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();

  const $ = (id) => sec.querySelector('#' + id);
  function showStatus(msg) { const el = $('raStatus'); if (el) el.textContent = msg || ''; }
  // 参数读数实时更新
  (function bindReadouts(){
    const r=$('raRate'), rv=$('raRateVal'), p=$('raPitch'), pv=$('raPitchVal');
    if(r&&rv){ const upd=()=>rv.textContent=(+r.value).toFixed(1)+'×'; r.addEventListener('input',upd); upd(); }
    if(p&&pv){ const upd=()=>{ const v=+p.value; pv.textContent = Math.abs(v-1)<0.05?'原样':((v>1?'+':'')+((v-1)*12).toFixed(0)+'半音'); }; p.addEventListener('input',upd); upd(); }
  })();
  const textEl = $('raText'), bodyEl = $('raBody'), voiceSel = $('raVoice'), rateEl = $('raRate');
  const playBtn = $('raPlay'), pauseBtn = $('raPause'), stopBtn = $('raStop');

  ss.getVoices().forEach((v, i) => { const o = document.createElement('option'); o.value = v._id || v.voiceURI; o.textContent = v.name; voiceSel.appendChild(o); });

  // 参数能力对齐：引擎通过 engine.caps 声明支持哪些参数；不支持的就禁用并说明。
  const caps = (engine && engine.caps) || {};
  const pitchWrap = $('raPitchWrap'), rateEl0 = $('raRate');
  if (caps.pitch === false) { pitchWrap.style.display = 'none'; }
  if (caps.rate === false) { rateEl0.disabled = true; }
  {
    const c = $('raCaps'); if (c) {
      const items = ['语速' + (caps.rate === false ? '(引擎不支持,已禁用)' : ''),
        '音高' + (caps.pitch === false ? '(引擎不支持,已隐藏)' : ''),
        '音量' + (caps.volume === false ? '(不支持)' : '')];
      c.textContent = '参数支持：' + items.join(' · ') + (caps.note ? '。' + caps.note : '');
    }
  }

  let spans = [];
  function renderSentences(text) {
    spans = []; bodyEl.innerHTML = '';
    const re = /[^。！？!?；;\n]+[。！？!?；;\n]?/g; let m;
    while ((m = re.exec(text))) {
      if (!m[0].trim()) continue;
      const s = document.createElement('span'); s.className = 's'; s.textContent = m[0]; bodyEl.appendChild(s); spans.push({ span: s, start: m.index, end: m.index + m[0].length });
    }
  }
  function highlight(charIndex) {
    let active = null;
    for (const it of spans) { it.span.classList.remove('on'); if (charIndex >= it.start && charIndex < it.end) active = it.span; }
    if (active) { active.classList.add('on'); active.scrollIntoView({ block: 'nearest' }); }
  }

  let cur = null;
  function reset() { cur = null; playBtn.disabled = false; pauseBtn.disabled = true; stopBtn.disabled = true; pauseBtn.textContent = '暂停'; spans.forEach((s) => s.span.classList.remove('on')); }

  playBtn.addEventListener('click', () => {
    const text = textEl.value.trim(); if (!text) return;
    renderSentences(text);
    const u = new SpeechSynthesisUtterance(text);
    const v = ss.getVoices().find((x) => (x._id || x.voiceURI) === voiceSel.value); if (v) u.voice = v;
    u.rate = parseFloat(rateEl.value) || 1;
    if (caps.pitch !== false) u.pitch = parseFloat($('raPitch').value) || 1;
    u.onboundary = (e) => highlight(e.charIndex || 0);
    u.onend = reset; u.onerror = reset;
    cur = u;
    playBtn.disabled = true; pauseBtn.disabled = false; stopBtn.disabled = false;
    try { ss.cancel(); ss.speak(u); }
    catch (e) { console.error('[readaloud] 朗读失败', e); showStatus('朗读失败：' + (e.message || e)); reset(); }
  });
  pauseBtn.addEventListener('click', () => {
    if (ss.paused) { ss.resume(); pauseBtn.textContent = '暂停'; }
    else { ss.pause(); pauseBtn.textContent = '继续'; }
  });
  stopBtn.addEventListener('click', () => { ss.cancel(); reset(); });
})();
