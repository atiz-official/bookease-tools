/**
 * bookease · Google Maps visibility report · Cloudflare Worker
 * ───────────────────────────────────────────────────────────
 * Powers make.bookease.co/report. Holds the Google Places key server-side.
 *
 * Secret (CF env, never in the page):
 *   GOOGLE_PLACES_KEY   Places API (New) key
 *
 * Public tool, no login (Art 2026-11-14: "free and quick easy to access").
 * Routes (all JSON):
 *   POST /find    {q}                 Maps link or shop name → up to 5 candidates
 *   POST /report  {placeId, cat?, area?, spacing?}
 *                                     live 9-point rank check → report (cached 7 days).
 *                                     cat = shop type id (left out: read from the shop's Google listing)
 *                                     area = neighbourhood id to search from (left out: the nearest one)
 *                                     spacing = metres between the 9 points: 500 (default), 1000 or 2000
 *   GET  /view?p=<placeId>&c=<cat>&a=<area>&s=<spacing>
 *                                     serves a cached report only, never calls Google
 *
 * Google cost per report (pricing page checked 2026-11-14):
 *   20 × Text Search IDs-only      → not billed (9 points + the area landmark, 1 keyword, 2 pages)
 *    1 × Text Search Enterprise    → 1,000 free / month, then $35 per 1,000
 *    1 × Text Search Pro (names)   → 5,000 free / month, then $32 per 1,000
 *    1 × Place Details Enterprise  → 1,000 free / month, then $20 per 1,000
 *   /find = 1 × Text Search Pro    → 5,000 free / month
 *   ≈ 500 reports / month free, then ≈ $0.09 per report.
 *   + 1 × Place Details (reviews), only for a shop Google files under catch-all types alone (e.g. "บริการ")
 *     whose name says nothing either: the search word is then read from its reviews (keywords.js).
 *
 * Cost guards, in place of a login:
 *   - DAILY_CAP: new reports / searches per day, then the tool answers "full for today".
 *     New reports are counted in the REPORTS KV namespace (near-exact). Searches are counted in the edge
 *     cache unless a namespace is bound as RATE_LIMIT (approximate: it misses most of the time).
 *   - a finished report is saved 7 days in KV (binding REPORTS), so re-opening a shop costs nothing.
 *   - origin check (stops other websites, not scripts).
 *   The hard guard is a per-day quota on the key in Google Cloud. Set one.
 */

import { AREAS, AREAS_AS_OF, DISTRICTS, VOLUMES } from './areas-data.js';
import { wordFromListing, wordFromReviews } from './keywords.js';
import { MORE, MORE_AS_OF } from './volumes-more.js';

const PLACES = 'https://places.googleapis.com/v1';
const ALLOWED_ORIGINS = ['https://radar.bookease.co', 'https://make.bookease.co', 'https://atiz-official.github.io', 'https://bookease.co'];
// Shop types. `label` is both the word shown in the report and the phrase searched on Maps, Thai only.
// Checked against the real Google Maps app on 2026-11-14:
//   "ร้านนวด"  → API rank matched Maps (1 vs 2, 33 vs 34).
//   "massage"  → API said "not in top 40" where Maps showed the shop at #6. Not trustworthy → English is off
//   until the cause is found. Do not add English keywords without re-checking against Maps.
// The other labels have NOT been compared with the Maps app yet.
// A type is picked in this order: exact Google primary type → a word in the shop name → the first specific type in
// Google's list → broad Google types.
// Google files many nail and hair shops under the broad "beauty_salon", so the name is asked before that.
export const CATEGORIES = [
  { id: 'massage', label: 'ร้านนวด', primary: ['massage', 'massage_spa', 'thai_massage'], broad: ['spa', 'sauna', 'wellness_center'], name: /นวด|สปา|massage|\bspa\b/i },
  { id: 'salon', label: 'ร้านเสริมสวย', primary: ['hair_salon', 'hair_care'], broad: ['beauty_salon', 'beautician', 'makeup_artist'], name: /เสริมสวย|ซาลอน|ทำผม|ร้านผม|salon|hair/i },
  { id: 'barber', label: 'ร้านตัดผม', primary: ['barber_shop'], broad: [], name: /บาร์เบอร์|ตัดผม|barber/i },
  { id: 'nail', label: 'ร้านทำเล็บ', primary: ['nail_salon'], broad: [], name: /เล็บ|nail/i },
  { id: 'clinic', label: 'คลินิกความงาม', primary: ['skin_care_clinic'], broad: [], name: /คลินิก.*(ความงาม|ผิว)|ความงาม.*คลินิก|beauty clinic|aesthetic|skin clinic/i },
  { id: 'tattoo', label: 'ร้านสัก', primary: ['body_art_service', 'tattoo_shop'], broad: [], name: /ร้านสัก|สักลาย|tattoo/i },
];
// Clinic words a report can be asked for by id: the clinic page's type picker (one report for shops and clinics,
// Art 2026-12-02). Same words as clinicWord(). Not in the shop type picker; their volume comes from volumes-more.js.
const CLINIC_CATS = [
  { id: 'dental', label: 'คลินิกทันตกรรม' }, { id: 'physio', label: 'คลินิกกายภาพบำบัด' }, { id: 'surgery', label: 'คลินิกศัลยกรรม' },
  { id: 'vet', label: 'คลินิกสัตว์' }, { id: 'anyclinic', label: 'คลินิก' },
];
const askable = (id) => CATEGORIES.find((c) => c.id === id) || CLINIC_CATS.find((c) => c.id === id) || null;

/**
 * A saved report searched with a word we no longer use: check it again instead of showing it.
 * Reports of a shop outside our own types saved before the automatic search word (KW_VERSION) are all re-checked:
 * some searched Google's catch-all "บริการ" (Art 2026-11-18).
 */
const KW_VERSION = 4; // 4 = ศูนย์ดูแลผู้สูงอายุ (nursing homes), 3 = clinic subtypes, 2026-11-19
const outdated = (r) => !!(r && r.category && r.category.id === 'other' && r.category.kw !== KW_VERSION);

/** Which type is this shop? Returns a CATEGORIES entry, or null when nothing fits. */
export function detectCategory(shopRaw) {
  const primary = shopRaw.primaryType || '';
  const types = shopRaw.types || [];
  const name = (shopRaw.displayName && shopRaw.displayName.text) || '';
  // A specific type anywhere in Google's list (in Google's own order) beats a broad main type: Wanaka Sanctuary is
  // filed as "wellness_center" (broad → massage) but lists "skin_care_clinic" next; it is a beauty clinic (Art 2026-11-20).
  const firstSpecific = types.map((t) => CATEGORIES.find((c) => c.primary.includes(t))).find(Boolean);
  return CATEGORIES.find((c) => c.primary.includes(primary))
    || CATEGORIES.find((c) => c.name.test(name))
    || firstSpecific
    || CATEGORIES.find((c) => c.broad.includes(primary))
    || CATEGORIES.find((c) => types.some((t) => c.broad.includes(t)))
    || null;
}
const SPACING_M = 500;       // default distance between check points: the shop's door + 8 points around it
const SPACINGS = [500, 1000, 2000]; // distances the page may ask for
const AREA_RADIUS_M = 3000;  // a shop belongs to the nearest area whose landmark is within this distance
const BIAS_RADIUS_M = 300;   // "someone standing here searches"
const PAGES = 2;             // 20 per page → rank up to 40
const CACHE_SECONDS = 7 * 24 * 3600; // how long a shared link keeps working (/view)
const FRESH_SECONDS = 3 * 3600;      // a new check re-uses a report younger than this; rank moves with time of day
const DAILY_CAP = { report: 300, find: 1500, clinic: 60 }; // clinic: cloud browser time (free plan 10 min/day)

// ── helpers ─────────────────────────────────────────────────────────

function cors(origin) {
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Shot-Key',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

function json(data, status, origin, extra) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...cors(origin), 'Content-Type': 'application/json; charset=utf-8', ...(extra || {}) },
  });
}

