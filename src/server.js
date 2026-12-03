'use strict';
// Real-time dashboard. A small local HTTP server that pushes every change to
// the browser over Server-Sent Events the moment it lands on disk: state.json
// for the board, events.jsonl for the activity feed. Nothing is republished
// and nothing polls on a timer in the browser.
//
// Every route except /health needs the per-install token in the URL, because
// --lan mode makes the page reachable from the local network.

const fs = require('fs');
const os = require('os');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const store = require('./store');

const DEFAULT_PORT = 7420;
const INITIAL_EVENTS = 300;
const SAFETY_POLL_MS = 1000; // fs.watch can miss events on some filesystems
const PAGE = path.join(__dirname, 'dashboard.html');

function lanAddress() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) return a.address;
  }
  return '127.0.0.1';
}

function statOrNull(file) {
  try { return fs.statSync(file); } catch { return null; }
}

function createServer({ p = store.paths(), token }) {
  const clients = new Set();
  let eventsOffset = (statOrNull(p.events) || { size: 0 }).size;
  let stateMtime = (statOrNull(p.state) || { mtimeMs: 0 }).mtimeMs;

  function send(res, type, data) {
    res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  }
  function broadcast(type, data) {
    for (const res of clients) send(res, type, data);
  }

  function check() {
    const st = statOrNull(p.state);
    if (st && st.mtimeMs !== stateMtime) {
      stateMtime = st.mtimeMs;
      broadcast('state', store.readState(p));
    }
    const ev = statOrNull(p.events);
    if (ev && ev.size < eventsOffset) eventsOffset = 0; // log was truncated
    if (ev && ev.size > eventsOffset) {
      const fd = fs.openSync(p.events, 'r');
      const buf = Buffer.alloc(ev.size - eventsOffset);
      fs.readSync(fd, buf, 0, buf.length, eventsOffset);
      fs.closeSync(fd);
      // Only consume whole lines; a half-written line waits for the next check.
      const text = buf.toString('utf8');
      const end = text.lastIndexOf('\n') + 1;
      eventsOffset += Buffer.byteLength(text.slice(0, end));
      for (const line of text.slice(0, end).split('\n').filter(Boolean)) {
        try { broadcast('event', JSON.parse(line)); } catch { /* skip a corrupt line */ }
      }
    }
  }

  fs.mkdirSync(p.home, { recursive: true });
  const watcher = fs.watch(p.home, () => check());
  const timer = setInterval(check, SAFETY_POLL_MS);
  const heartbeat = setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 15_000);

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/health') return res.end('ok');
    if (url.searchParams.get('t') !== token) {
      res.statusCode = 403;
      return res.end('forbidden: open the URL that `warden dashboard` printed');
    }
    if (url.pathname === '/') {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      return res.end(fs.readFileSync(PAGE));
    }
    if (url.pathname === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      send(res, 'snapshot', { state: store.readState(p), events: store.readEvents(p, INITIAL_EVENTS) });
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    res.statusCode = 404;
    res.end('not found');
  });
  server.on('close', () => { watcher.close(); clearInterval(timer); clearInterval(heartbeat); });
  return server;
}

function listen(server, host, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve(server.address().port));
  });
}

// Foreground server, used by the detached daemon. Records where it is in
// server.json so `warden dashboard` can find it again.
async function serve({ lan = false, port = DEFAULT_PORT, p = store.paths() } = {}) {
  const previous = store.readJson(p.server, {});
  const token = previous.token || crypto.randomBytes(12).toString('hex');
  const server = createServer({ p, token });
  const host = lan ? '0.0.0.0' : '127.0.0.1';
  let bound;
  try {
    bound = await listen(server, host, port);
  } catch (err) {
    if (err.code !== 'EADDRINUSE') throw err;
    bound = await listen(server, host, 0);
  }
  const shownHost = lan ? lanAddress() : '127.0.0.1';
  const info = { pid: process.pid, lan, port: bound, token, url: `http://${shownHost}:${bound}/?t=${token}` };
  store.writeAtomic(p.server, JSON.stringify(info, null, 2));
  return { server, info };
}

function healthy(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/health', timeout: 1000 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

// Start the daemon if it is not already running (in the requested mode) and
// return its URL. Safe to call every time a Warden session starts.
async function ensureServer({ lan = false, p = store.paths(), entry }) {
  const info = store.readJson(p.server, null);
  if (info && alive(info.pid) && info.lan === lan && await healthy(info.port)) return info;
  if (info && alive(info.pid)) { try { process.kill(info.pid); } catch { /* already gone */ } }

  const startedAfter = Date.now();
  const child = spawn(process.execPath, [entry, 'serve', ...(lan ? ['--lan'] : [])], {
    detached: true, stdio: 'ignore', env: process.env,
  });
  child.unref();
  for (let i = 0; i < 50; i++) {
    await new Promise((r) => setTimeout(r, 100));
    const st = statOrNull(p.server);
    const fresh = st && st.mtimeMs >= startedAfter - 5;
    const next = fresh && store.readJson(p.server, null);
    if (next && next.pid === child.pid && await healthy(next.port)) return next;
  }
  throw new Error('dashboard server did not start; run `warden serve` in a terminal to see why');
}

module.exports = { createServer, serve, ensureServer, healthy, DEFAULT_PORT };
