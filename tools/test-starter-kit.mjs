// Browser QA for the Free Shop Starter Kit (radar/kit/starter/ + radar/kit/engine.js).
//
//   PLAYWRIGHT_CORE=<path to playwright-core> node tools/test-starter-kit.mjs [--shots <dir>]
//
// Serves the repo on a local static server, opens the page in Edge (playwright-core, channel msedge) at 390 px and
// 1280 px, fills sample data for two shop types, exports every tool as PNG and PDF, checks the files, decodes the QR
// from the exported PNG and from the image inside the PDF (vendored jsQR, test only) and compares it with the link
// typed, checks the rent formula against 3 hand-computed cases, an XSS input, a javascript: link, and no sideways
// scroll on mobile. Writes tools/test-starter-kit-output.txt. Exit code 1 on any failure.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'tools', 'test-output');
const PW = process.env.PLAYWRIGHT_CORE || 'playwright-core';
const shotsArg = process.argv.indexOf('--shots');
const SHOTS = shotsArg > 0 ? process.argv[shotsArg + 1] : '';
const { chromium } = await import(PW.includes(path.sep) || PW.includes('/') ? pathToFileURL(path.join(PW, 'index.mjs')).href : PW);

fs.mkdirSync(OUT, { recursive: true });
const log = [], results = { pass: 0, fail: 0 };
const say = (s) => { log.push(s); console.log(s); };
const check = (ok, name, detail = '') => { results[ok ? 'pass' : 'fail']++; say(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  · ' + detail : ''}`); return ok; };

// ---------- static server ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.css': 'text/css' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;
say(`Free Shop Starter Kit QA · ${new Date().toISOString()} · ${BASE}`);

// ---------- file checks ----------
const pngSize = (b) => (b.slice(1, 4).toString() === 'PNG' ? { w: b.readUInt32BE(16), h: b.readUInt32BE(20) } : null);
function jpegSize(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1], len = b.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xc3) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return null;
}
function pdfInfo(b) {
  const s = b.toString('latin1');
  const box = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(s);
  const head = s.indexOf('/Filter /DCTDecode');
  const start = s.indexOf('stream\n', head) + 7, end = s.indexOf('\nendstream', start);
  const xref = /startxref\n(\d+)/.exec(s);
  return { ok: s.startsWith('%PDF-1.4') && s.trimEnd().endsWith('%%EOF') && !!xref && s.slice(+xref[1], +xref[1] + 4) === 'xref',
    w: box ? +box[1] : 0, h: box ? +box[2] : 0, jpeg: head > 0 ? b.subarray(start, end) : null };
}

// ---------- sample shops (two types; real-looking links but invented shops) ----------
const SHOPS = {
  massage: {
    name: 'สบายใจ นวดไทย', nameEn: 'Sabaijai Thai Massage', phone: '081-234-5678', hours: 'ทุกวัน 10:00–22:00', address: 'ซอยสุขุมวิท 23 กรุงเทพฯ',
    prices: ['350', '300', '500', '200'], promo: ['ลด 20% ทุกบริการ', 'เฉพาะวันจันทร์–พฤหัส ก่อน 17:00', '31 ม.ค. 2570'],
    review: 'https://g.page/r/CdEf1234567890AB/review', line: 'https://lin.ee/AbC123x', lineQR: 'https://lin.ee/AbC123x', map: 'https://maps.app.goo.gl/AbCdEf12345',
  },
  nail: {
    name: 'Nail by Ploy', nameEn: '', phone: '02-123-4567', hours: 'อังคาร–อาทิตย์ 11:00–20:00', address: 'สยามสแควร์ ซอย 3',
    prices: ['450', '890', '150', '400', '100'], promo: ['ทาสีเจล แถมเพ้นท์ 2 นิ้ว', 'ลูกค้าใหม่เท่านั้น', ''],
    review: 'https://search.google.com/local/writereview?placeid=ChIJPxz0o_iZ4jARqOODkDRBYCw', line: '@nailbyploy', lineQR: 'https://line.me/R/ti/p/@nailbyploy',
    map: 'https://www.google.com/maps/place/?q=place_id:ChIJPxz0o_iZ4jARqOODkDRBYCw',
  },
};
const TOOLS = ['menu', 'promo', 'review', 'line', 'site', 'rent'];
const SIZE = { menu: [1240, 1754], promo: [1240, 1754], review: [1240, 1754], line: [1240, 1754], rent: [1240, 1754], site: [1080, 1920] };
const PDF = { site: [300, 533.33] };

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const consoleErrors = [];
const JSQR = path.join(ROOT, 'tools', 'vendor', 'jsQR-1.4.0.js');

