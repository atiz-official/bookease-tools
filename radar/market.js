/**
 * Radar · the market section, one for shops and clinics (Art 2026-12-02 "ใช้แบบนี้ ทำเลย" on
 * atiz-ops missions/radar/2026-11-30-unified-market-section-mockup.png).
 *
 *   type ▾ ในย่าน area ▾                      500 ม. · 1 กม. · 2 กม.
 *   ≈N ครั้ง/เดือน  จำนวนการค้นหา<type>แถวนี้ ⓘ
 *   [ people near you search "<type>" ]  [ people search "<type> <area>" ]
 *   [ real Google map, 9 points ]        [ TOP 10 from the area's landmark ]
 *
 * Data: one Shop Radar report (worker /report v10). Shop Radar (radar/) and Clinic Radar (radar/clinic/) both draw
 * this; each page keeps its own pickers and map drawing, so the page only hands in what differs.
 */
(function () {
  const E = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => Number(n).toLocaleString('en-US');
  const km = (m) => (m < 1000 ? `${m} ม.` : `${m / 1000} กม.`);
  /** green = top 3, orange = 4–10, red = past 10 or not found (same on the map, the boxes and the list) */
  const tier = (r) => (r == null || r > 10 ? 'bad' : r <= 3 ? 'good' : 'mid');

  const CSS = `
.mk{background:#fff;border-radius:20px;padding:26px 30px;margin-bottom:24px;color:#0A0A0A}
.mk-top{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;flex-wrap:wrap}
.mk-sel{font:800 34px/1.35 Sarabun,sans-serif;display:flex;flex-wrap:wrap;align-items:baseline;gap:0 10px}
.mk-sel select{appearance:none;-webkit-appearance:none;border:0;background:none;font:inherit;color:#2D55EB;border-bottom:3px solid #2D55EB;border-radius:0;cursor:pointer;padding:0;field-sizing:content;max-width:100%}
.mk-sel .fix{color:#2D55EB;border-bottom:3px solid #2D55EB}
.mk-p{white-space:nowrap}.mk-sel i{font-style:normal;color:#2D55EB;font-size:16px;margin-left:-4px}
.mk-seg{display:flex;gap:6px;flex:none}.mk-seg button{border:1.5px solid #E6E9EF;background:#F3F5F8;border-radius:99px;padding:6px 14px;font:700 14px Sarabun,sans-serif;color:#3B4250;cursor:pointer}
.mk-seg button[aria-pressed=true]{background:#fff;border-color:#0A0A0A;color:#0A0A0A}
.mk-vol{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px;margin-top:6px}
.mk-vol b{font:800 72px/1 Inter,sans-serif;color:#2D55EB;letter-spacing:-2px}.mk-vol .u{font:800 20px Sarabun,sans-serif;color:#0A0A0A}
.mk-vol em{font:600 17px Sarabun,sans-serif;font-style:normal;color:#3B4250}
.mk-vol.none{font:700 20px Sarabun,sans-serif;color:#6B7383;margin-top:12px}
.mk-i{border:1.5px solid #8E96A4;color:#6B7383;background:#fff;border-radius:50%;width:20px;height:20px;font:700 12px/16px Inter,sans-serif;cursor:pointer;vertical-align:2px;margin-left:4px;padding:0}
.mk-note{background:#F3F5F8;border-radius:12px;padding:10px 14px;font-size:14px;color:#3B4250;margin-top:10px;max-width:520px}
.mk-note div{display:flex;justify-content:space-between;gap:16px}
.mk-two{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:18px}
.mk-two>div{background:#F3F5F8;border-radius:14px;padding:12px 16px;font-size:15px;color:#3B4250;line-height:1.5}
.mk-two b{font:800 22px Sarabun,sans-serif}.mk-two small{font-size:14px;color:#3B4250}
.mk-two .good{color:#15803D}.mk-two .mid{color:#C2410C}.mk-two .bad{color:#DC2626}
.mk-g{display:grid;grid-template-columns:1fr 1fr;gap:30px;margin-top:24px}
.mk-h{font:800 20px Sarabun,sans-serif}.mk-h small{font:600 13.5px Sarabun,sans-serif;color:#6B7383;margin-left:6px}
.mk-map{position:relative;height:330px;border-radius:14px;overflow:hidden;background:#E8ECF1;margin-top:10px}
.mk-map iframe{position:absolute;inset:0;width:100%;height:100%;border:0;filter:saturate(.55);pointer-events:none}
.mk-map .d{position:absolute;transform:translate(-50%,-50%);width:42px;height:42px;border-radius:50%;background:#DC2626;color:#fff;font:800 14px/36px Inter,sans-serif;text-align:center;border:3px solid #fff;box-shadow:0 2px 8px rgba(10,10,10,.28)}
.mk-map .d.mid{background:#F59E0B;color:#fff}.mk-map .d.good{background:#16A34A;color:#fff}.mk-map .d.bad{color:#fff}.mk-map .d.c{outline:3px solid #2D55EB;outline-offset:1px}
.mk-cap{font-size:13.5px;color:#6B7383;margin-top:10px}
.mk-list{list-style:none;margin-top:8px;padding:0}
.mk-list li{display:grid;grid-template-columns:32px minmax(0,1fr) auto;align-items:center;gap:10px;padding:9px 4px;border-bottom:1px solid #E3E6EC}
.mk-list.folded li.x{display:none}
.mk-list .pos{font:800 16px Inter,sans-serif;color:#6B7383;text-align:center}.mk-list .t3 .pos{color:#15803D}
.mk-list .nm{font-weight:700;line-height:1.3;min-width:0}.mk-list .nm a{color:inherit;text-decoration:none}
.mk-list .meta{font-size:13.5px;color:#6B7383;font-weight:400}.mk-list .star{color:#B45309;font-weight:700}
.mk-list .web{font:600 13.5px Inter,Sarabun,sans-serif;max-width:170px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#2D55EB}.mk-list .web.no{color:#8E96A4;font-weight:500}
.mk-list li.gap{display:block;color:#6B7383;text-align:center;padding:4px;border-bottom:1px dashed #E3E6EC;font-size:13.5px}
.mk-list li.you{background:#FFF1F1;border-radius:12px;border-bottom:0;box-shadow:inset 0 0 0 2px #EF4444;grid-template-columns:32px minmax(0,1fr) auto}
.mk-list li.you>*{grid-area:auto}.mk-list li.you .pos{color:#B91C1C}.mk-list li.you.ok{background:#F0FDF4;box-shadow:inset 0 0 0 2px #22C55E}.mk-list li.you.ok .pos{color:#15803D}
.mk-list .tag{display:inline-block;font-size:12px;background:#2D55EB;color:#fff;padding:1px 7px;border-radius:6px;margin-left:6px;font-weight:700;white-space:nowrap}
.mk-push{display:inline-flex;align-items:center;gap:4px;height:38px;padding:0 14px 0 10px;border-radius:99px;background:linear-gradient(120deg,#05110B,#0E2A1D 45%,#15803D);color:#fff!important;font:700 15px Sarabun,sans-serif;text-decoration:none;white-space:nowrap}
.mk-push svg{width:18px;height:18px;color:#4ADE80}
.mk-more{border:0;background:none;color:#2D55EB;font:700 14.5px Sarabun,sans-serif;margin-top:8px;cursor:pointer}
@media (max-width:760px){.mk{padding:20px 16px}.mk-list .web{max-width:92px}.mk-sel{font-size:26px}.mk-vol b{font-size:56px}.mk-two,.mk-g{grid-template-columns:1fr}.mk-g{gap:22px}}
@media print{.mk-i,.mk-more,.mk-seg{display:none}.mk-list.folded li.x{display:grid}}`;
  function css() {
    if (document.getElementById('mk-css')) return;
    const s = document.createElement('style');
    s.id = 'mk-css'; s.textContent = CSS;
    document.head.appendChild(s);
  }

  const SOCIAL = [['facebook.com', 'เพจ Facebook'], ['fb.com', 'เพจ Facebook'], ['instagram.com', 'Instagram'], ['linktr.ee', 'Linktree'],
    ['line.me', 'LINE'], ['lin.ee', 'LINE'], ['tiktok.com', 'TikTok'], ['youtube.com', 'YouTube'], ['x.com', 'X'], ['twitter.com', 'X']];
  function web(p) {
    if (!p || !p.detail) return '<span class="web no">–</span>'; // Google gave no details for this row
    if (!p.website) return '<span class="web no">ไม่มีเว็บ</span>';
    let h = '';
    try { h = new URL(/^https?:/i.test(p.website) ? p.website : `https://${p.website}`).hostname.replace(/^(www|m)\./, ''); }
    catch (e) { console.error('[market] bad website', p.website, e); return '<span class="web no">เว็บไซต์</span>'; }
    const s = SOCIAL.find(([d]) => h === d || h.endsWith(`.${d}`));
    return s ? `<span class="web no">${s[1]}</span>` : `<a class="web" href="${E(p.website)}" target="_blank" rel="noopener nofollow">${E(h)}</a>`;
  }
  const mapsLink = (R, id) => (R.places[id] && R.places[id].mapsUrl) || `https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(id)}`;
  const PUSH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';

  /**
   * o.R        Shop Radar report (v10)        o.kind   'shop' | 'clinic'
   * o.typeSel  html of the type picker        o.areaSel html of the area picker
   * o.named    optional {big, cls, note}: the "<type> <area>" box from another source (Clinic Radar's real Maps search,
   *            so it says the same as the clinic's headline); left out: this report's own search from the landmark
   * o.pushHref the "ดันร้าน" LINE link        o.mapId  id of the map box (the page draws the map)
   * o.volNear  the "near me" searches to add to the volume (volume.js), 0 when none
   */
  function html(o) {
    css();
    const R = o.R, k = R.keywords[0], s = R.shop, max = R.maxRank || 40;
    const noun = o.kind === 'clinic' ? 'คลินิก' : 'ร้าน';
    const kw = k.keyword;

    // ── search volume. A number from another place always names that place (and how far), never "แถวนี้" (Art 2026-11-30) ──
    const v = R.volume && R.volume.total ? R.volume : null;
    const where = !v ? '' : v.kind === 'area' ? 'แถวนี้' : v.kind === 'district' ? `ในเขต${E(v.area)}` : v.kind === 'nearest' ? `แถว${E(v.area)} (ห่าง ${E(v.km)} กม.)`
      : v.kind === 'province' ? `ในจังหวัด${E(v.area)}` : `ใน${E(v.area)}`;
    const near = v ? (o.volNear || 0) : 0;
    const rows = v ? (v.rows || []).filter((r) => r && r.k) : [];
    const [y, m] = v && v.asOf ? String(v.asOf).split('-').map(Number) : [];
    const TH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
    const note = v ? `<div class="mk-note" id="mk-note" hidden>${rows.map((r) => `<div><span>พิมพ์ "${E(r.k)}"</span><b>${fmt(r.v)}</b></div>`).join('')}${near ? `<div><span>ค้นแบบ "ใกล้ฉัน" แถวนี้</span><b>≈${fmt(near)}</b></div>` : ''}<div style="color:#6B7383;margin-top:4px">ครั้งต่อเดือน จาก Google Keyword Planner${y ? ` · ${TH[m - 1]} ${y + 543}` : ''} · ไม่รวมคนค้นชื่อ${noun}คุณ</div></div>` : '';
    const vol = v
      ? `<div class="mk-vol"><b>${near ? '≈' : ''}${fmt(v.total + near)}</b><span class="u">ครั้ง/เดือน</span><em>จำนวนการค้นหา${E(kw)}${where}<button class="mk-i" id="mk-i" type="button" aria-label="ตัวเลขนี้มาจากไหน" aria-expanded="false">i</button></em></div>${note}`
      : `<div class="mk-vol none">ยังไม่มีจำนวนการค้นหา${E(kw)}ของย่านนี้</div>`;

    // ── the two search words side by side ──
    const door = k.centreRank;
    const left = `<div>คนแถว${noun}ค้น "${E(kw)}"<br><b class="${tier(door)}">${door == null ? `ไม่ติด ${max} อันดับ` : `อันดับ ${door}`}</b> <small>ที่หน้า${noun} · ติด 3 อันดับแรก ${k.top3Count} ใน ${k.points.length} จุด</small></div>`;
    const from = R.area ? R.area.hub : `หน้า${noun}`;
    // Google sometimes lists fewer than 40 for a place name: then say it was not among those shown.
    const few = k.named && k.named.rank == null && k.named.seen < max;
    const nm = o.named || (k.named ? {
      big: k.named.rank != null ? `อันดับ ${k.named.rank}` : few ? `ไม่เจอ${noun}คุณ` : `ไม่ติด ${max} อันดับ`,
      cls: tier(k.named.rank),
      note: few ? `ใน ${k.named.seen} ${noun}ที่ Google แสดง · ค้นจาก ${from}` : `ค้นจาก ${from}`,
      term: k.named.term,
    } : null);
    const right = nm ? `<div>คนค้นตามชื่อย่าน "${E(nm.term)}"<br><b class="${nm.cls}">${E(nm.big)}</b> <small>${E(nm.note)}</small></div>` : '';

    // ── TOP 10 from the landmark, the shop marked where it sits ──
    const hubRank = R.area ? k.hubRank : k.centreRank;
    const meta = (p) => (p ? [p.rating != null ? `<span class="star">★ ${E(p.rating)}</span>` : '', p.reviews != null ? `${fmt(p.reviews)} รีวิว` : ''].filter(Boolean).join(' · ') : '');
    const you = (pos, ok) => `<li class="you${ok ? ' ok' : ''}"><span class="pos">${E(pos)}</span><div class="nm">${E(s.name)}<span class="tag">${noun}คุณ</span><div class="meta">${meta(s)}</div></div>${o.pushHref ? `<a class="mk-push" href="${E(o.pushHref)}" target="_blank" rel="noopener" aria-label="ดัน${noun}ให้สูงขึ้น">${PUSH}ดันร้าน</a>` : web(s)}</li>`;
    const row = (id, i) => { const p = R.places[id]; return `<li class="${i < 3 ? 't3' : ''}${i >= 5 ? ' x' : ''}"><span class="pos">${i + 1}</span><div class="nm"><a href="${E(mapsLink(R, id))}" target="_blank" rel="noopener">${p ? E(p.name) : 'ดูใน Google Maps'}</a><div class="meta">${meta(p)}</div></div>${web(p)}</li>`; };
    const top10 = k.top10 || [];
    const list = top10.map((id, i) => (id === s.id ? you(i + 1, i < 3) : row(id, i)));
    if (!top10.includes(s.id)) {
      const between = hubRank == null ? null : hubRank - 1 - top10.length;
      list.push(`<li class="gap">${between > 0 ? `อีก ${between} ${noun}` : '…'}</li>`);
      list.push(you(hubRank == null ? `${max}+` : hubRank, hubRank != null && hubRank <= 3));
    }
    const fold = top10.length > 5;

    const sp = R.spacingM || 500;
    const seg = R.spacings ? `<div class="mk-seg" role="group" aria-label="ระยะรอบ${noun}">${R.spacings.map((d) => `<button type="button" data-sp="${d}" aria-pressed="${d === sp}">${km(d)}</button>`).join('')}</div>` : '';
    const anyBad = k.points.some((p) => p.rank == null || p.rank > 10);
    return `<section class="mk" id="mk">
  <div class="mk-top"><div class="mk-sel"><span class="mk-p">${o.typeSel}<i>▾</i></span><span>ในย่าน</span><span class="mk-p">${o.areaSel}${o.areaSel.startsWith('<select') ? '<i>▾</i>' : ''}</span></div>${seg}</div>
  ${vol}
  <div class="mk-two"${right ? '' : ' style="grid-template-columns:1fr"'}>${left}${right}</div>
  <div class="mk-g">
    <div><div class="mk-h">คนรอบ${noun}เห็นคุณไหม<small>ค้น "${E(kw)}" จาก ${k.points.length} จุด ห่างกัน ${km(sp)}</small></div>
      <div class="mk-map map" id="${E(o.mapId)}"></div>
      <div class="mk-cap">ตรงกลาง = ${noun}คุณ · เขียว = ติด 3 อันดับแรก · ส้ม = 4–10${anyBad ? ' · แดง = เกิน 10' : ''}</div></div>
    <div><div class="mk-h">TOP 10 ${noun}ที่ลูกค้าเห็นก่อน<small>ค้นจาก ${E(from)}</small></div>
      <ol class="mk-list${fold ? ' folded' : ''}" id="mk-list">${list.join('')}</ol>${fold ? `<button class="mk-more" id="mk-more" type="button">ดูทั้งหมด ${top10.length} ${noun}</button>` : ''}</div>
  </div>
</section>`;
  }

  /** Wire the ⓘ and "see all" buttons after the html is on the page. */
  function wire() {
    const i = document.getElementById('mk-i'), n = document.getElementById('mk-note');
    if (i && n) i.onclick = () => { n.hidden = !n.hidden; i.setAttribute('aria-expanded', String(!n.hidden)); };
    const more = document.getElementById('mk-more'), list = document.getElementById('mk-list');
    if (more && list) more.onclick = () => { list.classList.remove('folded'); more.remove(); };
  }

  /**
   * The 9 points on Google's own map of the place (embed, no key): each point at its true spot, zoomed out until all 9
   * fit. The iframe gets data-ok when loaded (the cloud picture waits for it).
   */
  function mapStatic(el, c, pts, max) {
    if (!el || c.lat == null || pts.some((x) => x.lat == null)) return;
    let z = 16;
    const off = (p) => { const s = 256 * 2 ** z, x = (l) => (l + 180) / 360 * s, y = (a) => { const t = a * Math.PI / 180; return (1 - Math.log(Math.tan(t) + 1 / Math.cos(t)) / Math.PI) / 2 * s; }; return { dx: x(p.lng) - x(c.lng), dy: y(p.lat) - y(c.lat) }; };
    const span = () => Math.max(...pts.map((p) => Math.max(Math.abs(off(p).dx), Math.abs(off(p).dy)))) * 2 + 70;
    while (z > 11 && (span() > el.clientWidth || span() > el.clientHeight)) z--;
    el.innerHTML = `<iframe title="แผนที่ Google รอบร้าน" onload="this.dataset.ok=1" src="https://maps.google.com/maps?q=${c.lat},${c.lng}&z=${z}&t=m&hl=th&output=embed"></iframe>`
      + pts.map((p) => `<span class="d ${tier(p.rank)}${p.centre ? ' c' : ''}">${p.rank == null ? `${max}+` : p.rank}</span>`).join('');
    el.querySelectorAll('.d').forEach((n, i) => { const o = off(pts[i]); n.style.left = `calc(50% + ${o.dx}px)`; n.style.top = `calc(50% + ${o.dy}px)`; });
  }

  window.RadarMarket = { html, wire, mapStatic, tier };
}());
