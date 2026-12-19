/**
 * app.js — state, rendering and events.
 *
 * The server is the only source of truth: no optimistic updates. Every write
 * re-renders from what the server returned, so the screen can never disagree
 * with the Sheet. The last bootstrap is cached in localStorage purely so the
 * app paints instantly on a phone before the network answers.
 */
(function () {
  'use strict';

  var DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
  var MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני',
                'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];

  var $ = function (s) { return document.querySelector(s); };

  // ------------------------------------------------------------------ dates

  var today = new Date(); today.setHours(0, 0, 0, 0);

  function iso(d) {
    return d.getFullYear() + '-' +
      String(d.getMonth() + 1).padStart(2, '0') + '-' +
      String(d.getDate()).padStart(2, '0');
  }
  function addDays(n) { var d = new Date(today); d.setDate(d.getDate() + n); return d; }
  function parseISO(s) {
    var p = String(s || '').split('-').map(Number);
    return new Date(p[0], (p[1] || 1) - 1, p[2] || 1);
  }
  function fmtDate(s) {
    var d = parseISO(s);
    return d.getDate() + '/' + (d.getMonth() + 1) + '/' + d.getFullYear();
  }
  /** 16/12/26: for tight rows where the century is obvious. */
  function fmtShort(s) {
    var d = parseISO(s);
    return d.getDate() + '/' + (d.getMonth() + 1) + '/' + String(d.getFullYear()).slice(2);
  }
  function dayDiff(s) { return Math.round((parseISO(s) - today) / 86400000); }

  /** Server timestamps are 'YYYY-MM-DDTHH:MM:SS' or 'YYYY-MM-DD HH:MM:SS'. */
  function fmtStamp(s) {
    var datePart = String(s || '').slice(0, 10);
    return datePart ? fmtDate(datePart) : '';
  }

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
  }

  function fmtSize(bytes) {
    var n = Number(bytes);
    if (!n) return '';
    if (n >= 1e6) return (n / 1e6).toFixed(1) + ' MB';
    return Math.max(1, Math.round(n / 1024)) + ' KB';
  }

  /**
   * The closed list of specialties and the hue each one always wears, so the
   * date tile of every appointment can be read by kind before the title is.
   * One entry, one colour: no two specialties share a hue by accident, and a
   * typo can no longer split one specialty into two. The list is deliberately
   * broader than what is in use.
   */
  var SPECS = [
    ['קרדיולוגיה', 0], ['גסטרואנטרולוגיה', 21], ['בדיקות דם', 169], ['אף אוזן גרון', 42],
    ['עור', 85], ['פרוקטולוגיה', 106], ['שיניים', 300], ['סוכרת', 148],
    ['אולטרסאונד', 63], ['עיניים', 190], ['ריאות', 212], ['רפואת משפחה', 233],
    ['אורתופדיה', 265], ['נוירולוגיה', 285], ['אורולוגיה', 127], ['בריאות האישה', 318],
    ['המטולוגיה', 339], ['רנטגן', 250]
  ];
  /** Errands that are not medical at all: a quiet grey instead of a hue. */
  var SPEC_NON_MEDICAL = 'לא רפואי';
  var SPEC_OTHER = '__other';
  /** Spellings typed before the list was closed, folded into their entry. */
  var SPEC_ALIASES = {
    'אורטופדיה': 'אורתופדיה', 'עינים': 'עיניים', 'רפואת עיניים': 'עיניים',
    'נשים': 'בריאות האישה', 'סכרת': 'סוכרת', 'שיננית': 'שיניים',
    'המטואונקולוגיה': 'המטולוגיה', 'דימות': 'אולטרסאונד'
  };
  var SPEC_HUE = {};
  SPECS.forEach(function (e) { SPEC_HUE[e[0]] = e[1]; });

  function specName(specialty) {
    var s = String(specialty || '').trim();
    return SPEC_ALIASES[s] || s;
  }
  function specInList(name) { return name === SPEC_NON_MEDICAL || SPEC_HUE.hasOwnProperty(name); }
  function specHue(specialty) {
    var s = specName(specialty);
    if (!s) return 210;
    if (SPEC_HUE.hasOwnProperty(s)) return SPEC_HUE[s];
    // A free-text specialty still gets a stable hue of its own.
    var h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return SPECS[h % SPECS.length][1];
  }
  function specStyle(specialty) {
    if (specName(specialty) === SPEC_NON_MEDICAL) return ' style="--spec-h:220;--spec-k:.12"';
    return ' style="--spec-h:' + specHue(specialty) + '"';
  }

  // ------------------------------------------------------------------ state

  var state = {
    appointments: [],
    documents: [],
    notes: [],
    month: '',          // 'YYYY-MM' on screen; set to the current month below
    day: null,          // a day picked in the calendar narrows the list to it
    periods: [],        // long stays drawn as a band on the timeline
    meds: { items: [], notes: '', updated_at: '' },   // the medication schedule
    medEditing: null,   // id of the medication in the form, or null for a new one
    tlAsc: false,       // timeline order: newest first unless set
    backTo: null,       // 'timeline' while an appointment was opened from it
    tlScroll: null,     // where the timeline was scrolled to when it was left
    tlSig: null,        // which specialties the filter lists were last built for
    tlSpecs: [],        // timeline filter: the picked specialties; empty shows all
    q: '',
    selected: null,
    view: 'appts',
    editing: null,
    uploadTarget: null,
    uploadTopic: null,  // 'pet' while the file picker was opened from a topic page
    pet: null,          // {profile, visits}; null while the backend has no pet page
    petEditing: null,
    petDocs: false,     // the pet's documents page is open
    insurance: null,    // period rows; null while the backend has no insurance page
    insItem: null,      // the insurance open in its own screen
    insEditing: null,
    uploadRef: null,    // the insurance period a document is being added to
    replaceDoc: null,
    pendingUploads: [],   // rows rendered while a file is in flight
    loading: false
  };

  state.month = iso(today).slice(0, 7);

  var el = {};

  // ------------------------------------------------------------------ icons

  var I = {
    pin: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s7-6.2 7-11a7 7 0 0 0-14 0c0 4.8 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>',
    doc: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>',
    chev: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 6-6 6 6 6"/></svg>',
    back: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 5l7 7-7 7"/></svg>',
    edit: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
    trash: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg>',
    trashSmall: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg>',
    cal: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
    open: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-9 9"/><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/></svg>',
    share: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V4m0 0-4 4m4-4 4 4"/><path d="M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/></svg>',
    upload: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4m0 0-4 4m4-4 4 4M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg>',
    folder: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
    nav: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m3 11 18-8-8 18-2-8z"/></svg>',
    paw: '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><ellipse cx="7" cy="9" rx="1.9" ry="2.4"/><ellipse cx="11" cy="6.2" rx="1.9" ry="2.4"/><ellipse cx="15.5" cy="6.6" rx="1.9" ry="2.4"/><ellipse cx="18.6" cy="10.4" rx="1.8" ry="2.2"/><path d="M12.4 11.2c2.6 0 5.6 3.7 5.6 6.2 0 1.8-1.4 2.6-3 2.6-1.1 0-1.7-.5-2.6-.5s-1.6.5-2.8.5c-1.6 0-2.9-.9-2.9-2.6 0-2.6 3.1-6.2 5.7-6.2z"/></svg>',
    plus: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    car: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 17H3v-5l2-5h14l2 5v5h-2"/><path d="M3 12h18"/><circle cx="7.5" cy="17" r="2"/><circle cx="16.5" cy="17" r="2"/><path d="M9.5 17h5"/></svg>',
    home: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11 12 4l8 7"/><path d="M6 10v10h12V10"/><path d="M10 20v-5h4v5"/></svg>',
    care: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>',
    license: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="11" r="2"/><path d="M6 16c.5-1.5 1.5-2 2.5-2s2 .5 2.5 2M14 10h4M14 14h3"/></svg>',
    shield: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6z"/></svg>',
    person: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>'
  };

  // --------------------------------------------------------------- feedback

  var toastTimer = null;
  function toast(msg) {
    el.toast.querySelector('span').textContent = msg;
    el.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.classList.remove('show'); }, 2600);
  }

  function banner(msg) {
    if (!msg) { el.banner.hidden = true; return; }
    el.bannerText.textContent = msg;
    el.banner.hidden = false;
  }

  /** Disables a button and shows a spinner for the duration of a promise. */
  function busy(btn, promise) {
    if (!btn) return promise;
    btn.setAttribute('aria-busy', 'true');
    return promise.finally(function () { btn.removeAttribute('aria-busy'); });
  }

  var isDesktop = function () { return matchMedia('(min-width:900px)').matches; };

  // ---------------------------------------------------------------- lookups

  function byId(id) {
    for (var i = 0; i < state.appointments.length; i++) {
      if (state.appointments[i].id === id) return state.appointments[i];
    }
    return null;
  }
  /**
   * In-flight uploads render first. The saved list is newest-first, so
   * appending them put a new file at the bottom only to have it jump to the
   * top the moment it finished — the row moved under the user's eyes.
   */
  function docsFor(apptId) {
    var out = state.documents.filter(function (d) { return d.appointment_id === apptId; });
    return state.pendingUploads.filter(function (p) { return p.appointment_id === apptId; }).concat(out);
  }
  function generalDocs() {
    var out = state.documents.filter(function (d) { return !d.appointment_id && !d.topic; });
    return state.pendingUploads.filter(function (p) { return !p.appointment_id && !p.topic; }).concat(out);
  }
  function notesFor(apptId) {
    return state.notes.filter(function (n) { return n.appointment_id === apptId; });
  }

  function relPill(dateStr) {
    var n = dayDiff(dateStr);
    if (n === 0) return '<span class="pill today">היום</span>';
    if (n === 1) return '<span class="pill today">מחר</span>';
    if (n > 1 && n <= 7) return '<span class="pill soon">בעוד ' + n + ' ימים</span>';
    return '';
  }

  /**
   * The list shows one month at a time, or one day of it once a day is picked
   * in the calendar. A search ignores both: it looks through every appointment,
   * because the user searching for a doctor does not know the month.
   */
  function filtered() {
    var q = state.q.trim();
    var list = state.appointments.filter(function (a) {
      if (q) return (a.doctor + ' ' + a.specialty + ' ' + a.location).indexOf(q) >= 0;
      if (state.day) return a.date === state.day;
      return String(a.date).slice(0, 7) === state.month;
    });
    list.sort(function (a, b) {
      return (a.date + a.time).localeCompare(b.date + b.time);
    });
    return list;
  }

  function shiftMonth(ym, n) {
    var p = ym.split('-').map(Number);
    return iso(new Date(p[0], p[1] - 1 + n, 1)).slice(0, 7);
  }
  function countText(n) { return n === 0 ? 'אין תורים' : n === 1 ? 'תור אחד' : n + ' תורים'; }
  function monthName(ym) {
    var p = ym.split('-');
    return MONTHS[Number(p[1]) - 1] + ' ' + p[0];
  }

  /**
   * One month as a grid, Sunday first. The same markup serves both sizes: the
   * phone shows a dot per appointment under the number, the desktop shows each
   * appointment as a small labelled chip; CSS picks which.
   */
  function calendarHtml() {
    var p = state.month.split('-').map(Number);
    var first = new Date(p[0], p[1] - 1, 1);
    var days = new Date(p[0], p[1], 0).getDate();
    var byDay = {};
    state.appointments.forEach(function (a) {
      if (String(a.date).slice(0, 7) !== state.month) return;
      (byDay[a.date] = byDay[a.date] || []).push(a);
    });
    var html = '<div class="cal-wd" aria-hidden="true">' +
      DAYS.map(function (name, i) { return '<span><i>' + 'אבגדהוש'.charAt(i) + '׳</i><b>' + name + '</b></span>'; }).join('') +
      '</div><div class="cal-grid">';
    for (var i = 0; i < first.getDay(); i++) html += '<span></span>';
    for (var d = 1; d <= days; d++) {
      var key = state.month + '-' + String(d).padStart(2, '0');
      var evs = (byDay[key] || []).sort(function (x, y) { return String(x.time).localeCompare(String(y.time)); });
      var n = dayDiff(key);
      var cls = 'cal-day' + (evs.length ? ' has' : '') + (n < 0 ? ' past' : '') + (n === 0 ? ' today' : '');
      html += '<button type="button" class="' + cls + '" data-day="' + key + '" aria-pressed="' + (state.day === key) + '"' +
        ' aria-label="' + d + ' ב' + MONTHS[p[1] - 1] + (n === 0 ? ', היום' : '') + ', ' + countText(evs.length) + '"' +
        (evs.length ? specStyle(evs[0].specialty) : '') + '>' +
        '<span class="n">' + d + '</span>' +
        (n === 0 ? '<span class="today-tag" aria-hidden="true">היום</span>' : '') +
        '<span class="dots" aria-hidden="true">' + '•••'.slice(0, Math.min(evs.length, 3)) + '</span>' +
        evs.map(function (a) {
          return '<span class="ev"' + specStyle(a.specialty) + '>' + esc(a.time) + ' ' + esc(a.specialty || a.doctor) + '</span>';
        }).join('') +
        '</button>';
    }
    return html + '</div>';
  }

  /** The month stepper and the phone calendar above the list. */
  function renderMonthNav() {
    var inMonth = state.appointments.filter(function (a) { return String(a.date).slice(0, 7) === state.month; });
    $('#monthTitle').textContent = monthName(state.month);
    $('#monthCount').textContent = countText(inMonth.length);
    $('#monthToday').hidden = state.month === iso(today).slice(0, 7);
    $('#calCompact').innerHTML = calendarHtml();
  }
  function showMonth(ym) {
    state.month = ym;
    state.day = null;
    renderAgenda();
    renderSummary();
  }

  // ------------------------------------------------------------- rendering

  function renderAgenda() {
    if (state.loading && !state.appointments.length) {
      el.agenda.innerHTML = '<div class="skeleton"><i></i><i></i><i></i></div>';
      return;
    }
    renderMonthNav();
    var list = filtered();
    var searching = !!state.q.trim();
    renderNext(searching);
    // Outside a search the list is one month or one day, so a single heading
    // says which; a picked day also offers the way back to the whole month.
    var head = '';
    if (!searching) {
      var label = 'כל התורים בחודש';
      if (state.day) {
        var sd = parseISO(state.day);
        label = 'יום ' + DAYS[sd.getDay()] + ', ' + sd.getDate() + ' ב' + MONTHS[sd.getMonth()];
      }
      head = '<div class="month"><h2><span>' + label + '</span></h2>' +
        (state.day ? '<small>' + countText(list.length) + '</small><button type="button" class="btn small ghost" data-clear-day>כל החודש</button>' : '') +
        '</div>';
    }
    if (!list.length) {
      el.agenda.innerHTML = head + '<div class="empty"><strong>' +
        (searching ? 'אין תורים להצגה' : state.day ? 'אין תורים ביום הזה' : 'אין תורים בחודש הזה') + '</strong>' +
        (searching ? 'נסה חיפוש אחר' : 'לחץ על + כדי להוסיף תור, או דפדף לחודש אחר') + '</div>';
      return;
    }

    var groups = [];
    var index = {};
    list.forEach(function (a) {
      var k = String(a.date).slice(0, 7);
      if (!index[k]) { index[k] = []; groups.push([k, index[k]]); }
      index[k].push(a);
    });

    var html = head;
    groups.forEach(function (pair) {
      var items = pair[1];
      if (searching) {
        html += '<div class="month"><h2><span>' + monthName(pair[0]) + '</span></h2><small>' + countText(items.length) + '</small></div>';
      }
      html += '<div class="cards">';

      items.forEach(function (a) {
        var d = parseISO(a.date);
        var n = dayDiff(a.date);
        var ds = docsFor(a.id);
        var nd = ds.length;
        var nMissing = ds.filter(function (x) { return x.status === 'missing'; }).length;
        var cls = ['card', n < 0 ? 'past' : '', n === 0 ? 'today' : ''].join(' ').trim();
        html += '<button type="button" class="' + cls + '" data-id="' + esc(a.id) +
          '" aria-current="' + (state.selected === a.id) + '"' + specStyle(a.specialty) + '>' +
          '<span class="date-block"><span class="day">' + d.getDate() +
          '</span><span class="wd">' + DAYS[d.getDay()] + '</span></span>' +
          '<span class="card-body">' +
          '<span class="row1"><span class="time">' + esc(a.time) + '</span>' + relPill(a.date) + '</span>' +
          '<span class="title" style="display:block">' + esc(a.doctor) +
          (a.specialty ? ' · ' + esc(a.specialty) : '') + '</span>' +
          '<span class="meta">' + I.pin +
          '<span style="overflow:hidden;text-overflow:ellipsis">' + esc(a.location || '—') + '</span></span>' +
          '<span class="meta">' + I.doc + '<span class="count' + (nMissing ? ' has-missing' : '') + '">' +
          (nMissing ? nMissing + ' ' + (nMissing === 1 ? 'מסמך חסר' : 'מסמכים חסרים')
                    : nd ? nd + ' ' + (nd === 1 ? 'מסמך' : 'מסמכים') : 'אין מסמכים') + '</span>' +
          (a.companion ? '<span>·</span>' + I.person + '<span>' + esc(a.companion) + '</span>' : '') +
          '</span></span><span class="chev">' + I.chev + '</span></button>';
      });
      html += '</div>';
    });
    el.agenda.innerHTML = html;
  }

  /**
   * "What is next" is the question the home screen is opened with, so the
   * nearest upcoming appointment leads, above the calendar, whatever month is
   * on show. Hidden while searching and when nothing is booked ahead.
   */
  function renderNext(searching) {
    var now = iso(today);
    var next = searching ? null : state.appointments.filter(function (a) { return a.date >= now; })
      .sort(function (a, b) { return (a.date + a.time).localeCompare(b.date + b.time); })[0];
    el.nextAppt.hidden = !next;
    if (!next) { el.nextAppt.innerHTML = ''; return; }
    var d = parseISO(next.date);
    var n = dayDiff(next.date);
    var rel = n === 0 ? 'היום' : n === 1 ? 'מחר' : 'בעוד ' + n + ' ימים';
    var mapUrl = next.location
      ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(next.location) : '';
    el.nextAppt.innerHTML =
      '<button type="button" class="next-main" data-id="' + esc(next.id) + '"' + specStyle(next.specialty) + '>' +
        '<span class="next-kicker">התור הבא · <b>' + rel + '</b></span>' +
        '<span class="next-title">' + esc(next.doctor) + (next.specialty ? ' · ' + esc(next.specialty) : '') + '</span>' +
        '<span class="next-when">יום ' + DAYS[d.getDay()] + ', ' + d.getDate() + ' ב' + MONTHS[d.getMonth()] +
          ' · ' + esc(next.time) + '</span>' +
        (next.location ? '<span class="next-where">' + I.pin + '<span>' + esc(next.location) + '</span></span>' : '') +
      '</button>' +
      (mapUrl ? '<a class="btn small next-nav" href="' + mapUrl + '" target="_blank" rel="noopener">' + I.nav + ' ניווט</a>' : '');
  }

  /** One document row. Handles stored, placeholder, in-flight and failed rows. */
  function docRow(d) {
    if (d.pending) {
      return '<li class="doc' + (d.error ? ' failed' : '') + '" data-doc="' + esc(d.id) + '">' +
        '<span class="doc-icon">' + (d.error ? '!' : '…') + '</span>' +
        '<div class="doc-main"><div class="doc-name">' + esc(d.file_name) + '</div>' +
        (d.error
          ? '<div class="doc-sub error">' + esc(d.error) + '</div>'
          : '<div class="progress"><i style="transform:scaleX(' + ((d.progress || 10) / 100) + ')"></i></div>' +
            '<div class="doc-sub uploading-hint">מעלה לדרייב…</div>') +
        '</div><div class="doc-actions">' +
        (d.error ? '<button type="button" class="btn small" data-act="dismiss-failed">הסר</button>' : '') +
        '</div></li>';
    }

    if (d.status === 'missing') {
      return '<li class="doc" data-doc="' + esc(d.id) + '">' +
        '<span class="doc-icon missing">!</span>' +
        '<div class="doc-main"><div class="doc-name">' + esc(d.description || 'מסמך ללא תיאור') + '</div>' +
        '<div class="doc-sub">חסר קובץ — הועבר מהבוט, יש להעלות מחדש</div></div>' +
        '<div class="doc-actions"><button type="button" class="btn small" data-act="upload-missing">' +
        I.upload + ' העלה</button>' +
        '<button type="button" class="iconbtn danger" data-act="delete-doc" title="הסר מהרשימה" aria-label="הסר מהרשימה">' +
        I.trashSmall + '</button></div></li>';
    }

    // The mime can be missing on rows carried over from the bot; the file
    // name's extension is the fallback, so a PDF never shows as an image.
    var isPdf = String(d.mime || '').indexOf('pdf') >= 0 || /\.pdf$/i.test(String(d.file_name || ''));
    var kind = isPdf ? 'pdf' : 'img';
    var label = isPdf ? 'PDF' : 'IMG';
    var sub = [];
    if (d.description) sub.push(esc(d.description));
    if (d.uploaded_at) sub.push('הועלה ' + fmtStamp(d.uploaded_at));
    if (d.size) sub.push(fmtSize(d.size));

    return '<li class="doc" data-doc="' + esc(d.id) + '">' +
      '<span class="doc-icon ' + kind + '">' + label + '</span>' +
      // the tile already says PDF or IMG; the extension only reversed itself
      // around the Hebrew name ("pdf.2023")
      '<div class="doc-main"><div class="doc-name">' + esc(String(d.file_name || '').replace(/\s*\.(pdf|jpe?g|png|heic|webp)$/i, '')) + '</div>' +
      '<div class="doc-sub">' + sub.join(' · ') + '</div></div>' +
      '<div class="doc-actions">' +
      '<button type="button" class="iconbtn" data-act="open" title="פתח את המסמך" aria-label="פתח את המסמך">' + I.open + '</button>' +
      shareBtnHtml(d.id) +
      '<button type="button" class="iconbtn danger" data-act="delete-doc" title="מחק" aria-label="מחק מסמך">' + I.trashSmall + '</button>' +
      '</div></li>';
  }

  /**
   * The share button renders from the cache, so a re-render never disarms a
   * file that was already fetched (which would cost a pointless second trip).
   */
  function shareBtnHtml(id) {
    var ready = !!docCache[id];
    var label = ready ? 'שתף עכשיו' : 'שתף את הקובץ';
    return '<button type="button" class="iconbtn' + (ready ? ' is-ready' : '') +
      '" data-act="share" title="' + label + '" aria-label="' + label + '">' + I.share + '</button>';
  }

  function renderDetail() {
    var a = byId(state.selected);
    if (!a) {
      el.detail.classList.remove('open');
      el.detailContent.innerHTML = '';
      return;
    }
    var d = parseISO(a.date);
    var n = dayDiff(a.date);
    var ds = docsFor(a.id);
    var ns = notesFor(a.id);
    var when = 'יום ' + DAYS[d.getDay()] + ', ' + fmtDate(a.date) + ' · ' + esc(a.time);
    var folderUrl = a.folder_id ? 'https://drive.google.com/drive/folders/' + encodeURIComponent(a.folder_id) : '';

    el.detailContent.innerHTML =
      '<div class="detail-head">' +
        '<button type="button" class="iconbtn back" data-act="back" aria-label="חזרה">' + I.back + '<span class="back-label">' + (state.backTo === 'timeline' ? 'חזרה לציר הזמן' : 'חזרה ללוח') + '</span></button>' +
        '<div class="grow"><div style="font-weight:700">' + esc(a.doctor) + '</div>' +
        '<div class="sub">' + when + '</div></div>' +
        '<button type="button" class="iconbtn" data-act="edit" aria-label="עריכה" title="עריכה">' + I.edit + '</button>' +
        '<button type="button" class="iconbtn danger" data-act="delete" aria-label="מחיקה" title="מחיקה">' + I.trash + '</button>' +
      '</div>' +
      '<div class="detail-body">' +
        '<section class="panel">' +
          '<div class="hero' + (n < 0 ? ' past' : '') + '"' + specStyle(a.specialty) + '>' +
            '<span class="date-block"><span class="day">' + d.getDate() +
            '</span><span class="mon">' + MONTHS[d.getMonth()] + '</span></span>' +
            '<div><h2>' + esc(a.doctor) + '</h2>' +
            (a.specialty ? '<div class="spec">' + esc(a.specialty) + '</div>' : '') +
            '<div class="when">' + when + ' ' + relPill(a.date) +
            (n < 0 ? '<span class="pill soon">עבר</span>' : '') + '</div></div>' +
          '</div>' +
          // Only the facts that exist: an empty row of dashes reads as
          // "nothing here", which for the folder contradicted the documents
          // listed right below it.
          (a.location || a.companion || folderUrl
            ? '<dl class="kv">' +
                (a.location ? '<dt>מקום</dt><dd>' + esc(a.location) + '</dd>' : '') +
                (a.companion ? '<dt>מלווה</dt><dd>' + esc(a.companion) + '</dd>' : '') +
                (folderUrl ? '<dt>תיקייה</dt><dd><a href="' + folderUrl + '" target="_blank" rel="noopener">' + I.folder +
                  '<span>פתח בדרייב</span></a></dd>' : '') +
              '</dl>'
            : '') +
        '</section>' +

        '<section class="panel section">' +
          // Filled only while the section is empty, where it is the one thing
          // to do; once documents exist it steps back to a tinted option.
          '<div class="section-head"><h3>מסמכים<span>' + ds.length + '</span></h3>' +
          '<button type="button" class="btn' + (ds.length ? '' : ' primary') + ' small" data-act="upload">' +
          I.upload + ' העלאת מסמך</button></div>' +
          (ds.length
            ? '<ul class="docs">' + ds.map(docRow).join('') + '</ul>'
            : '<div class="empty" style="padding:20px"><strong>אין מסמכים לתור הזה</strong>הפניה, טופס 17, סיכום ביקור — צלם או בחר קובץ</div>') +
        '</section>' +

        '<section class="panel section">' +
          '<div class="section-head"><h3>הערות<span>' + ns.length + '</span></h3></div>' +
          (ns.length
            ? '<ul class="notes">' + ns.map(function (nt) {
                return '<li><div class="note-main"><div>' + esc(nt.text) + '</div>' +
                  '<div class="at">' + fmtStamp(nt.created_at) + '</div></div>' +
                  '<button type="button" class="iconbtn" data-act="delete-note" data-note="' + esc(nt.id) +
                  '" aria-label="מחק הערה" title="מחק הערה">' + I.trashSmall + '</button></li>';
              }).join('') + '</ul>'
            : '<div class="doc-sub">עוד אין הערות</div>') +
          '<form class="note-form" data-act="note-form">' +
            '<input id="noteInput" placeholder="הוסף הערה…" autocomplete="off" required>' +
            '<button type="submit" class="btn" disabled>הוסף</button>' +
          '</form>' +
        '</section>' +
      '</div>';

    el.detail.classList.add('open');
    syncDetailTitle();
  }

  /**
   * The doctor's name is the hero's heading; the bar repeats it only once the
   * hero has scrolled out of view, as an iOS large title does.
   */
  function syncDetailTitle() {
    var head = el.detailContent.querySelector('.detail-head');
    var hero = el.detailContent.querySelector('.hero h2');
    if (!head || !hero) return;
    var barBottom = head.getBoundingClientRect().bottom;
    head.classList.toggle('show-title', hero.getBoundingClientRect().bottom <= barBottom);
  }

  function renderGeneralDocs() {
    var q = (el.qDocs.value || '').trim();
    var list = generalDocs().filter(function (d) {
      if (!q) return true;
      return ((d.file_name || '') + ' ' + (d.description || '')).indexOf(q) >= 0;
    }).sort(function (a, b) {
      // An in-flight row has no uploaded_at and would sort to the bottom,
      // then jump to the top on completion. It is the newest thing here.
      if (a.pending !== b.pending) return a.pending ? -1 : 1;
      return String(b.uploaded_at || '').localeCompare(String(a.uploaded_at || ''));
    });
    var none = !generalDocs().length;
    el.generalDocs.innerHTML = list.length
      ? list.map(docRow).join('')
      : none
        ? '<li class="empty"><strong>עוד אין מסמכים כלליים</strong>' +
          '<p>כאן שומרים מה שלא שייך לתור אחד: תעודות, סיכומי אשפוז, רשימות</p>' +
          '<button type="button" class="btn primary" data-act="upload-general">' + I.upload + ' העלאת מסמך</button></li>'
        : '<li class="empty"><strong>לא נמצאו מסמכים</strong>נסה מילה אחרת</li>';

    // On an empty page the card carries the one filled action; the header's
    // copy steps back so the two do not compete.
    $('#btnUploadGeneral').classList.toggle('primary', !none);
  }

  /**
   * Desktop-only: what fills the detail column when nothing is selected — the
   * month as a calendar, with its own stepper.
   */
  function renderSummary() {
    if (!el.detailEmpty) return;
    el.detailEmpty.innerHTML = '<div class="summary">' +
      '<div class="summary-cal cal-wide"><div class="cal-head">' +
        '<button type="button" class="cal-step" data-month-step="-1" aria-label="החודש הקודם"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg></button>' +
        '<button type="button" class="cal-step" data-month-step="1" aria-label="החודש הבא"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 6-6 6 6 6"/></svg></button>' +
        '<h2>' + monthName(state.month) + '</h2>' +
        '<span class="cal-count">' + countText(state.appointments.filter(function (a) { return String(a.date).slice(0, 7) === state.month; }).length) + '</span>' +
        (state.month === iso(today).slice(0, 7) ? '' : '<button type="button" class="btn small" data-month-today>חזרה להיום</button>') +
        '</div>' + calendarHtml() + '</div>' +
    '</div>';
  }

  // ---------------------------------------------------------------- timeline

  /**
   * Long stays (a hospital admission, rehabilitation) are not appointments, so
   * they arrive separately: a JSON list of {from, to, label} kept in the
   * sheet's meta tab. Anything malformed is dropped rather than drawn wrong.
   */
  function readPeriods(raw) {
    var list = raw;
    if (typeof raw === 'string') {
      try { list = JSON.parse(raw); } catch (e) { list = []; }
    }
    if (!Array.isArray(list)) return [];
    var isoRe = /^\d{4}-\d{2}-\d{2}$/;
    return list.filter(function (p) {
      return p && isoRe.test(p.from) && isoRe.test(p.to) && p.from <= p.to;
    }).map(function (p) {
      return { from: p.from, to: p.to, label: String(p.label || 'אשפוז') };
    });
  }
  function periodOf(date) {
    for (var i = 0; i < state.periods.length; i++) {
      if (date >= state.periods[i].from && date <= state.periods[i].to) return i;
    }
    return -1;
  }
  function shortDate(s) {
    var d = parseISO(s);
    return d.getDate() + '.' + (d.getMonth() + 1) + '.' + d.getFullYear();
  }
  var NO_SPEC = 'ללא תחום';

  /**
   * Everything that already happened, on one scrolling axis: no paging, so the
   * whole history is in front of the eyes at once. Each row leads with the
   * specialty, because the question the screen answers is "what was treated".
   */
  /** The past appointments the timeline shows, filtered and in its order. */
  function timelineList() {
    var picked = state.tlSpecs;
    var list = state.appointments.filter(function (a) {
      return dayDiff(a.date) < 0 && (!picked.length || picked.indexOf(a.specialty || NO_SPEC) >= 0);
    });
    list.sort(function (a, b) { return (a.date + a.time).localeCompare(b.date + b.time); });
    if (!state.tlAsc) list.reverse();
    return list;
  }

  function renderTimeline() {
    if (!el.tl) return;
    var past = state.appointments.filter(function (a) { return dayDiff(a.date) < 0; });
    var names = [];
    past.forEach(function (a) {
      var n = a.specialty || NO_SPEC;
      if (names.indexOf(n) < 0) names.push(n);
    });
    names.sort(function (x, y) { return x.localeCompare(y, 'he'); });
    state.tlSpecs = state.tlSpecs.filter(function (n) { return names.indexOf(n) >= 0; });
    var picked = state.tlSpecs;

    var counts = {};
    past.forEach(function (a) { var n = a.specialty || NO_SPEC; counts[n] = (counts[n] || 0) + 1; });
    el.tlFilterLabel.textContent = picked.length === 0 ? 'כל התחומים' : picked.length === 1 ? picked[0] : picked.length + ' תחומים';
    // The checklist exists twice: in the dropdown (narrow screens) and as a
    // side panel (wide screens). Both are rebuilt only when the specialties
    // themselves change; a tick only syncs the boxes, so focus is never lost.
    var sig = names.map(function (n) { return n + ':' + counts[n]; }).join('|');
    if (sig !== state.tlSig) {
      state.tlSig = sig;
      var opts = names.map(function (n) {
        return '<label class="tl-opt"' + specStyle(n === NO_SPEC ? '' : n) + '><input type="checkbox" value="' + esc(n) + '">' +
          '<i></i><span>' + esc(n) + '</span><small>' + counts[n] + '</small></label>';
      }).join('') + '<div class="tl-menu-foot"><button type="button" data-tl-clear>הצג הכול</button></div>';
      el.tlMenu.innerHTML = opts;
      el.tlSide.innerHTML = '<h3>תחומים</h3>' + opts;
    }
    el.viewTimeline.querySelectorAll('.tl-opt input').forEach(function (i) {
      i.checked = picked.indexOf(i.value) >= 0;
    });
    el.viewTimeline.querySelectorAll('[data-tl-clear]').forEach(function (b) { b.disabled = picked.length === 0; });
    document.querySelectorAll('[data-tl-sort]').forEach(function (b) {
      b.setAttribute('aria-pressed', String((b.dataset.tlSort === 'asc') === state.tlAsc));
    });

    var list = timelineList();
    var oldest = state.tlAsc ? list[0] : list[list.length - 1];

    // Kept short and of near-constant length: a line that grew with every
    // ticked specialty pushed the toolbar onto another row mid-click.
    el.tlCount.textContent = (list.length === 1 ? 'אירוע אחד' : list.length + ' אירועים') +
      ' · ' + (state.tlAsc ? 'מהישן לחדש' : 'מהחדש לישן');
    // The printed page has no toolbar, so it spells the filter out instead.
    el.tlPrintNote.textContent = picked.length ? 'מוצגים התחומים: ' + picked.join(', ') : '';

    if (!list.length) {
      el.tl.innerHTML = '<div class="empty"><strong>עוד אין מה להציג</strong>תורים שעברו יופיעו כאן</div>';
      return;
    }

    var todayMark = '<div class="tl-mark today"><span>היום · ' + shortDate(iso(today)) + '</span><i></i></div>';
    var od = parseISO(oldest.date);
    var startMark = '<div class="tl-mark"><span>תחילת הציר · ' + MONTHS[od.getMonth()] + ' ' + od.getFullYear() + '</span><i></i></div>';

    var html = state.tlAsc ? startMark : todayMark;
    var curMonth = null;
    list.forEach(function (a, i) {
      var p = periodOf(a.date);
      var prevP = i > 0 ? periodOf(list[i - 1].date) : -1;
      var key = String(a.date).slice(0, 7);
      if (key !== curMonth) {
        curMonth = key;
        var d0 = parseISO(a.date);
        var ago = (today.getFullYear() - d0.getFullYear()) * 12 + today.getMonth() - d0.getMonth();
        var rel = ago === 0 ? 'החודש' : ago === 1 ? 'לפני חודש' : ago === 2 ? 'לפני חודשיים' :
          ago < 12 ? 'לפני ' + ago + ' חודשים' : ago < 24 ? 'לפני שנה ויותר' : 'לפני ' + Math.floor(ago / 12) + ' שנים';
        var inMonth = list.filter(function (x) { return String(x.date).slice(0, 7) === key; }).length;
        html += '<div class="tl-row tl-month' + (p >= 0 && p === prevP ? ' in-period' : '') + '"><span class="tl-rail"></span>' +
          '<div class="tl-month-head"><h3>' + monthName(key) + '</h3><span>' + rel + '</span>' +
          '<small>' + (inMonth === 1 ? 'אירוע אחד' : inMonth + ' אירועים') + '</small></div></div>';
      }
      if (p >= 0 && p !== prevP) {
        var per = state.periods[p];
        html += '<div class="tl-row in-period"><span class="tl-rail"></span><div class="tl-period">' +
          esc(per.label) + ' · ' + shortDate(per.from) + ' עד ' + shortDate(per.to) + '</div></div>';
      }
      var d = parseISO(a.date);
      var hasDocs = docsFor(a.id).some(function (x) { return x.status !== 'missing'; });
      var sub = [a.specialty ? a.doctor : '', a.location].filter(Boolean).map(esc).join(' · ');
      html += '<div class="tl-row' + (p >= 0 ? ' in-period' : '') + '"><span class="tl-rail"><i class="tl-dot"' + specStyle(a.specialty) + '></i></span>' +
        '<button type="button" class="card tl-card" data-id="' + esc(a.id) + '"' + specStyle(a.specialty) + '>' +
        '<span class="date-block"><span class="day">' + d.getDate() + '</span><span class="wd">' + DAYS[d.getDay()] + '</span></span>' +
        '<span class="card-body"><span class="title" style="display:block">' + esc(a.specialty || a.doctor) + '</span>' +
        '<span class="meta"><span style="overflow:hidden;text-overflow:ellipsis">' + (sub || '—') + '</span>' +
        (hasDocs ? '<span class="tl-docs" role="img" aria-label="יש מסמכים">' + I.doc + '</span>' : '') + '</span></span>' +
        '<span class="chev">' + I.chev + '</span></button></div>';
    });
    html += state.tlAsc ? todayMark : startMark;
    el.tl.innerHTML = html;
  }

  // -------------------------------------------------------------- medications

  var WEEK_DAYS = DAYS.map(function (d) { return 'יום ' + d; });
  var CAMERA = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/></svg>';

  /**
   * Whatever the server holds, shaped into what the screen expects. One entry
   * is one medication, however many times a day it is taken — so its photos
   * are attached once. Entries saved before that carry a single `when`.
   */
  function readMeds(doc) {
    var items = doc && Array.isArray(doc.items) ? doc.items : [];
    return {
      items: items.filter(function (m) { return m && m.name; }).map(function (m) {
        var times = Array.isArray(m.times) ? m.times : (m.when ? [m.when] : []);
        return {
          id: String(m.id || ''), name: String(m.name), generic: String(m.generic || ''),
          weekly: m.weekly === true,
          times: times.map(String).filter(Boolean),
          amount: String(m.amount || ''), purpose: String(m.purpose || ''),
          photos: (Array.isArray(m.photos) ? m.photos : []).filter(function (p) { return p && p.id; })
            .map(function (p) { return { id: String(p.id), name: String(p.name || '') }; })
        };
      }),
      notes: String((doc && doc.notes) || ''),
      updated_at: String((doc && doc.updated_at) || '')
    };
  }
  function medById(id) {
    return state.meds.items.filter(function (m) { return m.id === id; })[0] || null;
  }

  /**
   * The table is read by the hour, so a medication taken at 08:00 and 18:00
   * gets a row in each — two rows, one entry. Order within an hour is the
   * order the user entered.
   */
  function medRows(weekly) {
    var rows = [];
    state.meds.items.forEach(function (m, i) {
      if (m.weekly !== weekly) return;
      (m.times.length ? m.times : ['']).forEach(function (t) { rows.push({ time: t, med: m, i: i }); });
    });
    var rank = function (r) { return weekly ? WEEK_DAYS.indexOf(r.time) : 0; };
    return rows.sort(function (x, y) {
      return (weekly ? rank(x) - rank(y) : x.time.localeCompare(y.time)) || x.i - y.i;
    });
  }

  function renderMeds() {
    if (!el.meds) return;
    var items = state.meds.items;
    var daily = medRows(false);
    var weekly = medRows(true);

    var n = items.length;
    var updated = state.meds.updated_at ? ' · עודכן לאחרונה ' + fmtDate(state.meds.updated_at.slice(0, 10)) : '';
    el.medsCount.textContent = (n === 0 ? 'אין תרופות ברשימה' : n === 1 ? 'תרופה אחת' : n + ' תרופות') + updated;

    // The daily hour that comes up next (wrapping to the first one after the
    // last dose of the day) is tinted, so "what do I take now" is found at a glance.
    var nowT = String(new Date().getHours()).padStart(2, '0') + ':' + String(new Date().getMinutes()).padStart(2, '0');
    var hours = daily.map(function (r) { return r.time; }).filter(Boolean);
    var nextHour = hours.filter(function (t) { return t >= nowT; })[0] || hours[0] || '';

    var row = function (r, i, arr) {
      var m = r.med;
      var newGroup = i > 0 && arr[i - 1].time !== r.time;
      var isNext = !m.weekly && nextHour && r.time === nextHour;
      return '<div class="meds-row' + (newGroup ? ' new-group' : '') + (isNext ? ' is-next' : '') + '">' +
        '<span class="meds-when">' + esc(r.time || '—') + '</span>' +
        '<span class="meds-name"><span class="meds-name-line">' +
        (m.photos.length ? '<button type="button" class="meds-cam" data-med-photos="' + esc(m.id) + '" aria-label="תמונות של ' + esc(m.name) + '" title="תמונות האריזה">' + CAMERA + '</button>' : '') +
        '<b>' + esc(m.name) + '</b></span>' + (m.generic ? '<small dir="ltr">' + esc(m.generic) + '</small>' : '') + '</span>' +
        '<span class="meds-amount">' + esc(m.amount) + '</span>' +
        '<span class="meds-purpose">' + esc(m.purpose) + '</span>' +
        '<span class="meds-actions">' +
        '<button type="button" class="iconbtn" data-med-edit="' + esc(m.id) + '" aria-label="עריכת ' + esc(m.name) + '" title="עריכה">' + I.edit + '</button>' +
        '</span></div>';
    };

    if (!n) {
      el.meds.innerHTML = '<div class="empty"><strong>עוד אין תרופות ברשימה</strong>לחץ על "הוספת תרופה" כדי להתחיל</div>';
    } else {
      el.meds.innerHTML = '<div class="meds-table">' +
        '<div class="meds-row meds-th"><span>מתי</span><span>התרופה</span><span>כמה לקחת</span><span>למה משמשת</span><span></span></div>' +
        daily.map(row).join('') +
        (weekly.length ? '<div class="meds-week">פעם בשבוע בלבד, לא בכל יום</div>' + weekly.map(row).join('') : '') +
        '</div>';
    }

    var notes = state.meds.notes.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
    el.medsNotes.innerHTML = notes.length
      ? notes.map(function (l) { return '<p>' + esc(l) + '</p>'; }).join('')
      : '<p class="meds-notes-empty">אין הערות. הערות שתכתוב כאן יודפסו בתחתית הדף.</p>';
  }

  // --- photos: fetched once per session, on demand
  var photoUrls = {};
  function loadPhoto(id) {
    if (!photoUrls[id]) {
      photoUrls[id] = api.fetchMedPhoto(id).then(function (blob) { return URL.createObjectURL(blob); });
      photoUrls[id].catch(function () { delete photoUrls[id]; });
    }
    return photoUrls[id];
  }
  /**
   * Warms the cache while the medication page is already usable, so the first
   * tap on a camera shows the photo at once. Three at a time: enough to finish
   * in about the time it takes to read the list, without queueing behind a save.
   */
  var photoWarming = false;
  function preloadMedPhotos() {
    if (photoWarming || !state.meds || (navigator.connection && navigator.connection.saveData)) return;
    var ids = [];
    state.meds.items.forEach(function (m) {
      (m.photos || []).forEach(function (p) { if (!photoUrls[p.id]) ids.push(p.id); });
    });
    if (!ids.length) return;
    photoWarming = true;
    var active = 0;
    (function next() {
      if (!ids.length) { if (!active) photoWarming = false; return; }
      while (active < 3 && ids.length) {
        active++;
        loadPhoto(ids.shift()).then(done, done);
      }
      function done() { active--; next(); }
    })();
  }
  function fillPhotos(root) {
    [].slice.call(root.querySelectorAll('img[data-photo-src]')).forEach(function (img) {
      loadPhoto(img.dataset.photoSrc).then(function (url) { img.src = url; }, function () {
        img.closest('figure').classList.add('failed');
      });
    });
  }
  function renderMedPhotos() {
    var m = state.medEditing ? medById(state.medEditing) : null;
    $('#mPhotoHint').hidden = !!m;
    $('#mPhotoActions').hidden = !m;
    var box = $('#mPhotos');
    box.innerHTML = m ? m.photos.map(function (p) {
      return '<figure class="med-photo"><img alt="תמונת אריזה של ' + esc(m.name) + '" data-photo-src="' + esc(p.id) + '">' +
        '<button type="button" class="iconbtn danger" data-photo-del="' + esc(p.id) + '" aria-label="מחיקת התמונה" title="מחיקה">' + I.trash + '</button></figure>';
    }).join('') : '';
    fillPhotos(box);
  }

  /** The photos on their own, large: for checking a box against the list. */
  function openMedPhotos(m) {
    $('#dlgMedPhotosTitle').textContent = m.name;
    var box = $('#medPhotosView');
    box.innerHTML = m.photos.map(function (p) {
      return '<figure class="med-photo big"><img alt="תמונת אריזה של ' + esc(m.name) + '" data-photo-src="' + esc(p.id) + '"></figure>';
    }).join('');
    fillPhotos(box);
    el.dlgMedPhotos.showModal();
    el.dlgMedPhotos.focus();
  }

  // --- the form
  function timeRow(value) {
    return '<div class="med-time"><input type="time" value="' + esc(value) + '" aria-label="שעת נטילה">' +
      '<button type="button" class="iconbtn" data-time-del aria-label="הסרת השעה" title="הסרה">' +
      '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>';
  }
  function syncMedFreq() {
    var weekly = $('#mWeekly').checked;
    $('#mTimesField').hidden = weekly;
    $('#mDayField').hidden = !weekly;
  }

  function openMedForm(m) {
    state.medEditing = m ? m.id : null;
    $('#dlgMedTitle').textContent = m ? 'עריכת תרופה' : 'תרופה חדשה';
    $('#mName').value = m ? m.name : '';
    $('#mGeneric').value = m ? m.generic : '';
    $('#mAmount').value = m ? m.amount : '';
    $('#mPurpose').value = m ? m.purpose : '';
    $('#mWeekly').checked = !!(m && m.weekly);
    $('#mDaily').checked = !(m && m.weekly);
    var times = m && !m.weekly ? m.times.filter(function (t) { return /^\d\d:\d\d$/.test(t); }) : [];
    $('#mTimes').innerHTML = (times.length ? times : ['08:00']).map(timeRow).join('');
    $('#mDay').value = m && m.weekly && WEEK_DAYS.indexOf(m.times[0]) >= 0 ? m.times[0] : WEEK_DAYS[0];
    $('#btnMedDelete').hidden = !m;
    syncMedFreq();
    renderMedPhotos();
    el.dlgMed.showModal();
    el.dlgMed.focus();
  }

  /** The server's copy of the schedule becomes ours, on screen and in the cache. */
  function adoptMeds(doc) {
    state.meds = readMeds(doc);
    var cached = api.store.getCache();
    if (cached) {
      cached.meta = cached.meta || {};
      cached.meta.medications = doc;
      api.store.setCache(cached);
    }
    renderMeds();
  }
  /** Every change sends the whole schedule; the server's copy comes back. */
  function saveMeds(items, notes, btn, done) {
    return busy(btn, api.saveMedications(items, notes).then(function (res) {
      adoptMeds(res.medications);
      if (done) done();
    }, handleErr));
  }

  function addMedPhoto(file, btn) {
    var medId = state.medEditing;
    if (!file || !medId) return;
    busy(btn, api.prepareFile(file).then(function (payload) {
      return api.uploadMedPhoto(medId, payload);
    }).then(function (res) {
      adoptMeds(res.medications);
      renderMedPhotos();
      toast('התמונה נשמרה');
    }, handleErr));
  }

  // --- printing
  /**
   * The second printed page: every medication once, with its photos. It is
   * built only for this print, and only after every photo has arrived — a
   * print dialog opened earlier would capture empty frames.
   */
  function printMedsWithPhotos(btn) {
    var parts = [['בוקר', []], ['צהריים', []], ['ערב', []], ['פעם בשבוע בלבד', []]];
    state.meds.items.forEach(function (m) {
      var t = m.times[0] || '';
      parts[m.weekly ? 3 : t < '12:00' ? 0 : t < '16:00' ? 1 : 2][1].push(m);
    });
    el.medsSheet.innerHTML = '<h2>סדר התרופות – תמונות האריזות</h2>' + parts.map(function (part) {
      if (!part[1].length) return '';
      return '<h3>' + part[0] + '</h3><div class="sheet-grid">' + part[1].map(function (m) {
        return '<div class="sheet-card"><div class="sheet-photos">' +
          (m.photos.length ? m.photos.map(function (p) {
            return '<figure><img alt="" data-photo-src="' + esc(p.id) + '"></figure>';
          }).join('') : '<span class="sheet-none">אין תמונה</span>') +
          '</div><b>' + esc(m.name) + '</b>' +
          (m.generic ? '<small dir="ltr">' + esc(m.generic) + '</small>' : '') +
          '<strong>' + esc(m.amount) + '</strong>' +
          '<span>' + esc(m.times.join(' · ')) + (m.purpose ? ' · ' + esc(m.purpose) : '') + '</span></div>';
      }).join('') + '</div>';
    }).join('');

    var imgs = [].slice.call(el.medsSheet.querySelectorAll('img[data-photo-src]'));
    var loaded = 0;
    var label = btn.querySelector('.lbl');
    var original = label.textContent;
    var step = function () { label.textContent = ' טוען תמונות ' + loaded + '/' + imgs.length; };
    if (imgs.length) step();
    busy(btn, Promise.all(imgs.map(function (img) {
      return loadPhoto(img.dataset.photoSrc).then(function (url) {
        // Wait on the load event, not on decode(): decode() can stay pending
        // for an image that is not being painted, and this sheet is hidden.
        return new Promise(function (ready) {
          img.onload = img.onerror = ready;
          img.src = url;
        });
      }, function () { img.closest('figure').remove(); }).then(function () { loaded++; step(); });
    })).then(function () {
      label.textContent = original;
      document.body.classList.add('print-photos');
      // Not cleared on "afterprint": iOS fires that as soon as its dialog
      // opens, before the page is laid out, and the photo page vanished from
      // the printout. The next touch on the page — which cannot happen while
      // the print dialog is up — switches it off instead.
      document.addEventListener('pointerdown', function off() {
        document.removeEventListener('pointerdown', off, true);
        document.body.classList.remove('print-photos');
      }, true);
      window.print();
    }));
  }

  /**
   * The plain schedule, printed as the one drawn page: the browser's own
   * layout cannot be told to shrink to a single sheet, the drawing can.
   */
  function printMedsOnePage(btn) {
    busy(btn, loadPageFonts().then(function () {
      var url = drawMedsPages(null, 2)[0].toDataURL('image/png');
      // Created here, with its picture, so the page never holds an empty image.
      var img = el.medsSheet.parentNode.querySelector('.meds-onepage');
      if (!img) {
        img = document.createElement('img');
        img.className = 'meds-onepage';
        img.alt = '';
        img.setAttribute('aria-hidden', 'true');
        el.medsSheet.parentNode.appendChild(img);
      }
      return new Promise(function (ready) {
        img.onload = img.onerror = ready;
        img.src = url;
      });
    }).then(function () {
      document.body.classList.add('print-onepage');
      // Cleared on the next touch, not on "afterprint" (see printMedsWithPhotos).
      document.addEventListener('pointerdown', function off() {
        document.removeEventListener('pointerdown', off, true);
        document.body.classList.remove('print-onepage');
      }, true);
      window.print();
    }));
  }

  // --- printing where the browser cannot print at all
  /**
   * A site opened from the iPhone home screen has no print dialog: print() is
   * simply ignored there. The pages are drawn onto canvases instead and handed
   * to the share sheet, which offers Print and Save to Files.
   */
  function isStandalone() {
    return navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  }

  /**
   * The schedule is always one page: it is measured in a dry run first, then
   * drawn scaled down just enough to fit. `k` multiplies the resolution
   * (2 for the print dialog, where 150 dpi text looks soft).
   */
  function drawMedsPages(images, k) {
    k = k || 1;
    var W = 1240, H = 1754, M = 64, R = W - M;
    var limit = H - M;
    var FONT = '"Heebo", -apple-system, system-ui, Arial, sans-serif';
    var INK = '#1F2A37', SOFT = '#48484A', BAND = '#E8EEF4', RULE = '#C9D3DC', RULE2 = '#8FA0B0';
    var COL = { time: 140, name: 420, amount: 290 };
    COL.purpose = W - 2 * M - COL.time - COL.name - COL.amount;
    var pages = [], ctx, y;

    function newPage() {
      var cv = document.createElement('canvas');
      cv.width = W * k; cv.height = H * k;
      ctx = cv.getContext('2d');
      ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, W * k, H * k);
      ctx.setTransform(k, 0, 0, k, 0, 0);
      ctx.textBaseline = 'top';
      pages.push(cv);
      y = M;
    }
    function font(size, weight) { ctx.font = (weight || 400) + ' ' + size + 'px ' + FONT; }
    function wrap(str, maxW) {
      var out = [], line = '';
      String(str || '').split(/\s+/).filter(Boolean).forEach(function (word) {
        var next = line ? line + ' ' + word : word;
        if (line && ctx.measureText(next).width > maxW) { out.push(line); line = word; }
        else line = next;
      });
      if (line) out.push(line);
      return out;
    }
    function put(str, xRight, yTop, color, ltr) {
      ctx.direction = ltr ? 'ltr' : 'rtl';
      ctx.textAlign = 'right';
      ctx.fillStyle = color || INK;
      ctx.fillText(str, xRight, yTop);
    }
    function rule(yy, strong) {
      ctx.fillStyle = strong ? RULE2 : RULE;
      ctx.fillRect(M, yy, W - 2 * M, strong ? 3 : 1);
    }
    function band(h, label, size) {
      ctx.fillStyle = BAND; ctx.fillRect(M, y, W - 2 * M, h);
      font(size, 700); put(label, R - 16, y + (h - size) / 2 - 2);
      y += h;
    }
    function tableHead() {
      ctx.fillStyle = BAND; ctx.fillRect(M, y, W - 2 * M, 44);
      font(19, 700);
      ctx.direction = 'rtl'; ctx.textAlign = 'center'; ctx.fillStyle = INK;
      ctx.fillText('מתי', R - COL.time / 2, y + 11);
      put('התרופה', R - COL.time - 16, y + 11);
      put('כמה לקחת', R - COL.time - COL.name - 16, y + 11);
      put('למה משמשת', R - COL.time - COL.name - COL.amount - 16, y + 11);
      y += 44;
    }
    function room(h, again) { if (y + h > limit) { newPage(); if (again) again(); } }

    // ---- page one: the schedule, measured, then drawn to fit
    var probe = document.createElement('canvas').getContext('2d');
    probe.textBaseline = 'top';
    ctx = probe; y = M; limit = Infinity;
    schedule();
    var s = Math.min(1, (H - 2 * M) / (y - M));
    newPage();
    ctx.setTransform(k * s, 0, 0, k * s, W * k * (1 - s) / 2, M * k * (1 - s));
    schedule();
    ctx.setTransform(k, 0, 0, k, 0, 0);
    limit = H - M;

    function schedule() {
    font(44, 700); put('סדר התרופות', R, y); y += 60;
    font(20, 400); put(el.medsCount.textContent, R, y, SOFT); y += 44;
    tableHead();

    function row(r, i, arr, weekly) {
      var m = r.med;
      font(26, 700); var nameLines = wrap(m.name, COL.name - 32);
      font(14, 400); var genLines = wrap(m.generic, COL.name - 32);
      font(22, 600); var amtLines = wrap(m.amount, COL.amount - 32);
      font(22, 400); var purLines = wrap(m.purpose, COL.purpose - 32);
      var h = Math.max(nameLines.length * 32 + genLines.length * 19, amtLines.length * 28, purLines.length * 28, 40) + 22;
      room(h, tableHead);
      ctx.fillStyle = BAND; ctx.fillRect(R - COL.time, y, COL.time, h);
      rule(y, i > 0 && arr[i - 1].time !== r.time);
      font(weekly ? 22 : 28, 700);
      ctx.direction = 'rtl'; ctx.textAlign = 'center'; ctx.fillStyle = INK;
      ctx.fillText(r.time || '—', R - COL.time / 2, y + (h - (weekly ? 22 : 28)) / 2 - 2);
      var ty = y + 11;
      font(26, 700); nameLines.forEach(function (l) { put(l, R - COL.time - 16, ty); ty += 32; });
      font(14, 400); genLines.forEach(function (l) { put(l, R - COL.time - 16, ty, SOFT, true); ty += 19; });
      ty = y + 13;
      font(22, 600); amtLines.forEach(function (l) { put(l, R - COL.time - COL.name - 16, ty); ty += 28; });
      ty = y + 13;
      font(22, 400); purLines.forEach(function (l) { put(l, R - COL.time - COL.name - COL.amount - 16, ty, SOFT); ty += 28; });
      y += h;
    }
    medRows(false).forEach(function (r, i, arr) { row(r, i, arr, false); });
    var weekly = medRows(true);
    if (weekly.length) {
      room(52 + 70);
      rule(y, true);
      band(52, 'פעם בשבוע בלבד, לא בכל יום', 24);
      weekly.forEach(function (r, i, arr) { row(r, i, arr, true); });
    }
    rule(y, false);
    y += 18;
    font(19, 400);
    state.meds.notes.split('\n').map(function (l) { return l.trim(); }).filter(Boolean).forEach(function (note) {
      wrap(note, W - 2 * M).forEach(function (l) { room(27); put(l, R, y); y += 27; });
      y += 6;
    });

    }

    // ---- the photo pages: every medication once
    if (images) {
      newPage();
      font(34, 700); put('סדר התרופות – תמונות האריזות', R, y); y += 56;
      var GAP = 20, CW = (W - 2 * M - GAP) / 2, PH = 250;
      var parts = [['בוקר', []], ['צהריים', []], ['ערב', []], ['פעם בשבוע בלבד', []]];
      state.meds.items.forEach(function (m) {
        var t = m.times[0] || '';
        parts[m.weekly ? 3 : t < '12:00' ? 0 : t < '16:00' ? 1 : 2][1].push(m);
      });
      var measure = function (m) {
        font(24, 700); var n = wrap(m.name, CW - 32);
        font(20, 600); var a = wrap(m.amount, CW - 32);
        font(18, 400); var t = wrap(m.times.join(' · ') + (m.purpose ? ' · ' + m.purpose : ''), CW - 32);
        return { n: n, a: a, t: t, h: 16 + PH + 12 + n.length * 30 + (m.generic ? 18 : 0) + a.length * 26 + t.length * 24 + 16 };
      };
      var card = function (m, x, top, h, mm) {
        ctx.strokeStyle = RULE; ctx.lineWidth = 2; ctx.strokeRect(x + 1, top + 1, CW - 2, h - 2);
        var pics = m.photos.map(function (p) { return images[p.id]; }).filter(Boolean).slice(0, 3);
        if (!pics.length) {
          font(18, 400); ctx.direction = 'rtl'; ctx.textAlign = 'center'; ctx.fillStyle = '#6E6E73';
          ctx.fillText('אין תמונה', x + CW / 2, top + 16 + PH / 2 - 9);
        }
        var slot = (CW - 32 - (pics.length - 1) * 10) / (pics.length || 1);
        pics.forEach(function (img, k) {
          var s = Math.min(slot / img.naturalWidth, PH / img.naturalHeight);
          var w = img.naturalWidth * s, hh = img.naturalHeight * s;
          ctx.drawImage(img, x + 16 + k * (slot + 10) + (slot - w) / 2, top + 16 + (PH - hh) / 2, w, hh);
        });
        var ty = top + 16 + PH + 12, xr = x + CW - 16;
        font(24, 700); mm.n.forEach(function (l) { put(l, xr, ty); ty += 30; });
        if (m.generic) { font(13, 400); put(m.generic, xr, ty, SOFT, true); ty += 18; }
        font(20, 600); mm.a.forEach(function (l) { put(l, xr, ty); ty += 26; });
        font(18, 400); mm.t.forEach(function (l) { put(l, xr, ty, SOFT); ty += 24; });
      };
      parts.forEach(function (part) {
        var list = part[1];
        for (var i = 0; i < list.length; i += 2) {
          var m1 = measure(list[i]);
          var m2 = list[i + 1] ? measure(list[i + 1]) : null;
          var h = Math.max(m1.h, m2 ? m2.h : 0);
          room((i === 0 ? 58 : 0) + h + GAP);
          if (i === 0) { band(44, part[0], 22); y += 14; }
          // in a right-to-left sheet the first card is the right-hand one
          card(list[i], M + CW + GAP, y, h, m1);
          if (m2) card(list[i + 1], M, y, h, m2);
          y += h + GAP;
        }
      });
    }
    return pages;
  }

  /** Pages as image files, ready for the share sheet. */
  function medsPageFiles(withPhotos) {
    var ids = [];
    if (withPhotos) state.meds.items.forEach(function (m) { m.photos.forEach(function (p) { ids.push(p.id); }); });
    var images = withPhotos ? {} : null;
    return Promise.all([loadPageFonts()].concat(ids.map(function (id) {
      return loadPhoto(id).then(function (url) {
        return new Promise(function (ready) {
          var img = new Image();
          img.onload = function () { images[id] = img; ready(); };
          img.onerror = ready;
          img.src = url;
        });
      }, function () { /* a photo that will not load is left out of the sheet */ });
    }))).then(function () {
      return canvasFiles(drawMedsPages(images), 'סדר-תרופות');
    });
  }

  function loadPageFonts() {
    return document.fonts && document.fonts.load
      ? Promise.all([document.fonts.load('700 26px Heebo'), document.fonts.load('400 20px Heebo'), document.fonts.load('600 22px Heebo')]).catch(function () {})
      : Promise.resolve();
  }

  function canvasFiles(pages, prefix) {
    return Promise.all(pages.map(function (cv, i) {
      return new Promise(function (done) {
        cv.toBlob(function (blob) {
          done(new File([blob], prefix + '-' + (i + 1) + '.jpg', { type: 'image/jpeg' }));
        }, 'image/jpeg', 0.92);
      });
    }));
  }

  /** The timeline as it stands on screen (same filter, same order), as A4 pages. */
  function drawTimelinePages() {
    var W = 1240, H = 1754, M = 64, R = W - M;
    var FONT = '"Heebo", -apple-system, system-ui, Arial, sans-serif';
    var INK = '#1F2A37', SOFT = '#48484A', BAND = '#E8EEF4', RULE = '#C9D3DC';
    var DATE_W = 130, ROW_H = 84;
    var pages = [], ctx, y;

    function newPage() {
      var cv = document.createElement('canvas');
      cv.width = W; cv.height = H;
      ctx = cv.getContext('2d');
      ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, W, H);
      ctx.textBaseline = 'top';
      pages.push(cv);
      y = M;
    }
    function font(size, weight) { ctx.font = (weight || 400) + ' ' + size + 'px ' + FONT; }
    function put(str, xRight, yTop, color) {
      ctx.direction = 'rtl'; ctx.textAlign = 'right';
      ctx.fillStyle = color || INK;
      ctx.fillText(str, xRight, yTop);
    }
    // Cut to one line: a row has a fixed height so the paging stays simple.
    function fit(str, maxW) {
      str = String(str || '');
      if (ctx.measureText(str).width <= maxW) return str;
      while (str && ctx.measureText(str + '…').width > maxW) str = str.slice(0, -1);
      return str + '…';
    }
    function room(h) { if (y + h > H - M) newPage(); }

    var list = timelineList();
    newPage();
    font(44, 700); put('ציר זמן', R, y); y += 60;
    font(20, 400); put(el.tlCount.textContent, R, y, SOFT); y += 30;
    if (el.tlPrintNote.textContent) { put(fit(el.tlPrintNote.textContent, W - 2 * M), R, y, SOFT); y += 30; }
    y += 14;

    var curMonth = null, curPeriod = -1;
    list.forEach(function (a) {
      var key = String(a.date).slice(0, 7);
      if (key !== curMonth) {
        curMonth = key;
        var inMonth = list.filter(function (x) { return String(x.date).slice(0, 7) === key; }).length;
        room(48 + ROW_H);
        ctx.fillStyle = BAND; ctx.fillRect(M, y, W - 2 * M, 48);
        font(24, 700); put(monthName(key), R - 16, y + 10);
        font(18, 400);
        ctx.direction = 'rtl'; ctx.textAlign = 'left'; ctx.fillStyle = SOFT;
        ctx.fillText(inMonth === 1 ? 'אירוע אחד' : inMonth + ' אירועים', M + 16, y + 14);
        y += 48;
      }
      var p = periodOf(a.date);
      if (p >= 0 && p !== curPeriod) {
        var per = state.periods[p];
        room(40 + ROW_H);
        font(19, 600);
        put(per.label + ' · ' + shortDate(per.from) + ' עד ' + shortDate(per.to), R - 16, y + 10, SOFT);
        y += 40;
      }
      curPeriod = p;

      room(ROW_H);
      var d = parseISO(a.date);
      var name = specName(a.specialty);
      ctx.fillStyle = name === SPEC_NON_MEDICAL ? 'hsl(220 9% 55%)' : 'hsl(' + specHue(a.specialty) + ' 75% 55%)';
      ctx.fillRect(R - 6, y + 12, 6, ROW_H - 24);
      ctx.direction = 'rtl'; ctx.textAlign = 'center'; ctx.fillStyle = INK;
      font(30, 700); ctx.fillText(String(d.getDate()), R - DATE_W / 2, y + 12);
      font(16, 400); ctx.fillStyle = SOFT; ctx.fillText('יום ' + DAYS[d.getDay()], R - DATE_W / 2, y + 50);
      var x = R - DATE_W - 12, maxW = x - M - 16;
      var hasDocs = docsFor(a.id).some(function (doc) { return doc.status !== 'missing'; });
      var sub = [a.specialty ? a.doctor : '', a.location, a.time].filter(Boolean).join(' · ');
      font(24, 700); put(fit(a.specialty || a.doctor, maxW), x, y + 14);
      font(19, 400); put(fit((sub || '—') + (hasDocs ? ' · יש מסמכים' : ''), maxW), x, y + 48, SOFT);
      y += ROW_H;
      ctx.fillStyle = RULE; ctx.fillRect(M, y - 1, W - 2 * M, 1);
    });
    if (!list.length) { font(22, 400); put('אין אירועים להצגה', R, y, SOFT); }
    return pages;
  }

  function timelinePageFiles() {
    return loadPageFonts().then(function () { return canvasFiles(drawTimelinePages(), 'ציר-זמן'); });
  }

  /**
   * The share sheet must open straight from a tap. Preparing the pages can
   * outlast that permission, so when the first attempt is refused the button
   * keeps the finished pages and a second tap opens the sheet at once.
   */
  function shareMedsPages(btn, withPhotos) {
    sharePages(btn, function () { return medsPageFiles(withPhotos); }, 'סדר התרופות');
  }

  function sharePages(btn, makeFiles, title) {
    var label = btn.querySelector('.lbl');
    var open = function (files) {
      return navigator.share({ files: files, title: title }).then(function () { return true; }, function (err) {
        return err && err.name === 'AbortError';
      });
    };
    var reset = function () {
      btn._files = null;
      btn.classList.remove('is-ready');
      if (btn.dataset.label) label.textContent = btn.dataset.label;
    };
    if (btn._files) {
      var files = btn._files;
      reset();
      open(files);
      return;
    }
    busy(btn, makeFiles().then(function (files) {
      if (!navigator.canShare || !navigator.canShare({ files: files })) {
        toast('אי אפשר להדפיס מכאן. פתח את האתר ב-Safari כדי להדפיס.');
        return;
      }
      return open(files).then(function (done) {
        if (done) return;
        btn._files = files;
        btn.dataset.label = label.textContent;
        label.textContent = ' מוכן, לחץ שוב';
        btn.classList.add('is-ready');
      });
    }, handleErr));
  }

  // ---------------------------------------------------------------- pet

  /** The page title: the name from the profile, or a neutral word. */
  function petName() { return (state.pet && state.pet.profile.name) || 'חיית מחמד'; }

  function addMonths(dateStr, n) {
    var d = parseISO(dateStr);
    var day = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + n);
    // 31 August + 6 months is the last day of February, not 3 March
    d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
    return iso(d);
  }

  /** A treatment in a visit row: the name, and its detail in quieter ink. Plain
   *  text, not a coloured pill: a row of five tints read as noise, not as data. */
  function petChip(it) {
    return '<span class="pet-item">' + esc(it.name) +
      (it.note ? ' <small>(' + esc(it.note) + ')</small>' : '') + '</span>';
  }

  /** Does this visit item count as that catalog entry? By id, else by name. */
  function petMatches(it, c) { return it.id ? it.id === c.id : it.name === c.name; }

  /**
   * For every catalog entry: when it was last done and, when it repeats, when
   * it is due again. Sorted by what needs attention first.
   */
  function petStatus() {
    if (!state.pet) return [];
    var visits = state.pet.visits;
    return state.pet.profile.catalog.map(function (c) {
      var last = '';
      visits.forEach(function (v) {
        if (v.date > last && v.items.some(function (it) { return petMatches(it, c); })) last = v.date;
      });
      var next = last && c.months ? addMonths(last, c.months) : '';
      return { c: c, last: last, next: next, days: next ? dayDiff(next) : null };
    }).sort(function (a, b) {
      if ((a.days === null) !== (b.days === null)) return a.days === null ? 1 : -1;
      return (a.days || 0) - (b.days || 0);
    });
  }

  /** Vaccines stand apart from the routine treatments: they get their own colour. */
  function petIsVaccine(it) { return /חיסון/.test(it.name || ''); }

  function petDueText(s) {
    if (s.days === null) return '';
    if (s.days < 0) return 'עבר לפני ' + (-s.days === 1 ? 'יום' : -s.days + ' ימים');
    if (s.days === 0) return 'היום';
    if (s.days === 1) return 'מחר';
    return 'בעוד ' + s.days + ' ימים';
  }
  function petDueClass(s) {
    return s.days === null ? '' : s.days < 0 ? 'late' : s.days <= 14 ? 'soon' : 'ok';
  }

  /** What the catalog says the treatments of a visit cost. */
  function petEstimate(items) {
    var cat = state.pet ? state.pet.profile.catalog : [];
    return items.reduce(function (sum, it) {
      var c = cat.filter(function (x) { return petMatches(it, x); })[0];
      return sum + (c ? c.price : 0);
    }, 0);
  }

  function topicDocs(topic) {
    var out = state.documents.filter(function (d) { return d.topic === topic; });
    return state.pendingUploads.filter(function (p) { return p.topic === topic; }).concat(out);
  }

  function renderPet() {
    if (!el.viewPet || !state.pet) return;
    var visits = state.pet.visits;
    var cat = state.pet.profile.catalog;
    document.querySelectorAll('.pet-name-label').forEach(function (n) { n.textContent = petName(); });
    var first = visits.length ? visits[visits.length - 1].date.slice(0, 4) : '';
    el.petCount.textContent = visits.length
      ? (visits.length === 1 ? 'ביקור אחד' : visits.length + ' ביקורים') + (first ? ' · מאז ' + first : '')
      : 'עוד אין ביקורים';

    // --- when each treatment is due: the page's focal point
    var status = petStatus();
    el.petStatus.innerHTML = '<div class="section-head"><h3>מתי הטיפול הבא</h3></div>' + (status.length
      ? '<ul class="pet-due">' + status.map(function (s) {
          return '<li class="' + petDueClass(s) + (petIsVaccine(s.c) ? ' vaccine' : '') + '">' +
            '<div class="pet-due-main"><b>' + esc(s.c.name) + '</b>' +
            '<span>' + (s.last ? 'אחרון ' + fmtShort(s.last) : 'עוד לא נרשם') +
            (s.c.months ? ' · כל ' + monthsText(s.c.months) : '') + '</span></div>' +
            (s.next ? '<div class="pet-due-when"><b>' + petDueText(s) + '</b><span>' + fmtShort(s.next) + '</span></div>' : '') +
            '</li>';
        }).join('') + '</ul>'
      : '<div class="empty" style="padding:16px"><strong>אין עדיין טיפולים במחירון</strong>' +
        'הוסף אותם ב"מחירון וטיפולים", עם כל כמה חודשים הם חוזרים</div>');

    // --- documents: a row here, the list on its own page
    var docs = topicDocs('pet');
    el.petMain.hidden = !!state.petDocs;
    el.petDocsPage.hidden = !state.petDocs;
    var docsText = docs.length ? (docs.length === 1 ? 'מסמך אחד' : docs.length + ' מסמכים') : 'עוד אין מסמכים';
    $('#petDocsSub').textContent = docsText;
    el.petDocsCount.textContent = docsText;
    el.petDocs.innerHTML = docs.length ? docs.map(docRow).join('')
      : '<li class="empty"><strong>עוד אין מסמכים</strong>פנקס חיסונים, רישיונות, קבלות, סיכומי ביקור</li>';
    if (state.petDocs) return;

    // --- history, by year
    if (!visits.length) {
      el.petHistory.innerHTML = cat.length
        ? '<div class="empty"><strong>עוד אין ביקורים</strong>לחץ על "ביקור חדש" אחרי הטיפול הבא</div>' : '';
      return;
    }
    var html = '';
    var year = '';
    visits.forEach(function (v) {
      var y = v.date.slice(0, 4);
      if (y !== year) {
        if (year) html += '</div>';
        year = y;
        var inYear = visits.filter(function (x) { return x.date.slice(0, 4) === y; });
        var paid = inYear.reduce(function (s, x) { return s + (Number(x.cost) || 0); }, 0);
        html += '<div class="pet-year"><h3>' + y + '</h3><span>' +
          (inYear.length === 1 ? 'ביקור אחד' : inYear.length + ' ביקורים') +
          (paid ? ' · שולם ' + paid.toLocaleString('he-IL') + ' ₪' : '') + '</span></div><div class="cards">';
      }
      var d = parseISO(v.date);
      var est = Number(v.cost) ? 0 : petEstimate(v.items);
      html += '<button type="button" class="card pet-visit' + (v.items.some(petIsVaccine) ? ' vaccine' : '') + '" data-visit="' + esc(v.id) + '">' +
        '<span class="date-block"><span class="day">' + d.getDate() + '</span><span class="wd">' + MONTHS[d.getMonth()] + '</span></span>' +
        '<span class="card-body"><span class="pet-items">' + v.items.map(petChip).join(', ') + '</span>' +
        (v.note ? '<span class="meta">' + esc(v.note) + '</span>' : '') + '</span>' +
        '<span class="pet-cost">' + (Number(v.cost) ? Number(v.cost).toLocaleString('he-IL') + ' ₪'
          : est ? '<small>כ-' + est.toLocaleString('he-IL') + ' ₪</small>' : '') + '</span>' +
        '</button>';
    });
    el.petHistory.innerHTML = html + '</div>';
  }

  function monthsText(n) {
    if (n === 1) return 'חודש';
    if (n === 2) return 'חודשיים';
    if (n === 12) return 'שנה';
    if (n === 24) return 'שנתיים';
    if (n % 12 === 0) return n / 12 + ' שנים';
    return n + ' חודשים';
  }

  /** The "more" page: documents and the topic pages, each with a one-line status. */
  function renderMore() {
    if (!el.moreList) return;
    var nDocs = generalDocs().length;
    var rows = [{ nav: 'docs', icon: 'folder', title: 'מסמכים כלליים',
                  sub: nDocs ? (nDocs === 1 ? 'מסמך אחד' : nDocs + ' מסמכים') : 'אין מסמכים' }];
    if (state.pet) {
      var top = petStatus().filter(function (s) { return s.next; })[0];
      rows.push({ nav: 'pet', icon: 'paw', title: petName(),
                  sub: top ? top.c.name + ' ' + petDueText(top) : 'יומן טיפולים',
                  cls: top ? petDueClass(top) : '' });
    }
    if (state.insurance) {
      var first = insItems().filter(function (x) { return x.st.days !== null; })[0];
      rows.push({ nav: 'insurance', icon: 'shield', title: 'ביטוחים',
                  sub: first ? insTitle(first) + ': ' + first.st.text : (state.insurance.length ? 'כל הביטוחים' : 'עוד אין ביטוחים'),
                  cls: first ? first.st.cls : '' });
    }
    el.moreList.innerHTML = rows.map(function (r) {
      return '<button type="button" class="more-row" data-nav-to="' + r.nav + '">' +
        '<span class="more-icon ' + r.icon + '" aria-hidden="true">' + I[r.icon] + '</span>' +
        '<span class="more-text"><b>' + esc(r.title) + '</b><span class="' + (r.cls || '') + '">' + esc(r.sub) + '</span></span>' +
        '<span class="chev" aria-hidden="true">' + I.chev + '</span></button>';
    }).join('');
  }

  // --- the visit form

  function openPetForm(v) {
    state.petEditing = v ? v.id : null;
    $('#dlgPetTitle').textContent = v ? 'עריכת ביקור' : 'ביקור חדש';
    $('#pDate').value = v ? v.date : iso(today);
    $('#pCost').value = v && v.cost ? v.cost : '';
    $('#pNote').value = v ? v.note : '';
    $('#btnPetDelete').hidden = !v;
    var items = v ? v.items : [];
    var cat = state.pet.profile.catalog;
    // entries no longer in the catalog still show, so editing never drops them
    var extra = items.filter(function (it) { return !cat.some(function (c) { return petMatches(it, c); }); })
      .map(function (it) { return { id: it.id, name: it.name, price: 0 }; });
    $('#pItems').innerHTML = cat.concat(extra).map(function (c, i) {
      var it = items.filter(function (x) { return petMatches(x, c); })[0];
      return '<div class="pet-opt' + (it ? ' on' : '') + '" data-id="' + esc(c.id || '') + '" data-name="' + esc(c.name) + '" data-price="' + (c.price || 0) + '">' +
        '<label><input type="checkbox"' + (it ? ' checked' : '') + '>' +
        '<span>' + esc(c.name) + '</span>' + (c.price ? '<small>' + c.price + ' ₪</small>' : '') + '</label>' +
        '<input type="text" class="pet-opt-note" placeholder="פירוט (זריקה, כדור…)" value="' + esc(it ? it.note : '') + '" aria-label="פירוט ' + esc(c.name) + '">' +
        '</div>';
    }).join('') || '<p class="doc-sub">אין טיפולים במחירון. אפשר לכתוב בהערה, או להוסיף אותם ב"מחירון וטיפולים".</p>';
    syncPetCost();
    el.dlgPet.showModal();
    el.dlgPet.focus();
  }

  function petFormItems() {
    return [].slice.call(document.querySelectorAll('#pItems .pet-opt')).filter(function (o) {
      return o.querySelector('input[type="checkbox"]').checked;
    }).map(function (o) {
      return { id: o.dataset.id, name: o.dataset.name, note: o.querySelector('.pet-opt-note').value.trim() };
    });
  }

  function syncPetCost() {
    var est = petEstimate(petFormItems());
    $('#pCostHint').textContent = est ? est.toLocaleString('he-IL') + ' ₪' : '—';
    $('#pCost').placeholder = est ? String(est) : '';
  }

  // --- the catalog form

  function ppRow(c) {
    c = c || { id: '', name: '', price: '', months: '' };
    return '<div class="pp-row" data-id="' + esc(c.id) + '">' +
      '<input class="pp-name" placeholder="שם הטיפול" aria-label="שם הטיפול" value="' + esc(c.name) + '">' +
      '<input class="pp-price" inputmode="decimal" placeholder="₪" aria-label="מחיר" value="' + esc(c.price || '') + '">' +
      '<input class="pp-months" inputmode="numeric" placeholder="חודשים" aria-label="כל כמה חודשים" value="' + esc(c.months || '') + '">' +
      '<button type="button" class="iconbtn danger pp-del" aria-label="הסרת הטיפול">' + I.trashSmall + '</button></div>';
  }
  function openPetProfile() {
    $('#ppName').value = state.pet.profile.name;
    $('#ppRows').innerHTML = '<div class="pp-row pp-head" aria-hidden="true"><span>טיפול</span><span>מחיר ₪</span><span>כל כמה חודשים</span><span></span></div>' +
      (state.pet.profile.catalog.length ? state.pet.profile.catalog : [null]).map(ppRow).join('');
    el.dlgPetProfile.showModal();
    el.dlgPetProfile.focus();
  }

  function wirePet() {
    // wire() runs again after a re-login; these listeners are added once
    if (!el.viewPet || wirePet.done) return;
    wirePet.done = true;
    el.viewMore.addEventListener('click', function (e) {
      var row = e.target.closest('[data-nav-to]');
      if (row) goto('#/' + row.dataset.navTo);
    });
    el.viewPet.addEventListener('click', function (e) {
      if (e.target.closest('#petAdd')) { openPetForm(null); return; }
      if (e.target.closest('#petCatalog')) { openPetProfile(); return; }
      if (e.target.closest('[data-pet-docs]')) { goto('#/pet/docs'); return; }
      if (e.target.closest('[data-pet-back]')) { goto('#/pet'); return; }
      if (e.target.closest('#petUpload')) {
        state.uploadTarget = null;
        state.uploadTopic = null;
        state.replaceDoc = null;
        state.uploadTopic = 'pet';
        el.fileInput.click();
        return;
      }
      var card = e.target.closest('[data-visit]');
      if (card) {
        var v = state.pet.visits.filter(function (x) { return x.id === card.dataset.visit; })[0];
        if (v) openPetForm(v);
        return;
      }
      docListClick(e);
    });

    $('#pItems').addEventListener('change', function (e) {
      var opt = e.target.closest('.pet-opt');
      if (opt && e.target.type === 'checkbox') {
        opt.classList.toggle('on', e.target.checked);
        if (e.target.checked) opt.querySelector('.pet-opt-note').focus();
      }
      syncPetCost();
    });
    $('#petForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var payload = {
        id: state.petEditing || '',
        date: $('#pDate').value,
        items: petFormItems(),
        cost: $('#pCost').value.trim(),
        note: $('#pNote').value.trim()
      };
      if (!payload.items.length && !payload.note) { toast('סמן לפחות טיפול אחד או כתוב הערה'); return; }
      busy(e.submitter || $('#btnPetSave'), api.savePetVisit(payload).then(function (res) {
        var list = state.pet.visits.filter(function (x) { return x.id !== res.visit.id; });
        list.push(res.visit);
        list.sort(function (a, b) { return b.date.localeCompare(a.date); });
        state.pet.visits = list;
        el.dlgPet.close();
        toast(payload.id ? 'הביקור עודכן' : 'הביקור נשמר');
        renderAll();
        flash('[data-visit="' + CSS.escape(res.visit.id) + '"]');
      }, handleErr));
    });
    $('#btnPetDelete').addEventListener('click', function () {
      var id = state.petEditing;
      var v = state.pet.visits.filter(function (x) { return x.id === id; })[0];
      if (!v) return;
      el.dlgPet.close();
      askConfirm('למחוק את הביקור?', 'הביקור מ-' + fmtDate(v.date) + ' יימחק מהיומן. מסמכים שהועלו לא נמחקים.', function () {
        return api.deletePetVisit(id).then(function () {
          collapse('[data-visit="' + CSS.escape(id) + '"]', function () {
            state.pet.visits = state.pet.visits.filter(function (x) { return x.id !== id; });
            toast('הביקור נמחק');
            renderAll();
          });
        });
      });
    });

    $('#ppAdd').addEventListener('click', function () {
      $('#ppRows').insertAdjacentHTML('beforeend', ppRow(null));
      $('#ppRows .pp-row:last-child .pp-name').focus();
    });
    $('#ppRows').addEventListener('click', function (e) {
      var del = e.target.closest('.pp-del');
      if (del) del.closest('.pp-row').remove();
    });
    $('#petProfileForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var catalog = [].slice.call(document.querySelectorAll('#ppRows .pp-row:not(.pp-head)')).map(function (r) {
        return {
          id: r.dataset.id,
          name: r.querySelector('.pp-name').value.trim(),
          price: Number(r.querySelector('.pp-price').value.replace(/[^\d.]/g, '')) || 0,
          months: Math.round(Number(r.querySelector('.pp-months').value) || 0)
        };
      }).filter(function (c) { return c.name; });
      busy(e.submitter || $('#btnPetProfileSave'), api.savePetProfile($('#ppName').value.trim(), catalog).then(function (res) {
        state.pet.profile = res.profile;
        el.dlgPetProfile.close();
        toast('המחירון נשמר');
        renderAll();
      }, handleErr));
    });
  }

  // ---------------------------------------------------------------- insurance

  var INS_KIND = {
    car: { label: 'ביטוח רכב', icon: 'car' },
    home: { label: 'ביטוח דירה', icon: 'home' },
    pet: { label: 'ביטוח חיית מחמד', icon: 'paw' },
    care: { label: 'ביטוח סיעודי', icon: 'care' },
    license: { label: 'רישיון רכב', icon: 'license' },
    other: { label: 'ביטוח', icon: 'shield' }
  };

  function insTitle(item) {
    if (item.title) return item.title;
    if (item.kind === 'pet' && state.pet && state.pet.profile.name) return 'ביטוח ' + state.pet.profile.name;
    return (INS_KIND[item.kind] || INS_KIND.other).label;
  }

  /** Rows grouped into insurances; the period with the latest start is the current one. */
  function insItems() {
    var by = {};
    var order = [];
    (state.insurance || []).forEach(function (r) {
      if (!by[r.item_id]) { by[r.item_id] = []; order.push(r.item_id); }
      by[r.item_id].push(r);
    });
    return order.map(function (id) {
      var periods = by[id].slice().sort(function (a, b) { return b.start.localeCompare(a.start); });
      var cur = periods[0];
      return { id: id, kind: cur.kind, title: cur.title, periods: periods, cur: cur, st: insStatus(cur) };
    }).sort(function (a, b) {
      // what runs out first comes first; open-ended cover goes last
      if ((a.st.days === null) !== (b.st.days === null)) return a.st.days === null ? 1 : -1;
      return (a.st.days || 0) - (b.st.days || 0);
    });
  }

  function insStatus(p) {
    if (!p.end) return { days: null, cls: 'ok', text: 'ללא תאריך סיום' };
    var days = dayDiff(p.end);
    if (days < 0) return { days: days, cls: 'late', text: 'הסתיים לפני ' + (-days === 1 ? 'יום' : -days + ' ימים') };
    if (p.start > iso(today)) return { days: days, cls: 'ok', text: 'מתחיל ב-' + fmtShort(p.start) };
    return { days: days, cls: days <= 30 ? 'soon' : 'ok',
             text: 'בתוקף עד ' + fmtShort(p.end) + ' · ' + (days === 0 ? 'היום' : days === 1 ? 'מחר' : 'בעוד ' + days + ' ימים') };
  }

  function insDocs(periodId) {
    var out = state.documents.filter(function (d) { return d.topic === 'insurance' && d.ref_id === periodId; });
    return state.pendingUploads.filter(function (p) { return p.topic === 'insurance' && p.ref_id === periodId; }).concat(out);
  }

  function money(v) { return Number(v) ? Number(v).toLocaleString('he-IL') + ' ₪' : ''; }

  function renderInsurance() {
    if (!el.viewInsurance || !state.insurance) return;
    var items = insItems();
    var item = state.insItem && items.filter(function (x) { return x.id === state.insItem; })[0];
    el.insList.hidden = !!item;
    el.insDetail.hidden = !item;
    if (item) { renderInsDetail(item); return; }

    var active = items.filter(function (x) { return x.st.days === null || x.st.days >= 0; });
    var yearly = active.reduce(function (s, x) { return s + (Number(x.cur.cost) || 0); }, 0);
    el.insCount.textContent = items.length
      ? (items.length === 1 ? 'ביטוח אחד' : items.length + ' ביטוחים') + (yearly ? ' · ' + money(yearly) + ' בשנה' : '')
      : '';
    el.insCards.innerHTML = items.length ? items.map(function (x) {
      var k = INS_KIND[x.kind] || INS_KIND.other;
      return '<button type="button" class="card ins-card" data-ins-item="' + esc(x.id) + '">' +
        '<span class="ins-icon ' + esc(x.kind) + '" aria-hidden="true">' + I[k.icon] + '</span>' +
        '<span class="card-body"><span class="title" style="display:block">' + esc(insTitle(x)) + '</span>' +
        '<span class="meta">' + esc(x.cur.company || '—') + (x.cur.cost ? ' · ' + money(x.cur.cost) : '') + '</span>' +
        '<span class="ins-pill ' + x.st.cls + '">' + esc(x.st.text) + '</span></span>' +
        '<span class="chev">' + I.chev + '</span></button>';
    }).join('')
      : '<div class="panel empty"><strong>עוד אין ביטוחים</strong>' +
        '<p>לכל ביטוח שומרים מתי הוא מתחיל ומסתיים, אצל מי ובכמה. בחידוש, הקודם עובר להיסטוריה.</p>' +
        '<button type="button" class="btn primary" data-ins-new>' + I.plus + ' ביטוח חדש</button></div>';
  }

  function renderInsDetail(item) {
    var k = INS_KIND[item.kind] || INS_KIND.other;
    var cur = item.cur;
    var docs = insDocs(cur.id);
    var past = item.periods.slice(1);
    el.insDetail.innerHTML =
      '<button type="button" class="btn ghost ins-back" data-ins-back>' + I.back + ' ביטוחים</button>' +
      '<div class="page-head has-actions"><div><h2>' + esc(insTitle(item)) + '</h2>' +
        '<p>' + (item.periods.length === 1 ? 'תקופה אחת' : item.periods.length + ' תקופות') + '</p></div>' +
        '<div class="head-actions"><span class="ins-icon big ' + esc(item.kind) + '" aria-hidden="true">' + I[k.icon] + '</span></div></div>' +

      '<section class="panel ins-current">' +
        '<div class="section-head"><h3>התקופה הנוכחית</h3>' +
          '<button type="button" class="btn small" data-ins-edit="' + esc(cur.id) + '">' + I.edit + ' עריכה</button></div>' +
        '<dl class="kv ins-kv">' +
          '<dt>חברה</dt><dd>' + esc(cur.company || '—') + '</dd>' +
          '<dt>תקופה</dt><dd>' + fmtDate(cur.start) + (cur.end ? ' – ' + fmtDate(cur.end) : ' · ללא תאריך סיום') + '</dd>' +
          '<dt>מחיר לשנה</dt><dd>' + (money(cur.cost) || '—') + '</dd>' +
        '</dl>' +
        '<div class="ins-status"><span class="ins-pill ' + item.st.cls + '">' + esc(item.st.text) + '</span>' +
          '<button type="button" class="btn primary" data-ins-renew>חידוש</button></div>' +
      '</section>' +

      '<section class="panel section">' +
        '<div class="section-head"><h3>מסמכים<span>' + docs.length + '</span></h3>' +
          '<button type="button" class="btn small" data-ins-upload="' + esc(cur.id) + '">' + I.upload + ' העלאת מסמך</button></div>' +
        '<ul class="docs-list">' + (docs.length ? docs.map(docRow).join('')
          : '<li class="doc-sub pet-docs-empty">פוליסה, קבלה, תנאי הכיסוי</li>') + '</ul>' +
      '</section>' +

      (past.length ? '<section class="panel section"><div class="section-head"><h3>תקופות קודמות<span>' + past.length + '</span></h3></div>' +
        '<ul class="ins-history">' + past.map(function (p) {
          var pd = insDocs(p.id);
          return '<li><button type="button" class="ins-hist-row" data-ins-edit="' + esc(p.id) + '">' +
            '<span class="ins-hist-main"><b>' + fmtShort(p.start) + (p.end ? ' – ' + fmtShort(p.end) : '') + '</b>' +
            '<span>' + esc(p.company || '—') + '</span></span>' +
            '<span class="ins-hist-cost">' + (money(p.cost) || '') + '</span></button>' +
            (pd.length ? '<ul class="docs-list ins-hist-docs">' + pd.map(docRow).join('') + '</ul>' : '') + '</li>';
        }).join('') + '</ul></section>' : '');
  }

  /** mode: 'new' | 'renew' | 'edit' */
  function openInsForm(mode, period, item) {
    state.insEditing = { mode: mode, id: mode === 'edit' ? period.id : '', itemId: item ? item.id : '' };
    $('#dlgInsTitle').textContent = mode === 'new' ? 'ביטוח חדש' : mode === 'renew' ? 'חידוש ' + insTitle(item) : 'עריכת תקופה';
    $('#iKindRow').hidden = mode === 'renew';
    $('#iKind').value = item ? item.kind : 'car';
    $('#iTitle').value = item ? item.title : '';
    $('#btnInsDelete').hidden = mode !== 'edit';
    if (mode === 'renew') {
      // the new period picks up where the current one ends, a year long, same company
      var from = period.end ? iso(new Date(parseISO(period.end).getTime() + 86400000)) : iso(today);
      var to = addMonths(from, 12);
      $('#iCompany').value = period.company;
      $('#iStart').value = from;
      $('#iEnd').value = iso(new Date(parseISO(to).getTime() - 86400000));
      $('#iCost').value = '';
      $('#iCost').placeholder = period.cost ? 'בשנה הקודמת ' + period.cost : '';
    } else {
      $('#iCompany').value = period ? period.company : '';
      $('#iStart').value = period ? period.start : iso(today);
      $('#iEnd').value = period ? period.end : '';
      $('#iCost').value = period ? period.cost : '';
      $('#iCost').placeholder = '';
    }
    el.dlgIns.showModal();
    el.dlgIns.focus();
  }

  function insFind(periodId) {
    var items = insItems();
    for (var i = 0; i < items.length; i++) {
      for (var j = 0; j < items[i].periods.length; j++) {
        if (items[i].periods[j].id === periodId) return { item: items[i], period: items[i].periods[j] };
      }
    }
    return null;
  }

  function wireInsurance() {
    if (!el.viewInsurance || wireInsurance.done) return;
    wireInsurance.done = true;
    el.viewInsurance.addEventListener('click', function (e) {
      if (e.target.closest('#insAdd') || e.target.closest('[data-ins-new]')) { openInsForm('new', null, null); return; }
      var card = e.target.closest('[data-ins-item]');
      if (card) { goto('#/insurance/' + encodeURIComponent(card.dataset.insItem)); return; }
      if (e.target.closest('[data-ins-back]')) { goto('#/insurance'); return; }
      var item = insItems().filter(function (x) { return x.id === state.insItem; })[0];
      if (e.target.closest('[data-ins-renew]') && item) { openInsForm('renew', item.cur, item); return; }
      var ed = e.target.closest('[data-ins-edit]');
      if (ed) { var f = insFind(ed.dataset.insEdit); if (f) openInsForm('edit', f.period, f.item); return; }
      var up = e.target.closest('[data-ins-upload]');
      if (up) {
        state.uploadTarget = null;
        state.replaceDoc = null;
        state.uploadTopic = 'insurance';
        state.uploadRef = up.dataset.insUpload;
        el.fileInput.click();
        return;
      }
      docListClick(e);
    });
    $('#insForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var ed = state.insEditing;
      var payload = {
        id: ed.id, itemId: ed.mode === 'renew' ? ed.itemId : '',
        kind: $('#iKind').value, title: $('#iTitle').value.trim(),
        company: $('#iCompany').value.trim(), start: $('#iStart').value, end: $('#iEnd').value,
        cost: $('#iCost').value.trim()
      };
      busy(e.submitter || $('#btnInsSave'), api.saveInsurance(payload).then(function (res) {
        state.insurance = res.insurance;
        el.dlgIns.close();
        toast(ed.mode === 'renew' ? 'החידוש נשמר. התקופה הקודמת עברה להיסטוריה' : 'נשמר');
        // a new insurance opens on its own page
        if (ed.mode === 'new') {
          var newest = res.insurance.slice().sort(function (a, b) { return b.created_at.localeCompare(a.created_at); })[0];
          if (newest) { goto('#/insurance/' + encodeURIComponent(newest.item_id)); return; }
        }
        renderAll();
      }, handleErr));
    });
    $('#btnInsDelete').addEventListener('click', function () {
      var f = insFind(state.insEditing.id);
      if (!f) return;
      el.dlgIns.close();
      var last = f.item.periods.length === 1;
      askConfirm(last ? 'למחוק את הביטוח?' : 'למחוק את התקופה?',
        (last ? 'זו התקופה היחידה, אז הביטוח כולו יימחק מהרשימה.' : 'התקופה ' + fmtDate(f.period.start) + ' תימחק מההיסטוריה.') +
        ' הקבצים שהועלו נשארים בתיקייה בדרייב.', function () {
        return api.deleteInsurance(f.period.id).then(function (res) {
          state.insurance = res.insurance;
          state.documents = state.documents.filter(function (d) { return !(d.topic === 'insurance' && d.ref_id === f.period.id); });
          toast('נמחק');
          if (last) goto('#/insurance'); else renderAll();
        });
      });
    });
  }

  function renderAll() {
    renderAgenda();
    renderDetail();
    renderSummary();
    if (state.view === 'docs') renderGeneralDocs();
    if (state.view === 'timeline') renderTimeline();
    if (state.view === 'meds') renderMeds();
    if (state.view === 'pet') renderPet();
    if (state.view === 'more') renderMore();
    if (state.view === 'insurance') renderInsurance();
  }

  // ---------------------------------------------------------------- motion

  var reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  var wideScreen = window.matchMedia('(min-width: 900px)');

  /**
   * Where a screen sits: 0 for a tab, 1 for a page reached from "more", 2 for
   * a page inside that. On a wide screen pet and insurance are tabs of their own.
   */
  function screenInfo() {
    var v = state.view;
    var depth = 0;
    if (v === 'docs') depth = !wideScreen.matches && state.pet ? 1 : 0;
    if (v === 'pet') depth = (wideScreen.matches ? 0 : 1) + (state.petDocs ? 1 : 0);
    if (v === 'insurance') depth = (wideScreen.matches ? 0 : 1) + (state.insItem ? 1 : 0);
    return { v: v, depth: depth, key: v + depth + (state.insItem || '') };
  }

  /** Restarts a CSS animation class on a node, and clears it when done. */
  function playClass(n, cls) {
    if (!n) return;
    n.classList.remove('page-push', 'page-pop', 'page-fade', 'just-saved');
    void n.offsetWidth;
    n.classList.add(cls);
    n.addEventListener('animationend', function () { n.classList.remove(cls); }, { once: true });
  }

  /**
   * Going deeper slides the page in from the reading end, going back slides it
   * from the other side, and switching tabs only crossfades: tabs are peers.
   */
  function animateScreen(prev) {
    if (!prev || state.selected) return;
    var next = screenInfo();
    if (next.key === prev.key) return;
    // a slide only between a page and its own parent; a tab tap from anywhere crossfades
    var push = next.depth === prev.depth + 1 && (next.v === prev.v || prev.v === 'more');
    var pop = prev.depth === next.depth + 1 && (prev.v === next.v || next.v === 'more');
    playClass($('#view-' + next.v), push ? 'page-push' : pop ? 'page-pop' : 'page-fade');
  }

  /** A saved row glows once, so the eye finds what just changed. */
  function flash(sel) {
    requestAnimationFrame(function () { playClass(document.querySelector(sel), 'just-saved'); });
  }

  /** A deleted row folds away before the list closes the gap. */
  function collapse(sel, then) {
    var n = document.querySelector(sel);
    if (!n || reducedMotion.matches || !n.animate) { then(); return; }
    var cs = getComputedStyle(n);
    n.style.overflow = 'hidden';
    n.animate([
      { height: n.offsetHeight + 'px', paddingTop: cs.paddingTop, paddingBottom: cs.paddingBottom, opacity: 1, transform: 'scale(1)' },
      { height: '0px', paddingTop: '0px', paddingBottom: '0px', opacity: 0, transform: 'scale(.97)' }
    ], { duration: 240, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'forwards' }).finished.then(then, then);
  }

  /**
   * Every dialog rises in through CSS; closing waits for the exit animation.
   * close() and showModal() are wrapped so every existing call site, and the
   * Escape key, get the exit without knowing about it.
   */
  function wireDialogMotion() {
    document.querySelectorAll('dialog').forEach(function (d) {
      var nativeClose = d.close.bind(d);
      var nativeShow = d.showModal.bind(d);
      var timer = 0;
      function finish(v) {
        clearTimeout(timer);
        timer = 0;
        d.classList.remove('closing');
        nativeClose(v);
      }
      d.close = function (v) {
        if (!d.open || timer) return;
        d.classList.add('closing');
        timer = setTimeout(function () { finish(v); }, reducedMotion.matches ? 120 : 200);
      };
      d.showModal = function () {
        if (timer) finish();
        nativeShow();
      };
      d.addEventListener('cancel', function (e) { e.preventDefault(); d.close(); });
    });
  }

  // ---------------------------------------------------------------- routing

  /**
   * The hash is the address of the current screen, so the iPhone back gesture
   * closes the detail panel instead of leaving the site.
   */
  function applyHash() {
    var prev = state.view ? screenInfo() : null;
    var h = location.hash || '';
    var m = h.match(/^#\/appt\/(.+)$/);
    if (m) {
      state.selected = decodeURIComponent(m[1]);
      showView('appts', true);
    } else if (h === '#/docs') {
      state.selected = null;
      state.backTo = null;
      state.tlScroll = null;
      showView('docs', true);
    } else if (/^#\/insurance(\/|$)/.test(h) && state.insurance) {
      state.selected = null;
      state.backTo = null;
      state.tlScroll = null;
      var im = h.match(/^#\/insurance\/(.+)$/);
      state.insItem = im ? decodeURIComponent(im[1]) : null;
      showView('insurance', true);
      window.scrollTo(0, 0);
    } else if ((/^#\/pet(\/docs)?$/.test(h) && state.pet) || h === '#/more') {
      state.selected = null;
      state.backTo = null;
      state.tlScroll = null;
      state.petDocs = h === '#/pet/docs';
      showView(h === '#/more' ? 'more' : 'pet', true);
      window.scrollTo(0, 0);
    } else if (h === '#/meds') {
      state.selected = null;
      state.backTo = null;
      state.tlScroll = null;
      showView('meds', true);
    } else if (h === '#/timeline') {
      state.selected = null;
      state.backTo = null;
      showView('timeline', true);
    } else {
      state.selected = null;
      state.backTo = null;
      state.tlScroll = null;
      showView('appts', true);
    }
    renderAll();
    animateScreen(prev);
    if (state.view === 'timeline' && state.tlScroll) {
      el.viewTimeline.scrollTop = state.tlScroll.box;
      window.scrollTo(0, state.tlScroll.page);
      state.tlScroll = null;
    }
  }

  function goto(hash) {
    if (location.hash === hash) applyHash();
    else location.hash = hash;
  }

  // iOS 26 tab bar: scrolling down shrinks it to the current tab's icon,
  // scrolling up (or reaching the top, or tapping it) brings it back whole.
  // Only the phone has the bar; on desktop it is hidden and this is inert.
  function setNavMinimized(on) {
    el.app.classList.toggle('nav-min', on);
  }

  // The tab bar's selection lens: CSS draws it one tab wide and moves it by
  // --tab-i whole tabs. The medications tab may be hidden, so the index counts
  // only the tabs that are shown.
  var lensTimer = 0;
  function syncTabLens() {
    var nav = document.querySelector('.bottomnav');
    if (!nav) return;
    var tabs = [].filter.call(nav.querySelectorAll('[data-nav]'), function (b) {
      return getComputedStyle(b).display !== 'none';
    });
    var i = tabs.findIndex(function (b) { return b.getAttribute('aria-current') === 'page'; });
    if (i < 0) i = 0;
    var prev = nav.style.getPropertyValue('--tab-i');
    nav.style.setProperty('--tab-n', tabs.length);
    nav.style.setProperty('--tab-i', i);
    // a real move gets the in-flight stretch; the first placement does not
    if (prev !== '' && Number(prev) !== i) {
      nav.classList.add('lens-moving');
      clearTimeout(lensTimer);
      lensTimer = setTimeout(function () { nav.classList.remove('lens-moving'); }, 220);
    }
  }

  function initNavMinimize() {
    var nav = document.querySelector('.bottomnav');
    var lastY = window.scrollY;
    var travel = 0;          // distance moved in the current direction
    var ticking = false;
    var THRESHOLD = 24;      // ignore small jitters and momentum wobble
    var TOP_ZONE = 64;       // near the top the bar is always full

    function update() {
      ticking = false;
      var y = Math.max(0, window.scrollY);
      var dy = y - lastY;
      lastY = y;
      if (y < TOP_ZONE) { travel = 0; setNavMinimized(false); return; }
      if (!dy) return;
      // restart the count whenever the direction flips
      travel = (travel > 0) === (dy > 0) ? travel + dy : dy;
      if (travel > THRESHOLD) setNavMinimized(true);
      else if (travel < -THRESHOLD) setNavMinimized(false);
    }

    window.addEventListener('scroll', function () {
      if (!ticking) { ticking = true; requestAnimationFrame(update); }
    }, { passive: true });

    // A tap on the minimized bar expands it rather than navigating.
    nav.addEventListener('click', function (e) {
      if (!el.app.classList.contains('nav-min')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      travel = 0;
      setNavMinimized(false);
    }, true);
  }

  function showView(v, skipRender) {
    state.view = v;
    el.viewAppts.hidden = v !== 'appts';
    el.viewDocs.hidden = v !== 'docs';
    el.viewTimeline.hidden = v !== 'timeline';
    el.viewMeds.hidden = v !== 'meds';
    el.viewPet.hidden = v !== 'pet';
    el.viewMore.hidden = v !== 'more';
    el.viewInsurance.hidden = v !== 'insurance';
    // lets the stylesheet drop controls that do not belong to a screen
    el.app.dataset.view = v;
    setNavMinimized(false);
    document.querySelectorAll('[data-nav]').forEach(function (b) {
      // an appointment opened from the timeline still belongs to that tab
      var cur = (v === 'appts' && state.backTo === 'timeline') ? 'timeline' : v;
      // the tab bar's "more" stands for every page it leads to
      var on = b.dataset.nav === cur || (b.dataset.nav === 'more' && (cur === 'docs' || cur === 'pet' || cur === 'insurance'));
      b.setAttribute('aria-current', on ? 'page' : 'false');
    });
    syncTabLens();
    if (!skipRender) renderAll();
    else if (v === 'docs') renderGeneralDocs();
    if (v === 'meds') setTimeout(preloadMedPhotos, 300);
  }

  // ------------------------------------------------------------------ data

  function applyData(data) {
    // Old spellings are folded into the closed list on the way in, so every
    // screen and the edit form see one name per specialty.
    state.appointments = (data.appointments || []).map(function (a) {
      a.specialty = specName(a.specialty);
      return a;
    });
    state.documents = data.documents || [];
    state.notes = data.notes || [];
    state.periods = readPeriods(data.meta && data.meta.timeline_periods);
    state.meds = readMeds(data.meta && data.meta.medications);
    // A backend that predates the medication schedule does not send the key at
    // all; the tab stays hidden until it does, so the two can deploy in any order.
    state.insurance = Array.isArray(data.insurance) ? data.insurance : null;
    state.pet = data.pet ? {
      profile: { name: String(data.pet.profile && data.pet.profile.name || ''),
                 catalog: (data.pet.profile && data.pet.profile.catalog) || [] },
      visits: data.pet.visits || []
    } : null;
    if (el.app) {
      el.app.dataset.meds = (data.meta && 'medications' in data.meta) ? 'on' : 'off';
      el.app.dataset.pet = state.pet ? 'on' : 'off';
      el.app.dataset.ins = state.insurance ? 'on' : 'off';
      document.querySelectorAll('.pet-name-label').forEach(function (n) { n.textContent = petName(); });
      syncTabLens();
    }
  }

  function refresh(showBanner) {
    state.loading = true;
    return api.bootstrap().then(function (data) {
      state.loading = false;
      applyData(data);
      api.store.setCache(data);
      banner('');
      renderAll();
      if (state.view === 'meds') preloadMedPhotos();
    }, function (err) {
      state.loading = false;
      if (err.code === 'unauthorized') { lock(); throw err; }
      if (showBanner !== false) banner('לא הצלחתי להתחבר לשרת. מוצגים הנתונים האחרונים שנשמרו.');
      renderAll();
      throw err;
    });
  }

  /** Clears the stored PIN and returns to the gate. */
  function lock() {
    api.store.clearPin();
    api.store.clearCache();
    state.appointments = []; state.documents = []; state.notes = [];
    el.app.hidden = true;
    el.gate.hidden = false;
    el.gateErr.textContent = 'קוד הכניסה כבר לא תקף. הקלד שוב.';
    el.gatePin.value = '';
    el.gatePin.focus();
  }

  // ---------------------------------------------------------------- uploads

  function startUpload(files, appointmentId, replaceId, topic, refId) {
    if (!files.length) return;

    var jobs = files.map(function (file) {
      var pending = {
        id: 'pending-' + Math.random().toString(36).slice(2),
        appointment_id: appointmentId || '',
        topic: topic || '',
        ref_id: refId || '',
        file_name: file.name,
        pending: true,
        progress: 15
      };
      state.pendingUploads.push(pending);
      return { file: file, pending: pending };
    });
    renderAll();

    var chain = Promise.resolve();
    var okCount = 0;

    jobs.forEach(function (job) {
      chain = chain.then(function () {
        job.pending.progress = 45;
        renderAll();
        return api.prepareFile(job.file).then(function (payload) {
          job.pending.progress = 70;
          renderAll();
          return api.uploadDocument({
            appointmentId: appointmentId || '',
            fileName: payload.fileName,
            mimeType: payload.mimeType,
            base64: payload.base64,
            replaceId: replaceId || '',
            topic: topic || '',
            refId: refId || ''
          });
        }).then(function (res) {
          // the server returned the stored row: drop the placeholder and use it
          state.pendingUploads = state.pendingUploads.filter(function (p) { return p !== job.pending; });
          if (res.replaced) {
            state.documents = state.documents.map(function (d) {
              return d.id === res.replaced ? res.document : d;
            });
          } else {
            state.documents.unshift(res.document);
          }
          okCount++;
          replaceId = '';   // a replace target is consumed by the first file
          renderAll();
        }, function (err) {
          job.pending.error = err.message || 'ההעלאה נכשלה';
          job.pending.progress = 0;
          renderAll();
          if (err.code === 'unauthorized') lock();
        });
      });
    });

    return chain.then(function () {
      if (okCount) toast(okCount === 1 ? 'המסמך הועלה לדרייב' : okCount + ' מסמכים הועלו לדרייב');
    });
  }

  // ----------------------------------------------------------------- dialogs

  /** The free-text field exists only while "other" is the chosen specialty. */
  function syncSpecOther() {
    $('#fSpecOtherField').hidden = $('#fSpec').value !== SPEC_OTHER;
  }

  function openForm(a) {
    state.editing = a ? a.id : null;
    $('#dlgTitle').textContent = a ? 'עריכת תור' : 'תור חדש';
    $('#fDoctor').value = a ? a.doctor : '';
    var spec = a ? specName(a.specialty) : '';
    var listed = !spec || specInList(spec);
    $('#fSpec').value = listed ? spec : SPEC_OTHER;
    $('#fSpecOther').value = listed ? '' : spec;
    syncSpecOther();
    $('#fCompanion').value = a ? a.companion : '';
    $('#fDate').value = a ? a.date : iso(addDays(7));
    $('#fTime').value = a ? a.time : '09:00';
    $('#fLocation').value = a ? a.location : '';
    el.dlgForm.showModal();
    // No autofocus: on a phone it threw up the keyboard before the form was
    // even readable, covering half the fields. The user picks where to start.
    // showModal() would otherwise focus the first control — now Cancel — and
    // draw a focus ring on it, reading as "dismiss" being pre-selected.
    el.dlgForm.focus();
  }

  var confirmAction = null;
  function askConfirm(title, text, fn) {
    $('#confirmTitle').textContent = title;
    $('#confirmText').textContent = text;
    confirmAction = fn;
    el.dlgConfirm.showModal();
  }

  // ------------------------------------------------------------------ wiring

  function wire() {
    wireDialogMotion();
    // --- navigation
    document.querySelectorAll('[data-nav]').forEach(function (b) {
      b.addEventListener('click', function () {
        goto({ docs: '#/docs', timeline: '#/timeline', meds: '#/meds', pet: '#/pet', more: '#/more', insurance: '#/insurance' }[b.dataset.nav] || '#/');
      });
    });
    window.addEventListener('hashchange', applyHash);

    // a menu closes on a tap anywhere outside it, and on Escape
    document.addEventListener('pointerdown', function (e) {
      document.querySelectorAll('details.menu[open]').forEach(function (m) {
        if (!m.contains(e.target)) m.open = false;
      });
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') document.querySelectorAll('details.menu[open]').forEach(function (m) { m.open = false; });
    });

    // --- medications: add, edit, remove, notes, photos, print
    el.viewMeds.addEventListener('click', function (e) {
      if (e.target.closest('#medsAdd')) { openMedForm(null); return; }
      var plain = e.target.closest('#medsPrint');
      // a browser print leaves the page; the menu should not be open on return.
      // On the iPhone the menu stays open: its item turns into "ready, tap again".
      if ((plain || e.target.closest('#medsPrintPhotos')) && !isStandalone()) $('#medsPrintMenu').open = false;
      if (plain) {
        if (isStandalone()) shareMedsPages(plain, false); else printMedsOnePage(plain);
        return;
      }
      var withPhotos = e.target.closest('#medsPrintPhotos');
      if (withPhotos) {
        if (isStandalone()) shareMedsPages(withPhotos, true); else printMedsWithPhotos(withPhotos);
        return;
      }
      if (e.target.closest('#medsNotesEdit')) {
        $('#mNotes').value = state.meds.notes;
        el.dlgMedNotes.showModal();
        return;
      }
      var cam = e.target.closest('[data-med-photos]');
      if (cam) {
        var withPhotosMed = medById(cam.dataset.medPhotos);
        if (withPhotosMed) openMedPhotos(withPhotosMed);
        return;
      }
      var edit = e.target.closest('[data-med-edit]');
      if (edit) {
        var m = medById(edit.dataset.medEdit);
        if (m) openMedForm(m);
      }
    });

    $('#mDaily').addEventListener('change', syncMedFreq);
    $('#mWeekly').addEventListener('change', syncMedFreq);
    $('#mTimeAdd').addEventListener('click', function () {
      $('#mTimes').insertAdjacentHTML('beforeend', timeRow('18:00'));
      $('#mTimes').lastElementChild.querySelector('input').focus();
    });
    $('#mTimes').addEventListener('click', function (e) {
      var del = e.target.closest('[data-time-del]');
      if (del && $('#mTimes').children.length > 1) del.closest('.med-time').remove();
    });

    $('#medForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var weekly = $('#mWeekly').checked;
      var times = [];
      if (weekly) times = [$('#mDay').value];
      else {
        [].slice.call($('#mTimes').querySelectorAll('input')).forEach(function (i) {
          if (i.value && times.indexOf(i.value) < 0) times.push(i.value);
        });
        times.sort();
      }
      var current = state.medEditing ? medById(state.medEditing) : null;
      var med = {
        id: state.medEditing || '',
        name: $('#mName').value.trim(),
        generic: $('#mGeneric').value.trim(),
        weekly: weekly,
        times: times,
        amount: $('#mAmount').value.trim(),
        purpose: $('#mPurpose').value.trim(),
        photos: current ? current.photos : []
      };
      if (!med.name || !times.length) return;
      var items = state.meds.items.slice();
      var at = items.map(function (x) { return x.id; }).indexOf(state.medEditing);
      if (state.medEditing && at >= 0) items[at] = med; else items.push(med);
      // the phone saves from the header button, the desktop from the footer one
      saveMeds(items, state.meds.notes, e.submitter || $('#btnMedSave'), function () {
        el.dlgMed.close();
        toast('סדר התרופות עודכן');
      });
    });
    $('#btnMedDelete').addEventListener('click', function () {
      var id = state.medEditing;
      var m = medById(id);
      if (!m) return;
      el.dlgMed.close();
      askConfirm('להסיר את התרופה מהרשימה?', m.name + ' תוסר מסדר התרופות ומהדף המודפס, יחד עם התמונות שלה.', function () {
        var items = state.meds.items.filter(function (x) { return x.id !== id; });
        return saveMeds(items, state.meds.notes, null, function () { toast('התרופה הוסרה'); });
      });
    });
    $('#medNotesForm').addEventListener('submit', function (e) {
      e.preventDefault();
      saveMeds(state.meds.items, $('#mNotes').value.trim(), $('#btnMedNotesSave'), function () {
        el.dlgMedNotes.close();
        toast('ההערות נשמרו');
      });
    });

    // The camera button asks the phone for its camera; the other one opens the
    // photo library. On a computer both are a file picker.
    $('#mPhotoCamera').addEventListener('click', function () { $('#mPhotoInputCam').click(); });
    $('#mPhotoPick').addEventListener('click', function () { $('#mPhotoInputPick').click(); });
    ['#mPhotoInputCam', '#mPhotoInputPick'].forEach(function (sel) {
      $(sel).addEventListener('change', function (e) {
        var file = e.target.files && e.target.files[0];
        e.target.value = '';
        addMedPhoto(file, sel === '#mPhotoInputCam' ? $('#mPhotoCamera') : $('#mPhotoPick'));
      });
    });
    $('#mPhotos').addEventListener('click', function (e) {
      var del = e.target.closest('[data-photo-del]');
      if (!del) return;
      var medId = state.medEditing;
      var photoId = del.dataset.photoDel;
      askConfirm('למחוק את התמונה?', 'התמונה תוסר מהתרופה ותועבר לאשפה בדרייב.', function () {
        return api.deleteMedPhoto(medId, photoId).then(function (res) {
          adoptMeds(res.medications);
          renderMedPhotos();
          toast('התמונה נמחקה');
        });
      });
    });

    // --- timeline: order, specialty filter, print, and opening an appointment
    el.viewTimeline.addEventListener('click', function (e) {
      var sort = e.target.closest('[data-tl-sort]');
      if (sort) { state.tlAsc = sort.dataset.tlSort === 'asc'; renderTimeline(); return; }
      if (e.target.closest('[data-tl-clear]')) {
        state.tlSpecs = [];
        renderTimeline();
        return;
      }
      var printBtn = e.target.closest('#tlPrint');
      if (printBtn) {
        if (isStandalone()) sharePages(printBtn, timelinePageFiles, 'ציר זמן'); else window.print();
        return;
      }
      var card = e.target.closest('.tl-card');
      if (card) {
        var a = byId(card.dataset.id);
        if (a) showMonth(String(a.date).slice(0, 7));
        // Remember where the user came from, so "back" returns to the same
        // spot on the timeline instead of dropping them on the calendar.
        state.backTo = 'timeline';
        state.tlScroll = { box: el.viewTimeline.scrollTop, page: window.scrollY };
        goto('#/appt/' + encodeURIComponent(card.dataset.id));
      }
    });

    // Several specialties can be ticked at once; none ticked shows everything.
    el.viewTimeline.addEventListener('change', function (e) {
      if (!e.target.matches('.tl-opt input')) return;
      var at = state.tlSpecs.indexOf(e.target.value);
      if (e.target.checked && at < 0) state.tlSpecs.push(e.target.value);
      if (!e.target.checked && at >= 0) state.tlSpecs.splice(at, 1);
      renderTimeline();
    });
    document.addEventListener('click', function (e) {
      if (el.tlFilter.open && !el.tlFilter.contains(e.target)) el.tlFilter.open = false;
    });
    el.tlFilter.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && el.tlFilter.open) { el.tlFilter.open = false; el.tlFilter.querySelector('summary').focus(); }
    });

    // --- month stepper, calendar and search
    el.viewAppts.addEventListener('click', function (e) {
      var step = e.target.closest('[data-month-step]');
      if (step) { showMonth(shiftMonth(state.month, Number(step.dataset.monthStep))); return; }
      if (e.target.closest('#monthToday,[data-month-today]')) { showMonth(iso(today).slice(0, 7)); return; }
      var day = e.target.closest('[data-day]');
      if (day) {
        state.day = state.day === day.dataset.day ? null : day.dataset.day;
        renderAgenda();
        renderSummary();
        return;
      }
      if (e.target.closest('[data-clear-day]')) { state.day = null; renderAgenda(); renderSummary(); }
    });
    el.q.addEventListener('input', function (e) { state.q = e.target.value; renderAgenda(); });
    el.qDocs.addEventListener('input', renderGeneralDocs);

    // --- agenda
    el.nextAppt.addEventListener('click', function (e) {
      if (e.target.closest('a')) return;
      var open = e.target.closest('[data-id]');
      if (open) goto('#/appt/' + encodeURIComponent(open.dataset.id));
    });
    el.agenda.addEventListener('click', function (e) {
      var card = e.target.closest('.card');
      if (card) goto('#/appt/' + encodeURIComponent(card.dataset.id));
    });

    // --- detail panel
    el.detail.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-act]');
      if (!btn) return;
      var a = byId(state.selected);
      var act = btn.dataset.act;

      if (act === 'back') { goto(state.backTo === 'timeline' ? '#/timeline' : '#/'); return; }
      if (!a) return;

      switch (act) {
        case 'edit':
          openForm(a);
          break;

        case 'delete':
          askConfirm('למחוק את התור?',
            'השורה תימחק והאירוע יוסר מהיומן. תיקיית המסמכים בדרייב נשארת בארכיון.',
            function () {
              return api.deleteAppointment(a.id).then(function () {
                toast('התור נמחק. התיקייה הועברה לארכיון');
                goto('#/');
                return refresh();
              });
            });
          break;

        case 'upload':
          state.uploadTarget = a.id;
          state.uploadTopic = null;
          state.replaceDoc = null;
          el.fileInput.click();
          break;

        case 'upload-missing':
          state.uploadTarget = a.id;
          state.uploadTopic = null;
          state.replaceDoc = btn.closest('.doc').dataset.doc;
          el.fileInput.click();
          break;

        case 'open':
          openDoc(btn.closest('.doc').dataset.doc);
          break;

        case 'share':
          shareDoc(btn.closest('.doc').dataset.doc);
          break;

        case 'delete-doc':
          confirmDeleteDoc(btn.closest('.doc').dataset.doc);
          break;

        case 'dismiss-failed':
          var pid = btn.closest('.doc').dataset.doc;
          state.pendingUploads = state.pendingUploads.filter(function (p) { return p.id !== pid; });
          renderAll();
          break;

        case 'delete-note':
          var noteId = btn.dataset.note;
          busy(btn, api.deleteNote(noteId).then(function (res) {
            collapse('.notes li:has([data-note="' + CSS.escape(noteId) + '"])', function () {
              state.notes = state.notes.filter(function (n) { return n.id !== noteId; });
              renderDetail();
              toast('ההערה נמחקה');
            });
          }, handleErr));
          break;
      }
    });

    el.detail.addEventListener('input', function (e) {
      if (e.target.id !== 'noteInput') return;
      var b = e.target.form.querySelector('button[type="submit"]');
      var has = !!e.target.value.trim();
      b.disabled = !has;
      b.classList.toggle('primary', has);
    });
    // scroll does not bubble, so listen in the capture phase: the phone scrolls
    // the panel, the desktop scrolls the content column inside it
    el.detail.addEventListener('scroll', syncDetailTitle, true);

    el.detail.addEventListener('submit', function (e) {
      if (!e.target.matches('[data-act="note-form"]')) return;
      e.preventDefault();
      var a = byId(state.selected);
      if (!a) return;
      var input = e.target.querySelector('input');
      var text = input.value.trim();
      if (!text) return;
      var submitBtn = e.target.querySelector('button[type="submit"]');

      busy(submitBtn, api.addNote(a.id, text).then(function (res) {
        state.notes = state.notes.filter(function (n) { return n.appointment_id !== a.id; })
                                 .concat(res.notes);
        renderDetail();
        toast('ההערה נשמרה');
      }, handleErr));
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !isDesktop() && el.detail.classList.contains('open')) goto('#/');
    });

    // --- general documents page
    el.generalDocs.addEventListener('click', function (e) {
      if (e.target.closest('[data-act="upload-general"]')) { $('#btnUploadGeneral').click(); return; }
      docListClick(e);
    });
    wirePet();
    wireInsurance();
    $('#brandHome').addEventListener('click', function () {
      goto('#/');
    });

    $('#btnUploadGeneral').addEventListener('click', function () {
      state.uploadTarget = null;
      state.uploadTopic = null;
      state.replaceDoc = null;
      el.fileInput.click();
    });

    // --- file picker
    el.fileInput.addEventListener('change', function () {
      var files = Array.prototype.slice.call(el.fileInput.files);
      el.fileInput.value = '';
      startUpload(files, state.uploadTarget, state.replaceDoc, state.uploadTopic, state.uploadRef);
      state.replaceDoc = null;
      state.uploadTopic = null;
      state.uploadRef = null;
    });

    // --- appointment form
    var specSel = $('#fSpec');
    // wire() runs again after a re-login; the options are added only once.
    if (specSel.options.length === 1) {
      SPECS.map(function (e) { return e[0]; }).sort(function (x, y) { return x.localeCompare(y, 'he'); })
        .concat([SPEC_NON_MEDICAL]).forEach(function (name) { specSel.add(new Option(name, name)); });
      specSel.add(new Option('אחר…', SPEC_OTHER));
    }
    specSel.addEventListener('change', function () {
      syncSpecOther();
      if (specSel.value === SPEC_OTHER) $('#fSpecOther').focus();
    });

    $('#btnNew').addEventListener('click', function () { openForm(null); });
    $('#btnNewInline').addEventListener('click', function () { openForm(null); });
    initNavMinimize();

    el.form.addEventListener('submit', function (e) {
      e.preventDefault();
      var fields = {
        doctor: $('#fDoctor').value.trim(),
        specialty: $('#fSpec').value === SPEC_OTHER ? $('#fSpecOther').value.trim() : $('#fSpec').value,
        companion: $('#fCompanion').value,
        date: $('#fDate').value,
        time: $('#fTime').value,
        location: $('#fLocation').value.trim()
      };
      if (!fields.doctor || !fields.date || !fields.time) return;

      var saveBtn = $('#btnSave');
      var editingId = state.editing;
      var work;

      if (editingId) {
        fields.id = editingId;
        work = api.updateAppointment(fields).then(function () {
          toast('התור עודכן — גם ביומן');
          return editingId;
        });
      } else {
        work = api.createAppointment(fields).then(function (res) {
          toast('התור נשמר: שורה, אירוע ביומן ותיקייה בדרייב');
          return res.appointment.id;
        });
      }

      busy(saveBtn, work.then(function (id) {
        el.dlgForm.close();
        return refresh().then(function () {
          // the list shows one month: move it to the saved appointment's
          showMonth(fields.date.slice(0, 7));
          goto('#/appt/' + encodeURIComponent(id));
        });
      }, handleErr));
    });

    $('#btnConfirmDelete').addEventListener('click', function () {
      var fn = confirmAction;
      confirmAction = null;
      el.dlgConfirm.close();
      if (fn) fn().catch(handleErr);
    });

    document.querySelectorAll('[data-close]').forEach(function (b) {
      b.addEventListener('click', function () { b.closest('dialog').close(); });
    });
    [el.dlgForm, el.dlgConfirm, el.dlgMed, el.dlgMedNotes, el.dlgMedPhotos, el.dlgPet, el.dlgPetProfile, el.dlgIns].forEach(function (d) {
      d.addEventListener('click', function (e) { if (e.target === d) d.close(); });
    });

    el.bannerRetry.addEventListener('click', function () { refresh().catch(function () {}); });

    matchMedia('(min-width:900px)').addEventListener('change', renderAll);
  }


  /** The row actions of a document list outside an appointment. */
  function docListClick(e) {
    var btn = e.target.closest('.doc [data-act]');
    if (!btn) return;
    var docId = btn.closest('.doc').dataset.doc;
    if (btn.dataset.act === 'open') openDoc(docId);
    if (btn.dataset.act === 'share') shareDoc(docId);
    if (btn.dataset.act === 'delete-doc') confirmDeleteDoc(docId);
    if (btn.dataset.act === 'upload-missing') {
      state.uploadTarget = null;
      state.uploadTopic = null;
      state.replaceDoc = docId;
      el.fileInput.click();
    }
    if (btn.dataset.act === 'dismiss-failed') {
      state.pendingUploads = state.pendingUploads.filter(function (p) { return p.id !== docId; });
      renderAll();
    }
  }

  function handleErr(err) {
    if (err && err.code === 'unauthorized') { lock(); return; }
    toast((err && err.message) || 'משהו השתבש');
  }

  // ------------------------------------------------------------ doc actions

  function findDoc(id) {
    for (var i = 0; i < state.documents.length; i++) {
      if (state.documents[i].id === id) return state.documents[i];
    }
    return null;
  }

  /**
   * Object URLs for documents fetched this session. Kept alive until the page
   * is unloaded: a blob: URL handed to a new tab dies the moment it is
   * revoked, so revoking eagerly would break the tab we just opened.
   */
  var blobUrls = {};

  /**
   * Fetched file bytes, keyed by document id. Sharing needs the bytes in hand
   * *before* the tap that opens the share sheet (see shareDoc), so whatever a
   * view or an earlier share already downloaded is kept here and reused.
   */
  var docCache = {};

  function fetchDoc(id) {
    if (docCache[id]) return Promise.resolve(docCache[id]);
    return api.fetchDocument(id).then(function (got) {
      if (got) docCache[id] = got;
      return got;
    });
  }

  function docBlobUrl(id) {
    if (blobUrls[id]) return Promise.resolve(blobUrls[id]);
    return fetchDoc(id).then(function (got) {
      if (!got) return null;
      blobUrls[id] = URL.createObjectURL(got.blob);
      return blobUrls[id];
    });
  }

  window.addEventListener('pagehide', function () {
    for (var k in blobUrls) if (blobUrls.hasOwnProperty(k)) URL.revokeObjectURL(blobUrls[k]);
  });

  /** Last resort when the bytes cannot be had: the Drive page. */
  function openDriveLink(d) {
    if (d && d.web_view_link) window.open(d.web_view_link, '_blank', 'noopener');
    else toast('אין קישור לקובץ');
  }

  /**
   * Opens the document itself. Safari blocks window.open() inside an async
   * callback, so the tab is opened synchronously on the click and pointed at
   * the blob once it arrives.
   */
  function openDoc(id) {
    var d = findDoc(id);
    if (!d) return;
    if (!d.file_id) { toast('המסמך עדיין לא הועלה'); return; }

    var tab = window.open('', '_blank');
    docBlobUrl(id).then(function (url) {
      armShare(id);
      if (!url) {
        if (tab) tab.close();
        openDriveLink(d);
        return;
      }
      if (tab) tab.location = url;
      else window.open(url, '_blank', 'noopener');
    }).catch(function (err) {
      if (tab) tab.close();
      if (err && err.code === 'unauthorized') { lock(); return; }
      openDriveLink(d);
    });
  }

  /**
   * Shares the file itself, so the recipient gets a real PDF or photo rather
   * than a Drive link they may have no access to. Falls back to sharing the
   * link when the platform cannot share files or the file is too large.
   */
  /**
   * Sharing the file itself happens in two taps, and that is deliberate.
   *
   * iOS only honours navigator.share inside the tap that triggered it. Waiting
   * for the download first spends that user activation, so Safari rejects the
   * call and — because the rejection also lands outside an activation — the
   * link fallback dies just as silently. The button looks dead.
   *
   * So the first tap only downloads and re-labels the button; the second tap
   * shares synchronously from the cache. A document already opened (or shared)
   * this session is cached, and then the first tap shares straight away.
   */
  function shareDoc(id) {
    var d = findDoc(id);
    if (!d) return;
    if (!d.file_id) { toast('המסמך עדיין לא הועלה'); return; }

    if (docCache[id]) return shareCached(id, d);
    if (!canShareFile()) return shareLink(d);

    var btn = shareBtnFor(id);
    setShareBtnState(btn, 'loading');
    fetchDoc(id).then(function (got) {
      if (!got) { setShareBtnState(btn, 'idle'); return shareLink(d); }
      setShareBtnState(btn, 'ready');
      toast('הקובץ מוכן — לחץ שוב לשיתוף');
    }).catch(function (err) {
      setShareBtnState(btn, 'idle');
      if (err && err.code === 'unauthorized') { lock(); return; }
      shareLink(d);
    });
  }

  /** Shares from the cache, synchronously inside the tap. */
  function shareCached(id, d) {
    var got = docCache[id];
    var file = new File([got.blob], got.fileName, { type: got.mime });
    if (!canShareFile() || (navigator.canShare && !navigator.canShare({ files: [file] }))) {
      return shareLink(d);
    }
    navigator.share({ files: [file], title: got.fileName }).catch(function (err) {
      // Dismissing the share sheet is not a failure.
      if (err && err.name !== 'AbortError') shareLink(d);
    });
  }

  function shareBtnFor(id) {
    return document.querySelector('[data-doc="' + cssEscape(id) + '"] [data-act="share"]');
  }

  /** Marks a share button as ready, so the next tap shares instead of fetching. */
  function armShare(id) {
    if (docCache[id]) setShareBtnState(shareBtnFor(id), 'ready');
  }

  function setShareBtnState(btn, state) {
    if (!btn) return;
    btn.classList.toggle('is-ready', state === 'ready');
    // aria-busy drives the spinner and already blocks pointer events; `disabled`
    // would additionally drop focus, which is worse for a keyboard user.
    if (state === 'loading') btn.setAttribute('aria-busy', 'true');
    else btn.removeAttribute('aria-busy');
    btn.setAttribute('aria-label',
      state === 'ready' ? 'שתף עכשיו' : state === 'loading' ? 'מכין את הקובץ…' : 'שתף את הקובץ');
    btn.setAttribute('title', btn.getAttribute('aria-label'));
  }

  function cssEscape(v) {
    return String(v).replace(/["\\]/g, function (m) { return '\\' + m; });
  }

  function canShareFile() {
    return !!(navigator.share && navigator.canShare && window.File);
  }

  function shareLink(d) {
    if (!d.web_view_link) { toast('אין קישור לקובץ'); return; }
    if (navigator.share) {
      navigator.share({ title: d.file_name, url: d.web_view_link }).catch(function () {});
    } else if (navigator.clipboard) {
      navigator.clipboard.writeText(d.web_view_link).then(function () {
        toast('הקישור הועתק');
      }, function () { toast('לא הצלחתי להעתיק'); });
    } else {
      openDriveLink(d);
    }
  }

  function confirmDeleteDoc(id) {
    var d = findDoc(id);
    if (!d) return;
    // A `missing` row has no file behind it, so promising to bin one would be
    // a lie; it is a reminder being dismissed, not a document being deleted.
    var missing = d.status === 'missing';
    askConfirm(
      missing ? 'להסיר מהרשימה?' : 'למחוק את המסמך?',
      missing
        ? 'זו תזכורת להעלות קובץ שהועבר מהבוט. אין קובץ בדרייב, ולכן שום דבר לא נמחק משם.'
        : 'הקובץ יעבור לפח באשפה של דרייב. השתמש בזה רק לקובץ שהועלה בטעות.',
      function () {
        return api.deleteDocument(id).then(function () {
          collapse('.doc[data-doc="' + CSS.escape(id) + '"]', function () {
            state.documents = state.documents.filter(function (x) { return x.id !== id; });
            toast(missing ? 'הוסר מהרשימה' : 'המסמך נמחק');
            renderAll();
          });
        });
      });
  }

  // ------------------------------------------------------------------- boot

  function bootApp() {
    el.gate.hidden = true;
    el.app.hidden = false;

    var cached = api.store.getCache();
    if (cached) { applyData(cached); }
    applyHash();
    wire();
    refresh().catch(function () { /* banner already shown */ });
  }

  function bootGate() {
    el.gate.hidden = false;
    el.app.hidden = true;
    el.gatePin.focus();

    el.gateForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var pin = el.gatePin.value.trim();
      if (!pin) return;
      el.gateErr.textContent = '';

      busy($('#gateBtn'), api.verifyPin(pin).then(function (data) {
        api.store.setPin(pin);
        api.store.setCache(data);
        applyData(data);
        bootApp();
      }, function (err) {
        el.gateErr.textContent = err.code === 'unauthorized'
          ? 'קוד כניסה שגוי'
          : (err.message || 'לא הצלחתי להתחבר');
        el.gatePin.select();
      }));
    });
  }

  function init() {
    el = {
      gate: $('#gate'), gateForm: $('#gateForm'), gatePin: $('#gatePin'), gateErr: $('#gateErr'),
      app: $('#app'), agenda: $('#agenda'), nextAppt: $('#nextAppt'), detail: $('#detail'), detailContent: $('#detailContent'),
      detailEmpty: $('#detailEmpty'),
      viewAppts: $('#view-appts'), viewDocs: $('#view-docs'), viewTimeline: $('#view-timeline'),
      viewMeds: $('#view-meds'), meds: $('#meds'), medsCount: $('#medsCount'), medsNotes: $('#medsNotes'),
      medsSheet: $('#medsSheet'),
      viewInsurance: $('#view-insurance'), insList: $('#insList'), insDetail: $('#insDetail'),
      insCount: $('#insCount'), insCards: $('#insCards'), dlgIns: $('#dlgIns'),
      viewPet: $('#view-pet'), viewMore: $('#view-more'), moreList: $('#moreList'),
      petMain: $('#petMain'), petDocsPage: $('#petDocsPage'),
      petCount: $('#petCount'), petStatus: $('#petStatus'), petDocs: $('#petDocs'), petDocsCount: $('#petDocsCount'),
      petHistory: $('#petHistory'), dlgPet: $('#dlgPet'), dlgPetProfile: $('#dlgPetProfile'),
      dlgMed: $('#dlgMed'), dlgMedNotes: $('#dlgMedNotes'), dlgMedPhotos: $('#dlgMedPhotos'),
      tl: $('#tl'), tlCount: $('#tlCount'), tlPrintNote: $('#tlPrintNote'),
      tlFilter: $('#tlFilter'), tlMenu: $('#tlMenu'), tlSide: $('#tlSide'), tlFilterLabel: $('#tlFilterLabel'),
      generalDocs: $('#generalDocs'), q: $('#q'), qDocs: $('#qDocs'),
      dlgForm: $('#dlgForm'), dlgConfirm: $('#dlgConfirm'), form: $('#form'),
      fileInput: $('#fileInput'), toast: $('#toast'),
      banner: $('#banner'), bannerText: $('#bannerText'), bannerRetry: $('#bannerRetry')
    };

    if (api.store.getPin()) bootApp();
    else bootGate();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
