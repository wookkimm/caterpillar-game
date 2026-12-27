'use strict';
const $ = id => document.getElementById(id);
const WATCH = document.body.dataset.mode === 'watch';
const R = RULES, TAU = Math.PI * 2, INK = '#24382b';

/* ---------- 색 ---------- */
// 12가지 색 × 무늬 2가지 = 24명
const BASE = [['#e4483a', '#f58a6c'], ['#f08a1d', '#fbbd62'], ['#e8bd17', '#fbe27a'], ['#7a5230', '#b48a5e'], ['#1f9d73', '#6fd0a6'], ['#17a2b8', '#83dbe6'],
  ['#2f6fdb', '#86b1f5'], ['#5b45c9', '#a394ef'], ['#a03cc0', '#d791ea'], ['#e0458f', '#f79cc4'], ['#4a5568', '#97a3b6'], ['#b5123e', '#ee6f8d']];
const paint = c => BASE[c % 12], stripe = c => c >= 12;

/* ---------- 상태 ---------- */
let ws, myId = 0, myName = '', alive = false, everJoined = false, kicked = false;
let snakes = new Map(), foods = new Map(), lastTick = 0, bits = [], flying = [];
let base = null, jitter = 0;

const now = () => performance.now();
function clock(k) { // 받은 시각으로 서버 시계를 추정
  const sample = now() - k * R.TICK_MS;
  if (base === null || sample < base || sample - base > 2000) base = sample; else base += (sample - base) * 0.01;
  jitter += (sample - base - jitter) * 0.05;
}
const renderTick = () => Math.min(lastTick, (now() - base) / R.TICK_MS - 1.1 - Math.min(5, jitter * 2 / R.TICK_MS));

function newSnake(i, n, c) { return { i, n, c, x: [], y: [], k: [], s: 0, shown: 0, a: 0, pa: 0, f: 0, r: R.radius(0) }; }

const utf8 = new TextDecoder();
function onFull(m) {
  base = null; clock(m.k); lastTick = m.k;
  snakes = new Map(); foods = new Map(); flying = [];
  for (const o of m.sn) {
    const s = newSnake(o.i, o.n, o.c), n = o.p.length / 2;
    s.s = s.shown = o.s; s.a = s.pa = o.a / 100;
    for (let j = 0; j < n; j++) { s.x.push(o.p[j * 2]); s.y.push(o.p[j * 2 + 1]); s.k.push(m.k - n + 1 + j); }
    snakes.set(o.i, s);
  }
  for (let j = 0; j < m.fo.length; j += 5) food(m.fo, j);
  if (alive && myId && !snakes.has(myId)) died({ by: 0, bn: '', s: 0, k: 0 });
}
function food(a, j) { foods.set(a[j], { x: a[j + 1], y: a[j + 2], c: a[j + 3], v: a[j + 4], b: now() }); }

