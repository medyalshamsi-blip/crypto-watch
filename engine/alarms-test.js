// Synthetic test for engine/alarms.js: no network. Run: node engine/alarms-test.js
// Checks: a late runner finds every daily-close alarm a daily runner finds (up to BACK days), nothing rings twice, the touch alarms
// say what really happened, and main() works end to end against a stubbed Binance (seeding, catch-up, dedupe, a coin that fails).
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const DAY = 864e5, T0 = Date.UTC(2025, 5, 1);
let checks = 0; const ok = (c, m) => { checks++; assert.ok(c, m); };
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'alarms-')), 'alarms.json');
process.env.ALARMS_FILE = tmp;
const A = require('./alarms.js'), P = require('./playbook.js');

function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const gauss = r => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
function series(seed, n) {                                   // regime-switching random walk with volume spikes
  const r = rng(seed), d = { t: [], o: [], h: [], l: [], c: [], v: [], tb: [] };
  let p = 50 + 100 * r(), drift = 0, left = 0;
  for (let i = 0; i < n; i++) {
    if (left-- <= 0) { drift = (r() - .5) * .012; left = 20 + Math.floor(r() * 50); }
    const o = p, c = p * Math.exp(drift + gauss(r) * .035), h = Math.max(o, c) * (1 + r() * .02), l = Math.min(o, c) * (1 - r() * .02);
    const v = 1e6 * Math.exp(gauss(r) * .4) * (r() < .06 ? 3.5 : 1);
    d.t.push(T0 + i * DAY); d.o.push(o); d.h.push(h); d.l.push(l); d.c.push(c); d.v.push(v); d.tb.push(v * (.3 + .4 * r())); p = c;
  }
  return d;
}
const upto = (d, k) => Object.fromEntries(Object.entries(d).map(([key, a]) => [key, a.slice(0, k + 1)]));
const quiet = async f => { const l = console.log; console.log = () => {}; try { return await f(); } finally { console.log = l; } };

// 1. a runner that only looks every g days finds the same closed-candle alarms as a daily runner, for g up to BACK
function runner(full, coin, K0, K1, g) {                     // returns the keys raised after the first (seeding) run, touch alarms left out
  const fired = new Set(A.check(coin, upto(full, K0)).map(a => a.key)), raised = [];
  for (let k = K0 + g; k <= K1; k += g) for (const a of A.check(coin, upto(full, k))) if (!fired.has(a.key)) { fired.add(a.key); if (!a.type.startsWith('touch')) raised.push(a.key); }
  return raised;
}
let total = 0, strong = 0;
for (const seed of [11, 12, 13, 14, 15, 16]) {
  const full = series(seed, 480), coin = 'C' + seed, K0 = 400, K1 = 460;
  const daily = runner(full, coin, K0, K1, 1).sort();
  total += daily.length; strong += daily.filter(k => /\|close-/.test(k)).length;
  ok(new Set(daily).size === daily.length, 'the daily runner rang the same alarm twice');
  for (const g of [2, 3, 4]) assert.deepStrictEqual(runner(full, coin, K0, K1, g).sort(), daily, `seed ${seed}: a runner every ${g} days missed or doubled an alarm`), checks++;
}
ok(total >= 30 && strong >= 4, `the test data is too quiet to prove anything (${total} alarms, ${strong} closes)`);
let lost = 0; for (const seed of [11, 12, 13, 14, 15, 16]) { const full = series(seed, 480); lost += runner(full, 'C' + seed, 400, 460, 1).length - runner(full, 'C' + seed, 400, 460, 6).length; }
ok(lost > 0, 'a runner every 6 days should lose alarms (BACK is 4): the test cannot fail otherwise');

