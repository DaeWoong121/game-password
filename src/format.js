// Korean big-number units (만, 억, 조, ...) for gold and attack.
const UNITS = [[1e48, '극'], [1e44, '재'], [1e40, '정'], [1e36, '간'], [1e32, '구'], [1e28, '양'], [1e24, '자'], [1e20, '해'], [1e16, '경'], [1e12, '조'], [1e8, '억'], [1e4, '만']];

export function formatNum(n) {
  if (Number.isNaN(n) || typeof n !== 'number') return '0';
  if (n === Infinity) return '∞';
  if (n === -Infinity) return '-∞';
  if (n < 0) { const s = formatNum(-n); return s === '0' ? '0' : '-' + s; }
  if (n < 1e4) return (Math.floor(n) + 0).toLocaleString('en-US');
  for (const [v, u] of UNITS) {
    if (n >= v) return (Math.floor(n / v * 10 + 1e-9) / 10).toString().replace(/\.0$/, '') + u;
  }
  return String(n);
}
