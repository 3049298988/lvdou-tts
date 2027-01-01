# 本地 TTS 接口（听书 / 网页阅读）

给本项目的离线语音引擎加一套**本地 TTS 接口**，主要面向**听书 / 网页阅读**场景，同时
兼容常见云 TTS 服务的 HTTP 协议。绿豆（lvdou-tts）与芝麻（zhima-tts）**共用同一套基座**，
只有引擎适配器不同。

## 一、听书 / 网页阅读：Web Speech API 兼容层

阅读器、划词朗读脚本、听书插件通常调用浏览器的 `window.speechSynthesis`（Web Speech API）。
本目录提供一个**同形的本地实现**，把它接到离线引擎上：

```
speech-synth-shim.js      # 核心：SpeechSynthesis 同形封装（speak/cancel/pause/resume/getVoices + 事件）
speech-engine-lvdou.js    # 绿豆引擎桥（把 engine.js 包成 synthesize）
speech-engine-zhima.js    # 芝麻引擎桥（把 WASM 合成包成 synthesize）
readaloud-panel.js        # 页面内朗读面板 + 可选接管 window.speechSynthesis
```

### 直接接入（推荐给阅读器/插件）

在网址后加 `?tts=local`，页面就会接管 `window.speechSynthesis`，任何依赖 Web Speech API
的阅读器/朗读插件自动改用离线引擎，无需改插件代码：

```
https://<你的站点>/?tts=local
```

### 编程接入

```html
<script src="./tts-api/speech-synth-shim.js"></script>
<script type="module">
  import { engine } from './tts-api/speech-engine-lvdou.js'; // 或 speech-engine-zhima.js
  const speech = TTSSpeech.create(engine);

  const u = new SpeechSynthesisUtterance('第一段。第二段！长文本会自动按句排队。');
  u.rate = 1.2;                                  // 语速 0.5–2
  u.onboundary = (e) => highlight(e.charIndex);  // 逐句/词边界，用于高亮跟读
  u.onend = () => console.log('读完');
  speech.speak(u);

  // 听书控制
  speech.pause(); speech.resume(); speech.cancel();
  speech.getVoices();                            // 声音列表
</script>
```

- 长文本自动按 `。！？；！?` 与换行断句，逐句合成播放。
- `boundary` 事件的 `charIndex` 指向整段文本中的字符位置，便于逐句高亮。
- `cancel()` 会中断当前播放并触发该 utterance 的 `error`（`error: 'canceled'`）。
- 绿豆支持 `rate`、`pitch` 原生气质旋钮；芝麻引擎无变速参数，`rate` 通过重采样实现。

## 参数模型（语速 / 音高 / 音量）

朗读接口对外只暴露三项，含义与两引擎的映射如下（**显式规则，不再靠猜**）：

| 参数 | 范围 | 含义 | 绿豆(lvdou) | 芝麻(zhima) |
|---|---|---|---|---|
| `rate` | 0.5–2（默认 1） | 语速，1=原速 | 映射引擎原生 `speed` | 引擎不支持原生变速 → 用 **OLA 变速不变调**（保持音高）|
| `pitch` | 0.5–2（默认 1） | 音高，1=原样 | 映射半音偏移 `(pitch-1)*12`，叠加到声音自身 pitch | **不支持**（改了会变调）→ 面板自动隐藏该控件 |
| `volume` | 0–1（默认 1） | 播放音量 | WebAudio 播放端增益，不参与合成 | 同左 |

引擎通过 `engine.caps` 声明支持能力（`{rate,pitch,volume}`），朗读面板据此**自动禁用/隐藏不支持的控件**并在面板上显示"参数支持"说明。
两引擎语义差异（芝麻变速、无音高）由 `caps` + `note` 显式表达，避免误用。

## 二、HTTP API 服务（可选后端）

若希望作为**独立的本地 TTS 服务**给其它程序用（听书 App、命令行、其它语言），启动带
多协议兼容的 HTTP 服务：

```bash
# 默认：绿豆 8137 / 芝麻 8080，仅本机
node web/tts-api/tts-server.mjs

# 自定义端口 / 监听地址 / 子路径（参数优先，也支持环境变量 PORT/HOST/PATH_PREFIX）
node web/tts-api/tts-server.mjs --port 9000 --host 0.0.0.0 --path /tts
PORT=9000 HOST=0.0.0.0 PATH_PREFIX=/tts node web/tts-api/tts-server.mjs
```
- `--host 0.0.0.0` 对局域网开放，启动横幅会列出可访问的 IP URL。
- `--path /tts` 把 API 与网页整体挂到子路径（如 `http://ip:9000/tts/`、`http://ip:9000/tts/v1/audio/speech`）。
- 端口被占用会提示并用 `--port` 更换。

