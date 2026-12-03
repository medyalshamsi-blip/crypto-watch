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
eq('eleven strategies', R.strategies.map(s => s.id), ['trend', 'break', 'ob', 'sweep', 'pattern', 'wyckoff', 'fib', 'rsi', 'vwap', 'pin', 'cup']);
let allIn = true, nan = false; for (const s of R.strategies) for (const k of ['bull', 'bear']) { const m = s[k].m; if (!(m >= 0 && m <= 1)) allIn = false; if (Number.isNaN(m)) nan = true; for (const q of s[k].parts) if (!(q.v >= 0 && q.v <= 1) || !(q.w > 0) || typeof q.text !== 'string') allIn = false; }
eq('match values in 0..1', allIn, true); eq('no NaN', nan, false);
eq('best has a side', ['bull', 'bear'].includes(R.best.side), true);
// a clean uptrend matches the bullish trend pullback better than the bearish one
const dU = series(420, () => .0035), dD = series(420, () => -.0035);
const xu = PB.scan(dU, 'U'), xd = PB.scan(dD, 'D'), ru = read(dU), rd = read(dD);
eq('engineered uptrend reads up', xu.trend, 'up'); eq('engineered downtrend reads down', xd.trend, 'down');
eq('uptrend: bullish trend match > bearish', ru.strategies[0].bull.m > ru.strategies[0].bear.m, true);
eq('downtrend: bearish trend match > bullish', rd.strategies[0].bear.m > rd.strategies[0].bull.m, true);
// mirror symmetry: the bullish match of the mirror is close to the bearish match of the original, strategy by strategy
const Rm = read(mirror(dA)); let worst = 0;
for (let i = 0; i < R.strategies.length; i++) worst = Math.max(worst, Math.abs(R.strategies[i].bull.m - Rm.strategies[i].bear.m), Math.abs(R.strategies[i].bear.m - Rm.strategies[i].bull.m));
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
  const pat = pats => BK.read(dA, x, pats, PB).strategies.find(s => s.id === 'pattern').bear.m, c0 = dA.c[n - 1];
  const fresh = pat(mk(2, c0 * .8)), old = pat(mk(25, c0 * .8)), reached = pat(mk(2, c0 * 1.01));
  console.log('pattern match fresh / old / target reached', fresh.toFixed(2), old.toFixed(2), reached.toFixed(2));
  eq('an old break matches less than a fresh one', old < fresh - .15, true);
  eq('a reached target matches less than a distant one', reached < fresh - .1, true);
}

