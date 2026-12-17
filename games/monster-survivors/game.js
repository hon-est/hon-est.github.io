'use strict';
/* ═══════════════════════════════════════════════════════════
   괴수 vs 생존자 — 클라이언트
   서버에서 받은 상태를 그리고, 마우스/터치 입력을 서버로 보냅니다.
   ═══════════════════════════════════════════════════════════ */
const TS = 32;            // 타일 1칸 = 32px
const SNAP_MS = 100;      // 서버 상태 전송 간격
const BKINDS = ['wall', 'tower', 'mine'];
const $ = (id) => document.getElementById(id);
const cv = $('cv'), ctx = cv.getContext('2d');
const mini = $('mini'), mctx = mini.getContext('2d');
const isTouch = matchMedia('(pointer: coarse)').matches;

let ws = null, myPid = null, lobby = null, G = null, screen = 'login';
let dpr = 1, VW = 0, VH = 0;

/* ───────── 화면 전환 ───────── */
function show(id) {
  screen = id;
  for (const s of ['login', 'lobby', 'result']) $(s).classList.toggle('hidden', s !== id);
  $('hud').classList.toggle('hidden', id !== 'game' && id !== 'result');
}

/* ───────── 접속 ───────── */
$('inName').value = localStorage.getItem('kvs_name') || '';
{
  const q = new URLSearchParams(location.search);
  if (q.get('room')) $('inRoom').value = q.get('room');
}
if (location.protocol === 'file:') {
  $('loginMsg').textContent = '서버(server.py)를 실행한 뒤 http://localhost:8080 으로 접속하세요.';
}
$('btnJoin').onclick = join;
$('inName').onkeydown = $('inRoom').onkeydown = (e) => { if (e.key === 'Enter') join(); };

// 접속할 서버 주소:
//  - GitHub Pages(*.github.io)에서 열면 config.js 의 GAME_SERVER (Render 서버)로 접속
//  - 그 밖(내 PC, Render 주소로 직접 열기)에서는 페이지를 준 서버로 접속
function serverUrl() {
  const remote = (window.GAME_SERVER || '').trim().replace(/\/+$/, '');
  if (remote && /\.github\.io$/i.test(location.hostname)) return remote.replace(/^http/i, 'ws') + '/ws';
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return proto + '//' + location.host + '/ws';
}
let connecting = false, tries = 0;
function join() {
  if (ws || connecting) return;
  const name = $('inName').value.trim() || ('생존자' + Math.floor(Math.random() * 1000));
  const room = $('inRoom').value.trim() || 'main';
  localStorage.setItem('kvs_name', name);
  connecting = true; tries = 0;
  const url = serverUrl();
  if (/onrender\.com/i.test(url)) {     // 잠든 무료 서버를 먼저 깨운다
    fetch(url.replace(/^ws/i, 'http').replace(/\/ws$/, '/'), { mode: 'no-cors', cache: 'no-store' }).catch(() => {});
  }
  connect(url, name, room);
}
function connect(url, name, room) {
  $('loginMsg').textContent = tries ? `서버를 깨우는 중입니다... ${tries * 5}초 (처음엔 최대 1분 정도 걸려요)` : '연결 중...';
  let opened = false;
  try { ws = new WebSocket(url); }
  catch (e) { ws = null; connecting = false; $('loginMsg').textContent = '연결할 수 없습니다.'; return; }
  ws.onopen = () => { opened = true; connecting = false; send({ t: 'join', name, room }); };
  ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } onMsg(m); };
  ws.onclose = () => {
    ws = null;
    if (!opened && tries < 24) { tries++; setTimeout(() => connect(url, name, room), 5000); $('loginMsg').textContent = `서버를 깨우는 중입니다... ${tries * 5}초 (처음엔 최대 1분 정도 걸려요)`; return; }
    connecting = false; G = null; show('login');
    $('loginMsg').textContent = opened ? '서버와 연결이 끊어졌습니다.' : '서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.';
  };
}
function send(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }
// 연결 유지: 무료 호스팅은 한동안 들어오는 통신이 없으면 서버를 재우므로 25초마다 신호를 보냅니다
setInterval(() => { if (myPid != null) send({ t: 'ping' }); }, 25000);

function onMsg(m) {
  switch (m.t) {
    case 'hello': myPid = m.id; show('lobby'); break;
    case 'lobby': onLobby(m); break;
    case 'start': startGame(m); break;
    case 's': if (G) onSnap(m); break;
    case 'end': onEnd(m); break;
    case 'err': if (screen === 'lobby') $('lbMsg').textContent = m.m; else hint(m.m, true); SFX.play('err'); break;
    case 'chat': addChat(m.n, m.m, m.sys); break;
  }
}

/* ───────── 로비 ───────── */
function onLobby(m) {
  lobby = m;
  if (m.state === 'lobby' && (screen === 'game' || screen === 'result')) { G = null; show('lobby'); }
  $('lbRoom').textContent = m.room;
  $('lbState').textContent = m.state === 'lobby' ? '대기 중' : '게임 진행 중';
  const lists = { s: $('listS'), m: $('listM'), spec: $('listSpec') };
  for (const k in lists) lists[k].innerHTML = '';
  let cs = 0, cm = 0;
  for (const p of m.players) {
    const li = document.createElement('li');
    li.textContent = p.name;
    if (p.team === 'm') {                 // 들어온 순서대로 좀비, 뱀파이어
      const t = document.createElement('span');
      t.className = 'sp ' + (cm === 0 ? 'z' : 'v');
      t.textContent = cm === 0 ? '좀비' : '뱀파이어';
      li.appendChild(t);
    }
    if (p.id === m.host) { const h = document.createElement('span'); h.className = 'host'; h.textContent = '방장'; li.appendChild(h); }
    if (p.id === myPid) li.classList.add('me');
    lists[p.team].appendChild(li);
    if (p.team === 's') cs++; else if (p.team === 'm') cm++;
  }
  $('cntS').textContent = `${cs}/${m.max[0]}`;
  $('cntM').textContent = `${cm}/${m.max[1]}`;
  const host = m.host === myPid, lob = m.state === 'lobby';
  $('chkFill').checked = m.fill;
  $('chkFill').disabled = !host || !lob;
  $('btnStart').disabled = !host || !lob;
  $('btnStart').textContent = host ? '게임 시작' : '방장이 시작합니다';
  for (const b of document.querySelectorAll('[data-team]')) b.disabled = !lob;
  $('lbMsg').textContent = '';
}
for (const b of document.querySelectorAll('[data-team]')) b.onclick = () => send({ t: 'team', team: b.dataset.team });
$('chkFill').onchange = () => send({ t: 'fill', on: $('chkFill').checked });
$('btnStart').onclick = () => send({ t: 'start' });
$('lbChatIn').onkeydown = (e) => {
  if (e.key === 'Enter' && e.target.value.trim()) { send({ t: 'chat', m: e.target.value }); e.target.value = ''; }
};

function addChat(n, text, sys) {
  const mk = () => {
    const d = document.createElement('div');
    if (sys) { d.className = 'sys'; d.textContent = text; }
    else { const b = document.createElement('b'); b.textContent = n + ': '; d.appendChild(b); d.appendChild(document.createTextNode(text)); }
    return d;
  };
  const log = $('lbChat');
  log.appendChild(mk());
  while (log.children.length > 80) log.firstChild.remove();
  log.scrollTop = log.scrollHeight;
  if (G && !sys) {
    const cl = $('chatLog'), d = mk();
    cl.appendChild(d);
    while (cl.children.length > 6) cl.firstChild.remove();
    setTimeout(() => { d.style.opacity = 0; }, 7000);
    setTimeout(() => d.remove(), 7600);
  }
}

/* ───────── 게임 시작 ───────── */
function startGame(m) {
  const W = m.map.w, H = m.map.h;
  G = {
    W, H, tiles: Uint8Array.from(m.map.tiles, (c) => +c), cfg: m.cfg, team: m.team, species: m.species || 'z',
    you: null, meta: m.meta || {}, units: new Map(), blds: new Map(), bAt: new Map(),
    me: {}, info: { ph: 0, left: 0, pl: 0 }, parts: [],
    cam: { x: W / 2, y: H / 2, z: isTouch ? 0.85 : 1, follow: true },
    mode: null, sel: null, marker: null, hover: null, nightA: 0, hintT: 0,
    decals: [], hurtA: 0, flash: null, banner: null, beatT: 0, beatA: 0,
  };
  SFX.play('start');
  for (const a of m.blds || []) setBld(a);   // 게임 도중 입장했다면 이미 지어진 건물들
  buildMapCanvas();
  setupHUD();
  $('feed').innerHTML = ''; $('chatLog').innerHTML = '';
  show('game');
  resize();
  hint(G.team === 's' ? '나무를 캐서 기지를 지으세요! 괴수가 60초 뒤에 나타납니다.'
    : G.team === 'm' ? '60초 뒤에 출현합니다. 생존자를 모두 사냥하세요!' : '관전 중입니다.');
}

