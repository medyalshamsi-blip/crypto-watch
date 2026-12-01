"""Copy of the trading project doc claude/playbook-scanner.py, kept here so the nightly scheduled task can clone and run it instead of retyping it. Update both together."""
"""Playbook scanner: the measurable rules of claude/trading-playbook.md run on daily OHLCV.
Book checks from the diagrams (worn triggers, approach effort, break quality) added 27 Nov 2026.
It is the second opinion that every analysis adds next to the usual indicator/forecast read.

  python3 scanner.py BINANCE:PEPEUSDT BINANCE:TRUMPUSDT     # latest get_ohlcv result per symbol, read from the session transcript
  python3 scanner.py --selftest
Thresholds marked (ours) are operational choices, not from the books.
"""
import glob, json, os, sys
import numpy as np, pandas as pd


# ---------------------------------------------------------------- data
def from_transcript(sym):
    """Latest TradingView get_ohlcv payload for `sym` found in any session transcript."""
    out = None
    for f in sorted(glob.glob('/root/.claude/projects/*/*.jsonl'), key=os.path.getmtime):
        for line in open(f):
            if sym not in line or 'tool_result' not in line:
                continue
            try:
                blocks = json.loads(line)['message']['content']
            except Exception:
                continue
            for b in blocks if isinstance(blocks, list) else []:
                if not isinstance(b, dict) or b.get('type') != 'tool_result':
                    continue
                c = b.get('content')
                for t in ([c] if isinstance(c, str) else [x.get('text', '') for x in c or [] if isinstance(x, dict)]):
                    try:
                        r = json.loads(t)
                    except Exception:
                        continue
                    if isinstance(r, dict) and r.get('symbol') == sym and 'bars' in r:
                        out = r
    if out is None:
        raise SystemExit(f'no get_ohlcv result for {sym} in the transcript: fetch it first')
    df = pd.DataFrame(out['bars'])                      # works for both columns and rows formats
    df.index = pd.to_datetime(df.t, unit='s')
    return df[['o', 'h', 'l', 'c', 'v']].astype(float).sort_index()


# ---------------------------------------------------------------- indicators
def ema(s, n): return s.ewm(span=n, adjust=False).mean()
def rma(s, n): return s.ewm(alpha=1 / n, adjust=False).mean()
def rsi(c, n=14):
    d = c.diff(); return 100 - 100 / (1 + rma(d.clip(lower=0), n) / rma(-d.clip(upper=0), n))
def atr(df, n=14):
    tr = pd.concat([df.h - df.l, (df.h - df.c.shift()).abs(), (df.l - df.c.shift()).abs()], axis=1).max(axis=1)
    return rma(tr, n)


# ---------------------------------------------------------------- structure [TAD][SMC]
def pivots(df, k=2):
    """5-bar fractals: middle high (low) strictly beyond the 2 bars each side. Bars equal to the middle
    do not count [TAD], so a plateau of equal highs is one pivot (at its first bar) judged on the bars around it."""
    def find(x):
        out, n = [], len(x)
        for i in range(k, n):
            if x[i] == x[i - 1]:
                continue                                   # inside a plateau: handled at its first bar
            j = i
            while j + 1 < n and x[j + 1] == x[i]:
                j += 1
            if j + k < n and all(x[i] > x[i - m] for m in range(1, k + 1)) and all(x[i] > x[j + m] for m in range(1, k + 1)):
                out.append(i)
        return out
    return find(df.h.values), find(-df.l.values)