async function open(viewport) {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true, deviceScaleFactor: viewport.width < 500 ? 2 : 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`${viewport.width}px: ${m.text()}`); });
  page.on('pageerror', (e) => consoleErrors.push(`${viewport.width}px pageerror: ${e.message}`));
  await page.goto(`${BASE}/radar/kit/starter/`, { waitUntil: 'networkidle' });
  await page.waitForSelector('body[data-ready="1"]', { timeout: 15000 });
  await page.addScriptTag({ path: JSQR });
  return { ctx, page };
}
/** decode a QR from image bytes inside the page (jsQR) */
const decode = (page, buf, mime) => page.evaluate(async ({ b64, mime }) => {
  const img = new Image(); img.src = `data:${mime};base64,${b64}`; await img.decode();
  const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
  const x = c.getContext('2d'); x.drawImage(img, 0, 0);
  const d = x.getImageData(0, 0, c.width, c.height);
  const r = window.jsQR(d.data, c.width, c.height, { inversionAttempts: 'dontInvert' });
  return r ? r.data : null;
}, { b64: Buffer.from(buf).toString('base64'), mime });

async function fillShop(page, type) {
  const s = SHOPS[type];
  await page.click('button[data-forget], #forget');
  await page.click(`button[data-type="${type}"]`);
  await page.fill('#f-name', s.name); await page.fill('#f-nameEn', s.nameEn); await page.fill('#f-phone', s.phone);
  await page.fill('#f-hours', s.hours); await page.fill('#f-address', s.address);
  await page.click('button[data-tool="menu"]');
  for (let i = 0; i < s.prices.length; i++) await page.fill(`#svcs [data-row="${i}"] [data-f="price"]`, s.prices[i]);
  await page.click('button[data-tool="promo"]');
  await page.fill('#f-ptitle', s.promo[0]); await page.fill('#f-pdetail', s.promo[1]); await page.fill('#f-puntil', s.promo[2]);
  await page.click('button[data-tool="review"]'); await page.fill('#f-review', s.review);
  await page.click('button[data-tool="line"]'); await page.fill('#f-line', s.line);
  await page.click('button[data-tool="site"]'); await page.fill('#f-map', s.map);
  await page.click('button[data-tool="rent"]');
  await page.fill('#r-cust', '8'); await page.fill('#r-fixed', '30000'); await page.fill('#r-target', '10000');
  await page.click('#useavg');
}
async function exportOne(page, format) {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click(`#${format}`)]);
  const file = path.join(OUT, `tmp.${format}`);
  await dl.saveAs(file);
  return { buf: fs.readFileSync(file), name: dl.suggestedFilename() };
}

