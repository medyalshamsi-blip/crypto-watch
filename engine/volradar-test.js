'use strict';
// Synthetic checks for engine/volradar.js: engineered candles for every stage, then the "cut the future" check.
const VR = require('./volradar.js');
let fails = 0, checks = 0;
const eq = (name, got, want) => { checks++; if (JSON.stringify(got) !== JSON.stringify(want)) { fails++; console.log('FAIL', name, 'got', JSON.stringify(got), 'want', JSON.stringify(want)); } };
const T0 = Date.UTC(2026, 10, 2, 0, 0, 0);                 // an hour boundary
// n flat candles at price 100; base volume 1000 base units (= 100,000 USDT per candle), buy share 50%
function flat(n, vol = 1000) {
  const d = { t: [], o: [], h: [], l: [], c: [], v: [], tb: [] };
  for (let i = 0; i < n; i++) { d.t.push(T0 + i * 9e5); d.o.push(100); d.h.push(100.2); d.l.push(99.8); d.c.push(100); d.v.push(vol); d.tb.push(vol / 2); }
  return d;
}
// set candle i: open, close, buy volume, sell volume
function set(d, i, o, c, buy, sell) { d.o[i] = o; d.c[i] = c; d.h[i] = Math.max(o, c) * 1.001; d.l[i] = Math.min(o, c) * .999; d.tb[i] = buy; d.v[i] = buy + sell; }
const cut = (d, n) => Object.fromEntries(Object.entries(d).map(([k, a]) => [k, a.slice(0, n)]));
const scan = (d, n = d.t.length) => VR.scan(d, n);

// S1 no event below 2.5x (2.4x buy), event at 2.5x
{ const d = flat(60); set(d, 40, 100, 100, 500 * 2.4, 500); eq('S1 below', VR.events(d, 60).length, 0);
  set(d, 40, 100, 100, 500 * 2.6, 500); const e = VR.events(d, 60); eq('S1 at 2.6x', e.length, 1); eq('S1 kind', e[0].kind, 'buy'); }
// S2 sell and both
{ const d = flat(60); set(d, 40, 100, 100, 500, 500 * 3); eq('S2 sell', VR.events(d, 60)[0].kind, 'sell');
  set(d, 41, 100, 100, 500 * 3, 500 * 3); eq('S2 both', VR.events(d, 60).find(e => e.i === 41).kind, 'both'); }
// S3 baseline too small is ignored (tiny coin)
{ const d = flat(60, 5); set(d, 40, 100, 100, 500, 0); eq('S3 tiny baseline', VR.events(d, 60).length, 0); }
// S4 a group: volume candles at 40, 42, 44 are one group; 50 is another
{ const d = flat(80); for (const i of [40, 42, 44, 70]) set(d, i, 100, 100, 1500, 500); const g = VR.groups(VR.events(d, 80)); eq('S4 groups', g.map(x => [x.first, x.last, x.n]), [[40, 44, 3], [70, 70, 1]]); }
// S5 watch only: volume candle, nothing else
{ const d = flat(80); set(d, 40, 100, 100, 1500, 500); const r = scan(d); eq('S5 status', r.groups[0].status, 'watch'); eq('S5 conf', r.groups[0].conf, null); }
// S6 confirmed by a 3-candle run: volume candle at 41, candles 44..46 (hour 11) rise +1.7% each: 3-candle run 5.2%, hour gain >= 5%
{ const d = flat(100); set(d, 41, 100, 100, 1500, 500);
  // hour starting at candle 44: 100 -> 100*1.017^3
  let p = 100; for (const i of [44, 45, 46]) { set(d, i, p, p * 1.017, 700, 500); p *= 1.017; }
  const r = scan(d); const g = r.groups[0]; eq('S6 status', g.status, 'confirmed'); eq('S6 at candle', g.conf.j, 46); eq('S6 kind', g.conf.burstKind, 'run'); eq('S6 gain >= 5%', g.conf.gain >= 0.05, true); }
