// Canvas renderer: forge (left) + hunting ground (right) at a fixed 480x270
// internal resolution, scaled by an integer factor. All fx live here and are
// advanced by draw(state, t). Top-level names are prefixed rnd_ (bundling).
// Copied from sword-forge/src/render.js; battle changes: state is a battle player P
// (equippedItem), no bosses / endless laps (zones repeat every 50 stages), plain +lv labels.
import { SPRITES, MONSTERS, monsterZone, monsterSpriteId } from './sprites.js';
import { KILLS_PER_STAGE, RARITIES, weaponById } from './balance.js';
import { equippedItem } from './logic.js';
import { formatNum } from './format.js';

const RND_BOSS_TIME = 30; // no bosses in the battle (kept so the boss drawing code stays intact)
// Zone art of a stage: 5 zones of 10 stages, then they repeat.
function rnd_zoneStage(stage) { return ((Math.max(1, stage) - 1) % 50) + 1; }
function rnd_lapLook() { return null; }
function rnd_lvLabel(lv) { return `+${lv}`; }

export const VIEW_W = 480, VIEW_H = 270;
export const SWORD_POS = { x: 140, y: 100 };
export const MONSTER_POS = { x: 360, y: 168 };
const RND_GROUND = 206;   // floor line on both halves
// Sword-slot result texts sit under the weapon, on the anvil: the biggest sprite
// (57 px tall at 2x, bobbing 3) ends at y 160, so a text rising 12 never covers it.
const RND_SLOT_Y = SWORD_POS.y + 86;
export const SLOT_RISE_MAX = 12;
const RND_PX = 2;         // one sprite pixel = 2 internal pixels (chunky look)
const RND_OUT = '#141018';
const RND_BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const RND_RAINBOW = ['#ff5a6a', '#ffa03a', '#ffe84a', '#5aff8a', '#4ab8ff', '#b46aff'];
const RND_FONT = 'monospace';
const RND_LOW_COLOR = '#ffd84a'; // the one static colour that replaces rainbow cycling in low-fx mode
export const TEXT_MAX = 24; // live floating texts; the oldest is dropped beyond this
// damage number lanes: successive hits fan out instead of stacking (x offset, y step)
const RND_LANES = [[-56, 0], [0, 20], [56, 40], [56, 0], [-56, 20], [0, 40], [0, 0], [56, 20], [-56, 40]];
const RND_CRIT_LANES = [-60, 60]; // crits sit left/right of the centred kill-gold text

// Per-sprite aura flavour (particle colours / motion) on top of the rarity colour.
const RND_FLAVOR = {
  sword4: { cols: ['#fff6c0', '#ffd84a', '#ff7a1f', '#c8321c'] },
  sword5: { cols: ['#ffffff', '#c8f6ff', '#78d6f2'], snow: true },
  sword6: { cols: ['#fff59a', '#a77bff', '#ffffff'], bolts: true },
  sword7: { cols: ['#ffd84a', '#ff7a4a', '#d8342a'] },
  sword8: { cols: ['#ffffff', '#ffe08a', '#7fd4ff'] },
  sword9: { cols: RND_RAINBOW, rainbow: true },
  wpn_greatsword: { cols: ['#fff6c0', '#ffe84a', '#d09a1a', '#a8b0bc'] },
  wpn_scythe: { cols: ['#ffffff', '#c8f4ff', '#8ad8f8', '#d8b8ff'] },
  wpn_midas: { cols: ['#fffbe0', '#ffe58a', '#ffc02e', '#ff5a5a'] },
  wpn_shadowfang: { cols: ['#7a52a8', '#3e2a5e', '#ff3a4a', '#f2e8d4'] },
  myth_starfall: { cols: ['#ffffff', '#fff08a', '#ff6ad8', '#8ad8ff', '#8a3ac8'], rainbow: true },
  myth_void: { cols: ['#ffe8fa', '#ff3cc8', '#b02a9a', '#5a1a6a'], rainbow: true },
  myth_lance: { cols: ['#ffffff', '#ffe08a', '#5ad8ff', '#ff6ab8'], rainbow: true },
  myth_dragonfang: { cols: ['#fffbe0', '#ffe88a', '#e8a828', '#3aff8a'], rainbow: true },
  wpn_hammer: { cols: ['#fff1b8', '#ffe08a', '#e0a83a', '#ff8a8a'] },
  wpn_staff: { cols: ['#fff1b8', '#ffe08a', '#8affb8', '#2ec878'] },
};
// Aura grows in steps at +5 / +10 / +15 / +20 / +25 / +30 (k = 0..AURA_MAX).
export const AURA_MAX = 6;
export function auraStep(lv) { return Math.max(0, Math.min(AURA_MAX, Math.floor((lv || 0) / 5))); }
// Per-step aura tables (index k = 0..AURA_MAX).
const RND_AURA_HALO = [0.25, 0.4, 0.55, 0.7, 0.85, 0.95, 1];
const RND_AURA_RATE = [0, 3, 9, 16, 28, 40, 58];
const RND_AURA_TWINKLE = [3, 3, 3, 3, 5, 7, 9];
const RND_AURA_ORBIT = [3, 3, 3, 3, 6, 8, 10];

// Hunting ground looks per zone (1..5).
const RND_ZONES = [
  { sky: ['#141230', '#1c1940', '#26214e', '#342a5c', '#46346a'], far: '#1a2238', near: '#1c3226',
    top: '#5c9c3c', mid: '#3a6a2e', low: '#20381c', deco: 'meadow', amb: 'firefly', stars: true },
  { sky: ['#0a0612', '#100a1a', '#181024', '#20162e', '#281c3a'], far: '#07040c', near: '#140e20',
    top: '#6a5a86', mid: '#3e3258', low: '#221a34', deco: 'cave', amb: 'drip' },
  { sky: ['#0a0e16', '#101622', '#161e2e', '#1e283c', '#28344c'], far: '#0e121c', near: '#161c2a',
    top: '#646e84', mid: '#40485a', low: '#262c3a', deco: 'crypt', amb: 'fog', moon: '#dde4f2', stars: true },
  { sky: ['#120505', '#1e0807', '#300d09', '#46140b', '#601e0e'], far: '#160807', near: '#0e0505',
    top: '#5a3226', mid: '#341e18', low: '#1c100e', deco: 'volcano', amb: 'ember' },
  { sky: ['#0a030e', '#140518', '#220826', '#340c34', '#4c1242'], far: '#0e0310', near: '#08020a',
    top: '#5a2048', mid: '#36122e', low: '#1e0a1a', deco: 'abyss', amb: 'ash', moon: '#ff4a5a' },
];

function rnd_canvas(w, h) {
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
  }
  return new OffscreenCanvas(w, h);
}
function rnd_ctx(c) { const x = c.getContext('2d'); x.imageSmoothingEnabled = false; return x; }
function rnd_hash(n) { const s = Math.sin(n * 91.7 + 47.3) * 43758.5453; return s - Math.floor(s); }

// Sprite -> pixel list + along-blade buckets for glints (pure, no canvas).
function rnd_pixels(s) {
  const px = [], along = [];
  s.rows.forEach((row, y) => {
    for (let x = 0; x < s.w; x++) {
      const ch = row[x];
      if (ch === '.') continue;
      px.push({ x, y, c: s.pal[ch], o: ch === 'o' });
      if (ch !== 'o') { const u = x + (s.h - 1 - y); (along[u] = along[u] || []).push([x, y]); }
    }
  });
  return { s, px, body: px.filter((p) => !p.o), along };
}
// Pixel data -> {img, white silhouette} canvases.
function rnd_bake(d) {
  const s = d.s, img = rnd_canvas(s.w, s.h), white = rnd_canvas(s.w, s.h);
  const a = rnd_ctx(img), b = rnd_ctx(white);
  b.fillStyle = '#ffffff';
  for (const p of d.px) { a.fillStyle = p.c; a.fillRect(p.x, p.y, 1, 1); b.fillRect(p.x, p.y, 1, 1); }
  return Object.assign({ img, white }, d);
}

// Pulsing glow halo: rings at distance 1..3 around the sprite, dithered.
function rnd_halo(s, color) {
  const pad = 4, w = s.w + pad * 2, h = s.h + pad * 2;
  const c = rnd_canvas(w, h), x = rnd_ctx(c);
  const filled = (i, j) => i >= 0 && j >= 0 && i < s.w && j < s.h && s.rows[j][i] !== '.';
  x.fillStyle = color;
  for (let j = -pad; j < s.h + pad; j++) for (let i = -pad; i < s.w + pad; i++) {
    if (filled(i, j)) continue;
    let d = 9;
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      if (filled(i + dx, j + dy)) d = Math.min(d, Math.max(Math.abs(dx), Math.abs(dy)));
    }
    if (d > 3) continue;
    const th = RND_BAYER[((j + 40) % 4) * 4 + ((i + 40) % 4)];
    if ((d === 1) || (d === 2 && th < 9) || (d === 3 && th < 4)) {
      x.globalAlpha = d === 1 ? 0.75 : d === 2 ? 0.5 : 0.3;
      x.fillRect(i + pad, j + pad, 1, 1);
    }
  }
  return c;
}

// Pixel text with a dark 1px outline (8 directions) - crisp at any integer scale.
function rnd_text(ctx, str, x, y, color, size, align, outline) {
  ctx.font = `bold ${size}px ${RND_FONT}`;
  ctx.textAlign = align || 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = outline || RND_OUT;
  const o = size >= 16 ? 2 : 1;
  for (let dy = -o; dy <= o; dy++) for (let dx = -o; dx <= o; dx++) if (dx || dy) ctx.fillText(str, x + dx, y + dy);
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
}

function rnd_bar(ctx, x, y, w, h, frac, fill, back, lag, lagColor) {
  x = Math.round(x); y = Math.round(y);
  ctx.fillStyle = RND_OUT; ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
  ctx.fillStyle = back; ctx.fillRect(x, y, w, h);
  if (lag != null && lag > frac) { ctx.fillStyle = lagColor; ctx.fillRect(x, y, Math.round(w * Math.min(1, lag) / 2) * 2, h); }
  const fw = Math.round(w * Math.max(0, Math.min(1, frac)) / 2) * 2;
  ctx.fillStyle = fill[0]; ctx.fillRect(x, y, fw, h);
  ctx.fillStyle = fill[1]; ctx.fillRect(x, y, fw, 2);
  if (fill[2]) { ctx.fillStyle = fill[2]; ctx.fillRect(x, y + h - 2, fw, 2); }
}

// Dithered additive glow disc (pre-baked; drawn with 'lighter').
function rnd_glow(r, color) {
  const c = rnd_canvas(r * 2, r * 2), x = rnd_ctx(c);
  x.fillStyle = color;
  for (let j = 0; j < r; j++) for (let i = 0; i < r; i++) {
    const d = Math.hypot(i * 2 + 1 - r, j * 2 + 1 - r) / r;
    if (d >= 1) continue;
    const v = (1 - d) * (1 - d) * 18;
    if (v > RND_BAYER[(j % 4) * 4 + (i % 4)]) x.fillRect(i * 2, j * 2, 2, 2);
  }
  return c;
}

// Hex colour mix: t = 0 -> a, 1 -> b.
function rnd_mix(a, b, t) {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const A = p(a), B = p(b);
  return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join('');
}
// Rarity rank (index in RARITIES) and colour set for a rarity id.
const RND_RARITY_CACHE = new Map();
function rnd_rarity(id) {
  let r = RND_RARITY_CACHE.get(id);
  if (!r) RND_RARITY_CACHE.set(id, (r = rnd_rarityMake(id)));
  return r;
}
function rnd_rarityMake(id) {
  const rank = Math.max(0, RARITIES.findIndex((r) => r.id === id)), r = RARITIES[rank];
  return { rank, name: r.name, color: r.color, light: rnd_mix(r.color, '#ffffff', 0.5),
    pale: rnd_mix(r.color, '#ffffff', 0.8), deep: rnd_mix(r.color, '#000000', 0.55) };
}
// What the forge shows for a state: the equipped weapon, or bare hands.
function rnd_look(state) {
  const it = state ? equippedItem(state) : null, w = it ? weaponById(it.id) : null;
  if (!w) return { key: 'fist', spriteId: 'fist', name: '맨손', lv: 0, rar: null, flavor: {} };
  return { key: it.uid, spriteId: w.spriteId, name: w.name, lv: it.lv, rar: rnd_rarity(w.rarity), flavor: RND_FLAVOR[w.spriteId] || {} };
}
// Rotating pixel light rays around (cx, cy); colors cycles per ray.
function rnd_rays(c, cx, cy, n, r0, r1, colors, rot, alpha) {
  for (let r = 0; r < n; r++) {
    const a = rot + r * Math.PI * 2 / n;
    c.fillStyle = colors[r % colors.length];
    for (let d = r0; d < r1; d += 2) {
      c.globalAlpha = alpha * (1 - (d - r0) / (r1 - r0));
      const w = 1 + Math.floor(d / 22);
      for (let k = -w; k <= w; k++) {
        const px = cx + Math.cos(a) * d - Math.sin(a) * k * 2, py = cy + Math.sin(a) * d + Math.cos(a) * k * 2;
        c.fillRect(Math.round(px / 2) * 2, Math.round(py / 2) * 2, 2, 2);
      }
    }
  }
  c.globalAlpha = 1;
}

