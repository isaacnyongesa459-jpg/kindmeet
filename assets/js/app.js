(() => {
  'use strict';

  const STORAGE_KEY = 'kindmeet_preview_state_v1';
  const defaultPreview = { account: null, swipes: {}, blocked: [], reports: [], incoming: ['sample-maya'], matches: [], messages: {}, preferences: { minAge: 18, maxAge: 99, countries: [] }, plan: null, joined: [] };
  const loadPreview = () => { try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'); } catch { return {}; } };
  const preview = Object.assign({}, defaultPreview, loadPreview());
  preview.preferences = Object.assign({}, defaultPreview.preferences, preview.preferences || {});
  const state = { user: preview.account || null, theme: localStorage.getItem('kindmeet_theme') === 'dark' ? 'dark' : 'light' };
  const savePreview = () => { preview.account = state.user; localStorage.setItem(STORAGE_KEY, JSON.stringify(preview)); };
  const samples = [
    { id: 'sample-maya', profile: { displayName: 'Maya (sample)', age: 29, city: 'Nairobi', country: 'Kenya', intention: 'Looking for thoughtful conversation', bio: 'I love weekend walks, independent bookstores, and trying a new recipe with friends.', interests: ['Books', 'Nature', 'Cooking'] } },
    { id: 'sample-eli', profile: { displayName: 'Eli (sample)', age: 34, city: 'Accra', country: 'Ghana', intention: 'Open to a meaningful connection', bio: 'A fictional profile for exploring KindMeet Preview. Enjoys live music and long café chats.', interests: ['Music', 'Coffee', 'Art'] } },
    { id: 'sample-amina', profile: { displayName: 'Amina (sample)', age: 27, city: 'Kigali', country: 'Rwanda', intention: 'Meeting kind, curious people', bio: 'Entirely synthetic sample profile. Favorite topics: gardens, travel stories, and good food.', interests: ['Gardening', 'Travel', 'Food'] } },
    { id: 'sample-noah', profile: { displayName: 'Noah (sample)', age: 38, city: 'Kampala', country: 'Uganda', intention: 'Here for genuine connection', bio: 'A made-up character in this local Preview. Likes cycling, films, and learning languages.', interests: ['Cycling', 'Film', 'Languages'] } },
  ];
  const page = document.body.dataset.page || 'home';
  const $ = (selector, root = document) => root.querySelector(selector);
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const profileName = (person) => person?.profile?.displayName || 'KindMeet member';
  const sampleById = (id) => samples.find((person) => person.id === id);
  const previewMatches = () => preview.matches.map(sampleById).filter(Boolean);
  const convoId = (id) => `preview-${id}`;
  const go = (url) => { location.href = url; };

  function layout(content, active = '') {
    const guest = ['home', 'login', 'register'].includes(page) && !state.user;
    const links = [['Discover', 'discover.html', 'discover'], ['Likes', 'likes.html', 'likes'], ['Matches', 'matches.html', 'matches'], ['Messages', 'messages.html', 'messages']];
    return `<div class="shell"><aside class="preview-banner" role="status"><strong>Preview</strong> · Sample profiles and actions are simulated locally. No real accounts, messages, payments or uploads.</aside><a class="skip-link" href="#main-content">Skip to content</a><header class="topbar"><a class="brand" href="index.html" aria-label="KindMeet home">kind<span>meet</span><i class="brand-mark" aria-hidden="true">✦</i></a><nav class="nav" aria-label="Main navigation">${links.map(([label, href, key]) => `<a class="${active === key ? 'active' : ''}" ${active === key ? 'aria-current="page"' : ''} href="${href}">${label}</a>`).join('')}</nav><div class="top-actions"><button class="theme-toggle" type="button" data-action="theme" aria-label="Switch to ${state.theme === 'dark' ? 'light' : 'dark'} mode" title="Toggle color theme">${state.theme === 'dark' ? '☼' : '◐'}</button>${state.user ? `<a class="btn btn-soft profile-shortcut" href="profile.html">My profile</a><button class="btn btn-outline logout-button" type="button" data-action="logout">Sign out</button>` : `<a class="btn btn-outline" href="login.html">Sign in</a>${!guest ? '<a class="btn btn-primary" href="register.html">Join KindMeet</a>' : ''}`}</div></header>${state.user ? `<nav class="mobile-nav" aria-label="Mobile navigation">${links.map(([label, href, key]) => `<a class="${active === key ? 'active' : ''}" href="${href}"><span aria-hidden="true">${{ discover: '⌕', likes: '♡', matches: '✦', messages: '◌' }[key]}</span>${label}</a>`).join('')}</nav>` : ''}${content}<footer class="footer"><a class="brand footer-brand" href="index.html">kind<span>meet</span></a><span>Meet with intention. Be kind, stay safe.</span><nav aria-label="Footer"><a href="safety.html">Safety</a><a href="privacy.html">Privacy</a><a href="settings.html">Settings</a></nav></footer></div>`;
  }
  const shellPage = (body, active = '') => layout(`<main id="main-content" class="page">${body}</main>`, active);
  const empty = (title, text, action = '') => `<section class="empty-state card panel"><span class="empty-icon" aria-hidden="true">✦</span><h2>${esc(title)}</h2><p>${esc(text)}</p>${action}</section>`;
  function toast(text, kind = '') { const node = document.createElement('div'); node.className = `toast ${kind}`; node.setAttribute('role', 'status'); node.textContent = text; document.body.appendChild(node); window.setTimeout(() => node.remove(), 3600); }
  function authRequired(title, copy) { return shellPage(`<header class="section-heading"><span class="eyebrow">${esc(title)}</span><h1>Your account, your connections.</h1></header>${empty('Sign in to continue', copy, '<a class="btn btn-primary" href="login.html">Sign in</a>')}`); }

  function home() {
    return layout(`<main id="main-content" class="page hero"><section class="hero-copy"><div class="eyebrow"><span class="eyebrow-dot"></span> A more intentional way to meet</div><h1>Connection,<br><em>with kindness.</em></h1><p>Make space for honest conversation and meaningful relationships. Build a profile that feels like you, set your pace, and meet through a service designed around respect.</p><div class="hero-actions"><a class="btn btn-primary btn-large" href="register.html">Create your account <span aria-hidden="true">→</span></a><a class="btn btn-outline btn-large" href="login.html">I already have an account</a></div><div class="hero-trust"><span class="trust-icon">✓</span><span>Adults 18+ · Fictional samples · Local simulated actions</span></div></section><aside class="hero-visual" aria-label="KindMeet values"><div class="hero-orbit orbit-one"></div><div class="hero-orbit orbit-two"></div><div class="hero-card"><span class="hero-card-spark">✦</span><div class="hero-card-art"><div class="art-sun"></div><div class="art-hill hill-one"></div><div class="art-hill hill-two"></div><div class="art-flower">✿</div></div><div class="hero-card-caption"><span class="eyebrow">The KindMeet promise</span><p>Fictional samples.<br><strong>Room to be yourself.</strong></p></div></div><div class="floating-note"><span class="floating-note-icon">♡</span><span>Lead with<br><strong>kindness</strong></span></div><span class="visual-caption">A thoughtful space to begin again.</span></aside></main><section class="page home-values"><div><span class="eyebrow">Made for meaningful connection</span><h2>Less performance.<br>More presence.</h2></div><p>Explore a local Preview with fictional profiles and simulated discovery, likes, matches and messages. Nothing is sent to a service.</p></section>`);
  }
  function authForm(type) {
    const registering = type === 'register';
    const birthLimit = new Date().toISOString().slice(0, 10);
    const registerFields = registering ? `<div class="form-row"><div><label class="form-label" for="displayName">Display name</label><input class="input" id="displayName" name="displayName" minlength="2" maxlength="80" autocomplete="nickname" required></div><div><label class="form-label" for="birthDate">Date of birth</label><input class="input" id="birthDate" name="birthDate" type="date" max="${birthLimit}" autocomplete="bday" required><small class="field-help">KindMeet is for adults 18 and over.</small></div></div><div class="form-row"><div><label class="form-label" for="country">Country</label><input class="input" id="country" name="country" autocomplete="country-name" minlength="2" maxlength="80" required></div><div><label class="form-label" for="city">City</label><input class="input" id="city" name="city" autocomplete="address-level2" minlength="2" maxlength="100" required></div></div><label class="check-row"><input type="checkbox" name="consentToTerms" required><span>I agree to the terms and privacy policy. I confirm I am 18 or older.</span></label>` : '';
    return layout(`<main id="main-content" class="page auth-page"><section class="auth-intro"><span class="eyebrow">${registering ? 'Your next chapter' : 'Welcome back'}</span><h1>${registering ? 'Come as you are.' : 'Good to see you.'}</h1><p>${registering ? 'Start with the basics. You can shape the rest of your profile whenever you’re ready.' : 'Sign in locally to pick up your Preview.'}</p><p class="notice">Preview only — local simulated account. Any text is accepted; no password is saved.</p><div class="auth-note"><span aria-hidden="true">✦</span><span>Preview access stays in this browser. You can enter any text; passwords are never stored or transmitted.</span></div></section><section class="auth card"><form id="auth-form" novalidate><div class="auth-form-heading"><span class="eyebrow">${registering ? 'Create an account' : 'Member sign in'}</span><h2>${registering ? 'A good place to start' : 'Your account'}</h2></div><label class="form-label" for="email">Email address</label><input class="input" id="email" name="email" type="text" autocomplete="off" required><label class="form-label" for="password">Password</label><input class="input" id="password" name="password" type="password" autocomplete="new-password" required>${registerFields}<button class="btn btn-primary full btn-large" type="submit" data-label="${registering ? 'Create my account' : 'Sign in'}">${registering ? 'Create my account' : 'Sign in'} <span aria-hidden="true">→</span></button><div class="form-status" data-status role="status" aria-live="polite">Preview only: details stay local; password is not stored.</div></form><p class="auth-switch">${registering ? 'Already have an account?' : 'New to KindMeet?'} <a href="${registering ? 'login' : 'register'}.html">${registering ? 'Sign in' : 'Create an account'}</a></p></section></main>`);
  }
  function submitAuth(form) {
    const email = form.elements.email.value.trim();
    const password = form.elements.password.value.trim();
    if (!email || !password) throw new Error('Enter text in both fields to continue.');
    let age = 30;
    if (page === 'register') {
      const born = new Date(`${form.elements.birthDate.value}T00:00:00`);
      const today = new Date();
      age = today.getFullYear() - born.getFullYear();
      if (today.getMonth() < born.getMonth() || (today.getMonth() === born.getMonth() && today.getDate() < born.getDate())) age--;
      if (!Number.isFinite(age) || age < 18) throw new Error('Registration is limited to people aged 18 and over.');
    }
    // Credential values are used only for required-field checks and are never retained.
    state.user = { id: `local-${Date.now()}`, profile: { displayName: page === 'register' ? form.elements.displayName.value.trim() : 'Preview member', age, city: page === 'register' ? form.elements.city.value.trim() : 'Local', country: page === 'register' ? form.elements.country.value.trim() : '', bio: '', intention: '', interests: [], isDiscoverable: true } };
    savePreview(); go('discover.html');
  }
  function profileCard(person, mode = 'discover') {
    const id = esc(person.id); const profile = person.profile; const name = esc(profileName(person));
    const place = [profile.city, profile.country].filter(Boolean).join(', ') || 'Location not shared';
    return `<article class="profile-card card"><div class="profile-photo no-photo"><div class="photo-placeholder" aria-label="No profile photo provided"><span aria-hidden="true">✦</span><small>Photo not available</small></div><div class="profile-overlay"><h2>${name}, ${profile.age}</h2><span>${esc(place)}</span></div></div><div class="profile-body"><span class="sample-label">Fictional sample profile</span>${profile.intention ? `<p class="profile-intention">${esc(profile.intention)}</p>` : ''}<p class="profile-bio">${esc(profile.bio)}</p><div class="interest-list" aria-label="Interests">${profile.interests.map((tag) => `<span class="tag">${esc(tag)}</span>`).join('')}</div>${mode === 'discover' ? `<div class="profile-actions"><button class="btn btn-soft" data-action="swipe" data-type="PASS" data-id="${id}">Pass</button><button class="btn btn-super" data-action="swipe" data-type="SUPERLIKE" data-id="${id}">✦ Super Like</button><button class="btn btn-primary" data-action="swipe" data-type="LIKE" data-id="${id}">Like ♡</button></div><div class="profile-safety-actions"><button class="text-button" data-action="report" data-id="${id}" data-name="${name}">Report</button> · <button class="text-button" data-action="block" data-id="${id}" data-name="${name}">Block</button></div>` : `<div class="profile-actions"><button class="btn btn-primary" data-action="swipe" data-type="${mode === 'like' ? 'LIKE' : 'PASS'}" data-id="${id}">${mode === 'like' ? 'Like back ♡' : 'Pass'}</button></div>`}</div></article>`;
  }
  function discover() {
    if (!state.user) return shellPage(`<section class="section-heading"><span class="eyebrow">Discover</span><h1>Meet at your own pace.</h1></section>${empty('Sign in to explore Preview', 'Sign in locally to view fictional sample profiles.', '<a class="btn btn-primary" href="login.html">Sign in</a>')}`, 'discover');
    const p = preview.preferences;
    const people = samples.filter((person) => !preview.swipes[person.id] && !preview.blocked.includes(person.id) && person.profile.age >= p.minAge && person.profile.age <= p.maxAge && (!p.countries.length || p.countries.some((country) => person.profile.country.toLowerCase().includes(country.toLowerCase()))));
    return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Local Preview · fictional profiles</span><h1>Discover</h1><p>Actions change only this browser’s simulated Preview state.</p></div><a class="btn btn-outline" href="settings.html">Preferences →</a></header>${people.length ? `<div class="profile-grid">${people.map((person) => profileCard(person)).join('')}</div>` : empty('You’re all caught up for now', 'No sample profiles match your local preferences.', '<a class="btn btn-outline" href="settings.html">Review preferences</a>')}`, 'discover');
  }
  function likes() {
    if (!state.user) return authRequired('Likes', 'Sign in to view local Preview activity.');
    const items = preview.incoming.filter((id) => !preview.swipes[id] && !preview.blocked.includes(id)).map(sampleById).filter(Boolean);
    return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Simulated incoming likes</span><h1>Likes</h1><p>Fictional profiles and locally simulated activity.</p></div></header>${items.length ? `<div class="profile-grid">${items.map((person) => profileCard(person, 'like')).join('')}</div>` : empty('No incoming sample likes', 'Local Preview likes appear here; they are not real accounts or activity.')}`, 'likes');
  }
  function matches() {
    if (!state.user) return authRequired('Matches', 'Sign in to see simulated mutual connections.');
    const rows = previewMatches();
    const cards = rows.map((person) => `<a class="connection-card card" href="messages.html?conversation=${encodeURIComponent(convoId(person.id))}"><div class="connection-photo"><span aria-hidden="true">✦</span></div><div><span class="eyebrow">Simulated mutual match · sample</span><h2>${esc(profileName(person))}</h2><p>${esc(person.profile.city)}, ${esc(person.profile.country)}</p><span class="text-link">Open local message thread →</span></div></a>`).join('');
    return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Local Preview</span><h1>Matches</h1><p>Mutual actions are simulated in this browser only.</p></div></header>${rows.length ? `<div class="connection-list">${cards}</div>` : empty('No simulated matches yet', 'Like a fictional sample profile, including an incoming sample like, to create a local match.', '<a class="btn btn-primary" href="discover.html">Go to Discover</a>')}`, 'matches');
  }
  function messages() {
    if (!state.user) return authRequired('Messages', 'Sign in to view local simulated threads.');
    const people = previewMatches();
    if (!people.length) return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Simulated local threads</span><h1>Messages</h1></div></header>${empty('No local threads yet', 'Create a simulated mutual match with a fictional sample profile to open a local thread.', '<a class="btn btn-primary" href="discover.html">Discover samples</a>')}`, 'messages');
    const wanted = new URLSearchParams(location.search).get('conversation');
    const peer = people.find((person) => convoId(person.id) === wanted) || people[0];
    const id = convoId(peer.id); const history = preview.messages[id] || [];
    const list = people.map((person) => `<a class="conversation-item ${person.id === peer.id ? 'selected' : ''}" href="messages.html?conversation=${encodeURIComponent(convoId(person.id))}"><span class="avatar-wrap"><span class="avatar avatar-placeholder">✦</span></span><span class="conversation-meta"><strong>${esc(profileName(person))}</strong><small>${esc((preview.messages[convoId(person.id)] || []).slice(-1)[0]?.body || 'Open local thread')}</small></span></a>`).join('');
    return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Simulated local threads</span><h1>Messages</h1><p>Stored in this browser only; no message is delivered.</p></div></header><section class="chat card"><aside class="chat-list" aria-label="Local threads"><h2>Sample threads</h2>${list}</aside><div class="chat-window"><div class="chat-person"><span class="avatar avatar-placeholder">✦</span><div><strong>${esc(profileName(peer))}</strong><small>Fictional sample profile · local simulation</small></div></div><div class="bubbles" id="message-list" aria-live="polite">${history.length ? history.map((message) => `<div class="bubble mine"><p>${esc(message.body)}</p><time>${esc(new Date(message.createdAt).toLocaleString())} · local</time></div>`).join('') : '<div class="chat-empty">No local messages yet. You can try a simulated message below.</div>'}</div><form class="message-compose" id="message-form" data-conversation="${esc(id)}"><label class="sr-only" for="message-body">Write a simulated message</label><textarea class="input" id="message-body" name="body" rows="2" maxlength="4000" placeholder="Write a simulated message…" required></textarea><button class="btn btn-primary" type="submit">Save locally ↑</button></form><div data-status class="form-status" role="status"></div></div></section>`, 'messages');
  }
  function profilePage() {
    if (!state.user) return authRequired('Your profile', 'Sign in locally to edit your sample profile.');
    const profile = state.user.profile;
    const pct = Math.round([profile.displayName, profile.city && profile.country, profile.bio, profile.intention, profile.interests?.length].filter(Boolean).length / 5 * 100);
    return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Local Preview profile</span><h1>Profile</h1><p>Edits are stored only in this browser. Uploads are not performed.</p></div></header><section class="profile-completion card"><div><span>Local profile completeness</span><strong>${pct}%</strong></div><progress value="${pct}" max="100"></progress><small>Preview-only estimate.</small></section><section class="card form-panel"><form id="profile-form"><div class="form-grid"><div class="form-field"><label class="form-label" for="displayName">Display name</label><input class="input" id="displayName" name="displayName" value="${esc(profile.displayName)}" required minlength="2"></div><div class="form-field"><label class="form-label" for="city">City</label><input class="input" id="city" name="city" value="${esc(profile.city || '')}"></div><div class="form-field"><label class="form-label" for="country">Country</label><input class="input" id="country" name="country" value="${esc(profile.country || '')}"></div><div class="form-field"><label class="form-label" for="intention">What are you looking for?</label><input class="input" id="intention" name="intention" value="${esc(profile.intention || '')}"></div><div class="form-field form-field-wide"><label class="form-label" for="bio">A little about you</label><textarea class="input" id="bio" name="bio">${esc(profile.bio || '')}</textarea></div><div class="form-field form-field-wide"><label class="form-label" for="interests">Interests</label><input class="input" id="interests" name="interests" value="${esc((profile.interests || []).join(', '))}"></div><div class="form-field form-field-wide visibility-field"><label class="check-row"><input type="checkbox" name="isDiscoverable" ${profile.isDiscoverable ? 'checked' : ''}><span>Show my profile in local Preview discovery.</span></label></div></div><div class="form-actions"><button class="btn btn-primary" type="submit">Save locally</button><span data-status class="form-status"></span></div></form></section><section class="card panel capability-note"><strong>Uploads are not performed in Preview.</strong><p>No photos are sent or uploaded.</p></section>`);
  }
  function settings() {
    if (!state.user) return authRequired('Settings', 'Sign in locally to manage Preview preferences.');
    const p = preview.preferences;
    return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Local Preview settings</span><h1>Settings</h1><p>Preferences are saved only in this browser.</p></div></header><section class="card form-panel"><form id="preferences-form"><span class="eyebrow">Discovery preferences</span><h2>Age and location</h2><div class="form-row"><div><label class="form-label" for="minAge">Minimum age</label><input class="input" type="number" id="minAge" name="minAge" min="18" max="99" value="${p.minAge}" required></div><div><label class="form-label" for="maxAge">Maximum age</label><input class="input" type="number" id="maxAge" name="maxAge" min="18" max="99" value="${p.maxAge}" required></div></div><label class="form-label" for="countries">Countries</label><input class="input" id="countries" name="countries" value="${esc(p.countries.join(', '))}" placeholder="Kenya, Ghana"><small class="field-help">Comma-separated; filters the fictional profiles.</small><div class="form-actions"><button class="btn btn-primary" type="submit">Save preferences</button><span data-status class="form-status"></span></div></form></section><section class="card form-panel theme-panel"><div><span class="eyebrow">Appearance</span><h2>Color theme</h2><p>Saved on this device.</p></div><button class="btn btn-outline" type="button" data-action="theme">Switch theme</button></section><section class="card form-panel account-panel"><span class="eyebrow">Local account</span><h2>Sign out</h2><p>Clear the local Preview session or delete its local state.</p><button class="btn btn-outline" data-action="logout" type="button">Sign out</button><button class="btn btn-danger" data-action="delete-account" type="button">Delete local Preview account</button></section>`);
  }
  function privacy() {
    return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Your local data</span><h1>Privacy & account</h1><p>Preview state stays in this browser’s localStorage. No online account exists.</p></div></header><section class="card form-panel account-panel"><span class="eyebrow">Delete local Preview data</span><h2>Clear this browser’s local account</h2><p>This removes the simulated account, preferences, and local interactions from this browser only.</p><button class="btn btn-danger" type="button" data-action="delete-account">Delete local Preview account</button></section><section class="card form-panel"><h2>Session</h2><p>Sign out ends the local session. The local Preview profile and interaction data remain until deleted.</p><button class="btn btn-outline" type="button" data-action="logout">Sign out</button></section>`);
  }
  function safety() {
    return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Kindness first · Preview</span><h1>Safety centre</h1><p>Preview reports and blocks affect only fictional sample profiles in this browser. They are not sent or reviewed.</p></div></header><div class="safety-grid"><section class="card panel"><span class="safety-number">01</span><h2>Block locally</h2><p>Block hides a fictional sample profile in this browser only.</p></section><section class="card panel"><span class="safety-number">02</span><h2>Report locally</h2><p>Reports are retained only in this browser’s Preview state. No human review or response occurs.</p></section><section class="card panel safety-wide"><span class="eyebrow">Stay thoughtful</span><h2>Keep your boundaries</h2><p>Never share personal, financial, or precise location details with people you do not know. This Preview does not provide emergency support, verification, or moderation.</p></section></div>`);
  }
  function infoPage(title, eyebrow, copy, note) { return shellPage(`<header class="section-heading"><span class="eyebrow">${esc(eyebrow)}</span><h1>${esc(title)}</h1></header><section class="card panel info-panel"><p class="info-lead">${esc(copy)}</p><div class="notice capability-note"><strong>Availability:</strong> ${esc(note)}</div></section>`); }
  function simpleCollection(title, eyebrow, entries, description, actionLabel) {
    return shellPage(`<header class="section-heading"><span class="eyebrow">${esc(eyebrow)}</span><h1>${esc(title)}</h1><p>${esc(description)}</p></header><div class="connection-list">${entries.map(([name, detail]) => `<section class="card panel"><span class="eyebrow">Synthetic sample</span><h2>${esc(name)}</h2><p>${esc(detail)}</p><button class="btn btn-outline" data-action="join" data-item="${esc(name)}">${preview.joined.includes(name) ? 'Saved locally' : actionLabel}</button></section>`).join('')}</div>`);
  }
  function renderPage() {
    const renderers = {
      home, login: () => authForm('login'), register: () => authForm('register'), discover, likes, matches, messages, profile: profilePage, settings, privacy, safety,
      premium: () => shellPage(`<header class="section-heading"><span class="eyebrow">Preview · simulated plans</span><h1>Premium</h1><p>Explore plan selection locally. Preview only — no payment is taken. No card fields, charge, or subscription.</p></header><div class="profile-grid">${[['KindMeet Plus', 'More ways to connect'], ['KindMeet Kindred', 'A little more room to explore']].map(([name, desc]) => `<section class="card panel"><span class="eyebrow">Simulated plan</span><h2>${name}</h2><p>${desc}</p><button class="btn btn-primary" data-action="plan" data-plan="${name}">${preview.plan === name ? 'Selected locally' : 'Select plan'}</button></section>`).join('')}</div>${preview.plan ? `<section class="card panel"><h2>${esc(preview.plan)} selected in Preview</h2><p>Preview only — no payment is taken. No real subscription was created.</p><button class="btn btn-outline" data-action="checkout">Simulate checkout</button></section>` : ''}`),
      verification: () => shellPage(`<header class="section-heading"><span class="eyebrow">Trust, thoughtfully · Preview</span><h1>Verification</h1><p>This screen is an informational simulation only. No identity check is performed and no verified badge is awarded.</p></header><section class="card panel"><h2>Identity checks are not active here</h2><p>No document, selfie, or personal data is collected or transmitted.</p><button class="btn btn-outline" data-action="verification-preview">View simulated status</button><span data-status class="form-status"></span></section>`),
      community: () => simpleCollection('Find your people', 'Community · synthetic Preview', [['Slow mornings club', 'Sample group · books and coffee'], ['Weekend nature notes', 'Sample group · walks and gardens']], 'Fictional groups below are local samples; joining changes browser state only.', 'Join locally'),
      events: () => simpleCollection('Meet in the real world', 'Events · synthetic Preview', [['Sample book café afternoon', 'Nairobi · Fictional listing'], ['Sample garden stroll', 'Accra · Fictional listing']], 'Fictional event cards for interface exploration only. No RSVP, event, notification, or booking is sent.', 'Save locally'),
      admin: () => shellPage(`<header class="section-heading"><span class="eyebrow">Operations · Preview surface</span><h1>Admin</h1><p>Illustrative synthetic interface only. No staff access, moderation queue, or admin action is available.</p></header><section class="card panel"><span class="eyebrow">Synthetic status</span><h2>No real moderation records</h2><p>Local reports and blocks are stored only in this browser and are not reviewed or transmitted.</p></section>`),
    };
    $('#app').innerHTML = (renderers[page] || renderers.home)();
    const auth = $('#auth-form'); if (auth) auth.addEventListener('submit', onAuthSubmit);
    const profile = $('#profile-form'); if (profile) profile.addEventListener('submit', saveProfile);
    const preferences = $('#preferences-form'); if (preferences) preferences.addEventListener('submit', savePreferences);
    const message = $('#message-form'); if (message) message.addEventListener('submit', sendMessage);
    document.documentElement.dataset.theme = state.theme;
  }
  function onAuthSubmit(event) {
    event.preventDefault(); const form = event.currentTarget; const status = $('[data-status]', form); const button = $('button[type="submit"]', form); status.textContent = '';
    if (!form.reportValidity()) return;
    button.disabled = true; button.textContent = 'Please wait…';
    try { submitAuth(form); } catch (error) { status.textContent = error.message; status.className = 'form-status error-text'; button.disabled = false; button.textContent = button.dataset.label; }
  }
  function saveProfile(event) {
    event.preventDefault(); const form = event.currentTarget; const fd = new FormData(form); const profile = state.user.profile;
    for (const key of ['displayName', 'city', 'country', 'intention', 'bio']) profile[key] = String(fd.get(key) || '').trim();
    profile.interests = String(fd.get('interests') || '').split(',').map((item) => item.trim()).filter(Boolean).slice(0, 30); profile.isDiscoverable = form.elements.isDiscoverable.checked;
    savePreview(); const status = $('[data-status]', form); status.textContent = 'Profile saved in this browser only.'; status.className = 'form-status success';
  }
  function savePreferences(event) {
    event.preventDefault(); const form = event.currentTarget; const fd = new FormData(form); const minAge = Number(fd.get('minAge')); const maxAge = Number(fd.get('maxAge')); const status = $('[data-status]', form);
    if (minAge < 18 || maxAge > 99 || minAge > maxAge) { status.textContent = 'Choose a range from 18 to 99 with minimum no greater than maximum.'; status.className = 'form-status error-text'; return; }
    preview.preferences = { minAge, maxAge, countries: String(fd.get('countries') || '').split(',').map((country) => country.trim()).filter(Boolean) }; savePreview(); status.textContent = 'Preferences saved in this browser only.'; status.className = 'form-status success';
  }
  function sendMessage(event) {
    event.preventDefault(); const form = event.currentTarget; const input = $('[name="body"]', form); const body = input.value.trim(); if (!body) return;
    const list = preview.messages[form.dataset.conversation] || (preview.messages[form.dataset.conversation] = []); list.push({ body, createdAt: new Date().toISOString() }); savePreview(); toast('Message saved locally in Preview. No message was delivered.', 'success'); renderPage();
  }
  function toggleTheme() {
    state.theme = state.theme === 'dark' ? 'light' : 'dark'; localStorage.setItem('kindmeet_theme', state.theme); document.documentElement.dataset.theme = state.theme;
    const button = $('[data-action="theme"]'); if (button) { button.setAttribute('aria-label', `Switch to ${state.theme === 'dark' ? 'light' : 'dark'} mode`); button.textContent = state.theme === 'dark' ? '☼' : '◐'; }
    toast(`${state.theme === 'dark' ? 'Dark' : 'Light'} mode enabled.`);
  }
  function performSwipe(button) {
    const id = button.dataset.id; const type = button.dataset.type; preview.swipes[id] = type;
    const matched = type !== 'PASS' && preview.incoming.includes(id);
    if (matched && !preview.matches.includes(id)) preview.matches.push(id);
    savePreview(); button.closest('.profile-card')?.remove(); toast(matched ? 'Simulated mutual match saved locally.' : 'Action saved locally in Preview. No real account was contacted.', matched ? 'success' : '');
    if (!document.querySelector('.profile-card')) { const grid = document.querySelector('#main-content .profile-grid'); if (grid) grid.outerHTML = empty('You’re all caught up for now', 'No remaining local sample profiles.'); }
  }
  function reportProfile(button) {
    const reason = window.prompt(`Local Preview report reason for ${button.dataset.name || 'sample profile'} (3–80 characters):`); if (reason === null) return;
    const clean = reason.trim(); if (clean.length < 3 || clean.length > 80) { toast('Enter a reason between 3 and 80 characters.', 'error'); return; }
    preview.reports.push({ target: button.dataset.id, reason: clean, createdAt: new Date().toISOString() }); savePreview(); toast('Report saved locally only. It was not transmitted or reviewed.');
  }
  function blockProfile(button) {
    if (!window.confirm(`Block fictional sample ${button.dataset.name || 'profile'} in this browser?`)) return;
    if (!preview.blocked.includes(button.dataset.id)) preview.blocked.push(button.dataset.id); savePreview(); button.closest('.profile-card')?.remove(); toast('Sample profile hidden in this browser only.');
  }
  function logout() { state.user = null; savePreview(); go('index.html'); }
  function deleteAccount() {
    if (!window.confirm('Delete all local Preview account and interaction data from this browser?')) return;
    state.user = null; localStorage.removeItem(STORAGE_KEY); toast('Local Preview account data deleted.'); window.setTimeout(() => go('index.html'), 500);
  }
  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]'); if (!button) return;
    switch (button.dataset.action) {
      case 'theme': toggleTheme(); break;
      case 'logout': logout(); break;
      case 'swipe': performSwipe(button); break;
      case 'report': reportProfile(button); break;
      case 'block': blockProfile(button); break;
      case 'delete-account': deleteAccount(); break;
      case 'plan': preview.plan = button.dataset.plan; savePreview(); renderPage(); break;
      case 'checkout': toast('Preview only — no payment is taken. No subscription was created.'); break;
      case 'verification-preview': button.nextElementSibling.textContent = 'No identity check was performed; no badge was awarded.'; break;
      case 'join': { const item = button.dataset.item; preview.joined = preview.joined.includes(item) ? preview.joined.filter((entry) => entry !== item) : [...preview.joined, item]; savePreview(); renderPage(); break; }
    }
  });
  document.documentElement.dataset.theme = state.theme;
  renderPage();
})();
