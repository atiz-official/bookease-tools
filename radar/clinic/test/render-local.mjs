// Opens the report page of a saved local capture: this branch's files answer for radar.bookease.co, everything else is live.
// usage: PLAYWRIGHT=… CHROME=… node radar/clinic/test/render-local.mjs <jobs-dir> <id> <out-prefix>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const { default: pw } = await import(pathToFileURL(process.env.PLAYWRIGHT).href);
const [jobs, id, out] = process.argv.slice(2);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'; // as the cloud shooter: some sites refuse a headless name
const radar = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const type = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
const b = await pw.chromium.launch({ executablePath: process.env.CHROME, headless: true });
async function page(opts) {
  const ctx = await b.newContext(opts);
  const saves = [];
  await ctx.route('https://radar.bookease.co/**', (r) => {
    const u = new URL(r.request().url());
    let f = u.pathname.startsWith('/brand/') ? path.join(radar, '..', u.pathname) : path.join(radar, u.pathname);
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
    return fs.existsSync(f) ? r.fulfill({ path: f, contentType: type[path.extname(f)] }) : r.continue();
  });
  await ctx.route('**/clinic/view?**', (r) => r.fulfill({ path: path.join(jobs, id, 'view.json'), contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' } }));
  await ctx.route('**/clinic/img?**', (r) => { const f = path.join(jobs, id, new URL(r.request().url()).searchParams.get('n')); return fs.existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404 }); });
  await ctx.route('**/building/save', (r) => { saves.push(r.request().postData()); return r.abort(); }); // must never happen in a report
  const p = await ctx.newPage();
  p.on('console', (m) => { if (m.type() === 'error') console.log('[console]', m.text().slice(0, 200)); });
  p.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await p.goto(`https://radar.bookease.co/clinic/?r=${id}&img=1`, { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('body[data-ready="1"]', { state: 'attached', timeout: 90000 });
  return { p, saves };
}
const { p, saves } = await page({ viewport: { width: 1280, height: 2700 }, deviceScaleFactor: 1.5, locale: 'th-TH', userAgent: UA });
const full = await p.evaluate(() => Math.ceil(document.querySelector('main').getBoundingClientRect().bottom));
await p.screenshot({ path: `${out}-desktop.png`, clip: { x: 0, y: 0, width: 1280, height: full } });
console.log(await p.evaluate(() => ({ h: document.documentElement.scrollHeight, over: document.documentElement.scrollWidth - 1280, text: document.getElementById('report').innerText.replace(/\n+/g, ' | ') })));
console.log('building/save calls (must be 0):', saves.length);
const m = await page({ ...pw.devices['iPhone 13'] });
await m.p.screenshot({ path: `${out}-phone.png` });
await b.close();
