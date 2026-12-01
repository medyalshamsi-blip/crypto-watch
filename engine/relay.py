"""Prints the alarms raised since the previous hourly relay run, for the Claude scheduled task.
Usage: python3 engine/relay.py MINUTE   (MINUTE = the minute past the hour the relay runs at)
       python3 engine/relay.py --digest  (everything raised in the last 24 hours plus the alarm job's own status; for the nightly check)
Each run covers the hour that ended 5 minutes before its own scheduled time, so a late run neither repeats nor skips alarms, and an alarm the
engine saved a few seconds before the relay read the repository is picked up by the next run instead of falling between two runs.
Times are shown in UAE time (UTC+4, no daylight saving). RELAY_NOW and RELAY_DATA are for tests only."""
import json, sys, os, datetime as dt
args = [a for a in sys.argv[1:] if not a.startswith('--')]
DIGEST = '--digest' in sys.argv
minute = int(args[0]) if args else 0
UAE = dt.timezone(dt.timedelta(hours=4))
SETTLE = dt.timedelta(minutes=5)     # an alarm saved up to 5 minutes before the relay reads is relayed by the next run
STALE = dt.timedelta(hours=12)       # GitHub starts the alarm job a few times a day (gaps of 5 to 17 h measured); the engine catches up 4 days, so only a longer silence matters
now = dt.datetime.fromisoformat(os.environ['RELAY_NOW']) if os.environ.get('RELAY_NOW') else dt.datetime.now(dt.timezone.utc)   # RELAY_NOW: tests only
slot = now.replace(minute=minute, second=0, microsecond=0)
if slot > now: slot -= dt.timedelta(hours=1)
end = slot - SETTLE
start = end - dt.timedelta(hours=1)
path = os.path.join(os.environ.get('RELAY_DATA') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data'), 'alarms.json')
if not os.path.exists(path):
    print('Crypto alarms: the engine has not written its first results yet.'); sys.exit()
doc = json.load(open(path))
ts = lambda s: dt.datetime.fromisoformat(s.replace('Z', '+00:00'))
if DIGEST:
    beat = doc.get('lastSuccess'); old = [a for a in doc.get('alerts', []) if now - ts(a['at']) < dt.timedelta(hours=24)]
    out = ['Alarm job (GitHub, 24/7): ' + ('last ran ' + ts(beat).astimezone(UAE).strftime('%d %b %H:%M') + f' UAE ({round((now - ts(beat)).total_seconds() / 3600)} h ago)' if beat else 'has not run yet')
           + ('; GitHub is behind, the next run catches up every daily close of the last 4 days.' if not beat or now - ts(beat) > STALE else '.')]
    old.sort(key=lambda a: (not a.get('strong'), not a.get('focus'), a['at']))
    if old:
        out.append(f'Raised in the last 24 h: {len(old)}')
        out += [('‼ ' if a.get('strong') else '• ') + ts(a['at']).astimezone(UAE).strftime('%H:%M') + ' ' + a['text'] + ('' if a.get('focus') else ' (rest list)') for a in old[:12]]
        if len(old) > 12: out.append(f'…and {len(old) - 12} more on the dashboard.')
    else:
        out.append('Nothing new was raised in the last 24 h.')
    print('\n'.join(out)); sys.exit()
new = [a for a in doc.get('alerts', []) if start <= ts(a['at']) < end]
# breakout setups from engine/setups-log.js: paper entries and exits on any coin, breakouts and early warnings on the watchlist
spath = os.path.join(os.path.dirname(path), 'setups.json')
setup_lines = []
if os.path.exists(spath):
    sdoc = json.load(open(spath)); fp = lambda x: f'{x:,.2f}' if x >= 100 else f'{x:.4g}'
    ms = lambda d: dt.datetime.fromtimestamp(d / 1000, dt.timezone.utc)
    for e in sorted(sdoc.get('latest', []), key=lambda e: e['t']):
        if e.get('backfill') or not (start <= ms(e['seen']) < end): continue
        c, ty = e['coin'], e['type']
        if ty in ('entry', 'exit') and e.get('paper') is False: continue   # a plain retest below VWAP or on thin volume is not a paper entry
        if ty == 'entry': setup_lines.append(f"• {c} paper entry {fp(e['entry'])} after a retest (stop {fp(e['stop'])}, target {fp(e['target'])}, +2R after costs{'; full strategy' if e.get('full') else ''})")
        elif ty == 'exit': setup_lines.append(f"• {c} paper trade closed ({e['why']}): {e['r']:+.2f}R")
        elif ty == 'breakout' and e['vm'] >= 1.5 and (e.get('wl') or e.get('fullAt')): setup_lines.append(f"• {c} broke the 4H ceiling {fp(e['lv'])} on {e['vm']:.1f}× volume{' after a full early warning' if e.get('fullAt') else ''}; wait for the retest")
        elif ty == 'warn-full' and e.get('wl'): setup_lines.append(f"• {c} early warning: {e['dist']:.2f} ATR under the 4H ceiling {fp(e['lv'])}")
lines = []
beat = doc.get('lastSuccess')
if not beat or now - ts(beat) > STALE:
    if slot.hour % 6 == 0:                      # say it every 6 hours, not every hour
        hrs = round((now - ts(beat)).total_seconds() / 3600) if beat else None
        lines.append(('Crypto alarms: GitHub has not started the alarm job since ' + ts(beat).astimezone(UAE).strftime('%d %b %H:%M') + f' UAE ({hrs} h ago).' if beat else
                      'Crypto alarms: GitHub has not started the alarm job yet.')
                     + ' Nothing is lost: the next run catches up every daily close of the last 4 days. To run it now: github.com/medyalshamsi-blip/crypto-watch/actions/workflows/alarms.yml, Run workflow.')
if new:
    new.sort(key=lambda a: (not a.get('strong'), not a.get('focus'), a['at']))
    lines.insert(0, f'Crypto alarms, {len(new)} new ({start.astimezone(UAE):%H:%M}–{end.astimezone(UAE):%H:%M} UAE):')
    for a in new[:15]:
        lines.append(('‼ ' if a.get('strong') else '• ') + a['text'] + ('' if a.get('focus') else ' (rest list)'))
    if len(new) > 15: lines.append(f'…and {len(new) - 15} more in the dashboard.')
    lines.append('Not financial advice.')
if setup_lines:
    if lines and lines[-1] == 'Not financial advice.': lines.pop()
    lines.append(f'Breakout setups, {len(setup_lines)} new ({start.astimezone(UAE):%H:%M}–{end.astimezone(UAE):%H:%M} UAE):'); lines += setup_lines[:12]
    if len(setup_lines) > 12: lines.append(f'…and {len(setup_lines) - 12} more on the dashboard.')
    lines.append('Paper trades only. Not financial advice.')
print('\n'.join(lines) if lines else 'No new alerts.')
