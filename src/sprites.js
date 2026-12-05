// Pixel-art sprites. Every sprite is {w, h, rows: string[], pal: {[ch]: css}}
// with '.' = transparent. They are painted once at load time by small pure
// helpers (no DOM), then frozen into row strings. All helper names are
// prefixed spr_ because the build concatenates every src module.

const SPR_OUTLINE = '#141018';

function spr_grid(w, h) {
  return { w, h, px: Array.from({ length: h }, () => Array(w).fill('.')) };
}
function spr_set(g, x, y, c) {
  x = Math.round(x); y = Math.round(y);
  if (x >= 0 && y >= 0 && x < g.w && y < g.h && c) g.px[y][x] = c;
}
function spr_get(g, x, y) {
  return x >= 0 && y >= 0 && x < g.w && y < g.h ? g.px[y][x] : '.';
}
// Paint every pixel for which fn(x, y) returns a char (pixel centres at +0.5).
function spr_each(g, fn) {
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
    const c = fn(x, y);
    if (c) g.px[y][x] = c;
  }
}
function spr_rect(g, x, y, w, h, c) {
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) spr_set(g, x + i, y + j, c);
}
function spr_line(g, x0, y0, x1, y1, c) {
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
  for (let i = 0; i <= n; i++) spr_set(g, x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, c);
}
// 4-shade ball lit from the top-left. sh = [hi, lt, md, dk]; clip(x,y) optional.
function spr_ball(g, cx, cy, rx, ry, sh, clip) {
  spr_each(g, (x, y) => {
    const nx = (x + 0.5 - cx) / rx, ny = (y + 0.5 - cy) / ry, r2 = nx * nx + ny * ny;
    if (r2 > 1 || (clip && !clip(x, y))) return null;
    const l = -0.5 * nx - 0.7 * ny + (1 - r2) * 0.35;
    if (l > 0.62 && r2 < 0.45) return sh[0];
    if (l > 0.05) return sh[1];
    if (l > -0.5) return sh[2];
    return sh[3];
  });
}
function spr_inPoly(pts, x, y) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
// Filled polygon; c is a char or fn(x, y) => char.
function spr_poly(g, pts, c) {
  spr_each(g, (x, y) => (spr_inPoly(pts, x + 0.5, y + 0.5) ? (typeof c === 'function' ? c(x, y) : c) : null));
}
function spr_mirror(g) { // copy left half onto right half
  for (let y = 0; y < g.h; y++) for (let x = 0; x < Math.floor(g.w / 2); x++) g.px[y][g.w - 1 - x] = g.px[y][x];
}
// Dark outline on every empty pixel 4-adjacent to a filled one (8-adjacent if diag).
function spr_outline(g, diag) {
  const add = [];
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
    if (g.px[y][x] !== '.') continue;
    const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].concat(diag ? [[1, 1], [-1, -1], [1, -1], [-1, 1]] : []);
    if (near.some(([dx, dy]) => { const c = spr_get(g, x + dx, y + dy); return c !== '.' && c !== 'o'; })) add.push([x, y]);
  }
  for (const [x, y] of add) g.px[y][x] = 'o';
}
function spr_done(g, pal) {
  return { w: g.w, h: g.h, rows: g.px.map((r) => r.join('')), pal: Object.assign({ o: SPR_OUTLINE }, pal) };
}
function spr_hash(n) { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); }

// ---------------------------------------------------------------- swords
// Swords lie on the diagonal, pommel bottom-left, tip top-right. We work in
// integer diagonal coords: a = dx - dy runs along the blade (2 per pixel
// step), b = dx + dy picks the pixel "lane" across it (b < 0 = lit side).
// cfg: S size, pr pommel radius, grip (len), gw grip half lanes, guard {at,
// t, half, curve, style}, bw blade half lanes, tip (steps), pal, extras.
function spr_sword(cfg) {
  const S = cfg.S, g = spr_grid(S, S);
  const m = 3, ox = m, oy = S - 1 - m;
  const L = Math.round((S - 1 - 2 * m) * (cfg.len || 1)); // blade tip in diagonal steps
  const gu = cfg.guard.at;
  spr_each(g, (x, y) => {
    const dx = x - ox, dy = y - oy, a = dx - dy, b = dx + dy, s = a / 2, ab = Math.abs(b);
    // pommel
    const pd = (a * a + b * b) / 2;
    if (pd <= cfg.pr * cfg.pr + 0.6) {
      if (cfg.gemPommel && pd <= 1.1) return pd < 0.5 ? 'G' : 'g';
      return b < -0.5 || (b <= 0.5 && a < 0) ? 'P' : pd > cfg.pr * cfg.pr - 1 ? 'q' : 'p';
    }
    // grip
    if (s > 0 && s < gu - cfg.guard.t && ab <= cfg.gw) {
      const band = Math.floor((a + b + 40) / 3) % 2;
      return b < 0 ? (band ? 'H' : 'h') : (band ? 'h' : 'k');
    }
    // guard
    const gsh = cfg.guard.style;
    const off = cfg.guard.curve * Math.pow(ab / cfg.guard.half, 2) * 2;
    if (ab <= cfg.guard.half && a >= 2 * (gu - cfg.guard.t) + off && a <= 2 * (gu + cfg.guard.t) + off) {
      if (cfg.gemGuard && ab <= 1 && Math.abs(a - 2 * gu) <= 1) return ab === 0 && a === 2 * gu ? 'J' : 'j';
      if (gsh === 'crystal' && ab >= cfg.guard.half - 1) return 'C';
      if (ab >= cfg.guard.half - 0.5 && cfg.guard.endBall) return 'E';
      return a < 2 * gu + off ? 'U' : (a > 2 * gu + off + 1 ? 'u' : 'V');
    }
    // extra guard decorations (wings / horns / crystals) by style
    if (cfg.guard.extra) { const c = cfg.guard.extra(a - 2 * gu - off, b, ab); if (c) return c; }
    // blade
    if (s > gu && s <= L) {
      const hw = Math.min(cfg.bw, (L - s) * (cfg.taper || 1));
      if (ab <= hw + 0.01) {
        if (cfg.blade) { const c = cfg.blade(s - gu, b, hw, L - gu); if (c) return c; }
        if (b <= -Math.floor(hw) && b < 0) return 'A';
        if (b < 0) return 'B';
        if (b === 0) return cfg.fuller && s > gu + 1.5 && s < L - cfg.tip - 0.5 ? 'F' : 'C';
        if (b >= Math.floor(hw)) return 'D';
        return 'D';
      }
      if (cfg.edge) { const c = cfg.edge(s - gu, b, hw, L - gu); if (c) return c; }
    }
    return null;
  });
  spr_outline(g, false);
  return spr_done(g, cfg.pal);
}

const SPR_GRIP_BROWN = { H: '#8a5a32', h: '#5e3a1e', k: '#3e2412' };
const SPR_IRON_POMMEL = { P: '#9a96a2', p: '#6a6672', q: '#46424e' };
const SPR_GOLD = { U: '#ffe08a', V: '#e0a83a', u: '#9a6420', E: '#fff1b8' };

function spr_swords() {
  const out = {};
  // 0 녹슨 검: short, pitted with rust, plain iron bar guard
  out.sword0 = spr_sword({
    S: 32, pr: 1.5, gw: 1, bw: 1, tip: 2, len: 0.86, guard: { at: 7, t: 0.5, half: 3, curve: 0 },
    blade: (s, b) => {
      if (b === -1 && (Math.floor(s) === 6 || Math.floor(s) === 12)) return null; // chips
      const r = spr_hash(s * 7 + b * 13);
      if (r > 0.78) return 'R';
      if (r > 0.62 && b >= 0) return 'r';
      return null;
    },
    pal: { A: '#b9b2a6', B: '#8f877c', C: '#756b61', D: '#52483f', R: '#b0592a', r: '#7a3a1a',
      U: '#77727e', V: '#5a5662', u: '#3e3a46', ...SPR_GRIP_BROWN, ...SPR_IRON_POMMEL },
  });
  // 1 철검: clean iron, longer guard
  out.sword1 = spr_sword({
    S: 32, pr: 1.5, gw: 1, bw: 1.5, tip: 2, guard: { at: 7, t: 0.5, half: 5, curve: 0 },
    pal: { A: '#eef2f6', B: '#b6bec8', C: '#8e97a4', D: '#5f6674',
      U: '#8a8794', V: '#66636f', u: '#45424e', ...SPR_GRIP_BROWN, ...SPR_IRON_POMMEL },
  });
  // 2 강철 검: steel with fuller, brass guard with ball ends
  out.sword2 = spr_sword({
    S: 35, pr: 2, gw: 1, bw: 2, tip: 3, fuller: true,
    guard: { at: 7.5, t: 0.5, half: 6, curve: 0.5, endBall: true },
    pal: { A: '#ffffff', B: '#cfdfee', C: '#97b0c8', F: '#5c7896', D: '#5e7590',
      ...SPR_GOLD, H: '#3f5a86', h: '#2b3f62', k: '#1d2b44', P: '#ffe08a', p: '#c9902e', q: '#8a5a1a' },
  });
  // 3 은빛 검: bright silver, curved guard, sapphire pommel + guard gem
  out.sword3 = spr_sword({
    S: 37, pr: 2, gw: 1, bw: 2, tip: 3, fuller: true, gemPommel: true, gemGuard: true,
    guard: { at: 8, t: 1, half: 7, curve: 1.5, endBall: true },
    pal: { A: '#ffffff', B: '#e8f0fa', C: '#bccadc', F: '#8ea2c0', D: '#7d8ca8',
      U: '#ffffff', V: '#c6d2e2', u: '#7d8aa2', E: '#ffffff', J: '#9ee6ff', j: '#2f6fe0', G: '#9ee6ff', g: '#2f6fe0',
      H: '#e8eef6', h: '#9aa8c0', k: '#5a6884', P: '#e8eef6', p: '#a8b4c8', q: '#6a7690' },
  });
  // 4 불꽃의 검: molten blade with flame tongues licking the edges, gold + ruby
  out.sword4 = spr_sword({
    S: 39, pr: 2, gw: 1, bw: 2, tip: 3, gemPommel: true, gemGuard: true,
    guard: { at: 8, t: 1, half: 7, curve: 2, endBall: true },
    blade: (s, b, hw) => {
      if (b === 0) return spr_hash(Math.floor(s)) > 0.5 ? 'A' : 'Y';
      return null;
    },
    edge: (s, b, hw, len) => {
      if (s > len - 2) return null;
      const side = b < 0 ? -1 : 1, k = Math.abs(b) - Math.floor(hw);
      const tongue = Math.floor(s * 1.0 + (side > 0 ? 1.5 : 0)) % 3 === 0;
      if (k === 1 && tongue) return side < 0 ? 'f' : 'Z';
      if (k === 2 && tongue && spr_hash(Math.floor(s) + side) > 0.45) return 'Z';
      return null;
    },
    pal: { A: '#fff6c0', Y: '#ffd84a', B: '#ffab2e', C: '#ff7a1f', D: '#c8321c', f: '#ffd84a', Z: '#ff6a1f',
      ...SPR_GOLD, J: '#ff8a8a', j: '#c81e3a', G: '#ff8a8a', g: '#c81e3a',
      H: '#6a1e1e', h: '#4a1212', k: '#2e0a0a', P: '#ffe08a', p: '#c9902e', q: '#8a5a1a' },
  });
  // 5 서리의 검: ice crystal blade with crystal spikes on the guard
  out.sword5 = spr_sword({
    S: 41, pr: 2.5, gw: 1, bw: 2.5, tip: 4, fuller: true, gemPommel: true, gemGuard: true,
    guard: { at: 8.5, t: 1, half: 8, curve: -1, style: 'crystal',
      extra: (da, b, ab) => (ab >= 6 && ab <= 8 && da > 2 && da <= 2 + (8 - ab) * 2 + 1 ? 'C' : null) },
    blade: (s, b) => (b > 0 && spr_hash(Math.floor(s * 0.5) * 3 + b) > 0.8 ? 'B' : null),
    edge: (s, b, hw, len) => {
      const k = Math.abs(b) - Math.floor(hw);
      return k === 1 && Math.floor(s) % 4 === 1 && s < len - 3 ? 'A' : null;
    },
    pal: { A: '#ffffff', B: '#c8f6ff', C: '#78d6f2', F: '#e8fdff', D: '#3a86c0',
      U: '#e8fdff', V: '#9ee4f8', u: '#3a86c0', E: '#ffffff', J: '#ffffff', j: '#5ab8ff', G: '#ffffff', g: '#5ab8ff',
      H: '#d8f4ff', h: '#7ab8dc', k: '#3a6e9a', P: '#e8fdff', p: '#8ad4f0', q: '#3a86c0' },
  });
  // 6 번개의 검: golden blade split by a violet lightning fuller
  out.sword6 = spr_sword({
    S: 43, pr: 2.5, gw: 1.5, bw: 2.5, tip: 4, gemPommel: true, gemGuard: true,
    guard: { at: 9, t: 1, half: 8, curve: 2.5, endBall: true,
      extra: (da, b, ab) => (ab >= 7 && ab <= 9 && da < -1 && da >= -1 - (9 - ab) * 2 - 2 ? 'u' : null) },
    blade: (s, b, hw, len) => {
      const zig = [0, -1, -1, 0, 1, 1][Math.floor(s) % 6];
      if (s > 1 && s < len - 3 && b === zig) return 'L';
      if (s > 1 && s < len - 3 && Math.abs(b - zig) === 1) return b < zig ? 'A' : 'B';
      return null;
    },
    edge: (s, b, hw, len) => (Math.abs(b) - Math.floor(hw) === 1 && Math.floor(s) % 5 === 2 && s < len - 3 ? 'Y' : null),
    pal: { A: '#ffffff', B: '#fff59a', C: '#ffd23a', D: '#c08a00', L: '#a77bff', Y: '#fff59a',
      U: '#b48cff', V: '#7b4dff', u: '#3f1f9a', E: '#fff59a', J: '#ffffff', j: '#ffd23a', G: '#ffffff', g: '#ffd23a',
      H: '#4a3a7a', h: '#2e2252', k: '#1c1436', P: '#b48cff', p: '#7b4dff', q: '#3f1f9a' },
  });
  // 7 용살검: broad obsidian blade with a molten red edge and serrated spine, bone dragon-wing guard
  out.sword7 = spr_sword({
    S: 45, pr: 3, gw: 1.5, bw: 3, tip: 4, taper: 0.9, gemPommel: true, gemGuard: true,
    guard: { at: 9.5, t: 1, half: 9, curve: 3, endBall: true,
      extra: (da, b, ab) => (ab >= 6 && ab <= 10 && da < -1 && da >= -2 - (ab - 5) * 1.2 ? (ab >= 9 ? 'E' : 'V') : null) },
    blade: (s, b, hw) => {
      if (b <= -Math.floor(hw)) return 'A';
      if (b === -Math.floor(hw) + 1) return 'B';
      return null;
    },
    edge: (s, b, hw, len) => (b > 0 && Math.abs(b) - Math.floor(hw) === 1 && Math.floor(s) % 3 === 0 && s < len - 4 ? 'D' : null),
    pal: { A: '#ff7a4a', B: '#d8342a', C: '#5a1f2e', F: '#3a1020', D: '#3a1020',
      U: '#fff4dc', V: '#e0cfa8', u: '#9a8664', E: '#fff4dc', J: '#ffd84a', j: '#e0461f', G: '#ffd84a', g: '#e0461f',
      H: '#5a2a2a', h: '#3a1616', k: '#200a0a', P: '#e0cfa8', p: '#9a8664', q: '#5e5040' },
  });
  // 8 천공의 검: white-gold holy blade, sky fuller, feathered wing guard
  out.sword8 = spr_sword({
    S: 47, pr: 3, gw: 1.5, bw: 3, tip: 5, fuller: true, gemPommel: true, gemGuard: true,
    guard: { at: 10, t: 1, half: 7, curve: 1, endBall: false,
      extra: (da, b, ab) => {
        // feathered wings sweeping back toward the pommel
        if (ab < 5 || ab > 13) return null;
        const reach = -(ab - 4) * 1.4 - 1;
        if (da < 1 && da >= reach && (da - reach) < 6) return (Math.floor((ab + da / 2)) % 2 ? 'W' : 'w');
        return null;
      } },
    blade: (s, b) => (b === 0 && s > 1 ? 'F' : null),
    pal: { A: '#ffffff', B: '#fffbe0', C: '#ffe9a8', F: '#7fd4ff', D: '#d9a84a',
      ...SPR_GOLD, W: '#ffffff', w: '#c8dcf0', J: '#ffffff', j: '#4ab0ff', G: '#ffffff', g: '#4ab0ff',
      H: '#ffffff', h: '#c8dcf0', k: '#7f9ab8', P: '#ffe08a', p: '#e0a83a', q: '#9a6420' },
  });
  // 9 전설의 검: huge prismatic blade with a rainbow core, grand gold guard, great gem
  const rainbow = ['R', 'O', 'Y', 'N', 'K', 'M'];
  out.sword9 = spr_sword({
    S: 49, pr: 3.5, gw: 1.5, bw: 3.5, tip: 5, gemPommel: true, gemGuard: true,
    guard: { at: 10.5, t: 1.5, half: 10, curve: 3, endBall: true,
      extra: (da, b, ab) => {
        if (ab >= 7 && ab <= 11 && da < -2 && da >= -3 - (ab - 6) * 1.5) return ab % 2 ? 'U' : 'V';
        if (ab <= 2 && da > 3 && da <= 7 - ab * 2) return 'U'; // crest running up the blade
        return null;
      } },
    blade: (s, b, hw, len) => {
      if (Math.abs(b) <= 1 && s > 3 && s < len - 4) return rainbow[(Math.floor(s / 2) + (b + 1)) % 6];
      return null;
    },
    pal: { A: '#ffffff', B: '#e0fbff', C: '#9ad8ff', D: '#5b6dff',
      R: '#ff5a6a', O: '#ffa03a', Y: '#ffe84a', N: '#5aff8a', K: '#4ab8ff', M: '#b46aff',
      ...SPR_GOLD, J: '#ffffff', j: '#ff3a8a', G: '#ffffff', g: '#ff3a8a',
      H: '#6a2a8a', h: '#4a1a66', k: '#2a0e3e', P: '#ffe08a', p: '#e0a83a', q: '#9a6420' },
  });
  return out;
}

