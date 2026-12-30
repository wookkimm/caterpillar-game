'use strict';
// 애벌레 아레나 - 게임 서버. 모든 판정(이동, 먹이, 충돌)은 여기서만 합니다.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

// 파일이 public 폴더에 있어도, 서버와 한곳에 있어도 켜진다 (인터넷에 올릴 때는 한곳에 모아 올린다)
const PUB = fs.existsSync(path.join(__dirname, 'public')) ? path.join(__dirname, 'public') : __dirname;
const R = require(path.join(PUB, 'shared.js'));

const DT = R.TICK_MS / 1000;
const COLORS = 24;
const HUES = 12; // 색 12가지 × 무늬 2가지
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
    return res.end(JSON.stringify([...usedColors(null)]));
  }
  const f = files.get(req.url.split('?')[0]);
  if (!f) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('없는 주소예요'); }
  res.writeHead(200, { 'Content-Type': f.type, 'Cache-Control': f.type === 'font/woff2' ? 'max-age=86400' : 'no-cache' });
  res.end(f.body);
});

/* ---------- 게임 상태 ---------- */
let tick = 0, nextId = 1, nextFood = 1;
const snakes = new Map();   // 살아 있는 애벌레
const players = new Set();  // 접속한 사람 (로봇 포함)
const viewers = new Set();  // 선생님 화면
const foods = new Map();
let fAdd = [], fDel = [], events = [];

const rnd = (a, b) => a + Math.random() * (b - a);
function spot(margin) {
  const a = rnd(0, Math.PI * 2), d = Math.sqrt(Math.random()) * (R.WORLD_R - margin);
  return [Math.cos(a) * d, Math.sin(a) * d];
}
function addFood(x, y, v, c = Math.floor(Math.random() * HUES)) {
  const id = nextFood++;
  const f = { id, x: Math.round(x), y: Math.round(y), c, v };
  foods.set(id, f);
  fAdd.push(f.id, f.x, f.y, f.c, f.v);
}
while (foods.size < R.FOOD) addFood(...spot(40), 1);

function usedColors(me) { return new Set([...players].filter(q => q !== me && !q.bot && q.color != null).map(q => q.color)); }
function freeColor(me) {
  const used = usedColors(me);
  for (const q of players) if (q !== me && q.color != null && used.size < COLORS - 1) used.add(q.color);
  const free = [...Array(COLORS).keys()].filter(c => !used.has(c));
  return free.length ? free[Math.floor(Math.random() * free.length)] : Math.floor(Math.random() * COLORS);
}
function pickColor(want, me) {
  if (!Number.isInteger(want) || want < 0 || want >= COLORS) return null;
  const used = usedColors(me);
  return used.has(want) && used.size < COLORS ? null : want;
}

function spawn(p) {
  let best = null, bestD = -1;
  for (let i = 0; i < 25; i++) {
    const [x, y] = spot(350);
    let d = 1e9;
    for (const s of snakes.values()) for (let k = 0; k < s.x.length; k += 4) d = Math.min(d, Math.hypot(s.x[k] - x, s.y[k] - y));
    if (d > bestD) { bestD = d; best = [x, y]; }
  }
  // 학생은 고른 색을 계속 쓰고, 로봇은 학생이 쓰지 않는 색을 쓴다
  if (p.color == null || (p.bot && usedColors(p).has(p.color))) p.color = freeColor(p);
  const s = {
    id: nextId++, p, n: p.name, c: p.color, x: [Math.round(best[0])], y: [Math.round(best[1])], len: 0,
    hx: best[0], hy: best[1], a: Math.atan2(-best[1], -best[0]) + rnd(-1, 1), score: 0, kills: 0, burn: 0, fast: false,
    safe: tick + R.SAFE_SEC / DT,
  };
  p.snake = s; p.turn = 0; p.boost = false;
  snakes.set(s.id, s);
  events.push({ e: 'j', i: s.id, n: s.n, c: s.c, x: s.x[0], y: s.y[0] });
  return s;
}

