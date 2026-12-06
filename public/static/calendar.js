// Talk calendar: month grid and list view of published talks, with registration and "Add to calendar".
// All talk text is rendered with textContent (CCC.h). Times are shown in the visitor's own time zone.
(() => {
  const {h, $, api, fmtWhen, tzName} = CCC;
  const params = new URLSearchParams(location.search);
  const narrow = window.matchMedia("(max-width: 700px)");
  const cache = new Map();
  let view = ["month", "list"].includes(params.get("view")) ? params.get("view") : (narrow.matches ? "list" : "month");
  let month = startOfMonth(parseMonth(params.get("m")) || new Date());
  let registered = false;      // true once we know the signed-in student has an active season registration
  const registeredFor = new Set(); // older single-talk registrations, by talk id
  let nextUpcoming = null;     // first upcoming talk, used to point empty months at it
  let lastTrigger = null;      // the grid button that opened the detail panel, to return focus on close
  let loadToken = 0;

  function parseMonth(v) {
    const m = /^(\d{4})-(\d{2})$/.exec(v || "");
    if (!m || +m[2] < 1 || +m[2] > 12) return null;
    return new Date(+m[1], +m[2] - 1, 1);
  }
  function startOfMonth(d) { return new Date(d.getFullYear(), d.getMonth(), 1); }
  const addMonths = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, 1);
  const monthKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  const dayKey = d => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const monthLabel = d => d.toLocaleDateString(undefined, {month: "long", year: "numeric"});
  const fullDay = d => d.toLocaleDateString(undefined, {weekday: "long", month: "long", day: "numeric"});
  const shortTime = ts => new Date(ts * 1000).toLocaleTimeString(undefined, {hour: "numeric", minute: "2-digit"});
  const nowSec = () => Date.now() / 1000;
  const isPast = e => e.starts_at + (e.duration_min || 60) * 60 <= nowSec();
  const isTba = e => /to be announced/i.test(e.speaker_name);
  const kindLabel = e => (e.kind === "webinar" ? "Monthly webinar" : "Weekly talk");
  const count = n => `${n} ${n === 1 ? "talk" : "talks"}`;

  // The grid always starts on a Sunday and covers whole weeks.
  function gridRange(m) {
    const start = new Date(m.getFullYear(), m.getMonth(), 1 - m.getDay());
    const days = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
    const weeks = Math.ceil((m.getDay() + days) / 7);
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + weeks * 7);
    return {start, end, weeks};
  }

  async function eventsFor(m) {
    const key = monthKey(m);
    if (!cache.has(key)) {
      const {start, end} = gridRange(m);
      const from = Math.floor(start.getTime() / 1000), to = Math.floor(end.getTime() / 1000);
      cache.set(key, api(`/api/events?from=${from}&to=${to}`).then(r => r.events || [])
        .catch(e => { cache.delete(key); throw e; }));
    }
    return cache.get(key);
  }

  function syncUrl() {
    const q = new URLSearchParams();
    q.set("m", monthKey(month));
    q.set("view", view);
    history.replaceState(null, "", `${location.pathname}?${q}`);
  }

  // ---------- one talk, used by the list view and the detail panel ----------
  function registerAction(e, titleId) {
    if (isPast(e)) return null;
    if (registered || registeredFor.has(e.id)) {
      return h("p", {class: "cal-registered"}, h("span", {class: "badge approved", text: "You're registered"}),
        " Your join link arrives by email before the talk.");
    }
    return h("a", {class: "btn", href: "index.html#register", "aria-describedby": titleId, text: `Register for ${CCC.price()}`});
  }

  function talkCard(e, headingTag, idPrefix) {
    const d = new Date(e.starts_at * 1000);
    const titleId = `${idPrefix}-${e.id}`;
    const past = isPast(e);
    return h("article", {class: "event cal-card", "aria-labelledby": titleId},
      h("div", {class: "date", "aria-hidden": "true"}, d.toLocaleDateString(undefined, {month: "short"}),
        h("b", {text: String(d.getDate())})),
      h("div", {class: "info"},
        h("span", {class: e.kind === "webinar" ? "tag in" : "tag", text: kindLabel(e)}),
        past ? h("span", {class: "tag ended", text: "Ended"}) : null,
        h(headingTag, {id: titleId, tabindex: "-1", text: e.title}),
        h("p", {class: "muted", text: `${fmtWhen(e.starts_at)} · ${isTba(e) ? "Speaker to be announced" : e.speaker_name}`
          + (e.speaker_title && !isTba(e) ? `, ${e.speaker_title}` : "")}),
        e.summary ? h("p", {text: e.summary}) : null,
        past ? null : h("div", {class: "btn-row cal-actions"}, registerAction(e, titleId), CCC.calendarLink(e))));
  }

  // ---------- detail panel (month view) ----------
  function openDetail(e, trigger) {
    lastTrigger = trigger;
    const panel = $("#calDetail");
    const close = h("button", {type: "button", class: "btn ghost sm cal-close", text: "Close", onclick: closeDetail});
    const card = talkCard(e, "h3", "detail");
    panel.replaceChildren(close, card);
    panel.hidden = false;
    panel.scrollIntoView({block: "nearest"});
    card.querySelector("h3").focus({preventScroll: true});
  }
  function closeDetail() {
    const panel = $("#calDetail");
    if (panel.hidden) return;
    panel.hidden = true;
    panel.replaceChildren();
    if (lastTrigger && lastTrigger.isConnected) lastTrigger.focus();
    lastTrigger = null;
  }
  $("#calDetail").addEventListener("keydown", ev => { if (ev.key === "Escape") closeDetail(); });

  // ---------- views ----------
  function emptyMonth() {
    const box = h("div", {class: "empty"}, h("p", {text: `No talks are scheduled in ${monthLabel(month)}.`}));
    if (nextUpcoming) {
      const target = startOfMonth(new Date(nextUpcoming.starts_at * 1000));
      if (monthKey(target) !== monthKey(month)) {
        box.append(h("p", {}, h("button", {type: "button", class: "btn ghost sm",
          text: `Go to the next talk (${fullDay(new Date(nextUpcoming.starts_at * 1000))})`,
          onclick: () => go(target, () => {
            const b = document.querySelector(`[data-event="${nextUpcoming.id}"]`);
            if (b) b.focus();
          })})));
      }
    } else {
      box.append(h("p", {}, "New dates are announced here first. ", h("a", {href: "index.html#register", text: "Register"}),
        " and we'll email you when they're scheduled."));
    }
    return box;
  }

  function renderMonth(events) {
    const {start, weeks} = gridRange(month);
    const byDay = new Map();
    for (const e of events) {
      const k = dayKey(new Date(e.starts_at * 1000));
      if (!byDay.has(k)) byDay.set(k, []);
      byDay.get(k).push(e);
    }
    const today = dayKey(new Date());
    const head = h("tr", {}, Array.from({length: 7}, (_, i) => {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      return h("th", {scope: "col"},
        h("span", {"aria-hidden": "true", text: d.toLocaleDateString(undefined, {weekday: "short"})}),
        h("span", {class: "sr-only", text: d.toLocaleDateString(undefined, {weekday: "long"})}));
    }));
    const rows = Array.from({length: weeks}, (_, w) => h("tr", {}, Array.from({length: 7}, (_, i) => {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + w * 7 + i);
      const k = dayKey(d);
      const list = byDay.get(k) || [];
      const inMonth = d.getMonth() === month.getMonth();
      return h("td", {class: ["cal-cell", inMonth ? null : "out", k === today ? "today" : null].filter(Boolean).join(" "),
        "aria-current": k === today ? "date" : null},
        h("span", {class: "cal-num", "aria-hidden": "true", text: String(d.getDate())}),
        h("span", {class: "sr-only", text: fullDay(d) + (k === today ? ", today" : "") + (list.length ? `, ${count(list.length)}` : "")}),
        list.length ? h("ul", {class: "cal-evs"}, list.map(e => {
          const b = h("button", {type: "button", "data-event": String(e.id),
            class: ["cal-ev", e.kind === "webinar" ? "webinar" : null, isPast(e) ? "past" : null].filter(Boolean).join(" ")},
          h("span", {class: "cal-ev-time", text: shortTime(e.starts_at)}), " ",
          h("span", {class: "cal-ev-title", text: (e.kind === "webinar" ? "Webinar: " : "") + e.title}));
          b.addEventListener("click", () => openDetail(e, b));
          return h("li", {}, b);
        })) : null);
    })));
    const table = h("table", {class: "cal", "aria-labelledby": "calTitle"}, h("thead", {}, head), h("tbody", {}, rows));
    const inMonth = events.filter(e => new Date(e.starts_at * 1000).getMonth() === month.getMonth());
    return inMonth.length ? [table] : [table, emptyMonth()];
  }

  function renderList(events) {
    const inMonth = events.filter(e => new Date(e.starts_at * 1000).getMonth() === month.getMonth());
    if (!inMonth.length) return [emptyMonth()];
    return [h("ol", {class: "cal-list"}, inMonth.map(e => h("li", {"data-event": String(e.id), tabindex: "-1"},
      talkCard(e, "h3", "list"))))];
  }

  async function render(after) {
    const token = ++loadToken;
    closeDetail();
    $("#calTitle").textContent = monthLabel(month);
    $("#viewMonth").setAttribute("aria-pressed", String(view === "month"));
    $("#viewList").setAttribute("aria-pressed", String(view === "list"));
    const body = $("#calBody");
    body.setAttribute("aria-busy", "true");
    syncUrl();
    try {
      const events = await eventsFor(month);
      if (token !== loadToken) return;
      body.className = "cal-body " + view;
      body.replaceChildren(...(view === "month" ? renderMonth(events) : renderList(events)));
      const n = events.filter(e => new Date(e.starts_at * 1000).getMonth() === month.getMonth()).length;
      $("#calStatus").textContent = `${monthLabel(month)}, ${view} view: ${count(n)}.`;
      if (after) after();
    } catch (e) {
      if (token !== loadToken) return;
      body.replaceChildren(h("p", {class: "empty", text: "We couldn't load the calendar right now. " + e.message}));
    } finally {
      if (token === loadToken) body.removeAttribute("aria-busy");
    }
  }

  function go(m, after) { month = startOfMonth(m); render(after); }

  $("#calPrev").addEventListener("click", () => go(addMonths(month, -1)));
  $("#calNext").addEventListener("click", () => go(addMonths(month, 1)));
  $("#calToday").addEventListener("click", () => go(new Date()));
  $("#viewMonth").addEventListener("click", () => { view = "month"; render(); });
  $("#viewList").addEventListener("click", () => { view = "list"; render(); });

  const tz = tzName();
  if (tz) $("#tzNote").textContent = ` (${tz.replace(/_/g, " ")})`;

  render();

  // Upcoming talks: find the next one for empty months.
  api("/api/events").then(r => {
    nextUpcoming = (r.events || [])[0] || null;
    if (nextUpcoming && $("#calBody .empty")) render();
  }).catch(() => { /* the calendar itself shows any error */ });

  // A signed-in student with an active season registration sees "You're registered" instead of a Register button.
  CCC.init().then(c => {
    if (!c.user) return;
    return api("/api/me/registrations").then(r => {
      for (const x of r.registrations || []) {
        if (x.event_id === null) registered = true; else registeredFor.add(x.event_id);
      }
      if (registered || registeredFor.size) render();
    });
  }).catch(() => { /* fall back to showing the Register button */ });
})();