// ---------------------------------------------------------------- other weapons
// Same diagonal frame as the swords: butt bottom-left, head top-right.
// fn(s, b) gets s = steps along the shaft (pixel diagonals) and b = lane
// across it (b < 0 = lit, upper-left side), and returns a palette char.
function spr_diagEach(g, m, fn) {
  const ox = m, oy = g.h - 1 - m;
  spr_each(g, (x, y) => { const dx = x - ox, dy = y - oy; return fn((dx - dy) / 2, dx + dy); });
}
// Screen point of diagonal coords (s, b) in a grid with margin m.
function spr_diagXY(g, m, s, b) { return [m + s + b / 2, g.h - 1 - m + b / 2 - s]; }
// Shaft shading across lanes: lit / mid / dark by lane.
function spr_shaft(b, hw, c3) { return b <= -hw + 0.01 ? c3[0] : b >= hw - 0.01 && hw > 0 ? c3[2] : c3[1]; }

const SPR_WOOD = { W: '#c08a52', w: '#8a5a32', x: '#5e3a1e', X: '#3e2412' };

function spr_dagger() { // 낡은 단검: short chipped iron blade, cord-wrapped grip
  const g = spr_grid(26, 26), L = 18;
  spr_diagEach(g, 2, (s, b) => {
    const ab = Math.abs(b);
    if (s * s + b * b / 1 <= 1.6 && s < 1) return b < 0 ? 'P' : 'p';                  // pommel
    if (s > 0.5 && s < 5 && ab <= 1) return Math.floor(s * 2 + b) % 3 === 0 ? 'k' : b < 0 ? 'H' : 'h'; // cord wrap
    if (s >= 4.5 && s <= 5.5 && ab <= 3.5) return b < 0 ? 'U' : 'u';                      // bar guard
    if (s > 5.5 && s <= L) {
      const hw = Math.min(2, (L - s) * 0.6);
      if (ab > hw + 0.01) return null;
      if (b === -2 && (Math.floor(s) === 8 || Math.floor(s) === 11)) return null;     // nicks
      if (b > 0 && spr_hash(Math.floor(s) * 5 + b) > 0.75) return 'R';
      return b <= -Math.floor(hw) ? 'A' : b <= 0 ? 'B' : b >= Math.floor(hw) ? 'D' : 'C';
    }
    return null;
  });
  spr_outline(g, false);
  return spr_done(g, { A: '#d8d2c8', B: '#a8a094', C: '#7e766c', D: '#544b42', R: '#9a5a32',
    U: '#8a7a5a', u: '#5a4c36', H: '#a8946a', h: '#7a6646', k: '#4a3c28', P: '#77727e', p: '#4a4652' });
}

function spr_club() { // 나무 몽둥이: knotty wood swelling to a heavy head, two bent nails
  const g = spr_grid(30, 30), L = 22;
  spr_diagEach(g, 2, (s, b) => {
    const ab = Math.abs(b);
    if (s < -0.5) return null;
    const hw = s < 6 ? 1 : Math.min(3.2, 1 + (s - 6) * 0.22) - (s > L - 2 ? (s - (L - 2)) * 1.2 : 0);
    if (s > L || ab > hw + 0.01) return null;
    if (s < 5 && Math.floor(s * 2 + b) % 3 === 0) return 'k';                          // leather grip
    if (s < 5) return b < 0 ? 'H' : 'h';
    const knot = (s > 10.5 && s < 12 && b === 1) || (s > 16 && s < 17.5 && b === -2) || (s > 19 && s < 20.5 && b === 2);
    if (knot) return 'X';
    if (Math.floor(s * 0.7 + b * 1.3) % 5 === 0 && ab < hw - 0.5) return 'x';         // grain
    return b <= -Math.floor(hw) ? 'W' : b < 0 ? 'w' : b >= Math.floor(hw) ? 'x' : 'w';
  });
  // nails sticking out of the head
  for (const [s, b, d] of [[15, -4, -1], [18.5, 4, 1]]) {
    const [x, y] = spr_diagXY(g, 2, s, b);
    spr_set(g, x, y, 'N'); spr_set(g, x + d, y + (d < 0 ? 0 : 0), 'n');
  }
  spr_outline(g, false);
  return spr_done(g, { ...SPR_WOOD, N: '#c8c4cc', n: '#77727e', H: '#8a5a32', h: '#5e3a1e', k: '#3e2412' });
}

function spr_axe() { // 사냥꾼의 도끼: bearded steel head, ash haft, green hunter's ribbon
  const g = spr_grid(35, 35), L = 25, sc = L - 4;
  spr_diagEach(g, 3, (s, b) => {
    const ab = Math.abs(b);
    // head: fan-shaped blade on the lit side
    if (b <= -1 && b >= -10) {
      const k = -b, half = 1.6 + (k - 1) * 0.42 + (k >= 9 ? 0.4 : 0);
      const lo = sc - half - (k > 5 ? (k - 5) * 0.35 : 0), hi = sc + half * 0.75;
      if (s >= lo && s <= hi) {
        if (k >= 9) return 'A';
        if (k >= 7) return s > sc ? 'B' : 'C';
        if (k <= 2) return 'D';
        return s > sc + 1 ? 'B' : 'C';
      }
    }
    if (b >= 1 && b <= 3 && Math.abs(s - sc) <= 1.6 - b * 0.3) return 'D';              // poll
    if (s < 0 || s > L - 1.5 || ab > 1) return null;
    if (s > sc + 2.5 && s < sc + 4) return 'G';                                         // ribbon ...
    if (s < 6) return Math.floor(s * 2 + b) % 3 === 0 ? 'k' : b < 0 ? 'H' : 'h';       // grip wrap
    return spr_shaft(b, 1, ['W', 'w', 'x']);
  });
  // ... and its loose tails
  for (let i = 0; i < 4; i++) {
    const [x, y] = spr_diagXY(g, 3, sc + 3 - i * 0.5, 2 + i);
    spr_set(g, x, y, i % 2 ? 'g' : 'G');
  }
  spr_outline(g, false);
  return spr_done(g, { A: '#ffffff', B: '#cfd8e2', C: '#9aa6b4', D: '#5f6674', ...SPR_WOOD,
    G: '#6ad85a', g: '#2e8a3a', H: '#8a5a32', h: '#5e3a1e', k: '#3e2412' });
}

function spr_spear() { // 기사의 창: leaf blade with ridge, gold collar, blue tassel, steel butt cap
  const g = spr_grid(40, 40), L = 31, hb = L - 12;
  spr_diagEach(g, 3, (s, b) => {
    const ab = Math.abs(b);
    if (s > hb + 0.5 && s <= L) {                                                       // leaf blade
      const t = (s - hb) / (L - hb), hw = Math.min(3, 3.8 * Math.sin(Math.min(1, t * 1.2) * Math.PI) + 0.5);
      if (ab <= hw + 0.01) return b === 0 ? 'F' : b < 0 ? (b <= -Math.floor(hw) ? 'A' : 'B') : (b >= Math.floor(hw) ? 'D' : 'C');
      return null;
    }
    if (s > hb - 1 && s <= hb + 0.5 && ab <= 2) return b < 0 ? 'U' : b === 0 ? 'V' : 'u'; // gold collar
    if (s >= 0 && s < 1.5 && ab <= 1.5) return b < 0 ? 'A' : 'D';                         // butt cap
    if (s >= 1.5 && s <= hb - 1 && ab <= 1) {
      if (Math.abs(s - 9) < 0.6 || Math.abs(s - 12) < 0.6) return 'V';                     // grip rings
      return spr_shaft(b, 1, ['W', 'w', 'x']);
    }
    return null;
  });
  // tassel hanging below the collar
  for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) {
    const [x, y] = spr_diagXY(g, 3, hb - 1.5 - j * 0.6, 2 + i);
    spr_set(g, x, y, i > 3 ? 'T' : j === 1 ? 'T' : 't');
  }
  spr_outline(g, false);
  return spr_done(g, { A: '#ffffff', B: '#e2ecf6', C: '#a8bacc', D: '#6a7c94', F: '#ffffff', ...SPR_GOLD,
    W: '#6a4a34', w: '#4a3020', x: '#2e1c12', T: '#4fa3ff', t: '#2a5ec8' });
}

function spr_hammer() { // 황금 망치: massive gold head with a ruby, banded haft, coin studs
  const g = spr_grid(43, 43), L = 33, sc = L - 4.5;
  spr_diagEach(g, 3, (s, b) => {
    const ab = Math.abs(b), ds = Math.abs(s - sc);
    if (ab <= 8.5 && ds <= 4.5 - (ab > 7 ? 0.5 : 0)) {                                 // head block
      if (ab <= 1 && ds <= 1) return ab === 0 && ds < 0.6 ? 'J' : 'j';                  // ruby
      if (ab >= 7.5) return b < 0 ? 'E' : 'u';                                         // striking faces
      if (ds >= 3.6) return s > sc ? 'U' : 'u';                                        // top / bottom rims
      if (Math.abs(ab - 4.5) < 0.6) return 'u';                                        // engraved bands
      if (b < -1 && ds < 2.5 && spr_hash(Math.floor(s) * 3 + b) > 0.7) return 'E';     // shine
      return b < 0 ? 'U' : 'V';
    }
    if (s > sc + 4 && s < sc + 6.2 && ab <= 1.6 - (s - sc - 4) * 0.6) return 'U';      // top spike
    if (s < 0 || s > sc - 4 || ab > 1) return null;
    if (s < 1.8 && ab <= 1) return b < 0 ? 'U' : 'u';                                    // gold butt
    if (Math.abs(s - 7) < 0.6 || Math.abs(s - 14) < 0.6 || Math.abs(s - 21) < 0.6) return 'V';
    if (s < 7) return Math.floor(s * 2 + b) % 3 === 0 ? 'k' : b < 0 ? 'H' : 'h';
    return spr_shaft(b, 1, ['W', 'w', 'x']);
  });
  spr_outline(g, false);
  return spr_done(g, { ...SPR_GOLD, J: '#ffb0b0', j: '#d81e3a', W: '#7a3a2a', w: '#5a2418', x: '#3a140e',
    H: '#a03a3a', h: '#6a1e1e', k: '#3a0e0e' });
}

function spr_staff() { // 행운의 지팡이: ivory staff, gold bands, winged crescent holding a jade orb, coin charms
  const g = spr_grid(49, 49), m = 3, L = 32;
  spr_diagEach(g, m, (s, b) => {
    const ab = Math.abs(b);
    if (s < 0 || s > L || ab > 1) return null;
    if (s < 1.5) return b < 0 ? 'U' : 'u';
    if ([6, 12, 18, 24].some((k) => Math.abs(s - k) < 0.6)) return b < 0 ? 'U' : 'V';
    if (Math.abs(s - 15) < 0.6 && b === 0) return 'j';
    if (s > L - 3) return b < 0 ? 'U' : 'V';
    return spr_shaft(b, 1, ['I', 'i', 'Q']);
  });
  const [cx, cy] = spr_diagXY(g, m, L + 6, 0);
  // gold crescent cradle (ring open at the top-right), then wings, then orb
  spr_each(g, (x, y) => {
    const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
    const ang = Math.atan2(y + 0.5 - cy, x + 0.5 - cx); // open toward -45deg (up-right)
    const open = Math.abs(ang + Math.PI / 4) < 0.75;
    if (d >= 7.2 && d <= 9.2 && !open) return d < 8 ? 'V' : (x + y < cx + cy ? 'U' : 'u');
    return null;
  });
  for (const side of [-1, 1]) { // little gold wings off the cradle, perpendicular to the staff
    for (let k = 0; k < 6; k++) for (let j = 0; j <= 5 - k; j++) {
      const [x, y] = spr_diagXY(g, m, L + 2.5 - j * 0.5 - k * 0.3, side * (9 + k * 1.2));
      spr_set(g, x, y, j === 0 ? 'E' : (k + j) % 2 ? 'U' : 'V');
    }
  }
  spr_ball(g, cx, cy, 6, 6, ['O', 'K', 'N', 'M']);
  spr_set(g, cx - 3, cy - 3, 'E'); spr_set(g, cx - 2, cy - 3, 'E'); spr_set(g, cx - 3, cy - 2, 'E');
  // coin charms on chains under the cradle
  for (const [s, b] of [[L - 1, 4], [L - 3, 6]]) {
    const [x, y] = spr_diagXY(g, m, s, b);
    spr_line(g, x, y, x, y + 3, 'u');
    spr_ball(g, x + 0.5, y + 5.5, 2.2, 2.2, ['E', 'U', 'V', 'u']);
  }
  spr_outline(g, false);
  return spr_done(g, { ...SPR_GOLD, I: '#fff8e8', i: '#e0d2b4', Q: '#a8946e', j: '#3ac86a',
    O: '#f0fff4', K: '#8affb8', N: '#2ec878', M: '#127a4a' });
}

// Thick line of radius r (pixel centres) - for bows, chains, horns.
function spr_thick(g, x0, y0, x1, y1, r, c) {
  spr_each(g, (x, y) => {
    const px = x + 0.5, py = y + 0.5, vx = x1 - x0, vy = y1 - y0, l2 = vx * vx + vy * vy || 1;
    const t = Math.max(0, Math.min(1, ((px - x0) * vx + (py - y0) * vy) / l2));
    return Math.hypot(px - x0 - vx * t, py - y0 - vy * t) <= r ? (typeof c === 'function' ? c(x, y, t) : c) : null;
  });
}
// Isometric cube (a die) centred at (cx, cy), half-width r: T top, L left, R right faces.
function spr_cube(g, cx, cy, r, T, L, R) {
  spr_poly(g, [[cx, cy - r], [cx + r, cy - r / 2], [cx, cy], [cx - r, cy - r / 2]], T);
  spr_poly(g, [[cx - r, cy - r / 2], [cx, cy], [cx, cy + r], [cx - r, cy + r / 2]], L);
  spr_poly(g, [[cx, cy], [cx + r, cy - r / 2], [cx + r, cy + r / 2], [cx, cy + r]], R);
}
// Four-point star sparkle (centre c, arms a, tips t) of arm length n.
function spr_star(g, x, y, n, c, a, t) {
  spr_set(g, x, y, c);
  for (let k = 1; k <= n; k++) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) spr_set(g, x + dx * k, y + dy * k, k === n ? t || a : a);
}

function spr_pickaxe() { // 구리 곡괭이: copper pick head with an ore chip, iron collar, plain haft
  const g = spr_grid(30, 30), m = 2, L = 19, sc = 17;
  spr_diagEach(g, m, (s, b) => {
    const ab = Math.abs(b), u = ab / 12;
    if (ab <= 12) { // head: curved pick, both ends bending back toward the haft
      const mid = sc - u * u * 3.2, half = 1.6 - u * 1.25;
      if (Math.abs(s - mid) <= half) {
        if (ab <= 1.5 && Math.abs(s - sc) < 0.8) return b <= 0 ? 'G' : 'g';             // ore chip
        if (s > mid + half - 0.8) return b < 0 ? 'A' : 'B';
        if (s < mid - half + 0.8) return 'D';
        return b < 0 ? 'B' : 'C';
      }
    }
    if (s > sc - 2.6 && s < sc + 2.2 && ab <= 2) return b < 0 ? 'I' : 'i';            // iron collar
    if (s < 0 || s > L || ab > 1) return null;
    if (s < 5) return Math.floor(s * 2 + b) % 3 === 0 ? 'k' : b < 0 ? 'H' : 'h';
    return spr_shaft(b, 1, ['W', 'w', 'x']);
  });
  spr_outline(g, false);
  return spr_done(g, { A: '#ffd2a2', B: '#e8955a', C: '#b8642e', D: '#7a3a1a', G: '#c8fbff', g: '#4ac8e8',
    I: '#9a96a2', i: '#5a5662', ...SPR_WOOD, H: '#8a5a32', h: '#5e3a1e', k: '#3e2412' });
}