/* ───────── 맵 그리기 (미리 한 장의 그림으로) ───────── */
function hash(x, y) {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function buildMapCanvas() {
  G.mapCv = document.createElement('canvas');
  G.mapCv.width = G.W * TS; G.mapCv.height = G.H * TS;
  const c = G.mapCv.getContext('2d');
  for (let y = 0; y < G.H; y++) for (let x = 0; x < G.W; x++) drawTile(c, x, y);
  G.miniCv = document.createElement('canvas');
  G.miniCv.width = G.W; G.miniCv.height = G.H;
  G.miniImg = G.miniCv.getContext('2d').createImageData(G.W, G.H);
  for (let y = 0; y < G.H; y++) for (let x = 0; x < G.W; x++) miniPixel(x, y);
  G.miniCv.getContext('2d').putImageData(G.miniImg, 0, 0);
}
function miniPixel(x, y) {
  const t = G.tiles[y * G.W + x], i = (y * G.W + x) * 4, d = G.miniImg.data;
  const col = t === 0 ? [58, 104, 52] : t === 1 ? [24, 58, 28] : [92, 92, 96];
  d[i] = col[0]; d[i + 1] = col[1]; d[i + 2] = col[2]; d[i + 3] = 255;
}
function drawTile(c, x, y) {
  const t = G.tiles[y * G.W + x], px = x * TS, py = y * TS, h = hash(x, y);
  const g = 92 + Math.floor(h * 22);
  c.fillStyle = `rgb(${Math.floor(g * 0.52)},${g + 18},${Math.floor(g * 0.48)})`;
  c.fillRect(px, py, TS, TS);
  c.fillStyle = 'rgba(255,255,255,0.06)';
  for (let k = 0; k < 4; k++) {
    const hx = hash(x * 7 + k, y * 13 - k), hy = hash(x * 11 - k, y * 5 + k);
    c.fillRect(px + hx * 28 + 2, py + hy * 28 + 2, 2, 3);
  }
  if (t === 1) {
    c.fillStyle = '#4e342e'; c.fillRect(px + 13, py + 18, 6, 11);
    const ox = (h - 0.5) * 4;
    c.fillStyle = '#1b4d1f'; circ(c, px + 16 + ox, py + 15, 13);
    c.fillStyle = '#2e6b2f'; circ(c, px + 13 + ox, py + 12, 9);
    c.fillStyle = '#3f8a3c'; circ(c, px + 11 + ox, py + 9, 4);
  } else if (t === 2) {
    c.fillStyle = '#55575e';
    c.beginPath();
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * Math.PI * 2, r = 11 + hash(x + k, y - k) * 4;
      const X = px + 16 + Math.cos(a) * r, Y = py + 17 + Math.sin(a) * r * 0.85;
      k ? c.lineTo(X, Y) : c.moveTo(X, Y);
    }
    c.closePath(); c.fill();
    c.fillStyle = '#7a7d86'; circ(c, px + 12, py + 12, 5);
  }
}
function circ(c, x, y, r) { c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); }
function setTile(x, y, v) {
  G.tiles[y * G.W + x] = v;
  drawTile(G.mapCv.getContext('2d'), x, y);
  miniPixel(x, y);
  G.miniCv.getContext('2d').putImageData(G.miniImg, 0, 0);
}

/* ───────── 서버 상태 받기 ───────── */
// 공격/채집을 시작할 때 가까운 상대(없으면 나무·건물) 쪽을 바라보게 한다
function faceTarget(u, x, y) {
  let best = null, bd = 2.6;
  for (const o of G.units.values()) {
    if (!o.alive || o.k === u.k) continue;
    const d = Math.hypot(o.tx - x, o.ty - y);
    if (d < bd) { bd = d; best = [o.tx, o.ty]; }
  }
  if (!best) {
    const cx = Math.floor(x), cy = Math.floor(y);
    for (let ty = cy - 1; ty <= cy + 1; ty++) for (let tx = cx - 1; tx <= cx + 1; tx++) {
      if (tx < 0 || ty < 0 || tx >= G.W || ty >= G.H) continue;
      const hit = u.k === 0 ? G.tiles[ty * G.W + tx] === 1 : G.bAt.has(tx + ',' + ty);
      if (!hit) continue;
      const d = Math.hypot(tx + 0.5 - x, ty + 0.5 - y);
      if (d < bd) { bd = d; best = [tx + 0.5, ty + 0.5]; }
    }
  }
  if (!best) return;
  const dx = best[0] - x, dy = best[1] - y;
  u.dir = Math.abs(dx) > Math.abs(dy) * 0.8 ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
  if (Math.abs(dx) > 0.05) u.face = dx > 0 ? 1 : -1;
}
function species(u) { const m = G.meta[u.id]; return (m && m[3]) || (u.k === 0 ? 'h' : 'z'); }
function setBld(a) {
  const [id, k, tx, ty, hp, mhp, lvl, own] = a;
  const b = { id, kind: BKINDS[k], tx, ty, hp, mhp, lvl, own };
  G.blds.set(id, b); G.bAt.set(tx + ',' + ty, b);
}
function upos(u, now) {
  const a = Math.min(1, (now - u.t0) / SNAP_MS);
  return [u.px + (u.tx - u.px) * a, u.py + (u.ty - u.py) * a];
}
function onSnap(m) {
  const now = performance.now();
  if (m.meta) Object.assign(G.meta, m.meta);
  G.info = { ph: m.ph, left: m.left, pl: m.pl };
  G.me = m.me;
  if (m.me.uid != null && G.you !== m.me.uid) { G.you = m.me.uid; G.cam.follow = true; }
  for (const a of m.u) {
    const [id, k, x, y, hp, mhp, lvl, alive, anim] = a;
    let u = G.units.get(id);
    if (!u) {
      u = { id, k, px: x, py: y, tx: x, ty: y, t0: now, face: 1, dir: 'down', moveT: 0, animT: -1e9, deadT: alive ? 0 : now - 1e4 };
      G.units.set(id, u);
    } else {
      const p = upos(u, now);
      const mdx = x - u.tx, mdy = y - u.ty;
      if (Math.abs(mdx) > 0.02) u.face = mdx > 0 ? 1 : -1;
      if (Math.hypot(mdx, mdy) > 0.02) {      // 움직인 방향으로 몸을 돌린다
        u.dir = Math.abs(mdx) > Math.abs(mdy) * 0.8 ? (mdx > 0 ? 'right' : 'left') : (mdy > 0 ? 'down' : 'up');
        u.moveT = now;
      }
      u.px = p[0]; u.py = p[1]; u.tx = x; u.ty = y; u.t0 = now;
    }
    if (u.hp != null && hp < u.hp) u.flash = 0.15;
    if (anim && !u.anim) { u.animT = now; if (now - u.moveT > 150) faceTarget(u, x, y); }
    if (u.alive && !alive) u.deadT = now;
    u.hp = hp; u.mhp = mhp; u.lvl = lvl; u.alive = !!alive; u.anim = anim;
  }
  // 건물은 바뀐 것(b)과 부서진 것(bx)만 옵니다
  if (m.b) for (const a of m.b) setBld(a);
  if (m.bx) for (const id of m.bx) {
    const b = G.blds.get(id);
    if (b) { G.blds.delete(id); G.bAt.delete(b.tx + ',' + b.ty); }
  }
  for (const f of m.fx) handleFx(f);
  if (G.sel && !G.blds.has(G.sel)) closeSel();
  updateHUD();
}

