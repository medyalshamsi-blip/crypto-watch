# Copy of the trading project doc claude/nightly-check.py, kept here so the nightly scheduled task can clone and run it (needs scanner.py next to it).
"""Nightly check for the crypto dashboard watchlist, run after the 00:00 UTC daily close.

Fetch every symbol first with TradingView get_ohlcv (interval 1D, count 400, format columns), then:
    python3 nightly-check.py BINANCE:BTCUSDT BINANCE:ETHUSDT ...
Needs scanner.py (the project's claude/playbook-scanner.py) in the same folder.
It reports, per coin: a close beyond the triggers that stood before that candle, a playbook verdict or status change
at the close, and a volume spike (2x the prior 20-day average). The table then shows the current verdict, status
and triggers the way the dashboard computes them (the new day's candle included). Read-only. Not financial advice."""
import glob, json, os, sys
import pandas as pd
import scanner
from scanner import scan


def load(sym):
    """scanner.from_transcript, then a wider search of transcript files if the usual folder is empty."""
    try:
        return scanner.from_transcript(sym)
    except SystemExit:
        pass
    files = set()
    for pat in ('~/.claude/**/*.jsonl', '/root/.claude/**/*.jsonl', '/tmp/**/*.jsonl'):
        files |= set(glob.glob(os.path.expanduser(pat), recursive=True))
    out = None
    for f in sorted(files, key=os.path.getmtime):
        for line in open(f, errors='ignore'):
            if sym not in line or 'bars' not in line:
                continue
            try:
                blocks = json.loads(line)['message']['content']
            except Exception:
                continue
            for b in blocks if isinstance(blocks, list) else []:
                c = b.get('content') if isinstance(b, dict) else None
                for t in ([c] if isinstance(c, str) else [x.get('text', '') for x in c or [] if isinstance(x, dict)]):
                    try:
                        r = json.loads(t)
                    except Exception:
                        continue
                    if isinstance(r, dict) and r.get('symbol') == sym and 'bars' in r:
                        out = r
    if out is None:
        raise LookupError('no get_ohlcv result found on disk')
    df = pd.DataFrame(out['bars']); df.index = pd.to_datetime(df.t, unit='s')
    return df[['o', 'h', 'l', 'c', 'v']].astype(float).sort_index()


def status(r):
    """The standing rule: WAIT without a key level at price, or with R:R below 1:3 on both sides."""
    if r['location'] != 'at a level':
        return 'WAIT', 'no key level at price'
    L, S = r['rr_long'] >= 3, r['rr_short'] >= 3
    if not L and not S:
        return 'WAIT', 'R:R below 1:3 on both sides'
    if L and r['verdict'] != 'Bearish':
        return 'Long setup', f"long R:R {r['rr_long']:.1f}"
    if S and r['verdict'] != 'Bullish':
        return 'Bear setup', f"short R:R {r['rr_short']:.1f}; spot, so avoid buying"
    return 'WAIT', 'the 1:3 side runs against the verdict'


def check(sym):
    full = load(sym)
    today = pd.Timestamp.now(tz='UTC').normalize().tz_localize(None)
    df = full[full.index < today]                              # closed candles for what happened at the close
    if len(df) < 230:
        raise LookupError(f'only {len(df)} closed daily candles')
    r1, r0, rn = scan(df, sym), scan(df.iloc[:-1], sym), scan(full, sym)   # rn = what the dashboard shows now
    c, o = df.c.iloc[-1], df.o.iloc[-1]
    rv = df.v.iloc[-1] / df.v.iloc[-21:-1].mean()
    ev = []
    if c > r0['bull_trigger']:
        ev.append(f"closed above the bull trigger {r0['bull_trigger']:.5g}")
    if c < r0['bear_trigger']:
        ev.append(f"closed below the bear trigger {r0['bear_trigger']:.5g}")
    if r0['verdict'] != r1['verdict']:
        ev.append(f"playbook {r0['verdict']} {r0['net']:+d} -> {r1['verdict']} {r1['net']:+d}")
    s0, s1 = status(r0), status(r1)
    if s0[0] != s1[0]:
        ev.append(f'status {s0[0]} -> {s1[0]} ({s1[1]})')
    if rv >= 2:
        ev.append(f"volume {rv:.1f}x its 20-day average on a {'green' if c > o else 'red'} candle")
    sn = status(rn)
    return dict(coin=sym.split(':')[-1].replace('USDT', ''), date=df.index[-1], close=c, day=c / df.c.iloc[-2] - 1,
                verdict=f"{rn['verdict']} {rn['net']:+d}", status=sn[0], why=sn[1], bull=rn['bull_trigger'], bear=rn['bear_trigger'], events=ev)


def main(syms):
    rows, fails = [], []
    for s in syms:
        try:
            rows.append(check(s))
        except Exception as e:                                  # one bad symbol must not stop the rest
            fails.append(f'{s}: {e}')
    if not rows:
        print('Nightly check could not run: ' + '; '.join(fails)); return
    d = max(r['date'] for r in rows)
    hot = [r for r in rows if r['events']]
    print(f"## Nightly check: the {d:%d %b %Y} daily candle (closed 00:00 UTC)\n")
    print('**Needs a look:**' if hot else '**Nothing crossed a trigger or changed status at this close.**')
    for r in hot:
        print(f"- **{r['coin']}** {r['close']:.5g} ({r['day']:+.1%}): " + '; '.join(r['events']))
    setups = [r for r in rows if r['status'] != 'WAIT']
    print('\n' + ('Setups: ' + ', '.join(f"{r['coin']} {r['status']} ({r['why']})" for r in setups) if setups else
                  f"All {len(rows)} coins say WAIT."))
    print('\n| Coin | Close | Day | Playbook | Status | Bull trigger | Bear trigger |\n|---|---|---|---|---|---|---|')
    for r in rows:
        print(f"| {r['coin']} | {r['close']:.5g} | {r['day']:+.1%} | {r['verdict']} | {r['status']} | {r['bull']:.5g} | {r['bear']:.5g} |")
    if fails:
        print('\nNo data for: ' + '; '.join(fails))
    print('\nNot financial advice.')


if __name__ == '__main__':
    main(sys.argv[1:])