function spr_windknife() { // 바람 단도: slim curved mint blade, feather guard, scarf tails and wind streaks
  const g = spr_grid(34, 34), m = 3, L = 24, gu = 6;
  spr_diagEach(g, m, (s, b) => {
    const ab = Math.abs(b);
    if (s * s * 4 + b * b <= 5 && s < 1) return b < 0 ? 'U' : 'u';                       // pommel ring
    if (s > 0.5 && s < gu - 0.6 && ab <= 1) return Math.floor(s * 2 - b) % 3 === 0 ? 'K' : b < 0 ? 'G' : 'g';
    if (ab <= 5 && Math.abs(s - gu + (ab / 5) * (ab / 5) * 1.6) <= 0.6) return ab >= 4 ? 'E' : b < 0 ? 'U' : 'u'; // swept guard
    if (s > gu && s <= L) {
      const t = (s - gu) / (L - gu), bc = -8 * t * t, hw = Math.max(0.5, 2.6 * Math.min(1, (1 - t) * 2));
      const d = b - bc;
      if (Math.abs(d) <= hw + 0.01) {
        if (d <= -hw + 0.99) return 'A';
        if (d < 0) return 'B';
        if (d >= hw - 0.99) return 'D';
        return 'C';
      }
    }
    return null;
  });
  // scarf tails streaming off the pommel, and wind streaks along the dark side
  const [px, py] = spr_diagXY(g, m, 0, 0);
  for (let i = 0; i < 12; i++) { // two scarf tails fluttering off the pommel, trailing along the floor of the frame
    const x = px + 2 + i, w1 = Math.round(Math.sin(i * 0.8) * 1.2), w2 = Math.round(Math.sin(i * 0.8 + 2.2));
    spr_set(g, x, py - 1 + w1, 'G'); spr_set(g, x, py + w1, i % 4 === 3 ? 'K' : 'g');
    if (i > 1 && i < 9) { spr_set(g, x - 1, py + 2 + w2, 'G'); spr_set(g, x - 1, py + 3 + w2, 'g'); }
  }
  spr_outline(g, false);
  // wind streaks float free along the dark side (drawn after the outline)
  for (const [s0, b0, n] of [[9, 6, 6], [13, 8, 7], [18, 4, 5], [6, 9, 4]]) for (let k = 0; k < n; k++) {
    const [x, y] = spr_diagXY(g, m, s0 + k * 0.9, b0 - k * k * 0.06);
    if (spr_get(g, Math.round(x), Math.round(y)) === '.') spr_set(g, x, y, k === 0 || k === n - 1 ? 's' : 'S');
  }
  return spr_done(g, { A: '#f4fffb', B: '#bdf2e2', C: '#74cfb6', D: '#2e8f80', U: '#e6fff4', u: '#78b8a8',
    E: '#ffffff', G: '#7ae86a', g: '#2e9a4a', K: '#1e5a32', S: '#e6fff6', s: '#7fd8c4' });
}

function spr_rapier() { // 바늘 레이피어: needle blade, silver cup hilt with swept bows, ruby, red tassel
  const g = spr_grid(40, 40), m = 3, L = 33, gu = 8;
  spr_diagEach(g, m, (s, b) => {
    const ab = Math.abs(b);
    if (s * s * 4 + b * b <= 9 && s < 1.2) return ab <= 1 && Math.abs(s) < 0.6 ? 'J' : b < 0 ? 'A' : 'C'; // pommel + ruby
    if (ab <= 8) { // cup guard: a flat disc across the blade, gold rim
      const half = 1.4 * Math.sqrt(Math.max(0, 1 - (b / 8.5) * (b / 8.5)));
      if (Math.abs(s - gu) <= half + 0.01) return ab >= 7 ? 'U' : Math.abs(s - gu) > half - 0.6 ? 'u' : b < 0 ? 'B' : 'C';
    }
    if (s > 0.8 && s < gu - 1 && ab <= 1) return Math.floor(s * 2 + b) % 2 ? 'H' : 'h';  // wire grip
    if (s > gu && s <= L) {
      const hw = s > L - 6 ? 0 : 1;
      if (ab <= hw + 0.01) return b < 0 ? 'A' : b === 0 ? 'B' : 'D';
    }
    return null;
  });
  // swept knuckle bow and a counter-ring, pommel to guard rim
  const P = (s, b) => spr_diagXY(g, m, s, b);
  const bow = (pts, c) => { for (let i = 1; i < pts.length; i++) { const [a0, a1] = P(...pts[i - 1]), [b0, b1] = P(...pts[i]); spr_line(g, a0, a1, b0, b1, c); } };
  bow([[0.5, 3], [2, 7], [4.5, 9.5], [6.8, 8.5]], 'U');
  bow([[1, 2.5], [2.6, 6.2], [4.6, 8.2], [6.6, 7.2]], 'u');
  bow([[gu - 0.5, -7], [gu - 2.5, -9], [gu - 4.5, -7.5], [gu - 4, -3]], 'B');
  // red tassel off the knuckle bow
  const [tx, ty] = P(2.5, 8);
  for (let j = 0; j < 6; j++) { spr_set(g, tx, ty + j, j > 3 ? 'R' : 'r'); spr_set(g, tx + 1, ty + j + 1, 'R'); }
  spr_outline(g, false);
  // glint at the needle point (the critical spot)
  const [sx, sy] = P(L + 1.5, 0);
  spr_star(g, sx, sy, 2, 'W', 'w');
  return spr_done(g, { A: '#ffffff', B: '#dfe8f4', C: '#9cacc4', D: '#5f6e88', ...SPR_GOLD, W: '#ffffff', w: '#ffb0c0',
    J: '#ff4a5a', H: '#c8ccd8', h: '#7a8094', R: '#e0283a', r: '#ff6a6a' });
}

function spr_diceblade() { // 주사위 칼날: ivory blade of stacked dice faces, a big die guard, red die pommel
  const g = spr_grid(43, 43), m = 3, L = 36, gu = 9, seg = 6;
  const P1 = [3, -1], faces = [ // pips (s in segment, lane) for 6, 5, 4 - the lucky high rolls
    [[1, -3], [3, -3], [5, -3], [1, 1], [3, 1], [5, 1]], [[1, -3], [1, 1], P1, [5, -3], [5, 1]], [[1, -3], [1, 1], [5, -3], [5, 1]]];
  spr_diagEach(g, m, (s, b) => {
    const ab = Math.abs(b);
    if (s > 0.5 && s < gu - 1 && ab <= 1.5) return Math.floor(s * 2 + b) % 3 === 0 ? 'k' : b < 0 ? 'H' : 'h';
    if (s > gu && s <= L) {
      const hw = Math.min(4, (L - s) * 0.9);
      if (ab > hw + 0.01) return null;
      const k = s - gu - 1, n = Math.floor(k / seg), ds = k - n * seg;
      if (k >= 0 && ds < 0.6 && n > 0) return 'M';                                       // seam between dice
      const f = faces[n];
      if (k >= 0 && f && f.some(([ps, pb]) => Math.abs(ds - ps) <= 0.5 && (b === pb || b === pb + 1))) return 'K';
      return b <= -Math.floor(hw) ? 'A' : b < 0 ? 'B' : b >= Math.floor(hw) - 1 ? 'D' : 'C';
    }
    return null;
  });
  const [gx, gy] = spr_diagXY(g, m, gu, 0), [px, py] = spr_diagXY(g, m, 0, 0);
  spr_cube(g, gx + 0.5, gy + 0.5, 6.5, 'A', 'B', 'C');
  spr_cube(g, px + 0.5, py + 0.5, 3.5, 'J', 'j', 'q');
  // pips: one red on top, two on the left face, three on the right face
  spr_set(g, gx, gy - 3, 'R'); spr_set(g, gx - 4, gy, 'K'); spr_set(g, gx - 2, gy + 3, 'K');
  spr_set(g, gx + 2, gy, 'K'); spr_set(g, gx + 3, gy + 2, 'K'); spr_set(g, gx + 4, gy + 4, 'K');
  spr_set(g, px, py - 2, 'E'); spr_set(g, px - 2, py + 1, 'E'); spr_set(g, px + 2, py + 1, 'E');
  // purple-gold trim along the cube edges
  spr_line(g, gx - 6, gy - 3, gx, gy, 'V'); spr_line(g, gx, gy, gx + 6, gy - 3, 'V'); spr_line(g, gx, gy, gx, gy + 6, 'M');
  spr_outline(g, false);
  return spr_done(g, { A: '#ffffff', B: '#f2ece0', C: '#d4cab6', D: '#9a8c74', K: '#2a1e3a', R: '#e02a4a',
    J: '#ff6a7a', j: '#d81e3a', q: '#8a0e22', E: '#ffffff', V: '#ffe08a', M: '#b46aff',
    H: '#9a5ae0', h: '#5e2a9a', k: '#2e1250' });
}

function spr_greatsword() { // 파쇄의 대검: huge gunmetal slab, glowing gold fault lines, serrated spine, block guard
  return spr_sword({
    S: 49, pr: 3, gw: 1.5, bw: 4.5, tip: 4, taper: 1.1, gemPommel: true, gemGuard: true,
    guard: { at: 10, t: 1.5, half: 9, curve: 0, endBall: false,
      extra: (da, b, ab) => (ab >= 7 && ab <= 10 && da >= -4 && da <= 4 ? (ab >= 9.5 ? 'u' : da > 1 ? 'U' : 'V') : null) },
    blade: (s, b, hw, len) => {
      const zig = Math.round(Math.sin(s * 0.9) * 1.5) - 1;                         // glowing fault line
      if (s > 2 && s < len - 5 && b === zig) return 'Y';
      if (s > 2 && s < len - 5 && Math.abs(b - zig) === 1 && spr_hash(Math.floor(s * 2) + b) > 0.55) return 'y';
      if (Math.abs(s - 7.5) < 0.6 && Math.abs(b) <= 2 || Math.abs(s - 15.5) < 0.6 && Math.abs(b + 1) <= 1) return 'Y';
      if (b <= -Math.floor(hw)) return 'A';
      if (b <= -Math.floor(hw) + 1) return 'B';
      return null;
    },
    edge: (s, b, hw, len) => (b > 0 && Math.abs(b) - Math.floor(hw) <= 2 && Math.floor(s) % 3 === 0 && s < len - 3 && s > 1 ? 'D' : null),
    pal: { A: '#e8ecf2', B: '#a8b0bc', C: '#6a7180', F: '#4a505c', D: '#3e434e', Y: '#ffe84a', y: '#d09a1a',
      U: '#ffe88a', V: '#d8a830', u: '#8a5a14', E: '#fff1b8', J: '#fff6c0', j: '#ffb020', G: '#fff6c0', g: '#ffb020',
      H: '#4a3a2a', h: '#2e2218', k: '#1a120c', P: '#ffe88a', p: '#d8a830', q: '#8a5a14' },
  });
}

function spr_scythe() { // 수정 낫: dark haft with gold bands, faceted crystal crescent, loose crystal shards
  const g = spr_grid(49, 49), m = 3, L = 33, sc = 30, B = 26;
  spr_diagEach(g, m, (s, b) => {
    const ab = Math.abs(b);
    if (b <= 1 && b >= -B) { // crystal crescent sweeping out on the lit side, curling back toward the haft
      const u = -b / B, mid = sc - 1.5 - u * u * 15, half = 4.6 * (1 - Math.pow(u, 1.5)) + 0.4;
      if (Math.abs(s - mid) <= half && !(b > -2 && s < sc - 2)) {
        if (s < mid - half + 0.9) return 'A';                                            // keen inner edge
        if (s > mid + half - 0.9) return 'D';
        return ['B', 'C', 'E'][Math.floor((s - b * 0.6) / 2.2 + 30) % 3];               // facets
      }
    }
    if (Math.abs(s - sc) <= 1.6 && ab <= 2.5) return b < 0 ? 'U' : 'u';                  // gold socket
    if (s > sc && s < sc + 3.5 && ab <= 1.5 - (s - sc) * 0.4) return 'U';                // top spike
    if (s < 0 || s > sc || ab > 1) return null;
    if (s < 2) return b < 0 ? 'C' : 'D';                                                   // crystal butt
    if ([8, 16, 23].some((k) => Math.abs(s - k) < 0.6)) return b < 0 ? 'U' : 'V';
    if (s < 7) return Math.floor(s * 2 + b) % 3 === 0 ? 'k' : b < 0 ? 'H' : 'h';
    return spr_shaft(b, 1, ['W', 'w', 'x']);
  });
  spr_outline(g, false);
  // loose shards drifting around the blade (each a tiny outlined crystal)
  for (const [s, b, n] of [[10, -14, 2], [6, -26, 1], [26, 7, 2], [19, 5, 1]]) {
    const [x, y] = spr_diagXY(g, m, s, b).map(Math.round);
    for (let j = -n - 1; j <= n + 1; j++) for (let i = -2; i <= 2; i++) if (Math.abs(i) * 2 + Math.abs(j) <= n + 2 && spr_get(g, x + i, y + j) === '.') spr_set(g, x + i, y + j, 'o');
    for (let j = -n; j <= n; j++) for (let i = -1; i <= 1; i++) if (Math.abs(i) * 2 + Math.abs(j) <= n + 1) spr_set(g, x + i, y + j, i < 0 || j < 0 ? 'A' : 'C');
  }
  return spr_done(g, { A: '#ffffff', B: '#c8f4ff', C: '#8ad8f8', E: '#d8b8ff', D: '#5a7ad0', ...SPR_GOLD,
    W: '#4a3a5a', w: '#30243e', x: '#1c1426', H: '#6a4a8a', h: '#45305e', k: '#241834' });
}

// Gold coin (outlined disc with a rim and a shine) at pixel centre (x, y).
function spr_coin(g, x, y, r) {
  spr_each(g, (i, j) => {
    const d = Math.hypot(i + 0.5 - x, j + 0.5 - y);
    if (d > r + 1) return null;
    if (d > r) return spr_get(g, i, j) === '.' ? 'o' : null;
    return d > r - 0.9 ? 'u' : i + j < x + y - 1 ? 'E' : 'U';
  });
}

function spr_midas() { // 미다스의 검: solid gold blade with a ruby fuller, sunburst crown guard, hanging coins
  const out = spr_sword({
    S: 51, pr: 3.5, gw: 1.5, bw: 3.5, tip: 5, fuller: true, gemPommel: true, gemGuard: true,
    guard: { at: 10.5, t: 1.5, half: 9, curve: 2, endBall: true,
      extra: (da, b, ab) => {
        if (da > 2 && ab <= 9 && ab % 3 === 0 && da <= 2 + (10 - ab) * 0.55) return ab === 0 ? null : 'E'; // crown spikes
        if (ab >= 6 && ab <= 11 && da < -1 && da >= -2 - (ab - 5) * 1.3) return ab % 2 ? 'U' : 'V';           // swept wings
        return null;
      } },
    blade: (s, b, hw, len) => {
      if (b === 0 && s > 2 && s < len - 6) return Math.floor(s) % 4 === 1 ? 'J' : 'F';                      // ruby-studded fuller
      if (Math.abs(b) === 2 && Math.floor(s) % 6 === 3 && s < len - 5) return 'E';                          // engraved glints
      return null;
    },
    pal: { A: '#fffbe0', B: '#ffe58a', C: '#ffc02e', F: '#c8741a', D: '#b86a10',
      U: '#ffe88a', V: '#f0a020', u: '#9a5410', E: '#fffbe0', J: '#ff5a5a', j: '#c81e3a', G: '#ff8a8a', g: '#c81e3a',
      H: '#c81e3a', h: '#8a0e22', k: '#4a0614', P: '#ffe88a', p: '#f0a020', q: '#9a5410' },
  });
  // coins dangling from the guard on short chains (grid is re-opened from the frozen rows)
  const g = { w: out.w, h: out.h, px: out.rows.map((r) => r.split('')) };
  for (const [x, y, r, ch] of [[21, 41, 3.6, 4], [28.5, 45, 3.2, 6]]) {
    spr_line(g, x - 0.5, y - r - ch, x - 0.5, y - r - 1, 'V');
    spr_coin(g, x, y, r);
  }
  return spr_done(g, out.pal);
}

function spr_shadowfang() { // 그림자 송곳니: curved bone fang rising out of shadow, crimson edge, horned jaw guard, smoke
  const g = spr_grid(51, 51), m = 3, L = 40, gu = 10;
  spr_diagEach(g, m, (s, b) => {
    const ab = Math.abs(b);
    if (s * s * 4 + b * b <= 12 && s < 1.5) return ab <= 1 && Math.abs(s) < 0.6 ? 'J' : b < 0 ? 'b' : 'c'; // pommel
    if (s > 1 && s < gu - 1 && ab <= 1.5) return Math.floor(s * 2 - b) % 3 === 0 ? 'r' : b < 0 ? 'c' : 'd';
    // horned jaw guard sweeping back toward the pommel, bone tips
    const back = (ab / 11) * (ab / 11) * 7;
    if (ab <= 11 && s <= gu + 0.8 - back && s >= gu - 2.4 - back + ab * 0.12) return ab >= 9 ? 'W' : ab >= 7 ? 'X' : b < 0 ? 'a' : 'c';
    if (s > gu && s <= L) {
      const t = (s - gu) / (L - gu), bc = 15 * t * t - 1, hw = 6 * Math.pow(1 - t, 0.8) + 0.3, d = b - bc;
      if (Math.abs(d) > hw + 0.01) return null;
      if (d >= hw - 1.1 && t < 0.94) return t > 0.3 ? 'R' : 'r';                                          // crimson inner edge
      const bone = t + (spr_hash(Math.floor(s * 2) * 7 + b) - 0.5) * 0.22 > 0.42;                          // shadow -> bone, dithered
      if (bone) return d <= -hw + 1.1 ? 'W' : d < hw * 0.2 ? 'X' : 'Y';
      return d <= -hw + 1.1 ? 'a' : d < 0 ? 'b' : 'c';
    }
    return null;
  });
  const [ex, ey] = spr_diagXY(g, m, gu - 0.5, -0.5).map(Math.round);
  spr_rect(g, ex - 1, ey, 2, 1, 'J'); spr_set(g, ex, ey - 1, 'e'); spr_set(g, ex + 1, ey, 'j');
  spr_outline(g, false);
  // shadow wisps curling up off the guard (no outline: vapour)
  for (const [s0, b0, dir, n] of [[gu - 4, -12, -1, 9], [gu - 1, 12, 1, 8], [gu + 4, -9, -1, 7], [gu - 6, 8, 1, 6]]) for (let k = 0; k < n; k++) {
    const [x, y] = spr_diagXY(g, m, s0 + k * 0.9, b0 + dir * Math.sin(k * 0.8) * 2.5);
    const xx = Math.round(x), yy = Math.round(y);
    if (spr_get(g, xx, yy) === '.') spr_set(g, xx, yy, k < n / 2 ? 'S' : 's');
    if (k < n - 3 && spr_get(g, xx + 1, yy) === '.') spr_set(g, xx + 1, yy, 's');
  }
  return spr_done(g, { a: '#6a4a8e', b: '#3e2a5a', c: '#24183a', d: '#140c22', W: '#ffffff', X: '#f2e8d4', Y: '#c0ae8c',
    R: '#ff3a4a', r: '#a01a3a', J: '#ff4a5a', j: '#a01a2a', e: '#ffd0d0', S: '#7a52a8', s: '#3e2a5e' });
}

