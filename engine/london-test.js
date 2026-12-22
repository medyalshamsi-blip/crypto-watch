'use strict';
// node engine/london-test.js : the London rules, the 4H big candle and the futures maths on hand-made candles. No network.
const assert = require('assert'), LN = require('./london.js'), FU = require('./futures.js');
const H = 36e5, Q = 9e5, DAY = 864e5; let n = 0; const ok = (c, m) => { n++; assert(c, m); }, near = (a, b, e, m) => ok(Math.abs(a - b) <= e, `${m}: ${a} vs ${b}`);
const iso = t => new Date(t).toISOString().slice(0, 16);

// sessions: winter, summer, holidays, short US day
let s = LN.sessions(Date.UTC(2026, 11, 22));
ok(s.open && iso(s.lon) === '2026-12-22T08:00' && iso(s.exit) === '2026-12-22T14:30' && iso(s.tk1) === '2026-12-22T06:30', 'winter times');
s = LN.sessions(Date.UTC(2027, 6, 6)); ok(iso(s.lon) === '2027-07-06T07:00' && iso(s.exit) === '2027-07-06T13:30', 'summer times');
s = LN.sessions(Date.UTC(2027, 2, 16)); ok(iso(s.lon) === '2027-03-16T08:00' && iso(s.exit) === '2027-03-16T13:30', 'two weeks when only the US has changed its clocks');
ok(!LN.sessions(Date.UTC(2026, 11, 25)).open && !LN.sessions(Date.UTC(2026, 11, 31)).open && !LN.sessions(Date.UTC(2026, 11, 26)).open, 'Christmas, Tokyo year end and a Saturday are closed');
s = LN.sessions(Date.UTC(2026, 11, 24)); ok(s.open && !s.us && iso(s.exit) === '2026-12-24T16:30', 'short US day exits at the London close');

