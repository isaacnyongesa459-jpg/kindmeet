/* KindMeet Party Rooms & Multiplayer Games — DEMO layer.
 * Frontend-only demonstration for GitHub Pages: rooms, participants, voice
 * controls, opponents, gifts and rewards are simulated in this browser and
 * persisted in localStorage. No audio is transmitted, no real users are in
 * the rooms, and no real money moves. Coins reuse the existing demo wallet
 * (kindmeet_wallet_v1 from premium.js) — there is no second wallet.
 * Production integration (Supabase realtime + ZEGOCLOUD voice + server-side
 * reward verification) is documented in docs/PARTY_GAMES.md.
 * This file makes no network requests. */
(() => {
  "use strict";
  const page = document.body?.dataset.page || "";
  if (page !== "games") return;

  const PARTY_KEY = "kindmeet_party_v1";
  const WALLET_KEY = "kindmeet_wallet_v1"; // shared with premium.js
  const SECURITY_KEY = "kindmeet_security_v1";

  const esc = (v) => String(v ?? "").replace(/[&<>'"]/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[c]));
  const ico = (name, size = 17) => (typeof icon === "function" ? icon(name, size) : "");
  const say = (msg, variant = "success") => { if (typeof toast === "function") toast(msg, variant); };
  const load = (key, fallback) => {
    try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; }
    catch { return fallback; }
  };
  const save = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} };
  const uid = (p = "party") => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const shuffle = (arr) => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const profiles = () => (typeof demoProfiles !== "undefined" ? demoProfiles : []);
  const profileById = (id) => profiles().find((p) => p.id === id);
  const myName = () => {
    try { return JSON.parse(localStorage.getItem("kindmeet_session"))?.name || "You"; }
    catch { return "You"; }
  };

  /* ---------------- Demo rooms (fictional, labelled) ---------------- */
  const CATEGORIES = ["Music", "Trivia", "Dating chat", "Comedy", "Language exchange", "Games night", "Faith & values", "Career talk"];
  const COUNTRIES = ["Kenya", "Nigeria", "Ghana", "South Africa", "Uganda", "Tanzania", "UK", "USA", "Global"];
  const SEED_ROOMS = [
    { id: "room-nairobi-nights", title: "Nairobi Nights — slow jams & introductions", hostId: "demo-1", category: "Music", country: "Kenya", capacity: 40, online: 23, privacy: "public", featured: true, trending: true, topic: "Share a song that says something about you." },
    { id: "room-trivia-tuesday", title: "Trivia Tuesday (demo league)", hostId: "demo-3", category: "Trivia", country: "Global", capacity: 60, online: 41, privacy: "public", featured: true, trending: true, topic: "Five-question rounds. Winner picks the next topic." },
    { id: "room-first-hello", title: "First Hello — gentle introductions", hostId: "demo-5", category: "Dating chat", country: "Global", capacity: 24, online: 12, privacy: "public", featured: false, trending: true, topic: "New here? Introduce yourself, no pressure." },
    { id: "room-lagos-laughs", title: "Lagos Laughs", hostId: "demo-6", category: "Comedy", country: "Nigeria", capacity: 50, online: 31, privacy: "public", featured: false, trending: true, topic: "Clean comedy and stories from the week." },
    { id: "room-swahili-corner", title: "Swahili Corner — language exchange", hostId: "demo-2", category: "Language exchange", country: "Tanzania", capacity: 30, online: 9, privacy: "public", featured: false, trending: false, topic: "Practise Swahili and English together." },
    { id: "room-games-night", title: "Games Night — Ludo & word games", hostId: "demo-4", category: "Games night", country: "South Africa", capacity: 36, online: 18, privacy: "public", featured: true, trending: false, topic: "Find a partner for Ludo, chess or trivia." },
    { id: "room-accra-evenings", title: "Accra Evenings", hostId: "demo-7", category: "Dating chat", country: "Ghana", capacity: 28, online: 7, privacy: "public", featured: false, trending: false, topic: "Evening conversations, respectful vibes only." },
    { id: "room-values-talk", title: "Faith, values & future plans", hostId: "demo-8", category: "Faith & values", country: "Uganda", capacity: 32, online: 11, privacy: "public", featured: false, trending: false, topic: "Deeper conversation for people dating with intention." },
  ];
  const GAMES = [
    { id: "ludo", name: "Ludo", glyph: "🎲", blurb: "Quick Ludo vs a demo opponent (or pass-and-play). Roll a six to leave base, capture rivals, bring both tokens home.", players: "2 players" },
    { id: "chess", name: "Chess", glyph: "♞", blurb: "Full legal-move chess vs a simple demo opponent, or two players on this device.", players: "2 players" },
    { id: "trivia", name: "Trivia", glyph: "🧠", blurb: "Five timed questions. Faster correct answers score more.", players: "Solo / room challenge" },
    { id: "cards", name: "Memory Cards", glyph: "🃏", blurb: "Flip and match all six pairs in as few moves as you can.", players: "Solo / challenge a match" },
    { id: "word", name: "Word Scramble", glyph: "🔤", blurb: "Unscramble the word before your attempts run out.", players: "Solo / room challenge" },
    { id: "number", name: "Number Challenge", glyph: "🔢", blurb: "Guess the hidden number in seven tries — higher or lower each time.", players: "Solo / room challenge" },
  ];
  const GIFTS = [
    { id: "rose", name: "Rose", glyph: "🌹", coins: 10 },
    { id: "coffee", name: "Coffee", glyph: "☕", coins: 25 },
    { id: "star", name: "Star", glyph: "⭐", coins: 50 },
    { id: "crown", name: "VIP Crown", glyph: "👑", coins: 100, vip: true },
  ];

  /* ---------------- Persistent party state ---------------- */
  function seedState() {
    return {
      createdRooms: [], joined: [], following: [], friends: [], friendRequests: [],
      blocked: [], reports: [], interests: ["Music", "Trivia"], invites: [],
      roomState: {}, scores: {}, gifts: [], hostRewards: [], claimedRewards: {},
      guidelinesAccepted: false,
    };
  }
  const getState = () => {
    const s = load(PARTY_KEY, null);
    if (!s || !Array.isArray(s.createdRooms)) { const seeded = seedState(); save(PARTY_KEY, seeded); return seeded; }
    return { ...seedState(), ...s };
  };
  const setState = (s) => save(PARTY_KEY, s);
  const allRooms = (s) => [...s.createdRooms, ...SEED_ROOMS];
  const roomById = (s, id) => allRooms(s).find((r) => r.id === id);
  const roomState = (s, id) => {
    if (!s.roomState[id]) {
      s.roomState[id] = { chat: [], muted: true, handRaised: false, speaking: false, moderators: [], removed: [], lastSentAt: 0 };
    }
    return s.roomState[id];
  };
  const hostName = (room) => room.hostName || profileById(room.hostId)?.profile?.name || "Demo host";
  const hostPhoto = (room) => profileById(room.hostId)?.profile?.photo || "assets/images/profiles/p1.webp";
  function participants(room, s) {
    const rs = roomState(s, room.id);
    const pool = profiles().filter((p) => p.id !== room.hostId && !rs.removed.includes(p.id) && !s.blocked.includes(p.id));
    const count = Math.min(pool.length, 4 + (room.online % 5));
    const people = pool.slice(0, count).map((p, i) => ({
      id: p.id, name: p.profile.name, photo: p.profile.photo, country: p.profile.country,
      role: i < 2 ? "speaker" : "listener",
    }));
    if (rs.speaking) people.unshift({ id: "you", name: `${myName()} (you)`, photo: "", country: "", role: "speaker" });
    return people;
  }

  /* ---------------- Shared demo wallet (premium.js) ---------------- */
  function getWallet() {
    let w = load(WALLET_KEY, null);
    if (!w || !Array.isArray(w.tx)) {
      // Mirror premium.js seed so either page can initialise the same wallet.
      w = { balance: 24.5, coins: 320, minWithdrawal: 10, lastDaily: "", claimed: {}, promoUsed: false, tx: [] };
      save(WALLET_KEY, w);
    }
    return w;
  }
  /* Add a wallet transaction once. `dedupeId` prevents duplicate rewards. */
  function walletTx({ dedupeId, type, label, amount = 0, coins = 0, method = "Party & Games (demo)" }) {
    const w = getWallet();
    if (dedupeId && w.tx.some((t) => t.id === dedupeId)) return { ok: false, duplicate: true, wallet: w };
    if (coins < 0 && (w.coins || 0) < -coins) return { ok: false, insufficient: true, wallet: w };
    w.tx.unshift({ id: dedupeId || uid("tx"), type, label, amount, coins, status: "completed", method, date: new Date().toISOString() });
    w.balance = Math.round(((w.balance || 0) + amount) * 100) / 100;
    w.coins = Math.max(0, (w.coins || 0) + coins);
    save(WALLET_KEY, w);
    return { ok: true, wallet: w };
  }
  function awardCoins(rewardId, coins, label) {
    const s = getState();
    if (s.claimedRewards[rewardId]) return false;
    const result = walletTx({ dedupeId: `reward-${rewardId}`, type: "earning", label, coins });
    if (result.ok || result.duplicate) {
      s.claimedRewards[rewardId] = new Date().toISOString();
      setState(s);
    }
    return result.ok;
  }
  function recordScore(gameId, score, detail = "") {
    const s = getState();
    if (!Array.isArray(s.scores[gameId])) s.scores[gameId] = [];
    s.scores[gameId].push({ name: myName(), score, detail, date: new Date().toISOString(), you: true });
    s.scores[gameId].sort((a, b) => b.score - a.score);
    s.scores[gameId] = s.scores[gameId].slice(0, 20);
    setState(s);
  }
  const DEMO_LEADERBOARD = [
    { name: "Amara (demo)", score: 420 }, { name: "David (demo)", score: 360 },
    { name: "Leila (demo)", score: 310 }, { name: "Theo (demo)", score: 240 },
  ];

  /* ---------------- View state ---------------- */
  const params = new URLSearchParams(location.search);
  const view = {
    tab: "explore", // explore | mine
    search: "", country: "All", category: "All",
    roomId: params.get("room") || "",
    gameId: params.get("game") || "",
    showCreate: false, showGuidelines: false, showLeaderboard: "",
  };
  let game = null; // active game session (in-memory)
  let triviaTimer = null;

  const demoNote = (text) => `<div class="party-demo-note" role="note">${ico("info", 18)}<span><b>Demo only</b> — ${esc(text)}</span></div>`;
  const onlineBadge = (room) => `<span class="party-online">${room.online} online (demo count)</span>`;
  const coinBalance = () => getWallet().coins || 0;

  function roomCard(room, s) {
    const joined = s.joined.includes(room.id) || room.mine;
    return `<article class="party-card">
      <div class="party-row between"><span class="party-tag accent">${esc(room.category)}</span>
      ${room.privacy === "private" ? '<span class="party-tag">Private</span>' : ""}${room.featured ? '<span class="party-tag">Featured</span>' : ""}${room.trending ? '<span class="party-tag">Trending</span>' : ""}</div>
      <h3>${esc(room.title)}</h3>
      <div class="party-row"><img class="party-avatar sm" src="${esc(hostPhoto(room))}" alt="">
        <span>Hosted by <b>${esc(hostName(room))}</b>${room.mine ? " (you)" : ""}<br><small class="party-muted">${esc(room.country)} · capacity ${room.capacity}</small></span></div>
      <p class="party-muted" style="margin:0">${esc(room.topic || "")}</p>
      <div class="party-row between">${onlineBadge(room)}
        <button class="party-btn primary sm" type="button" data-party="join-room" data-id="${esc(room.id)}">${joined ? "Open room" : "Join room"}</button></div>
    </article>`;
  }
  function gameCard(g) {
    return `<article class="party-card">
      <div class="party-row between"><span style="font-size:26px" aria-hidden="true">${g.glyph}</span><span class="party-tag">${esc(g.players)}</span></div>
      <h3>${esc(g.name)}</h3><p class="party-muted" style="margin:0">${esc(g.blurb)}</p>
      <div class="party-row">
        <button class="party-btn primary sm" type="button" data-party="play" data-id="${g.id}">Play</button>
        <button class="party-btn sm" type="button" data-party="invite-game" data-id="${g.id}">Invite a match</button>
        <button class="party-btn sm" type="button" data-party="leaderboard" data-id="${g.id}">Leaderboard</button>
      </div></article>`;
  }

  function exploreView(s) {
    const q = view.search.trim().toLowerCase();
    const matchesQuery = (room) => !q || [room.title, hostName(room), room.category, room.country, room.topic]
      .join(" ").toLowerCase().includes(q);
    const visible = allRooms(s).filter((room) =>
      matchesQuery(room)
      && (view.country === "All" || room.country === view.country)
      && (view.category === "All" || room.category === view.category)
      && !s.blocked.includes(room.hostId));
    const interestRooms = allRooms(s).filter((r) => s.interests.includes(r.category));
    const recommended = visible.filter((r) => s.interests.includes(r.category) || r.trending);
    const featured = visible.filter((r) => r.featured || r.trending);
    const gameHits = GAMES.filter((g) => !q || g.name.toLowerCase().includes(q));
    return `
    <div class="party-banner"><div><h2 style="margin:0 0 4px">New host? Start your own room</h2>
      <p class="party-muted" style="margin:0">Host a public or private demo party room and invite your matches.</p></div>
      <button class="party-btn primary" type="button" data-party="toggle-create">Create a room</button></div>
    ${view.showCreate ? createRoomForm() : ""}
    <div class="party-toolbar" role="search">
      <input class="party-input" id="party-search" type="search" placeholder="Search rooms, hosts or games…" value="${esc(view.search)}" aria-label="Search rooms, hosts or games">
      <select class="party-select" id="party-country" aria-label="Filter by country">
        ${["All", ...COUNTRIES].map((c) => `<option ${view.country === c ? "selected" : ""}>${c}</option>`).join("")}
      </select>
      <select class="party-select" id="party-category" aria-label="Filter by category">
        ${["All", ...CATEGORIES].map((c) => `<option ${view.category === c ? "selected" : ""}>${c}</option>`).join("")}
      </select>
    </div>
    <section class="party-section"><h2>My interests</h2>
      <p class="party-muted">Tap categories to personalise recommendations. Saved on this device.</p>
      <div class="party-scroll" aria-label="My interests">
        ${CATEGORIES.map((c) => `<button type="button" class="party-chip" style="flex:0 0 auto" data-party="interest" data-id="${esc(c)}" aria-pressed="${s.interests.includes(c)}">${esc(c)}</button>`).join("")}
      </div>
      ${interestRooms.length ? `<div class="party-scroll">${interestRooms.map((r) => roomCard(r, s)).join("")}</div>` : `<div class="party-empty">Pick an interest above to see matching rooms here.</div>`}
    </section>
    <section class="party-section"><h2>Recommended for you</h2>
      ${recommended.length ? `<div class="party-grid">${recommended.map((r) => roomCard(r, s)).join("")}</div>` : `<div class="party-empty">No rooms match your search and filters. Try clearing them.</div>`}
    </section>
    <section class="party-section"><h2>Featured &amp; trending</h2>
      ${featured.length ? `<div class="party-grid">${featured.map((r) => roomCard(r, s)).join("")}</div>` : `<div class="party-empty">Nothing featured matches those filters.</div>`}
    </section>
    <section class="party-section"><h2>All party rooms</h2>
      ${visible.length ? `<div class="party-grid">${visible.map((r) => roomCard(r, s)).join("")}</div>` : `<div class="party-empty">No rooms found.</div>`}
    </section>
    <section class="party-section"><h2>Multiplayer games</h2>
      <p class="party-muted">Playable now in this demo — against a demo opponent, pass-and-play, or challenge a match. Wins earn demo coins in your existing wallet.</p>
      ${gameHits.length ? `<div class="party-grid">${gameHits.map(gameCard).join("")}</div>` : `<div class="party-empty">No games match that search.</div>`}
    </section>`;
  }

  function createRoomForm() {
    return `<form class="party-card party-form" id="party-create-form" style="margin:14px 0">
      <h3>Create a party room (demo)</h3>
      <label>Room title<input class="party-input" name="title" required maxlength="80" placeholder="e.g. Friday introductions"></label>
      <label>Topic<input class="party-input" name="topic" maxlength="140" placeholder="What will people talk about?"></label>
      <div class="party-row">
        <label style="flex:1">Category<select class="party-select" name="category">${CATEGORIES.map((c) => `<option>${c}</option>`).join("")}</select></label>
        <label style="flex:1">Country<select class="party-select" name="country">${COUNTRIES.map((c) => `<option>${c}</option>`).join("")}</select></label>
        <label style="flex:1">Capacity<input class="party-input" name="capacity" type="number" min="4" max="200" value="30"></label>
        <label style="flex:1">Privacy<select class="party-select" name="privacy"><option value="public">Public</option><option value="private">Private (invite code)</option></select></label>
      </div>
      <p class="party-muted" style="margin:0">18+ only. You are the host and moderator of your room. In this demo the room lives only in your browser.</p>
      <div class="party-row"><button class="party-btn primary" type="submit">Create room</button>
      <button class="party-btn" type="button" data-party="toggle-create">Cancel</button></div>
    </form>`;
  }

  function mineView(s) {
    const mine = s.createdRooms;
    const joined = SEED_ROOMS.filter((r) => s.joined.includes(r.id));
    const giftRows = s.gifts.slice(0, 10);
    return `
    <div class="party-banner"><div><h2 style="margin:0 0 4px">Your party space</h2>
      <p class="party-muted" style="margin:0">Coins: <b class="party-score">${coinBalance()}</b> demo coins · <a href="wallet.html" style="color:var(--party-accent)">Open wallet</a></p></div>
      <button class="party-btn primary" type="button" data-party="toggle-create">Create a room</button></div>
    ${view.showCreate ? createRoomForm() : ""}
    <section class="party-section"><h2>Rooms you host</h2>
      ${mine.length ? `<div class="party-grid">${mine.map((r) => roomCard(r, s)).join("")}</div>` : `<div class="party-empty">You have not created a room yet.</div>`}</section>
    <section class="party-section"><h2>Rooms you joined</h2>
      ${joined.length ? `<div class="party-grid">${joined.map((r) => roomCard(r, s)).join("")}</div>` : `<div class="party-empty">Join a room from Explore and it will appear here.</div>`}</section>
    <section class="party-section"><h2>People</h2>
      <p class="party-muted">Following: ${s.following.length ? s.following.map((id) => esc(profileById(id)?.profile?.name || id)).join(", ") : "nobody yet"} ·
      Friends: ${s.friends.length ? s.friends.map((id) => esc(profileById(id)?.profile?.name || id)).join(", ") : "none yet"} ·
      Friend requests sent: ${s.friendRequests.length}</p></section>
    <section class="party-section"><h2>Invites</h2>
      ${s.invites.length ? `<div class="party-card">${s.invites.slice(0, 8).map((i) => `<div class="party-row between"><span>${esc(i.label)}</span><span class="party-tag">${esc(i.status)}</span></div>`).join("")}</div>` : `<div class="party-empty">No invites yet. Invite a match from a room or game.</div>`}</section>
    <section class="party-section"><h2>Gift &amp; host reward history</h2>
      ${giftRows.length ? `<div class="party-card">${giftRows.map((g) => `<div class="party-row between"><span>${esc(g.glyph)} ${esc(g.label)}</span><span class="party-muted">${g.coins} coins</span></div>`).join("")}</div>` : `<div class="party-empty">No gifts sent or received yet.</div>`}
      ${s.hostRewards.length ? `<p class="party-muted">Host rewards (demo): ${s.hostRewards.reduce((a, r) => a + r.coins, 0)} coins across ${s.hostRewards.length} gift(s).</p>` : ""}
    </section>
    <section class="party-section"><h2>Your game scores</h2>
      ${GAMES.map((g) => {
        const rows = (s.scores[g.id] || []).filter((r) => r.you);
        return `<div class="party-row between" style="padding:8px 0;border-bottom:1px solid var(--party-line)"><span>${g.glyph} ${esc(g.name)}</span><span class="party-muted">${rows.length ? `Best ${Math.max(...rows.map((r) => r.score))} · ${rows.length} game(s)` : "Not played yet"}</span>
        <button class="party-btn sm" type="button" data-party="leaderboard" data-id="${g.id}">Leaderboard</button></div>`;
      }).join("")}
    </section>`;
  }

  function personCard(person, room, s) {
    const isYou = person.id === "you";
    const isMod = roomState(s, room.id).moderators.includes(person.id);
    return `<article class="party-person">
      ${person.photo ? `<img class="party-avatar" src="${esc(person.photo)}" alt="">` : `<span class="party-avatar" style="display:grid;place-items:center;background:var(--party-surface2)">${ico("user", 26)}</span>`}
      <b>${esc(person.name)}</b>
      <span class="party-muted" style="font-size:13px">${esc(person.role)}${isMod ? " · moderator" : ""}${person.country ? ` · ${esc(person.country)}` : ""}</span>
      ${isYou ? "" : `<div class="actions">
        <a class="party-btn sm" href="profile.html?id=${esc(person.id)}">Profile</a>
        <a class="party-btn sm" href="messages.html?chat=${esc(person.id)}">Message</a>
        <button class="party-btn sm" type="button" data-party="friend" data-id="${esc(person.id)}">${s.friends.includes(person.id) ? "Friends" : s.friendRequests.includes(person.id) ? "Requested" : "Add friend"}</button>
        <button class="party-btn sm" type="button" data-party="follow" data-id="${esc(person.id)}">${s.following.includes(person.id) ? "Following" : "Follow"}</button>
        ${room.mine ? `<button class="party-btn sm" type="button" data-party="make-mod" data-id="${esc(person.id)}">${isMod ? "Remove mod" : "Make moderator"}</button>
        <button class="party-btn sm danger" type="button" data-party="remove-person" data-id="${esc(person.id)}">Remove</button>` : ""}
        <button class="party-btn sm danger" type="button" data-party="report-user" data-id="${esc(person.id)}">Report</button>
        <button class="party-btn sm danger" type="button" data-party="block-user" data-id="${esc(person.id)}">Block</button>
      </div>`}
    </article>`;
  }

  function roomView(room, s) {
    const rs = roomState(s, room.id);
    const people = participants(room, s);
    const speakers = people.filter((p) => p.role === "speaker");
    const listeners = people.filter((p) => p.role === "listener");
    const followingHost = room.hostId && s.following.includes(room.hostId);
    return `
    <div class="party-row between"><button class="party-btn sm" type="button" data-party="back">← All rooms</button>
      <span class="party-tag accent">${esc(room.category)}</span></div>
    <div class="party-head" style="margin-top:14px"><div>
      <span class="party-eyebrow">${room.privacy === "private" ? "Private" : "Public"} party room · ${esc(room.country)}</span>
      <h1>${esc(room.title)}</h1><p class="party-muted" style="margin:0">${esc(room.topic || "")}</p></div>
      <div style="text-align:right">${onlineBadge(room)}<br><span class="party-muted">Capacity ${room.capacity} · ${people.length + 1} here (demo)</span>
      ${room.privacy === "private" && room.code ? `<br><span class="party-tag">Invite code: ${esc(room.code)}</span>` : ""}</div>
    </div>
    ${demoNote("voice is simulated in this demo — no audio is sent or received, and the people shown are sample profiles. Real voice rooms need the realtime/voice services documented for production.")}
    <section class="party-section"><h2>Host</h2>
      <div class="party-people"><article class="party-person">
        <img class="party-avatar" src="${esc(hostPhoto(room))}" alt="">
        <b>${esc(hostName(room))}${room.mine ? " (you)" : ""}</b><span class="party-muted" style="font-size:13px">host · speaker</span>
        ${room.mine ? "" : `<div class="actions">
          <a class="party-btn sm" href="profile.html?id=${esc(room.hostId)}">Profile</a>
          <button class="party-btn sm" type="button" data-party="follow" data-id="${esc(room.hostId)}">${followingHost ? "Following host" : "Follow host"}</button>
          <a class="party-btn sm" href="messages.html?chat=${esc(room.hostId)}">Message</a>
        </div>`}
      </article></div></section>
    <section class="party-section"><h2>Speakers</h2>
      ${speakers.length ? `<div class="party-people">${speakers.map((p) => personCard(p, room, s)).join("")}</div>` : `<div class="party-empty">No speakers yet — raise your hand.</div>`}</section>
    <section class="party-section"><h2>Listeners</h2>
      ${listeners.length ? `<div class="party-people">${listeners.map((p) => personCard(p, room, s)).join("")}</div>` : `<div class="party-empty">No listeners yet.</div>`}</section>
    <section class="party-card" aria-label="Room controls">
      <h3>Your controls</h3>
      <div class="party-row">
        <button class="party-btn" type="button" data-party="mute" aria-pressed="${rs.muted}">${rs.muted ? "Unmute (demo)" : "Mute"}</button>
        <button class="party-btn" type="button" data-party="mic-test">Test microphone permission</button>
        <button class="party-btn" type="button" data-party="raise-hand" aria-pressed="${rs.handRaised}">${rs.speaking ? "Leave speakers" : rs.handRaised ? "Lower hand" : "Raise hand to speak"}</button>
        <button class="party-btn" type="button" data-party="invite-room">Invite a match</button>
        <button class="party-btn" type="button" data-party="play" data-id="trivia">Play trivia together</button>
        <button class="party-btn danger" type="button" data-party="report-room">Report room</button>
        <button class="party-btn danger" type="button" data-party="leave-room">Leave room</button>
      </div>
      <p class="party-muted" style="margin:0">${rs.muted ? "You are muted." : "You are unmuted in the demo — nothing is transmitted."}
      ${rs.handRaised && !rs.speaking ? "Your hand is raised; the demo host will invite you shortly." : ""}
      ${rs.speaking ? "You are on the speakers list." : ""}</p>
    </section>
    <section class="party-section"><h2>Send a gift ${room.mine ? "to your audience" : `to ${esc(hostName(room))}`}</h2>
      <p class="party-muted">Demo coins from your existing wallet — balance <b class="party-score">${coinBalance()}</b> coins. No real money.</p>
      <div class="party-gifts">${GIFTS.map((g) => `<button type="button" class="party-gift" data-party="gift" data-id="${g.id}">
        <span class="glyph" aria-hidden="true">${g.glyph}</span><span>${esc(g.name)}${g.vip ? " · VIP" : ""}</span><small class="party-muted">${g.coins} coins</small></button>`).join("")}
      ${room.mine ? `<button type="button" class="party-gift" data-party="audience-gift"><span class="glyph" aria-hidden="true">🎁</span><span>Simulate audience gift</span><small class="party-muted">host reward demo</small></button>` : ""}
      </div></section>
    <section class="party-section"><h2>Room chat</h2>
      <div class="party-chat">
        <div class="party-chat-log" id="party-chat-log" aria-live="polite">
          ${rs.chat.length ? rs.chat.map((m) => `<div class="party-msg"><b>${esc(m.name)}</b>${esc(m.text)}<time>${esc(m.time)}</time></div>`).join("") : `<p class="party-muted" style="margin:0">Say hello — be kind, never share personal details or send money.</p>`}
        </div>
        <form class="party-row" id="party-chat-form">
          <input class="party-input" name="message" maxlength="240" placeholder="Message the room (demo)…" aria-label="Message the room" autocomplete="off">
          <button class="party-btn primary" type="submit">Send</button>
        </form>
        <small class="party-muted">Anti-spam: one message every 2 seconds in this demo. Replies are simulated.</small>
      </div></section>`;
  }

  function guidelinesView() {
    return `<section class="party-card" style="margin:16px 0">
      <h2>Party room community guidelines</h2>
      <ul>
        <li><b>18+ only.</b> Rooms are for adults; report anyone you believe is underage.</li>
        <li>Be respectful. No harassment, hate speech, sexual pressure or explicit content.</li>
        <li>Never ask for or send money, gift cards, crypto or payment details. Demo coins have no cash value.</li>
        <li>Do not share phone numbers, addresses or external links with people you have just met.</li>
        <li>Hosts and moderators may mute, remove or block disruptive participants.</li>
        <li>Report users or rooms that break these rules; blocking hides them from your rooms.</li>
      </ul>
      <div class="party-row"><a class="party-btn" href="safety.html">Safety Centre</a>
      <a class="party-btn" href="security.html">Security Centre</a>
      <button class="party-btn" type="button" data-party="toggle-guidelines">Close</button></div>
    </section>`;
  }

  function leaderboardView(gameId, s) {
    const g = GAMES.find((x) => x.id === gameId);
    const rows = [...(s.scores[gameId] || []), ...DEMO_LEADERBOARD.map((r) => ({ ...r, demo: true }))]
      .sort((a, b) => b.score - a.score).slice(0, 10);
    return `<section class="party-card" style="margin:16px 0">
      <div class="party-row between"><h2 style="margin:0">${g ? `${g.glyph} ${esc(g.name)}` : ""} leaderboard</h2>
      <button class="party-btn sm" type="button" data-party="close-leaderboard">Close</button></div>
      <p class="party-muted">Your scores are saved on this device; sample scores are labelled demo.</p>
      <table class="party-table"><thead><tr><th>#</th><th>Player</th><th>Score</th><th></th></tr></thead>
      <tbody>${rows.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.name)}${r.you ? " (you)" : ""}</td><td class="party-score">${r.score}</td><td>${r.demo ? '<span class="party-tag">Demo</span>' : ""}</td></tr>`).join("")}</tbody></table>
    </section>`;
  }

  function inviteChoices() {
    const matchIds = (typeof demoMatches !== "undefined" ? demoMatches.map((m) => m.profileId) : []);
    const people = (matchIds.length ? matchIds : profiles().slice(0, 4).map((p) => p.id))
      .map(profileById).filter(Boolean);
    return people;
  }
  function openInvite(label, link) {
    const people = inviteChoices();
    closeModal();
    const wrap = document.createElement("div");
    wrap.className = "km-modal-backdrop"; wrap.dataset.partyModal = "1";
    wrap.innerHTML = `<div class="km-modal" role="dialog" aria-modal="true" aria-label="Invite a match">
      <h2>Invite a match (demo)</h2>
      <p class="muted">${esc(label)} Invites are simulated and saved on this device — no real person is contacted.</p>
      <div style="display:grid;gap:10px">${people.map((p) => `
        <div class="party-row between" style="color:inherit">
          <span class="party-row"><img class="party-avatar sm" src="${esc(p.profile.photo)}" alt=""><b>${esc(p.profile.name)}</b></span>
          <button class="party-btn primary sm" type="button" data-party="send-invite" data-id="${esc(p.id)}" data-label="${esc(label)}" data-link="${esc(link)}">Invite</button>
        </div>`).join("")}</div>
      <p class="muted" style="word-break:break-all">Share link: ${esc(link)}</p>
      <button class="btn btn-outline" type="button" data-party="close-modal">Close</button></div>`;
    wrap.addEventListener("click", (e) => { if (e.target === wrap) closeModal(); });
    document.body.appendChild(wrap);
    wrap.querySelector("button")?.focus();
  }
  function closeModal() { document.querySelector("[data-party-modal]")?.remove(); }

  /* ---------------- Games: shared shell ---------------- */
  function gameShell(title, body, extra = "") {
    return `<div class="party-row between"><button class="party-btn sm" type="button" data-party="back">← Party &amp; Games</button>
      <span class="party-tag">Demo game · coins: <b class="party-score">${coinBalance()}</b></span></div>
      <section class="party-section"><h2>${esc(title)}</h2>${extra}${body}</section>`;
  }
  function finishGame(gameId, score, won, label) {
    if (!game || game.finished) return;
    game.finished = true;
    recordScore(gameId, score, label);
    let rewardNote = "";
    if (won) {
      const awarded = awardCoins(`win-${game.sessionId}`, 20, `Game win reward — ${label} (demo)`);
      rewardNote = awarded ? " You earned 20 demo coins in your wallet." : "";
    }
    game.result = `${label} Score: ${score}.${rewardNote}`;
    say(game.result, won ? "success" : "info");
  }
  const resultBlock = (gameId) => game?.finished ? `<div class="party-banner"><div><b>${esc(game.result || "Game over.")}</b>
    <p class="party-muted" style="margin:0">Score saved to the leaderboard on this device.</p></div>
    <div class="party-row"><button class="party-btn primary" type="button" data-party="play" data-id="${gameId}">Play again</button>
    <button class="party-btn" type="button" data-party="leaderboard" data-id="${gameId}">Leaderboard</button></div></div>` : "";

  /* ---------------- Ludo (quick: 2 tokens each) ----------------
   * Track of 28 cells. Token state: -1 base, 0..27 on track (relative),
   * 28..31 home column, 32 finished. Absolute cell = (start + rel) % 28.
   * Six to leave base, capture on non-safe cells, extra turn on six /
   * capture / token home. First to bring both tokens home wins. */
  const LUDO_TRACK = 28, LUDO_SAFE = [0, 7, 14, 21], LUDO_START = [0, 14];
  function newLudo(mode) {
    return { id: "ludo", sessionId: uid("game"), mode, tokens: [[-1, -1], [-1, -1]],
      turn: 0, dice: 0, rolled: false, message: "Player 1 (rose): roll the dice. You need a six to leave base.", finished: false, result: "" };
  }
  const ludoAbs = (player, rel) => (LUDO_START[player] + rel) % LUDO_TRACK;
  function ludoMovable(g, player, dice) {
    return g.tokens[player].map((pos, i) => ({ i, pos }))
      .filter(({ pos }) => (pos === -1 ? dice === 6 : pos + dice <= 32))
      .map(({ i }) => i);
  }
  function ludoMove(g, player, tokenIndex) {
    const dice = g.dice;
    let pos = g.tokens[player][tokenIndex];
    pos = pos === -1 ? 0 : pos + dice;
    g.tokens[player][tokenIndex] = pos;
    let note = "", extra = dice === 6;
    if (pos < LUDO_TRACK) {
      const abs = ludoAbs(player, pos);
      const rival = 1 - player;
      if (!LUDO_SAFE.includes(abs)) {
        g.tokens[rival] = g.tokens[rival].map((rp) => {
          if (rp >= 0 && rp < LUDO_TRACK && ludoAbs(rival, rp) === abs) { note = " Capture! Rival token sent back to base."; extra = true; return -1; }
          return rp;
        });
      }
    }
    if (pos === 32) { note += " Token home!"; extra = true; }
    g.rolled = false;
    if (g.tokens[player].every((p) => p === 32)) {
      const youWon = g.mode === "ai" ? player === 0 : true;
      finishGame("ludo", player === 0 ? 300 : 120, youWon,
        g.mode === "ai" ? (player === 0 ? "You won Ludo!" : "Demo opponent won Ludo.") : `Player ${player + 1} won Ludo!`);
      return;
    }
    g.turn = extra ? player : 1 - player;
    g.message = `${playerName(g, player)} rolled ${dice}.${note} ${extra ? `${playerName(g, player)} rolls again.` : `${playerName(g, g.turn)} to roll.`}`;
  }
  const playerName = (g, p) => g.mode === "ai" ? (p === 0 ? "You" : "Demo opponent") : `Player ${p + 1}`;
  function ludoAiTurn() {
    if (!game || game.id !== "ludo" || game.finished || game.mode !== "ai" || game.turn !== 1) return;
    setTimeout(() => {
      if (!game || game.id !== "ludo" || game.finished) return;
      game.dice = 1 + Math.floor(Math.random() * 6);
      game.rolled = true;
      const movable = ludoMovable(game, 1, game.dice);
      if (!movable.length) {
        game.rolled = false; game.turn = 0;
        game.message = `Demo opponent rolled ${game.dice} — no move possible. Your turn.`;
      } else {
        // Prefer captures, then leaving base, then furthest token.
        const score = (i) => {
          const pos = game.tokens[1][i];
          const next = pos === -1 ? 0 : pos + game.dice;
          let s = next;
          if (pos === -1) s += 40;
          if (next < LUDO_TRACK && !LUDO_SAFE.includes(ludoAbs(1, next))
            && game.tokens[0].some((rp) => rp >= 0 && rp < LUDO_TRACK && ludoAbs(0, rp) === ludoAbs(1, next))) s += 100;
          return s;
        };
        ludoMove(game, 1, movable.sort((a, b) => score(b) - score(a))[0]);
      }
      render();
      if (game && !game.finished && game.turn === 1) ludoAiTurn();
    }, 650);
  }
  function ludoView() {
    const g = game;
    const humanTurn = !g.finished && (g.mode === "local" || g.turn === 0);
    const movable = humanTurn && g.rolled ? ludoMovable(g, g.turn, g.dice) : [];
    const cells = Array.from({ length: LUDO_TRACK }, (_, abs) => {
      const tokens = [];
      g.tokens.forEach((list, player) => list.forEach((pos, i) => {
        if (pos >= 0 && pos < LUDO_TRACK && ludoAbs(player, pos) === abs) tokens.push({ player, i });
      }));
      return `<div class="ludo-cell${LUDO_SAFE.includes(abs) ? " safe" : ""}" title="Cell ${abs + 1}${LUDO_SAFE.includes(abs) ? " (safe)" : ""}">
        ${tokens.map((t) => `<button type="button" class="ludo-token ${t.player === 0 ? "you" : "opp"}" data-party="ludo-token" data-id="${t.i}"
          ${movable.includes(t.i) && t.player === g.turn ? "" : "disabled"} aria-label="${playerName(g, t.player)} token ${t.i + 1}"></button>`).join("")}
      </div>`;
    }).join("");
    const baseTokens = (player) => g.tokens[player].map((pos, i) => pos === -1
      ? `<button type="button" class="ludo-token ${player === 0 ? "you" : "opp"}" data-party="ludo-token" data-id="${i}" ${movable.includes(i) && player === g.turn ? "" : "disabled"} aria-label="${playerName(g, player)} token ${i + 1} in base"></button>` : "").join("");
    const homeCount = (player) => g.tokens[player].filter((p) => p === 32).length;
    const columnCount = (player) => g.tokens[player].filter((p) => p >= 28 && p < 32).length;
    return gameShell("🎲 Ludo — quick game", `
      <div class="party-board-wrap">
        <div class="party-row">
          <span class="party-tag">${esc(playerName(g, 0))} (rose): base ${g.tokens[0].filter((p) => p === -1).length} · home column ${columnCount(0)} · finished ${homeCount(0)}/2</span>
          <span class="party-tag">${esc(playerName(g, 1))} (blue): base ${g.tokens[1].filter((p) => p === -1).length} · home column ${columnCount(1)} · finished ${homeCount(1)}/2</span>
        </div>
        <div class="party-row"><span>Base:</span>${baseTokens(0)}<span class="party-muted">|</span>${baseTokens(1)}</div>
        <div class="ludo-track" role="grid" aria-label="Ludo track">${cells}</div>
        <p aria-live="polite">${esc(g.message)}</p>
        ${g.finished ? resultBlock("ludo") : `<div class="party-row">
          <span class="party-dice" aria-hidden="true">${["", "⚀", "⚁", "⚂", "⚃", "⚄", "⚅"][g.dice] || "🎲"}</span>
          <button class="party-btn primary" type="button" data-party="ludo-roll" ${humanTurn && !g.rolled ? "" : "disabled"}>Roll dice</button>
          ${humanTurn && g.rolled ? `<span class="party-muted">Tap a highlighted ${esc(playerName(g, g.turn))} token to move it ${g.dice}.</span>` : ""}
        </div>`}
        <div class="party-row">
          <button class="party-btn sm" type="button" data-party="ludo-mode" data-id="ai">Vs demo opponent</button>
          <button class="party-btn sm" type="button" data-party="ludo-mode" data-id="local">Pass-and-play (2P)</button>
          <button class="party-btn sm" type="button" data-party="invite-game" data-id="ludo">Invite a match</button>
        </div>
      </div>`,
      `<p class="party-muted">Quick Ludo: two tokens each. Roll a six to leave base, capture rivals on non-safe cells, extra turn on a six, capture or token home. First to bring both tokens home wins 20 demo coins.</p>`);
  }

  /* ---------------- Chess ----------------
   * Legal-move engine: piece movement, captures, castling, en passant,
   * promotion (auto-queen), check / checkmate / stalemate detection.
   * Demo opponent: 1-ply material search. */
  const CHESS_GLYPH = { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" };
  const CHESS_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
  function newChess(mode) {
    const back = ["r", "n", "b", "q", "k", "b", "n", "r"];
    const board = Array.from({ length: 64 }, () => null);
    back.forEach((p, x) => {
      board[x] = { t: p, c: "b" }; board[8 + x] = { t: "p", c: "b" };
      board[48 + x] = { t: "p", c: "w" }; board[56 + x] = { t: p, c: "w" };
    });
    return { id: "chess", sessionId: uid("game"), mode, board, turn: "w", selected: -1,
      castling: { wK: true, wQ: true, bK: true, bQ: true }, enPassant: -1,
      message: "White to move. Tap a piece, then a highlighted square.", finished: false, result: "", moves: 0 };
  }
  const cx = (i) => i % 8, cy = (i) => Math.floor(i / 8);
  const inside = (x, y) => x >= 0 && x < 8 && y >= 0 && y < 8;
  function chessPseudo(g, i) {
    const piece = g.board[i]; if (!piece) return [];
    const x = cx(i), y = cy(i), moves = [];
    const push = (nx, ny, extra = {}) => {
      if (!inside(nx, ny)) return false;
      const target = g.board[ny * 8 + nx];
      if (target && target.c === piece.c) return false;
      moves.push({ from: i, to: ny * 8 + nx, capture: Boolean(target), ...extra });
      return !target;
    };
    if (piece.t === "p") {
      const dir = piece.c === "w" ? -1 : 1, startRow = piece.c === "w" ? 6 : 1;
      if (inside(x, y + dir) && !g.board[(y + dir) * 8 + x]) {
        push(x, y + dir);
        if (y === startRow && !g.board[(y + dir * 2) * 8 + x]) push(x, y + dir * 2, { double: true });
      }
      for (const dx of [-1, 1]) {
        const nx = x + dx, ny = y + dir;
        if (!inside(nx, ny)) continue;
        const target = g.board[ny * 8 + nx];
        if (target && target.c !== piece.c) push(nx, ny);
        else if (!target && ny * 8 + nx === g.enPassant) moves.push({ from: i, to: ny * 8 + nx, capture: true, enPassant: true });
      }
    } else if (piece.t === "n") {
      for (const [dx, dy] of [[1,2],[2,1],[-1,2],[-2,1],[1,-2],[2,-1],[-1,-2],[-2,-1]]) push(x + dx, y + dy);
    } else if (piece.t === "k") {
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if (dx || dy) push(x + dx, y + dy);
      const home = piece.c === "w" ? 60 : 4;
      const hasRights = g.castling && (g.castling[`${piece.c}K`] || g.castling[`${piece.c}Q`]);
      if (i === home && hasRights && !chessInCheck(g, piece.c)) {
        const rights = piece.c === "w" ? ["wK", "wQ"] : ["bK", "bQ"];
        const tryCastle = (right, emptySquares, kingTo, rookFrom) => {
          if (!g.castling[right]) return;
          if (emptySquares.some((sq) => g.board[sq])) return;
          const passed = [home, (home + kingTo) / 2, kingTo];
          if (passed.some((sq) => chessAttacked(g, sq, piece.c === "w" ? "b" : "w"))) return;
          moves.push({ from: i, to: kingTo, castle: rookFrom });
        };
        tryCastle(rights[0], [home + 1, home + 2], home + 2, home + 3);
        tryCastle(rights[1], [home - 1, home - 2, home - 3], home - 2, home - 4);
      }
    } else {
      const dirs = piece.t === "b" ? [[1,1],[1,-1],[-1,1],[-1,-1]]
        : piece.t === "r" ? [[1,0],[-1,0],[0,1],[0,-1]]
        : [[1,1],[1,-1],[-1,1],[-1,-1],[1,0],[-1,0],[0,1],[0,-1]];
      for (const [dx, dy] of dirs) {
        let nx = x + dx, ny = y + dy;
        while (push(nx, ny)) { nx += dx; ny += dy; }
      }
    }
    return moves;
  }
  function chessApply(g, move) {
    const next = { ...g, board: [...g.board], castling: { ...g.castling }, enPassant: -1 };
    const piece = next.board[move.from];
    next.board[move.from] = null;
    if (move.enPassant) next.board[move.to + (piece.c === "w" ? 8 : -8)] = null;
    next.board[move.to] = piece.t === "p" && (cy(move.to) === 0 || cy(move.to) === 7) ? { t: "q", c: piece.c } : piece;
    if (move.castle !== undefined) {
      const rookTo = move.to > move.from ? move.to - 1 : move.to + 1;
      next.board[rookTo] = next.board[move.castle];
      next.board[move.castle] = null;
    }
    if (move.double) next.enPassant = (move.from + move.to) / 2;
    if (piece.t === "k") { next.castling[`${piece.c}K`] = false; next.castling[`${piece.c}Q`] = false; }
    const rookHomes = { 63: "wK", 56: "wQ", 7: "bK", 0: "bQ" };
    if (rookHomes[move.from]) next.castling[rookHomes[move.from]] = false;
    if (rookHomes[move.to]) next.castling[rookHomes[move.to]] = false;
    next.turn = piece.c === "w" ? "b" : "w";
    return next;
  }
  function chessAttacked(g, square, byColour) {
    return g.board.some((piece, i) => piece && piece.c === byColour
      && chessPseudo({ ...g, castling: {} }, i).some((m) => m.to === square));
  }
  function chessInCheck(g, colour) {
    const king = g.board.findIndex((p) => p && p.t === "k" && p.c === colour);
    return king >= 0 && chessAttacked(g, king, colour === "w" ? "b" : "w");
  }
  function chessLegal(g, colour) {
    const moves = [];
    g.board.forEach((piece, i) => {
      if (!piece || piece.c !== colour) return;
      for (const move of chessPseudo(g, i)) {
        if (!chessInCheck(chessApply(g, move), colour)) moves.push(move);
      }
    });
    return moves;
  }
  function chessMove(move) {
    const g = game;
    const captured = g.board[move.to];
    const next = chessApply(g, move);
    Object.assign(g, next, { selected: -1, moves: g.moves + 1 });
    const legal = chessLegal(g, g.turn);
    const inCheck = chessInCheck(g, g.turn);
    const mover = move.from !== undefined && g.turn === "b" ? "White" : "Black";
    if (!legal.length) {
      if (inCheck) {
        const youWon = g.mode === "ai" ? g.turn === "b" : true;
        finishGame("chess", g.turn === "b" ? 400 : 150, youWon,
          `Checkmate — ${mover} wins${g.mode === "ai" ? (g.turn === "b" ? "! You beat the demo opponent." : ". Demo opponent wins.") : "!"}`);
      } else finishGame("chess", 200, false, "Stalemate — the game is a draw.");
      return;
    }
    g.message = `${captured ? `${mover} captured a ${captured.t}. ` : ""}${g.turn === "w" ? "White" : "Black"} to move${inCheck ? " — check!" : "."}`;
  }
  function chessAiTurn() {
    if (!game || game.id !== "chess" || game.finished || game.mode !== "ai" || game.turn !== "b") return;
    setTimeout(() => {
      if (!game || game.id !== "chess" || game.finished) return;
      const legal = chessLegal(game, "b");
      if (!legal.length) return;
      const evaluate = (g) => g.board.reduce((sum, p) => sum + (p ? (p.c === "b" ? 1 : -1) * CHESS_VALUE[p.t] : 0), 0);
      const scored = legal.map((move) => ({ move, score: evaluate(chessApply(game, move)) + Math.random() * 0.4 }))
        .sort((a, b) => b.score - a.score);
      chessMove(scored[0].move);
      render();
    }, 600);
  }
  function chessView() {
    const g = game;
    const humanTurn = !g.finished && (g.mode === "local" || g.turn === "w");
    const hints = humanTurn && g.selected >= 0
      ? chessLegal(g, g.turn).filter((m) => m.from === g.selected).map((m) => m.to) : [];
    const squares = g.board.map((piece, i) => {
      const light = (cx(i) + cy(i)) % 2 === 0;
      return `<button type="button" class="chess-sq ${light ? "light" : "dark"}${g.selected === i ? " sel" : ""}${hints.includes(i) ? " hint" : ""}"
        data-party="chess-square" data-id="${i}" aria-label="${"abcdefgh"[cx(i)]}${8 - cy(i)}${piece ? ` ${piece.c === "w" ? "white" : "black"} ${piece.t}` : ""}">
        ${piece ? `<span class="${piece.c}">${CHESS_GLYPH[piece.t]}</span>` : ""}</button>`;
    }).join("");
    return gameShell("♞ Chess", `
      <div class="party-board-wrap">
        <div class="chess-board" role="grid" aria-label="Chess board">${squares}</div>
        <p aria-live="polite">${esc(g.message)}</p>
        ${g.finished ? resultBlock("chess") : ""}
        <div class="party-row">
          <button class="party-btn sm" type="button" data-party="chess-mode" data-id="ai">Vs demo opponent</button>
          <button class="party-btn sm" type="button" data-party="chess-mode" data-id="local">Pass-and-play (2P)</button>
          <button class="party-btn sm" type="button" data-party="invite-game" data-id="chess">Invite a match</button>
          ${g.finished ? "" : `<button class="party-btn sm danger" type="button" data-party="chess-resign">Resign</button>`}
        </div>
      </div>`,
      `<p class="party-muted">Legal moves only, including castling, en passant and promotion (auto-queen). Check, checkmate and stalemate are detected. You play White against the demo opponent.</p>`);
  }

  /* ---------------- Trivia ---------------- */
  const TRIVIA_BANK = [
    { q: "Which is the largest country in Africa by area?", options: ["Algeria", "Sudan", "Libya", "DR Congo"], answer: 0 },
    { q: "What does HTTP stand for?", options: ["HyperText Transfer Protocol", "High Throughput Transfer Process", "HyperText Transmission Program", "Host Transfer Text Protocol"], answer: 0 },
    { q: "Which river flows through Cairo?", options: ["Euphrates", "Nile", "Jordan", "Tigris"], answer: 1 },
    { q: "In computing, what does CPU stand for?", options: ["Central Processing Unit", "Computer Personal Unit", "Central Program Utility", "Core Processing Utility"], answer: 0 },
    { q: "Which ocean borders Kenya's coast?", options: ["Atlantic", "Pacific", "Indian", "Arctic"], answer: 2 },
    { q: "How many sides does a hexagon have?", options: ["Five", "Six", "Seven", "Eight"], answer: 1 },
    { q: "Which language is most widely spoken in Brazil?", options: ["Spanish", "Portuguese", "French", "Italian"], answer: 1 },
    { q: "What is 15% of 200?", options: ["20", "25", "30", "35"], answer: 2 },
    { q: "Which instrument measures earthquakes?", options: ["Barometer", "Seismograph", "Thermometer", "Altimeter"], answer: 1 },
    { q: "Which year did humans first land on the Moon?", options: ["1965", "1969", "1972", "1975"], answer: 1 },
  ];
  function newTrivia() {
    const questions = shuffle(TRIVIA_BANK).slice(0, 5).map((item) => {
      const options = shuffle(item.options.map((text, i) => ({ text, correct: i === item.answer })));
      return { q: item.q, options };
    });
    return { id: "trivia", sessionId: uid("game"), questions, index: 0, score: 0,
      correct: 0, timeLeft: 15, answered: -1, finished: false, result: "" };
  }
  function triviaTick() {
    clearInterval(triviaTimer);
    triviaTimer = setInterval(() => {
      if (!game || game.id !== "trivia" || game.finished || game.answered >= 0) { clearInterval(triviaTimer); return; }
      game.timeLeft -= 1;
      if (game.timeLeft <= 0) { triviaAnswer(-1); return; }
      const el = document.getElementById("party-trivia-timer");
      if (el) el.textContent = `${game.timeLeft}s`;
    }, 1000);
  }
  function triviaAnswer(choice) {
    const g = game;
    if (!g || g.answered >= 0 || g.finished) return;
    g.answered = choice;
    const item = g.questions[g.index];
    if (choice >= 0 && item.options[choice].correct) {
      g.correct += 1;
      g.score += 50 + g.timeLeft * 5;
    }
    clearInterval(triviaTimer);
    render();
  }
  function triviaNext() {
    const g = game;
    g.index += 1; g.answered = -1; g.timeLeft = 15;
    if (g.index >= g.questions.length) {
      finishGame("trivia", g.score, g.correct >= 3, `Trivia finished — ${g.correct}/5 correct.`);
    }
    render();
    if (!g.finished) triviaTick();
  }
  function triviaView() {
    const g = game;
    if (g.finished) return gameShell("🧠 Trivia", resultBlock("trivia"));
    const item = g.questions[g.index];
    return gameShell("🧠 Trivia", `
      <div class="party-row between"><span class="party-tag">Question ${g.index + 1} of ${g.questions.length}</span>
      <span class="party-tag">Score <b class="party-score">${g.score}</b></span>
      <span class="party-tag">Time <b id="party-trivia-timer">${g.timeLeft}s</b></span></div>
      <h3>${esc(item.q)}</h3>
      <div class="party-options">${item.options.map((opt, i) => {
        const cls = g.answered >= 0 ? (opt.correct ? " correct" : i === g.answered ? " wrong" : "") : "";
        return `<button type="button" class="party-btn party-option${cls}" data-party="trivia-answer" data-id="${i}" ${g.answered >= 0 ? "disabled" : ""}>${esc(opt.text)}</button>`;
      }).join("")}</div>
      ${g.answered >= 0 ? `<p aria-live="polite">${g.answered === -1 ? "Time up!" : item.options[g.answered].correct ? "Correct!" : "Not quite."}
        <button class="party-btn primary sm" type="button" data-party="trivia-next">${g.index + 1 >= g.questions.length ? "See result" : "Next question"}</button></p>` : ""}`,
      `<p class="party-muted">Five questions, 15 seconds each. Correct answers score 50 plus a speed bonus. Three or more correct earns 20 demo coins.</p>`);
  }

  /* ---------------- Memory cards ---------------- */
  function newCards() {
    const faces = ["🌹", "☕", "🎵", "🌍", "📚", "✈️"];
    return { id: "cards", sessionId: uid("game"),
      deck: shuffle([...faces, ...faces].map((face, i) => ({ face, key: i, open: false, done: false }))),
      picked: [], moves: 0, pairs: 0, startedAt: Date.now(), finished: false, result: "" };
  }
  function cardsPick(index) {
    const g = game, card = g.deck[index];
    if (!g || g.finished || card.open || card.done || g.picked.length >= 2) return;
    card.open = true;
    g.picked.push(index);
    if (g.picked.length === 2) {
      g.moves += 1;
      const [a, b] = g.picked.map((i) => g.deck[i]);
      if (a.face === b.face) {
        a.done = b.done = true; g.pairs += 1; g.picked = [];
        if (g.pairs === 6) {
          const seconds = Math.round((Date.now() - g.startedAt) / 1000);
          finishGame("cards", Math.max(60, 600 - g.moves * 25 - seconds), true,
            `All pairs matched in ${g.moves} moves (${seconds}s).`);
        }
      } else {
        render();
        setTimeout(() => {
          if (!game || game.id !== "cards") return;
          a.open = b.open = false; game.picked = []; render();
        }, 750);
        return;
      }
    }
    render();
  }
  function cardsView() {
    const g = game;
    return gameShell("🃏 Memory Cards", `
      <div class="party-row"><span class="party-tag">Pairs ${g.pairs}/6</span><span class="party-tag">Moves ${g.moves}</span></div>
      <div class="memory-grid" style="margin-top:12px">${g.deck.map((card, i) => `
        <button type="button" class="memory-card${card.open || card.done ? " open" : ""}${card.done ? " done" : ""}"
          data-party="cards-pick" data-id="${i}" aria-label="${card.open || card.done ? `Card ${card.face}` : "Face-down card"}">${card.open || card.done ? card.face : "?"}</button>`).join("")}
      </div>
      ${g.finished ? resultBlock("cards") : `<p class="party-muted">Flip two cards at a time and match all six pairs.</p>`}`,
      `<p class="party-muted">Fewer moves and a faster time score more. Finishing earns 20 demo coins.</p>`);
  }

  /* ---------------- Word scramble ---------------- */
  const WORD_BANK = [
    { word: "kindness", hint: "The heart of KindMeet" }, { word: "journey", hint: "A long trip" },
    { word: "harmony", hint: "Pleasing agreement" }, { word: "sunshine", hint: "Bright daylight" },
    { word: "adventure", hint: "An exciting experience" }, { word: "friendship", hint: "A close bond" },
    { word: "laughter", hint: "The sound of joy" }, { word: "patience", hint: "Calm waiting" },
  ];
  function newWord() {
    const item = WORD_BANK[Math.floor(Math.random() * WORD_BANK.length)];
    let scrambled = shuffle(item.word.split("")).join("");
    if (scrambled === item.word) scrambled = scrambled.split("").reverse().join("");
    return { id: "word", sessionId: uid("game"), ...item, scrambled, attempts: 0,
      maxAttempts: 5, hintsUsed: 0, message: "", finished: false, result: "" };
  }
  function wordGuess(raw) {
    const g = game;
    const guess = String(raw || "").trim().toLowerCase();
    if (!guess || g.finished) return;
    g.attempts += 1;
    if (guess === g.word) {
      finishGame("word", Math.max(50, 300 - (g.attempts - 1) * 40 - g.hintsUsed * 30), true,
        `Correct — “${g.word}” in ${g.attempts} attempt(s).`);
    } else if (g.attempts >= g.maxAttempts) {
      finishGame("word", 20, false, `Out of attempts. The word was “${g.word}”.`);
    } else {
      g.message = `Not “${guess}”. ${g.maxAttempts - g.attempts} attempt(s) left.`;
    }
    render();
  }
  function wordView() {
    const g = game;
    return gameShell("🔤 Word Scramble", `
      <p style="font-size:2rem;letter-spacing:.35em;font-weight:700;margin:10px 0" aria-label="Scrambled letters">${esc(g.scrambled.toUpperCase())}</p>
      <p class="party-muted">Hint: ${esc(g.hint)} · Attempts ${g.attempts}/${g.maxAttempts}</p>
      ${g.finished ? resultBlock("word") : `
      <form class="party-row" id="party-word-form">
        <input class="party-input" name="guess" placeholder="Type the word…" aria-label="Your guess" autocomplete="off" maxlength="24">
        <button class="party-btn primary" type="submit">Guess</button>
        <button class="party-btn" type="button" data-party="word-hint">Reveal a letter (−30)</button>
      </form>
      ${g.message ? `<p aria-live="polite">${esc(g.message)}</p>` : ""}
      ${g.hintsUsed ? `<p class="party-muted">Starts with: <b>${esc(g.word.slice(0, g.hintsUsed).toUpperCase())}</b></p>` : ""}`}`,
      `<p class="party-muted">Unscramble the word in five attempts. Hints cost points; solving earns 20 demo coins.</p>`);
  }

  /* ---------------- Number challenge ---------------- */
  function newNumber() {
    return { id: "number", sessionId: uid("game"), target: 1 + Math.floor(Math.random() * 100),
      attempts: 0, maxAttempts: 7, history: [], message: "I am thinking of a number between 1 and 100.", finished: false, result: "" };
  }
  function numberGuess(raw) {
    const g = game;
    const guess = Number(raw);
    if (!Number.isInteger(guess) || guess < 1 || guess > 100 || g.finished) {
      if (g) g.message = "Enter a whole number between 1 and 100.";
      render(); return;
    }
    g.attempts += 1;
    if (guess === g.target) {
      g.history.push(`${guess} — correct!`);
      finishGame("number", Math.max(60, 350 - (g.attempts - 1) * 40), true,
        `Correct — ${g.target} in ${g.attempts} guess(es).`);
    } else {
      const direction = guess < g.target ? "higher" : "lower";
      g.history.push(`${guess} — go ${direction}`);
      if (g.attempts >= g.maxAttempts) finishGame("number", 20, false, `Out of guesses. The number was ${g.target}.`);
      else g.message = `Go ${direction}. ${g.maxAttempts - g.attempts} guess(es) left.`;
    }
    render();
  }
  function numberView() {
    const g = game;
    return gameShell("🔢 Number Challenge", `
      <p aria-live="polite">${esc(g.message)}</p>
      ${g.history.length ? `<div class="party-card" style="max-width:420px">${g.history.map((h) => `<div>${esc(h)}</div>`).join("")}</div>` : ""}
      ${g.finished ? resultBlock("number") : `
      <form class="party-row" id="party-number-form" style="margin-top:14px">
        <input class="party-input" name="guess" type="number" min="1" max="100" placeholder="1–100" aria-label="Your guess" style="flex:0 1 160px">
        <button class="party-btn primary" type="submit">Guess</button>
      </form>`}`,
      `<p class="party-muted">Seven guesses, higher/lower hints. Fewer guesses score more; winning earns 20 demo coins.</p>`);
  }

  const GAME_VIEWS = { ludo: ludoView, chess: chessView, trivia: triviaView, cards: cardsView, word: wordView, number: numberView };
  function startGame(gameId, mode = "ai") {
    clearInterval(triviaTimer);
    view.gameId = gameId; view.roomId = "";
    game = gameId === "ludo" ? newLudo(mode)
      : gameId === "chess" ? newChess(mode)
      : gameId === "trivia" ? newTrivia()
      : gameId === "cards" ? newCards()
      : gameId === "word" ? newWord()
      : newNumber();
    render();
    if (gameId === "trivia") triviaTick();
    document.querySelector(".party-wrap")?.scrollIntoView({ block: "start" });
  }

  /* ---------------- Page render ---------------- */
  function pageView() {
    const s = getState();
    let body;
    if (view.gameId && GAME_VIEWS[view.gameId]) {
      if (!game || game.id !== view.gameId) {
        // Deep link / invite link: start the requested game.
        game = view.gameId === "ludo" ? newLudo("ai") : view.gameId === "chess" ? newChess("ai")
          : view.gameId === "trivia" ? newTrivia() : view.gameId === "cards" ? newCards()
          : view.gameId === "word" ? newWord() : newNumber();
        if (view.gameId === "trivia") setTimeout(triviaTick, 0);
      }
      body = GAME_VIEWS[view.gameId]();
    } else if (view.roomId && roomById(s, view.roomId)) {
      body = roomView(roomById(s, view.roomId), s);
    } else {
      view.roomId = ""; view.gameId = "";
      body = `
      <div class="party-head"><div>
        <span class="party-eyebrow">KindMeet Party &amp; Games</span>
        <h1>Meet, talk and play</h1>
        <p class="party-muted" style="margin:0">Join a party room, meet people with shared interests, and play together.</p></div>
        <div style="text-align:right"><span class="party-tag">🪙 <b class="party-score">${coinBalance()}</b> demo coins</span><br>
        <a href="wallet.html" style="color:var(--party-accent);font-size:14px">Wallet</a> ·
        <button type="button" class="party-btn sm" data-party="toggle-guidelines" style="margin-top:6px">Community guidelines</button></div>
      </div>
      ${demoNote("party rooms, voice controls, participants, gifts and rewards are simulated on this device. No real audio, people or money are involved. 18+ only.")}
      <div class="party-tabs" role="tablist" aria-label="Party sections">
        <button type="button" class="party-tab" role="tab" data-party="tab" data-id="explore" aria-selected="${view.tab === "explore"}">Explore</button>
        <button type="button" class="party-tab" role="tab" data-party="tab" data-id="mine" aria-selected="${view.tab === "mine"}">Mine</button>
      </div>
      ${view.showGuidelines ? guidelinesView() : ""}
      ${view.showLeaderboard ? leaderboardView(view.showLeaderboard, s) : ""}
      ${view.tab === "mine" ? mineView(s) : exploreView(s)}`;
    }
    if ((view.roomId || view.gameId) && view.showLeaderboard) body += leaderboardView(view.showLeaderboard, s);
    if ((view.roomId || view.gameId) && view.showGuidelines) body += guidelinesView();
    return `<section class="party-wrap" aria-label="KindMeet Party Rooms and Games">${body}</section>`;
  }
  function render() {
    const main = document.querySelector("#app .shell > main#main, #app main#main");
    if (!main) return;
    main.innerHTML = pageView();
    main.dataset.partyPage = "games";
    const search = document.getElementById("party-search");
    if (search && document.activeElement?.id === "party-search") { /* keep focus via input handler */ }
    const log = document.getElementById("party-chat-log");
    if (log) log.scrollTop = log.scrollHeight;
  }

  /* ---------------- Actions ---------------- */
  function blockUser(id, s) {
    if (!s.blocked.includes(id)) s.blocked.push(id);
    const sec = load(SECURITY_KEY, null);
    if (sec && Array.isArray(sec.blocked)) {
      const name = profileById(id)?.profile?.name || id;
      if (!sec.blocked.some((b) => b.name === name)) {
        sec.blocked.unshift({ id: uid("blocked"), name, reason: "Blocked from Party & Games (demo)", date: new Date().toISOString() });
        save(SECURITY_KEY, sec);
      }
    }
  }
  const SIMULATED_REPLIES = [
    "Welcome in! Where is everyone joining from?",
    "That is a great topic for tonight.",
    "Anyone up for a trivia round after this?",
    "Kind vibes only in here, love it.",
    "I joined through Discover — nice to meet you all.",
  ];

  document.addEventListener("click", (event) => {
    const el = event.target.closest("[data-party]");
    if (!el) return;
    const action = el.dataset.party, id = el.dataset.id;
    const s = getState();
    const room = view.roomId ? roomById(s, view.roomId) : null;

    switch (action) {
      case "tab": view.tab = id; render(); break;
      case "toggle-create": view.showCreate = !view.showCreate; render(); break;
      case "toggle-guidelines": view.showGuidelines = !view.showGuidelines; render(); break;
      case "interest":
        s.interests = s.interests.includes(id) ? s.interests.filter((c) => c !== id) : [...s.interests, id];
        setState(s); render(); break;
      case "back":
        view.roomId = ""; view.gameId = ""; game = null; clearInterval(triviaTimer);
        history.replaceState(null, "", "games.html"); render(); break;
      case "join-room": {
        const target = roomById(s, id);
        if (!target) break;
        if (target.privacy === "private" && !target.mine && !s.joined.includes(id)) {
          const code = window.prompt("This is a private demo room. Enter the invite code:");
          if (code !== target.code) { say("That invite code does not match.", "error"); break; }
        }
        if (!s.joined.includes(id)) s.joined.push(id);
        setState(s);
        view.roomId = id; view.gameId = "";
        history.replaceState(null, "", `games.html?room=${encodeURIComponent(id)}`);
        render();
        document.querySelector(".party-wrap")?.scrollIntoView({ block: "start" });
        break;
      }
      case "leave-room":
        s.joined = s.joined.filter((r) => r !== view.roomId);
        setState(s); view.roomId = ""; history.replaceState(null, "", "games.html");
        say("You left the demo room.", "info"); render(); break;
      case "mute": {
        const rs = roomState(s, room.id); rs.muted = !rs.muted; setState(s); render(); break;
      }
      case "mic-test": {
        if (!navigator.mediaDevices?.getUserMedia) { say("Microphone access is not available in this browser. Demo voice stays simulated.", "info"); break; }
        say("Requesting microphone permission for a local test — no audio is transmitted or recorded.", "info");
        navigator.mediaDevices.getUserMedia({ audio: true })
          .then((stream) => { stream.getTracks().forEach((t) => t.stop()); say("Microphone permission works. Test ended; nothing was transmitted."); })
          .catch(() => say("Microphone permission was not granted. You can still use the demo room muted.", "error"));
        break;
      }
      case "raise-hand": {
        const rs = roomState(s, room.id);
        if (rs.speaking) { rs.speaking = false; rs.handRaised = false; rs.muted = true; setState(s); render(); break; }
        rs.handRaised = !rs.handRaised; setState(s); render();
        if (rs.handRaised) setTimeout(() => {
          const s2 = getState(); const rs2 = roomState(s2, room.id);
          if (rs2.handRaised && view.roomId === room.id) {
            rs2.speaking = true; rs2.handRaised = false; setState(s2);
            say("The demo host invited you to speak. Unmute when ready — voice is simulated.");
            render();
          }
        }, 1600);
        break;
      }
      case "follow":
        s.following = s.following.includes(id) ? s.following.filter((x) => x !== id) : [...s.following, id];
        setState(s); say(s.following.includes(id) ? "Following (demo, saved on this device)." : "Unfollowed.", "info"); render(); break;
      case "friend":
        if (s.friends.includes(id)) { say("You are already demo friends.", "info"); break; }
        if (!s.friendRequests.includes(id)) s.friendRequests.push(id);
        setState(s);
        say("Friend request sent (demo). Simulated acceptance in a moment…", "info");
        render();
        setTimeout(() => {
          const s2 = getState();
          if (!s2.friends.includes(id)) { s2.friends.push(id); setState(s2); }
          say("Friend request accepted (demo simulation).");
          if (view.roomId) render();
        }, 1800);
        break;
      case "make-mod": {
        const rs = roomState(s, room.id);
        rs.moderators = rs.moderators.includes(id) ? rs.moderators.filter((x) => x !== id) : [...rs.moderators, id];
        setState(s); say(rs.moderators.includes(id) ? "Moderator assigned (demo)." : "Moderator removed.", "info"); render(); break;
      }
      case "remove-person": {
        const rs = roomState(s, room.id);
        if (!rs.removed.includes(id)) rs.removed.push(id);
        setState(s); say("Participant removed from your demo room.", "info"); render(); break;
      }
      case "block-user":
        blockUser(id, s); setState(s);
        say("User blocked. They will no longer appear in your party rooms (demo).", "info"); render(); break;
      case "report-user":
        s.reports.push({ id: uid("report"), kind: "user", target: id, room: view.roomId, date: new Date().toISOString() });
        setState(s); say("Report recorded in this demo. In production this goes to human moderation.", "info"); break;
      case "report-room":
        s.reports.push({ id: uid("report"), kind: "room", target: view.roomId, date: new Date().toISOString() });
        setState(s); say("Room reported in this demo. In production this goes to human moderation.", "info"); break;
      case "gift": {
        const gift = GIFTS.find((g) => g.id === id);
        if (!gift || !room) break;
        const result = walletTx({ type: "gift", label: `Gift sent — ${gift.name} to ${hostName(room)} (demo)`, coins: -gift.coins });
        if (!result.ok) { say("Not enough demo coins. Earn more from games, daily rewards or the wallet.", "error"); break; }
        s.gifts.unshift({ id: uid("gift"), glyph: gift.glyph, label: `${gift.name} sent to ${hostName(room)}`, coins: gift.coins, date: new Date().toISOString() });
        if (!room.mine) s.hostRewards.push({ id: uid("host"), room: room.id, host: hostName(room), coins: Math.floor(gift.coins * 0.7), date: new Date().toISOString(), simulated: true });
        setState(s);
        say(`${gift.glyph} ${gift.name} sent to ${hostName(room)} (demo). ${gift.vip ? "VIP badge shown in this room." : ""}`);
        render(); break;
      }
      case "audience-gift": {
        const rewardId = uid("audience");
        const awarded = awardCoins(rewardId, 35, "Host gift reward from demo audience (simulated)");
        const s2 = getState();
        s2.gifts.unshift({ id: uid("gift"), glyph: "🎁", label: "Audience gift received in your room", coins: 35, date: new Date().toISOString() });
        s2.hostRewards.push({ id: uid("host"), room: room.id, host: myName(), coins: 35, date: new Date().toISOString(), simulated: true });
        setState(s2);
        say(awarded ? "A demo audience member sent you a gift — 35 coins added to your wallet." : "Gift received (demo).");
        render(); break;
      }
      case "invite-room":
        openInvite(`Join me in “${room.title}” on KindMeet Party (demo).`,
          `${location.href.replace(/[^/]*(\?.*)?$/, "")}games.html?room=${encodeURIComponent(room.id)}`);
        break;
      case "invite-game": {
        const g = GAMES.find((x) => x.id === id);
        openInvite(`Play ${g?.name || "a game"} with me on KindMeet (demo).`,
          `${location.href.replace(/[^/]*(\?.*)?$/, "")}games.html?game=${encodeURIComponent(id)}`);
        break;
      }
      case "send-invite": {
        const person = profileById(id);
        s.invites.unshift({ id: uid("invite"), label: `${el.dataset.label} → ${person?.profile?.name || id}`, status: "sent (demo)", date: new Date().toISOString() });
        setState(s); closeModal();
        say(`Invite sent to ${person?.profile?.name || "your match"} (demo simulation).`);
        break;
      }
      case "close-modal": closeModal(); break;
      case "leaderboard": view.showLeaderboard = id; render();
        document.querySelector(".party-wrap")?.scrollIntoView({ block: "start" }); break;
      case "close-leaderboard": view.showLeaderboard = ""; render(); break;
      case "play": startGame(id); break;
      /* Ludo */
      case "ludo-mode": startGame("ludo", id); break;
      case "ludo-roll": {
        if (!game || game.rolled || game.finished) break;
        game.dice = 1 + Math.floor(Math.random() * 6);
        game.rolled = true;
        const movable = ludoMovable(game, game.turn, game.dice);
        if (!movable.length) {
          game.message = `${playerName(game, game.turn)} rolled ${game.dice} — no move possible.`;
          game.rolled = false; game.turn = 1 - game.turn;
          render();
          if (game.mode === "ai" && game.turn === 1) ludoAiTurn();
        } else {
          game.message = `${playerName(game, game.turn)} rolled ${game.dice}. Choose a token.`;
          render();
        }
        break;
      }
      case "ludo-token": {
        if (!game || !game.rolled) break;
        ludoMove(game, game.turn, Number(id));
        render();
        if (game && !game.finished) ludoAiTurn();
        break;
      }
      /* Chess */
      case "chess-mode": startGame("chess", id); break;
      case "chess-resign":
        if (game && !game.finished) {
          finishGame("chess", 50, false, game.mode === "ai" ? "You resigned. Demo opponent wins." : `${game.turn === "w" ? "White" : "Black"} resigned.`);
          render();
        }
        break;
      case "chess-square": {
        if (!game || game.finished) break;
        if (game.mode === "ai" && game.turn !== "w") break;
        const square = Number(id);
        const legal = chessLegal(game, game.turn);
        if (game.selected >= 0) {
          const move = legal.find((m) => m.from === game.selected && m.to === square);
          if (move) { chessMove(move); render(); chessAiTurn(); break; }
        }
        const piece = game.board[square];
        game.selected = piece && piece.c === game.turn ? square : -1;
        render(); break;
      }
      /* Other games */
      case "trivia-answer": triviaAnswer(Number(id)); break;
      case "trivia-next": triviaNext(); break;
      case "cards-pick": cardsPick(Number(id)); break;
      case "word-hint":
        if (game && !game.finished && game.hintsUsed < game.word.length) { game.hintsUsed += 1; render(); }
        break;
      default: break;
    }
  });

  document.addEventListener("submit", (event) => {
    const form = event.target;
    if (form.id === "party-create-form") {
      event.preventDefault();
      const data = new FormData(form);
      const s = getState();
      const privacy = String(data.get("privacy") || "public");
      const room = {
        id: uid("room"), title: String(data.get("title") || "My party room").trim(),
        topic: String(data.get("topic") || "").trim(), category: String(data.get("category")),
        country: String(data.get("country")), capacity: Math.min(200, Math.max(4, Number(data.get("capacity")) || 30)),
        privacy, online: 1, featured: false, trending: false, mine: true, hostName: myName(),
        code: privacy === "private" ? Math.random().toString(36).slice(2, 8).toUpperCase() : "",
      };
      s.createdRooms.unshift(room);
      if (!s.joined.includes(room.id)) s.joined.push(room.id);
      setState(s);
      view.showCreate = false; view.roomId = room.id;
      history.replaceState(null, "", `games.html?room=${encodeURIComponent(room.id)}`);
      say(privacy === "private" ? `Private demo room created. Invite code: ${room.code}` : "Demo room created — you are the host.");
      render();
    }
    if (form.id === "party-chat-form") {
      event.preventDefault();
      const input = form.elements.message;
      const text = input.value.trim();
      if (!text || !view.roomId) return;
      const s = getState();
      const rs = roomState(s, view.roomId);
      const now = Date.now();
      if (now - (rs.lastSentAt || 0) < 2000) { say("Slow down — anti-spam allows one message every 2 seconds.", "error"); return; }
      if (/(https?:\/\/|www\.)/i.test(text)) { say("Links are not allowed in party chat for safety.", "error"); return; }
      rs.lastSentAt = now;
      rs.chat.push({ name: `${myName()} (you): `, text, time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) });
      setState(s); render();
      setTimeout(() => {
        const s2 = getState(); const rs2 = roomState(s2, view.roomId);
        const people = participants(roomById(s2, view.roomId), s2).filter((p) => p.id !== "you");
        const who = people[Math.floor(Math.random() * people.length)];
        if (who) {
          rs2.chat.push({ name: `${who.name} (demo): `, text: SIMULATED_REPLIES[Math.floor(Math.random() * SIMULATED_REPLIES.length)],
            time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) });
          setState(s2);
          if (view.roomId) render();
        }
      }, 1400);
    }
    if (form.id === "party-word-form") { event.preventDefault(); wordGuess(form.elements.guess.value); }
    if (form.id === "party-number-form") { event.preventDefault(); numberGuess(form.elements.guess.value); }
  });

  document.addEventListener("input", (event) => {
    if (event.target.id === "party-search") {
      view.search = event.target.value;
      const pos = event.target.selectionStart;
      render();
      const search = document.getElementById("party-search");
      if (search) { search.focus(); search.setSelectionRange(pos, pos); }
    }
  });
  document.addEventListener("change", (event) => {
    if (event.target.id === "party-country") { view.country = event.target.value; render(); }
    if (event.target.id === "party-category") { view.category = event.target.value; render(); }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeModal();
  });

  /* ---------------- Boot (same pattern as premium.js) ---------------- */
  function enhance() {
    const main = document.querySelector("#app .shell > main#main, #app main#main");
    if (main && main.dataset.partyPage !== "games") render();
  }
  const appRoot = document.getElementById("app");
  if (appRoot) new MutationObserver(() => requestAnimationFrame(enhance)).observe(appRoot, { childList: true, subtree: true });
  enhance();
  let ticks = 0;
  const timer = setInterval(() => { ticks += 1; enhance(); if (ticks > 20) clearInterval(timer); }, 250);
})();