// ---------------------------------------------------------------- mythic weapons (57x57)
// Grid re-opened from a finished sprite, for details painted after spr_sword.
function spr_reopen(s) { return { w: s.w, h: s.h, px: s.rows.map((r) => r.split('')) }; }
// Light trail pixels (no outline) along the diagonal from (s0, b) back to s1.
function spr_trail(g, m, s0, s1, b, cs) {
  for (let s = s0; s >= s1; s -= 0.5) {
    const [x, y] = spr_diagXY(g, m, s, b).map(Math.round), k = (s0 - s) / (s0 - s1);
    if (spr_get(g, x, y) === '.' && spr_hash(s * 13 + b) > k * 0.8) spr_set(g, x, y, cs[Math.min(cs.length - 1, Math.floor(k * cs.length))]);
  }
}

function spr_starfall() { // 별똥별 대검: night-sky greatsword full of stars, a blazing star at the tip, comet trails, star guard
  const S = 57, m = 3;
  const out = spr_sword({
    S, pr: 4, gw: 2, bw: 5, tip: 5, len: 0.9, taper: 1.1, gemPommel: true, gemGuard: true,
    guard: { at: 11, t: 1.5, half: 7, curve: 1, endBall: true,
      extra: (da, b, ab) => {
        if (ab <= 1.5 && da > 2 && da <= 9 - ab * 3) return ab < 1 ? 'E' : 'U';                                // star point up the blade
        if (ab <= 1.5 && da < -2 && da >= -7 + ab * 2) return 'V';                                             // and down the grip
        if (ab >= 7 && ab <= 13 && Math.abs(da) <= (13 - ab) * 0.5 + 0.5) return ab >= 12 ? 'E' : 'U';       // side points
        return null;
      } },
    blade: (s, b, hw, len) => {
      const fh = Math.floor(hw);
      if (b <= -fh) return 'A';                                                       // white-gold edges
      if (b >= fh) return 'D';
      const r = spr_hash(Math.floor(s * 2) * 17 + b * 5);
      if (r > 0.93) return 'W';                                                       // stars
      if (r > 0.88) return 'Y';
      const neb = Math.sin(s * 0.35) * 1.6 + 0.5;                                     // magenta nebula ribbon
      if (Math.abs(b - neb) < 1.1 && s > 2) return r > 0.5 ? 'M' : 'N';
      if (Math.abs(b - neb) < 2.1 && s > 2 && r > 0.45) return 'N';
      return b < -fh + 2 ? 'B' : 'C';
    },
    pal: { A: '#fff6d0', B: '#3a3aa0', C: '#1c1a5a', D: '#d8a8ff', W: '#ffffff', Y: '#fff08a', M: '#ff6ad8', N: '#8a3ac8',
      F: '#1c1a5a', ...SPR_GOLD, J: '#ffffff', j: '#ff3cc8', G: '#ffffff', g: '#ff3cc8',
      H: '#2a2a7a', h: '#1a1a4e', k: '#0e0e2e', P: '#ffe08a', p: '#e0a83a', q: '#9a6420', S: '#ffffff', s: '#ffb8f0', t: '#8ad8ff' },
  });
  const g = spr_reopen(out), L = Math.round((S - 1 - 2 * m) * 0.9);
  // comet trails streaming back from the tip along both edges, then the blazing star itself
  spr_trail(g, m, L - 1, L - 16, -8, ['S', 's', 't']);
  spr_trail(g, m, L - 3, L - 20, 8, ['S', 's', 't']);
  spr_trail(g, m, L - 6, L - 14, -11, ['s', 't']);
  const [tx, ty] = spr_diagXY(g, m, L + 0.5, 0).map(Math.round);
  for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) if (Math.abs(i) + Math.abs(j) <= 2) spr_set(g, tx + i, ty + j, Math.abs(i) + Math.abs(j) <= 1 ? 'S' : 'Y');
  spr_star(g, tx, ty, 5, 'S', 'Y', 's');
  return spr_done(g, out.pal);
}

function spr_voidscythe() { // 공허의 낫: void-black crescent with a burning magenta edge, a black-hole eye, rune haft, drifting shards
  const g = spr_grid(57, 57), m = 3, sc = 37, B = 32;
  spr_diagEach(g, m, (s, b) => {
    const ab = Math.abs(b);
    if (b <= 1 && b >= -B) {
      const u = -b / B, mid = sc - 3 - u * u * 20, half = 7.4 * (1 - Math.pow(u, 1.3)) + 0.4;
      if (Math.abs(s - mid) <= half && !(b > -3 && s < sc - 3)) {
        const e = s - (mid - half);
        if (e < 0.9) return 'W';                                                         // white-hot cutting edge
        if (e < 1.9) return 'M';
        if (e < 2.9 && spr_hash(Math.floor(s * 2) + b * 3) > 0.4) return 'm';
        if (s > mid + half - 0.9) return 'v';
        return spr_hash(Math.floor(s * 2) * 7 + b * 11) > 0.94 ? 'm' : (Math.floor((s + b * 0.4) / 2.5) % 2 ? 'K' : 'k');
      }
    }
    if (s > sc + 2 && s < sc + 6 && ab <= 1.5 - (s - sc - 2) * 0.35) return 'M';          // top spike
    if (s < 0 || s > sc || ab > 1.5) return null;
    if (s < 2.5) return b < 0 ? 'M' : 'v';
    if (Math.floor(s) % 5 === 2 && b === 0) return 'm';                                    // glowing runes
    if ([9, 18, 27].some((k) => Math.abs(s - k) < 0.6)) return b < 0 ? 'U' : 'u';
    return b <= -1 ? 'H' : b >= 1 ? 'x' : 'h';
  });
  // black-hole eye at the socket: dark core, magenta accretion ring
  const [cx, cy] = spr_diagXY(g, m, sc - 0.5, 0);
  spr_each(g, (x, y) => {
    const dx = x + 0.5 - cx, dy = (y + 0.5 - cy) * 1.25, d = Math.hypot(dx, dy);
    if (d <= 2.2) return 'X';
    if (d <= 3.4) return Math.atan2(dy, dx) > 0.5 ? 'W' : 'M';
    if (d <= 4.6) return Math.atan2(dy, dx) < -1.2 ? 'm' : 'v';
    return null;
  });
  spr_outline(g, false);
  for (const [s, b, n] of [[12, -16, 2], [8, -30, 1], [30, 8, 2], [22, 6, 1], [20, -36, 1]]) { // void shards
    const [x, y] = spr_diagXY(g, m, s, b).map(Math.round);
    for (let j = -n - 1; j <= n + 1; j++) for (let i = -2; i <= 2; i++) if (Math.abs(i) * 2 + Math.abs(j) <= n + 2 && spr_get(g, x + i, y + j) === '.') spr_set(g, x + i, y + j, 'M');
    for (let j = -n; j <= n; j++) for (let i = -1; i <= 1; i++) if (Math.abs(i) * 2 + Math.abs(j) <= n + 1) spr_set(g, x + i, y + j, 'X');
  }
  return spr_done(g, { W: '#ffe8fa', M: '#ff3cc8', m: '#b02a9a', v: '#5a1a6a', K: '#2a1438', k: '#1a0c26', X: '#06020a',
    H: '#4a3060', h: '#2a1a3a', x: '#140a1e', U: '#ffe08a', u: '#9a6420' });
}

function spr_lance() { // 영겁의 성창: white-gold lance, side blades, feathered vamplate, a halo round the head, gems, banners
  const g = spr_grid(57, 57), m = 3, L = 50, hb = 32, vp = 12;
  spr_diagEach(g, m, (s, b) => {
    const ab = Math.abs(b);
    if (s > hb && s <= L) {                                                              // long diamond head with a ridge
      const t = (s - hb) / (L - hb), hw = t < 0.2 ? 2 + t / 0.2 * 4 : 6 * (1 - (t - 0.2) / 0.8) + 0.3;
      if (ab <= hw + 0.01) return b === 0 ? 'A' : b < 0 ? (b <= -Math.floor(hw) ? 'A' : 'B') : (b >= Math.floor(hw) ? 'D' : 'C');
    }
    if (ab >= 3 && ab <= 13) {                                                           // swept side blades at the collar
      const k = ab - 3, lo = hb - 2 + k * 0.45, hi = hb + 0.8 + k * 0.75 - (k > 7 ? (k - 7) * 1.1 : 0);
      if (s >= lo && s <= hi) return s > hi - 0.9 ? 'A' : k <= 1 ? 'U' : b < 0 ? 'B' : 'C';
    }
    if (s > hb - 3 && s <= hb + 0.5 && ab <= 3) return ab <= 1 ? 'J' : b < 0 ? 'U' : 'u';  // gem collar
    // vamplate cone with feathered wings behind it
    if (ab <= 7 && s >= vp - 1 && s <= vp + 3.5 - ab * 0.5) return ab >= 6 ? 'E' : Math.abs(s - vp - 1) < 0.6 && ab <= 2 ? 'K' : b < 0 ? 'U' : 'V';
    if (ab > 6 && ab <= 19) {
      const k = ab - 6, hi = vp + 1.5 - k * 0.55, lo = hi - 2.4 - (k % 4 < 2 ? 1.2 : 0) - (k > 9 ? 0 : 0.8);
      if (s >= lo && s <= hi) return s > hi - 0.9 ? 'W' : k % 4 === 0 ? 'x' : 'w';
    }
    if (s >= 0 && s < 1.8 && ab <= 2.5) return b < 0 ? 'U' : 'u';                       // gold butt
    if (s >= 1.8 && s <= hb && ab <= 1.5) {
      if (Math.floor(s * 1.5 + b * 0.5) % 4 === 0) return 'V';                            // spiral gold band
      return b <= -1 ? 'I' : b >= 1 ? 'Q' : 'i';
    }
    return null;
  });
  spr_outline(g, false);
  // halo: a tilted ellipse ring around the lance head; the back half hides behind the blade
  const [hx, hy] = spr_diagXY(g, m, hb + 6, 0);
  const ring = (front) => spr_each(g, (x, y) => {
    const dx = x + 0.5 - hx, dy = y + 0.5 - hy, u = (dx + dy) / Math.SQRT2, v = (dx - dy) / Math.SQRT2;
    const d = Math.hypot(u / 10, v / 4);
    if (d < 0.8 || d > 1.14 || (u > 0) !== front) return null;
    if (!front && g.px[y][x] !== '.' && g.px[y][x] !== 'o') return null;
    return d > 1.03 ? 'Z' : d < 0.9 ? 'Z' : 'z';
  });
  ring(false); ring(true);
  // twin banners hanging under the collar
  for (const [bs, bb, c1, c2] of [[hb - 3, 4, 'R', 'r'], [hb - 5, 6, 'N', 'n']]) {
    const [bx, by] = spr_diagXY(g, m, bs, bb).map(Math.round);
    for (let j = 0; j < 10; j++) for (let i = 0; i < 3; i++) if (j < 8 || i !== 1) spr_set(g, bx + i, by + j, i === 0 ? c1 : c2);
  }
  return spr_done(g, { A: '#ffffff', B: '#f0f6ff', C: '#c0d4f0', D: '#7a90c0', ...SPR_GOLD, I: '#fffaf0', i: '#e8dcc0', Q: '#b0a07a',
    J: '#5ad8ff', K: '#ff6ab8', W: '#ffffff', w: '#dceaff', x: '#9ab4e0', Z: '#ffe08a', z: '#fffbe8',
    R: '#ff6ab8', r: '#c83a8a', N: '#6ad8ff', n: '#2a8ac8' });
}

function spr_dragonfang() { // 황금룡의 이빨: a golden dragon head guard breathing out a curved ivory fang, emerald eye, coins
  const g = spr_grid(57, 57), m = 3, L = 47, gu = 13;
  spr_diagEach(g, m, (s, b) => {
    const ab = Math.abs(b);
    if (s * s * 4 + b * b <= 14 && s < 1.6) return ab <= 1 && Math.abs(s) < 0.6 ? 'G' : b < 0 ? 'U' : 'u';   // pommel
    if (s > 1 && s < gu - 4 && ab <= 1.5) return Math.floor(s * 2 + b * 0.5) % 2 ? (b < 0 ? 'R' : 'r') : 'V'; // scaled grip
    // dragon head in profile, snout up the blade: upper jaw on the lit side, lower jaw dropped open
    if (s >= gu - 6 && s <= gu + 8) {
      const top = s < gu - 3 ? -6 - (s - gu + 6) * 0.7 : -8 + Math.max(0, s - gu - 1) * 0.75;           // skull + snout outline
      const jaw = s < gu - 1 ? 6 : -2;                                                                  // jaw line
      if (b >= top && b <= jaw && !(s > gu + 7.4 && b > top + 1.5)) {
        if (Math.abs(s - gu + 2) <= 1 && b >= -6 && b <= -4) return b === -5 && Math.abs(s - gu + 2) < 0.6 ? 'n' : 'g'; // eye
        if (Math.abs(s - gu + 0.5) < 0.6 && b >= -7 && b <= -3) return 'u';                               // brow ridge
        if (Math.abs(s - gu - 6) < 0.6 && b <= -4 && b >= -5) return 'n';                                 // nostril
        if (s > gu - 1 && b >= -3.1) return Math.floor(s * 2) % 3 === 0 ? 'u' : 'T';                      // upper teeth
        if (b <= top + 1.1) return 'U';
        if (s < gu - 1 && b > 2) return (Math.floor(s * 1.5) + b) % 3 === 0 ? 'u' : 'V';                 // throat scales
        if ((Math.floor(s * 1.5) + Math.floor(-b / 2)) % 4 === 0) return 'u';
        return 'V';
      }
      const lo0 = 2 + (s - gu + 1) * 0.7, lo1 = 6.5 + (s - gu + 1) * 0.4;                               // lower jaw, open
      if (s >= gu - 1 && s <= gu + 5 && b >= lo0 && b <= lo1) return b < lo0 + 1.1 ? (Math.floor(s * 2) % 3 === 0 ? 'u' : 'T') : b > lo1 - 1.1 ? 'u' : 'V';
    }
    if (s > gu + 1 && s <= L) { // the fang
      const t = (s - gu - 1) / (L - gu - 1), bc = 0.5 - 12 * t * t, hw = 4.2 * Math.pow(1 - t, 0.7) + 0.3, d = b - bc;
      if (Math.abs(d) > hw + 0.01) return null;
      if (d <= -hw + 1.1) return 'A';
      if (d >= hw - 1.1) return 'u';
      if (Math.abs(d + 0.5) < 0.8 && t > 0.15 && t < 0.75 && Math.floor(s) % 5 === 0) return 'g';             // emerald inlay
      return d < 0 ? 'B' : 'C';
    }
    return null;
  });
  // two horns sweeping back off the skull, a spiny mane, a whisker trailing from the snout
  const P = (ss, bb) => spr_diagXY(g, m, ss, bb);
  for (const [s0, b0, s1, b1, r] of [[gu - 3, -7, gu - 11, -14, 1.0], [gu - 5, -5, gu - 12, -9, 0.8]]) {
    const [x0, y0] = P(s0, b0), [x1, y1] = P(s1, b1), [x2, y2] = P(s1 - 2, b1 + 2);
    spr_thick(g, x0, y0, x1, y1, r, 'U'); spr_thick(g, x1, y1, x2, y2, 0.7, 'E');
  }
  for (let k = 0; k < 4; k++) { const [x0, y0] = P(gu - 5.5 - k * 1.2, 1 + k * 1.6), [x1, y1] = P(gu - 8 - k * 1.2, 4 + k * 1.6); spr_thick(g, x0, y0, x1, y1, 0.8, k % 2 ? 'u' : 'V'); }
  for (let k = 0; k < 13; k++) { const [x, y] = P(gu + 6 - k * 1.1, -8 - k * 0.5 + Math.sin(k * 0.9) * 1.4); spr_set(g, x, y, k < 8 ? 'E' : 'U'); }
  spr_outline(g, false);
  for (const [x, y, r] of [[30, 49, 3.4], [38, 51, 2.8], [22, 52, 2.6]]) spr_coin(g, x, y, r);
  return spr_done(g, { ...SPR_GOLD, U: '#ffe88a', V: '#e8a828', u: '#9a5a14', A: '#ffffff', B: '#fff6dc', C: '#e8cf98',
    T: '#ffffff', G: '#c8ffdc', g: '#3aff8a', n: '#0a3a1a', R: '#d8283a', r: '#8a1022' });
}