const timings = {};
for (const vp of [{ width: 390, height: 844, label: 'mobile-390' }, { width: 1280, height: 900, label: 'desktop-1280' }]) {
  const { ctx, page } = await open({ width: vp.width, height: vp.height });
  say(`\n== ${vp.label} ==`);
  for (const type of Object.keys(SHOPS)) {
    const t0 = Date.now();
    await fillShop(page, type);
    timings[`${vp.label}/${type} fill (robot)`] = Date.now() - t0;
    const s = SHOPS[type];
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('bookease-starter-kit:v1')));
    check(stored.type === type && stored.name === s.name && stored.services.filter((x) => x.price !== '').length === s.prices.length,
      `${vp.label} ${type}: one shared record saved in this browser`, `${stored.services.length} services, template ${stored.template}`);
    for (const tool of TOOLS) {
      await page.click(`button[data-tool="${tool}"]`);
      await page.waitForTimeout(250);
      const sideways = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (vp.width < 500) check(sideways <= 0, `${vp.label} ${type} ${tool}: no sideways scroll`, `overflow ${sideways}px`);
      if (SHOTS && vp.width < 500 && type === 'massage') await page.locator('#tools').screenshot({ path: path.join(SHOTS, `after-${tool}.png`) });
      const png = await exportOne(page, 'png');
      const ps = pngSize(png.buf);
      fs.writeFileSync(path.join(OUT, `${vp.label}-${type}-${tool}.png`), png.buf);
      check(ps && ps.w === SIZE[tool][0] && ps.h === SIZE[tool][1] && png.buf.length > 20000,
        `${vp.label} ${type} ${tool}: PNG export`, `${png.name} ${ps ? ps.w + '×' + ps.h : 'not a PNG'} ${(png.buf.length / 1024).toFixed(0)} KB`);
      const pdf = await exportOne(page, 'pdf');
      const pi = pdfInfo(pdf.buf);
      const js = pi.jpeg && jpegSize(pi.jpeg);
      const want = PDF[tool] || [419.53, 595.28];
      fs.writeFileSync(path.join(OUT, `${vp.label}-${type}-${tool}.pdf`), pdf.buf);
      check(pi.ok && Math.abs(pi.w - want[0]) < 0.1 && Math.abs(pi.h - want[1]) < 0.1 && js && js.w === SIZE[tool][0] && js.h === SIZE[tool][1] && pdf.buf.length > 20000,
        `${vp.label} ${type} ${tool}: PDF export`, `${pdf.name} page ${pi.w}×${pi.h} pt, image ${js ? js.w + '×' + js.h : '-'} ${(pdf.buf.length / 1024).toFixed(0)} KB`);
      const want_qr = tool === 'review' ? s.review : tool === 'line' || tool === 'promo' ? s.lineQR : null;
      if (want_qr) {
        const a = await decode(page, png.buf, 'image/png');
        check(a === want_qr, `${vp.label} ${type} ${tool}: QR in PNG decodes to the exact link`, `got ${a}`);
        const b = await decode(page, pi.jpeg, 'image/jpeg');
        check(b === want_qr, `${vp.label} ${type} ${tool}: QR in PDF decodes to the exact link`, `got ${b}`);
      }
      if (tool === 'site') {
        const g = await page.evaluate(() => [...document.querySelectorAll('#site-google a')].map((a) => a.getAttribute('href')));
        const expect = type === 'nail' ? '../../site/?p=ChIJPxz0o_iZ4jARqOODkDRBYCw' : '../../';
        check(g[0] === expect, `${vp.label} ${type} site: links to the existing BookEase site flow`, g.join(' '));
        const before = await page.evaluate(() => [document.getElementById('send').getAttribute('aria-disabled'), document.getElementById('send').getAttribute('href')]);
        await page.check('#consent');
        const after = await page.evaluate(() => [document.getElementById('send').getAttribute('aria-disabled'), document.getElementById('send').getAttribute('href') || '']);
        check(before[0] === 'true' && before[1] === null && after[0] === 'false' && after[1].startsWith('https://line.me/R/oaMessage/@bookease/?') && decodeURIComponent(after[1]).includes(s.name),
          `${vp.label} ${type} site: send to BookEase only after consent`, `before ${before[0]}, after ${after[0]}`);
        await page.uncheck('#consent');
      }
      if (vp.width < 500 && type === 'massage' && ['menu', 'promo'].includes(tool)) fs.copyFileSync(path.join(OUT, `${vp.label}-${type}-${tool}.png`), path.join(OUT, `sample-export-${tool}.png`));
    }
  }

  if (vp.width < 500) {
    // ---------- rent: 3 hand-computed cases through the engine, one through the form ----------
    const cases = [
      { in: { customersPerDay: 10, avgPrice: 400, daysPerMonth: 26, variablePct: 40, fixedOther: 30000, targetProfit: 10000 }, want: 22400, note: '10×400×26=104,000 − 41,600 − 30,000 − 10,000' },
      { in: { customersPerDay: 6, avgPrice: 250, daysPerMonth: 30, variablePct: 35, fixedOther: 20000, targetProfit: 5000 }, want: 4250, note: '6×250×30=45,000 − 15,750 − 20,000 − 5,000' },
      { in: { customersPerDay: 4, avgPrice: 300, daysPerMonth: 25, variablePct: 50, fixedOther: 18000, targetProfit: 3000 }, want: -6000, note: '4×300×25=30,000 − 15,000 − 18,000 − 3,000 (short)' },
    ];
    for (const c of cases) {
      const got = await page.evaluate((r) => window.ShopKit.rent(r).afford, c.in);
      check(Math.abs(got - c.want) < 1e-9, `rent formula: ${c.note}`, `want ${c.want}, got ${got}`);
    }
    await page.click('button[data-tool="rent"]');
    await page.fill('#r-cust', '10'); await page.fill('#r-price', '400'); await page.fill('#r-days', '26'); await page.fill('#r-var', '40');
    await page.fill('#r-fixed', '30000'); await page.fill('#r-target', '10000'); await page.waitForTimeout(300);
    const shown = await page.textContent('#r-out');
    check(shown.includes('22,400'), 'rent form shows case 1 result', shown);
    await page.fill('#r-cust', '4'); await page.fill('#r-price', '300'); await page.fill('#r-days', '25'); await page.fill('#r-var', '50');
    await page.fill('#r-fixed', '18000'); await page.fill('#r-target', '3000'); await page.waitForTimeout(300);
    const neg = await page.textContent('#r-out');
    check(neg.includes('ขาด') && neg.includes('6,000'), 'rent form shows a shortfall as a shortfall (case 3)', neg);

    // ---------- glossary translation ----------
    const tr = await page.evaluate(() => [['นวดไทย 60 นาที', 'massage'], ['ทาสีเจล', 'nail'], ['ต่อขนตาวอลลุ่ม', 'lash'], ['ตัดผมชาย', 'barber'], ['ขัดผิว', 'spa'], ['ทำสีผม', 'salon'], ['ไข่เจียวปู', 'massage']].map(([t, ty]) => window.ShopKit.translate(t, ty)));
    check(tr.join('|') === 'Thai Massage 60 min|Gel Polish|Volume Lash Extension|Men\'s Haircut|Body Scrub|Hair Color|', 'glossary translation (and blank for an unknown word)', tr.join(' | '));

    // ---------- Thai characters inside a link survive the QR (UTF-8) ----------
    const thaiUrl = 'https://example.com/ร้าน?บริการ=นวดไทย';
    const thai = await page.evaluate((u) => { const c = document.createElement('canvas'); c.width = c.height = 600; const x = c.getContext('2d'); window.ShopKit.drawQR(x, u, 300, 0, 600); const d = x.getImageData(0, 0, 600, 600); const r = window.jsQR(d.data, 600, 600); return r ? r.data : null; }, thaiUrl);
    check(thai === thaiUrl, 'QR keeps Thai characters in a link (UTF-8)', String(thai));

    // ---------- unsafe input ----------
    await page.fill('#f-name', '<img src=x onerror="window.__xss=1">'); await page.waitForTimeout(300);
    const xss = await page.evaluate(() => ({ flag: window.__xss === 1, imgs: document.querySelectorAll('img[src="x"]').length }));
    check(!xss.flag && xss.imgs === 0, 'shop name with HTML is drawn as text, never run', JSON.stringify(xss));
    await page.click('button[data-tool="review"]');
    await page.fill('#f-review', 'javascript:alert(1)'); await page.waitForTimeout(300);
    const js = await page.evaluate(() => ({ stored: JSON.parse(localStorage.getItem('bookease-starter-kit:v1')).reviewUrl, disabled: document.getElementById('png').disabled, msg: document.getElementById('m-review').textContent }));
    check(js.stored === '' && js.disabled, 'javascript: link refused (no QR, export off)', js.msg);
    if (SHOTS) {
      await page.fill('#f-review', SHOPS.massage.review); await page.fill('#f-name', SHOPS.massage.name);
      await page.click('button[data-tool="menu"]'); await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(SHOTS, 'after-full-page-menu.png'), fullPage: true });
    }
    // ---------- reload keeps the data (browser only) ----------
    await page.reload({ waitUntil: 'networkidle' }); await page.waitForSelector('body[data-ready="1"]');
    const kept = await page.inputValue('#f-phone');
    check(kept === SHOPS.nail.phone, 'data still there after reload (localStorage only)', kept);
    await page.click('#forget');
    const gone = await page.evaluate(() => localStorage.getItem('bookease-starter-kit:v1'));
    check(gone === null || JSON.parse(gone).name === '', '"ลบข้อมูลในเครื่องนี้" clears it', String(gone && JSON.parse(gone).name));
  }
  await ctx.close();
}

// ---------- radar/kit/ without a shop id now points visitors to the starter kit (390 px) ----------
if (SHOTS) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/radar/kit/`, { waitUntil: 'networkidle' });
  await page.screenshot({ path: path.join(SHOTS, 'after-kit-no-shop.png'), fullPage: true });
  await ctx.close();
}

const real = consoleErrors.filter((e) => !/fonts\.g(oogleapis|static)\.com/.test(e));
check(real.length === 0, 'no console errors on the page', real.slice(0, 5).join(' || '));
await browser.close(); server.close();
say(`\nrobot fill times (ms): ${JSON.stringify(timings)}`);
say(`\nTOTAL  ${results.pass} passed, ${results.fail} failed`);
fs.rmSync(path.join(OUT, 'tmp.png'), { force: true }); fs.rmSync(path.join(OUT, 'tmp.pdf'), { force: true });
fs.writeFileSync(path.join(ROOT, 'tools', 'test-starter-kit-output.txt'), log.join('\n') + '\n');
process.exit(results.fail ? 1 : 0);
