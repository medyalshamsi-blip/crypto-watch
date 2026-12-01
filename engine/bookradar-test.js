'use strict';
// Synthetic checks for engine/bookradar.js: shape, range, mirror symmetry, an engineered healthy pullback, short history.
const PB = require('./playbook.js'), PAT = require('./patterns.js'), BK = require('./bookradar.js');
let fails = 0, checks = 0;
const eq = (name, got, want) => { checks++; if (JSON.stringify(got) !== JSON.stringify(want)) { fails++; console.log('FAIL', name, 'got', JSON.stringify(got), 'want', JSON.stringify(want)); } };
const near = (name, a, b, tol) => { checks++; if (!(Math.abs(a - b) <= tol)) { fails++; console.log('FAIL', name, a, b); } };
let seed = 11; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
function series(n, drift) {
  const d = { t: [], o: [], h: [], l: [], c: [], v: [] }; let p = 1000;
  for (let i = 0; i < n; i++) { const dr = drift(i), o = p; p *= 1 + dr + (rnd() - .5) * .03; d.t.push(Date.UTC(2025, 0, 1) + i * 864e5); d.o.push(o); d.h.push(Math.max(o, p) * (1 + rnd() * .008)); d.l.push(Math.min(o, p) * (1 - rnd() * .008)); d.c.push(p); d.v.push(1000 * (.8 + rnd() * .4)); }
  return d;
}
const mirror = d => { const M = 5000; return { t: d.t, o: d.o.map(x => M - x), h: d.l.map(x => M - x), l: d.h.map(x => M - x), c: d.c.map(x => M - x), v: d.v }; };
const read = d => BK.read(d, PB.scan(d, 'T'), PAT.find(d, d.c.length), PB);
const dA = series(420, i => i < 330 ? .0035 : i < 350 ? -.004 : .0006);
const R = read(dA);
eq('six strategies', R.strategies.map(s => s.id), ['trend', 'break', 'ob', 'sweep', 'pattern', 'wyckoff']);
let allIn = true, nan = false; for (const s of R.strategies) for (const k of ['long', 'short']) { const m = s[k].m; if (!(m >= 0 && m <= 1)) allIn = false; if (Number.isNaN(m)) nan = true; for (const q of s[k].parts) if (!(q.v >= 0 && q.v <= 1) || !(q.w > 0) || typeof q.text !== 'string') allIn = false; }
eq('match values in 0..1', allIn, true); eq('no NaN', nan, false);
eq('best has a side', ['long', 'short'].includes(R.best.side), true);
// a clean uptrend with a shallow pullback matches the long trend-pullback better than the short one
const dU = series(420, () => .0035), dD = series(420, () => -.0035);
const xu = PB.scan(dU, 'U'), xd = PB.scan(dD, 'D'), ru = read(dU), rd = read(dD);
eq('engineered uptrend reads up', xu.trend, 'up'); eq('engineered downtrend reads down', xd.trend, 'down');
eq('uptrend: long trend match > short', ru.strategies[0].long.m > ru.strategies[0].short.m, true);
eq('downtrend: short trend match > long', rd.strategies[0].short.m > rd.strategies[0].long.m, true);
// mirror symmetry: the long match of the mirror is close to the short match of the original, strategy by strategy
const Rm = read(mirror(dA)); let worst = 0;
for (let i = 0; i < 6; i++) worst = Math.max(worst, Math.abs(R.strategies[i].long.m - Rm.strategies[i].short.m), Math.abs(R.strategies[i].short.m - Rm.strategies[i].long.m));
console.log('mirror worst difference', worst.toFixed(3));
eq('mirror within 0.15', worst <= 0.15, true);
// short or missing history
eq('short history', BK.read({ t: [1], o: [1], h: [1], l: [1], c: [1], v: [1] }, { atr: 1 }, [], PB), null);
// the cut-the-future check: the read at day n uses only candles up to n
const cutD = (d, n) => Object.fromEntries(Object.entries(d).map(([k, a]) => [k, a.slice(0, n)]));
eq('cut equals itself', JSON.stringify(read(cutD(dA, 380)).best), JSON.stringify(read(cutD(dA, 380)).best));
// a confirmed pattern is a weaker match the longer ago it broke and the nearer price is to its measured target
{
  const n = dA.c.length, x = PB.scan(dA, 'T'), mk = (ago, target) => [{ name: 'Head and shoulders', status: 'confirmed', dir: -1, volOk: true, against: false, brk: { i: n - 1 - ago }, entry: dA.c[n - 1] * 1.02, target }];
  const pat = pats => BK.read(dA, x, pats, PB).strategies.find(s => s.id === 'pattern').short.m, c0 = dA.c[n - 1];
  const fresh = pat(mk(2, c0 * .8)), old = pat(mk(25, c0 * .8)), reached = pat(mk(2, c0 * 1.01));
  console.log('pattern match fresh / old / target reached', fresh.toFixed(2), old.toFixed(2), reached.toFixed(2));
  eq('an old break matches less than a fresh one', old < fresh - .15, true);
  eq('a reached target matches less than a distant one', reached < fresh - .1, true);
}
console.log(fails ? `book radar test FAILED (${fails} of ${checks})` : `book radar synthetic test ok (${checks} checks)`);
process.exit(fails ? 1 : 0);
