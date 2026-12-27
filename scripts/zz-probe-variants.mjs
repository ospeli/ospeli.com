// Diagnostic only: copies dist to dist-<variant> with one start-up change each.
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
const edit = (dir, file, from, to) => { const p = `${dir}/app/${file}`; const s = readFileSync(p, 'utf8'); if (!s.includes(from)) throw new Error(`${file}: anchor missing: ${from}`); writeFileSync(p, s.replace(from, to)); };
const V = {
  appfirst: (d) => edit(d, 'index.html', '<link rel="modulepreload" href="modules/dock-clear.js">', '<link rel="modulepreload" href="app.js">\n<link rel="modulepreload" href="modules/dock-clear.js">'),
  bootlate: (d) => edit(d, 'boot.js', '} else firstScreenFiles();', "} else if (document.readyState === 'loading') document.addEventListener('readystatechange', function once() { document.removeEventListener('readystatechange', once); firstScreenFiles(); }); else firstScreenFiles();"),
  marks: (d) => {
    edit(d, 'core/core.js', "const recs = await this._serial(async () => {", "performance.mark('ospeli:x-parts'); const recs = await this._serial(async () => { performance.mark('ospeli:x-build');");
    edit(d, 'core/core.js', "await this.db.addMany('events', part, { after: this.lastEvent ?? null });", "performance.mark('ospeli:x-c' + i / chunk + 's'); await this.db.addMany('events', part, { after: this.lastEvent ?? null }); performance.mark('ospeli:x-c' + i / chunk + 'e');");
  },
  bigchunk: (d) => edit(d, 'core/core.js', "{ chunk = 1000, onBuilt", "{ chunk = 8000, onBuilt"),
  norest: (d) => { edit(d, 'boot.js', 'var restAsked = false;', 'var restAsked = false; window.__bootRest = true;'); edit(d, 'app.js', 'if (!href || askedEarly(href)) continue;', 'if (!href || askedEarly(href) || window.__bootRest) continue;'); },
  jsonlow: (d) => edit(d, 'boot.js', "l.crossOrigin = 'anonymous'; }", "l.crossOrigin = 'anonymous'; l.fetchPriority = 'low'; }"),
};
for (const name of process.argv.slice(2)) {
  const dir = `dist-${name}`;
  cpSync('dist', dir, { recursive: true });
  for (const part of name.split('+')) V[part](dir);
  console.log('variant', dir);
}
