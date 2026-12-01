"""Test for engine/relay.py with made-up data files. Run: python3 engine/relay-test.py"""
import json, os, subprocess, sys, tempfile, datetime as dt
HERE = os.path.dirname(os.path.abspath(__file__)); RELAY = os.path.join(HERE, 'relay.py')
n = 0
def run(now, alarms, setups=None):
    global n
    d = tempfile.mkdtemp()
    json.dump(alarms, open(os.path.join(d, 'alarms.json'), 'w'))
    if setups: json.dump(setups, open(os.path.join(d, 'setups.json'), 'w'))
    env = dict(os.environ, RELAY_NOW=now.isoformat(), RELAY_DATA=d)
    return subprocess.run([sys.executable, RELAY, '39'], env=env, capture_output=True, text=True).stdout.strip()
def ok(c, m):
    global n; n += 1
    if not c: print('FAIL:', m); sys.exit(1)
iso = lambda t: t.isoformat().replace('+00:00', 'Z')
U = dt.timezone.utc
slot = dt.datetime(2026, 12, 1, 12, 39, tzinfo=U)
al = lambda at, text, strong=False: dict(at=iso(at), text=text, strong=strong, focus=True, type='close-down', key=text)
fresh = dict(lastSuccess=iso(slot - dt.timedelta(hours=2)), heartbeat=iso(slot - dt.timedelta(hours=2)))
alerts = [al(slot - dt.timedelta(minutes=3), 'LATE-SAVE closed below'), al(slot - dt.timedelta(minutes=30), 'IN-WINDOW closed below', True), al(slot - dt.timedelta(minutes=70), 'PREVIOUS-HOUR closed below')]
# 1. window: [slot-65 min, slot-5 min) -> only the middle one now, the last-minute save one hour later
out = run(slot + dt.timedelta(minutes=1), dict(fresh, alerts=alerts))
ok('IN-WINDOW' in out and 'LATE-SAVE' not in out and 'PREVIOUS-HOUR' not in out, 'window wrong:\n' + out)
ok('UAE' in out and '1 new' in out and 'Not financial advice.' in out, 'header should be UAE and count 1:\n' + out)
ok('(15:34–16:34 UAE)' in out or '15:34' in out, 'UAE window times: ' + out.splitlines()[0])
out2 = run(slot + dt.timedelta(hours=1, minutes=1), dict(fresh, lastSuccess=iso(slot), heartbeat=iso(slot), alerts=alerts))
ok('LATE-SAVE' in out2 and 'IN-WINDOW' not in out2, 'the last-minute save must come with the next run:\n' + out2)
# 2. nothing new
ok(run(slot + dt.timedelta(hours=3, minutes=1), dict(fresh, lastSuccess=iso(slot + dt.timedelta(hours=2)), alerts=alerts)) == 'No new alerts.', 'quiet hour')
# 3. stale warning: only after 12 h, only at slots 0/6/12/18 UTC, says what is true
old = lambda h: dict(lastSuccess=iso(slot - dt.timedelta(hours=h)), heartbeat=iso(slot - dt.timedelta(hours=h)), alerts=[])
w = run(slot + dt.timedelta(minutes=1), old(14))
ok('GitHub has not started the alarm job since' in w and 'UAE' in w and 'Nothing is lost' in w and 'Run workflow' in w and '14 h ago' in w, 'stale text:\n' + w)
ok(run(slot + dt.timedelta(minutes=1), old(10)) == 'No new alerts.', 'a 10 h gap is normal for GitHub and must stay quiet')
ok(run(slot + dt.timedelta(hours=1, minutes=1), old(15)) == 'No new alerts.', 'warn only every 6 hours (slot 13 is not 0/6/12/18)')
ok('has not started the alarm job yet' in run(slot + dt.timedelta(minutes=1), dict(alerts=[])), 'no heartbeat at all')
# 4. cap of 15 and strong ones first
many = [al(slot - dt.timedelta(minutes=10 + i), f'COIN{i} closed', i == 19) for i in range(20)]
c = run(slot + dt.timedelta(minutes=1), dict(fresh, alerts=many)).splitlines()
ok(c[0].startswith('Crypto alarms, 20 new') and c[1].startswith('‼ COIN19') and any('and 5 more' in l for l in c), 'cap/sort:\n' + '\n'.join(c))
# 5. setups use the same window
ms = lambda t: int(t.timestamp() * 1000)
su = dict(latest=[dict(coin='AAA', type='breakout', vm=2.0, wl=True, lv=1.234, t=ms(slot), seen=ms(slot - dt.timedelta(minutes=20))),
                  dict(coin='BBB', type='breakout', vm=2.0, wl=True, lv=1.234, t=ms(slot), seen=ms(slot - dt.timedelta(minutes=2)))])
s = run(slot + dt.timedelta(minutes=1), dict(fresh, alerts=[]), su)
ok('AAA broke' in s and 'BBB' not in s and 'Breakout setups, 1 new' in s and 'UAE' in s, 'setups window:\n' + s)
# 6. missing file
d = tempfile.mkdtemp(); r = subprocess.run([sys.executable, RELAY, '39'], env=dict(os.environ, RELAY_DATA=d), capture_output=True, text=True).stdout
ok('has not written its first results' in r, 'missing file')
# 7. digest for the nightly check: everything in 24 h, strong first, UAE times, job status always shown
dg = lambda doc, now=slot + dt.timedelta(minutes=1): (lambda d: (json.dump(doc, open(os.path.join(d, 'alarms.json'), 'w')), subprocess.run([sys.executable, RELAY, '--digest'], env=dict(os.environ, RELAY_NOW=now.isoformat(), RELAY_DATA=d), capture_output=True, text=True).stdout.strip())[1])(tempfile.mkdtemp())
g = dg(dict(fresh, alerts=[al(slot - dt.timedelta(hours=3), 'WEAK one'), al(slot - dt.timedelta(hours=20), 'STRONG one', True), al(slot - dt.timedelta(hours=30), 'TOO OLD')]))
ok(g.splitlines()[0].startswith('Alarm job (GitHub, 24/7): last ran') and 'UAE' in g.splitlines()[0] and '2 h ago' in g, 'digest status line:\n' + g)
ok('Raised in the last 24 h: 2' in g and g.index('STRONG one') < g.index('WEAK one') and 'TOO OLD' not in g, 'digest list:\n' + g)
ok('GitHub is behind' in dg(dict(old(20))) and 'Nothing new was raised' in dg(dict(old(20))), 'digest when GitHub is behind')
ok('GitHub is behind' not in g, 'digest must not cry wolf on a fresh job')
print(f'relay test ok ({n} checks)')