def structure(df, k=2):
    """Close-based BOS / CHoCH walk. A pivot becomes usable k bars after it prints."""
    ph, pl = pivots(df, k)
    c, h, l = df.c.values, df.h.values, df.l.values
    trend, events = None, []
    sh = sl = None                     # index of the active (unbroken) swing high / low
    bh = bl = -1                       # last broken pivot: only later pivots can become active
    for t in range(len(df)):
        sh = max([i for i in ph if bh < i and i + k <= t], default=None)
        sl = max([i for i in pl if bl < i and i + k <= t], default=None)
        if sh is not None and c[t] > h[sh]:
            kind = 'CHoCH up' if trend == 'down' else 'BOS up'
            strong = sh + int(np.argmin(l[sh:t + 1]))          # the low that produced the break
            events.append(dict(t=t, kind=kind, level=h[sh], strong=strong)); trend, bh = 'up', sh
        elif sl is not None and c[t] < l[sl]:
            kind = 'CHoCH down' if trend == 'up' else 'BOS down'
            strong = sl + int(np.argmax(h[sl:t + 1]))
            events.append(dict(t=t, kind=kind, level=l[sl], strong=strong)); trend, bl = 'down', sl
    sh = max([i for i in ph if bh < i], default=None)          # live triggers include fresh pivots
    sl = max([i for i in pl if bl < i], default=None)
    return dict(trend=trend, events=events, ph=ph, pl=pl, sh=sh, sl=sl)


