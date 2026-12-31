'use strict';
const $ = id => document.getElementById(id);
const WATCH = document.body.dataset.mode === 'watch';
const R = RULES, TAU = Math.PI * 2, INK = '#24382b';

/* ---------- 색 ---------- */
// 색 12가지 × 무늬 2가지(민무늬, 줄무늬) = 24명
const HUE = ['#ff3b4e', '#ff8a1f', '#ffd52e', '#a6ee2f', '#2fd45f', '#1fd9b4', '#33c6ff', '#3d7bff', '#8d5bff', '#d64dff', '#ff5fae', '#dfe6ef'];
const hue = c => HUE[c % 12], striped = c => c >= 12, bandOf = c => c % 12 === 11 ? '#39465a' : '#f3f6fb';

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
      if (e.by && !WATCH) toast(e.by === myId ? `${e.n} 처치!` : `${e.bn} ▸ ${e.n}`, e.by === myId);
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
  ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
  const mine = ws; ws.binaryType = 'arraybuffer';
  ws.onopen = () => ws.send(JSON.stringify(hello()));
  ws.onmessage = ev => {
    if (typeof ev.data !== 'string') return onState(ev.data);
    const m = JSON.parse(ev.data);
    if (m.t === 'full') onFull(m);
    else if (m.t === 'you') begin(m);
    else if (m.t === 'wait') { myName = m.n; skin = m.c; theme(); everJoined = true; $('join').hidden = true; if (document.activeElement) document.activeElement.blur(); setPhase(m.p); }
    else if (m.t === 'phase') setPhase(m.p);
    else if (m.t === 'time') endTick = m.end;
    else if (m.t === 'over') showResult(m);
    else if (m.t === 'lobby') lobby(m.names);
    else if (m.t === 'no') { kicked = true; showJoin(m.why); mine.close(); }
    else if (m.t === 'roster') roster(m);
    else if (m.t === 'key') { $('big').hidden = true; $('join').hidden = false; $('msg').textContent = m.none ? 'Cloudflare에서 ADMIN_KEY를 먼저 정해 주세요' : m.bad ? '비밀번호가 달라요' : ''; $('name').focus(); }
  };
  ws.onclose = () => {
    if (mine !== ws || kicked) return;
    if (WATCH) { setTimeout(() => connect(hello), 1500); return; }
    if (everJoined) { alive = false; $('dead').hidden = true; showJoin('연결이 끊겼어요. 다시 들어가 볼게요…'); setTimeout(() => { if (mine === ws && !kicked) connect(hello); }, 1500); }
    else showJoin('게임 서버에 연결할 수 없어요. 잠시 뒤 다시 눌러 주세요');
  };
}
const tell = o => ws && ws.readyState === 1 && ws.send(JSON.stringify(o));

// 아직 접속해 있다고 가끔 알린다
setInterval(() => tell({ t: 'here' }), 20000);

