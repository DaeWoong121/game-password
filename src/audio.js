// Generated 8-bit style sound effects with WebAudio. Off by default; the
// AudioContext is created on the first enable (which comes from a user click).
export function createAudio() {
  let ac = null, master = null, on = false, noiseBuf = null, lastHit = 0;

  function ensure() {
    if (ac) { if (ac.state === 'suspended') ac.resume(); return true; }
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AC) return false;
    ac = new AC();
    master = ac.createGain(); master.gain.value = 0.5; master.connect(ac.destination);
    noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return true;
  }

  // one oscillator note with a short attack and exponential release
  function tone(freq, start, dur, type = 'square', vol = 0.12, slideTo) {
    const t = ac.currentTime + start;
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master);
    o.start(t); o.stop(t + dur + 0.02);
  }

  function noise(start, dur, vol = 0.2, freq = 1200, freqTo = 200) {
    const t = ac.currentTime + start;
    const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = noiseBuf; f.type = 'lowpass';
    f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(freqTo, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(master);
    s.start(t); s.stop(t + dur + 0.02);
  }

  const play = {
    hit(crit, auto) {
      const now = ac.currentTime;
      if (auto && now - lastHit < 0.06) return; // keep fast auto attacks from buzzing
      lastHit = now;
      if (crit) { tone(520, 0, 0.09, 'square', 0.09, 180); noise(0, 0.07, 0.12, 4000, 800); }
      else tone(auto ? 260 : 330, 0, 0.05, 'square', auto ? 0.035 : 0.06, 120);
    },
    kill(isBoss) {
      if (isBoss) {
        [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, i * 0.1, i === 5 ? 0.5 : 0.12, 'square', 0.1));
        [262, 330, 392, 523].forEach((f, i) => tone(f, i * 0.15, 0.2, 'triangle', 0.12));
      } else { tone(988, 0, 0.06, 'square', 0.05); tone(1319, 0.06, 0.12, 'square', 0.05); }
    },
    success(lv) {
      const base = 262 * Math.pow(2, Math.min(lv, 30) / 18);
      const n = Math.min(8, 3 + Math.floor(lv / 4));
      const steps = [0, 4, 7, 12, 16, 19, 24, 28];
      for (let i = 0; i < n; i++) tone(base * Math.pow(2, steps[i] / 12), i * 0.055, i === n - 1 ? 0.35 : 0.1, 'square', 0.08);
      if (lv >= 15) tone(base * 4, n * 0.055, 0.5, 'triangle', 0.08);
    },
    down() { tone(330, 0, 0.12, 'sawtooth', 0.06, 220); tone(220, 0.12, 0.22, 'sawtooth', 0.06, 140); },
    destroy() {
      noise(0, 0.5, 0.35, 3000, 100);
      tone(140, 0, 0.45, 'sawtooth', 0.12, 40);
      noise(0.08, 0.3, 0.2, 6000, 600);
    },
    protect() { [1047, 1319, 1568, 2093].forEach((f, i) => tone(f, i * 0.04, 0.25, 'sine', 0.07)); },
    bossFail() { [392, 330, 262, 196].forEach((f, i) => tone(f, i * 0.12, 0.15, 'triangle', 0.1)); },
    boss() { tone(110, 0, 0.4, 'sawtooth', 0.1, 90); tone(165, 0.15, 0.4, 'sawtooth', 0.08, 130); },
    buy() { tone(784, 0, 0.05, 'square', 0.05); tone(1175, 0.05, 0.08, 'square', 0.05); },
    stage() { tone(523, 0, 0.08, 'triangle', 0.08); tone(784, 0.08, 0.14, 'triangle', 0.08); },
    // ---- gacha: chest lands, lid opens, a hit-stop riser, one reveal per weapon
    chestLand() { noise(0, 0.18, 0.25, 900, 120); tone(90, 0, 0.16, 'triangle', 0.14, 60); },
    chestOpen() { noise(0, 0.25, 0.12, 2500, 6000); tone(392, 0, 0.08, 'square', 0.05); tone(587, 0.06, 0.12, 'square', 0.05); },
    riser(dur, mythic) { // tension during the legend / mythic hit-stop
      tone(mythic ? 220 : 330, 0, dur, 'sawtooth', 0.05, mythic ? 1760 : 1320);
      tone(mythic ? 330 : 440, 0, dur, 'square', 0.03, mythic ? 2640 : 1760);
      noise(0, dur, 0.08, 800, 8000);
    },
    // rank: RARITIES index. i: position in an 11-pull (pops climb in pitch).
    // pop: 커먼~레어, chime: 에픽/유니크, fanfare: 레전드, bigger fanfare: 미스틱.
    reveal(rank, i = 0) {
      const up = Math.pow(2, Math.min(i, 10) / 24);
      if (rank <= 1) { tone(660 * up, 0, 0.05, 'square', rank ? 0.05 : 0.04, 990 * up); return; }
      if (rank === 2) { tone(880 * up, 0, 0.06, 'square', 0.06); tone(1319 * up, 0.05, 0.12, 'square', 0.05); tone(1760 * up, 0.1, 0.14, 'sine', 0.05); return; }
      if (rank <= 4) { // chime: bright arpeggio, unique longer and higher
        const base = rank === 3 ? 784 : 988, steps = rank === 3 ? [0, 4, 7, 12] : [0, 4, 7, 12, 16, 19];
        steps.forEach((s, k) => tone(base * Math.pow(2, s / 12), k * 0.06, k === steps.length - 1 ? 0.5 : 0.18, 'sine', 0.09));
        steps.forEach((s, k) => tone(base * 2 * Math.pow(2, s / 12), k * 0.06 + 0.02, 0.1, 'square', 0.025));
        if (rank === 4) noise(0, 0.4, 0.06, 6000, 12000);
        return;
      }
      if (rank === 5) { // legend fanfare
        [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, k) => tone(f, k * 0.09, k === 6 ? 0.7 : 0.12, 'square', 0.09));
        [131, 196, 262].forEach((f, k) => tone(f, k * 0.18, 0.3, 'triangle', 0.14));
        noise(0, 0.5, 0.12, 8000, 2000);
        return;
      }
      // mythic: bigger fanfare, a bass hit, then a shimmering run
      noise(0, 0.6, 0.3, 200, 60); tone(65, 0, 0.8, 'sawtooth', 0.16, 40);
      [523, 659, 784, 1047, 1319, 1568, 2093].forEach((f, k) => tone(f, 0.05 + k * 0.07, 0.14, 'square', 0.09));
      [1047, 1319, 1568, 2093].forEach((f, k) => tone(f, 0.6 + k * 0.02, 1.2, 'square', 0.05));
      [131, 165, 196, 262].forEach((f, k) => tone(f, 0.6 + k * 0.02, 1.2, 'triangle', 0.12));
      for (let k = 0; k < 12; k++) tone(2093 * Math.pow(2, (k % 6) / 6), 0.9 + k * 0.05, 0.08, 'sine', 0.04);
    },
    equip() { tone(523, 0, 0.06, 'square', 0.06); tone(1047, 0.05, 0.1, 'triangle', 0.08); noise(0, 0.08, 0.1, 6000, 2000); },
    sell() { tone(1319, 0, 0.05, 'square', 0.05); tone(1760, 0.05, 0.05, 'square', 0.05); tone(2093, 0.1, 0.12, 'square', 0.04); },
    jackpot() { // coin cascade
      [1319, 1568, 1760, 2093, 2637].forEach((f, i) => tone(f, i * 0.06, 0.1, 'square', 0.06));
      [1568, 2093, 2637].forEach((f, i) => tone(f, 0.34 + i * 0.05, 0.16, 'triangle', 0.07));
      noise(0, 0.3, 0.08, 7000, 3000);
    },
    ticket() { [880, 1175, 1568].forEach((f, k) => tone(f, k * 0.07, 0.12, 'square', 0.06)); },
    ending() { [523, 659, 784, 1047, 1319, 1568, 2093].forEach((f, i) => tone(f, i * 0.12, i === 6 ? 0.8 : 0.14, 'square', 0.08)); },
  };

  return {
    get on() { return on; },
    toggle() { on = !on; if (on && !ensure()) on = false; return on; },
    // sfx('hit', crit, auto) etc.; silent while off
    sfx(name, ...args) {
      if (!on || !ac || !play[name]) return;
      try { play[name](...args); } catch { /* audio is best-effort */ }
    },
  };
}
