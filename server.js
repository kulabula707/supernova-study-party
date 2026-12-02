// Supernova Study Party server: serves the game and runs multiplayer rooms.
// Plain Node.js (v18+), no packages to install, no Claude. Run: node server.js
// Realtime uses long-polling, which works through tunnels, proxies and free hosts.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = +process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const MAX_BODY = 8 * 1024, MAX_PEERS = 12, MAX_ROOMS = 1000;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

// rooms: name -> Map(peerId -> {token, presence, queue, seq, wait, seen, timer})
const rooms = new Map();
const tokens = new Map(); // token -> {room, peer}
const rid = n => crypto.randomBytes(n).toString('hex');
const POLL_MS = 25000, IDLE_MS = 40000, QUEUE_MAX = 300;

function deliver(p, event, data) {
  p.seq++; p.queue.push({ seq: p.seq, event, data }); if (p.queue.length > QUEUE_MAX) p.queue.shift();
  if (p.wait) { const w = p.wait; p.wait = null; clearTimeout(w.timer); flush(p, w.res, w.after); }
}
function flush(p, res, after) { json(res, 200, { events: p.queue.filter(e => e.seq > after) }); }
function broadcast(name, event, data) { const r = rooms.get(name); if (r) for (const p of r.values()) deliver(p, event, data); }
function peerList(name) { const r = rooms.get(name); return r ? [...r].map(([peer, p]) => ({ peer, presence: p.presence })) : []; }
function pushPeers(name) { broadcast(name, 'peers', peerList(name)); }
function drop(name, peer) {
  const r = rooms.get(name); if (!r) return; const p = r.get(peer); if (!p) return;
  if (p.wait) { clearTimeout(p.wait.timer); json(p.wait.res, 200, { events: [] }); }
  clearTimeout(p.timer); tokens.delete(p.token); r.delete(peer);
  if (!r.size) rooms.delete(name); else pushPeers(name);
}
function touch(name, peer, p) { clearTimeout(p.timer); p.timer = setTimeout(() => drop(name, peer), IDLE_MS); }

function json(res, code, obj) { if (res.writableEnded || res.destroyed) return; res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); }
function body(req) {
  return new Promise((ok, bad) => {
    let n = 0; const chunks = [];
    req.on('data', c => { n += c.length; if (n > MAX_BODY) { bad(new Error('too big')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { ok(JSON.parse(Buffer.concat(chunks).toString() || '{}')); } catch (e) { bad(e); } });
    req.on('error', bad);
  });
}
const roomOk = s => typeof s === 'string' && /^[a-z0-9][a-z0-9_.-]{0,47}$/.test(s);
const topicOk = s => typeof s === 'string' && /^[a-z][a-z0-9_.-]{0,47}$/.test(s);

async function api(req, res, url) {
  if (url.pathname === '/api/ping') return json(res, 200, { ok: true, game: 'supernova-study-party' });
  if (url.pathname === '/api/poll' && req.method === 'GET') {
    const t = tokens.get(url.searchParams.get('token') || ''); if (!t) return json(res, 401, { error: 'unknown token' });
    const p = rooms.get(t.room).get(t.peer); const after = +url.searchParams.get('after') || 0;
    touch(t.room, t.peer, p);
    if (p.wait) { clearTimeout(p.wait.timer); json(p.wait.res, 200, { events: [] }); p.wait = null; }
    if (p.queue.some(e => e.seq > after)) return flush(p, res, after);
    const w = { res, after, timer: setTimeout(() => { if (p.wait === w) { p.wait = null; flush(p, res, after); } }, POLL_MS) };
    p.wait = w; req.on('close', () => { if (p.wait === w) { clearTimeout(w.timer); p.wait = null; } });
    return;
  }
  if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
  let b; try { b = await body(req); } catch (e) { return json(res, 400, { error: 'bad body' }); }
  if (url.pathname === '/api/join') {
    if (!roomOk(b.room)) return json(res, 400, { error: 'bad room name' });
    const old = b.resume && tokens.get(b.resume);
    if (old && old.room === b.room) { const p = rooms.get(old.room).get(old.peer); touch(old.room, old.peer, p); return json(res, 200, { peer: old.peer, token: p.token, seq: p.seq }); }
    let r = rooms.get(b.room);
    if (!r) { if (rooms.size >= MAX_ROOMS) return json(res, 503, { error: 'server full' }); r = new Map(); rooms.set(b.room, r); }
    if (r.size >= MAX_PEERS) return json(res, 403, { error: 'room full' });
    const peer = rid(8), p = { token: rid(16), presence: {}, queue: [], seq: 0, wait: null, timer: null };
    r.set(peer, p); tokens.set(p.token, { room: b.room, peer }); touch(b.room, peer, p); pushPeers(b.room);
    return json(res, 200, { peer, token: p.token, seq: 0 });
  }
  const t = tokens.get(b.token); if (!t) return json(res, 401, { error: 'unknown token' });
  const r = rooms.get(t.room), p = r && r.get(t.peer); if (!p) return json(res, 401, { error: 'not in room' });
  if (url.pathname === '/api/send') {
    if (!topicOk(b.topic)) return json(res, 400, { error: 'bad topic' });
    broadcast(t.room, 'msg', { topic: b.topic, data: b.data === undefined ? null : b.data, peer: t.peer });
    return json(res, 200, { ok: true });
  }
  if (url.pathname === '/api/presence') {
    if (!b.presence || typeof b.presence !== 'object' || Array.isArray(b.presence)) return json(res, 400, { error: 'bad presence' });
    p.presence = b.presence; pushPeers(t.room); return json(res, 200, { ok: true });
  }
  if (url.pathname === '/api/leave') { drop(t.room, t.peer); return json(res, 200, { ok: true }); }
  json(res, 404, { error: 'not found' });
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname); if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  let url; try { url = new URL(req.url, 'http://x'); } catch (e) { res.writeHead(400); return res.end(); }
  if (url.pathname.startsWith('/api/')) return api(req, res, url).catch(() => json(res, 500, { error: 'server error' }));
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  serveStatic(req, res, url);
});
server.listen(PORT, () => {
  console.log(`Supernova Study Party running at http://localhost:${PORT}`);
  const nets = require('os').networkInterfaces();
  for (const list of Object.values(nets)) for (const n of list || []) if (n.family === 'IPv4' && !n.internal) console.log(`  Friends on the same Wi-Fi: http://${n.address}:${PORT}`);
});
module.exports = server;
