// Carrera Navideña: servidor en tiempo real (Express + WebSocket).
// Guarda el estado del juego en memoria y en DATA_DIR/store.json; las fotos en DATA_DIR/blobs.
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const PIN = String(process.env.HOST_PIN || 'navidad');
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const BLOBS = path.join(DATA, 'blobs');
fs.mkdirSync(BLOBS, { recursive: true });

const STORE_FILE = path.join(DATA, 'store.json');
let store = {};
try { store = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8')); }
catch (e) {
  try { store = JSON.parse(fs.readFileSync(path.join(__dirname, 'seed.json'), 'utf8')); }
  catch (e2) { store = {}; }
}
let saveTimer = null;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => fs.writeFile(STORE_FILE, JSON.stringify(store), () => {}), 500);
}
const leases = {};

const app = express();
app.disable('x-powered-by');
app.use(express.static(path.join(__dirname, 'public'), { maxAge: 0 }));
app.get('/health', (req, res) => res.send('ok'));

app.post('/upload', express.raw({ type: () => true, limit: '4mb' }), (req, res) => {
  const ct = String(req.headers['content-type'] || '');
  if (!/^image\/(jpeg|png|webp)$/.test(ct)) return res.status(415).json({ code: 'unsupported_type', message: 'Solo se aceptan fotos JPG, PNG o WebP.' });
  if (!req.body || !req.body.length) return res.status(400).json({ code: 'invalid_argument', message: 'Foto vacía.' });
  const id = crypto.randomBytes(9).toString('hex');
  fs.writeFile(path.join(BLOBS, id), req.body, err => {
    if (err) return res.status(500).json({ code: 'unavailable', message: 'No se pudo guardar.' });
    fs.writeFile(path.join(BLOBS, id + '.type'), ct, () => {});
    res.json({ id, url: '/_blob/' + id, sizeBytes: req.body.length, contentType: ct });
  });
});
app.get('/_blob/:id', (req, res) => {
  const id = req.params.id;
  if (!/^[a-f0-9]{18}$/.test(id)) return res.status(404).end();
  const f = path.join(BLOBS, id);
  fs.readFile(f + '.type', 'utf8', (e, ct) => {
    res.type(e ? 'image/jpeg' : ct);
    res.sendFile(f, err => { if (err && !res.headersSent) res.status(404).end(); });
  });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 512 * 1024 });

const parentOf = p => p.split('/').slice(0, -1).join('/');
const validPath = p => typeof p === 'string' && p.length < 300 && /^[A-Za-z0-9_\-.~:@+]+(\/[A-Za-z0-9_\-.~:@+]+)*$/.test(p);
const isDocPath = p => p.split('/').length % 2 === 0;
const colDocs = c => Object.keys(store).filter(k => parentOf(k) === c).map(k => ({ id: k.split('/').pop(), data: store[k] }));
function canWrite(ws, p) {
  if (ws.host) return true;
  if (p.startsWith('game/')) return false;
  if (p.startsWith('players/')) return p === 'players/' + ws.pid;
  return true;
}
function merge(a, b) {
  const o = { ...a };
  for (const k in b) {
    const v = b[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && o[k] && typeof o[k] === 'object' && !Array.isArray(o[k])) o[k] = merge(o[k], v);
    else o[k] = v;
  }
  return o;
}
function broadcast(p) {
  const msg = JSON.stringify({ t: 'chg', path: p, data: store[p] ?? null });
  const c = parentOf(p);
  for (const ws of wss.clients) {
    if (ws.readyState !== 1) continue;
    if (ws.subs.has('d:' + p) || ws.subs.has('c:' + c)) ws.send(msg);
  }
}

wss.on('connection', ws => {
  ws.subs = new Set(); ws.pid = null; ws.host = false; ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    const reply = (ok, data, err) => ws.send(JSON.stringify({ t: 'res', rid: m.rid, ok, data, err }));
    switch (m.t) {
      case 'hello':
        ws.pid = typeof m.pid === 'string' && /^[A-Za-z0-9_-]{6,40}$/.test(m.pid) ? m.pid : null;
        ws.host = !!m.pin && String(m.pin) === PIN;
        ws.send(JSON.stringify({ t: 'hello', host: ws.host }));
        break;
      case 'login':
        ws.host = String(m.pin || '') === PIN;
        return reply(true, { host: ws.host });
      case 'sub':
        if (!validPath(m.path)) return;
        if (m.kind === 'doc') { ws.subs.add('d:' + m.path); ws.send(JSON.stringify({ t: 'snap', path: m.path, kind: 'doc', data: store[m.path] ?? null })); }
        else { ws.subs.add('c:' + m.path); ws.send(JSON.stringify({ t: 'snap', path: m.path, kind: 'col', docs: colDocs(m.path) })); }
        break;
      case 'get':
        if (!validPath(m.path)) return reply(false, null, 'invalid_argument');
        return reply(true, m.kind === 'doc' ? (store[m.path] ?? null) : colDocs(m.path));
      case 'set': case 'update': case 'del': {
        const p = m.path;
        if (!validPath(p) || !isDocPath(p) || !canWrite(ws, p) || (m.t === 'del' && !ws.host)) return reply(false, null, 'invalid_argument');
        if (m.t === 'set') {
          if (!m.data || typeof m.data !== 'object' || Array.isArray(m.data) || JSON.stringify(m.data).length > 256000) return reply(false, null, 'invalid_argument');
          store[p] = m.data;
        } else if (m.t === 'update') {
          if (!(p in store)) return reply(false, null, 'invalid_argument');
          store[p] = merge(store[p], m.data || {});
        } else delete store[p];
        persist(); broadcast(p);
        return reply(true);
      }
      case 'acquire': {
        const p = m.path;
        if (!validPath(p)) return reply(false, null, 'invalid_argument');
        const now = Date.now(), l = leases[p];
        const ttl = Math.max(1000, Math.min(600000, +m.ttl || 30000));
        if (l && l.exp > now && l.holder !== m.holder) return reply(true, { acquired: false, expiresAt: new Date(l.exp).toISOString() });
        leases[p] = { holder: m.holder, exp: now + ttl };
        return reply(true, { acquired: true, holder: m.holder, expiresAt: new Date(now + ttl).toISOString() });
      }
    }
  });
});
setInterval(() => {
  for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); }
}, 30000);

server.listen(PORT, () => console.log('Carrera Navideña lista en el puerto ' + PORT));
