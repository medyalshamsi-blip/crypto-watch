'use strict';
// The page carries copies of the engine files (engine/embed.py). This fails if a copy has drifted from its source.
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
let bad = 0, n = 0;
for (const name of ['volradar', 'bookradar', 'london', 'futures']) {
  const src = fs.readFileSync(path.join(__dirname, name + '.js'), 'utf8').replace(/^\s*if \(typeof module !== 'undefined' && module\.exports\) module\.exports = \w+;\s*$/m, '').trim();
  const m = html.match(new RegExp(`// <<engine:${name}>>[^\\n]*\\n([\\s\\S]*?)// <</engine:${name}>>`));
  n++; if (!m || m[1].trim() !== src) { bad++; console.log('DRIFT:', name); }
}
const sp = fs.readFileSync(path.join(__dirname, 'spike-radar2.js'), 'utf8').replace("'use strict';\n", '').replace(/^module\.exports = .*$/m, '').trim();
const m = html.match(/\/\/ <<engine:spike-radar2>>[^\n]*\nconst SR2 = \(\(\) => \{\n([\s\S]*?)return \{[^\n]*\};\n\}\)\(\);\nconst SR2_CFG = (.*);\n\/\/ <<\/engine:spike-radar2>>/);
n++; if (!m || m[1].trim() !== sp) { bad++; console.log('DRIFT: spike-radar2'); }
n++; if (!m || JSON.stringify(JSON.parse(m[2])) !== JSON.stringify(JSON.parse(fs.readFileSync(path.join(__dirname, 'spike-radar2.config.json'), 'utf8')))) { bad++; console.log('DRIFT: spike-radar2 config'); }
if (bad) { console.log(bad + ' embedded copies differ: run python3 engine/embed.py'); process.exit(1); }
console.log(`embedded engines match their sources (${n} checks)`);
