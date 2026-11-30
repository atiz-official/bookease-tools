// Build the BookEase Growth SEO pages (/grow/) from radar/guide/data.js.
//
// Run:  node tools/build-seo-pages.mjs        (writes grow/**/index.html + updates sitemap.xml)
//
// Audience: shop OWNERS (we sell BookEase Growth), not their customers.
// Data rule (Google terms): only numbers WE measured are published — shop count, how many shops Google shows first,
// monthly searches (Keyword Planner). No shop name, rating, photo, review or place id from Places is put on a page.
// Clinic is skipped while it is hidden in the guide (no clinic sales kit yet).
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SITE = 'https://make.bookease.co';
const LINE = 'https://line.me/R/ti/p/@bookease';
const RADAR = '/radar/';

const ctx = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'radar/guide/data.js'), 'utf8'), ctx);
const G = ctx.window.GUIDE;

const AREA_SLUG = { 'อโศก': 'asok', 'พระราม 2': 'rama2', 'สีลม': 'silom', 'พระราม 3': 'rama3', 'อ่อนนุช': 'onnut' };
const TYPES = {
  massage: { slug: 'massage', shop: 'ร้านนวด', search: 'ร้านนวด', areas: G.areas, asOf: G.asOf },
  salon: { slug: 'salon', shop: 'ร้านเสริมสวย', search: 'ร้านเสริมสวย', ...G.cats.salon },
  nail: { slug: 'nail', shop: 'ร้านทำเล็บ', search: 'ร้านทำเล็บ', ...G.cats.nail },
  barber: { slug: 'barber', shop: 'ร้านตัดผมชาย', search: 'ร้านตัดผม', ...G.cats.barber },
};

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const n = (x) => Number(x).toLocaleString('en-US');

