'use strict';
/* ═══════════════════════════════════════════════════════════
   효과음 엔진 — 소리 파일 없이 Web Audio로 직접 합성합니다.
   SFX.play('이름', x, y)  : x, y(타일 좌표)를 주면 거리에 따라 작아지고 좌우로 들립니다.
   ═══════════════════════════════════════════════════════════ */
const SFX = (() => {
  let ac = null, master = null, noiseBuf = null;
  let muted = localStorage.getItem('kvs_mute') === '1';
  const VOL = 0.6;
  const last = {};
  // 같은 소리가 너무 촘촘하게 겹치지 않도록 최소 간격(ms)
  const GAP = { chop: 70, shot: 45, hit: 45, hitS: 45, build: 60, dmgB: 80, step: 120 };
  let listener = () => null;   // () => {x, y}  (화면 중심)

  function unlock() {
    if (!ac) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try { ac = new AC(); } catch { return; }
      const comp = ac.createDynamicsCompressor();
      comp.threshold.value = -14; comp.ratio.value = 6;
      master = ac.createGain();
      master.gain.value = muted ? 0 : VOL;
      master.connect(comp); comp.connect(ac.destination);
      noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ac.state === 'suspended') ac.resume();
  }
  // 휴대폰은 사용자가 화면을 한 번 눌러야 소리가 나옵니다
  addEventListener('pointerdown', unlock, true);
  addEventListener('keydown', unlock, true);

  /* ── 기본 재료 ── */
  function bus(vol, pan) {
    const g = ac.createGain();
    g.gain.value = vol;
    if (ac.createStereoPanner && pan) {
      const p = ac.createStereoPanner(); p.pan.value = pan;
      g.connect(p); p.connect(master);
    } else g.connect(master);
    return g;
  }
  function env(g, t0, v, a, dur) {
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(v, t0 + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  }
  // 음 하나: type 파형, f → f2 로 미끄러짐, t 길이
  function tone(out, { type = 'sine', f = 440, f2 = 0, t = 0.15, v = 0.3, d = 0, a = 0.005, lp = 0 }) {
    const t0 = ac.currentTime + d;
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t0);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t0 + t);
    env(g, t0, v, a, t);
    if (lp) {
      const fl = ac.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = lp;
      o.connect(fl); fl.connect(g);
    } else o.connect(g);
    g.connect(out);
    o.start(t0); o.stop(t0 + t + 0.05);
  }
  // 잡음: 타격감, 바람, 부서지는 소리
  function noise(out, { t = 0.2, v = 0.3, type = 'lowpass', f = 1000, f2 = 0, q = 1, d = 0, a = 0.004 }) {
    const t0 = ac.currentTime + d;
    const s = ac.createBufferSource(), fl = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = noiseBuf;
    s.playbackRate.value = 0.8 + Math.random() * 0.4;
    fl.type = type; fl.Q.value = q;
    fl.frequency.setValueAtTime(f, t0);
    if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t0 + t);
    env(g, t0, v, a, t);
    s.connect(fl); fl.connect(g); g.connect(out);
    s.start(t0, Math.random() * 0.5); s.stop(t0 + t + 0.05);
  }
  const rnd = (a, b) => a + Math.random() * (b - a);

  /* ── 소리 목록 ── */
  const S = {
    chop(o) {            // 도끼질
      noise(o, { t: 0.07, v: 0.35, type: 'bandpass', f: rnd(1500, 2200), q: 2 });
      tone(o, { type: 'triangle', f: rnd(170, 210), f2: 110, t: 0.09, v: 0.3 });
    },
    build(o) {           // 쿵 하고 세워짐
      tone(o, { f: 130, f2: 55, t: 0.22, v: 0.5 });
      noise(o, { t: 0.14, v: 0.25, f: 700 });
      tone(o, { type: 'triangle', f: 330, t: 0.06, v: 0.12, d: 0.05 });
    },
    hit(o) {             // 괴수의 묵직한 일격
      noise(o, { t: 0.13, v: 0.5, f: 900, f2: 200 });
      tone(o, { type: 'square', f: 95, f2: 45, t: 0.13, v: 0.25, lp: 600 });
    },
    hitS(o) {            // 생존자의 가벼운 공격
      tone(o, { type: 'triangle', f: rnd(560, 680), f2: 280, t: 0.06, v: 0.2 });
      noise(o, { t: 0.05, v: 0.2, type: 'highpass', f: 2500 });
    },
    shot(o) {            // 방어탑 발사
      tone(o, { type: 'square', f: rnd(850, 1000), f2: 260, t: 0.09, v: 0.1, lp: 3000 });
      noise(o, { t: 0.04, v: 0.08, type: 'highpass', f: 4000 });
    },
    dmgB(o) {            // 벽이 맞음
      noise(o, { t: 0.1, v: 0.25, type: 'bandpass', f: rnd(400, 600), q: 1.5 });
    },
    roar(o) {            // 포효
      const t0 = ac.currentTime;
      const og = ac.createOscillator(), lfo = ac.createOscillator(), lg = ac.createGain(), g = ac.createGain(), fl = ac.createBiquadFilter();
      og.type = 'sawtooth';
      og.frequency.setValueAtTime(95, t0); og.frequency.exponentialRampToValueAtTime(42, t0 + 0.9);
      lfo.frequency.value = 28; lg.gain.value = 18; lfo.connect(lg); lg.connect(og.frequency);
      fl.type = 'lowpass'; fl.frequency.value = 700;
      env(g, t0, 0.5, 0.05, 0.95);
      og.connect(fl); fl.connect(g); g.connect(o);
      og.start(t0); lfo.start(t0); og.stop(t0 + 1); lfo.stop(t0 + 1);
      noise(o, { t: 0.9, v: 0.45, f: 600, f2: 120, a: 0.05 });
    },
    dash(o) {            // 휙
      noise(o, { t: 0.32, v: 0.45, type: 'bandpass', f: 300, f2: 2400, q: 1.2, a: 0.03 });
      tone(o, { type: 'sawtooth', f: 80, f2: 160, t: 0.25, v: 0.12, lp: 500 });
    },
    die(o) {             // 쓰러짐
      tone(o, { type: 'sawtooth', f: 420, f2: 55, t: 0.55, v: 0.25, lp: 1500 });
      noise(o, { t: 0.3, v: 0.25, f: 800, f2: 150 });
    },
    mdie(o) {            // 괴수 처치
      tone(o, { type: 'sawtooth', f: 160, f2: 30, t: 1.3, v: 0.4, lp: 900 });
      noise(o, { t: 1.0, v: 0.4, f: 500, f2: 80, a: 0.02 });
      [523, 659, 784, 1046].forEach((f, i) => tone(o, { type: 'triangle', f, t: 0.25, v: 0.15, d: 0.5 + i * 0.09 }));
    },
    bdie(o) {            // 건물 무너짐
      noise(o, { t: 0.6, v: 0.55, f: 1200, f2: 90 });
      tone(o, { f: 85, f2: 35, t: 0.4, v: 0.4 });
      for (let i = 0; i < 4; i++) noise(o, { t: 0.05, v: 0.2, type: 'bandpass', f: rnd(600, 1800), q: 3, d: 0.08 + i * rnd(0.04, 0.09) });
    },
    lvl(o) {             // 레벨 업
      [392, 523, 659, 784].forEach((f, i) => tone(o, { type: 'square', f, t: 0.14, v: 0.12, d: i * 0.07, lp: 2500 }));
    },
    up(o) {              // 업그레이드
      tone(o, { type: 'triangle', f: 660, f2: 990, t: 0.14, v: 0.22 });
      tone(o, { type: 'sine', f: 1320, t: 0.25, v: 0.15, d: 0.09 });
    },
    spawn(o) {           // 괴수 출현 (불길한 뿔피리)
      const t0 = ac.currentTime;
      for (const f of [55, 58.3, 82.4]) {
        const og = ac.createOscillator(), g = ac.createGain(), fl = ac.createBiquadFilter();
        og.type = 'sawtooth'; og.frequency.value = f;
        fl.type = 'lowpass'; fl.frequency.setValueAtTime(200, t0); fl.frequency.linearRampToValueAtTime(900, t0 + 0.8); fl.frequency.linearRampToValueAtTime(150, t0 + 2.4);
        g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.22, t0 + 0.5); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 2.6);
        og.connect(fl); fl.connect(g); g.connect(o); og.start(t0); og.stop(t0 + 2.7);
      }
      noise(o, { t: 1.2, v: 0.5, f: 300, f2: 60, a: 0.01 });
    },
    night(o) {           // 밤 — 낮은 종소리
      for (const [f, v] of [[196, 0.3], [293.7, 0.15], [392, 0.08]]) tone(o, { f, t: 2.8, v, a: 0.01 });
      tone(o, { f: 98, t: 3, v: 0.25, a: 0.3 });
    },
    day(o) {             // 아침 — 맑은 차임
      [523, 659, 784].forEach((f, i) => tone(o, { type: 'triangle', f, t: 1.0, v: 0.15, d: i * 0.12 }));
    },
    beat(o) {            // 심장 박동 (괴수가 가까울 때)
      tone(o, { f: 62, f2: 40, t: 0.14, v: 0.6 });
      tone(o, { f: 55, f2: 36, t: 0.16, v: 0.45, d: 0.2 });
    },
    hurt(o) {            // 내가 맞음
      noise(o, { t: 0.15, v: 0.4, f: 1400, f2: 300 });
      tone(o, { type: 'square', f: 200, f2: 90, t: 0.15, v: 0.15, lp: 1200 });
    },
    click(o) { tone(o, { type: 'triangle', f: 880, t: 0.04, v: 0.12 }); },
    err(o) { tone(o, { type: 'square', f: 150, t: 0.14, v: 0.12, lp: 900 }); tone(o, { type: 'square', f: 120, t: 0.14, v: 0.12, d: 0.1, lp: 900 }); },
    win(o) { [523, 659, 784, 1046, 784, 1046].forEach((f, i) => tone(o, { type: 'square', f, t: 0.22, v: 0.13, d: i * 0.13, lp: 3000 })); },
    lose(o) { [392, 349, 311, 262].forEach((f, i) => tone(o, { type: 'sawtooth', f, t: 0.4, v: 0.13, d: i * 0.25, lp: 1400 })); },
    start(o) { [262, 392, 523].forEach((f, i) => tone(o, { type: 'triangle', f, t: 0.3, v: 0.18, d: i * 0.1 })); },
  };

  function play(name, x, y, vol = 1) {
    if (!ac || muted || ac.state !== 'running' || !S[name]) return;
    const now = performance.now();
    if (GAP[name] && now - (last[name] || 0) < GAP[name]) return;
    let v = vol, pan = 0;
    if (x != null) {
      const L = listener();
      if (L) {
        const dx = x - L.x, dy = y - L.y, dist = Math.hypot(dx, dy);
        const k = 1 - Math.max(0, Math.min(1, (dist - 7) / 18));   // 7칸까지는 그대로, 25칸이면 안 들림
        if (k <= 0.02) return;
        v *= k;
        pan = Math.max(-1, Math.min(1, dx / 14)) * 0.7;
      }
    }
    last[name] = now;
    try { S[name](bus(v, pan)); } catch { /* 소리 실패는 무시 */ }
  }

  function setMuted(m) {
    muted = m;
    localStorage.setItem('kvs_mute', m ? '1' : '0');
    if (master) master.gain.setTargetAtTime(m ? 0 : VOL, ac.currentTime, 0.05);
  }

  return {
    play, unlock, setMuted,
    get muted() { return muted; },
    get state() { return ac ? ac.state : 'none'; },
    setListener(fn) { listener = fn; },
  };
})();