/* ---------- 대기실 ---------- */
let cdTimer = 0;
const cdBox = $(WATCH ? 'cd' : 'count');
function setPhase(p) {
  clearInterval(cdTimer); cdBox.textContent = '';
  if (p === 'over') return; // 결과는 showResult가 그린다
  $('over').hidden = true;
  if (p === 'play') { $('wait').hidden = true; return; }
  // 게임판을 비우고 기다린다
  clearBoard();
  $('wait').hidden = false; $('rank').replaceChildren();
  if (!WATCH) { $('dead').hidden = true; $('play').hidden = true; $('waitSub').textContent = `${myName} · 선생님이 시작하면 모두 함께 출발합니다`; }
  $('waitMsg').textContent = p === 'count' ? '곧 시작합니다' : '대기실';
  if (p === 'count') { let n = 3; cdBox.textContent = n; cdTimer = setInterval(() => { cdBox.textContent = --n > 0 ? n : ''; if (n <= 0) clearInterval(cdTimer); }, 1000); }
}
function clearBoard() { alive = false; myId = 0; base = null; $('time').textContent = ''; snakes.clear(); foods.clear(); bits = []; flying = []; }
let endTick = 0;
function showTime() {
  const left = Math.max(0, Math.ceil((endTick - lastTick) * R.TICK_MS / 1000)), e = $('time');
  e.textContent = left > 10 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : left;
  e.classList.toggle('last', left <= 10);
}
function showResult(m) {
  clearBoard(); clearInterval(cdTimer); cdBox.textContent = ''; $('wait').hidden = true; $('over').hidden = false; $('rank').replaceChildren();
  if (!WATCH) { $('dead').hidden = true; $('play').hidden = true; }
  const mk = (box, tag, cls, text) => { const e = document.createElement(tag); e.className = cls; e.textContent = text; box.append(e); return e; };
  const me = m.list.find(r => r.id === m.me);
  $('mine').textContent = me ? (me.r === 1 ? '1등입니다!' : `나는 ${me.r}등`) : '';
  $('podium').replaceChildren(...m.list.slice(0, 3).map((r, i) => {
    const d = document.createElement('div'); d.className = 'p' + (i + 1); d.style.setProperty('--h', hue(r.c));
    mk(d, 'i', '', r.r + '등'); mk(d, 'b', '', r.n); mk(d, 'span', '', '크기 ' + (10 + r.s)); return d;
  }));
  $('final').replaceChildren(...m.list.slice(3).map(r => {
    const li = document.createElement('li'); if (r === me) li.className = 'me';
    mk(li, 'span', 'no', r.r); mk(li, 'span', 'nm', r.n).style.color = hue(r.c); mk(li, 'span', '', 10 + r.s); return li;
  }));
}
function lobby(names) {
  $('names').replaceChildren(...names.map(p => { const e = document.createElement('span'); e.textContent = p.n; e.style.color = hue(p.c); return e; }));
  if (!cdBox.textContent) $('waitMsg').textContent = `대기실 · ${names.length}명`;
}

/* ---------- 학생 화면 ---------- */
function showJoin(text) { $('join').hidden = false; $('play').hidden = true; $('dead').hidden = true; $('wait').hidden = true; $('over').hidden = true; clearInterval(cdTimer); $('go').disabled = false; $('msg').textContent = text || ''; alive = false; loadSkins(); }
function begin(m) {
  myId = m.i; myName = m.n; alive = true;
  if (m.c !== undefined) { skin = m.c; theme(); } everJoined = true;
  $('join').hidden = true; $('dead').hidden = true; $('wait').hidden = true; $('over').hidden = true; $('play').hidden = false;
  if (document.activeElement) document.activeElement.blur();
  sent = ''; steer(true);
}
let deadAt = 0;
function died(e) {
  alive = false; deadAt = now();
  $('why').textContent = e.bn ? `${e.bn}에게 당했습니다` : e.w ? '벽에 부딪혔습니다' : '게임 끝';
  $('len').textContent = 10 + e.s;
  $('result').textContent = '최종 길이' + (e.k ? ` · 처치 ${e.k}` : '');
  $('dead').hidden = false; $('again').disabled = true;
  setTimeout(() => { $('again').disabled = false; }, 1000);
}
function again() { if (!alive && !$('dead').hidden && now() - deadAt > 1000) tell({ t: 'again' }); }
function toast(t, mine) {
  const d = document.createElement('div'); d.textContent = t; if (mine) d.className = 'mine'; $('toast').append(d);
  while ($('toast').children.length > 3) $('toast').firstChild.remove();
  setTimeout(() => d.remove(), 2600);
}

