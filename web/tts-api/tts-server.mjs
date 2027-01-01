#!/usr/bin/env node
// tts-server.mjs —— lvdou-tts 本地 TTS API 服务入口（ESM）
//
//   node web/tts-api/tts-server.mjs [--port 8137] [--host 127.0.0.1] [--root web]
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
const opt = (name, def) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : def; };
const PORT = Number(opt('port', process.env.PORT || 8137));
const HOST = opt('host', process.env.HOST || '127.0.0.1');
const ROOT = path.resolve(opt('root', path.resolve(HERE, '..')));

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.lvd': 'application/octet-stream',
  '.zg2u': 'application/octet-stream', '.ico': 'image/x-icon', '.png': 'image/png',
};

const api = createServer(adapter);

function serveStatic(req, res) {
  let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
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
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const hasExt = /\.[a-z0-9]+$/i.test(p);
  const isAsset = p.startsWith('/tts-api/') || hasExt;

  // 真正的静态文件（带扩展名 / tts-api 资源）永远走静态
  if (isAsset) return serveStatic(req, res);
  // API 端点
  if (isApiPath(p)) return api.emit('request', req, res);
  // 根路径：内容协商——API 客户端(Accept: json 或 ?format=json)拿概览 JSON，浏览器拿 index.html
  if (p === '/' || p === '') {
    if (req.method === 'POST' || wantsJson(req)) return api.emit('request', req, res);
    return serveStatic(req, res);   // 浏览器 -> index.html
  }
  // 其余交给 API（/v1 /help 等概览类）或静态 404
  return api.emit('request', req, res);
});


server.listen(PORT, HOST, () => {
  console.log(`\n  绿豆 TTS 本地服务已启动`);
  console.log(`  网页      http://${HOST}:${PORT}/`);
  console.log(`  API 基址  http://${HOST}:${PORT}/  (OpenAI/Azure/Google/ElevenLabs/edge-tts 兼容)`);
  console.log(`  声音列表  http://${HOST}:${PORT}/v1/voices\n`);
});