// S7 confirmed by one +10% candle
{ const d = flat(100); set(d, 41, 100, 100, 1500, 500); set(d, 45, 100, 111, 900, 500); const g = scan(d).groups[0]; eq('S7 status', g.status, 'confirmed'); eq('S7 kind', g.conf.burstKind, 'one'); eq('S7 at', g.conf.j, 45); }
// S8 1H +5% but no burst: four candles +1.3% each (hour 5.3%, 3-candle run 3.9%): stays "hour"
{ const d = flat(100); set(d, 41, 100, 100, 1500, 500); let p = 100; for (const i of [44, 45, 46, 47]) { set(d, i, p, p * 1.013, 700, 500); p *= 1.013; }
  const g = scan(d).groups[0]; eq('S8 status', g.status, 'hour'); eq('S8 conf', g.conf, null); eq('S8 hour gain', Math.round(g.hourBest * 100), 5); }
// S9 gain before the volume candle does not count (the run is at 20..22, the volume candle at 41)
{ const d = flat(100); let p = 100; for (const i of [20, 21, 22]) { set(d, i, p, p * 1.02, 700, 500); p *= 1.02; } for (let i = 23; i < 100; i++) set(d, i, p, p, 500, 500); set(d, 41, p, p, 1500, 500); eq('S9 earlier run ignored', scan(d).groups[0].status, 'watch'); }
// S10 expiry: 24 hours after the last volume candle with nothing confirmed
{ const d = flat(300); set(d, 40, 100, 100, 1500, 500); const g = scan(d).groups[0]; eq('S10 expired', g.status, 'expired'); }
// S11 the volume candle's own hour counts (gain inside the same hour as the volume candle, after it)
{ const d = flat(100); set(d, 40, 100, 100, 1500, 500); let p = 100; for (const i of [41, 42, 43]) { set(d, i, p, p * 1.017, 700, 500); p *= 1.017; } const g = scan(d).groups[0]; eq('S11 same hour', g.status, 'confirmed'); }
// S12 point in time: the result at candle j is the same with the future cut off; before the confirming close it is not confirmed
{ const d = flat(100); set(d, 41, 100, 100, 1500, 500); let p = 100; for (const i of [44, 45, 46]) { set(d, i, p, p * 1.017, 700, 500); p *= 1.017; }
  for (let i = 47; i < 100; i++) set(d, i, p, p, 500, 500);
  eq('S12 full', scan(d).groups[0].conf.j, 46); eq('S12 cut at 47', scan(d, 47).groups[0].conf.j, 46); eq('S12 cut at 46', scan(d, 46).groups[0].status, 'hour' === scan(d, 46).groups[0].status ? 'hour' : 'watch');
  eq('S12 not confirmed before', scan(d, 46).groups[0].conf, null);
  // volume event identical with or without later candles
  eq('S12 events same', VR.events(d, 60).map(e => e.i), VR.events(cut(d, 60), 60).map(e => e.i)); }
// S13 fuzz: random walks, the scan up to n must equal the scan of the series cut at n (no look-ahead)
{ let seed = 7; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
  for (let r = 0; r < 4; r++) {
    const d = flat(400); let p = 100;
    for (let i = 0; i < 400; i++) { const ch = (rnd() - .5) * (rnd() < .06 ? .08 : .01), o = p; p *= 1 + ch; const vm = rnd() < .08 ? 3 + rnd() * 3 : .6 + rnd() * .8; set(d, i, o, p, 500 * vm, 500 * (.6 + rnd() * 1.2)); }
    for (const n of [150, 260, 399]) { const a = scan(d, n), b = scan(cut(d, n), n); eq('S13 fuzz ' + r + ' n' + n, a.groups.map(g => [g.first, g.status, g.conf && g.conf.j]), b.groups.map(g => [g.first, g.status, g.conf && g.conf.j])); }
  } }
