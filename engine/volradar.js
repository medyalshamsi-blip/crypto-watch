// Volume-candle radar (round 14, red side added in round 15). Rules only, no network. Not financial advice.
// Round 15 (spot only): every step also runs mirrored. A heavy-volume group can lead to a RED confirmation: -5% or worse inside one hourly
// candle and a 15m burst of -5% across 3 candles or -10% in one candle. A red circle means heavy selling: not a buy, and a warning for a holding.
// Stage 1, Watch: a 15m candle whose taker-BUY volume (or taker-SELL volume) is 2.5x or more the mean of the previous 20 candles'
//   buy (or sell) volume. Volume candles at most 4 candles apart form one group. A group stays on the watch list for 24 hours
//   after its last volume candle.
// Stage 2, 1H +5%: after the volume candle (from the hour that holds it), the coin gains 5% or more inside one hourly candle
//   (measured from the hour's open at each 15m close, so a forming hour counts).
// Stage 3, Confirmed: a fast 15m burst inside the same hour as well: +5% or more across 3 candles (first open to third close)
//   or +10% or more in one candle. Confirmed coins get the green circle, sized by the gain. The same with the signs reversed gives the red circle.
// Point in time: every check at candle j uses candles up to the close of j.
const VR = (() => {
  const M15 = 900e3, H1 = 3600e3;
  const P = { base: 20, mult: 2.5, minBaseUSDT: 10000, groupGap: 4, watchHours: 24, hourGain: 0.05, burstRun: 3, burstGain: 0.05, singleGain: 0.10, outBars: 24, outThr: 0.05 };
  const ok = x => typeof x === 'number' && isFinite(x);

  // 15m candles whose buy or sell volume is a multiple of the previous `base` candles' mean (and the baseline is worth at least minBaseUSDT)
  function events(d, n, p = P) {
    const out = [], pb = new Float64Array(n + 1), ps = new Float64Array(n + 1), sell = i => Math.max(0, d.v[i] - d.tb[i]);
    for (let i = 0; i < n; i++) { pb[i + 1] = pb[i] + d.tb[i]; ps[i + 1] = ps[i] + sell(i); }
    for (let i = p.base; i < n; i++) {
      const bb = (pb[i] - pb[i - p.base]) / p.base, bs = (ps[i] - ps[i - p.base]) / p.base, px = d.c[i - 1];
      const bx = bb > 0 && bb * px >= p.minBaseUSDT ? d.tb[i] / bb : 0, sx = bs > 0 && bs * px >= p.minBaseUSDT ? sell(i) / bs : 0;
      const buy = bx >= p.mult, sl = sx >= p.mult;
      if (buy || sl) out.push({ i, t: d.t[i], kind: buy && sl ? 'both' : buy ? 'buy' : 'sell', bx, sx });
    }
    return out;
  }
  function groups(ev, p = P) {
    const G = []; let cur = null;
    for (const e of ev) {
      if (cur && e.i - cur.last <= p.groupGap) { cur.last = e.i; cur.tLast = e.t; cur.n++; cur.peak = Math.max(cur.peak, e.bx, e.sx); if (cur.kind !== e.kind) cur.kind = 'mixed'; cur.ev.push(e); }
      else { cur = { first: e.i, tFirst: e.t, last: e.i, tLast: e.t, n: 1, kind: e.kind, peak: Math.max(e.bx, e.sx), ev: [e] }; G.push(cur); }
    }
    return G;
  }
  // stages 2 and 3 for one group, walking forward candle by candle
  function stages(d, n, g, p = P, dir = 1) {          // dir 1: gains (green), -1: falls (red); gains below are magnitudes in that direction
    const end = Math.min(n - 1, g.last + Math.round(p.watchHours * H1 / M15)), hs = Math.floor(d.t[g.first] / H1) * H1;
    let i0 = g.first; while (i0 > 0 && d.t[i0 - 1] >= hs) i0--;
    let hour = -1, hOpen = NaN, burst = null, hourBest = 0, hourAt = -1, conf = null;
    for (let j = i0; j <= end; j++) {
      const hk = Math.floor(d.t[j] / H1);
      if (hk !== hour) { hour = hk; hOpen = d.o[j]; burst = null; }
      const hg = dir * (d.c[j] / hOpen - 1);
      if (hg > hourBest) hourBest = hg;
      if (hg >= p.hourGain && hourAt < 0) hourAt = j;
      const run = j - p.burstRun + 1 >= i0 ? dir * (d.c[j] / d.o[j - p.burstRun + 1] - 1) : NaN, one = dir * (d.c[j] / d.o[j] - 1);
      if (ok(run) && run >= p.burstGain && (!burst || run > burst.g)) burst = { g: run, kind: 'run', j };
      if (one >= p.singleGain && (!burst || one >= burst.g)) burst = { g: one, kind: 'one', j };
      if (hg >= p.hourGain && burst) { conf = { j, t: d.t[j] + M15, hg, burst: burst.g, burstKind: burst.kind, gain: Math.max(hg, burst.g), dir }; break; }
    }
    return { hourBest, hourAt, conf };
  }
  // all groups of a coin with their stage and state, as of candle n-1
  function scan(d, n, p = P) {
    const G = groups(events(d, n, p), p), now = d.t[n - 1] + M15;
    for (const g of G) {
      const u = stages(d, n, g, p, 1), w = stages(d, n, g, p, -1);        // the earlier confirmation wins; with none, the side with the bigger hourly move
      const s = u.conf && (!w.conf || u.conf.j <= w.conf.j) ? u : w.conf ? w : w.hourBest > u.hourBest ? w : u;
      g.hourBest = s.hourBest; g.hourAt = s.hourAt; g.conf = s.conf; g.dir = s === w ? -1 : 1;
      g.expires = g.tLast + p.watchHours * H1;
      g.status = g.conf ? 'confirmed' : now > g.expires ? 'expired' : g.hourAt >= 0 ? 'hour' : 'watch';
      g.sinceFirst = d.c[n - 1] / d.o[g.first] - 1;
    }
    return { groups: G, n, at: now };
  }
  // what a confirmation has meant: after the confirming close, the next outBars candles against any hour of the same coins
  function track(items, p = P) {
    const z = () => ({ n: 0, up: 0, dn: 0, close: 0 }), C = z(), Cd = z(), B = z(), add = (b, d, j) => {
      let hi = -Infinity, lo = Infinity; const c0 = d.c[j];
      for (let k = j + 1; k <= j + p.outBars; k++) { if (d.h[k] > hi) hi = d.h[k]; if (d.l[k] < lo) lo = d.l[k]; }
      b.n++; if (hi / c0 - 1 >= p.outThr) b.up++; if (lo / c0 - 1 <= -p.outThr) b.dn++; if (d.c[j + p.outBars] > c0) b.close++;
    };
    for (const { d, n, res } of items) {
      for (let j = 100; j < n - p.outBars - 1; j += 4) add(B, d, j);
      for (const g of res.groups) if (g.conf && g.conf.j < n - p.outBars - 1) add(g.conf.dir < 0 ? Cd : C, d, g.conf.j);
    }
    const pc = (a, b) => b ? Math.round(a / b * 1000) / 10 : null, f = b => ({ n: b.n, up5Pct: pc(b.up, b.n), dn5Pct: pc(b.dn, b.n), closeUpPct: pc(b.close, b.n) });
    return { confirmed: f(C), confirmedDn: f(Cd), base: f(B) };
  }
  // Round 16. Which +/-5% came first inside the next outBars candles after candle j: 1 up, -1 down, 0 both inside one candle, null neither.
  function firstHit(d, j, p = P) {
    const c0 = d.c[j];
    for (let k = j + 1; k <= j + p.outBars; k++) { const u = d.h[k] / c0 - 1 >= p.outThr, w = d.l[k] / c0 - 1 <= -p.outThr; if (u && w) return 0; if (u) return 1; if (w) return -1; }
    return null;
  }
  // The honest version of track(): one confirmation per coin, day and colour, days with more than crashMin confirmations of one colour left out
  // (a market-wide sell-off or squeeze is one event, not hundreds of signals), and "right first" against "wrong first" instead of "+5% sometime".
  // items: [{ s, d, n, res }]. Base: every 4th candle of the same coins, up first and down first.
  function trackClean(items, p = P, crashMin = 60) {
    const rows = [], base = { n: 0, up: 0, dn: 0 }, DAYMS = 864e5;
    for (const { s, d, n, res } of items) {
      for (let j = 100; j < n - p.outBars - 1; j += 4) { const f = firstHit(d, j, p); base.n++; if (f === 1) base.up++; if (f === -1) base.dn++; }
      for (const g of res.groups) if (g.conf && g.conf.j < n - p.outBars - 1) rows.push({ s, day: Math.floor(d.t[g.conf.j] / DAYMS), dir: g.conf.dir, f: firstHit(d, g.conf.j, p), up: d.c[g.conf.j + p.outBars] > d.c[g.conf.j] });
    }
    const perDay = {}; for (const r of rows) { const k = r.day + '|' + r.dir; perDay[k] = (perDay[k] || 0) + 1; }
    const crash = Object.entries(perDay).filter(([, c]) => c > crashMin).map(([k, c]) => { const [day, dir] = k.split('|'); return { day: new Date(day * DAYMS).toISOString().slice(0, 10), dir: +dir, n: c }; });
    const bad = new Set(crash.map(c => Date.parse(c.day) / DAYMS + '|' + c.dir)), seen = new Set(), out = { 1: { n: 0, right: 0, wrong: 0, close: 0 }, '-1': { n: 0, right: 0, wrong: 0, close: 0 } };
    for (const r of rows) {
      const k = r.day + '|' + r.dir, id = r.s + '|' + k; if (bad.has(k) || seen.has(id)) continue; seen.add(id);
      const b = out[r.dir]; b.n++; if (r.f === r.dir) b.right++; if (r.f === -r.dir) b.wrong++; if (r.dir > 0 ? r.up : !r.up) b.close++;
    }
    const pc = (a, b) => b ? Math.round(a / b * 1000) / 10 : null, f = b => ({ n: b.n, rightPct: pc(b.right, b.n), wrongPct: pc(b.wrong, b.n), closeDirPct: pc(b.close, b.n) });
    return { green: f(out[1]), red: f(out[-1]), base: { n: base.n, upFirstPct: pc(base.up, base.n), dnFirstPct: pc(base.dn, base.n) }, crash, raw: rows.length };
  }
  const api = { P, M15, H1, events, groups, stages, scan, track, firstHit, trackClean };
  return api;
})();
if (typeof module !== 'undefined' && module.exports) module.exports = VR;
