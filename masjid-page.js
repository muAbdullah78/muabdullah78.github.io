// The public masjid page at /m/<id>: what a WhatsApp share link or a poster QR
// opens for someone without the app. Also prints an A4 jamaat timetable
// (?print=timetable), a monthly hisab sheet (?print=hisab&month=YYYY-MM) and
// the Ramadan sehri and iftar timetable (?print=ramadan).
//
// Everything a caretaker typed is inserted as text (textContent), never as
// HTML, so a masjid name cannot inject script into this page.
(function () {
  'use strict';
  var cfg = window.MASJID || {};
  var app = document.getElementById('app');
  var match = location.pathname.match(/\/m\/([0-9a-f-]{36})\/?$/i);
  var params = new URLSearchParams(location.search);
  var print = params.get('print');
  var month = params.get('month');
  if (month && !/^\d{4}-\d{2}$/.test(month)) month = null;

  // ---- tiny DOM helpers ---------------------------------------------------
  function el(tag, props) {
    var node = document.createElement(tag);
    if (props) {
      Object.keys(props).forEach(function (k) {
        if (k === 'text') node.textContent = props[k];
        else if (k === 'class') node.className = props[k];
        else node.setAttribute(k, props[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c == null || c === false) continue;
      node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return node;
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  function fmtTime(v) {
    var m = /^(\d{1,2}):(\d{2})/.exec(v || '');
    if (!m) return 'Not set';
    var h = +m[1], period = h < 12 ? 'AM' : 'PM';
    h = h % 12 === 0 ? 12 : h % 12;
    return h + ':' + m[2] + ' ' + period;
  }
  function pkr(n) {
    return 'Rs ' + Math.round(Number(n) || 0).toLocaleString('en-PK');
  }
  function monthLabel(iso) {
    var d = new Date(iso + (iso.length === 10 ? 'T00:00:00' : ''));
    return d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  }
  function dateLabel(iso) {
    return new Date(iso).toLocaleDateString('en-GB', {
      day: 'numeric', month: 'long', year: 'numeric' });
  }
  function daysSince(iso) {
    return Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  }
  function ago(iso) {
    var d = daysSince(iso);
    return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago';
  }

  var ROLES = { imam: 'Imam', naib_imam: 'Naib Imam', muezzin: "Muezzin (Mu'azzin)",
                qari: 'Qari', khadim: 'Khadim' };
  var PROVIDERS = { jazzcash: 'JazzCash', easypaisa: 'Easypaisa', sadapay: 'SadaPay',
                    nayapay: 'NayaPay', raast: 'Raast' };
  var PRAYERS = [['fajr', 'Fajr'], ['dhuhr', 'Zuhr'], ['asr', 'Asr'],
                 ['maghrib', 'Maghrib'], ['isha', 'Isha'], ['jumuah', 'Jummah']];

  // ---- Pakistan time, prayer times and the Hijri calendar ------------------
  // The same formulas as the app (app/lib/alarm/prayer_calc.dart and
  // app/lib/core/hijri.dart): Karachi method, Pakistan time UTC+5, the
  // tabular Hijri calendar moved by the admin-set Ruet-e-Hilal offset.
  var PKT = 5, HOUR = 3600000, DAY = 86400000;
  var HIJRI_MONTHS = ['Muharram', 'Safar', 'Rabi ul Awwal', 'Rabi ul Akhir',
    'Jumada ul Awwal', 'Jumada ul Akhir', 'Rajab', 'Shaban', 'Ramadan', 'Shawwal',
    'Zul Qadah', 'Zul Hijjah'];

  function fix(a, b) { var r = a - b * Math.floor(a / b); return r < 0 ? r + b : r; }
  function rad(d) { return d * Math.PI / 180; }
  function deg(r) { return r * 180 / Math.PI; }
  function dsin(d) { return Math.sin(rad(d)); }
  function dcos(d) { return Math.cos(rad(d)); }
  function sun(jd) {
    var d = jd - 2451545.0;
    var g = fix(357.529 + 0.98560028 * d, 360);
    var q = fix(280.459 + 0.98564736 * d, 360);
    var l = fix(q + 1.915 * dsin(g) + 0.020 * dsin(2 * g), 360);
    var e = 23.439 - 0.00000036 * d;
    var ra = fix(deg(Math.atan2(dcos(e) * dsin(l), dcos(l))) / 15, 24);
    return { decl: deg(Math.asin(dsin(e) * dsin(l))), eqt: q / 15 - ra };
  }
  function julian(y, m, day) {
    if (m <= 2) { y -= 1; m += 12; }
    var a = Math.floor(y / 100), b = 2 - a + Math.floor(a / 4);
    return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + day + b - 1524.5;
  }
  // Dawn (sehri ends) and sunset (iftar) on a Pakistan calendar day, as
  // epoch milliseconds.
  function dawnAndSunset(y, m, day, lat, lng) {
    var jd = julian(y, m, day) - lng / (15 * 24);
    function midDay(t) { return fix(12 - sun(jd + t).eqt, 24); }
    function angleTime(angle, t, before) {
      var s = sun(jd + t);
      var x = (-dsin(angle) - dsin(s.decl) * dsin(lat)) / (dcos(s.decl) * dcos(lat));
      var h = deg(Math.acos(Math.max(-1, Math.min(1, x)))) / 15;
      return midDay(t) + (before ? -h : h);
    }
    var times = [5, 18];
    for (var i = 0; i < 2; i++) {
      times = [angleTime(18, times[0] / 24, true), angleTime(0.833, times[1] / 24, false)];
    }
    function at(hours) {
      var minutes = Math.round(fix(hours + PKT - lng / 15, 24) * 60);
      return Date.UTC(y, m - 1, day) + (minutes - PKT * 60) * 60000;
    }
    return { dawn: at(times[0]), sunset: at(times[1]) };
  }
  function clock(ms) {
    var t = new Date(ms + PKT * HOUR), h = t.getUTCHours(), mi = t.getUTCMinutes();
    return (h % 12 === 0 ? 12 : h % 12) + ':' + (mi < 10 ? '0' : '') + mi + (h < 12 ? ' AM' : ' PM');
  }
  // Today in Pakistan as [y, m, d].
  function pktToday() {
    var t = new Date(Date.now() + PKT * HOUR);
    return [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()];
  }
  function plusDays(ymd, n) {
    var t = new Date(Date.UTC(ymd[0], ymd[1] - 1, ymd[2]) + n * DAY);
    return [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()];
  }
  function dayLabel(ymd) {
    // "Thu 11 Mar" (some browsers put a comma after the weekday).
    return new Date(Date.UTC(ymd[0], ymd[1] - 1, ymd[2])).toLocaleDateString('en-GB',
      { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', '');
  }
  function hijri(ymd, offset) {
    var y = ymd[0], m = ymd[1], d = ymd[2];
    var a = Math.floor((14 - m) / 12), yy = y + 4800 - a, mm = m + 12 * a - 3;
    var jd = d + Math.floor((153 * mm + 2) / 5) + 365 * yy + Math.floor(yy / 4) -
      Math.floor(yy / 100) + Math.floor(yy / 400) - 32045;
    var l = jd + offset - 1948440 + 10632;
    var n = Math.floor((l - 1) / 10631);
    l = l - 10631 * n + 354;
    var j = Math.floor((10985 - l) / 5316) * Math.floor((50 * l) / 17719) +
      Math.floor(l / 5670) * Math.floor((43 * l) / 15238);
    l = l - Math.floor((30 - j) / 15) * Math.floor((17719 * j) / 50) -
      Math.floor(j / 16) * Math.floor((15238 * j) / 43) + 29;
    var month = Math.floor((24 * l) / 709);
    return { y: 30 * n + j - 30, m: month, d: l - Math.floor((709 * month) / 24) };
  }
  function hijriLabel(h) { return h.d + ' ' + HIJRI_MONTHS[h.m - 1] + ' ' + h.y; }
  // The Ramadan under way or next: up to 30 Pakistan days.
  function ramadanDays(offset) {
    var d = pktToday(), h = hijri(d, offset), i;
    if (h.m === 9) d = plusDays(d, 1 - h.d);
    else for (i = 0; i < 400 && !(h.m === 9 && h.d === 1); i++) { d = plusDays(d, 1); h = hijri(d, offset); }
    var days = [];
    for (i = 0; i < 30; i++) {
      var day = plusDays(d, i);
      days.push(day);
      if (hijri(day, offset).m !== 9) break;
    }
    return days;
  }
  function sameDay(a, b) { return a[0] === b[0] && a[1] === b[1] && a[2] === b[2]; }
  // "Today, 3:30 PM" / "Fri 3 Oct, 3:30 PM" in Pakistan time.
  function whenLabel(iso) {
    var ms = new Date(iso).getTime(), t = new Date(ms + PKT * HOUR);
    var ymd = [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()];
    var today = pktToday();
    var prefix = sameDay(ymd, today) ? 'Today' : sameDay(ymd, plusDays(today, 1))
      ? 'Tomorrow' : dayLabel(ymd);
    return prefix + ', ' + clock(ms);
  }

  var KINDS = { announcement: 'Announcement', janaza: 'Janaza', event: 'Event', eid: 'Eid prayer' };

  function pageUrl(id) { return (cfg.siteUrl || location.origin) + '/m/' + id; }
  function playUrl(id) {
    return 'https://play.google.com/store/apps/details?id=' + cfg.androidPackage +
      '&referrer=' + encodeURIComponent('utm_source=share&utm_content=' + id);
  }
  function appIntent(id) {
    var host = (cfg.siteUrl || location.origin).replace(/^https?:\/\//, '');
    return 'intent://' + host + '/m/' + id + '#Intent;scheme=https;package=' +
      cfg.androidPackage + ';S.browser_fallback_url=' +
      encodeURIComponent(playUrl(id)) + ';end';
  }

  function qr(target, text, size) {
    if (!window.QRCode) {
      target.appendChild(el('p', { class: 'small', text: text }));
      return;
    }
    new window.QRCode(target, { text: text, width: size, height: size,
      correctLevel: window.QRCode.CorrectLevel.M });
  }

  function message(title, body) {
    clear(app);
    document.title = title + ' | Masjid app';
    app.appendChild(el('h1', { text: title }));
    app.appendChild(el('p', { text: body }));
  }

  if (!match) {
    message('Page not found', 'The page you were looking for does not exist.');
    return;
  }
  var id = match[1].toLowerCase();

  fetch(cfg.functionsUrl + '/public-masjid?id=' + id + (month ? '&month=' + month : ''))
    .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
    .then(render)
    .catch(function () {
      message('This masjid is not available',
        'It may have been removed, or it is still being verified. ' +
        'You can find other masjids in the Masjid app on Google Play.');
      app.appendChild(el('p', {}, el('a', { class: 'btn', href: playUrl(id) },
        'Get the Masjid app')));
    });

  // ---- the page -----------------------------------------------------------
  function render(d) {
    var m = d.masjid;
    document.title = m.name + ' | Masjid app';
    clear(app);
    var page = el('div', { id: 'page' });
    app.appendChild(page);

    var place = [m.address, m.city].filter(Boolean).join(', ');
    page.appendChild(el('div', { class: 'hero' },
      el('h1', { text: m.name }),
      place ? el('div', { class: 'muted', text: place }) : null,
      el('div', { class: 'chips' },
        m.verified_at ? el('span', { class: 'chip', text: 'Verified masjid' }) : null)));

    page.appendChild(el('div', { class: 'actions no-print' },
      el('a', { class: 'btn', href: appIntent(id) }, 'Open in the Masjid app'),
      el('a', { class: 'btn secondary', href: playUrl(id) }, 'Get the app on Google Play')));

    var offset = typeof d.hijri_offset === 'number' ? d.hijri_offset : -1;
    renderNotices(page, d);

    // Jamaat times
    var t = d.prayer_times;
    var times = el('div', { class: 'card' }, el('h2', { text: 'Jamaat times' }));
    if (t && PRAYERS.some(function (p) { return t[p[0]]; })) {
      var tbody = el('tbody');
      PRAYERS.forEach(function (p) {
        if (p[0] === 'jumuah' && !t.jumuah) return;
        tbody.appendChild(el('tr', {}, el('td', { text: p[1] }),
          el('td', { text: fmtTime(t[p[0]]) })));
      });
      times.appendChild(el('p', { class: 'small muted',
        text: 'Today is ' + hijriLabel(hijri(pktToday(), offset)) + '.' }));
      times.appendChild(el('table', { class: 'times' }, tbody));
      if (t.updated_at) {
        times.appendChild(el('p', { class: 'small muted',
          text: 'Set by the masjid. Updated ' + dateLabel(t.updated_at) + '.' }));
      }
      times.appendChild(el('p', { class: 'no-print' },
        el('a', { href: '?print=timetable' }, 'Print this timetable (A4)')));
    } else {
      times.appendChild(el('p', { class: 'muted',
        text: 'This masjid has not added its jamaat times yet.' }));
    }
    page.appendChild(times);
    renderRamadan(page, d, offset);

    // Key people
    if (d.people && d.people.length) {
      var list = el('ul');
      d.people.forEach(function (p) {
        var role = p.person_role === 'custom' ? (p.custom_role || 'Staff')
                                               : (ROLES[p.person_role] || p.person_role);
        list.appendChild(el('li', {}, el('strong', { text: p.name }), ', ' + role));
      });
      page.appendChild(el('div', { class: 'card' }, el('h2', { text: 'Key people' }), list));
    }

    // Money
    renderDonate(page, d);
    renderProjects(page, d);
    renderHistory(page, d);

    // Share block with a QR code
    var code = el('div');
    page.appendChild(el('div', { class: 'card qr' }, code,
      el('div', {}, el('strong', { text: 'Share this masjid' }),
        el('p', { class: 'small muted', text: pageUrl(id) }))));
    qr(code, pageUrl(id), 132);

    if (print === 'timetable') printTimetable(d);
    if (print === 'hisab') printHisab(d);
    if (print === 'ramadan') printRamadan(d, offset);
  }

  function renderNotices(page, d) {
    var posts = (d.posts || []).slice().sort(function (a, b) {
      function rank(p) { return p.kind === 'janaza' ? 0 : p.event_at ? 1 : 2; }
      var r = rank(a) - rank(b);
      if (r) return r;
      if (a.event_at && b.event_at) return new Date(a.event_at) - new Date(b.event_at);
      return new Date(b.created_at) - new Date(a.created_at);
    });
    if (!posts.length) return;
    var card = el('div', { class: 'card' }, el('h2', { text: 'Noticeboard' }));
    posts.forEach(function (p) {
      var more = (p.extra_times || []).map(fmtTime).join(', ');
      card.appendChild(el('div', { class: 'card notice-post' + (p.kind === 'janaza' ? ' janaza' : '') },
        el('div', { class: 'small muted', text: (KINDS[p.kind] || 'Notice').toUpperCase() }),
        p.kind === 'janaza' ? el('div', { class: 'small', text: 'Inna lillahi wa inna ilayhi raji\'un' }) : null,
        el('strong', { text: p.title }),
        p.event_at ? el('div', { text: whenLabel(p.event_at) }) : null,
        more ? el('div', { text: 'Also at ' + more }) : null,
        p.place ? el('div', { text: p.place }) : null,
        p.body ? el('p', { class: 'small', text: p.body }) : null));
    });
    page.appendChild(card);
  }

  function renderRamadan(page, d, offset) {
    var m = d.masjid;
    if (m.lat == null || m.lng == null) return;
    var days = ramadanDays(offset);
    var today = pktToday();
    var until = Math.round((Date.UTC(days[0][0], days[0][1] - 1, days[0][2]) -
      Date.UTC(today[0], today[1] - 1, today[2])) / DAY);
    if (until > 30) return;
    var idx = -1;
    days.forEach(function (day, i) { if (sameDay(day, today)) idx = i; });
    var card = el('div', { class: 'card' }, el('h2', { text: 'Ramadan' }));
    if (idx >= 0) {
      var t = dawnAndSunset(today[0], today[1], today[2], m.lat, m.lng);
      card.appendChild(el('p', {}, el('strong', { text: 'Day ' + (idx + 1) + ': ' }),
        'Sehri ends ' + clock(t.dawn) + ', iftar ' + clock(t.sunset) + '.'));
    } else {
      card.appendChild(el('p', { text: 'Ramadan is expected to begin on ' + dayLabel(days[0]) +
        ' (' + until + ' day' + (until === 1 ? '' : 's') + '), with the moon sighting.' }));
    }
    card.appendChild(el('p', { class: 'no-print' },
      el('a', { href: '?print=ramadan' }, 'Sehri and iftar timetable (A4)')));
    page.appendChild(card);
  }

  function renderDonate(page, d) {
    var card = el('div', { class: 'card' }, el('h2', { text: 'Donate to the masjid' }),
      el('p', { class: 'small', text: 'Send money from your own bank or wallet app ' +
        'straight to the masjid\'s account. The Masjid app never receives or ' +
        'holds money and cannot reverse a transfer, so check the account name ' +
        'before you send. Zakat may only go to an account marked "Zakat accepted".' }));
    var changed = d.masjid.accounts_changed_at;
    if (changed && daysSince(changed) < 30) {
      card.appendChild(el('div', { class: 'warn-box', text: 'The donation accounts ' +
        'changed ' + ago(changed) + '. Before you send money, confirm the account ' +
        'with the masjid in person or by phone.' }));
    }
    if (!d.accounts || !d.accounts.length) {
      card.appendChild(el('p', { class: 'muted', text: 'No donation account added yet.' }));
    }
    (d.accounts || []).forEach(function (a) {
      var provider = a.provider === 'bank' ? (a.bank_name || 'Bank')
                                           : (PROVIDERS[a.provider] || 'Account');
      var zakat = a.fund === 'zakat';
      var updated = a.updated_at && a.created_at &&
        new Date(a.updated_at) - new Date(a.created_at) > 300000;
      var since = updated ? a.updated_at : a.created_at;
      card.appendChild(el('div', { class: 'card account' },
        el('span', { class: 'chip' + (zakat ? ' zakat' : ''),
                     text: zakat ? 'Zakat accepted' : 'Masjid fund: not for zakat' }),
        el('div', { class: 'small muted', text: provider + ' · ' + a.account_title }),
        el('div', { class: 'number', text: a.iban || a.account_number || '' }),
        since && updated && daysSince(since) < 30
          ? el('div', { class: 'warn-box', text: 'This account was changed ' + ago(since) +
              '. Confirm it with the masjid before you send.' })
          : since ? el('div', { class: 'small muted',
              text: (updated ? 'Changed ' : 'Added ') + ago(since) }) : null));
    });
    page.appendChild(card);
  }

  function renderProjects(page, d) {
    if (!d.projects || !d.projects.length) return;
    var card = el('div', { class: 'card' }, el('h2', { text: 'Fundraising projects' }));
    d.projects.forEach(function (p) {
      var target = Number(p.target_amount) || 0, got = Number(p.collected_amount) || 0;
      var pct = target > 0 ? Math.min(100, Math.round(got / target * 100)) : 0;
      var bar = el('div', { class: 'bar' }, el('span', { style: 'width:' + pct + '%' }));
      card.appendChild(el('div', { class: 'card' },
        el('strong', { text: p.title }),
        p.description ? el('p', { class: 'small', text: p.description }) : null,
        bar,
        el('p', { class: 'small muted', text: pkr(got) + ' of ' + pkr(target) +
          ' raised, as reported by the masjid.' }),
        p.latest_update ? el('p', { class: 'small', text: 'Latest update, ' +
          dateLabel(p.latest_update.created_at) + ': ' + p.latest_update.body }) : null));
    });
    page.appendChild(card);
  }

  function renderHistory(page, d) {
    var rows = d.history || [];
    if (!rows.length) return;
    var tbody = el('tbody');
    var latestLocked = null;
    rows.forEach(function (h) {
      if (h.locked && !latestLocked) latestLocked = h.month;
      tbody.appendChild(el('tr', {},
        el('td', { text: monthLabel(h.month) + (h.locked ? '' : ' (so far)') }),
        el('td', { text: h.income == null ? 'Not reported' : pkr(h.income) }),
        el('td', { text: pkr(h.expenses_total) })));
    });
    var card = el('div', { class: 'card' }, el('h2', { text: 'Month by month' }),
      el('table', {}, el('thead', {}, el('tr', {},
        el('th', { text: 'Month' }), el('th', { text: 'Came in' }),
        el('th', { text: 'Went out' }))), tbody),
      el('p', { class: 'small muted', text: 'Reported by the masjid. Finished ' +
        'months are locked and cannot be changed.' }));
    if (d.reserves) {
      card.appendChild(el('p', { class: 'small', text: 'Savings held, as reported: ' +
        pkr(d.reserves.amount) + (d.reserves.updated_at ? ' (updated ' +
        dateLabel(d.reserves.updated_at) + ')' : '') }));
    }
    if (latestLocked) {
      card.appendChild(el('p', { class: 'no-print' }, el('a', {
        href: '?print=hisab&month=' + latestLocked.slice(0, 7) },
        'Print the hisab for ' + monthLabel(latestLocked))));
    }
    page.appendChild(card);
  }

  // ---- printable sheets ---------------------------------------------------
  function sheetFoot(sheet, note) {
    var code = el('div');
    sheet.appendChild(el('div', { class: 'foot' }, code,
      el('div', {}, el('strong', { text: 'Scan to follow this masjid on the Masjid app' }),
        el('div', { text: pageUrl(id) }), note ? el('div', { text: note }) : null)));
    qr(code, pageUrl(id), 160);
  }

  function addPrintButton(label) {
    app.insertBefore(el('div', { class: 'actions no-print' },
      el('button', { class: 'btn', type: 'button', onclick: 'window.print()' }, label)),
      app.firstChild);
  }

  function printTimetable(d) {
    var t = d.prayer_times || {};
    var sheet = el('div', { class: 'sheet' },
      el('h1', { text: d.masjid.name }),
      el('div', { class: 'sub', text: 'Jamaat times' + (d.masjid.city ? ', ' + d.masjid.city : '') }));
    var tbody = el('tbody');
    PRAYERS.forEach(function (p) {
      if (p[0] === 'jumuah' && !t.jumuah) return;
      tbody.appendChild(el('tr', {}, el('td', { text: p[1] }),
        el('td', { text: fmtTime(t[p[0]]) })));
    });
    sheet.appendChild(el('table', {}, tbody));
    sheetFoot(sheet, t.updated_at ? 'Times set by the masjid, updated ' +
      dateLabel(t.updated_at) + '.' : null);
    app.appendChild(sheet);
    addPrintButton('Print this timetable');
    setTimeout(function () { window.print(); }, 600);
  }

  function printRamadan(d, offset) {
    var m = d.masjid;
    if (m.lat == null || m.lng == null) { addPrintButton('Print'); return; }
    var days = ramadanDays(offset);
    var year = hijri(days[0], offset).y;
    var sheet = el('div', { class: 'sheet ramadan' },
      el('h1', { text: m.name }),
      el('div', { class: 'sub', text: 'Ramadan ' + year + ': sehri and iftar' +
        (m.city ? ', ' + m.city : '') }));
    var tbody = el('tbody');
    tbody.appendChild(el('tr', {}, el('th', { text: 'Day' }), el('th', { text: 'Date' }),
      el('th', { text: 'Sehri ends' }), el('th', { text: 'Iftar' })));
    days.forEach(function (day, i) {
      var t = dawnAndSunset(day[0], day[1], day[2], m.lat, m.lng);
      tbody.appendChild(el('tr', {}, el('td', { text: String(i + 1) }),
        el('td', { text: dayLabel(day) + (i === 29 ? ' (if needed)' : '') }),
        el('td', { text: clock(t.dawn) }), el('td', { text: clock(t.sunset) })));
    });
    sheet.appendChild(el('table', {}, tbody));
    sheetFoot(sheet, 'Calculated for the masjid\'s location (Karachi method). Stop eating ' +
      'a few minutes before sehri ends. Dates follow the Ruet-e-Hilal moon sighting.');
    app.appendChild(sheet);
    addPrintButton('Print this timetable');
    setTimeout(function () { window.print(); }, 600);
  }

  function printHisab(d) {
    var h = d.hisab;
    if (!h) {
      addPrintButton('Print');
      return;
    }
    var sheet = el('div', { class: 'sheet hisab' },
      el('h1', { text: d.masjid.name }),
      el('div', { class: 'sub', text: 'Hisab for ' + monthLabel(h.month) }));
    var tbody = el('tbody');
    var total = 0;
    h.expenses.forEach(function (e) {
      total += Number(e.amount) || 0;
      tbody.appendChild(el('tr', {}, el('td', { text: e.title }),
        el('td', { text: pkr(e.amount) })));
    });
    tbody.appendChild(el('tr', {}, el('th', { text: 'Total spent' }),
      el('th', { text: pkr(total) })));
    var s = h.summary;
    if (s) {
      tbody.appendChild(el('tr', {}, el('td', { text: 'Came in' }),
        el('td', { text: s.income == null ? 'Not reported' : pkr(s.income) })));
      if (s.confirmed_in_app != null) {
        tbody.appendChild(el('tr', {}, el('td', { text: 'Confirmed from donor records' }),
          el('td', { text: pkr(s.confirmed_in_app) })));
      }
      if (s.reserves != null) {
        tbody.appendChild(el('tr', {}, el('td', { text: 'Savings at month end' }),
          el('td', { text: pkr(s.reserves) })));
      }
    }
    sheet.appendChild(el('table', {}, tbody));
    sheetFoot(sheet, 'Figures are reported by the masjid, not checked by the app.');
    app.appendChild(sheet);
    addPrintButton('Print this hisab');
    setTimeout(function () { window.print(); }, 600);
  }
})();