/* ───────── 효과 ───────── */
function spark(x, y, col, n, spd) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, s = (0.5 + Math.random()) * spd;
    G.parts.push({ t: 'sp', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0.4 + Math.random() * 0.3, max: 0.7, col, sz: 2 + Math.random() * 2 });
  }
}
function floatText(x, y, text, col) { G.parts.push({ t: 'txt', x, y, text, col, life: 1.4, max: 1.4 }); }
function handleFx(f) {
  switch (f[0]) {
    case 'hit':
      spark(f[1], f[2], f[3] ? '#ff5252' : '#fff59d', 5, 2.5);
      if (f[3]) {
        const m = nearestUnit(f[1], f[2], 1);
        G.parts.push({ t: m && species(m) === 'v' ? 'slash' : 'claw', x: f[1], y: f[2], flip: m ? m.tx > f[1] : false, life: 0.28, max: 0.28 });
      }
      SFX.play(f[3] ? 'hit' : 'hitS', f[1], f[2]);
      break;
    case 'dmg': onDmg(f[1], f[2], f[3], f[4]); break;
    case 'shot':
      G.parts.push({ t: 'shot', x0: f[1], y0: f[2], x1: f[3], y1: f[4], life: 0.18, max: 0.18 });
      spark(f[3], f[4], '#ffe082', 3, 2);
      SFX.play('shot', f[1], f[2]);
      break;
    case 'roar': {
      const m = nearestUnit(f[1], f[2], 1), vamp = m && species(m) === 'v';
      G.parts.push({ t: 'ring', x: f[1], y: f[2], r: f[3], life: 0.5, max: 0.5, col: vamp ? '#e53935' : '#9ccc65' });
      G.parts.push({ t: 'ring', x: f[1], y: f[2], r: f[3] * 0.7, life: 0.7, max: 0.7, col: vamp ? '#7b1fa2' : '#c0ca33' });
      if (vamp) {                                    // 뱀파이어: 박쥐 떼가 사방으로
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2 + Math.random() * 0.3, s = f[3] * (1.3 + Math.random() * 0.6);
          G.parts.push({ t: 'bat', x: f[1], y: f[2] - 0.5, vx: Math.cos(a) * s, vy: Math.sin(a) * s, rot: Math.random() * 6, life: 0.8, max: 0.8 });
        }
      } else dustRing(f[1], f[2], f[3]);
      shakeAt(f[1], f[2], 12);
      SFX.play('roar', f[1], f[2]);
      break;
    }
    case 'dash': {
      G.parts.push({ t: 'trail', x0: f[1], y0: f[2], x1: f[3], y1: f[4], life: 0.4, max: 0.4 });
      const u = nearestUnit(f[3], f[4], 1), col = u && G.meta[u.id] ? G.meta[u.id][1] : '#ff1744';
      const sp = u ? species(u) : 'z', right = f[3] >= f[1];
      const spr = sp === 'v' ? 'v_atk2' : (right ? 'z_right' : 'z_left');
      for (let i = 0; i < 5; i++) {               // 지나간 자리에 잔상
        const k = i / 5;
        G.parts.push({ t: 'ghost', x: f[1] + (f[3] - f[1]) * k, y: f[2] + (f[4] - f[2]) * k, col, spr, flip: sp === 'v' && !right, life: 0.15 + k * 0.3, max: 0.45 });
      }
      shakeAt(f[3], f[4], 5);
      SFX.play('dash', f[1], f[2]);
      break;
    }
    case 'die':
      spark(f[1], f[2], f[3], 24, 4);
      spark(f[1], f[2], '#b71c1c', 14, 3);
      addDecal(f[1], f[2], 'blood', f[4] === 'm' ? 1.6 : 0.9);
      if (f[4] === 'm') { shakeAt(f[1], f[2], 16); G.parts.push({ t: 'ring', x: f[1], y: f[2], r: 3, life: 0.8, max: 0.8, col: '#ffd54f' }); }
      SFX.play(f[4] === 'm' ? 'mdie' : 'die', f[4] === 'm' ? null : f[1], f[2]);
      break;
    case 'bdie':
      spark(f[1] + 0.5, f[2] + 0.5, '#8d8173', 16, 3);
      spark(f[1] + 0.5, f[2] + 0.5, '#5d5a55', 10, 1.5);
      for (let i = 0; i < 6; i++) G.parts.push({ t: 'dust', x: f[1] + Math.random(), y: f[2] + Math.random(), vx: (Math.random() - 0.5) * 0.6, vy: -0.3 - Math.random() * 0.4, life: 0.9, max: 0.9, r: 6 + Math.random() * 6 });
      addDecal(f[1] + 0.5, f[2] + 0.5, 'rubble', 1);
      shakeAt(f[1] + 0.5, f[2] + 0.5, 5);
      SFX.play('bdie', f[1] + 0.5, f[2] + 0.5);
      break;
    case 'tile':
      setTile(f[1], f[2], f[3]);
      spark(f[1] + 0.5, f[2] + 0.4, '#2e7d32', 12, 2.5);
      break;
    case 'chop':
      spark(f[1] + 0.5, f[2] + 0.4, '#66bb6a', 3, 1.5);
      spark(f[1] + 0.5, f[2] + 0.6, '#a1887f', 2, 2);
      SFX.play('chop', f[1] + 0.5, f[2] + 0.5);
      break;
    case 'build':
      spark(f[1] + 0.5, f[2] + 0.5, '#d7ccc8', 8, 1.5);
      G.parts.push({ t: 'pop', x: f[1], y: f[2], life: 0.25, max: 0.25 });
      SFX.play('build', f[1] + 0.5, f[2] + 0.5);
      break;
    case 'up':
      floatText(f[1] + 0.5, f[2] + 0.2, '▲ Lv' + f[3], '#ffd54f');
      spark(f[1] + 0.5, f[2] + 0.5, '#ffd54f', 10, 2);
      SFX.play('up', f[1] + 0.5, f[2] + 0.5);
      break;
    case 'lvl':
      floatText(f[1], f[2] - 0.8, '레벨 업! Lv' + f[3], '#ff5252');
      G.parts.push({ t: 'lring', x: f[1], y: f[2], life: 0.9, max: 0.9 });
      SFX.play('lvl', f[1], f[2]);
      break;
    case 'spawn':
      G.parts.push({ t: 'ring', x: f[1], y: f[2], r: 6, life: 1.0, max: 1.0, col: '#ff1744' });
      dustRing(f[1], f[2], 2.5);
      shake(16);
      G.flash = { col: '180,0,0', a: 0.45 };
      banner('괴수 출현!', G.team === 's' ? '기지로 숨으세요' : G.team === 'm' ? '사냥을 시작하세요' : '', '#ff5252');
      SFX.play('spawn');
      break;
    case 'phase':
      if (f[1] === 2) { banner('밤이 찾아왔다', '괴수가 더 빠르고 강해집니다', '#a9b8ff'); SFX.play('night'); }
      else { banner('아침이 밝았다', '', '#ffe082'); SFX.play('day'); }
      break;
    case 'msg': feed(f[1]); break;
  }
}
function onDmg(x, y, amt, tid) {
  if (amt < 1) return;
  const t = tid ? G.units.get(tid) : null;
  const col = !tid ? '#d7ccc8' : (t && t.k === 1 ? '#ffe082' : '#ff6b6b');
  if (G.parts.length < 500) {
    G.parts.push({ t: 'num', x: x + (Math.random() - 0.5) * 0.5, y: y - 0.4, text: String(amt), col, big: amt >= 50, life: 0.8, max: 0.8 });
  }
  if (!tid) SFX.play('dmgB', x, y);
  if (tid && tid === G.you) { G.hurtA = Math.min(0.55, (G.hurtA || 0) + 0.35); shake(6); SFX.play('hurt'); }
}
function nearestUnit(x, y, k) {
  let best = null, bd = 1e9;
  for (const u of G.units.values()) {
    if (u.k !== k) continue;
    const d = Math.hypot(u.tx - x, u.ty - y);
    if (d < bd) { bd = d; best = u; }
  }
  return best;
}
function dustRing(x, y, r) {
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    G.parts.push({ t: 'dust', x: x + Math.cos(a) * 0.5, y: y + Math.sin(a) * 0.5, vx: Math.cos(a) * r * 1.4, vy: Math.sin(a) * r * 1.4, life: 0.6, max: 0.6, r: 7 + Math.random() * 5 });
  }
}
function addDecal(x, y, kind, s) {
  const blobs = [];
  const n = kind === 'blood' ? 7 : 9;
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, d = Math.random() * 0.45 * s;
    blobs.push([Math.cos(a) * d, Math.sin(a) * d * 0.7, (kind === 'blood' ? 0.12 + Math.random() * 0.2 : 0.06 + Math.random() * 0.1) * s]);
  }
  G.decals.push({ x, y, kind, blobs, life: 40, max: 40 });
  if (G.decals.length > 80) G.decals.shift();
}
function banner(text, sub, col) { G.banner = { text, sub, col, t0: performance.now(), dur: 2800 }; }
let shakeAmt = 0;
function shake(a) { shakeAmt = Math.max(shakeAmt, a); }
function shakeAt(x, y, a) {
  const d = Math.hypot(x - G.cam.x, y - G.cam.y);
  const k = 1 - Math.max(0, Math.min(1, (d - 6) / 14));
  if (k > 0) shake(a * k);
}
function feed(text) {
  const d = document.createElement('div');
  d.textContent = text;
  $('feed').appendChild(d);
  while ($('feed').children.length > 6) $('feed').firstChild.remove();
  setTimeout(() => { d.style.opacity = 0; }, 6000);
  setTimeout(() => d.remove(), 6600);
  if (isTouch || innerWidth <= 640) hint(text);
}
function hint(text, err) {
  const h = $('hint');
  h.textContent = text;
  h._mode = false;
  h.className = 'show' + (err ? ' err' : '');
  clearTimeout(h._t);
  h._t = setTimeout(() => { h.className = ''; refreshModeHint(); }, 2600);
}
function refreshModeHint() {
  if (!G || $('hint').className) return;
  let t = '';
  if (G.mode && G.mode.startsWith('build:')) t = (isTouch ? '지을 곳을 탭하세요' : '지을 곳을 클릭하세요 (우클릭/Esc 취소)');
  else if (G.mode === 'aim') t = (isTouch ? '돌진할 방향을 탭하세요' : '돌진할 곳을 클릭하세요');
  const me = G.you != null ? G.units.get(G.you) : null;
  if (!t && G.team !== 'spec' && me && !me.alive) t = '쓰러졌습니다 — 관전 중 (화면을 드래그해서 둘러보세요)';
  if (!t && G.team === 'm' && G.you == null) t = '출현 대기 중...';
  if (t) { $('hint').textContent = t; $('hint').className = 'show'; $('hint')._mode = true; }
}

