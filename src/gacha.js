// Gacha rolls and ticket prices (sword-forge's gacha.js without codex / gold shop).
import { RARITIES, RARITY_RANK, WEAPONS, PITY, ticketPrice, BARE_TICKET_PRICE, PACK_DISCOUNT } from './balance.js';

// The pity hit gives unique or better.
export const PITY_RARITY = 'unique';
// Rarity by cumulative rate from the top (mythic first); the last band is common.
// pityHit restricts to unique+, guaranteeRare to rare+ (rescaling r into that band).
export function rollRarity(rng, { pityHit = false, guaranteeRare = false } = {}) {
  const minIdx = pityHit ? RARITY_RANK[PITY_RARITY] : guaranteeRare ? RARITY_RANK.rare : 0;
  const total = RARITIES.slice(minIdx).reduce((a, r) => a + r.rate, 0);
  const r = rng() * (minIdx > 0 ? total : 1);
  let acc = 0;
  for (let i = RARITIES.length - 1; i > minIdx; i--) {
    acc += RARITIES[i].rate;
    if (r < acc) return RARITIES[i].id;
  }
  return RARITIES[minIdx].id;
}

export function pickWeapon(rarityId, rng) {
  const list = WEAPONS.filter((w) => w.rarity === rarityId);
  return list[Math.min(list.length - 1, Math.floor(rng() * list.length))];
}

// A 10-pull (10 tickets) gives 11 weapons: 10 + 1 bonus.
export function pullCount(n) { return n === 10 ? 11 : n; }

// Roll `n` tickets' worth of weapons (updates P.pity) -> weapon defs. A 10-pull's bonus
// weapon is at least rare if the other ten had no rare+.
export function rollWeapons(P, n, rng) {
  const count = pullCount(n), out = [];
  let rareSeen = false;
  for (let i = 0; i < count; i++) {
    const pityHit = P.pity >= PITY - 1;
    let rid = rollRarity(rng, { pityHit });
    if (n === 10 && i === count - 1 && !rareSeen && RARITY_RANK[rid] < RARITY_RANK.rare) {
      rid = rollRarity(rng, { pityHit, guaranteeRare: true });
    }
    if (RARITY_RANK[rid] >= RARITY_RANK.rare) rareSeen = true;
    P.pity = RARITY_RANK[rid] >= RARITY_RANK[PITY_RARITY] ? 0 : P.pity + 1;
    out.push(pickWeapon(rid, rng));
  }
  return out;
}

// Gold for n tickets: the sum of the next n unit prices; a 10-pack is PACK_DISCOUNT off.
// With no weapon and no ticket, a single ticket costs at most BARE_TICKET_PRICE.
export function ticketCost(P, n) {
  const bought = P.ticketsBought || 0;
  if (n === 1) {
    const p = ticketPrice(bought);
    return P.inv.length === 0 && P.tickets === 0 ? Math.min(p, BARE_TICKET_PRICE) : p;
  }
  let sum = 0;
  for (let i = 0; i < n; i++) sum += ticketPrice(bought + i);
  return n === 10 ? Math.round(sum * (1 - PACK_DISCOUNT)) : sum;
}
