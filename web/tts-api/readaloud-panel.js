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
  /* 面板样式复用宿主 CSS 变量（绿豆=绿 / 芝麻=金），贴合原站 UI；带 fallback 保证独立可用 */
  .ra{margin:72px auto;max-width:860px;padding:28px;border-radius:16px;
    background:var(--soft,#f6f7f4);border:1px solid var(--line,#e4e6e0);
    font:15px/1.7 var(--sans,system-ui,sans-serif);color:var(--ink,#222)}
  .ra h2{margin:0 0 4px;font:700 24px/1.35 var(--title,var(--sans,system-ui));color:var(--ink,#222)}
  .ra p.sub{margin:0 0 16px;color:var(--muted,#6a6661);font-size:14px}
  .ra textarea{width:100%;min-height:120px;padding:14px;border:1px solid var(--line,#cccec8);border-radius:12px;
    background:#fff;color:var(--ink,#222);font:inherit;resize:vertical}
  .ra textarea:focus{outline:none;border-color:var(--ink,#222)}
  .ra .rows{display:flex;flex-wrap:wrap;gap:10px 14px;align-items:center;margin:12px 0}
  .ra select{padding:8px 12px;border:1px solid var(--line,#cccec8);border-radius:10px;font:inherit;background:#fff;color:var(--ink,#222);cursor:pointer}
  .ra label{display:inline-flex;align-items:center;gap:8px;font-size:14px;color:var(--muted,#555);min-width:0}
  .ra label.follow{cursor:pointer;user-select:none}
  .ra label.follow input{width:16px;height:16px;accent-color:var(--stem,#5F8F22)}
  .ra output{font:600 14px/1 var(--num,monospace);color:var(--muted,#555);min-width:2.6em;text-align:right}
  .ra button{padding:9px 16px;border:1px solid var(--line,#cccec8);border-radius:10px;background:#fff;color:var(--ink,#222);font:inherit;cursor:pointer;transition:background .15s,border-color .15s}
  .ra button:hover:not(:disabled){background:var(--soft,#eef0ea)}
  .ra button.go{background:var(--ink,#222);color:#fff;border-color:var(--ink,#222)}
  .ra button.go:hover:not(:disabled){background:var(--stem,#45403a);border-color:var(--stem,#45403a)}
  .ra button:disabled{opacity:.45;cursor:default}
  /* 自带 range 样式：不依赖宿主在拖动时更新 --p，切独立并实时填充，确保滑动可见可用 */
  .ra input[type=range]{-webkit-appearance:none;appearance:none;display:inline-block;width:140px;height:24px;margin:0;background:none;cursor:pointer;vertical-align:middle;--p:50%;--c:var(--ink,#222);--trk:var(--line,#D3DAC7)}
  .ra input[type=range]::-webkit-slider-runnable-track{height:6px;border-radius:3px;background:linear-gradient(to right,var(--c) var(--p),var(--trk) var(--p))}
  .ra input[type=range]::-moz-range-track{height:6px;border-radius:3px;background:linear-gradient(to right,var(--c) var(--p),var(--trk) var(--p))}
  .ra input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:20px;height:20px;margin-top:-7px;border:0;border-radius:10px;background:var(--c);box-shadow:0 1px 2px rgba(0,0,0,.2)}
  .ra input[type=range]::-moz-range-thumb{width:20px;height:20px;border:0;border-radius:10px;background:var(--c)}
  .ra input[type=range]:disabled{opacity:.4;cursor:default}
  /* 播放进度条 */
  .ra .progress{position:relative;height:6px;margin:14px 0 2px;border-radius:3px;background:var(--line,#e4e6e0);overflow:hidden}
  .ra .progress > i{position:absolute;left:0;top:0;bottom:0;width:0;background:var(--stem,#5F8F22);transition:width .12s linear}
  .ra .ptime{display:flex;justify-content:space-between;font:500 12px/1.5 var(--num,monospace);color:var(--muted,#888)}
  .ra .body{margin:12px 0 0;padding:14px 16px;border-radius:12px;background:#fff;border:1px solid var(--line,#e4e6e0);line-height:2;color:var(--ink,#222);max-height:min(58vh,520px);overflow-y:auto;scroll-behavior:smooth;position:relative}
  .ra .body .s{scroll-margin-top:8px}
  /* 开启跟随时 body 的三次弹力效果（仅作用于 #raBody 容器本身） */
  @keyframes raBounce{0%{transform:translateY(0)}18%{transform:translateY(-10px)}36%{transform:translateY(4px)}54%{transform:translateY(-6px)}72%{transform:translateY(2px)}88%{transform:translateY(-2px)}100%{transform:translateY(0)}}
  .ra .body.bounce{animation:raBounce .9s cubic-bezier(.36,.07,.19,.97) 1}
  @media (prefers-reduced-motion: reduce){.ra .body.bounce{animation:none}}
  .ra .s{transition:background .15s;border-radius:4px}
  .ra .s.on{background:var(--leaf,#ffe9a8);color:var(--ink,#201D1A)}
  .ra code{background:var(--soft,#e9ebe4);padding:1px 5px;border-radius:5px;font-size:13px}
  .ra .ra-status{min-height:18px;margin-top:8px;font-size:13px;color:var(--muted,#c62828)}
  .ra .ra-status.err{color:#c62828}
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
      <label class="follow"><input id="raFollow" type="checkbox">跟随朗读</label>
    </div>
    <div class="ra-status" id="raCaps" style="color:#6a6661"></div>
    <div class="progress" aria-hidden="true"><i id="raBar"></i></div>
    <div class="ptime"><span id="raCur">0:00</span><span id="raDur">–:––</span></div>
    <div class="body" id="raBody"></div>
    <div class="ra-status" id="raStatus" role="status"></div>
    <p class="sub" style="margin-top:14px">接入阅读器/插件：在网址后加 <code>?tts=local</code> 让一切 <code>window.speechSynthesis</code> 调用改走本地引擎。</p>`;
  const mount = () => (document.querySelector('footer') || document.body).before(sec);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();

  const $ = (id) => sec.querySelector('#' + id);
  function showStatus(msg) { const el = $('raStatus'); if (el) el.textContent = msg || ''; }
  // 参数读数实时更新
  // 让 range 轨道按当前值实时填充（--p），并不依赖宿主 JS，确保“滑块可见、可拖、有效”
  function fillRange(el){ if(!el) return; const min=+el.min||0, max=+el.max||100, v=+el.value; const pct=((v-min)/(max-min)*100); el.style.setProperty('--p', pct.toFixed(1)+'%'); }
  // —— 本地存储：保存语速/音高/声音/跟随等设置，刷新后恢复 ——
  const SETTINGS_KEY = ['readaloud','settings','v1'].join('.');
  function loadSettings() { try { return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch (e) { return {}; } }
  function saveSettings(patch) {
    try { const cur = loadSettings(); Object.assign(cur, patch); localStorage.setItem(SETTINGS_KEY, JSON.stringify(cur)); } catch (e) {}
  }
  const SAVED = loadSettings();
  // 先恢复 rate/pitch（在 bindReadouts 读数前写入，读数/轨道才会正确）
  if (SAVED.rate != null) { const r = $('raRate'); if (r) r.value = SAVED.rate; }
  if (SAVED.pitch != null) { const pp = $('raPitch'); if (pp) pp.value = SAVED.pitch; }
  (function bindReadouts(){
    const r=$('raRate'), rv=$('raRateVal'), p=$('raPitch'), pv=$('raPitchVal');
    if(r&&rv){ const upd=()=>{ rv.textContent=(+r.value).toFixed(1)+'×'; fillRange(r); }; r.addEventListener('input',()=>{ upd(); saveSettings({rate:+r.value}); }); upd(); }
    if(p&&pv){ const upd=()=>{ const v=+p.value; pv.textContent = Math.abs(v-1)<0.05?'原样':((v>1?'+':'')+((v-1)*12).toFixed(0)+'半音'); fillRange(p); }; p.addEventListener('input',()=>{ upd(); saveSettings({pitch:+p.value}); }); upd(); }
  })();
  const textEl = $('raText'), bodyEl = $('raBody'), voiceSel = $('raVoice'), rateEl = $('raRate');
  let followScroll = false;   // 是否“跟随朗读”自动滚动（默认关，避免劫持页面焦点/滚动）
  let lastHighlighted = null;  // 上次高亮的 span，避免同一句重复滚动
  const playBtn = $('raPlay'), pauseBtn = $('raPause'), stopBtn = $('raStop');
  const followChk = $('raFollow');
  if (followChk) {
    if (SAVED.follow != null) followChk.checked = !!SAVED.follow;   // 恢复保存的跟随开关
    followScroll = !!followChk.checked;
    followChk.addEventListener('change', () => {
      followScroll = followChk.checked;
      saveSettings({ follow: followScroll });
      if (followScroll) playBounce();   // 开启时触发容器弹力（仅在 body 上）
    });
  }

  ss.getVoices().forEach((v, i) => { const o = document.createElement('option'); o.value = v._id || v.voiceURI; o.textContent = v.name; voiceSel.appendChild(o); });
  // 恢复保存的声音（需在选项填充后）+ 变更时保存
  if (SAVED.voice && [...voiceSel.options].some((o) => o.value === SAVED.voice)) voiceSel.value = SAVED.voice;
  voiceSel.addEventListener('change', () => saveSettings({ voice: voiceSel.value }));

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
  // 高亮 + 跟随：完全对齐原项目 try.js 的 follow() 算法——
  // 用元素的 offsetTop/offsetLeft 相对容器计算，超出一屏(留 46px 余量)才滚，宽度超则横向居中。
  // 因为只在“当前句变化”时触发，暂停时没有新 progress/boundary，自然就不跟随了。
  function highlight(charIndex) {
    let active = null;
    for (const it of spans) { it.span.classList.remove('on'); if (charIndex >= it.start && charIndex < it.end) active = it.span; }
    if (!active) return;
    const changed = (active !== lastHighlighted);
    active.classList.add('on');
    lastHighlighted = active;
    // 跟随朗读 = 整页跟随：把当前高亮句滚到浏览器视口中部（若已在舒适区则不滚）。
    // 只在句子变化时执行；暂停时无新 progress，跟随自然停止。
    if (!followScroll || !changed) return;
    followTo(active);
  }
  // 整页滚动跟随：让 active 在视口中部附近。用 window.scrollTo 平滑滚动。
  // 切到下一句时：① 容器 #raBody 平滑滚到该行（约居中）；② 若该行/容器不在屏幕可视区，
  // 再让整页平滑滚到把它带入屏幕。最终高亮句同时落在“容器可视”和“屏幕可视”范围内。
  function followTo(active) {
    if (!bodyEl) return;
    // —— ① 容器内滚动：只做“最小必要滚动”，保证该行完整显示在容器可视区，绝不顶到底。
    //    行底超出容器底 -> 把行底贴到容器底(留 8px)；行顶高于容器顶 -> 行顶贴顶；否则不滚。
    const pad = 8;
    const lineTop = active.offsetTop;                 // 相对容器内容顶部（bodyEl 为 position:relative）
    const lineBottom = lineTop + active.offsetHeight;
    const viewTop = bodyEl.scrollTop;
    const viewBottom = viewTop + bodyEl.clientHeight;
    let targetInBody = viewTop;
    if (lineBottom > viewBottom - pad) targetInBody = lineBottom - bodyEl.clientHeight + pad;
    if (lineTop < viewTop + pad) targetInBody = lineTop - pad;
    targetInBody = Math.max(0, Math.min(bodyEl.scrollHeight - bodyEl.clientHeight, targetInBody));
    if (Math.abs(targetInBody - viewTop) > 1) {
      try { bodyEl.scrollTo({ top: targetInBody, behavior: 'smooth' }); }
      catch (e) { bodyEl.scrollTop = targetInBody; }
    }
    // —— ② 屏幕可见：容器整体(或该行)不在屏幕舒适区时，才整页补滚，把该行带入视口。——
    const vh = window.innerHeight || document.documentElement.clientHeight;
    const margin = 80;
    const rect = active.getBoundingClientRect();
    if (rect.top >= margin && rect.bottom <= vh - margin) return;   // 已在屏幕舒适可视区
    const targetY = window.pageYOffset + rect.top - margin;          // 只滚到刚好露出(留边距)，不居中不顶底
    const maxY = Math.max(0, (document.documentElement.scrollHeight || bodyEl.scrollHeight) - vh);
    const y = Math.max(0, Math.min(maxY, targetY));
    try { window.scrollTo({ top: y, behavior: 'smooth' }); }
    catch (e) { window.scrollTo(0, y); }
  }
  // 开启跟随时，#raBody 做三次弹力（仅容器自身，加类触发 CSS 动画后移除以便可重复）
  function playBounce() {
    if (!bodyEl) return;
    bodyEl.classList.remove('bounce');
    void bodyEl.offsetWidth;         // 强制回流以重启动画
    bodyEl.classList.add('bounce');
    setTimeout(() => bodyEl.classList.remove('bounce'), 1000);
  }

  let cur = null;
  function reset() { cur = null; lastHighlighted = null; playBtn.disabled = false; pauseBtn.disabled = true; stopBtn.disabled = true; pauseBtn.textContent = '暂停'; spans.forEach((s) => s.span.classList.remove('on')); if (typeof clearProgress === 'function') clearProgress(); }

  // —— 播放进度：用引擎真实的音频时长与播放位置（progress 事件）驱动，不再估算 ——
  const barEl = $('raBar'), curEl = $('raCur'), durEl = $('raDur');
  const fmt = (sec) => { if (!isFinite(sec) || sec < 0) sec = 0; sec = Math.round(sec); return Math.floor(sec/60) + ':' + String(sec%60).padStart(2,'0'); };
  function setProgressRatio(ratio) { ratio = Math.max(0, Math.min(1, ratio || 0)); if (barEl) barEl.style.width = (ratio*100).toFixed(2) + '%'; }
  function setProgressTime(elapsed, duration) {
    if (curEl) curEl.textContent = fmt(elapsed);
    if (durEl) durEl.textContent = fmt(duration);
    if (duration > 0) setProgressRatio(elapsed / duration);
  }
  function clearProgress() { if(barEl) barEl.style.width='0'; if(curEl) curEl.textContent='0:00'; if(durEl) durEl.textContent='–:––'; }

  playBtn.addEventListener('click', () => {
    const text = textEl.value.trim(); if (!text) return;
    renderSentences(text);
    const u = new SpeechSynthesisUtterance(text);
    const v = ss.getVoices().find((x) => (x._id || x.voiceURI) === voiceSel.value); if (v) u.voice = v;
    u.rate = parseFloat(rateEl.value) || 1;
    if (caps.pitch !== false) u.pitch = parseFloat($('raPitch').value) || 1;
    u.onboundary = (e) => highlight(e.charIndex || 0);
    // 真实进度：elapsed/duration 为引擎实际的播放秒数
    u.onprogress = (e) => { highlight(e.charIndex || 0); setProgressTime(e.elapsed || 0, e.duration || 0); };
    u.onstart = () => clearProgress();
    u.onend = () => { setProgressRatio(1); setTimeout(reset, 250); };
    u.onerror = reset;
    cur = u;
    clearProgress();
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