/* ───────── HUD ───────── */
function costText(c) {
  const a = [];
  if (c.wood) a.push(`나무 ${c.wood}`);
  if (c.gold) a.push(`금 ${c.gold}`);
  return a.join(' · ');
}
function setupHUD() {
  const sBar = $('sBar'), mBar = $('mBar');
  sBar.innerHTML = ''; mBar.innerHTML = '';
  closeSel();
  if (G.team === 's') {
    BKINDS.forEach((k, i) => {
      const c = G.cfg.buildings[k], b = document.createElement('button');
      b.dataset.k = k;
      b.innerHTML = `<i>${i + 1}</i><b>${c.name}</b><small>${costText(c)}</small>`;
      b.onclick = () => setMode(G.mode === 'build:' + k ? null : 'build:' + k);
      sBar.appendChild(b);
    });
    const w = document.createElement('button');
    w.id = 'btnWeapon';
    w.onclick = () => send({ t: 'wp' });
    sBar.appendChild(w);
  } else if (G.team === 'm') {
    const mk = (id, key, name, fn) => {
      const b = document.createElement('button');
      b.id = id; b.innerHTML = `<i>${key}</i><b>${name}</b><small></small><span class="cd hidden"></span>`;
      b.onclick = fn; mBar.appendChild(b);
    };
    const vamp = G.species === 'v';
    mk('btnDash', 'Q', vamp ? '급습' : '돌진', () => setMode(G.mode === 'aim' ? null : 'aim'));
    mk('btnRoar', 'W', vamp ? '박쥐 떼' : '울부짖음', () => send({ t: 'sk', s: 2 }));
  }
}
function setMode(m) {
  if (m !== G.mode) SFX.play('click');
  G.mode = m;
  for (const b of $('sBar').querySelectorAll('[data-k]')) b.classList.toggle('on', m === 'build:' + b.dataset.k);
  const d = $('btnDash'); if (d) d.classList.toggle('on', m === 'aim');
  const h = $('hint');
  if (h._mode) { h.className = ''; h._mode = false; }
  refreshModeHint();
}
function fmt(s) { s = Math.max(0, Math.ceil(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
function updateHUD() {
  const inf = G.info, ph = $('phase');
  if (inf.ph === 0) { ph.textContent = `준비 시간 — 괴수 출현까지 ${fmt(inf.left)}`; ph.className = 'prep'; }
  else {
    ph.textContent = (inf.ph === 1 ? `☀ 낮 · 밤까지 ${fmt(inf.pl)}` : `🌙 밤 · 낮까지 ${fmt(inf.pl)}`) + `  |  생존 목표 ${fmt(inf.left)}`;
    ph.className = inf.ph === 2 ? 'night' : '';
  }
  const me = G.me, res = $('res'), u = G.you != null ? G.units.get(G.you) : null;
  const dead = !!(u && !u.alive);
  $('sBar').classList.toggle('hidden', dead);
  $('mBar').classList.toggle('hidden', dead);
  if (dead && G.mode) setMode(null);
  if (G.team === 's' && me.uid != null) {
    res.innerHTML = `<span class="wd">나무 ${me.w}</span> · <b>금 ${me.g}</b> · 무기 Lv${me.wl} · 처치 ${me.k}`;
    for (const b of $('sBar').querySelectorAll('[data-k]')) {
      const c = G.cfg.buildings[b.dataset.k];
      b.classList.toggle('poor', me.w < c.wood || me.g < c.gold);
    }
    const sc = G.cfg.survivor, wb = $('btnWeapon');
    const cost = sc.weaponCost * me.wl;
    wb.innerHTML = `<i>4</i><b>무기 강화</b><small>${me.wl >= sc.weaponMax ? '최대' : '금 ' + cost}</small>`;
    wb.classList.toggle('poor', me.g < cost);
  } else if (G.team === 'm' && me.uid != null && u) {
    res.innerHTML = `<span class="lv">Lv${u.lvl}</span> · <span class="xp">경험치 ${me.xp}/${me.need}</span> · 처치 ${me.k}`;
    const setCd = (id, v, max) => {
      const b = $(id); if (!b) return;
      const s = b.querySelector('.cd'), sm = b.querySelector('small');
      s.classList.toggle('hidden', !(v > 0));
      s.textContent = v > 0 ? Math.ceil(v) : '';
      sm.textContent = `${max}초`;
    };
    setCd('btnDash', me.c1, G.cfg.monster.dashCd);
    setCd('btnRoar', me.c2, G.cfg.monster.roarCd);
  } else if (G.team === 'm') {
    res.textContent = '괴수 — 출현 대기 중';
  } else {
    res.textContent = '관전 중';
  }
  if (G.sel) renderSel();
  if (!$('hint').className || $('hint')._mode) { $('hint')._mode = false; $('hint').className = ''; refreshModeHint(); }
}
function openSel(id) { G.sel = id; renderSel(); $('selPanel').classList.remove('hidden'); }
function closeSel() { if (G) G.sel = null; $('selPanel').classList.add('hidden'); }
function renderSel() {
  const b = G.blds.get(G.sel); if (!b) { closeSel(); return; }
  const c = G.cfg.buildings[b.kind], p = $('selPanel');
  const owner = G.meta[b.own] ? G.meta[b.own][0] : '?';
  let extra = '';
  if (b.kind === 'tower') extra = `공격력 ${Math.round(c.dmg * (1 + 0.4 * (b.lvl - 1)))} · 사거리 ${(c.range + 0.3 * (b.lvl - 1)).toFixed(1)}`;
  if (b.kind === 'mine') extra = `금 +${(c.income * b.lvl).toFixed(1)}/초 (주인에게)`;
  const max = b.lvl >= G.cfg.upgradeMax, cost = G.cfg.upgradeGold * b.lvl;
  const key = `${b.id}|${b.lvl}|${b.hp}|${G.me.g}`;
  if (p._key === key) return;
  p._key = key;
  p.innerHTML = `<div class="t"><span>${c.name} Lv${b.lvl}</span><button class="x">✕</button></div>
    <div>체력 ${b.hp} / ${b.mhp}</div><div>주인: ${escapeHtml(owner)}</div>${extra ? `<div>${extra}</div>` : ''}
    <button class="up" ${max || G.team !== 's' ? 'disabled' : ''}>${max ? '최대 레벨' : `업그레이드 (금 ${cost}) · 체력 회복`}</button>`;
  p.querySelector('.x').onclick = closeSel;
  p.querySelector('.up').onclick = () => send({ t: 'up', id: b.id });
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

$('btnCenter').onclick = () => { if (G) G.cam.follow = true; };
SFX.setListener(() => (G ? { x: G.cam.x, y: G.cam.y } : null));
function toggleSound() {
  SFX.setMuted(!SFX.muted);
  $('btnSound').textContent = SFX.muted ? '소리 꺼짐' : '소리 켜짐';
  $('btnSound').classList.toggle('on', SFX.muted);
  if (!SFX.muted) SFX.play('click');
}
$('btnSound').textContent = SFX.muted ? '소리 꺼짐' : '소리 켜짐';
$('btnSound').classList.toggle('on', SFX.muted);
$('btnSound').onclick = toggleSound;
$('btnChat').onclick = openChat;
$('btnFull').onclick = () => {
  const d = document.documentElement;
  if (document.fullscreenElement) document.exitFullscreen();
  else if (d.requestFullscreen) d.requestFullscreen().catch(() => {});
};
function openChat() { const c = $('chatIn'); c.classList.remove('hidden'); c.focus(); }
$('chatIn').onkeydown = (e) => {
  e.stopPropagation();
  if (e.key === 'Enter') { if (e.target.value.trim()) send({ t: 'chat', m: e.target.value }); e.target.value = ''; e.target.blur(); }
  if (e.key === 'Escape') e.target.blur();
};
$('chatIn').onblur = () => $('chatIn').classList.add('hidden');

/* ───────── 결과 ───────── */
function onEnd(m) {
  const mine = G && G.team === m.win;
  SFX.play(G && G.team !== 'spec' && !mine ? 'lose' : 'win');
  $('resTitle').textContent = (m.win === 's' ? '생존자 승리!' : '괴수 승리!') + (G && G.team !== 'spec' ? (mine ? ' — 이겼습니다' : ' — 졌습니다') : '');
  $('resReason').textContent = m.reason;
  const t = $('resTable');
  t.innerHTML = '<tr><th>이름</th><th>진영</th><th>처치</th><th>상태</th></tr>';
  for (const s of m.stats) {
    const tr = document.createElement('tr');
    for (const v of [s[0], s[1] === 's' ? '생존자' : '괴수', s[2], s[3] ? '생존' : '사망']) {
      const td = document.createElement('td'); td.textContent = v; tr.appendChild(td);
    }
    t.appendChild(tr);
  }
  setMode(null);
  show('result');
}

/* ───────── 좌표 ───────── */
function toWorld(sx, sy) {
  const c = G.cam;
  return [(sx - VW / 2) / (c.z * TS) + c.x, (sy - VH / 2) / (c.z * TS) + c.y];
}
function toScreen(wx, wy) {
  const c = G.cam;
  return [(wx - c.x) * c.z * TS + VW / 2, (wy - c.y) * c.z * TS + VH / 2];
}
function clampCam() {
  const c = G.cam;
  c.z = Math.max(0.45, Math.min(2.2, c.z));
  c.x = Math.max(0, Math.min(G.W, c.x));
  c.y = Math.max(0, Math.min(G.H, c.y));
}

/* ───────── 입력: 마우스 + 터치 (Pointer Events 하나로 처리) ───────── */
const ptrs = new Map();
let drag = null, pinch = null;
cv.addEventListener('contextmenu', (e) => e.preventDefault());
cv.addEventListener('pointerdown', (e) => {
  if (!G) return;
  cv.setPointerCapture(e.pointerId);
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (ptrs.size === 1) {
    drag = { sx: e.clientX, sy: e.clientY, cx: G.cam.x, cy: G.cam.y, moved: false, btn: e.button };
  } else if (ptrs.size === 2) {
    drag = null;
    const [a, b] = [...ptrs.values()];
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: G.cam.z, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, cx: G.cam.x, cy: G.cam.y };
  }
});
cv.addEventListener('pointermove', (e) => {
  if (!G) return;
  if (e.pointerType === 'mouse') G.hover = toWorld(e.clientX, e.clientY);
  if (!ptrs.has(e.pointerId)) return;
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && ptrs.size >= 2) {
    const [a, b] = [...ptrs.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    G.cam.z = pinch.z * d / Math.max(10, pinch.d);
    clampCam();
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    G.cam.x = pinch.cx - (mx - pinch.mx) / (G.cam.z * TS);
    G.cam.y = pinch.cy - (my - pinch.my) / (G.cam.z * TS);
    G.cam.follow = false;
  } else if (drag) {
    const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    if (!drag.moved && Math.hypot(dx, dy) > (e.pointerType === 'mouse' ? 6 : 12)) drag.moved = true;
    if (drag.moved) {
      G.cam.follow = false;
      G.cam.x = drag.cx - dx / (G.cam.z * TS);
      G.cam.y = drag.cy - dy / (G.cam.z * TS);
    }
  }
});
function endPtr(e) {
  if (!G) { ptrs.clear(); return; }
  if (drag && !drag.moved && ptrs.size === 1 && e.type === 'pointerup') tap(e.clientX, e.clientY, drag.btn);
  ptrs.delete(e.pointerId);
  if (ptrs.size < 2) pinch = null;
  if (ptrs.size === 0) drag = null;
  else drag = null;   // 핀치 후 남은 손가락으로는 명령하지 않음
}
cv.addEventListener('pointerup', endPtr);
cv.addEventListener('pointercancel', endPtr);
cv.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && G) G.hover = null; });
cv.addEventListener('wheel', (e) => {
  if (!G) return;
  e.preventDefault();
  const before = toWorld(e.clientX, e.clientY);
  G.cam.z *= e.deltaY < 0 ? 1.12 : 1 / 1.12;
  clampCam();
  if (!G.cam.follow) {
    const after = toWorld(e.clientX, e.clientY);
    G.cam.x += before[0] - after[0]; G.cam.y += before[1] - after[1];
  }
}, { passive: false });

