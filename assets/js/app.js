(() => {
  'use strict';
  const API_BASE = (window.KINDMEET_CONFIG?.apiBase || '').replace(/\/$/, '');
  const state = { accessToken: null, user: null, theme: localStorage.getItem('kindmeet_theme') === 'dark' ? 'dark' : 'light' };
  const page = document.body.dataset.page || 'home';
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safePhoto = (value) => {
    if (!value || typeof value !== 'string') return '';
    try {
      const url = new URL(value, window.location.href);
      return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
    } catch { return ''; }
  };
  const connected = () => Boolean(API_BASE);
  const api = async (path, options = {}) => {
    const headers = { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) };
    if (state.accessToken) headers.Authorization = `Bearer ${state.accessToken}`;
    let response;
    try { response = await fetch(`${API_BASE}${path}`, { ...options, headers, credentials: 'include' }); }
    catch { throw new Error('NETWORK_UNAVAILABLE'); }
    const payload = response.status === 204 ? null : await response.json().catch(() => ({}));
    if (!response.ok) { const error = new Error(payload?.error || 'REQUEST_FAILED'); error.status = response.status; error.details = payload?.details; throw error; }
    return payload;
  };
  const messageFor = (error) => ({
    EMAIL_IN_USE: 'That email is already registered.', INVALID_CREDENTIALS: 'The email or password is incorrect.', ACCOUNT_UNAVAILABLE: 'This account is not available.',
    VALIDATION_ERROR: error.details?.[0]?.message || 'Please check the form fields.', AUTH_REQUIRED: 'Please sign in to continue.', PROFILE_NOT_FOUND: 'Create your profile before continuing.',
    FORBIDDEN: 'You do not have access to this conversation.', TARGET_NOT_FOUND: 'This profile is no longer available.', NETWORK_UNAVAILABLE: 'Could not reach the API. Check your connection and try again.',
  }[error.message] || (connected() ? 'Something went wrong. Please try again.' : 'The KindMeet API is not connected. Set apiBase in assets/js/config.js after deploying the backend.'));
  async function restoreSession() {
    if (!connected()) return;
    try { const result = await api('/api/auth/refresh', { method: 'POST', body: '{}' }); state.accessToken = result.accessToken; state.user = result.user; }
    catch { state.accessToken = null; state.user = null; }
  }
  const route = (filename) => page === 'admin' ? `../${filename}` : filename;
  function layout(content, active = '') {
    const guest = ['home', 'login', 'register'].includes(page) && !state.user;
    const links = [['Discover', 'discover.html', 'discover'], ['Likes', 'likes.html', 'likes'], ['Matches', 'matches.html', 'matches'], ['Messages', 'messages.html', 'messages']];
    return `<div class="shell"><a class="skip-link" href="#main-content">Skip to content</a><header class="topbar"><a class="brand" href="${route('index.html')}" aria-label="KindMeet home">kind<span>meet</span><i class="brand-mark" aria-hidden="true">✦</i></a><nav class="nav" aria-label="Main navigation">${links.map(([label, href, key]) => `<a class="${active === key ? 'active' : ''}" ${active === key ? 'aria-current="page"' : ''} href="${route(href)}">${label}</a>`).join('')}</nav><div class="top-actions"><button class="theme-toggle" type="button" data-action="theme" aria-label="Switch to ${state.theme === 'dark' ? 'light' : 'dark'} mode" title="Toggle color theme">${state.theme === 'dark' ? '☼' : '◐'}</button>${state.user ? `<a class="btn btn-soft profile-shortcut" href="${route('profile.html')}">My profile</a><button class="btn btn-outline logout-button" type="button" data-action="logout">Sign out</button>` : `<a class="btn btn-outline" href="${route('login.html')}">Sign in</a>${!guest ? `<a class="btn btn-primary" href="${route('register.html')}">Join KindMeet</a>` : ''}`}</div></header>${state.user ? `<nav class="mobile-nav" aria-label="Mobile navigation">${links.map(([label, href, key]) => `<a class="${active === key ? 'active' : ''}" href="${route(href)}"><span aria-hidden="true">${{ discover: '⌕', likes: '♡', matches: '✦', messages: '◌' }[key]}</span>${label}</a>`).join('')}</nav>` : ''}${content}<footer class="footer"><a class="brand footer-brand" href="${route('index.html')}">kind<span>meet</span></a><span>Meet with intention. Be kind, stay safe.</span><nav aria-label="Footer"><a href="${route('safety.html')}">Safety</a><a href="${route('privacy.html')}">Privacy</a><a href="${route('settings.html')}">Settings</a></nav></footer></div>`;
  }
  const setMain = (html) => { $('#app').innerHTML = html; document.documentElement.dataset.theme = state.theme; };
  const shellPage = (body, active = '') => layout(`<main id="main-content" class="page">${body}</main>`, active);
  function apiGate(title = 'Connect to KindMeet') {
    return shellPage(`<section class="empty-state card panel"><span class="eyebrow">API connection needed</span><h1>${esc(title)}</h1><p>Connect this frontend to your deployed KindMeet API to sign in and load real account data. No sample members or simulated account activity are used.</p><p class="notice">Set <code>apiBase</code> in <code>assets/js/config.js</code> to your API origin.</p><a class="btn btn-primary" href="login.html">Go to sign in</a></section>`);
  }
  const empty = (title, text, action = '') => `<section class="empty-state card panel"><span class="empty-icon" aria-hidden="true">✦</span><h2>${esc(title)}</h2><p>${esc(text)}</p>${action}</section>`;
  const loading = (label = 'Loading…') => `<div class="loading-state" role="status"><span class="spinner" aria-hidden="true"></span>${esc(label)}</div>`;
  function toast(text, kind = '') {
    const node = document.createElement('div'); node.className = `toast ${kind}`; node.setAttribute('role', 'status'); node.textContent = text;
    document.body.appendChild(node); window.setTimeout(() => node.remove(), 3600);
  }
  function home() {
    return layout(`<main id="main-content" class="page hero"><section class="hero-copy"><div class="eyebrow"><span class="eyebrow-dot"></span> A more intentional way to meet</div><h1>Connection,<br><em>with kindness.</em></h1><p>Make space for honest conversation and meaningful relationships. Build a profile that feels like you, set your pace, and meet through a service designed around respect.</p><div class="hero-actions"><a class="btn btn-primary btn-large" href="register.html">Create your account <span aria-hidden="true">→</span></a><a class="btn btn-outline btn-large" href="login.html">I already have an account</a></div><div class="hero-trust"><span class="trust-icon">✓</span><span>Adults 18+ · Your choices stay yours · No fabricated member profiles</span></div></section><aside class="hero-visual" aria-label="KindMeet values"><div class="hero-orbit orbit-one"></div><div class="hero-orbit orbit-two"></div><div class="hero-card"><span class="hero-card-spark">✦</span><div class="hero-card-art"><div class="art-sun"></div><div class="art-hill hill-one"></div><div class="art-hill hill-two"></div><div class="art-flower">✿</div></div><div class="hero-card-caption"><span class="eyebrow">The KindMeet promise</span><p>Real people.<br><strong>Room to be yourself.</strong></p></div></div><div class="floating-note"><span class="floating-note-icon">♡</span><span>Lead with<br><strong>kindness</strong></span></div><span class="visual-caption">A thoughtful space to begin again.</span></aside></main><section class="page home-values"><div><span class="eyebrow">Made for meaningful connection</span><h2>Less performance.<br>More presence.</h2></div><p>KindMeet puts your profile, preferences and boundaries in your hands. Discovery, likes, matches and messages use your account and the connected API—never invented activity.</p></section>`);
  }
  function authForm(type) {
    const registering = type === 'register';
    const birthLimit = new Date().toISOString().slice(0, 10);
    const registerFields = registering ? `<div class="form-row"><div><label class="form-label" for="displayName">Display name</label><input class="input" id="displayName" name="displayName" minlength="2" maxlength="80" autocomplete="nickname" required></div><div><label class="form-label" for="birthDate">Date of birth</label><input class="input" id="birthDate" name="birthDate" type="date" max="${birthLimit}" autocomplete="bday" required><small class="field-help">KindMeet is for adults 18 and over.</small></div></div><div class="form-row"><div><label class="form-label" for="country">Country</label><input class="input" id="country" name="country" autocomplete="country-name" minlength="2" maxlength="80" required></div><div><label class="form-label" for="city">City</label><input class="input" id="city" name="city" autocomplete="address-level2" minlength="2" maxlength="100" required></div></div><label class="check-row"><input type="checkbox" name="consentToTerms" required><span>I agree to the terms and privacy policy. I confirm I am 18 or older.</span></label>` : '';
    return layout(`<main id="main-content" class="page auth-page"><section class="auth-intro"><span class="eyebrow">${registering ? 'Your next chapter' : 'Welcome back'}</span><h1>${registering ? 'Come as you are.' : 'Good to see you.'}</h1><p>${registering ? 'Start with the basics. You can shape the rest of your profile whenever you’re ready.' : 'Sign in to pick up where your story left off.'}</p><div class="auth-note"><span aria-hidden="true">✦</span><span>Your account is securely managed by the connected KindMeet service.</span></div></section><section class="auth card"><form id="auth-form" novalidate><div class="auth-form-heading"><span class="eyebrow">${registering ? 'Create an account' : 'Member sign in'}</span><h2>${registering ? 'A good place to start' : 'Your account'}</h2></div><label class="form-label" for="email">Email address</label><input class="input" id="email" name="email" type="email" autocomplete="email" required><label class="form-label" for="password">Password</label><input class="input" id="password" name="password" type="password" minlength="${registering ? '12' : '1'}" maxlength="128" autocomplete="${registering ? 'new-password' : 'current-password'}" required>${registerFields}<button class="btn btn-primary full btn-large" type="submit" data-label="${registering ? 'Create my account' : 'Sign in'}">${registering ? 'Create my account' : 'Sign in'} <span aria-hidden="true">→</span></button><div class="form-status" data-status role="status" aria-live="polite">${connected() ? '' : 'The API has not been connected yet.'}</div></form><p class="auth-switch">${registering ? 'Already have an account?' : 'New to KindMeet?'} <a href="${registering ? 'login' : 'register'}.html">${registering ? 'Sign in' : 'Create an account'}</a></p></section></main>`);
  }
  async function submitAuth(formData) {
    const data = Object.fromEntries(formData.entries()); if (data.consentToTerms) data.consentToTerms = true;
    if (!connected()) throw new Error('API_NOT_CONNECTED');
    const result = await api(`/api/auth/${page}`, { method: 'POST', body: JSON.stringify(data) });
    state.accessToken = result.accessToken; state.user = result.user; location.href = 'discover.html';
  }
  const profileName = (person) => person?.profile?.displayName || person?.displayName || 'KindMeet member';
  const profilePhoto = (person) => safePhoto(person?.photos?.find?.((p) => p.isPrimary)?.publicUrl || person?.photos?.[0]?.publicUrl);
  function profileCard(person, mode = 'discover') {
    const id = esc(person?.id || person?.userId || ''); const profile = person?.profile || person || {}; const photo = profilePhoto(person);
    const fullName = profileName(person); const age = Number.isInteger(profile.age) ? profile.age : null; const place = [profile.city, profile.country].filter(Boolean).join(', ') || 'Location not shared';
    const interests = Array.isArray(profile.interests) ? profile.interests : [];
    const safeName = esc(fullName);
    return `<article class="profile-card card"><div class="profile-photo${photo ? '' : ' no-photo'}">${photo ? `<img src="${esc(photo)}" alt="Portrait of ${safeName}" loading="lazy" referrerpolicy="no-referrer">` : `<div class="photo-placeholder" aria-label="No profile photo provided"><span aria-hidden="true">✦</span><small>Photo not available</small></div>`}<div class="profile-overlay"><h2>${safeName}${age !== null ? `<span class="profile-age">, ${age}</span>` : ''}</h2><span>${esc(place)}</span></div></div><div class="profile-body">${profile.intention ? `<p class="profile-intention">${esc(profile.intention)}</p>` : ''}<p class="profile-bio">${esc(profile.bio || 'This member has not added a bio yet.')}</p>${interests.length ? `<div class="interest-list" aria-label="Interests">${interests.slice(0, 12).map((tag) => `<span class="tag">${esc(tag)}</span>`).join('')}</div>` : ''}${mode === 'discover' ? `<div class="profile-actions"><button class="btn btn-soft" data-action="swipe" data-type="PASS" data-id="${id}" aria-label="Pass on ${safeName}">Pass</button><button class="btn btn-super" data-action="swipe" data-type="SUPERLIKE" data-id="${id}" aria-label="Super Like ${safeName}">✦ Super Like</button><button class="btn btn-primary" data-action="swipe" data-type="LIKE" data-id="${id}" aria-label="Like ${safeName}">Like <span aria-hidden="true">♡</span></button></div><div class="profile-safety-actions"><button class="text-button" data-action="report" data-id="${id}" data-name="${safeName}">Report</button><span aria-hidden="true">·</span><button class="text-button" data-action="block" data-id="${id}" data-name="${safeName}">Block</button></div>` : mode === 'like' ? `<div class="profile-actions"><button class="btn btn-soft" data-action="swipe" data-type="PASS" data-id="${id}" aria-label="Pass on ${safeName}">Pass</button><button class="btn btn-primary" data-action="swipe" data-type="LIKE" data-id="${id}" aria-label="Like ${safeName} back">Like back <span aria-hidden="true">♡</span></button></div>` : `<div class="profile-actions"><a class="btn btn-primary full" href="messages.html">Open messages</a></div>`}</div></article>`;
  }
  async function discover() {
    if (!connected()) return apiGate('Discover people');
    if (!state.user) return shellPage(`<section class="section-heading"><span class="eyebrow">Discover</span><h1>Meet at your own pace.</h1></section>${empty('Sign in to discover', 'Sign in to see eligible profiles from the connected KindMeet service.', '<a class="btn btn-primary" href="login.html">Sign in</a>')}`, 'discover');
    try {
      const result = await api('/api/discover'); const people = result.profiles || [];
      return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">A little more intentional</span><h1>Discover</h1><p>Profiles from your connected discovery service. Choose what feels right for you.</p></div><a class="btn btn-outline" href="settings.html">Preferences <span aria-hidden="true">→</span></a></header>${people.length ? `<div class="profile-grid">${people.map((p) => profileCard(p)).join('')}</div>` : empty('You’re all caught up for now', 'There are no eligible profiles to show right now. Check back later or review your preferences.', '<a class="btn btn-outline" href="settings.html">Review preferences</a>')}`, 'discover');
    } catch (error) { return shellPage(`<section class="card panel error-panel"><span class="eyebrow">Discover</span><h1>Discovery is unavailable</h1><p>${esc(messageFor(error))}</p><button class="btn btn-primary" data-action="reload">Try again</button></section>`, 'discover'); }
  }
  async function likes() {
    if (!connected()) return apiGate('Your likes');
    if (!state.user) return authRequired('Likes', 'Sign in to see incoming likes.');
    try { const result = await api('/api/discover/likes'); const items = result.likes || [];
      return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Your incoming likes</span><h1>Likes</h1><p>People who have liked your profile, returned by the KindMeet service.</p></div></header>${items.length ? `<div class="profile-grid">${items.map((item) => profileCard(item, 'like')).join('')}</div>` : empty('No likes to show yet', 'When someone likes your profile, their real profile will appear here.')}`, 'likes');
    } catch (error) { return shellPage(`<section class="card panel"><h1>Likes unavailable</h1><p>${esc(messageFor(error))}</p><button class="btn btn-primary" data-action="reload">Try again</button></section>`, 'likes'); }
  }
  function authRequired(title, copy) { return shellPage(`<header class="section-heading"><span class="eyebrow">${esc(title)}</span><h1>Your account, your connections.</h1></header>${empty('Sign in to continue', copy, '<a class="btn btn-primary" href="login.html">Sign in</a>')}`); }
  async function matches() {
    if (!connected()) return apiGate('Your matches'); if (!state.user) return authRequired('Matches', 'Sign in to see your mutual matches.');
    try { const { matches: rows = [] } = await api('/api/discover/matches');
      const cards = rows.map((match) => { const who = match.userAId === state.user?.id ? match.userB : match.userA; const convo = match.conversation; return `<a class="connection-card card" href="messages.html${convo?.id ? `?conversation=${encodeURIComponent(convo.id)}` : ''}"><div class="connection-photo">${profilePhoto(who) ? `<img src="${esc(profilePhoto(who))}" alt="" loading="lazy">` : '<span aria-hidden="true">✦</span>'}</div><div><span class="eyebrow">Mutual connection</span><h2>${esc(profileName(who))}</h2><p>${esc([who?.profile?.city, who?.profile?.country].filter(Boolean).join(', ') || 'Location not shared')}</p><span class="text-link">Start a conversation →</span></div></a>`; }).join('');
      return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">A connection goes both ways</span><h1>Matches</h1><p>Your mutual connections from the KindMeet service.</p></div></header>${rows.length ? `<div class="connection-list">${cards}</div>` : empty('No matches yet', 'When a like is mutual, your match will be listed here. Take your time in Discover.', '<a class="btn btn-primary" href="discover.html">Go to Discover</a>')}`, 'matches');
    } catch (error) { return shellPage(`<section class="card panel"><h1>Matches unavailable</h1><p>${esc(messageFor(error))}</p><button class="btn btn-primary" data-action="reload">Try again</button></section>`, 'matches'); }
  }
  async function profilePage() {
    if (!connected()) return apiGate('Your profile'); if (!state.user) return authRequired('Your profile', 'Sign in to edit your profile.');
    try { const { profile } = await api('/api/profile/me');
      const completionFields = [profile.displayName, profile.city && profile.country, profile.bio, profile.intention, profile.interests?.length, profile.occupation || profile.education].filter(Boolean).length;
      const completion = Math.round(completionFields / 6 * 100);
      return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Your story, in your words</span><h1>Profile</h1><p>Only fields supported by the connected service are editable here. Photo uploads are not available yet.</p></div></header><section class="profile-completion card" aria-label="Profile completion"><div><span>Profile completeness</span><strong>${completion}%</strong></div><progress value="${completion}" max="100" aria-label="Profile completion">${completion}%</progress><small>Based on name, location, bio, intention, interests, and background.</small></section><section class="card form-panel"><form id="profile-form"><div class="form-grid"><div class="form-field"><label class="form-label" for="displayName">Display name</label><input class="input" id="displayName" name="displayName" minlength="2" maxlength="80" value="${esc(profile.displayName)}" required></div><div class="form-field"><label class="form-label" for="city">City</label><input class="input" id="city" name="city" maxlength="100" value="${esc(profile.city || '')}"></div><div class="form-field"><label class="form-label" for="country">Country</label><input class="input" id="country" name="country" maxlength="80" value="${esc(profile.country || '')}"></div><div class="form-field"><label class="form-label" for="occupation">Occupation</label><input class="input" id="occupation" name="occupation" maxlength="120" value="${esc(profile.occupation || '')}"></div><div class="form-field"><label class="form-label" for="education">Education</label><input class="input" id="education" name="education" maxlength="120" value="${esc(profile.education || '')}"></div><div class="form-field form-field-wide"><label class="form-label" for="intention">What are you looking for?</label><input class="input" id="intention" name="intention" maxlength="180" value="${esc(profile.intention || '')}"></div><div class="form-field form-field-wide visibility-field"><span class="form-label">Profile visibility</span><label class="check-row"><input type="checkbox" name="isDiscoverable" ${profile.isDiscoverable ? 'checked' : ''}><span>Show my profile in Discover. Turn this off to hide from new discovery results.</span></label></div><div class="form-field form-field-wide"><label class="form-label" for="bio">A little about you</label><textarea class="input" id="bio" name="bio" maxlength="1000" rows="5">${esc(profile.bio || '')}</textarea><small class="field-help">Up to 1,000 characters.</small></div><div class="form-field form-field-wide"><label class="form-label" for="interests">Interests</label><input class="input" id="interests" name="interests" maxlength="500" value="${esc((profile.interests || []).join(', '))}" aria-describedby="interests-help"><small class="field-help" id="interests-help">Separate interests with commas. Up to 30, 40 characters each.</small></div></div><div class="form-actions"><button class="btn btn-primary" type="submit">Save profile</button><span data-status class="form-status" role="status" aria-live="polite"></span></div></form></section><section class="card panel capability-note"><span class="eyebrow">Not connected yet</span><h2>Profile photos</h2><p>Photo uploads are not available until an upload provider and moderation workflow are connected. No upload button is shown.</p></section>`);
    } catch (error) { return shellPage(`<section class="card panel"><h1>Profile unavailable</h1><p>${esc(messageFor(error))}</p></section>`); }
  }
  async function saveProfile(event) {
    event.preventDefault(); const form = event.currentTarget; const status = $('[data-status]', form); const data = Object.fromEntries(new FormData(form).entries()); data.isDiscoverable = form.elements.isDiscoverable.checked;
    data.interests = data.interests.split(',').map((s) => s.trim()).filter(Boolean); if (!data.bio.trim()) data.bio = null; if (!data.intention.trim()) data.intention = null;
    const button = $('button[type="submit"]', form); button.disabled = true;
    try { await api('/api/profile/me', { method: 'PATCH', body: JSON.stringify(data) }); status.textContent = 'Your profile has been saved.'; status.className = 'form-status success'; }
    catch (error) { status.textContent = messageFor(error); status.className = 'form-status error-text'; }
    finally { button.disabled = false; }
  }
  async function settings() {
    if (!connected()) return apiGate('Settings and preferences'); if (!state.user) return authRequired('Settings', 'Sign in to manage your profile preferences.');
    let preferences = { minAge: 18, maxAge: 99, countries: [] };
    try { const result = await api('/api/profile/preferences'); preferences = { ...preferences, ...(result.preferences || {}) }; }
    catch (error) { if (error.status !== 404) return shellPage(`<section class="card panel"><h1>Preferences unavailable</h1><p>${esc(messageFor(error))}</p></section>`); }
    const countries = Array.isArray(preferences.countries) ? preferences.countries.join(', ') : '';
    return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Your boundaries, your choices</span><h1>Settings</h1><p>Manage your preferences and account controls.</p></div></header><section class="card form-panel"><form id="preferences-form"><span class="eyebrow">Discovery preferences</span><h2>Age and location</h2><p class="muted">These preferences are saved by the KindMeet API. Gender-based filtering is not available because member gender data is not yet supported.</p><div class="form-row"><div><label class="form-label" for="minAge">Minimum age</label><input class="input" type="number" id="minAge" name="minAge" min="18" max="99" value="${esc(preferences.minAge)}" required></div><div><label class="form-label" for="maxAge">Maximum age</label><input class="input" type="number" id="maxAge" name="maxAge" min="18" max="99" value="${esc(preferences.maxAge)}" required></div></div><div class="form-field"><label class="form-label" for="countries">Countries</label><input class="input" id="countries" name="countries" value="${esc(countries)}" placeholder="e.g. Kenya, Ghana" aria-describedby="countries-help"><small class="field-help" id="countries-help">Comma-separated country names. Distance filtering is not offered because profile coordinates are not currently available.</small></div><div class="form-actions"><button class="btn btn-primary" type="submit">Save preferences</button><span data-status class="form-status" role="status" aria-live="polite"></span></div></form></section><section class="card form-panel theme-panel"><div><span class="eyebrow">Appearance</span><h2>Color theme</h2><p>Choose a comfortable display. This setting is saved on this device.</p></div><button class="btn btn-outline" type="button" data-action="theme">${state.theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}</button></section><section class="card form-panel account-panel"><span class="eyebrow">Account</span><h2>Sign out</h2><p>End this session on this device.</p><button class="btn btn-outline" data-action="logout" type="button">Sign out</button></section>`);
  }
  async function savePreferences(event) {
    event.preventDefault(); const form = event.currentTarget; const status = $('[data-status]', form); const fd = new FormData(form);
    const minAge = Number(fd.get('minAge')); const maxAge = Number(fd.get('maxAge'));
    if (minAge < 18 || maxAge > 99 || minAge > maxAge) { status.textContent = 'Choose an age range from 18 to 99, with minimum no greater than maximum.'; status.className = 'form-status error-text'; return; }
    const preferences = { minAge, maxAge, countries: String(fd.get('countries') || '').split(',').map((c) => c.trim()).filter(Boolean) };
    const button = $('button[type="submit"]', form); button.disabled = true;
    try { await api('/api/profile/preferences', { method: 'PATCH', body: JSON.stringify(preferences) }); status.textContent = 'Preferences saved.'; status.className = 'form-status success'; }
    catch (error) { status.textContent = messageFor(error); status.className = 'form-status error-text'; }
    finally { button.disabled = false; }
  }
  async function likesOrMatchesNotSigned() { return authRequired('Connections', 'Sign in to see your real connections.'); }
  function findConversationPeer(conversation) { return (conversation.members || []).map((m) => m.user || m).find((u) => u.id !== state.user?.id) || {}; }
  async function messages() {
    if (!connected()) return apiGate('Your messages'); if (!state.user) return authRequired('Messages', 'Sign in to access your conversations.');
    try {
      const { conversations = [] } = await api('/api/messages/conversations');
      if (!conversations.length) return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Private conversations</span><h1>Messages</h1><p>Your conversation history and messages.</p></div></header>${empty('No conversations yet', 'When you have a mutual match, your conversation will appear here.', '<a class="btn btn-primary" href="matches.html">View matches</a>')}`, 'messages');
      const urlConversation = new URLSearchParams(location.search).get('conversation'); const current = conversations.find((c) => c.id === urlConversation) || conversations[0];
      const list = conversations.map((c) => { const peer = findConversationPeer(c); const selected = c.id === current.id; const last = c.messages?.[0]; return `<button class="conversation-item ${selected ? 'selected' : ''}" type="button" data-action="select-conversation" data-id="${esc(c.id)}" aria-current="${selected ? 'true' : 'false'}"><span class="avatar-wrap">${profilePhoto(peer) ? `<img class="avatar" src="${esc(profilePhoto(peer))}" alt="" loading="lazy">` : '<span class="avatar avatar-placeholder" aria-hidden="true">✦</span>'}</span><span class="conversation-meta"><strong>${esc(profileName(peer))}</strong><small>${esc(last?.body || 'Open conversation')}</small></span></button>`; }).join('');
      const selectedPeer = findConversationPeer(current);
      let history = [];
      try { const result = await api(`/api/messages/conversations/${encodeURIComponent(current.id)}/messages`); history = result.messages || []; }
      catch (error) { return shellPage(`<section class="card panel"><h1>Conversation unavailable</h1><p>${esc(messageFor(error))}</p></section>`, 'messages'); }
      const conversationMessages = history.map((msg) => `<div class="bubble ${msg.senderId === state.user?.id ? 'mine' : 'theirs'}"><p>${esc(msg.body)}</p><time>${msg.createdAt ? esc(new Date(msg.createdAt).toLocaleString()) : ''}</time></div>`).join('');
      return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Private conversations</span><h1>Messages</h1><p>Messages refresh when you open a conversation. Live delivery is not enabled in this interface.</p></div><button class="btn btn-outline" data-action="reload" type="button">Refresh</button></header><section class="chat card"><aside class="chat-list" aria-label="Conversations"><h2>Your conversations</h2>${list}</aside><div class="chat-window"><div class="chat-person"><span class="avatar-wrap">${profilePhoto(selectedPeer) ? `<img class="avatar" src="${esc(profilePhoto(selectedPeer))}" alt="">` : '<span class="avatar avatar-placeholder" aria-hidden="true">✦</span>'}</span><div><strong>${esc(profileName(selectedPeer))}</strong><small>Conversation history</small></div></div><div class="bubbles" id="message-list" aria-live="polite">${history.length ? conversationMessages : '<div class="chat-empty">Say hello when you’re ready.</div>'}</div><form class="message-compose" id="message-form" data-conversation="${esc(current.id)}"><label class="sr-only" for="message-body">Write a message</label><textarea class="input" id="message-body" name="body" rows="2" maxlength="4000" placeholder="Write a message…" required></textarea><button class="btn btn-primary" type="submit">Send <span aria-hidden="true">↑</span></button></form><div data-status class="form-status" role="status" aria-live="polite"></div></div></section>`, 'messages');
    } catch (error) { return shellPage(`<section class="card panel"><h1>Messages unavailable</h1><p>${esc(messageFor(error))}</p><button class="btn btn-primary" data-action="reload">Try again</button></section>`, 'messages'); }
  }
  async function sendMessage(event) {
    event.preventDefault(); const form = event.currentTarget; const status = $('[data-status]', form.parentElement); const input = $('[name="body"]', form); const button = $('button[type="submit"]', form); const body = input.value.trim(); if (!body) return;
    button.disabled = true;
    try { await api(`/api/messages/conversations/${encodeURIComponent(form.dataset.conversation)}/messages`, { method: 'POST', body: JSON.stringify({ body }) }); toast('Message sent. Refresh to check for new replies.', 'success'); await renderPage(); }
    catch (error) { status.textContent = messageFor(error); status.className = 'form-status error-text'; button.disabled = false; }
  }
  function infoPage(title, eyebrow, copy, note) {
    return shellPage(`<header class="section-heading"><span class="eyebrow">${esc(eyebrow)}</span><h1>${esc(title)}</h1></header><section class="card panel info-panel"><p class="info-lead">${esc(copy)}</p><div class="notice capability-note"><strong>Availability:</strong> ${esc(note)}</div></section>`);
  }
  function safety() {
    return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Kindness first</span><h1>Safety centre</h1><p>Your comfort and boundaries matter.</p></div></header><div class="safety-grid"><section class="card panel"><span class="safety-number">01</span><h2>Block someone</h2><p>Use <strong>Block</strong> on a Discover profile to submit a block to the connected API. Blocked profiles are excluded by the discovery service.</p></section><section class="card panel"><span class="safety-number">02</span><h2>Report a profile</h2><p>Use <strong>Report</strong> on a Discover profile to submit a reason and optional details to the API. A submission is not a promise of human review or a response.</p></section><section class="card panel safety-wide"><span class="eyebrow">Be thoughtful online</span><h2>Keep your boundaries</h2><p>Take time before sharing personal contact, financial, or location details. Meet in a public place and tell someone you trust. If you feel unsafe or believe there is immediate danger, contact local emergency services.</p><p class="muted">Reports and blocks are connected features. 24/7 response, emergency assistance, identity verification, and a staffed moderation workflow are not currently available through this frontend.</p><a class="btn btn-primary" href="discover.html">Go to Discover</a></section></div>`);
  }
  function privacy() {
    if (!connected()) return apiGate('Privacy and account');
    if (!state.user) return authRequired('Privacy', 'Sign in to manage or delete your account.');
    return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Your data, your say</span><h1>Privacy & account</h1><p>Manage your account with clear, deliberate controls.</p></div></header><section class="card form-panel"><span class="eyebrow">Delete your account</span><h2>Ready to leave KindMeet?</h2><p>Deletion is sent to the connected API and deactivates your account. This action cannot be undone from this page.</p><button class="btn btn-danger" type="button" data-action="delete-account">Delete my account</button><p class="field-help">Export, retention, and third-party deletion workflows are not provided here.</p></section><section class="card form-panel"><span class="eyebrow">Session</span><h2>Sign out</h2><p>Clear this session and its refresh cookie.</p><button class="btn btn-outline" type="button" data-action="logout">Sign out</button></section>`);
  }
  function gated(title, feature, details) { return infoPage(title, feature, details, 'This capability is not enabled because the required provider or service is not configured. No purchase, verification, upload, or action will be simulated.'); }
  async function renderPage() {
    const renderers = {
      home, login: () => authForm('login'), register: () => authForm('register'), discover, likes, matches, messages, profile: profilePage, settings, privacy, safety,
      premium: () => gated('Premium is not available yet', 'Premium', 'Subscription plans and paid features are not backed by a payment provider yet.'),
      verification: () => gated('Verification is not available yet', 'Trust, thoughtfully', 'Identity checks require a configured verification provider. No badge or verification state is shown.'),
      community: () => gated('Communities are not available yet', 'Find your people', 'Community publishing and moderation services are not configured.'),
      events: () => gated('Events are not available yet', 'Meet in the real world', 'Event publishing, moderation, and notification services are not configured.'),
      admin: () => gated('Admin access is restricted', 'Operations', 'Moderation workflows and authenticated staff controls are not available in this frontend.'),
    };
    setMain(await (renderers[page] || renderers.home)());
    const authFormNode = $('#auth-form'); if (authFormNode) authFormNode.addEventListener('submit', onAuthSubmit);
    const profileForm = $('#profile-form'); if (profileForm) profileForm.addEventListener('submit', saveProfile);
    const prefsForm = $('#preferences-form'); if (prefsForm) prefsForm.addEventListener('submit', savePreferences);
    const messageForm = $('#message-form'); if (messageForm) messageForm.addEventListener('submit', sendMessage);
  }
  async function onAuthSubmit(event) {
    event.preventDefault(); const form = event.currentTarget; const status = $('[data-status]', form); const button = $('button[type="submit"]', form); status.textContent = '';
    if (!form.reportValidity()) return;
    button.disabled = true; button.textContent = 'Please wait…';
    try { await submitAuth(new FormData(form)); }
    catch (error) { status.textContent = error.message === 'API_NOT_CONNECTED' ? 'The KindMeet API is not connected. No local sign-in is available.' : messageFor(error); status.className = 'form-status error-text'; button.disabled = false; button.textContent = button.dataset.label; }
  }
  async function logout() {
    try { if (state.accessToken) await api('/api/auth/logout', { method: 'POST', body: '{}' }); } catch { /* clear local session even if API is unreachable */ }
    state.user = null; state.accessToken = null; location.href = 'index.html';
  }
  function toggleTheme() {
    state.theme = state.theme === 'dark' ? 'light' : 'dark'; localStorage.setItem('kindmeet_theme', state.theme); document.documentElement.dataset.theme = state.theme;
    const button = $('[data-action="theme"]'); if (button) { button.setAttribute('aria-label', `Switch to ${state.theme === 'dark' ? 'light' : 'dark'} mode`); button.textContent = state.theme === 'dark' ? '☼' : '◐'; }
    toast(`${state.theme === 'dark' ? 'Dark' : 'Light'} mode enabled.`);
  }
  async function performSwipe(button) {
    const id = button.dataset.id; const type = button.dataset.type; button.disabled = true;
    try { const result = await api('/api/discover/swipes', { method: 'POST', body: JSON.stringify({ targetUserId: id, type }) }); button.closest('.profile-card')?.remove(); if (result.match) toast('It’s a match. Your conversation is ready.', 'success'); else toast(type === 'PASS' ? 'Profile passed.' : type === 'SUPERLIKE' ? 'Super Like sent.' : 'Like sent.', 'success'); if (!$('.profile-card')) $('#main-content .profile-grid')?.replaceWith(document.createRange().createContextualFragment(empty('You’re all caught up for now', 'There are no more profiles to show right now.'))); }
    catch (error) { button.disabled = false; toast(messageFor(error), 'error'); }
  }
  async function reportProfile(button) {
    const reason = window.prompt(`Why are you reporting ${button.dataset.name || 'this profile'}? (Required, 3–80 characters)`); if (reason === null) return;
    const cleanReason = reason.trim(); if (cleanReason.length < 3 || cleanReason.length > 80) { toast('Enter a reason between 3 and 80 characters.', 'error'); return; }
    const details = window.prompt('Optional additional details (up to 1,000 characters):') || '';
    if (details.length > 1000) { toast('Details must be 1,000 characters or fewer.', 'error'); return; }
    try { await api('/api/discover/reports', { method: 'POST', body: JSON.stringify({ targetUserId: button.dataset.id, reason: cleanReason, ...(details.trim() ? { details: details.trim() } : {}) }) }); toast('Report submitted to the KindMeet service.', 'success'); }
    catch (error) { toast(messageFor(error), 'error'); }
  }
  async function blockProfile(button) {
    if (!window.confirm(`Block ${button.dataset.name || 'this profile'}? They will be excluded from discovery.`)) return;
    try { await api('/api/discover/blocks', { method: 'POST', body: JSON.stringify({ targetUserId: button.dataset.id }) }); button.closest('.profile-card')?.remove(); toast('Profile blocked.', 'success'); }
    catch (error) { toast(messageFor(error), 'error'); }
  }
  async function deleteAccount() {
    const confirmation = window.prompt('This cannot be undone. Type DELETE to permanently deactivate your account.'); if (confirmation !== 'DELETE') return;
    try { await api('/api/profile/me', { method: 'DELETE' }); try { await api('/api/auth/logout', { method: 'POST', body: '{}' }); } catch {} state.accessToken = null; state.user = null; toast('Your account deletion request was completed.'); setTimeout(() => { location.href = 'index.html'; }, 1200); }
    catch (error) { toast(messageFor(error), 'error'); }
  }
  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]'); if (!button) return;
    switch (button.dataset.action) {
      case 'theme': toggleTheme(); break;
      case 'logout': logout(); break;
      case 'reload': renderPage(); break;
      case 'swipe': performSwipe(button); break;
      case 'report': reportProfile(button); break;
      case 'block': blockProfile(button); break;
      case 'delete-account': deleteAccount(); break;
      case 'select-conversation': location.href = `messages.html?conversation=${encodeURIComponent(button.dataset.id)}`; break;
    }
  });
  document.documentElement.dataset.theme = state.theme;
  $('#app').innerHTML = `<main id="main-content" class="page"><div class="loading-state" role="status"><span class="spinner" aria-hidden="true"></span>Loading your KindMeet experience…</div></main>`;
  (async () => { await restoreSession(); await renderPage(); })().catch((error) => { setMain(shellPage(`<section class="card panel error-panel"><h1>Something went wrong</h1><p>${esc(messageFor(error))}</p><button class="btn btn-primary" data-action="reload">Try again</button></section>`)); });
})();
