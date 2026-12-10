// 24/7 log for the volume-candle radar (green and red confirmations). Called by setups-log.js every hour with the 20 days of closed
// Binance 15m candles it already loaded. Each confirmation is appended once to data/volradar/<day>.jsonl with the time it was first seen;
// one seen within 3 hours of its candle's close counts as live (proof of no hindsight), older ones are backfill. data/volradar.json holds
// the clean record (one per coin, day and colour; days with more than 60 confirmations of one colour left out) for live signals and for the
// last 20 days, all and split by the BTC 4H trend at the confirming close. Read-only. Not financial advice.
const fs = require('fs'), path = require('path'), VR = require('./volradar.js');
const ROOT = path.join(__dirname, '..', 'data'), DAY = 864e5, LIVE_LAG = 3 * 3600e3, CRASH = 60;
const dayOf = t => new Date(t).toISOString().slice(0, 10);
function readDays(dir, since) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.jsonl')).sort()) {
    if (since != null && f.slice(0, 10) < dayOf(since)) continue;
    for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) if (line.trim()) { try { out.push(JSON.parse(line)); } catch (e) { /* skip a broken line */ } }
  }
  return out;
}
const idOf = (coin, d, c) => [coin, 'vr', d.t[c.j], c.dir].join('|');

function run(data, wl, now = Date.now(), trend = null, root = ROOT) {
  const DIR = path.join(root, 'volradar'), OUT = path.join(root, 'volradar.json');
  const first = !fs.existsSync(DIR) || !fs.readdirSync(DIR).some(f => f.endsWith('.jsonl'));
  const prev = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {};
  const liveSince = prev.liveSince ? Date.parse(prev.liveSince) : now;
  const known = new Set(readDays(DIR, now - 25 * DAY).map(e => e.id)), fresh = [], items = [];
  for (const [s, d] of Object.entries(data)) {
    if (!d || !d.tb || d.t.length < 300) continue;
    const coin = s.replace(/USDT$/, ''), n = d.t.length; let res;
    try { res = VR.scan(d, n); } catch (e) { console.log('volradar', s, e.message); continue; }
    items.push({ s: coin, d, n, res });
    for (const g of res.groups) {
      if (!g.conf) continue;
      const c = g.conf, id = idOf(coin, d, c); if (known.has(id)) continue; known.add(id);
      const e = { id, t: d.t[c.j], close: c.t, seen: now, coin, wl: wl.has(s) || undefined, dir: c.dir, gain: +c.gain.toFixed(4), hour: +c.hg.toFixed(4), burst: +c.burst.toFixed(4), kind: c.burstKind, peak: +g.peak.toFixed(2), btc: trend ? trend(c.t) : 'unknown' };
      if (first || now - c.t > LIVE_LAG) e.backfill = true;
      fresh.push(e);
    }
  }
  fs.mkdirSync(DIR, { recursive: true });
  const byDay = {}; for (const e of fresh) (byDay[dayOf(e.t)] = byDay[dayOf(e.t)] || []).push(e);
  for (const [dd, list] of Object.entries(byDay)) fs.appendFileSync(path.join(DIR, dd + '.jsonl'), list.sort((a, b) => a.t - b.t).map(e => JSON.stringify(e)).join('\n') + '\n');

  const all = readDays(DIR, now - 21 * DAY), liveIds = new Set(all.filter(e => !e.backfill && e.close >= liveSince).map(e => e.id));
  const sub = pred => items.map(it => ({ s: it.s, d: it.d, n: it.n, res: { groups: it.res.groups.filter(g => g.conf && pred(g, it)) } }));
  const rec = pred => ({ all: VR.trackClean(sub(pred), VR.P, CRASH), btcUp: VR.trackClean(sub((g, it) => pred(g, it) && trend && trend(g.conf.t) === 'up'), VR.P, CRASH), btcDown: VR.trackClean(sub((g, it) => pred(g, it) && trend && trend(g.conf.t) === 'down'), VR.P, CRASH) });
  const doc = {
    about: 'Written by engine/vr-log.js inside the hourly setups job: the Test tab volume-candle radar on closed Binance 15m candles. Outcome: +5% or -5% first within 6 hours of the confirming close (right first = the signalled colour\'s direction came first). One confirmation per coin, day and colour; a day with more than ' + CRASH + ' confirmations of one colour is a market-wide event and is left out. base = a random 15m candle of the same coins. btcUp / btcDown split by the BTC 4H close vs its EMA50 at the confirming close. Not financial advice.',
    updated: new Date(now).toISOString(), liveSince: new Date(liveSince).toISOString(), coins: items.length, rules: VR.P, crashMin: CRASH,
    live: rec((g, it) => liveIds.has(idOf(it.s, it.d, g.conf))), last20Days: rec(() => true),
    recent: all.filter(e => e.close >= now - DAY).sort((a, b) => b.close - a.close).slice(0, 80)
  };
  fs.writeFileSync(OUT, JSON.stringify(doc) + '\n');
  console.log(`volradar: ${doc.coins} coins, ${fresh.length} new confirmations${first ? ' (first run: backfill)' : ''}; live record green ${doc.live.all.green.n}, red ${doc.live.all.red.n}`);
  return doc;
}
module.exports = { run };
