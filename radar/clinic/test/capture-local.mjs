// Runs the cloud shooter's own clinic job on this machine (headed Chrome: headless gets Google's "limited view") and saves it
// as <out>/<id>/view.json + *.jpg. Nothing is deployed or written to the live database.
// usage: PLAYWRIGHT=<path to @playwright/test> node radar/clinic/test/capture-local.mjs <out> <placeId> "<term>" <lat> <lng> "<word>" "<area>"
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
const { default: pw } = await import(pathToFileURL(process.env.PLAYWRIGHT).href);
const { runClinicJob } = await import('../../../cf-radar-shooter/clinic.js');
const [out, placeId, term, lat, lng, word, area] = process.argv.slice(2);
const id = crypto.randomBytes(16).toString('hex'), dir = path.join(out, id);
fs.mkdirSync(dir, { recursive: true });
const base = { id: placeId, lat: +lat, lng: +lng, word, area };
const job = { id, place_id: placeId, term, base: JSON.stringify(base), tries: 0 };
let saved = null, failed = null;
const env = {
  REPORTS: { put: async (k, buf) => fs.writeFileSync(path.join(dir, k.split('/').pop()), buf) },
  GROWTH_DB: { prepare: (sql) => ({ bind: (...a) => ({ first: async () => (/SELECT/.test(sql) ? job : null),
    run: async () => { if (/result = \?/.test(sql)) saved = JSON.parse(a[0]); else if (/error = \?/.test(sql)) failed = a; } }) }) },
};
const browser = await pw.chromium.launch({ executablePath: process.env.CHROME || undefined, headless: false, args: ['--disable-blink-features=AutomationControlled'] });
try { await runClinicJob(env, browser, id); } catch (e) { console.error('[capture-local]', e && e.message); } finally { await browser.close(); }
if (!saved) { console.error('failed', failed); process.exit(1); }
base.name = saved.place.name;
fs.writeFileSync(path.join(dir, 'view.json'), JSON.stringify({ id, status: 'ready', term, base, result: saved }, null, 1));
console.log(id, saved.checkedAt, saved.place.name, 'rank', saved.search.map((s) => s.rank), 'img', Object.keys(saved.img).join(','), 'booking', saved.place.partner, saved.place.linkRow);
