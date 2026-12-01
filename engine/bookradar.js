// Book-strategy radar (round 14). Rules only, no network. Not financial advice.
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
    { id: 'wyckoff', name: 'Wyckoff / effort', book: 'TAD §3' }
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
    const rsi = x.rsi, e20 = E20[n - 1], e50 = E50[n - 1], e200 = E200[n - 1];
    const stack = c0 > e20 && e20 > e50 && e50 > e200 ? 1 : c0 < e20 && e20 < e50 && e50 < e200 ? -1 : 0;
    const note = (re, k) => { for (const t of x.notes || []) { const m = re.exec(t); if (m) return +m[k]; } return 0; };
    return { n, c0, a0, c, h, l, v, o, rng, e20, e50, e200, rsi, stack, volRel, rngRel, clv, avg,
      testsUp: note(/bull trigger tested (\d+)x/, 1), testsDn: note(/bear trigger tested (\d+)x/, 1),
      compress: avg(rng, n - 8, n - 1) / avg(rng, n - 28, n - 9), quiet: avg(v, n - 8, n - 1) / avg(v, n - 28, n - 9) };
  }
  const lastEv = (x, side, within) => { const e = (x.events || [])[(x.events || []).length - 1]; return e && e.kind.endsWith(side > 0 ? 'up' : 'down') && x.events.length && (within == null || (x._n - 1 - e.t) <= within) ? e : null; };

  // ------------------------------------------------------------ the six strategies, one side at a time (side +1 long, -1 short)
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
    const i = n - 1, body = Math.abs(f.c[i] - f.o[i]) || 1e-12, lw = Math.min(f.o[i], f.c[i]) - f.l[i], uw = f.h[i] - Math.max(f.o[i], f.c[i]);
    const conf = up ? (lw >= 2 * body && lw >= .5 * f.rng[i]) || (f.c[i] > f.o[i] && f.clv(i) > 2 / 3 && f.volRel(i) >= 1.2) : (uw >= 2 * body && uw >= .5 * f.rng[i]) || (f.c[i] < f.o[i] && f.clv(i) < 1 / 3 && f.volRel(i) >= 1.2);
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
        else parts = wyckoff(f, x, side);
        sides[side > 0 ? 'long' : 'short'] = Object.assign({ m: extra.m != null ? extra.m : score(parts), parts }, extra);
      }
      out.push({ id: S.id, name: S.name, book: S.book, long: sides.long, short: sides.short });
    }
    let best = null;
    for (const s of out) for (const side of ['long', 'short']) { const m = s[side].m; if (!best || m > best.m) best = { id: s.id, name: s.name, side, dir: side === 'long' ? 1 : -1, m, parts: s[side].parts, phase: s[side].phase }; }
    if (best.parts && best.parts.neutral) best.dir = 0;                   // a pattern whose direction is not decided yet is drawn grey
    return { strategies: out, best, close: f.c0, atr: f.a0 };
  }
  return { STRATS, read, score };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = BK;