// one short: Tokyo 99-101, London pokes to 102 and closes at 100.2 on heavy selling, a strong red 15m candle confirms
const day = Date.UTC(2026, 11, 22); s = LN.sessions(day);
const mk = (t0, t1, step, f) => { const a = []; for (let t = t0; t < t1; t += step) { const [o, h, l, c, q, buy] = f(t); a.push([t, o, h, l, c, q / ((h + l + c) / 3), 0, q, 0, 0, q * buy]); } return LN.parse(a); };
const base = t => { const w = Math.floor(t / (H / 2)) % 2; return [100, 100.4 + .1 * w, 99.6 - .1 * w, 100, 100, .5]; };
const d30 = (over = {}) => mk(day - 20 * DAY, day + 15 * H, H / 2, t => over[t] || (t === day ? [100, 101, 99, 100, 100, .5] : base(t)));
const hour = { [s.lon]: [100, 102, 99.9, 101.2, 300, .4], [s.lon + H / 2]: [101.2, 101.3, 100, 100.2, 300, .4] };
let D = d30(hour), tk = LN.range(D, s); ok(tk.hi === 101 && tk.lo === 99 && tk.mid === 100, 'Tokyo range');
let w = LN.sweeps(D, s, tk, s.h1); ok(w.length === 1 && w[0].side === -1 && w[0].ok && w[0].ext === 102, 'sweep found'); near(w[0].rvol, 3, 1e-9, 'relative volume'); near(w[0].taker, .6, 1e-9, 'seller share');
ok(!LN.sweeps(D, s, tk, s.h1 - 1).length, 'nothing before the hour closes');
ok(LN.sweeps(d30({ ...hour, [s.lon]: [100, 102, 98, 101.2, 300, .4] }), s, tk, s.h1).length === 0, 'both edges broken is no sweep');
ok(LN.sweeps(d30({ [s.lon]: [100, 102, 99.9, 101.2, 50, .4], [s.lon + H / 2]: [101.2, 101.3, 100, 100.2, 50, .4] }), s, tk, s.h1)[0].why.startsWith('volume'), 'quiet sweep is refused with the reason');
ok(LN.first([{ side: -1, ok: false }, { side: -1, ok: true }], -1) === null && LN.first([{ side: 1, ok: true }], 1).ok, 'a weak first sweep uses up the attempt');
const c15 = f => mk(day - DAY, day + 15 * H, Q, t => t === s.lon ? [100, 102, 100, 101.5, 150, .4] : t > s.lon && t < s.h1 ? [101, 101.2, 100.1, 100.6, 150, .4] : f(t) || [100, 100.3, 99.9, 100.1, 25, .5]);
const strong = t => t === s.h1 ? [100.4, 100.5, 99.5, 99.55, 60, .3] : null;
let cf = LN.confirm(c15(strong), s, tk, w[0], s.h1 + Q); ok(cf.st === 'confirmed' && cf.t === s.h1 + Q, 'strong candle confirms');
ok(LN.confirm(c15(strong), s, tk, w[0], s.h1 + Q - 1).st === 'swept', 'an open candle does not confirm');
ok(LN.confirm(c15(t => t === s.h1 ? [100.4, 102.5, 99.5, 99.55, 60, .3] : null), s, tk, w[0], s.last).st === 'cancelled', 'a new high cancels');
ok(LN.confirm(c15(t => t === s.h1 ? [100.2, 100.5, 99.5, 100.15, 60, .3] : null), s, tk, w[0], s.last).st === 'weak', 'a weak first close ends the attempt');
// plan and exits: numbers from the paper study's worked example (BANANA, 11 Dec 2026)
let p = LN.plan(-1, 2.282, 2.308, 0.025592780109924496); near(p.stop, 2.314398195027481, 1e-12, 'stop'); near(p.risk, 0.036994601322056564, 1e-12, 'risk'); near(p.target, 2.2497223347431308, 1e-12, 'target'); near(LN.valueR(p, p.stop), -1, 1e-12, 'stop is -1R'); near(LN.valueR(p, p.target), .75, 1e-12, 'target is 0.75R');
ok(LN.plan(-1, 2.31, 2.308, .02) === null, 'an open past the sweep is skipped');
ok(LN.valueR(LN.plan(1, .00652, .00637, .0000771), .00649) < 0 && LN.valueR(LN.plan(1, .01509, .01479, .0001755), .01511) < 0 && LN.valueR(LN.plan(1, .0771, .0755, .000866), .0774) > 0, 'no room to the far edge: CHZ and ENJ out, B in, as in the study (15 Dec 2026)');
const path = f => mk(s.h1, day + 20 * H, Q, f); p = LN.plan(-1, 100, 102, 1);
ok(LN.track(path(() => [100, 102.5, 90, 100, 1, .5]), p, s.h1, s.exit, s.exit).st === 'stop', 'one candle touching both counts as the stop');
ok(LN.track(path(() => [100, 100.5, 97, 98, 1, .5]), p, s.h1, s.exit, s.exit).st === 'target', 'target');
let r = LN.track(path(() => [100, 100.5, 99.5, 99.8, 1, .5]), p, s.h1, s.exit, s.exit); ok(r.st === 'time' && r.t === s.exit, 'closed at the New York open'); ok(LN.track(path(() => [100, 100.5, 99.5, 99.8, 1, .5]), p, s.h1, s.exit, s.h1 + H).st === 'open', 'open before that');
// score: six core checks, missing data blocks a signal
const h1 = mk(day - 45 * DAY, day + 15 * H, H, t => t === s.lon ? [100, 102, 99.9, 100.2, 600, .4] : [100, 100.5 + (t / H % 7) / 10, 99.5, 100, 200, .5]), h4 = mk(day - 60 * DAY, day + 12 * H, 4 * H, t => { const x = 160 - (t - day) / DAY; return [x, x + 1, x - 1, x, 1, .5]; });
const X = { h1, h4, d15: c15(strong), d30: D, oi: [10, 9], fund: .0001, dom: .2, cap: -.5, btc: false }; let sc = LN.score(X, s, tk, w[0], cf);
ok(sc.core.length === 6 && sc.ctx.length === 4 && sc.core[0][1] === true && sc.core[3][1] === true && sc.core[4][1] === true && sc.core[5][1] === true && sc.ctx[2][1] && sc.ctx[3][1], 'checks read the right way for a short');
ok(sc.pass === (sc.nCore >= 4 && sc.nCtx >= 2), 'pass rule'); ok(!LN.score({ ...X, oi: null }, s, tk, w[0], cf).pass, 'no open interest, no signal');