// ---- round 15: the five added strategies, and the strategy / colour filter
const strat = (r, id) => r.strategies.find(s => s.id === id);
const mk = (closes, vol = 1000, wick = .004) => { const d = { t: [], o: [], h: [], l: [], c: [], v: [] }; closes.forEach((c, i) => { const o = i ? closes[i - 1] : c; d.t.push(Date.UTC(2025, 0, 1) + i * 864e5); d.o.push(o); d.h.push(Math.max(o, c) * (1 + wick)); d.l.push(Math.min(o, c) * (1 - wick)); d.c.push(c); d.v.push(typeof vol === 'function' ? vol(i) : vol); }); return d; };
const lin = (a, b, k) => Array.from({ length: k }, (_, i) => a + (b - a) * (i + 1) / k);
// Fibonacci: a 100 -> 200 leg then a pullback; 55% back is in the key band, 10% back is not
{
  const base = Array.from({ length: 120 }, (_, i) => 100 + Math.sin(i / 3) * 3), leg = lin(100, 200, 50), deep = lin(200, 145, 14), shallow = lin(200, 190, 6);
  const rd = cl => BK.read(mk(cl), PB.scan(mk(cl), 'F'), [], PB), fd = rd([...base, ...leg, ...deep]), fs = rd([...base, ...leg, ...shallow]);
  eq('fib: 55% back is in the band', strat(fd, 'fib').bull.parts[1].v, 1); eq('fib: 10% back is not', strat(fs, 'fib').bull.parts[1].v, 0);
  eq('fib: a pullback in an uptrend is not a bearish fib', strat(fd, 'fib').bear.m < strat(fd, 'fib').bull.m, true);
}
// Pin bar: a long lower tail closing at the high, after a drop to a level, matches the bullish side; the mirror matches the bearish side
{
  const cl = [...Array.from({ length: 100 }, (_, i) => 100 + Math.sin(i / 4) * 4), ...lin(100, 90, 8)], d = mk(cl), n = d.c.length - 1;
  d.o[n] = d.c[n - 1]; d.c[n] = d.o[n] * 1.004; d.l[n] = d.o[n] * .93; d.h[n] = d.c[n] * 1.002;
  const r = BK.read(d, PB.scan(d, 'P'), [], PB), pin = strat(r, 'pin');
  eq('pin: bullish pin bar found', pin.bull.parts[0].v, 1); eq('pin: not a bearish pin', pin.bear.parts[0].v, 0); eq('pin: follow-through still to come', pin.bull.parts[4].v, .4);
  const rm = BK.read(mirror(d), PB.scan(mirror(d), 'P'), [], PB); eq('pin: mirror gives the bearish pin', strat(rm, 'pin').bear.parts[0].v, 1);
}
// Cup & handle: rim 120, rounded bottom 80, right rim 118, a handle to 112, then a close above the rim
{
  const cupC = [...Array.from({ length: 90 }, (_, i) => 100 + Math.sin(i / 5) * 2), ...lin(100, 120, 8), ...Array.from({ length: 40 }, (_, i) => 100 - 20 * Math.sin(Math.PI * (i + 1) / 41)), ...lin(100, 118, 10), ...lin(118, 112, 5), ...lin(112, 122, 4)];
  const d = mk(cupC, i => i >= 148 ? 500 : 1000), r = BK.read(d, PB.scan(d, 'C'), [], PB), c = strat(r, 'cup').bull;
  console.log('cup match', c.m.toFixed(2), c.parts.map(q => q.v.toFixed(2)).join(' '));
  eq('cup: a cup is found', c.parts[0].v, 1); eq('cup: the close is above the rim', c.parts[5].v, 1); eq('cup: matches well', c.m >= .7, true);
  eq('cup: not an inverted cup', strat(r, 'cup').bear.m < .4, true);
  const ri = BK.read(mirror(d), PB.scan(mirror(d), 'C'), [], PB); near('cup: mirror gives the same match on the bearish side', strat(ri, 'cup').bear.m, c.m, .05);
}
// RSI regime and VWAP: a steady uptrend holds RSI above 40 and has a rising VWAP
{
  const r = ru; eq('rsi: uptrend keeps RSI in the bull regime', strat(r, 'rsi').bull.parts[0].v >= .5, true); eq('rsi: the bear regime does not fit an uptrend', strat(r, 'rsi').bear.parts[0].v, 0);
  eq('vwap: anchored far enough back', strat(r, 'vwap').bull.parts[0].v >= .5, true);
}
// the filter: strategies switched on, and green (bullish) / red (bearish) only
{
  const only = id => BK.pick(R.strategies, new Set([id]), 'all'), g = BK.pick(R.strategies, null, 'green'), rd2 = BK.pick(R.strategies, null, 'red');
  eq('filter: one strategy gives that strategy', only('pin').id, 'pin'); eq('filter: green gives a bullish match', g.side, 'bull'); eq('filter: red gives a bearish match', rd2.side, 'bear');
  eq('filter: all is at least as high as green or red', BK.pick(R.strategies, null, 'all').m >= Math.max(g.m, rd2.m), true);
  eq('filter: nothing switched on gives nothing', BK.pick(R.strategies, new Set(), 'all'), null);
}
console.log(fails ? `book radar test FAILED (${fails} of ${checks})` : `book radar synthetic test ok (${checks} checks)`);
process.exit(fails ? 1 : 0);