function remove(s, killer, wall) {
  snakes.delete(s.id);
  s.p.snake = null; s.p.diedAt = tick;
  events.push({ e: 'd', i: s.id, n: s.n, by: killer ? killer.i : 0, bn: killer ? killer.n : '', s: s.score, k: s.kills, w: wall ? 1 : 0 });
  // 쓰러진 자리에 먹이를 남긴다
  const total = 5 + s.score * 0.7, n = Math.min(45, Math.ceil(total)), v = Math.max(1, Math.round(total / n));
  for (let i = 0; i < n && foods.size < R.FOOD * 2.5; i++) {
    const k = Math.floor((i + 0.5) / n * s.x.length);
    addFood(s.x[k] + rnd(-14, 14), s.y[k] + rnd(-14, 14), v, s.c % HUES);
  }
}

function moveSnake(s) {
  const p = s.p;
  s.a += p.turn * R.turn(s.score) * DT;
  // 빠르게: 몸이 조금씩 줄고, 줄어든 만큼 꼬리 뒤에 먹이를 흘린다
  s.fast = p.boost && (s.score > 0 || s.burn > 0);
  if (s.fast) {
    if (s.burn <= 0) { s.score--; s.burn += R.BOOST_COST_SEC; if (foods.size < R.FOOD * 2.5) addFood(s.x[0], s.y[0], 1, s.c % HUES); }
    s.burn -= DT;
  }
  const step = (s.fast ? R.BOOST : R.SPEED) * DT;
  s.hx += Math.cos(s.a) * step; s.hy += Math.sin(s.a) * step;
  s.a = Math.atan2(Math.sin(s.a), Math.cos(s.a));
  const x = Math.round(s.hx), y = Math.round(s.hy), n = s.x.length;
  s.len += Math.hypot(x - s.x[n - 1], y - s.y[n - 1]);
  s.x.push(x); s.y.push(y);
  const max = R.length(s.score);
  while (s.x.length > 2) {
    const g = Math.hypot(s.x[1] - s.x[0], s.y[1] - s.y[0]);
    if (s.len - g < max) break;
    s.len -= g; s.x.shift(); s.y.shift();
  }
}

function eat(s) {
  const r = R.radius(s.score) + 14, r2 = r * r;
  for (const f of foods.values()) {
    const dx = f.x - s.hx, dy = f.y - s.hy;
    if (dx * dx + dy * dy < r2) { s.score += f.v; foods.delete(f.id); fDel.push(f.id, s.id); }
  }
}

function collide() {
  const dead = new Map(), list = [...snakes.values()].filter(s => s.safe <= tick);
  for (const a of list) {
    const ra = R.radius(a.score);
    for (const b of list) {
      if (a === b || dead.has(a)) continue;
      const rb = R.radius(b.score);
      // 머리끼리 부딪치면 작은 쪽이, 똑같으면 둘 다 쓰러진다
      if (Math.hypot(a.hx - b.hx, a.hy - b.hy) < (ra + rb) * 0.8) {
        if (a.score <= b.score) dead.set(a, b);
        continue;
      }
      const hit = (ra * 0.75 + rb * 0.9) ** 2, reach = b.len + ra + rb;
      if (Math.abs(a.hx - b.hx) > reach || Math.abs(a.hy - b.hy) > reach) continue;
      // 목 부분은 위의 머리끼리 판정에 맡긴다
      let neck = 0, k = b.x.length - 1;
      while (k > 0 && neck < rb) { neck += Math.hypot(b.x[k] - b.x[k - 1], b.y[k] - b.y[k - 1]); k--; }
      for (; k >= 0; k--) {
        const dx = b.x[k] - a.hx, dy = b.y[k] - a.hy;
        if (dx * dx + dy * dy < hit) { dead.set(a, b); break; }
      }
    }
  }
  for (const [a, b] of dead) { b.kills++; remove(a, { i: b.id, n: b.n }); }
}

