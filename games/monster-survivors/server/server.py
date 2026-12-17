#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
괴수 vs 생존자 — 온라인 게임 서버
설치 없이 Python 표준 라이브러리만 사용합니다.

실행:   python server.py          (기본 포트 8080)
접속:   http://localhost:8080      (같은 와이파이의 휴대폰은 http://<이 PC의 IP>:8080)

서버가 게임의 모든 판정(이동, 전투, 자원, AI)을 맡고,
브라우저는 입력을 보내고 화면만 그립니다. (치트 방지 + 동기화가 쉬움)
"""
import asyncio
import base64
import hashlib
import heapq
import json
import math
import os
import random
import socket
import struct
import sys
import time
import traceback
from urllib.parse import unquote, urlsplit

try:
    sys.stdout.reconfigure(errors='replace')
except Exception:
    pass

PORT = int(os.environ.get('PORT', '8080'))
HOST = os.environ.get('HOST', '0.0.0.0')
# 게임 화면 파일 위치: 내 PC 구조(server.py 옆 public/) 또는 저장소 구조(server/ 의 상위 폴더)
_HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.environ.get('STATIC_DIR') or next(
    (p for p in (os.path.join(_HERE, 'public'), os.path.dirname(_HERE))
     if os.path.isfile(os.path.join(p, 'index.html'))),
    os.path.join(_HERE, 'public'))
ROOT = os.path.normpath(ROOT)
TICK_RATE = 20          # 초당 게임 계산 횟수
SNAP_EVERY = 2          # 몇 틱마다 화면 정보를 보낼지 (20/2 = 초당 10번)
WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'

# ════════════════════════════════════════════════════════════
#  밸런스 설정 — 숫자만 바꾸면 게임이 바뀝니다
# ════════════════════════════════════════════════════════════
CFG = {
    'mapW': 80, 'mapH': 60,           # 맵 크기(타일)
    'maxSurvivors': 10, 'maxMonsters': 2,
    'prepTime': 60,                   # 괴수 출현까지 준비 시간(초)
    'gameTime': 600,                  # 괴수 출현 후 이만큼 버티면 생존자 승리(초)
    'dayLen': 90, 'nightLen': 45,     # 낮/밤 길이(초)
    'safeZone': 4,                    # 맵 중앙 건설 금지 범위(타일)
    'startWood': 30, 'startGold': 20,
    'treeWood': 50,                   # 나무 한 그루의 나무 양
    'upgradeGold': 25, 'upgradeMax': 5,  # 건물 업그레이드: 금 = upgradeGold × 현재레벨
    'survivor': {
        'hp': 100, 'speed': 3.6, 'dmg': 8, 'range': 1.6, 'cd': 1.0,
        'chop': 3, 'chopCd': 1.0, 'buildRange': 7, 'goldPerSec': 1.0,
        'weaponCost': 30, 'weaponDmg': 6, 'weaponMax': 10,
    },
    'monster': {
        'hp': 2500, 'speed': 3.3, 'dmg': 30, 'bdmg': 45, 'range': 1.5, 'cd': 0.8,
        'regen': 4, 'nightRegen': 12, 'nightSpeed': 1.2, 'nightDmg': 1.25,
        'hpPerLvl': 300, 'dmgPerLvl': 6, 'bdmgPerLvl': 10,
        'xpKill': 100, 'xpBld': 8, 'xpPerSec': 1.0, 'xpBase': 100,
        'dashCd': 8, 'dashDist': 6, 'dashDmg': 40,
        'roarCd': 12, 'roarR': 3.0, 'roarDmg': 50,
    },
    'buildings': {
        'wall':  {'name': '벽',     'wood': 10, 'gold': 0,  'hp': 400},
        'tower': {'name': '방어탑', 'wood': 30, 'gold': 25, 'hp': 200, 'dmg': 10, 'range': 4.5, 'cd': 0.8},
        'mine':  {'name': '금광',   'wood': 30, 'gold': 0,  'hp': 150, 'income': 1.5},
    },
}
BKINDS = ['wall', 'tower', 'mine']
S_COLORS = ['#4fc3f7', '#81c784', '#ffb74d', '#ba68c8', '#f06292',
            '#4db6ac', '#fff176', '#a1887f', '#90a4ae', '#7986cb']
M_COLORS = ['#8bc34a', '#e53935']          # 좀비, 뱀파이어
M_SPECIES = ['z', 'v']                     # 첫 번째 괴수 = 좀비, 두 번째 = 뱀파이어
DIRS = [(1, 0, 1.0), (-1, 0, 1.0), (0, 1, 1.0), (0, -1, 1.0),
        (1, 1, 1.4142), (1, -1, 1.4142), (-1, 1, 1.4142), (-1, -1, 1.4142)]


# ════════════════════════════════════════════════════════════
#  맵 생성  (0 = 풀, 1 = 나무, 2 = 바위)
# ════════════════════════════════════════════════════════════
def gen_map(W, H, rnd):
    t = bytearray(W * H)

    def blob(x0, y0, r, v, p):
        for y in range(max(1, int(y0 - r)), min(H - 1, int(y0 + r) + 1)):
            for x in range(max(1, int(x0 - r)), min(W - 1, int(x0 + r) + 1)):
                if (x - x0) ** 2 + (y - y0) ** 2 <= r * r and rnd.random() < p:
                    t[y * W + x] = v

    for _ in range(W * H // 85):
        blob(rnd.uniform(1, W - 1), rnd.uniform(1, H - 1), rnd.uniform(1.5, 4.2), 1, 0.8)
    for _ in range(W * H // 400):
        blob(rnd.uniform(1, W - 1), rnd.uniform(1, H - 1), rnd.uniform(0.8, 2.2), 2, 0.95)
    for x in range(W):
        t[x] = 2
        t[(H - 1) * W + x] = 2
    for y in range(H):
        t[y * W] = 2
        t[y * W + W - 1] = 2
    cx, cy = W // 2, H // 2
    for y in range(cy - 6, cy + 7):
        for x in range(cx - 6, cx + 7):
            t[y * W + x] = 0
    # 중앙에서 갈 수 없는 빈 땅은 나무로 메운다 (갇히는 곳 방지)
    seen = bytearray(W * H)
    st = [cy * W + cx]
    seen[st[0]] = 1
    while st:
        i = st.pop()
        x, y = i % W, i // W
        for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
            j = ny * W + nx
            if 0 <= nx < W and 0 <= ny < H and not seen[j] and t[j] == 0:
                seen[j] = 1
                st.append(j)
    for i in range(W * H):
        if t[i] == 0 and not seen[i]:
            t[i] = 1
    return t


def find_sites(tiles, W, H, rnd):
    """AI 생존자가 기지를 지을 5x5 빈 땅(주변에 나무가 있는 곳)을 찾는다."""
    pg = [[0] * (W + 1) for _ in range(H + 1)]
    pt = [[0] * (W + 1) for _ in range(H + 1)]
    for y in range(H):
        for x in range(W):
            v = tiles[y * W + x]
            pg[y + 1][x + 1] = pg[y][x + 1] + pg[y + 1][x] - pg[y][x] + (v == 0)
            pt[y + 1][x + 1] = pt[y][x + 1] + pt[y + 1][x] - pt[y][x] + (v == 1)

    def rect(p, x0, y0, x1, y1):
        x0, y0 = max(0, x0), max(0, y0)
        x1, y1 = min(W - 1, x1), min(H - 1, y1)
        return p[y1 + 1][x1 + 1] - p[y0][x1 + 1] - p[y1 + 1][x0] + p[y0][x0]

    cands = []
    for cy in range(4, H - 4):
        for cx in range(4, W - 4):
            if abs(cx - W // 2) < 10 and abs(cy - H // 2) < 10:
                continue
            if rect(pg, cx - 2, cy - 2, cx + 2, cy + 2) != 25:
                continue
            if rect(pt, cx - 7, cy - 7, cx + 7, cy + 7) >= 12:
                cands.append((cx, cy))
    rnd.shuffle(cands)
    sites = []
    for c in cands:
        if all(max(abs(c[0] - s[0]), abs(c[1] - s[1])) >= 7 for s in sites):
            sites.append(c)
    return sites


# ════════════════════════════════════════════════════════════
#  게임 객체
# ════════════════════════════════════════════════════════════
class Player:
    def __init__(self, pid, name, conn):
        self.id = pid
        self.name = name
        self.conn = conn          # None 이면 AI가 조종
        self.team = 's'
        self.room = None
        self.uid = None
        self.color = None


class Unit:
    def __init__(self, uid, kind, p, x, y, color):
        self.id, self.kind, self.p = uid, kind, p
        self.x, self.y = x, y
        self.color = color
        self.alive = True
        self.order = None
        self.path = []
        self.repath = 0.0
        self.cd = 0.0
        self.hcd = 0.0
        self.anim = 0.0
        self.think = random.random() * 0.4
        self.kills = 0
        self.lvl = 1
        if kind == 's':
            c = CFG['survivor']
            self.maxhp = self.hp = c['hp']
            self.wood = float(CFG['startWood'])
            self.gold = float(CFG['startGold'])
            self.site = None
            self.htime = 0.0
            self.bad = set()
        else:
            c = CFG['monster']
            self.maxhp = self.hp = c['hp']
            self.xp = 0.0
            self.cd1 = 0.0
            self.cd2 = 0.0
            self.last_hit = None
            self.retarget = 0.0


class Bld:
    def __init__(self, bid, kind, tx, ty, owner):
        self.id, self.kind, self.tx, self.ty, self.owner = bid, kind, tx, ty, owner
        self.lvl = 1
        self.maxhp = self.hp = CFG['buildings'][kind]['hp']
        self.cd = 0.0


def bld_row(b):
    return [b.id, BKINDS.index(b.kind), b.tx, b.ty, math.ceil(b.hp), int(b.maxhp), b.lvl, b.owner]


class Game:
    def __init__(self, room, hs, hm, fill):
        c = CFG
        self.room = room
        self.W, self.H = c['mapW'], c['mapH']
        self.rnd = random.Random()
        self.tiles = gen_map(self.W, self.H, self.rnd)
        self.wood = {}
        self.units = {}
        self.blds = {}
        self.bmap = {}
        self.bdirty = {}       # 이번 전송 사이에 새로 생기거나 바뀐 건물
        self.bgone = []        # 이번 전송 사이에 부서진 건물 id
        self.nid = 1
        self.t = 0.0
        self.night = False
        self.spawned = False
        self.over = False
        self.winner = None
        self.reason = ''
        self.fx = []
        self.meta = {}
        self.meta_dirty = False
        self.sites = find_sites(self.tiles, self.W, self.H, self.rnd)
        self.claimed = set()

        surv, mons = list(hs), list(hm)
        if fill:
            n = 1
            while len(surv) < c['maxSurvivors']:
                surv.append(Player(-(100 + n), f'AI {n}', None))
                n += 1
            n = 1
            while len(mons) < c['maxMonsters']:
                mons.append(Player(-(200 + n), f'괴수 AI {n}', None))
                n += 1
        self.splayers, self.mplayers = surv, mons
        cx, cy = self.W / 2, self.H / 2
        for i, p in enumerate(surv):
            p.team = 's'
            a = i / len(surv) * math.tau
            self.add_unit('s', p, cx + math.cos(a) * 2.5, cy + math.sin(a) * 2.5, S_COLORS[i % len(S_COLORS)])
        for i, p in enumerate(mons):
            p.team = 'm'
            p.uid = None
            p.color = M_COLORS[i % len(M_COLORS)]

    # ── 기본 도우미 ──
    def add_unit(self, kind, p, x, y, color, species='h'):
        u = Unit(self.nid, kind, p, x, y, color)
        self.units[u.id] = u
        p.uid = u.id
        self.meta[u.id] = [p.name, color, kind, species]
        self.meta_dirty = True
        self.nid += 1
        return u

    def survivors(self):
        return [u for u in self.units.values() if u.kind == 's' and u.alive]

    def monsters(self):
        return [u for u in self.units.values() if u.kind == 'm' and u.alive]

    def tile(self, tx, ty):
        if 0 <= tx < self.W and 0 <= ty < self.H:
            return self.tiles[ty * self.W + tx]
        return 2

    def blocked(self, x, y, monster):
        tx, ty = int(x), int(y)
        if self.tile(tx, ty) != 0:
            return True
        return monster and (tx, ty) in self.bmap

    def speed(self, u):
        if u.kind == 's':
            return CFG['survivor']['speed']
        m = CFG['monster']
        return m['speed'] * (m['nightSpeed'] if self.night else 1)

    def udmg(self, u):
        if u.kind == 's':
            s = CFG['survivor']
            return s['dmg'] + s['weaponDmg'] * (u.lvl - 1)
        m = CFG['monster']
        return (m['dmg'] + m['dmgPerLvl'] * (u.lvl - 1)) * (m['nightDmg'] if self.night else 1)

    def bdmg(self, u):
        m = CFG['monster']
        return (m['bdmg'] + m['bdmgPerLvl'] * (u.lvl - 1)) * (m['nightDmg'] if self.night else 1)

    # ── 길찾기 (A*) — 괴수는 건물을 '부수고 지나갈 수 있는 비싼 길'로 본다 ──
    def astar(self, sx, sy, gx, gy, monster, limit=3500):
        W, H, tiles, bmap = self.W, self.H, self.tiles, self.bmap
        gx = min(max(gx, 0), W - 1)
        gy = min(max(gy, 0), H - 1)
        start, goal = (sx, sy), (gx, gy)
        if start == goal:
            return []

        def hfun(x, y):
            dx, dy = abs(x - gx), abs(y - gy)
            return max(dx, dy) + 0.4142 * min(dx, dy)

        openh = [(hfun(sx, sy), 0.0, start)]
        came = {start: None}
        cost = {start: 0.0}
        best, best_h = start, hfun(sx, sy)
        n = 0
        while openh:
            _, gc, cur = heapq.heappop(openh)
            if cur == goal:
                break
            if gc > cost[cur]:
                continue
            n += 1
            if n > limit:
                break
            cx, cy = cur
            for dx, dy, dc in DIRS:
                nx, ny = cx + dx, cy + dy
                if not (0 <= nx < W and 0 <= ny < H):
                    continue
                nb = (nx, ny)
                if tiles[ny * W + nx] != 0 and nb != goal:
                    continue
                if dx and dy:
                    if tiles[cy * W + nx] != 0 or tiles[ny * W + cx] != 0:
                        continue
                    if monster and ((nx, cy) in bmap or (cx, ny) in bmap):
                        continue
                c = dc
                if monster:
                    b = bmap.get(nb)
                    if b:
                        c += 3 + b.hp / 40
                nc = gc + c
                if nc < cost.get(nb, 1e18):
                    cost[nb] = nc
                    came[nb] = cur
                    hh = hfun(nx, ny)
                    if hh < best_h:
                        best, best_h = nb, hh
                    heapq.heappush(openh, (nc + hh, nc, nb))
        end = goal if goal in came else best
        path = []
        while end is not None and end != start:
            path.append(end)
            end = came[end]
        path.reverse()
        return path

    # ── 이동 ──
    def follow(self, u, dt):
        spd = self.speed(u) * dt
        while u.path and spd > 0:
            tx, ty = u.path[0]
            if self.tiles[ty * self.W + tx] != 0:
                u.path = []
                return
            if u.kind == 'm':
                b = self.bmap.get((tx, ty))
                if b:                       # 길을 막는 건물은 부순다
                    if u.cd <= 0:
                        self.attack_bld(u, b)
                    return
            gx, gy = tx + 0.5, ty + 0.5
            dx, dy = gx - u.x, gy - u.y
            d = math.hypot(dx, dy)
            if d <= spd:
                u.x, u.y = gx, gy
                spd -= d
                u.path.pop(0)
            else:
                u.x += dx / d * spd
                u.y += dy / d * spd
                spd = 0

    def chase(self, u, x, y, rng, dt, interval, on_reach):
        if math.hypot(u.x - x, u.y - y) <= rng:
            u.path = []
            on_reach()
            return
        if u.repath <= 0 or not u.path:
            u.path = self.astar(int(u.x), int(u.y), int(x), int(y), u.kind == 'm')
            u.repath = interval
        self.follow(u, dt)

    # ── 전투 ──
    def attack_unit(self, u, t):
        if u.cd > 0:
            return
        u.cd = CFG['survivor']['cd'] if u.kind == 's' else CFG['monster']['cd']
        u.anim = 0.2
        self.fx.append(['hit', round(t.x, 2), round(t.y, 2), 1 if u.kind == 'm' else 0])
        self.hurt(t, self.udmg(u), u.id)

    def attack_bld(self, u, b):
        u.cd = CFG['monster']['cd']
        u.anim = 0.2
        self.fx.append(['hit', b.tx + 0.5, b.ty + 0.5, 1])
        self.hurt_b(b, self.bdmg(u), u)

    def hurt(self, t, amt, src_uid):
        if not t.alive:
            return
        t.hp -= amt
        self.fx.append(['dmg', round(t.x, 2), round(t.y, 2), round(amt), t.id])
        if t.kind == 'm':
            t.last_hit = src_uid
        if t.hp > 0:
            return
        t.hp = 0
        t.alive = False
        t.order = None
        t.path = []
        self.fx.append(['die', round(t.x, 2), round(t.y, 2), t.color, t.kind])
        if t.kind == 's':
            if t.site:
                self.claimed.discard(t.site)
            k = self.units.get(src_uid)
            if k and k.kind == 'm':
                k.kills += 1
                self.add_xp(k, CFG['monster']['xpKill'])
                self.fx.append(['msg', f'☠ {t.p.name} — {k.p.name}에게 쓰러짐'])
            else:
                self.fx.append(['msg', f'☠ {t.p.name} 사망'])
        else:
            k = self.units.get(t.last_hit)
            if k:
                k.kills += 1
            who = f' (막타: {k.p.name})' if k else ''
            self.fx.append(['msg', f'★ 괴수 {t.p.name} 처치!{who}'])

    def hurt_b(self, b, amt, src):
        b.hp -= amt
        self.fx.append(['dmg', b.tx + 0.5, b.ty + 0.5, round(amt), 0])
        if b.hp > 0:
            self.bdirty[b.id] = b
            return
        self.bmap.pop((b.tx, b.ty), None)
        self.blds.pop(b.id, None)
        self.bdirty.pop(b.id, None)
        self.bgone.append(b.id)
        self.fx.append(['bdie', b.tx, b.ty])
        if src is not None and src.kind == 'm':
            self.add_xp(src, CFG['monster']['xpBld'] * b.lvl)

    def add_xp(self, m, x):
        c = CFG['monster']
        m.xp += x
        while m.xp >= c['xpBase'] * m.lvl:
            m.xp -= c['xpBase'] * m.lvl
            m.lvl += 1
            m.maxhp += c['hpPerLvl']
            m.hp = min(m.maxhp, m.hp + m.maxhp * 0.3)
            self.fx.append(['lvl', round(m.x, 2), round(m.y, 2), m.lvl])

    # ── 건설 / 업그레이드 ──
    def can_build(self, u, k, tx, ty):
        c = CFG
        bc = c['buildings'].get(k)
        if not bc:
            return '알 수 없는 건물입니다.'
        if self.tile(tx, ty) != 0:
            return '여기에는 지을 수 없습니다.'
        if (tx, ty) in self.bmap:
            return '이미 건물이 있습니다.'
        sz = c['safeZone']
        if abs(tx + 0.5 - self.W / 2) < sz and abs(ty + 0.5 - self.H / 2) < sz:
            return '맵 중앙에는 지을 수 없습니다.'
        if math.hypot(u.x - tx - 0.5, u.y - ty - 0.5) > c['survivor']['buildRange']:
            return '너무 멉니다. 가까이 가서 지으세요.'
        for m in self.monsters():
            if abs(m.x - tx - 0.5) < 1.0 and abs(m.y - ty - 0.5) < 1.0:
                return '괴수가 있는 곳에는 지을 수 없습니다.'
        if u.wood < bc['wood'] or u.gold < bc['gold']:
            return '자원이 부족합니다.'
        return None

    def do_build(self, u, k, tx, ty):
        bc = CFG['buildings'][k]
        u.wood -= bc['wood']
        u.gold -= bc['gold']
        b = Bld(self.nid, k, tx, ty, u.id)
        self.nid += 1
        self.blds[b.id] = b
        self.bmap[(tx, ty)] = b
        self.bdirty[b.id] = b
        self.fx.append(['build', tx, ty])

    def upgrade(self, u, bid):
        b = self.blds.get(bid)
        if not b:
            return '건물이 없습니다.'
        if b.lvl >= CFG['upgradeMax']:
            return '최대 레벨입니다.'
        cost = CFG['upgradeGold'] * b.lvl
        if u.gold < cost:
            return f'금이 부족합니다. (필요: {cost})'
        u.gold -= cost
        b.lvl += 1
        b.maxhp = CFG['buildings'][b.kind]['hp'] * (1.5 ** (b.lvl - 1))
        b.hp = b.maxhp
        self.bdirty[b.id] = b
        self.fx.append(['up', b.tx, b.ty, b.lvl])
        return None

    def weapon(self, u):
        s = CFG['survivor']
        if u.lvl >= s['weaponMax']:
            return '무기가 최대 레벨입니다.'
        cost = s['weaponCost'] * u.lvl
        if u.gold < cost:
            return f'금이 부족합니다. (필요: {cost})'
        u.gold -= cost
        u.lvl += 1
        self.fx.append(['up', round(u.x - 0.5, 2), round(u.y - 0.5, 2), u.lvl])
        return None

    # ── 괴수 스킬 ──
    def dash(self, u, x, y):
        m = CFG['monster']
        if u.cd1 > 0:
            return
        dx, dy = x - u.x, y - u.y
        d = math.hypot(dx, dy)
        if d < 0.1:
            return
        dist = min(d, m['dashDist'])
        nx, ny = dx / d, dy / d
        sx, sy = u.x, u.y
        hit = set()
        trav = 0.0
        dmg = m['dashDmg'] + 5 * (u.lvl - 1)
        while trav < dist:
            px, py = u.x + nx * 0.1, u.y + ny * 0.1
            if self.blocked(px, py, True):
                break
            u.x, u.y = px, py
            trav += 0.1
            for s in self.survivors():
                if s.id not in hit and math.hypot(s.x - u.x, s.y - u.y) < 0.9:
                    hit.add(s.id)
                    self.hurt(s, dmg, u.id)
        u.cd1 = m['dashCd']
        u.path = []
        u.repath = 0
        self.fx.append(['dash', round(sx, 2), round(sy, 2), round(u.x, 2), round(u.y, 2)])

    def roar(self, u):
        m = CFG['monster']
        if u.cd2 > 0:
            return
        r = m['roarR']
        dmg = m['roarDmg'] + 10 * (u.lvl - 1)
        for s in self.survivors():
            if math.hypot(s.x - u.x, s.y - u.y) <= r:
                self.hurt(s, dmg, u.id)
        for b in list(self.blds.values()):
            if math.hypot(b.tx + 0.5 - u.x, b.ty + 0.5 - u.y) <= r:
                self.hurt_b(b, dmg * 1.5, u)
        u.cd2 = m['roarCd']
        u.anim = 0.4
        self.fx.append(['roar', round(u.x, 2), round(u.y, 2), r])

    # ── 플레이어 입력 처리 ──
    def command(self, p, m):
        u = self.units.get(p.uid) if p.uid else None
        if not u or not u.alive or self.over:
            return None
        t = m.get('t')

        def num(k):
            v = m.get(k)
            if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
                return None
            return v

        if t == 'mv':
            x, y = num('x'), num('y')
            if x is None or y is None:
                return None
            tx, ty = int(min(max(x, 0), self.W - 1)), int(min(max(y, 0), self.H - 1))
            u.order = ('move', tx, ty)
            u.path = self.astar(int(u.x), int(u.y), tx, ty, u.kind == 'm')
        elif t == 'at':
            i = num('id')
            tgt = self.units.get(i)
            if tgt and tgt.alive and tgt.kind != u.kind:
                u.order = ('unit', tgt.id)
                u.path = []
                u.repath = 0
            elif u.kind == 'm' and i in self.blds:
                u.order = ('bld', i)
                u.path = []
                u.repath = 0
        elif t == 'stop':
            u.order = None
            u.path = []
        elif u.kind == 's':
            if t == 'hv':
                x, y = num('x'), num('y')
                if x is None or y is None:
                    return None
                tx, ty = int(x), int(y)
                if self.tile(tx, ty) == 1:
                    u.order = ('harv', tx, ty)
                    u.path = []
                    u.repath = 0
                    u.htime = 0
            elif t == 'bd':
                x, y = num('x'), num('y')
                if x is None or y is None:
                    return None
                k = m.get('k')
                err = self.can_build(u, k, int(x), int(y))
                if err:
                    return err
                self.do_build(u, k, int(x), int(y))
            elif t == 'up':
                return self.upgrade(u, num('id'))
            elif t == 'wp':
                return self.weapon(u)
        elif u.kind == 'm' and t == 'sk':
            if m.get('s') == 1:
                x, y = num('x'), num('y')
                if x is not None and y is not None:
                    if u.cd1 > 0:
                        return '돌진이 아직 준비되지 않았습니다.'
                    self.dash(u, x, y)
            elif m.get('s') == 2:
                if u.cd2 > 0:
                    return '포효가 아직 준비되지 않았습니다.'
                self.roar(u)
        return None

    # ── 명령 실행 ──
    def exec_order(self, u, dt):
        o = u.order
        if not o:
            self.idle(u)
            return
        k = o[0]
        if k == 'move':
            self.follow(u, dt)
            if not u.path:
                u.order = None
        elif k == 'unit':
            t = self.units.get(o[1])
            if not t or not t.alive:
                u.order = None
                u.path = []
                return
            rng = (CFG['survivor']['range'] if u.kind == 's' else CFG['monster']['range'])
            if t.kind == 'm':
                rng += 0.3
            self.chase(u, t.x, t.y, rng, dt, 0.5, lambda: self.attack_unit(u, t))
        elif k == 'bld':
            b = self.blds.get(o[1])
            if not b:
                u.order = None
                u.path = []
                return

            def hit():
                if u.cd <= 0:
                    self.attack_bld(u, b)
            self.chase(u, b.tx + 0.5, b.ty + 0.5, 1.6, dt, 2.0, hit)
        elif k == 'harv':
            tx, ty = o[1], o[2]
            if self.tile(tx, ty) != 1:
                nt = self.find_tree(u, tx, ty, 4)
                u.order = ('harv',) + nt if nt else None
                u.path = []
                return
            u.htime += dt

            def chop():
                if u.hcd > 0:
                    return
                c = CFG['survivor']
                i = ty * self.W + tx
                left = self.wood.get(i, CFG['treeWood'])
                amt = min(c['chop'], left)
                u.wood += amt
                u.hcd = c['chopCd']
                u.htime = 0
                u.anim = 0.15
                self.fx.append(['chop', tx, ty])
                if left - amt <= 0:
                    self.tiles[i] = 0
                    self.wood.pop(i, None)
                    self.fx.append(['tile', tx, ty, 0])
                else:
                    self.wood[i] = left - amt
            self.chase(u, tx + 0.5, ty + 0.5, 1.55, dt, 2.0, chop)

    def idle(self, u):
        if u.kind == 's':
            rng = CFG['survivor']['range'] + 0.3
            for m in self.monsters():
                if math.hypot(m.x - u.x, m.y - u.y) <= rng:
                    self.attack_unit(u, m)
                    return
        else:
            best, bd = None, 4.0
            for s in self.survivors():
                d = math.hypot(s.x - u.x, s.y - u.y)
                if d < bd:
                    best, bd = s, d
            if best:
                u.order = ('unit', best.id)
                u.repath = 0

    # ── AI: 생존자 ──
    def plan(self, site):
        cx, cy = site
        ring = [(cx + dx, cy + dy) for dy in range(-2, 3) for dx in range(-2, 3) if max(abs(dx), abs(dy)) == 2]
        p = [('mine', (cx, cy))]
        p += [('wall', t) for t in ring]
        p += [('tower', (cx - 1, cy - 1)), ('tower', (cx + 1, cy + 1)),
              ('tower', (cx + 1, cy - 1)), ('tower', (cx - 1, cy + 1)), ('mine', (cx + 1, cy))]
        return p

    def find_tree(self, u, cx, cy, rad=14):
        W, H, tiles = self.W, self.H, self.tiles
        best, bs = None, 1e9
        for ty in range(max(1, cy - rad), min(H - 1, cy + rad + 1)):
            row = ty * W
            for tx in range(max(1, cx - rad), min(W - 1, cx + rad + 1)):
                if tiles[row + tx] != 1 or (u.kind == 's' and (tx, ty) in u.bad):
                    continue
                if not (tiles[row + tx - 1] == 0 or tiles[row + tx + 1] == 0 or
                        tiles[row - W + tx] == 0 or tiles[row + W + tx] == 0):
                    continue
                s = math.hypot(tx - cx, ty - cy) + 0.5 * math.hypot(tx - u.x, ty - u.y)
                if s < bs:
                    best, bs = (tx, ty), s
        return best

    def bot_move(self, u, x, y):
        tx, ty = int(x), int(y)
        if u.order and u.order[0] == 'move' and u.order[1:] == (tx, ty) and u.path:
            return
        u.order = ('move', tx, ty)
        u.path = self.astar(int(u.x), int(u.y), tx, ty, False)

    def bot_harvest(self, u, cx, cy):
        o = u.order
        if o and o[0] == 'harv' and self.tile(o[1], o[2]) == 1:
            if u.htime < 8:
                return
            u.bad.add((o[1], o[2]))       # 오래 못 캐면 다른 나무로
        tr = self.find_tree(u, cx, cy) or self.find_tree(u, int(u.x), int(u.y), 40)
        if tr:
            u.order = ('harv',) + tr
            u.path = []
            u.repath = 0
            u.htime = 0

    def bot_upgrade(self, u):
        if not u.site:
            return
        best = None
        for k, (tx, ty) in self.plan(u.site):
            b = self.bmap.get((tx, ty))
            if b and b.lvl < CFG['upgradeMax']:
                score = b.lvl + (0 if b.kind == 'tower' else 0.5) - (1 - b.hp / b.maxhp) * 2
                if best is None or score < best[0]:
                    best = (score, b)
        if best:
            cost = CFG['upgradeGold'] * best[1].lvl
            if u.gold >= cost + 10:
                self.upgrade(u, best[1].id)
                return
        if u.gold >= CFG['survivor']['weaponCost'] * u.lvl + 60:
            self.weapon(u)

    def ai_survivor(self, u):
        c = CFG
        if u.site is None:
            free = [s for s in self.sites if s not in self.claimed]
            if free:
                u.site = min(free, key=lambda s: math.hypot(s[0] - u.x, s[1] - u.y))
                self.claimed.add(u.site)
        mon, md = None, 1e9
        for m in self.monsters():
            d = math.hypot(m.x - u.x, m.y - u.y)
            if d < md:
                mon, md = m, d
        if u.site is None:                 # 기지 자리가 없으면: 나무 캐다가 괴수 오면 도망
            if mon and md < 6:
                ax, ay = (u.x - mon.x) / md, (u.y - mon.y) / md
                self.bot_move(u, u.x + ax * 6, u.y + ay * 6)
            else:
                self.bot_harvest(u, int(u.x), int(u.y))
            return
        cx, cy = u.site
        nxt = None
        for k, (tx, ty) in self.plan(u.site):
            if (tx, ty) not in self.bmap and self.tile(tx, ty) == 0:
                nxt = (k, tx, ty)
                break
        danger = mon is not None and md < 9
        home_d = math.hypot(u.x - cx - 0.5, u.y - cy - 0.5)
        if nxt:
            bc = c['buildings'][nxt[0]]
            if u.wood >= bc['wood'] and u.gold >= bc['gold']:
                if math.hypot(u.x - nxt[1] - 0.5, u.y - nxt[2] - 0.5) <= c['survivor']['buildRange'] - 0.5:
                    if self.can_build(u, *nxt) is None:
                        self.do_build(u, *nxt)
                        return
                else:
                    self.bot_move(u, cx + 0.5, cy + 0.5)
                    return
        if danger:
            if home_d > 0.8:
                self.bot_move(u, cx + 0.5, cy + 0.5)
            else:
                u.order = None
            self.bot_upgrade(u)
            return
        if nxt:
            self.bot_harvest(u, cx, cy)
        else:
            self.bot_upgrade(u)
            if u.wood < 60:
                self.bot_harvest(u, cx, cy)
            elif home_d > 0.8:
                self.bot_move(u, cx + 0.5, cy + 0.5)

    # ── AI: 괴수 ──
    def line_clear(self, x0, y0, x1, y1):
        d = math.hypot(x1 - x0, y1 - y0)
        n = max(1, int(d / 0.25))
        for i in range(1, n):
            if self.blocked(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, True):
                return False
        return True

    def ai_monster(self, u, dt):
        m = CFG['monster']
        u.retarget -= dt
        tgt = self.units.get(u.order[1]) if u.order and u.order[0] == 'unit' else None
        if tgt is None or not tgt.alive or u.retarget <= 0:
            best, bs = None, 1e9
            for s in self.survivors():
                walls = sum(1 for dy in range(-2, 3) for dx in range(-2, 3)
                            if (int(s.x) + dx, int(s.y) + dy) in self.bmap)
                sc = math.hypot(s.x - u.x, s.y - u.y) + walls * 1.5
                if sc < bs:
                    best, bs = s, sc
            if best:
                if not tgt or best.id != tgt.id:
                    u.path = []
                    u.repath = 0
                u.order = ('unit', best.id)
                tgt = best
            u.retarget = 5.0
        if not tgt:
            return
        d = math.hypot(tgt.x - u.x, tgt.y - u.y)
        if u.cd2 <= 0:
            near = sum(1 for s in self.survivors() if math.hypot(s.x - u.x, s.y - u.y) <= m['roarR'])
            nb = sum(1 for b in self.blds.values() if math.hypot(b.tx + 0.5 - u.x, b.ty + 0.5 - u.y) <= m['roarR'])
            if near >= 1 or nb >= 3:
                self.roar(u)
        if u.cd1 <= 0 and 2.5 < d < m['dashDist'] + 1 and self.line_clear(u.x, u.y, tgt.x, tgt.y):
            self.dash(u, tgt.x, tgt.y)

    # ── 매 틱 진행 ──
    def spawn_monsters(self):
        self.spawned = True
        cx, cy = self.W / 2, self.H / 2
        n = len(self.mplayers)
        for i, p in enumerate(self.mplayers):
            u = self.add_unit('m', p, cx + (i - (n - 1) / 2) * 1.5, cy, p.color, M_SPECIES[i % len(M_SPECIES)])
            self.fx.append(['spawn', round(u.x, 2), round(u.y, 2)])
        self.fx.append(['msg', '괴수가 나타났습니다! 기지로 숨으세요!'])

    def update(self, dt):
        c = CFG
        self.t += dt
        prep = c['prepTime']
        if not self.spawned and self.t >= prep:
            self.spawn_monsters()
        if self.t >= prep:
            night = (self.t - prep) % (c['dayLen'] + c['nightLen']) >= c['dayLen']
            if night != self.night:
                self.fx.append(['phase', 2 if night else 1])
                self.fx.append(['msg', '🌙 밤이 되었습니다. 괴수가 강해집니다!' if night else '☀ 날이 밝았습니다.'])
            self.night = night

        # 자원 수입
        sc = c['survivor']
        for u in self.units.values():
            if u.kind == 's' and u.alive:
                u.gold += sc['goldPerSec'] * dt
        for b in self.blds.values():
            if b.kind == 'mine':
                o = self.units.get(b.owner)
                if o and o.alive:
                    o.gold += c['buildings']['mine']['income'] * b.lvl * dt

        # 유닛
        mc = c['monster']
        for u in list(self.units.values()):
            if not u.alive:
                continue
            u.cd -= dt
            u.repath -= dt
            u.anim -= dt
            if u.kind == 's':
                u.hcd -= dt
            else:
                u.cd1 -= dt
                u.cd2 -= dt
                u.hp = min(u.maxhp, u.hp + (mc['nightRegen'] if self.night else mc['regen']) * dt)
                self.add_xp(u, mc['xpPerSec'] * dt)
            if u.p.conn is None:                 # AI 조종
                u.think -= dt
                if u.think <= 0:
                    u.think = 0.4
                    if u.kind == 's':
                        self.ai_survivor(u)
                    else:
                        self.ai_monster(u, 0.4)
            if u.alive:
                self.exec_order(u, dt)

        # 방어탑
        tc = c['buildings']['tower']
        mons = self.monsters()
        for b in list(self.blds.values()):
            if b.kind != 'tower':
                continue
            b.cd -= dt
            if b.cd > 0 or not mons:
                continue
            rng = tc['range'] + 0.3 * (b.lvl - 1)
            bx, by = b.tx + 0.5, b.ty + 0.5
            tgt, td = None, rng
            for m in mons:
                d = math.hypot(m.x - bx, m.y - by)
                if d <= td:
                    tgt, td = m, d
            if tgt:
                b.cd = tc['cd']
                self.fx.append(['shot', bx, by, round(tgt.x, 2), round(tgt.y, 2)])
                self.hurt(tgt, tc['dmg'] * (1 + 0.4 * (b.lvl - 1)), b.owner)
                if not tgt.alive:
                    mons = self.monsters()

        # 유닛끼리 겹치지 않게 밀어내기
        alive = [u for u in self.units.values() if u.alive]
        for i in range(len(alive)):
            a = alive[i]
            for j in range(i + 1, len(alive)):
                b = alive[j]
                ra = 0.3 if a.kind == 's' else 0.55
                rb = 0.3 if b.kind == 's' else 0.55
                dx, dy = b.x - a.x, b.y - a.y
                d = math.hypot(dx, dy)
                r = ra + rb
                if d >= r:
                    continue
                if d < 1e-4:
                    dx, dy, d = random.uniform(-1, 1), random.uniform(-1, 1), 1.0
                push = (r - d) / d
                wa = 0.5 if a.kind == b.kind else (0.1 if a.kind == 'm' else 0.9)
                for u, s, w in ((a, -1, wa), (b, 1, 1 - wa)):
                    nx, ny = u.x + s * dx * push * w, u.y + s * dy * push * w
                    if not self.blocked(nx, ny, u.kind == 'm'):
                        u.x, u.y = nx, ny

        # 승패
        if not self.survivors():
            self.finish('m', '생존자가 모두 쓰러졌습니다.')
        elif self.spawned and not self.monsters():
            self.finish('s', '괴수를 모두 처치했습니다!')
        elif self.t >= prep + c['gameTime']:
            self.finish('s', '끝까지 버텨냈습니다!')

    def finish(self, win, reason):
        self.over = True
        self.winner = win
        self.reason = reason

    # ── 보낼 데이터 ──
    def info(self):
        c = CFG
        prep = c['prepTime']
        if self.t < prep:
            return 0, prep - self.t, prep - self.t
        cyc = (self.t - prep) % (c['dayLen'] + c['nightLen'])
        left = prep + c['gameTime'] - self.t
        if cyc < c['dayLen']:
            return 1, left, c['dayLen'] - cyc
        return 2, left, c['dayLen'] + c['nightLen'] - cyc

    def snap_body(self):
        ph, left, pl = self.info()
        us = [[u.id, 0 if u.kind == 's' else 1, round(u.x, 2), round(u.y, 2),
               math.ceil(u.hp), int(u.maxhp), u.lvl, 1 if u.alive else 0, 1 if u.anim > 0 else 0]
              for u in self.units.values()]
        # 건물은 바뀐 것만 보낸다 (전체 목록은 게임 시작/입장 때 한 번)
        d = {'ph': ph, 'left': round(max(0, left), 1), 'pl': round(max(0, pl), 1), 'u': us, 'fx': self.fx}
        if self.bdirty:
            d['b'] = [bld_row(b) for b in self.bdirty.values()]
            self.bdirty = {}
        if self.bgone:
            d['bx'] = self.bgone
            self.bgone = []
        if self.meta_dirty:
            d['meta'] = self.meta
            self.meta_dirty = False
        return json.dumps(d, ensure_ascii=False, separators=(',', ':'))[1:-1]

    def me(self, p):
        u = self.units.get(p.uid) if p.uid else None
        if not u:
            return {'uid': None}
        if u.kind == 's':
            return {'uid': u.id, 'w': int(u.wood), 'g': int(u.gold), 'wl': u.lvl, 'k': u.kills}
        return {'uid': u.id, 'xp': int(u.xp), 'need': CFG['monster']['xpBase'] * u.lvl,
                'c1': round(max(0, u.cd1), 1), 'c2': round(max(0, u.cd2), 1), 'k': u.kills}

    def start_msg(self, p):
        team = p.team if (p in self.splayers or p in self.mplayers) else 'spec'
        sp = M_SPECIES[self.mplayers.index(p) % len(M_SPECIES)] if p in self.mplayers else None
        return {'t': 'start', 'team': team, 'species': sp, 'cfg': CFG, 'meta': self.meta,
                'blds': [bld_row(b) for b in self.blds.values()],
                'map': {'w': self.W, 'h': self.H, 'tiles': ''.join(map(str, self.tiles))}}

    def end_msg(self):
        stats = []
        for p in self.splayers + self.mplayers:
            u = self.units.get(p.uid) if p.uid else None
            stats.append([p.name, 's' if p in self.splayers else 'm',
                          u.kills if u else 0, 1 if (u and u.alive) else 0, 1 if p.id < 0 else 0])
        return {'t': 'end', 'win': self.winner, 'reason': self.reason, 'stats': stats}


# ════════════════════════════════════════════════════════════
#  방 / 로비
# ════════════════════════════════════════════════════════════
rooms = {}
_next_pid = [0]


def clean(s, n):
    if not isinstance(s, str):
        return ''
    s = ''.join(ch for ch in s if ch.isprintable()).strip()
    return s[:n]


class Room:
    def __init__(self, name):
        self.name = name
        self.players = {}
        self.host = None
        self.state = 'lobby'
        self.fill = True
        self.game = None

    def count(self, team):
        return sum(1 for p in self.players.values() if p.team == team)

    def broadcast(self, obj):
        text = json.dumps(obj, ensure_ascii=False, separators=(',', ':'))
        for p in list(self.players.values()):
            if p.conn:
                p.conn.send_raw(text)

    def push_lobby(self):
        self.broadcast({'t': 'lobby', 'room': self.name, 'host': self.host, 'fill': self.fill,
                        'state': self.state, 'max': [CFG['maxSurvivors'], CFG['maxMonsters']],
                        'players': [{'id': p.id, 'name': p.name, 'team': p.team} for p in self.players.values()]})

    def sys_chat(self, text):
        self.broadcast({'t': 'chat', 'n': '', 'm': text, 'sys': 1})

    def add(self, p):
        p.room = self
        self.players[p.id] = p
        if self.host is None:
            self.host = p.id
        if self.state == 'lobby' and self.count('s') < CFG['maxSurvivors']:
            p.team = 's'
        elif self.state == 'lobby' and self.count('m') < CFG['maxMonsters']:
            p.team = 'm'
        else:
            p.team = 'spec'
        p.conn.send({'t': 'hello', 'id': p.id, 'room': self.name})
        self.push_lobby()
        if self.state in ('game', 'end') and self.game:
            p.conn.send(self.game.start_msg(p))
        self.sys_chat(f'{p.name} 님이 들어왔습니다.')

    def remove(self, p):
        self.players.pop(p.id, None)
        p.conn = None                     # 게임 중이면 AI가 이어서 조종
        if self.host == p.id:
            self.host = next(iter(self.players), None)
        if not self.players:
            self.state = 'closed'
            rooms.pop(self.name, None)
            return
        self.push_lobby()
        self.sys_chat(f'{p.name} 님이 나갔습니다.')

    def set_team(self, p, team):
        if self.state != 'lobby' or team not in ('s', 'm', 'spec') or p.team == team:
            return
        if team == 's' and self.count('s') >= CFG['maxSurvivors']:
            return
        if team == 'm' and self.count('m') >= CFG['maxMonsters']:
            return
        p.team = team
        self.push_lobby()

    def start(self, p):
        if p.id != self.host or self.state != 'lobby':
            return
        hs = [q for q in self.players.values() if q.team == 's']
        hm = [q for q in self.players.values() if q.team == 'm']
        if not self.fill and (not hs or not hm):
            p.conn.send({'t': 'err', 'm': '생존자와 괴수가 각각 1명 이상 필요합니다. (또는 "빈자리 AI로 채우기"를 켜세요)'})
            return
        for q in self.players.values():
            q.uid = None
        self.game = Game(self, hs, hm, self.fill)
        self.state = 'game'
        for q in list(self.players.values()):
            if q.conn:
                q.conn.send(self.game.start_msg(q))
        self.push_lobby()
        asyncio.get_running_loop().create_task(self.run())

    async def run(self):
        g = self.game
        dt = 1.0 / TICK_RATE
        n = 0
        nxt = time.perf_counter()
        while self.state == 'game':
            try:
                g.update(dt)
            except Exception:
                traceback.print_exc()
            n += 1
            if n % SNAP_EVERY == 0 or g.over:
                body = g.snap_body()
                g.fx = []
                for p in list(self.players.values()):
                    if p.conn:
                        me = json.dumps(g.me(p), separators=(',', ':'))
                        p.conn.send_raw('{"t":"s",' + body + ',"me":' + me + '}')
            if g.over:
                break
            nxt += dt
            delay = nxt - time.perf_counter()
            if delay < -0.5:
                nxt = time.perf_counter()
            await asyncio.sleep(max(0.0, delay))
        if self.state != 'game':
            return
        self.state = 'end'
        self.broadcast(g.end_msg())
        self.push_lobby()
        await asyncio.sleep(8)
        if self.state != 'end':
            return
        self.state = 'lobby'
        self.game = None
        for p in self.players.values():
            p.uid = None
        self.push_lobby()


def handle_msg(conn, player, m):
    t = m.get('t')
    if player is None:
        if t != 'join':
            return None
        name = clean(m.get('name'), 12) or '생존자'
        rname = clean(m.get('room'), 16) or 'main'
        room = rooms.get(rname)
        if room is None:
            room = rooms[rname] = Room(rname)
        _next_pid[0] += 1
        p = Player(_next_pid[0], name, conn)
        room.add(p)
        return p
    room = player.room
    if room is None or room.state == 'closed' or t == 'ping':   # ping: 연결 유지용, 할 일 없음
        return player
    if t == 'team':
        room.set_team(player, m.get('team'))
    elif t == 'fill':
        if player.id == room.host and room.state == 'lobby':
            room.fill = bool(m.get('on'))
            room.push_lobby()
    elif t == 'start':
        room.start(player)
    elif t == 'chat':
        text = clean(m.get('m'), 80)
        if text:
            room.broadcast({'t': 'chat', 'n': player.name, 'm': text})
    elif room.state == 'game' and room.game:
        err = room.game.command(player, m)
        if err:
            conn.send({'t': 'err', 'm': err})
    return player


# ════════════════════════════════════════════════════════════
#  HTTP + WebSocket (표준 라이브러리로 직접 구현)
# ════════════════════════════════════════════════════════════
def ws_frame(data, op=1):
    n = len(data)
    if n < 126:
        h = bytes([0x80 | op, n])
    elif n < 65536:
        h = bytes([0x80 | op, 126]) + struct.pack('>H', n)
    else:
        h = bytes([0x80 | op, 127]) + struct.pack('>Q', n)
    return h + data


class Conn:
    def __init__(self, writer):
        self.w = writer
        self.closed = False

    def send_raw(self, text):
        if self.closed:
            return
        try:
            if self.w.transport.get_write_buffer_size() > 4_000_000:   # 너무 느린 접속은 끊는다
                self.close()
                return
            self.w.write(ws_frame(text.encode('utf-8')))
        except Exception:
            self.close()

    def send(self, obj):
        self.send_raw(json.dumps(obj, ensure_ascii=False, separators=(',', ':')))

    def close(self):
        if self.closed:
            return
        self.closed = True
        try:
            self.w.write(ws_frame(b'', 8))
            self.w.close()
        except Exception:
            pass


async def read_frame(reader):
    h = await reader.readexactly(2)
    fin, op = h[0] & 0x80, h[0] & 0x0F
    masked, ln = h[1] & 0x80, h[1] & 0x7F
    if ln == 126:
        ln = struct.unpack('>H', await reader.readexactly(2))[0]
    elif ln == 127:
        ln = struct.unpack('>Q', await reader.readexactly(8))[0]
    if ln > 65536:
        raise ValueError('frame too large')
    mask = await reader.readexactly(4) if masked else b''
    data = await reader.readexactly(ln)
    if masked and ln:
        k = int.from_bytes((mask * (ln // 4 + 1))[:ln], 'big')
        data = (int.from_bytes(data, 'big') ^ k).to_bytes(ln, 'big')
    return fin, op, data


async def ws_session(reader, writer, key):
    acc = base64.b64encode(hashlib.sha1((key + WS_GUID).encode()).digest()).decode()
    writer.write(('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n'
                  'Connection: Upgrade\r\nSec-WebSocket-Accept: %s\r\n\r\n' % acc).encode())
    conn = Conn(writer)
    player = None
    buf = b''
    try:
        while True:
            fin, op, data = await read_frame(reader)
            if op == 8:
                break
            if op == 9:
                writer.write(ws_frame(data, 10))
                continue
            if op not in (0, 1):
                continue
            buf += data
            if len(buf) > 65536:
                break
            if not fin:
                continue
            text, buf = buf.decode('utf-8', 'replace'), b''
            try:
                msg = json.loads(text)
            except ValueError:
                continue
            if isinstance(msg, dict):
                player = handle_msg(conn, player, msg)
    except (asyncio.IncompleteReadError, ConnectionError, ValueError, OSError):
        pass
    finally:
        conn.close()
        if player and player.room:
            player.room.remove(player)


MIME = {'.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
        '.svg': 'image/svg+xml', '.json': 'application/json', '.ico': 'image/x-icon',
        '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.webmanifest': 'application/manifest+json'}


async def serve_static(writer, method, target):
    path = unquote(urlsplit(target).path)
    if path.endswith('/'):
        path += 'index.html'
    full = os.path.normpath(os.path.join(ROOT, path.lstrip('/')))
    if method not in ('GET', 'HEAD') or not full.startswith(ROOT + os.sep) or not os.path.isfile(full):
        body = b'404 Not Found'
        writer.write(b'HTTP/1.1 404 Not Found\r\nContent-Type: text/plain\r\nContent-Length: %d\r\n'
                     b'Connection: close\r\n\r\n' % len(body) + body)
    else:
        with open(full, 'rb') as f:
            body = f.read()
        ctype = MIME.get(os.path.splitext(full)[1].lower(), 'application/octet-stream')
        head = ('HTTP/1.1 200 OK\r\nContent-Type: %s\r\nContent-Length: %d\r\n'
                'Cache-Control: no-cache\r\nConnection: close\r\n\r\n' % (ctype, len(body))).encode()
        writer.write(head + (body if method == 'GET' else b''))
    try:
        await writer.drain()
    except Exception:
        pass
    writer.close()


async def handle_client(reader, writer):
    try:
        head = await asyncio.wait_for(reader.readuntil(b'\r\n\r\n'), 15)
    except Exception:
        writer.close()
        return
    lines = head.decode('latin-1').split('\r\n')
    try:
        method, target, _ = lines[0].split(' ', 2)
    except ValueError:
        writer.close()
        return
    hdr = {}
    for ln in lines[1:]:
        if ':' in ln:
            k, v = ln.split(':', 1)
            hdr[k.strip().lower()] = v.strip()
    if hdr.get('upgrade', '').lower() == 'websocket' and 'sec-websocket-key' in hdr:
        await ws_session(reader, writer, hdr['sec-websocket-key'])
    else:
        await serve_static(writer, method, target)


def lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(('10.255.255.255', 1))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return None


async def main():
    server = await asyncio.start_server(handle_client, HOST, PORT)
    print('=' * 52)
    print('  괴수 vs 생존자 서버 실행 중')
    print(f'  이 PC에서:        http://localhost:{PORT}')
    ip = lan_ip()
    if ip:
        print(f'  같은 와이파이에서: http://{ip}:{PORT}')
    print('  종료: Ctrl + C')
    print('=' * 52)
    async with server:
        await server.serve_forever()


if __name__ == '__main__':
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
