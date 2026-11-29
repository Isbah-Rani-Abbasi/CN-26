'use strict';
/**
 * Signaling + static-HTTPS server (control plane).
 *   wss://<ws1>:8080   JSON signaling: join / offer / answer / candidate / hangup
 *   https://<ws1>:8443 serves ../public (HTTPS is required for getUserMedia off localhost)
 * TURN credentials are minted per client with the coturn "REST API" scheme (use-auth-secret).
 *
 * v4 two-laptop mode: a browser on another PC opens https://<VM LAN IP>:8443. scripts/04-lan.sh forwards
 * 8443/8080 to ws1 and 3478/5349 to turn1, so that browser is told to use TURN at <VM LAN IP>,
 * while lab browsers (h1/h2, which open https://192.168.20.10:8443) keep using 192.168.20.20 directly.
 *   GET /ca.crt  -> the mkcert root CA (public certificate only), so the other PC can trust this server.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { WebSocketServer, WebSocket } = require('ws');

const ROOT = path.resolve(__dirname, '..');
const cfg = {
  host: process.env.HOST || '0.0.0.0',
  wsPort: +process.env.WS_PORT || 8080,
  httpsPort: +process.env.HTTPS_PORT || 8443,
  certFile: process.env.TLS_CERT || path.join(ROOT, 'certs', 'server.pem'),
  keyFile: process.env.TLS_KEY || path.join(ROOT, 'certs', 'server-key.pem'),
  publicDir: path.resolve(process.env.PUBLIC_DIR || path.join(ROOT, 'public')),
  turnHost: process.env.TURN_HOST || '192.168.20.20',
  labHost: process.env.LAB_HOST || '192.168.20.10', // ws1's own address inside the topology
  caFile: path.join(ROOT, 'certs', 'rootCA.crt'),   // copied by scripts/02-certs.sh
  turnPort: +process.env.TURN_PORT || 3478,
  turnsPort: +process.env.TURNS_PORT || 5349,
  turnSecret: process.env.TURN_SECRET || 'change-me-shared-secret',
  turnTtl: +process.env.TURN_TTL || 3600,       // seconds
  maxRoomSize: +process.env.MAX_ROOM_SIZE || 2, // 1-on-1 calls by default
  resultsDir: path.resolve(process.env.RESULTS_DIR || path.join(ROOT, 'results')),
};
const log = (...a) => console.log(new Date().toISOString(), ...a);

/* ---------- TLS ---------- */
let tls = null;
if (fs.existsSync(cfg.certFile) && fs.existsSync(cfg.keyFile)) {
  tls = { cert: fs.readFileSync(cfg.certFile), key: fs.readFileSync(cfg.keyFile) };
} else if (process.env.ALLOW_INSECURE === '1') {
  log('WARN: no TLS certs found, serving plaintext (microphone only works on localhost)');
} else {
  console.error(`TLS cert/key not found (${cfg.certFile}). Run scripts/02-certs.sh or set ALLOW_INSECURE=1`);
  process.exit(1);
}
const mkServer = (handler) => (tls ? https.createServer(tls, handler) : http.createServer(handler));

/* ---------- TURN REST credentials (coturn: use-auth-secret) ---------- */
// Which address should this client use for STUN/TURN?
//  - lab browsers reached us as 192.168.20.10 -> coturn's lab address (192.168.20.20)
//  - anything else (the VM's LAN IP from a second laptop) -> that same address; 04-lan.sh forwards 3478/5349
function turnHostFor(req) {
  const host = String(req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  if (!host || host === cfg.labHost || host === 'localhost' || host === '127.0.0.1') return cfg.turnHost;
  if (!/^[A-Za-z0-9.-]{1,253}$/.test(host)) return cfg.turnHost; // ignore odd Host headers
  return host;
}

function iceServersFor(clientId, turnHost) {
  const username = `${Math.floor(Date.now() / 1000) + cfg.turnTtl}:${clientId}`;
  const credential = crypto.createHmac('sha1', cfg.turnSecret).update(username).digest('base64');
  const h = turnHost || cfg.turnHost;
  return [
    { urls: `stun:${h}:${cfg.turnPort}` },
    {
      urls: [
        `turn:${h}:${cfg.turnPort}?transport=udp`,
        `turn:${h}:${cfg.turnPort}?transport=tcp`,
        `turns:${h}:${cfg.turnsPort}?transport=tcp`,
      ],
      username,
      credential,
    },
  ];
}

/* ---------- Static HTTPS server ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.wav': 'audio/wav', '.ico': 'image/x-icon' };

// POST /api/results?name=C1_direct_run1_caller.json  -> results/<name> (telemetry saved by the browser)
function saveResults(req, res) {
  const name = new URL(req.url, 'http://x').searchParams.get('name') || '';
  if (!/^[\w.-]{1,80}\.json$/.test(name)) { res.writeHead(400); return res.end('bad name'); }
  const chunks = []; let size = 0;
  req.on('data', (c) => {
    size += c.length;
    if (size > 2 * 1024 * 1024) { res.writeHead(413); res.end('too large'); req.destroy(); } else chunks.push(c);
  });
  req.on('end', () => {
    if (res.writableEnded) return;
    const body = Buffer.concat(chunks);
    try { JSON.parse(body.toString()); } catch { res.writeHead(400); return res.end('bad json'); }
    fs.mkdirSync(cfg.resultsDir, { recursive: true });
    fs.writeFileSync(path.join(cfg.resultsDir, name), body);
    log(`saved results/${name} (${size} B)`);
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}');
  });
}

function staticHandler(req, res) {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname); }
  catch { res.writeHead(400); return res.end('bad request'); }
  if (req.method === 'POST' && pathname === '/api/results') return saveResults(req, res);
  if (pathname === '/healthz') { res.writeHead(200); return res.end('ok'); }
  if (pathname === '/ca.crt') { // public CA certificate (never the key), for the second PC to install
    return fs.readFile(cfg.caFile, (err, buf) => {
      if (err) { res.writeHead(404); return res.end('rootCA.crt not found: run scripts/02-certs.sh'); }
      res.writeHead(200, { 'Content-Type': 'application/x-x509-ca-cert',
        'Content-Disposition': 'attachment; filename="webrtc-lab-rootCA.crt"' });
      res.end(buf);
    });
  }
  if (pathname.endsWith('/')) pathname += 'index.html';
  const file = path.resolve(path.join(cfg.publicDir, pathname));
  if (!file.startsWith(cfg.publicDir + path.sep)) { res.writeHead(403); return res.end('forbidden'); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(buf);
  });
}

/* ---------- Signaling: JSON { type, room, data } (format agreed with Member 3, see docs/FRONTEND_README.md) ----------
 * client -> server : join | offer | answer | candidate | hangup
 * server -> client : joined {peers, iceServers, iceTtl} | peer-joined | peer-left | room-full | error {data: text}
 * offer/answer/candidate/hangup are relayed unchanged to the other member(s) of the room.
 */
const rooms = new Map(); // roomName -> Set(ws)
const send = (ws, obj) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj)); };
const fail = (ws, text) => send(ws, { type: 'error', data: text });