/* ---------- 연습용 로봇 ---------- */
const BOT_NAMES = ['꼬물이', '초록이', '통통이', '느림보', '배고파', '잎사귀', '말랑이', '꿈틀이', '동글이', '번데기'];
function thinkBot(p) {
  const s = p.snake;
  if (!s) { if (tick - p.diedAt > 50) spawn(p); return; }
  if ((tick + p.phase) % 4) return;
  let bx = 0, by = 0, bd = 1e9;
  for (const f of foods.values()) {
    const dx = f.x - s.hx, dy = f.y - s.hy, off = Math.abs(Math.atan2(Math.sin(Math.atan2(dy, dx) - s.a), Math.cos(Math.atan2(dy, dx) - s.a)));
    const d = Math.hypot(dx, dy) * (1 + off) / f.v;
    if (d < bd) { bd = d; bx = dx; by = dy; }
  }
  const diff = Math.atan2(Math.sin(Math.atan2(by, bx) - s.a), Math.cos(Math.atan2(by, bx) - s.a));
  let turn = Math.abs(diff) < 0.12 ? 0 : Math.sign(diff);
  // 앞에 다른 몸이 있으면 피한다
  const look = 110, cost = { '-1': 0, 1: 0, 0: 0 };
  for (const o of snakes.values()) if (o !== s) for (let k = 0; k < o.x.length; k += 2) {
    const dx = o.x[k] - s.hx, dy = o.y[k] - s.hy;
    if (Math.abs(dx) > look || Math.abs(dy) > look) continue;
    const rel = Math.atan2(Math.sin(Math.atan2(dy, dx) - s.a), Math.cos(Math.atan2(dy, dx) - s.a));
    if (Math.abs(rel) < 0.5) cost[0]++;
    if (rel > 0 && rel < 1.8) cost[1]++;
    if (rel < 0 && rel > -1.8) cost['-1']++;
  }
  if (cost[0] || cost[turn]) turn = cost[1] < cost['-1'] ? 1 : -1;
  // 울타리가 가까우면 가운데로 돌아선다
  if (Math.hypot(s.hx + Math.cos(s.a) * 130, s.hy + Math.sin(s.a) * 130) > R.WORLD_R - 40) {
    const c = Math.atan2(-s.hy, -s.hx) - s.a; turn = Math.sin(c) >= 0 ? 1 : -1;
  }
  p.turn = turn; p.boost = Math.random() < 0.02 && s.score > 15 ? !p.boost : p.boost && s.score > 15;
}

/* ---------- 대기실 → 3·2·1 → 게임 ---------- */
const GAME_SEC = Number(process.env.GAME_SEC) || R.GAME_SEC;
let phase = 'wait', goAt = 0, endAt = 0, results = []; // wait 대기실, count 카운트다운, play 게임 중, over 결과 발표
const everyone = o => { for (const c of wss.clients) if (c.ready) send(c, o); };
function setPhase(p) { phase = p; everyone({ t: 'phase', p }); roster(); }
function clearField() {
  for (const p of players) p.snake = null;
  snakes.clear(); foods.clear(); fAdd = []; fDel = []; events = [];
}
function startGame() { // 모두 같은 크기로 동시에 출발
  phase = 'play'; clearField(); endAt = tick + GAME_SEC / DT; everyone({ t: 'time', end: endAt });
  while (foods.size < R.FOOD) addFood(...spot(40), 1);
  for (const p of players) spawn(p);
  fAdd = []; fDel = []; events = [];
  const full = snapshot();
  for (const c of wss.clients) if (c.ready && c.readyState === 1) { c.behind = false; c.send(full); }
  for (const p of players) if (p.ws) send(p.ws, { t: 'you', i: p.snake.id, n: p.name, c: p.color });
  roster();
}

function endGame() { // 끝나는 순간의 크기로 순위를 정한다 (쓰러져 있으면 가장 작은 크기)
  let list = [...players].filter(p => !p.bot);
  if (!list.length) list = [...players];
  results = list.map(p => ({ id: p.id, n: p.name, c: p.color, s: p.snake ? p.snake.score : 0 })).sort((a, b) => b.s - a.s);
  results.forEach((r, i) => { r.r = i && results[i - 1].s === r.s ? results[i - 1].r : i + 1; }); // 크기가 같으면 같은 등수
  clearField(); phase = 'over';
  for (const c of wss.clients) if (c.ready) send(c, { t: 'over', list: results, me: c.player ? c.player.id : 0 });
  roster();
}