// ---------------------------------------------------------------- gacha timing / layout (pure)
// Reveal effects per rarity rank (index = RARITIES index; one entry per rarity):
// n/sp burst particles + speed, beam width, ring radius, flash/shake power, pop =
// card pop-in scale, rays = rays behind the prize, freeze = hit-stop seconds.
// low: small sparkle only. coins: coin rain. rainbow: screen-wide rainbow burst.
export const REVEAL_FX = [
  { n: 10,  sp: 60,  beam: 0,  ring: 26,  flash: 0,   shake: 0,   pop: 0,    rays: 0,  freeze: 0,   low: true },  // common
  { n: 10,  sp: 60,  beam: 0,  ring: 26,  flash: 0,   shake: 0,   pop: 0,    rays: 0,  freeze: 0,   low: true },  // uncommon
  { n: 22,  sp: 110, beam: 22, ring: 40,  flash: 0,   shake: 0.3, pop: 0.2,  rays: 0,  freeze: 0 },               // rare
  { n: 40,  sp: 150, beam: 34, ring: 64,  flash: 0.5, shake: 0.8, pop: 0.3,  rays: 8,  freeze: 0 },               // epic
  { n: 70,  sp: 190, beam: 42, ring: 100, flash: 0.9, shake: 1.6, pop: 0.38, rays: 10, freeze: 0 },               // unique
  { n: 110, sp: 230, beam: 50, ring: 150, flash: 1.6, shake: 2.6, pop: 0.45, rays: 12, freeze: 0.4, coins: true }, // legend
  { n: 170, sp: 290, beam: 66, ring: 220, flash: 2.2, shake: 3.4, pop: 0.6,  rays: 16, freeze: 0.7, coins: true, rainbow: true }, // mythic
];
const RND_MAX_FREEZES = 2;     // a 10-pull with many legends still ends within 4 s
const RND_FREEZE_BUDGET = 1.1; // total hit-stop seconds in one opening
const RND_RANK_MAX = REVEAL_FX.length - 1;
function rnd_fx(rank) { return REVEAL_FX[Math.max(0, Math.min(RND_RANK_MAX, rank))]; }
// Anim-time schedule of a gacha opening; real time adds freezeDur[j] per freeze.
// The rarest reveals get the hit-stops (mythic first), then they run in time order.
export function gachaTimeline(results) {
  const n = results.length, ranks = results.map((r) => rnd_rarity(r.rarity).rank);
  const reveals = [];
  let open, end;
  if (n <= 1) {
    const myth = rnd_fx(ranks[0]).rainbow;
    open = myth ? 0.65 : 0.75; reveals.push(open); // mythic: shorter shake, longer hit-stop, same total
    end = open + (myth ? 0.6 : 0.8);
  } else {
    open = 0.7;
    const step = Math.min(0.13, 1.3 / (n - 1));
    for (let i = 0; i < n; i++) reveals.push(1.0 + i * step);
    end = reveals[n - 1] + 0.55;
  }
  const cand = ranks.map((rank, i) => ({ i, rank, d: rnd_fx(rank).freeze })).filter((c) => c.d > 0)
    .sort((p, q) => q.rank - p.rank || p.i - q.i);
  const picked = [];
  let budget = RND_FREEZE_BUDGET;
  for (const c of cand) {
    if (picked.length >= RND_MAX_FREEZES) break;
    const d = Math.min(c.d, budget);
    if (d < 0.3) break;
    picked.push({ i: c.i, d, rank: c.rank }); budget -= d;
  }
  picked.sort((p, q) => p.i - q.i);
  const freezes = picked.map((f) => reveals[f.i]), freezeDur = picked.map((f) => f.d), freezeRank = picked.map((f) => f.rank);
  return { n, open, reveals, freezes, freezeDur, freezeRank, ranks, end, realEnd: end + freezeDur.reduce((a, d) => a + d, 0) };
}
// Real start of freeze j (anim time + the freezes before it).
function rnd_freezeStart(tl, j) { let r = tl.freezes[j]; for (let k = 0; k < j; k++) r += tl.freezeDur[k]; return r; }
// Real elapsed -> anim time (held still during each freeze); also which freeze is on.
function rnd_animTime(tl, e) {
  let t = e, freezing = -1;
  tl.freezes.forEach((at, j) => {
    const ra = rnd_freezeStart(tl, j), d = tl.freezeDur[j];
    if (e > ra) { t -= Math.min(e - ra, d); if (e < ra + d) freezing = j; }
  });
  return { t, freezing };
}
// Particle / beam colours for a rarity: mythic rainbow, legend gold-orange, else its own shades.
function rnd_fxCols(R) {
  if (rnd_fx(R.rank).rainbow) return [...RND_RAINBOW, R.color, '#ffffff', '#ffd8f4'];
  if (rnd_fx(R.rank).coins) return ['#ffffff', '#fff1b8', '#ffe08a', '#ffb020', R.color];
  return [R.pale, R.light, R.color, '#ffffff'];
}
// Card boxes for an n-item result: one row up to 6, else two rows (11 -> 6 + 5).
export function gachaLayout(n) {
  const W = 72, H = 100, gap = 6, rows = n <= 6 ? [n] : [Math.ceil(n / 2), Math.floor(n / 2)];
  const top = rows.length === 1 ? 80 : 26, out = [];
  rows.forEach((cnt, ri) => {
    const x0 = Math.round((VIEW_W - (cnt * W + (cnt - 1) * gap)) / 2);
    for (let i = 0; i < cnt; i++) out.push({ x: x0 + i * (W + gap), y: top + ri * (H + 8), w: W, h: H });
  });
  return out;
}

function rnd_drawTiles(x, tile, x0, y0, w, h) {
  for (let j = y0; j < y0 + h; j += tile.height * RND_PX) for (let i = x0; i < x0 + w; i += tile.width * RND_PX)
    x.drawImage(tile, i, j, tile.width * RND_PX, tile.height * RND_PX);
}

// Static forge background for the left half (240x270).
function rnd_forgeBg(bake) {
  const c = rnd_canvas(240, VIEW_H), x = rnd_ctx(c);
  rnd_drawTiles(x, bake('tile_wall').img, 0, 0, 240, RND_GROUND);
  rnd_drawTiles(x, bake('tile_floor').img, 0, RND_GROUND, 240, VIEW_H - RND_GROUND);
  // darken the top of the wall with a dithered shadow
  x.fillStyle = '#0a070c';
  for (let j = 0; j < 60; j++) for (let i = 0; i < 120; i++) {
    if ((1 - j / 60) * 14 > RND_BAYER[(j % 4) * 4 + (i % 4)]) x.fillRect(i * 2, j * 2, 2, 2);
  }
  // weapon rack silhouettes on the wall
  x.fillStyle = '#18121c';
  x.fillRect(176, 70, 52, 4);
  for (let i = 0; i < 4; i++) { x.fillRect(182 + i * 12, 46, 4, 54); x.fillRect(178 + i * 12, 60, 12, 2); }
  x.fillStyle = '#100c12'; x.fillRect(0, RND_GROUND, 240, 2);
  const f = SPRITES.furnace;
  x.drawImage(bake('furnace').img, -6, RND_GROUND - f.h * RND_PX + 4, f.w * RND_PX, f.h * RND_PX);
  return c;
}

// Static hunting-ground background for zone z (1..5), 240x270.
function rnd_zoneBg(z) {
  const Z = RND_ZONES[z - 1], c = rnd_canvas(240, VIEW_H), x = rnd_ctx(c);
  const cell = (i, j, col) => { x.fillStyle = col; x.fillRect(i * 2, j * 2, 2, 2); };
  const gy = RND_GROUND / 2; // ground row in cells (103)
  // sky bands with dithered seams
  for (let j = 0; j < gy; j++) for (let i = 0; i < 120; i++) {
    const f = j / gy * (Z.sky.length - 1), k = Math.floor(f), fr = f - k;
    cell(i, j, fr * 16 > RND_BAYER[(j % 4) * 4 + (i % 4)] ? Z.sky[Math.min(k + 1, Z.sky.length - 1)] : Z.sky[k]);
  }
  if (Z.stars) for (let n = 0; n < 40; n++) cell(Math.floor(rnd_hash(n + z * 50) * 120), Math.floor(rnd_hash(n * 3 + 7) * 50), n % 5 ? '#6a6a9a' : '#d8d8ff');
  if (Z.moon) {
    const mx = z === 3 ? 92 : 26, my = z === 3 ? 22 : 26, mr = z === 3 ? 9 : 13;
    for (let j = -mr; j <= mr; j++) for (let i = -mr; i <= mr; i++) {
      const d = Math.hypot(i, j);
      if (d <= mr) cell(mx + i, my + j, d > mr - 1.2 ? (z === 3 ? '#a8b4cc' : '#b02a3a') : (rnd_hash(i * 13 + j * 7) > 0.85 ? (z === 3 ? '#b8c2d8' : '#d83a4a') : Z.moon));
      else if (d <= mr + 3 && rnd_hash(i * 5 + j * 11) > 0.6 + (d - mr) * 0.1) cell(mx + i, my + j, z === 3 ? '#2e3a52' : '#4a1030');
    }
  }
  // far silhouettes
  for (let i = 0; i < 120; i++) {
    let top;
    if (Z.deco === 'meadow') top = 72 + Math.sin(i * 0.08) * 8 + Math.sin(i * 0.23) * 3;
    else if (Z.deco === 'cave') top = 80 + Math.sin(i * 0.2) * 4 + rnd_hash(i) * 3;
    else if (Z.deco === 'crypt') top = 82 + Math.sin(i * 0.05 + 1) * 5;
    else if (Z.deco === 'volcano') top = Math.max(30 + Math.abs(i - 70) * 1.1, 60 + Math.sin(i * 0.15) * 5);
    else top = 70 + (i % 17 < 2 ? -30 + (i % 17) * 6 : 0) + (i % 29 === 0 ? -42 : 0) + Math.sin(i * 0.3) * 3;
    for (let j = Math.floor(top); j < gy; j++) cell(i, j, Z.far);
    if (Z.deco === 'volcano' && Math.abs(i - 70) < 6 && Math.floor(top) <= 36) { cell(i, Math.floor(top), '#ff7a1f'); cell(i, Math.floor(top) + 1, '#c8321c'); }
  }
  if (Z.deco === 'volcano') for (let j = 37; j < 90; j++) { const w = (j - 37) * 0.06; for (let i = 70 - w; i <= 70 + w; i++) if (rnd_hash(i * 3 + j) > 0.35) cell(Math.round(i + Math.sin(j * 0.4) * 1.5), j, j % 9 < 5 ? '#c8321c' : '#ff7a1f'); }
  // cave stalactites
  if (Z.deco === 'cave') for (let i = 0; i < 120; i++) {
    const len = Math.max(0, (rnd_hash(Math.floor(i / 6) + 3) * 22 + 4) - Math.abs((i % 6) - 2.5) * 4);
    for (let j = 0; j < len; j++) cell(i, j, j > len - 2 ? '#1c142a' : Z.far);
  }
  // near layer
  for (let i = 0; i < 120; i++) {
    const top = 92 + Math.sin(i * 0.11 + z) * 3 + Math.sin(i * 0.37) * 1.5;
    for (let j = Math.floor(top); j < gy; j++) cell(i, j, Z.near);
  }
  // per-zone props on the near layer
  if (Z.deco === 'crypt') for (const [cx, kind] of [[8, 0], [22, 1], [40, 0], [84, 1], [104, 0], [114, 1]]) {
    if (kind) { for (let j = 0; j < 10; j++) cell(cx, 92 - j, '#20283a'); for (let i = -2; i <= 2; i++) cell(cx + i, 86, '#20283a'); }
    else for (let j = 0; j < 7; j++) for (let i = -2; i <= 2; i++) if (!(j === 6 && Math.abs(i) === 2)) cell(cx + i, 93 - j, j === 6 || i === -2 ? '#2a344a' : '#20283a');
  }
  if (Z.deco === 'cave') for (const cx of [10, 30, 96, 112]) for (let j = 0; j < 5; j++) { cell(cx, 100 - j, j < 3 ? '#4affe0' : '#a8fff0'); if (j < 3) { cell(cx - 1, 101 - j, '#2ab8a8'); cell(cx + 1, 101 - j, '#2ab8a8'); } }
  if (Z.deco === 'meadow') for (let i = 0; i < 120; i += 3) if (rnd_hash(i + 9) > 0.5) cell(i, 101 - Math.floor(rnd_hash(i) * 2), '#2e5a2a');
  if (Z.deco === 'abyss') for (const cx of [12, 34, 100, 116]) for (let j = 0; j < 14; j++) cell(cx + (j > 8 ? 0 : Math.round(Math.sin(j) * 0.6)), 100 - j, j > 10 ? '#7a2a6a' : Z.far);
  // ground
  for (let j = gy; j < VIEW_H / 2; j++) for (let i = 0; i < 120; i++) {
    const d = j - gy, th = RND_BAYER[(j % 4) * 4 + (i % 4)];
    let col = d < 2 ? Z.top : d < 10 ? (d - 2) * 2 > th ? Z.mid : Z.top : (d - 10) * 0.7 > th ? Z.low : Z.mid;
    if (d === 0 && rnd_hash(i * 7) > 0.7) col = Z.mid;
    if (d > 3 && rnd_hash(i * 31 + j * 17) > 0.93) col = Z.low;
    cell(i, j, col);
  }
  if (Z.deco === 'meadow') for (let i = 0; i < 120; i += 2) if (rnd_hash(i * 1.3) > 0.4) { cell(i, gy - 1, '#5c9c3c'); if (rnd_hash(i) > 0.7) cell(i, gy - 2, '#8ad04a'); }
  if (Z.deco === 'volcano') for (let n = 0; n < 9; n++) {
    let i = Math.floor(rnd_hash(n * 7 + 1) * 110) + 4, j = gy + 3 + Math.floor(rnd_hash(n * 3) * 26);
    for (let k = 0; k < 6; k++) { cell(i, j, k % 2 ? '#ff7a1f' : '#c8321c'); i += rnd_hash(n * 9 + k) > 0.5 ? 1 : -1; j += k % 2; }
  }
  x.fillStyle = 'rgba(0,0,0,0.25)'; x.fillRect(0, RND_GROUND, 240, 2);
  return c;
}

