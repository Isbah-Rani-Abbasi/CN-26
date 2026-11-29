'use strict';
// Protocol test for the { type, room, data } format shared with Member 3's frontend.
// Start the server first, then:  NODE_EXTRA_CA_CERTS="$(mkcert -CAROOT)/rootCA.pem" SIGNAL_URL=wss://192.168.20.10:8080 node test-client.js
const assert = require('assert');
const WebSocket = require('ws');
const URL_ = process.env.SIGNAL_URL || 'wss://127.0.0.1:8080';

const open = () => new Promise((res, rej) => {
  const ws = new WebSocket(URL_);
  ws.on('message', (d) => ws.emit('msg', JSON.parse(d)));
  ws.once('open', () => res(ws)); ws.once('error', rej);
});
const expect = (ws, type, trigger) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error(`timeout waiting for ${type}`)), 3000);
  const f = (m) => { if (m.type === type) { clearTimeout(t); ws.off('msg', f); res(m); } };
  ws.on('msg', f); if (trigger) trigger();
});
const tx = (ws, o) => ws.send(JSON.stringify(o));

(async () => {
  const [a, b, c] = [await open(), await open(), await open()];
  const room = 'room' + Date.now();

  const ja = await expect(a, 'joined', () => tx(a, { type: 'join', room }));
  assert.strictEqual(ja.room, room); assert.strictEqual(ja.data.peers, 1);
  assert(ja.data.iceServers[0].urls.startsWith('stun:'), 'STUN entry');
  assert(/^\d+:[0-9a-f]{8}$/.test(ja.data.iceServers[1].username), 'REST username');
  assert(ja.data.iceServers[1].credential.length > 10, 'credential');

  const pj = expect(a, 'peer-joined');
  const jb = await expect(b, 'joined', () => tx(b, { type: 'join', room }));
  assert.strictEqual(jb.data.peers, 2); await pj;

  // relayed unchanged, including data and from
  const offerData = { description: { type: 'offer', sdp: 'v=0' }, from: 'abc123' };
  const off = await expect(b, 'offer', () => tx(a, { type: 'offer', room, data: offerData }));
  assert.deepStrictEqual(off.data, offerData); assert.strictEqual(off.room, room);
  const cand = { candidate: 'candidate:1 1 udp 1 1.2.3.4 5 typ host', sdpMid: '0', sdpMLineIndex: 0 };
  assert.deepStrictEqual((await expect(a, 'candidate', () => tx(b, { type: 'candidate', room, data: cand }))).data, cand);
  const ans = await expect(a, 'answer', () => tx(b, { type: 'answer', room, data: { description: { type: 'answer', sdp: 'v=0' } } }));
  assert.strictEqual(ans.data.description.type, 'answer');
  const hu = await expect(a, 'hangup', () => tx(b, { type: 'hangup', room }));
  assert.strictEqual(hu.data, undefined);

  assert.strictEqual((await expect(c, 'room-full', () => tx(c, { type: 'join', room }))).room, room);
  assert.strictEqual((await expect(c, 'error', () => tx(c, { type: 'offer', data: {} }))).data, 'Join a room first');
  assert.strictEqual((await expect(c, 'error', () => c.send('not json'))).data, 'Invalid JSON');

  await expect(a, 'peer-left', () => b.close());
  console.log('all signaling tests passed (Member 3 message format)'); process.exit(0);
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
