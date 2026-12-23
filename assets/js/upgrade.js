/* KindMeet — 2026 advanced upgrade behaviours.
   Progressive enhancement: command-palette search, browse power tools,
   discover progress, profile sharing, quick exit, and reveal motion.
   Nothing here sends data anywhere; member data stays in the API layer. */
(() => {
  "use strict";
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const esc = (v) => String(v ?? "").replace(/[&<>'"]/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[c]));

  /* Header shadow */
  const onScroll = () => document.body.classList.toggle("km-scrolled", window.scrollY > 12);
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  /* Toast */
  const toastEl = document.createElement("div");
  toastEl.className = "km-toast";
  toastEl.setAttribute("role", "status");
  document.body.appendChild(toastEl);
  let toastTimer;
  const toast = (msg) => {
    toastEl.textContent = msg;
    toastEl.classList.add("km-show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("km-show"), 3200);
  };

  /* Quick exit — a standard dating-safety pattern. */
  const exit = document.createElement("button");
  exit.type = "button";
  exit.className = "km-quick-exit";
  exit.textContent = "Quick exit";
  exit.setAttribute("aria-label", "Quick exit — leave KindMeet immediately");
  exit.addEventListener("click", () => window.location.replace("https://www.google.com/"));
  document.body.appendChild(exit);

  /* Command palette */
  const PAGES = [
    ["Home", "index.html", "Meet with intention"], ["Discover", "discover.html", "Discover real members"],
    ["Browse Profiles", "browse.html", "Search and filter profiles"], ["Matches", "matches.html", "Your matches"],
    ["Events", "events.html", "Hosted meetups, coming soon"], ["Local Stores", "stores.html", "Partner venues, coming soon"],
    ["Membership Plans", "membership.html", "Plans and your subscription"],
    ["Premium Features", "premium.html", "More likes and Super Likes"],
    ["How It Works", "how-it-works.html", "Profile to real date"], ["Safety Centre", "safety.html", "Tips, blocking, reporting"],
    ["Verification", "verification.html", "How verification works"], ["Communities", "community.html", "Interest groups"],
    ["About Us", "about.html", "Story and values"], ["Contact Us", "contact.html", "Support and partnerships"],
    ["FAQ", "faq.html", "Common questions"], ["Log in", "login.html", "Welcome back"],
    ["Sign up", "register.html", "Create a free profile"], ["Dashboard", "dashboard.html", "Members only"],
    ["Messages", "messages.html", "Your conversations"], ["Settings", "settings.html", "Profile and privacy"],
  ];
  const KM_BASE = document.body?.dataset.page === "admin" ? "../" : "";
  const overlay = document.createElement("div");
  overlay.className = "km-palette";
  overlay.innerHTML =
    '<div class="km-palette-panel" role="dialog" aria-modal="true" aria-label="Search KindMeet">' +
    '<input type="search" placeholder="Search KindMeet pages…" aria-label="Search KindMeet">' +
    '<ul class="km-results"></ul>' +
    '<div class="km-palette-foot"><kbd>Ctrl</kbd>+<kbd>K</kbd> to open · <kbd>Enter</kbd> opens the first result · <kbd>Esc</kbd> closes</div></div>';
  document.body.appendChild(overlay);
  const input = overlay.querySelector("input");
  const results = overlay.querySelector(".km-results");
  let paletteBtn = null;

  const index = () => PAGES.map(([t, href, d]) => ({ t, href, d, kind: "Page" }));
  const renderResults = (q) => {
    const query = q.trim().toLowerCase();
    const hits = index().filter((i) => !query || `${i.t} ${i.d} ${i.kind}`.toLowerCase().includes(query)).slice(0, 12);
    results.innerHTML = hits.length
      ? hits.map((i) => `<li><a href="${esc(KM_BASE + i.href)}"><span><strong>${esc(i.t)}</strong><small>${esc(i.d)}</small></span><span class="km-kind">${esc(i.kind)}</span></a></li>`).join("")
      : '<li class="km-empty">No matches — try “discover”, “safety” or “wallet”.</li>';
  };
  const openPalette = () => { overlay.classList.add("km-open"); input.value = ""; renderResults(""); input.focus(); };
  const closePalette = () => { overlay.classList.remove("km-open"); paletteBtn?.focus(); };
  input.addEventListener("input", () => renderResults(input.value));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      const first = results.querySelector("a");
      if (first) window.location.href = first.getAttribute("href");
    }
  });
  overlay.addEventListener("click", (e) => { if (e.target === overlay) closePalette(); });
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openPalette(); }
    if (e.key === "Escape" && overlay.classList.contains("km-open")) closePalette();
  });

  /* Browse power tools: sort + verified/online toggles (persisted locally). */
  const TOOL_KEY = "kindmeet_browse_tools";
  const loadTools = () => { try { return JSON.parse(localStorage.getItem(TOOL_KEY)) || {}; } catch { return {}; } };
  let applying = false;
  function applyBrowseTools() {
    const host = document.getElementById("browse-results");
    const grid = host?.querySelector(".grid");
    if (!grid || applying) return;
    const tools = loadTools();
    const cards = [...grid.querySelectorAll(".profile-card")];
    let visible = 0;
    cards.forEach((card) => {
      const verified = Boolean(card.querySelector(".badge-verified"));
      const show = !tools.verified || verified;
      card.classList.toggle("km-hidden-card", !show);
      if (show) visible += 1;
    });
    const age = (card) => Number(card.dataset.age) || 99;
    const sorters = {
      youngest: (a, b) => age(a) - age(b),
      oldest: (a, b) => age(b) - age(a),
      verified: (a, b) => Number(Boolean(b.querySelector(".badge-verified"))) - Number(Boolean(a.querySelector(".badge-verified"))),
    };
    if (sorters[tools.sort]) {
      applying = true;
      cards.sort(sorters[tools.sort]).forEach((c) => grid.appendChild(c));
      applying = false;
    }
    const note = document.querySelector(".km-tools-note");
    if (note) note.textContent = `${visible} shown`;
  }
  function mountBrowseTools() {
    const form = document.getElementById("browse-filters");
    if (!form || document.querySelector(".km-tools")) return;
    const tools = loadTools();
    const bar = document.createElement("div");
    bar.className = "km-tools";
    bar.innerHTML =
      `<label class="field"><span>Sort profiles</span><select class="select" id="km-sort">
         <option value="">Recommended</option><option value="verified">Verified first</option>
         <option value="youngest">Youngest first</option>
         <option value="oldest">Oldest first</option></select></label>
       <label class="km-toggle"><input type="checkbox" id="km-verified"> Verified only</label>
       <span class="km-tools-note muted small" aria-live="polite"></span>`;
    form.insertAdjacentElement("afterend", bar);
    const sort = bar.querySelector("#km-sort");
    const verified = bar.querySelector("#km-verified");
    sort.value = tools.sort || ""; verified.checked = Boolean(tools.verified);
    const save = () => {
      try { localStorage.setItem(TOOL_KEY, JSON.stringify({ sort: sort.value, verified: verified.checked })); } catch {}
      applyBrowseTools();
    };
    [sort, verified].forEach((el) => el.addEventListener("change", save));
    applyBrowseTools();
  }

  /* Share profile */
  function mountShare() {
    const actions = document.querySelector(".detail-actions");
    if (!actions || document.querySelector(".km-share")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-outline km-share";
    btn.textContent = "Share profile";
    btn.addEventListener("click", async () => {
      const shareData = { title: document.title, text: "Take a look at this KindMeet profile", url: window.location.href };
      try {
        if (navigator.share) await navigator.share(shareData);
        else { await navigator.clipboard.writeText(window.location.href); toast("Profile link copied."); }
      } catch { /* user dismissed the share sheet */ }
    });
    actions.insertAdjacentElement("afterend", btn);
  }

  /* Reveal motion + header search button; re-run as the app renders. */
  const io = !reduceMotion && "IntersectionObserver" in window
    ? new IntersectionObserver((entries) => entries.forEach((e) => {
        if (e.isIntersecting) { e.target.classList.add("km-in"); io.unobserve(e.target); }
      }), { threshold: 0.1, rootMargin: "0px 0px -5% 0px" })
    : null;
  function enhance() {
    const actions = document.querySelector(".top-actions");
    if (actions && !actions.querySelector(".km-palette-btn")) {
      paletteBtn = document.createElement("button");
      paletteBtn.type = "button";
      paletteBtn.className = "km-palette-btn";
      paletteBtn.setAttribute("aria-label", "Search KindMeet (Ctrl+K)");
      paletteBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>';
      paletteBtn.addEventListener("click", openPalette);
      actions.prepend(paletteBtn);
    }
    if (io) document.querySelectorAll("main section, .card, .explore-tile").forEach((el) => {
      if (!el.classList.contains("km-reveal")) { el.classList.add("km-reveal"); io.observe(el); }
    });
    mountBrowseTools();
    applyBrowseTools();
    mountShare();
  }
  enhance();
  let queued = false;
  new MutationObserver(() => {
    if (queued || applying) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; enhance(); });
  }).observe(document.getElementById("app") || document.body, { childList: true, subtree: true });
})();
