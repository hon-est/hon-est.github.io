'use strict';
/* ═══════════════════════════════════════════════════════════
   캐릭터 스프라이트
   public/img/*.png 는 이미지 폴더의 시트에서 tools/extract_sprites.ps1 로 잘라낸 그림입니다.
   h_ = 곡괭이를 든 인간(생존자), z_ = 좀비 괴수, v_ = 뱀파이어 괴수
   ═══════════════════════════════════════════════════════════ */
const SPR = (() => {
  const NAMES = [
    'h_down', 'h_up', 'h_left', 'h_right', 'h_sw1', 'h_sw2', 'h_sw3', 'h_sw4', 'h_idle', 'h_hit',
    'z_down', 'z_up', 'z_left', 'z_right', 'z_atk1', 'z_atk2', 'z_atk3', 'z_die1', 'z_die2',
    'v_down', 'v_up', 'v_left', 'v_right', 'v_atk1', 'v_atk2', 'v_atk3', 'v_bats', 'v_die',
  ];
  const frames = {};
  let loaded = 0;

  // 그림에서 발 위치(맨 아래)와 몸 중심(가로)을 찾아 둔다 → 프레임이 바뀌어도 캐릭터가 흔들리지 않게
  function analyze(im) {
    const c = document.createElement('canvas');
    c.width = im.width; c.height = im.height;
    const x = c.getContext('2d');
    x.drawImage(im, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height).data;
    const rows = new Array(c.height).fill(0);
    let sx = 0, n = 0;
    for (let y = 0; y < c.height; y++) {
      for (let xx = 0; xx < c.width; xx++) {
        if (d[(y * c.width + xx) * 4 + 3] > 60) { rows[y]++; sx += xx; n++; }
      }
    }
    let top = 0, bottom = c.height;
    for (let y = 0; y < c.height; y++) if (rows[y] >= 2) { top = y; break; }
    for (let y = c.height - 1; y >= 0; y--) if (rows[y] >= 4) { bottom = y + 1; break; }
    return { img: c, w: c.width, h: c.height, cx: n ? sx / n : c.width / 2, top, bottom, bh: Math.max(1, bottom - top) };
  }

  for (const n of NAMES) {
    const im = new Image();
    im.onload = () => { frames[n] = analyze(im); loaded++; };
    im.onerror = () => { loaded++; };
    im.src = 'img/' + n + '.png';
  }

  // (x, y) = 발 위치. scale 배율, flip 이면 좌우 반전
  function draw(ctx, n, x, y, scale, flip, alpha, light) {
    const s = frames[n];
    if (!s) return false;
    ctx.save();
    ctx.translate(x, y);
    if (flip) ctx.scale(-1, 1);
    if (alpha != null) ctx.globalAlpha *= alpha;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const dx = -s.cx * scale, dy = -s.bottom * scale, w = s.w * scale, h = s.h * scale;
    ctx.drawImage(s.img, dx, dy, w, h);
    if (light) {                       // 맞았을 때 하얗게 번쩍
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha *= light;
      ctx.drawImage(s.img, dx, dy, w, h);
    }
    ctx.restore();
    return true;
  }

  return {
    draw,
    get ready() { return loaded >= NAMES.length && frames.h_down && frames.z_down && frames.v_down; },
    // 기준 프레임(ref)의 키가 px 픽셀이 되도록 하는 배율
    scaleFor(ref, px) { const s = frames[ref]; return s ? px / s.bh : 0; },
  };
})();
