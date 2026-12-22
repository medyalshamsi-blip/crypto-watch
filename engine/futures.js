'use strict';
// Futures maths for USDT-M perpetuals: the five modes of Binance's calculator and an estimated liquidation heat map. Pure functions.
// Formulas: Binance support pages "How to Use the Binance Futures Calculator" and "How to Calculate Liquidation Price of USDS-M Futures Contracts".
const FU = (() => {
  // tiers: [[notional cap, maintenance rate %, highest leverage], ...] from data/brackets.json; the maintenance amount follows from them
  function withCum(tiers) { let cum = 0, pm = 0, floor = 0; return tiers.map(([cap, mmr, lev]) => { cum += floor * (mmr - pm) / 100; pm = mmr; const r = { floor, cap, mmr: mmr / 100, lev, cum }; floor = cap; return r; }); }
  const maxLev = T => T.length ? T[0].lev : 0;
  const margin = (q, entry, lev) => q * entry / lev;
  const pnl = (S, q, entry, exit) => S * (exit - entry) * q;
  const target = (S, entry, lev, roi) => entry * (1 + S * roi / lev);          // roi 1 = 100%
  // one-way position. wallet = isolated margin, or the whole futures balance in cross mode with no other position. null = no liquidation price above zero
  function liq(S, q, entry, wallet, T) {
    for (const b of T) {                    // the tier has to match the position's size at the liquidation price itself
      const p = (wallet + b.cum - S * q * entry) / (q * (b.mmr - S)), n = p * q;
      if (p > 0 && n > b.floor && n <= b.cap) return p;
    }
    return null;
  }
  function maxOpen(entry, lev, balance, T) { const cap = Math.max(0, ...T.filter(b => b.lev >= lev).map(b => b.cap)), want = balance * lev, n = T.length ? Math.min(want, cap) : want; return { q: n / entry, notional: n, capped: n < want }; }
  function average(rows) { let q = 0, v = 0; for (const [p, x] of rows) if (p > 0 && x > 0) { q += x; v += p * x; } return q ? { price: v / q, q } : null; }

  // Estimated liquidation map. Every rise in open interest opens as many longs as shorts at that candle's price; each is spread over
  // assumed leverages and sits at its liquidation price until price trades there. A fall in open interest thins out everything still standing.
  const MIX = [[10, .3], [25, .3], [50, .25], [100, .15]];
  function heat(c, oi, mmr, bins = 120, mix = MIX) {   // c: { t, h, l, c }, oi: open interest in coins at the end of each candle
    const n = c.t.length, last = c.c[n - 1]; let lo = Infinity, hi = -Infinity; for (let i = 0; i < n; i++) { lo = Math.min(lo, c.l[i]); hi = Math.max(hi, c.h[i]); }
    lo = Math.min(lo, last * .92); hi = Math.max(hi, last * 1.08); lo = Math.max(lo, last * .75); hi = Math.min(hi, last * 1.3);
    const st = (hi - lo) / bins, cell = new Float32Array(n * bins), L = new Float64Array(bins), S = new Float64Array(bins), bin = p => Math.floor((p - lo) / st);
    for (let i = 0; i < n; i++) {
      for (let b = Math.max(0, bin(c.l[i])); b < bins; b++) L[b] = 0;          // longs above the low, and shorts below the high, are gone
      for (let b = Math.min(bins - 1, bin(c.h[i])); b >= 0; b--) S[b] = 0;
      const d = i ? oi[i] - oi[i - 1] : 0;
      if (d < 0 && oi[i - 1] > 0) { const f = oi[i] / oi[i - 1]; for (let b = 0; b < bins; b++) { L[b] *= f; S[b] *= f; } }
      else if (d > 0) { const p = (c.h[i] + c.l[i] + c.c[i]) / 3; for (const [lev, w] of mix) { const a = bin(p * (1 - 1 / lev + mmr)), z = bin(p * (1 + 1 / lev - mmr)), v = d * p * w; if (a >= 0 && a < bins) L[a] += v; if (z >= 0 && z < bins) S[z] += v; } }
      for (let b = 0; b < bins; b++) cell[i * bins + b] = L[b] + S[b];
    }
    const level = b => lo + (b + .5) * st, top = (A, ok) => { const o = []; for (let b = 0; b < bins; b++) if (ok(b) && A[b] > 0 && A[b] >= Math.max(A[b - 1] || 0, A[b - 2] || 0) && A[b] > Math.max(A[b + 1] || 0, A[b + 2] || 0)) o.push({ p: level(b), usd: A[b] }); return o.sort((x, y) => y.usd - x.usd).slice(0, 3); };   // the three largest separate clusters
    let up = 0, dn = 0, max = 0; for (let b = 0; b < bins; b++) { if (level(b) > last) up += S[b]; else dn += L[b]; } for (const v of cell) if (v > max) max = v;
    return { n, bins, lo, hi, st, cell, max, now: Array.from(L, (v, b) => v + S[b]), above: top(S, b => level(b) > last), below: top(L, b => level(b) < last), up, dn, last };
  }
  return { withCum, maxLev, margin, pnl, target, liq, maxOpen, average, heat, MIX };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = FU;