# ---------------------------------------------------------------- scan
def scan(df, name=''):
    df = df.copy()
    A = atr(df); E20, E50, E200 = ema(df.c, 20), ema(df.c, 50), ema(df.c, 200); R = rsi(df.c)
    rng = df.h - df.l
    df['rv'] = df.v / df.v.rolling(20).mean().shift(1)            # relative volume vs prior 20 bars
    df['rr'] = rng / rng.rolling(20).mean().shift(1)              # relative range
    df['clv'] = ((df.c - df.l) / rng.replace(0, np.nan)).fillna(0.5)
    n, c0, a0 = len(df), df.c.iloc[-1], A.iloc[-1]
    S = structure(df)
    tr, ev = S['trend'], S['events']
    up = tr == 'up'
    pts, notes = [], []                                           # (+1 bull / -1 bear, reason)

    def vote(v, why): pts.append((v, why))

    # 1 bias: structure, EMAs, RSI regime
    last = ev[-1] if ev else None
    if last:
        vote(2 if up else -2, f"structure {tr} since {last['kind']} {df.index[last['t']]:%d %b} at {last['level']:.5g}")
    strong_i = last['strong'] if last else None
    strong_lv = (df.l if up else df.h).iloc[strong_i] if last else np.nan
    align = 'bull' if c0 > E20.iloc[-1] > E50.iloc[-1] > E200.iloc[-1] else 'bear' if c0 < E20.iloc[-1] < E50.iloc[-1] < E200.iloc[-1] else 'mixed'
    if align != 'mixed':
        vote(1 if align == 'bull' else -1, f"EMA 20/50/200 stacked {align}")
    r40 = R.iloc[-40:]
    regime = 'bull (40-80)' if r40.min() >= 38 and r40.max() >= 60 else 'bear (20-60)' if r40.max() <= 62 and r40.min() <= 40 else 'transition'
    if regime != 'transition':
        vote(1 if regime.startswith('bull') else -1, f"RSI regime {regime}, now {R.iloc[-1]:.1f}")

    # 2 trend quality vs EMA20, graded only inside the current trend (max 40 bars) (ours: thresholds)
    quality, t0 = 'n/a', n
    if tr:
        t0 = ev[-1]['t']
        for e_ in reversed(ev):                            # first event of the current same-direction run
            if e_['kind'].endswith('up') != up:
                break
            t0 = e_['strong']                              # trend starts at the swing that launched it
        start = max(t0, n - 40)
        w, e, a = df.iloc[start:], E20.iloc[start:], A.iloc[start:]
        if len(w) < 10:
            quality = f'too young to grade ({len(w)} bars)'
        else:
            wrong = (w.c < e).mean() if up else (w.c > e).mean()
            exc = (((e - w.l) if up else (w.h - e)).clip(lower=0) / a).max()
            quality = 'strong' if wrong <= .10 and exc <= .5 else 'healthy' if wrong <= .35 and exc <= 1.5 else 'weak/choppy'
            quality += f' ({wrong:.0%} of closes on the wrong side of EMA20, max excursion {exc:.1f} ATR, {len(w)} bars)'

    # 3 current leg: impulse vs pullback [DT][TAD]
    pull = 'n/a'
    if last:
        s = strong_i
        ext = s + int((df.h.iloc[s:] if up else -df.l.iloc[s:]).values.argmax())      # leg extreme since strong point
        imp, pb = df.iloc[s:ext + 1], df.iloc[ext + 1:]
        leg = abs(df.h.iloc[ext] - df.l.iloc[s]) if up else abs(df.h.iloc[s] - df.l.iloc[ext])
        if len(pb):
            depth = ((df.h.iloc[ext] - pb.l.min()) if up else (pb.h.max() - df.l.iloc[ext])) / leg
            vr = pb.v.mean() / imp.v.mean()
            counter = ((pb.rr > 1.5) & ((pb.clv < .3) if up else (pb.clv > .7))).any()
            stepv = (pb.l.diff() < 0) if up else (pb.h.diff() > 0)
            run = int(stepv.groupby((~stepv).cumsum()).sum().max()) if len(pb) > 1 else 0
            strong_sig = sum([depth > .618, vr >= 1, bool(counter), run >= 4])
            pull = 'strong (range/reversal risk)' if strong_sig >= 2 else 'weak (continuation)' if depth < .5 and vr < .8 and not counter else 'moderate'
            notes.append(f"pullback {pull}: depth {depth:.0%} of leg, volume {vr:.2f}x impulse, strong counter bar {'yes' if counter else 'no'}, {run} straight {'lower lows' if up else 'higher highs'}")
            if pull.startswith('weak'):
                vote(1 if up else -1, 'pullback is weak, so the trend should continue')
            elif pull.startswith('strong'):
                vote(-1 if up else 1, 'pullback is strong, so trend continuation is at risk')
            fib = (df.h.iloc[ext] - c0) / leg if up else (c0 - df.l.iloc[ext]) / leg
            gz = .5 <= fib <= .618
            notes.append(f"price retraces {fib:.0%} of the leg" + (' (inside the 50-61.8% zone)' if gz else ''))
        else:
            notes.append('no pullback yet: price is extending the leg'); gz = False

    # 4 thrust on the last two swings in trend direction [TAD]
    pv = [i for i in (S['ph'] if up else S['pl']) if i >= t0]     # swings inside the current trend only
    if tr and len(pv) >= 3:
        x = (df.h if up else -df.l).values[pv[-3:]]
        t1, t2 = x[1] - x[0], x[2] - x[1]
        if t2 < t1:
            vote(-1 if up else 1, f"thrust shrinking ({abs(t2) / a0:.1f} vs {abs(t1) / a0:.1f} ATR)")

    # 5 effort vs result: 20-bar price/volume table [TAD]
    pc = df.c.iloc[-1] / df.c.iloc[-21] - 1; vc = df.v.iloc[-10:].mean() / df.v.iloc[-20:-10].mean() - 1
    pv_read = ('strong bull' if vc > 0 else 'weak bull') if pc > 0 else ('strong bear' if vc > 0 else 'weak bear')
    vote({'strong bull': 1, 'weak bull': 0, 'strong bear': -1, 'weak bear': 0}[pv_read], f"20-bar price {pc:+.0%} with volume {vc:+.0%}: {pv_read}")

    # 6 last 3 bars: candle + volume flags (ours: thresholds); the last bar may still be forming
    flags = []
    for i in range(n - 3, n):
        b = df.iloc[i]; body = abs(b.c - b.o); r_ = b.h - b.l or 1e-12
        upb = b.c > df.c.iloc[i - 1]
        f = []
        if b.rv >= 2: f.append('volume spike')
        if b.rr > 1.5 and b.rv >= 1.2 and ((upb and b.clv > .7) or (not upb and b.clv < .3)): f.append('genuine ' + ('up' if upb else 'down') + ' bar')
        if b.rr > 1.5 and b.rv < .8: f.append('suspect ' + ('up' if upb else 'down') + ' bar (low volume)')
        if b.rr < .6 and b.rv >= 1.5: f.append('absorption (narrow bar, heavy volume)')
        if not upb and b.rv < .7 and b.clv >= .5: f.append('no-supply test')
        if min(b.o, b.c) - b.l >= 2 * body and min(b.o, b.c) - b.l >= .6 * r_: f.append('bull pin')
        if b.h - max(b.o, b.c) >= 2 * body and b.h - max(b.o, b.c) >= .6 * r_: f.append('bear pin')
        if f: flags.append(f"{df.index[i]:%d %b}: " + ', '.join(f))
    recent = {f"{d:%d %b}" for d in df.index[-2:]}           # only the last two bars vote
    lastf = ' '.join(x for x in flags if x[:6] in recent)
    for key, v in (('genuine up', 1), ('no-supply test', 1), ('bull pin', 1), ('genuine down', -1), ('bear pin', -1), ('suspect up', -1), ('suspect down', 1)):
        if key in lastf: vote(v, f"recent bar: {key}")

    # 7 order blocks: last opposite candle before each structure break [SMC]
    obs = []
    for e_ in ev:
        bull = e_['kind'].endswith('up'); s = e_['strong']
        j = next((j for j in range(s, max(s - 6, 0), -1) if (df.c.iloc[j] < df.o.iloc[j]) == bull), s)
        lo, hi = df.l.iloc[j], df.h.iloc[j]
        nxt = df.iloc[j + 1:j + 4]
        after = df.iloc[e_['t'] + 1:]
        tested = (after.l <= hi).any() if bull else (after.h >= lo).any()
        crit = dict(sweep=(lo < df.l.iloc[max(j - 10, 0):j].min()) if bull else (hi > df.h.iloc[max(j - 10, 0):j].max()),
                    imbalance=(nxt.l.min() > hi) if bull else (nxt.h.max() < lo),
                    volume=(df.rv.iloc[j] >= 1.2) or (nxt.rv.mean() >= 1.2),
                    untested=not tested)
        obs.append(dict(bull=bull, lo=lo, hi=hi, date=df.index[j], score=1 + sum(crit.values()), **crit))
    dem = [o for o in obs if o['bull'] and o['untested'] and o['hi'] < c0]
    sup = [o for o in obs if not o['bull'] and o['untested'] and o['lo'] > c0]
    dem = max(dem, key=lambda o: o['hi'], default=None); sup = min(sup, key=lambda o: o['lo'], default=None)
    near = None
    for o, v in ((dem, 1), (sup, -1)):
        if o and min(abs(c0 - o['hi']), abs(c0 - o['lo'])) <= a0:
            near = o; vote(v, f"price within 1 ATR of untested {'demand' if v > 0 else 'supply'} OB {o['lo']:.5g}-{o['hi']:.5g} (validity {o['score']}/5)")
    if up and last and gz:
        vote(1, 'pullback sits in the 50-61.8% zone of the up leg')
    if not up and last and gz:
        vote(-1, 'bounce sits in the 50-61.8% zone of the down leg')

    # 8 liquidity: equal highs / lows still untaken (ours: 0.25 ATR tolerance)
    def pools(idx, hi):
        lv = (df.h if hi else df.l).values; out = []
        for x in range(len(idx)):
            for y in range(x + 1, len(idx)):
                i, j = idx[x], idx[y]
                if abs(lv[i] - lv[j]) <= .25 * a0:
                    later = df.h.values[j + 1:].max(initial=-np.inf) if hi else df.l.values[j + 1:].min(initial=np.inf)
                    if (later < max(lv[i], lv[j])) if hi else (later > min(lv[i], lv[j])):
                        out.append(max(lv[i], lv[j]) if hi else min(lv[i], lv[j]))
        return out
    liq_up = min([p for p in pools(S['ph'][-12:], True) if p > c0], default=None)
    liq_dn = max([p for p in pools(S['pl'][-12:], False) if p < c0], default=None)

    # 9 plan: triggers, stops beyond structure + 0.5 ATR, R:R to the next level (ours: buffer)
    sh_lv = df.h.iloc[S['sh']] if S['sh'] is not None else df.h.iloc[-20:].max()
    sl_lv = df.l.iloc[S['sl']] if S['sl'] is not None else df.l.iloc[-20:].min()
    above = [x for x in [sup['lo'] if sup else None, liq_up, sh_lv] if x and x > c0 * 1.002]
    below = [x for x in [dem['hi'] if dem else None, liq_dn, sl_lv] if x and x < c0 * .998]
    t_up, t_dn = (min(above) if above else np.nan), (max(below) if below else np.nan)
    stop_l, stop_s = sl_lv - .5 * a0, sh_lv + .5 * a0
    rr_l = (t_up - c0) / (c0 - stop_l) if c0 > stop_l else np.nan
    rr_s = (c0 - t_dn) / (stop_s - c0) if stop_s > c0 else np.nan

    # 10 book checks from the diagrams (rebuild of 27 Nov 2026)
    # a) tests of each trigger since it formed [TAD p98-99, SMC p69]: 1st test strongest, 3+ tests wear the level out
    def tests(i, hi):
        if i is None:
            return 0
        lv, cnt, touching = (df.h if hi else df.l).iloc[i], 0, False
        for q in range(i + 3, n):
            t_ = (df.h.iloc[q] >= lv - .25 * a0 and df.c.iloc[q] < lv) if hi else (df.l.iloc[q] <= lv + .25 * a0 and df.c.iloc[q] > lv)
            cnt += t_ and not touching; touching = t_
        return cnt
    n_up, n_dn = tests(S['sh'], True), tests(S['sl'], False)
    notes.append(f"bull trigger tested {n_up}x, bear trigger tested {n_dn}x since they formed (1st test strongest, 3+ wears a level out)")
    if up and n_up >= 3:
        vote(1, f"resistance worn by {n_up} tests in an uptrend, so a break up is more likely")
    if tr == 'down' and n_dn >= 3:
        vote(-1, f"support worn by {n_dn} tests in a downtrend, so a break down is more likely")
    # b) effort on the approach to the nearest trigger, last 3 bars [TAD p21, p25, p107-108] (ours: thresholds)
    e_rv, e_rr = df.rv.iloc[-3:].mean(), df.rr.iloc[-3:].mean()
    for lv_, side in ((sh_lv, 1), (sl_lv, -1)):
        if (side > 0 and 0 <= lv_ - c0 <= a0) or (side < 0 and 0 <= c0 - lv_ <= a0):
            what = 'resistance' if side > 0 else 'support'
            if e_rv >= 1.2 and e_rr >= 1:
                vote(side, f"high-effort approach to {what} {lv_:.5g} (volume {e_rv:.1f}x, range {e_rr:.1f}x), so a break is expected")
            elif e_rv < .8 and e_rr < .8:
                vote(-side, f"low-effort approach to {what} {lv_:.5g} (volume {e_rv:.1f}x, range {e_rr:.1f}x), so the level should hold")
    # c) quality of a fresh structure break, last 3 bars [SMC p10, DT p64/p114, TAD p44] (ours: thresholds)
    if last and last['t'] >= n - 3:
        b_ = df.iloc[last['t']]; bu = last['kind'].endswith('up'); r_ = (b_.h - b_.l) or 1e-12
        clean = abs(b_.c - b_.o) / r_ >= .5 and (b_.clv > 2 / 3 if bu else b_.clv < 1 / 3) and b_.rv >= 1.2
        weak = b_.rr < .6 or b_.rv < .8
        if clean:
            vote(1 if bu else -1, f"clean {last['kind']} bar: full body, closes at the {'high' if bu else 'low'}, volume {b_.rv:.1f}x")
        elif weak:
            vote(-1 if bu else 1, f"weak {last['kind']} bar (range {b_.rr:.1f}x, volume {b_.rv:.1f}x), so failure risk")

    net = sum(v for v, _ in pts)
    verdict = 'Bullish' if net >= 3 else 'Bearish' if net <= -3 else 'Mixed'
    location = 'at a level' if near or gz else 'no key level at price, so wait for location'
    return dict(name=name, date=df.index[-1], close=c0, atr=a0, trend=tr, quality=quality, pullback=pull,
                strong_level=strong_lv, bull_trigger=sh_lv, bear_trigger=sl_lv, demand=dem, supply=sup,
                liq_up=liq_up, liq_dn=liq_dn, target_up=t_up, target_dn=t_dn, rr_long=rr_l, rr_short=rr_s,
                stop_long=stop_l, stop_short=stop_s, votes=pts, notes=notes, flags=flags, net=net,
                verdict=verdict, location=location, rsi=R.iloc[-1])