function leave(ws) {
  if (!ws.room) return;
  const members = rooms.get(ws.room);
  if (members) {
    members.delete(ws);
    for (const peer of members) send(peer, { type: 'peer-left', room: ws.room });
    if (members.size === 0) rooms.delete(ws.room);
  }
  log(`leave ${ws.id} <- room=${ws.room}`);
  ws.room = null;
}

function join(ws, msg) {
  const room = String(msg.room || '').trim();
  if (!room || room.length > 64) return fail(ws, 'Room ID required (1-64 characters)');
  leave(ws); // switching rooms
  const members = rooms.get(room) || new Set();
  if (members.size >= cfg.maxRoomSize) return send(ws, { type: 'room-full', room });
  members.add(ws);
  rooms.set(room, members);
  ws.room = room;
  send(ws, { type: 'joined', room, data: { peers: members.size, iceServers: iceServersFor(ws.id, ws.turnHost), iceTtl: cfg.turnTtl } });
  for (const peer of members) if (peer !== ws) send(peer, { type: 'peer-joined', room });
  log(`join  ${ws.id} -> room=${room} (${members.size}/${cfg.maxRoomSize}) turn=${ws.turnHost}`);
}

function relay(ws, msg) {
  if (!ws.room) return fail(ws, 'Join a room first');
  const out = { type: msg.type, room: ws.room };
  if (msg.data !== undefined) out.data = msg.data;
  let n = 0;
  for (const peer of rooms.get(ws.room)) if (peer !== ws) { send(peer, out); n++; }
  log(`${msg.type} from ${ws.id} relayed to ${n} peer(s) in ${ws.room}`);
}

function handle(ws, msg) {
  switch (msg.type) {
    case 'join': return join(ws, msg);
    case 'offer': case 'answer': case 'candidate': case 'hangup': return relay(ws, msg);
    default: return fail(ws, `Unknown message type: ${msg.type}`);
  }
}

const webServer = mkServer(staticHandler);
const sigServer = mkServer((req, res) => { res.writeHead(426); res.end('WebSocket endpoint'); });
const wss = new WebSocketServer({ server: sigServer, maxPayload: 64 * 1024, perMessageDeflate: false });

wss.on('connection', (ws, req) => {
  ws.id = crypto.randomBytes(4).toString('hex');
  ws.room = null;
  ws.turnHost = turnHostFor(req);
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (data, isBinary) => {
    if (isBinary) return fail(ws, 'Binary frames are not supported');
    let msg;
    try { msg = JSON.parse(data.toString()); } catch { return fail(ws, 'Invalid JSON'); }
    if (!msg || typeof msg.type !== 'string') return fail(ws, 'Missing "type"');
    handle(ws, msg);
  });
  ws.on('close', () => leave(ws));
  ws.on('error', (e) => log(`ws error ${ws.id}:`, e.message));
  log(`conn  ${ws.id} from ${req.socket.remoteAddress}`);
});

// Heartbeat: drop half-open TCP connections (important under tc netem loss)
const hb = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);

sigServer.listen(cfg.wsPort, cfg.host, () => log(`signaling  ${tls ? 'wss' : 'ws'}://${cfg.host}:${cfg.wsPort}`));
webServer.listen(cfg.httpsPort, cfg.host, () => log(`web app    ${tls ? 'https' : 'http'}://${cfg.host}:${cfg.httpsPort}  (root: ${cfg.publicDir})`));
log(`TURN target ${cfg.turnHost}:${cfg.turnPort}, cred TTL ${cfg.turnTtl}s, max room size ${cfg.maxRoomSize}`);

function shutdown() {
  log('shutting down');
  clearInterval(hb);
  for (const ws of wss.clients) ws.close(1001, 'server shutdown');
  sigServer.close(); webServer.close();
  setTimeout(() => process.exit(0), 300);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
