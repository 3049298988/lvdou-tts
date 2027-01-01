#!/usr/bin/env node
// tts-server.mjs —— lvdou-tts 本地 TTS API 服务入口（ESM）
//
// 自定义端口与 URL（命令行参数优先，也可用环境变量）：
//   node web/tts-api/tts-server.mjs [--port 8137] [--host 0.0.0.0] [--root web] [--path /tts]
//   PORT=9000 HOST=0.0.0.0 PATH_PREFIX=/tts node web/tts-api/tts-server.mjs
//
//   --host 0.0.0.0 时对局域网开放，启动横幅会列出可访问的 IP URL。
//   --path /tts 把 API 与网页整体挂到子路径（如 http://ip:8000/tts/）。
//
// 同时提供：① 多协议 TTS API；② 静态托管 web 目录（离线网页 + API 同源，免 CORS）。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { adapter } from './adapter-lvdou.mjs';

const require = createRequire(import.meta.url);
const { createServer } = require('./tts-api-server.js');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
// 支持 --key value 与 --key=value 两种写法
const opt = (name, def) => {
  const i = args.indexOf('--' + name);
  if (i >= 0) return args[i + 1];
  const eq = args.find((a) => a.startsWith('--' + name + '='));
  if (eq) return eq.slice(name.length + 3);
  return def;
};
const PORT = Number(opt('port', process.env.PORT || 8137));
const HOST = opt('host', process.env.HOST || '127.0.0.1');
const ROOT = path.resolve(opt('root', process.env.ROOT || path.resolve(HERE, '..')));
// 子路径前缀：统一成 "/xxx"（无结尾斜杠），空则挂根
let PATH_PREFIX = (opt('path', process.env.PATH_PREFIX || '')).trim();
if (PATH_PREFIX && !PATH_PREFIX.startsWith('/')) PATH_PREFIX = '/' + PATH_PREFIX;
PATH_PREFIX = PATH_PREFIX.replace(/\/+$/, '');
if (PORT <= 0 || PORT > 65535) { console.error('端口无效: ' + PORT); process.exit(1); }

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.lvd': 'application/octet-stream',
  '.zg2u': 'application/octet-stream', '.ico': 'image/x-icon', '.png': 'image/png',
};

const api = createServer(adapter);

const stripPrefix = (p) => {
  if (!PATH_PREFIX) return p;
  if (p === PATH_PREFIX) return '/';
  if (p.startsWith(PATH_PREFIX + '/')) return p.slice(PATH_PREFIX.length);
  return p; // 非前缀的请求原样返回（下面会按 404/API 处理）
};
function serveStatic(req, res) {
  let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  rel = stripPrefix(rel);
  if (rel === '/') rel = '/index.html';
  const file = path.join(ROOT, path.normalize(rel).replace(/^(\.\.(\/|\\|$))+/, ''));
  if (!file.startsWith(ROOT)) { res.writeHead(403); res.end('forbidden'); return; }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(file).pipe(res);
  });
}

// API 路径前缀交给共享服务，其余走静态托管。
// 路由：/tts-api/ 下的脚本与任何带扩展名文件走静态；其余按 API 端点识别。
const API_PATHS = [
  /^\/v1\/audio\/speech$/,
  /^\/v1\/text:synthesize$/,
  /^\/v1\/text-to-speech\/[^/]+$/,
  /^\/v1\/voices$/, /^\/v1\/audio\/voices$/, /^\/voices$/,
  /^\/v1\/models$/, /^\/health$/,
  /^\/api\/tts$/, /^\/tts$/, /^\/edge-tts$/, /^\/speak$/,
  /^\/cognitiveservices\/v1$/, /^\/azure\/tts$/,
  /^\/tts\/cognitiveservices\/voices\/list$/,
];
const isApiPath = (p) => API_PATHS.some((re) => re.test(p));

const wantsJson = (req) => {
  const acc = (req.headers['accept'] || '').toLowerCase();
  if (acc.includes('application/json')) return true;
  try { return new URL(req.url, 'http://x').searchParams.get('format') === 'json'; } catch { return false; }
};
// 把去前缀后的 URL 回写给 req，供共享 API 服务按 /v1/... 识别
function dispatchApi(req, res) {
  const u = new URL(req.url, 'http://x');
  const stripped = stripPrefix(u.pathname);
  req.url = stripped + (u.search || '');
  return api.emit('request', req, res);
}
const server = http.createServer((req, res) => {
  const raw = new URL(req.url, 'http://x').pathname;
  const p = stripPrefix(raw);
  const hasExt = /\.[a-z0-9]+$/i.test(p);
  const isAsset = p.startsWith('/tts-api/') || hasExt;

  // 真正的静态文件（带扩展名 / tts-api 资源）永远走静态
  if (isAsset) return serveStatic(req, res);
  // API 端点
  if (isApiPath(p)) return dispatchApi(req, res);
  // 根路径：内容协商——API 客户端(Accept: json 或 ?format=json)拿概览 JSON，浏览器拿 index.html
  if (p === '/' || p === '') {
    if (req.method === 'POST' || wantsJson(req)) return dispatchApi(req, res);
    return serveStatic(req, res);   // 浏览器 -> index.html
  }
  // 其余交给 API（/v1 /help 等概览类）或静态 404
  return dispatchApi(req, res);
});


server.on('error', (e) => {
  console.error('\n启动失败：' + (e.code === 'EADDRINUSE' ? `端口 ${PORT} 已被占用，请用 --port 换一个` : e.message) + '\n');
  process.exit(1);
});
server.listen(PORT, HOST, () => {
  const os = require('node:os');
  const prefix = PATH_PREFIX;
  const hosts = [];
  if (HOST === '0.0.0.0' || HOST === '::') {
    hosts.push('127.0.0.1');
    for (const list of Object.values(os.networkInterfaces())) for (const it of list || []) {
      if (it.family === 'IPv4' && !it.internal) hosts.push(it.address);
    }
  } else hosts.push(HOST);
  const urls = [...new Set(hosts)].map((h) => `http://${h}:${PORT}${prefix}`);
  console.log(`\n  绿豆 TTS 本地服务已启动（端口 ${PORT}${prefix ? '，路径 ' + prefix : ''}）`);
  urls.forEach((u, i) => console.log(`  ${i === 0 ? '网页     ' : '         '} ${u}/`));
  console.log(`  API 基址  ${urls[0]}  (OpenAI/Azure/Google/ElevenLabs/edge-tts 兼容)`);
  console.log(`  声音列表  ${urls[0]}/v1/voices\n`);
});