/* ---------- 매 순간 계산 ---------- */
function step() {
  tick++;
  if (phase === 'count' && tick >= goAt) return startGame();
  if (phase !== 'play') return;
  if (tick >= endAt) return endGame();
  for (const p of players) if (p.bot) thinkBot(p);
  for (const s of snakes.values()) moveSnake(s);
  // 울타리에 머리가 닿으면 쓰러진다
  for (const s of [...snakes.values()]) if (Math.hypot(s.hx, s.hy) > R.WORLD_R - R.radius(s.score) * 0.8) remove(s, null, true);
  for (const s of snakes.values()) eat(s);
  collide();
  while (foods.size < R.FOOD) addFood(...spot(40), 1);

  // 데이터를 아끼려고 위치는 숫자 8바이트씩으로 줄여 보낸다: 시각(4) 마릿수(1) [번호2 이동x1 이동y1 방향1 크기2 상태1]... 나머지는 JSON
  const rest = {};
  if (fAdd.length) rest.fa = fAdd;
  if (fDel.length) rest.fd = fDel;
  if (events.length) rest.ev = events;
  fAdd = []; fDel = []; events = [];
  const tail = Object.keys(rest).length ? Buffer.from(JSON.stringify(rest)) : Buffer.alloc(0);
  const text = Buffer.alloc(5 + snakes.size * 8 + tail.length);
  text.writeUInt32LE(tick, 0); text[4] = snakes.size;
  let o = 5;
  for (const s of snakes.values()) {
    const n = s.x.length - 1;
    text.writeUInt16LE(s.id, o); text.writeInt8(s.x[n] - s.x[n - 1], o + 2); text.writeInt8(s.y[n] - s.y[n - 1], o + 3);
    text[o + 4] = Math.round(s.a / Math.PI * 128) & 255; text.writeUInt16LE(Math.min(65535, s.score), o + 5);
    text[o + 7] = (s.fast ? 1 : 0) | (s.safe > tick ? 2 : 0); o += 8;
  }
  tail.copy(text, o);
  let full = null;
  for (const c of wss.clients) {
    if (!c.ready || c.readyState !== 1) continue;
    // 인터넷이 느린 기기는 잠깐 건너뛰고, 풀리면 전체를 다시 보낸다
    if (c.bufferedAmount > 60000) { c.behind = true; continue; }
    if (c.behind) { c.behind = false; c.send(full || (full = snapshot())); continue; }
    c.send(text);
  }
}

function snapshot() {
  const ss = [];
  for (const s of snakes.values()) {
    const pts = [];
    for (let i = 0; i < s.x.length; i++) pts.push(s.x[i], s.y[i]);
    ss.push({ i: s.id, n: s.n, c: s.c, s: s.score, a: Math.round(s.a * 100), p: pts });
  }
  const ff = [];
  for (const f of foods.values()) ff.push(f.id, f.x, f.y, f.c, f.v);
  return JSON.stringify({ t: 'full', k: tick, sn: ss, fo: ff });
}

/* ---------- 접속 ---------- */
const wss = new WebSocketServer({ server, maxPayload: 1024, perMessageDeflate: false });
const send = (ws, o) => ws.readyState === 1 && ws.send(JSON.stringify(o));