// ---------------------------------------------------------------- content2: 14 more weapons
// Horizontal mirror of a grid (for the second blade of a crossed pair).
function spr_hflip(g) { return { w: g.w, h: g.h, px: g.px.map((r) => r.slice().reverse()) }; }
// Paint grid src over dst (non-'.' pixels), mapping chars through map (default: same char).
function spr_overlay(dst, src, map) {
  for (let y = 0; y < dst.h; y++) for (let x = 0; x < dst.w; x++) {
    const c = src.px[y][x];
    if (c !== '.' && c !== 'o') dst.px[y][x] = map && map[c] ? map[c] : c;
  }
}

function spr_kitchenknife() { // 부엌칼: broad chef's knife, straight spine, curved bright edge, riveted wooden handle
  const g = spr_grid(28, 28), m = 2, L = 21, gu = 7;
  spr_diagEach(g, m, (s, b) => {
    const ab = Math.abs(b);
    if (s > -0.6 && s < gu - 0.6 && ab <= 1.2) {                                         // handle
      if (ab < 0.6 && (Math.abs(s - 1.8) < 0.6 || Math.abs(s - 4.4) < 0.6)) return 'N';  // rivets
      return b < 0 ? 'W' : b > 0 ? 'x' : 'w';
    }
    if (s >= gu - 0.6 && s <= gu + 0.6 && b >= -1.5 && b <= 2.5) return b < 0 ? 'U' : 'u'; // bolster
    if (s > gu && s <= L) {
      const t = (s - gu) / (L - gu), edge = -1.5 + 5 * Math.sqrt(Math.max(0, 1 - t * t * t));
      if (b < -1.6 || b > edge + 0.01) return null;
      if (b <= -1) return 'A';                                                          // spine
      if (b >= edge - 0.99) return 'E';                                                 // honed edge
      if (b >= edge - 1.99 && t < 0.85) return 'D';
      return b < 1 ? 'B' : 'C';
    }
    return null;
  });
  spr_outline(g, false);
  return spr_done(g, { A: '#f4f6fa', B: '#c4ccd6', C: '#98a2b0', D: '#6a7482', E: '#ffffff', U: '#c8ccd4', u: '#7a808c',
    N: '#e8e8f0', ...SPR_WOOD });
}

function spr_stonehammer() { // 돌망치: rough stone block lashed to a crooked haft with rope
  const g = spr_grid(30, 30), m = 2, L = 23, sc = 19;
  spr_diagEach(g, m, (s, b) => {
    const ab = Math.abs(b), ds = Math.abs(s - sc);
    const rough = spr_hash(Math.floor(s * 2) * 7 + b * 3) > 0.8 ? 0.7 : 0;
    if (ab <= 6.2 - rough && ds <= 3.2 - (ab > 5 ? 0.6 : 0)) {                           // stone head
      if (ab <= 2 && ds <= 1.4) return (Math.floor(s * 2) + b) % 2 ? 'R' : 'r';         // rope lashing
      if (spr_hash(Math.floor(s * 3) * 11 + b * 5) > 0.86) return 'K';                  // pits
      return b < -3 || (s > sc + 1.6 && b < 2) ? 'A' : b < 1 ? 'B' : b < 4 ? 'C' : 'D';
    }
    if (s < 0 || s > sc - 2 || ab > 1) return null;
    if (ds < 3.6 && ab <= 1) return (Math.floor(s * 2) + b) % 2 ? 'R' : 'r';
    if (s < 5) return Math.floor(s * 2 + b) % 3 === 0 ? 'X' : b < 0 ? 'w' : 'x';
    return spr_shaft(b, 1, ['W', 'w', 'x']);
  });
  spr_outline(g, false);
  return spr_done(g, { A: '#c8c2b8', B: '#9a948a', C: '#78726a', D: '#55504a', K: '#3e3a36', R: '#e0c890', r: '#a8905a', ...SPR_WOOD });
}

function spr_mace() { // 청동 철퇴: bronze ball with flanged spikes on a banded haft
  const g = spr_grid(34, 34), m = 3, L = 21;
  spr_diagEach(g, m, (s, b) => {
    const ab = Math.abs(b);
    if (s < 0 || s > L || ab > 1) return null;
    if (s < 1.6) return b < 0 ? 'U' : 'u';                                             // bronze butt
    if ([7, 14].some((k) => Math.abs(s - k) < 0.6) || s > L - 1.5) return b < 0 ? 'U' : 'V';
    if (s < 6) return Math.floor(s * 2 + b) % 3 === 0 ? 'k' : b < 0 ? 'H' : 'h';
    return spr_shaft(b, 1, ['W', 'w', 'x']);
  });
  const [cx, cy] = spr_diagXY(g, m, L + 4.2, 0);
  for (let k = 0; k < 8; k++) {                                                        // spikes
    const a = k * Math.PI / 4 + Math.PI / 8;
    spr_thick(g, cx + Math.cos(a) * 4, cy + Math.sin(a) * 4, cx + Math.cos(a) * 7, cy + Math.sin(a) * 7, 1.1, 'u');
    spr_set(g, cx + Math.cos(a) * 8.2 - 0.5, cy + Math.sin(a) * 8.2 - 0.5, 'E');
  }
  spr_ball(g, cx, cy, 5.2, 5.2, ['E', 'U', 'V', 'u']);
  spr_each(g, (x, y) => (Math.abs(Math.hypot(x + 0.5 - cx, y + 0.5 - cy) - 3) < 0.5 && (x + y) % 3 === 0 ? 'u' : null)); // engraved ring
  spr_outline(g, false);
  return spr_done(g, { U: '#f0b070', V: '#c8783a', u: '#7a4418', E: '#ffe0b0', ...SPR_WOOD, H: '#6a3a2a', h: '#4a2418', k: '#2a120a' });
}

function spr_whip() { // 가시 채찍: braided leather grip, a thorny green vine lash curling up and back
  const g = spr_grid(36, 36), m = 3, gl = 9;
  spr_diagEach(g, m, (s, b) => {
    const ab = Math.abs(b);
    if (s * s * 4 + b * b <= 6 && s < 1) return b < 0 ? 'U' : 'u';                        // pommel knob
    if (s > 0.5 && s < gl && ab <= 1.2) return (Math.floor(s * 2) + (b > 0 ? 1 : 0)) % 2 ? 'H' : 'h'; // braid
    if (s >= gl && s < gl + 1.2 && ab <= 2) return b < 0 ? 'U' : 'u';                      // collar
    return null;
  });
  // the lash: a bowed sweep up from the collar, then a tightening curl at the top right
  const pts = [], [bx, by] = spr_diagXY(g, m, gl + 1, 0);
  for (let i = 0; i <= 40; i++) { const t = i / 40, u = 1 - t; pts.push([u * u * bx + 2 * u * t * (bx + 2) + t * t * (bx + 14), u * u * by + 2 * u * t * (by - 18) + t * t * (by - 22)]); }
  const [ox, oy] = [bx + 14, by - 16];
  for (let i = 1; i <= 50; i++) { const t = i / 50, a = -Math.PI / 2 + t * Math.PI * 2.6, r = 6 * (1 - t * 0.78); pts.push([ox + Math.cos(a) * r, oy + Math.sin(a) * r]); }
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], t = i / pts.length;
    spr_thick(g, x0, y0, x1, y1, 1.45 - t * 0.75, (x, y) => (t > 0.9 ? 'g' : (x * 2 + y) % 5 === 0 ? 'g' : y < y0 && x <= x0 + 1 ? 'L' : 'G'));
  }
  spr_outline(g, false);
  for (let i = 5; i < pts.length - 8; i += 7) {                                        // thorns (after the outline: sharp tips)
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i + 1], dx = x1 - x0, dy = y1 - y0, l = Math.hypot(dx, dy) || 1;
    const side = Math.floor(i / 7) % 2 ? 1 : -1, nx = -dy / l * side, ny = dx / l * side, [px, py] = pts[i];
    if (spr_get(g, Math.round(px + nx * 2.4), Math.round(py + ny * 2.4)) !== '.') continue;
    spr_set(g, px + nx * 2.4, py + ny * 2.4, 'T'); spr_set(g, px + nx * 3.4, py + ny * 3.4, 't');
  }
  for (const k of [18, 33]) { const [lx, ly] = pts[k].map(Math.round); for (const [dx, dy, c] of [[-2, 0, 'L'], [-3, 0, 'l'], [-3, -1, 'L'], [-4, -1, 'l']]) if (spr_get(g, lx + dx, ly + dy) === '.') spr_set(g, lx + dx, ly + dy, c); } // leaves
  return spr_done(g, { G: '#6ad85a', g: '#2e8a3a', T: '#ff8a8a', t: '#c8283a', L: '#b4ff8a', l: '#4ab84a',
    U: '#c8a070', u: '#7a5a30', H: '#8a5a32', h: '#4e2e16' });
}

function spr_twindagger() { // 쌍둥이 단검: two crossed blue-steel daggers, sapphire pommels, cyan ribbons
  const g = spr_grid(38, 38), m = 4, L = 26, gu = 7;
  const one = spr_grid(38, 38);
  spr_diagEach(one, m, (s, b) => {
    const ab = Math.abs(b);
    if (s * s * 4 + b * b <= 7 && s < 1.2) return ab <= 1 && Math.abs(s) < 0.6 ? 'J' : b < 0 ? 'U' : 'u';
    if (s > 0.8 && s < gu - 1 && ab <= 1) return Math.floor(s * 2 + b) % 3 === 0 ? 'k' : b < 0 ? 'H' : 'h';
    if (s >= gu - 1 && s <= gu && ab <= 4 - (ab > 3 ? 0 : 0)) return ab >= 3.5 ? 'E' : b < 0 ? 'U' : 'u';
    if (s > gu && s <= L) {
      const hw = Math.min(2, (L - s) * 0.55 + 0.3);
      if (ab > hw + 0.01) return null;
      if (b === 0 && s > gu + 1 && s < L - 3) return 'F';
      return b <= -Math.floor(hw) ? 'A' : b < 0 ? 'B' : b >= Math.floor(hw) ? 'D' : 'C';
    }
    return null;
  });
  // the back dagger: mirrored, a shade darker
  spr_overlay(g, spr_hflip(one), { A: 'B', B: 'C', C: 'D', U: 'u', E: 'U', F: 'D', H: 'h' });
  spr_overlay(g, one);
  spr_outline(g, false);
  for (const [x0, sgn] of [[6, 1], [31, -1]]) for (let i = 0; i < 6; i++) {             // ribbons off both pommels
    const x = x0 + sgn * Math.round(i * 0.3), y = 33 - i;
    if (spr_get(g, x - sgn * 2, y + 1) === '.') { spr_set(g, x - sgn * 2, y + 1, i % 2 ? 'R' : 'r'); }
  }
  return spr_done(g, { A: '#ffffff', B: '#c8e4ff', C: '#86b4e8', D: '#4a6ea8', F: '#e8f6ff',
    U: '#9ae0ff', u: '#3a86c0', E: '#ffffff', J: '#2a4ae0', H: '#3a5a9a', h: '#24386a', k: '#141e3a', R: '#6ad8ff', r: '#2f9ad8' });
}

function spr_saber() { // 네잎 세이버: curved silver saber, four-leaf clover guard, gold coin pommel
  const g = spr_grid(38, 38), m = 3, L = 29, gu = 7;
  spr_diagEach(g, m, (s, b) => {
    const ab = Math.abs(b);
    if (s > 0.5 && s < gu - 1 && ab <= 1) return Math.floor(s * 2 - b) % 3 === 0 ? 'k' : b < 0 ? 'H' : 'h';
    if (s > gu - 0.5 && s <= L) {
      const t = (s - gu) / (L - gu), bc = -7 * t * t, hw = Math.max(0.4, 2.6 * Math.min(1, (1 - t) * 2.4)), d = b - bc;
      if (Math.abs(d) > hw + 0.01) return null;
      if (d <= -hw + 0.99) return 'A';
      if (d >= hw - 0.99) return 'D';
      return d < 0 ? 'B' : 'C';
    }
    return null;
  });
  const [gx, gy] = spr_diagXY(g, m, gu - 0.5, 0);
  for (const [dx, dy] of [[0, -2.6], [2.6, 0], [-2.6, 0], [0, 2.6]]) spr_ball(g, gx + dx, gy + dy, 2.5, 2.5, ['L', 'G', 'g', 'n']);
  spr_set(g, gx - 0.5, gy - 0.5, 'U'); spr_set(g, gx + 0.5, gy - 0.5, 'U'); spr_set(g, gx - 0.5, gy + 0.5, 'u'); spr_set(g, gx + 0.5, gy + 0.5, 'u');
  const [px, py] = spr_diagXY(g, m, 0, 0);
  spr_outline(g, false);
  spr_coin(g, px + 0.5, py + 0.5, 2.6);
  spr_set(g, px + 0.5, py + 0.5, 'G');
  return spr_done(g, { A: '#ffffff', B: '#e0eaf2', C: '#a8b8c8', D: '#6a7a90', L: '#c8ffa8', G: '#5ae05a', g: '#2ea83a', n: '#18602a',
    ...SPR_GOLD, H: '#2e8a3a', h: '#1e5a28', k: '#0e3018' });
}

function spr_aegis() { // 수호자의 검: silver-blue blade with a gold fuller, a kite shield with a white cross hung on the guard
  const S = 43;
  const out = spr_sword({
    S, pr: 2.5, gw: 1.5, bw: 3, tip: 4, fuller: true, gemPommel: true,
    guard: { at: 9, t: 1, half: 9, curve: 1.5, endBall: true },
    blade: (s, b) => (b === 0 && s > 1.5 ? 'F' : null),
    pal: { A: '#ffffff', B: '#dce8f8', C: '#a8bcd8', F: '#ffd84a', D: '#5a74a0',
      ...SPR_GOLD, G: '#ffffff', g: '#4ab0ff', H: '#2a4a8a', h: '#1a305e', k: '#0e1a38', P: '#ffe08a', p: '#e0a83a', q: '#9a6420',
      S: '#4a8aff', s: '#2a5ac8', Z: '#1a3a8a', W: '#ffffff', w: '#c8dcf0' },
  });
  const g = spr_reopen(out), m = 3;
  const [cx, cy] = spr_diagXY(g, m, 9, 0);
  const top = cy - 5, bot = cy + 8, hw = 5;
  spr_poly(g, [[cx - hw, top], [cx + hw + 1, top], [cx + hw + 1, cy + 2], [cx + 0.5, bot], [cx - hw, cy + 2]], (x, y) => {
    const edge = !spr_inPoly([[cx - hw + 1.5, top + 1.5], [cx + hw - 0.5, top + 1.5], [cx + hw - 0.5, cy + 1.6], [cx + 0.5, bot - 2.2], [cx - hw + 1.5, cy + 1.6]], x + 0.5, y + 0.5);
    if (edge) return y < top + 1.5 || x < cx ? 'U' : 'V';
    if (Math.abs(x + 0.5 - (cx + 0.5)) < 1.1 && y < bot - 3) return y === top + 2 ? 'W' : 'W';           // white cross
    if (Math.abs(y + 0.5 - (cy - 0.5)) < 1.1) return 'W';
    return x < cx ? (y < cy - 1 ? 'S' : 's') : (y < cy - 1 ? 's' : 'Z');
  });
  spr_set(g, cx - hw + 2, top + 2, 'w');
  spr_set(g, cx, cy - 1, 'J');
  spr_outline(g, false);
  return spr_done(g, Object.assign({ J: '#ffd84a' }, out.pal));
}

function spr_jewelaxe() { // 보석 도끼: double-bit axe of faceted amethyst with gold rims, a great emerald, dark haft
  const g = spr_grid(43, 43), m = 3, L = 31, sc = L - 6;
  spr_diagEach(g, m, (s, b) => {
    const ab = Math.abs(b);
    if (ab >= 2 && ab <= 11) {                                                         // two crystal bits
      const k = ab - 2, half = 2 + k * 0.5 + (k > 6 ? (k - 6) * 0.5 : 0), lo = sc - half, hi = sc + half * 0.8;
      if (s >= lo && s <= hi) {
        if (k >= 8.5) return b < 0 ? 'A' : 'B';                                         // cutting edge
        if (s <= lo + 0.9 || s >= hi - 0.9 || k < 1) return b < 0 ? 'U' : 'u';          // gold rim
        return ['C', 'D', 'E', 'D'][Math.floor((s - sc + 10) * 0.9 + k * 0.6) % 4];   // facets
      }
    }
    if (ab <= 2.5 && Math.abs(s - sc) <= 2.5) return ab <= 1.2 && Math.abs(s - sc) <= 1.2 ? (b < 0 && s > sc ? 'N' : 'n') : b < 0 ? 'U' : 'V'; // gem socket
    if (s > sc + 2 && s < sc + 5 && ab <= 1.5 - (s - sc - 2) * 0.45) return 'U';           // top spike
    if (s < 0 || s > sc || ab > 1) return null;
    if (s < 1.6) return b < 0 ? 'U' : 'u';
    if ([7, 14, 20].some((k) => Math.abs(s - k) < 0.6)) return b < 0 ? 'U' : 'V';
    if (s < 6) return Math.floor(s * 2 + b) % 3 === 0 ? 'k' : b < 0 ? 'H' : 'h';
    return spr_shaft(b, 1, ['W', 'w', 'x']);
  });
  spr_outline(g, false);
  for (const [s, b] of [[sc + 7, -9], [sc - 6, 12], [sc + 3, 13]]) {                    // loose gem chips
    const [x, y] = spr_diagXY(g, m, s, b).map(Math.round);
    if (spr_get(g, x, y) === '.') { spr_star(g, x, y, 1, 'A', 'E'); }
  }
  return spr_done(g, { A: '#ffffff', B: '#ffd8f8', C: '#e88aff', D: '#b04ae0', E: '#7a2ab8', N: '#c8ffdc', n: '#2ec878',
    ...SPR_GOLD, W: '#4a3040', w: '#30202a', x: '#1c1018', H: '#7a2ab8', h: '#4a1a7a', k: '#2a0e46' });
}

