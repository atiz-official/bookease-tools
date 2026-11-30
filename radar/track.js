// Radar tracking: one file every Radar page loads (atiz-ops TRACKING.md, Art approved 2026-11-30).
// Two tags, as the rule says: GA4 of BookEase (G-V2WN3XHJ7P) + Atiz One tracking.js (data lands in Atiz One).
// Event names come from TRACKING.md §3: page_view (automatic) · line_click · view_offer · begin_checkout.
// purchase is sent by the server only (Atiz Rail, once real payment is on), never from here.
// Never put a phone, name, email or tax ID in an event: shop_id (Google place id) only.
//
//   <script src="track.js" data-product="bookease" data-page="report"></script>
//   radarTrack('view_offer', { shop_id, value: 1290, currency: 'THB' });
//   location.href = radarTrack.line(url);  // a LINE link opened from code, not by a tapped <a>
(function () {
  var GA = 'G-V2WN3XHJ7P';
  var me = document.currentScript;
  var product = (me && me.getAttribute('data-product')) || 'bookease';
  var page = (me && me.getAttribute('data-page')) || location.pathname;
  var queue = [];

  // Don't count our own robots (the report-image shooter) or the team's own visits.
  var staff = false;
  try { staff = localStorage.getItem('bookease-staff') === '1' || /[?&]staff\b/.test(location.search); }
  catch (e) { console.error('[radar-track] storage', e); }
  var off = navigator.webdriver === true || staff;

  // A LINE OA link → which product it belongs to (Clinic → @drease, shop → @bookease; Art 2026-11-28).
  var isContact = function (href) { return /line\.me\/R\/(oaMessage|ti\/p)\//i.test(href || ''); };
  var productOf = function (href) { return /@drease|%40drease/i.test(href || '') ? 'drease' : product; };

  function send(name, params) {
    var p = Object.assign({ product: product, page: page }, params || {});
    if (off) return;
    try { window.gtag('event', name, p); } catch (e) { console.error('[radar-track] ga4', e); }
    if (window.AtizTrack) window.AtizTrack.trackEvent(name, p); else queue.push([name, p]);
  }

  window.radarTrack = send;
  // For LINE links opened from code: stamp the visitor's source code (Atiz One reads it in the chat) and count the click.
  window.radarTrack.line = function (url) {
    var out = url;
    if (!off && window.AtizTrack && /oaMessage/.test(url)) {
      try { out = window.AtizTrack.lineUrlWithSource(url); } catch (e) { console.error('[radar-track] stamp', e); }
    }
    send('line_click', { product: productOf(url), via: 'code' });
    return out;
  };

  if (off) return;

  window.dataLayer = window.dataLayer || [];
  window.gtag = function () { window.dataLayer.push(arguments); };
  window.gtag('js', new Date());
  window.gtag('config', GA, { product: product, page_group: 'radar-' + page });

  var add = function (src, attrs, onload) {
    var s = document.createElement('script');
    s.async = true; s.src = src;
    Object.keys(attrs).forEach(function (k) { s.setAttribute(k, attrs[k]); });
    if (onload) s.onload = onload;
    s.onerror = function () { console.error('[radar-track] could not load', src); };
    document.head.appendChild(s);
  };
  add('https://www.googletagmanager.com/gtag/js?id=' + GA, {});
  // tracking.js counts the page view, keeps the first-touch source and stamps the source onto tapped oaMessage links.
  add('https://one.atiz.com/tracking.js', { 'data-product': product === 'drease' ? 'Dr.Ease AI' : 'BookEase' }, function () {
    var q = queue; queue = [];
    q.forEach(function (x) { window.AtizTrack.trackEvent(x[0], x[1]); });
  });

  // Tapped LINE contact links → GA4 line_click. (Atiz One gets its own line-click from tracking.js.)
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a');
    if (!a || !isContact(a.href)) return;
    try { window.gtag('event', 'line_click', { product: productOf(a.href), page: page }); }
    catch (err) { console.error('[radar-track] ga4 line_click', err); }
  }, true);
})();