// 2. the touch alarms say what really happened
{
  let done = 0;
  for (const seed of [21, 22, 23, 24, 25, 26, 27, 28]) {
    const full = series(seed, 450), n = 441;                 // last candle = "today"
    const base = upto(full, n - 1), x = Object.fromEntries(Object.entries(base).map(([k, a]) => [k, a.slice()]));
    const prev = x.c[n - 2], flat = Object.fromEntries(Object.entries(x).map(([k, a]) => [k, a.slice(0, n - 1)])); // triggers today's candle faces
    const rc = P.scan((() => { const y = Object.fromEntries(Object.entries(x).map(([k, a]) => [k, a.slice()])); y.o[n - 1] = y.h[n - 1] = y.l[n - 1] = y.c[n - 1] = prev; y.v[n - 1] = 0; y.tb[n - 1] = 0; return y; })(), 'T');
    if (!(prev <= rc.bullTrigger) || !(prev >= rc.bearTrigger)) continue;
    const set = (hi, lo, c) => { const y = Object.fromEntries(Object.entries(x).map(([k, a]) => [k, a.slice()])); y.o[n - 1] = prev; y.h[n - 1] = hi; y.l[n - 1] = lo; y.c[n - 1] = c; return A.check('T', y); };
    const up = set(rc.bullTrigger * 1.02, prev * .995, rc.bullTrigger * 1.01).find(a => a.type === 'touch-up');
    const upBack = set(rc.bullTrigger * 1.02, prev * .995, Math.min(prev, rc.bullTrigger * .99)).find(a => a.type === 'touch-up');
    const dn = set(prev * 1.005, rc.bearTrigger * .98, rc.bearTrigger * .99).find(a => a.type === 'touch-down');
    const dnBack = set(prev * 1.005, rc.bearTrigger * .98, Math.max(prev, rc.bearTrigger * 1.01)).find(a => a.type === 'touch-down');
    ok(up && /is trading above/.test(up.text) && !/back below/.test(up.text), 'touch-up while still above');
    ok(upBack && /pushed above/.test(upBack.text) && /back below it/.test(upBack.text) && /high /.test(upBack.text), 'touch-up after falling back: ' + (upBack && upBack.text));
    ok(dn && /is trading below/.test(dn.text), 'touch-down while still below');
    ok(dnBack && /dipped below/.test(dnBack.text) && /back above it/.test(dnBack.text) && /low /.test(dnBack.text), 'touch-down after bouncing back: ' + (dnBack && dnBack.text));
    // a touch is never raised from the look-back days
    ok(!A.check('T', upto(full, n - 1)).some(a => a.type.startsWith('touch') && a.key.split('|')[2] !== new Date(full.t[n - 1]).toISOString().slice(0, 10)), 'a touch alarm came from a past day');
    done++; if (done >= 2) break;
  }
  ok(done >= 1, 'no synthetic series had a clean setup for the touch test');
}

// 3. main() end to end against a stubbed Binance
(async () => {
  const COINS = JSON.parse(fs.readFileSync(path.join(__dirname, 'coins.json'), 'utf8')), names = [...COINS.focus, ...COINS.rest];
  const data = {}; names.forEach((c, i) => { data[c + 'USDT'] = series(100 + i, 600); });
  let CUR = 540;
  globalThis.fetch = async url => {
    const sym = new URL(url).searchParams.get('symbol');
    if (sym === 'POPCATUSDT') return { ok: false, status: 400, json: async () => ({}) };
    const d = data[sym]; if (!d) return { ok: false, status: 400, json: async () => ({}) };
    const rows = []; for (let i = CUR - 499; i <= CUR; i++) rows.push([d.t[i], String(d.o[i]), String(d.h[i]), String(d.l[i]), String(d.c[i]), String(d.v[i]), d.t[i] + DAY - 1, '0', 0, String(d.tb[i]), '0', '0']);
    return { ok: true, status: 200, json: async () => rows };
  };
  const read = () => JSON.parse(fs.readFileSync(tmp, 'utf8'));
  await quiet(() => A.main());
  let doc = read();
  ok(doc.ok === true && doc.scanned === names.length - 1 && doc.of === names.length, 'first run scanned everything but POPCAT');
  ok(doc.failed.POPCAT === 'not on Binance spot', 'POPCAT is reported as not on spot');
  ok(doc.alerts.length === 0 && Object.keys(doc.fired).length > 0, 'the first run remembers signals without ringing');
  CUR += 3;                                                  // three days pass with no run in between
  await quiet(() => A.main());
  doc = read(); const n1 = doc.alerts.length;
  ok(n1 > 0 && doc.alerts.some(a => /^(close|struct|brk|spike)/.test(a.type)), 'the late run caught closed-candle alarms from the days it missed');
  ok(new Set(doc.alerts.map(a => a.key)).size === doc.alerts.length, 'no alarm twice in the list');
  await quiet(() => A.main());                               // same data again: nothing new
  ok(read().alerts.length === n1, 'a repeat run on the same data rang nothing new');
  console.log(`alarms test ok (${checks} checks, ${total} alarms over ${6 * 60} coin-days, ${strong} daily closes)`);
})().catch(e => { console.error(e); process.exit(1); });