function spr_katana() { // 핏빛 카타나: long dark-crimson curved blade, wavy white-red hamon, gold tsuba, diamond-wrapped tsuka, blood drops
  const g = spr_grid(47, 47), m = 3, L = 40, gu = 11;
  spr_diagEach(g, m, (s, b) => {
    const ab = Math.abs(b);
    if (s > -0.6 && s < 1 && ab <= 1.5) return b < 0 ? 'U' : 'u';                       // kashira
    if (s >= 1 && s < gu - 1.2 && ab <= 1.5) {                                          // tsuka: diamond wrap
      const d = (Math.floor(s * 2) + Math.floor(b + 2)) % 4;
      return ab < 0.6 && (Math.floor(s * 2) % 4 === 1) ? 'J' : d === 0 || d === 3 ? 'K' : b < 0 ? 'r' : 'R';
    }
    if (Math.abs(s - gu + 0.6) <= 1.1 && ab <= 5) return ab >= 4.4 ? 'u' : Math.abs(s - gu + 0.6) > 0.6 ? 'u' : b < 0 ? 'U' : 'V'; // tsuba
    if (s > gu - 0.2 && s < gu + 1 && ab <= 1.5) return 'U';                              // habaki
    if (s >= gu + 1 && s <= L) {
      const t = (s - gu) / (L - gu), bc = 5 * t * t - 0.5, hw = t > 0.9 ? (1 - t) / 0.1 * 2.3 + 0.2 : 2.6, d = b - bc;
      if (Math.abs(d) > hw + 0.01) return null;
      const ham = Math.sin(s * 1.3) > 0.2 ? 0 : 1;                                         // hamon wave
      if (d >= hw - 0.99) return 'A';                                                     // edge
      if (d >= hw - 1.99 + ham && t < 0.92) return 'B';
      if (d <= -hw + 0.99) return 'E';                                                    // spine
      return 'C';
    }
    return null;
  });
  spr_outline(g, false);
  for (let i = 0; i < 12; i++) {                                                          // crimson sageo cord trailing off the grip
    const [x, y] = spr_diagXY(g, m, 5 - i * 0.15, 3 + i * 0.9).map(Math.round), w = Math.round(Math.sin(i * 0.9));
    if (spr_get(g, x + w, y) === '.') spr_set(g, x + w, y, i % 3 ? 'R' : 'r');
    if (spr_get(g, x + w + 1, y) === '.') spr_set(g, x + w + 1, y, 'D');
  }
  for (const [s, b, n] of [[22, 7, 3], [30, 9, 2], [16, 6, 2], [36, 9, 2]]) {             // blood drops falling off the edge
    const [x, y] = spr_diagXY(g, m, s, b).map(Math.round);
    for (let j = 0; j < n; j++) if (spr_get(g, x, y + j) === '.') spr_set(g, x, y + j, j === n - 1 ? 'B' : 'D');
  }
  return spr_done(g, { A: '#ffe8e8', B: '#ff5a5a', C: '#8a1428', D: '#c8283a', E: '#4a0a18',
    U: '#ffe08a', V: '#d8a030', u: '#6a3a10', K: '#1a0a10', R: '#c8283a', r: '#e8505a', J: '#ffd84a' });
}

function spr_bastion() { // 철벽의 검: a wall of iron — very broad squared blade, gold rivets on both edges, a sapphire boss, tower guard
  return spr_sword({
    S: 49, pr: 3, gw: 1.5, bw: 5, tip: 3, taper: 2.2, len: 0.96, gemPommel: true, gemGuard: true,
    guard: { at: 10, t: 1.5, half: 9, curve: -0.5, endBall: false,
      extra: (da, b, ab) => (ab >= 6 && ab <= 9.5 && da >= -5 && da <= 5 ? (ab >= 9 ? 'u' : da > 2 ? 'U' : 'V') : null) },
    blade: (s, b, hw, len) => {
      const fh = Math.floor(hw);
      if (b <= -fh) return 'A';
      if (b >= fh) return 'D';
      if (Math.abs(b) === fh - 1 && Math.floor(s) % 4 === 2 && s < len - 3) return 'Y';   // rivets
      if (b === 0 && s > 1 && s < len - 4) return Math.floor(s) % 6 === 5 ? 'y' : 'F';     // plate seam
      if (s > 3.5 && s < 7.5 && Math.abs(b) <= 2 - (Math.abs(s - 5.5) > 1.2 ? 1 : 0)) return Math.abs(b) + Math.abs(s - 5.5) < 1 ? 'G' : 'g'; // sapphire boss
      return b < 0 ? 'B' : 'C';
    },
    pal: { A: '#f0f2f6', B: '#b8c0cc', C: '#8a92a0', F: '#6a7280', D: '#4a505c', Y: '#ffe08a', y: '#9a6420',
      U: '#d8dce4', V: '#9aa2b0', u: '#5a606c', J: '#c8eaff', j: '#2a5ae0', G: '#c8eaff', g: '#2a5ae0',
      H: '#3a3e4a', h: '#262a34', k: '#161820', P: '#d8dce4', p: '#9aa2b0', q: '#5a606c' },
  });
}

function spr_titanmaul() { // 거인의 철퇴: colossal black-iron maul with molten runes, gold-capped faces, chained haft
  const g = spr_grid(53, 53), m = 3, L = 41, sc = L - 6.5;
  spr_diagEach(g, m, (s, b) => {
    const ab = Math.abs(b), ds = Math.abs(s - sc);
    if (ab <= 12.5 && ds <= 6.5 - (ab > 11 ? 0.8 : 0)) {                                // head block
      if (ab >= 11) return b < 0 ? 'E' : 'u';                                           // gold striking faces
      if (ds >= 5.6) return s > sc ? 'A' : 'D';
      if (ab >= 10) return 'V';
      const rune = (Math.abs(ab - 5) < 0.6 && ds < 4.5) || (Math.abs(ds - 2.5) < 0.6 && Math.abs(ab - 5) < 3.5)
        || (ab < 0.6 && ds < 4.5) || (Math.abs(s - sc - b * 0.5) < 0.6 && ab < 3);
      if (rune) return Math.floor(s + b) % 2 ? 'L' : 'Y';                                  // glowing runes
      if (b < -6 && s > sc) return 'A';
      return b < 0 ? 'B' : b < 6 ? 'C' : 'D';
    }
    if (s > sc + 6 && s < sc + 9 && ab <= 2 - (s - sc - 6) * 0.6) return 'E';               // crown spike
    if (s < 0 || s > sc - 6 || ab > 1.5) return null;
    if (s < 2.4) return b < 0 ? 'E' : 'u';                                                 // gold butt
    if ([10, 19, 26].some((k) => Math.abs(s - k) < 0.7)) return b < 0 ? 'U' : 'V';
    if (s < 9) return Math.floor(s * 2 + b) % 3 === 0 ? 'k' : b < 0 ? 'H' : 'h';
    return b <= -1 ? 'B' : b >= 1 ? 'D' : 'C';
  });
  spr_outline(g, false);
  // a heavy chain wrapped down the haft from the head
  for (let i = 0; i < 7; i++) {
    const [x, y] = spr_diagXY(g, m, sc - 8 - i * 2, 3 + (i % 2));
    spr_set(g, x, y, i % 2 ? 'I' : 'i'); spr_set(g, x + 1, y, 'i');
  }
  // embers drifting off the runes
  for (const [s, b] of [[sc + 9, -8], [sc + 4, 15], [sc + 11, 3], [sc - 3, 15]]) {
    const [x, y] = spr_diagXY(g, m, s, b).map(Math.round);
    if (spr_get(g, x, y) === '.') { spr_set(g, x, y, 'Y'); if (spr_get(g, x, y + 1) === '.') spr_set(g, x, y + 1, 'L'); }
  }
  return spr_done(g, { A: '#8a8494', B: '#56505e', C: '#3a3542', D: '#24202a', Y: '#ffe84a', L: '#ff6a1a',
    ...SPR_GOLD, I: '#b8b4c0', i: '#6a6672', H: '#6a2a1a', h: '#4a1a10', k: '#2a0e08' });
}

function spr_demonbane() { // 마왕 토벌창: holy white-gold glaive, sun disc and gold wings at the collar, crimson pennant
  const g = spr_grid(53, 53), m = 3, L = 47, hb = 28;
  spr_diagEach(g, m, (s, b) => {
    const ab = Math.abs(b);
    if (s > hb && s <= L) {                                                             // broad glaive head, curved edge on the dark side
      const t = (s - hb) / (L - hb), lo = -3.2 + t * 2.2, hi = 8 * Math.sin(Math.min(1, t * 1.1) * Math.PI * 0.92) + 1 - t * 1.8;
      if (b >= lo && b <= hi) {
        if (b >= hi - 1) return 'E';                                                     // holy edge
        if (b >= hi - 2) return 'F';
        if (b <= lo + 1) return 'A';
        if (Math.abs(b - 0.5) < 0.8 && t > 0.1 && t < 0.75) return 'Y';                  // gold inlay
        return b < 1.5 ? 'B' : 'C';
      }
    }
    if (s > hb - 1.5 && s <= hb + 0.5 && ab <= 4) return ab <= 1 ? 'J' : b < 0 ? 'U' : 'u';   // collar
    if (s >= 0 && s < 2 && ab <= 2) return b < 0 ? 'U' : 'u';
    if (s >= 2 && s <= hb && ab <= 1.2) {
      if ([10, 20].some((k) => Math.abs(s - k) < 0.7)) return 'V';
      if (s > 22 && Math.floor(s * 2) % 3 === 0) return 'V';
      return b <= -1 ? 'I' : b >= 1 ? 'Q' : 'i';
    }
    return null;
  });
  // gold wings sweeping back from the collar, both sides
  for (const side of [-1, 1]) for (let k = 0; k < 8; k++) {
    for (let j = 0; j <= 6 - k * 0.6; j++) {
      const [x, y] = spr_diagXY(g, m, hb - 1 - j * 0.6 - k * 0.55, side * (4 + k * 1.1));
      spr_set(g, x, y, j === 0 ? 'E' : (k + j) % 2 ? 'U' : 'V');
    }
  }
  // sun disc behind the collar
  const [cx, cy] = spr_diagXY(g, m, hb + 1, 0);
  spr_each(g, (x, y) => {
    const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
    return d <= 4.2 && d > 3 && spr_get(g, x, y) === '.' ? 'Z' : null;
  });
  spr_outline(g, false);
  // crimson pennant hanging under the collar
  const [px, py] = spr_diagXY(g, m, hb - 4, 2).map(Math.round);
  for (let j = 0; j < 11; j++) for (let i = 0; i < 4; i++) if (j < 9 || (i !== 1 && i !== 2)) spr_set(g, px + i, py + j, i === 0 ? 'R' : j === 4 ? 'U' : 'r');
  for (let j = 0; j < 12; j++) { if (spr_get(g, px - 1, py + j) === '.') spr_set(g, px - 1, py + j, 'o'); if (spr_get(g, px + 4, py + j) === '.') spr_set(g, px + 4, py + j, 'o'); }
  spr_set(g, px + 1, py + 2, 'W'); spr_set(g, px + 2, py + 2, 'W'); spr_set(g, px + 1, py + 6, 'W'); // little holy star
  return spr_done(g, { A: '#ffffff', B: '#fff6dc', C: '#e0d2a8', E: '#ffffff', F: '#9ad8ff', Y: '#ffd23a', J: '#ff4a5a',
    ...SPR_GOLD, I: '#fffaf0', i: '#e8dcc0', Q: '#a8946e', Z: '#ffe08a', R: '#ff5a6a', r: '#c81e3a', W: '#fff6dc' });
}

const SPR_PRISM = ['R', 'O', 'K', 'M', 'T', 'Q'];
function spr_genesis() { // 창세의 검: a blade of day and night split by a prismatic core, sun-and-moon guard ring, golden wings, stars
  const S = 57, m = 3;
  const out = spr_sword({
    S, pr: 4, gw: 2, bw: 4.5, tip: 6, len: 0.92, taper: 0.9, gemPommel: true, gemGuard: true,
    guard: { at: 12, t: 1.5, half: 8, curve: 2, endBall: true,
      extra: (da, b, ab) => {
        if (ab >= 6 && ab <= 15 && da < 0 && da >= -2 - (ab - 5) * 1.25 && da <= 1.5 - (ab - 6) * 0.5) return (Math.floor(ab - da) % 3 === 0) ? 'E' : ab % 2 ? 'U' : 'V'; // wings
        if (ab <= 1.5 && da > 2 && da <= 8 - ab * 3) return 'U';                                                     // crest up the blade
        return null;
      } },
    blade: (s, b, hw, len) => {
      const fh = Math.floor(hw);
      if (Math.abs(b) <= 0 && s > 2 && s < len - 4) return SPR_PRISM[Math.floor(s / 1.5) % 6];                 // prismatic core
      if (b < 0) { if (b <= -fh) return 'A'; return spr_hash(Math.floor(s * 2) * 3 + b) > 0.9 ? 'A' : 'B'; }    // day: white-gold
      if (b >= fh) return 'D';
      const r = spr_hash(Math.floor(s * 2) * 17 + b * 5);                                                          // night: stars
      return r > 0.9 ? 'W' : r > 0.84 ? 'Y' : 'N';
    },
    pal: { A: '#ffffff', B: '#ffe9a8', C: '#ffe9a8', F: '#ffe9a8', D: '#8a7aff', N: '#1e1a5a', W: '#ffffff', Y: '#fff08a',
      R: '#ff5a6a', O: '#ffa03a', K: '#ffe84a', M: '#5aff8a', T: '#4ab8ff', Q: '#b46aff',
      ...SPR_GOLD, J: '#ffffff', j: '#ffa03a', G: '#ffffff', g: '#4ab8ff',
      H: '#3a2a7a', h: '#241a52', k: '#140e30', P: '#ffe08a', p: '#e0a83a', q: '#9a6420', Z: '#fff6c0', z: '#c8d8ff', s: '#ffb8f0' },
  });
  const g = spr_reopen(out);
  // sun-and-moon ring around the guard (back half behind the blade)
  const [hx, hy] = spr_diagXY(g, m, 12, 0);
  const ring = (front) => spr_each(g, (x, y) => {
    const dx = x + 0.5 - hx, dy = y + 0.5 - hy, d = Math.hypot(dx, dy);
    if (d < 9 || d > 10.6 || (dx + dy > 0) !== front) return null;
    if (!front && g.px[y][x] !== '.' && g.px[y][x] !== 'o') return null;
    return dx - dy < 0 ? 'Z' : 'z';
  });
  ring(false); ring(true);
  const L = Math.round((S - 1 - 2 * m) * 0.92);
  spr_trail(g, m, L - 2, L - 18, -9, ['Z', 's', 'z']);
  spr_trail(g, m, L - 5, L - 20, 9, ['z', 's', 'Z']);
  const [tx, ty] = spr_diagXY(g, m, L + 1, 0).map(Math.round);
  spr_star(g, tx, ty, 4, 'W', 'Z', 's');
  for (const [s, b] of [[20, -14], [34, 13], [8, 15]]) { const [x, y] = spr_diagXY(g, m, s, b).map(Math.round); if (spr_get(g, x, y) === '.') spr_star(g, x, y, 1, 'W', 'z'); }
  return spr_done(g, out.pal);
}