function cleanName(raw) {
  let n = String(raw || '').normalize('NFC').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/g, ' ').trim();
  n = [...n].slice(0, R.NAME_MAX).join('').trim() || '이름없음';
  const used = new Set([...players].map(p => p.name));
  if (!used.has(n)) return n;
  for (let i = 2; ; i++) if (!used.has(n + i)) return n + i;
}
function isLocal(req) {
  const a = req.socket.remoteAddress || '';
  return !req.headers['x-forwarded-for'] && (a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1');
}
function leave(p) {
  players.delete(p);
  if (p.snake) remove(p.snake, null);
  roster();
}
function roster() {
  const people = [...players].filter(p => !p.bot).map(p => ({ id: p.id, n: p.name }));
  const bots = [...players].filter(p => p.bot).length;
  for (const v of viewers) send(v, { t: 'roster', people, bots, urls: joinUrls(), p: phase });
  if (phase !== 'play') { // 대기실에 모인 친구들
    const names = [...players].map(p => ({ n: p.name, c: p.color ?? 11 }));
    for (const q of players) if (q.ws) send(q.ws, { t: 'lobby', names });
  }
}

wss.on('connection', (ws, req) => {
  ws.alive = true; ws.wrong = 0;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  // 다른 사이트에서 몰래 붙는 것을 막는다
  try { if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) return ws.terminate(); } catch { return ws.terminate(); }

  ws.on('message', data => {
    let m; try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m !== 'object') return;
    const p = ws.player;
    if (m.t === 'join' && !p && !ws.admin) {
      if ([...players].filter(q => !q.bot).length >= R.MAX_PLAYERS) return send(ws, { t: 'no', why: '자리가 꽉 찼어요' });
      const q = ws.player = { id: nextId++, ws, name: cleanName(m.name), turn: 0, boost: false, diedAt: 0, color: null, snake: null };
      q.color = pickColor(m.c, q) ?? freeColor(q);
      players.add(q); ws.ready = true;
      if (phase !== 'play') { send(ws, { t: 'wait', n: q.name, c: q.color, p: phase === 'count' ? 'count' : 'wait' }); return roster(); }
      send(ws, { t: 'time', end: endAt });
      ws.send(snapshot());
      const s = spawn(q);
      send(ws, { t: 'you', i: s.id, n: q.name, c: q.color });
      roster();
    } else if (m.t === 'in' && p) {
      p.turn = m.d === -1 || m.d === 1 ? m.d : 0;
      p.boost = !!m.b;
    } else if (m.t === 'again' && phase === 'play' && p && !p.snake && tick - p.diedAt > 20) {
      send(ws, { t: 'you', i: spawn(p).id, n: p.name });
    } else if (m.t === 'watch' && !p && !ws.admin) {
      if (!isLocal(req)) {
        const a = Buffer.from(String(m.key || '')), b = Buffer.from(ADMIN_KEY);
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) { if (m.key && ++ws.wrong >= 5) return ws.terminate(); return send(ws, { t: 'key', bad: !!m.key }); }
      }
      ws.admin = true; viewers.add(ws);
      if (phase === 'play') { send(ws, { t: 'time', end: endAt }); ws.send(snapshot()); }
      if (phase === 'over') send(ws, { t: 'over', list: results, me: 0 });
      ws.ready = true;
      roster();
    } else if (ws.admin && m.t === 'kick') {
      for (const q of players) if (q.id === m.id && q.ws) { send(q.ws, { t: 'no', why: '선생님이 내보냈어요. 이름을 다시 정하고 들어오세요' }); q.ws.close(); }
    } else if (ws.admin && m.t === 'start') {
      if (phase !== 'count') { clearField(); goAt = tick + 3000 / R.TICK_MS; setPhase('count'); }
    } else if (ws.admin && m.t === 'lobby') {
      clearField(); setPhase('wait');
    } else if (ws.admin && m.t === 'bots') {
      const bots = [...players].filter(q => q.bot);
      if (m.n > 0 && bots.length < 24) {
        for (let i = 0; i < 4; i++) {
          const q = { id: nextId++, bot: true, phase: i, name: cleanName(BOT_NAMES[(bots.length + i) % BOT_NAMES.length]), turn: 0, boost: false, diedAt: 0, color: null, snake: null };
          players.add(q); if (phase === 'play') spawn(q);
        }
      } else if (!(m.n > 0)) for (const q of bots) leave(q);
      roster();
    }
  });
  ws.on('close', () => { viewers.delete(ws); if (ws.player) leave(ws.player); });
});

setInterval(() => {
  for (const c of wss.clients) { if (!c.alive) { c.terminate(); continue; } c.alive = false; c.ping(); }
}, 6000);

let due = Date.now();
setInterval(() => {
  const now = Date.now();
  if (now - due > 500) due = now; // 컴퓨터가 잠들었다 깨어난 경우
  while (now >= due) { step(); due += R.TICK_MS; }
}, 8);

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