function onState(buf) {
  const v = new DataView(buf), from = 5 + v.getUint8(4) * 8;
  const m = buf.byteLength > from ? JSON.parse(utf8.decode(new Uint8Array(buf, from))) : {};
  m.k = v.getUint32(0, true);
  clock(m.k); lastTick = m.k;
  for (const e of m.ev || []) {
    if (e.e === 'j') { const s = newSnake(e.i, e.n, e.c); s.x.push(e.x); s.y.push(e.y); s.k.push(m.k - 1); snakes.set(e.i, s); }
    else {
      const s = snakes.get(e.i);
      if (s) puff(s);
      snakes.delete(e.i);
      if (e.i === myId && !e.q) died(e);
      if (e.by && !WATCH) toast(e.by === myId ? `${e.n} 친구가 나한테 부딪혔어요!` : `${e.n} → ${e.bn}에게 쿵`);
    }
  }
  for (let j = 5, e = 5 + v.getUint8(4) * 8; j < e; j += 8) {
    const s = snakes.get(v.getUint16(j, true)); if (!s) continue;
    const z = s.x.length - 1;
    s.x.push(s.x[z] + v.getInt8(j + 2)); s.y.push(s.y[z] + v.getInt8(j + 3)); s.k.push(m.k);
    s.pa = s.a; s.a = v.getInt8(j + 4) / 128 * Math.PI; s.s = v.getUint16(j + 5, true); s.f = v.getUint8(j + 7);
    // 다 그리고 난 꼬리 뒤쪽은 버린다
    if (m.k % 10 === 0) {
      let L = R.length(s.s) + 150, q = s.x.length - 1;
      while (q > 0 && L > 0) { L -= Math.hypot(s.x[q] - s.x[q - 1], s.y[q] - s.y[q - 1]); q--; }
      if (q > 0) { s.x.splice(0, q); s.y.splice(0, q); s.k.splice(0, q); }
    }
  }
  if (m.fa) for (let j = 0; j < m.fa.length; j += 5) food(m.fa, j);
  if (m.fd) for (let j = 0; j < m.fd.length; j += 2) {
    const f = foods.get(m.fd[j]); foods.delete(m.fd[j]);
    if (f && m.fd[j + 1] && flying.length < 200) flying.push({ ...f, to: m.fd[j + 1], t: now() });
  }
}

/* ---------- 연결 ---------- */
function connect(hello) {
  ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host);
  const mine = ws; ws.binaryType = 'arraybuffer';
  ws.onopen = () => ws.send(JSON.stringify(hello()));
  ws.onmessage = ev => {
    if (typeof ev.data !== 'string') return onState(ev.data);
    const m = JSON.parse(ev.data);
    if (m.t === 'full') onFull(m);
    else if (m.t === 'you') begin(m);
    else if (m.t === 'no') { kicked = true; showJoin(m.why); mine.close(); }
    else if (m.t === 'roster') roster(m);
    else if (m.t === 'key') { $('big').hidden = true; $('join').hidden = false; $('msg').textContent = m.bad ? '비밀번호가 달라요' : ''; $('name').focus(); }
  };
  ws.onclose = () => {
    if (mine !== ws || kicked) return;
    if (WATCH) { setTimeout(() => connect(hello), 1500); return; }
    if (everJoined) { alive = false; $('dead').hidden = true; showJoin('연결이 끊겼어요. 다시 들어가 볼게요…'); setTimeout(() => { if (mine === ws && !kicked) connect(hello); }, 1500); }
    else showJoin('선생님 컴퓨터에 연결할 수 없어요');
  };
}
const tell = o => ws && ws.readyState === 1 && ws.send(JSON.stringify(o));

// 화면을 켜 둔 동안 무료 서버가 잠들지 않게 가끔 신호를 보낸다
setInterval(() => tell({ t: 'here' }), 60000);

/* ---------- 학생 화면 ---------- */
function showJoin(text) { $('join').hidden = false; $('play').hidden = true; $('dead').hidden = true; $('go').disabled = false; $('msg').textContent = text || ''; alive = false; }
function begin(m) {
  myId = m.i; myName = m.n; alive = true; everJoined = true;
  $('join').hidden = true; $('dead').hidden = true; $('play').hidden = false;
  if (document.activeElement) document.activeElement.blur();
  sent = ''; steer(true);
}
let deadAt = 0;
function died(e) {
  alive = false; deadAt = now();
  $('why').textContent = e.bn ? `${e.bn} 친구에게 부딪혔어요!` : e.w ? '울타리에 부딪혔어요!' : '쓰러졌어요!';
  $('result').textContent = `크기 ${10 + e.s}` + (e.k ? ` · 쓰러뜨린 친구 ${e.k}명` : '');
  $('dead').hidden = false; $('again').disabled = true;
  setTimeout(() => { $('again').disabled = false; }, 1000);
}
function again() { if (!alive && !$('dead').hidden && now() - deadAt > 1000) tell({ t: 'again' }); }
function toast(t) {
  const d = document.createElement('div'); d.textContent = t; $('toast').append(d);
  while ($('toast').children.length > 3) $('toast').firstChild.remove();
  setTimeout(() => d.remove(), 2600);
}