// 미니맵: 누르거나 끌면 그 위치로 화면 이동
function miniMove(e) {
  const r = mini.getBoundingClientRect();
  G.cam.x = (e.clientX - r.left) / r.width * G.W;
  G.cam.y = (e.clientY - r.top) / r.height * G.H;
  G.cam.follow = false;
}
mini.addEventListener('pointerdown', (e) => { if (!G) return; mini.setPointerCapture(e.pointerId); miniMove(e); });
mini.addEventListener('pointermove', (e) => { if (G && mini.hasPointerCapture(e.pointerId)) miniMove(e); });

function unitAt(wx, wy, enemyKind) {
  let best = null, bd = 1e9;
  const now = performance.now();
  for (const u of G.units.values()) {
    if (!u.alive || u.k !== enemyKind) continue;
    const [x, y] = upos(u, now), r = u.k === 1 ? 0.95 : 0.6;
    const d = Math.hypot(x - wx, y - wy);
    if (d < r && d < bd) { best = u; bd = d; }
  }
  return best;
}
function tap(sx, sy, btn) {
  const [wx, wy] = toWorld(sx, sy);
  const tx = Math.floor(wx), ty = Math.floor(wy);
  if (btn === 2 && G.mode) { setMode(null); return; }
  const me = G.you != null ? G.units.get(G.you) : null;
  const b = G.bAt.get(tx + ',' + ty);
  if (!me || !me.alive) {               // 관전자: 건물 정보만 볼 수 있음
    if (b) openSel(b.id); else closeSel();
    return;
  }
  const mark = (col) => { G.marker = { x: wx, y: wy, col, t: performance.now() }; };
  if (G.mode && G.mode.startsWith('build:')) {
    send({ t: 'bd', k: G.mode.slice(6), x: tx, y: ty });
    return;
  }
  if (G.mode === 'aim') {
    send({ t: 'sk', s: 1, x: wx, y: wy }); setMode(null); mark('#ff5252'); return;
  }
  const enemy = unitAt(wx, wy, G.team === 's' ? 1 : 0);
  if (enemy) { send({ t: 'at', id: enemy.id }); mark('#ff5252'); closeSel(); return; }
  if (G.team === 'm' && b) { send({ t: 'at', id: b.id }); mark('#ff5252'); return; }
  if (G.team === 's' && b) { openSel(b.id); send({ t: 'mv', x: wx, y: wy }); mark('#81c784'); return; }
  closeSel();
  const tile = (tx >= 0 && ty >= 0 && tx < G.W && ty < G.H) ? G.tiles[ty * G.W + tx] : 2;
  if (tile === 1 && G.team === 's') { send({ t: 'hv', x: tx, y: ty }); mark('#ffd54f'); return; }
  send({ t: 'mv', x: wx, y: wy }); mark('#81c784');
}

addEventListener('keydown', (e) => {
  if (!G || screen !== 'game') return;
  if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
  const k = e.key.toLowerCase();
  if (k === 'enter') { e.preventDefault(); openChat(); return; }
  if (k === 'escape') { setMode(null); closeSel(); return; }
  if (k === ' ') { e.preventDefault(); G.cam.follow = true; return; }
  if (k === 'm') { toggleSound(); return; }
  if (G.team === 's') {
    if (k >= '1' && k <= '3') { const m = 'build:' + BKINDS[+k - 1]; setMode(G.mode === m ? null : m); }
    if (k === '4') send({ t: 'wp' });
    if (k === 'u' && G.sel) send({ t: 'up', id: G.sel });
  } else if (G.team === 'm') {
    if (k === 'q') setMode(G.mode === 'aim' ? null : 'aim');
    if (k === 'w') send({ t: 'sk', s: 2 });
  }
  if (k === 's') send({ t: 'stop' });
});

/* ───────── 그리기 ───────── */
function resize() {
  dpr = Math.min(2, devicePixelRatio || 1);
  VW = innerWidth; VH = innerHeight;
  cv.width = Math.round(VW * dpr); cv.height = Math.round(VH * dpr);
  const r = mini.getBoundingClientRect();
  mini.width = Math.max(1, Math.round(r.width * dpr)); mini.height = Math.max(1, Math.round(r.height * dpr));
}
addEventListener('resize', resize);
resize();

function hpBar(x, y, w, hp, mhp, col) {
  const f = Math.max(0, Math.min(1, hp / mhp));
  ctx.fillStyle = '#000b'; ctx.fillRect(x - w / 2 - 1, y - 1, w + 2, 6);
  ctx.fillStyle = col || (f > 0.5 ? '#66bb6a' : f > 0.25 ? '#ffca28' : '#ef5350');
  ctx.fillRect(x - w / 2, y, w * f, 4);
}
function label(text, x, y, col) {
  ctx.font = '600 11px "Malgun Gothic", sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
  ctx.lineWidth = 3; ctx.strokeStyle = '#000c'; ctx.strokeText(text, x, y);
  ctx.fillStyle = col; ctx.fillText(text, x, y);
}
function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, Math.round(((n >> 16) & 255) * f)), g = Math.min(255, Math.round(((n >> 8) & 255) * f)), b = Math.min(255, Math.round((n & 255) * f));
  return `rgb(${r},${g},${b})`;
}

