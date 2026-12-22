const DAY = 864e5, ok = x => x != null && Number.isFinite(x), last = a => a[a.length - 1], tab = 'x', later = () => {}, store = { get: (k, d) => d, set() {} }, mode = 'live', cfg = {};
const ALL = () => ['BTC', 'ETH'], mxJson = u => fetch(u).then(r => r.json());
const klines = async (s, iv, n) => { const r = await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${s}&interval=${iv}&limit=${n}`); if (!r.ok) throw new Error('HTTP ' + r.status); const a = await r.json(); return { t: a.map(k => +k[0]), c: a.map(k => +k[4]) }; };

// London reversal radar (V5, frozen 22 Dec 2026) and the 4H big-candle rule. Pure functions on Binance USDT-M perpetual candles:
// no network, no clock (the caller passes `now`), so the page and the tests run the same rules. Copied into index.html by embed.py.
// Rules and evidence: project docs london-v5-combined-2026-12-21.md and btc-mtf-all-coins-2026-12-22.md. Paper only.
const LN = (() => {
  const H = 36e5, DAY = 864e5, Q = 9e5;
  const RULE = { vol: 1.25, taker: .55, bars: 4, body: .5, loc: .25, pad: .25, R: .75, fee: .0005, slip: .0005, core: 4 };
  const TIE = 1 - 1e-9;                     // an exact tie passes, whatever the rounding of the decimals
  // cash-market closures that fall on weekdays (JPX, London Stock Exchange, NYSE). shortcut: lists end with 2027, extend them before Jan 2028
  const HOL = {
    tokyo: '2026-11-03 2026-11-23 2026-12-31 2027-01-01 2027-01-11 2027-02-11 2027-02-23 2027-03-22 2027-04-29 2027-05-03 2027-05-04 2027-05-05 2027-07-19 2027-08-11 2027-09-20 2027-09-23 2027-10-11 2027-11-03 2027-11-23 2027-12-31',
    london: '2026-12-25 2026-12-28 2027-01-01 2027-03-26 2027-03-29 2027-05-03 2027-05-31 2027-08-30 2027-12-27 2027-12-28',
    ny: '2026-11-26 2026-11-27 2026-12-24 2026-12-25 2027-01-01 2027-01-18 2027-02-15 2027-03-26 2027-05-31 2027-06-18 2027-07-05 2027-09-06 2027-11-25 2027-11-26 2027-12-24',   // closed or closing early
  };
  const med = a => { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return !s.length ? NaN : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const ema = (c, n) => { const o = [], a = 2 / (n + 1); c.forEach((x, i) => o.push(i ? a * x + (1 - a) * o[i - 1] : x)); return o; };
  function utc(tz, iso, hour) {             // a wall-clock hour in a time zone, as UTC ms (daylight saving handled)
    const g = Date.parse(iso + 'T00:00:00Z') + hour * H, off = t => { const p = {}; for (const x of new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(t))) p[x.type] = +x.value; return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute) - Math.floor(t / 6e4) * 6e4; };
    return g - off(g - off(g));
  }
  function sessions(day) {                  // day = 00:00 UTC, which is 09:00 in Tokyo
    const iso = new Date(day).toISOString().slice(0, 10), wd = new Date(day).getUTCDay(), lon = utc('Europe/London', iso, 8), us = !HOL.ny.includes(iso);
    return { iso, day, open: wd > 0 && wd < 6 && !HOL.tokyo.includes(iso) && !HOL.london.includes(iso), tk1: day + 6.5 * H, lon, h1: lon + H, h2: lon + 2 * H, last: lon + 3 * H, exit: us ? utc('America/New_York', iso, 9.5) : utc('Europe/London', iso, 16.5), us };
  }
  const parse = a => { const d = { t: [], o: [], h: [], l: [], c: [], b: [], q: [], k: [] }; for (const x of a) { d.t.push(+x[0]); d.o.push(+x[1]); d.h.push(+x[2]); d.l.push(+x[3]); d.c.push(+x[4]); d.b.push(+x[5]); d.q.push(+x[7]); d.k.push(+x[10]); } return d; };
  const at = (d, t) => { let lo = 0, hi = d.t.length; while (lo < hi) { const m = (lo + hi) >> 1; if (d.t[m] < t) lo = m + 1; else hi = m; } return lo; };   // first bar opening at or after t
  function merge(d, t0, t1, step) {         // one candle out of the bars in [t0, t1); null when a bar is missing
    const a = at(d, t0), b = at(d, t1); if (b - a !== Math.round((t1 - t0) / step)) return null;
    let h = -Infinity, l = Infinity, base = 0, q = 0, k = 0; for (let i = a; i < b; i++) { h = Math.max(h, d.h[i]); l = Math.min(l, d.l[i]); base += d.b[i]; q += d.q[i]; k += d.k[i]; }
    return { t: t0, o: d.o[a], h, l, c: d.c[b - 1], b: base, q, k };
  }
  function range(d30, s) { const r = merge(d30, s.day, s.tk1, H / 2); return r && { hi: r.h, lo: r.l, mid: (r.h + r.l) / 2, open: r.o }; }
  // the two London hours: every candle that pokes out of one Tokyo edge and closes back inside, and whether volume, takers and VWAP agree
  function sweeps(d30, s, tk, now) {
    const out = []; if (!tk) return out;
    for (let j = 0; j < 2; j++) {
      const t0 = s.lon + j * H; if (now < t0 + H) break;
      const x = merge(d30, t0, t0 + H, H / 2), day = merge(d30, s.lon, t0 + H, H / 2); if (!x) continue;
      const up = x.h > tk.hi, dn = x.l < tk.lo; if (up === dn || !(x.c < tk.hi && x.c > tk.lo)) continue;
      const side = up ? -1 : 1, prev = []; for (let i = 1; i <= 20; i++) { const p = merge(d30, t0 - i * H, t0 - (i - 1) * H, H / 2); if (p) prev.push(p.q); }
      if (prev.length < 20) continue;
      const rvol = x.q / med(prev), taker = side > 0 ? x.k / x.q : 1 - x.k / x.q, vwap = day.q / day.b;
      const why = rvol < RULE.vol ? 'volume ' + rvol.toFixed(2) + '×' : taker < RULE.taker ? 'takers ' + Math.round(taker * 100) + '%' : (x.c - vwap) * side <= 0 ? 'wrong side of VWAP' : '';
      out.push({ side, j, t: t0, ext: side > 0 ? x.l : x.h, bar: x, rvol, taker, vwap, ok: !why, why });
    }
    return out;
  }
  const first = (ws, side) => { const w = ws.find(q => q.side === side); return w && w.ok ? w : null; };   // only the first sweep of a side counts: a weak one uses up the attempt
  function confirm(d15, s, tk, w, now) {    // the first directional close back inside, within four 15m candles
    const edge = w.side > 0 ? tk.lo : tk.hi, S = w.side;
    for (let i = 0; i < RULE.bars; i++) {
      const t = w.t + H + i * Q, n = at(d15, t); if (t + Q > now || d15.t[n] !== t) return { st: 'swept', left: RULE.bars - i };
      if (S > 0 ? d15.l[n] < w.ext : d15.h[n] > w.ext) return { st: 'cancelled', why: 'sweep level broken', t: t + Q };
      const v = merge(d15, s.lon, t + Q, Q), vw = v && v.q / v.b, o = d15.o[n], c = d15.c[n];
      if (!v || (c - o) * S <= 0 || (c - edge) * S <= 0 || (c - vw) * S <= 0) continue;
      const r = d15.h[n] - d15.l[n], pr = []; for (let k = n - 20; k < n; k++) if (k >= 0) pr.push(d15.h[k] - d15.l[k]);
      const strong = Math.abs(c - o) >= RULE.body * med(pr) * TIE && (S > 0 ? c - d15.l[n] : d15.h[n] - c) >= (1 - RULE.loc) * r * TIE;
      return { st: strong ? 'confirmed' : 'weak', why: strong ? '' : 'weak confirmation candle', t: t + Q, c, vwap: vw };
    }
    return { st: 'none', why: 'no confirmation in an hour', t: w.t + H + RULE.bars * Q };
  }
  function atrAt(h1, i, n = 14) { let a = NaN; const o = []; for (let x = 1; x <= i; x++) { const tr = Math.max(h1.h[x] - h1.l[x], Math.abs(h1.h[x] - h1.c[x - 1]), Math.abs(h1.l[x] - h1.c[x - 1])); a = x < n ? NaN : x === n ? 0 : a; o[x] = tr; if (x === n) { let s = 0; for (let y = 1; y <= n; y++) s += o[y]; a = s / n; } else if (x > n) a = (a * (n - 1) + tr) / n; o['a' + x] = a; } return o; }
  // six core checks and four context checks; null = no data. x = { h1, h4, d15, d30, oi: [now, 1h ago], fund, dom, cap, btc }
  function score(x, s, tk, w, cf) {
    const S = w.side, i = at(x.h1, w.t), A = atrAt(x.h1, i), atr = A['a' + i], out = { atr };
    const n4 = at(x.h4, w.t + H - 4 * H + 1), c4 = x.h4.c.slice(0, n4);   // 4H candles already closed at the hour close
    const e50 = ema(c4, 50), e200 = ema(c4, 200), L = c4.length - 1;
    const p0 = at(x.h1, s.day - DAY), p1 = at(x.h1, s.day), pd = S > 0 ? Math.min(...x.h1.l.slice(p0, p1)) : Math.max(...x.h1.h.slice(p0, p1));
    const pct = []; for (let k = i - 720; k < i; k++) if (A['a' + k] > 0) pct.push(A['a' + k] / x.h1.c[k]); pct.sort((a, b) => a - b);
    const cur = atr / x.h1.c[i], rank = pct.filter(v => v <= cur).length / pct.length, flow = merge(x.d15, w.t + H, cf.t, Q), delta = flow ? (2 * flow.k - flow.q) * S : NaN;
    out.core = [
      ['4H trend: EMA 50 ' + (S > 0 ? 'above' : 'below') + ' EMA 200', c4.length < 200 ? null : (e50[L] - e200[L]) * S > 0],
      ['reached the previous day’s ' + (S > 0 ? 'low' : 'high'), p1 - p0 < 24 ? null : (w.ext - pd) * S <= RULE.pad * atr && (w.bar.c - pd) * S > 0],
      ['normal volatility', pct.length < 700 ? null : rank >= .2 && rank <= .9],
      [(S > 0 ? 'buyers' : 'sellers') + ' led the confirmation', Number.isFinite(delta) ? delta > 0 : null],
      ['open interest rose', x.oi ? x.oi[0] > x.oi[1] : null],
      ['funding not crowded', x.fund == null ? null : S > 0 ? x.fund <= .0001 + 1e-12 : x.fund >= -.0001 - 1e-12]];
    const hist = []; for (let i = 1; i <= 20; i++) { const d = s.day - i * DAY, r = range(x.d30, { day: d, tk1: d + 6.5 * H }); if (r) hist.push((r.hi - r.lo) / r.open); }   // the last 20 calendar days, weekends included, as in the study
    const wick = (S > 0 ? Math.min(w.bar.o, w.bar.c) - w.bar.l : w.bar.h - Math.max(w.bar.o, w.bar.c)) / (w.bar.h - w.bar.l);
    out.ctx = [
      ['quiet Tokyo range', hist.length < 10 ? null : (tk.hi - tk.lo) / tk.open <= med(hist)],
      ['long rejection wick', wick >= .25 * TIE && delta > 0],
      ['BTC dominance agrees', x.dom == null ? null : x.dom * (x.btc ? S : -S) > 0],
      ['total market cap agrees', x.cap == null ? null : x.cap * S > 0]];
    out.nCore = out.core.filter(q => q[1]).length; out.nCtx = out.ctx.filter(q => q[1]).length; out.missing = out.core.some(q => q[1] == null);
    out.need = S > 0 ? 3 : 2; out.pass = !out.missing && out.nCore >= RULE.core && out.nCtx >= out.need;
    return out;
  }
  function plan(S, open, ext, atr) {        // 0.75R after fees and slippage; null when the open is already past the sweep
    const stop = ext - S * RULE.pad * atr, entry = open * (1 + S * RULE.slip) * (1 + S * RULE.fee), out = (1 - S * RULE.slip) * (1 - S * RULE.fee), risk = S * (entry - stop * out);
    if (!(risk > 0) || (open - ext) * S <= 0) return null;
    return { side: S, open, stop, entry, out, risk, target: (entry + S * RULE.R * risk) / out };
  }
  const valueR = (p, px) => p.side * (px * p.out - p.entry) / p.risk;
  function track(d15, p, t0, exit, now) {   // stop first when one candle touches both; the rest is closed at the New York open
    let px = p.open;
    for (let n = at(d15, t0); n < d15.t.length && d15.t[n] < exit; n++) {
      const S = p.side, o = d15.o[n], bad = S > 0 ? d15.l[n] : d15.h[n], good = S > 0 ? d15.h[n] : d15.l[n], done = (st, x) => ({ st, px: x, R: valueR(p, x), t: Math.min(d15.t[n] + Q, now) });
      if ((o - p.stop) * S <= 0) return done('stop', o);
      if ((o - p.target) * S >= 0) return done('target', p.target);
      if ((bad - p.stop) * S <= 0) return done('stop', p.stop);
      if ((good - p.target) * S >= 0) return done('target', p.target);
      px = d15.c[n]; if (d15.t[n] + Q >= exit && now >= exit) return done('time', px);
    }
    return { st: 'open', px, R: valueR(p, px), t: now };
  }
  // ---- the 4H big candle: range 1.5x and volume 2x the 20 before it, body at least half the range. Levels are extensions in its own direction.
  const EXT = [1.618, 2.618, 4.236];
  function big4(d, now, path) {             // newest first; path = finer candles for the order of events (else the 4H candles themselves)
    const n = d.c.length, e = [7, 20, 50].map(k => ema(d.c, k)), out = [];
    for (let i = n - 1; i >= 60 && out.length < 6; i--) {
      if (d.t[i] + 4 * H > now) continue;
      let rg = 0, vq = 0; for (let k = i - 20; k < i; k++) { rg += d.h[k] - d.l[k]; vq += d.q[k]; }
      const r = d.h[i] - d.l[i], rr = r / (rg / 20), rv = d.q[i] / (vq / 20), S = Math.sign(d.c[i] - d.o[i]);
      if (!(rr >= 1.5 && rv >= 2 && Math.abs(d.c[i] - d.o[i]) >= .5 * r)) continue;
      const [a, b, c] = e.map(x => x[i]), stack = a > b && b > c ? 1 : a < b && b < c ? -1 : 0, lv = x => S > 0 ? d.l[i] + x * r : d.h[i] - x * r;
      const g = { t: d.t[i], end: d.t[i] + 4 * H, side: S, h: d.h[i], l: d.l[i], c: d.c[i], rr, rv, stack, signal: stack === S, start: lv(0), mid: lv(.5), ext: EXT.map(lv), hit: [], st: 'waiting', at: null };
      const p = path && path.t[0] <= g.end ? path : d; let filled = null; g.cl = 'open';   // cl: the same trade entered at the candle's close instead
      for (let k = at(p, g.end); k < p.t.length; k++) { if (((S > 0 ? p.l[k] : p.h[k]) - g.start) * S <= 0) { g.cl = 'stopped'; break; } if (((S > 0 ? p.h[k] : p.l[k]) - g.ext[1]) * S >= 0) { g.cl = 'target'; break; } }
      for (let k = at(p, g.end); k < p.t.length; k++) {
        const bad = S > 0 ? p.l[k] : p.h[k], good = S > 0 ? p.h[k] : p.l[k], brk = (bad - g.start) * S <= 0;
        if (filled == null && (bad - g.mid) * S <= 0 && p.t[k] < g.end + DAY && !g.hit.length) { filled = k; g.fillAt = p.t[k]; g.st = 'filled'; }
        if (brk) { g.st = filled != null ? 'stopped' : 'cancelled'; g.at = p.t[k]; break; }
        EXT.forEach((_, z) => { if (!g.hit.includes(EXT[z]) && (good - g.ext[z]) * S >= 0) g.hit.push(EXT[z]); });
        if (filled != null && k > filled && g.hit.includes(2.618)) { g.st = 'target'; g.at = p.t[k]; break; }
        if (filled == null && (g.hit.length || p.t[k] >= g.end + DAY)) { g.st = g.hit.length ? 'ran without a pullback' : 'expired'; g.at = g.at || p.t[k]; if (g.hit.length === 3) break; }
      }
      out.push(g);
    }
    return out;
  }
  // BTC dominance (percentage points) and total market cap (%) over the UTC day before each date, from today's coin supplies and Binance daily closes.
  // coins: [{ btc, sup, t: [day opens], c: [closes] }], stable: dollars held in stablecoins (taken as unchanged). shortcut: about 100 coins and today's supplies stand in for CoinMarketCap's totals
  function macro(coins, stable, days) {
    const out = {}, close = (x, d) => { const i = x.t.indexOf(d); return i < 0 ? NaN : x.c[i]; };
    for (const D of days) {
      let a = stable, b = stable, ba = 0, bb = 0;
      for (const x of coins) { const p = close(x, D - 2 * DAY) * x.sup, q = close(x, D - DAY) * x.sup; if (!(p > 0 && q > 0)) continue; a += p; b += q; if (x.btc) { ba = p; bb = q; } }
      if (ba && bb) out[new Date(D).toISOString().slice(0, 10)] = [(bb / b - ba / a) * 100, (b / a - 1) * 100];
    }
    return out;
  }
  return { RULE, EXT, macro, sessions, parse, at, merge, range, sweeps, first, confirm, score, plan, valueR, track, big4, med, ema };
})();

// ---------------------------------------------------------------- London tab: the London reversal radar (V5 rules, engine/london.js) on Binance USDT-M perpetuals. Paper only.
// Every rule works on closed candles, so a day the page missed is worked out later from history and gives the same log.
const LD = { log: store.get('ld.log', {}), days: store.get('ld.days', {}), macro: store.get('ld.macro', null), uni: store.get('ld.uni', matchMedia('(max-width: 600px)').matches ? 'watch' : 'all'), syms: null, gate: {}, tk: {}, px: null, stage: '', busy: '', done: 0, total: 0, fail: 0, err: '', at: 0, sel: null, k15: {}, ch: {}, big: null, asked: false };
const LD_FREEZE = '2026-12-22', LD_BACK = 19, HR = 36e5, ldIso = t => new Date(t).toISOString().slice(0, 10), ldToday = () => Math.floor(Date.now() / DAY) * DAY;
const LD_FINAL = ['stop', 'target', 'time', 'blocked', 'skipped', 'cancelled', 'weak', 'none'], LD_TRADE = ['stop', 'target', 'time', 'open'];
// Binance futures data. The weight budget is shared with whatever else runs on this internet connection, so stay at half of Binance's 2,400 a minute.
const FX = { used: [] };
async function fx(path, w = 1) {
  for (;;) { const now = Date.now(); FX.used = FX.used.filter(x => now - x[0] < 60e3); if (FX.used.reduce((a, x) => a + x[1], 0) + w <= 1200) break; await new Promise(r => setTimeout(r, 400)); }
  FX.used.push([Date.now(), w]);
  const r = await fetch('https://fapi.binance.com' + path, { cache: 'no-store' });
  if (r.status === 429 || r.status === 418) FX.used.push([Date.now(), 1200]);
  if (!r.ok) throw new Error('HTTP ' + r.status); return r.json();
}
const fxK = (sym, iv, q, limit) => fx(`/fapi/v1/klines?symbol=${sym}&interval=${iv}${Object.entries(q).map(([k, v]) => `&${k}=${v}`).join('')}&limit=${limit}`, limit < 100 ? 1 : limit < 500 ? 2 : limit <= 1000 ? 5 : 10).then(LN.parse);
async function fxPool(list, n, fn) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) { const x = list[i++]; try { await fn(x); } catch (e) { LD.fail++; LD.err = e.message; } } })); }
const K1000 = new Set(['FLOKI', 'PEPE', 'BONK', 'SHIB', 'LUNC', 'XEC', 'SATS', 'RATS', 'CAT', 'CHEEMS', 'WHY']), perpOf = c => (K1000.has(c) ? '1000' : '') + c + 'USDT', ldName = sym => sym.replace(/USDT$/, '');
async function ldSyms() {
  if (!LD.syms) { const j = await fx('/fapi/v1/exchangeInfo'); LD.syms = j.symbols.filter(x => x.contractType === 'PERPETUAL' && x.quoteAsset === 'USDT' && x.underlyingType === 'COIN' && x.status === 'TRADING').map(x => x.symbol); }
  return LD.uni === 'all' ? LD.syms : ALL().map(perpOf).filter(x => LD.syms.includes(x));
}
async function ldGate() {                    // BTC's completed daily candle sets the side for the next day
  if (LD.gate[ldIso(ldToday())]) return;
  const d = await fxK('BTCUSDT', '1d', {}, 40);
  d.t.forEach((t, i) => { if (t < ldToday()) LD.gate[ldIso(t + DAY)] = { dir: Math.sign(d.c[i] - d.o[i]), o: d.o[i], c: d.c[i] }; });
}
async function ldMacro() {                   // once a day: BTC dominance and total market cap over the previous UTC day
  const today = ldIso(ldToday()); if (LD.macro && LD.macro.at === today) return;
  const j = await mxJson('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=100&page=1'), coins = []; let stable = 0;
  const flat = x => Math.abs(x.current_price - 1) < .03 && Math.abs(x.price_change_percentage_24h || 0) < 1;
  for (const x of j) if (flat(x)) stable += x.market_cap || 0;
  await fxPool(j.filter(x => !flat(x) && !/wrapped|staked|bridged|restaked|peg/i.test(x.name)), 6, async x => {
    try { const d = await klines(x.symbol.toUpperCase() + 'USDT', '1d', 30); if (Math.abs(last(d.c) / x.current_price - 1) < .1) coins.push({ btc: x.symbol === 'btc', sup: x.circulating_supply, t: d.t, c: d.c }); } catch (e) { /* not on Binance spot: left out of both days */ }
  });
  LD.macro = { at: today, n: coins.length, m: LN.macro(coins, stable, Array.from({ length: LD_BACK + 6 }, (_, i) => ldToday() - i * DAY)) }; store.set('ld.macro', LD.macro);
}
// one sweep, from the hourly close to the end of the trade; returns the log entry as it stands at the moment of the candles
async function ldFollow(sym, s, tk, w, old, d30) {
  const e = Object.assign({ d: s.iso, s: sym, side: w.side, j: w.j, t: w.t, ext: w.ext, hi: tk.hi, lo: tk.lo, rv: +w.rvol.toFixed(2), tb: +w.taker.toFixed(3) }, old || {}), g = LD.gate[s.iso];
  e.on = !!g && g.dir === w.side;
  const at = Date.now(), d15 = await fxK(sym, '15m', { startTime: s.lon - 5 * HR, endTime: s.exit - 1 }, 99), cf = LN.confirm(d15, s, tk, w, at);
  LD.k15[e.d + sym] = d15;
  if (cf.st !== 'confirmed') { e.st = cf.st; e.why = cf.why || ''; e.left = cf.left; return e; }
  e.ct = cf.t;
  if (!e.core) {
    const c = w.t + HR, [h1, h4, d30x, oi, fu] = await Promise.all([fxK(sym, '1h', { endTime: c - 1 }, 1000), fxK(sym, '4h', { endTime: c - 1 }, 499), d30 && s.day - d30.t[0] > 30 * DAY ? d30 : fxK(sym, '30m', { endTime: c - 1 }, 1500),
      fx(`/futures/data/openInterestHist?symbol=${sym}&period=5m&startTime=${c - 70 * 6e4}&endTime=${c}&limit=30`).catch(() => []), fx(`/fapi/v1/fundingRate?symbol=${sym}&startTime=${c - 9 * HR}&endTime=${c - 1}&limit=20`).catch(() => [])]);
    const oiAt = m => { const x = oi.find(q => +q.timestamp === c - m * 6e4); return x ? +x.sumOpenInterest : NaN; }, o = [oiAt(5), oiAt(65)], M = LD.macro && LD.macro.m[s.iso] || [];
    const sc = LN.score({ h1, h4, d15, d30: d30x, oi: o.every(ok) ? o : null, fund: fu.length ? +last(fu).fundingRate : null, dom: M[0], cap: M[1], btc: sym === 'BTCUSDT' }, s, tk, w, cf);
    Object.assign(e, { atr: sc.atr, core: sc.core.map(q => q[1] == null ? '-' : +q[1]).join(''), ctx: sc.ctx.map(q => q[1] == null ? '-' : +q[1]).join(''), need: sc.need, pass: sc.pass, miss: sc.missing });
  }
  if (!e.pass) { e.st = 'blocked'; e.why = e.miss ? 'data missing' : e.core.split('1').length - 1 < LN.RULE.core ? 'core checks ' + (e.core.split('1').length - 1) + ' of 6' : 'context checks ' + (e.ctx.split('1').length - 1) + ' of 4, needs ' + e.need; return e; }
  const n = LN.at(d15, cf.t); if (d15.t[n] !== cf.t) { e.st = 'confirmed'; e.why = ''; return e; }
  const p = LN.plan(w.side, d15.o[n], w.ext, e.atr); if (!p) { e.st = 'skipped'; e.why = 'opened beyond the sweep'; return e; }
  const other = LD.log[s.iso + '|' + sym + '|' + -w.side]; if (other && LD_TRADE.includes(other.st) && other.ct < cf.t && (other.st === 'open' || other.xt > cf.t)) { e.st = 'skipped'; e.why = 'already in a trade on this coin'; return e; }
  const r = LN.track(d15, p, cf.t, s.exit, at); Object.assign(e, { open: p.open, stop: p.stop, target: p.target, px: r.px, R: r.R, st: r.st, xt: r.t, why: '' });
  if (r.st !== 'open') { const f = await fx(`/fapi/v1/fundingRate?symbol=${sym}&startTime=${cf.t + 1}&endTime=${r.t - 1}&limit=20`).catch(() => []); e.fund = f.reduce((a, x) => a + +x.fundingRate, 0); e.R -= w.side * e.fund * p.open / p.risk; }
  return e;
}

async function ldScan(days, tag) {           // all coins, one or more days (oldest first)
  const syms = await ldSyms(), lastS = last(days), start = days[0].lon - 20 * HR, limit = Math.min(1000, Math.ceil((Math.min(lastS.h2, Date.now()) - start) / (HR / 2)) + 1), n0 = LD.fail;
  LD.busy = tag; LD.done = 0; LD.total = syms.length;
  await Promise.all([ldGate(), ldMacro().catch(e => { LD.macroErr = e.message; })]);
  for (const s of days) LD.days[s.iso] = Object.assign({}, LD.days[s.iso], { uni: LD.uni, n: 0, raw: 0 });
  await fxPool(syms, 8, async sym => {
    LD.done++; const at = Date.now(), d30 = await fxK(sym, '30m', { startTime: start }, limit);
    for (const s of days) {
      const tk = LN.range(d30, s); if (!tk) continue; const D = LD.days[s.iso], ws = LN.sweeps(d30, s, tk, at); D.n++; D.raw += ws.length;
      if (s.day === ldToday()) LD.tk[sym] = { hi: tk.hi, lo: tk.lo, ws };
      for (const side of [-1, 1]) { const w = LN.first(ws, side), k = s.iso + '|' + sym + '|' + side; if (w && !(LD.log[k] && LD_FINAL.includes(LD.log[k].st))) LD.log[k] = await ldFollow(sym, s, tk, w, LD.log[k]); }
    }
    if (LD.done % 40 === 0 && tab === 'london') later();
  });
  LD.busy = ''; LD.at = Date.now(); LD.fail -= n0; return LD.fail < syms.length * .03;
}
;window.__LD={LD,LN,ldScan,ldFollow,ldMacro,ldGate,ldSyms,fxK,FX};