// S14 tracking runs and returns the same keys for confirmed and base
{ const d = flat(400); set(d, 41, 100, 100, 1500, 500); set(d, 45, 100, 111, 900, 500); const res = scan(d), t = VR.track([{ d, n: 400, res }]); eq('S14 keys', Object.keys(t), ['confirmed', 'confirmedDn', 'base']); eq('S14 one confirmed', t.confirmed.n, 1); }
// round 15: the red side, spot only. R1 a sell-volume candle then -1.7% x3 in one hour confirms RED (3-candle run -5.0%, hour -5.0% or worse)
{ const d = flat(100); set(d, 41, 100, 100, 500, 1500); let p = 100; for (const i of [44, 45, 46]) { set(d, i, p, p * .983, 500, 900); p *= .983; }
  const g = scan(d).groups[0]; eq('R1 status', g.status, 'confirmed'); eq('R1 direction', g.conf.dir, -1); eq('R1 group direction', g.dir, -1); eq('R1 kind', g.conf.burstKind, 'run'); eq('R1 gain is a positive size', g.conf.gain >= 0.05, true); }
// R2 one -10% candle confirms red
{ const d = flat(100); set(d, 41, 100, 100, 500, 1500); set(d, 45, 100, 89, 500, 1200); const g = scan(d).groups[0]; eq('R2 status', g.status, 'confirmed'); eq('R2 direction', g.conf.dir, -1); eq('R2 kind', g.conf.burstKind, 'one'); }
// R3 a fall of 5.3% in the hour without a burst stays "hour", direction down
{ const d = flat(100); set(d, 41, 100, 100, 500, 1500); let p = 100; for (const i of [44, 45, 46, 47]) { set(d, i, p, p * .987, 500, 900); p *= .987; }
  const g = scan(d).groups[0]; eq('R3 status', g.status, 'hour'); eq('R3 direction', g.dir, -1); eq('R3 conf', g.conf, null); }
// R4 a green case stays green and has dir 1; the red tracker is separate
{ const d = flat(400); set(d, 41, 100, 100, 1500, 500); set(d, 45, 100, 111, 900, 500); set(d, 201, 100, 100, 500, 1500); set(d, 205, 100, 89, 500, 1200);
  const res = scan(d), dirs = res.groups.map(g => g.conf && g.conf.dir); eq('R4 directions', dirs, [1, -1]); const t = VR.track([{ d, n: 400, res }]); eq('R4 one each', [t.confirmed.n, t.confirmedDn.n], [1, 1]); }
// R5 the red side does not fire on a quiet drop of 5% with no volume candle
{ const d = flat(100); let p = 100; for (const i of [44, 45, 46]) { set(d, i, p, p * .983, 500, 500); p *= .983; } eq('R5 no volume candle, no group', scan(d).groups.length, 0); }
// round 16: firstHit and the clean track
{ const d = flat(60); set(d, 11, 100, 106, 500, 500); eq('C1 up first', VR.firstHit(d, 10), 1); const e = flat(60); set(e, 11, 100, 93, 500, 500); eq('C1 down first', VR.firstHit(e, 10), -1);
  const f = flat(60); set(f, 11, 100, 100, 500, 500); f.h[11] = 106; f.l[11] = 93; eq('C1 both in one candle', VR.firstHit(f, 10), 0); eq('C1 neither', VR.firstHit(flat(60), 10), null); }
{ const mk = () => { const d = flat(400); set(d, 41, 100, 100, 1500, 500); set(d, 45, 100, 111, 900, 500); set(d, 61, 100, 100, 1500, 500); set(d, 65, 100, 111, 900, 500); return d; };
  const A = mk(), B = mk(), items = [A, B].map((d, i) => ({ s: 'C' + i, d, n: 400, res: scan(d) })), t = VR.trackClean(items);
  eq('C2 raw confirmations', t.raw >= 4, true); eq('C2 one per coin, day and colour', t.green.n, 2); eq('C2 base has samples', t.base.n > 100, true);
  const x = VR.trackClean(items, VR.P, 3); eq('C3 a crash day (more than crashMin) is left out', [x.green.n, x.crash.length], [0, 1]); }
console.log(fails ? `volume radar test FAILED (${fails} of ${checks})` : `volume radar synthetic test ok (${checks} checks)`);
process.exit(fails ? 1 : 0);