同一套路由**兼容**以下常见 TTS 服务，客户端只需把 baseURL 指向本服务：

| 场景 | 方法/路径 | 说明 |
|---|---|---|
| OpenAI 兼容 | `POST /v1/audio/speech` | JSON `{input,voice,model,response_format,speed}` → 音频二进制 |
| Google Cloud TTS | `POST /v1/text:synthesize` | `{input:{text\|ssml},voice,audioConfig}` → `{audioContent:base64}`（LINEAR16 带 WAV 头）|
| Azure 语音 | `POST /cognitiveservices/v1` | 请求体为 SSML；`X-Microsoft-OutputFormat` 控制格式（riff→wav / audio…mp3→mp3）|
| ElevenLabs | `POST /v1/text-to-speech/:voice_id` | `{text}`，`?output_format=mp3_44100_128\|pcm_16000\|wav_…` |
| edge-tts / 通用 | `GET /api/tts?text=&voice=&format=&speed=` | 最简 GET，返回音频 |
| 简易 | `GET/POST /speak?text=` | 同上 |
| 声音列表 | `GET /v1/voices`、`GET /tts/cognitiveservices/voices/list`（Azure 形状）| — |
| 健康/能力 | `GET /health`、`GET /` | — |

示例：

```bash
# OpenAI 风格
curl -X POST http://127.0.0.1:8137/v1/audio/speech \
  -H 'Content-Type: application/json' \
  -d '{"input":"你好，世界","voice":"alloy","response_format":"wav"}' -o out.wav

# 通用 GET
curl 'http://127.0.0.1:8137/api/tts?text=%E4%BD%A0%E5%A5%BD&format=wav' -o out.wav
```

- 输出音频：`wav`、`pcm` 无损直出（引擎为单声道 24 kHz）。`mp3/aac/opus/ogg/flac` 需外部
  编码器；未配置时自动降级为 `wav`，并在响应头 `X-TTS-Note` 说明。
- 声音参数为各厂商占位符（`alloy/nova/zh-CN-XiaoxiaoNeural…`）时会归一到引擎第一个声音。
- 服务同时静态托管 `web/` 目录，网页与 API 同源。

### 概览与自测

- `GET /?format=json`（或请求头 `Accept: application/json`）返回 API 概览 JSON；
  浏览器直接访问 `/` 仍返回离线网页 `index.html`（内容协商，二者不冲突）。
  也可用 `GET /v1`、`GET /help` 取概览。
- 并发安全：WASM 引擎单实例共享内存，服务端对合成做了**串行锁**，多请求并发不会串音。
- 回归自测：`node web/tts-api/selftest.mjs`（默认测 8137/8080，或传单个 baseURL）。

## 三、浏览器端 HTTP 客户端

`tts-api.js` 提供浏览器端统一客户端 `TTSC`，可对接本服务或任意上述云服务：

```html
<script src="./tts-api/tts-api.js"></script>
<script>
  const tts = new TTSC({ baseURL: 'http://127.0.0.1:8137', protocol: 'openai' });
  tts.speak('你好，世界');           // 合成并播放
  tts.synthesize('你好').then(b => {}); // 拿到 audio Blob
</script>
```

## 文件一览

| 文件 | 作用 |
|---|---|
| `speech-synth-shim.js` | Web Speech API 同形朗读层（听书核心）|
| `speech-engine-lvdou.js` / `speech-engine-zhima.js` | 各引擎桥 |
| `readaloud-panel.js` | 网页朗读面板 + `?tts=local` 接管 |
| `tts-api-core.js` | HTTP 基座：协议无关核心（参数归一、WAV 编码、SSML 解析）|
| `tts-api-server.js` | HTTP 基座：多协议路由（OpenAI/Azure/Google/ElevenLabs/edge-tts）|
| `adapter-lvdou.mjs` / `adapter-zhima.mjs` | 各引擎的 Node 适配器 |
| `tts-server.mjs` | 启动入口（HTTP 服务 + 静态托管）|
| `tts-api.js` | 浏览器端统一 HTTP 客户端 |
| `demo-panel.js` | 页面内 HTTP API 试听面板 |

> 两个项目的 `tts-api-core.js`、`tts-api-server.js`、`speech-synth-shim.js`、`tts-api.js`、
> `readaloud-panel.js`、`demo-panel.js`、`README.md` **完全相同**，只是引擎桥/适配器/入口不同。
