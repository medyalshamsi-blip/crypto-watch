'use strict';
// Smoke test for engine/vr-log.js on synthetic candles in a temp folder: writes the log once, a second run adds nothing, the record has the expected keys.
const fs = require('fs'), os = require('os'), path = require('path'), LOG = require('./vr-log.js');
let fails = 0, checks = 0;
const eq = (name, got, want) => { checks++; if (JSON.stringify(got) !== JSON.stringify(want)) { fails++; console.log('FAIL', name, 'got', JSON.stringify(got), 'want', JSON.stringify(want)); } };
const T0 = Date.UTC(2026, 10, 2, 0, 0, 0), N = 400;
function coin() {
  const d = { t: [], o: [], h: [], l: [], c: [], v: [], tb: [] };
  for (let i = 0; i < N; i++) { d.t.push(T0 + i * 9e5); d.o.push(100); d.h.push(100.2); d.l.push(99.8); d.c.push(100); d.v.push(1000); d.tb.push(500); }
  const set = (i, o, c, buy, sell) => { d.o[i] = o; d.c[i] = c; d.h[i] = Math.max(o, c) * 1.001; d.l[i] = Math.min(o, c) * .999; d.tb[i] = buy; d.v[i] = buy + sell; };
  set(41, 100, 100, 1500, 500); set(45, 100, 111, 900, 500);   // volume candle, then +11% in one candle: green confirmation
  return d;
}
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vrlog-')), data = { AAAUSDT: coin(), BBBUSDT: coin() }, now = T0 + N * 9e5 + 1;
const a = LOG.run(data, new Set(['AAAUSDT']), now, () => 'up', root);
eq('first run: coins', a.coins, 2); eq('first run: logged as backfill', fs.readdirSync(path.join(root, 'volradar')).length > 0, true);
const lines = () => fs.readdirSync(path.join(root, 'volradar')).flatMap(f => fs.readFileSync(path.join(root, 'volradar', f), 'utf8').split('\n').filter(Boolean));
const n1 = lines().length; eq('two confirmations written', n1, 2); eq('every line is backfill on the first run', lines().every(l => JSON.parse(l).backfill === true), true);
LOG.run(data, new Set(), now + 3600e3, () => 'up', root); eq('second run adds nothing', lines().length, n1);
const doc = JSON.parse(fs.readFileSync(path.join(root, 'volradar.json'), 'utf8'));
eq('record keys', Object.keys(doc.live), ['all', 'btcUp', 'btcDown']); eq('last 20 days has the green confirmations (one per coin)', doc.last20Days.all.green.n, 2); eq('btc up split carries them', doc.last20Days.btcUp.green.n, 2); eq('btc down split is empty', doc.last20Days.btcDown.green.n, 0);
console.log(fails ? `vr-log test FAILED (${fails} of ${checks})` : `vr-log smoke test ok (${checks} checks)`);
fs.rmSync(root, { recursive: true, force: true }); process.exit(fails ? 1 : 0);