function spr_chrono() { // 시간의 바늘: clock-hand rapier — arrow-headed needle, a great clock-face guard, hourglass pommel, floating gears
  const g = spr_grid(57, 57), m = 3, L = 48, gu = 14;
  spr_diagEach(g, m, (s, b) => {
    const ab = Math.abs(b);
    if (s > gu && s <= L) {                                                             // the hand: needle with a diamond window and an arrow tip
      const tipS = L - 8;
      if (s > tipS) { const hw = 5.5 * (1 - (s - tipS) / 8); if (ab <= hw + 0.01) return ab >= Math.floor(hw) - 0.01 && hw > 1 ? (b < 0 ? 'U' : 'u') : b < 0 ? 'A' : b === 0 ? 'B' : 'C'; return null; }
      const dc = Math.abs(s - (gu + 14)), win = 4.2 - dc * 0.7;
      if (win > 0 && ab <= win + 1.1) return ab > win - 0.1 ? (b < 0 ? 'U' : 'u') : ab < 0.6 && dc < 0.6 ? 'J' : null; // diamond window frame + ruby
      const hw = s < tipS - 1 ? 1.5 : 2.5;
      if (ab <= hw + 0.01) return b < 0 ? 'A' : b === 0 ? 'B' : 'C';
      return null;
    }
    if (s > 4 && s < gu - 1 && ab <= 1.5) return Math.floor(s * 2 + b) % 3 === 0 ? 'k' : b < 0 ? 'H' : 'h';    // grip
    return null;
  });
  // clock face guard (upright in screen space)
  const [cx, cy] = spr_diagXY(g, m, gu - 0.5, 0);
  spr_each(g, (x, y) => {
    const dx = x + 0.5 - cx, dy = y + 0.5 - cy, d = Math.hypot(dx, dy);
    if (d > 8.6) return null;
    if (d > 7.2) return dx + dy < 0 ? 'U' : d > 8 ? 'u' : 'V';                               // gold rim
    const ang = Math.atan2(dy, dx), k = Math.round(ang / (Math.PI / 6));
    if (d > 5.2 && d <= 6.6 && Math.abs(ang - k * Math.PI / 6) * d < 0.7) return 'K';        // hour ticks
    if (d <= 1.4) return 'J';
    return dx + dy < -3 ? 'F' : 'f';                                                         // dial
  });
  // short hour hand on the dial pointing to 10
  spr_line(g, cx - 0.5, cy - 0.5, cx - 4, cy - 2.5, 'K');
  // hourglass pommel
  const [px, py] = spr_diagXY(g, m, 2.5, 0).map(Math.round);
  spr_rect(g, px - 3, py - 4, 7, 1, 'U'); spr_rect(g, px - 3, py + 4, 7, 1, 'u');
  spr_poly(g, [[px - 2, py - 3], [px + 3, py - 3], [px + 0.5, py + 0.5]], (x, y) => (y < py - 1 ? 'S' : 's'));
  spr_poly(g, [[px + 0.5, py + 0.5], [px - 2, py + 4], [px + 3, py + 4]], (x, y) => (y > py + 2 ? 'S' : 'F'));
  spr_outline(g, false);
  // gears drifting around the blade
  const gear = (gx, gy, r) => spr_each(g, (x, y) => {
    const dx = x + 0.5 - gx, dy = y + 0.5 - gy, d = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
    const teeth = Math.cos(a * 6) > 0.3 ? 1 : 0;
    if (d > r + teeth + 0.2 || spr_get(g, x, y) !== '.') return null;
    if (d < r * 0.45) return null;
    return dx + dy < 0 ? 'U' : 'u';
  });
  gear(cx + 13, cy - 16, 3.4); gear(cx + 30, cy - 9, 2.4); gear(cx + 5, cy - 30, 2.4);
  spr_trail(g, m, L - 3, L - 18, -6, ['T', 't']);
  spr_trail(g, m, L - 6, L - 22, 6, ['T', 't']);
  return spr_done(g, { A: '#ffffff', B: '#c8fff4', C: '#5ad8c8', ...SPR_GOLD, F: '#fffaf0', f: '#e0f4f0', K: '#1a2a3a',
    J: '#ff4a8a', H: '#1a6a6a', h: '#0e4444', k: '#062626', S: '#6ad8ff', s: '#c8f4ff', T: '#8affe8', t: '#2ab8a0' });
}

function spr_fist() { // 맨손: a bandaged fist
  const g = spr_grid(24, 24);
  // fingers (4 curled knuckles) and palm
  spr_rect(g, 4, 6, 15, 9, 'B');
  for (let i = 0; i < 4; i++) {
    const x0 = 4 + i * 4 - (i === 3 ? 0 : 0);
    spr_rect(g, x0, 4 + (i === 0 || i === 3 ? 1 : 0), 3, 3, 'A');
    spr_set(g, x0, 4 + (i === 0 || i === 3 ? 1 : 0), 'S');
    spr_line(g, x0 + 3, 5, x0 + 3, 10, 'D');                        // creases between fingers
    spr_rect(g, x0, 7, 3, 3, 'B');
  }
  spr_rect(g, 4, 10, 15, 1, 'C');
  // thumb across the front
  spr_rect(g, 3, 11, 11, 3, 'B'); spr_rect(g, 3, 11, 11, 1, 'A'); spr_rect(g, 3, 13, 11, 1, 'C');
  spr_rect(g, 13, 11, 2, 2, 'A');
  spr_rect(g, 3, 14, 16, 2, 'C'); spr_rect(g, 17, 6, 2, 9, 'C'); spr_rect(g, 19, 7, 1, 7, 'D');
  // bandaged wrist
  spr_rect(g, 6, 16, 11, 7, 'T');
  for (let y = 16; y < 23; y += 2) spr_line(g, 6, y, 16, y + 1, 't');
  spr_rect(g, 15, 16, 2, 7, 'u');
  spr_set(g, 2, 12, 'B'); spr_set(g, 2, 13, 'C');
  spr_outline(g, false);
  return spr_done(g, { S: '#ffe8d0', A: '#ffcfa0', B: '#eda46c', C: '#c0744a', D: '#8a4a30',
    T: '#ece4d4', t: '#b8ac98', u: '#8a806e' });
}

// Gacha chest: closed and open frames on the same 40x36 grid (body rows shared).
function spr_chestBody(g) {
  // body y 19..33: planks, iron bands, gold corners, lock plate
  spr_rect(g, 3, 19, 34, 15, 'w');
  for (let y = 19; y < 34; y++) for (let x = 3; x < 37; x++) {
    if ((y - 19) % 5 === 4) g.px[y][x] = 'x';
    else if (x < 5) g.px[y][x] = 'W';
    else if (x > 34) g.px[y][x] = 'x';
    else if (spr_hash(x * 3 + y * 7) > 0.92) g.px[y][x] = 'x';
  }
  spr_rect(g, 3, 19, 34, 1, 'W');
  for (const bx of [8, 29]) { spr_rect(g, bx, 19, 3, 15, 'I'); spr_rect(g, bx, 19, 1, 15, 'i'); spr_rect(g, bx + 2, 19, 1, 15, 'J'); }
  for (const [x, y] of [[3, 30], [34, 30]]) { spr_rect(g, x, y, 3, 4, 'V'); spr_set(g, x, y, 'U'); }
  spr_rect(g, 16, 19, 8, 7, 'V'); spr_rect(g, 16, 19, 8, 1, 'U'); spr_rect(g, 16, 19, 1, 7, 'U'); spr_rect(g, 23, 20, 1, 6, 'u');
  spr_rect(g, 19, 21, 2, 2, 'm'); spr_set(g, 19, 23, 'm'); spr_set(g, 20, 23, 'm'); spr_set(g, 19, 24, 'm');
}
function spr_chest(open) {
  const g = spr_grid(40, 36);
  spr_chestBody(g);
  if (!open) {
    // domed lid y 8..18
    spr_each(g, (x, y) => {
      if (y < 8 || y > 18 || x < 3 || x > 36) return null;
      const arch = y >= 11 || Math.abs(x - 19.5) < 14 + (y - 8) * 1.2;
      if (!arch) return null;
      if (y === 18) return 'x';
      if (y <= 9) return 'W';
      return (y - 8) % 4 === 3 ? 'x' : x < 6 ? 'W' : 'w';
    });
    for (const bx of [8, 29]) { spr_rect(g, bx, 8, 3, 11, 'I'); spr_rect(g, bx, 8, 1, 11, 'i'); spr_rect(g, bx + 2, 8, 1, 11, 'J'); }
    spr_rect(g, 17, 14, 6, 5, 'V'); spr_rect(g, 17, 14, 6, 1, 'U'); spr_rect(g, 22, 14, 1, 5, 'u');
    spr_rect(g, 19, 18, 2, 2, 'U');
  } else {
    // lid thrown back: its underside shows as a short dark panel, interior glows
    spr_each(g, (x, y) => {
      if (y < 1 || y > 9) return null;
      const inset = Math.round((9 - y) * 0.35);
      if (x < 3 + inset || x > 36 - inset) return null;
      if (y === 1) return 'W';
      return (x - inset) % 6 === 0 ? 'X' : 'x';
    });
    for (const bx of [8, 29]) spr_rect(g, bx, 2, 3, 8, 'J');
    spr_rect(g, 3, 10, 34, 9, 'm');
    spr_rect(g, 3, 10, 34, 1, 'W'); spr_rect(g, 3, 10, 1, 9, 'w'); spr_rect(g, 36, 10, 1, 9, 'x');
    spr_rect(g, 4, 11, 32, 2, 'n');
  }
  spr_outline(g, false);
  const s = spr_done(g, { ...SPR_WOOD, ...SPR_GOLD, I: '#8a8794', i: '#b6b2c0', J: '#45424e', m: '#120a0c', n: '#2a1610' });
  if (open) s.mouth = { x: 4, y: 11, w: 32, h: 8 }; else s.seam = { y: 18, x0: 4, x1: 35, key: { x: 19, y: 21 } };
  return s;
}

function spr_weapons() {
  return { wpn_dagger: spr_dagger(), wpn_club: spr_club(), wpn_axe: spr_axe(), wpn_spear: spr_spear(),
    wpn_hammer: spr_hammer(), wpn_staff: spr_staff(),
    wpn_pickaxe: spr_pickaxe(), wpn_windknife: spr_windknife(), wpn_rapier: spr_rapier(), wpn_diceblade: spr_diceblade(),
    wpn_greatsword: spr_greatsword(), wpn_scythe: spr_scythe(), wpn_midas: spr_midas(), wpn_shadowfang: spr_shadowfang(),
    myth_starfall: spr_starfall(), myth_void: spr_voidscythe(), myth_lance: spr_lance(), myth_dragonfang: spr_dragonfang(),
    wpn_kitchenknife: spr_kitchenknife(), wpn_stonehammer: spr_stonehammer(), wpn_mace: spr_mace(), wpn_whip: spr_whip(),
    wpn_twindagger: spr_twindagger(), wpn_saber: spr_saber(), wpn_aegis: spr_aegis(), wpn_jewelaxe: spr_jewelaxe(),
    wpn_katana: spr_katana(), wpn_bastion: spr_bastion(), wpn_titanmaul: spr_titanmaul(), wpn_demonbane: spr_demonbane(),
    myth_genesis: spr_genesis(), myth_chrono: spr_chrono(),
    fist: spr_fist(), chest: spr_chest(false), chest_open: spr_chest(true) };
}

// ---------------------------------------------------------------- monsters
const SPR_SLIME = ['A', 'B', 'C', 'D'];

function spr_slime(w, h, pal, crown) {
  const g = spr_grid(w, h);
  const cx = w / 2, top = crown ? 9 : 2, base = h - 1;
  const rx = w / 2 - 1, ry = (base - top);
  spr_ball(g, cx, base, rx, ry, SPR_SLIME, (x, y) => y < base);
  // drips along the bottom edge
  for (let x = 3; x < w - 3; x += 5) spr_set(g, x, base, 'D');
  // eyes and highlight
  const ey = Math.round(base - ry * 0.45), es = Math.max(1, Math.round(w / 14));
  for (const sx of [-1, 1]) {
    const ex = Math.round(cx + sx * w * 0.17);
    spr_rect(g, ex - es, ey - es, es * 2, es * 2 + 1, 'e');
    spr_set(g, ex - es, ey - es, 'w');
    if (crown) spr_line(g, ex - es - 1, ey - es - 2 - (sx < 0 ? 0 : 0), ex + es, ey - es - 1 + (sx < 0 ? 1 : -1) * 0, 'e');
  }
  spr_rect(g, Math.round(cx) - 1, ey + es + 2, 3, 1, 'e');
  spr_rect(g, Math.round(cx - rx * 0.55), Math.round(base - ry * 0.75), 2, 1, 'A');
  spr_set(g, Math.round(cx - rx * 0.62), Math.round(base - ry * 0.6), 'A');
  if (crown) {
    const cw = Math.round(w * 0.42), x0 = Math.round(cx - cw / 2), y0 = top - 7;
    spr_rect(g, x0, y0 + 4, cw, 4, 'V');
    spr_rect(g, x0, y0 + 4, cw, 1, 'U');
    for (let i = 0; i < 5; i++) {
      const px = x0 + Math.round(i * (cw - 1) / 4);
      spr_line(g, px, y0, px, y0 + 4, 'U');
      if (i % 2 === 0) spr_set(g, px, y0 - 1, 'U');
    }
    spr_set(g, Math.round(cx), y0 + 5, 'J'); spr_set(g, x0 + 2, y0 + 5, 'j'); spr_set(g, x0 + cw - 3, y0 + 5, 'j');
    spr_rect(g, x0, y0 + 7, cw, 1, 'u');
  }
  spr_outline(g, false);
  return spr_done(g, pal);
}

function spr_bat(w, h, pal, lord) {
  const g = spr_grid(w, h);
  const cx = w / 2, cy = h * 0.45;
  const s = w / 34;
  // left wing as a scalloped polygon, mirrored later
  const wing = [[cx - 3 * s, cy - 3 * s], [cx - 9 * s, cy - 9 * s], [cx - 14 * s, cy - 8 * s], [2, cy - 4 * s],
    [0.5, cy + 3 * s], [3.5 * s, cy + 1 * s], [5 * s, cy + 6 * s], [8.5 * s, cy + 2.5 * s], [10.5 * s, cy + 7 * s],
    [cx - 3.5 * s, cy + 3 * s]];
  spr_poly(g, wing, (x, y) => (y < cy - 4 * s ? 'C' : 'D'));
  // wing bones
  spr_line(g, cx - 3 * s, cy - 2 * s, cx - 9 * s, cy - 8 * s, 'B');
  spr_line(g, cx - 9 * s, cy - 8 * s, 1.5, cy + 2 * s, 'B');
  spr_line(g, cx - 9 * s, cy - 8 * s, 5 * s, cy + 5 * s, 'B');
  spr_line(g, cx - 9 * s, cy - 8 * s, 10 * s, cy + 6 * s, 'B');
  // ear
  spr_poly(g, [[cx - 4 * s, cy - 4 * s], [cx - 4 * s, cy - 10 * s], [cx - 1 * s, cy - 5 * s]], 'B');
  spr_mirror(g);
  spr_ball(g, cx, cy + 1 * s, 5 * s, 6.5 * s, ['A', 'B', 'C', 'D']);
  // eyes + fangs
  const ey = Math.round(cy - 1 * s);
  for (const sx of [-1, 1]) {
    const ex = Math.round(cx - 0.5 + sx * 2 * s);
    spr_rect(g, ex - (lord ? 1 : 0), ey, lord ? 2 : 1, lord ? 2 : 1, 'e');
    spr_set(g, ex, ey + 4 * s, 'w');
    spr_set(g, ex, ey + 4 * s + 1, 'w');
  }
  if (lord) {
    // bone collar and a small dark crown
    for (let x = Math.round(cx - 4 * s); x <= Math.round(cx + 4 * s); x += 2) spr_set(g, x, Math.round(cy + 6 * s), 'w');
    spr_rect(g, Math.round(cx - 3 * s), Math.round(cy - 7 * s), Math.round(6 * s) + 1, 2, 'U');
    for (const dx of [-3, 0, 3]) spr_set(g, Math.round(cx + dx * s), Math.round(cy - 7 * s) - 1, 'U');
    spr_set(g, Math.round(cx), Math.round(cy - 6 * s), 'J');
  }
  spr_outline(g, false);
  return spr_done(g, pal);
}

function spr_skeleton(w, h, pal, king) {
  const g = spr_grid(w, h);
  const cx = w / 2, sk = king ? 8 : 6;
  const headY = king ? 15 : 8;
  if (king) {
    // tattered robe
    spr_poly(g, [[cx - 7, headY + 7], [cx + 7, headY + 7], [cx + 16, h - 1], [cx + 9, h - 3], [cx + 4, h - 1],
      [cx - 2, h - 3], [cx - 8, h - 1], [cx - 14, h - 2], [cx - 16, h - 1]],
    (x, y) => (x < cx - 3 ? 'R' : x > cx + 5 ? 'r' : 'Q'));
    spr_rect(g, Math.round(cx) - 1, headY + 8, 3, h - headY - 12, 'r');
    // staff with glowing orb
    spr_line(g, 5, 10, 5, h - 2, 'k');
    spr_line(g, 4, 10, 4, h - 2, 'K');
    spr_ball(g, 4.5, 6.5, 4, 4, ['W', 'G', 'g', 'g']);
    // skeletal hand on staff
    spr_poly(g, [[cx - 7, headY + 7], [cx - 3, headY + 9], [8, headY + 16], [6, headY + 13]], 'R');
    spr_rect(g, 4, headY + 13, 4, 3, 'B');
  } else {
    // spine, ribs, pelvis, legs, arms
    spr_line(g, cx - 0.5, headY + 6, cx - 0.5, headY + 18, 'C');
    for (let i = 0; i < 4; i++) {
      const y = headY + 8 + i * 2, rw = 5 - (i === 3 ? 1 : 0);
      spr_line(g, cx - rw, y, cx + rw - 1, y, i % 2 ? 'B' : 'A');
    }
    spr_rect(g, Math.round(cx - 4), headY + 18, 8, 2, 'B');
    spr_line(g, cx - 3, headY + 20, cx - 4, h - 2, 'B');
    spr_line(g, cx + 2, headY + 20, cx + 3, h - 2, 'C');
    spr_rect(g, Math.round(cx - 6), h - 2, 3, 1, 'B');
    spr_rect(g, Math.round(cx + 2), h - 2, 3, 1, 'C');
    spr_line(g, cx - 6, headY + 8, cx - 8, headY + 17, 'B');
    spr_line(g, cx + 5, headY + 8, cx + 7, headY + 15, 'C');
    // rusty sword in the right hand, pointing up
    spr_line(g, cx + 8, headY + 15, cx + 8, headY - 3, 'S');
    spr_line(g, cx + 6, headY + 12, cx + 10, headY + 12, 'K');
  }
  // skull
  spr_ball(g, cx - 0.5, headY, sk, sk * 0.95, ['A', 'A', 'B', 'C']);
  spr_rect(g, Math.round(cx - sk * 0.55), headY + Math.round(sk * 0.6), Math.round(sk * 1.1), Math.round(sk * 0.45), 'B');
  for (const sx of [-1, 1]) {
    const ex = Math.round(cx - 0.5 + sx * sk * 0.42 - (sx < 0 ? 1 : 0));
    spr_rect(g, ex - (king ? 1 : 0), headY - 1, king ? 3 : 2, 2 + (king ? 1 : 0), 'e');
    spr_set(g, ex, headY, 'E');
  }
  spr_set(g, Math.round(cx - 0.5), headY + Math.round(sk * 0.45), 'e');
  for (let x = Math.round(cx - sk * 0.45); x < Math.round(cx + sk * 0.5); x += 2) spr_set(g, x, headY + Math.round(sk * 0.8), 'e');
  if (king) {
    const y0 = headY - sk - 4;
    spr_rect(g, Math.round(cx - 6), y0 + 3, 12, 3, 'V');
    spr_rect(g, Math.round(cx - 6), y0 + 3, 12, 1, 'U');
    for (const dx of [-6, -3, 0, 3, 5]) spr_line(g, Math.round(cx + dx), y0, Math.round(cx + dx), y0 + 3, 'U');
    spr_set(g, Math.round(cx), y0 + 4, 'J');
  }
  spr_outline(g, false);
  return spr_done(g, pal);
}