const held = { l: false, r: false, b: false }; let lastDir = 0, sent = '';
function steer(force) {
  const d = held.l && held.r ? lastDir : held.l ? -1 : held.r ? 1 : 0;
  const k = d + '/' + held.b;
  if (alive && (force || k !== sent)) { sent = k; tell({ t: 'in', d, b: held.b }); }
}
if (!WATCH) {
  const KEY = { ArrowLeft: 'l', KeyA: 'l', ArrowRight: 'r', KeyD: 'r', Space: 'b', ArrowUp: 'b', ShiftLeft: 'b', ShiftRight: 'b' };
  addEventListener('keydown', e => {
    if (!$('join').hidden) return;
    const k = KEY[e.code];
    if (k || e.code === 'ArrowDown') e.preventDefault();
    if (k) document.body.classList.remove('touch'); // 키보드를 쓰면 화면 단추를 숨긴다
    if (k && !e.repeat) { held[k] = true; if (k !== 'b') lastDir = k === 'l' ? -1 : 1; steer(); }
    if ((e.code === 'Enter' || e.code === 'Space') && !e.repeat) { e.preventDefault(); again(); }
  });
  addEventListener('keyup', e => { const k = KEY[e.code]; if (k) { held[k] = false; steer(); } });
  const letGo = () => { dirs.clear(); for (const id of ['pl', 'pr', 'pb']) $(id).classList.remove('on'); held.l = held.r = held.b = false; steer(); };
  addEventListener('blur', letGo);
  document.addEventListener('visibilitychange', () => document.hidden && letGo());
  // 방향 단추는 손가락을 떼지 않고 ◀ ▶ 사이를 미끄러뜨려도 된다
  const dirs = new Map(); // 손가락 번호 → 누르는 쪽
  const applyDirs = () => { const v = [...dirs.values()]; held.l = v.includes('l'); held.r = v.includes('r'); if (v.length) lastDir = v[v.length - 1] === 'l' ? -1 : 1; $('pl').classList.toggle('on', held.l); $('pr').classList.toggle('on', held.r); steer(); };
  const side = e => e.clientX < ($('pl').getBoundingClientRect().right + $('pr').getBoundingClientRect().left) / 2 ? 'l' : 'r';
  for (const id of ['pl', 'pr']) {
    const b = $(id);
    b.addEventListener('pointerdown', e => { e.preventDefault(); b.setPointerCapture(e.pointerId); dirs.set(e.pointerId, side(e)); applyDirs(); });
    b.addEventListener('pointermove', e => { if (dirs.has(e.pointerId) && dirs.get(e.pointerId) !== side(e)) { dirs.delete(e.pointerId); dirs.set(e.pointerId, side(e)); applyDirs(); } });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(t, e => { if (dirs.delete(e.pointerId)) applyDirs(); });
  }
  for (const t of ['gesturestart', 'dblclick']) addEventListener(t, e => e.preventDefault());
  for (const [id, k] of [['pb', 'b']]) {
    const b = $(id), set = v => { held[k] = v; if (v && k !== 'b') lastDir = k === 'l' ? -1 : 1; b.classList.toggle('on', v); steer(); };
    b.addEventListener('pointerdown', e => { e.preventDefault(); b.setPointerCapture(e.pointerId); set(true); });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(t, () => set(false));
  }
  addEventListener('contextmenu', e => e.preventDefault());
  const touch = () => document.body.classList.add('touch');
  if (matchMedia('(pointer:coarse)').matches) touch();
  addEventListener('touchstart', touch, { passive: true });
  $('again').onclick = again;
  try { $('name').value = sessionStorage.getItem('name') || ''; } catch {}
  document.querySelector('form').onsubmit = e => {
    e.preventDefault();
    const n = $('name').value.trim();
    if (!n) { $('msg').textContent = '이름을 먼저 써 주세요'; return $('name').focus(); }
    try { sessionStorage.setItem('name', n); } catch {}
    $('go').disabled = true; $('msg').textContent = '들어가는 중…'; kicked = false; everJoined = false;
    connect(() => ({ t: 'join', name: n }));
  };
}