function metres(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function grid(lat, lng, spacing = SPACING_M) {
  const dLat = spacing / 111320;
  const dLng = spacing / (111320 * Math.cos(lat * Math.PI / 180));
  const pts = [];
  for (const row of [1, 0, -1]) for (const col of [-1, 0, 1]) {
    pts.push({ lat: +(lat + row * dLat).toFixed(6), lng: +(lng + col * dLng).toFixed(6), centre: row === 0 && col === 0 });
  }
  return pts;
}

async function google(env, path, mask, body) {
  const res = await fetch(`${PLACES}/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': env.GOOGLE_PLACES_KEY, 'X-Goog-FieldMask': mask },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300);
    console.error('[maps-report] google', path, res.status, detail);
    const err = new Error(`google_${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

function searchBody(query, lat, lng, radius, token) {
  const b = {
    textQuery: query, pageSize: 20, languageCode: 'th', regionCode: 'TH',
    locationBias: { circle: { center: { latitude: lat, longitude: lng }, radius } },
  };
  if (token) b.pageToken = token;
  return b;
}

async function rankedIds(env, kw, pt) {
  const ids = [];
  let token;
  for (let i = 0; i < PAGES; i++) {
    const r = await google(env, 'places:searchText', 'places.id,nextPageToken', searchBody(kw, pt.lat, pt.lng, BIAS_RADIUS_M, token));
    for (const p of r.places || []) ids.push(p.id);
    token = r.nextPageToken;
    if (!token) break;
  }
  return ids;
}

function slim(p) {
  return {
    id: p.id,
    name: (p.displayName && p.displayName.text) || '',
    address: p.formattedAddress || '',
    lat: p.location ? p.location.latitude : null,
    lng: p.location ? p.location.longitude : null,
    rating: p.rating == null ? null : p.rating,
    reviews: p.userRatingCount == null ? null : p.userRatingCount,
    website: p.websiteUri || '',
    mapsUrl: p.googleMapsUri || '',
  };
}

// ── /find ───────────────────────────────────────────────────────────

const MAPS_HOSTS = /^(maps\.app\.goo\.gl|goo\.gl|g\.co|share\.google|(www\.|maps\.)?google\.[a-z.]+|consent\.google\.com)$/;
// Links that only forward somewhere else: Maps short links, and the "share" link from Google Search
// (share.google/<code> → google.com/share.google?q=<code> → google.com/search?q=<shop name>).
const isShort = (u) => /goo\.gl$|^g\.co$|^share\.google$/.test(u.hostname) || u.pathname === '/share.google';

/** Turn a Google Maps or Google Search share link into {text, lat, lng}. Only ever fetches Google hosts. */
export async function parseMapsLink(raw) {
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (!MAPS_HOSTS.test(url.hostname)) return null;

  if (isShort(url)) {
    // short link → follow redirects by hand so we never leave Google hosts
    for (let hop = 0; hop < 5; hop++) {
      const res = await fetch(url.toString(), { redirect: 'manual' });
      const loc = res.headers.get('Location');
      if (!loc) break;
      const next = new URL(loc, url);
      if (!MAPS_HOSTS.test(next.hostname)) return null;
      url = next;
      if (!isShort(url)) break;
    }
    if (isShort(url)) return null; // never resolved: its ?q= is a share code, not a shop name
  }
  if (url.hostname === 'consent.google.com') {
    const cont = url.searchParams.get('continue');
    if (!cont) return null;
    try { url = new URL(cont); } catch { return null; }
    if (!MAPS_HOSTS.test(url.hostname)) return null;
  }

  const out = { text: '', lat: null, lng: null };
  const place = url.pathname.match(/\/maps\/place\/([^/]+)/);
  if (place) out.text = decodeURIComponent(place[1].replace(/\+/g, ' '));
  if (!out.text) out.text = url.searchParams.get('q') || url.searchParams.get('query') || '';
  const pin = url.href.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || url.pathname.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (pin) { out.lat = +pin[1]; out.lng = +pin[2]; }
  return out.text ? out : null;
}

async function find(env, q) {
  q = String(q || '').trim().slice(0, 500);
  if (q.length < 2) return { error: 'empty' };
  let text = q, lat = 13.7563, lng = 100.5018, radius = 40000; // default: anywhere in Bangkok
  // The share sheet often pastes "shop name + link" together, so the link may sit anywhere in the text.
  const link = q.match(/https?:\/\/\S+/i);
  if (link) {
    const parsed = await parseMapsLink(link[0]);
    const typed = q.replace(link[0], '').trim();
    if (parsed) {
      text = parsed.text;
      if (parsed.lat != null) { lat = parsed.lat; lng = parsed.lng; radius = 500; }
    } else if (typed.length >= 2) {
      text = typed; // unreadable link, but the shop name came with it
    } else {
      return { error: 'bad_link' };
    }
  }
  const r = await google(env, 'places:searchText',
    'places.id,places.displayName,places.formattedAddress,places.location,places.googleMapsUri,places.types,places.primaryType',
    { ...searchBody(text, lat, lng, radius), pageSize: 5 });
  // A shop whose name is exactly what was typed (or what the link named) goes first.
  const same = (a) => a.replace(/\s+/g, '').toLowerCase() === text.replace(/\s+/g, '').toLowerCase();
  const candidates = (r.places || []).map((p) => ({ ...slim(p), kind: placeKind(p) }));
  candidates.sort((a, b) => same(b.name) - same(a.name));
  return { candidates };
}

/** One entry at radar.bookease.co (Art 2026-11-28): a clinic gets Clinic Radar, everything else Shop Radar. Aesthetic
 *  clinics and beauty salons share Google types, so the page also offers a one-tap switch. */
const CLINIC_TYPES = new Set(['doctor', 'dentist', 'dental_clinic', 'hospital', 'general_hospital', 'medical_clinic', 'skin_care_clinic', 'medical_center', 'physiotherapist']);
export function placeKind(p) {
  const types = [p.primaryType, ...(p.types || [])].filter(Boolean);
  if (types.some((t) => CLINIC_TYPES.has(t))) return 'clinic';
  // Google files many aesthetic clinics as beauty_salon / spa, so the name decides there; a hair, nail or barber shop
  // called "... Clinic" stays a shop.
  if (/^(hair_salon|hair_care|nail_salon|barber_shop|massage|thai_massage)$/.test(p.primaryType || '')) return 'shop';
  const name = (p.displayName && p.displayName.text) || p.name || '';
  if (/คลินิก|clinic|ทันตกรรม|dental|โรงพยาบาล|hospital/i.test(name)) return 'clinic';
  return 'shop';
}

// ── /report ─────────────────────────────────────────────────────────

/** Search volume of one shop type in one area / district, or null when Keyword Planner had no number. */
// Search volume. Own six types in Bangkok: areas-data.js (2026-11-14/15 pulls). Every other search word, and the six
// outside Bangkok: volumes-more.js (Keyword Planner, location Thailand, types_nationwide.py upload), keyed by the
// search word the report uses (category.label), so a clinic or a car rental gets a number too (Art 2026-11-19).
const more = (label) => (label && MORE[label]) || null;
function areaVolume(cat, a, label) {
  if (cat === 'massage') return { total: a.total, rows: a.rows };
  const own = VOLUMES[cat] && VOLUMES[cat].areas[a.id];
  if (own) return own;
  const m = more(label);
  return (m && m.areas && m.areas[a.id]) || null;
}
function districtVolume(cat, name, label) {
  const same = AREAS.find((a) => a.name === name); // a district that shares its name with an area uses the area's numbers
  if (same) return areaVolume(cat, same, label);
  if (cat === 'massage' && DISTRICTS[name]) return DISTRICTS[name];
  const own = VOLUMES[cat] && VOLUMES[cat].districts[name];
  if (own) return own;
  const m = more(label);
  return (m && m.districts && m.districts[name]) || null;
}
// numbers from volumes-more.js carry its date; the original pulls keep theirs
const isMore = (label, v) => { const m = more(label); return !!(m && v && [m.areas, m.districts, m.places].some((o) => o && Object.values(o).includes(v))); };
const asOfFor = (cat, label, v) => (isMore(label, v) ? MORE_AS_OF : cat === 'massage' ? AREAS_AS_OF : (VOLUMES[cat] && VOLUMES[cat].asOf) || MORE_AS_OF);
const PROVINCE_ALIAS = [['Chon Buri', 'ชลบุรี'], ['Chonburi', 'ชลบุรี'], ['Pattaya', 'พัทยา'], ['Phuket', 'ภูเก็ต'], ['Chiang Mai', 'เชียงใหม่'], ['Hua Hin', 'หัวหิน']];
const PROVINCES_SET = new Set(['กระบี่', 'กาญจนบุรี', 'กาฬสินธุ์', 'กำแพงเพชร', 'ขอนแก่น', 'จันทบุรี', 'ฉะเชิงเทรา', 'ชลบุรี', 'ชัยนาท', 'ชัยภูมิ',
  'ชุมพร', 'เชียงราย', 'เชียงใหม่', 'ตรัง', 'ตราด', 'ตาก', 'นครนายก', 'นครปฐม', 'นครพนม', 'นครราชสีมา', 'นครศรีธรรมราช', 'นครสวรรค์', 'นนทบุรี',
  'นราธิวาส', 'น่าน', 'บึงกาฬ', 'บุรีรัมย์', 'ปทุมธานี', 'ประจวบคีรีขันธ์', 'ปราจีนบุรี', 'ปัตตานี', 'พระนครศรีอยุธยา', 'พะเยา', 'พังงา', 'พัทลุง',
  'พิจิตร', 'พิษณุโลก', 'เพชรบุรี', 'เพชรบูรณ์', 'แพร่', 'ภูเก็ต', 'มหาสารคาม', 'มุกดาหาร', 'แม่ฮ่องสอน', 'ยโสธร', 'ยะลา', 'ร้อยเอ็ด', 'ระนอง',
  'ระยอง', 'ราชบุรี', 'ลพบุรี', 'ลำปาง', 'ลำพูน', 'เลย', 'ศรีสะเกษ', 'สกลนคร', 'สงขลา', 'สตูล', 'สมุทรปราการ', 'สมุทรสงคราม', 'สมุทรสาคร',
  'สระแก้ว', 'สระบุรี', 'สิงห์บุรี', 'สุโขทัย', 'สุพรรณบุรี', 'สุราษฎร์ธานี', 'สุรินทร์', 'หนองคาย', 'หนองบัวลำภู', 'อ่างทอง', 'อำนาจเจริญ',
  'อุดรธานี', 'อุตรดิตถ์', 'อุทัยธานี', 'อุบลราชธานี', 'อยุธยา']);
/** Outside Bangkok: the town named in the address (หัวหิน, พัทยา …), else the province. Longest name wins. */
function placeVolume(label, address) {
  const m = more(label);
  if (!m || !m.places) return null;
  let a = String(address || '');
  for (const [en, th] of PROVINCE_ALIAS) if (a.includes(en)) a += ` ${th}`;
  const names = Object.keys(m.places).filter((n) => a.includes(n)).sort((x, y) => y.length - x.length);
  return names.length ? { name: names[0], v: m.places[names[0]] } : null;
}

/**
 * Search volume to show for a shop, for its search word, most local first:
 *   1. the area whose landmark is within AREA_RADIUS_M            → "บริเวณอโศก"
 *   2. the shop's district (เขต) read from its Google address      → "เขตบางบอน"
 *   3. the nearest area landmark within 8 km that has a number    → kind 'nearest', with the distance
 *   4. outside Bangkok: the town named in the address, else the province → kind 'town' / 'province'
 * Nothing is invented: if none applies the report says there is no number for this spot.
 */
function volumeFor(category, shop, area, here) {
  const cat = category.id, label = category.label;
  const out = (kind, name, v, extra = {}) => ({ kind, area: name, asOf: asOfFor(cat, label, v), total: v.total, rows: v.rows, ...extra });
  if (area) {
    const v = areaVolume(cat, area, label);
    if (v) return out('area', area.name, v);
  }
  const m = /เขต\s*([ก-๙]+)/.exec(shop.address || '');
  if (m) {
    const v = districtVolume(cat, m[1], label);
    if (v) return out('district', m[1], v);
  }
  let near = null, dist = Infinity, nearV = null;
  for (const a of AREAS) {
    const x = metres(here, a);
    if (x >= dist) continue;
    const v = areaVolume(cat, a, label);
    if (v) { near = a; dist = x; nearV = v; }
  }
  if (near && dist <= 8000) return out('nearest', near.name, nearV, { km: +(dist / 1000).toFixed(1) });
  const p = placeVolume(label, shop.address);
  if (p) return out(PROVINCES_SET.has(p.name) ? 'province' : 'town', p.name, p.v);
  return null;
}

function pickedVolume(category, area) {
  const v = areaVolume(category.id, area, category.label);
  return v ? { kind: 'area', area: area.name, asOf: asOfFor(category.id, category.label, v), total: v.total, rows: v.rows } : null;
}

async function buildReport(env, placeId, catId, areaId, spacing = SPACING_M) {
  if (!/^[A-Za-z0-9_-]{10,200}$/.test(placeId)) return { error: 'bad_place_id' };

  const shopRaw = await google(env, `places/${placeId}?languageCode=th`,
    'id,displayName,formattedAddress,location,googleMapsUri,rating,userRatingCount,websiteUri,businessStatus,currentOpeningHours.openNow,types,primaryType,primaryTypeDisplayName', null);
  const shop = slim(shopRaw);
  shop.detail = true;
  shop.status = shopRaw.businessStatus || '';
  shop.openNow = shopRaw.currentOpeningHours && typeof shopRaw.currentOpeningHours.openNow === 'boolean' ? shopRaw.currentOpeningHours.openNow : null;
  if (shop.lat == null) return { error: 'no_location' };

  // Shop type: the one asked for, else read from the Google listing. A shop outside our own types still gets a
  // search word, chosen automatically (keywords.js: Google type → name → Google's Thai name → reviews), but no
  // search volume. The owner is never asked (Art 2026-11-18).
  const asked = askable(catId);
  let found = asked || detectCategory(shopRaw);
  let other = found ? null : wordFromListing(shopRaw);
  let reviewHits = 0;
  if (!found && !other) {
    // Only Google's catch-all types: read the reviews. One extra Place Details (Atmosphere) call, these shops only.
    const rv = await google(env, `places/${placeId}?languageCode=th`, 'reviews', null);
    const texts = (rv.reviews || []).map((r) => (r.text && r.text.text) || (r.originalText && r.originalText.text) || '');
    const best = wordFromReviews(texts, CATEGORIES.map((c) => [c.name, c.id]));
    const ours = best && CATEGORIES.find((c) => c.id === best.value);
    if (ours) found = ours;
    else if (best) other = { label: best.value, from: 'reviews' };
    reviewHits = best ? best.hits : 0;
  }
  if (!found && !other) return { error: 'unknown_type' };
  const category = found
    ? { id: found.id, label: found.label, auto: !asked, ...(reviewHits ? { from: 'reviews' } : {}) }
    : { id: 'other', label: other.label, auto: true, from: other.from, kw: KW_VERSION };
  const KEYWORDS = [category.label];

  // Which neighbourhood? The one the person picked, else the nearest area landmark within AREA_RADIUS_M.
  const here = { lat: shop.lat, lng: shop.lng };
  const picked = AREAS.find((a) => a.id === areaId) || null;
  let area = picked, areaDist = picked ? metres(here, picked) : Infinity;
  if (!picked) {
    for (const a of AREAS) {
      const d = metres(here, a);
      if (d < areaDist && d <= AREA_RADIUS_M) { area = a; areaDist = d; }
    }
  }
  // The ten neighbourhoods nearest the shop, for the picker on the page.
  const areas = AREAS.map((a) => ({ id: a.id, name: a.name, km: +(metres(here, a) / 1000).toFixed(1) }))
    .sort((x, y) => x.km - y.km).slice(0, 10);

  const points = grid(shop.lat, shop.lng, spacing);
  const centre = points.find((p) => p.centre);
  const hub = area ? { lat: area.lat, lng: area.lng } : centre; // where the "shops shown first" list is taken
  // The same word with the place's name ("ร้านนวด อโศก"), searched from the same spot as the TOP 10: what someone who
  // types the area's name sees. The report shows both words side by side (Art 2026-12-02, unified report mockup), so
  // a shop that is first at its door but missing for "<word> <area>" sees both. Outside our areas: the district from
  // the address. IDs only = not billed.
  const district = (/(?:เขต|อำเภอ)\s*([ก-๙]+)/.exec(shop.address || '') || [])[1] || '';
  const placeName = area ? area.name : district;

  const DETAIL = 'places.id,places.displayName,places.formattedAddress,places.location,places.googleMapsUri,places.rating,places.userRatingCount,places.websiteUri';
  const NAMES = 'places.id,places.displayName,places.googleMapsUri';
  const rankJobs = [];
  for (const kw of KEYWORDS) for (const pt of points) rankJobs.push(rankedIds(env, kw, pt));
  const hubJobs = KEYWORDS.map((kw) => (area ? rankedIds(env, kw, hub) : null));
  const detailJobs = KEYWORDS.map((kw) => google(env, 'places:searchText', DETAIL, searchBody(kw, hub.lat, hub.lng, BIAS_RADIUS_M)));
  const nameJobs = KEYWORDS.map((kw) => (area ? google(env, 'places:searchText', NAMES, searchBody(kw, centre.lat, centre.lng, BIAS_RADIUS_M)) : null));
  const namedJobs = KEYWORDS.map((kw) => (placeName ? rankedIds(env, `${kw} ${placeName}`, hub) : null));
  const [rankLists, hubLists, detailLists, nameLists, namedLists] = await Promise.all([
    Promise.all(rankJobs), Promise.all(hubJobs), Promise.all(detailJobs), Promise.all(nameJobs), Promise.all(namedJobs)]);

  const places = {};
  for (const d of nameLists) for (const p of (d && d.places) || []) places[p.id] = { ...slim(p), detail: false };
  for (const d of detailLists) for (const p of d.places || []) places[p.id] = { ...slim(p), detail: true };
  places[shop.id] = shop;

  const keywords = KEYWORDS.map((kw, ki) => {
    const pts = points.map((pt, pi) => {
      const ids = rankLists[ki * points.length + pi];
      const at = ids.indexOf(shop.id);
      return { rank: at === -1 ? null : at + 1, top: ids.slice(0, 3), seen: ids.length };
    });
    const hubIds = area ? hubLists[ki] : rankLists[ki * points.length + points.indexOf(centre)];
    const hubAt = hubIds.indexOf(shop.id);
    const ahead = [];
    for (const id of hubIds) {
      if (id === shop.id || ahead.length >= 5) break;
      ahead.push(id);
    }
    return {
      keyword: kw,
      points: pts,
      top3Count: pts.filter((p) => p.rank != null && p.rank <= 3).length,
      centreRank: pts[points.indexOf(centre)].rank,
      hubRank: hubAt === -1 ? null : hubAt + 1,
      ahead,
      top10: hubIds.slice(0, 10), // the first ten shops Google shows from the hub, the shop included if it is there
      named: namedLists[ki] ? (() => { const at = namedLists[ki].indexOf(shop.id); return { term: `${kw} ${placeName}`, rank: at === -1 ? null : at + 1, seen: namedLists[ki].length }; })() : null,
    };
  });

  // The TOP 10 comes from the ranked search (IDs only, several pages); the detail search returns only its first 20.
  // A shop in the TOP 10 but not in those 20 had no name on the page ("ดูใน Google Maps", Art 2026-12-10): ask for it.
  const missing = [...new Set(keywords.flatMap((k) => k.top10))].filter((id) => !places[id]).slice(0, 10);
  await Promise.all(missing.map((id) => google(env, `places/${encodeURIComponent(id)}`,
    'id,displayName,formattedAddress,location,googleMapsUri,rating,userRatingCount,websiteUri')
    .then((p) => { places[id] = { ...slim(p), detail: true }; })
    .catch((e) => console.error('[maps-report] top10 detail', id, e && e.message))));

  return {
    version: 10,
    checkedAt: new Date().toISOString(),
    maxRank: PAGES * 20,
    spacingM: spacing,
    spacings: SPACINGS,
    shop, category, categories: CATEGORIES.map((c) => ({ id: c.id, label: c.label })), points, keywords, places,
    area: area && { id: area.id, name: area.name, hub: area.hub, lat: area.lat, lng: area.lng, distanceM: Math.round(areaDist), auto: !picked },
    areas,
    // A picked neighbourhood shows its own number or none; it never falls back to another place's number.
    volume: picked ? pickedVolume(category, picked) : volumeFor(category, shop, area, here),
  };
}

/**
 * A saved report with no search volume gets one looked up again when it is read: volumes-more.js grows after
 * reports were saved (Keyword Planner pull 2026-11-19), and the lookup costs no Google call.
 */
function withVolume(r) {
  if (!r || r.volume || !r.shop || !r.category) return r;
  const area = r.area ? AREAS.find((a) => a.id === r.area.id) || null : null;
  const here = { lat: r.shop.lat, lng: r.shop.lng };
  const volume = area && r.area.auto === false ? pickedVolume(r.category, area) : volumeFor(r.category, r.shop, area, here);
  return volume ? { ...r, volume } : r;
}

// ── cache + rate limit ──────────────────────────────────────────────

// One saved report per shop, shop type, neighbourhood and distance. 'auto' = "whatever the tool chose".
const reportKey = (placeId, cat, area, spacing) => `report/v10/${cat || 'auto'}/${area || 'auto'}/${spacing || SPACING_M}/${placeId}`;

// Where reports are kept. Workers KV (binding REPORTS) gives the same answer on every request for 7 days.
// Without the binding they go to the edge cache, which on *.workers.dev answered only about one request in
// six when measured on 2026-11-15, so shared links kept re-checking Google.
async function loadReport(env, url, key) {
  if (env.REPORTS) return env.REPORTS.get(key, 'json');
  if (typeof caches === 'undefined' || !caches.default) return null;
  const hit = await caches.default.match(new Request(`${new URL(url).origin}/__cache/${key}`));
  return hit ? hit.json() : null;
}

async function saveReport(env, url, keys, report) {
  const body = JSON.stringify(report);
  try {
    if (env.REPORTS) {
      await Promise.all(keys.map((k) => env.REPORTS.put(k, body, { expirationTtl: CACHE_SECONDS })));
      return;
    }
    if (typeof caches === 'undefined' || !caches.default) return;
    await Promise.all(keys.map((k) => caches.default.put(new Request(`${new URL(url).origin}/__cache/${k}`), new Response(body, {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${CACHE_SECONDS}` },
    }))));
  } catch (e) {
    console.error('[maps-report] could not save report', keys[0], e); // the person still gets the report; only the saved copy is missing
  }
}
const catParam = (v) => (askable(v) ? v : '');
const areaParam = (v) => (AREAS.some((a) => a.id === v) ? v : '');
const spacingParam = (v) => (SPACINGS.includes(Number(v)) ? Number(v) : SPACING_M);

/** Count one use of `kind` today. Returns false once today's cap is reached. */
async function underDailyCap(env, url, kind) {
  const day = new Date().toISOString().slice(0, 10);
  const cap = DAILY_CAP[kind];
  const kv = env.RATE_LIMIT || (kind === 'report' || kind === 'clinic' ? env.REPORTS : null);
  if (kv) {
    const key = `cap:${kind}:${day}`;
    const n = parseInt((await kv.get(key)) || '0', 10);
    if (n >= cap) return false;
    try { await kv.put(key, String(n + 1), { expirationTtl: 90000 }); }
    catch (e) { console.error('[maps-report] could not count today\'s use', kind, e); }
    return true;
  }
  if (typeof caches === 'undefined' || !caches.default) return true; // local test: nothing to count in
  const key = new Request(`${new URL(url).origin}/__cache/cap/${kind}/${day}`);
  const hit = await caches.default.match(key);
  const n = hit ? parseInt(await hit.text(), 10) || 0 : 0;
  if (n >= cap) return false;
  await caches.default.put(key, new Response(String(n + 1), { headers: { 'Cache-Control': 'public, max-age=90000' } }));
  return true;
}

// ── BookEase Growth: work log, weekly rank history, contact counts (2026-11-16) ──
// Every paying shop gets a weekly report built only from these records, so nobody has to write one.
// Rule (Art + Codex 2026-11-16): a number we cannot measure is shown as "ยังวัดไม่ได้"; a measured zero is shown as 0.
//
// KV keys (namespace REPORTS), written by the team with growth-admin.mjs (wrangler, needs a Cloudflare login):
//   g/index            [{id, kind:'shop'|'building'}]   what is tracked; nothing else is counted
//   g/shop/<id>        {id, kind, name, cat, area, since, buildings[], status, ...}
//   g/log/<id>         [{at, what, where, minutes, evidence}]   work we did for the shop
// written by this worker:
//   g/hist/<id>        [{at, keyword, reviews, rating, spacings:[{m, ranks[9], top3, found}], hub}]
// D1 (binding GROWTH_DB, table hits — growth-schema.sql): one row per place, Bangkok day, action, source; atomic +1
//   g/try/<id>         last attempt while the shop was closed (stops retrying every 15 minutes)
const G_ACTIONS = ['view', 'call', 'map', 'web', 'line', 'book', 'review', 'open'];
const G_SPACINGS = [500, 2000];          // near the door, and the wider neighbourhood (≈ 4 km across)
const G_EVERY_MS = 6 * 24 * 3600 * 1000;   // re-check a shop once 6 days have passed
const G_RETRY_MS = 3 * 3600 * 1000;        // shop closed → try again in 3 hours (Google pushes closed shops down)
const bkkDay = (t = Date.now()) => new Date(t + 7 * 3600 * 1000).toISOString().slice(0, 10);
const gid = (v) => (/^[A-Za-z0-9_-]{10,200}$/.test(v || '') ? v : '');

const CMS_API = 'https://atizrail.bookease.co';
/** True when the token is a live bookease.co CMS session (the admin login the team already has). */
async function isCmsAdmin(token) {
  if (!/^[A-Za-z0-9._~+/=-]{16,4096}$/.test(token)) return false;
  try {
    const r = await fetch(`${CMS_API}/api/admin/cms/session`, { headers: { Authorization: `Bearer ${token}` } });
    return r.ok;
  } catch (e) {
    console.error('[growth-admin] session check', e);
    return false;
  }
}
async function gIndex(env) { return (await env.REPORTS.get('g/index', 'json')) || []; }

/**
 * One weekly rank check for a tracked shop. Rank lists use Text Search IDs-only (not billed);
 * the shop itself is one Place Details call (reviews, rating, open now). Skips when the shop is closed.
 * At most 2 × 9 × 2 + 2 + 1 = 39 Google calls, under the 50-subrequest limit of one Worker run.
 */
async function growthSnapshot(env, cfg) {
  const raw = await google(env, `places/${cfg.id}?languageCode=th`, 'id,displayName,location,rating,userRatingCount,currentOpeningHours.openNow,photos', null);
  const open = raw.currentOpeningHours && typeof raw.currentOpeningHours.openNow === 'boolean' ? raw.currentOpeningHours.openNow : null;
  if (open === false) return { skipped: 'closed' };
  if (!raw.location) return { skipped: 'no_location' };
  // own six types by id; any other shop type carries its search word (cfg.word, set by growth-admin --word)
  const cat = CATEGORIES.find((c) => c.id === cfg.cat) || (cfg.cat === 'other' && cfg.word ? { id: 'other', label: String(cfg.word) } : null);
  if (!cat) return { skipped: 'no_category' };
  const lat = raw.location.latitude, lng = raw.location.longitude;
  const spacings = [];
  for (const m of G_SPACINGS) {
    const lists = await Promise.all(grid(lat, lng, m).map((pt) => rankedIds(env, cat.label, pt)));
    const ranks = lists.map((ids) => { const i = ids.indexOf(cfg.id); return i === -1 ? null : i + 1; });
    spacings.push({ m, ranks, top3: ranks.filter((r) => r && r <= 3).length, found: ranks.filter(Boolean).length });
  }
  const area = AREAS.find((a) => a.id === cfg.area) || null;
  let hub = null;
  if (area) {
    const ids = await rankedIds(env, cat.label, area);
    const i = ids.indexOf(cfg.id);
    hub = { name: area.hub || area.name, rank: i === -1 ? null : i + 1 };
  }
  const name = raw.displayName && raw.displayName.text;
  const photos = raw.photos || [];
  const own = photos.find((ph) => (ph.authorAttributions || []).some((a) => a.displayName === name)) || photos[0];
  return { at: new Date().toISOString(), keyword: cat.label, maxRank: PAGES * 20, open,
    rating: raw.rating == null ? null : raw.rating, reviews: raw.userRatingCount == null ? null : raw.userRatingCount, spacings, hub,
    photo: own ? own.name : null };
}

/** Is this tracked shop due a check? Returns the config, or null. */
async function growthDue(env, id) {
  const [cfg, hist, tried] = await Promise.all([
    env.REPORTS.get(`g/shop/${id}`, 'json'), env.REPORTS.get(`g/hist/${id}`, 'json'), env.REPORTS.get(`g/try/${id}`)]);
  if (!cfg || cfg.kind !== 'shop' || cfg.active === false) return null;
  const last = hist && hist.length ? Date.parse(hist[hist.length - 1].at) : 0;
  if (Date.now() - last < G_EVERY_MS) return null;
  if (tried && Date.now() - Number(tried) < G_RETRY_MS) return null;
  return cfg;
}

async function growthRun(env, cfg) {
  const snap = await growthSnapshot(env, cfg);
  if (snap.skipped) {
    await env.REPORTS.put(`g/try/${cfg.id}`, String(Date.now()), { expirationTtl: 86400 });
    return snap;
  }
  const hist = (await env.REPORTS.get(`g/hist/${cfg.id}`, 'json')) || [];
  hist.push(snap);
  await env.REPORTS.put(`g/hist/${cfg.id}`, JSON.stringify(hist.slice(-104))); // two years of weeks
  return snap;
}

/** Cron (every 15 min, 10:00–19:45 Bangkok): check the first due shop, at most one per run. */
// ── LINE: link the owner, push the weekly card ──
const LINE_API = 'https://api.line.me/v2/bot/message';
const LINK_RE = /เชื่อมรายงาน\s+([A-Za-z0-9_-]{10,200})/;

async function lineSignatureOk(secret, raw, signature) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)));
  const expected = btoa(String.fromCharCode(...mac));
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}

async function lineCall(env, path, payload) {
  if (!env.LINE_CHANNEL_TOKEN) { console.error('[line] no LINE_CHANNEL_TOKEN; not sending', path); return false; }
  const r = await fetch(`${LINE_API}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.LINE_CHANNEL_TOKEN}` }, body: JSON.stringify(payload) });
  if (!r.ok) { console.error('[line]', path, r.status, (await r.text()).slice(0, 300)); return false; }
  return true;
}

/** "เชื่อมรายงาน <placeId>" from the owner → remember their LINE user for that shop and answer with this week's card. */
async function lineEvent(env, ev) {
  if (ev.type !== 'message' || !ev.message || ev.message.type !== 'text' || !ev.source || !ev.source.userId) return;
  const m = LINK_RE.exec(ev.message.text || '');
  if (!m) return; // any other chat is the team's to answer
  const id = gid(m[1]);
  const cfg = id ? await env.REPORTS.get(`g/shop/${id}`, 'json') : null;
  if (!cfg || cfg.kind !== 'shop') {
    await lineCall(env, 'reply', { replyToken: ev.replyToken, messages: [{ type: 'text', text: 'ยังไม่พบรายงานของร้านนี้ครับ ทีมงานจะตรวจสอบและติดต่อกลับ' }] });
    return;
  }
  const old = (await env.REPORTS.get(`g/line/${id}`, 'json')) || {};
  await env.REPORTS.put(`g/line/${id}`, JSON.stringify({ ...old, userId: ev.source.userId, linkedAt: new Date().toISOString() }));
  const data = await growthData(env, id);
  const messages = [{ type: 'text', text: `เชื่อมรายงานของ ${cfg.name} แล้วครับ ทุกวันจันทร์จะส่งการ์ดสรุปให้ที่นี่` }];
  if (data && data.hist.length) messages.push(growthFlex(data.card));
  await lineCall(env, 'reply', { replyToken: ev.replyToken, messages });
}

/** Monday from 10:00 Bangkok: one push per linked, paying shop per week. Off until LINE_CHANNEL_TOKEN is set. */
async function lineWeekly(env, now = Date.now()) {
  if (!env.LINE_CHANNEL_TOKEN) return 0;
  const bkk = new Date(now + 7 * 3600 * 1000);
  if (bkk.getUTCDay() !== 1 || bkk.getUTCHours() < 10) return 0;
  let sent = 0;
  for (const item of await gIndex(env)) {
    if (item.kind !== 'shop') continue;
    const [line, billing] = await Promise.all([env.REPORTS.get(`g/line/${item.id}`, 'json'), env.REPORTS.get(`g/billing/${item.id}`, 'json')]);
    if (!line || !line.userId || !billing) continue;
    if (line.pushedAt && now - Date.parse(line.pushedAt) < 6 * 24 * 3600 * 1000) continue;
    const data = await growthData(env, item.id);
    if (!data || !data.hist.length || data.shop.active === false) continue;
    if (await lineCall(env, 'push', { to: line.userId, messages: [growthFlex(data.card)] })) {
      await env.REPORTS.put(`g/line/${item.id}`, JSON.stringify({ ...line, pushedAt: new Date(now).toISOString() }));
      sent += 1;
    }
  }
  return sent;
}

async function growthTick(env) {
  const pushed = await lineWeekly(env).catch((e) => { console.error('[line] weekly', e && e.stack || e); return 0; });
  if (pushed) console.log('[line] weekly cards sent', pushed);
  for (const item of await gIndex(env)) {
    if (item.kind !== 'shop') continue;
    const cfg = await growthDue(env, item.id);
    if (!cfg) continue;
    const out = await growthRun(env, cfg);
    console.log('[growth] tick', item.id, out.skipped || 'checked');
    if (!out.skipped) return;
  }
}

/** Count one contact or view, only for tracked shops and buildings (keeps KV writes small). */
async function growthHit(env, body) {
  const id = gid(String(body.p || ''));
  const a = String(body.a || '');
  const src = String(body.src || 'direct').slice(0, 120);
  if (!id || !G_ACTIONS.includes(a) || !/^[A-Za-z0-9_:.-]{1,120}$/.test(src)) return { error: 'bad_request' };
  if (!(await gIndex(env)).some((x) => x.id === id)) return { counted: false };
  if (!env.GROWTH_DB) { console.error('[growth] hit: GROWTH_DB not bound'); return { error: 'server_misconfigured' }; }
  // One atomic +1 in D1. (KV lost taps: two taps in the same second read the same old value.)
  await env.GROWTH_DB.prepare(
    'INSERT INTO hits (id, day, action, src, n) VALUES (?1, ?2, ?3, ?4, 1) ON CONFLICT (id, day, action, src) DO UPDATE SET n = n + 1',
  ).bind(id, bkkDay(), a, src).run();
  return { counted: true };
}

/** Counts for some places as {id: {"2026-11-16": {"call|site": 2}}}, last 400 days. */
async function growthCounts(env, ids) {
  const out = Object.fromEntries(ids.map((i) => [i, {}]));
  if (!env.GROWTH_DB || !ids.length) return out;
  const since = bkkDay(Date.now() - 400 * 86400e3);
  const { results } = await env.GROWTH_DB.prepare(
    `SELECT id, day, action, src, n FROM hits WHERE day >= ?1 AND id IN (${ids.map((_, i) => `?${i + 2}`).join(',')})`,
  ).bind(since, ...ids).all();
  for (const r of results || []) {
    const day = (out[r.id][r.day] = out[r.id][r.day] || {});
    day[`${r.action}|${r.src}`] = r.n;
  }
  return out;
}

/** Everything the weekly report page needs for one shop, from the records above only. */
async function growthData(env, id) {
  const cfg = await env.REPORTS.get(`g/shop/${id}`, 'json');
  if (!cfg) return null;
  const bIds = cfg.buildings || [];
  const [log, hist, counts, bcfgs, plan] = await Promise.all([
    env.REPORTS.get(`g/log/${id}`, 'json'), env.REPORTS.get(`g/hist/${id}`, 'json'), growthCounts(env, [id, ...bIds]),
    Promise.all(bIds.map((b) => env.REPORTS.get(`g/shop/${b}`, 'json'))), env.REPORTS.get(`g/plan/${id}`, 'json')]);
  const buildings = bcfgs.map((bc, i) => bc && { ...bc, counts: counts[bIds[i]] || {} }).filter(Boolean);
  const line = await env.REPORTS.get(`g/line/${id}`, 'json');
  const data = { shop: cfg, log: log || [], plan: plan || [], hist: hist || [], counts: counts[id] || {}, buildings, today: bkkDay(),
    lineLinked: Boolean(line && line.userId), linePushedAt: (line && line.pushedAt) || null };
  data.card = growthCard(data);
  return data;
}

// ── The weekly LINE card ──
// Approved by Art 2026-11-16 (9.2/10, "do not redesign the visual"): a picture, not text.
//   headline (3–4 words) · "จากอันดับ 6 → 8" · ค้นหา “<type>” แถว <hub> · rank ladder with the shop's own photo · 📞 กดโทรหาร้าน N ครั้ง.
// Locked 2026-11-17 and restated by Art 2026-11-20 ("the report is shown as cards; nobody has to tap a link"): the card
// is read in full in the chat — under the same top part it says, in plain lines, what we did this week, where the shop
// is shown, and what we do next week. The link only adds detail.
// Rules: plain words · ≤ 2 numbers (rank, calls) · a bad week is said plainly (red) · never "ลูกค้าเพิ่มขึ้น" · calls are
// taps (ครั้ง), not people · done work and planned work are never mixed · the work is never said to have caused the result.
// One source for the picture the team sends today and the Flex message the LINE bot pushes.
const G_REPORT_URL = 'https://radar.bookease.co/growth/?p=';
const G_WORKER_URL = 'https://bookease-maps-report.atiz-cloudflare-account.workers.dev';
const G_TONE = { up: '#15803D', down: '#B42318', same: '#2D55EB', start: '#2D55EB', wait: '#2D55EB' };

/** Rows of the rank ladder: the top spot, the shop, the row above it, last week's spot; "gap" where numbers jump. */
function growthLadder(r, p, max, kind) {
  const pos = (x) => (x == null ? max + 1 : x);           // not found = just below the list
  const lab = (x) => (x == null ? `${max}+` : String(x));
  const me = pos(r), was = p === undefined ? null : pos(p);
  const nums = new Set([1, me, Math.max(1, me - 1)]);
  if (was != null && was !== me) nums.add(was);
  if (kind === 'down' && was != null) for (let x = was + 1; x < me && x <= was + 1; x++) nums.add(x);
  if (kind === 'start' || kind === 'same') nums.add(me + 1 <= max ? me + 1 : me);
  const sorted = [...nums].filter((x) => x >= 1 && x <= max + 1).sort((a, b) => a - b);
  const rows = [];
  sorted.forEach((x, i) => {
    if (i && x - sorted[i - 1] > 1) rows.push({ kind: 'gap' });
    rows.push({ n: x === me ? lab(r) : x === was ? lab(p) : String(x), kind: x === me ? 'me' : x === was && kind !== 'same' ? 'was' : '' });
  });
  return rows;
}

function growthCard(d) {
  const s = d.shop, hist = d.hist || [], last = hist[hist.length - 1], prev = hist[hist.length - 2];
  const week = Math.max(1, Math.floor((Date.parse(d.today) - Date.parse(s.since)) / (7 * 86400e3)) + 1);
  const from7 = bkkDay(Date.parse(d.today) - 6 * 86400e3 - 7 * 3600e3);
  let calls7 = 0;
  for (const [day, row] of Object.entries(d.counts || {})) {
    if (day < from7 || day > d.today) continue;
    for (const [k, n] of Object.entries(row)) if (k.split('|')[0] === 'call') calls7 += n;
  }
  const photoName = (last && last.photo) || s.photo || '';
  // What we did in the last 7 days (newest first, 3 lines max), where the shop is shown, what we do next (2 max).
  const short = (e) => String(e.short || e.what || '').trim();
  const doneAll = (d.log || []).filter((e) => e.at >= from7 && e.at <= d.today).sort((a, b) => b.at.localeCompare(a.at)).map(short).filter(Boolean);
  if (last && bkkDay(Date.parse(last.at)) >= from7 && !doneAll.some((t) => t.includes('อันดับ'))) doneAll.push('ตรวจอันดับร้านใน Google Maps');
  const shownOn = ['Google Maps', s.bookeaseUrl ? 'หน้าร้านบน bookease.co' : 'หน้าร้านบน bookease.co (กำลังทำ)',
    ...(d.buildings || []).filter((b) => b.status === 'live').map((b) => `เมนูบริการที่ ${b.name}`)].slice(0, 3);
  const next = (d.plan || []).map(short).filter(Boolean).slice(0, 2);
  const out = (tone, headline, from, where, ladder) => ({
    name: s.name, week, tone, color: G_TONE[tone], headline, from: from || '', where: where || '', ladder: ladder || [],
    calls: `กดโทรหาร้าน ${calls7} ครั้ง`,
    done: doneAll.slice(0, 3), doneMore: Math.max(0, doneAll.length - 3), shownOn, next,
    cta: 'ดูทั้งหมด', url: `${G_REPORT_URL}${s.id}#work`,
    photo: photoName ? `${G_WORKER_URL}/photo?w=200&name=${encodeURIComponent(photoName)}` : '',
  });
  if (!last) return out('wait', 'เริ่มดูแลร้านคุณแล้ว', '', 'เราจะตรวจอันดับร้านคุณครั้งแรกเร็วๆ นี้');

  const kw = last.keyword, max = last.maxRank || 40;
  if (last.hub) {
    const where = `ค้นหา “${kw}” แถว ${last.hub.name}`;
    const r = last.hub.rank, lab = (x) => (x == null ? `${max}+` : x);
    if (!prev || !prev.hub) return out('start', r ? `ตอนนี้อยู่อันดับ ${r}` : `ยังไม่ติด ${max} ร้านแรก`, '', where, growthLadder(r, undefined, max, 'start'));
    const p = prev.hub.rank, pos = (x) => (x == null ? max + 1 : x);
    const from = `จากอันดับ ${lab(p)} → ${lab(r)}`;
    if (pos(r) < pos(p)) return out('up', `ขึ้นเป็นอันดับ ${r} ↑`, from, where, growthLadder(r, p, max, 'up'));
    if (pos(r) > pos(p)) return out('down', r ? `ตกไปอันดับ ${r} ↓` : `หลุด ${max} ร้านแรก ↓`, from, where, growthLadder(r, p, max, 'down'));
    return out('same', r ? `ยังอยู่อันดับ ${r}` : `ยังไม่ติด ${max} ร้านแรก`, '', where, growthLadder(r, p, max, 'same'));
  }
  // No area hub for this shop: no ladder; the result is the wider ring around the shop (Art's locked wording).
  const found = (h) => h.spacings[1].top3;
  const say = (n) => (n === 9 ? 'เจอร้านคุณทุกพื้นที่ค้นหา' : n === 0 ? 'ยังไม่เจอร้านคุณ' : `เจอร้านคุณ ${n} ใน 9 พื้นที่ค้นหา`);
  const where = `ค้นหา “${kw}” รอบร้าน 2 กม.`;
  if (!prev) return out('start', say(found(last)), '', where);
  const n = found(last), b = found(prev);
  return out(n > b ? 'up' : n < b ? 'down' : 'same', say(n), n === b ? '' : `จาก ${b} → ${n} ใน 9`, where);
}

/** The three plain sections under the calls line (the same lines the picture draws). */
function growthFlexSections(c, t) {
  const sec = (title, lines) => (lines.length ? [{ type: 'separator', margin: 'lg', color: '#EFEBE7' },
    t(title, { size: 'sm', weight: 'bold', color: '#14110F', margin: 'lg' }),
    ...lines.map((x) => t(`• ${x}`, { size: 'sm', color: '#4A4440', margin: 'sm' }))] : []);
  return [
    ...sec('สัปดาห์นี้เราทำให้ร้าน', [...c.done, ...(c.doneMore ? [`และอีก ${c.doneMore} งาน`] : [])]),
    ...sec('ร้านคุณอยู่ที่', c.shownOn),
    ...sec('สัปดาห์หน้าเราจะทำ', c.next),
  ];
}

/** LINE Messaging API flex message for the card (push it once the bot has the channel token). */
function growthFlex(c) {
  const t = (text, o = {}) => ({ type: 'text', text, wrap: true, ...o });
  const rung = (row) => {
    if (row.kind === 'gap') return t('···', { size: 'sm', color: '#8A827B', align: 'center', margin: 'xs' });
    const num = t(row.n, { size: 'sm', weight: 'bold', align: 'end', gravity: 'center', flex: 0, color: row.kind === 'me' ? c.color : '#8A827B' });
    let bar;
    if (row.kind === 'me') {
      bar = { type: 'box', layout: 'horizontal', flex: 1, height: '36px', cornerRadius: '10px', backgroundColor: c.color, paddingStart: '6px', spacing: 'sm', alignItems: 'center', contents: [
        ...(c.photo ? [{ type: 'box', layout: 'vertical', width: '26px', height: '26px', cornerRadius: '13px', flex: 0, contents: [{ type: 'image', url: c.photo, size: 'full', aspectMode: 'cover', aspectRatio: '1:1' }] }] : []),
        t('ร้านคุณ', { size: 'sm', weight: 'bold', color: '#FFFFFF', gravity: 'center', paddingStart: c.photo ? '0px' : '8px' })] };
    } else if (row.kind === 'was') {
      bar = { type: 'box', layout: 'horizontal', flex: 1, height: '36px', cornerRadius: '10px', borderWidth: '2px', borderColor: '#D9D2CB', paddingStart: '10px', alignItems: 'center', contents: [t('สัปดาห์ก่อน', { size: 'xs', color: '#8A827B', gravity: 'center' })] };
    } else {
      bar = { type: 'box', layout: 'vertical', flex: 1, height: '36px', cornerRadius: '10px', backgroundColor: '#EFEBE7', contents: [] };
    }
    return { type: 'box', layout: 'horizontal', spacing: 'md', margin: 'sm', alignItems: 'center', contents: [{ type: 'box', layout: 'vertical', width: '30px', flex: 0, contents: [num] }, bar] };
  };
  return {
    type: 'flex', altText: `${c.headline} · ${c.name}`.slice(0, 400),
    contents: {
      type: 'bubble', size: 'kilo',
      body: { type: 'box', layout: 'vertical', paddingAll: '18px', contents: [
        { type: 'box', layout: 'horizontal', contents: [
          { type: 'text', contents: [{ type: 'span', text: 'book', color: '#0A0A0A', weight: 'bold' }, { type: 'span', text: 'ease', color: '#2D55EB', weight: 'bold' }], size: 'sm' },
          t(`สัปดาห์ที่ ${c.week}`, { size: 'xs', color: '#8A827B', align: 'end' })] },
        t(c.name, { size: 'sm', weight: 'bold', color: '#14110F', margin: 'md', maxLines: 2 }),
        t(c.headline, { size: 'xl', weight: 'bold', color: c.color, margin: 'sm' }),
        ...(c.from ? [t(c.from, { size: 'sm', weight: 'bold', color: c.color, margin: 'xs' })] : []),
        ...(c.where ? [t(c.where, { size: 'xs', color: '#8A827B', margin: 'xs' })] : []),
        ...(c.ladder.length ? [{ type: 'box', layout: 'vertical', margin: 'md', contents: c.ladder.map(rung) }] : []),
        { type: 'box', layout: 'horizontal', margin: 'lg', paddingAll: '12px', cornerRadius: '12px', backgroundColor: '#F7F5F2', contents: [t(`📞 ${c.calls}`, { size: 'md', weight: 'bold', color: '#14110F' })] },
        ...growthFlexSections(c, t),
      ] },
      footer: { type: 'box', layout: 'vertical', paddingStart: '18px', paddingEnd: '18px', paddingBottom: '18px', paddingTop: '0px', contents: [
        { type: 'button', style: 'link', color: '#2D55EB', height: 'sm', action: { type: 'uri', label: c.cta, uri: c.url } }] },
    },
  };
}


// ── building registry: bookease.co/r/<code> ─────────────────────────
// One record per condo or hotel with a printed BookEase Neighborhood Directory: the QR's path segment,
// the shops printed on the paper (picks, print order) and the photo chosen for each. The Radar menu tool
// writes it; the bookease.co Nearby page and the paper read it, so paper and phone always agree and a new
// building needs no code change. Name and area come from Google (English), never from the caller, so
// nobody can put their own words on bookease.co; a shorter name is accepted only if every word of it is
// in Google's name.
const BLD_CODE = /^[a-z0-9][a-z0-9-]{1,29}$/;
const PLACE_ID = /^[A-Za-z0-9_-]{10,200}$/;
const PHOTO_NAME = /^places\/[A-Za-z0-9_-]{10,200}\/photos\/[A-Za-z0-9_-]{10,1000}$/;
function bldSlug(name) {
  return String(name || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 26).replace(/-+$/, '');
}
function bldWords(v) { return String(v || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean); }
function bldShortName(googleName, wanted) {
  const w = String(wanted || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  if (!w) return googleName;
  const all = new Set(bldWords(googleName));
  const mine = bldWords(w);
  return mine.length && mine.every((x) => all.has(x)) ? w : googleName;
}
function bldArea(components) {
  const pick = (t) => (components || []).find((c) => (c.types || []).includes(t));
  const c = pick('sublocality_level_1') || pick('sublocality') || pick('locality') || pick('administrative_area_level_2');
  return c ? String(c.longText || c.shortText || '').replace(/^(Khet|Amphoe|Tambon)\s+/i, '').slice(0, 40) : '';
}
const bldPublic = (r) => ({ code: r.code, placeId: r.placeId, name: r.name, area: r.area || '', kind: r.kind || 'condo',
  picks: r.picks || [], photos: r.photos || {}, updatedAt: r.updatedAt || '' });
async function bldGet(env, code) { return BLD_CODE.test(code) ? env.REPORTS.get(`bld/code/${code}`, 'json') : null; }
async function bldByPlace(env, b) {
  const code = await env.REPORTS.get(`bld/place/${b}`);
  return code ? bldGet(env, code) : null;
}
/** The building's record, created from Google on first use (a stable code: the printed QR never changes). */
async function bldEnsure(env, b) {
  const have = await bldByPlace(env, b);
  if (have) return have;
  const place = await google(env, `places/${encodeURIComponent(b)}?languageCode=en&regionCode=TH`, 'id,displayName,addressComponents');
  const gname = String((place && place.displayName && place.displayName.text) || '').slice(0, 80);
  if (!gname) return null;
  const base = bldSlug(gname) || `b-${b.slice(-8).toLowerCase().replace(/[^a-z0-9]/g, '')}`;
  let code = base.length >= 2 ? base : `b-${base}`;
  for (let n = 2; await env.REPORTS.get(`bld/code/${code}`); n += 1) code = `${base}-${n}`;
  const rec = { code, placeId: b, gname, name: gname, area: bldArea(place.addressComponents), kind: 'condo',
    picks: [], photos: {}, createdAt: new Date().toISOString() };
  await env.REPORTS.put(`bld/code/${code}`, JSON.stringify(rec));
  await env.REPORTS.put(`bld/place/${b}`, code);
  return rec;
}


// ── real Google Maps picture of the shop (Shop Radar "proof first", Art 2026-11-23) ──
// Every report asks for one. The iMac (radar/shots/watch.mjs) takes the queue, shoots the shop's own Maps page in
// headless Chrome and uploads the picture here; the report and offer pages show it as soon as it lands.
// Queue in D1 (strongly consistent, so the iMac sees a new shop within one poll); pictures in KV for 7 days, like reports.
const SHOT_TTL = CACHE_SECONDS;
const SHOT_FAIL_TTL = 24 * 3600; // a shop that could not be shot is not retried for a day
const shotId = (v) => (/^[A-Za-z0-9_-]{10,200}$/.test(v || '') ? v : '');
// Result of each shot (meta + picture) also lives in D1 (shot_state), because KV is not read-after-write: a page that asked
// before the picture landed got KV's cached "not found" for up to 60 s, saw "none" once the queue row was gone, and hid
// the picture (found live 2026-11-24). D1 answers the new state at once. KV stays as the fallback for older shots.
async function shotDb(env, sql, binds, mode) {
  const run = () => { const st = env.GROWTH_DB.prepare(sql).bind(...binds); return mode === 'all' ? st.all() : mode === 'first' ? st.first() : st.run(); };
  try { return await run(); } catch (e) {
    if (!/no such table/i.test(String(e && e.message))) throw e;
    await env.GROWTH_DB.prepare('CREATE TABLE IF NOT EXISTS shot_queue (place_id TEXT PRIMARY KEY, queued_at INTEGER NOT NULL)').run();
    await env.GROWTH_DB.prepare('CREATE TABLE IF NOT EXISTS shot_state (place_id TEXT PRIMARY KEY, meta TEXT NOT NULL, jpg BLOB, until INTEGER NOT NULL)').run();
    return run();
  }
}
async function shotState(env, placeId) {
  if (!env.GROWTH_DB) return null;
  return shotDb(env, 'SELECT meta, until FROM shot_state WHERE place_id = ? AND until > ?', [placeId, Date.now()], 'first');
}
async function queueShot(env, placeId) {
  if (!env.GROWTH_DB || !env.REPORTS || !shotId(placeId)) return;
  if (await shotState(env, placeId)) return; // have it, or it failed today
  if (await env.REPORTS.get(`shot/meta/${placeId}`)) return; // same, from before shot_state existed
  await shotDb(env, 'INSERT OR IGNORE INTO shot_queue (place_id, queued_at) VALUES (?, ?)', [placeId, Date.now()]);
}
async function shotKeyOk(env, request) {
  const got = new TextEncoder().encode(request.headers.get('X-Shot-Key') || '');
  const want = new TextEncoder().encode(env.SHOT_KEY || '');
  if (!want.length || got.length !== want.length) return false;
  return crypto.subtle.timingSafeEqual ? crypto.subtle.timingSafeEqual(got, want) : got.every((b, i) => b === want[i]);
}
async function shotStatus(env, placeId) {
  const row = await shotState(env, placeId);
  if (row) {
    try { return JSON.parse(row.meta); } catch (e) { console.error('[shot] bad meta', placeId, e); }
  }
  const meta = await env.REPORTS.get(`shot/meta/${placeId}`, 'json');
  if (meta) return meta;
  const q = env.GROWTH_DB ? await shotDb(env, 'SELECT queued_at FROM shot_queue WHERE place_id = ?', [placeId], 'first') : null;
  return q ? { status: 'pending', queuedAt: q.queued_at } : { status: 'none' };
}


// ── Clinic Radar (public, self-serve · radar.bookease.co/clinic/, Art 2026-11-28) ──
// /clinic/start makes a job; the cloud shooter (cf-radar-shooter) takes the clinic's Google Maps page, a real Maps search
// for "<type> <area>" 3 times and the website on a phone; the page (radar/clinic/) builds Template V1.0 from that.
// The report link carries a random 32-hex id (unguessable) and is noindex. Public Google data only.
const CLINIC_ID = /^[0-9a-f]{32}$/;
const CLINIC_REUSE_MS = 24 * 3600 * 1000; // the same clinic + search word within a day opens the same report
const CLINIC_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS clinic_job (id TEXT PRIMARY KEY, place_id TEXT NOT NULL, term TEXT NOT NULL, status TEXT NOT NULL,
     created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, base TEXT, result TEXT, error TEXT, tries INTEGER NOT NULL DEFAULT 0)`,
  'CREATE INDEX IF NOT EXISTS clinic_job_q ON clinic_job (status, created_at)',
];
async function clinicDb(env) { await env.GROWTH_DB.batch(CLINIC_SCHEMA.map((q) => env.GROWTH_DB.prepare(q))); return env.GROWTH_DB; }
/** What a patient types: the clinic type (from Google's type / Thai category / name) + the nearest area. */
function clinicWord(p) {
  const t = (p.types || []).join(' ');
  const s = `${(p.primaryTypeDisplayName && p.primaryTypeDisplayName.text) || ''} ${(p.displayName && p.displayName.text) || ''}`;
  if (/dent/.test(t) || /ทันต|ฟัน|dental/i.test(s)) return 'คลินิกทันตกรรม';
  if (/veterin/.test(t) || /สัตว|vet/i.test(s)) return 'คลินิกสัตว์';
  if (/physiotherap/.test(t) || /กายภาพ|physio/i.test(s)) return 'คลินิกกายภาพบำบัด';
  if (/ศัลยกรรม|plastic surgery/i.test(s)) return 'คลินิกศัลยกรรม';
  if (/skin_care|beauty/.test(t) || /ความงาม|ผิว|เสริมสวย|aesthetic|beauty|skin/i.test(s)) return 'คลินิกความงาม';
  return 'คลินิก';
}
function clinicArea(p) {
  if (p.location) {
    const here = { lat: p.location.latitude, lng: p.location.longitude };
    let best = null, bd = Infinity;
    for (const a of AREAS) { const d = metres(here, a); if (d < bd && d <= AREA_RADIUS_M) { best = a; bd = d; } }
    if (best) return best.name;
  }
  const pick = (k) => (p.addressComponents || []).find((c) => (c.types || []).includes(k));
  const c = pick('sublocality_level_1') || pick('locality') || pick('administrative_area_level_2') || pick('administrative_area_level_1');
  return c ? String(c.longText || c.shortText || '').replace(/^(เขต|อำเภอ|อ\.|แขวง|ตำบล|จังหวัด|จ\.)\s*/, '').trim() : '';
}
async function clinicStart(env, placeId, wanted, underCap) {
  const p = await google(env, `places/${encodeURIComponent(placeId)}?languageCode=th&regionCode=TH`,
    'id,displayName,formattedAddress,location,rating,userRatingCount,websiteUri,types,primaryTypeDisplayName,googleMapsUri,addressComponents,businessStatus');
  const area = clinicArea(p);
  const auto = `${clinicWord(p)}${area ? ` ${area}` : ''}`;
  const term = String(wanted || '').replace(/\s+/g, ' ').trim().slice(0, 60) || auto;
  const db = await clinicDb(env);
  const old = await db.prepare("SELECT id FROM clinic_job WHERE place_id = ? AND term = ? AND created_at > ? AND status != 'failed' ORDER BY created_at DESC LIMIT 1")
    .bind(placeId, term, Date.now() - CLINIC_REUSE_MS).first();
  if (old) return { id: old.id, reused: true };
  if (!(await underCap())) return { error: 'full_today' }; // only new reports use cloud browser time
  const id = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const base = { ...slim(p), autoTerm: auto, word: clinicWord(p), area, status: p.businessStatus || '' };
  await db.prepare('INSERT INTO clinic_job (id, place_id, term, status, created_at, updated_at, base) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(id, placeId, term, 'queued', Date.now(), Date.now(), JSON.stringify(base)).run();
  return { id };
}
async function clinicView(env, id) {
  const db = await clinicDb(env);
  const j = await db.prepare('SELECT * FROM clinic_job WHERE id = ?').bind(id).first();
  if (!j) return null;
  const out = { id: j.id, status: j.status, term: j.term, createdAt: j.created_at, base: JSON.parse(j.base || '{}') };
  if (j.status === 'ready') out.result = JSON.parse(j.result);
  if (j.status === 'queued' || j.status === 'running') {
    // A 'running' job not touched for 10 minutes is dead (the shooter releases it); do not count it as ahead.
    const a = await db.prepare("SELECT COUNT(*) n FROM clinic_job WHERE (status = 'queued' OR (status = 'running' AND updated_at > ?)) AND created_at < ?")
      .bind(Date.now() - 10 * 60_000, j.created_at).first();
    out.ahead = a ? a.n : 0;
  }
  return out;
}

// ── Clinic Radar SEO score (Art 2026-12-07: "add their SEO score") ──
// Google PageSpeed Insights (Lighthouse, mobile, SEO category) for the clinic's own website and the first 3 rivals in
// its Maps search that link a real website. Worked out once per report in the background (first view after 'ready')
// and kept 30 days in KV. A social page (Instagram, Facebook, LINE, TikTok) is not a website and is not scored.
const SEO_TTL = 30 * 24 * 3600;
const SOCIAL = /(?:^|[/.])(instagram|facebook|fb|line|lin|tiktok)\.(com|me|ee)\b/i;
function realSite(u) {
  if (!u || SOCIAL.test(u)) return '';
  try {
    const x = new URL(/^https?:/i.test(u) ? u : `https://${u}`);
    if (/(^|\.)google\.[a-z.]+$/.test(x.hostname)) { const q = x.searchParams.get('q') || x.searchParams.get('url'); return q ? realSite(q) : ''; }
    return x.href;
  } catch (e) { console.error('[seo] bad url', String(u).slice(0, 120), e && e.message); return ''; }
}
async function psiSeo(env, site) {
  const u = `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?category=SEO&strategy=mobile&url=${encodeURIComponent(site)}&key=${env.GOOGLE_PLACES_KEY}`;
  for (let i = 0; i < 3; i++) {
    const r = await fetch(u);
    if (r.ok) {
      const j = await r.json();
      const s = j.lighthouseResult && j.lighthouseResult.categories && j.lighthouseResult.categories.seo;
      if (s && s.score != null) return Math.round(s.score * 100);
      console.error('[seo] no score', site, JSON.stringify(j.lighthouseResult && j.lighthouseResult.runtimeError || {}).slice(0, 200));
      return null;
    }
    const t = (await r.text()).split(env.GOOGLE_PLACES_KEY).join('[key]').slice(0, 200);
    console.error('[seo] psi', r.status, site, t);
    if (r.status !== 429 && r.status < 500) return null;
    await new Promise((ok) => setTimeout(ok, 4000 * (i + 1)));
  }
  return null;
}
async function clinicSeoRun(env, id, v) {
  const key = `clinic/seo/${id}`;
  try {
    const r = v.result || {}, b = v.base || {};
    const own = (r.place && r.place.website) || b.website || '';
    const first = (r.search || []).find((s) => s.list) || { top: [] };
    const seen = new Set();
    // Maps search cards rarely show the website button, so ask Places for each of the first 5 rivals' website.
    const near = (first.top || []).filter((x) => x.id && x.id !== b.id).slice(0, 5);
    const sites = await Promise.all(near.map((x) => (x.web ? Promise.resolve(x.web)
      : google(env, `places/${encodeURIComponent(x.id)}`, 'websiteUri').then((d) => d.websiteUri || '')
        .catch((e) => { console.error('[seo] place', x.id, e && e.message); return ''; }))));
    const rivals = near.map((x, i) => ({ name: x.name, site: realSite(sites[i]) }))
      .filter((x) => { if (!x.site) return false; const h = new URL(x.site).hostname.replace(/^www\./, ''); if (seen.has(h)) return false; seen.add(h); return true; })
      .slice(0, 3);
    const mine = realSite(own);
    const [you, ...scores] = await Promise.all([mine ? psiSeo(env, mine) : null, ...rivals.map((x) => psiSeo(env, x.site))]);
    const others = rivals.map((x, i) => ({ name: x.name, score: scores[i] })).filter((x) => x.score != null);
    // Every PageSpeed call failed (quota, API off): keep nothing; the 5-minute pending mark stops a retry storm.
    if ((mine || rivals.length) && you == null && !others.length) {
      console.error('[seo] all PageSpeed calls failed, not saved (retry after 5 min)', id);
      return;
    }
    const out = { you, youNote: own && !mine ? (SOCIAL.test(own) ? 'ลิงก์บน Google ไม่ใช่เว็บ' : '') : mine && you == null ? 'วัดคะแนนไม่ได้' : '',
      others, checked: new Date().toISOString().slice(0, 10), source: 'PageSpeed Insights (Lighthouse) mobile' };
    await env.REPORTS.put(key, JSON.stringify(out), { expirationTtl: SEO_TTL });
    console.log('[seo] done', id, JSON.stringify({ you, others: others.length }));
  } catch (e) {
    console.error('[seo] run (retry after 5 min)', id, e && e.stack || e);
  }
}
/** Saved score, or start working it out (once) when the report is ready. */
async function clinicSeo(env, ctx, id) {
  const saved = await env.REPORTS.get(`clinic/seo/${id}`, 'json');
  if (saved) return saved;
  const v = await clinicView(env, id);
  if (!v) return null;
  if (v.status !== 'ready') return { pending: true };
  if (!(await env.REPORTS.get(`clinic/seo/${id}/pending`))) {
    await env.REPORTS.put(`clinic/seo/${id}/pending`, '1', { expirationTtl: 300 });
    ctx.waitUntil(clinicSeoRun(env, id, v));
  }
  return { pending: true };
}

/**
 * The clinic report's market part with the SAME search word and area as its rank (Art 2026-11-28: both rank methods
 * always use one word + one area). 9 points around the clinic, each searching the job's own term ("คลินิกความงาม
 * เพลินจิต"), and the search volume of the area named in that term (not the nearest landmark). Text Search IDs-only
 * is not billed. Saved per job, so it is worked out once.
 */
async function clinicPoints(env, url, id) {
  const key = `clinic/pts2/${id}`; // pts2: points carry lat/lng for the map
  const saved = await env.REPORTS.get(key, 'json');
  if (saved) return saved;
  const v = await clinicView(env, id);
  if (!v) return null;
  const b = v.base || {};
  if (b.lat == null || b.lng == null) return { error: 'no_location' };
  if (!(await underDailyCap(env, url, 'report'))) return { error: 'full_today' };
  const term = v.term;
  const label = (CATEGORIES.find((c) => term === c.label || term.startsWith(`${c.label} `)) || {}).label
    || ['คลินิกทันตกรรม', 'คลินิกกายภาพบำบัด', 'คลินิกศัลยกรรม', 'คลินิกสัตว์', 'คลินิก'].find((w) => term === w || term.startsWith(`${w} `)) || '';
  const cat = (CATEGORIES.find((c) => c.label === label) || { id: 'other' }).id;
  const areaName = label ? term.slice(label.length).trim() : '';
  const points = grid(b.lat, b.lng, SPACING_M);
  const lists = await Promise.all(points.map((pt) => rankedIds(env, term, pt)));
  const pts = points.map((pt, i) => { const at = lists[i].indexOf(b.id); return { rank: at === -1 ? null : at + 1, centre: pt.centre, lat: pt.lat, lng: pt.lng }; });
  const area = AREAS.find((a) => a.name === areaName);
  let volume = null;
  if (area) volume = pickedVolume({ id: cat, label }, area);
  else if (areaName) { const d = districtVolume(cat, areaName, label); if (d) volume = { kind: 'district', area: areaName, asOf: asOfFor(cat, label, d), total: d.total, rows: d.rows }; }
  const out = { term, word: label, area: areaName, category: cat, maxRank: PAGES * 20, spacingM: SPACING_M, points: pts, volume, checkedAt: new Date().toISOString() };
  try { await env.REPORTS.put(key, JSON.stringify(out), { expirationTtl: CACHE_SECONDS }); }
  catch (e) { console.error('[clinic] save points', id, e); }
  return out;
}

// ── handler ─────────────────────────────────────────────────────────

// ── clinic directory claim ──────────────────────────────────────────
// bookease.co/directory/clinic: "นี่คือคลินิกของฉัน" → one lead in Atiz One (POST /api/leads/capture).
// The capture secret lives only here (wrangler secret ATIZ_ONE_CAPTURE_SECRET), never in the page.
// Abuse guard: honeypot field, 5 claims per IP per day (KV), Thai or + phone numbers only.
const ATIZ_ONE_CAPTURE = 'https://one.atiz.com/api/leads/capture';
const CLAIM_PER_IP_DAY = 5;

export function normaliseThaiPhone(raw) {
  const d = String(raw || '').replace(/[^\d+]/g, '');
  if (/^\+\d{9,15}$/.test(d)) return d;
  if (/^0\d{8,9}$/.test(d)) return '+66' + d.slice(1);
  return null;
}

export async function directoryClaim(env, request, body) {
  if (String(body.website || '').trim()) return { status: 200, body: { ok: true } }; // honeypot: a bot filled it
  const clinicName = String(body.clinicName || '').trim().slice(0, 160);
  const clinicId = String(body.clinicId || '').trim().slice(0, 160);
  const contactName = String(body.contactName || '').trim().slice(0, 80);
  const phone = normaliseThaiPhone(body.phone);
  const role = ['owner', 'manager', 'staff'].includes(body.role) ? body.role : 'owner';
  // 'claim' = this is my clinic · 'logo-change' / 'logo-remove' = the logo we show is wrong or unwanted
  const kind = ['claim', 'logo-change', 'logo-remove'].includes(body.request) ? body.request : 'claim';
  if (!clinicName || !clinicId || !phone) return { status: 400, body: { error: 'missing_fields' } };
  if (!env.ATIZ_ONE_CAPTURE_SECRET) {
    console.error('[directory/claim] ATIZ_ONE_CAPTURE_SECRET is not set; refusing');
    return { status: 503, body: { error: 'not_configured' } };
  }
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const dayKey = `claim:ip:${ip}:${new Date().toISOString().slice(0, 10)}`;
  const used = Number((await env.REPORTS.get(dayKey)) || 0);
  if (used >= CLAIM_PER_IP_DAY) return { status: 429, body: { error: 'too_many' } };
  await env.REPORTS.put(dayKey, String(used + 1), { expirationTtl: 2 * 86400 });

  const roleTh = { owner: 'เจ้าของคลินิก', manager: 'ผู้จัดการ', staff: 'พนักงาน' }[role];
  const area = String(body.area || '').slice(0, 80);
  const page = String(body.page || '').slice(0, 200);
  const res = await fetch(ATIZ_ONE_CAPTURE, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-capture-secret': env.ATIZ_ONE_CAPTURE_SECRET },
    body: JSON.stringify({
      source: 'website', product: 'Dr.Ease', businessType: 'clinic', channelDetail: 'bookease-directory-claim',
      customerName: contactName || clinicName, phone,
      text: `${{ claim: 'อ้างสิทธิ์คลินิก', 'logo-change': 'ขอเปลี่ยนโลโก้', 'logo-remove': 'ขอเอาโลโก้ออก' }[kind]}ในไดเรกทอรี bookease: ${clinicName}${area ? ` (${area})` : ''} · ${roleTh} · https://bookease.co${page}`,
    }),
  });
  if (!res.ok) {
    console.error('[directory/claim] Atiz One answered', res.status, (await res.text()).slice(0, 300));
    return { status: 502, body: { error: 'lead_not_saved' } };
  }
  const saved = await res.json();
  await env.REPORTS.put(`claim:log:${Date.now()}:${clinicId}`, JSON.stringify({ clinicId, clinicName, area, role, kind, page, lead: saved.leadNumber || saved.lead_number || saved.id || null }),
    { expirationTtl: 180 * 86400 });
  return { status: 200, body: { ok: true } };
}

export { growthCard, growthFlex, growthLadder, lineWeekly, lineSignatureOk };

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get('Origin') || '';
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
    if (origin && !ALLOWED_ORIGINS.includes(origin)) return json({ error: 'origin_forbidden' }, 403, origin);
    if (!env.GOOGLE_PLACES_KEY) return json({ error: 'server_misconfigured' }, 500, origin);

    try {
      if (request.method === 'GET' && url.pathname === '/view') {
        const placeId = url.searchParams.get('p') || '';
        if (!/^[A-Za-z0-9_-]{10,200}$/.test(placeId)) return json({ error: 'bad_place_id' }, 400, origin);
        const q = url.searchParams;
        const saved = await loadReport(env, request.url,
          reportKey(placeId, catParam(q.get('c')), areaParam(q.get('a')), spacingParam(q.get('s'))));
        if (!saved || outdated(saved)) return json({ error: 'not_found' }, 404, origin);
        await queueShot(env, placeId).catch((e) => console.error('[shot] queue', e && e.stack || e));
        return json(withVolume(saved), 200, origin);
      }

      // A shop's Google photo, fetched server-side so the key never reaches the page. Only Places photo names.
      if (request.method === 'GET' && url.pathname === '/photo') {
        const name = url.searchParams.get('name') || '';
        if (!/^places\/[A-Za-z0-9_-]{10,200}\/photos\/[A-Za-z0-9_-]{10,1500}$/.test(name)) return json({ error: 'bad_photo' }, 400, origin);
        const w = Math.min(Math.max(parseInt(url.searchParams.get('w') || '800', 10) || 800, 200), 1600);
        const res = await fetch(`${PLACES}/${name}/media?maxWidthPx=${w}&key=${env.GOOGLE_PLACES_KEY}`, { cf: { cacheTtl: 86400, cacheEverything: true } });
        if (!res.ok) { console.error('[maps-report] photo', res.status, name.slice(0, 80)); return json({ error: 'photo_unavailable' }, 502, origin); }
        return new Response(res.body, { headers: { ...cors(origin), 'Content-Type': res.headers.get('Content-Type') || 'image/jpeg', 'Cache-Control': 'public, max-age=86400' } });
      }


      // Clinic Radar: status + report data (polled by the page), and its pictures.
      if (request.method === 'GET' && url.pathname === '/clinic/view') {
        const id = url.searchParams.get('id') || '';
        if (!CLINIC_ID.test(id)) return json({ error: 'bad_id' }, 400, origin);
        const v = await clinicView(env, id);
        return v ? json(v, 200, origin, { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }) : json({ error: 'not_found' }, 404, origin);
      }
      if (request.method === 'GET' && url.pathname === '/clinic/seo') {
        const id = url.searchParams.get('id') || '';
        if (!CLINIC_ID.test(id)) return json({ error: 'bad_id' }, 400, origin);
        const out = await clinicSeo(env, ctx, id);
        return out ? json(out, 200, origin, { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }) : json({ error: 'not_found' }, 404, origin);
      }
      if (request.method === 'GET' && url.pathname === '/clinic/points') {
        const id = url.searchParams.get('id') || '';
        if (!CLINIC_ID.test(id)) return json({ error: 'bad_id' }, 400, origin);
        const out = await clinicPoints(env, request.url, id);
        if (!out) return json({ error: 'not_found' }, 404, origin);
        return json(out, out.error === 'full_today' ? 429 : out.error ? 400 : 200, origin, { 'X-Robots-Tag': 'noindex' });
      }
      if (request.method === 'GET' && url.pathname === '/clinic/img') {
        const id = url.searchParams.get('id') || '', n = url.searchParams.get('n') || '';
        if (!CLINIC_ID.test(id) || !/^(page|head|rows|claim|search|me|own|phone|report)\.jpg$/.test(n)) return json({ error: 'bad_id' }, 400, origin);
        const img = await env.REPORTS.get(`clinic/img/${id}/${n}`, 'arrayBuffer');
        if (!img) return json({ error: 'not_found' }, 404, origin);
        return new Response(img, { headers: { ...cors(origin), 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400', 'X-Robots-Tag': 'noindex' } });
      }

      // BookEase Growth weekly report data for one tracked shop (read-only).
      if (request.method === 'GET' && url.pathname === '/growth') {
        const id = gid(url.searchParams.get('p'));
        if (!id) return json({ error: 'bad_place_id' }, 400, origin);
        const data = await growthData(env, id);
        return data ? json(data, 200, origin) : json({ error: 'not_tracked' }, 404, origin);
      }

      // The weekly card as a LINE flex message (what the bot will push; paste into LINE Flex Simulator to preview).
      if (request.method === 'GET' && url.pathname === '/growth/flex') {
        const id = gid(url.searchParams.get('p'));
        if (!id) return json({ error: 'bad_place_id' }, 400, origin);
        const data = await growthData(env, id);
        return data ? json(growthFlex(data.card), 200, origin) : json({ error: 'not_tracked' }, 404, origin);
      }

      // LINE OA @bookease webhook: the owner links the weekly card by sending "เชื่อมรายงาน <placeId>" (prefilled link
      // from the staff page). Every other message is left alone for the team. Off until LINE_CHANNEL_SECRET is set.
      if (request.method === 'POST' && url.pathname === '/line/webhook') {
        if (!env.LINE_CHANNEL_SECRET) return json({ error: 'line_off' }, 503, origin);
        const raw = await request.text();
        if (!(await lineSignatureOk(env.LINE_CHANNEL_SECRET, raw, request.headers.get('x-line-signature') || ''))) return json({ error: 'bad_signature' }, 401, origin);
        let events = [];
        try { events = JSON.parse(raw).events || []; } catch (e) { console.error('[line] bad body', e); return json({ error: 'invalid_json' }, 400, origin); }
        for (const ev of events) {
          try { await lineEvent(env, ev); } catch (e) { console.error('[line] event', e && e.stack || e); }
        }
        return json({ ok: true }, 200, origin);
      }

      // The shop's real Google Maps picture: status + list (page), the image itself, and the iMac's queue/upload.
      if (request.method === 'GET' && url.pathname === '/shot') {
        const id = shotId(url.searchParams.get('p'));
        if (!id) return json({ error: 'bad_place_id' }, 400, origin);
        return json(await shotStatus(env, id), 200, origin, { 'Cache-Control': 'no-store' });
      }
      if (request.method === 'GET' && url.pathname === '/shot/img') {
        const id = shotId(url.searchParams.get('p'));
        if (!id) return json({ error: 'bad_place_id' }, 400, origin);
        const row = env.GROWTH_DB ? await shotDb(env, 'SELECT jpg FROM shot_state WHERE place_id = ? AND until > ? AND jpg IS NOT NULL', [id, Date.now()], 'first') : null;
        const img = row && row.jpg ? new Uint8Array(row.jpg) : await env.REPORTS.get(`shot/img/${id}`, 'arrayBuffer');
        if (!img) return json({ error: 'not_found' }, 404, origin);
        return new Response(img, { headers: { ...cors(origin), 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=3600' } });
      }
      if (url.pathname === '/shot/queue' || url.pathname === '/shot/upload' || url.pathname === '/shot/fail') {
        if (!(await shotKeyOk(env, request))) return json({ error: 'unauthorized' }, 401, origin);
        if (request.method === 'GET' && url.pathname === '/shot/queue') {
          const r = await shotDb(env, 'SELECT place_id, queued_at FROM shot_queue ORDER BY queued_at LIMIT 20', [], 'all');
          return json({ queue: (r.results || []).map((x) => ({ id: x.place_id, queuedAt: x.queued_at })) }, 200, origin);
        }
        if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, origin);
        let b;
        try { b = await request.json(); } catch { return json({ error: 'invalid_json' }, 400, origin); }
        const id = shotId(String(b.id || ''));
        if (!id) return json({ error: 'bad_place_id' }, 400, origin);
        if (url.pathname === '/shot/upload') {
          const jpg = Uint8Array.from(atob(String(b.jpg || '')), (c) => c.charCodeAt(0));
          if (jpg.length < 2000 || jpg[0] !== 0xFF || jpg[1] !== 0xD8) return json({ error: 'not_a_jpeg' }, 400, origin);
          const marks = (Array.isArray(b.marks) ? b.marks : []).slice(0, 6).map((m, i) => ({ n: i + 1, kind: String(m.kind || '').slice(0, 10), text: String(m.text || '').slice(0, 120) }));
          const meta = { status: 'ready', date: String(b.date || '').slice(0, 10), name: String(b.name || '').slice(0, 160), marks };
          await env.REPORTS.put(`shot/img/${id}`, jpg, { expirationTtl: SHOT_TTL });
          await env.REPORTS.put(`shot/meta/${id}`, JSON.stringify(meta), { expirationTtl: SHOT_TTL });
          await shotDb(env, 'INSERT OR REPLACE INTO shot_state (place_id, meta, jpg, until) VALUES (?, ?, ?, ?)', [id, JSON.stringify(meta), jpg.buffer, Date.now() + SHOT_TTL * 1000]);
        } else {
          await env.REPORTS.put(`shot/meta/${id}`, JSON.stringify({ status: 'none' }), { expirationTtl: SHOT_FAIL_TTL });
          await shotDb(env, 'INSERT OR REPLACE INTO shot_state (place_id, meta, jpg, until) VALUES (?, ?, NULL, ?)', [id, JSON.stringify({ status: 'none' }), Date.now() + SHOT_FAIL_TTL * 1000]);
          console.error('[shot] failed', id, String(b.why || '').slice(0, 200));
        }
        // State first, then the queue row: a page polling in between sees "pending" or the result, never "none".
        await shotDb(env, 'DELETE FROM shot_queue WHERE place_id = ?', [id]);
        await shotDb(env, 'DELETE FROM shot_state WHERE until < ?', [Date.now()]);
        return json({ ok: true }, 200, origin);
      }

      if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, origin);
      let body;
      try { body = await request.json(); } catch { return json({ error: 'invalid_json' }, 400, origin); }

      // A view or a tap on call / map / web… (sendBeacon from our pages). Counts tracked shops only.
      if (url.pathname === '/directory/claim') {
        const out = await directoryClaim(env, request, body);
        return json(out.body, out.status, origin);
      }

      if (url.pathname === '/hit') {
        const out = await growthHit(env, body);
        return json(out, out.error ? 400 : 200, origin);
      }

      // Take this week's rank check now. Safe without a login: only tracked shops that are due, once a week.
      // Team registration of BookEase Growth shops, from the bookease.co admin (its CMS login is the only key:
      // the worker asks atizrail whether the token is a live CMS session). Billing stays in g/billing/<id>,
      // never in g/shop, because the public report page returns g/shop to the browser.
      if (url.pathname === '/growth/admin/list' || url.pathname === '/growth/admin/save') {
        if (!(await isCmsAdmin(String(body.token || '')))) return json({ error: 'unauthorized' }, 401, origin);
        if (url.pathname === '/growth/admin/list') {
          const index = (await gIndex(env)).filter((x) => x.kind === 'shop');
          const rows = await Promise.all(index.map(async ({ id }) => {
            const [shop, billing, hist, log, plan] = await Promise.all(['shop', 'billing', 'hist', 'log', 'plan']
              .map((k) => env.REPORTS.get(`g/${k}/${id}`, 'json')));
            const h = hist || [];
            const ring = (snap, m) => { const r = snap && (snap.spacings || []).find((x) => x.m === m); return r ? r.top3 : null; };
            return { id, shop, billing, first: h[0] ? { at: h[0].at, near: ring(h[0], 500), wide: ring(h[0], 2000) } : null,
              last: h.length ? { at: h[h.length - 1].at, near: ring(h[h.length - 1], 500), wide: ring(h[h.length - 1], 2000),
                rating: h[h.length - 1].rating, reviews: h[h.length - 1].reviews } : null,
              checks: h.length, workDone: (log || []).length, lastWork: (log || []).length ? log[log.length - 1].at : null,
              planned: (plan || []).filter((x) => !x.done).length };
          }));
          return json({ rows }, 200, origin);
        }
        const id = gid(String(body.placeId || ''));
        if (!id) return json({ error: 'bad_place_id' }, 400, origin);
        const name = String(body.name || '').trim().slice(0, 120);
        const word = String(body.word || '').trim().slice(0, 60);
        const cat = word ? 'other' : String(body.cat || '');
        if (!name) return json({ error: 'name_required' }, 400, origin);
        if (!['salon', 'massage', 'barber', 'nail', 'clinic', 'tattoo', 'other'].includes(cat)) return json({ error: 'bad_cat' }, 400, origin);
        const plan = String(body.plan || '');
        if (!['basic', 'custom', 'premium'].includes(plan)) return json({ error: 'bad_plan' }, 400, origin);
        const price = Math.round(Number(body.priceTHB));
        if (!Number.isFinite(price) || price < 0 || price > 1000000) return json({ error: 'bad_price' }, 400, origin);
        const period = body.period === 'yearly' ? 'yearly' : 'monthly';
        const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
        const text = (v, n) => String(v || '').trim().slice(0, n);
        const old = (await env.REPORTS.get(`g/shop/${id}`, 'json')) || {};
        const shop = { ...old, id, kind: 'shop', name, cat, word: cat === 'other' ? word : undefined,
          area: text(body.area, 40) || old.area || '', since: old.since || day(body.since) || bkkDay(),
          buildings: old.buildings || [], active: body.active !== false };
        const oldBilling = (await env.REPORTS.get(`g/billing/${id}`, 'json')) || {};
        const billing = { ...oldBilling, id, plan, priceTHB: price, period, paidAt: day(body.paidAt),
          receipt: text(body.receipt, 64), paymentVerified: Boolean(body.paymentVerified) && Boolean(text(body.receipt, 64)),
          gbpManager: Boolean(body.gbpManager), contact: text(body.contact, 120), note: text(body.note, 300),
          updatedAt: new Date().toISOString() };
        await env.REPORTS.put(`g/shop/${id}`, JSON.stringify(shop));
        await env.REPORTS.put(`g/billing/${id}`, JSON.stringify(billing));
        const index = await gIndex(env);
        if (!index.some((x) => x.id === id)) await env.REPORTS.put('g/index', JSON.stringify([...index, { id, kind: 'shop' }]));
        return json({ ok: true, shop, billing }, 200, origin);
      }

      if (url.pathname === '/growth/snap') {
        const id = gid(String(body.p || ''));
        if (!id) return json({ error: 'bad_place_id' }, 400, origin);
        const cfg = await growthDue(env, id);
        if (!cfg) return json({ error: 'not_due' }, 409, origin);
        const snap = await growthRun(env, cfg);
        return json(snap, snap.skipped ? 409 : 200, origin);
      }


      if (url.pathname === '/clinic/start') {
        const placeId = String(body.placeId || '');
        if (!/^[A-Za-z0-9_-]{10,200}$/.test(placeId)) return json({ error: 'bad_place_id' }, 400, origin);
        if (!env.GROWTH_DB) return json({ error: 'server_misconfigured' }, 500, origin);
        const out = await clinicStart(env, placeId, body.term, () => underDailyCap(env, request.url, 'clinic'));
        return json(out, out.error ? 429 : 200, origin);
      }

      if (url.pathname === '/find') {
        if (!(await underDailyCap(env, request.url, 'find'))) return json({ error: 'full_today' }, 429, origin);
        const out = await find(env, body.q);
        return json(out, out.error ? 400 : 200, origin);
      }

      // Building registry (see bldEnsure). get: by code (bookease.co/r/<code>) or by building (the menu tool).
      if (url.pathname === '/building/get') {
        if (!env.REPORTS) return json({ error: 'server_misconfigured' }, 500, origin);
        const code = String(body.code || '').trim().toLowerCase(), b = String(body.b || '');
        const rec = code ? await bldGet(env, code) : PLACE_ID.test(b) ? await bldByPlace(env, b) : null;
        return rec ? json(bldPublic(rec), 200, origin) : json({ error: 'not_found' }, 404, origin);
      }
      // save: the shops printed on the paper and their photos. Creates the record (and its code) on first save.
      if (url.pathname === '/building/save') {
        if (!env.REPORTS) return json({ error: 'server_misconfigured' }, 500, origin);
        const b = String(body.b || '');
        if (!PLACE_ID.test(b)) return json({ error: 'bad_place_id' }, 400, origin);
        if (!(await bldByPlace(env, b)) && !(await underDailyCap(env, request.url, 'find'))) return json({ error: 'full_today' }, 429, origin);
        const rec = await bldEnsure(env, b);
        if (!rec) return json({ error: 'not_found' }, 404, origin);
        if (Array.isArray(body.picks)) rec.picks = [...new Set(body.picks.map(String).filter((id) => PLACE_ID.test(id)))].slice(0, 30);
        if (body.photos && typeof body.photos === 'object') {
          const photos = {};
          rec.picks.forEach((id) => {
            const n = String(body.photos[id] || '');
            if (PHOTO_NAME.test(n) && n.startsWith(`places/${id}/`)) photos[id] = n;
          });
          rec.photos = photos;
        }
        if (body.name !== undefined) rec.name = bldShortName(rec.gname || rec.name, body.name);
        rec.updatedAt = new Date().toISOString();
        await env.REPORTS.put(`bld/code/${rec.code}`, JSON.stringify(rec));
        await env.REPORTS.delete(`dir/v4/${b}`); // the phone page shows the new paper shops at once
        return json(bldPublic(rec), 200, origin);
      }

      // Shops of one Google type around a point (for a building's service menu). Read-only.
      // Every service shop within 1 km of a building, for the bookease.co Nearby Services page (/r/<code>).
      // One Google pass per building per day (cached in KV): the page is a daily picture, not a live one.
      if (url.pathname === '/directory') {
        const b = String(body.b || '');
        if (!/^[A-Za-z0-9_-]{10,200}$/.test(b)) return json({ error: 'bad_place_id' }, 400, origin);
        const key = `dir/v4/${b}`;
        const cached = env.REPORTS ? await env.REPORTS.get(key, 'json') : null;
        if (cached) return json(cached, 200, origin);
        if (!(await underDailyCap(env, request.url, 'find'))) return json({ error: 'full_today' }, 429, origin);
        const place = await google(env, `places/${encodeURIComponent(b)}?languageCode=th&regionCode=TH`, 'id,displayName,location');
        if (!place || !place.location) return json({ error: 'not_found' }, 404, origin);
        const lat = place.location.latitude, lng = place.location.longitude;
        const TYPES = [['massage', 'spa'], ['hair_salon'], ['barber_shop'], ['nail_salon'], ['beauty_salon', 'beautician'],
          ['skin_care_clinic'], ['dental_clinic'], ['physiotherapist'], ['gym', 'fitness_center', 'yoga_studio'], ['laundry']];
        // Radius: 1 km; a quiet area with fewer than 8 good shops widens to 3 km, then 5 km, and stops there
        // (Art 2026-11-21: "ล็อคไว้ที่แค่ 5 กิโลเมตร" — farther is a drive, not "ร้านดีใกล้ตัว"; a farther shop a
        // hotel wants is put on its paper, and paper shops are always listed below).
        const RADII = [1000, 3000, 5000], ENOUGH = 8;
        const good = (p) => (p.userRatingCount || 0) >= 5 && (p.rating || 0) >= 4 && p.businessStatus !== 'CLOSED_PERMANENTLY';
        let failed = 0, lists = [], radius = RADII[0];
        for (radius of RADII) {
          failed = 0;
          lists = await Promise.all(TYPES.map((types) => google(env, 'places:searchNearby',
            'places.id,places.displayName,places.location,places.googleMapsUri,places.rating,places.userRatingCount,places.businessStatus,places.primaryType,places.types,places.photos,places.nationalPhoneNumber',
            { includedTypes: types, maxResultCount: 20, rankPreference: 'DISTANCE', languageCode: 'th', regionCode: 'TH',
              locationRestriction: { circle: { center: { latitude: lat, longitude: lng }, radius } } })
            .catch((e) => { console.error('[directory] nearby', types.join(','), radius, e); failed += 1; return { places: [] }; })));
          const ids = new Set();
          lists.forEach((r) => (r.places || []).forEach((p) => { if (p.id !== b && good(p)) ids.add(p.id); }));
          if (ids.size >= ENOUGH) break;
        }
        const seen = new Map();
        lists.forEach((r, i) => (r.places || []).forEach((p) => {
          if (p.id === b || seen.has(p.id) || p.businessStatus === 'CLOSED_PERMANENTLY') return;
          const s2 = slim(p);
          const x = (s2.lng - lng) * 111320 * Math.cos(lat * Math.PI / 180), y = (s2.lat - lat) * 110540;
          seen.set(p.id, { id: s2.id, name: s2.name, rating: s2.rating, reviews: s2.reviews, mapsUrl: s2.mapsUrl,
            phone: p.nationalPhoneNumber || '', primaryType: p.primaryType || '', types: (p.types || []).slice(0, 8), group: i,
            photo: ((p.photos || [])[0] || {}).name || '', m: Math.round(Math.hypot(x, y)) });
        }));
        // The shops printed on the building's paper (registry picks) are always on its phone page, even when they
        // are beyond 1 km or crowded out of Google's 20 nearest of their type (41 Suite: 7 of its 8 bookable shops).
        const rec = env.REPORTS ? await bldByPlace(env, b) : null;
        const missing = ((rec && rec.picks) || []).filter((id) => PLACE_ID.test(id) && !seen.has(id) && id !== b).slice(0, 20);
        const extra = await Promise.all(missing.map((id) => google(env, `places/${encodeURIComponent(id)}?languageCode=th&regionCode=TH`,
          'id,displayName,location,googleMapsUri,rating,userRatingCount,businessStatus,primaryType,types,photos,nationalPhoneNumber', null)
          .catch((e) => { console.error('[directory] pick', id, e); failed += 1; return null; })));
        extra.filter((p) => p && p.location && p.businessStatus !== 'CLOSED_PERMANENTLY').forEach((p) => {
          const s2 = slim(p);
          const x = (s2.lng - lng) * 111320 * Math.cos(lat * Math.PI / 180), y = (s2.lat - lat) * 110540;
          seen.set(p.id, { id: s2.id, name: s2.name, rating: s2.rating, reviews: s2.reviews, mapsUrl: s2.mapsUrl,
            phone: p.nationalPhoneNumber || '', primaryType: p.primaryType || '', types: (p.types || []).slice(0, 8), pick: true,
            photo: ((p.photos || [])[0] || {}).name || '', m: Math.round(Math.hypot(x, y)) });
        });
        const out = { building: { id: b, name: (place.displayName && place.displayName.text) || '', lat, lng },
          radius, shops: [...seen.values()], at: new Date().toISOString() };
        // A partial answer is served but not cached, so tomorrow's visitors do not inherit a missing group.
        if (env.REPORTS && !failed) await env.REPORTS.put(key, JSON.stringify(out), { expirationTtl: 86400 });
        return json(out, 200, origin);
      }

      if (url.pathname === '/nearby') {
        const lat = Number(body.lat), lng = Number(body.lng), type = String(body.type || '');
        const types = type.split(',').map((t) => t.trim()).filter(Boolean);
        const radius = Math.min(Math.max(Number(body.radius) || 1000, 100), 2000);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || !types.length || types.length > 6 || !types.every((t) => /^[a-z_]{3,40}$/.test(t))) return json({ error: 'bad_request' }, 400, origin);
        if (!(await underDailyCap(env, request.url, 'find'))) return json({ error: 'full_today' }, 429, origin);
        const r = await google(env, 'places:searchNearby',
          'places.id,places.displayName,places.formattedAddress,places.location,places.googleMapsUri,places.rating,places.userRatingCount,places.websiteUri,places.businessStatus,places.primaryType,places.photos',
          { includedTypes: types, maxResultCount: 20, rankPreference: 'DISTANCE', languageCode: 'th', regionCode: 'TH',
            locationRestriction: { circle: { center: { latitude: lat, longitude: lng }, radius } } });
        return json({ places: (r.places || []).filter((p) => p.businessStatus !== 'CLOSED_PERMANENTLY')
          .map((p) => ({ ...slim(p), primaryType: p.primaryType || '', photo: ((p.photos || [])[0] || {}).name || '' })) }, 200, origin);
      }

      // One shop's public Google profile, for the free listing and the Google Maps check (read-only).
      if (url.pathname === '/place') {
        const placeId = String(body.placeId || '');
        if (!/^[A-Za-z0-9_-]{10,200}$/.test(placeId)) return json({ error: 'bad_place_id' }, 400, origin);
        if (!(await underDailyCap(env, request.url, 'find'))) return json({ error: 'full_today' }, 429, origin);
        const p = await google(env, `places/${encodeURIComponent(placeId)}?languageCode=th&regionCode=TH`,
          'id,displayName,formattedAddress,location,googleMapsUri,rating,userRatingCount,websiteUri,nationalPhoneNumber,'
          + 'regularOpeningHours.weekdayDescriptions,types,primaryTypeDisplayName,businessStatus,photos,editorialSummary,reviews');
        return json({
          photos: (p.photos || []).slice(0, 10).map((ph) => ({
            name: ph.name, w: ph.widthPx, h: ph.heightPx,
            by: ((ph.authorAttributions || [])[0] || {}).displayName || '',
          })),
          reviewList: (p.reviews || []).map((r) => ({
            rating: r.rating, text: (r.text && r.text.text) || (r.originalText && r.originalText.text) || '',
            by: (r.authorAttribution && r.authorAttribution.displayName) || '', when: r.relativePublishTimeDescription || '',
          })).filter((r) => r.text),
          ...slim(p),
          phone: p.nationalPhoneNumber || '',
          hours: (p.regularOpeningHours && p.regularOpeningHours.weekdayDescriptions) || [],
          types: p.types || [],
          primaryType: (p.primaryTypeDisplayName && p.primaryTypeDisplayName.text) || '',
          status: p.businessStatus || '',
          photoCount: (p.photos || []).length,
          summary: (p.editorialSummary && p.editorialSummary.text) || '',
        }, 200, origin);
      }

      if (url.pathname === '/report') {
        const placeId = String(body.placeId || '');
        const cat = catParam(String(body.cat || ''));
        const area = areaParam(String(body.area || ''));
        const spacing = spacingParam(body.spacing);
        if (!/^[A-Za-z0-9_-]{10,200}$/.test(placeId)) return json({ error: 'bad_place_id' }, 400, origin);
        const key = reportKey(placeId, cat, area, spacing);
        const old = await loadReport(env, request.url, key);
        // Ask for the shop's Google Maps picture before answering, so the page's first /shot call already sees "pending".
        await queueShot(env, placeId).catch((e) => console.error('[shot] queue', e && e.stack || e));
        if (old && !outdated(old) && Date.now() - Date.parse(old.checkedAt) < FRESH_SECONDS * 1000) return json({ ...withVolume(old), cached: true }, 200, origin);
        if (!(await underDailyCap(env, request.url, 'report'))) return json({ error: 'full_today' }, 429, origin);
        const report = await buildReport(env, placeId, cat, area, spacing);
        if (report.error) return json(report, 400, origin);
        // Save under the key that was asked for, and under the shop type it resolved to, so a link that
        // carries &c=<type> and one that does not both open the same report.
        const keys = [key];
        if (report.category.id !== 'other' && report.category.id !== cat) keys.push(reportKey(placeId, report.category.id, area, spacing));
        // Saved before answering (about 0.1 s) so the link works the moment the report is on screen.
        await saveReport(env, request.url, keys, report);
        return json(report, 200, origin);
      }

      return json({ error: 'not_found' }, 404, origin);
    } catch (err) {
      console.error('[maps-report]', url.pathname, err && err.stack || err);
      const quota = err && err.status === 429;
      return json({ error: quota ? 'google_quota' : 'upstream_failed' }, quota ? 429 : 502, origin);
    }
  },

  async scheduled(event, env, ctx) {
    if (!env.GOOGLE_PLACES_KEY || !env.REPORTS) { console.error('[growth] tick: missing key or KV'); return; }
    ctx.waitUntil(growthTick(env).catch((e) => console.error('[growth] tick failed', e && e.stack || e)));
  },
};