function spr_golem(w, h, pal, giant) {
  const g = spr_grid(w, h);
  const cx = w / 2, sh = ['A', 'B', 'C', 'D'];
  const u = w / 32;
  // legs
  spr_rect(g, Math.round(cx - 9 * u), Math.round(h - 8 * u), Math.round(6 * u), Math.round(8 * u), 'C');
  spr_rect(g, Math.round(cx + 3 * u), Math.round(h - 8 * u), Math.round(6 * u), Math.round(8 * u), 'D');
  // torso boulder
  spr_ball(g, cx, h * 0.52, 11 * u, 10 * u, sh);
  // shoulders + arms (big fists)
  for (const sx of [-1, 1]) {
    spr_ball(g, cx + sx * 11 * u, h * 0.36, 5 * u, 4.5 * u, sh);
    spr_ball(g, cx + sx * 13 * u, h * 0.6, 4 * u, 6 * u, sx < 0 ? sh : ['B', 'C', 'C', 'D']);
    spr_ball(g, cx + sx * 13 * u, h * 0.8, 4.5 * u, 3.8 * u, sh);
  }
  // head
  spr_ball(g, cx, h * 0.2, 6 * u, 5 * u, sh);
  // glowing eyes
  for (const sx of [-1, 1]) spr_rect(g, Math.round(cx + sx * 2.5 * u - (sx < 0 ? 1 : 0) - u * 0.5), Math.round(h * 0.2), Math.round(2 * u), Math.max(1, Math.round(u)), 'Y');
  // lava cracks
  const cracks = giant ? 14 : 5;
  for (let i = 0; i < cracks; i++) {
    let x = cx + (spr_hash(i * 3 + 1) - 0.5) * 18 * u, y = h * (0.35 + spr_hash(i * 5 + 2) * 0.35);
    for (let k = 0; k < 4 + (giant ? 3 : 0); k++) {
      if (spr_get(g, Math.round(x), Math.round(y)) !== '.') spr_set(g, x, y, k === 0 ? 'Y' : 'L');
      x += spr_hash(i * 11 + k) > 0.5 ? 1 : -1; y += 1;
    }
  }
  if (giant) {
    // molten core and crown of fire on the head
    spr_ball(g, cx, h * 0.5, 3.5 * u, 3.5 * u, ['W', 'Y', 'Y', 'L']);
    for (let i = -2; i <= 2; i++) spr_line(g, cx + i * 2 * u, h * 0.2 - 4 * u, cx + i * 2 * u, h * 0.2 - (6 + (i % 2 ? 1 : 3)) * u, i % 2 ? 'L' : 'Y');
  }
  spr_outline(g, false);
  return spr_done(g, pal);
}

function spr_demon(w, h, pal, lord) {
  const g = spr_grid(w, h);
  const cx = w / 2, u = w / 30;
  const sh = ['A', 'B', 'C', 'D'];
  // bat wings behind
  const ww = lord ? 1.25 : 1;
  const wing = [[cx - 3 * u, h * 0.4], [cx - 10 * u * ww, h * 0.08], [cx - 15 * u * ww, h * 0.18], [0.5, h * 0.5],
    [cx - 12 * u * ww, h * 0.42], [cx - 10 * u * ww, h * 0.62], [cx - 7 * u, h * 0.5], [cx - 4 * u, h * 0.62]];
  spr_poly(g, wing, (x, y) => (y < h * 0.25 ? 'm' : 'n'));
  spr_line(g, cx - 3 * u, h * 0.4, cx - 10 * u * ww, h * 0.08, 'm');
  spr_line(g, cx - 10 * u * ww, h * 0.08, cx - 12 * u * ww, h * 0.42, 'm');
  spr_line(g, cx - 10 * u * ww, h * 0.08, cx - 10 * u * ww, h * 0.62, 'm');
  spr_mirror(g);
  if (lord) {
    // cape
    spr_poly(g, [[cx - 7 * u, h * 0.35], [cx + 7 * u, h * 0.35], [cx + 12 * u, h - 1], [cx - 12 * u, h - 1]],
      (x, y) => (x < cx ? 'n' : 'p'));
  }
  // tail
  if (!lord) {
    spr_line(g, cx + 4 * u, h * 0.8, cx + 11 * u, h * 0.86, 'C');
    spr_line(g, cx + 11 * u, h * 0.86, cx + 12 * u, h * 0.72, 'C');
    spr_poly(g, [[cx + 10.5 * u, h * 0.72], [cx + 14 * u, h * 0.7], [cx + 12 * u, h * 0.64]], 'B');
  }
  // legs
  spr_rect(g, Math.round(cx - 4 * u), Math.round(h * 0.78), Math.round(3 * u), Math.round(h * 0.22), 'C');
  spr_rect(g, Math.round(cx + 1 * u), Math.round(h * 0.78), Math.round(3 * u), Math.round(h * 0.22), 'D');
  // body
  spr_ball(g, cx, h * 0.62, 6.5 * u, 7 * u, sh);
  if (lord) {
    // dark armour plates + belt
    spr_ball(g, cx, h * 0.58, 6 * u, 5.5 * u, ['a', 'a', 'b', 'c']);
    spr_rect(g, Math.round(cx - 6 * u), Math.round(h * 0.7), Math.round(12 * u), 2, 'U');
    spr_set(g, Math.round(cx), Math.round(h * 0.7), 'J');
    for (const sx of [-1, 1]) {
      spr_poly(g, [[cx + sx * 5 * u, h * 0.46], [cx + sx * 9.5 * u, h * 0.44], [cx + sx * 11 * u, h * 0.33]], 'h');
      spr_ball(g, cx + sx * 7.5 * u, h * 0.48, 3.2 * u, 2.4 * u, ['a', 'a', 'b', 'c']);
      spr_line(g, cx + sx * 5 * u, h * 0.5, cx + sx * 10 * u, h * 0.5, 'R');
    }
  }
  // arms with claws
  for (const sx of [-1, 1]) {
    spr_line(g, cx + sx * 6 * u, h * 0.52, cx + sx * 9 * u, h * 0.72, sx < 0 ? 'B' : 'C');
    spr_line(g, cx + sx * 6.5 * u, h * 0.52, cx + sx * 9.5 * u, h * 0.72, sx < 0 ? 'B' : 'C');
    spr_set(g, cx + sx * 9 * u, h * 0.72 + 2, 'w'); spr_set(g, cx + sx * 10 * u, h * 0.72 + 1, 'w');
  }
  // head + horns
  const hy = h * (lord ? 0.3 : 0.32);
  for (const sx of [-1, 1]) {
    const hx = cx + sx * 3.5 * u;
    const tip = [cx + sx * (lord ? 11 : 7) * u, hy - (lord ? 12 : 9) * u];
    spr_poly(g, [[hx - 1.5 * u, hy - 1.5 * u], [hx + 1.5 * u, hy - 2.5 * u], [tip[0], tip[1]]], sx < 0 ? 'h' : 'k');
    if (lord) spr_poly(g, [[hx - 1 * u, hy - 3 * u], [hx + 2 * u, hy - 3.5 * u], [cx + sx * 13 * u, hy - 3 * u]], sx < 0 ? 'h' : 'k');
  }
  spr_ball(g, cx, hy, 5 * u, 4.6 * u, sh);
  for (const sx of [-1, 1]) {
    const ex = Math.round(cx + sx * 2 * u - (sx < 0 ? 1 : 0));
    spr_rect(g, ex - (lord ? 1 : 0), Math.round(hy), lord ? 3 : 2, lord ? 2 : 1, 'Y');
    if (lord) spr_set(g, ex + (sx < 0 ? 0 : 1), Math.round(hy) - 1, 'e');
  }
  for (let x = Math.round(cx - 2 * u); x <= Math.round(cx + 2 * u); x++) spr_set(g, x, Math.round(hy + 2.5 * u), (x % 2) ? 'w' : 'e');
  if (lord) {
    const y0 = Math.round(hy - 7 * u);
    spr_rect(g, Math.round(cx - 3.5 * u), y0 + 2, Math.round(7 * u), 2, 'U');
    for (const dx of [-3, -1, 1, 3]) spr_line(g, Math.round(cx + dx * u), y0 - (dx === -1 || dx === 1 ? 2 : 0), Math.round(cx + dx * u), y0 + 2, 'U');
    spr_set(g, Math.round(cx), y0 + 2, 'J');
  }
  spr_outline(g, false);
  return spr_done(g, pal);
}

function spr_monsters() {
  const out = {};
  const slimeG = { A: '#e0ffb8', B: '#8ee05a', C: '#4fae3a', D: '#2d6e2a', e: '#141018', w: '#ffffff' };
  out.mob1 = spr_slime(28, 20, slimeG, false);
  out.boss1 = spr_slime(54, 48, { A: '#ffd8f0', B: '#ff7ac8', C: '#c83a9a', D: '#7a1f62', e: '#141018', w: '#ffffff',
    ...SPR_GOLD, J: '#ff3a5a', j: '#4ab8ff' }, true);

  const batP = { A: '#c8a0ff', B: '#8a5ad0', C: '#5e3a9a', D: '#3a2266', e: '#ff3a3a', w: '#ffffff' };
  out.mob2 = spr_bat(34, 22, batP, false);
  out.boss2 = spr_bat(64, 40, { A: '#ff8a9a', B: '#c8324a', C: '#7a1a30', D: '#3e0c1c', e: '#ffe84a', w: '#fff4dc',
    ...SPR_GOLD, J: '#4affc8' }, true);

  const bone = { A: '#fffbe8', B: '#e0d6b8', C: '#a89a78', e: '#141018', E: '#ff4a3a', S: '#8a7a6a', K: '#5a4a3a' };
  out.mob3 = spr_skeleton(22, 34, bone, false);
  out.boss3 = spr_skeleton(46, 60, { ...bone, E: '#6affc8', Q: '#6a3aa0', R: '#4a2478', r: '#2e1650',
    K: '#7a5a3a', k: '#4a3420', W: '#ffffff', G: '#8affd8', g: '#2ac89a', ...SPR_GOLD, J: '#6affc8' }, true);

  const stone = { A: '#b8b0a8', B: '#8f877f', C: '#6a625c', D: '#45403c', Y: '#ffd23a', L: '#ff7a1f', W: '#fff6c0' };
  out.mob4 = spr_golem(32, 32, stone, false);
  out.boss4 = spr_golem(58, 56, { A: '#7a6a66', B: '#5a4a48', C: '#3e3232', D: '#261e20', Y: '#ffd23a', L: '#ff5a1a', W: '#fff6c0' }, true);

  const imp = { A: '#ff9a8a', B: '#e0483c', C: '#a82630', D: '#661624', m: '#6a1e3a', n: '#3e0e22',
    h: '#e8dcc0', k: '#9a8a70', Y: '#ffe84a', e: '#141018', w: '#fff4dc' };
  out.mob5 = spr_demon(30, 32, imp, false);
  out.boss5 = spr_demon(64, 64, { ...imp, A: '#b07ae8', B: '#7a34b8', C: '#4e1a84', D: '#2e0e52', m: '#b02a4e', n: '#5a0c28',
    p: '#3a0818', a: '#4a4258', b: '#2e2838', c: '#1c1824', R: '#d8283a', Y: '#ff4a3a', e: '#ffe84a', h: '#e8dcf0', k: '#9a88aa',
    ...SPR_GOLD, J: '#ff3a3a' }, true);
  return out;
}

// ---------------------------------------------------------------- forge
function spr_anvil() {
  const g = spr_grid(44, 26);
  // face + horn
  spr_poly(g, [[0, 3], [10, 2], [12, 0], [40, 0], [40, 6], [30, 8], [14, 8], [6, 6]], (x, y) => (y === 0 ? 'A' : y < 3 ? 'B' : 'C'));
  spr_rect(g, 38, 0, 5, 6, 'C'); spr_rect(g, 38, 0, 5, 1, 'B');
  // waist
  spr_poly(g, [[16, 8], [30, 8], [27, 17], [19, 17]], (x) => (x < 21 ? 'C' : 'D'));
  // base
  spr_poly(g, [[12, 17], [34, 17], [38, 25], [8, 25]], (x, y) => (y === 17 ? 'B' : x < 18 ? 'C' : 'D'));
  spr_line(g, 13, 0, 36, 0, 'W');
  spr_outline(g, false);
  return spr_done(g, { W: '#cfd3dc', A: '#9aa0ae', B: '#6e7482', C: '#4a4f5c', D: '#2e313c' });
}

function spr_furnace() {
  const g = spr_grid(48, 46);
  spr_each(g, (x, y) => {
    const row = Math.floor(y / 4), off = row % 2 ? 3 : 0;
    const arch = x >= 2 && x <= 45 && (y >= 8 || Math.hypot(x - 23.5, y - 14) < 21.5);
    if (!arch) return null;
    if (y % 4 === 3 || (x + off) % 6 === 5) return 'D';
    return (row + Math.floor((x + off) / 6)) % 3 === 0 ? 'B' : 'C';
  });
  // mouth
  spr_each(g, (x, y) => ((y >= 22 && y <= 41 && x >= 12 && x <= 35) || Math.hypot(x - 23.5, y - 22) < 12 ? (y > 38 ? 'E' : 'm') : null));
  spr_rect(g, 0, 41, 48, 5, 'A'); spr_rect(g, 0, 41, 48, 1, 'W');
  spr_outline(g, false);
  const s = spr_done(g, { W: '#8a7e76', A: '#5e544e', B: '#4a3c3a', C: '#3a2e2e', D: '#241c1e', m: '#120a0c', E: '#2a120c' });
  s.hole = { x: 12, y: 12, w: 24, h: 29 };
  return s;
}

function spr_tileWall() {
  const g = spr_grid(16, 16);
  spr_each(g, (x, y) => {
    const row = Math.floor(y / 8), off = row % 2 ? 8 : 0;
    if (y % 8 === 7 || (x + off) % 16 === 15) return 'D';
    if (y % 8 === 0 || (x + off) % 16 === 0) return 'B';
    return spr_hash(x * 17 + y * 31) > 0.86 ? 'D' : 'C';
  });
  return spr_done(g, { B: '#3e3440', C: '#2e2632', D: '#1e1822' });
}
function spr_tileFloor() {
  const g = spr_grid(16, 16);
  spr_each(g, (x, y) => {
    if (y === 0) return 'B';
    if (y % 8 === 7 || ((x + (y < 8 ? 0 : 6)) % 12 === 11)) return 'D';
    return spr_hash(x * 7 + y * 13) > 0.9 ? 'B' : 'C';
  });
  return spr_done(g, { B: '#4a3a34', C: '#34282a', D: '#1e1618' });
}

export const SPRITES = Object.assign({}, spr_swords(), spr_weapons(), spr_monsters(), {
  anvil: spr_anvil(), furnace: spr_furnace(), tile_wall: spr_tileWall(), tile_floor: spr_tileFloor(),
});

// One normal monster and one boss per 10-stage zone.
export const MONSTERS = [
  { mob: { id: 'mob1', name: '초록 슬라임' }, boss: { id: 'boss1', name: '슬라임 여왕' } },
  { mob: { id: 'mob2', name: '동굴 박쥐' }, boss: { id: 'boss2', name: '흡혈 박쥐 군주' } },
  { mob: { id: 'mob3', name: '해골 병사' }, boss: { id: 'boss3', name: '해골 왕' } },
  { mob: { id: 'mob4', name: '바위 골렘' }, boss: { id: 'boss4', name: '용암 거인' } },
  { mob: { id: 'mob5', name: '꼬마 악마' }, boss: { id: 'boss5', name: '마왕' } },
];

export function monsterZone(stage) { return Math.max(1, Math.min(MONSTERS.length, Math.ceil(stage / 10))); }
export function monsterSpriteId(stage, isBoss) {
  const z = MONSTERS[monsterZone(stage) - 1];
  return isBoss ? z.boss.id : z.mob.id;
}