function page({ t, a, others }) {
  const slug = `${t.slug}-${AREA_SLUG[a.name]}`;
  const url = `${SITE}/grow/${slug}/`;
  const share = a.shops ? Math.max(1, Math.round((a.seenFirst / a.shops) * 100)) : 0;
  const title = `${t.shop}${a.name} ไม่มีลูกค้า? ลูกค้าค้นหา ${n(a.searches)} ครั้ง/เดือน · เช็คร้านคุณฟรี`;
  const desc = `ย่าน${a.name}มี${t.shop}ประมาณ ${n(a.shops)} ร้าน แต่ Google แสดงก่อนแค่ ${a.seenFirst} ร้าน เช็คฟรีว่าลูกค้าแถวร้านเจอร้านคุณไหม และควรทำอะไรต่อ`;
  const faq = [
    [`ทำไม${t.shop}${a.name}ของฉันไม่ค่อยมีลูกค้าใหม่?`, `ลูกค้าส่วนใหญ่ค้นใน Google Maps แล้วเลือกจากร้านที่ขึ้นมาก่อน ย่าน${a.name}มีประมาณ ${n(a.shops)} ร้าน แต่ที่ Google แสดงก่อนมีแค่ราว ${a.seenFirst} ร้าน ถ้าร้านคุณไม่อยู่ในกลุ่มนี้ ลูกค้าแทบไม่เห็น`],
    [`มีคนค้นหา${t.search}แถว${a.name}เยอะแค่ไหน?`, `ประมาณ ${n(a.searches)} ครั้งต่อเดือน เฉพาะคำค้นที่มีชื่อย่าน (ข้อมูล Google Keyword Planner) คำค้นแบบ "ใกล้ฉัน" มีมากกว่านี้อีก`],
    ['เช็คร้านตัวเองได้ยังไง?', 'วางลิงก์ Google Maps ของร้านใน Shop Radar ฟรี ไม่ต้องสมัคร จะเห็นว่าร้านคุณขึ้นอันดับไหนรอบร้าน และแพ้ร้านอื่นเพราะอะไร'],
    ['BookEase ช่วยอะไรได้?', 'ทีม BookEase ดูแลให้ทุกเดือน: เว็บร้าน, ปุ่มจองบน Google Maps และรายงานทุกสัปดาห์ทาง LINE เริ่มเดือนละ 1,290 บาท ไม่มีสัญญาผูกมัด ยกเลิกได้ทุกเดือน'],
  ];
  const ld = [
    { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faq.map(([q, ans]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: ans } })) },
    { '@context': 'https://schema.org', '@type': 'Service', name: 'BookEase Growth · บริการโปรโมทร้าน', serviceType: `โปรโมท${t.shop}`, areaServed: `${a.name}, กรุงเทพฯ`, provider: { '@type': 'Organization', name: 'BookEase by Atiz Innovation', url: SITE }, offers: { '@type': 'Offer', price: '1290', priceCurrency: 'THB' } },
  ];
  const related = others.map((o) => `<a href="/grow/${o.slug}/">${esc(o.label)}</a>`).join('');
  return { slug, url, html: `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(`${t.shop}${a.name}: ${n(a.shops)} ร้าน แต่ลูกค้าเห็นก่อนแค่ ${a.seenFirst} ร้าน`)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${SITE}/og-cover.png">
<link rel="icon" href="/favicon.ico">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@600;700;800&family=Anuphan:wght@400;500;600;700&display=swap" rel="stylesheet">
<script type="application/ld+json">${JSON.stringify(ld)}</script>
<style>
:root{--ink:#14110F;--ink-2:#4A4440;--ink-3:#7A726C;--line:#E6EAF3;--ground:#F4F6FB;--blue:#2D55EB;--blue-soft:#E7EDFE;--good:#15803D}
*{box-sizing:border-box;margin:0;padding:0}
body{background:var(--ground);color:var(--ink);font-family:Anuphan,Inter,system-ui,sans-serif;font-size:17px;line-height:1.6}
.wrap{max-width:560px;margin:0 auto;padding:18px 16px 48px}
.top img{height:22px}
h1{font:700 26px/1.3 Anuphan;margin:18px 0 8px;text-wrap:balance}
.lead{color:var(--ink-2)}
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:18px 0}
.stat{background:#fff;border-radius:18px;padding:14px 10px;text-align:center}
.stat b{display:block;font:800 26px/1.1 Inter;color:var(--blue)}
.stat span{font-size:13px;color:var(--ink-3)}
.card{background:#fff;border-radius:22px;padding:20px 18px;margin:14px 0}
h2{font:700 20px/1.35 Anuphan;margin-bottom:8px}
ul{padding-left:20px}li{margin:4px 0}
.btn{display:flex;align-items:center;justify-content:center;height:58px;border-radius:999px;background:var(--blue);color:#fff;font:700 19px Anuphan;text-decoration:none;margin-top:14px}
.btn.alt{background:#06C755}
.note{font-size:13px;color:var(--ink-3);margin-top:10px}
details{border-top:1px solid var(--line);padding:12px 0}details:first-of-type{border-top:0}
summary{font-weight:600;cursor:pointer}
details p{color:var(--ink-2);margin-top:6px}
.rel{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
.rel a{background:var(--blue-soft);color:var(--blue);border-radius:999px;padding:6px 12px;font-size:14px;text-decoration:none}
</style>
</head>
<body><div class="wrap">
<div class="top"><a href="/"><img src="/brand/bookease-logo.svg" alt="BookEase"></a></div>
<h1>${esc(t.shop)}${esc(a.name)} มี ${n(a.shops)} ร้าน<br>แต่ลูกค้าเห็นก่อนแค่ ${a.seenFirst} ร้าน</h1>
<p class="lead">คนแถว${esc(a.hub)}ค้นหา “${esc(t.search)} ${esc(a.name)}” ราว ${n(a.searches)} ครั้งต่อเดือน ลูกค้าส่วนใหญ่เลือกจากร้านที่ Google Maps แสดงก่อน ร้านคุณอยู่ในนั้นไหม?</p>
<div class="stats">
<div class="stat"><b>${n(a.searches)}</b><span>ค้นหา/เดือน</span></div>
<div class="stat"><b>${n(a.shops)}</b><span>ร้านในย่าน</span></div>
<div class="stat"><b>${a.seenFirst}</b><span>ร้านที่ขึ้นก่อน (${share}%)</span></div>
</div>
<a class="btn" href="${RADAR}" data-track="seo_to_radar">เช็คร้านคุณฟรี · วางลิงก์ Google Maps</a>
<p class="note">ฟรี ไม่ต้องสมัคร เห็นผลในไม่กี่วินาที</p>

<div class="card">
<h2>ทำไมร้านดีๆ ถึงไม่มีลูกค้าใหม่</h2>
<ul>
<li>ลูกค้าใหม่ส่วนใหญ่ค้นใน Google Maps ก่อนเดินเข้าร้าน</li>
<li>Google แสดงร้านแค่ไม่กี่ร้านด้านบน ร้านที่เหลือแทบไม่มีใครเห็น</li>
<li>ร้านที่ขึ้นก่อน มักมีรูปครบ รีวิวเยอะ ตอบรีวิว และมีเว็บร้าน</li>
</ul>
</div>

<div class="card">
<h2>BookEase ดูแลให้ทุกเดือน</h2>
<ul>
<li>เว็บร้านพร้อมปุ่มจองบน Google Maps</li>
<li>ดูอันดับร้านให้ทุกสัปดาห์ ส่งสรุปทาง LINE</li>
<li>บอกชัดว่าสัปดาห์หน้าร้านควรทำอะไร</li>
</ul>
<p style="margin-top:10px"><b>เดือนละ 1,290 บาท</b> · ไม่มีสัญญา ยกเลิกได้ทุกเดือน</p>
<a class="btn alt" href="${LINE}" data-track="line_click">ทัก LINE @bookease</a>
</div>

<div class="card">
<h2>คำถามที่เจ้าของร้านถามบ่อย</h2>
${faq.map(([q, ans]) => `<details><summary>${esc(q)}</summary><p>${esc(ans)}</p></details>`).join('\n')}
</div>

<div class="card">
<h2>ย่านและประเภทร้านอื่น</h2>
<div class="rel">${related}</div>
</div>
<p class="note">ข้อมูลตรวจเมื่อ ${esc(t.asOf)} · จำนวนร้านและร้านที่ขึ้นก่อน วัดจากการค้นหาจริงรอบ${esc(a.hub)} · ยอดค้นหาจาก Google Keyword Planner</p>
</div>
<script src="/radar/track.js" data-product="bookease" data-page="seo-${slug}"></script>
<script>document.querySelectorAll('a[data-track="seo_to_radar"]').forEach(function(a){a.addEventListener('click',function(){try{window.radarTrack&&radarTrack('seo_to_radar',{page:'${slug}'})}catch(e){console.error('[seo] track',e)}})})</script>
</body>
</html>
` };
}

