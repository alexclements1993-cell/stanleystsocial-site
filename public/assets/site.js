// Stanley St. Social: small site behaviours and analytics events.
// Events go to whichever analytics is switched on in site-config.json (Plausible or Google Analytics).
(function () {
  function track(name, props) {
    try {
      if (window.plausible) window.plausible(name, { props: props || {} });
      if (window.gtag) window.gtag('event', name.toLowerCase().replace(/\s+/g, '_'), props || {});
    } catch (e) { /* analytics must never break the page */ }
  }
  window.ssTrack = track;

  // Clicks on anything marked data-event (listen buttons, platform links, register interest).
  document.addEventListener('click', function (ev) {
    var el = ev.target.closest && ev.target.closest('[data-event]');
    if (!el) return;
    var props = {};
    Object.keys(el.dataset).forEach(function (k) { if (k !== 'event') props[k] = el.dataset[k]; });
    track(el.dataset.event, props);
    // "Register interest" buttons tick the matching box in the signup form.
    if (el.dataset.interest) {
      var box = document.querySelector('#join input[value="' + el.dataset.interest + '"]');
      if (box) box.checked = true;
    }
  });

  // Cookie choice (only on the page when Google Analytics is switched on).
  var banner = document.getElementById('consent');
  if (banner) {
    var choice = null;
    try { choice = localStorage.getItem('ss-consent'); } catch (e) {}
    if (!choice) banner.hidden = false;
    banner.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-consent]');
      if (!b) return;
      var yes = b.dataset.consent === 'yes';
      try { localStorage.setItem('ss-consent', yes ? 'yes' : 'no'); } catch (e) {}
      if (window.gtag) window.gtag('consent', 'update', { analytics_storage: yes ? 'granted' : 'denied' });
      banner.hidden = true;
    });
  }

  // Signup form: record the signup (not the email) before Netlify takes the post.
  var form = document.querySelector('form[name="join"]');
  if (form) form.addEventListener('submit', function () {
    var picks = Array.prototype.map.call(form.querySelectorAll('input[name="interest"]:checked'), function (b) { return b.value; });
    track('Signup', { interest: picks.join(', ') || 'none' });
  });
})();