def report(r, main_bias=None):
    f = lambda x: '-' if x is None or (isinstance(x, float) and np.isnan(x)) else f'{x:.5g}'
    ob = lambda o: '-' if not o else f"{f(o['lo'])}-{f(o['hi'])} ({o['date']:%d %b}, {o['score']}/5)"
    L = [f"### {r['name']} | playbook double check, bars to {r['date']:%d %b %Y} (last bar may be forming)",
         f"Book verdict: **{r['verdict']}** (net {r['net']:+d}), {r['location']}." +
         (f" Main analysis said {main_bias}: **{'agrees' if main_bias.lower().startswith(r['verdict'].lower()[:4]) else 'disagrees, so lower conviction'}**." if main_bias else ''),
         '', '| Check | Reading |', '|---|---|',
         f"| Structure | {r['trend'] or 'none'}; protected level {f(r['strong_level'])} |",
         f"| Trend quality / pullback | {r['quality']} / {r['pullback']} |",
         f"| Bull trigger (close above) | {f(r['bull_trigger'])} |",
         f"| Bear trigger (close below) | {f(r['bear_trigger'])} |",
         f"| Untested demand OB below | {ob(r['demand'])} |",
         f"| Untested supply OB above | {ob(r['supply'])} |",
         f"| Liquidity pools (equal highs / lows) | above {f(r['liq_up'])}, below {f(r['liq_dn'])} |",
         f"| Long: stop {f(r['stop_long'])}, target {f(r['target_up'])} | R:R {r['rr_long']:.2f} {'(meets 1:3)' if r['rr_long'] >= 3 else '(below 1:3)'} |",
         f"| Short: stop {f(r['stop_short'])}, target {f(r['target_dn'])} | R:R {r['rr_short']:.2f} {'(meets 1:3)' if r['rr_short'] >= 3 else '(below 1:3)'} |",
         '', 'Votes: ' + '; '.join(f"{v:+d} {w}" for v, w in r['votes']),
         'Notes: ' + '; '.join(r['notes']),
         'Recent bars: ' + ('; '.join(r['flags']) if r['flags'] else 'no flags')]
    return '\n'.join(L)