// Every page: list of all pages for the "other" links.
const all = [];
for (const t of Object.values(TYPES)) for (const a of t.areas) {
  if (!AREA_SLUG[a.name]) throw new Error(`no slug for area ${a.name}`);
  all.push({ t, a, slug: `${t.slug}-${AREA_SLUG[a.name]}`, label: `${t.shop}${a.name}` });
}
const out = [];
for (const item of all) {
  const others = all.filter((o) => o !== item && (o.t === item.t || o.a.name === item.a.name));
  const p = page({ t: item.t, a: item.a, others });
  const dir = path.join(ROOT, 'grow', p.slug);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), p.html);
  out.push(p);
}

// Hub page.
const hub = `<!doctype html>
<html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ร้านไม่มีลูกค้า? ดูว่าลูกค้าแถวร้านค้นหาเท่าไหร่ · BookEase</title>
<meta name="description" content="ร้านนวด ร้านเสริมสวย ร้านทำเล็บ ร้านตัดผม: ดูยอดค้นหาและจำนวนร้านคู่แข่งในย่านของคุณ แล้วเช็คร้านฟรีด้วย Shop Radar">
<link rel="canonical" href="${SITE}/grow/"><link rel="icon" href="/favicon.ico">
<link href="https://fonts.googleapis.com/css2?family=Anuphan:wght@400;600;700&display=swap" rel="stylesheet">
<style>body{font-family:Anuphan,system-ui,sans-serif;background:#F4F6FB;color:#14110F;margin:0}.w{max-width:560px;margin:0 auto;padding:20px 16px 48px}h1{font-size:26px;line-height:1.3}h2{font-size:18px;margin:22px 0 8px}a.c{display:block;background:#fff;border-radius:16px;padding:12px 14px;margin:6px 0;color:#14110F;text-decoration:none}a.c small{color:#7A726C}.btn{display:flex;align-items:center;justify-content:center;height:56px;border-radius:999px;background:#2D55EB;color:#fff;font-weight:700;font-size:18px;text-decoration:none;margin-top:16px}</style>
</head><body><div class="w"><h1>ร้านไม่มีลูกค้าใหม่? ดูว่าลูกค้าแถวร้านค้นหาเท่าไหร่</h1>
<a class="btn" href="${RADAR}">เช็คร้านคุณฟรี</a>
${Object.values(TYPES).map((t) => `<h2>${esc(t.shop)}</h2>` + t.areas.map((a) => `<a class="c" href="/grow/${t.slug}-${AREA_SLUG[a.name]}/">${esc(t.shop)}${esc(a.name)} <small>· ค้นหา ${n(a.searches)}/เดือน · ${n(a.shops)} ร้าน</small></a>`).join('')).join('\n')}
</div><script src="/radar/track.js" data-product="bookease" data-page="seo-hub"></script></body></html>
`;
fs.writeFileSync(path.join(ROOT, 'grow', 'index.html'), hub);

// Sitemap: keep existing entries, add /grow/ pages once.
const smPath = path.join(ROOT, 'sitemap.xml');
let sm = fs.readFileSync(smPath, 'utf8').replace(/\s*<url>\s*<loc>https:\/\/make\.bookease\.co\/grow\/[\s\S]*?<\/url>/g, '');
const today = new Date().toISOString().slice(0, 10);
const urls = [`${SITE}/grow/`, ...out.map((p) => p.url)].map((u) => `  <url>\n    <loc>${u}</loc>\n    <lastmod>${today}</lastmod>\n  </url>`).join('\n');
sm = sm.replace('</urlset>', `${urls}\n</urlset>`);
fs.writeFileSync(smPath, sm);
console.log(`wrote ${out.length} pages + hub; sitemap updated`);