/* 색 고르기: 다른 학생이 고른 색은 흐려지고 누를 수 없다 */
let skin = Math.floor(Math.random() * 24), picked = false;
const theme = () => document.documentElement.style.setProperty('--sk', hue(skin));
function setSkin(c) { skin = c; theme(); for (const b of $('skins').children) b.setAttribute('aria-pressed', +b.dataset.c === c); }
async function loadSkins() {
  if ($('join').hidden || document.hidden) return;
  let used; try { used = await (await fetch('/skins', { cache: 'no-store' })).json(); } catch { return; }
  const full = used.length >= 24;
  for (const b of $('skins').children) b.disabled = !full && used.includes(+b.dataset.c);
  if (!full && used.includes(skin) && !$('go').disabled) {
    const free = HUE.concat(HUE).map((_, i) => i).filter(i => !used.includes(i));
    setSkin(free[Math.floor(Math.random() * free.length)]);
    if (picked) { picked = false; $('msg').textContent = '그 색은 방금 다른 친구가 골랐어요'; }
  }
}
if (!WATCH) {
  for (let c = 0; c < 24; c++) {
    const b = document.createElement('button'), h = hue(c); b.type = 'button'; b.dataset.c = c;
    b.style.background = striped(c) ? `repeating-linear-gradient(90deg,${h} 0 9px,${bandOf(c)} 9px 15px)` : h;
    b.setAttribute('aria-label', `색 ${c % 12 + 1}번 ${striped(c) ? '줄무늬' : '민무늬'}`);
    b.onclick = () => { picked = true; $('msg').textContent = ''; setSkin(c); };
    $('skins').append(b);
  }
  setSkin(skin); loadSkins(); setInterval(loadSkins, 2500);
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
    connect(() => ({ t: 'join', name: n, c: skin }));
  };
}

/* ---------- 선생님 화면 ---------- */
let pickedUrl = '', phase = '';
function roster(m) {
  if (m.p !== phase) { if (phase === '' || m.p === 'play') setPhase(m.p); phase = m.p; }
  if (m.p === 'wait') $('waitMsg').textContent = `대기실 · ${m.people.length}명`;
  $('start').textContent = $('qrStart').textContent = m.p === 'play' ? '처음부터 다시 시작' : m.p === 'over' ? '한 판 더' : '게임 시작';
  $('start').disabled = $('qrStart').disabled = m.p === 'count'; $('lobby').disabled = m.p === 'wait';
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
  const start = () => { if (phase === 'play' && !confirm('지금 게임을 끝내고 처음부터 다시 시작할까요?')) return; $('big').hidden = true; tell({ t: 'start' }); };
  $('start').onclick = $('qrStart').onclick = start;
  $('lobby').onclick = () => { if (confirm('게임을 멈추고 모두 대기실로 보낼까요?')) tell({ t: 'lobby' }); };
  $('qrOpen').onclick = () => { $('big').hidden = false; };
  $('qrClose').onclick = () => { $('big').hidden = true; };
  $('botAdd').onclick = () => tell({ t: 'bots', n: 1 });
  $('botDel').onclick = () => tell({ t: 'bots', n: 0 });
}

/* ---------- 그리기 ---------- */
const cv = $('c'), ctx = cv.getContext('2d', { alpha: false });
let W = 0, H = 0, D = 1, sharp = 1.5, prevT = 0, slow = 0;
const pv = $('preview'), pctx = pv && pv.getContext('2d');
function size() {
  D = Math.min(devicePixelRatio || 1, sharp);
  W = cv.clientWidth; H = cv.clientHeight; cv.width = W * D; cv.height = H * D;
  const m = $('map'); if (m) { m.width = 260; m.height = 260; }
  if (pv) { pv.width = pv.clientWidth * 2; pv.height = pv.clientHeight * 2; }
}
addEventListener('resize', size); size();

