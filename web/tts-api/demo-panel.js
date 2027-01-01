// demo-panel.js —— 离线网页里的「本地 TTS HTTP API」测试面板
//   <script src="./tts-api/tts-api.js"></script>
//   <script src="./tts-api/demo-panel.js"></script>
// 功能：跨协议试听 / 语速 / 下载 WAV / 自定义 baseURL / API Key / 响应头与错误详情。
(function () {
  'use strict';
  if (typeof document === 'undefined') return;

  const css = `
  /* 复用宿主 CSS 变量贴合原站 UI（绿豆=绿/芝麻=金），带 fallback */
  .ttsapi{margin:72px auto;max-width:860px;padding:26px 28px 22px;border-radius:16px;
    background:var(--soft,#f6f7f4);border:1px solid var(--line,#e4e6e0);
    font:15px/1.6 var(--sans,system-ui,sans-serif);color:var(--ink,#222)}
  .ttsapi h2{margin:0 0 4px;font:700 24px/1.35 var(--title,var(--sans,system-ui));color:var(--ink,#222)}
  .ttsapi p.sub{margin:0 0 16px;color:var(--muted,#6a6661);font-size:14px}
  .ttsapi .row{display:flex;flex-wrap:wrap;gap:10px 12px;align-items:center;margin-bottom:10px}
  .ttsapi input[type=text],.ttsapi input[type=password]{flex:1 1 220px;min-width:0;padding:9px 12px;border:1px solid var(--line,#cccec8);border-radius:10px;background:#fff;color:var(--ink,#222);font:inherit}
  .ttsapi input[type=text]:focus,.ttsapi input[type=password]:focus{outline:none;border-color:var(--ink,#222)}
  .ttsapi select,.ttsapi button{padding:9px 12px;border:1px solid var(--line,#cccec8);border-radius:10px;background:#fff;color:var(--ink,#222);font:inherit;cursor:pointer;transition:background .15s}
  .ttsapi button:hover:not(:disabled){background:var(--soft,#eef0ea)}
  .ttsapi button.go{background:var(--ink,#222);color:#fff;border-color:var(--ink,#222)}
  .ttsapi button.go:hover:not(:disabled){background:var(--stem,#45403a)}
  .ttsapi button:disabled{opacity:.45;cursor:default}
  .ttsapi label{font-size:14px;color:var(--muted,#444);display:inline-flex;align-items:center;gap:6px}
  .ttsapi output{font:600 13px/1 var(--num,monospace);color:var(--muted,#555);min-width:2.6em;text-align:right}
  /* range 自带样式 + --p 实时填充，保证可拖可见 */
  .ttsapi input[type=range]{-webkit-appearance:none;appearance:none;display:inline-block;width:130px;height:24px;margin:0;background:none;cursor:pointer;vertical-align:middle;--p:33%;--c:var(--ink,#222);--trk:var(--line,#D3DAC7)}
  .ttsapi input[type=range]::-webkit-slider-runnable-track{height:6px;border-radius:3px;background:linear-gradient(to right,var(--c) var(--p),var(--trk) var(--p))}
  .ttsapi input[type=range]::-moz-range-track{height:6px;border-radius:3px;background:linear-gradient(to right,var(--c) var(--p),var(--trk) var(--p))}
  .ttsapi input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:20px;height:20px;margin-top:-7px;border:0;border-radius:10px;background:var(--c);box-shadow:0 1px 2px rgba(0,0,0,.2)}
  .ttsapi input[type=range]::-moz-range-thumb{width:20px;height:20px;border:0;border-radius:10px;background:var(--c)}
  .ttsapi code{background:var(--soft,#e9ebe4);padding:1px 5px;border-radius:5px;font-size:13px}
  .ttsapi .status{font-size:13px;color:var(--muted,#6a6661);min-height:20px;margin-top:4px;white-space:pre-wrap}
  .ttsapi .status.err{color:#c62828}
  .ttsapi .status.ok{color:var(--stem,#2e7d32)}
  .ttsapi ul{margin:8px 0 0;padding-left:18px;font-size:13px;color:var(--muted,#555)}
  .ttsapi .hint{font-size:12.5px;color:var(--muted,#8a867f);margin:2px 0 8px}
  .ttsapi details{font-size:13px;color:var(--muted,#555);margin-top:8px}
  .ttsapi details summary{cursor:pointer;color:var(--muted,#6a6661)}
  .ttsapi details pre{margin:6px 0 0;padding:10px;background:var(--soft,#eef0ea);border-radius:8px;overflow:auto;max-height:180px;font-size:12px}
  /* 合成/播放进度条 */
  .ttsapi .progress{position:relative;height:6px;margin:10px 0 6px;border-radius:3px;background:var(--line,#e4e6e0);overflow:hidden}
  .ttsapi .progress > i{position:absolute;left:0;top:0;bottom:0;width:0;background:var(--stem,#5F8F22);transition:width .1s linear}
  `;
  const style = document.createElement('style'); style.textContent = css; document.head.appendChild(style);

  const sec = document.createElement('section');
  sec.className = 'ttsapi';
  sec.innerHTML = `
    <h2>本地 TTS HTTP API · 测试面板</h2>
    <p class="sub">离线引擎同时提供多协议 HTTP API，改 baseURL 即可接入（OpenAI / Azure / Google / ElevenLabs / edge-tts 兼容）。</p>
    <div class="row">
      <input id="ttsapiBase" type="text" placeholder="baseURL（留空=同源）">
      <input id="ttsapiKey" type="password" placeholder="API Key（可选，仅透传）">
    </div>
    <div class="row">
      <input id="ttsapiText" type="text" value="你好，这是一段本地语音合成演示。">
    </div>
    <div class="row">
      <select id="ttsapiProto">
        <option value="openai">OpenAI /v1/audio/speech</option>
        <option value="google">Google /v1/text:synthesize</option>
        <option value="azure">Azure SSML</option>
        <option value="elevenlabs">ElevenLabs</option>
        <option value="edge">edge-tts GET /api/tts</option>
      </select>
      <select id="ttsapiVoice"><option>加载中…</option></select>
      <label>语速 <input id="ttsapiRate" type="range" min="0.5" max="2" step="0.1" value="1"><output id="ttsapiRateVal">1.0×</output></label>
      <button id="ttsapiGo" class="go" disabled>合成并播放</button>
      <button id="ttsapiDl" disabled>下载 WAV</button>
    </div>
    <div class="hint" id="ttsapiHint"></div>
    <div class="progress" aria-hidden="true"><i id="ttsapiBar"></i></div>
    <div class="status" id="ttsapiStatus">正在探测本地 API 服务…</div>
    <details><summary>端点与响应头详情</summary><ul id="ttsapiEp"></ul><pre id="ttsapiHeaders"></pre></details>`;
  const mount = () => (document.querySelector('footer') || document.body).before(sec);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();

  const $ = (id) => sec.querySelector('#' + id);
  let tts = null, ready = false, lastBlob = null;
  const baseOf = () => ($('ttsapiBase').value.trim().replace(/\/+$/, '')) || location.origin;

  const HINTS = {
    openai: 'OpenAI：POST /v1/audio/speech，JSON {input,voice,response_format,speed}',
    google: 'Google：POST /v1/text:synthesize，返回 {audioContent: base64}（LINEAR16 带 WAV 头）',
    azure: 'Azure：POST /cognitiveservices/v1，请求体为 SSML，X-Microsoft-OutputFormat 控制格式',
    elevenlabs: 'ElevenLabs：POST /v1/text-to-speech/:voice_id，?output_format=mp3_…/pcm_…/wav_…',
    edge: 'edge-tts：GET /api/tts?text=&voice=&format=&speed=，直接返回音频',
  };
  function refreshHint() { $('ttsapiHint').textContent = HINTS[$('ttsapiProto').value] || ''; }
  $('ttsapiProto').addEventListener('change', refreshHint);
  function fillRange(el){ if(!el) return; const min=+el.min||0,max=+el.max||100,v=+el.value; el.style.setProperty('--p', (((v-min)/(max-min))*100).toFixed(1)+'%'); }
  $('ttsapiRate').addEventListener('input', () => { $('ttsapiRateVal').textContent = (+$('ttsapiRate').value).toFixed(1) + '×'; fillRange($('ttsapiRate')); });
  fillRange($('ttsapiRate'));
  $('ttsapiBase').addEventListener('change', () => probe());

  function makeClient() {
    const base = baseOf();
    const headers = {};
    const key = $('ttsapiKey').value.trim();
    if (key) headers['Authorization'] = 'Bearer ' + key;
    return new window.TTSC({ baseURL: base, protocol: $('ttsapiProto').value, headers });
  }

  async function probe() {
    if (!window.TTSC) { setStatus('缺少 tts-api.js', 'err'); return; }
    setStatus('正在探测 ' + baseOf() + ' …');
    try { tts = makeClient(); }
    catch (e) { setStatus('无法创建 TTS 客户端：' + (e.message || e), 'err'); return; }
    try {
      const voices = await tts.voices();
      const sel = $('ttsapiVoice'); sel.innerHTML = '';
      voices.forEach((v) => { const o = document.createElement('option'); o.value = v.id; o.textContent = v.name || v.id; sel.appendChild(o); });
      ready = true; $('ttsapiGo').disabled = false;
      setStatus('本地 API 已就绪（' + baseOf() + '）', 'ok');
      try {
        const info = await (await fetch(baseOf() + '/')).json();
        const ul = $('ttsapiEp'); ul.innerHTML = '';
        (info.endpoints || []).forEach((e) => { const li = document.createElement('li'); li.innerHTML = '<code>' + String(e).replace(/</g, '&lt;') + '</code>'; ul.appendChild(li); });
      } catch (e) {}
    } catch (e) {
      setStatus('未检测到本地 API（' + baseOf() + '）。请运行 node web/tts-api/tts-server.mjs 后刷新，或在上面填写其它 baseURL。', 'err');
    }
  }
  function setStatus(msg, cls) { const s = $('ttsapiStatus'); s.textContent = msg; s.className = 'status' + (cls ? ' ' + cls : ''); }
  // 进度条：ratio=数值(0..1) 定位；null=不确定态(来回动画)
  let barTimer = null;
  function setBar(ratio) {
    const bar = $('ttsapiBar'); if (!bar) return;
    if (barTimer) { clearInterval(barTimer); barTimer = null; }
    if (ratio === null) {
      let d = 0, dir = 1;
      bar.style.width = '10%';
      barTimer = setInterval(() => { d += dir * 6; if (d > 80) dir = -1; if (d < 8) dir = 1; bar.style.width = d + '%'; }, 90);
    } else {
      bar.style.width = Math.max(0, Math.min(1, ratio)) * 100 + '%';
    }
  }
  function showHeaders(obj) { $('ttsapiHeaders').textContent = obj ? JSON.stringify(obj, null, 2) : ''; }

  async function run(downloadOnly) {
    if (!ready) return;
    const text = $('ttsapiText').value.trim(); if (!text) { setStatus('请输入文字', 'err'); return; }
    const go = $('ttsapiGo'), dl = $('ttsapiDl');
    go.disabled = dl.disabled = true;
    setStatus('合成中…');
    const proto = $('ttsapiProto').value;
    const voice = $('ttsapiVoice').value;
    const speed = parseFloat($('ttsapiRate').value) || 1;
    try {
      tts = makeClient();
      const t0 = performance.now();
      setBar(null); // 合成中：进入不确定态
      const blob = await tts.synthesize(text, { protocol: proto, voice, speed, format: 'wav' });
      lastBlob = blob;
      const ms = Math.round(performance.now() - t0);
      showHeaders({ protocol: proto, voice, speed, bytes: blob.size, mime: blob.type, ms });
      dl.disabled = false;
      if (!downloadOnly) {
        const url = URL.createObjectURL(blob);
        const a = new Audio(url);
        // 播放进度按音频时长推进
        if (isFinite(a.duration) && a.duration > 0) { a.addEventListener('timeupdate', () => setBar(a.currentTime / a.duration)); }
        a.onended = () => { setBar(1); URL.revokeObjectURL(url); };
        a.onloadedmetadata = () => setBar(0);
        await a.play().catch(() => {});
      } else { setBar(1); }
      setStatus('完成（' + proto + '，' + blob.size + ' 字节，' + ms + ' ms）', 'ok');
    } catch (e) {
      setStatus('失败：' + (e.message || e), 'err');
      showHeaders({ error: String(e.message || e) });
    } finally { go.disabled = false; }
  }

  $('ttsapiGo').addEventListener('click', () => run(false));
  $('ttsapiDl').addEventListener('click', () => {
    if (!lastBlob) { run(true); return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(lastBlob); a.download = 'tts.wav'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  refreshHint();
  probe();
})();
