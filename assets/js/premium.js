/* KindMeet premium demo layer.
 * Wallet / earnings / referrals / notifications / security / help pages plus
 * progressive enhancements on existing pages. DEMO ONLY: every balance,
 * deposit, withdrawal and reward here is simulated, stored only in this
 * browser's localStorage, and never collects real money or credentials.
 * No network requests are made by this file. */
(() => {
  "use strict";
  const page = document.body?.dataset.page || "";
  if (page === "admin") return;
  const PREMIUM_PAGES = ["wallet", "earnings", "referrals", "notifications", "security", "help"];
  const WALLET_KEY = "kindmeet_wallet_v1";
  const NOTIF_KEY = "kindmeet_notifications_v1";
  const SECURITY_KEY = "kindmeet_security_v1";
  const REFERRAL_KEY = "kindmeet_referral_v1";
  const DEMO_CODE = "123456";

  const esc = (v) => String(v ?? "").replace(/[&<>'"]/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[c]));
  const ico = (name, size = 18) => (typeof icon === "function" ? icon(name, size) : "");
  const say = (msg, variant = "success") => {
    if (typeof toast === "function") toast(msg, variant);
  };
  const money = (n) => `$${Number(n || 0).toFixed(2)}`;
  const today = () => new Date().toISOString().slice(0, 10);
  const daysAgo = (d) => new Date(Date.now() - d * 864e5).toISOString();
  const fmtDate = (iso) => {
    try { return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(iso)); }
    catch { return String(iso || "").slice(0, 10); }
  };
  const load = (key, fallback) => {
    try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; }
    catch { return fallback; }
  };
  const save = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} };
  const uid = () => `km-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

  /* ---------------- Demo state ---------------- */
  function seedWallet() {
    return {
      balance: 24.5, coins: 320, minWithdrawal: 10, lastDaily: "", claimed: {}, promoUsed: false,
      tx: [
        { id: uid(), type: "deposit", label: "Demo deposit via M-Pesa (simulated)", amount: 20, coins: 200, status: "completed", method: "M-Pesa", date: daysAgo(6) },
        { id: uid(), type: "earning", label: "Welcome bonus (demo)", amount: 5, coins: 50, status: "completed", method: "KindMeet demo", date: daysAgo(5) },
        { id: uid(), type: "referral", label: "Referral reward — sample invite (demo)", amount: 2.5, coins: 25, status: "completed", method: "Referral", date: daysAgo(3) },
        { id: uid(), type: "earning", label: "Daily login reward (demo)", amount: 0.5, coins: 20, status: "completed", method: "Daily reward", date: daysAgo(1) },
        { id: uid(), type: "withdrawal", label: "Demo withdrawal request (simulated)", amount: -3.5, coins: 0, status: "pending", method: "M-Pesa", date: daysAgo(1) },
      ],
    };
  }
  const getWallet = () => {
    const w = load(WALLET_KEY, null);
    if (!w || !Array.isArray(w.tx)) { const seeded = seedWallet(); save(WALLET_KEY, seeded); return seeded; }
    return w;
  };
  const setWallet = (w) => save(WALLET_KEY, w);
  function addTx(w, type, label, amount, coins, status = "completed", method = "KindMeet demo") {
    w.tx.unshift({ id: uid(), type, label, amount, coins, status, method, date: new Date().toISOString() });
    if (status === "completed" || type === "withdrawal") w.balance = Math.round((w.balance + amount) * 100) / 100;
    w.coins = Math.max(0, (w.coins || 0) + (coins || 0));
    setWallet(w);
  }
  const pendingTotal = (w) => w.tx.filter((t) => t.status === "pending")
    .reduce((sum, t) => sum + Math.abs(t.amount), 0);
  const earnedTotal = (w) => w.tx
    .filter((t) => ["earning", "referral"].includes(t.type) && t.status === "completed")
    .reduce((sum, t) => sum + t.amount, 0);

  function seedNotifications() {
    return [
      { id: uid(), type: "match", title: "You have a new match (demo)", text: "Amara liked you back. Say hello kindly — demo conversation.", href: "messages.html", read: false, date: daysAgo(0) },
      { id: uid(), type: "like", title: "Someone liked your profile (demo)", text: "A sample profile liked you in Discover.", href: "likes.html", read: false, date: daysAgo(1) },
      { id: uid(), type: "message", title: "New demo message", text: "“Coffee this weekend?” — from a sample match.", href: "messages.html", read: false, date: daysAgo(1) },
      { id: uid(), type: "system", title: "Demo wallet ready", text: "Your simulated wallet has a demo balance. No real money is involved.", href: "wallet.html", read: true, date: daysAgo(2) },
      { id: uid(), type: "safety", title: "Stay safe: never send money", text: "KindMeet will never ask you to pay a match. Read the scam guide.", href: "security.html", read: true, date: daysAgo(3) },
    ];
  }
  const getNotifications = () => {
    const list = load(NOTIF_KEY, null);
    if (!Array.isArray(list)) { const seeded = seedNotifications(); save(NOTIF_KEY, seeded); return seeded; }
    return list;
  };
  const unreadCount = () => getNotifications().filter((n) => !n.read).length;

  function seedSecurity() {
    return {
      emailVerified: false, phoneVerified: false,
      sessions: [
        { id: "current", device: "This browser (demo session)", place: "Current device", last: "Active now", current: true },
        { id: uid(), device: "Android phone (sample)", place: "Nairobi, Kenya (sample)", last: "2 days ago", current: false },
        { id: uid(), device: "Windows laptop (sample)", place: "Unknown location (sample)", last: "1 week ago", current: false },
      ],
      blocked: [
        { id: uid(), name: "Sample blocked user", reason: "Asked for money (sample)", date: daysAgo(4) },
      ],
      privacy: { online: true, discoverable: true, receipts: false, approxLocation: true },
      reports: [],
    };
  }
  const getSecurity = () => {
    const s = load(SECURITY_KEY, null);
    if (!s || !Array.isArray(s.sessions)) { const seeded = seedSecurity(); save(SECURITY_KEY, seeded); return seeded; }
    return s;
  };

  const getReferral = () => {
    let r = load(REFERRAL_KEY, null);
    if (!r || !r.code) {
      r = {
        code: `KIND-DEMO-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        invited: [
          { id: uid(), name: "Sample friend A", status: "joined", reward: 2.5, date: daysAgo(3), sample: true },
          { id: uid(), name: "Sample friend B", status: "invited", reward: 0, date: daysAgo(1), sample: true },
        ],
      };
      save(REFERRAL_KEY, r);
    }
    return r;
  };
  const referralLink = () => {
    const base = location.href.replace(/[^/]*(\?.*)?$/, "");
    return `${base}register.html?ref=${encodeURIComponent(getReferral().code)}`;
  };

  /* ---------------- Shared markup ---------------- */
  const demoNote = (text) => `<div class="km-demo-note" role="note">${ico("info", 18)}<span><b>Demo only</b> — ${esc(text)}</span></div>`;
  const hero = (eyebrow, title, copy, actions = "") => `<section class="km-hero">
    <span class="eyebrow">${esc(eyebrow)}</span><h1>${esc(title)}</h1><p>${esc(copy)}</p>
    ${actions ? `<div class="km-hero-actions">${actions}</div>` : ""}</section>`;
  const statusChip = (status) => `<span class="km-chip ${status === "completed" ? "ok" : "pending"}">${esc(status)}</span>`;
  function txTable(rows, emptyText) {
    if (!rows.length) return `<div class="km-empty">${esc(emptyText)}</div>`;
    return `<div class="km-table-wrap"><table class="km-table"><thead><tr>
      <th>Activity</th><th>Type</th><th>Method</th><th>Date</th><th>Status</th><th>Amount</th></tr></thead><tbody>
      ${rows.map((t) => `<tr><td><b>${esc(t.label)}</b>${t.coins ? `<br><small class="muted">${t.coins > 0 ? "+" : ""}${t.coins} coins</small>` : ""}</td>
        <td>${esc(t.type)}</td><td>${esc(t.method || "—")}</td><td>${fmtDate(t.date)}</td>
        <td>${statusChip(t.status)}</td>
        <td class="${t.amount >= 0 ? "km-amount-pos" : "km-amount-neg"}">${t.amount >= 0 ? "+" : "−"}${money(Math.abs(t.amount))}</td></tr>`).join("")}
      </tbody></table></div>`;
  }

  /* ---------------- Modal + clipboard ---------------- */
  function openModal(html) {
    closeModal();
    const wrap = document.createElement("div");
    wrap.className = "km-modal-backdrop";
    wrap.dataset.kmModal = "1";
    wrap.innerHTML = `<div class="km-modal" role="dialog" aria-modal="true">${html}</div>`;
    wrap.addEventListener("click", (e) => { if (e.target === wrap) closeModal(); });
    document.body.appendChild(wrap);
    wrap.querySelector("button, input, select")?.focus();
  }
  function closeModal() { document.querySelector("[data-km-modal]")?.remove(); }
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });

  async function copyText(text, label) {
    try { await navigator.clipboard.writeText(text); say(`${label} copied.`); }
    catch {
      const ta = document.createElement("textarea");
      ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); say(`${label} copied.`); }
      catch { say(`Copy this ${label.toLowerCase()}: ${text}`, "info"); }
      ta.remove();
    }
  }

  /* ---------------- FR / AR key-string translations ---------------- */
  const STRINGS = {
    fr: {
      Home: "Accueil", Discover: "Découvrir", "Browse Profiles": "Parcourir les profils", Matches: "Matchs",
      Events: "Événements", More: "Plus", "Log in": "Se connecter", "Sign up": "S'inscrire",
      Wallet: "Portefeuille", Notifications: "Notifications", Security: "Sécurité", Help: "Aide",
      Earnings: "Gains", Referrals: "Parrainage", "Help Centre": "Centre d'aide",
      "Security Centre": "Centre de sécurité", Messages: "Messages", Settings: "Paramètres",
      Dashboard: "Tableau de bord", "Your conversations": "Vos conversations",
      "Edit your profile": "Modifier votre profil", "Safety Centre": "Centre de sécurité",
      "Membership Plans": "Formules d'abonnement", "Premium Features": "Fonctionnalités Premium",
      "How It Works": "Comment ça marche", "About Us": "À propos", "Contact Us": "Contact",
      "Local Stores": "Boutiques locales", FAQ: "FAQ", "Privacy Policy": "Confidentialité",
      "Terms and Conditions": "Conditions d'utilisation",
    },
    ar: {
      Home: "الرئيسية", Discover: "اكتشف", "Browse Profiles": "تصفح الملفات", Matches: "التطابقات",
      Events: "الفعاليات", More: "المزيد", "Log in": "تسجيل الدخول", "Sign up": "إنشاء حساب",
      Wallet: "المحفظة", Notifications: "الإشعارات", Security: "الأمان", Help: "المساعدة",
      Earnings: "الأرباح", Referrals: "الإحالات", "Help Centre": "مركز المساعدة",
      "Security Centre": "مركز الأمان", Messages: "الرسائل", Settings: "الإعدادات",
      Dashboard: "لوحة التحكم", "Your conversations": "محادثاتك",
      "Edit your profile": "تعديل ملفك", "Safety Centre": "مركز السلامة",
      "Membership Plans": "خطط العضوية", "Premium Features": "ميزات بريميوم",
      "How It Works": "كيف يعمل", "About Us": "من نحن", "Contact Us": "اتصل بنا",
      "Local Stores": "المتاجر المحلية", FAQ: "الأسئلة الشائعة", "Privacy Policy": "سياسة الخصوصية",
      "Terms and Conditions": "الشروط والأحكام",
    },
  };
  const storedLang = () => { try { return localStorage.getItem("kindmeet_language") || "en"; } catch { return "en"; } };

  function applyTranslations() {
    const lang = storedLang();
    const dict = STRINGS[lang];
    document.querySelectorAll("#topbar a, #topbar summary, #drawer a, #footer a, #app h1, #app h2").forEach((node) => {
      // Only translate nodes whose own text is a known key string.
      const own = [...node.childNodes].filter((n) => n.nodeType === 3);
      own.forEach((textNode) => {
        const raw = textNode.textContent;
        const key = raw.trim();
        if (!key) return;
        if (node.dataset.kmOrig === undefined && (STRINGS.fr[key] || STRINGS.ar[key])) {
          node.dataset.kmOrig = key;
        }
        const original = node.dataset.kmOrig;
        if (!original) return;
        textNode.textContent = raw.replace(key, dict?.[original] || original);
      });
    });
    if (dict) {
      document.documentElement.lang = lang;
      document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
    } else if (lang === "en" || lang === "sw") {
      document.documentElement.dir = "ltr";
    }
    const select = document.getElementById("language-select");
    if (select && [...select.options].some((o) => o.value === lang)) select.value = lang;
  }

  function enhanceLanguageSelect() {
    const select = document.getElementById("language-select");
    if (!select) return;
    if (!select.querySelector('option[value="fr"]')) {
      select.insertAdjacentHTML("beforeend",
        '<option value="fr">Français — preview</option><option value="ar">العربية — preview</option>');
    }
    const lang = storedLang();
    if ([...select.options].some((o) => o.value === lang)) select.value = lang;
  }
  // Capture phase: FR/AR are handled here because i18n.js only ships EN/SW.
  document.addEventListener("change", (event) => {
    const el = event.target;
    if (el.id !== "language-select" || !STRINGS[el.value]) return;
    event.stopPropagation();
    try {
      localStorage.setItem("kindmeet_language", el.value);
      localStorage.setItem("kindmeet_language_explicit", "1");
    } catch {}
    applyTranslations();
    say(el.value === "fr"
      ? "Français (aperçu) : navigation et titres traduits, le reste reste en anglais."
      : "العربية (معاينة): تمت ترجمة التنقل والعناوين، والباقي بالإنجليزية.", "info");
  }, true);

  /* ---------------- Wallet ---------------- */
  const RATES = { USD: 1, KES: 129, NGN: 1550, ZAR: 18.2, EUR: 0.92, GBP: 0.79, TZS: 2510 };
  const METHODS = ["M-Pesa", "Airtel Money", "Visa", "Mastercard"];
  let walletFilter = "all";
  let depositMethod = "M-Pesa";
  let depositAmount = 10;

  function walletPage() {
    const w = getWallet();
    const dailyDone = w.lastDaily === today();
    const rows = walletFilter === "all" ? w.tx : w.tx.filter((t) => t.type === walletFilter);
    const filters = [["all", "All activity"], ["deposit", "Deposits"], ["withdrawal", "Withdrawals"],
      ["earning", "Earnings"], ["referral", "Referrals"]];
    return `<div class="km-premium">
      ${hero("KindMeet Wallet · Demo", "Your demo wallet",
        "Simulated USD balance and coins for exploring KindMeet Premium. Nothing here is real money, and no payment details are ever collected.",
        `<a class="btn btn-light" href="earnings.html">View earnings</a><a class="btn btn-ghost-light" href="referrals.html">Invite &amp; earn</a>`)}
      ${demoNote("all balances, deposits, withdrawals and rewards on this page are simulated and saved only in this browser.")}
      <section class="km-grid" aria-label="Wallet summary">
        <article class="km-card km-balance"><div class="km-stat-label">Demo balance (USD)</div>
          <div class="km-stat-value">${money(w.balance)}</div>
          <div class="km-stat-sub">Simulated funds · not redeemable</div></article>
        <article class="km-card"><div class="km-stat-label">KindMeet coins</div>
          <div class="km-stat-value">${w.coins.toLocaleString()} 🪙</div>
          <div class="km-stat-sub">Demo coins for boosts &amp; gifts (preview)</div></article>
        <article class="km-card"><div class="km-stat-label">Pending</div>
          <div class="km-stat-value">${money(pendingTotal(w))}</div>
          <div class="km-stat-sub">Simulated requests awaiting “review”</div></article>
        <article class="km-card"><div class="km-stat-label">Total demo earnings</div>
          <div class="km-stat-value">${money(earnedTotal(w))}</div>
          <div class="km-stat-sub"><a href="earnings.html">See earnings breakdown →</a></div></article>
      </section>

      <section class="km-card" aria-labelledby="earn-h"><h2 id="earn-h">Earn demo rewards</h2>
        <div class="km-grid">
          <article class="km-earn"><h3>Daily login</h3><p class="muted">Claim once per day.</p>
            <span class="km-reward">+$0.50 · +20 coins</span>
            <button class="btn btn-primary" type="button" data-km-act="daily" ${dailyDone ? "disabled" : ""}>${dailyDone ? "Claimed today ✓" : "Claim daily reward"}</button></article>
          <article class="km-earn"><h3>Complete your profile</h3><p class="muted">Add photos, prompts and intentions.</p>
            <span class="km-reward">+$1.00 · +50 coins</span>
            ${w.claimed.profile
              ? '<button class="btn btn-soft" type="button" disabled>Claimed ✓</button>'
              : '<span class="km-actions"><a class="btn btn-soft" href="settings.html">Edit profile</a><button class="btn btn-primary" type="button" data-km-act="claim-profile">Claim reward</button></span>'}</article>
          <article class="km-earn"><h3>Refer a friend</h3><p class="muted">Earn when a friend joins with your code.</p>
            <span class="km-reward">+$2.50 per friend</span>
            <a class="btn btn-primary" href="referrals.html">Get my referral link</a></article>
          <article class="km-earn"><h3>Promo code</h3><p class="muted">Try the demo code <b>KIND10</b>.</p>
            <span class="km-reward">+$1.00 · +50 coins</span>
            ${w.promoUsed
              ? '<button class="btn btn-soft" type="button" disabled>Promo used ✓</button>'
              : `<span class="km-inline"><span class="km-field"><label for="km-promo">Promo code</label>
                 <input class="input" id="km-promo" autocomplete="off" placeholder="KIND10"></span>
                 <button class="btn btn-primary" type="button" data-km-act="promo">Apply</button></span>`}</article>
        </div></section>

      <div class="km-grid-2">
      <section class="km-card" aria-labelledby="deposit-h"><h2 id="deposit-h">Add demo funds</h2>
        <p class="muted">Simulated checkout only. We never ask for a phone number, card number, PIN or password.</p>
        <div class="km-presets" role="group" aria-label="Deposit amount">
          ${[5, 10, 20, 50].map((a) => `<button class="km-preset" type="button" data-km-act="preset" data-amount="${a}" aria-pressed="${depositAmount === a}">${money(a)}</button>`).join("")}
        </div>
        <div class="km-field"><label for="km-deposit-amount">Or enter a demo amount (USD)</label>
          <input class="input" id="km-deposit-amount" type="number" min="1" max="500" step="1" value="${depositAmount}"></div>
        <div class="km-methods" role="group" aria-label="Payment method (demo)">
          ${METHODS.map((m) => `<button class="km-method" type="button" data-km-act="method" data-method="${m}" aria-pressed="${depositMethod === m}">
            <b>${m}</b><small>Demo checkout · •••• simulated</small></button>`).join("")}
        </div>
        <button class="btn btn-primary full" type="button" data-km-act="deposit-open">Continue to demo checkout</button>
      </section>

      <section class="km-card" aria-labelledby="withdraw-h"><h2 id="withdraw-h">Request a demo withdrawal</h2>
        <p class="muted">Simulated request only — no payout details are collected and no real money moves.
          Minimum withdrawal: <b>${money(w.minWithdrawal)}</b> (demo setting below).</p>
        <div class="km-inline">
          <span class="km-field"><label for="km-withdraw-amount">Amount (USD)</label>
            <input class="input" id="km-withdraw-amount" type="number" min="1" step="0.5" value="${w.minWithdrawal}"></span>
          <span class="km-field"><label for="km-withdraw-currency">Payout currency</label>
            <select class="select" id="km-withdraw-currency">
              ${Object.keys(RATES).map((c) => `<option value="${c}"${c === "KES" ? " selected" : ""}>${c}</option>`).join("")}
            </select></span>
          <span class="km-field"><label for="km-withdraw-method">Method</label>
            <select class="select" id="km-withdraw-method">${METHODS.map((m) => `<option>${m}</option>`).join("")}</select></span>
        </div>
        <p class="muted" id="km-conversion" role="status"></p>
        <div class="km-inline" style="margin-top:12px">
          <span class="km-field"><label for="km-min-withdrawal">Minimum threshold (USD, demo setting)</label>
            <input class="input" id="km-min-withdrawal" type="number" min="1" max="100" step="1" value="${w.minWithdrawal}"></span>
          <button class="btn btn-soft" type="button" data-km-act="save-min">Save threshold</button>
        </div>
        <div class="km-actions"><button class="btn btn-primary" type="button" data-km-act="withdraw">Request demo withdrawal</button></div>
        <p class="muted small">Conversion rates are illustrative demo rates, not live exchange rates.</p>
      </section>
      </div>

      <section class="km-card" aria-labelledby="history-h"><h2 id="history-h">History</h2>
        <div class="km-filter-row" role="group" aria-label="Filter history">
          ${filters.map(([key, label]) => `<button type="button" data-km-act="tx-filter" data-filter="${key}" aria-pressed="${walletFilter === key}">${label}</button>`).join("")}
        </div>
        ${txTable(rows, "No demo activity in this category yet.")}
      </section>
    </div>`;
  }

  function updateConversion() {
    const out = document.getElementById("km-conversion");
    if (!out) return;
    const amount = parseFloat(document.getElementById("km-withdraw-amount")?.value) || 0;
    const currency = document.getElementById("km-withdraw-currency")?.value || "USD";
    const converted = amount * (RATES[currency] || 1);
    out.textContent = `Illustrative demo rate: ${money(amount)} ≈ ${converted.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${currency}.`;
  }

  function depositModal() {
    const amountInput = document.getElementById("km-deposit-amount");
    depositAmount = Math.min(500, Math.max(1, parseFloat(amountInput?.value) || depositAmount));
    openModal(`<h2>Demo checkout — ${esc(depositMethod)}</h2>
      ${demoNote("this is a simulation. No real payment is taken and no credentials are requested.")}
      <div class="km-checkout-mask"><span>${esc(depositMethod)} (demo)</span>
        <span class="km-mask">•••• •••• •••• DEMO</span>
        <span>Amount: <b>${money(depositAmount)}</b> · Bonus: +${Math.round(depositAmount * 10)} coins</span></div>
      <p class="muted">In a production build this step would hand off to the payment provider's own hosted checkout. Here, confirming simply credits your simulated balance.</p>
      <div class="km-actions">
        <button class="btn btn-primary" type="button" data-km-act="deposit-confirm">Confirm demo deposit of ${money(depositAmount)}</button>
        <button class="btn btn-outline" type="button" data-km-act="modal-close">Cancel</button>
      </div>`);
  }

  /* ---------------- Earnings ---------------- */
  const BONUSES = [
    { key: "welcome", label: "Welcome bonus", amount: 5, coins: 50, note: "For joining KindMeet (demo)." },
    { key: "profile", label: "Profile completion bonus", amount: 1, coins: 50, note: "Finish photos, prompts and intentions." },
    { key: "streak", label: "3-day streak bonus", amount: 1.5, coins: 60, note: "Claim the daily reward three days running." },
    { key: "referral-milestone", label: "Referral milestone", amount: 5, coins: 100, note: "Three friends join with your code." },
  ];
  function earningsPage() {
    const w = getWallet();
    const earnings = w.tx.filter((t) => ["earning", "referral"].includes(t.type));
    const bySource = {};
    earnings.filter((t) => t.status === "completed").forEach((t) => {
      bySource[t.method || "Other"] = (bySource[t.method || "Other"] || 0) + t.amount;
    });
    const max = Math.max(1, ...Object.values(bySource));
    const referralEarned = earnings.filter((t) => t.type === "referral" && t.status === "completed")
      .reduce((s, t) => s + t.amount, 0);
    return `<div class="km-premium">
      ${hero("Earnings · Demo", "Your demo earnings",
        "Rewards from daily logins, profile completion, promos and referrals — all simulated, all stored only in this browser.",
        `<a class="btn btn-light" href="wallet.html">Open wallet</a><a class="btn btn-ghost-light" href="referrals.html">Earn by inviting</a>`)}
      ${demoNote("earnings are simulated demo rewards with no cash value.")}
      <section class="km-grid" aria-label="Earnings summary">
        <article class="km-card km-balance"><div class="km-stat-label">Total earned (demo)</div>
          <div class="km-stat-value">${money(earnedTotal(w))}</div><div class="km-stat-sub">Completed demo rewards</div></article>
        <article class="km-card"><div class="km-stat-label">Referral earnings</div>
          <div class="km-stat-value">${money(referralEarned)}</div><div class="km-stat-sub"><a href="referrals.html">Manage referrals →</a></div></article>
        <article class="km-card"><div class="km-stat-label">Coins balance</div>
          <div class="km-stat-value">${w.coins.toLocaleString()} 🪙</div><div class="km-stat-sub">Demo coins</div></article>
        <article class="km-card"><div class="km-stat-label">Wallet balance</div>
          <div class="km-stat-value">${money(w.balance)}</div><div class="km-stat-sub">Minimum demo withdrawal ${money(w.minWithdrawal)}</div></article>
      </section>
      <div class="km-grid-2">
        <section class="km-card" aria-labelledby="sources-h"><h2 id="sources-h">Where it came from</h2>
          ${Object.keys(bySource).length ? Object.entries(bySource).map(([source, amount]) => `
            <div class="km-source"><div class="km-source-head"><span>${esc(source)}</span><b>${money(amount)}</b></div>
            <div class="km-bar"><span style="width:${Math.round((amount / max) * 100)}%"></span></div></div>`).join("")
            : '<p class="muted">No demo earnings yet — claim a bonus to get started.</p>'}
        </section>
        <section class="km-card" aria-labelledby="bonuses-h"><h2 id="bonuses-h">Claim bonuses</h2>
          <div class="km-list">${BONUSES.map((b) => `<div class="km-row">
            <div><b>${esc(b.label)}</b><p>${esc(b.note)}</p></div>
            <span class="km-actions" style="margin:0"><span class="km-chip coral">+${money(b.amount)} · +${b.coins} coins</span>
            ${w.claimed[b.key]
              ? '<button class="btn btn-soft btn-sm" type="button" disabled>Claimed ✓</button>'
              : `<button class="btn btn-primary btn-sm" type="button" data-km-act="claim-bonus" data-bonus="${b.key}">Claim</button>`}</span>
          </div>`).join("")}</div>
        </section>
      </div>
      <section class="km-card" aria-labelledby="earn-history-h"><h2 id="earn-history-h">Earnings history</h2>
        ${txTable(earnings, "No demo earnings yet.")}
      </section>
    </div>`;
  }

  /* ---------------- Referrals ---------------- */
  function referralsPage() {
    const r = getReferral();
    const w = getWallet();
    const joined = r.invited.filter((i) => i.status === "joined");
    const referralEarned = w.tx.filter((t) => t.type === "referral" && t.status === "completed")
      .reduce((s, t) => s + t.amount, 0);
    return `<div class="km-premium">
      ${hero("Referrals · Demo", "Invite friends, earn demo rewards",
        "Share your demo referral code. When a friend joins, you both get simulated rewards — no real money changes hands.")}
      ${demoNote("the invited list below is sample data, clearly labelled. Simulated joins only affect this browser.")}
      <section class="km-grid" aria-label="Referral summary">
        <article class="km-card km-balance"><div class="km-stat-label">Referral earnings (demo)</div>
          <div class="km-stat-value">${money(referralEarned)}</div><div class="km-stat-sub">Credited to your demo wallet</div></article>
        <article class="km-card"><div class="km-stat-label">Friends joined</div>
          <div class="km-stat-value">${joined.length}</div><div class="km-stat-sub">Including sample invites</div></article>
        <article class="km-card"><div class="km-stat-label">Reward per friend</div>
          <div class="km-stat-value">$2.50</div><div class="km-stat-sub">+ 25 demo coins each</div></article>
      </section>
      <section class="km-card" aria-labelledby="code-h"><h2 id="code-h">Your demo referral code</h2>
        <div class="km-code-box"><span class="km-code">${esc(r.code)}</span>
          <button class="btn btn-primary" type="button" data-km-act="copy-code">Copy code</button>
          <button class="btn btn-soft" type="button" data-km-act="copy-link">Copy invite link</button>
          <button class="btn btn-outline" type="button" data-km-act="share-link">Share invite</button></div>
        <p class="km-link-text" style="margin-top:12px">${esc(referralLink())}</p>
        <div class="km-actions">
          <button class="btn btn-soft" type="button" data-km-act="simulate-join">Simulate a friend joining (demo)</button>
          <a class="btn btn-outline" href="wallet.html">View wallet</a></div>
      </section>
      <section class="km-card" aria-labelledby="invited-h"><h2 id="invited-h">Invited friends</h2>
        <div class="km-list">${r.invited.map((i) => `<div class="km-row">
          <div><b>${esc(i.name)}</b> ${i.sample ? '<span class="km-chip cream">Sample</span>' : '<span class="km-chip">Simulated</span>'}
            <p>Invited ${fmtDate(i.date)} · ${i.status === "joined" ? `Joined · reward ${money(i.reward)}` : "Waiting to join"}</p></div>
          ${statusChip(i.status === "joined" ? "completed" : "pending")}
        </div>`).join("") || '<p class="muted">No invites yet.</p>'}</div>
      </section>
    </div>`;
  }

  /* ---------------- Notifications ---------------- */
  const NOTIF_META = {
    match: ["heart", "Match"], like: ["star", "Like"], message: ["message", "Message"],
    system: ["sparkles", "System"], safety: ["shield", "Safety"],
  };
  let notifFilter = "all";
  function notificationsPage() {
    const list = getNotifications();
    const unread = list.filter((n) => !n.read).length;
    const rows = notifFilter === "all" ? list : list.filter((n) => n.type === notifFilter);
    return `<div class="km-premium">
      ${hero("Notifications", "Stay in the loop",
        "Matches, likes, messages, system news and safety updates. Demo notifications live only in this browser.",
        `<button class="btn btn-light" type="button" data-km-act="notif-read-all" ${unread ? "" : "disabled"}>Mark all as read${unread ? ` (${unread})` : ""}</button>`)}
      ${demoNote("these are sample/demo notifications, not real member activity.")}
      <section class="km-card" aria-labelledby="notif-h"><h2 id="notif-h">Your notifications ${unread ? `<span class="km-chip coral">${unread} unread</span>` : '<span class="km-chip ok">All caught up</span>'}</h2>
        <div class="km-filter-row" role="group" aria-label="Filter notifications">
          ${[["all", "All"], ...Object.entries(NOTIF_META).map(([k, v]) => [k, v[1]])].map(([key, label]) =>
            `<button type="button" data-km-act="notif-filter" data-filter="${key}" aria-pressed="${notifFilter === key}">${label}</button>`).join("")}
        </div>
        ${rows.length ? rows.map((n) => {
          const [glyph, label] = NOTIF_META[n.type] || NOTIF_META.system;
          return `<article class="km-notif${n.read ? "" : " unread"}">
            <span class="km-notif-icon">${ico(glyph, 19)}</span>
            <div class="km-notif-body"><span class="km-chip">${label}</span>
              <h3>${esc(n.title)}</h3><p>${esc(n.text)}</p>
              <p class="small">${fmtDate(n.date)} · ${n.read ? "Read" : "Unread"}</p>
              <div class="km-actions">
                <a class="btn btn-soft btn-sm" href="${esc(n.href || "index.html")}">Open</a>
                ${n.read ? "" : `<button class="btn btn-outline btn-sm" type="button" data-km-act="notif-read" data-id="${n.id}">Mark as read</button>`}
                <button class="btn btn-soft btn-sm" type="button" data-km-act="notif-delete" data-id="${n.id}">Delete</button>
              </div></div>
            ${n.read ? "" : '<span class="km-dot" aria-label="Unread"></span>'}
          </article>`;
        }).join("") : '<div class="km-empty">No notifications in this category.</div>'}
        <div class="km-actions">
          <button class="btn btn-soft" type="button" data-km-act="notif-clear-read">Clear read notifications</button>
          <a class="btn btn-outline" href="settings.html#notifications">Notification preferences</a>
        </div>
      </section>
    </div>`;
  }

  /* ---------------- Security ---------------- */
  function verifyBlock(kind, label, verified) {
    return `<div class="km-row"><div><b>${label}</b>
      <p>${verified ? "Verified in this demo ✓" : `Not verified yet. Demo code: <b>${DEMO_CODE}</b> (shown here only because this is a demo).`}</p></div>
      ${verified ? '<span class="km-chip ok">Verified</span>' : `<span class="km-inline">
        <span class="km-field"><label for="km-verify-${kind}">Enter demo code</label>
        <input class="input" id="km-verify-${kind}" inputmode="numeric" autocomplete="one-time-code" placeholder="${DEMO_CODE}"></span>
        <button class="btn btn-soft" type="button" data-km-act="verify-send" data-kind="${kind}">Send demo code</button>
        <button class="btn btn-primary" type="button" data-km-act="verify-check" data-kind="${kind}">Verify</button></span>`}
    </div>`;
  }
  function securityPage() {
    const s = getSecurity();
    const toggles = [
      ["online", "Show when I'm online", "Matches can see your active status."],
      ["discoverable", "Show me in Discover", "Your profile appears in the swipe deck."],
      ["receipts", "Read receipts", "Let matches see when you've read a message."],
      ["approxLocation", "Approximate location", "Show city-level distance, never an exact address."],
    ];
    return `<div class="km-premium">
      ${hero("Security Centre", "Your account, protected",
        "Verification, sessions, privacy controls, blocking and reporting. In this demo everything is simulated and stored only in this browser.",
        `<a class="btn btn-light" href="safety.html">Safety Centre</a><a class="btn btn-ghost-light" href="help.html">Get help</a>`)}
      ${demoNote("verification codes, sessions and blocked users here are demo data. Never share a real code with anyone.")}
      <section class="km-card" aria-labelledby="verify-h"><h2 id="verify-h">Verification (demo)</h2>
        <div class="km-list">
          ${verifyBlock("email", "Email address", s.emailVerified)}
          ${verifyBlock("phone", "Phone number", s.phoneVerified)}
        </div>
        <p class="muted small">Production verification would use a provider-hosted flow; this demo never sends a real code.</p>
      </section>

      <div class="km-grid-2">
      <section class="km-card" aria-labelledby="sessions-h"><h2 id="sessions-h">Active sessions</h2>
        <div class="km-list">${s.sessions.map((session) => `<div class="km-row">
          <div><b>${esc(session.device)}</b> ${session.current ? '<span class="km-chip ok">This device</span>' : ""}
          <p>${esc(session.place)} · ${esc(session.last)}</p></div>
          ${session.current
            ? '<button class="btn btn-soft btn-sm" type="button" disabled>Current</button>'
            : `<button class="btn btn-outline btn-sm" type="button" data-km-act="session-revoke" data-id="${session.id}">Revoke</button>`}
        </div>`).join("")}</div>
        <div class="km-actions"><button class="btn btn-soft" type="button" data-km-act="session-revoke-all">Revoke all other sessions (demo)</button></div>
      </section>

      <section class="km-card" aria-labelledby="privacy-h"><h2 id="privacy-h">Privacy toggles</h2>
        ${toggles.map(([key, label, note]) => `<label class="km-toggle-row">
          <span><b>${label}</b><br><small class="muted">${note}</small></span>
          <input type="checkbox" class="switch" data-km-privacy="${key}" ${s.privacy[key] ? "checked" : ""}></label>`).join("")}
        <p class="muted small">Saved on this device only in the demo.</p>
      </section>
      </div>

      <section class="km-card" id="blocked" aria-labelledby="blocked-h"><h2 id="blocked-h">Blocked users</h2>
        <div class="km-list">${s.blocked.length ? s.blocked.map((b) => `<div class="km-row">
          <div><b>${esc(b.name)}</b><p>${esc(b.reason)} · Blocked ${fmtDate(b.date)}</p></div>
          <button class="btn btn-outline btn-sm" type="button" data-km-act="unblock" data-id="${b.id}">Unblock</button>
        </div>`).join("") : '<p class="muted">You have not blocked anyone in this demo.</p>'}</div>
        <div class="km-inline" style="margin-top:14px">
          <span class="km-field"><label for="km-block-name">Block a demo user by name</label>
            <input class="input" id="km-block-name" placeholder="e.g. Sample profile"></span>
          <button class="btn btn-primary" type="button" data-km-act="block">Block (demo)</button>
        </div>
      </section>

      <div class="km-grid-2">
      <section class="km-card" id="report" aria-labelledby="report-h"><h2 id="report-h">Report a user (demo)</h2>
        <div class="km-field"><label for="km-report-user">Who are you reporting?</label>
          <input class="input" id="km-report-user" placeholder="Profile name"></div>
        <div class="km-field"><label for="km-report-reason">Reason</label>
          <select class="select" id="km-report-reason">
            <option>Asked for money / scam</option><option>Harassment or abuse</option>
            <option>Fake profile</option><option>Inappropriate content</option><option>Other</option></select></div>
        <div class="km-field"><label for="km-report-details">Details</label>
          <textarea class="input" id="km-report-details" rows="3" placeholder="What happened? (demo — stays in this browser)"></textarea></div>
        <button class="btn btn-primary" type="button" data-km-act="report">Submit demo report</button>
        ${s.reports.length ? `<h3 style="margin-top:18px">Your demo reports</h3><div class="km-list">
          ${s.reports.map((r) => `<div class="km-row"><div><b>${esc(r.user)}</b><p>${esc(r.reason)} · ${fmtDate(r.date)}</p></div>${statusChip("pending")}</div>`).join("")}</div>` : ""}
      </section>

      <section class="km-card" aria-labelledby="scam-h"><h2 id="scam-h">Scam awareness</h2>
        <ul class="check-list">
          <li><b>Never send money</b> to someone you met online — for travel, emergencies, crypto or “fees”.</li>
          <li>KindMeet staff will <b>never</b> ask for your password, PIN or verification code.</li>
          <li>Keep chats in the app until you trust someone; meet first dates in public.</li>
          <li>Too-perfect photos and rushed love declarations are classic warning signs.</li>
          <li>Block and report anyone who pressures you — it protects others too.</li>
        </ul>
        <div class="km-actions"><a class="btn btn-soft" href="safety.html">Read safety tips</a>
        <a class="btn btn-outline" href="help.html">Help Centre</a></div>
      </section>
      </div>

      <div class="km-grid-2">
      <section class="km-card" aria-labelledby="password-h"><h2 id="password-h">Change password (demo)</h2>
        <p class="muted">Use a made-up demo password — <b>not</b> a real one. Nothing is stored or sent anywhere.</p>
        <div class="km-field"><label for="km-pw-current">Current demo password</label>
          <input class="input" id="km-pw-current" type="password" autocomplete="off" placeholder="Demo only"></div>
        <div class="km-field"><label for="km-pw-new">New demo password</label>
          <input class="input" id="km-pw-new" type="password" autocomplete="new-password" placeholder="At least 12 characters"></div>
        <div class="km-field"><label for="km-pw-confirm">Confirm new demo password</label>
          <input class="input" id="km-pw-confirm" type="password" autocomplete="new-password" placeholder="Repeat it"></div>
        <button class="btn btn-primary" type="button" data-km-act="password-change">Update demo password</button>
      </section>

      <section class="km-card km-danger-zone" aria-labelledby="delete-h"><h2 id="delete-h">Delete account (demo)</h2>
        <p class="muted">This clears all KindMeet demo data stored in this browser — wallet, notifications,
          security settings, referrals and session. It cannot delete a real account.</p>
        <div class="km-field"><label for="km-delete-confirm">Type DELETE to confirm</label>
          <input class="input" id="km-delete-confirm" autocomplete="off" placeholder="DELETE"></div>
        <button class="btn btn-danger" type="button" data-km-act="delete-account">Delete my demo data</button>
      </section>
      </div>
    </div>`;
  }

  /* ---------------- Help ---------------- */
  const FAQS = [
    ["Is the KindMeet wallet real money?", "No. The wallet, coins, deposits, withdrawals and earnings are a clearly labelled simulation stored only in your browser. No real money moves and no payment details are collected."],
    ["How do I withdraw demo earnings?", "Open the Wallet page, enter an amount at or above the minimum threshold (default $10), choose a currency and method, and request a demo withdrawal. It appears as a pending simulated request in your history."],
    ["Which payment methods does the demo checkout show?", "M-Pesa, Airtel Money, Visa and Mastercard appear as demo checkout options. Confirming only credits your simulated balance — you are never asked for a phone number, card number or PIN."],
    ["How do referrals work?", "Share your referral code or invite link from the Referrals page. In the demo you can simulate a friend joining to see the $2.50 reward land in your wallet."],
    ["Someone I matched with asked for money. What should I do?", "Stop chatting, block and report them from the Security Centre, and never send money, gift cards or crypto. Read the scam-awareness guide on the Security page."],
    ["How do I verify my email or phone?", "On the Security page, request a demo code (shown on screen as 123456 because this is a demo) and enter it to mark yourself verified locally."],
    ["How do I install KindMeet as an app?", "Tap the Install button in the header when it appears, or use your browser menu → Install app / Add to Home Screen."],
    ["Can I use KindMeet in French or Arabic?", "Yes — choose Français or العربية in Settings → Language for a preview translation of navigation and headings. English and Kiswahili are also available; some content may remain in English."],
    ["How do I delete my data?", "The Security page has a demo account-deletion control that clears all KindMeet data stored in this browser. For a real account, contact support via the Contact page."],
    ["Where do I report a safety concern?", "Use the report form on the Security page, visit the Safety Centre, or contact the team from the Contact page. In an emergency, contact local authorities first."],
  ];
  function helpPage() {
    return `<div class="km-premium">
      ${hero("Help Centre", "How can we help?",
        "Search answers about the demo wallet, referrals, safety, languages and your account.",
        `<a class="btn btn-light" href="contact.html">Contact us</a><a class="btn btn-ghost-light" href="safety.html">Safety Centre</a>`)}
      <section class="km-card" aria-labelledby="faq-h"><h2 id="faq-h">Frequently asked questions</h2>
        <div class="km-field"><label for="km-help-search">Search help</label>
          <input class="input km-search" id="km-help-search" type="search" placeholder="Try “withdraw”, “scam” or “install”…" autocomplete="off"></div>
        <div id="km-faq-list">
          ${FAQS.map(([q, a]) => `<details class="km-faq" data-km-faq><summary>${esc(q)}</summary>
            <div class="km-faq-body">${esc(a)}</div></details>`).join("")}
          <p class="km-empty" id="km-faq-empty" hidden>No answers match your search. Try another word, or <a href="contact.html">contact us</a>.</p>
        </div>
      </section>
      <section class="km-grid" aria-label="More help">
        <article class="km-card"><h3>${ico("mail", 18)} Contact the team</h3>
          <p class="muted">Support, safety, partnerships and press.</p>
          <a class="btn btn-primary" href="contact.html">Contact page</a></article>
        <article class="km-card"><h3>${ico("shield", 18)} Safety Centre</h3>
          <p class="muted">Dating safety tips, blocking and reporting.</p>
          <a class="btn btn-primary" href="safety.html">Safety Centre</a></article>
        <article class="km-card"><h3>${ico("lock", 18)} Account security</h3>
          <p class="muted">Verification, sessions, privacy and deletion.</p>
          <a class="btn btn-primary" href="security.html">Security Centre</a></article>
        <article class="km-card"><h3>${ico("wallet", 18)} Wallet &amp; earnings</h3>
          <p class="muted">Demo balance, rewards and withdrawal requests.</p>
          <a class="btn btn-primary" href="wallet.html">Open demo wallet</a></article>
      </section>
    </div>`;
  }

  const RENDERERS = {
    wallet: walletPage, earnings: earningsPage, referrals: referralsPage,
    notifications: notificationsPage, security: securityPage, help: helpPage,
  };

  /* ---------------- Actions ---------------- */
  function rerender() {
    const main = document.querySelector("#app .shell > main#main, #app main#main");
    if (main && RENDERERS[page]) {
      main.innerHTML = RENDERERS[page]();
      main.dataset.premiumPage = page;
      afterRender();
    }
  }
  function claimBonus(key) {
    const bonus = BONUSES.find((b) => b.key === key);
    const w = getWallet();
    if (!bonus || w.claimed[key]) return;
    w.claimed[key] = true;
    addTx(w, "earning", `${bonus.label} (demo)`, bonus.amount, bonus.coins, "completed", "Bonus");
    say(`Demo bonus claimed: +${money(bonus.amount)} and +${bonus.coins} coins.`);
  }

  document.addEventListener("click", async (event) => {
    const el = event.target.closest("[data-km-act]");
    if (!el || el.disabled) return;
    const act = el.dataset.kmAct;
    const w = getWallet();
    switch (act) {
      case "modal-close": closeModal(); return;
      case "daily":
        if (w.lastDaily === today()) return;
        w.lastDaily = today();
        addTx(w, "earning", "Daily login reward (demo)", 0.5, 20, "completed", "Daily reward");
        say("Daily demo reward claimed: +$0.50 and +20 coins."); break;
      case "claim-profile": claimBonus("profile"); break;
      case "claim-bonus": claimBonus(el.dataset.bonus); break;
      case "promo": {
        if (w.promoUsed) { say("That promo has already been used in this demo.", "info"); return; }
        const code = document.getElementById("km-promo")?.value.trim().toUpperCase();
        if (code !== "KIND10") { say("That promo code is not valid. Try the demo code KIND10.", "error"); return; }
        w.promoUsed = true;
        addTx(w, "earning", "Promo KIND10 (demo)", 1, 50, "completed", "Promo");
        say("Promo applied: +$1.00 and +50 demo coins."); break;
      }
      case "preset":
        depositAmount = parseFloat(el.dataset.amount) || 10;
        document.querySelectorAll("[data-km-act='preset']").forEach((b) =>
          b.setAttribute("aria-pressed", String(parseFloat(b.dataset.amount) === depositAmount)));
        { const input = document.getElementById("km-deposit-amount"); if (input) input.value = depositAmount; }
        return;
      case "method":
        depositMethod = el.dataset.method;
        document.querySelectorAll("[data-km-act='method']").forEach((b) =>
          b.setAttribute("aria-pressed", String(b.dataset.method === depositMethod)));
        return;
      case "deposit-open": depositModal(); return;
      case "deposit-confirm":
        addTx(w, "deposit", `Demo deposit via ${depositMethod} (simulated)`, depositAmount,
          Math.round(depositAmount * 10), "completed", depositMethod);
        closeModal();
        say(`Demo deposit confirmed: +${money(depositAmount)} simulated balance.`); break;
      case "save-min": {
        const min = Math.min(100, Math.max(1, parseFloat(document.getElementById("km-min-withdrawal")?.value) || 10));
        w.minWithdrawal = min; setWallet(w);
        say(`Demo minimum withdrawal set to ${money(min)}.`); break;
      }
      case "withdraw": {
        const amount = parseFloat(document.getElementById("km-withdraw-amount")?.value) || 0;
        const currency = document.getElementById("km-withdraw-currency")?.value || "USD";
        const method = document.getElementById("km-withdraw-method")?.value || "M-Pesa";
        if (amount < w.minWithdrawal) { say(`Minimum demo withdrawal is ${money(w.minWithdrawal)}.`, "error"); return; }
        if (amount > w.balance) { say("That is more than your demo balance.", "error"); return; }
        const converted = (amount * (RATES[currency] || 1)).toLocaleString(undefined, { maximumFractionDigits: 2 });
        addTx(w, "withdrawal", `Demo withdrawal to ${method} · ≈ ${converted} ${currency} (simulated)`,
          -amount, 0, "pending", method);
        say(`Demo withdrawal requested: ${money(amount)} (≈ ${converted} ${currency}). Status: pending simulation.`); break;
      }
      case "tx-filter": walletFilter = el.dataset.filter; break;
      case "copy-code": await copyText(getReferral().code, "Referral code"); return;
      case "copy-link": await copyText(referralLink(), "Invite link"); return;
      case "share-link": {
        const data = { title: "Join me on KindMeet (demo)", text: `Use my demo referral code ${getReferral().code}`, url: referralLink() };
        if (navigator.share) { try { await navigator.share(data); } catch {} }
        else await copyText(referralLink(), "Invite link");
        return;
      }
      case "simulate-join": {
        const r = getReferral();
        r.invited.unshift({ id: uid(), name: `Simulated friend ${r.invited.length + 1}`, status: "joined", reward: 2.5, date: new Date().toISOString(), sample: false });
        save(REFERRAL_KEY, r);
        addTx(w, "referral", "Referral reward — simulated join (demo)", 2.5, 25, "completed", "Referral");
        say("Simulated friend joined: +$2.50 demo referral reward."); break;
      }
      case "notif-filter": notifFilter = el.dataset.filter; break;
      case "notif-read": case "notif-delete": case "notif-read-all": case "notif-clear-read": {
        let list = getNotifications();
        if (act === "notif-read") list = list.map((n) => n.id === el.dataset.id ? { ...n, read: true } : n);
        if (act === "notif-delete") list = list.filter((n) => n.id !== el.dataset.id);
        if (act === "notif-read-all") list = list.map((n) => ({ ...n, read: true }));
        if (act === "notif-clear-read") list = list.filter((n) => !n.read);
        save(NOTIF_KEY, list);
        say(act === "notif-delete" ? "Notification deleted." : "Notifications updated.");
        break;
      }
      case "verify-send":
        say(`Demo code sent (simulation): use ${DEMO_CODE}. Never share a real code with anyone.`, "info"); return;
      case "verify-check": {
        const kind = el.dataset.kind;
        const value = document.getElementById(`km-verify-${kind}`)?.value.trim();
        if (value !== DEMO_CODE) { say(`Enter the demo code ${DEMO_CODE} to verify.`, "error"); return; }
        const s = getSecurity();
        s[kind === "email" ? "emailVerified" : "phoneVerified"] = true;
        save(SECURITY_KEY, s);
        say(`${kind === "email" ? "Email" : "Phone"} verified in this demo ✓`); break;
      }
      case "session-revoke": case "session-revoke-all": {
        const s = getSecurity();
        s.sessions = act === "session-revoke-all"
          ? s.sessions.filter((x) => x.current)
          : s.sessions.filter((x) => x.id !== el.dataset.id);
        save(SECURITY_KEY, s);
        say("Demo session revoked."); break;
      }
      case "unblock": {
        const s = getSecurity();
        s.blocked = s.blocked.filter((b) => b.id !== el.dataset.id);
        save(SECURITY_KEY, s); say("User unblocked in this demo."); break;
      }
      case "block": {
        const name = document.getElementById("km-block-name")?.value.trim();
        if (!name) { say("Enter a name to block (demo).", "error"); return; }
        const s = getSecurity();
        s.blocked.unshift({ id: uid(), name, reason: "Blocked by you (demo)", date: new Date().toISOString() });
        save(SECURITY_KEY, s); say(`${name} blocked in this demo.`); break;
      }
      case "report": {
        const user = document.getElementById("km-report-user")?.value.trim();
        if (!user) { say("Enter who you are reporting.", "error"); return; }
        const s = getSecurity();
        s.reports.unshift({
          id: uid(), user,
          reason: document.getElementById("km-report-reason")?.value || "Other",
          details: document.getElementById("km-report-details")?.value.trim() || "",
          date: new Date().toISOString(),
        });
        save(SECURITY_KEY, s);
        say("Demo report saved in this browser. In production it would go to Trust & Safety."); break;
      }
      case "password-change": {
        const next = document.getElementById("km-pw-new")?.value || "";
        const confirm = document.getElementById("km-pw-confirm")?.value || "";
        if (next.length < 12) { say("Use at least 12 characters for the demo password.", "error"); return; }
        if (next !== confirm) { say("The demo passwords do not match.", "error"); return; }
        ["km-pw-current", "km-pw-new", "km-pw-confirm"].forEach((id) => {
          const input = document.getElementById(id); if (input) input.value = "";
        });
        say("Demo password updated. Nothing was stored or sent."); return;
      }
      case "delete-account": {
        if (document.getElementById("km-delete-confirm")?.value.trim() !== "DELETE") {
          say("Type DELETE to confirm clearing your demo data.", "error"); return;
        }
        openModal(`<h2>Clear all demo data?</h2>
          <p class="muted">This removes the demo wallet, notifications, security settings, referrals and session from this browser. It cannot be undone, and it does not affect any real account.</p>
          <div class="km-actions">
            <button class="btn btn-danger" type="button" data-km-act="delete-confirm">Yes, clear demo data</button>
            <button class="btn btn-outline" type="button" data-km-act="modal-close">Keep my data</button>
          </div>`);
        return;
      }
      case "delete-confirm": {
        Object.keys(localStorage).filter((k) => k.startsWith("kindmeet"))
          .forEach((k) => localStorage.removeItem(k));
        closeModal();
        say("All KindMeet demo data cleared from this browser.", "info");
        setTimeout(() => { location.href = "index.html"; }, 900);
        return;
      }
      default: return;
    }
    if (RENDERERS[page]) rerender();
    refreshHeaderTools();
  });

  document.addEventListener("change", (event) => {
    const toggle = event.target.closest("[data-km-privacy]");
    if (toggle) {
      const s = getSecurity();
      s.privacy[toggle.dataset.kmPrivacy] = toggle.checked;
      save(SECURITY_KEY, s);
      say("Privacy preference saved on this device (demo).");
    }
    if (["km-withdraw-amount", "km-withdraw-currency"].includes(event.target.id)) updateConversion();
  });
  document.addEventListener("input", (event) => {
    if (["km-withdraw-amount"].includes(event.target.id)) updateConversion();
    if (event.target.id === "km-help-search") {
      const q = event.target.value.trim().toLowerCase();
      let visible = 0;
      document.querySelectorAll("[data-km-faq]").forEach((item) => {
        const hit = !q || item.textContent.toLowerCase().includes(q);
        item.hidden = !hit;
        if (hit) { visible += 1; if (q) item.open = true; }
      });
      const empty = document.getElementById("km-faq-empty");
      if (empty) empty.hidden = visible > 0;
    }
    if (event.target.matches('input[type="password"], input[data-km-pw-field]')) updateStrength(event.target);
  });

  /* ---------------- Enhancements on existing pages ---------------- */
  let deferredInstall = null;
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstall = event;
    refreshHeaderTools();
  });
  window.addEventListener("appinstalled", () => {
    deferredInstall = null;
    say("KindMeet was installed. Find it on your home screen.");
    refreshHeaderTools();
  });

  function refreshHeaderTools() {
    const actions = document.getElementById("top-actions");
    if (!actions) return;
    let tools = actions.querySelector(".km-header-tools");
    if (!tools) {
      tools = document.createElement("span");
      tools.className = "km-header-tools";
      actions.prepend(tools);
    }
    const standalone = window.matchMedia("(display-mode: standalone)").matches;
    const unread = unreadCount();
    const sig = `${standalone}|${unread}`;
    if (tools.dataset.sig === sig && tools.innerHTML) return;
    tools.dataset.sig = sig;
    tools.innerHTML = `
      ${standalone ? "" : `<button class="km-header-tool km-install-tool" type="button" data-km-install
        aria-label="Install KindMeet app" title="Install KindMeet app">${ico("download", 18)}</button>`}
      <a class="km-header-tool" href="wallet.html" aria-label="Demo wallet" title="Demo wallet">${ico("wallet", 18)}</a>
      <a class="km-header-tool" href="notifications.html" aria-label="Notifications${unread ? `, ${unread} unread` : ""}" title="Notifications">
        ${ico("bell", 18)}${unread ? `<span class="km-unread-count">${unread}</span>` : ""}</a>`;
  }
  document.addEventListener("click", async (event) => {
    if (!event.target.closest("[data-km-install]")) return;
    if (deferredInstall) {
      deferredInstall.prompt();
      await deferredInstall.userChoice.catch(() => {});
      deferredInstall = null;
      refreshHeaderTools();
    } else if (/iphone|ipad|ipod/i.test(navigator.userAgent)) {
      say("On iPhone: tap Share, then “Add to Home Screen”.", "info");
    } else {
      say("Use your browser menu → “Install app” / “Add to Home Screen”.", "info");
    }
  });

  function compatibility(id) {
    let hash = 0;
    for (const ch of String(id)) hash = (hash * 31 + ch.charCodeAt(0)) % 997;
    return 72 + (hash % 27); // deterministic demo estimate, 72–98%
  }
  function enhanceProfileCards() {
    document.querySelectorAll(".profile-card[data-profile-id], .deck-card[data-deck-id]").forEach((card) => {
      if (card.querySelector(".km-compat-badge")) return;
      const id = card.dataset.profileId || card.dataset.deckId;
      const badge = document.createElement("span");
      badge.className = "km-compat-badge";
      badge.textContent = `${compatibility(id)}% match`;
      badge.title = "Demo compatibility estimate based on sample interests";
      (card.querySelector(".profile-image, .deck-photo") || card).appendChild(badge);
    });
  }

  function enhanceMessages() {
    if (page !== "messages" || document.querySelector(".km-scam-banner")) return;
    const heroEl = document.querySelector("#app main .page-hero");
    if (!heroEl) return;
    heroEl.insertAdjacentHTML("afterend", `<aside class="km-scam-banner" role="note">
      ${ico("shield", 22)}<div><b>Stay scam-safe</b>
      <p>Never send money, gift cards or crypto to someone you met online — whatever the story.
      KindMeet staff will never ask for your password or codes.
      <a href="security.html">Scam guide &amp; reporting →</a></p></div></aside>`);
  }

  function strengthOf(value) {
    let score = 0;
    if (value.length >= 8) score += 1;
    if (value.length >= 12) score += 1;
    if (/[a-z]/.test(value) && /[A-Z]/.test(value)) score += 1;
    if (/\d/.test(value)) score += 1;
    if (/[^A-Za-z0-9]/.test(value)) score += 1;
    return score; // 0–5
  }
  function updateStrength(input) {
    const meter = document.querySelector(`[data-km-strength-for="${input.id}"]`);
    if (!meter) return;
    const score = strengthOf(input.value);
    const labels = ["Very weak", "Weak", "Fair", "Good", "Strong", "Excellent"];
    meter.querySelector(".km-bar > span").style.width = `${score * 20}%`;
    meter.querySelector("[data-km-strength-label]").textContent =
      input.value ? `Password strength: ${labels[score]}${score < 3 ? " — try 12+ characters with mixed case, numbers and symbols." : ""}` : "Password strength";
  }
  function enhancePasswords() {
    document.querySelectorAll('input[type="password"]').forEach((input) => {
      if (!input.id) input.id = uid();
      input.dataset.kmPwField = "1";
      // Visibility toggle (redesign.js usually adds one; add ours if missing).
      const wrap = input.closest(".km-pw-wrap") || input.parentElement;
      if (!wrap.querySelector(".km-pw-toggle, [data-km-pw-toggle]") && input.dataset.kmPwChecked) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn btn-soft btn-sm";
        btn.dataset.kmPwToggle = "1";
        btn.textContent = "Show";
        btn.setAttribute("aria-label", "Show password");
        btn.addEventListener("click", () => {
          const showing = input.type === "text";
          input.type = showing ? "password" : "text";
          btn.textContent = showing ? "Show" : "Hide";
          btn.setAttribute("aria-label", showing ? "Show password" : "Hide password");
        });
        input.insertAdjacentElement("afterend", btn);
      } else if (!input.dataset.kmPwChecked) {
        // redesign.js normally adds the Show/Hide toggle; check again shortly
        // and only add ours if it never appeared (avoids duplicate toggles).
        input.dataset.kmPwChecked = "pending";
        setTimeout(() => { input.dataset.kmPwChecked = "1"; enhancePasswords(); }, 700);
      }
      if (!document.querySelector(`[data-km-strength-for="${input.id}"]`)) {
        const meter = document.createElement("div");
        meter.className = "km-strength";
        meter.dataset.kmStrengthFor = input.id;
        meter.innerHTML = '<div class="km-bar"><span style="width:0%"></span></div><span data-km-strength-label>Password strength</span>';
        (input.closest(".km-pw-wrap") || input).insertAdjacentElement("afterend", meter);
        updateStrength(input);
      }
    });
  }

  function enhanceDashboard() {
    if (!["dashboard", "premium"].includes(page) || document.querySelector(".km-quick-links")) return;
    const anchor = document.querySelector("#app main .stat-grid, #app main .page-hero");
    if (!anchor) return;
    anchor.insertAdjacentHTML("afterend", `<nav class="km-quick-links" aria-label="Premium demo shortcuts">
      <a href="wallet.html"><b>${ico("wallet", 17)} Demo wallet</b><small>Balance, coins, deposits &amp; withdrawals (simulated)</small></a>
      <a href="earnings.html"><b>${ico("coins", 17)} Earnings</b><small>Rewards, bonuses and history (demo)</small></a>
      <a href="referrals.html"><b>${ico("gift", 17)} Referrals</b><small>Invite friends, earn demo rewards</small></a>
      <a href="notifications.html"><b>${ico("bell", 17)} Notifications</b><small>Matches, likes, messages and safety</small></a>
    </nav>`);
  }

  /* ---------------- Boot / re-render wiring ---------------- */
  function afterRender() {
    if (location.hash) {
      try { document.getElementById(decodeURIComponent(location.hash.slice(1)))
        ?.scrollIntoView({ block: "start", behavior: "smooth" }); } catch {}
    }
    enhanceLanguageSelect();
    enhancePasswords();
    updateConversion();
    applyTranslations();
    refreshHeaderTools();
  }
  function enhance() {
    const main = document.querySelector("#app .shell > main#main, #app main#main");
    if (RENDERERS[page] && main && main.dataset.premiumPage !== page) {
      // app.js rendered its placeholder (or home fallback); replace the main
      // content while keeping the ui.js header/footer shell intact.
      main.innerHTML = RENDERERS[page]();
      main.dataset.premiumPage = page;
      afterRender();
      return;
    }
    enhanceLanguageSelect();
    enhanceProfileCards();
    enhanceMessages();
    enhancePasswords();
    enhanceDashboard();
    refreshHeaderTools();
    applyTranslations();
  }
  let queued = false;
  const schedule = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; enhance(); });
  };
  const appRoot = document.getElementById("app");
  if (appRoot) new MutationObserver(schedule).observe(appRoot, { childList: true, subtree: true });
  window.addEventListener("kindmeet:language", () => setTimeout(schedule, 0));
  enhance();
  // app.js boots asynchronously (session restore); poll briefly as a safety net.
  let ticks = 0;
  const timer = setInterval(() => {
    ticks += 1;
    enhance();
    if (ticks > 20) clearInterval(timer);
  }, 250);
})();