const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const mix = (h, to, t) => { const a = rgb(h), b = rgb(to); return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t))})`; };
const fade = (h, a) => `rgba(${rgb(h)},${a})`;
function sprite(px, draw) { const c = document.createElement('canvas'); c.width = c.height = px; const x = c.getContext('2d'); x.translate(px / 2, px / 2); draw(x, px / 2); return c; }
const radial = (x, r, stops, ox = 0, oy = 0) => { const q = x.createRadialGradient(ox, oy, 0, 0, 0, r); for (const [p, c] of stops) q.addColorStop(p, c); x.fillStyle = q; x.beginPath(); x.arc(0, 0, r, 0, TAU); x.fill(); };

// 몸통 마디: 가운데는 밝고 가장자리는 어두워, 겹쳐 놓으면 둥근 관처럼 보인다
const seg3d = h => sprite(96, (x, r) => radial(x, r, [[0, mix(h, '#ffffff', .38)], [.45, h], [.8, mix(h, '#000000', .38)], [.97, mix(h, '#000000', .68)], [1, fade('#000000', 0)]], 0, -r * .12));
const BODY = HUE.map(h => [seg3d(h), seg3d(mixHex(h, '#000000', .2))]);
const BAND = [seg3d(bandOf(0)), seg3d(bandOf(11))];
function mixHex(h, to, t) { const a = rgb(h), b = rgb(to); return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join(''); }
const GLOW = HUE.map(h => sprite(96, (x, r) => radial(x, r, [[0, fade(h, .75)], [.4, fade(h, .3)], [1, fade(h, 0)]])));
const ORB = HUE.map(h => sprite(96, (x, r) => radial(x, r, [[0, '#ffffff'], [.13, mix(h, '#ffffff', .55)], [.3, fade(h, .95)], [.42, fade(h, .38)], [1, fade(h, 0)]])));

const floor = (() => { // 육각형 바닥
  const a = 50, w = 150, h = 87, k = 2, c = document.createElement('canvas'); c.width = w * k; c.height = h * k;
  const x = c.getContext('2d'); x.scale(k, k); x.fillStyle = '#080b10'; x.fillRect(0, 0, w, h);
  for (const [cx, cy] of [[0, 0], [w, 0], [0, h], [w, h], [w / 2, h / 2]]) {
    const q = x.createLinearGradient(0, cy - h / 2, 0, cy + h / 2); q.addColorStop(0, '#202a37'); q.addColorStop(.5, '#161e29'); q.addColorStop(1, '#10161f');
    const path = s => { x.beginPath(); for (const [px, py] of [[a, 0], [a / 2, h / 2], [-a / 2, h / 2], [-a, 0], [-a / 2, -h / 2], [a / 2, -h / 2]]) x.lineTo(cx + px * s, cy + py * s); x.closePath(); };
    path(.93); x.fillStyle = q; x.fill(); path(.8); x.strokeStyle = 'rgba(120,150,190,.05)'; x.lineWidth = 2; x.stroke();
  }
  const p = ctx.createPattern(c, 'repeat'); p.setTransform(new DOMMatrix().scale(1 / k)); return p;
})();

const angLerp = (a, b, t) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;
// 화면에 보일 머리 위치와, 거기서부터 뒤로 같은 간격의 마디들
function pose(s, rt) {
  let n = s.k.length - 1; if (n < 0) return false;
  while (n > 0 && s.k[n] > rt) n--;
  const m = Math.min(n + 1, s.k.length - 1), t = m > n ? Math.max(0, Math.min(1, rt - s.k[n])) : 0;
  s.hx = s.x[n] + (s.x[m] - s.x[n]) * t; s.hy = s.y[n] + (s.y[m] - s.y[n]) * t;
  s.shown += (s.s - s.shown) * 0.15; s.r = R.radius(s.shown);
  const gap = s.r * (WATCH || sharp < 1 ? .6 : .4); let left = R.length(s.shown), need = gap, px = s.hx, py = s.hy;
  const seg = s.seg = [];
  for (let k = n; k >= 0 && left > 0; k--) {
    let dx = s.x[k] - px, dy = s.y[k] - py, d = Math.hypot(dx, dy);
    while (d >= need && left > 0) {
      px += dx / d * need; py += dy / d * need; seg.push(px, py); left -= need; need = gap;
      dx = s.x[k] - px; dy = s.y[k] - py; d = Math.hypot(dx, dy);
    }
    need -= d; left -= d; px = s.x[k]; py = s.y[k];
  }
  const ta = m > n ? angLerp(s.pa, s.a, m === s.k.length - 1 ? t : 0) : s.a, old = s.da === undefined ? ta : s.da;
  s.da = angLerp(old, ta, 0.5);
  // 도는 쪽으로 눈동자가 쏠린다
  s.look = (s.look || 0) * .85 + Math.max(-1, Math.min(1, Math.atan2(Math.sin(ta - old), Math.cos(ta - old)) * 14)) * .15;
  s.heat = (s.heat || 0) + ((s.f & 1) - (s.heat || 0)) * .12;
  return true;
}

function drawSnake(g, s, v, time) {
  const h = s.c % 12, st = striped(s.c), r = s.r, seg = s.seg, n = seg.length / 2, heat = s.heat || 0;
  const see = (x, y, m) => x > v[0] - m && x < v[2] + m && y > v[1] - m && y < v[3] + m;
  // 가속할 때 몸을 따라 흐르는 빛
  if (heat > .03) {
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < n; i += 3) {
      const x = seg[i * 2], y = seg[i * 2 + 1]; if (!see(x, y, r * 3)) continue;
      g.globalAlpha = heat * (.42 + .3 * Math.sin(time / 70 + i * .35)); g.drawImage(GLOW[h], x - r * 2.3, y - r * 2.3, r * 4.6, r * 4.6);
    }
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  }
  const band = BAND[h === 11 ? 1 : 0];
  for (let i = n - 1; i >= 0; i--) {
    const x = seg[i * 2], y = seg[i * 2 + 1]; if (!see(x, y, r * 1.2)) continue;
    const q = r * 1.06 * Math.min(1, .5 + (n - i) * .06), b = (i >> 2) % 2;
    g.drawImage(st && b ? band : BODY[h][st ? 0 : b], x - q, y - q, q * 2, q * 2);
  }
  if (heat > .03) { // 몸통 위로 번지는 하이라이트
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < n; i += 2) {
      const a = Math.sin(time / 70 + i * .35); if (a < .2 || !see(seg[i * 2], seg[i * 2 + 1], r)) continue;
      g.globalAlpha = heat * a * .5; g.drawImage(GLOW[h], seg[i * 2] - r, seg[i * 2 + 1] - r, r * 2, r * 2);
    }
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  }
  if (!see(s.hx, s.hy, r * 3)) return;
  g.save(); g.translate(s.hx, s.hy); g.rotate(s.da); g.scale(r, r);
  g.lineCap = 'round'; g.lineWidth = .12; g.strokeStyle = HUE[h];
  for (const q of [1, -1]) { // 더듬이
    const tip = q * (.8 + .06 * Math.sin(time / 140)); g.beginPath(); g.moveTo(.6, q * .4); g.quadraticCurveTo(1.15, q * .45, 1.5, tip); g.stroke();
    g.drawImage(ORB[h], 1.5 - .42, tip - .42, .84, .84);
  }
  g.rotate(-s.da); g.drawImage(BODY[h][0], -1.14, -1.14, 2.28, 2.28); g.rotate(s.da);
  for (const q of [1, -1]) { // 눈
    g.beginPath(); g.arc(.4, q * .47, .38, 0, TAU); g.fillStyle = '#fff'; g.fill(); g.lineWidth = .05; g.strokeStyle = 'rgba(0,0,0,.45)'; g.stroke();
    g.beginPath(); g.arc(.53, q * .47 + (s.look || 0) * .15, .21, 0, TAU); g.fillStyle = '#0a0d12'; g.fill();
    g.beginPath(); g.arc(.6, q * .47 + (s.look || 0) * .15 - .07, .06, 0, TAU); g.fillStyle = '#fff'; g.fill();
  }
  if (s.f & 2) { g.beginPath(); g.arc(0, 0, 1.75 + .12 * Math.sin(time / 110), 0, TAU); g.lineWidth = .08; g.strokeStyle = 'rgba(255,255,255,.65)'; g.stroke(); } // 보호 시간
  g.restore();
}

function puff(s) { // 빛나는 조각으로 흩어진다
  if (!s.seg) return;
  const n = s.seg.length / 2, gap = Math.max(1, Math.floor(n / 45));
  for (let i = 0; i < n && bits.length < 400; i += gap) bits.push({ x: s.seg[i * 2], y: s.seg[i * 2 + 1], vx: (Math.random() - .5) * 220, vy: (Math.random() - .5) * 220, r: s.r * (1.3 + Math.random()), c: s.c % 12, t: now() });
}

const cam = { x: 0, y: 0, z: 0.5 };
let lastHud = 0;
function view() { ctx.setTransform(D * cam.z, 0, 0, D * cam.z, D * (W / 2 - cam.x * cam.z), D * (H / 2 - cam.y * cam.z)); return [cam.x - W / 2 / cam.z, cam.y - H / 2 / cam.z, cam.x + W / 2 / cam.z, cam.y + H / 2 / cam.z]; }
function orb(g, c, x, y, z) { g.drawImage(ORB[c], x - z / 2, y - z / 2, z, z); }

function frame() {
  requestAnimationFrame(frame);
  const time = now(), g = ctx;
  // 느린 태블릿에서는 자동으로 화질을 낮춰 부드럽게
  const gap = time - prevT; prevT = time;
  if (gap < 200) slow += (gap - slow) * 0.02;
  if (slow > 24 && sharp > 0.75) { sharp -= 0.25; slow = 16; size(); }
  if (base === null || (!WATCH && !$('join').hidden)) return demo(time);
  const rt = renderTick(), list = [];
  for (const s of snakes.values()) if (pose(s, rt)) list.push(s);
  const me = snakes.get(myId);
  if (WATCH) { cam.x = cam.y = 0; cam.z = Math.min(W, H) / (R.WORLD_R * 2 + 90); }
  else if (me && me.seg) {
    cam.x = me.hx; cam.y = me.hy;
    cam.z += (Math.sqrt(W * H / (1350 * 800)) / (1 + (me.r - 12) / 45) - cam.z) * 0.08;
  }
  const v = view();
  // 벽 바깥은 붉게
  g.fillStyle = '#23070d'; g.fillRect(v[0], v[1], v[2] - v[0], v[3] - v[1]);
  g.beginPath(); g.arc(0, 0, R.WORLD_R, 0, TAU); g.fillStyle = floor; g.fill();
  for (const [w, a] of [[70, .1], [36, .16], [14, .35], [5, 1]]) { g.lineWidth = w; g.strokeStyle = `rgba(255,60,80,${a})`; g.stroke(); }

  const fs = WATCH ? 1.7 : 1;
  g.globalCompositeOperation = 'lighter';
  for (const [id, f] of foods) {
    if (f.x < v[0] - 60 || f.x > v[2] + 60 || f.y < v[1] - 60 || f.y > v[3] + 60) continue;
    const grow = Math.min(1, (time - f.b) / 300), p = time / 320 + id * 1.7;
    g.globalAlpha = .82 + .18 * Math.sin(p);
    orb(g, f.c, f.x + Math.cos(p * .5) * 3, f.y + Math.sin(p * .6) * 3, (38 + 5 * Math.sin(p)) * fs * grow * (1 + Math.min(1.1, (f.v - 1) * .16)));
  }
  g.globalAlpha = 1;
  flying = flying.filter(f => {
    const s = snakes.get(f.to), t = (time - f.t) / 170; if (!s || !s.seg || t > 1) return false;
    orb(g, f.c, f.x + (s.hx - f.x) * t, f.y + (s.hy - f.y) * t, 38 * fs * (1 - t * .75)); return true;
  });
  g.globalCompositeOperation = 'source-over';
  list.sort((a, b) => a.s - b.s);
  for (const s of list) drawSnake(g, s, v, time);
  g.globalCompositeOperation = 'lighter';
  bits = bits.filter(b => {
    const t = (time - b.t) / 900; if (t > 1) return false;
    const e = 1 - (1 - t) ** 2, z = b.r * 2 * (1 + t); g.globalAlpha = 1 - t; g.drawImage(GLOW[b.c], b.x + b.vx * e - z, b.y + b.vy * e - z, z * 2, z * 2); return true;
  });
  g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  // 이름
  const px = 15 / cam.z; g.font = `700 ${px}px "Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",sans-serif`; g.textAlign = 'center'; g.lineJoin = 'round'; g.lineWidth = px * .22; g.strokeStyle = 'rgba(5,8,12,.75)';
  for (const s of list) {
    const y = s.hy + s.r * 1.5 + px * 1.1; if (s.hx < v[0] - 150 || s.hx > v[2] + 150 || y < v[1] - 40 || y > v[3] + 60) continue;
    g.strokeText(s.n, s.hx, y); g.fillStyle = s.i === myId ? '#ffffff' : mix(hue(s.c), '#ffffff', .45); g.fillText(s.n, s.hx, y);
  }
  if (me && !WATCH) $('pb').classList.toggle('weak', me.s < 1);
  if (time - lastHud > 250) { lastHud = time; hud(); }
}

function hud() {
  showTime();
  const all = [...snakes.values()].sort((a, b) => b.s - a.s || a.i - b.i);
  $('rank').replaceChildren(...all.slice(0, WATCH ? 12 : 10).map((s, i) => {
    const li = document.createElement('li'); if (s.i === myId) li.className = 'me';
    const mk = (c, t) => { const e = document.createElement('span'); e.className = c; e.textContent = t; li.append(e); return e; };
    mk('no', i + 1); mk('nm', s.n).style.color = hue(s.c); mk('', 10 + s.s); return li;
  }));
  if (WATCH) return;
  const me = snakes.get(myId);
  if (me) { $('size').textContent = 10 + me.s; $('place').textContent = `${all.length}명 중 ${all.indexOf(me) + 1}위`; }
  const m = $('map').getContext('2d'), z = 122 / R.WORLD_R; m.setTransform(1, 0, 0, 1, 0, 0); m.clearRect(0, 0, 260, 260); m.translate(130, 130);
  m.beginPath(); m.arc(0, 0, 124, 0, TAU); m.fillStyle = 'rgba(20,28,38,.7)'; m.fill(); m.lineWidth = 3; m.strokeStyle = 'rgba(255,80,100,.6)'; m.stroke();
  for (const s of all) if (s !== me && s.hx !== undefined) { m.beginPath(); m.arc(s.hx * z, s.hy * z, 4 + s.r / 6, 0, TAU); m.fillStyle = hue(s.c); m.fill(); }
  if (me && me.hx !== undefined) { m.beginPath(); m.arc(me.hx * z, me.hy * z, 9, 0, TAU); m.fillStyle = hue(me.c); m.fill(); m.lineWidth = 4; m.strokeStyle = '#fff'; m.stroke(); }
}

// 첫 화면 배경과, 고른 색 미리보기
function demo(time) {
  const g = ctx; cam.x = time * .02; cam.y = time * .008; cam.z = 1; const v = view();
  g.fillStyle = floor; g.fillRect(v[0], v[1], W, H);
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 46; i++) { const p = time / 400 + i * 2; g.globalAlpha = .45 + .2 * Math.sin(p); orb(g, i % 12, v[0] + ((i * .618) % 1) * W + Math.cos(p * .3) * 9, v[1] + ((i * .377 + .1) % 1) * H + Math.sin(p * .4) * 9, 44); }
  g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  if (!pctx || !pv.width) return;
  const w = pv.width, h = pv.height, r = h * .2, f = x => h / 2 + Math.sin(x / (h * .55) - time / 260) * h * .17, hx = w - r * 3.2;
  pctx.clearRect(0, 0, w, h);
  const s = { c: skin, r, f: 0, heat: .55, hx, hy: f(hx), seg: [], da: Math.atan2(f(hx + 4) - f(hx - 4), 8) };
  for (let x = hx - r * .4; x > r * 2; x -= r * .4) s.seg.push(x, f(x));
  drawSnake(pctx, s, [0, 0, w, h], time);
}
frame();
