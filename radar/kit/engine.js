/**
 * Free Shop Starter Kit · the one shared engine (radar/kit/starter/ uses it; any later tool page can too).
 *
 *   ShopKit.TYPES      six shop types: label, sample service names, glossary, 4 templates each (data, not code)
 *   ShopKit.blank()    the one shop-data schema every tool reads (fill once, six outputs)
 *   ShopKit.clean()    validate + clamp everything a user typed (text, numbers, links)
 *   ShopKit.translate  Thai → English from a fixed glossary (no AI call); '' when a word is not in it
 *   ShopKit.rent()     what rent the shop can afford: revenue − variable cost − other fixed costs − target profit
 *   ShopKit.draw[tool] paint one output on a canvas; the preview IS the export (PNG, or PDF wrapping the same pixels)
 *   ShopKit.qr()       QR from the exact link typed (vendored qrcode-generator 2.0.4, MIT, UTF-8 bytes)
 *   ShopKit.pdf()      a one-page PDF that holds the canvas as a JPEG (no PDF library)
 *
 * Nothing here talks to a server. Nothing is drawn with innerHTML: user text only ever reaches a canvas or textContent.
 */
(function () {
  'use strict';
  if (typeof qrcode !== 'function') console.error('[shopkit] qrcode-generator not loaded: QR tools will fail');
  else qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];

  const FONT = 'Anuphan, "Noto Sans Thai", Tahoma, sans-serif';

  // ---------- glossary: common service words, longest match first; per type words win over the shared ones ----------
  const SHARED = {
    'ชั่วโมง': 'hr', 'นาที': 'min', 'ครั้ง': 'session', 'คู่': 'Couple', 'แพ็กเกจ': 'Package', 'แพคเกจ': 'Package', 'โปร': 'Promo',
    'ชาย': 'Men', 'หญิง': 'Women', 'เด็ก': 'Kids', 'และ': '&', 'กับ': '&', 'ทั้งตัว': 'Full Body', 'ครึ่งตัว': 'Half Body',
    'หน้า': 'Face', 'ตัว': 'Body', 'มือ': 'Hand', 'เท้า': 'Foot', 'ขา': 'Legs', 'แขน': 'Arms', 'หลัง': 'Back',
    'สปา': 'Spa', 'นวด': 'Massage', 'ทรีทเมนท์': 'Treatment', 'ทรีตเมนต์': 'Treatment', 'ทรีทเม้นท์': 'Treatment',
    'มาส์ก': 'Mask', 'มาร์ค': 'Mask', 'ขัด': 'Scrub', 'พอก': 'Wrap', 'แว็กซ์': 'Waxing', 'แว๊กซ์': 'Waxing', 'รักแร้': 'Underarm',
    'แต่งหน้า': 'Makeup', 'ทำผม': 'Hairstyling', 'กันคิ้ว': 'Eyebrow Shaping', 'คิ้ว': 'Eyebrow', 'สักคิ้ว': 'Eyebrow Tattoo',
    'ผม': 'Hair', 'เล็บ': 'Nails', 'ขนตา': 'Lashes', 'สี': 'Color', 'เจล': 'Gel', 'น้ำมัน': 'Oil', 'อโรมา': 'Aroma', 'สมุนไพร': 'Herbal',
  };
  const GLOSS = {
    massage: {
      'นวดไทย': 'Thai Massage', 'นวดแผนไทย': 'Traditional Thai Massage', 'นวดเท้า': 'Foot Massage', 'นวดฝ่าเท้า': 'Foot Reflexology',
      'นวดน้ำมัน': 'Oil Massage', 'นวดอโรมา': 'Aroma Oil Massage', 'นวดคอบ่าไหล่': 'Neck & Shoulder Massage', 'นวดคอ บ่า ไหล่': 'Neck & Shoulder Massage',
      'นวดหลัง': 'Back Massage', 'นวดศีรษะ': 'Head Massage', 'นวดหัว': 'Head Massage', 'นวดประคบสมุนไพร': 'Massage with Herbal Compress',
      'ประคบสมุนไพร': 'Herbal Compress', 'ลูกประคบ': 'Herbal Compress', 'นวดออฟฟิศซินโดรม': 'Office Syndrome Massage', 'นวดกดจุด': 'Acupressure Massage',
      'นวดหินร้อน': 'Hot Stone Massage', 'นวดคนท้อง': 'Prenatal Massage', 'นวดตัว': 'Body Massage',
    },
    spa: {
      'ขัดผิว': 'Body Scrub', 'พอกผิว': 'Body Wrap', 'ขัดผิวทั้งตัว': 'Full Body Scrub', 'ทำหน้า': 'Facial', 'นวดหน้า': 'Facial Massage',
      'สปาเท้า': 'Foot Spa', 'สปามือ': 'Hand Spa', 'แช่เท้า': 'Foot Soak', 'อบสมุนไพร': 'Herbal Steam', 'อบไอน้ำ': 'Steam', 'อบซาวน่า': 'Sauna',
      'นวดอโรมา': 'Aroma Oil Massage', 'นวดน้ำมัน': 'Oil Massage', 'นวดหินร้อน': 'Hot Stone Massage', 'นวดไทย': 'Thai Massage',
      'แพ็กเกจสปา': 'Spa Package', 'สปาคู่': 'Couple Spa', 'แช่น้ำนม': 'Milk Bath', 'ทรีทเมนท์หน้า': 'Facial Treatment',
    },
    nail: {
      'ทาสีเจล': 'Gel Polish', 'ทาเล็บเจล': 'Gel Polish', 'ทาสีเล็บ': 'Nail Polish', 'ทาสีธรรมดา': 'Regular Polish', 'ต่อเล็บ': 'Nail Extension',
      'ต่อเล็บอะคริลิค': 'Acrylic Extension', 'ต่อเล็บเจล': 'Gel Extension', 'ต่อเล็บพีวีซี': 'PVC Tip Extension', 'ถอดเล็บ': 'Extension Removal',
      'ล้างสีเจล': 'Gel Removal', 'ล้างเจล': 'Gel Removal', 'เพ้นท์เล็บ': 'Nail Art', 'เพ้นท์': 'Nail Art', 'ติดอะไหล่': 'Nail Gems',
      'ตัดหนัง': 'Cuticle Care', 'ทำเล็บมือ': 'Manicure', 'ทำเล็บเท้า': 'Pedicure', 'เล็บมือ': 'Fingernails', 'เล็บเท้า': 'Toenails',
      'สปามือ': 'Hand Spa', 'สปาเท้า': 'Foot Spa', 'ตะไบ': 'Filing', 'ทรงเล็บ': 'Nail Shaping', 'ลูกแก้ว': 'Cat Eye', 'แคทอาย': 'Cat Eye', 'ไล่สี': 'Ombre', 'เฟรนช์': 'French Tips',
    },
    salon: {
      'ตัดผมหญิง': "Women's Haircut", 'ตัดผมชาย': "Men's Haircut", 'ตัดผม': 'Haircut', 'สระไดร์': 'Wash & Blow-dry', 'สระ ไดร์': 'Wash & Blow-dry',
      'สระผม': 'Hair Wash', 'ไดร์': 'Blow-dry', 'ไดร์ลอน': 'Curly Blow-dry', 'ทำสีผม': 'Hair Color', 'ทำสี': 'Hair Color', 'ย้อมผม': 'Hair Dye',
      'ไฮไลท์': 'Highlights', 'ฟอกสีผม': 'Hair Bleach', 'ฟอกผม': 'Hair Bleach', 'ดัดผม': 'Perm', 'ดัดดิจิตอล': 'Digital Perm', 'ยืดผม': 'Hair Straightening',
      'ยืดเคราติน': 'Keratin Straightening', 'ทรีทเมนท์ผม': 'Hair Treatment', 'บำรุงผม': 'Hair Treatment', 'เกล้าผม': 'Updo', 'ถักเปีย': 'Braiding',
      'แต่งหน้าทำผม': 'Makeup & Hair', 'สระนวด': 'Hair Wash & Head Massage', 'หน้าม้า': 'Bangs Trim',
    },
    barber: {
      'ตัดผมชาย': "Men's Haircut", 'ตัดผมเด็ก': "Kids' Haircut", 'ตัดผม': 'Haircut', 'รองทรง': 'Classic Taper', 'ทรงนักเรียน': 'Student Cut',
      'สกินเฮด': 'Skin Fade', 'เฟด': 'Fade', 'ไถข้าง': 'Side Shave', 'โกนหนวด': 'Shave', 'แต่งหนวด': 'Beard Trim', 'แต่งเครา': 'Beard Trim',
      'กันจอน': 'Sideburn Trim', 'โกนหัว': 'Head Shave', 'สระผม': 'Hair Wash', 'สระไดร์': 'Wash & Blow-dry', 'ทำสีผม': 'Hair Color',
      'ดัดผม': 'Perm', 'เซ็ตผม': 'Hair Styling', 'ตัดผม+สระ': 'Haircut & Wash', 'ตัด+สระ': 'Haircut & Wash',
    },
    lash: {
      'ต่อขนตา': 'Eyelash Extension', 'ต่อขนตาคลาสสิก': 'Classic Lash Extension', 'ต่อขนตาวอลลุ่ม': 'Volume Lash Extension',
      'ต่อขนตาแบบธรรมชาติ': 'Natural Lash Extension', 'ขนตาแบบธรรมชาติ': 'Natural Lashes', 'ลิฟติ้งขนตา': 'Lash Lift', 'ลิฟขนตา': 'Lash Lift',
      'ดัดขนตา': 'Lash Perm', 'เติมขนตา': 'Lash Refill', 'ถอดขนตา': 'Lash Removal', 'ต่อขนตาล่าง': 'Lower Lash Extension', 'ขนตาล่าง': 'Lower Lashes',
      'วอลลุ่ม': 'Volume', 'คลาสสิก': 'Classic', 'เส้น': 'lashes', 'ลิฟติ้งคิ้ว': 'Brow Lamination', 'เคลือบคิ้ว': 'Brow Lamination',
    },
  };

  // ---------- six shop types · same schema, 4 templates each (palette × one of 4 shared layouts) ----------
  const L = (id, name, style, bg, ink, accent, soft) => ({ id, name, style, bg, ink, accent, soft });
  const TYPES = {
    massage: { th: 'ร้านนวด', en: 'Massage', icon: '💆', services: [['นวดไทย', 60], ['นวดเท้า', 60], ['นวดน้ำมัน', 60], ['นวดคอบ่าไหล่', 30]],
      templates: [L('m1', 'ใบตอง', 'classic', '#F7F3EA', '#1F2A1F', '#2F6B4F', '#E3EDE4'), L('m2', 'ไม้สัก', 'bold', '#7A4E2D', '#FFFFFF', '#F3C77A', '#93633F'),
        L('m3', 'เรียบ', 'minimal', '#FFFFFF', '#1B1B1B', '#2F6B4F', '#EEF3EF'), L('m4', 'กลางคืน', 'dark', '#16201A', '#F4EFE6', '#D8B26A', '#24302A')] },
    spa: { th: 'ร้านสปา', en: 'Spa', icon: '🌿', services: [['นวดอโรมา', 90], ['ขัดผิว', 60], ['ทำหน้า', 60], ['สปาเท้า', 45]],
      templates: [L('s1', 'น้ำทะเล', 'classic', '#F2F7F6', '#14302D', '#1F7A70', '#DDEDEA'), L('s2', 'ลาเวนเดอร์', 'bold', '#5B4B8A', '#FFFFFF', '#F1D9A7', '#6E5E9E'),
        L('s3', 'เรียบ', 'minimal', '#FFFFFF', '#1B1B1B', '#1F7A70', '#EAF4F2'), L('s4', 'หินร้อน', 'dark', '#1D1B1A', '#F3EEE8', '#C9A46A', '#2B2826')] },
    nail: { th: 'ร้านทำเล็บ', en: 'Nail Salon', icon: '💅', services: [['ทาสีเจล', 60], ['ต่อเล็บเจล', 90], ['ล้างสีเจล', 30], ['ทำเล็บเท้า', 60], ['เพ้นท์เล็บ', 30]],
      templates: [L('n1', 'ชมพูนม', 'classic', '#FFF5F7', '#3A1C28', '#C2416B', '#FBE3EA'), L('n2', 'เบอร์รี่', 'bold', '#B0305C', '#FFFFFF', '#FFD6E2', '#C04A72'),
        L('n3', 'เรียบ', 'minimal', '#FFFFFF', '#1B1B1B', '#C2416B', '#FCEEF2'), L('n4', 'ดำทอง', 'dark', '#1A1416', '#F8EEF1', '#E2B04A', '#2A2124')] },
    salon: { th: 'ร้านเสริมสวย', en: 'Beauty Salon', icon: '✨', services: [['ตัดผมหญิง', 60], ['สระไดร์', 30], ['ทำสีผม', 120], ['ยืดผม', 180], ['ทรีทเมนท์ผม', 45]],
      templates: [L('b1', 'พีช', 'classic', '#FFF7F1', '#36211A', '#C0603A', '#F9E6DA'), L('b2', 'พลัม', 'bold', '#6D2E5B', '#FFFFFF', '#F6C9A8', '#7E406C'),
        L('b3', 'เรียบ', 'minimal', '#FFFFFF', '#1B1B1B', '#8A3F6F', '#F5EAF1'), L('b4', 'หรูหรา', 'dark', '#18161B', '#F5F0F6', '#D9B36C', '#27242B')] },
    barber: { th: 'ร้านตัดผมชาย', en: 'Barber', icon: '💈', services: [['ตัดผมชาย', 30], ['ตัดผมเด็ก', 30], ['สระผม', 15], ['โกนหนวด', 20], ['แต่งหนวด', 15]],
      templates: [L('r1', 'คลาสสิก', 'classic', '#F4F5F7', '#13171F', '#B3262E', '#E4E7EC'), L('r2', 'กรมท่า', 'bold', '#1E2A44', '#FFFFFF', '#E6B34A', '#2D3B58'),
        L('r3', 'เรียบ', 'minimal', '#FFFFFF', '#111111', '#1E2A44', '#EDEFF3'), L('r4', 'วินเทจ', 'dark', '#141414', '#F2EEE6', '#C8973F', '#242424')] },
    lash: { th: 'ร้านต่อขนตา', en: 'Lash Studio', icon: '👁️', services: [['ต่อขนตาคลาสสิก', 90], ['ต่อขนตาวอลลุ่ม', 120], ['เติมขนตา', 60], ['ลิฟติ้งขนตา', 60], ['ถอดขนตา', 20]],
      templates: [L('l1', 'กุหลาบ', 'classic', '#FFF6F5', '#3A1F22', '#B4505B', '#F8E2E1'), L('l2', 'ม่วงหม่น', 'bold', '#5A3F5E', '#FFFFFF', '#F5CFD6', '#6C5170'),
        L('l3', 'เรียบ', 'minimal', '#FFFFFF', '#1B1B1B', '#B4505B', '#FBEDEE'), L('l4', 'ดำ', 'dark', '#121112', '#F6EFF0', '#E0A7B0', '#232022')] },
  };

  const SCHEMA_VERSION = 1;
  /** The one shop record. Every tool reads it; every field is optional except what a tool says it needs. */
  function blank(type) {
    const t = TYPES[type] ? type : 'massage';
    return {
      v: SCHEMA_VERSION, type: t, template: TYPES[t].templates[0].id,
      name: '', nameEn: '', phone: '', hours: '', address: '',
      services: TYPES[t].services.map(([th, mins]) => ({ th, en: '', mins, price: '' })),
      promo: { title: '', detail: '', until: '' },
      reviewUrl: '', lineUrl: '', mapUrl: '',
      rent: { customersPerDay: '', avgPrice: '', daysPerMonth: 26, variablePct: 40, fixedOther: '', targetProfit: '' },
    };
  }

  // ---------- validation: every typed value passes here before it is stored or drawn ----------
  const text = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001F\u007F​-‏‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  const num = (v, min, max) => { if (v === '' || v == null) return ''; const n = Number(String(v).replace(/[,\s฿]/g, '')); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : ''; };
  /** A link must be http(s) with a host. Returns '' when it is not one. The link is kept exactly as typed (trimmed). */
  function url(v) {
    const s = String(v == null ? '' : v).trim().slice(0, 600);
    if (!s) return '';
    let u; try { u = new URL(s); } catch (e) { return ''; }
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname.includes('.') && !/\s/.test(s) ? s : '';
  }
  /** "@shopid" or "shopid" → the LINE add-friend link for that id; a full link stays as typed. */
  function lineLink(v) {
    const s = String(v == null ? '' : v).trim();
    const id = /^@?([a-z0-9._-]{3,40})$/i.exec(s);
    if (id && !/^https?:/i.test(s) && !s.includes('.')) return `https://line.me/R/ti/p/@${id[1]}`;
    if (id && s.startsWith('@')) return `https://line.me/R/ti/p/@${id[1]}`;
    return url(s);
  }
  const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch (e) { return ''; } };
  const looksGoogleReview = (u) => /(^|\.)(google\.[a-z.]+|g\.page|goo\.gl|maps\.app\.goo\.gl)$/.test(hostOf(u));
  const looksLine = (u) => /(^|\.)(line\.me|lin\.ee)$/.test(hostOf(u));

  function clean(d) {
    const b = blank(d && d.type);
    if (!d || typeof d !== 'object') return b;
    const t = TYPES[d.type] ? d.type : b.type;
    const tpl = TYPES[t].templates.some((x) => x.id === d.template) ? d.template : TYPES[t].templates[0].id;
    const services = Array.isArray(d.services) ? d.services.slice(0, 20).map((s) => ({
      th: text(s && s.th, 40), en: text(s && s.en, 50), mins: num(s && s.mins, 0, 600), price: num(s && s.price, 0, 1000000),
    })) : b.services;
    const p = d.promo || {}, r = d.rent || {};
    return {
      v: SCHEMA_VERSION, type: t, template: tpl,
      name: text(d.name, 60), nameEn: text(d.nameEn, 60), phone: text(d.phone, 20).replace(/[^0-9+\-() ]/g, ''),
      hours: text(d.hours, 60), address: text(d.address, 140), services,
      promo: { title: text(p.title, 60), detail: text(p.detail, 140), until: text(p.until, 40) },
      reviewUrl: url(d.reviewUrl), lineUrl: lineLink(d.lineUrl), mapUrl: url(d.mapUrl),
      rent: {
        customersPerDay: num(r.customersPerDay, 0, 1000), avgPrice: num(r.avgPrice, 0, 100000), daysPerMonth: num(r.daysPerMonth, 0, 31),
        variablePct: num(r.variablePct, 0, 100), fixedOther: num(r.fixedOther, 0, 10000000), targetProfit: num(r.targetProfit, 0, 10000000),
      },
    };
  }

  // ---------- Thai → English from the glossary only ----------
  const keysFor = {};
  function glossary(type) {
    if (!keysFor[type]) {
      const g = Object.assign({}, SHARED, GLOSS[type] || {});
      keysFor[type] = { g, keys: Object.keys(g).sort((a, b) => b.length - a.length) };
    }
    return keysFor[type];
  }
  /** Returns the English name, or '' when any Thai word is not in the glossary (then the owner types it). */
  function translate(th, type) {
    const s = text(th, 60);
    if (!s) return '';
    const { g, keys } = glossary(TYPES[type] ? type : 'massage');
    const out = [];
    let i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (/\s/.test(ch)) { i++; continue; }
      if (!/[฀-๿]/.test(ch)) { let j = i; while (j < s.length && !/[฀-๿\s]/.test(s[j])) j++; out.push(s.slice(i, j)); i = j; continue; }
      const k = keys.find((key) => s.startsWith(key, i));
      if (!k) return '';
      out.push(g[k]); i += k.length;
    }
    return out.join(' ').replace(/\s+([&+])\s*/g, ' $1 ').replace(/\s+/g, ' ').trim();
  }

  // ---------- rent: the formula, shown to the owner word for word ----------
  /** affordable rent = revenue − variable cost − other fixed costs − target profit/reserve (all per month, baht) */
  function rent(r) {
    const n = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? 0 : Number(v));
    const revenue = n(r.customersPerDay) * n(r.avgPrice) * n(r.daysPerMonth);
    const variable = revenue * n(r.variablePct) / 100;
    const fixedOther = n(r.fixedOther), targetProfit = n(r.targetProfit);
    const afford = revenue - variable - fixedOther - targetProfit;
    return { revenue, variable, fixedOther, targetProfit, afford, shareOfRevenue: revenue > 0 ? afford / revenue : 0 };
  }

  // ---------- canvas helpers ----------
  const seg = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('th', { granularity: 'word' }) : null;
  const pieces = (s) => (seg ? Array.from(seg.segment(s), (x) => x.segment) : Array.from(s));
  const setFont = (ctx, size, weight) => { ctx.font = `${weight || 400} ${size}px ${FONT}`; };
  /** Thai has no spaces between words: break on word segments, then on characters if one word is too wide. */
  function wrap(ctx, s, maxW) {
    const lines = []; let line = '';
    for (const p of pieces(s)) {
      if (ctx.measureText(line + p).width <= maxW) { line += p; continue; }
      if (line.trim()) lines.push(line.trim());
      line = p.trimStart();
      while (ctx.measureText(line).width > maxW && line.length > 1) {
        let k = line.length; while (k > 1 && ctx.measureText(line.slice(0, k)).width > maxW) k--;
        lines.push(line.slice(0, k)); line = line.slice(k);
      }
    }
    if (line.trim()) lines.push(line.trim());
    return lines;
  }
  /** Write text; returns the y below it. opts: size, weight, color, align, maxW, lh (line height ×), max (lines), fit (shrink to one line down to min) */
  function write(ctx, s, x, y, o) {
    o = o || {};
    let size = o.size || 40;
    const weight = o.weight || 400, maxW = o.maxW || 1000;
    setFont(ctx, size, weight);
    if (o.fit) { while (size > (o.min || 20) && ctx.measureText(s).width > maxW) { size -= 2; setFont(ctx, size, weight); } }
    let lines = wrap(ctx, s, maxW);
    if (o.max && lines.length > o.max) { lines = lines.slice(0, o.max); lines[o.max - 1] = lines[o.max - 1].replace(/.{0,2}$/, '…'); }
    ctx.fillStyle = o.color || '#111'; ctx.textAlign = o.align || 'left'; ctx.textBaseline = 'alphabetic';
    const lh = size * (o.lh || 1.35);
    lines.forEach((ln, i) => ctx.fillText(ln, x, y + size + i * lh));
    return y + size + (lines.length - 1) * lh + size * 0.35;
  }
  function round(ctx, x, y, w, h, r, fill) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
  }
  const baht = (n) => `฿${Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
  const money = (n) => `${n < 0 ? '−' : ''}${Math.round(Math.abs(n)).toLocaleString('en-US')}`;

  /** QR of the exact link. Always black on white with a 4-module quiet zone, whatever the template colours. */
  function qr(link, ecl) {
    const q = qrcode(0, ecl || 'M');
    q.addData(link, 'Byte'); q.make();
    return q;
  }
  function drawQR(ctx, link, cx, top, size) {
    const q = qr(link);
    const n = q.getModuleCount(), cell = Math.max(2, Math.floor(size / (n + 8))), full = cell * (n + 8);
    const x0 = Math.round(cx - full / 2), y0 = Math.round(top);
    ctx.fillStyle = '#FFFFFF'; ctx.fillRect(x0, y0, full, full);
    ctx.fillStyle = '#000000';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) ctx.fillRect(x0 + (c + 4) * cell, y0 + (r + 4) * cell, cell, cell);
    return { x: x0, y: y0, size: full, modules: n };
  }

  const tplOf = (d) => { const t = TYPES[d.type] || TYPES.massage; return t.templates.find((x) => x.id === d.template) || t.templates[0]; };
  /** the small, quiet credit line (no watermark over the work) */
  function footer(ctx, W, H, tpl) {
    setFont(ctx, 22, 500); ctx.globalAlpha = 0.55;
    write(ctx, 'ทำฟรีที่ bookease', W / 2, H - 58, { size: 22, weight: 500, color: tpl.ink, align: 'center', maxW: W });
    ctx.globalAlpha = 1;
  }
  function background(ctx, W, H, tpl) {
    ctx.fillStyle = tpl.bg; ctx.fillRect(0, 0, W, H);
    if (tpl.style === 'classic') { ctx.fillStyle = tpl.accent; ctx.fillRect(0, 0, W, 26); ctx.fillRect(0, H - 26, W, 26); }
    if (tpl.style === 'minimal') { ctx.strokeStyle = tpl.accent; ctx.lineWidth = 4; ctx.strokeRect(40, 40, W - 80, H - 80); }
    if (tpl.style === 'dark') { ctx.strokeStyle = tpl.accent; ctx.lineWidth = 2; ctx.strokeRect(48, 48, W - 96, H - 96); ctx.strokeRect(58, 58, W - 116, H - 116); }
  }
  const shopName = (d) => d.name || 'ชื่อร้านของคุณ';
  const typeLine = (d) => `${TYPES[d.type].th} · ${TYPES[d.type].en}`;

  // ---------- the six outputs (A5 portrait 1240×1754 unless noted) ----------
  const A5 = { w: 1240, h: 1754, pdfW: 419.53, pdfH: 595.28 };
  const draw = {};

  draw.menu = function (ctx, d) {
    const W = A5.w, H = A5.h, tpl = tplOf(d), pad = 110;
    background(ctx, W, H, tpl);
    let y = 90;
    y = write(ctx, 'MENU · เมนูบริการ', W / 2, y, { size: 30, weight: 700, color: tpl.accent, align: 'center', maxW: W - 2 * pad });
    y = write(ctx, shopName(d), W / 2, y + 4, { size: 76, weight: 800, color: tpl.ink, align: 'center', maxW: W - 2 * pad, max: 2, lh: 1.2 });
    if (d.nameEn) y = write(ctx, d.nameEn, W / 2, y - 4, { size: 36, weight: 600, color: tpl.ink, align: 'center', maxW: W - 2 * pad, fit: true });
    ctx.fillStyle = tpl.accent; ctx.fillRect(W / 2 - 60, y + 14, 120, 5); y += 56;
    const rows = d.services.filter((s) => s.th || s.en);
    const avail = H - y - 260, rowH = Math.min(140, Math.max(70, avail / Math.max(1, rows.length)));
    y += Math.max(0, (avail - rowH * rows.length) / 3); // few services: sit the list a little lower instead of a gap at the bottom
    const big = Math.min(40, rowH * 0.36), small = Math.min(28, rowH * 0.25);
    rows.forEach((s, i) => {
      const top = y + i * rowH;
      if (tpl.style !== 'bold' && i % 2 === 0) round(ctx, pad - 30, top, W - 2 * pad + 60, rowH - 8, 18, tpl.soft);
      if (tpl.style === 'bold' && i % 2 === 0) round(ctx, pad - 30, top, W - 2 * pad + 60, rowH - 8, 18, tpl.soft);
      const priceTxt = s.price === '' ? '–' : baht(s.price);
      setFont(ctx, big, 800); const pw = ctx.measureText(priceTxt).width;
      write(ctx, priceTxt, W - pad, top + rowH * 0.12, { size: big, weight: 800, color: tpl.accent, align: 'right', maxW: 360 });
      const nameW = W - 2 * pad - pw - 40;
      write(ctx, s.th + (s.mins ? `  ${s.mins} นาที` : ''), pad, top + rowH * 0.06, { size: big, weight: 700, color: tpl.ink, maxW: nameW, fit: true, min: 22 });
      if (s.en) write(ctx, s.en + (s.mins ? ` · ${s.mins} min` : ''), pad, top + rowH * 0.06 + big * 1.25, { size: small, weight: 500, color: tpl.ink, maxW: nameW, fit: true, min: 16 });
    });
    const info = [d.phone && `โทร ${d.phone}`, d.hours && `เปิด ${d.hours}`].filter(Boolean).join('   ·   ');
    if (info) write(ctx, info, W / 2, H - 210, { size: 32, weight: 700, color: tpl.ink, align: 'center', maxW: W - 2 * pad, fit: true });
    if (d.address) write(ctx, d.address, W / 2, H - 160, { size: 24, weight: 500, color: tpl.ink, align: 'center', maxW: W - 2 * pad, max: 1 });
    footer(ctx, W, H, tpl);
  };

  draw.promo = function (ctx, d) {
    const W = A5.w, H = A5.h, tpl = tplOf(d), pad = 110, p = d.promo;
    background(ctx, W, H, tpl);
    let y = 110;
    y = write(ctx, shopName(d), W / 2, y, { size: 44, weight: 700, color: tpl.ink, align: 'center', maxW: W - 2 * pad, fit: true });
    y = write(ctx, typeLine(d), W / 2, y - 6, { size: 26, weight: 500, color: tpl.ink, align: 'center', maxW: W - 2 * pad });
    round(ctx, W / 2 - 150, y + 30, 300, 64, 32, tpl.accent);
    write(ctx, 'โปรโมชั่น', W / 2, y + 36, { size: 34, weight: 800, color: tpl.style === 'bold' ? tpl.bg : '#FFFFFF', align: 'center', maxW: 280 });
    y += 130;
    y = write(ctx, p.title || 'พิมพ์โปรของร้าน เช่น ลด 20% ทุกบริการ', W / 2, y, { size: 104, weight: 800, color: tpl.style === 'bold' ? tpl.accent : tpl.ink, align: 'center', maxW: W - 2 * pad, max: 4, lh: 1.15 });
    if (p.detail) y = write(ctx, p.detail, W / 2, y + 20, { size: 42, weight: 500, color: tpl.ink, align: 'center', maxW: W - 2 * pad - 40, max: 4 });
    if (p.until) y = write(ctx, `ถึง ${p.until}`, W / 2, y + 24, { size: 40, weight: 700, color: tpl.accent, align: 'center', maxW: W - 2 * pad });
    let bottom = H - 150;
    if (d.lineUrl) {
      const s = 300, q = drawQR(ctx, d.lineUrl, W / 2, bottom - s - 70, s);
      write(ctx, 'สแกนแอดไลน์ จองคิว', W / 2, q.y + q.size + 6, { size: 30, weight: 700, color: tpl.ink, align: 'center', maxW: W - 2 * pad });
      bottom = q.y - 20;
    }
    if (d.phone) write(ctx, `โทร ${d.phone}`, W / 2, bottom - 70, { size: 44, weight: 800, color: tpl.ink, align: 'center', maxW: W - 2 * pad });
    footer(ctx, W, H, tpl);
  };

  function qrPoster(ctx, d, link, head, headEn, how) {
    const W = A5.w, H = A5.h, tpl = tplOf(d), pad = 110;
    background(ctx, W, H, tpl);
    let y = 110;
    y = write(ctx, shopName(d), W / 2, y, { size: 56, weight: 800, color: tpl.ink, align: 'center', maxW: W - 2 * pad, max: 2, lh: 1.2 });
    y = write(ctx, head, W / 2, y + 20, { size: 78, weight: 800, color: tpl.style === 'bold' ? tpl.accent : tpl.accent, align: 'center', maxW: W - 2 * pad, max: 2, lh: 1.15 });
    y = write(ctx, headEn, W / 2, y, { size: 38, weight: 600, color: tpl.ink, align: 'center', maxW: W - 2 * pad });
    const size = 760;
    round(ctx, W / 2 - size / 2 - 26, y + 34, size + 52, size + 52, 36, '#FFFFFF');
    if (link) drawQR(ctx, link, W / 2, y + 60, size);
    else write(ctx, 'ใส่ลิงก์ก่อน แล้ว QR จะขึ้นตรงนี้', W / 2, y + 60 + size / 2 - 40, { size: 40, weight: 600, color: '#888888', align: 'center', maxW: size - 40 });
    y += size + 120;
    y = write(ctx, how, W / 2, y, { size: 36, weight: 600, color: tpl.ink, align: 'center', maxW: W - 2 * pad });
    if (link) write(ctx, link.replace(/^https?:\/\//, ''), W / 2, y + 4, { size: 22, weight: 400, color: tpl.ink, align: 'center', maxW: W - 2 * pad, max: 1 });
    footer(ctx, W, H, tpl);
  }
  draw.review = (ctx, d) => qrPoster(ctx, d, d.reviewUrl, 'ช่วยรีวิวร้านเราหน่อยนะ', 'Please review us on Google', 'เปิดกล้องมือถือ สแกน แล้วกดให้ดาว');
  draw.line = (ctx, d) => qrPoster(ctx, d, d.lineUrl, 'แอดไลน์ร้าน จองคิวง่าย', 'Add us on LINE to book', 'เปิดกล้องมือถือหรือแอป LINE แล้วสแกน');

  /** the storefront as a phone screen (1080×1920): same parts as radar/site — name, call · LINE · map, services, hours */
  draw.site = function (ctx, d) {
    const W = 1080, H = 1920, tpl = tplOf(d), pad = 70;
    ctx.fillStyle = '#FBF8F5'; ctx.fillRect(0, 0, W, H);
    const heroH = 620;
    const g = ctx.createLinearGradient(0, 0, W, heroH); g.addColorStop(0, tpl.accent); g.addColorStop(1, tpl.style === 'dark' ? tpl.bg : tpl.ink);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, heroH);
    write(ctx, `${TYPES[d.type].icon}`, pad, 120, { size: 90, color: '#FFFFFF', maxW: 200 });
    let y = write(ctx, shopName(d), pad, 280, { size: 80, weight: 800, color: '#FFFFFF', maxW: W - 2 * pad, max: 2, lh: 1.15 });
    write(ctx, d.nameEn ? `${d.nameEn} · ${TYPES[d.type].en}` : typeLine(d), pad, y, { size: 34, weight: 500, color: '#FFFFFF', maxW: W - 2 * pad, max: 1 });
    y = heroH + 50;
    const acts = [['โทร', d.phone], ['LINE', d.lineUrl], ['แผนที่', d.mapUrl]].filter((a) => a[1]);
    const bw = acts.length ? (W - 2 * pad - (acts.length - 1) * 20) / acts.length : 0;
    acts.forEach((a, i) => {
      round(ctx, pad + i * (bw + 20), y, bw, 100, 50, i === 0 ? tpl.accent : '#EEF2FD');
      write(ctx, a[0], pad + i * (bw + 20) + bw / 2, y + 20, { size: 38, weight: 700, color: i === 0 ? '#FFFFFF' : '#2D55EB', align: 'center', maxW: bw - 20 });
    });
    if (acts.length) y += 150;
    y = write(ctx, 'บริการและราคา', pad, y, { size: 46, weight: 800, color: '#14110F', maxW: W - 2 * pad });
    const rows = d.services.filter((s) => s.th).slice(0, 7);
    rows.forEach((s) => {
      round(ctx, pad, y + 10, W - 2 * pad, 104, 22, '#FFFFFF');
      write(ctx, s.th + (s.mins ? ` · ${s.mins} นาที` : ''), pad + 30, y + 18, { size: 34, weight: 700, color: '#14110F', maxW: W - 2 * pad - 260, fit: true, min: 20 });
      if (s.en) write(ctx, s.en, pad + 30, y + 62, { size: 24, weight: 500, color: '#7A726C', maxW: W - 2 * pad - 260, max: 1 });
      write(ctx, s.price === '' ? '–' : baht(s.price), W - pad - 30, y + 28, { size: 38, weight: 800, color: tpl.accent, align: 'right', maxW: 240 });
      y += 120;
    });
    y += 30;
    if (d.hours) y = write(ctx, `เวลาเปิด  ${d.hours}`, pad, y, { size: 34, weight: 600, color: '#14110F', maxW: W - 2 * pad });
    if (d.address) y = write(ctx, d.address, pad, y, { size: 30, weight: 400, color: '#4A4440', maxW: W - 2 * pad, max: 2 });
    write(ctx, 'ตัวอย่างหน้าร้าน · ทำฟรีที่ bookease', W / 2, H - 80, { size: 24, weight: 500, color: '#7A726C', align: 'center', maxW: W });
  };

  draw.rent = function (ctx, d) {
    const W = A5.w, H = A5.h, tpl = tplOf(d), pad = 110, r = d.rent, R = rent(r);
    background(ctx, W, H, tpl);
    let y = 100;
    y = write(ctx, 'ค่าเช่าที่ร้านจ่ายไหว (ประมาณ)', W / 2, y, { size: 54, weight: 800, color: tpl.ink, align: 'center', maxW: W - 2 * pad });
    y = write(ctx, `${shopName(d)} · ${TYPES[d.type].th}`, W / 2, y, { size: 32, weight: 500, color: tpl.ink, align: 'center', maxW: W - 2 * pad, max: 1 });
    round(ctx, pad, y + 30, W - 2 * pad, 250, 30, tpl.soft);
    write(ctx, R.afford >= 0 ? 'จ่ายค่าเช่าได้ไม่เกินเดือนละ' : 'ยังไม่พอจ่ายค่าเช่า ขาดเดือนละ', W / 2, y + 56, { size: 36, weight: 600, color: tpl.style === 'bold' ? tpl.ink : tpl.ink, align: 'center', maxW: W - 2 * pad - 40 });
    write(ctx, `${money(Math.abs(R.afford))} บาท`, W / 2, y + 120, { size: 100, weight: 800, color: R.afford >= 0 ? tpl.accent : '#C0392B', align: 'center', maxW: W - 2 * pad - 40, fit: true });
    y += 330;
    const line = (label, val, bold) => {
      write(ctx, label, pad, y, { size: 32, weight: bold ? 800 : 500, color: tpl.ink, maxW: W - 2 * pad - 320 });
      write(ctx, val, W - pad, y, { size: 34, weight: 800, color: tpl.ink, align: 'right', maxW: 320 });
      y += 66;
    };
    line(`รายได้ = ลูกค้า ${r.customersPerDay || 0} คน/วัน × ${baht(r.avgPrice || 0)} × ${r.daysPerMonth || 0} วัน`, money(R.revenue));
    line(`− ต้นทุนผันแปร ${r.variablePct || 0}% (ค่ามือ ของใช้)`, money(R.variable));
    line('− ค่าใช้จ่ายคงที่อื่น (เงินเดือน น้ำไฟ ฯลฯ)', money(R.fixedOther));
    line('− กำไรเป้าหมาย / เงินสำรอง', money(R.targetProfit));
    ctx.fillStyle = tpl.ink; ctx.fillRect(pad, y + 6, W - 2 * pad, 3); y += 26;
    line('= ค่าเช่าที่จ่ายได้', money(R.afford), true);
    y += 20;
    y = write(ctx, 'สมมติฐาน: ตัวเลขทั้งหมดมาจากที่คุณกรอก คิดเป็นรายเดือน ไม่รวมภาษี ค่าตกแต่ง และเงินลงทุนเริ่มต้น', pad, y, { size: 26, weight: 500, color: tpl.ink, maxW: W - 2 * pad });
    write(ctx, 'ผลนี้เป็นการประมาณเพื่อช่วยคิด ไม่ใช่การรับประกันว่าทำเลจะคุ้มค่า ลองเปลี่ยนตัวเลขแบบระมัดระวังดูด้วย', pad, y + 8, { size: 26, weight: 500, color: tpl.ink, maxW: W - 2 * pad });
    footer(ctx, W, H, tpl);
  };

  const SIZE = { menu: A5, promo: A5, review: A5, line: A5, rent: A5, site: { w: 1080, h: 1920, pdfW: 300, pdfH: 533.33 } };
  function render(canvas, tool, d) {
    const s = SIZE[tool];
    if (!s || !draw[tool]) throw new Error('unknown tool ' + tool);
    canvas.width = s.w; canvas.height = s.h;
    draw[tool](canvas.getContext('2d'), d);
    return canvas;
  }

  // ---------- export ----------
  const toBlob = (canvas, type, q) => new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('canvas.toBlob gave nothing'))), type, q));
  /** One-page PDF: the canvas pixels as a JPEG image filling the page (wPt × hPt points). */
  function pdf(canvas, wPt, hPt) {
    const b64 = canvas.toDataURL('image/jpeg', 0.95).split(',')[1];
    const bin = atob(b64), jpeg = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) jpeg[i] = bin.charCodeAt(i);
    const enc = new TextEncoder(), parts = [], off = [];
    let len = 0;
    const put = (x) => { const u = typeof x === 'string' ? enc.encode(x) : x; parts.push(u); len += u.length; };
    const obj = (n, ...body) => { off[n] = len; put(`${n} 0 obj\n`); body.forEach(put); put('\nendobj\n'); };
    const w = wPt.toFixed(2), h = hPt.toFixed(2), content = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`;
    put('%PDF-1.4\n%âãÏÓ\n');
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
    obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>`);
    obj(4, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    obj(5, `<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`, jpeg, '\nendstream');
    const xref = len;
    put(`xref\n0 6\n0000000000 65535 f \n${[1, 2, 3, 4, 5].map((n) => `${String(off[n]).padStart(10, '0')} 00000 n \n`).join('')}`);
    put(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(parts, { type: 'application/pdf' });
  }
  async function exportFile(canvas, tool, format) {
    const s = SIZE[tool];
    return format === 'pdf' ? pdf(canvas, s.pdfW, s.pdfH) : toBlob(canvas, 'image/png');
  }
  function save(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; a.rel = 'noopener';
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  }

  /** Wait (max 4 s) for the web font, so the first export is not drawn in a fallback font. */
  function fontsReady() {
    if (!document.fonts || !document.fonts.load) return Promise.resolve(false);
    const load = Promise.all(['400', '500', '600', '700', '800'].map((w) => document.fonts.load(`${w} 40px Anuphan`, 'กขค abc ฿123'))).then(() => true);
    const late = new Promise((res) => setTimeout(() => res(false), 4000));
    return Promise.race([load, late]).catch((e) => { console.error('[shopkit] font', e); return false; });
  }

  // ---------- storage: this browser only ----------
  const KEY = 'bookease-starter-kit:v1';
  function load() {
    let raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { console.error('[shopkit] read storage', e); return null; }
    if (!raw) return null;
    try { return clean(JSON.parse(raw)); } catch (e) { console.error('[shopkit] bad saved data, ignored', e); return null; }
  }
  function store(d) { try { localStorage.setItem(KEY, JSON.stringify(d)); return true; } catch (e) { console.error('[shopkit] write storage', e); return false; } }
  function forget() { try { localStorage.removeItem(KEY); return true; } catch (e) { console.error('[shopkit] clear storage', e); return false; } }

  /** Text for the consented "send to the BookEase team" LINE message (the owner still presses send inside LINE). */
  function summary(d) {
    const sv = d.services.filter((s) => s.th).slice(0, 8).map((s) => `${s.th}${s.mins ? ` ${s.mins} นาที` : ''} ${s.price === '' ? '' : baht(s.price)}`.trim());
    return [`อยากได้หน้าร้านออนไลน์ฟรี (จากชุดเปิดร้านฟรี)`, `ร้าน: ${d.name || '-'} (${TYPES[d.type].th})`, d.phone && `โทร: ${d.phone}`, d.hours && `เปิด: ${d.hours}`,
      d.address && `ที่อยู่: ${d.address}`, sv.length && `บริการ: ${sv.join(', ')}`, d.mapUrl && `แผนที่: ${d.mapUrl}`, d.lineUrl && `LINE: ${d.lineUrl}`]
      .filter(Boolean).join('\n').slice(0, 1200);
  }
  /** A Google place id inside a Maps link → the existing BookEase site preview (radar/site/?p=…) can be used. */
  function placeIdOf(link) {
    const m = /(?:place_?id[=:])(ChIJ[A-Za-z0-9_-]{10,200})|\b(ChIJ[A-Za-z0-9_-]{10,200})/.exec(String(link || ''));
    return m ? m[1] || m[2] : '';
  }

  window.ShopKit = { TYPES, GLOSS, SHARED, SCHEMA_VERSION, SIZE, blank, clean, url, lineLink, looksGoogleReview, looksLine, translate, rent,
    draw, render, qr, drawQR, pdf, exportFile, save, fontsReady, load, store, forget, summary, placeIdOf, money, baht };
})();