// 4H big candle: a big red candle in a downtrend, pulled back to half, then ran to 2.618
const t4 = day - 100 * 4 * H, bars = i => i < 80 ? [200 - i, 200.5 - i, 198.5 - i, 199 - i, 100, .5] : i === 80 ? [120, 120, 110, 111, 400, .3] : i === 81 ? [111, 115.5, 110.5, 112, 100, .5] : [112 - (i - 81) * 3, 112.5 - (i - 81) * 3, 108 - (i - 81) * 3, 109 - (i - 81) * 3, 100, .5];
let g = LN.big4(mk(t4, t4 + 90 * 4 * H, 4 * H, t => bars(Math.round((t - t4) / 4 / H))), t4 + 90 * 4 * H)[0];
ok(g.side === -1 && g.signal && g.start === 120 && g.mid === 115 && g.st === 'target', 'big candle found, filled at 50% and reached 2.618'); near(g.ext[1], 120 - 26.18, 1e-9, '2.618 level');
g = LN.big4(mk(t4, t4 + 84 * 4 * H, 4 * H, t => { const i = Math.round((t - t4) / 4 / H); return i > 80 ? [112, 121, 111, 120, 100, .5] : bars(i); }), t4 + 84 * 4 * H)[0]; ok(g.st === 'stopped' && g.cl === 'stopped', 'breaking the candle start ends it');

// dominance and total cap: BTC flat, the other coin -10%, 20 of stablecoins
r = LN.macro([{ btc: true, sup: 1, t: [day - 2 * DAY, day - DAY], c: [100, 100] }, { sup: 2, t: [day - 2 * DAY, day - DAY], c: [50, 45] }], 20, [day])['2026-12-22'];
near(r[0], 100 / 210 * 100 - 100 / 220 * 100, 1e-9, 'dominance change'); near(r[1], -10 / 220 * 100, 1e-9, 'market cap change');

// calculator: Binance tiers for BTC on 22 Dec 2026
const T = FU.withCum([[300000, .4, 150], [800000, .5, 100], [3000000, .65, 75], [12000000, 1, 50]]);
near(T[1].cum, 300, 1e-9, 'maintenance amount'); near(T[2].cum, 1500, 1e-9, 'maintenance amount, tier 3');
near(FU.liq(1, .2, 50000, 1000, T), 45180.72, .01, 'long 10x isolated'); near(FU.liq(-1, .2, 50000, 1000, T), 54780.88, .01, 'short 10x isolated');
ok(FU.liq(1, .2, 50000, 11000, T) === null, 'a fully covered long has no liquidation price');
near(FU.liq(1, 10, 50000, 50000, T), (50000 + 300 - 500000) / (10 * (.005 - 1)), 1e-6, 'second tier used for a 450k position');
near(FU.pnl(-1, .1, 50000, 49000), 100, 1e-9, 'short profit'); near(FU.target(1, 50000, 20, 1), 52500, 1e-9, '100% ROI at 20x'); near(FU.target(-1, 50000, 20, 1), 47500, 1e-9, 'short target');
r = FU.maxOpen(50000, 100, 10000, T); ok(r.capped && r.notional === 800000, 'max open is limited by the tier'); near(FU.average([[100, 1], [110, 3]]).price, 107.5, 1e-9, 'average price');
// heat map: OI rises once at 100, so 10x longs sit near 90.4 and shorts near 109.6; a drop through 90 clears the longs only
const hc = { t: [0, 1, 2], h: [100, 100, 103], l: [100, 100, 89], c: [100, 100, 103] };
g = FU.heat(hc, [100, 200, 200], .004, 200, [[10, 1]]); ok(g.above.length === 1 && Math.abs(g.above[0].p - 109.6) < .3 && !g.below.length, 'longs cleared, shorts still there'); near(g.above[0].usd, 10000, 1, 'size in USDT');
console.log(`london + futures engines: ${n} checks pass`);