function drawBld(b, now) {
  const px = b.tx * TS, py = b.ty * TS;
  const own = G.meta[b.own] ? G.meta[b.own][1] : '#999';
  if (b.kind === 'wall') {
    ctx.fillStyle = '#8d8173'; ctx.fillRect(px + 1, py + 1, TS - 2, TS - 2);
    ctx.fillStyle = '#a89c8c'; ctx.fillRect(px + 1, py + 1, TS - 2, 4);
    ctx.strokeStyle = '#5e554b'; ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(px + 1, py + 12); ctx.lineTo(px + TS - 1, py + 12);
    ctx.moveTo(px + 1, py + 22); ctx.lineTo(px + TS - 1, py + 22);
    ctx.moveTo(px + 16, py + 5); ctx.lineTo(px + 16, py + 12);
    ctx.moveTo(px + 9, py + 12); ctx.lineTo(px + 9, py + 22);
    ctx.moveTo(px + 23, py + 12); ctx.lineTo(px + 23, py + 22);
    ctx.moveTo(px + 16, py + 22); ctx.lineTo(px + 16, py + TS - 1);
    ctx.stroke();
    ctx.strokeStyle = '#3e3832'; ctx.strokeRect(px + 1.5, py + 1.5, TS - 3, TS - 3);
  } else if (b.kind === 'tower') {
    ctx.fillStyle = '#4f525c'; ctx.fillRect(px + 2, py + 2, TS - 4, TS - 4);
    ctx.strokeStyle = '#2c2e34'; ctx.lineWidth = 2; ctx.strokeRect(px + 2, py + 2, TS - 4, TS - 4);
    ctx.fillStyle = '#6c707c'; circ(ctx, px + 16, py + 16, 11);
    ctx.fillStyle = own; circ(ctx, px + 16, py + 16, 7);
    ctx.fillStyle = '#222'; circ(ctx, px + 16, py + 16, 3);
  } else {
    ctx.fillStyle = '#5d4a24'; ctx.fillRect(px + 2, py + 2, TS - 4, TS - 4);
    ctx.fillStyle = '#3b2e14'; ctx.fillRect(px + 8, py + 12, 16, 16);
    ctx.fillStyle = '#ffd54f';
    circ(ctx, px + 11, py + 9, 3.5); circ(ctx, px + 20, py + 8, 3); circ(ctx, px + 24, py + 15, 2.5);
    ctx.fillStyle = '#fff59d'; circ(ctx, px + 10, py + 8, 1.2);
  }
  ctx.fillStyle = own; ctx.fillRect(px + 2, py + TS - 6, 5, 4);
  for (let i = 1; i < b.lvl; i++) { ctx.fillStyle = '#ffd54f'; ctx.fillRect(px + TS - 4 - i * 5, py + TS - 6, 3, 3); }
  if (G.sel === b.id) {
    ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 2; ctx.strokeRect(px, py, TS, TS);
    if (b.kind === 'tower') {
      const c = G.cfg.buildings.tower;
      ctx.strokeStyle = '#ffd54f55'; ctx.setLineDash([6, 6]);
      ctx.beginPath(); ctx.arc(px + 16, py + 16, (c.range + 0.3 * (b.lvl - 1)) * TS, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  if (b.hp < b.mhp) hpBar(px + 16, py - 5, 26, b.hp, b.mhp);
}

/* ── 스프라이트로 그리기 ── */
function footRing(px, fy, col, rx, isMe) {
  ctx.fillStyle = '#0007';
  ctx.beginPath(); ctx.ellipse(px, fy, rx, rx * 0.38, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = col; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.ellipse(px, fy, rx + 1, rx * 0.42, 0, 0, Math.PI * 2); ctx.stroke();
  if (isMe) {
    ctx.strokeStyle = '#ffffffdd'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.ellipse(px, fy, rx + 5, rx * 0.42 + 3, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
  }
}
const HUMAN_H = 46;     // 생존자 키(px)
const MONSTER_H = 68;   // 괴수 키(px, 1레벨)
function drawHumanSpr(u, x, y, now) {
  const px = x * TS, fy = y * TS + 11, meta = G.meta[u.id] || ['?', '#ccc'], col = meta[1];
  const sc = SPR.scaleFor('h_down', HUMAN_H);
  if (!u.alive) {                                  // 쓰러진 모습: 옆으로 누워 흐릿하게
    ctx.fillStyle = '#0005'; ctx.beginPath(); ctx.ellipse(px, fy, 20, 6, 0, 0, Math.PI * 2); ctx.fill();
    ctx.save(); ctx.translate(px - 18, fy - 4); ctx.rotate(Math.PI / 2);
    SPR.draw(ctx, 'h_hit', 0, 0, sc, false, 0.55);
    ctx.restore();
    label(meta[0], px, fy - 16, '#9e9e9e');
    return;
  }
  footRing(px, fy, col, 11, u.id === G.you);
  const moving = now - u.moveT < 170;
  const at = now - u.animT;
  let name = 'h_' + u.dir, flip = false;
  if (u.flash > 0) name = 'h_hit';
  else if (at < 320) {                             // 곡괭이 휘두르기
    const i = Math.min(3, Math.floor(at / 80));
    if (u.dir === 'up') name = 'h_up';
    else if (u.dir === 'down') name = i < 2 ? 'h_sw1' : 'h_down';
    else { name = ['h_sw1', 'h_sw2', 'h_sw3', 'h_sw4'][i]; flip = u.dir === 'right' && i > 0; }
  }
  const bob = moving ? -Math.abs(Math.sin(now / 85)) * 3 : 0;
  const tilt = moving ? Math.sin(now / 85) * 0.05 : 0;
  ctx.save(); ctx.translate(px, fy + bob); ctx.rotate(tilt);
  SPR.draw(ctx, name, 0, 0, sc, flip);
  ctx.restore();
  const top = fy - HUMAN_H - 4;
  hpBar(px, top - 6, 28, u.hp, u.mhp);
  label(meta[0], px, top - 8, u.id === G.you ? '#ffd54f' : '#fff');
}
function drawMonsterSpr(u, x, y, now) {
  const px = x * TS, fy = y * TS + 16, meta = G.meta[u.id] || ['?', '#f00'], col = meta[1];
  const sp = species(u);
  const H = MONSTER_H * (1 + Math.min(10, u.lvl - 1) * 0.035);
  const sc = SPR.scaleFor(sp + '_down', H);
  if (!u.alive) {
    if (sp === 'z') SPR.draw(ctx, 'z_die2', px, fy, sc, u.face < 0, 0.9);              // 녹아내린 좀비
    else {
      const k = (now - u.deadT) / 1600;                                                // 박쥐로 흩어짐
      if (k < 1) SPR.draw(ctx, 'v_die', px, fy - 8, sc * (1 + k * 0.4), false, 1 - k);
    }
    return;
  }
  const hov = sp === 'v' ? -7 - Math.sin(now / 260) * 3 : 0;   // 뱀파이어는 살짝 떠 있다
  footRing(px, fy, col, sp === 'v' ? 15 : 18, u.id === G.you);
  const moving = now - u.moveT < 170;
  const at = now - u.animT;
  let name = sp + '_' + u.dir, flip = false;
  if (at < 300) {
    if (u.dir === 'up' || u.dir === 'down') name = sp + '_atk1';
    else { name = sp === 'z' ? (at < 150 ? 'z_atk2' : 'z_atk3') : 'v_atk2'; flip = u.dir === 'left'; }
  }
  let bob = hov, tilt = 0;
  if (moving && sp === 'z') { bob += -Math.abs(Math.sin(now / 140)) * 2.5; tilt = Math.sin(now / 140) * 0.08; }
  if (moving && sp === 'v') tilt = (u.dir === 'left' ? -1 : u.dir === 'right' ? 1 : 0) * 0.12;
  const scale = sc * (u.anim ? 1.06 : 1);
  ctx.save(); ctx.translate(px, fy + bob); ctx.rotate(tilt);
  SPR.draw(ctx, name, 0, 0, scale, flip, 1, u.flash > 0 ? 0.7 : 0);
  ctx.restore();
  const top = fy + hov - H - 6;
  hpBar(px, top - 6, 50, u.hp, u.mhp, '#e53935');
  label(`Lv${u.lvl} ${meta[0]}`, px, top - 8, u.id === G.you ? '#ffd54f' : '#ff8a80');
}

function drawSurvivor(u, x, y, now) {
  if (SPR.ready) return drawHumanSpr(u, x, y, now);
  const px = x * TS, py = y * TS, meta = G.meta[u.id] || ['?', '#ccc'], col = meta[1];
  ctx.fillStyle = '#0006'; ctx.beginPath(); ctx.ellipse(px, py + 9, 10, 4, 0, 0, Math.PI * 2); ctx.fill();
  if (!u.alive) {
    ctx.fillStyle = '#9e9e9e'; ctx.fillRect(px - 2, py - 10, 4, 16); ctx.fillRect(px - 7, py - 5, 14, 4);
    label(meta[0], px, py - 12, '#9e9e9e');
    return;
  }
  const s = u.anim ? 1.12 : 1, r = 10 * s;
  ctx.fillStyle = u.flash > 0 ? '#fff' : col;
  circ(ctx, px, py, r);
  ctx.strokeStyle = shade(col, 0.45); ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = '#ffffff55'; circ(ctx, px - 3, py - 4, 3.5);
  ctx.fillStyle = '#1a1a1a';
  circ(ctx, px + u.face * 3 - 2, py - 1, 1.6); circ(ctx, px + u.face * 3 + 3, py - 1, 1.6);
  // 도끼(무기)
  ctx.strokeStyle = '#6d4c41'; ctx.lineWidth = 2.5;
  const ax = px + u.face * 11, sw = u.anim ? -0.6 : 0.3;
  ctx.beginPath(); ctx.moveTo(ax, py + 4); ctx.lineTo(ax + u.face * Math.sin(sw) * 8, py - 6); ctx.stroke();
  ctx.fillStyle = '#cfd8dc';
  ctx.fillRect(ax + u.face * Math.sin(sw) * 8 - 3, py - 9, 6, 4);
  if (u.id === G.you) {
    ctx.strokeStyle = '#ffffffcc'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.ellipse(px, py + 9, 13, 5, 0, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
  }
  hpBar(px, py - 20, 26, u.hp, u.mhp);
  label(meta[0], px, py - 22, u.id === G.you ? '#ffd54f' : '#fff');
}

function drawMonster(u, x, y, now) {
  if (SPR.ready) return drawMonsterSpr(u, x, y, now);
  const px = x * TS, py = y * TS, meta = G.meta[u.id] || ['?', '#f00'], col = meta[1];
  const r = 19 * (1 + Math.min(10, u.lvl - 1) * 0.035) * (u.anim ? 1.1 : 1);
  ctx.fillStyle = '#0008'; ctx.beginPath(); ctx.ellipse(px, py + r * 0.75, r * 0.95, r * 0.35, 0, 0, Math.PI * 2); ctx.fill();
  if (!u.alive) {
    ctx.fillStyle = '#5d4037'; circ(ctx, px, py, r * 0.7);
    ctx.strokeStyle = '#000'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(px - 8, py - 8); ctx.lineTo(px + 8, py + 8); ctx.moveTo(px + 8, py - 8); ctx.lineTo(px - 8, py + 8); ctx.stroke();
    return;
  }
  const t = now / 1000;
  ctx.fillStyle = shade(col, 0.35);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + t * 0.6;
    ctx.beginPath();
    ctx.moveTo(px + Math.cos(a - 0.22) * r * 0.85, py + Math.sin(a - 0.22) * r * 0.85);
    ctx.lineTo(px + Math.cos(a) * r * 1.3, py + Math.sin(a) * r * 1.3);
    ctx.lineTo(px + Math.cos(a + 0.22) * r * 0.85, py + Math.sin(a + 0.22) * r * 0.85);
    ctx.fill();
  }
  const g = ctx.createRadialGradient(px - r * 0.3, py - r * 0.3, r * 0.1, px, py, r);
  g.addColorStop(0, u.flash > 0 ? '#fff' : col); g.addColorStop(1, '#1a0006');
  ctx.fillStyle = g; circ(ctx, px, py, r);
  ctx.fillStyle = '#ffeb3b';
  ctx.shadowColor = '#ffeb3b'; ctx.shadowBlur = 8;
  circ(ctx, px + u.face * r * 0.2 - 6, py - 4, 3.2); circ(ctx, px + u.face * r * 0.2 + 6, py - 4, 3.2);
  ctx.shadowBlur = 0;
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(px + u.face * r * 0.2, py + 4, 7, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
  hpBar(px, py - r - 14, 48, u.hp, u.mhp, '#e53935');
  label(`Lv${u.lvl} ${meta[0]}`, px, py - r - 16, u.id === G.you ? '#ffd54f' : '#ff8a80');
}

function drawParts(dt) {
  const ps = G.parts;
  for (let i = ps.length - 1; i >= 0; i--) {
    const p = ps[i];
    p.life -= dt;
    if (p.life <= 0) { ps.splice(i, 1); continue; }
    const a = p.life / p.max;
    if (p.t === 'sp') {
      p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.9; p.vy *= 0.9;
      ctx.globalAlpha = a; ctx.fillStyle = p.col; ctx.fillRect(p.x * TS - p.sz / 2, p.y * TS - p.sz / 2, p.sz, p.sz);
    } else if (p.t === 'shot') {
      const k = 1 - a, kb = Math.max(0, k - 0.35);
      const hx = (p.x0 + (p.x1 - p.x0) * k) * TS, hy = (p.y0 + (p.y1 - p.y0) * k) * TS;
      ctx.globalAlpha = 0.5; ctx.strokeStyle = '#ffb300'; ctx.lineWidth = 3; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo((p.x0 + (p.x1 - p.x0) * kb) * TS, (p.y0 + (p.y1 - p.y0) * kb) * TS); ctx.lineTo(hx, hy); ctx.stroke();
      ctx.lineCap = 'butt'; ctx.globalAlpha = 1;
      ctx.shadowColor = '#ffe082'; ctx.shadowBlur = 10; ctx.fillStyle = '#fff8e1';
      circ(ctx, hx, hy, 3.5); ctx.shadowBlur = 0;
    } else if (p.t === 'num') {
      ctx.globalAlpha = Math.min(1, a * 2.5);
      const rise = (1 - a) * 0.9;
      ctx.font = `800 ${p.big ? 17 : 12}px "Malgun Gothic", sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 3; ctx.strokeStyle = '#000c';
      const sc = 1 + Math.max(0, a - 0.8) * 2;
      ctx.save(); ctx.translate(p.x * TS, (p.y - rise) * TS); ctx.scale(sc, sc);
      ctx.strokeText(p.text, 0, 0); ctx.fillStyle = p.col; ctx.fillText(p.text, 0, 0);
      ctx.restore();
    } else if (p.t === 'ghost') {
      if (p.spr && SPR.ready) {
        ctx.globalAlpha = 1;
        SPR.draw(ctx, p.spr, p.x * TS, p.y * TS + 16, SPR.scaleFor(p.spr[0] + '_down', MONSTER_H), p.flip, a * 0.45);
      } else { ctx.globalAlpha = a * 0.45; ctx.fillStyle = p.col; circ(ctx, p.x * TS, p.y * TS, 18); }
    } else if (p.t === 'bat') {
      p.x += p.vx * dt; p.y += p.vy * dt; p.rot += dt * 8;
      ctx.globalAlpha = 1;
      if (SPR.ready) {
        ctx.save(); ctx.translate(p.x * TS, p.y * TS); ctx.rotate(Math.sin(p.rot) * 0.4);
        SPR.draw(ctx, 'v_bats', 0, 10, 0.22, p.vx < 0, Math.min(1, a * 2));
        ctx.restore();
      }
    } else if (p.t === 'slash') {
      ctx.globalAlpha = 1;
      if (SPR.ready) SPR.draw(ctx, 'v_atk3', p.x * TS, p.y * TS + 14, 0.32 * (1.2 - a * 0.2), !p.flip, a * 1.5);
    } else if (p.t === 'claw') {                    // 좀비 할퀴기: 붉은 세 줄
      ctx.globalAlpha = Math.min(1, a * 2); ctx.strokeStyle = '#ff5252'; ctx.lineWidth = 2.5; ctx.lineCap = 'round';
      const k = 1 - a, L = 14 * Math.min(1, k * 3);
      for (let i = -1; i <= 1; i++) {
        const ox = p.x * TS + i * 6, oy = p.y * TS - 10;
        ctx.beginPath(); ctx.moveTo(ox - L / 2, oy - L / 2); ctx.lineTo(ox + L / 2, oy + L / 2); ctx.stroke();
      }
      ctx.lineCap = 'butt';
    } else if (p.t === 'dust') {
      p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.92; p.vy *= 0.92;
      ctx.globalAlpha = a * 0.35; ctx.fillStyle = '#c8bfa8';
      circ(ctx, p.x * TS, p.y * TS, p.r * (1.6 - a * 0.6));
    } else if (p.t === 'pop') {
      ctx.globalAlpha = a; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
      const g = (1 - a) * 8;
      ctx.strokeRect(p.x * TS - g, p.y * TS - g, TS + g * 2, TS + g * 2);
    } else if (p.t === 'lring') {
      ctx.globalAlpha = a; ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 3;
      const up = (1 - a) * 1.2;
      ctx.beginPath(); ctx.ellipse(p.x * TS, (p.y + 0.5 - up) * TS, 24, 9, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(p.x * TS, (p.y + 0.5 - up * 0.5) * TS, 20, 7, 0, 0, Math.PI * 2); ctx.stroke();
    } else if (p.t === 'ring') {
      ctx.globalAlpha = a; ctx.strokeStyle = p.col || '#ff5252'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(p.x * TS, p.y * TS, p.r * TS * (1 - a * 0.7), 0, Math.PI * 2); ctx.stroke();
    } else if (p.t === 'trail') {
      ctx.globalAlpha = a * 0.7; ctx.strokeStyle = '#ff1744'; ctx.lineWidth = 14 * a; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(p.x0 * TS, p.y0 * TS); ctx.lineTo(p.x1 * TS, p.y1 * TS); ctx.stroke(); ctx.lineCap = 'butt';
    } else if (p.t === 'txt') {
      ctx.globalAlpha = Math.min(1, a * 2);
      label(p.text, p.x * TS, (p.y - (1 - a) * 0.8) * TS, p.col);
    }
  }
  ctx.globalAlpha = 1;
}

function drawNight(now, dt) {
  const target = G.info.ph === 2 ? 1 : 0;
  G.nightA += (target - G.nightA) * Math.min(1, dt * 1.2);
  if (G.nightA < 0.01) return;
  const me = G.you != null ? G.units.get(G.you) : null;
  const meAlive = me && me.alive;
  const base = G.team === 'm' ? 0.4 : (!meAlive ? 0.5 : 0.84);
  if (!G.dark) G.dark = document.createElement('canvas');
  const d = G.dark;
  if (d.width !== cv.width || d.height !== cv.height) { d.width = cv.width; d.height = cv.height; }
  const c = d.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.globalCompositeOperation = 'source-over';
  c.clearRect(0, 0, VW, VH);
  c.fillStyle = `rgba(4,6,26,${base * G.nightA})`;
  c.fillRect(0, 0, VW, VH);
  c.globalCompositeOperation = 'destination-out';
  const light = (wx, wy, rt) => {
    const [sx, sy] = toScreen(wx, wy), r = rt * TS * G.cam.z;
    if (sx < -r || sy < -r || sx > VW + r || sy > VH + r) return;
    const g = c.createRadialGradient(sx, sy, r * 0.25, sx, sy, r);
    g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g; c.beginPath(); c.arc(sx, sy, r, 0, Math.PI * 2); c.fill();
  };
  const myKind = G.team === 'm' ? 1 : 0;
  for (const u of G.units.values()) {
    if (!u.alive) continue;
    if (G.team === 'spec' ? u.k === 0 : u.k === myKind) {
      const [x, y] = upos(u, now);
      light(x, y, u.id === G.you ? 6 : (myKind === 1 ? 7 : 3.5));
    }
  }
  if (G.team !== 'm') for (const b of G.blds.values()) if (b.kind === 'tower') light(b.tx + 0.5, b.ty + 0.5, 2.5);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(d, 0, 0);
}

function drawMini(now) {
  const w = mini.width, h = mini.height, sx = w / G.W, sy = h / G.H;
  mctx.imageSmoothingEnabled = false;
  mctx.drawImage(G.miniCv, 0, 0, w, h);
  mctx.fillStyle = '#d7ccc8';
  for (const b of G.blds.values()) mctx.fillRect(b.tx * sx, b.ty * sy, Math.max(1, sx), Math.max(1, sy));
  const hideM = G.team === 's' && G.info.ph === 2;
  const survs = [...G.units.values()].filter((u) => u.alive && u.k === 0);
  for (const u of G.units.values()) {
    if (!u.alive) continue;
    const [x, y] = upos(u, now);
    if (u.k === 1 && hideM && !survs.some((s) => Math.hypot(s.tx - x, s.ty - y) < 6)) continue;
    const meta = G.meta[u.id];
    mctx.fillStyle = u.k === 1 ? '#ff1744' : (meta ? meta[1] : '#fff');
    const r = (u.k === 1 ? 3.2 : 2.2) * dpr;
    mctx.beginPath(); mctx.arc(x * sx, y * sy, r, 0, Math.PI * 2); mctx.fill();
    if (u.id === G.you) { mctx.strokeStyle = '#fff'; mctx.lineWidth = dpr; mctx.stroke(); }
  }
  const c = G.cam, hw = VW / 2 / (c.z * TS), hh = VH / 2 / (c.z * TS);
  mctx.strokeStyle = '#ffffffaa'; mctx.lineWidth = dpr;
  mctx.strokeRect((c.x - hw) * sx, (c.y - hh) * sy, hw * 2 * sx, hh * 2 * sy);
}

function render(now, dt) {
  const cam = G.cam;
  const me = G.you != null ? G.units.get(G.you) : null;
  if (cam.follow && me && me.alive) {
    const p = upos(me, now), k = Math.min(1, dt * 8);
    cam.x += (p[0] - cam.x) * k; cam.y += (p[1] - cam.y) * k;
  }
  clampCam();
  for (const u of G.units.values()) if (u.flash > 0) u.flash -= dt;
  shakeAmt *= Math.pow(0.02, dt);
  const shx = (Math.random() - 0.5) * shakeAmt, shy = (Math.random() - 0.5) * shakeAmt;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#0b0f0a'; ctx.fillRect(0, 0, VW, VH);
  ctx.translate(VW / 2 + shx, VH / 2 + shy);
  ctx.scale(cam.z, cam.z);
  ctx.translate(-cam.x * TS, -cam.y * TS);
  ctx.imageSmoothingEnabled = cam.z < 1;

  // 맵 (보이는 부분만)
  const hw = VW / 2 / cam.z, hh = VH / 2 / cam.z;
  const x0 = Math.max(0, Math.floor(cam.x * TS - hw)), y0 = Math.max(0, Math.floor(cam.y * TS - hh));
  const x1 = Math.min(G.W * TS, Math.ceil(cam.x * TS + hw)), y1 = Math.min(G.H * TS, Math.ceil(cam.y * TS + hh));
  if (x1 > x0 && y1 > y0) ctx.drawImage(G.mapCv, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0);

  // 중앙 건설 금지 구역
  const sz = G.cfg.safeZone;
  ctx.strokeStyle = '#ffffff22'; ctx.setLineDash([8, 8]); ctx.lineWidth = 2;
  ctx.strokeRect((G.W / 2 - sz) * TS, (G.H / 2 - sz) * TS, sz * 2 * TS, sz * 2 * TS);
  ctx.setLineDash([]);

  const vis = (x, y, m) => x * TS > x0 - m * TS && x * TS < x1 + m * TS && y * TS > y0 - m * TS && y * TS < y1 + m * TS;
  // 바닥 흔적 (핏자국, 잔해)
  for (let i = G.decals.length - 1; i >= 0; i--) {
    const d = G.decals[i];
    d.life -= dt;
    if (d.life <= 0) { G.decals.splice(i, 1); continue; }
    if (!vis(d.x, d.y, 2)) continue;
    ctx.globalAlpha = Math.min(1, d.life / 5) * (d.kind === 'blood' ? 0.55 : 0.8);
    ctx.fillStyle = d.kind === 'blood' ? '#5d0a0a' : '#6b645b';
    for (const [dx, dy, r] of d.blobs) {
      if (d.kind === 'blood') circ(ctx, (d.x + dx) * TS, (d.y + dy) * TS, r * TS);
      else ctx.fillRect((d.x + dx - r) * TS, (d.y + dy - r) * TS, r * 2 * TS, r * 2 * TS);
    }
  }
  ctx.globalAlpha = 1;

  for (const b of G.blds.values()) if (vis(b.tx, b.ty, 2)) drawBld(b, now);

  // 건설 미리보기
  if (G.mode && G.mode.startsWith('build:') && me && me.alive) {
    const [mx, my] = upos(me, now);
    ctx.strokeStyle = '#ffffff33'; ctx.lineWidth = 2; ctx.setLineDash([5, 5]);
    ctx.beginPath(); ctx.arc(mx * TS, my * TS, G.cfg.survivor.buildRange * TS, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    if (G.hover) {
      const tx = Math.floor(G.hover[0]), ty = Math.floor(G.hover[1]);
      const ok = tx >= 0 && ty >= 0 && tx < G.W && ty < G.H && G.tiles[ty * G.W + tx] === 0 && !G.bAt.has(tx + ',' + ty)
        && !(Math.abs(tx + 0.5 - G.W / 2) < sz && Math.abs(ty + 0.5 - G.H / 2) < sz)
        && Math.hypot(mx - tx - 0.5, my - ty - 0.5) <= G.cfg.survivor.buildRange;
      ctx.fillStyle = ok ? '#66bb6a66' : '#ef535066';
      ctx.fillRect(tx * TS, ty * TS, TS, TS);
    }
  }

  // 유닛 (아래쪽이 앞에 오도록 정렬)
  const list = [];
  for (const u of G.units.values()) {
    const [x, y] = upos(u, now);
    if (vis(x, y, 3)) list.push([u, x, y]);
    // 괴수가 움직이면 발밑에 흙먼지
    if (u.k === 1 && u.alive && Math.hypot(u.tx - u.px, u.ty - u.py) > 0.05 && Math.random() < dt * 10 && G.parts.length < 500) {
      G.parts.push({ t: 'dust', x: x + (Math.random() - 0.5) * 0.6, y: y + 0.45, vx: (Math.random() - 0.5) * 0.4, vy: -0.2, life: 0.5, max: 0.5, r: 4 + Math.random() * 3 });
    }
  }
  list.sort((a, b) => (a[0].alive - b[0].alive) || (a[2] - b[2]));
  for (const [u, x, y] of list) (u.k === 0 ? drawSurvivor : drawMonster)(u, x, y, now);

  drawParts(dt);

  if (G.marker) {
    const a = 1 - (now - G.marker.t) / 500;
    if (a <= 0) G.marker = null;
    else {
      ctx.globalAlpha = a; ctx.strokeStyle = G.marker.col; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(G.marker.x * TS, G.marker.y * TS, 6 + (1 - a) * 10, 0, Math.PI * 2); ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  drawNight(now, dt);
  drawScreenFx(now, dt, me);
  drawMini(now);
}

/* 화면 전체 연출: 심장 박동, 피격 붉은 테두리, 섬광, 큰 알림 글자 */
function drawScreenFx(now, dt, me) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const alive = me && me.alive;
  // 괴수가 가까우면 심장 박동 (생존자만)
  let closeK = 0;
  if (alive && G.team === 's') {
    let md = 1e9;
    for (const u of G.units.values()) if (u.k === 1 && u.alive) md = Math.min(md, Math.hypot(u.tx - me.tx, u.ty - me.ty));
    if (md < 8) closeK = 1 - md / 8;
  }
  G.beatT -= dt;
  if (closeK > 0 && G.beatT <= 0) {
    SFX.play('beat', null, null, 0.4 + closeK * 0.6);
    G.beatT = 1.3 - closeK * 0.8;
    G.beatA = 0.12 + closeK * 0.2;
  }
  G.beatA = Math.max(0, G.beatA - dt * 0.5);
  G.hurtA = Math.max(0, G.hurtA - dt * 1.2);
  let lowA = 0;
  if (alive && me.hp / me.mhp < 0.3) lowA = 0.18 + Math.sin(now / 180) * 0.08;
  const va = Math.min(0.7, Math.max(G.hurtA, lowA, G.beatA));
  if (va > 0.01) {
    const g = ctx.createRadialGradient(VW / 2, VH / 2, Math.min(VW, VH) * 0.3, VW / 2, VH / 2, Math.hypot(VW, VH) * 0.55);
    g.addColorStop(0, 'rgba(160,0,0,0)'); g.addColorStop(1, `rgba(160,0,0,${va})`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, VW, VH);
  }
  if (G.flash) {
    ctx.fillStyle = `rgba(${G.flash.col},${G.flash.a})`; ctx.fillRect(0, 0, VW, VH);
    G.flash.a -= dt * 0.6;
    if (G.flash.a <= 0) G.flash = null;
  }
  if (G.banner) {
    const b = G.banner, k = (now - b.t0) / b.dur;
    if (k >= 1) G.banner = null;
    else {
      const a = k < 0.12 ? k / 0.12 : k > 0.75 ? (1 - k) / 0.25 : 1;
      const sc = 1 + Math.max(0, 0.12 - k) * 2;
      const big = Math.min(40, VW / 11);
      ctx.save();
      ctx.translate(VW / 2, VH * 0.3); ctx.scale(sc, sc);
      ctx.globalAlpha = a;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = `900 ${big}px "Malgun Gothic", sans-serif`;
      ctx.lineWidth = 6; ctx.strokeStyle = '#000d'; ctx.strokeText(b.text, 0, 0);
      ctx.fillStyle = b.col; ctx.fillText(b.text, 0, 0);
      if (b.sub) {
        ctx.font = `700 ${Math.round(big * 0.42)}px "Malgun Gothic", sans-serif`;
        ctx.lineWidth = 4; ctx.strokeText(b.sub, 0, big * 0.85);
        ctx.fillStyle = '#fff'; ctx.fillText(b.sub, 0, big * 0.85);
      }
      ctx.restore();
    }
  }
}

let lastT = performance.now();
function frame(now) {
  const dt = Math.min(0.1, (now - lastT) / 1000);
  lastT = now;
  if (G && (screen === 'game' || screen === 'result')) render(now, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