# ---------------------------------------------------------------- self-test
def selftest():
    # zigzag up: higher highs and higher lows, then a sharp drop below the last swing low
    path = [10, 12, 11, 14, 12.5, 16, 14, 18, 16, 20, 18.5, 22, 20, 15, 13, 12]
    c = np.interp(np.linspace(0, len(path) - 1, 120), np.arange(len(path)), path)
    df = pd.DataFrame(dict(o=c - .05, c=c, h=c + .1, l=c - .1, v=1000.0), index=pd.date_range('2026-01-01', periods=120))
    ph, pl = pivots(df)
    assert len(ph) >= 5 and len(pl) >= 4, (ph, pl)
    plateau = pd.DataFrame(dict(h=[1, 2, 3, 5, 5, 4, 3, 2.]), index=range(8)).assign(l=lambda d: d.h - 1)
    assert pivots(plateau)[0] == [3], pivots(plateau)                  # equal highs = one pivot
    S = structure(df)
    kinds = [e['kind'] for e in S['events']]
    assert 'BOS up' in kinds and kinds[-1] == 'CHoCH down', kinds
    assert S['trend'] == 'down'
    r = scan(pd.concat([df] * 1).assign(v=np.linspace(800, 1200, 120)), 'synthetic')
    assert r['verdict'] in ('Bullish', 'Bearish', 'Mixed') and r['trend'] == 'down'
    print('selftest ok:', kinds[-3:], r['verdict'], r['net'])


if __name__ == '__main__':
    if sys.argv[1:] == ['--selftest']:
        selftest()
    else:
        for s in sys.argv[1:]:
            print(report(scan(from_transcript(s), s.split(':')[-1])), '\n')
