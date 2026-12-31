'use strict';
// 애벌레 아레나 - Render나 선생님 PC에서 켜는 서버. 게임 규칙은 engine.js에 있다.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const createGame = require('./engine.js');

const PUB = path.join(__dirname, 'public');
const ADMIN_KEY = process.env.ADMIN_KEY || crypto.randomBytes(3).toString('hex');

/* ---------- 파일 내보내기 ---------- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
const files = new Map();
const WEB = ['index.html', 'teacher.html', 'style.css', 'game.js', 'shared.js', 'qrcode.js'];
for (const f of WEB) files.set('/' + f, { body: fs.readFileSync(path.join(PUB, f)), type: TYPES[path.extname(f)] || 'application/octet-stream' });
files.set('/', files.get('/index.html'));
files.set('/teacher', files.get('/teacher.html'));

const server = http.createServer((req, res) => {
  if (req.url === '/skins') { // 이미 고른 색 알려 주기
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(game.skins()));
  }
  const f = files.get(req.url.split('?')[0]);
  if (!f) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('없는 주소예요'); }
  res.writeHead(200, { 'Content-Type': f.type, 'Cache-Control': f.type === 'font/woff2' ? 'max-age=86400' : 'no-cache' });
  res.end(f.body);
});

/* ---------- 접속 ---------- */
const game = createGame({ adminKey: ADMIN_KEY, gameSec: process.env.GAME_SEC, urls: () => joinUrls() });
const wss = new WebSocketServer({ server, maxPayload: 1024, perMessageDeflate: false });
function isLocal(req) {
  const a = req.socket.remoteAddress || '';
  return !req.headers['x-forwarded-for'] && (a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1');
}
wss.on('connection', (ws, req) => {
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  // 다른 사이트에서 몰래 붙는 것을 막는다
  try { if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) return ws.terminate(); } catch { return ws.terminate(); }
  game.connect(ws, isLocal(req));
  ws.on('message', data => game.message(ws, String(data)));
  ws.on('close', () => game.disconnect(ws));
});
setInterval(() => {
  for (const c of wss.clients) { if (!c.alive) { c.terminate(); continue; } c.alive = false; c.ping(); }
}, 6000);

/* ---------- 시작 ---------- */
let port;
function joinUrls() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) for (const a of list) {
    if (a.family !== 'IPv4' || a.internal || a.address.startsWith('169.254.')) continue;
    const virtual = /vethernet|virtual|vmware|docker|wsl|hyper|vpn|tailscale|bluetooth/i.test(name);
    out.push({ rank: virtual ? 2 : /wi-?fi|wlan|무선/i.test(name) ? 0 : 1, name, url: 'http://' + a.address + (port === 80 ? '' : ':' + port) });
  }
  return out.sort((a, b) => a.rank - b.rank).map(({ name, url }) => ({ name, url }));
}
const tryPorts = process.env.PORT ? [Number(process.env.PORT)] : [80, 3000, 3001, 3002, 8080];
let tryAt = 0;
server.on('error', e => {
  if ((e.code === 'EACCES' || e.code === 'EADDRINUSE') && ++tryAt < tryPorts.length) return server.listen(tryPorts[tryAt], '0.0.0.0');
  console.error('서버를 켤 수 없어요:', e.message); process.exit(1);
});
server.on('listening', () => {
  port = server.address().port;
  const local = 'http://localhost' + (port === 80 ? '' : ':' + port) + '/teacher';
  console.log('\n  애벌레 아레나가 켜졌어요!  (이 창을 닫으면 게임이 꺼집니다)\n');
  console.log('  선생님 화면 :  ' + local);
  for (const u of joinUrls()) console.log('  학생 접속   :  ' + u.url + '   (' + u.name + ')');
  console.log('\n  다른 기기에서 선생님 화면을 열 때 비밀번호: ' + (process.env.ADMIN_KEY ? '(ADMIN_KEY에 정한 값)' : ADMIN_KEY) + '\n');
  if (process.env.OPEN_BROWSER) {
    const { spawn: run } = require('child_process');
    const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', local]] : ['open', [local]];
    run(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  }
});
server.listen(tryPorts[0], '0.0.0.0');