/* ---------- 선생님 화면 ---------- */
let pickedUrl = '';
function roster(m) {
  if (!$('join').hidden) { $('join').hidden = true; $('big').hidden = false; }
  const local = /^(localhost|127\.|\[::1\])/.test(location.host);
  const urls = local ? m.urls : [{ name: '', url: location.origin }];
  if (!urls.some(u => u.url === pickedUrl)) pickedUrl = urls[0] ? urls[0].url : '';
  showUrl(urls);
  $('count').textContent = $('count2').textContent = m.people.length;
  $('people').replaceChildren(...m.people.map(p => {
    const b = document.createElement('button'); b.textContent = p.n;
    b.onclick = () => { if (confirm(`${p.n} 학생을 내보낼까요?`)) tell({ t: 'kick', id: p.id }); };
    return b;
  }));
  $('botDel').disabled = !m.bots;
}
function showUrl(urls) {
  $('addr').textContent = $('addr2').textContent = pickedUrl.replace('http://', '') || '와이파이나 랜선 연결을 확인해 주세요';
  $('qr').hidden = $('qr2').hidden = !pickedUrl;
  for (const box of [$('others'), $('others2')]) {
    box.replaceChildren();
    if (urls.length < 2) continue;
    box.append('접속이 안 되면 다른 주소로:');
    for (const u of urls) if (u.url !== pickedUrl) {
      const b = document.createElement('button'); b.textContent = `${u.url.replace('http://', '')} (${u.name})`;
      b.onclick = () => { pickedUrl = u.url; showUrl(urls); }; box.append(b);
    }
  }
  if (!pickedUrl) return;
  // 인터넷 주소면 https://는 빼고 보여 준다
  $('addr').textContent = $('addr2').textContent = pickedUrl.replace(/^https?:\/\//, '');
  const q = qrcode(0, 'M'); q.addData(pickedUrl); q.make();
  for (const [c, z] of [[$('qr'), 6], [$('qr2'), 20]]) {
  const n = q.getModuleCount(); c.width = c.height = (n + 4) * z;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#000';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) g.fillRect((x + 2) * z, (y + 2) * z, z, z);
  }
}
if (WATCH) {
  let key = '';
  connect(() => ({ t: 'watch', key }));
  document.querySelector('form').onsubmit = e => { e.preventDefault(); key = $('name').value; tell({ t: 'watch', key }); };
  $('reset').onclick = () => { if (confirm('모든 애벌레를 처음 크기로 되돌릴까요?')) tell({ t: 'reset' }); };
  $('qrOpen').onclick = () => { $('big').hidden = false; };
  $('qrClose').onclick = () => { $('big').hidden = true; };
  $('botAdd').onclick = () => tell({ t: 'bots', n: 1 });
  $('botDel').onclick = () => tell({ t: 'bots', n: 0 });
}

/* ---------- 그리기 ---------- */
const cv = $('c'), g = cv.getContext('2d', { alpha: false });
let W = 0, H = 0, D = 1, sharp = 1.5, prevT = 0, slow = 0;
function size() {
  D = Math.min(devicePixelRatio || 1, sharp);
  W = cv.clientWidth; H = cv.clientHeight; cv.width = W * D; cv.height = H * D;
  const m = $('map'); if (m) { m.width = 260; m.height = 260; }
}
addEventListener('resize', size); size();

function sprite(px, draw) { const c = document.createElement('canvas'); c.width = c.height = px; const x = c.getContext('2d'); x.translate(px / 2, px / 2); x.scale(px / 40, px / 40); x.lineWidth = 2; x.lineJoin = x.lineCap = 'round'; x.strokeStyle = INK; draw(x); return c; }
const dot = (x, a, b, r, f) => { x.beginPath(); x.arc(a, b, r, 0, TAU); x.fillStyle = f; x.fill(); x.stroke(); };
const leafShape = (x, f) => { x.beginPath(); x.moveTo(-13, 8); x.quadraticCurveTo(-10, -13, 14, -11); x.quadraticCurveTo(12, 12, -13, 8); x.fillStyle = f; x.fill(); x.stroke(); x.beginPath(); x.moveTo(-16, 11); x.lineTo(6, -5); x.stroke(); };
const FOODS = [
  x => { dot(x, -4, 2, 9, '#ea4b3c'); x.beginPath(); x.arc(4, 2, 9, 0, TAU); x.fill(); x.stroke(); x.beginPath(); x.rect(-4, -5, 8, 14); x.fill(); x.beginPath(); x.moveTo(0, -6); x.lineTo(2, -13); x.stroke(); }, // 사과
  x => leafShape(x, '#4fae48'),
  x => { x.beginPath(); x.moveTo(-7, 6); x.quadraticCurveTo(-4, -10, 4, -13); x.moveTo(7, 7); x.quadraticCurveTo(8, -6, 4, -13); x.stroke(); dot(x, -7, 8, 7, '#c81e4a'); dot(x, 8, 9, 7, '#c81e4a'); }, // 체리
  x => { for (const [a, b] of [[-6, -6], [6, -6], [0, -5], [-3, 3], [5, 3], [1, 11]]) dot(x, a, b, 5.5, '#7b52c7'); }, // 포도
  x => { x.beginPath(); x.moveTo(0, 14); x.quadraticCurveTo(-15, 0, -9, -7); x.quadraticCurveTo(0, -12, 9, -7); x.quadraticCurveTo(15, 0, 0, 14); x.fillStyle = '#f2557a'; x.fill(); x.stroke(); x.fillStyle = '#ffe9a8'; for (const [a, b] of [[-4, -2], [4, -2], [0, 4]]) x.fillRect(a - 1, b - 1, 2, 3); x.beginPath(); x.ellipse(0, -9, 7, 3, 0, 0, TAU); x.fillStyle = '#4fae48'; x.fill(); x.stroke(); }, // 딸기
  x => { dot(x, 0, 1, 11, '#f79a2b'); x.beginPath(); x.ellipse(4, -11, 5, 2.5, -0.5, 0, TAU); x.fillStyle = '#4fae48'; x.fill(); x.stroke(); }, // 귤
].map(f => sprite(80, f));

const lawn = (() => { // 잔디 무늬
  const c = document.createElement('canvas'); c.width = c.height = 320; const x = c.getContext('2d');
  x.fillStyle = '#d6ecab'; x.fillRect(0, 0, 320, 320); x.fillStyle = '#cfe8a1'; x.fillRect(0, 0, 160, 160); x.fillRect(160, 160, 160, 160);
  x.strokeStyle = '#b3d580'; x.lineWidth = 3; x.lineCap = 'round';
  for (const [a, b] of [[40, 60], [230, 40], [120, 210], [270, 250], [60, 280], [190, 130]]) { x.beginPath(); x.moveTo(a - 6, b - 9); x.lineTo(a, b); x.lineTo(a + 1, b - 12); x.moveTo(a, b); x.lineTo(a + 8, b - 8); x.stroke(); }
  return g.createPattern(c, 'repeat');
})();

const angLerp = (a, b, t) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;
// 화면에 보일 머리 위치와, 거기서부터 뒤로 같은 간격의 마디들
function pose(s, rt) {
  let n = s.k.length - 1; if (n < 0) return false;
  while (n > 0 && s.k[n] > rt) n--;
  const m = Math.min(n + 1, s.k.length - 1), t = m > n ? Math.max(0, Math.min(1, rt - s.k[n])) : 0;
  s.hx = s.x[n] + (s.x[m] - s.x[n]) * t; s.hy = s.y[n] + (s.y[m] - s.y[n]) * t;
  s.shown += (s.s - s.shown) * 0.15; s.r = R.radius(s.shown);
  const gap = s.r * 0.95; let left = R.length(s.shown), need = gap, px = s.hx, py = s.hy;
  const seg = s.seg = [];
  for (let k = n; k >= 0 && left > 0; k--) {
    let dx = s.x[k] - px, dy = s.y[k] - py, d = Math.hypot(dx, dy);
    while (d >= need && left > 0) {
      px += dx / d * need; py += dy / d * need; seg.push(px, py); left -= need; need = gap;
      dx = s.x[k] - px; dy = s.y[k] - py; d = Math.hypot(dx, dy);
    }
    need -= d; left -= d; px = s.x[k]; py = s.y[k];
  }
  const ta = m > n ? angLerp(s.pa, s.a, m === s.k.length - 1 ? t : 0) : s.a;
  s.da = s.da === undefined ? ta : angLerp(s.da, ta, 0.5);
  return true;
}

function drawSnake(s, v, time) {
  const [c1, c2] = paint(s.c), st = stripe(s.c), r = s.r, seg = s.seg, n = seg.length / 2;
  const see = (x, y) => x > v[0] - r * 2 && x < v[2] + r * 2 && y > v[1] - r * 2 && y < v[3] + r * 2;
  g.globalAlpha = s.f & 2 ? 0.55 + 0.3 * Math.sin(time / 90) : 1;
  g.strokeStyle = INK; g.lineWidth = Math.max(2, r * 0.13); g.lineCap = 'round';
  // 발
  g.beginPath();
  for (let i = 1; i < n; i += 2) {
    const x = seg[i * 2], y = seg[i * 2 + 1]; if (!see(x, y)) continue;
    const a = Math.atan2(seg[i * 2 - 1] - y, seg[i * 2 - 2] - x), w = Math.sin(time / (s.f & 1 ? 45 : 90) + i) * 0.35;
    for (const q of [1, -1]) { const b = a + q * (Math.PI / 2) + w * q; g.moveTo(x, y); g.lineTo(x + Math.cos(b) * r * 1.28, y + Math.sin(b) * r * 1.28); }
  }
  g.stroke();
  for (let i = n - 1; i >= 0; i--) {
    const x = seg[i * 2], y = seg[i * 2 + 1]; if (!see(x, y)) continue;
    const q = i > n - 4 ? 0.72 + (n - 1 - i) * 0.08 : 1;
    g.beginPath(); g.arc(x, y, r * q * (0.94 + 0.05 * Math.sin(time / 130 - i * 0.9)), 0, TAU);
    g.fillStyle = st ? c1 : i % 2 ? c1 : c2; g.fill(); g.stroke();
    if (st && i % 2) { g.beginPath(); g.arc(x, y, r * 0.42, 0, TAU); g.fillStyle = '#fffdf3'; g.fill(); }
  }
  // 머리
  if (see(s.hx, s.hy)) {
    g.save(); g.translate(s.hx, s.hy); g.rotate(s.da); g.scale(r, r); g.lineWidth = 0.13;
    for (const q of [1, -1]) { g.beginPath(); g.moveTo(0.3, q * 0.5); g.quadraticCurveTo(0.9, q * 0.7, 1.35, q * (0.95 + 0.08 * Math.sin(time / 120))); g.stroke(); g.beginPath(); g.arc(1.4, q * 0.98, 0.17, 0, TAU); g.fillStyle = c2; g.fill(); g.stroke(); }
    g.beginPath(); g.arc(0, 0, 1.12, 0, TAU); g.fillStyle = c1; g.fill(); g.stroke();
    for (const q of [1, -1]) {
      g.beginPath(); g.arc(0.38, q * 0.46, 0.36, 0, TAU); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 0.08; g.stroke();
      g.beginPath(); g.arc(0.5, q * 0.44, 0.18, 0, TAU); g.fillStyle = INK; g.fill();
    }
    g.restore();
  }
  g.globalAlpha = 1;
}

function puff(s) {
  if (!s.seg) return;
  const [c1, c2] = paint(s.c), n = s.seg.length / 2, gap = Math.max(1, Math.floor(n / 24));
  for (let i = 0; i < n; i += gap) bits.push({ x: s.seg[i * 2], y: s.seg[i * 2 + 1], vx: (Math.random() - .5) * 160, vy: (Math.random() - .5) * 160, r: s.r * 0.7, c: i % 2 ? c1 : c2, t: now() });
}

const cam = { x: 0, y: 0, z: 0.5 };
let lastHud = 0;
function frame() {
  requestAnimationFrame(frame);
  const time = now();
  // 느린 태블릿에서는 자동으로 화질을 낮춰 부드럽게
  const gap = time - prevT; prevT = time;
  if (gap < 200) slow += (gap - slow) * 0.02;
  if (slow > 24 && sharp > 0.75) { sharp -= 0.25; slow = 16; size(); }
  if (base === null) return demo(time);
  const rt = renderTick(), list = [];
  for (const s of snakes.values()) if (pose(s, rt)) list.push(s);
  const me = snakes.get(myId);
  if (WATCH) { cam.x = cam.y = 0; cam.z = Math.min(W, H) / (R.WORLD_R * 2 + 90); }
  else if (me && me.seg) {
    cam.x = me.hx; cam.y = me.hy;
    const z = Math.sqrt(W * H / (1350 * 800)) / (1 + (me.r - 12) / 45);
    cam.z += (z - cam.z) * 0.08;
  }
  begin2d();
  const v = [cam.x - W / 2 / cam.z, cam.y - H / 2 / cam.z, cam.x + W / 2 / cam.z, cam.y + H / 2 / cam.z];
  g.fillStyle = '#8fae72'; g.fillRect(v[0], v[1], v[2] - v[0], v[3] - v[1]);
  g.beginPath(); g.arc(0, 0, R.WORLD_R, 0, TAU); g.fillStyle = lawn; g.fill();
  g.lineWidth = 16; g.strokeStyle = '#8a5a33'; g.stroke(); g.lineWidth = 4; g.strokeStyle = INK; g.beginPath(); g.arc(0, 0, R.WORLD_R + 9, 0, TAU); g.stroke();

  const fs = WATCH ? 1.35 : 1;
  for (const [id, f] of foods) {
    if (f.x < v[0] - 40 || f.x > v[2] + 40 || f.y < v[1] - 40 || f.y > v[3] + 40) continue;
    const grow = Math.min(1, (time - f.b) / 250), z = 30 * fs * grow * (1 + Math.min(.8, (f.v - 1) * .12));
    g.drawImage(FOODS[f.c], f.x - z / 2, f.y - z / 2 + Math.sin(time / 400 + id) * 2, z, z);
  }
  flying = flying.filter(f => {
    const s = snakes.get(f.to), t = (time - f.t) / 160; if (!s || !s.seg || t > 1) return false;
    const z = 30 * fs * (1 - t * .7); g.drawImage(FOODS[f.c], f.x + (s.hx - f.x) * t - z / 2, f.y + (s.hy - f.y) * t - z / 2, z, z); return true;
  });
  list.sort((a, b) => a.s - b.s);
  for (const s of list) drawSnake(s, v, time);
  bits = bits.filter(b => {
    const t = (time - b.t) / 700; if (t > 1) return false;
    g.globalAlpha = 1 - t; g.beginPath(); g.arc(b.x + b.vx * t, b.y + b.vy * t, b.r * (1 - t * .5), 0, TAU); g.fillStyle = b.c; g.fill(); g.globalAlpha = 1; return true;
  });
  // 이름표
  const px = (WATCH ? 17 : 17) / cam.z; g.font = `${px}px Jua,"Malgun Gothic","Apple SD Gothic Neo",sans-serif`; g.textAlign = 'center'; g.lineJoin = 'round';
  for (const s of list) {
    const y = s.hy - s.r * 1.5 - px * 0.5; if (s.hx < v[0] - 150 || s.hx > v[2] + 150 || y < v[1] - 40 || y > v[3] + 60) continue;
    g.lineWidth = px * 0.28; g.strokeStyle = 'rgba(255,253,243,.95)'; g.strokeText(s.n, s.hx, y); g.fillStyle = s.i === myId ? '#d8432f' : INK; g.fillText(s.n, s.hx, y);
  }
  if (me && !WATCH) $('pb').classList.toggle('weak', me.s < 1);
  if (time - lastHud > 250) { lastHud = time; hud(); }
}
function begin2d() { g.setTransform(D * cam.z, 0, 0, D * cam.z, D * (W / 2 - cam.x * cam.z), D * (H / 2 - cam.y * cam.z)); }

function hud() {
  const all = [...snakes.values()].sort((a, b) => b.s - a.s || a.i - b.i);
  $('rank').replaceChildren(...all.slice(0, WATCH ? 12 : 10).map((s, i) => {
    const li = document.createElement('li'); if (s.i === myId) li.className = 'me';
    const mk = (c, t) => { const e = document.createElement('span'); e.className = c; e.textContent = t; li.append(e); return e; };
    mk('no', i + 1); mk('dot', '').style.background = paint(s.c)[0]; mk('nm', s.n); mk('', 10 + s.s); return li;
  }));
  if (WATCH) return;
  const me = snakes.get(myId);
  if (me) { $('size').textContent = 10 + me.s; $('place').textContent = `${all.indexOf(me) + 1}등 / ${all.length}`; }
  const m = $('map').getContext('2d'), z = 124 / R.WORLD_R; m.setTransform(1, 0, 0, 1, 0, 0); m.clearRect(0, 0, 260, 260); m.translate(130, 130);
  m.beginPath(); m.arc(0, 0, 125, 0, TAU); m.fillStyle = 'rgba(255,253,243,.8)'; m.fill(); m.lineWidth = 6; m.strokeStyle = '#8a5a33'; m.stroke();
  for (const s of all) if (s !== me && s.hx !== undefined) { m.beginPath(); m.arc(s.hx * z, s.hy * z, 4 + s.r / 6, 0, TAU); m.fillStyle = paint(s.c)[0]; m.fill(); }
  if (me && me.hx !== undefined) { m.beginPath(); m.arc(me.hx * z, me.hy * z, 10, 0, TAU); m.fillStyle = '#d8432f'; m.fill(); m.lineWidth = 4; m.strokeStyle = '#fff'; m.stroke(); }
}

// 첫 화면: 풀밭을 기어 다니는 애벌레들
function demo(time) {
  cam.x = cam.y = 0; cam.z = Math.max(0.7, Math.min(1.2, W / 1200)); begin2d();
  const w = W / cam.z, h = H / cam.z, v = [-w / 2, -h / 2, w / 2, h / 2];
  g.fillStyle = lawn; g.fillRect(v[0], v[1], w, h);
  for (let i = 0; i < 16; i++) g.drawImage(FOODS[i % 6], ((i * 0.618) % 1 - .5) * w - 17, ((i * 0.377 + .1) % 1 - .5) * h - 17, 34, 34);
  [[0, .32, 30, 4], [13, -.36, 24, 1], [9, .02, 20, 6]].forEach(([c, oy, r, sp], j) => {
    const L = 11, span = w + 900, head = ((time * (0.05 + sp * .006) + j * 500) % span) - w / 2 - 100, f = x => oy * h + Math.sin(x / 130 + j) * 34;
    const s = { c, r, f: 0, hx: head, hy: f(head), seg: [] };
    s.da = Math.atan2(f(head + 5) - f(head), 5);
    for (let i = 1; i < L; i++) { const x = head - i * r * .93; s.seg.push(x, f(x)); }
    drawSnake(s, v, time);
  });
}
frame();
