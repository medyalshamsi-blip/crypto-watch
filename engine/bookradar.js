// Book-strategy radar (round 14, extended in round 15). Rules only, no network. Not financial advice.
// Spot only (round 15): there is no short side. Each strategy has a BULLISH reading (a spot buy setup, green) and a BEARISH reading
// (not a buy: avoid, or consider selling a holding; red). Neither carries an entry, stop, target or R:R for a short.
// For one coin's daily chart it scores how closely the chart matches each strategy of the trading playbook (the five books):
// the share of the strategy's checklist that is true right now, each item weighted. 100% = every item is true (the centre of
// the circle). It measures how much the chart LOOKS LIKE the book setup, not how often that setup wins: the playbook's own tests
// (section 13) found no reliable edge, so this is a structured second opinion, not odds.
// Inputs: d = daily candles {t,o,h,l,c,v}; x = Playbook.scan(d) of the same candles; pats = PAT.find(d, n); PB = Playbook (helpers).
const BK = (() => {
  const STRATS = [
    { id: 'trend', name: 'Trend pullback', book: 'TAD §4, DT, SMC' },
    { id: 'break', name: 'Breakout & retest', book: 'DT §7' },
    { id: 'ob', name: 'Order block', book: 'SMC §6' },
    { id: 'sweep', name: 'Liquidity sweep', book: 'SMC §6' },
    { id: 'pattern', name: 'Chart pattern', book: 'ALC/PT §8' },
    { id: 'wyckoff', name: 'Wyckoff / effort', book: 'TAD §3' },
    { id: 'fib', name: 'Fibonacci 50-61.8%', book: 'SMC §7' },
    { id: 'rsi', name: 'RSI regime', book: 'SMC §7' },
    { id: 'vwap', name: 'VWAP pullback', book: 'DT §7' },
    { id: 'pin', name: 'Pin bar at a level', book: 'DT §7' },
    { id: 'cup', name: 'Cup & handle', book: 'ALC/PT §8' }
  ];
  const ok = x => typeof x === 'number' && isFinite(x);
  const mean = a => { let s = 0, k = 0; for (const x of a) if (ok(x)) { s += x; k++; } return k ? s / k : NaN; };
  const tri = (x, full, half) => !ok(x) ? 0 : x <= full ? 1 : x <= half ? .5 : 0;        // 1 inside `full`, .5 inside `half`, else 0 (smaller is better)
  const fmt = x => ok(x) ? Number(x.toPrecision(4)).toString() : '–';
  const score = parts => { let w = 0, s = 0; for (const q of parts) { w += q.w; s += q.w * q.v; } return w ? s / w : 0; };
  const P = (w, v, text) => ({ w, v: Math.max(0, Math.min(1, v || 0)), text });

  // numbers every strategy shares, from the last closed-or-forming daily candle
  function feat(d, x, PB) {
    const n = d.c.length, c0 = d.c[n - 1], a0 = x.atr, c = d.c, h = d.h, l = d.l, v = d.v, o = d.o;
    const rng = h.map((q, i) => q - l[i]), E20 = PB.ema(c, 20), E50 = PB.ema(c, 50), E200 = PB.ema(c, 200);
    const avg = (a, i0, i1) => mean(a.slice(Math.max(0, i0), i1 + 1));
    const volRel = i => v[i] / avg(v, i - 20, i - 1), rngRel = i => rng[i] / avg(rng, i - 20, i - 1);
    const clv = i => rng[i] ? (c[i] - l[i]) / rng[i] : .5;
    const rs = PB.rsi(c, 14), rsi = x.rsi, e20 = E20[n - 1], e50 = E50[n - 1], e200 = E200[n - 1];
    const stack = c0 > e20 && e20 > e50 && e50 > e200 ? 1 : c0 < e20 && e20 < e50 && e50 < e200 ? -1 : 0;
    const note = (re, k) => { for (const t of x.notes || []) { const m = re.exec(t); if (m) return +m[k]; } return 0; };
    return { n, c0, a0, c, h, l, v, o, rng, e20, e50, e200, rsi, rs, stack, volRel, rngRel, clv, avg,
      testsUp: note(/bull trigger tested (\d+)x/, 1), testsDn: note(/bear trigger tested (\d+)x/, 1),
      compress: avg(rng, n - 8, n - 1) / avg(rng, n - 28, n - 9), quiet: avg(v, n - 8, n - 1) / avg(v, n - 28, n - 9) };
  }
  const lastEv = (x, side, within) => { const e = (x.events || [])[(x.events || []).length - 1]; return e && e.kind.endsWith(side > 0 ? 'up' : 'down') && x.events.length && (within == null || (x._n - 1 - e.t) <= within) ? e : null; };

  // ------------------------------------------------------------ the strategies, one side at a time (side +1 bullish, -1 bearish)
  // a bar that rejects the level: a tail of 2x the body or more, or a genuine bar on volume (same test as the order-block confirmation)
  function revBar(f, up) {
    const i = f.n - 1, body = Math.abs(f.c[i] - f.o[i]) || 1e-12, lw = Math.min(f.o[i], f.c[i]) - f.l[i], uw = f.h[i] - Math.max(f.o[i], f.c[i]);
    return up ? (lw >= 2 * body && lw >= .5 * f.rng[i]) || (f.c[i] > f.o[i] && f.clv(i) > 2 / 3 && f.volRel(i) >= 1.2) : (uw >= 2 * body && uw >= .5 * f.rng[i]) || (f.c[i] < f.o[i] && f.clv(i) < 1 / 3 && f.volRel(i) >= 1.2);
  }
  function trendPull(f, x, side) {
    const up = side > 0, trend = x.trend === (up ? 'up' : 'down'), q = String(x.quality || ''), pb = String(x.pullback || '');
    const dEma = Math.min(Math.abs(f.c0 - f.e20), Math.abs(f.c0 - f.e50)) / f.a0;
    return [
      P(2, trend ? 1 : 0, `daily structure ${up ? 'HH + HL' : 'LH + LL'} (${x.trend || 'none'})`),
      P(1, f.stack === side ? 1 : (up ? f.c0 > f.e50 && f.e50 > f.e200 : f.c0 < f.e50 && f.e50 < f.e200) ? .6 : (up ? f.e50 > f.e200 : f.e50 < f.e200) ? .3 : 0, `EMA 20/50/200 ${f.stack === side ? 'stacked ' + (up ? 'bull' : 'bear') : 'not fully stacked'}`),
      P(1, /^(strong|healthy)/.test(q) ? 1 : /^too young/.test(q) ? .5 : 0, `trend quality: ${q.split(' (')[0] || 'n/a'}`),
      P(2, /^weak/.test(pb) ? 1 : /^moderate/.test(pb) ? .5 : /^n\/a/.test(pb) ? .3 : 0, `${up ? 'pullback' : 'bounce'} ${pb.split(' (')[0] || 'n/a'} (weak = continuation)`),
      P(2, x.atLevel ? 1 : tri(dEma, 1, 2), `price ${x.atLevel ? 'at a key level or the 50-61.8% zone' : 'within ' + fmt(dEma) + ' ATR of the 20/50 EMA'}`),
      P(1, up ? (f.rsi >= 40 && f.rsi <= 58 ? 1 : f.rsi >= 35 && f.rsi <= 65 ? .5 : 0) : (f.rsi >= 42 && f.rsi <= 60 ? 1 : f.rsi >= 35 && f.rsi <= 65 ? .5 : 0), `RSI ${fmt(f.rsi)} in the ${up ? '40-58' : '42-60'} pullback band`)
    ];
  }
  function breakRetest(f, x, side) {
    const up = side > 0, lv = up ? x.bullTrigger : x.bearTrigger, gap = ok(lv) ? (up ? lv - f.c0 : f.c0 - lv) / f.a0 : NaN, tests = up ? f.testsUp : f.testsDn, n = f.n;
    // before the break: a tight, quiet base pressed against the level
    const lows3 = Math.min(...f.l.slice(n - 3)), lows3b = Math.min(...f.l.slice(n - 6, n - 3)), highs3 = Math.max(...f.h.slice(n - 3)), highs3b = Math.max(...f.h.slice(n - 6, n - 3));
    const pre = [
      P(2.5, gap >= 0 ? tri(gap, 1, 2) : gap >= -1 ? .8 : 0, `${ok(gap) ? fmt(Math.abs(gap)) + ' ATR ' + (gap >= 0 ? 'from' : 'beyond') : 'no'} ${up ? 'resistance' : 'support'} ${fmt(lv)}`),
      P(1.5, tri(f.compress, .8, 1), `ranges ${fmt(f.compress)}x the previous 20 (tight base < 0.8x)`),
      P(1, tri(f.quiet, .9, 1.1), `base volume ${fmt(f.quiet)}x the previous 20 (quiet < 0.9x)`),
      P(1, up ? (lows3 > lows3b ? 1 : 0) : (highs3 < highs3b ? 1 : 0), `${up ? 'higher lows' : 'lower highs'} into the level`),
      P(1, tests >= 2 ? 1 : tests === 1 ? .5 : 0, `level tested ${tests}x`)
    ];
    // after the break: a clean break bar, then a quiet retest that holds
    const e = (x.events || [])[(x.events || []).length - 1], fresh = e && e.kind.endsWith(up ? 'up' : 'down') && n - 1 - e.t <= 5, bi = fresh ? e.t : -1;
    const clean = fresh && Math.abs(f.c[bi] - f.o[bi]) / (f.rng[bi] || 1) >= .5 && (up ? f.clv(bi) > 2 / 3 : f.clv(bi) < 1 / 3) && f.volRel(bi) >= 1.2;
    const back = fresh ? Math.abs(f.c0 - e.level) / f.a0 : NaN, holds = fresh && (up ? f.c0 > e.level : f.c0 < e.level);
    const post = [
      P(2, fresh ? 1 : 0, `${fresh ? e.kind + ' ' + (n - 1 - e.t) + ' bars ago' : 'no fresh break in the last 5 bars'}`),
      P(1.5, clean ? 1 : fresh ? .3 : 0, `break bar ${clean ? 'clean (full body, close at the extreme, volume up)' : 'not clean'}`),
      P(2, fresh ? tri(back, 1, 2) : 0, `price ${fresh ? fmt(back) + ' ATR from the broken level' : 'not retesting'}`),
      P(1, fresh && bi + 1 < n ? (mean(f.v.slice(bi + 1)) < f.v[bi] ? 1 : 0) : 0, 'retest volume below the break bar'),
      P(1.5, holds ? 1 : 0, `close still ${up ? 'above' : 'below'} the broken level`)
    ];
    const a = score(pre), b = score(post);
    return { parts: b > a ? post : pre, m: Math.max(a, b), phase: b > a ? 'after the break: retest' : 'before the break: base at the level' };
  }
  function orderBlock(f, x, side) {
    const up = side > 0, ob = up ? x.demand : x.supply, n = f.n;
    const dist = ob ? (up ? f.c0 - ob.hi : ob.lo - f.c0) / f.a0 : NaN, inside = ob && f.c0 <= ob.hi && f.c0 >= ob.lo;
    const sl = x.bearTrigger, sh = x.bullTrigger, pos = ok(sl) && ok(sh) && sh > sl ? (f.c0 - sl) / (sh - sl) : NaN;
    const conf = revBar(f, up);
    const ev = lastEv(Object.assign({ _n: n }, x), side);
    return [
      P(3, !ob ? 0 : inside ? 1 : tri(dist, 1, 2), ob ? `untested ${up ? 'demand' : 'supply'} OB ${fmt(ob.lo)}-${fmt(ob.hi)}, ${inside ? 'price inside it' : fmt(Math.abs(dist)) + ' ATR away'}` : `no untested ${up ? 'demand' : 'supply'} OB`),
      P(2, ob ? ob.score / 5 : 0, `OB validity ${ob ? ob.score : 0}/5 (liquidity taken, imbalance, volume, untested)`),
      P(1.5, ev ? 1 : 0, `last structure break is ${up ? 'up' : 'down'} (${(x.events && x.events.length && x.events[x.events.length - 1].kind) || 'none'})`),
      P(1, !ok(pos) ? 0 : up ? (pos <= .5 ? 1 : pos <= .62 ? .5 : 0) : (pos >= .5 ? 1 : pos >= .38 ? .5 : 0), `price in the ${up ? 'discount' : 'premium'} half of the last swing range`),
      P(1.5, conf ? 1 : 0, `${up ? 'bullish' : 'bearish'} confirmation candle (pin or genuine bar on volume)`)
    ];
  }
  function sweep(f, x, side) {
    const up = side > 0, n = f.n, pool = up ? x.liqDn : x.liqUp, sw = up ? x.bearTrigger : x.bullTrigger;
    const prior = up ? Math.min(...f.l.slice(n - 13, n - 3)) : Math.max(...f.h.slice(n - 13, n - 3));
    const lvls = [pool, sw, prior].filter(ok); let hit = null;
    for (let k = 1; k <= 3 && !hit; k++) { const i = n - k; for (const lv of lvls) if (up ? f.l[i] < lv && f.c[i] >= lv : f.h[i] > lv && f.c[i] <= lv) { hit = { i, lv }; break; } }
    const near = lvls.some(lv => Math.abs(f.c0 - lv) / f.a0 <= 3);
    let rej = false, spike = false, follow = false;
    if (hit) { const i = hit.i, body = Math.abs(f.c[i] - f.o[i]) || 1e-12, w = up ? Math.min(f.o[i], f.c[i]) - f.l[i] : f.h[i] - Math.max(f.o[i], f.c[i]); rej = w >= 2 * body && w >= .5 * f.rng[i]; spike = f.volRel(i) >= 1.5; follow = i < n - 1 && (up ? f.c0 > f.h[i] : f.c0 < f.l[i]); }
    const ev = lastEv(Object.assign({ _n: n }, x), side, 5);
    return [
      P(1, ok(pool) || near ? 1 : 0, `${up ? 'equal lows / swing low' : 'equal highs / swing high'} pool within 3 ATR`),
      P(3, hit ? 1 : 0, hit ? `${up ? 'low' : 'high'} swept ${fmt(hit.lv)} ${n - 1 - hit.i} bars ago and closed back inside` : `no sweep of a ${up ? 'low' : 'high'} in the last 3 bars`),
      P(1.5, rej ? 1 : 0, 'rejection wick on the sweep bar (wick ≥ 2x body)'),
      P(1, spike ? 1 : 0, 'volume spike on the sweep bar (≥ 1.5x)'),
      P(1, follow ? 1 : 0, `a later close ${up ? 'above the sweep bar high' : 'below the sweep bar low'}`),
      P(1, ev ? 1 : 0, `${up ? 'CHoCH / BOS up' : 'CHoCH / BOS down'} in the last 5 bars`)
    ];
  }
  function pattern(f, x, side, pats) {
    const list = (pats || []).filter(p => p.status !== 'failed');
    let best = null, bm = -1;
    for (const p of list) {
      const dir = p.dir || p.bias || 0, fits = dir === 0 ? .8 : dir === side ? 1 : 0;
      const recent = p.brk ? (f.n - 1 - p.brk.i <= 3 ? 1 : f.n - 1 - p.brk.i <= 8 ? .75 : f.n - 1 - p.brk.i <= 15 ? .4 : .15) : 1;
      const m = fits * (p.status === 'confirmed' ? (p.volOk ? .95 : .7) * recent : .55);
      if (m > bm) { bm = m; best = { p, dir, fits, recent }; }
    }
    if (!best) return [P(1, 0, 'no chart pattern from the playbook list (triangles, wedges, flags, double/triple tops and bottoms, head and shoulders) in the last 160 bars')];
    const p = best.p;
    const parts = [
      P(2, 1, `${p.name} ${p.status}${p.brk ? ' ' + (f.n - 1 - p.brk.i) + ' bars ago' : ''}`),
      P(2, best.fits, best.dir === 0 ? 'direction open until the break' : `bias ${best.dir > 0 ? 'up' : 'down'}${best.dir === side ? '' : ' (the other side)'}`),
      P(2, p.status === 'confirmed' ? best.recent : .4, p.status === 'confirmed' ? 'close beyond the boundary' : 'still forming: no close beyond the boundary yet'),
      P(1.5, p.status === 'confirmed' ? (p.volOk ? 1 : 0) : (p.vol && p.vol.contracted ? 1 : .5), p.status === 'confirmed' ? 'volume expanded on the break' : 'volume contracting inside the pattern'),
      P(1, p.status === 'confirmed' && !p.against ? 1 : p.status === 'confirmed' ? .2 : .5, p.against ? 'break went against the pattern\'s usual bias' : 'break with the pattern\'s usual bias')
    ];
    if (p.status === 'confirmed' && ok(p.target) && ok(p.entry) && p.target !== p.entry) {      // how far price has already travelled to the pattern's measured target
      const prog = (f.c0 - p.entry) / (p.target - p.entry);
      parts.push(P(2, prog < .4 ? 1 : prog < .8 ? .5 : 0, prog >= 1 ? `target ${fmt(p.target)} already reached` : `${Math.round(Math.max(0, prog) * 100)}% of the way to the target ${fmt(p.target)}`));
    }
    parts.neutral = best.dir === 0; return parts;
  }
  function wyckoff(f, x, side) {
    const up = side > 0, n = f.n, w = 30, hi = Math.max(...f.h.slice(n - w)), lo = Math.min(...f.l.slice(n - w)), width = (hi - lo) / f.a0;
    const prevLo = Math.min(...f.l.slice(n - 30, n - 5)), prevHi = Math.max(...f.h.slice(n - 30, n - 5));
    let spring = false; for (let k = 1; k <= 5; k++) { const i = n - k; if (up ? f.l[i] < prevLo && f.c[i] > prevLo : f.h[i] > prevHi && f.c[i] < prevHi) spring = true; }
    let test = false, absorb = false, sos = false;
    for (let k = 1; k <= 3; k++) { const i = n - k; if (up ? f.c[i] < f.c[i - 1] && f.volRel(i) < .7 && f.clv(i) >= .5 : f.c[i] > f.c[i - 1] && f.volRel(i) < .7 && f.clv(i) <= .5) test = true; if (f.rngRel(i) < .6 && f.volRel(i) >= 1.5) absorb = true; }
    for (let k = 1; k <= 5; k++) { const i = n - k; if (f.rngRel(i) > 1.5 && f.volRel(i) >= 1.5 && (up ? f.c[i] > f.o[i] && f.clv(i) > 2 / 3 : f.c[i] < f.o[i] && f.clv(i) < 1 / 3)) sos = true; }
    return [
      P(1.5, tri(width, 8, 12), `${w}-day range ${fmt(width)} ATR wide (a base is under 8)`),
      P(1.5, tri(f.quiet, .7, .9), `volume ${fmt(f.quiet)}x the previous 20 (dried up < 0.7x)`),
      P(2.5, spring ? 1 : 0, `${up ? 'spring (low under the range, closed back)' : 'upthrust (high over the range, closed back)'} in the last 5 bars`),
      P(1, test ? 1 : 0, `${up ? 'no-supply test (down bar, low volume, closes mid or high)' : 'no-demand test (up bar, low volume, closes mid or low)'} in the last 3 bars`),
      P(1, absorb ? 1 : 0, 'absorption bar (narrow range, heavy volume) in the last 3 bars'),
      P(1.5, sos ? 1 : 0, `sign of ${up ? 'strength' : 'weakness'}: wide ${up ? 'up' : 'down'} bar on volume in the last 5 bars`)
    ];
  }

  // Fibonacci: the price has given back 50-61.8% of the last swing (78.6% when deep), with confluence and a rejection [SMC p81-92]
  function fib(f, x, side) {
    const up = side > 0, sh = x.bullTrigger, sl = x.bearTrigger, ok2 = ok(sh) && ok(sl) && sh > sl;
    const depth = ok2 ? (up ? (sh - f.c0) / (sh - sl) : (f.c0 - sl) / (sh - sl)) : NaN;               // share of the last swing given back (a bounce, for the bearish side)
    const dEma = Math.min(Math.abs(f.c0 - f.e20), Math.abs(f.c0 - f.e50)) / f.a0;
    return [
      P(2, x.trend === (up ? 'up' : 'down') ? 1 : 0, `daily structure ${up ? 'HH + HL' : 'LH + LL'} (${x.trend || 'none'})`),
      P(3, depth >= .5 && depth <= .618 ? 1 : depth >= .382 && depth <= .786 ? .5 : 0, ok2 ? `${Math.round(depth * 100)}% of the last swing ${up ? 'given back' : 'bounced'} (key band 50-61.8%)` : 'no clear last swing to measure'),
      P(2, x.atLevel ? 1 : tri(dEma, 1, 2), `confluence: ${x.atLevel ? 'a key level at price' : fmt(dEma) + ' ATR from the 20/50 EMA'}`),
      P(1.5, revBar(f, up) ? 1 : 0, `${up ? 'bullish' : 'bearish'} rejection candle at the band`),
      P(1, up ? (f.rsi >= 40 && f.rsi <= 58 ? 1 : f.rsi >= 35 && f.rsi <= 65 ? .5 : 0) : (f.rsi >= 42 && f.rsi <= 60 ? 1 : f.rsi >= 35 && f.rsi <= 65 ? .5 : 0), `RSI ${fmt(f.rsi)} in the pullback band`),
      P(1, tri(f.quiet, .9, 1.1), `pullback volume ${fmt(f.quiet)}x the previous 20 (quiet < 0.9x)`)
    ];
  }
  // RSI regime: in an uptrend RSI holds 40-80 and the 40-50 band is support; in a downtrend 20-60 with 50-60 as resistance [SMC p93-97]
  function rsiRegime(f, x, side) {
    const up = side > 0, n = f.n, r = f.rs, w = r.slice(n - 20).filter(ok), w5 = r.slice(n - 5).filter(ok), last = r[n - 1], prev = r[n - 3], lo = Math.min(...w), hi = Math.max(...w);
    return [
      P(2, up ? (lo >= 40 ? 1 : lo >= 35 ? .5 : 0) : (hi <= 60 ? 1 : hi <= 65 ? .5 : 0), up ? `RSI low of the last 20 bars ${fmt(lo)} (bull regime stays above 40)` : `RSI high of the last 20 bars ${fmt(hi)} (bear regime stays below 60)`),
      P(2.5, up ? (last >= 40 && last <= 50 ? 1 : last > 50 && last <= 58 ? .6 : 0) : (last >= 50 && last <= 60 ? 1 : last >= 42 && last < 50 ? .6 : 0), `RSI ${fmt(last)} in the ${up ? '40-50 support' : '50-60 resistance'} band`),
      P(1.5, ok(prev) && (up ? last > prev : last < prev) ? 1 : 0, `RSI turning ${up ? 'up' : 'down'} against 3 bars ago`),
      P(1.5, x.trend === (up ? 'up' : 'down') ? 1 : 0, `daily structure agrees (${x.trend || 'none'})`),
      P(1, up ? (Math.max(...w5) < 75 ? 1 : 0) : (Math.min(...w5) > 25 ? 1 : 0), up ? 'not overbought in the last 5 bars' : 'not oversold in the last 5 bars')
    ];
  }
  // Anchored VWAP pullback: VWAP anchored at the last swing low (high), first pullback to it in a trend, then a bar pushing away [DT p3-10, p81-83]
  function vwapPull(f, x, side) {
    const up = side > 0, n = f.n, w = Math.min(30, n - 1); let a = n - w;
    for (let i = n - w; i < n; i++) if (up ? f.l[i] < f.l[a] : f.h[i] > f.h[a]) a = i;
    let pv = 0, vv = 0; const vw = [];
    for (let i = a; i < n; i++) { pv += (f.h[i] + f.l[i] + f.c[i]) / 3 * f.v[i]; vv += f.v[i]; vw.push(vv > 0 ? pv / vv : NaN); }
    const cur = vw[vw.length - 1], bars = n - 1 - a, dist = Math.abs(f.c0 - cur) / f.a0, right = ok(cur) && (up ? f.c0 > cur : f.c0 < cur);
    const slope = bars >= 4 && (up ? cur > vw[vw.length - 4] : cur < vw[vw.length - 4]), pushed = up ? f.c0 > f.c[n - 2] && f.c0 > f.o[n - 1] : f.c0 < f.c[n - 2] && f.c0 < f.o[n - 1];
    return [
      P(1.5, bars >= 8 ? 1 : bars >= 4 ? .5 : 0, `VWAP anchored ${bars} bars ago at the ${up ? 'swing low' : 'swing high'} (needs 8 or more)`),
      P(2, right ? (slope ? 1 : .6) : 0, `price ${right ? (up ? 'above' : 'below') : (up ? 'below' : 'above')} a ${slope ? (up ? 'rising' : 'falling') : 'flat'} VWAP`),
      P(3, right ? tri(dist, 1, 2) : 0, `${fmt(dist)} ATR from the VWAP (a pullback is within 1 ATR)`),
      P(1.5, pushed ? 1 : 0, `a bar pushing away from the VWAP ${up ? 'up' : 'down'}`),
      P(1.5, x.trend === (up ? 'up' : 'down') ? 1 : 0, `daily structure agrees (${x.trend || 'none'})`),
      P(1, tri(f.quiet, .9, 1.1), `pullback volume ${fmt(f.quiet)}x the previous 20 (quiet < 0.9x)`)
    ];
  }
  // Pin bar at a level: tail of 2x the body or more, body at the far end and inside the previous bar, S/R behind it, then a follow-through bar [DT p32-41]
  function pinBar(f, x, side) {
    const up = side > 0, n = f.n; let best = null;
    for (const k of [1, 2]) {                                                   // the last bar, or the one before it
      const i = n - k, body = Math.abs(f.c[i] - f.o[i]) || 1e-12, tail = up ? Math.min(f.o[i], f.c[i]) - f.l[i] : f.h[i] - Math.max(f.o[i], f.c[i]), far = up ? f.clv(i) >= 2 / 3 : f.clv(i) <= 1 / 3;
      const m = tail >= 2 * body && tail >= .5 * f.rng[i] && far ? 1 : tail >= 1.5 * body && tail >= .4 * f.rng[i] ? .5 : 0;
      if (m > (best ? best.m : 0)) best = { i, k, m, inside: Math.max(f.o[i], f.c[i]) <= f.h[i - 1] && Math.min(f.o[i], f.c[i]) >= f.l[i - 1], bigger: f.rngRel(i) >= 1 };
    }
    const lv = [x.bearTrigger, x.bullTrigger].filter(ok), near = best && (x.atLevel || lv.some(q => Math.abs((up ? f.l[best.i] : f.h[best.i]) - q) / f.a0 <= 1));
    const follow = best && best.k === 2 && (up ? f.c0 > f.h[best.i] : f.c0 < f.l[best.i]);
    return [
      P(3, best ? best.m : 0, best ? `${up ? 'bullish' : 'bearish'} pin bar ${best.k === 1 ? 'on the last bar' : 'one bar ago'} (tail 2x the body or more, close at the ${up ? 'high' : 'low'} end)` : 'no pin bar in the last 2 bars'),
      P(2.5, near ? 1 : 0, 'at a key level (a pin bar in the middle of nowhere does not count)'),
      P(1, best && best.bigger ? 1 : 0, 'range at least the usual of the nearby bars'),
      P(1, best && best.inside ? 1 : 0, 'body inside the previous bar'),
      P(2, best ? (best.k === 2 ? (follow ? 1 : 0) : .4) : 0, best && best.k === 2 ? `follow-through ${follow ? 'closed beyond the pin' : 'not yet beyond the pin'}` : 'follow-through bar still to come')
    ];
  }
  // Cup & handle (bullish) and the inverted one (bearish): two rims, a rounded bottom, a shallow handle under the right rim, then a close beyond the rim [ALC p120]
  function cup(f, x, side) {
    const up = side > 0, n = f.n, W = Math.min(120, n - 2), i0 = n - W, i1 = n - 25, H = i => up ? f.h[i] : -f.l[i], L = i => up ? f.l[i] : -f.h[i], C = i => up ? f.c[i] : -f.c[i];   // inverted prices turn the inverted cup into the same search
    let a = i0; for (let i = i0; i <= i1; i++) if (H(i) > H(a)) a = i;
    let b = a + 1; for (let i = a + 1; i < n - 6; i++) if (L(i) < L(b)) b = i;
    let r = -1; for (let i = b + 3; i < n - 2; i++) if (H(i) > H(i - 1) && H(i) > H(i - 2) && H(i) >= H(i + 1) && H(i) >= H(i + 2) && (r < 0 || H(i) > H(r))) r = i;     // the right rim is a swing high, so a fresh breakout run is not mistaken for it
    if (r < 0) { r = b + 1; for (let i = b + 1; i < n; i++) if (H(i) > H(r)) r = i; }
    const depth = H(a) - L(b), rim = Math.max(H(a), H(r)), rimGap = Math.abs(H(r) - H(a)), shape = (b - a) / Math.max(1, r - a), cupOk = depth >= 3 * f.a0 && rimGap <= .5 * depth && shape >= .2 && shape <= .8;     // no cup unless both rims match and the bottom is not at an end
    let under = 0; for (let i = a; i <= r; i++) if (C(i) <= L(b) + .35 * depth) under++;
    let hl = Infinity; for (let i = r; i < n; i++) hl = Math.min(hl, L(i));
    const hd = (H(r) - hl) / depth, handle = r <= n - 3 ? (hd >= .05 && hd <= .5 ? 1 : hd >= .02 && hd <= .66 ? .5 : 0) : 0;
    const vCup = mean(f.v.slice(a, r + 1)), vHandle = r < n - 1 ? mean(f.v.slice(r + 1)) : NaN, prog = cupOk ? (C(n - 1) - rim) / depth : 0, close = C(n - 1);
    return [
      P(2.5, cupOk ? 1 : 0, cupOk ? `cup ${fmt(depth / f.a0)} ATR deep over ${r - a} bars` : 'no cup (3 ATR deep, rims within half the depth, bottom not at an end) in the last 120 bars'),
      P(1.5, cupOk ? (rimGap <= .25 * depth ? 1 : rimGap <= .5 * depth ? .5 : 0) : 0, 'right rim within 25% of the cup depth of the left rim'),
      P(1, cupOk ? (shape >= .3 && shape <= .7 && under >= .2 * (r - a + 1) ? 1 : shape >= .2 && shape <= .8 ? .5 : 0) : 0, 'rounded bottom near the middle (not a V)'),
      P(2, cupOk ? handle : 0, cupOk && r <= n - 3 ? `handle gave back ${Math.round(Math.max(0, hd) * 100)}% of the cup depth (shallow is 5-50%)` : 'no handle yet'),
      P(1, cupOk && ok(vHandle) ? (vHandle < vCup ? 1 : 0) : 0, 'handle volume below the cup volume'),
      P(2.5, cupOk ? (close > rim ? 1 : close > rim - f.a0 ? .6 : 0) : 0, `${up ? 'close above' : 'close below'} the rim ${fmt(up ? rim : -rim)}`),
      P(1.5, cupOk ? (prog < .4 ? 1 : prog < .8 ? .5 : 0) : 0, `${Math.round(Math.max(0, prog) * 100)}% of the way to the measured target (cup depth beyond the rim)`)
    ];
  }

  // the best match among the strategies switched on (`on`: a Set of ids, or null for all) and the colour shown: 'all', 'green' (bullish) or 'red' (bearish).
  // A pattern whose direction is not decided yet is grey (dir 0) and shows under 'all' only.
  function pick(out, on, col) {
    let best = null;
    for (const s of out) {
      if (on && !on.has(s.id)) continue;
      for (const side of ['bull', 'bear']) {
        if (col === 'green' && side !== 'bull' || col === 'red' && side !== 'bear') continue;
        const q = s[side], grey = !!q.parts.neutral; if (grey && col && col !== 'all') continue;
        if (!best || q.m > best.m) best = { id: s.id, name: s.name, side, dir: grey ? 0 : side === 'bull' ? 1 : -1, m: q.m, parts: q.parts, phase: q.phase };
      }
    }
    return best;
  }

  // all strategies, both sides; `best` is the highest match
  function read(d, x, pats, PB) {
    if (!d || !x || d.c.length < 60 || !ok(x.atr) || !(x.atr > 0)) return null;
    const f = feat(d, x, PB), out = [];
    for (const S of STRATS) {
      const sides = {};
      for (const side of [1, -1]) {
        let parts, extra = {};
        if (S.id === 'trend') parts = trendPull(f, x, side);
        else if (S.id === 'break') { const r = breakRetest(f, x, side); parts = r.parts; extra.phase = r.phase; extra.m = r.m; }
        else if (S.id === 'ob') parts = orderBlock(f, x, side);
        else if (S.id === 'sweep') parts = sweep(f, x, side);
        else if (S.id === 'pattern') parts = pattern(f, x, side, pats);
        else if (S.id === 'wyckoff') parts = wyckoff(f, x, side);
        else parts = { fib, rsi: rsiRegime, vwap: vwapPull, pin: pinBar, cup }[S.id](f, x, side);
        sides[side > 0 ? 'bull' : 'bear'] = Object.assign({ m: extra.m != null ? extra.m : score(parts), parts }, extra);
      }
      out.push({ id: S.id, name: S.name, book: S.book, bull: sides.bull, bear: sides.bear });
    }
    const best = pick(out);
    return { strategies: out, best, close: f.c0, atr: f.a0 };
  }
  return { STRATS, read, pick, score };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = BK;