// Pure: map a client point through the canvas box to internal coords and
// test it against the monster's box. Exported for tests and for Task 6.
function rnd_hit(rect, cx, cy, box) {
  if (!rect || !rect.width || !rect.height) return false;
  const x = (cx - rect.left) * VIEW_W / rect.width, y = (cy - rect.top) * VIEW_H / rect.height;
  return x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h;
}

function rnd_monsterLayout(id) {
  const s = SPRITES[id];
  const w = s.w * RND_PX, h = s.h * RND_PX;
  const fly = id === 'mob2' || id === 'boss2' ? (id === 'boss2' ? 26 : 34) : 0;
  return { w, h, fly, x: MONSTER_POS.x - w / 2, y: RND_GROUND - h - fly };
}

export function createRenderer(canvas) {
  let ctx = null, scale = 1;
  const cache = {}, pcache = {};
  const pix = (id) => pcache[id] || (pcache[id] = rnd_pixels(SPRITES[id]));
  const bake = (id) => cache[id] || (cache[id] = rnd_bake(pix(id)));
  const halos = {}, zoneBgs = {};
  let forgeBg = null, glows = null;
  let lastT = null, now = 0;

  const parts = [];      // pixel particles
  const texts = [];      // floating texts
  let lane = 0, critLane = 0; // rotating damage-number lanes
  const rings = [];      // expanding shockwave rings
  const bolts = [];      // short-lived lightning polylines
  const gparts = [], grings = [], gbeams = []; // gacha overlay layers (advance in anim time)
  let gacha = null;      // live gacha opening, see fx.gacha
  const fl = { a: 0, t0: 0, dur: 0, color: '#fff' };
  const sh = { amp: 0, t0: 0, dur: 0 };
  const sword = { id: null, key: null, popT: -9, hiddenUntil: -1, flashT: -9 };
  let look = rnd_look(null); // equipped weapon (or bare hands) as last drawn
  const mon = { ref: null, id: 'mob1', spawnT: -9, hitT: -9, lag: 1, lastFrac: 1 };
  let auraAcc = 0, ambAcc = 0, emberAcc = 0, nextBolt = 0, nextWave = 0;
  let lowFx = false;     // comfort setting: no glow / sparkle / flash / shake / colour cycling

  function part(x, y, vx, vy, color, life, size, g, drag) {
    parts.push({ x, y, vx, vy, color, life, max: life, size: size || 2, g: g == null ? 0 : g, drag: drag || 0 });
  }
  function gpart(x, y, vx, vy, color, life, size, g, drag) { // gacha-overlay particle
    gparts.push({ x, y, vx, vy, color, life, max: life, size: size || 2, g: g == null ? 0 : g, drag: drag || 0 });
  }
  function pick(c) { return Array.isArray(c) ? c[Math.floor(Math.random() * c.length)] : c; }
  function cycle(speed, off) { return lowFx ? RND_LOW_COLOR : RND_RAINBOW[Math.floor(now * speed + (off || 0)) % 6]; } // rainbow colour over time
  // Hit-stop colours of freeze j: rainbow for mythic, gold for legend.
  function freezeCols(G, j) { return rnd_fx(G.tl.freezeRank[j]).rainbow ? RND_RAINBOW : ['#ffe08a', '#ffffff']; }
  function swordDraw() { // top-left + size of the current sword on screen
    const s = SPRITES[sword.id || 'fist'];
    const bob = Math.round(Math.sin(now * 2) * 3);
    return { s, x: Math.round(SWORD_POS.x - s.w), y: Math.round(SWORD_POS.y - s.h + bob) };
  }

  const fx = {
    flash(power = 1, color = '#ffffff') {
      if (lowFx) return;
      fl.a = Math.min(0.85, 0.25 + 0.35 * power); fl.t0 = now; fl.dur = 0.12 + 0.22 * power; fl.color = color;
    },
    shake(power = 1) {
      if (lowFx) return;
      sh.amp = Math.max(sh.amp * Math.max(0, 1 - (now - sh.t0) / (sh.dur || 1)), Math.min(9, 2 + 3 * power));
      sh.t0 = now; sh.dur = 0.22 + 0.15 * power;
    },
    burst(x, y, color = '#ffffff', n = 20, speed = 80) {
      if (lowFx) { n = Math.min(n, 3); speed *= 0.25; }
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2, v = speed * (0.35 + Math.random() * 0.75);
        part(x, y, Math.cos(a) * v, Math.sin(a) * v - speed * 0.25, pick(color), 0.45 + Math.random() * 0.5,
          Math.random() < 0.25 ? 4 : 2, speed * 2.2, 1.5);
      }
    },
    // opts.slot: a live text in the same slot is replaced instead of stacked.
    // opts.z: draw layer (higher on top; crits use 2).
    floatText(x, y, text, opts = {}) {
      if (opts.slot) for (let i = texts.length - 1; i >= 0; i--) if (texts[i].slot === opts.slot) texts.splice(i, 1);
      texts.push({ x, y, text: String(text), color: opts.color || '#ffffff', size: opts.size || 12,
        life: opts.life || 0.9, t0: now, pop: !!opts.crit || !!opts.pop, rise: opts.rise == null ? 26 : opts.rise,
        slot: opts.slot || null, z: opts.z || (opts.crit ? 2 : 0) });
      if (texts.length > TEXT_MAX) texts.splice(0, texts.length - TEXT_MAX);
    },
    textsSnapshot() { return texts.map((t) => ({ text: t.text, slot: t.slot, x: t.x, y: t.y, z: t.z, rise: t.rise, size: t.size, pop: t.pop })); },
    damage(dmg, crit) {
      const L = rnd_monsterLayout(mon.id);
      const top = Math.max(50, L.y);
      if (crit) { // own band just above the normal numbers, alternating sides, drawn on top
        const x = Math.max(290, Math.min(VIEW_W - 44, MONSTER_POS.x + RND_CRIT_LANES[critLane++ % RND_CRIT_LANES.length]));
        fx.floatText(x, top - 2, formatNum(dmg) + '!', { color: '#ffe84a', size: 18, crit: true, rise: 26, life: 1.1, z: 2 });
      } else {
        const [lx, ly] = RND_LANES[lane++ % RND_LANES.length];
        const x = Math.max(280, Math.min(VIEW_W - 34, MONSTER_POS.x + lx));
        fx.floatText(x, top + 18 + ly, formatNum(dmg), { color: '#ffffff', size: 12, rise: 14, life: 0.8 });
      }
    },
    hitMonster() {
      mon.hitT = now;
      const L = rnd_monsterLayout(mon.id);
      for (let i = 0; i < (lowFx ? 1 : 4); i++) part(MONSTER_POS.x + (Math.random() - 0.5) * L.w * 0.6, L.y + L.h * (0.3 + Math.random() * 0.5),
        (Math.random() - 0.5) * 120, -40 - Math.random() * 60, pick(['#ffffff', '#fff59a']), 0.25, 2, 300);
    },
    kill(isBoss, gold) {
      const b = pix(mon.id), L = rnd_monsterLayout(mon.id), step = isBoss ? 2 : 1;
      for (let i = 0; i < b.px.length; i += step) {
        const p = b.px[i]; if (p.o && Math.random() < 0.6) continue;
        const px = L.x + p.x * RND_PX, py = L.y + p.y * RND_PX;
        const dx = px - MONSTER_POS.x, dy = py - (L.y + L.h / 2);
        const d = Math.hypot(dx, dy) || 1, v = 40 + Math.random() * (isBoss ? 160 : 110);
        part(px, py, dx / d * v, dy / d * v - 60, p.c, 0.5 + Math.random() * 0.5, 2, 260, 1);
      }
      fx.burst(MONSTER_POS.x, L.y + L.h / 2, ['#ffe84a', '#ffd23a', '#fff6c0'], isBoss ? 40 : 12, isBoss ? 160 : 90);
      // gold sits above the damage band and replaces the previous kill's gold
      if (gold != null) fx.floatText(MONSTER_POS.x, Math.max(30, Math.max(50, L.y) - 24), '+' + formatNum(gold) + 'G',
        { color: '#ffd23a', size: isBoss ? 16 : 12, pop: true, rise: 12, life: 1.0, slot: 'gold', z: 1 });
      if (isBoss) { fx.flash(0.8, '#fff6c0'); fx.shake(1.5); rings.push({ x: MONSTER_POS.x, y: L.y + L.h / 2, t0: now, dur: 0.6, r: 90, color: '#ffe84a' }); }
      mon.ref = undefined; // hide the corpse until the next spawn
    },
    // 행운의 주머니 jackpot: big "대박!" gold text, coin fountain and a gold ring.
    jackpot(gold) {
      const L = rnd_monsterLayout(mon.id), cy = L.y + L.h / 2;
      fx.burst(MONSTER_POS.x, cy, ['#ffe84a', '#ffd23a', '#fff6c0', '#ffb020'], 46, 190);
      for (let q = 0; q < 26; q++) { // coins popping up and falling back
        const an = -Math.PI / 2 + (Math.random() - 0.5) * 1.6, v = 140 + Math.random() * 120;
        part(MONSTER_POS.x + (Math.random() - 0.5) * 30, cy, Math.cos(an) * v, Math.sin(an) * v, pick(['#ffe08a', '#ffb020', '#fff1b8']), 1 + Math.random() * 0.5, 4, 420, 0.4);
      }
      rings.push({ x: MONSTER_POS.x, y: cy, t0: now, dur: 0.5, r: 80, color: '#ffd23a' });
      fx.flash(0.3, '#fff6c0');
      fx.floatText(MONSTER_POS.x, Math.max(52, L.y - 60), `대박! +${formatNum(gold)}G`, // above the crit band
        { color: '#ffe84a', size: 18, pop: true, rise: 16, life: 1.6, slot: 'jackpot', z: 3 });
    },
    success(lv = 1) {
      const col = look.rar ? (look.flavor.cols || [look.rar.pale, look.rar.light, look.rar.color]) : ['#ffffff', '#8aff8a', '#ffe84a'];
      const big = lv >= 15;
      fx.burst(SWORD_POS.x, SWORD_POS.y, col, (16 + lv * 4) * (big ? 2.5 : 1), 70 + lv * 6 + (big ? 80 : 0));
      rings.push({ x: SWORD_POS.x, y: SWORD_POS.y, t0: now, dur: 0.45 + lv * 0.01, r: 40 + lv * 3, color: pick(col) });
      if (big) { fx.flash(1.2, '#ffffff'); fx.shake(0.8); rings.push({ x: SWORD_POS.x, y: SWORD_POS.y, t0: now + 0.08, dur: 0.8, r: 230, color: '#ffffff' }); }
      sword.flashT = now;
      fx.floatText(SWORD_POS.x, RND_SLOT_Y, `+${lv} 강화 성공!`, { color: big ? '#ffe84a' : '#8aff8a', size: big ? 16 : 13, pop: true, rise: SLOT_RISE_MAX, life: 1.2, slot: 'sword', z: 1 });
    },
    down(lv) {
      fx.burst(SWORD_POS.x, SWORD_POS.y + 20, ['#6a6a7a', '#4a4a5a', '#8a8a9a'], 14, 50);
      fx.shake(0.3);
      fx.floatText(SWORD_POS.x, RND_SLOT_Y, lv == null ? '강화 하락…' : `+${lv} 하락…`, { color: '#9ab0d0', size: 13, rise: SLOT_RISE_MAX, life: 1.1, slot: 'sword', z: 1 });
    },
    protect() {
      rings.push({ x: SWORD_POS.x, y: SWORD_POS.y, t0: now, dur: 0.6, r: 60, color: '#6ad8ff' });
      fx.burst(SWORD_POS.x, SWORD_POS.y, ['#ffffff', '#6ad8ff', '#2f6fe0'], 24, 90);
      fx.floatText(SWORD_POS.x, RND_SLOT_Y, '방지권이 검을 지켰다!', { color: '#6ad8ff', size: 12, pop: true, rise: SLOT_RISE_MAX, life: 1.3, slot: 'sword', z: 1 });
    },
    // Gacha opening overlay. results: [{id, rarity, isNew}] (1 or up to 11); isNew marks a 도감 discovery. The
    // animation blocks input while gachaActive(); afterwards the result stays
    // on screen for a short hold (input free) unless gachaSkip() is called again.
    gacha(results, opts = {}) {
      const items = (results || []).map((r) => {
        const w = weaponById(r.id) || { name: r.id, spriteId: 'fist' };
        return { id: r.id, name: w.name, spriteId: w.spriteId, rar: rnd_rarity(r.rarity || w.rarity), isNew: !!r.isNew };
      });
      if (!items.length) { gacha = null; return; }
      gparts.length = 0; grings.length = 0; gbeams.length = 0;
      const tl = gachaTimeline(items.map((it, i) => ({ rarity: RARITIES[it.rar.rank].id, i })));
      gacha = { items, tl, t0: null, a: 0, lastA: 0, fired: 0, opened: false, skipped: !!opts.skip, holdT0: null,
        top: Math.max(...items.map((it) => it.rar.rank)), layout: items.length > 1 ? gachaLayout(items.length) : null };
    },
    gachaShown() { return !!gacha; }, // overlay on screen (animation or result hold)
    gachaActive() { return !!gacha && !gacha.skipped && (gacha.t0 == null || now - gacha.t0 < gacha.tl.realEnd); },
    gachaSkip() {
      if (!gacha) return;
      if (fx.gachaActive()) { gacha.skipped = true; gacha.holdT0 = null; gparts.length = 0; gbeams.length = 0; grings.length = 0; }
      else gacha = null; // second skip during the hold closes the overlay
    },
    shatter(spriteId) {
      const id = spriteId || sword.id || 'sword0', b = pix(id), s = SPRITES[id];
      const ox = Math.round(SWORD_POS.x - s.w), oy = Math.round(SWORD_POS.y - s.h + Math.round(Math.sin(now * 2) * 3));
      for (const p of b.px) {
        if (p.o && Math.random() < 0.5) continue;
        const px = ox + p.x * RND_PX, py = oy + p.y * RND_PX;
        const dx = px - SWORD_POS.x, dy = py - SWORD_POS.y, d = Math.hypot(dx, dy) || 1;
        const v = 50 + Math.random() * 170;
        part(px, py, dx / d * v + (Math.random() - 0.5) * 40, dy / d * v - 90 - Math.random() * 60, p.c,
          0.9 + Math.random() * 0.8, 2, 420, 0.4);
      }
      fx.burst(SWORD_POS.x, SWORD_POS.y, ['#ffffff', '#ffd23a', '#ff7a1f'], 30, 140);
      fx.shake(2); fx.flash(0.9, '#ff3a3a');
      sword.hiddenUntil = now + 1.1;
      fx.floatText(SWORD_POS.x, RND_SLOT_Y, '파괴!', { color: '#ff4a4a', size: 20, pop: true, rise: 10, life: 1.4, slot: 'sword', z: 1 });
    },
  };

  // ---------------------------------------------------------------- gacha overlay
  function gachaEvents(G) {
    const tl = G.tl, ev = [{ at: 0.25, type: 'land' }];
    const legendFirst = G.items.length === 1 && tl.freezes.length;
    ev.push({ at: tl.open + (legendFirst ? 1e-3 : 0), type: 'open' });
    if (G.items.length > 1) tl.reveals.forEach((at, i) => ev.push({ at: at + (tl.freezes.includes(at) ? 1e-3 : 0), type: 'reveal', i }));
    return ev.sort((p, q) => p.at - q.at);
  }
  function cardCenter(G, i) { const L = G.layout[i]; return [L.x + L.w / 2, L.y + L.h / 2]; }
  function chestPos(G) { return G.items.length > 1 ? { x: 240, y: 186 } : { x: 240, y: 228 }; } // bottom centre
  // Burst for one revealed prize. Grows with rarity (REVEAL_FX); legend adds a gold
  // shockwave + coin rain, mythic a screen-wide rainbow burst on top of that.
  function revealBurst(G, x, y, R, big, a) {
    const F = rnd_fx(R.rank), cols = rnd_fxCols(R);
    if (lowFx) { // a few still pixels, a static beam; rarity colour only (no flash / shake / rain / confetti)
      for (let q = 0; q < 4; q++) { const an = q / 4 * Math.PI * 2 + Math.PI / 4; gpart(x + Math.cos(an) * 18, y + Math.sin(an) * 18, 0, 0, R.light, 0.6, 2, 0, 0); }
      if (!F.low) gbeams.push({ x, y0: y + (big ? 0 : 46), w: F.beam * (big ? 1.4 : 1), t0: a, dur: F.freeze ? 1.1 + F.freeze : 0.75, R });
      return;
    }
    if (F.low) {
      for (let q = 0; q < F.n; q++) { const an = q / F.n * Math.PI * 2; gpart(x, y, Math.cos(an) * F.sp, Math.sin(an) * F.sp, pick(cols), 0.45, 2, 0, 3); }
      grings.push({ x, y, t0: a, dur: 0.35, r: big ? F.ring * 1.8 : F.ring, color: R.light });
      return;
    }
    const n = F.n * (big ? 1.5 : 1), sp = F.sp * (big ? 1.3 : 1);
    for (let q = 0; q < n; q++) {
      const an = Math.random() * Math.PI * 2, v = sp * (0.3 + Math.random() * 0.8);
      gpart(x, y, Math.cos(an) * v, Math.sin(an) * v - sp * 0.2, pick(cols), 0.5 + Math.random() * 0.7, Math.random() < 0.3 ? 4 : 2, sp * 1.2, 1.4);
    }
    gbeams.push({ x, y0: y + (big ? 0 : 46), w: F.beam * (big ? 1.4 : 1), t0: a, dur: F.freeze ? 1.1 + F.freeze : 0.75, R });
    grings.push({ x, y, t0: a, dur: 0.5, r: F.ring * (big ? 1.4 : 1), color: R.light });
    if (F.flash) fx.flash(F.flash, F.coins ? '#fff6c0' : R.light);
    if (F.shake) fx.shake(F.shake);
    if (F.coins) {
      grings.push({ x, y, t0: a + 0.08, dur: 0.8, r: 260, color: '#ffffff' });
      for (let q = 0; q < 46; q++) gpart(Math.random() * VIEW_W, -6 - Math.random() * 60, (Math.random() - 0.5) * 30, 60 + Math.random() * 80,
        pick(['#ffe08a', '#ffb020', '#fff1b8']), 1.6 + Math.random() * 0.6, 4, 260, 0); // coin rain
    }
    if (F.rainbow) {
      fx.flash(2, '#ffffff');
      G.myth = { x, y, a };                                                      // screen-wide rainbow rays, see drawGacha
      RND_RAINBOW.forEach((col, k) => grings.push({ x, y, t0: a + 0.05 + k * 0.07, dur: 0.9, r: 300 + k * 20, color: col }));
      for (let q = 0; q < 120; q++) { // rainbow confetti bursting in from every edge
        const side = q % 4, px = side < 2 ? Math.random() * VIEW_W : side === 2 ? -4 : VIEW_W + 4, py = side === 0 ? -4 : side === 1 ? VIEW_H + 4 : Math.random() * VIEW_H;
        const dx = x - px, dy = y - py, d = Math.hypot(dx, dy) || 1, v = 120 + Math.random() * 160;
        gpart(px, py, dx / d * v, dy / d * v, RND_RAINBOW[q % 6], 0.9 + Math.random() * 0.8, Math.random() < 0.4 ? 4 : 2, 0, 1.6);
      }
      for (let q = 0; q < 40; q++) gpart(Math.random() * VIEW_W, -6 - Math.random() * 80, (Math.random() - 0.5) * 20, 40 + Math.random() * 60,
        pick(['#ffffff', '#ffd8f4', '#c8f4ff']), 2 + Math.random() * 0.8, 2, 40, 0); // star shower
    }
  }
  function fireGacha(G, ev, a) {
    const cp = chestPos(G);
    if (ev.type === 'land') {
      fx.shake(0.4);
      if (!lowFx) for (let q = 0; q < 14; q++) gpart(cp.x + (Math.random() - 0.5) * 70, cp.y - 2, (Math.random() - 0.5) * 90, -20 - Math.random() * 40, pick(['#5e544e', '#8a7e76', '#3a2e2e']), 0.5, 2, 200, 1);
    } else if (ev.type === 'open') {
      G.opened = true; G.openA = a;
      const T = G.items.length === 1 ? G.items[0].rar : rnd_rarity(RARITIES[G.top].id);
      const my = cp.y - 52;
      for (let q = 0; q < (lowFx ? 0 : 30); q++) gpart(cp.x + (Math.random() - 0.5) * 56, my, (Math.random() - 0.5) * 120, -120 - Math.random() * 160,
        pick(rnd_fx(T.rank).rainbow ? RND_RAINBOW : T.rank >= 2 ? [T.pale, T.light, '#ffffff'] : ['#ffffff', '#fff6c0', '#c0b8b0']), 0.6 + Math.random() * 0.5, 2, 320, 0.5);
      if (G.items.length === 1) revealBurst(G, cp.x, my, T, true, a);
      else if (!lowFx) { fx.flash(0.6, T.rank >= 2 ? T.light : '#ffffff'); fx.shake(0.7); grings.push({ x: cp.x, y: my, t0: a, dur: 0.4, r: 90, color: '#ffffff' }); }
    } else if (ev.type === 'reveal') {
      const [x, y] = cardCenter(G, ev.i);
      revealBurst(G, x, y, G.items[ev.i].rar, false, a);
    }
  }

  function drawChest(c, G, a, freezing, alpha) {
    const cp = chestPos(G), open = G.opened;
    const s = SPRITES[open ? 'chest_open' : 'chest'], b = bake(open ? 'chest_open' : 'chest');
    const W2 = s.w * RND_PX, H2 = s.h * RND_PX;
    const T = rnd_rarity(RARITIES[G.top].id), tease = T.rank >= 2 ? T : null;
    let ox = 0, oy = 0, q = 0;
    if (a < 0.25) oy = -170 * (1 - Math.pow(a / 0.25, 2));
    else if (!open) {
      q = Math.min(1, (a - 0.25) / (G.tl.open - 0.25));
      const amp = 1 + q * q * (tease ? 4 + T.rank : 3);
      if (freezing < 0) { ox = Math.round(Math.sin(a * 70) * amp / 2) * 2; oy = -Math.round(Math.abs(Math.sin(a * 17)) * q * 4 / 2) * 2; }
      else q = 1;
    }
    const x = Math.round((cp.x - W2 / 2 + ox) / 2) * 2, y = Math.round(cp.y - H2 + oy);
    // light behind the chest (teases the best rarity inside)
    if (tease && (q > 0 || open)) {
      const key = 'gdisc' + T.deep, gd = halos[key] || (halos[key] = rnd_glow(70, T.deep));
      c.globalCompositeOperation = 'lighter';
      c.globalAlpha = alpha * (open ? Math.max(0, 1 - (a - G.openA) / 0.8) : q * (lowFx ? 0.7 : 0.6 + 0.4 * Math.sin(a * 30)));
      c.drawImage(gd, cp.x - 70, y + H2 / 2 - 70);
      c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    }
    const fzMyth = freezing >= 0 && rnd_fx(G.tl.freezeRank[freezing]).rainbow;
    if (freezing >= 0 && !lowFx) rnd_rays(c, cp.x, y + 36, fzMyth ? 18 : 10, 30, fzMyth ? 170 : 110, freezeCols(G, freezing), now * (fzMyth ? 0.5 : 0.2), (fzMyth ? 0.7 : 0.55) * alpha);
    c.globalAlpha = alpha;
    c.drawImage(b.img, x, y, W2, H2);
    if (!open && q > 0) { // light leaking through the lid seam and keyhole
      const sm = s.seam, leak = fzMyth ? cycle(9) : freezing >= 0 ? (Math.floor(now * 20) % 2 ? '#ffffff' : '#ffe08a') : tease ? T.pale : '#fff6c0';
      c.fillStyle = leak;
      c.globalAlpha = alpha * Math.min(1, q * (tease ? 1 : 0.6)) * (0.7 + 0.3 * Math.sin(a * 40));
      c.fillRect(x + sm.x0 * RND_PX, y + sm.y * RND_PX, (sm.x1 - sm.x0 + 1) * RND_PX, RND_PX);
      c.fillRect(x + sm.key.x * RND_PX, y + sm.key.y * RND_PX, 2 * RND_PX, 3 * RND_PX);
      if (tease || freezing >= 0) for (let i = 0; i < 6; i++) { // short light spikes up out of the seam
        const lx = x + (sm.x0 + 3 + i * 5) * RND_PX, len = 2 + Math.round((q + 0.3 * Math.sin(a * 23 + i * 2)) * (freezing >= 0 ? 10 : 5));
        c.globalAlpha = alpha * q * 0.6;
        c.fillRect(lx, y + sm.y * RND_PX - len * 2, RND_PX, len * 2);
      }
    }
    if (open) { // glowing mouth
      const m = s.mouth, k = Math.max(0, 1 - (a - G.openA) / 1.2);
      c.fillStyle = tease && rnd_fx(T.rank).rainbow ? cycle(10) : tease ? T.pale : '#fff6c0';
      c.globalAlpha = alpha * (0.35 + 0.65 * k);
      c.fillRect(x + m.x * RND_PX, y + m.y * RND_PX, m.w * RND_PX, m.h * RND_PX);
    }
    c.globalAlpha = 1;
  }

  function drawBeams(c, a, alpha) {
    for (const bm of gbeams) {
      const k = (a - bm.t0) / bm.dur; if (k < 0 || k >= 1) continue;
      const w = bm.w * (k < 0.08 ? 0.4 + k / 0.08 * 0.9 : 1.3 - k), al = alpha * Math.pow(1 - k, 0.7);
      const R = bm.R, F = rnd_fx(R.rank);
      const cols = F.rainbow ? [cycle(8), cycle(8, 3), '#ffffff'] : F.coins ? [R.color, '#ffe08a', '#ffffff'] : [R.color, R.light, '#ffffff'];
      [[1, 0.35], [0.6, 0.6], [0.22, 0.95]].forEach(([f, aa], i) => {
        const ww = Math.max(2, Math.round(w * f / 2) * 2);
        c.globalAlpha = al * aa; c.fillStyle = cols[i];
        c.fillRect(Math.round((bm.x - ww / 2) / 2) * 2, 0, ww, Math.round(bm.y0));
      });
      c.fillStyle = '#ffffff';
      for (let j = 0; j < (lowFx ? 0 : 10); j++) { // motes rising inside the beam
        const yy = bm.y0 - ((a * 240 + j * 41) % Math.max(1, bm.y0));
        c.globalAlpha = al * 0.9;
        c.fillRect(Math.round((bm.x + (rnd_hash(j * 13 + bm.x) - 0.5) * w * 0.8) / 2) * 2, Math.round(yy / 2) * 2, 2, 4);
      }
    }
    c.globalAlpha = 1;
  }

  function drawCard(c, it, L, st, alpha) {
    const sc = st.scale || 1, w = Math.round(L.w * sc / 2) * 2, h = Math.round(L.h * sc / 2) * 2;
    let x = Math.round((L.x + L.w / 2 - w / 2) / 2) * 2, y = Math.round((L.y + L.h / 2 - h / 2) / 2) * 2;
    x = Math.max(2, Math.min(VIEW_W - 2 - w, x)); y = Math.max(2, Math.min(VIEW_H - 2 - h, y)); // popped cards stay inside the view (outline is 2 px)
    c.globalAlpha = alpha;
    c.fillStyle = RND_OUT; c.fillRect(x - 2, y - 2, w + 4, h + 4);
    if (!st.revealed) {
      c.fillStyle = '#3e3440'; c.fillRect(x, y, w, h);
      c.fillStyle = '#241c2a'; c.fillRect(x + 2, y + 2, w - 4, h - 4);
      c.fillStyle = '#2e2632';
      for (let j = 4; j < h - 4; j += 8) for (let i = 4 + ((j / 8) % 2) * 4; i < w - 4; i += 8) c.fillRect(x + i, y + j, 2, 2);
      if (st.glow) { // legend card charging during the hit-stop
        c.globalAlpha = alpha * (lowFx ? 0.8 : 0.5 + 0.5 * Math.sin(now * 40));
        c.fillStyle = st.glowCol === 'rainbow' ? cycle(9) : '#ffe08a'; c.fillRect(x - 2, y - 2, w + 4, 2); c.fillRect(x - 2, y + h, w + 4, 2); c.fillRect(x - 2, y, 2, h); c.fillRect(x + w, y, 2, h);
        c.globalAlpha = alpha;
      }
      if (sc > 0.6) rnd_text(c, '?', x + w / 2, y + h / 2, st.glow ? (st.glowCol === 'rainbow' ? cycle(9) : '#ffe08a') : '#6a5a7a', 16);
      c.globalAlpha = 1;
      return;
    }
    const R = it.rar, myth = rnd_fx(R.rank).rainbow;
    c.fillStyle = myth ? cycle(6, L.x) : R.color; c.fillRect(x, y, w, h);
    c.fillStyle = rnd_mix(R.color, '#000000', 0.8); c.fillRect(x + 2, y + 2, w - 4, h - 4);
    c.fillStyle = rnd_mix(R.color, '#000000', 0.68); c.fillRect(x + 2, y + 2, w - 4, 14);
    if (R.rank >= 3 && !lowFx) { // light running round the border (two for mythic)
      const per = 2 * (w + h);
      c.fillStyle = '#ffffff';
      for (let d = 0; d < (myth ? 2 : 1) * 10; d += 2) {
        const p = (Math.floor((now * 120 + L.x) % per) + (d >= 10 ? per / 2 : 0) + d % 10) % per;
        const [px, py] = p < w ? [x + p, y] : p < w + h ? [x + w - 2, y + p - w] : p < 2 * w + h ? [x + w - (p - w - h), y + h - 2] : [x, y + h - (p - 2 * w - h)];
        c.fillRect(Math.round(px / 2) * 2, Math.round(py / 2) * 2, 2, 2);
      }
    }
    rnd_text(c, R.name, x + w / 2, y + 9, myth ? cycle(8, 2) : R.light, 9);
    const s = SPRITES[it.spriteId], b = bake(it.spriteId), k = sc >= 1.15 ? 2 : 1;
    const sw = s.w * k, shh = s.h * k;
    if (k === 1) c.drawImage(b.img, Math.round(x + w / 2 - sw / 2), Math.round(y + 16 + (h - 44) / 2 - shh / 2 + 4), sw, shh);
    else c.drawImage(b.img, Math.round(x + w / 2 - sw / 2), Math.round(y + h / 2 - shh / 2 - 6), sw, shh);
    rnd_text(c, it.name, x + w / 2, y + h - 10, R.rank >= 2 ? R.pale : '#ece4f0', 9);
    if (it.isNew) { // 도감 discovery tag, top-left corner over the rarity band
      c.fillStyle = RND_OUT; c.fillRect(x, y + 16, 24, 12);
      c.fillStyle = Math.floor(now * 4) % 2 ? '#7cf08a' : '#b8ffc0'; c.fillRect(x + 2, y + 18, 20, 8);
      c.font = `bold 8px ${RND_FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#0a2a10'; c.fillText('NEW', x + 12, y + 22);
    }
    if (myth) { // pulsing rainbow frame just outside the card
      c.globalAlpha = alpha * (lowFx ? 0.9 : 0.75 + 0.25 * Math.sin(now * 8));
      for (const d of [4, 6]) {
        c.fillStyle = cycle(8, d);
        c.fillRect(x - d, y - d, w + d * 2, 2); c.fillRect(x - d, y + h + d - 2, w + d * 2, 2);
        c.fillRect(x - d, y - d, 2, h + d * 2); c.fillRect(x + w + d - 2, y - d, 2, h + d * 2);
      }
    }
    if (st.white > 0 && !lowFx) { c.globalAlpha = alpha * st.white; c.fillStyle = '#ffffff'; c.fillRect(x - 2, y - 2, w + 4, h + 4); }
    c.globalAlpha = 1;
  }

  function drawGacha(c) {
    const G = gacha; if (!G) return;
    if (G.t0 == null) { G.t0 = now; G.events = gachaEvents(G); }
    const e = now - G.t0;
    let a = G.tl.end + 5, freezing = -1;
    if (!G.skipped) ({ t: a, freezing } = rnd_animTime(G.tl, e));
    const done = G.skipped || e >= G.tl.realEnd;
    if (done && G.holdT0 == null) G.holdT0 = now;
    let fade = 1;
    if (done) {
      const h = now - G.holdT0, HOLD = G.items.length > 1 ? 2.6 : 1.8;
      if (h > HOLD + 0.3) { gacha = null; return; }
      if (h > HOLD) fade = 1 - (h - HOLD) / 0.3;
      if (G.skipped) { G.opened = true; G.openA = G.openA == null ? -9 : G.openA; }
    }
    // one-shot events, then the overlay's own particles in anim time (still during hit-stop)
    if (!G.skipped) while (G.fired < G.events.length && a >= G.events[G.fired].at) fireGacha(G, G.events[G.fired++], a);
    const da = Math.max(0, Math.min(0.1, a - G.lastA)); G.lastA = a;
    for (let i = gparts.length - 1; i >= 0; i--) {
      const p = gparts[i]; p.life -= da;
      if (p.life <= 0) { gparts.splice(i, 1); continue; }
      p.vy += p.g * da; const d = Math.max(0, 1 - p.drag * da); p.vx *= d; p.vy *= d; p.x += p.vx * da; p.y += p.vy * da;
    }
    for (let i = grings.length - 1; i >= 0; i--) if (a - grings[i].t0 > grings[i].dur) grings.splice(i, 1);
    for (let i = gbeams.length - 1; i >= 0; i--) if (a - gbeams[i].t0 > gbeams[i].dur) gbeams.splice(i, 1);

    // dim the game
    c.fillStyle = '#07050a';
    c.globalAlpha = fade * Math.min(1, Math.max(0.2, a / 0.2)) * (freezing >= 0 ? (rnd_fx(G.tl.freezeRank[freezing]).rainbow ? 0.97 : 0.93) : 0.84);
    c.fillRect(-12, -12, VIEW_W + 24, VIEW_H + 24);
    c.globalAlpha = 1;
    // mythic: screen-wide rainbow rays from the prize, flaring then settling (they stay through the hold)
    if (!lowFx && (G.myth || (G.skipped && rnd_fx(G.top).rainbow))) {
      const mi = G.items.findIndex((it) => rnd_fx(it.rar.rank).rainbow), mc = G.layout && mi >= 0 ? cardCenter(G, mi) : [240, 100];
      const M = G.myth || { x: mc[0], y: mc[1], a: -9 }, k = G.skipped ? 9 : a - M.a;
      const flare = Math.max(0, 1 - k / 1.4);
      rnd_rays(c, M.x, M.y, 24, 16, 120 + 260 * Math.min(1, k * 4), RND_RAINBOW, now * 0.35, fade * (0.16 + 0.5 * flare));
    }

    const single = G.items.length === 1, oa = G.opened ? a - G.openA : -1;
    if (single) {
      const it = G.items[0], R = it.rar, cp = chestPos(G);
      const p = G.skipped ? 1 : oa < 0 ? 0 : Math.min(1, oa / 0.35), ease = 1 - Math.pow(1 - p, 3);
      const cy = 182 + (100 - 182) * ease + (p >= 1 ? Math.round(Math.sin(now * 2) * 2) : 0);
      if (G.opened && R.rank >= 2) { // glow disc + rays behind the prize
        const key = 'gdisc2' + R.deep, gd = halos[key] || (halos[key] = rnd_glow(80, R.deep));
        c.globalCompositeOperation = 'lighter'; c.globalAlpha = fade * Math.min(1, p * 1.5) * 0.9;
        c.drawImage(gd, 240 - 80, Math.round(cy) - 80);
        c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
        const F = rnd_fx(R.rank), rc = F.rainbow ? RND_RAINBOW : F.coins ? ['#ffe08a', '#ffffff', R.light] : R.rank >= 4 ? [R.light, '#ffffff'] : [R.light];
        if (!lowFx) rnd_rays(c, 240, cy, 8 + R.rank * 2, 34, 64 + R.rank * 22, rc, now * 0.5, fade * Math.min(1, p * 2) * (0.22 + 0.06 * R.rank));
      }
      drawBeams(c, a, fade);
      const chestA = fade * (G.skipped ? 0 : !G.opened ? 1 : Math.max(0, 1 - (oa - 0.35) / 0.3));
      if (chestA > 0) drawChest(c, G, a, freezing, chestA);
      if (G.opened) {
        const s = SPRITES[it.spriteId], b = bake(it.spriteId), sc = 0.5 + 0.5 * ease + (p < 1 ? 0 : 0);
        const W2 = Math.round(s.w * RND_PX * sc), H2 = Math.round(s.h * RND_PX * sc);
        const x = Math.round(240 - W2 / 2), y = Math.round(cy - H2 / 2);
        c.globalAlpha = fade; c.drawImage(b.img, x, y, W2, H2);
        if (p < 1) { c.globalAlpha = fade * (1 - p); c.drawImage(b.white, x, y, W2, H2); }
        c.globalAlpha = 1;
        if (R.rank <= 1 && p >= 1 && !lowFx) for (let q = 0; q < 4; q++) { // gentle twinkles for low rarities
          const ph = now * 1.3 + q * 0.25, fr = ph - Math.floor(ph), r = fr < 0.5 ? (fr < 0.25 ? 1 : 2) : 0;
          if (!r) continue;
          const sx = Math.round((240 + (rnd_hash(Math.floor(ph) * 5 + q) - 0.5) * 120) / 2) * 2, sy = Math.round((cy + (rnd_hash(Math.floor(ph) * 9 + q) - 0.5) * 80) / 2) * 2;
          c.fillStyle = R.pale; c.globalAlpha = fade; c.fillRect(sx, sy - r * 2, 2, r * 4 + 2); c.fillRect(sx - r * 2, sy, r * 4 + 2, 2); c.globalAlpha = 1;
        }
      }
      const la = G.skipped ? 1 : oa - 0.3;
      if (G.opened && la >= 0) {
        const pop = Math.min(1, la / 0.15), big = 1 + 0.5 * (1 - pop);
        c.globalAlpha = fade * 0.7 * pop; c.fillStyle = '#07050a'; c.fillRect(0, 160, VIEW_W, 46);
        c.globalAlpha = fade;
        const myth = rnd_fx(R.rank).rainbow, tag = myth ? `★★ ${R.name} ★★` : R.rank >= 2 ? `★ ${R.name} ★` : R.name;
        rnd_text(c, tag, 240, 172, myth ? cycle(10) : R.rank >= 4 && !lowFx && Math.floor(now * 6) % 3 === 0 ? '#ffffff' : R.color, Math.round((myth ? 14 : 12) * big));
        rnd_text(c, it.name, 240, 194, myth ? (!lowFx && Math.floor(now * 8) % 4 === 0 ? '#ffffff' : R.pale) : R.rank >= 4 ? '#fff1b8' : R.light, Math.round(18 * big));
        if (it.isNew) rnd_text(c, 'NEW · 도감 등록!', 240, 152, Math.floor(now * 4) % 2 ? '#7cf08a' : '#d8ffd8', 11);
        c.globalAlpha = 1;
      }
    } else {
      const cp = chestPos(G);
      // rays behind revealed epic/legend cards
      G.items.forEach((it, i) => {
        const rv = G.skipped ? -9 : G.tl.reveals[i];
        if (it.rar.rank < 3 || (!G.skipped && a < rv + (G.tl.freezes.includes(rv) ? 1e-3 : 0))) return;
        const [x, y] = cardCenter(G, i), R = it.rar;
        const F = rnd_fx(R.rank), rc = F.rainbow ? RND_RAINBOW : F.coins ? ['#ffe08a', '#ffffff', R.light] : R.rank >= 4 ? [R.light, '#ffffff'] : [R.light];
        if (!lowFx) rnd_rays(c, x, y, F.rays, 30, 26 + F.rays * 5, rc, now * 0.6 + i, fade * (R.rank >= 4 ? 0.4 : 0.25));
      });
      const chestA = fade * (G.skipped ? 0 : !G.opened ? 1 : Math.max(0, 1 - (oa - 0.25) / 0.25));
      if (chestA > 0) drawChest(c, G, a, -1, chestA);
      if (G.opened) G.items.forEach((it, i) => {
        const L = G.layout[i], rv = G.tl.reveals[i], fz = G.tl.freezes.indexOf(rv);
        const f = G.skipped ? 1 : Math.max(0, Math.min(1, (oa - i * 0.02) / 0.3)), ef = 1 - Math.pow(1 - f, 3);
        if (f <= 0) return;
        const revealed = G.skipped || a >= rv + (fz >= 0 ? 1e-3 : 0);
        const ra = G.skipped ? 9 : a - rv, pop = Math.min(1, ra / 0.22);
        const big = revealed ? 1 + rnd_fx(it.rar.rank).pop * (1 - pop) : 1;
        const [tx, ty] = cardCenter(G, i), sx = cp.x + (tx - cp.x) * ef, sy = cp.y - 52 + (ty - cp.y + 52) * ef;
        const LL = { x: sx - L.w / 2, y: sy - L.h / 2, w: L.w, h: L.h };
        drawCard(c, it, LL, { revealed, scale: (0.3 + 0.7 * ef) * big, white: revealed ? 1 - pop : 0,
          glow: fz >= 0 && fz === freezing, glowCol: fz >= 0 && rnd_fx(G.tl.freezeRank[fz]).rainbow ? 'rainbow' : 'gold' }, fade);
      });
      drawBeams(c, a, fade * 0.8); // pillars over the cards: short-lived, so nothing stays hidden
      if (freezing >= 0) { // gold (mythic: rainbow) motes sucked into the charging card
        const i = G.tl.reveals.indexOf(G.tl.freezes[freezing]), [x, y] = cardCenter(G, i), cols = freezeCols(G, freezing);
        const fp = (e - rnd_freezeStart(G.tl, freezing)) / G.tl.freezeDur[freezing], nm = cols.length > 2 ? 30 : 16;
        if (cols.length > 2 && !lowFx) rnd_rays(c, x, y, 16, 24, 180, cols, now * 0.6, 0.4); // mythic: rainbow rays over everything
        for (let q = 0; q < nm; q++) { c.fillStyle = cols[q % cols.length]; const an = q / nm * Math.PI * 2 + fp, r = 110 * (1 - fp) + 10; c.fillRect(Math.round((x + Math.cos(an) * r) / 2) * 2, Math.round((y + Math.sin(an) * r) / 2) * 2, 2, 2); }
      }
      if (done || a > G.tl.reveals[G.items.length - 1] + 0.2) {
        const T = rnd_rarity(RARITIES[G.top].id);
        c.globalAlpha = fade * 0.85; c.fillStyle = '#07050a'; c.fillRect(0, 0, VIEW_W, 23);
        c.globalAlpha = fade;
        rnd_text(c, `${G.items.length}개 획득!  최고 등급: ${T.name}`, 240, 12, rnd_fx(T.rank).rainbow ? cycle(10) : T.rank >= 4 ? '#ffe08a' : T.light, 11);
        c.globalAlpha = 1;
      }
    }
    if (single && freezing >= 0) { // motes converging on the chest during the legend / mythic hit-stop
      const cp = chestPos(G), fp = (e - G.tl.freezes[0]) / G.tl.freezeDur[0], cols = freezeCols(G, 0), nm = cols.length > 2 ? 36 : 20;
      for (let q = 0; q < nm; q++) { c.fillStyle = cols[q % cols.length]; const an = q / nm * Math.PI * 2 + 0.3 + fp * 2, r = 140 * (1 - fp) + 12; c.fillRect(Math.round((cp.x + Math.cos(an) * r) / 2) * 2, Math.round((cp.y - 36 + Math.sin(an) * r) / 2) * 2, 2, 2); }
    }
    for (const r of grings) {
      const k = (a - r.t0) / r.dur; if (k < 0) continue;
      const rad = r.r * Math.sqrt(k), n = Math.max(12, Math.floor(rad * 0.8));
      c.fillStyle = r.color; c.globalAlpha = fade * (1 - k);
      for (let i = 0; i < n; i++) { const an = i / n * Math.PI * 2; c.fillRect(Math.round((r.x + Math.cos(an) * rad) / 2) * 2, Math.round((r.y + Math.sin(an) * rad) / 2) * 2, 2, 2); }
    }
    for (const p of gparts) { c.globalAlpha = fade * Math.min(1, p.life / p.max * 2.5); c.fillStyle = p.color; c.fillRect(Math.round(p.x), Math.round(p.y), p.size, p.size); }
    c.globalAlpha = 1;
    if (!done) {
      c.globalAlpha = lowFx ? 0.75 : 0.55 + 0.35 * Math.sin(now * 4);
      rnd_text(c, '클릭하면 건너뛰기', 240, 262, '#b8a8c8', 9);
      c.globalAlpha = 1;
    }
  }

  function resize(maxW, maxH) {
    const box = canvas.parentElement ? canvas.parentElement.getBoundingClientRect() : canvas.getBoundingClientRect();
    const aw = maxW || box.width || VIEW_W;
    const ah = maxH || (typeof window !== 'undefined' ? window.innerHeight * 0.62 : VIEW_H);
    const k = Math.max(1, Math.floor(Math.min(aw / VIEW_W, ah / VIEW_H)));
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    scale = Math.max(1, Math.round(k * dpr));
    canvas.width = VIEW_W * scale; canvas.height = VIEW_H * scale;
    if (canvas.style) {
      canvas.style.width = VIEW_W * k + 'px'; canvas.style.height = VIEW_H * k + 'px';
      canvas.style.imageRendering = 'pixelated';
    }
    if (ctx) ctx.imageSmoothingEnabled = false;
    return k;
  }

  function monsterHitTest(clientX, clientY) {
    const L = rnd_monsterLayout(mon.id), pad = 8;
    const box = { x: Math.min(L.x - pad, MONSTER_POS.x - 40), y: Math.min(L.y - pad, MONSTER_POS.y - 44) };
    box.w = Math.max(L.x + L.w + pad, MONSTER_POS.x + 40) - box.x;
    box.h = Math.max(L.y + L.h + pad, MONSTER_POS.y + 44) - box.y;
    return rnd_hit(canvas.getBoundingClientRect(), clientX, clientY, box);
  }

  // ---------------------------------------------------------------- drawing
  function drawFire(c, fx0, fy0) {
    const f = SPRITES.furnace, hole = f.hole;
    for (let j = hole.y; j < hole.y + hole.h; j++) for (let i = hole.x; i < hole.x + hole.w; i++) {
      if (f.rows[j][i] !== 'm') continue;
      const hr = (hole.y + hole.h - 1 - j) / hole.h;
      const cx = Math.abs(i - (hole.x + hole.w / 2)) / (hole.w / 2);
      const fh = 0.35 + 0.4 * (0.5 + 0.5 * Math.sin(now * 9 + i * 1.7)) * (0.5 + 0.5 * Math.sin(now * 5.3 + i * 0.6))
        + 0.12 * Math.sin(now * 14 + i * 3.1) - cx * 0.3;
      if (hr > fh) continue;
      const q = hr / Math.max(0.05, fh);
      c.fillStyle = q < 0.3 ? '#fff6c0' : q < 0.55 ? '#ffd23a' : q < 0.8 ? '#ff7a1f' : '#c8321c';
      c.fillRect(fx0 + i * RND_PX, fy0 + j * RND_PX, RND_PX, RND_PX);
    }
  }

  // Equipped weapon with its enhancement aura. k = auraStep(lv): +5 halo,
  // +10 glow disc + rising motes, +15 rays + sparkles, +20 orbiting stars + arcs,
  // +25 a second ray crown and more stars, +30 a pillar of light, a counter-orbit and shockwaves.
  // Colours come from the rarity; some weapons add their own flavour.
  function drawSword(c) {
    const { s, x, y } = swordDraw(), b = bake(sword.id);
    const W2 = s.w * RND_PX, H2 = s.h * RND_PX;
    if (now < sword.hiddenUntil) return;
    const R = look.rar, k = R ? auraStep(look.lv) : 0, rank = R ? R.rank : 0, fl0 = look.flavor;
    const myth = !!R && !!rnd_fx(rank).rainbow; // mythic: rainbow halo, glow and orbiting sparkles from +0
    const cx = x + W2 / 2, cy = y + H2 / 2;
    if (lowFx) { // plain weapon: no pillar / disc / rays / halo / glint / twinkles / orbiting stars
      c.drawImage(b.img, x, y, W2, H2);
      return;
    }
    if (R && k >= 6) { // +30: a pillar of light through the weapon, down onto the anvil
      c.globalCompositeOperation = 'lighter';
      const pw = 26 + 6 * Math.sin(now * 3);
      for (let i = 0; i < 4; i++) {
        c.globalAlpha = (0.1 + 0.04 * i) * (0.8 + 0.2 * Math.sin(now * 5 + i));
        c.fillStyle = i < 2 ? R.color : i < 3 ? R.pale : '#ffffff';
        const ww = Math.round(pw * (1 - i * 0.24) / 2) * 2;
        c.fillRect(Math.round(cx - ww / 2), 38, ww, RND_GROUND - 78);
      }
      c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    }
    if (R && (k >= 2 || myth)) { // coloured glow disc behind (additive)
      const key = 'disc' + R.deep + k, gd = halos[key] || (halos[key] = rnd_glow(36 + Math.max(k, 1) * 10, k >= 5 ? R.color : R.deep));
      c.globalCompositeOperation = 'lighter';
      c.globalAlpha = Math.max(0, Math.min(1, (k >= 2 ? 0.55 + 0.08 * k : 0.4) + 0.15 * Math.sin(now * 2.6)));
      c.drawImage(gd, Math.round(cx - gd.width / 2), Math.round(cy - gd.height / 2));
      c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    }
    if (R && k >= 3) {
      const cols = fl0.rainbow ? RND_RAINBOW : k >= 4 && rank >= 4 ? [R.light, '#ffffff'] : [R.light];
      const n = k >= 5 ? 16 : k >= 4 ? 12 : 8, r1 = k >= 6 ? 128 : k >= 5 ? 108 : k >= 4 ? 92 : 70;
      rnd_rays(c, cx, cy, n, 28, r1, cols, now * (k >= 4 ? 0.55 : 0.4), (k >= 4 ? 0.4 : 0.28) * (0.75 + 0.25 * Math.sin(now * 3)));
      if (k >= 5) rnd_rays(c, cx, cy, k >= 6 ? 10 : 6, 20, k >= 6 ? 84 : 64, k >= 6 ? ['#ffffff', R.pale, '#ffe08a'] : ['#ffffff', R.pale],
        -now * 0.8, (k >= 6 ? 0.45 : 0.3) * (0.7 + 0.3 * Math.sin(now * 4.2)));
    }
    if (R && (k >= 1 || rank >= 4)) { // pulsing halo, stronger every step
      const col = fl0.rainbow && (k >= 3 || myth) ? RND_RAINBOW[Math.floor(now * 4) % 6]
        : k >= 6 ? ['#ffffff', R.pale, R.light, '#ffe08a'][Math.floor(now * 8) % 4] : k >= 4 ? (Math.floor(now * 6) % 2 ? R.pale : R.light) : R.light;
      const key = sword.id + col, h = halos[key] || (halos[key] = rnd_halo(s, col));
      const base = Math.min(1, RND_AURA_HALO[k] + (myth ? 0.15 : 0));
      c.globalAlpha = base * (0.6 + 0.4 * Math.sin(now * (3 + k * 0.5)));
      c.drawImage(h, x - 4 * RND_PX, y - 4 * RND_PX, h.width * RND_PX, h.height * RND_PX);
      c.globalAlpha = 1;
    }
    // pop-in scale after a new weapon appears
    const pt = now - sword.popT;
    if (pt < 0.25) {
      const kk = 1 + 0.25 * Math.sin(pt / 0.25 * Math.PI);
      c.drawImage(b.img, Math.round(SWORD_POS.x - W2 * kk / 2), Math.round(SWORD_POS.y - H2 * kk / 2), Math.round(W2 * kk), Math.round(H2 * kk));
    } else c.drawImage(b.img, x, y, W2, H2);
    const ft = now - sword.flashT;
    if (ft < 0.3) { c.globalAlpha = 1 - ft / 0.3; c.drawImage(b.white, x, y, W2, H2); c.globalAlpha = 1; }
    if (!R) return;
    // glint sweeping pommel -> tip
    if (rank >= 2 || k >= 1) {
      const period = k >= 3 ? 1.8 : rank >= 3 ? 2.6 : 3.4, gt = (now % period) / 0.55;
      if (gt < 1) {
        const u0 = Math.floor(gt * (s.w + s.h));
        c.fillStyle = '#ffffff';
        for (let u = u0 - 1; u <= u0 + 1; u++) {
          c.globalAlpha = u === u0 ? 0.85 : 0.4;
          for (const [px, py] of b.along[u] || []) c.fillRect(x + px * RND_PX, y + py * RND_PX, RND_PX, RND_PX);
        }
        c.globalAlpha = 1;
      }
    }
    // twinkles on the weapon
    if (rank >= 3 || k >= 3) {
      const nTw = RND_AURA_TWINKLE[k];
      for (let q = 0; q < nTw; q++) {
        const ph = now * 1.6 + q * 0.37, idx = Math.floor(ph), fr = ph - idx;
        const p = b.body[Math.floor(rnd_hash(idx * 7 + q * 101) * b.body.length)];
        const sx = x + p.x * RND_PX, sy = y + p.y * RND_PX, r = fr < 0.5 ? (fr < 0.25 ? 1 : 2) : (fr < 0.75 ? 1 : 0);
        if (!r) continue;
        c.fillStyle = q % 2 ? R.pale : '#ffffff';
        c.fillRect(sx, sy - r * 2, 2, r * 4 + 2); c.fillRect(sx - r * 2, sy, r * 4 + 2, 2);
      }
    }
    // +20 (mythic: always): stars orbiting on a tilted ellipse
    if (k >= 4 || myth) {
      const orbit = (nq, speed, rx, ry, tilt) => {
        for (let q = 0; q < nq; q++) {
          const a = now * speed + q * Math.PI * 2 / nq, ox = Math.cos(a) * rx, oy = Math.sin(a) * ry;
          const px = Math.round((cx + ox * 0.8 + oy * 0.6 * tilt) / 2) * 2, py = Math.round((cy - ox * 0.45 * tilt + oy) / 2) * 2;
          const front = Math.sin(a) * Math.sign(speed) > 0;
          c.fillStyle = front ? '#ffffff' : R.light;
          c.fillRect(px, py, 2, 2);
          if (front) { c.fillStyle = myth ? RND_RAINBOW[(q + Math.floor(now * 3)) % 6] : R.color; c.fillRect(px - 2, py, 2, 2); c.fillRect(px + 2, py, 2, 2); c.fillRect(px, py - 2, 2, 2); c.fillRect(px, py + 2, 2, 2); }
        }
      };
      orbit(RND_AURA_ORBIT[k], 1.7, 54, 20, 1);
      if (k >= 6) orbit(6, -2.3, 62, 16, -1); // +30: a second ring turning the other way
    }
  }

  function emitAura(dt) {
    const R = look.rar;
    if (lowFx || !R || now < sword.hiddenUntil) return;
    const k = auraStep(look.lv), fl0 = look.flavor;
    const rate = RND_AURA_RATE[k] + (k ? R.rank * 2 : rnd_fx(R.rank).rainbow ? 4 : 0); // mythic sparkles even at +0
    if (k >= 6 && now >= nextWave) { // +30: a soft shockwave every 1.4 s
      nextWave = now + 1.4;
      const { x: wx, y: wy } = swordDraw(), s0 = SPRITES[sword.id];
      rings.push({ x: wx + s0.w * RND_PX / 2, y: wy + s0.h * RND_PX / 2, t0: now, dur: 0.9, r: 110, color: R.pale });
    }
    if (!rate) return;
    const cols = fl0.cols || [R.pale, R.light, R.color];
    const { x, y } = swordDraw(), b = pix(sword.id);
    auraAcc += dt * rate;
    while (auraAcc >= 1) {
      auraAcc -= 1;
      const p = b.body[Math.floor(Math.random() * b.body.length)];
      const px = x + p.x * RND_PX, py = y + p.y * RND_PX;
      if (fl0.snow) part(px + (Math.random() - 0.5) * 30, py - 10, (Math.random() - 0.5) * 10, 14 + Math.random() * 16, pick(cols), 1.2, 2, 0, 0);
      else part(px, py, (Math.random() - 0.5) * 16, -22 - Math.random() * (20 + k * 8), pick(cols), 0.5 + Math.random() * 0.5, k >= 4 && Math.random() < 0.2 ? 4 : 2, -10, 0);
    }
    if ((fl0.bolts && k >= 2) || k >= 4) {
      if (now < nextBolt) return;
      nextBolt = now + (k >= 6 ? 0.1 : k >= 5 ? 0.18 : k >= 4 ? 0.25 : 0.4) + Math.random() * (k >= 6 ? 0.3 : 0.6);
      const p = b.body[Math.floor(Math.random() * b.body.length)];
      let bx = x + p.x * RND_PX, by = y + p.y * RND_PX;
      const pts = [[bx, by]], a = Math.random() * Math.PI * 2;
      for (let q = 0; q < 5; q++) { bx += Math.cos(a) * 7 + (Math.random() - 0.5) * 10; by += Math.sin(a) * 7 + (Math.random() - 0.5) * 10; pts.push([bx, by]); }
      bolts.push({ pts, t0: now, dur: 0.14, color: fl0.bolts ? '#fff59a' : R.pale });
    }
  }

  function drawMonster(c, state) {
    const m = state.monster;
    if (!m) return null;
    const id = monsterSpriteId(rnd_zoneStage(state.stage), m.isBoss); // endless stages repeat the zones
    if (m !== mon.ref) { // a new monster spawned
      if (mon.ref !== m) { mon.spawnT = now; mon.lag = m.hp / m.maxHp; }
      mon.ref = m; mon.id = id;
    }
    mon.id = id;
    const b = bake(id), L = rnd_monsterLayout(id);
    const breathe = Math.sin(now * (m.isBoss ? 2 : 2.8));
    let sy = 1 + 0.06 * breathe, sx = 1 - 0.03 * breathe;
    const st = now - mon.spawnT;
    if (st < 0.3) { const k = st / 0.3; sy *= 0.4 + 0.6 * k + Math.sin(k * Math.PI) * 0.2; sx *= 1.3 - 0.3 * k; }
    const hitting = now - mon.hitT < 0.1;
    const jx = hitting && !lowFx ? Math.round((Math.random() - 0.5) * 6) : 0, jy = hitting && !lowFx ? Math.round((Math.random() - 0.5) * 4) : 0;
    const hover = L.fly ? Math.round(Math.sin(now * 3.4) * 4) : 0;
    const dw = Math.round(L.w * sx), dh = Math.round(L.h * sy);
    const dx = Math.round(MONSTER_POS.x - dw / 2) + jx, dyy = RND_GROUND - L.fly - dh + hover + jy;
    // shadow
    c.fillStyle = 'rgba(0,0,0,0.35)';
    const shw = Math.round(L.w * 0.7 / 2) * 2 - (L.fly ? 8 + hover * 2 : 0);
    c.fillRect(Math.round(MONSTER_POS.x - shw / 2), RND_GROUND - 2, shw, 4);
    c.fillRect(Math.round(MONSTER_POS.x - shw / 2) + 4, RND_GROUND - 4, shw - 8, 2);
    // boss aura
    if (m.isBoss) {
      const key = id + 'boss', h = halos[key] || (halos[key] = rnd_halo(SPRITES[id], '#ff2a4a'));
      c.globalAlpha = lowFx ? 0.4 : 0.35 + 0.3 * Math.sin(now * 4);
      c.drawImage(h, dx - 4 * RND_PX * sx, dyy - 4 * RND_PX * sy, h.width * RND_PX * sx, h.height * RND_PX * sy);
      c.globalAlpha = 1;
    }
    c.drawImage(hitting ? b.white : b.img, dx, dyy, dw, dh);
    return { x: dx, y: dyy, w: dw, h: dh, m, id };
  }

  function drawHud(c, state, box) {
    const R = look.rar;
    let nameCol = R ? R.light : '#d8ccc0';
    if (R && R.rank >= 4) nameCol = Math.floor(now * 4) % 4 === 0 ? '#ffffff' : R.light;
    if (R && rnd_fx(R.rank).rainbow) nameCol = Math.floor(now * 4) % 4 === 0 ? '#ffffff' : RND_RAINBOW[Math.floor(now * 3) % 6];
    else if (R && auraStep(look.lv) >= AURA_MAX) nameCol = ['#ffffff', '#ffe08a', R.pale, '#ffe08a'][Math.floor(now * 6) % 4];
    if (lowFx && R) nameCol = R.light;
    rnd_text(c, R ? `${rnd_lvLabel(look.lv)} ${look.name}` : look.name, 120, 16, nameCol, 14); // '+42 ★' past +30
    if (R) rnd_text(c, R.name, 120, 31, R.color, 10);
    // stage label + boss timer
    const kills = Math.min(state.kills, KILLS_PER_STAGE);
    rnd_text(c, `스테이지 ${state.stage} (${kills}/${KILLS_PER_STAGE})`, 360, 16, '#ffffff', 12);
    if (state.cleared) {
      rnd_text(c, '모든 스테이지 정복!', 360, 130, '#ffe84a', 16);
      return;
    }
    const m = state.monster;
    if (m && m.isBoss) {
      const frac = Math.max(0, m.timer) / RND_BOSS_TIME, low = m.timer < 5;
      const blink = low && Math.floor(now * 6) % 2;
      rnd_bar(c, 300, 30, 120, 4, frac, blink ? ['#ffffff', '#ffffff'] : low ? ['#ff3a3a', '#ff8a8a'] : ['#ff9a1f', '#ffd23a'], '#2a1a1a');
      rnd_text(c, `${Math.max(0, m.timer).toFixed(1)}초`, 428, 32, low ? '#ff6a6a' : '#ffd23a', 10, 'left');
    }
    if (box) {
      const bw = m.isBoss ? 140 : 80, frac = Math.max(0, m.hp) / m.maxHp;
      rnd_bar(c, MONSTER_POS.x - bw / 2, RND_GROUND + 10, bw, 6, frac, m.isBoss ? ['#d81e3a', '#ff6a7a', '#8a0e22'] : ['#c8321c', '#ff7a4a', '#7a1a10'], '#1e0e10', mon.lag, '#ffe8c0');
      const z = MONSTERS[monsterZone(rnd_zoneStage(state.stage)) - 1], lap = rnd_lapLook(state.stage);
      rnd_text(c, `${lap ? lap.name + ' ' : ''}${m.isBoss ? z.boss.name : z.mob.name}  ${formatNum(Math.max(0, m.hp))}`, MONSTER_POS.x, RND_GROUND + 26,
        m.isBoss ? '#ff8a9a' : '#e8e0f0', 10);
      if (m.isBoss) rnd_text(c, 'BOSS', 300, 46, '#ff4a5a', 11, 'left');
    }
  }

  function step(dt) {
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.life -= dt;
      if (p.life <= 0) { parts.splice(i, 1); continue; }
      p.vy += p.g * dt; const d = Math.max(0, 1 - p.drag * dt); p.vx *= d; p.vy *= d;
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.g > 200 && p.y > RND_GROUND + 18) { p.y = RND_GROUND + 18; p.vy *= -0.3; p.vx *= 0.6; }
    }
    for (let i = texts.length - 1; i >= 0; i--) if (now - texts[i].t0 > texts[i].life) texts.splice(i, 1);
    for (let i = rings.length - 1; i >= 0; i--) if (now - rings[i].t0 > rings[i].dur) rings.splice(i, 1);
    for (let i = bolts.length - 1; i >= 0; i--) if (now - bolts[i].t0 > bolts[i].dur) bolts.splice(i, 1);
    if (parts.length > 2500) parts.splice(0, parts.length - 2500);
  }

  function ambient(z, dt) {
    if (lowFx) return;
    const kind = RND_ZONES[z - 1].amb;
    ambAcc += dt * (kind === 'fog' ? 3 : 6);
    while (ambAcc >= 1) {
      ambAcc -= 1;
      const x = 244 + Math.random() * 232;
      if (kind === 'firefly') part(x, 120 + Math.random() * 80, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 10, pick(['#d8ff6a', '#a8ff4a']), 2 + Math.random() * 2, 2, 0, 0);
      else if (kind === 'drip') part(x, 6 + Math.random() * 30, 0, 20, '#6a8ad0', 2.2, 2, 90, 0);
      else if (kind === 'fog') part(240 - 10, 150 + Math.random() * 60, 14 + Math.random() * 10, 0, 'rgba(200,210,230,0.18)', 9, 6, 0, 0);
      else if (kind === 'ember') part(x, RND_GROUND + Math.random() * 40, (Math.random() - 0.5) * 14, -20 - Math.random() * 30, pick(['#ff7a1f', '#ffd23a', '#c8321c']), 2 + Math.random() * 2, 2, -4, 0);
      else part(x, RND_GROUND + Math.random() * 30, (Math.random() - 0.5) * 20, -14 - Math.random() * 20, pick(['#b46aff', '#7a2a6a', '#ff4a8a']), 2.5 + Math.random() * 2, 2, -2, 0);
    }
    // forge embers rising out of the furnace
    emberAcc += dt * 5;
    while (emberAcc >= 1) {
      emberAcc -= 1;
      part(36 + Math.random() * 30, 140 + Math.random() * 30, (Math.random() - 0.3) * 14, -20 - Math.random() * 30, pick(['#ffd23a', '#ff7a1f', '#ff5a1a']), 1.4 + Math.random(), 2, -6, 0);
    }
  }

  function draw(state, t) {
    if (!ctx) {
      if (!canvas.getContext) return;
      ctx = canvas.getContext('2d');
      if (!ctx) return;
      if (!canvas.width || canvas.width === 300) resize();
    }
    const dt = lastT == null ? 0 : Math.max(0, Math.min(0.1, t - lastT));
    lastT = t; now = t;
    const c = ctx;
    look = rnd_look(state);
    if (look.key !== sword.key) { if (sword.key != null) sword.popT = Math.max(now, sword.hiddenUntil); sword.key = look.key; sword.id = look.spriteId; }
    if (sword.hiddenUntil > now) sword.popT = sword.hiddenUntil;
    const z = monsterZone(rnd_zoneStage(state.stage)), lapLook = rnd_lapLook(state.stage);

    step(dt); emitAura(dt); ambient(z, dt);
    if (state.monster) mon.lag += (state.monster.hp / state.monster.maxHp - mon.lag) * Math.min(1, dt * 4);
    if (state.monster && mon.lag < state.monster.hp / state.monster.maxHp) mon.lag = state.monster.hp / state.monster.maxHp;

    // shake offset (whole internal pixels)
    let ox = 0, oy = 0;
    const sp = now - sh.t0;
    if (!lowFx && sp < sh.dur) { const a = sh.amp * (1 - sp / sh.dur); ox = Math.round((Math.random() - 0.5) * 2 * a); oy = Math.round((Math.random() - 0.5) * 2 * a); }
    c.setTransform(scale, 0, 0, scale, 0, 0);
    c.imageSmoothingEnabled = false;
    c.fillStyle = RND_OUT; c.fillRect(0, 0, VIEW_W, VIEW_H);
    c.setTransform(scale, 0, 0, scale, ox * scale, oy * scale);

    // backgrounds
    if (!forgeBg) { forgeBg = rnd_forgeBg(bake); glows = [rnd_glow(70, '#3a1606'), rnd_glow(78, '#3a1606'), rnd_glow(86, '#3a1606'), rnd_glow(60, '#241010')]; }
    const zb = zoneBgs[z] || (zoneBgs[z] = rnd_zoneBg(z));
    c.drawImage(forgeBg, 0, 0);
    c.drawImage(zb, 240, 0);
    if (lapLook) { // endless lap: the zone art in its own colour
      c.globalCompositeOperation = 'color'; c.globalAlpha = 0.55;
      c.fillStyle = lapLook.tint; c.fillRect(240, 0, 240, VIEW_H);
      c.globalCompositeOperation = 'source-over'; c.globalAlpha = 0.12; c.fillRect(240, 0, 240, VIEW_H);
      c.globalAlpha = 1;
    }

    // forge fire + flickering light
    const fs = SPRITES.furnace, fx0 = -6, fy0 = RND_GROUND - fs.h * RND_PX + 4;
    drawFire(c, fx0, fy0);
    c.globalCompositeOperation = 'lighter';
    const fi = Math.floor(now * 7 + Math.sin(now * 13) * 2) % 3;
    const g = glows[(fi + 3) % 3];
    c.globalAlpha = lowFx ? 0.8 : 0.8 + 0.2 * Math.sin(now * 17);
    c.drawImage(g, 42 - g.width / 2, 176 - g.height / 2);
    c.globalAlpha = lowFx ? 0.5 : 0.5 + 0.15 * Math.sin(now * 11 + 1);
    c.drawImage(glows[3], SWORD_POS.x - 60, RND_GROUND - 70);
    c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';

    // anvil
    const an = SPRITES.anvil;
    c.drawImage(bake('anvil').img, SWORD_POS.x - an.w, RND_GROUND - an.h * RND_PX, an.w * RND_PX, an.h * RND_PX);
    drawSword(c);

    // divider pillar
    c.fillStyle = RND_OUT; c.fillRect(236, 0, 8, VIEW_H);
    c.fillStyle = '#3e3440'; c.fillRect(238, 0, 2, VIEW_H);
    c.fillStyle = '#2a2230'; c.fillRect(240, 0, 2, VIEW_H);

    // hunting ground
    c.save(); c.beginPath(); c.rect(244, 0, 236, VIEW_H); c.clip();
    if (state.monster && state.monster.isBoss) {
      c.fillStyle = '#ff1a3a';
      const a = lowFx ? 0.1 : 0.08 + 0.06 * Math.sin(now * 4);
      for (let i = 0; i < 6; i++) { c.globalAlpha = a * (1 - i / 6); c.fillRect(244, i * 2, 236, 2); c.fillRect(244, VIEW_H - 2 - i * 2, 236, 2); c.fillRect(244 + i * 2, 0, 2, VIEW_H); c.fillRect(478 - i * 2, 0, 2, VIEW_H); }
      c.globalAlpha = 1;
    }
    const box = state.cleared ? null : drawMonster(c, state);
    c.restore();

    // rings
    if (!lowFx) for (const r of rings) {
      const k = (now - r.t0) / r.dur; if (k < 0) continue;
      const rad = r.r * Math.sqrt(k), n = Math.max(12, Math.floor(rad * 0.8));
      c.fillStyle = r.color; c.globalAlpha = 1 - k;
      for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; c.fillRect(Math.round((r.x + Math.cos(a) * rad) / 2) * 2, Math.round((r.y + Math.sin(a) * rad) / 2) * 2, 2, 2); }
      c.globalAlpha = 1;
    }
    // bolts
    if (!lowFx) for (const bo of bolts) {
      c.fillStyle = (now - bo.t0) < bo.dur / 2 ? '#ffffff' : (bo.color || '#fff59a');
      for (let i = 1; i < bo.pts.length; i++) {
        const [x0, y0] = bo.pts[i - 1], [x1, y1] = bo.pts[i], n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 2);
        for (let k = 0; k <= n; k++) c.fillRect(Math.round((x0 + (x1 - x0) * k / n) / 2) * 2, Math.round((y0 + (y1 - y0) * k / n) / 2) * 2, 2, 2);
      }
    }
    // particles
    for (const p of parts) {
      c.globalAlpha = Math.min(1, p.life / p.max * 2.5);
      c.fillStyle = p.color;
      c.fillRect(Math.round(p.x), Math.round(p.y), p.size, p.size);
    }
    c.globalAlpha = 1;

    drawHud(c, state, box);

    // floating texts
    const order = texts.length > 1 ? texts.slice().sort((a, b) => a.z - b.z) : texts; // stable: newer on top within a layer
    for (const tx of order) {
      const k = Math.max(0, (now - tx.t0) / tx.life);
      const y = Math.round(tx.y - tx.rise * (1 - Math.pow(1 - k, 2)));
      const size = tx.pop ? Math.round(tx.size * (k < 0.12 ? 1 + 0.6 * (1 - k / 0.12) : 1)) : tx.size;
      c.globalAlpha = k > 0.7 ? 1 - (k - 0.7) / 0.3 : 1;
      rnd_text(c, tx.text, Math.round(tx.x), y, tx.color, size);
    }
    c.globalAlpha = 1;

    drawGacha(c);

    // flash overlay (no shake offset)
    c.setTransform(scale, 0, 0, scale, 0, 0);
    const fk = (now - fl.t0) / fl.dur;
    if (!lowFx && fk >= 0 && fk < 1 && fl.a > 0) { c.globalAlpha = fl.a * (1 - fk); c.fillStyle = fl.color; c.fillRect(0, 0, VIEW_W, VIEW_H); c.globalAlpha = 1; }
  }

  // Comfort mode: render reads this flag each frame (no allocation). Turning it on drops live glow state.
  function setLowFx(on) {
    lowFx = !!on;
    if (lowFx) { parts.length = 0; rings.length = 0; bolts.length = 0; fl.a = 0; sh.amp = 0; gparts.length = 0; grings.length = 0; }
  }
  return { draw, fx, monsterHitTest, resize, setLowFx, get lowFx() { return lowFx; } };
}
