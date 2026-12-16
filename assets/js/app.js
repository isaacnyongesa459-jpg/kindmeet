(() => {
  'use strict';

  const STORAGE_KEY = 'kindmeet_preview_state_v1';
  const THEME_KEY = 'kindmeet_theme';
  const now = () => Date.now();
  const notificationFixtures = [
    { id: 'notice-like', kind: 'Like', title: 'A thoughtful hello', body: 'Maya left a fictional sample like.', minutesAgo: 18 },
    { id: 'notice-message', kind: 'Message', title: 'A new conversation idea', body: 'Eli has a scripted sample reply waiting in Messages.', minutesAgo: 84 },
    { id: 'notice-recommendation', kind: 'Pick', title: 'Today’s kindred pick', body: 'Amina is a fictional profile in your sample discovery feed.', minutesAgo: 210 },
    { id: 'notice-plan', kind: 'Plans', title: 'Explore your local plan options', body: 'Compare preview tiers. No payment details are requested.', minutesAgo: 420 },
  ];
  const freshDefaults = () => ({
    account: null,
    swipes: {},
    blocked: [],
    reports: [],
    incoming: ['sample-maya', 'sample-eli', 'sample-amina', 'sample-noah', 'sample-zuri'],
    matches: [],
    messages: {},
    notifications: null,
    notificationSettings: { matches: true, likes: true, messages: true, reminders: false },
    preferences: { minAge: 18, maxAge: 99, countries: [], intention: '', interests: [], sampleCity: '' },
    plan: 'free',
    joined: [],
    onboarding: { step: 0, completed: false },
    datingControls: { paused: false, incognito: false, travelCity: '', favorites: [], lastSwipe: null },
    stories: [],
    storiesSeen: [],
    promptResponses: {},
    pollVotes: {},
    communityMemberships: [],
    eventRsvps: {},
    savedEvents: [],
    musicPreference: '',
    doubleDate: false,
    aiDemo: { dismissedRecommendationIds: [], appliedBioSuggestion: '' },
    checkoutSimulation: { status: 'idle', selectedPlan: 'free' },
    adminDemo: { reportStatus: {}, hiddenSampleIds: [], verificationStatus: {}, contentStatus: {}, notificationStatus: {}, settings: { communityGuidelines: true, demoNotifications: true } },
  });

  function loadStoredPreview() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {}; }
    catch { return {}; }
  }
  function normalizePreview(saved) {
    const base = freshDefaults();
    const merged = Object.assign(base, saved && typeof saved === 'object' ? saved : {});
    merged.preferences = Object.assign({}, base.preferences, saved?.preferences || {});
    merged.notificationSettings = Object.assign({}, base.notificationSettings, saved?.notificationSettings || {});
    merged.notifications = Array.isArray(saved?.notifications) ? saved.notifications.filter((item) => item && typeof item === 'object') : null;
    for (const key of ['countries', 'interests']) if (!Array.isArray(merged.preferences[key])) merged.preferences[key] = String(merged.preferences[key] || '').split(',').map((item) => item.trim()).filter(Boolean);
    merged.onboarding = Object.assign({}, base.onboarding, saved?.onboarding || {});
    merged.datingControls = Object.assign({}, base.datingControls, saved?.datingControls || {});
    merged.aiDemo = Object.assign({}, base.aiDemo, saved?.aiDemo || {});
    merged.checkoutSimulation = Object.assign({}, base.checkoutSimulation, saved?.checkoutSimulation || {});
    merged.adminDemo = Object.assign({}, base.adminDemo, saved?.adminDemo || {});
    merged.adminDemo.settings = Object.assign({}, base.adminDemo.settings, saved?.adminDemo?.settings || {});
    for (const key of ['reportStatus', 'verificationStatus', 'contentStatus', 'notificationStatus']) {
      if (!merged.adminDemo[key] || typeof merged.adminDemo[key] !== 'object' || Array.isArray(merged.adminDemo[key])) merged.adminDemo[key] = {};
    }
    if (!Array.isArray(merged.adminDemo.hiddenSampleIds)) merged.adminDemo.hiddenSampleIds = [];
    if (!['idle', 'review', 'completed', 'cancelled'].includes(merged.checkoutSimulation.status)) merged.checkoutSimulation.status = 'idle';
    if (!['free', 'premium', 'vip'].includes(merged.checkoutSimulation.selectedPlan)) merged.checkoutSimulation.selectedPlan = 'free';
    if (merged.account && typeof merged.account === 'object') {
      merged.account.profile = Object.assign({ displayName: 'Preview member', age: 30, city: 'Local', country: '', bio: '', intention: '', interests: [], music: '', photoIndex: 0, promptAnswer: '', introScript: '', isDiscoverable: true }, merged.account.profile || {});
      if (!Array.isArray(merged.account.profile.interests)) merged.account.profile.interests = String(merged.account.profile.interests || '').split(',').map((item) => item.trim()).filter(Boolean);
    } else merged.account = null;
    for (const key of ['blocked', 'reports', 'incoming', 'matches', 'joined', 'stories', 'storiesSeen', 'communityMemberships', 'savedEvents']) {
      if (!Array.isArray(merged[key])) merged[key] = [];
    }
    const legacyGroups = { 'Slow mornings club': 'group-books', 'Weekend nature notes': 'group-nature', 'KindMeet music circle': 'group-music' };
    const legacyEvents = { 'Sample book café afternoon': 'event-books', 'Sample garden stroll': 'event-garden' };
    merged.communityMemberships = [...new Set([...merged.communityMemberships, ...merged.joined.map((item) => legacyGroups[item] || (String(item).startsWith('group-') ? item : null)).filter(Boolean)])];
    merged.savedEvents = [...new Set([...merged.savedEvents, ...merged.joined.map((item) => legacyEvents[item] || (String(item).startsWith('event-') ? item : null)).filter(Boolean)])];
    for (const key of ['swipes', 'messages', 'promptResponses', 'pollVotes', 'eventRsvps']) {
      if (!merged[key] || typeof merged[key] !== 'object' || Array.isArray(merged[key])) merged[key] = {};
    }
    for (const key of Object.keys(merged.messages)) if (!Array.isArray(merged.messages[key])) merged.messages[key] = [];
    for (const key of ['dismissedRecommendationIds', 'favorites', 'hiddenSampleIds']) {
      const group = key === 'dismissedRecommendationIds' ? merged.aiDemo : key === 'favorites' ? merged.datingControls : merged.adminDemo;
      if (!Array.isArray(group[key])) group[key] = [];
    }
    const plans = ['free', 'premium', 'vip'];
    const legacy = String(merged.plan || '').toLowerCase();
    merged.plan = plans.includes(legacy) ? legacy : legacy.includes('kindred') || legacy.includes('vip') ? 'vip' : legacy.includes('plus') || legacy.includes('premium') ? 'premium' : 'free';
    merged.stories = merged.stories.filter((story) => story && story.createdAt && (now() - Date.parse(story.createdAt) < 24 * 60 * 60 * 1000));
    if (!merged.stories.length && !Array.isArray(saved?.stories)) {
      merged.stories = sampleStories.map((story) => ({ ...story, createdAt: new Date(now() - story.hoursAgo * 60 * 60 * 1000).toISOString(), sample: true }));
    }
    if (!merged.notifications) merged.notifications = notificationFixtures.map((item) => ({ ...item, read: false, createdAt: new Date(now() - item.minutesAgo * 60000).toISOString() }));
    return merged;
  }
  const sampleStories = [
    { id: 'story-maya', authorId: 'sample-maya', body: 'A little Sunday bookshop wander, then chai with a friend.', hoursAgo: 2 },
    { id: 'story-eli', authorId: 'sample-eli', body: 'Found a new corner café and an excellent playlist.', hoursAgo: 7 },
    { id: 'story-amina', authorId: 'sample-amina', body: 'Garden colors that made the whole afternoon softer.', hoursAgo: 12 },
  ];

  const preview = normalizePreview(loadStoredPreview());
  const state = { user: preview.account || null, theme: localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light', adminSearch: '' };
  const samples = [
    { id: 'sample-maya', profile: { displayName: 'Maya (sample)', age: 29, city: 'Nairobi', country: 'Kenya', intention: 'Looking for thoughtful conversation', bio: 'I love weekend walks, independent bookstores, and trying a new recipe with friends.', interests: ['Books', 'Nature', 'Cooking'], photo: 'assets/images/sample-maya.jpg', music: 'Afro-soul · mellow jazz', prompt: 'A small thing that makes my day', answer: 'A sunny seat in a bookshop café.' } },
    { id: 'sample-eli', profile: { displayName: 'Eli (sample)', age: 34, city: 'Accra', country: 'Ghana', intention: 'Open to a meaningful connection', bio: 'A fictional profile for exploring KindMeet Preview. Enjoys live music and long café chats.', interests: ['Music', 'Coffee', 'Art'], photo: 'assets/images/sample-eli.jpg', music: 'Highlife · live jazz', prompt: 'I will always make time for', answer: 'A friend, good music, and one more song.' } },
    { id: 'sample-amina', profile: { displayName: 'Amina (sample)', age: 27, city: 'Kigali', country: 'Rwanda', intention: 'Meeting kind, curious people', bio: 'Entirely synthetic sample profile. Favorite topics: gardens, travel stories, and good food.', interests: ['Gardening', 'Travel', 'Food'], photo: 'assets/images/sample-amina.jpg', music: 'Acoustic · East African pop', prompt: 'My ideal slow Saturday', answer: 'A garden visit, fresh fruit, and a long catch-up.' } },
    { id: 'sample-noah', profile: { displayName: 'Noah (sample)', age: 38, city: 'Kampala', country: 'Uganda', intention: 'Here for genuine connection', bio: 'A made-up character in this local Preview. Likes cycling, films, and learning languages.', interests: ['Cycling', 'Film', 'Languages'], photo: 'assets/images/sample-noah.jpg', music: 'Indie · acoustic folk', prompt: 'A skill I would love to learn', answer: 'How to make the perfect hand-pulled noodles.' } },
  ];
  const extraSampleNames = ['Zuri', 'Malik', 'Nia', 'Kofi', 'Laila', 'Tariq', 'Asha', 'Samira', 'Amari', 'Imani', 'Jabari', 'Miriam', 'Tendai', 'Kwame', 'Sana', 'Idris', 'Nuru', 'Ayo', 'Leila', 'Tinashe', 'Farah', 'Neo', 'Dalia', 'Enzo', 'Wanjiku', 'Musa', 'Amara', 'Theo'];
  const extraPlaces = [
    ['Entebbe', 'Uganda'], ['Dar es Salaam', 'Tanzania'], ['Addis Ababa', 'Ethiopia'], ['Lagos', 'Nigeria'],
    ['Cape Town', 'South Africa'], ['Lusaka', 'Zambia'], ['Maputo', 'Mozambique'], ['Dakar', 'Senegal'],
    ['Stone Town', 'Tanzania'], ['Kumasi', 'Ghana'], ['Mombasa', 'Kenya'], ['Harare', 'Zimbabwe'],
    ['Abuja', 'Nigeria'], ['Arusha', 'Tanzania'], ['Windhoek', 'Namibia'], ['London', 'United Kingdom'],
  ];
  const interestSets = [
    ['Photography', 'Ocean swims', 'Cooking'], ['Design', 'Football', 'Travel'], ['Poetry', 'Hiking', 'Tea'],
    ['Jazz', 'Gardening', 'Museums'], ['Running', 'Films', 'Street food'], ['Books', 'Dance', 'Nature'],
    ['Architecture', 'Music', 'Cycling'], ['Art', 'Languages', 'Coffee'],
  ];
  const intentSamples = ['Looking for a meaningful connection', 'Open to a kind first conversation', 'Hoping to meet someone curious', 'Here for intentional dating'];
  const portraitPaths = ['assets/images/sample-maya.jpg', 'assets/images/sample-eli.jpg', 'assets/images/sample-amina.jpg', 'assets/images/sample-noah.jpg'];
  for (let i = 0; i < extraSampleNames.length; i += 1) {
    const displayName = extraSampleNames[i]; const [city, country] = extraPlaces[i % extraPlaces.length]; const interests = interestSets[i % interestSets.length];
    samples.push({ id: `sample-${displayName.toLowerCase()}`, profile: {
      displayName: `${displayName} (sample)`, age: 24 + ((i * 7) % 17), city, country,
      gender: ['Woman', 'Man', 'Non-binary'][i % 3], lookingFor: ['Everyone', 'Women', 'Men'][i % 3],
      intention: intentSamples[i % intentSamples.length],
      bio: `${displayName} is a fictional KindMeet profile who enjoys ${interests.slice(0, 2).join(' and ').toLowerCase()} and unhurried conversation.`,
      interests: [...interests],
      music: ['Afro-soul · mellow jazz', 'Live highlife · acoustic', 'Indie pop · easy listening', 'Jazz · weekend playlists'][i % 4],
      prompt: ['A perfect Sunday looks like', 'I feel most at home when', 'A small thing I love', 'A conversation I never tire of'][i % 4],
      answer: ['A slow breakfast and a new walking route.', 'Friends, good food, and a playlist to share.', 'Finding a quiet café with a window seat.', 'Learning how someone sees the world.'][i % 4],
    } });
  }
  const sampleCities = [...new Set(samples.map((person) => person.profile.city))];
  const eventFixtures = [
    { id: 'event-books', name: 'Sample book café afternoon', city: 'Nairobi', date: 'Saturday · 3:00 PM', detail: 'A fictional small-group conversation around favorite books and new cafés.', group: 'Slow mornings club' },
    { id: 'event-garden', name: 'Sample garden stroll', city: 'Accra', date: 'Sunday · 10:00 AM', detail: 'A made-up outdoor walk with gentle conversation prompts.', group: 'Weekend nature notes' },
    { id: 'event-music', name: 'Sample listening lounge', city: 'Kigali', date: 'Friday · 6:30 PM', detail: 'A fictional playlist exchange and cozy music-chat meetup.', group: 'KindMeet music circle' },
  ];
  const pollFixtures = [
    { id: 'poll-weekend', question: 'A lovely first-date pace?', options: ['A relaxed coffee', 'A walk somewhere green', 'A shared meal'] },
    { id: 'poll-music', question: 'Choose the mood for a sample listening party', options: ['Acoustic calm', 'Live jazz', 'Upbeat Afropop'] },
  ];
  const adminUsers = samples.map((person, index) => ({ ...person, plan: ['free', 'premium', 'free', 'vip'][index], status: ['Active demo', 'Active demo', 'New sample', 'Active demo'][index] }));
  const syntheticReports = [
    { id: 'fixture-report-1', target: 'sample-eli', reason: 'Example: duplicate sample profile', status: 'Pending sample review' },
    { id: 'fixture-report-2', target: 'sample-noah', reason: 'Example: fictional content concern', status: 'Pending sample review' },
  ];
  const syntheticContent = [
    { id: 'content-1', title: 'Sample prompt: a perfect weekend', kind: 'Profile prompt' },
    { id: 'content-2', title: 'Sample group post: favorite books', kind: 'Community post' },
    { id: 'content-3', title: 'Sample event description', kind: 'Event listing' },
  ];
  const syntheticNotifications = [
    { id: 'notification-1', title: 'Sample match notice', kind: 'In-app example' },
    { id: 'notification-2', title: 'Sample event reminder', kind: 'Preview only' },
  ];
  const page = document.body.dataset.page || 'home';
  const $ = (selector, root = document) => root.querySelector(selector);
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const route = (file) => page === 'admin' ? `../${file}` : file;
  const adminRoute = () => page === 'admin' ? 'index.html' : 'admin/index.html';
  const profileName = (person) => person?.profile?.displayName || 'KindMeet sample';
  const sampleById = (id) => samples.find((person) => person.id === id);
  const unreadNotifications = () => preview.notifications.filter((item) => !item.read).length;
  const photoFor = (person) => {
    if (person?.profile?.photo) return route(person.profile.photo);
    const name = profileName(person); const seed = [...name].reduce((sum, char) => sum + char.charCodeAt(0), 0);
    const backgrounds = ['#e8e7f1', '#f2e5dc', '#dcebe4', '#f3e8c9', '#dce8f1', '#efdfeb'];
    const skins = ['#8b5b42', '#a96f50', '#c78e68', '#6f493c', '#d2a27b', '#895e4d'];
    const hairs = ['#302723', '#493329', '#241e20', '#5a4633', '#34282c', '#242b29'];
    const bg = backgrounds[seed % backgrounds.length], skin = skins[seed % skins.length], hair = hairs[(seed * 3) % hairs.length];
    const art = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 500"><rect width="400" height="500" fill="${bg}"/><circle cx="200" cy="210" r="168" fill="#ffffff" opacity=".24"/><path d="M46 500c12-108 64-161 154-161s143 53 154 161" fill="${['#bd715c','#607d6b','#8f708c','#c49752'][seed % 4]}"/><ellipse cx="200" cy="219" rx="91" ry="117" fill="${skin}"/><path d="M109 211c-15-105 39-151 96-151 69 0 111 50 87 157-17-49-31-76-57-93-32 30-69 47-126 43z" fill="${hair}"/><path d="M163 225h1m71 0h1" stroke="#302723" stroke-width="10" stroke-linecap="round"/><path d="M179 280q22 18 43 0" fill="none" stroke="#6d3e37" stroke-width="6" stroke-linecap="round"/><circle cx="318" cy="91" r="27" fill="#ffffff" opacity=".55"/></svg>`;
    return `data:image/svg+xml,${encodeURIComponent(art)}`;
  };
  function addLocalNotification(kind, title, body) {
    const setting = kind.toLowerCase().includes('message') ? 'messages' : kind.toLowerCase().includes('like') ? 'likes' : kind.toLowerCase().includes('match') ? 'matches' : 'reminders';
    if (!preview.notificationSettings[setting]) return;
    preview.notifications.unshift({ id: `notice-local-${Date.now()}`, kind, title, body, read: false, createdAt: new Date().toISOString(), local: true });
  }
  const previewMatches = () => preview.matches.map(sampleById).filter(Boolean).filter((person) => !preview.blocked.includes(person.id));
  const convoId = (id) => `preview-${id}`;
  const go = (url) => { location.href = url; };
  const planLabel = (plan) => ({ free: 'Free', premium: 'Premium', vip: 'VIP' }[plan] || 'Free');
  const compatibility = (person) => {
    const mine = state.user?.profile?.interests || [];
    const shared = (person.profile.interests || []).filter((item) => mine.some((mineItem) => mineItem.toLowerCase() === item.toLowerCase()));
    return { score: Math.min(96, 72 + shared.length * 7), shared };
  };
  const showToast = (text, kind = '') => {
    const node = document.createElement('div'); node.className = `toast ${kind}`; node.setAttribute('role', 'status'); node.textContent = text; document.body.appendChild(node); window.setTimeout(() => node.remove(), 3600);
  };
  const savePreview = () => { preview.account = state.user; localStorage.setItem(STORAGE_KEY, JSON.stringify(preview)); };
  const sampleBadge = (label = 'Fictional sample') => `<span class="sample-label">${esc(label)}</span>`;

  function layout(content, active = '') {
    const guest = ['home', 'login', 'register'].includes(page) && !state.user;
    const links = [['Discover', 'discover.html', 'discover'], ['Likes', 'likes.html', 'likes'], ['Matches', 'matches.html', 'matches'], ['Messages', 'messages.html', 'messages'], ['Community', 'community.html', 'community']];
    const more = [['Events', 'events.html'], ['Video dating', 'video-dating.html'], ['Notifications', 'notifications.html'], ['My profile', 'profile.html'], ['Plans', 'premium.html'], ['Settings', 'settings.html'], ['Help centre', 'help.html'], ['Safety', 'safety.html'], ['Admin Preview', adminRoute()]];
    const href = (file) => file === adminRoute() ? file : route(file);
    return `<div class="shell"><aside class="preview-banner" role="status"><strong>Preview demo</strong> · Sample people, profiles, messages, status and transactions are simulated locally. No real accounts, uploads, payments, identity checks or service actions.</aside><div class="pwa-status" data-pwa-status><span data-connectivity role="status">Checking connection…</span><span class="pwa-actions"><button class="btn btn-primary btn-small" type="button" data-action="install-app" hidden>Install app</button><a href="${href('help.html')}#install">Install help</a></span></div><a class="skip-link" href="#main-content">Skip to content</a><header class="topbar"><a class="brand" href="${route('index.html')}" aria-label="KindMeet home">kind<span>meet</span><i class="brand-mark" aria-hidden="true">✦</i></a><nav class="nav" aria-label="Main navigation">${links.map(([label, file, key]) => `<a class="${active === key ? 'active' : ''}" ${active === key ? 'aria-current="page"' : ''} href="${href(file)}">${label}</a>`).join('')}<a href="${href('notifications.html')}">Notifications${unreadNotifications() ? ` <span class="notification-count">${unreadNotifications()}</span>` : ''}</a><details class="nav-more"><summary>More</summary><div class="nav-popover">${more.map(([label, file]) => `<a href="${href(file)}">${label}</a>`).join('')}</div></details></nav><div class="top-actions"><button class="theme-toggle" type="button" data-action="theme" aria-label="Switch to ${state.theme === 'dark' ? 'light' : 'dark'} mode" title="Toggle color theme">${state.theme === 'dark' ? '☼' : '◐'}</button>${state.user ? `<a class="btn btn-soft profile-shortcut" href="${route('profile.html')}">My profile</a><button class="btn btn-outline logout-button" type="button" data-action="logout">Sign out</button>` : `<a class="btn btn-outline" href="${route('login.html')}">Sign in</a>${!guest ? `<a class="btn btn-primary" href="${route('register.html')}">Join KindMeet</a>` : ''}`}</div></header>${state.user ? `<nav class="mobile-nav" aria-label="Mobile navigation">${links.slice(0, 4).map(([label, file, key]) => `<a class="${active === key ? 'active' : ''}" href="${href(file)}"><span aria-hidden="true">${{ discover: '⌕', likes: '♡', matches: '✦', messages: '◌' }[key]}</span>${label}</a>`).join('')}<details class="mobile-more"><summary><span aria-hidden="true">•••</span>More</summary><div>${more.map(([label, file]) => `<a href="${href(file)}">${label}</a>`).join('')}</div></details></nav>` : ''}${content}<footer class="footer"><a class="brand footer-brand" href="${route('index.html')}">kind<span>meet</span></a><span>Meet with intention. Be kind, stay safe. · Local demo only.</span><nav aria-label="Footer"><a href="${route('community.html')}">Community</a><a href="${route('events.html')}">Events</a><a href="${route('video-dating.html')}">Video dating</a><a href="${route('notifications.html')}">Notifications</a><a href="${route('help.html')}">Help</a><a href="${route('terms.html')}">Terms</a><a href="${route('premium.html')}">Plans</a><a href="${route('safety.html')}">Safety</a><a href="${route('privacy.html')}">Privacy</a><a href="${route('settings.html')}">Settings</a><a href="${adminRoute()}">Admin Preview</a></nav></footer></div>`;
  }
  const shellPage = (body, active = '') => layout(`<main id="main-content" class="page">${body}</main>`, active);
  const empty = (title, text, action = '') => `<section class="empty-state card panel"><span class="empty-icon" aria-hidden="true">✦</span><h2>${esc(title)}</h2><p>${esc(text)}</p>${action}</section>`;
  function authRequired(title, copy) { return shellPage(`<header class="section-heading"><span class="eyebrow">${esc(title)}</span><h1>Your account, your connections.</h1></header>${empty('Sign in to continue', copy, `<a class="btn btn-primary" href="${route('login.html')}">Sign in</a>`)}`); }

  function home() {
    return layout(`<main id="main-content" class="page hero"><section class="hero-copy"><div class="eyebrow"><span class="eyebrow-dot"></span> A more intentional way to meet</div><h1>Connection,<br><em>with kindness.</em></h1><p>Explore an interactive local demo with fictional profiles, thoughtful prompts, sample stories and simulated conversations. Build a profile that feels like you, set your pace, and discover how the KindMeet experience could work.</p><div class="hero-actions"><a class="btn btn-primary btn-large" href="${route('register.html')}">Create your account <span aria-hidden="true">→</span></a><a class="btn btn-outline btn-large" href="${route('login.html')}">I already have an account</a></div><div class="hero-trust"><span class="trust-icon">✓</span><span>Local demo · Fictional profiles · No real payments</span></div><div class="inline-actions home-install"><button class="btn btn-soft" data-action="install-app" type="button" hidden>Install KindMeet</button><a class="btn btn-outline" href="${route('help.html')}#install">How to add to your home screen</a></div></section><aside class="hero-visual" aria-label="KindMeet values"><div class="hero-orbit orbit-one"></div><div class="hero-orbit orbit-two"></div><div class="hero-card"><span class="hero-card-spark">✦</span><div class="hero-card-art"><div class="art-sun"></div><div class="art-hill hill-one"></div><div class="art-hill hill-two"></div><div class="art-flower">✿</div></div><div class="hero-card-caption"><span class="eyebrow">The KindMeet promise</span><p>Fictional samples.<br><strong>Room to be yourself.</strong></p></div></div><div class="floating-note"><span class="floating-note-icon">♡</span><span>Lead with<br><strong>kindness</strong></span></div><span class="visual-caption">A thoughtful space to begin again.</span></aside></main><section class="page home-values"><div><span class="eyebrow">Made for meaningful connection</span><h2>Less performance.<br>More presence.</h2></div><p>Explore local-only profiles, discovery, likes, matches, messaging, community groups, events, profile helpers and simulated plans. Every person, status, transaction and interaction is fictional and stays in this browser.</p></section>`);
  }
  function authForm(type) {
    const registering = type === 'register';
    const registerFields = registering ? `<div class="form-row"><div><label class="form-label" for="displayName">Display name</label><input class="input" id="displayName" name="displayName" autocomplete="nickname"></div><div><p class="field-help">Profile details are optional in this local demo.</p></div></div><div class="form-row"><div><label class="form-label" for="country">Country</label><input class="input" id="country" name="country" autocomplete="country-name"></div><div><label class="form-label" for="city">City</label><input class="input" id="city" name="city" autocomplete="address-level2"></div></div>` : '';
    return layout(`<main id="main-content" class="page auth-page"><section class="auth-intro"><span class="eyebrow">${registering ? 'Your next chapter' : 'Welcome back'}</span><h1>${registering ? 'Come as you are.' : 'Good to see you.'}</h1><p>${registering ? 'Start with the basics. Continue to an optional profile setup you can skip or revisit.' : 'Sign in locally to pick up your Preview.'}</p><p class="notice">Demo only — any input, including blank fields, is accepted. No credentials are saved.</p><div class="auth-note"><span aria-hidden="true">✦</span><span>Entries stay in this browser. No account lookup occurs; passwords are never stored or transmitted.</span></div></section><section class="auth card"><form id="auth-form" novalidate><div class="auth-form-heading"><span class="eyebrow">${registering ? 'Create an account' : 'Member sign in'}</span><h2>${registering ? 'A good place to start' : 'Your account'}</h2></div><label class="form-label" for="email">Sign-in text</label><input class="input" id="email" name="email" type="text" autocomplete="off"><label class="form-label" for="password">Password (any text)</label><input class="input" id="password" name="password" type="password" autocomplete="off">${registerFields}<button class="btn btn-primary full btn-large" type="submit" data-label="${registering ? 'Create my account' : 'Sign in'}">${registering ? 'Create my account' : 'Sign in'} <span aria-hidden="true">→</span></button><div class="form-status" data-status role="status" aria-live="polite">Demo only: details stay local; password is not stored.</div></form><p class="auth-switch">${registering ? 'Already have an account?' : 'New to KindMeet?'} <a href="${route(registering ? 'login.html' : 'register.html')}">${registering ? 'Sign in' : 'Create an account'}</a></p></section></main>`);
  }
  function submitAuth(form) {
    const registering = page === 'register';
    const profile = {
      displayName: registering ? form.elements.displayName.value.trim() : 'Preview member',
      age: 30,
      city: registering ? (form.elements.city.value.trim() || 'Local') : 'Local',
      country: registering ? form.elements.country.value.trim() : '',
      bio: '', intention: '', interests: [], music: '', photoIndex: 0, promptAnswer: '', introScript: '', isDiscoverable: true,
    };
    // Sign-in text and password are intentionally ignored, never saved, and never transmitted.
    state.user = { id: `local-${Date.now()}`, profile };
    if (registering) preview.onboarding = { step: 0, completed: false };
    savePreview(); go(registering ? 'onboarding.html' : 'discover.html');
  }

  function personLabel(person) { return `${esc(profileName(person))}, ${esc(person.profile.age)}`; }
  function profileCard(person, mode = 'discover') {
    const id = esc(person.id); const profile = person.profile; const name = esc(profileName(person));
    const place = [profile.city, profile.country].filter(Boolean).join(', ') || 'Sample location';
    const fit = compatibility(person);
    const liked = preview.datingControls.favorites.includes(person.id);
    return `<article class="profile-card card" data-profile-id="${id}"><div class="profile-photo"><img src="${esc(photoFor(person))}" alt="Fictional sample portrait or illustrated avatar" loading="lazy"><span class="online-pill">● Sample active · simulated</span><span class="premium-badge">${preview.plan === 'vip' ? 'VIP demo' : preview.plan === 'premium' ? 'Premium demo' : 'Sample'}</span><div class="profile-overlay"><h2>${personLabel(person)}</h2><span>${esc(place)}</span></div></div><div class="profile-body">${sampleBadge(person.profile.photo ? 'Fictional profile · bundled sample portrait' : 'Fictional profile · illustrated sample avatar')}<div class="compatibility-line"><strong>${fit.score}% match</strong><span>Illustrative score · ${fit.shared.length ? `shared: ${esc(fit.shared.slice(0, 2).join(', '))}` : 'sample interests'}</span></div>${profile.intention ? `<p class="profile-intention">${esc(profile.intention)}</p>` : ''}<p class="profile-bio">${esc(profile.bio)}</p><div class="interest-list" aria-label="Sample interests">${profile.interests.map((tag) => `<span class="tag">${esc(tag)}</span>`).join('')}</div><p class="profile-music">♫ ${esc(profile.music)}</p><p class="profile-prompt"><strong>${esc(profile.prompt)}</strong><br>“${esc(profile.answer)}”</p><div class="profile-actions">${mode === 'discover' ? `<button class="btn btn-soft" data-action="swipe" data-type="PASS" data-id="${id}" aria-label="Pass ${name}">Pass</button><button class="btn btn-super" data-action="swipe" data-type="SUPERLIKE" data-id="${id}">✦ Super Like</button><button class="btn btn-primary" data-action="swipe" data-type="LIKE" data-id="${id}">Like ♡</button>` : `<button class="btn btn-primary" data-action="swipe" data-type="LIKE" data-id="${id}">Like back ♡</button>`}<button class="btn btn-outline" data-action="favorite" data-id="${id}">${liked ? '♥ Saved' : '♡ Favorite'}</button></div><div class="profile-safety-actions"><button class="text-button" data-action="report" data-id="${id}" data-name="${name}">Report locally</button> · <button class="text-button" data-action="block" data-id="${id}" data-name="${name}">Hide sample</button></div></div></article>`;
  }
  function filterPeople() {
    const p = preview.preferences;
    return samples.filter((person) => {
      if (preview.swipes[person.id] || preview.blocked.includes(person.id) || preview.adminDemo.hiddenSampleIds.includes(person.id)) return false;
      if (person.profile.age < Number(p.minAge || 18) || person.profile.age > Number(p.maxAge || 99)) return false;
      if (p.countries?.length && !p.countries.some((country) => person.profile.country.toLowerCase().includes(country.toLowerCase()))) return false;
      const sampleCity = preview.datingControls.travelCity || p.sampleCity;
      if (sampleCity && person.profile.city !== sampleCity) return false;
      if (p.intention && !person.profile.intention.toLowerCase().includes(p.intention.toLowerCase())) return false;
      if (p.interests?.length && !p.interests.some((interest) => person.profile.interests.some((tag) => tag.toLowerCase().includes(interest.toLowerCase())))) return false;
      return true;
    });
  }
  function recommendationCard(person) {
    const fit = compatibility(person);
    const why = fit.shared.length ? `You both enjoy ${fit.shared.slice(0, 2).join(' and ')}.` : `A thoughtful sample profile in ${person.profile.city}.`;
    return `<article class="recommendation-card card"><img src="${esc(photoFor(person))}" alt="Fictional portrait of ${esc(profileName(person))}" loading="lazy"><div><span class="eyebrow">Daily pick · simulated</span><h3>${personLabel(person)}</h3><p>${esc(why)}</p><strong>${fit.score}% illustrative fit</strong><div class="inline-actions"><a class="btn btn-soft" href="${route('profile.html')}#visitors">Profile prompts</a><button class="btn btn-primary" data-action="swipe" data-type="LIKE" data-id="${esc(person.id)}">Like sample</button></div></div></article>`;
  }
  function discoveryFilters() {
    const p = preview.preferences;
    return `<details class="filter-panel card"><summary>Advanced discovery filters <span class="filter-hint">${filterPeople().length} sample profiles</span></summary><form id="discover-filter-form" class="filter-form"><div class="form-row"><div><label class="form-label" for="minAge">Min age</label><input class="input" type="number" name="minAge" id="minAge" min="18" max="99" value="${Number(p.minAge) || 18}"></div><div><label class="form-label" for="maxAge">Max age</label><input class="input" type="number" name="maxAge" id="maxAge" min="18" max="99" value="${Number(p.maxAge) || 99}"></div></div><div class="form-row"><div><label class="form-label" for="countries">Country contains</label><input class="input" name="countries" id="countries" value="${esc((p.countries || []).join(', '))}" placeholder="Kenya, Ghana"></div><div><label class="form-label" for="sampleCity">Sample city</label><select class="input" name="sampleCity" id="sampleCity"><option value="">Any fictional city</option>${sampleCities.map((city) => `<option value="${esc(city)}" ${p.sampleCity === city ? 'selected' : ''}>${esc(city)}</option>`).join('')}</select></div></div><div class="form-row"><div><label class="form-label" for="intention">Intention contains</label><input class="input" name="intention" id="intention" value="${esc(p.intention || '')}" placeholder="conversation"></div><div><label class="form-label" for="interests">Interests (any)</label><input class="input" name="interests" id="interests" value="${esc((p.interests || []).join(', '))}" placeholder="Music, Nature"></div></div><div class="form-actions"><button class="btn btn-primary" type="submit">Apply sample filters</button><button class="btn btn-outline" type="button" data-action="clear-filters">Clear filters</button><span class="form-status" data-status role="status"></span></div><small class="field-help">Sample city filters use fictional profile locations, not your device location.</small></form></details>`;
  }
  function discover() {
    if (!state.user) return shellPage(`<section class="section-heading"><span class="eyebrow">Discover</span><h1>Meet at your own pace.</h1></section>${empty('Sign in to explore the demo', 'Sign in locally to view fictional sample profiles.', `<a class="btn btn-primary" href="${route('login.html')}">Sign in</a>`)}`, 'discover');
    const people = filterPeople();
    const ctl = preview.datingControls;
    const picks = ctl.paused ? [] : filterPeople().filter((person) => !preview.aiDemo.dismissedRecommendationIds.includes(person.id)).sort((a, b) => compatibility(b).score - compatibility(a).score).slice(0, 2);
    const rewindLabel = ctl.lastSwipe ? 'Rewind last swipe' : 'No swipe to rewind';
    return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Local demo · fictional profiles</span><h1>Discover</h1><p>People, photos, locations, presence, compatibility and actions are sample simulations.</p></div><div class="inline-actions"><button class="btn btn-outline" data-action="rewind" ${ctl.lastSwipe ? '' : 'disabled title="Swipe a sample profile first"'}>↶ ${rewindLabel}</button><a class="btn btn-outline" href="${route('settings.html')}">Preferences →</a></div></header>${ctl.paused ? `<section class="notice pause-notice"><strong>Discovery paused locally.</strong> This changes only this browser’s demo display. <button class="text-button" data-action="toggle-pause">Resume sample discovery</button></section>` : ''}${discoveryFilters()}<section class="section-subhead"><div><span class="eyebrow">Your daily sample picks</span><h2>Recommended for you</h2><p>Predefined demo recommendations with illustrative fit notes; not connected AI.</p></div><button class="btn btn-soft" data-action="refresh-picks">Refresh sample picks</button></section><div class="recommendation-list">${picks.length ? picks.map(recommendationCard).join('') : '<p class="notice">No daily picks remain. Clear dismissed picks or explore the sample directory below.</p>'}</div><section class="discover-toolbar"><div><span class="eyebrow">${people.length} sample profiles</span><h2>Explore the community</h2></div><button class="btn btn-soft" data-action="toggle-pause">${ctl.paused ? 'Resume discovery' : 'Pause discovery'}</button></section>${ctl.paused ? empty('Discovery is paused', 'Resume local sample discovery to explore the fictional profiles.') : people.length ? `<div class="profile-grid">${people.map((person) => profileCard(person)).join('')}</div>` : empty('No samples match these filters', 'Try broadening your local preferences or clearing filters.', '<button class="btn btn-outline" data-action="clear-filters">Clear filters</button>')}<section class="card panel visitors-strip"><div><span class="eyebrow">Profile visitors · sample data</span><h2>Recently viewed your profile</h2><p>These fictional visitor examples are not real activity.</p></div><div class="visitor-row">${samples.slice(0, 3).map((person) => `<a class="visitor-chip" href="${route('profile.html')}#visitors"><img src="${esc(photoFor(person))}" alt=""><span>${esc(person.profile.displayName.split(' ')[0])}</span></a>`).join('')}</div></section>`, 'discover');
  }
  function likes() {
    if (!state.user) return authRequired('Likes', 'Sign in to view local demo activity.');
    const items = preview.incoming.filter((id) => !preview.swipes[id] && !preview.blocked.includes(id)).map(sampleById).filter(Boolean);
    return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Simulated incoming likes</span><h1>Likes</h1><p>All likes and sample activity are fictional and local.</p></div><a class="btn btn-outline" href="${route('premium.html')}">See plan demos →</a></header>${items.length ? `<div class="profile-grid">${items.map((person) => profileCard(person, 'like')).join('')}</div>` : empty('No incoming sample likes', 'Local demo likes appear here; they are not real accounts or activity.', `<a class="btn btn-primary" href="${route('discover.html')}">Explore samples</a>`)}`, 'likes');
  }
  function matches() {
    if (!state.user) return authRequired('Matches', 'Sign in to see simulated mutual connections.');
    const rows = previewMatches();
    const cards = rows.map((person) => `<a class="connection-card card" href="${route(`messages.html?conversation=${encodeURIComponent(convoId(person.id))}`)}"><div class="connection-photo"><img src="${esc(photoFor(person))}" alt=""></div><div><span class="eyebrow">Simulated mutual match · sample</span><h2>${esc(profileName(person))}</h2><p>${esc(person.profile.city)}, ${esc(person.profile.country)}</p><span class="text-link">Open local message thread →</span></div></a>`).join('');
    return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Local demo</span><h1>Matches</h1><p>Mutual actions are simulated in this browser only.</p></div></header>${rows.length ? `<div class="connection-list">${cards}</div>` : empty('No simulated matches yet', 'Like a fictional profile with an incoming sample like to create a local match.', `<a class="btn btn-primary" href="${route('discover.html')}">Go to Discover</a>`)}`, 'matches');
  }
  const seedConversations = {
    'sample-maya': [{ sender: 'theirs', body: 'Hi! I saw you enjoy the outdoors too. What is a favorite weekend walk?', seed: true }, { sender: 'me', body: 'The quieter garden paths, then a coffee stop.', seed: true }, { sender: 'theirs', body: 'That sounds lovely. I always bring a book for the café.', seed: true }],
    'sample-eli': [{ sender: 'theirs', body: 'Hello! What kind of live music have you been enjoying lately?', seed: true }, { sender: 'me', body: 'A little jazz and anything with a good groove.', seed: true }],
    'sample-amina': [{ sender: 'theirs', body: 'Your travel interests caught my eye. A place you would happily revisit?', seed: true }],
    'sample-noah': [{ sender: 'theirs', body: 'Hi there! What film would you recommend for a cozy evening?', seed: true }],
  };
  function renderMessage(message, id, index) {
    const mine = message.sender !== 'theirs';
    return `<div class="bubble ${mine ? 'mine' : 'theirs'}"><p>${esc(message.body)}</p><time>${message.seed ? 'Fictional sample conversation' : esc(new Date(message.createdAt || now()).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))} · ${mine ? 'local only' : 'scripted sample'}</time>${mine ? '<span class="read-receipt">Read · simulated</span>' : ''}<div class="message-actions"><button type="button" data-action="reaction" data-conversation="${esc(id)}" data-index="${index}" aria-label="Toggle heart reaction">${message.reaction === '♡' ? '♥' : '♡'}</button><button type="button" data-action="reaction" data-conversation="${esc(id)}" data-index="${index}" data-reaction="😂" aria-label="Toggle laughing reaction">${message.reaction === '😂' ? '😂' : '＋'}</button></div></div>`;
  }
  function messages() {
    if (!state.user) return authRequired('Messages', 'Sign in to view local simulated threads.');
    const people = previewMatches();
    if (!people.length) return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Simulated local threads</span><h1>Messages</h1></div></header>${empty('No local threads yet', 'Create a simulated mutual match with a fictional sample to open a local thread.', `<a class="btn btn-primary" href="${route('discover.html')}">Discover samples</a>`)}`, 'messages');
    const wanted = new URLSearchParams(location.search).get('conversation');
    const peer = people.find((person) => convoId(person.id) === wanted) || people[0];
    const id = convoId(peer.id); const stored = preview.messages[id] || [];
    const history = stored.length ? stored : (seedConversations[peer.id] || []);
    const list = people.map((person) => {
      const thread = preview.messages[convoId(person.id)] || seedConversations[person.id] || [];
      return `<a class="conversation-item ${person.id === peer.id ? 'selected' : ''}" href="${route(`messages.html?conversation=${encodeURIComponent(convoId(person.id))}`)}"><span class="avatar-wrap"><img class="avatar" src="${esc(photoFor(person))}" alt=""></span><span class="conversation-meta"><strong>${esc(profileName(person))}</strong><small>${esc(thread.slice(-1)[0]?.body || 'Open simulated thread')}</small></span></a>`;
    }).join('');
    return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Simulated local threads</span><h1>Messages</h1><p>Sample chats, replies, presence and read states are scripted; nothing is delivered.</p></div></header><section class="chat card"><aside class="chat-list" aria-label="Local threads"><h2>Sample threads</h2>${list}</aside><div class="chat-window"><div class="chat-person"><img class="avatar" src="${esc(photoFor(peer))}" alt=""><div><strong>${esc(profileName(peer))}</strong><small>Fictional sample · online status simulated</small></div><span class="online-chip">● Sample active</span></div><div class="chat-demo-note">Typing, read receipts and scripted replies below are simulations.</div><div class="bubbles" id="message-list" aria-live="polite">${history.map((message, index) => renderMessage(message, id, index)).join('')}<div class="typing-indicator" data-typing hidden>Sample typing · simulated…</div></div><div class="starter-bar"><span class="eyebrow">Conversation starters · predefined</span>${[`What made you smile this week?`, `Tell me about ${peer.profile.interests[0]}.`, 'What does a great weekend look like?'].map((text) => `<button class="starter-chip" data-action="starter" data-text="${esc(text)}">${esc(text)}</button>`).join('')}</div><div class="chat-tools"><button class="btn btn-soft" data-action="insert-chip" data-text="😊">Emoji</button><button class="btn btn-soft" data-action="insert-chip" data-text="[Sample GIF preview]">GIF preview</button><button class="btn btn-soft" data-action="insert-chip" data-text="[Sample sticker preview]">Sticker</button><button class="btn btn-outline" data-action="media-preview" data-kind="voice">Voice note demo</button><button class="btn btn-outline" data-action="media-preview" data-kind="photo">Photo/video preview</button><button class="btn btn-outline" data-action="call-open" data-kind="audio">Audio call demo</button><button class="btn btn-outline" data-action="call-open" data-kind="video">Video call demo</button></div><form class="message-compose" id="message-form" data-conversation="${esc(id)}"><label class="sr-only" for="message-body">Write a simulated message</label><textarea class="input" id="message-body" name="body" rows="2" maxlength="1000" placeholder="Write a simulated message…"></textarea><button class="btn btn-primary" type="submit">Save locally ↑</button></form><div data-status class="form-status" role="status" aria-live="polite"></div><div id="call-panel" class="call-panel" hidden><span class="eyebrow">Simulated ${esc(new URLSearchParams(location.search).get('kind') || 'audio')} call</span><h2>No camera or microphone is accessed</h2><p>This local interface does not connect to another person.</p><div class="inline-actions"><button class="btn btn-primary" data-action="call-state">${preview.adminDemo.callActive ? 'End simulated call' : 'Start simulated call'}</button><button class="btn btn-soft" data-action="call-toggle" data-flag="muted">Toggle mute preview</button><button class="btn btn-soft" data-action="call-toggle" data-flag="video">Toggle video placeholder</button><button class="btn btn-outline" data-action="call-close">Close</button></div><span data-call-status class="form-status" role="status"></span></div><div data-media-preview class="media-preview-box" hidden></div><div data-media-status class="form-status" role="status" aria-live="polite"></div></div></section>`, 'messages');
  }
  function profilePage() {
    if (!state.user) return authRequired('Your profile', 'Sign in locally to edit your sample profile.');
    const profile = Object.assign({ displayName: '', age: 30, city: '', country: '', bio: '', intention: '', interests: [], music: '', photoIndex: 0, promptAnswer: '', introScript: '', isDiscoverable: true }, state.user.profile || {});
    const pct = Math.round([profile.displayName, profile.city && profile.country, profile.bio, profile.intention, profile.interests?.length, profile.promptAnswer, profile.music].filter(Boolean).length / 7 * 100);
    const galleryPerson = samples[((Number(profile.photoIndex) % samples.length) + samples.length) % samples.length];
    const favorites = preview.datingControls.favorites.map(sampleById).filter(Boolean);
    return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Local demo profile</span><h1>Profile</h1><p>Profile text is stored in this browser. Sample portraits are fictional and are not your likeness.</p></div><a class="btn btn-outline" href="${route('onboarding.html')}">Onboarding walkthrough →</a></header><section class="profile-completion card"><div><span>Local profile completeness</span><strong>${pct}%</strong></div><progress value="${pct}" max="100"></progress><small>Illustrative demo checklist. No real profile is published.</small></section><div class="profile-edit-layout"><section class="card gallery-panel"><span class="eyebrow">Sample photo gallery</span><img class="gallery-preview" src="${esc(photoFor(galleryPerson))}" alt="Fictional sample portrait, not your photo"><p>${sampleBadge('Fictional portrait preview · local sample only')}</p><div class="inline-actions"><button class="btn btn-soft" data-action="gallery-prev">← Previous sample</button><button class="btn btn-soft" data-action="gallery-next">Next sample →</button></div><small>No file picker, photo upload, camera or personal image storage.</small></section><section class="card form-panel"><form id="profile-form"><div class="form-grid"><div class="form-field"><label class="form-label" for="displayName">Display name</label><input class="input" id="displayName" name="displayName" value="${esc(profile.displayName)}" maxlength="60"></div><div class="form-field"><label class="form-label" for="age">Age (display only)</label><input class="input" type="number" id="age" name="age" min="18" max="99" value="${Number(profile.age) || 30}"></div><div class="form-field"><label class="form-label" for="city">City</label><input class="input" id="city" name="city" value="${esc(profile.city || '')}"></div><div class="form-field"><label class="form-label" for="country">Country</label><input class="input" id="country" name="country" value="${esc(profile.country || '')}"></div><div class="form-field form-field-wide"><label class="form-label" for="intention">What are you looking for?</label><input class="input" id="intention" name="intention" value="${esc(profile.intention || '')}" maxlength="120"></div><div class="form-field form-field-wide"><label class="form-label" for="bio">A little about you</label><textarea class="input" id="bio" name="bio" maxlength="500">${esc(profile.bio || '')}</textarea><div class="inline-actions"><button class="btn btn-soft" type="button" data-action="bio-suggest">Suggest a sample bio · demo</button><button class="btn btn-soft" type="button" data-action="profile-tips">Profile improvement tips · demo</button></div><div class="form-status" data-helper-status role="status"></div></div><div class="form-field form-field-wide"><label class="form-label" for="interests">Interests</label><input class="input" id="interests" name="interests" value="${esc((profile.interests || []).join(', '))}" maxlength="300"></div><div class="form-field"><label class="form-label" for="music">Music preferences</label><input class="input" id="music" name="music" value="${esc(profile.music || '')}" placeholder="Genres, artists or mood"></div><div class="form-field"><label class="form-label" for="promptAnswer">Profile prompt: a small thing that makes my day</label><input class="input" id="promptAnswer" name="promptAnswer" value="${esc(profile.promptAnswer || '')}" maxlength="180"></div><div class="form-field form-field-wide"><label class="check-row"><input type="checkbox" name="isDiscoverable" ${profile.isDiscoverable !== false ? 'checked' : ''}><span>Include this fictional profile in local demo discovery.</span></label></div></div><div class="form-actions"><button class="btn btn-primary" type="submit">Save profile locally</button><span data-status class="form-status" role="status"></span></div></form></section></div><section class="card form-panel intro-panel"><span class="eyebrow">Voice & video introduction · demo</span><h2>Preview an introduction</h2><p>Text-only mock preview. No voice, video, camera or microphone is recorded.</p><form id="intro-form"><label class="form-label" for="introScript">Short intro script</label><textarea class="input" id="introScript" name="introScript" maxlength="240" placeholder="A few friendly words…">${esc(profile.introScript || '')}</textarea><div class="inline-actions"><button class="btn btn-primary" type="submit">Save text intro locally</button><button class="btn btn-outline" type="button" data-action="intro-preview" data-kind="video">Video intro preview</button><button class="btn btn-outline" type="button" data-action="intro-preview" data-kind="voice">Voice intro preview</button><span class="form-status" data-status role="status"></span></div></form><div class="prompt-card"><span class="eyebrow">Your public demo prompt</span><p>“${esc(profile.promptAnswer || 'Add a short prompt answer above.')}”</p></div></section><section class="card panel favorites-panel"><div><span class="eyebrow">Your favorites · local only</span><h2>Saved sample profiles</h2><p>Favorites are stored only in this browser.</p></div>${favorites.length ? `<div class="visitor-row">${favorites.map((person) => `<button class="visitor-chip favorite-person" data-action="favorite" data-id="${esc(person.id)}"><img src="${esc(photoFor(person))}" alt=""><span>${esc(person.profile.displayName.split(' ')[0])} · remove</span></button>`).join('')}</div>` : '<p>No sample profiles saved yet. Use Favorite on Discover cards.</p>'}</section><section id="visitors" class="card panel visitors-strip"><div><span class="eyebrow">Recent profile visitors · fictional sample</span><h2>Visitors</h2><p>Visitor indicators are sample UI only, not real profile views.</p></div><div class="visitor-row">${samples.slice(1).map((person) => `<div class="visitor-chip"><img src="${esc(photoFor(person))}" alt=""><span>${esc(person.profile.displayName.split(' ')[0])} · sample</span></div>`).join('')}</div></section><section class="card panel"><div class="inline-actions"><label class="check-row"><input type="checkbox" data-action="double-date" ${preview.doubleDate ? 'checked' : ''}><span>Explore double-date matching in this local demo.</span></label><a class="btn btn-outline" href="${route('community.html')}">Social discovery →</a></div></section>`, '');
  }
  function settings() {
    if (!state.user) return authRequired('Settings', 'Sign in locally to manage demo preferences.');
    const p = preview.preferences; const ctl = preview.datingControls;
    return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Local demo settings</span><h1>Settings</h1><p>Preferences affect only fictional sample data in this browser.</p></div></header><section class="card form-panel"><form id="preferences-form"><span class="eyebrow">Discovery preferences</span><h2>Age, intent and sample locations</h2><div class="form-row"><div><label class="form-label" for="minAge">Minimum sample age</label><input class="input" type="number" id="minAge" name="minAge" min="18" max="99" value="${Number(p.minAge) || 18}"></div><div><label class="form-label" for="maxAge">Maximum sample age</label><input class="input" type="number" id="maxAge" name="maxAge" min="18" max="99" value="${Number(p.maxAge) || 99}"></div></div><label class="form-label" for="countries">Countries (comma-separated)</label><input class="input" id="countries" name="countries" value="${esc((p.countries || []).join(', '))}" placeholder="Kenya, Ghana"><div class="form-row"><div><label class="form-label" for="sampleCity">Fictional sample city</label><select class="input" name="sampleCity" id="sampleCity"><option value="">Any sample city</option>${sampleCities.map((city) => `<option value="${esc(city)}" ${p.sampleCity === city ? 'selected' : ''}>${esc(city)}</option>`).join('')}</select></div><div><label class="form-label" for="intention">Intention contains</label><input class="input" id="intention" name="intention" value="${esc(p.intention || '')}"></div></div><label class="form-label" for="interests">Interests (any, comma-separated)</label><input class="input" id="interests" name="interests" value="${esc((p.interests || []).join(', '))}"><div class="form-actions"><button class="btn btn-primary" type="submit">Save preferences</button><span data-status class="form-status" role="status"></span></div><small class="field-help">No device location is requested. City filters use fictional sample locations.</small></form></section><section class="card form-panel"><span class="eyebrow">Dating controls · local Preview</span><h2>Set your demo pace</h2><div class="settings-control"><label class="check-row"><input type="checkbox" data-action="toggle-pause" ${ctl.paused ? 'checked' : ''}><span>Pause sample discovery</span></label><small>Changes only the local demo screen.</small></div><div class="settings-control"><label class="check-row"><input type="checkbox" data-action="toggle-incognito" ${ctl.incognito ? 'checked' : ''}><span>Incognito presentation mode</span></label><small>Local demo preference; there is no real profile visibility.</small></div><div class="settings-control"><label class="form-label" for="travelCity">Travel mode · fictional destination</label><select class="input" id="travelCity" data-action="travel-city"><option value="">No sample destination</option>${sampleCities.map((city) => `<option value="${esc(city)}" ${ctl.travelCity === city ? 'selected' : ''}>${esc(city)}</option>`).join('')}</select><small>Shows a sample destination label only; no geolocation or travel service.</small></div><section class="theme-panel"><div><span class="eyebrow">Appearance</span><h2>Color theme</h2><p>Saved on this device.</p></div><button class="btn btn-outline" type="button" data-action="theme">Switch theme</button></section></section><section class="card form-panel account-panel"><span class="eyebrow">Local account</span><h2>Sign out or clear local data</h2><p>Sign out ends the local session but keeps preview data. Deleting clears demo state; theme preference remains.</p><button class="btn btn-outline" data-action="logout" type="button">Sign out</button><button class="btn btn-danger" data-action="delete-account" type="button">Delete local Preview account</button></section>`, '');
  }
  function onboarding() {
    if (!state.user) return authRequired('Optional onboarding', 'Sign in or create a local account to try onboarding.');
    const step = Math.min(2, Math.max(0, Number(preview.onboarding.step) || 0));
    const steps = ['Profile basics', 'Discover preferences', 'Review your demo'];
    let inner = '';
    if (step === 0) inner = `<label class="form-label" for="displayName">Display name</label><input class="input" id="displayName" name="displayName" value="${esc(state.user.profile.displayName || '')}"><label class="form-label" for="bio">A few words about you</label><textarea class="input" id="bio" name="bio" maxlength="500">${esc(state.user.profile.bio || '')}</textarea><label class="form-label" for="interests">Interests</label><input class="input" id="interests" name="interests" value="${esc((state.user.profile.interests || []).join(', '))}" placeholder="Books, music, nature">`;
    else if (step === 1) inner = `<label class="form-label" for="intention">What are you looking for?</label><input class="input" id="intention" name="intention" value="${esc(state.user.profile.intention || '')}"><label class="form-label" for="city">Your sample city (optional)</label><input class="input" id="city" name="city" value="${esc(state.user.profile.city || '')}"><label class="form-label" for="countries">Discover sample profiles from (optional)</label><input class="input" id="countries" name="countries" value="${esc((preview.preferences.countries || []).join(', '))}" placeholder="Kenya, Uganda"><p class="field-help">This is optional. There is no age, email or identity check in this demo.</p>`;
    else inner = `<div class="review-grid"><div><strong>Name</strong><span>${esc(state.user.profile.displayName || 'Preview member')}</span></div><div><strong>Interests</strong><span>${esc((state.user.profile.interests || []).join(', ') || 'Not added')}</span></div><div><strong>Discovery</strong><span>${esc((preview.preferences.countries || []).join(', ') || 'All sample locations')}</span></div></div><p class="notice">You can edit everything later. Completing onboarding only updates your local demo profile.</p>`;
    return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Optional local demo setup</span><h1>Make it feel like you</h1><p>Skip any step. Sign-in and account creation remain permissive and do not store credentials.</p></div><a class="btn btn-outline" href="${route('discover.html')}">Skip for now</a></header><section class="card form-panel onboarding-card"><div class="wizard-progress"><span>Step ${step + 1} of 3</span><strong>${steps[step]}</strong><div class="wizard-dots">${steps.map((_, i) => `<span class="${i <= step ? 'current' : ''}"></span>`).join('')}</div></div><form id="onboarding-form">${inner}<div class="form-actions">${step > 0 ? '<button class="btn btn-outline" type="button" data-action="onboarding-back">Back</button>' : ''}<button class="btn btn-primary" type="button" data-action="onboarding-next">${step === 2 ? 'Finish setup' : 'Save and continue'}</button><button class="text-button" type="button" data-action="onboarding-skip">Skip onboarding</button><span data-status class="form-status" role="status"></span></div></form></section><section class="card panel"><span class="eyebrow">Preview disclosure</span><p>Profile examples are fictional. Nothing is published or shared with another person or service.</p></section>`);
  }
  function savePreferences(event) {
    event.preventDefault(); const form = event.currentTarget; const fd = new FormData(form);
    const minAge = Number(fd.get('minAge') || 18); const maxAge = Number(fd.get('maxAge') || 99); const status = $('[data-status]', form);
    if (minAge < 18 || maxAge > 99 || minAge > maxAge) { if (status) { status.textContent = 'Choose a sample age range from 18 to 99 with the minimum no greater than the maximum.'; status.className = 'form-status error-text'; } return; }
    preview.preferences = { minAge, maxAge, countries: String(fd.get('countries') || '').split(',').map((item) => item.trim()).filter(Boolean), sampleCity: String(fd.get('sampleCity') || ''), intention: String(fd.get('intention') || '').trim(), interests: String(fd.get('interests') || '').split(',').map((item) => item.trim()).filter(Boolean) };
    savePreview(); if (status) { status.textContent = 'Sample discovery preferences saved in this browser.'; status.className = 'form-status success'; }
    if (page === 'discover') window.setTimeout(renderPage, 250);
  }
  function saveProfile(event) {
    event.preventDefault(); const form = event.currentTarget; const fd = new FormData(form); const profile = state.user.profile;
    for (const key of ['displayName', 'city', 'country', 'intention', 'bio', 'music', 'promptAnswer']) profile[key] = String(fd.get(key) || '').trim();
    const age = Number(fd.get('age')); profile.age = age >= 18 && age <= 99 ? age : Number(profile.age) || 30;
    profile.interests = String(fd.get('interests') || '').split(',').map((item) => item.trim()).filter(Boolean).slice(0, 30); profile.isDiscoverable = form.elements.isDiscoverable.checked;
    savePreview(); const status = $('[data-status]', form); if (status) { status.textContent = 'Profile saved in this browser only.'; status.className = 'form-status success'; }
  }
  function saveOnboarding(event) {
    event.preventDefault(); const form = event.currentTarget; const fd = new FormData(form); const profile = state.user.profile;
    for (const key of ['displayName', 'bio', 'intention', 'city']) if (fd.has(key)) profile[key] = String(fd.get(key) || '').trim();
    if (fd.has('interests')) profile.interests = String(fd.get('interests') || '').split(',').map((item) => item.trim()).filter(Boolean).slice(0, 30);
    if (fd.has('countries')) preview.preferences.countries = String(fd.get('countries') || '').split(',').map((item) => item.trim()).filter(Boolean);
    savePreview();
  }
  function saveIntro(event) {
    event.preventDefault(); const text = String(new FormData(event.currentTarget).get('introScript') || '').trim().slice(0, 240); state.user.profile.introScript = text; savePreview(); const status = $('[data-status]', event.currentTarget); if (status) { status.textContent = 'Text-only intro saved locally. No recording was made.'; status.className = 'form-status success'; }
  }
  function saveStory(event) {
    event.preventDefault(); const form = event.currentTarget; const body = String(new FormData(form).get('body') || '').trim(); const status = $('[data-status]', form);
    if (!body) { if (status) { status.textContent = 'Add a short text story first.'; status.className = 'form-status error-text'; } return; }
    preview.stories.push({ id: `story-local-${Date.now()}`, authorId: state.user?.id || 'local-preview', body: body.slice(0, 180), createdAt: new Date().toISOString(), sample: false }); savePreview(); renderPage(); showToast('Text story saved locally. It will disappear from this demo after 24 hours.');
  }
  function savePromptResponse(event) {
    event.preventDefault(); const form = event.currentTarget; const answer = String(new FormData(form).get('answer') || '').trim().slice(0, 180); preview.promptResponses[form.dataset.prompt] = answer; savePreview(); const status = $('[data-status]', form); if (status) { status.textContent = 'Prompt response saved locally.'; status.className = 'form-status success'; }
  }
  function sendMessage(event) {
    event.preventDefault(); const form = event.currentTarget; const input = $('[name="body"]', form); const body = input.value.trim(); if (!body) return;
    const threadId = form.dataset.conversation; const sampleId = threadId.replace(/^preview-/, '');
    const list = preview.messages[threadId] || (preview.messages[threadId] = (seedConversations[sampleId] || []).map((message, index) => ({ ...message, id: `seed-${sampleId}-${index}` })));
    list.push({ id: `local-message-${Date.now()}`, sender: 'me', body: body.slice(0, 1000), createdAt: new Date().toISOString(), reaction: '' });
    addLocalNotification('Message', 'A scripted reply is on its way', 'The sample conversation may add a local scripted response.');
    savePreview(); renderPage(); showToast('Message saved locally. No message was delivered.', 'success');
    const typing = $('[data-typing]'); if (typing) typing.hidden = false;
    window.setTimeout(() => {
      const current = preview.messages[threadId] || [];
      const replies = ['That is a lovely thought. Tell me a little more?', 'I would enjoy that. What got you interested in it?', 'Thanks for sharing — that sounds like a great conversation.'];
      current.push({ id: `scripted-reply-${Date.now()}`, sender: 'theirs', body: replies[current.length % replies.length], createdAt: new Date().toISOString(), scripted: true }); savePreview();
      if (document.body.dataset.page === 'messages' && location.search.includes(encodeURIComponent(threadId))) renderPage();
    }, 700);
  }
  function toggleTheme() {
    state.theme = state.theme === 'dark' ? 'light' : 'dark'; localStorage.setItem(THEME_KEY, state.theme); document.documentElement.dataset.theme = state.theme;
    const button = $('[data-action="theme"]'); if (button) { button.setAttribute('aria-label', `Switch to ${state.theme === 'dark' ? 'light' : 'dark'} mode`); button.textContent = state.theme === 'dark' ? '☼' : '◐'; }
    showToast(`${state.theme === 'dark' ? 'Dark' : 'Light'} mode enabled.`);
  }
  function performSwipe(button) {
    const id = button.dataset.id; const type = button.dataset.type; const previousMatch = preview.matches.includes(id);
    preview.swipes[id] = type;
    const matched = type !== 'PASS' && preview.incoming.includes(id);
    if (matched && !previousMatch) preview.matches.push(id);
    preview.datingControls.lastSwipe = { id, type, matched: matched && !previousMatch };
    if (matched) {
      const key = convoId(id);
      if (!preview.messages[key]?.length) preview.messages[key] = (seedConversations[id] || []).map((message, index) => ({ ...message, id: `seed-${id}-${index}` }));
    }
    if (matched && !previousMatch) addLocalNotification('Match', 'You have a sample match', `Your local profile and ${profileName(sampleById(id))} matched in this browser.`);
    savePreview();
    const card = button.closest('.profile-card'); if (card) card.classList.add(type === 'PASS' ? 'swipe-out-left' : 'swipe-out-right');
    showToast(matched ? `It’s a match! Fictional ${profileName(sampleById(id))} and local Preview member.` : 'Swipe saved locally in the demo.', matched ? 'success' : '');
    window.setTimeout(renderPage, 180);
  }
  function rewindSwipe() {
    const last = preview.datingControls.lastSwipe; if (!last) return;
    delete preview.swipes[last.id];
    if (last.matched) preview.matches = preview.matches.filter((id) => id !== last.id);
    preview.datingControls.lastSwipe = null; savePreview(); renderPage(); showToast('Last local sample swipe was rewound.');
  }
  function reportProfile(button) {
    const reason = window.prompt(`Local demo report reason for ${button.dataset.name || 'sample profile'} (3–80 characters):`); if (reason === null) return;
    const clean = reason.trim(); if (clean.length < 3 || clean.length > 80) { showToast('Enter a reason between 3 and 80 characters.', 'error'); return; }
    preview.reports.push({ id: `local-report-${Date.now()}`, target: button.dataset.id, reason: clean, createdAt: new Date().toISOString(), status: 'local-unreviewed' }); savePreview(); showToast('Report saved locally only. It was not transmitted or reviewed.');
  }
  function blockProfile(button) {
    if (!window.confirm(`Hide fictional sample ${button.dataset.name || 'profile'} in this browser?`)) return;
    if (!preview.blocked.includes(button.dataset.id)) preview.blocked.push(button.dataset.id); savePreview(); button.closest('.profile-card')?.remove(); showToast('Sample profile hidden in this browser only.');
  }
  function logout() { state.user = null; savePreview(); go(route('index.html')); }
  function deleteAccount() {
    if (!window.confirm('Delete all local demo account and interaction data from this browser?')) return;
    state.user = null; localStorage.removeItem(STORAGE_KEY); showToast('Local demo account data deleted.'); window.setTimeout(() => go(route('index.html')), 500);
  }
  function toggleFavorite(id) {
    const list = preview.datingControls.favorites;
    preview.datingControls.favorites = list.includes(id) ? list.filter((item) => item !== id) : [...list, id];
    savePreview(); renderPage();
  }
  function admin() {
    const realReports = preview.reports || [];
    const visibleUsers = adminUsers;
    const reports = realReports.map((report) => ({ id: report.id || `local-${report.target}`, target: report.target, reason: report.reason, status: preview.adminDemo.reportStatus[report.id] || 'Local · unreviewed', local: true })).concat(syntheticReports.map((report) => ({ ...report, status: preview.adminDemo.reportStatus[report.id] || report.status, local: false })));
    const matchesCount = preview.matches.length;
    const eventCount = eventFixtures.length;
    const usersHtml = visibleUsers.map((person) => `<tr class="admin-user" data-search="${esc(`${person.profile.displayName} ${person.profile.city} ${person.profile.country}`.toLowerCase())}"><td><div class="admin-person"><img src="${esc(photoFor(person))}" alt=""><span><strong>${esc(person.profile.displayName)}</strong><small>Fictional sample · ${esc(person.profile.city)}</small></span></div></td><td>${esc(person.status)}</td><td>${planLabel(person.plan)} · sample</td><td><button class="btn btn-soft btn-small" data-action="admin-user" data-id="${esc(person.id)}">${preview.adminDemo.hiddenSampleIds.includes(person.id) ? 'Show sample' : 'Hide sample'}</button></td></tr>`).join('');
    return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Admin Preview · synthetic data</span><h1>Operations dashboard</h1><p>Fictional fixtures and local UI states only. No staff access, live users, real moderation, revenue or platform actions.</p></div><a class="btn btn-outline" href="../discover.html">Back to KindMeet →</a></header><div class="admin-tabs"><a href="#overview">Overview</a><a href="#users">Sample users</a><a href="#reports">Reports</a><a href="#verification">Verification</a><a href="#subscriptions">Plans & revenue</a><a href="#analytics">Analytics</a><a href="#content">Content</a><a href="#notifications">Notifications</a><a href="#platform-settings">Settings</a></div><section id="overview" class="admin-section"><div class="section-subhead"><div><span class="eyebrow">Illustrative dashboard</span><h2>Overview</h2></div>${sampleBadge('Synthetic fixture counts')}</div><div class="kpi-grid"><article class="kpi-card card"><span>Sample profiles</span><strong>${samples.length}</strong><small>Fictional bundled people</small></article><article class="kpi-card card"><span>Local reports</span><strong>${realReports.length}</strong><small>Created only in this browser</small></article><article class="kpi-card card"><span>Simulated matches</span><strong>${matchesCount}</strong><small>Local interaction state</small></article><article class="kpi-card card"><span>Sample events</span><strong>${eventCount}</strong><small>No real attendance</small></article></div><section class="admin-chart card"><div><span class="eyebrow">Activity sample</span><h3>Illustrative interactions</h3><p>Static fictional values, not platform analytics.</p></div><div class="bar-chart" aria-label="Illustrative demo activity chart">${[['Mon', 44], ['Tue', 62], ['Wed', 38], ['Thu', 75], ['Fri', 54], ['Sat', 88], ['Sun', 66]].map(([day, height]) => `<div><span class="bar" style="--bar-height:${height}%" title="Illustrative sample"></span><small>${day}</small></div>`).join('')}</div></section></section><section id="users" class="admin-section"><div class="section-subhead"><div><span class="eyebrow">Bundled fictional records</span><h2>Sample user management</h2></div></div><label class="form-label" for="admin-user-search">Search sample profiles</label><input class="input admin-search" id="admin-user-search" type="search" placeholder="Name, city or country"><div class="table-wrap"><table class="admin-table"><thead><tr><th>Sample profile</th><th>Demo status</th><th>Plan example</th><th>Local control</th></tr></thead><tbody>${usersHtml}</tbody></table></div><p class="field-help">Hide/show affects only the fictional profile in this browser's sample directory.</p></section><section id="reports" class="admin-section"><div class="section-subhead"><div><span class="eyebrow">Not transmitted or reviewed</span><h2>Report management · demo</h2></div><span class="pill">${realReports.length} local · ${syntheticReports.length} synthetic examples</span></div><div class="admin-list">${reports.map((report) => `<article class="admin-row card"><div><strong>${esc(report.local ? 'Browser-local report' : 'Synthetic example report')}</strong><p>${esc(report.reason)} · target ${esc(report.target)}</p><small>${esc(report.status)}</small></div><button class="btn btn-soft btn-small" data-action="admin-report" data-id="${esc(report.id)}">${String(report.status).includes('reviewed') || String(report.status).includes('dismissed') ? 'Reset status' : 'Mark reviewed locally'}</button></article>`).join('') || empty('No report examples', 'Local reports created through sample profile actions will appear here.')}</div><p class="notice">These controls do not notify staff or represent real review, investigation, resolution or enforcement.</p></section><section id="verification" class="admin-section"><div class="section-subhead"><div><span class="eyebrow">No identity checks performed</span><h2>Verification management · demo</h2></div></div><div class="admin-list">${samples.map((person) => `<article class="admin-row card"><div><strong>${esc(person.profile.displayName)}</strong><p>Fictional sample · no document or selfie collected</p><small>${esc(preview.adminDemo.verificationStatus[person.id] || 'Not checked · demo')}</small></div><button class="btn btn-outline btn-small" data-action="admin-verification" data-id="${esc(person.id)}">Toggle sample status</button></article>`).join('')}</div></section><section id="subscriptions" class="admin-section"><div class="section-subhead"><div><span class="eyebrow">No real transactions</span><h2>Subscription & revenue examples</h2></div></div><div class="kpi-grid"><article class="kpi-card card"><span>Sample subscriptions</span><strong>2</strong><small>Fictional fixture count</small></article><article class="kpi-card card"><span>Illustrative revenue</span><strong>KES 124,000</strong><small>Not collected; example only</small></article><article class="kpi-card card"><span>Local demo tier</span><strong>${planLabel(preview.plan)}</strong><small>Current browser only</small></article></div><p class="notice">Revenue and plans shown here are illustrative; no charge, billing, renewal or subscription exists.</p><a class="btn btn-outline" href="../premium.html">Open local plan simulation</a></section><section id="analytics" class="admin-section"><div class="section-subhead"><div><span class="eyebrow">Derived from this browser</span><h2>Match & activity analytics</h2></div></div><div class="analytics-grid"><article class="card panel"><h3>Local match state</h3><strong class="large-stat">${matchesCount}</strong><p>Fictional mutual matches stored in this browser.</p></article><article class="card panel"><h3>Swipe demo activity</h3><strong class="large-stat">${Object.keys(preview.swipes).length}</strong><p>Sample-card actions in local Preview state.</p></article><article class="card panel"><h3>Favorite samples</h3><strong class="large-stat">${preview.datingControls.favorites.length}</strong><p>Local saved profile count only.</p></article></div></section><section id="content" class="admin-section"><div class="section-subhead"><div><span class="eyebrow">Bundled sample content</span><h2>Content moderation · local demo</h2></div></div><div class="admin-list">${syntheticContent.map((item) => `<article class="admin-row card"><div><strong>${esc(item.title)}</strong><p>${esc(item.kind)} · synthetic example</p><small>${esc(preview.adminDemo.contentStatus[item.id] || 'Visible in demo')}</small></div><button class="btn btn-soft btn-small" data-action="admin-content" data-id="${esc(item.id)}">Toggle sample visibility</button></article>`).join('')}</div><p class="field-help">No content is published, removed from a service, or reviewed by moderators.</p></section><section id="notifications" class="admin-section"><div class="section-subhead"><div><span class="eyebrow">No delivery service</span><h2>Notification examples</h2></div></div><div class="admin-list">${syntheticNotifications.map((item) => `<article class="admin-row card"><div><strong>${esc(item.title)}</strong><p>${esc(item.kind)} · not delivered</p><small>${esc(preview.adminDemo.notificationStatus[item.id] || 'Preview only')}</small></div><button class="btn btn-outline btn-small" data-action="admin-notification" data-id="${esc(item.id)}">Toggle preview state</button></article>`).join('')}</div></section><section id="platform-settings" class="admin-section"><div class="section-subhead"><div><span class="eyebrow">Reversible local controls</span><h2>Platform settings · demo</h2></div></div><div class="admin-row card"><div><strong>Show sample community guidelines</strong><p>Local interface toggle only.</p><small>${preview.adminDemo.settings.communityGuidelines ? 'Enabled in this demo' : 'Disabled in this demo'}</small></div><button class="btn btn-outline btn-small" data-action="admin-setting" data-setting="communityGuidelines">Toggle</button></div><div class="admin-row card"><div><strong>Show demo notification examples</strong><p>No notifications are sent to any recipient.</p><small>${preview.adminDemo.settings.demoNotifications ? 'Enabled in this demo' : 'Disabled in this demo'}</small></div><button class="btn btn-outline btn-small" data-action="admin-setting" data-setting="demoNotifications">Toggle</button></div><p class="notice">This is a public demo surface, not a protected staff console. Actions only change fictional fixture presentation in this browser.</p></section>`, '');
  }
  function premium() {
    const planCards = [
      { id: 'free', title: 'Free', eyebrow: 'Start gently', desc: 'Explore profiles, local matches and conversations in the demo.', features: ['Sample likes and matches', 'Profile prompts', 'Local message threads'] },
      { id: 'premium', title: 'Premium', eyebrow: 'More ways to explore', desc: 'A simulated plan tier with example discovery tools.', features: ['Unlimited demo likes', 'See sample incoming likes', 'Sample profile boost', 'Advanced filter examples'] },
      { id: 'vip', title: 'VIP', eyebrow: 'Priority experience', desc: 'An illustrative top tier for presentation only.', features: ['Everything in Premium demo', 'Incognito and travel examples', 'More Super Like examples', 'Priority visibility example'] },
    ];
    const current = planLabel(preview.plan);
    return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Plans · local demo only</span><h1>Choose your KindMeet experience</h1><p>Prices and benefits are examples only. No payment is taken; no purchase, charge, renewal or subscription is created.</p></div><span class="plan-current">Current local tier: <strong>${current}</strong></span></header><div class="plan-grid">${planCards.map((plan) => `<article class="plan-card card ${plan.id === preview.plan ? 'selected' : ''}"><span class="eyebrow">${esc(plan.eyebrow)}</span><h2>${esc(plan.title)}</h2><p>${esc(plan.desc)}</p><ul>${plan.features.map((feature) => `<li>✓ ${esc(feature)}</li>`).join('')}</ul><small>Simulated feature mapping · no real entitlement</small><button class="btn ${plan.id === preview.plan ? 'btn-soft' : 'btn-primary'} full" data-action="plan-select" data-plan="${plan.id}">${plan.id === preview.plan ? 'Current demo tier' : 'Select for demo'}</button></article>`).join('')}</div><section class="checkout-panel card panel"><div><span class="eyebrow">Simulated checkout</span><h2>${preview.checkoutSimulation.status === 'review' ? `Review ${planLabel(preview.checkoutSimulation.selectedPlan)} selection` : 'No payment details required'}</h2><p>${preview.checkoutSimulation.status === 'completed' ? `Local demo status: ${planLabel(preview.plan)}. No payment was taken and no subscription was created.` : 'Continue opens a local confirmation step. No real payment occurs; no payment fields are collected.'}</p></div><div class="inline-actions">${preview.checkoutSimulation.status === 'review' ? `<button class="btn btn-primary" data-action="checkout-confirm">Confirm demo selection</button><button class="btn btn-outline" data-action="checkout-cancel">Cancel</button>` : preview.plan !== 'free' ? `<button class="btn btn-primary" data-action="checkout-start">Review ${planLabel(preview.plan)} selection</button><button class="btn btn-outline" data-action="plan-free">Manage plan · reset to Free</button>` : '<button class="btn btn-primary" data-action="checkout-start">Continue with Free demo</button>'}</div><span data-plan-status class="form-status" role="status"></span></section><section class="notice">All plan tiers, prices, likes, boosts, visibility and membership statuses are fictional local simulations. Never enter payment details; none are requested or stored.</section>`, '');
  }
  function community() {
    const groups = [
      { id: 'group-books', name: 'Slow mornings club', detail: 'Sample group · books and coffee · 128 fictional members' },
      { id: 'group-nature', name: 'Weekend nature notes', detail: 'Sample group · walks and gardens · 94 fictional members' },
      { id: 'group-music', name: 'KindMeet music circle', detail: 'Sample group · playlists and live sounds · 76 fictional members' },
    ];
    const membership = preview.communityMemberships.length ? preview.communityMemberships : preview.joined;
    const stories = preview.stories.filter((story) => now() - Date.parse(story.createdAt) < 24 * 60 * 60 * 1000);
    const myPrompts = state.user?.profile?.promptAnswer || '';
    return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Social discovery · fictional samples</span><h1>Community</h1><p>Stories, groups, polls, prompts and double-date ideas — all local demo interactions.</p></div><a class="btn btn-outline" href="${route('events.html')}">Explore sample events →</a></header><section class="social-grid"><section class="card panel"><div class="section-subhead"><div><span class="eyebrow">24-hour stories · demo</span><h2>Small moments</h2></div><span class="pill">Text-only samples</span></div><div class="story-row">${stories.map((story) => { const author = sampleById(story.authorId); return `<button class="story-card ${preview.storiesSeen.includes(story.id) ? 'seen' : ''}" data-action="story-view" data-id="${esc(story.id)}"><span class="story-ring">${author ? `<img src="${esc(photoFor(author))}" alt="">` : '✦'}</span><strong>${esc(author ? author.profile.displayName.split(' ')[0] : 'You')}</strong><small>${story.sample ? 'Sample story' : 'Your local story'}</small><p>${esc(story.body)}</p><em>Expires after 24h in this demo</em></button>`; }).join('') || '<p>No current story examples.</p>'}</div><form id="story-form" class="story-compose"><label class="form-label" for="story-body">Add a text-only story</label><div class="inline-actions"><input class="input" id="story-body" name="body" maxlength="180" placeholder="Share a small moment"><button class="btn btn-primary" type="submit">Save story locally</button></div><span data-status class="form-status" role="status"></span><small>No photo/video capture, upload, audience or publishing service. Expiry is a display rule, not secure deletion.</small></form></section><section class="card panel"><span class="eyebrow">Your social profile</span><h2>Prompt, music & introductions</h2><p><strong>Prompt:</strong> ${esc(myPrompts || 'Add a local prompt response in Profile.')}</p><p><strong>Music:</strong> ${esc(state.user?.profile?.music || 'Add a music preference in Profile.')}</p><p><strong>Text intro:</strong> ${esc(state.user?.profile?.introScript || 'No text-only intro yet.')}</p><a class="btn btn-soft" href="${route('profile.html')}">Edit profile and text intro</a></section></section><section class="section-subhead"><div><span class="eyebrow">Meet through shared interests</span><h2>Sample groups</h2></div><span class="pill">${membership.length} joined locally</span></section><div class="connection-list">${groups.map((group) => `<article class="card panel group-card"><span class="eyebrow">Fictional community</span><h2>${esc(group.name)}</h2><p>${esc(group.detail)}</p><button class="btn btn-primary" data-action="group-toggle" data-id="${esc(group.id)}">${membership.includes(group.id) ? 'Leave sample group' : 'Join locally'}</button></article>`).join('')}</div><section class="community-polls"><div class="section-subhead"><div><span class="eyebrow">Dating polls · simulated votes</span><h2>Pick a conversation starter</h2></div></div><div class="poll-grid">${pollFixtures.map((poll) => { const vote = preview.pollVotes[poll.id] || ''; return `<article class="card panel poll-card"><span class="eyebrow">Sample poll · not community-wide</span><h3>${esc(poll.question)}</h3>${poll.options.map((option, index) => `<button class="poll-option ${vote === String(index) ? 'selected' : ''}" data-action="poll-vote" data-poll="${esc(poll.id)}" data-option="${index}"><span>${esc(option)}</span><small>${vote === String(index) ? 'Your local vote' : 'Vote locally'}</small></button>`).join('')}<p class="field-help">Results reflect only this browser's selection.</p></article>`; }).join('')}</div></section><section class="card panel double-date-panel"><div><span class="eyebrow">Double dating · demo</span><h2>Meet as a pair</h2><p>Try a local double-date preference. No other person is invited or notified.</p></div><button class="btn btn-outline" data-action="double-date">${preview.doubleDate ? 'Turn off double-date demo' : 'Try double-date demo'}</button></section>`, 'community');
  }
  function events() {
    return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Events · fictional listings</span><h1>Meet around shared interests</h1><p>Sample dates, cities and attendance controls are for demo only. No booking or notification is sent.</p></div><button class="btn btn-outline" data-action="double-date">${preview.doubleDate ? 'Double-date on locally' : 'Try double-date'}</button></header><div class="event-grid">${eventFixtures.map((event) => { const saved = preview.savedEvents.includes(event.id); const rsvp = preview.eventRsvps[event.id] || ''; return `<article class="event-card card"><div class="event-art"><span>${event.id === 'event-music' ? '♫' : event.id === 'event-garden' ? '❀' : '▤'}</span><small>Fictional event</small></div><div class="event-body"><span class="eyebrow">${esc(event.group)} · sample</span><h2>${esc(event.name)}</h2><p>${esc(event.date)} · ${esc(event.city)} (fictional listing)</p><p>${esc(event.detail)}</p><div class="inline-actions"><button class="btn btn-soft" data-action="event-save" data-id="${esc(event.id)}">${saved ? 'Saved locally ✓' : 'Save event'}</button><button class="btn btn-primary" data-action="event-rsvp" data-id="${esc(event.id)}">${rsvp === 'going' ? 'Cancel local RSVP' : 'RSVP in demo'}</button></div><span class="form-status">${rsvp === 'going' ? 'Local RSVP saved · no booking or attendance' : 'No RSVP or notification has been sent.'}</span></div></article>`; }).join('')}</div><section class="card panel"><span class="eyebrow">Your sample plans</span><h2>Saved events</h2><p>${preview.savedEvents.length ? `${preview.savedEvents.length} event(s) saved only in this browser.` : 'No events saved locally yet.'}</p><a class="btn btn-outline" href="${route('community.html')}">Visit community stories and polls →</a></section>`, '');
  }
  function safety() {
    return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Kindness first · demo</span><h1>Safety centre</h1><p>All sample people and actions are fictional and local. Reports are not sent or reviewed.</p></div><a class="btn btn-outline" href="${route('privacy.html')}">Privacy details →</a></header><div class="safety-grid"><section class="card panel"><span class="safety-number">01</span><h2>Hide a sample locally</h2><p>Block/hide actions remove fictional sample profiles from this browser only.</p></section><section class="card panel"><span class="safety-number">02</span><h2>Report locally</h2><p>Reports are stored in localStorage and are not submitted, read or acted on by staff.</p></section><section class="card panel"><span class="safety-number">03</span><h2>No identity checks</h2><p>Verification controls are informational examples. No document, selfie or identity evidence is collected.</p><a class="btn btn-outline" href="${route('verification.html')}">Verification demo</a></section><section class="card panel"><span class="safety-number">04</span><h2>No live connections</h2><p>Typing, read, online, call and notification indicators are scripted UI. No person or service is contacted.</p></section><section class="card panel safety-wide"><span class="eyebrow">Protect your information</span><h2>Keep your boundaries</h2><p>Do not share sensitive, financial, credential or precise location details. LocalStorage is visible to anyone with access to this browser. This demo has no emergency, identity-verification or moderation service.</p></section></div>`);
  }
  function privacy() {
    return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Your local data</span><h1>Privacy & account</h1><p>Demo account, profile and interaction state stay in this browser's localStorage. No online account exists.</p></div></header><section class="card form-panel account-panel"><span class="eyebrow">Delete local demo data</span><h2>Clear this browser's local account</h2><p>This removes the demo account, preferences, stories, conversations, reports, settings and local interactions. It does not clear the separate theme preference.</p><button class="btn btn-danger" type="button" data-action="delete-account">Delete local Preview account</button></section><section class="card form-panel"><h2>Session</h2><p>Sign out ends the local session. Demo data remains until deleted.</p><button class="btn btn-outline" type="button" data-action="logout">Sign out</button></section>`);
  }
  function verification() {
    return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Trust, thoughtfully · demo</span><h1>Verification</h1><p>This is an informational simulation only. No identity check is performed and no verified badge is awarded.</p></div></header><section class="card panel"><h2>Identity checks are not active</h2><p>No document, selfie or personal data is collected or transmitted. Sample status labels below are fictional.</p><div class="admin-list">${samples.map((person) => `<article class="admin-row card"><strong>${esc(person.profile.displayName)}</strong><span>${esc(preview.adminDemo.verificationStatus[person.id] || 'Not checked · demo')}</span><button class="btn btn-outline btn-small" data-action="verification-preview" data-id="${esc(person.id)}">Toggle example label</button></article>`).join('')}</div><span data-status class="form-status" role="status"></span></section>`);
  }
  function notificationsPage() {
    const items = preview.notifications;
    return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Your notification centre</span><h1>Updates, in one place.</h1><p>Each item is local sample content or activity from this browser. Nothing is pushed to another device or delivered to another person.</p></div><div class="inline-actions"><button class="btn btn-soft" data-action="notifications-read-all">Mark all read</button><button class="btn btn-outline" data-action="notifications-clear">Clear all</button></div></header><section class="card form-panel notification-settings"><span class="eyebrow">Local preferences</span><h2>Choose which sample notices appear</h2>${Object.entries({ matches: 'New sample matches', likes: 'Sample likes and Super Likes', messages: 'Scripted sample messages', reminders: 'Recommendations and plan reminders' }).map(([key, label]) => `<label class="check-row settings-control"><input type="checkbox" data-action="notification-setting" data-setting="${key}" ${preview.notificationSettings[key] ? 'checked' : ''}><span>${label}</span></label>`).join('')}<small class="field-help">These settings control this list only. No browser push permission or backend is used.</small></section><div class="notification-list">${items.length ? items.map((item) => `<article class="notification-card card ${item.read ? 'is-read' : 'is-unread'}"><span class="notification-icon" aria-hidden="true">${item.kind === 'Match' ? '✦' : item.kind === 'Message' ? '◌' : item.kind === 'Like' ? '♡' : '•'}</span><div class="notification-copy"><span class="eyebrow">${esc(item.kind)} · ${item.local ? 'local activity' : 'sample'}</span><h2>${esc(item.title)}</h2><p>${esc(item.body)}</p><small>${esc(new Date(item.createdAt).toLocaleString())} · ${item.read ? 'Read' : 'Unread'}</small></div>${!item.read ? `<button class="btn btn-soft btn-small" data-action="notification-read" data-id="${esc(item.id)}">Mark read</button>` : ''}</article>`).join('') : empty('No notifications yet', 'Local match, like, message and recommendation notices will appear here.', `<a class="btn btn-primary" href="${route('discover.html')}">Explore sample profiles</a>`)}</div>`, 'notifications');
  }
  function videoDating() {
    return shellPage(`<header class="section-heading page-heading"><div><span class="eyebrow">Video dating · simulated</span><h1>A little face-to-face, safely.</h1><p>Explore a visual-only call concept. No camera, microphone, calling service or person is contacted.</p></div></header><div class="video-dating-grid"><section class="card panel"><span class="eyebrow">Sample call room</span><div class="video-stage"><span class="video-avatar">✦</span><strong>KindMeet sample room</strong><small>Camera and microphone remain off</small></div><div class="inline-actions"><button class="btn btn-primary" data-action="video-room">Open virtual room preview</button><button class="btn btn-outline" data-action="video-invite">Preview a call invitation</button></div><span class="form-status" data-video-status role="status"></span></section><section class="card panel"><span class="eyebrow">Text introductions</span><h2>Practice your hello</h2><p>Your profile introduction is text only. Edit it whenever you like.</p><a class="btn btn-soft" href="${route('profile.html')}">Edit introduction</a><div class="call-history"><h3>Local call history</h3><p>No calls have taken place. Preview actions do not contact another person.</p></div></section></div>`, '');
  }
  function helpPage() {
    return shellPage(`<header class="section-heading"><span class="eyebrow">Help centre</span><h1>Find your way around.</h1><p>Answers about the local KindMeet experience and installing the app.</p></header><section class="help-grid"><article class="card panel"><span class="eyebrow">Frequently asked questions</span><details class="help-faq"><summary>Can I sign in with any details?</summary><p>Yes. Any input, including blank fields, is accepted. Sign-in text and passwords are ignored and are never stored or sent.</p></details><details class="help-faq"><summary>Are messages delivered to someone?</summary><p>No. Messages and scripted replies are saved only in this browser.</p></details><details class="help-faq"><summary>Does KindMeet charge for a plan?</summary><p>No. Plan selection changes only a local display state. No payment information is collected.</p></details><details class="help-faq"><summary>Will the app work offline?</summary><p>After a successful load, the service worker keeps the app shell and pages available for offline browsing. Your profile data remains in this browser.</p></details></article><article id="install" class="card panel install-instructions"><span class="eyebrow">Install KindMeet</span><h2>Add it to your home screen</h2><ul><li><strong>Android / Chromium:</strong> open the browser menu and choose Install app or Add to Home screen. Use the in-app button when your browser offers it.</li><li><strong>iPhone / iPad:</strong> open this page in Safari, tap Share, then Add to Home Screen. iOS does not expose the Android-style install prompt.</li><li><strong>Desktop:</strong> use the install icon in the address bar or browser menu when your browser offers it.</li></ul><p class="field-help">Install choices vary by browser. The local notification centre does not request push permission.</p><form id="help-form"><label class="form-label" for="help-note">Write a note for yourself</label><textarea class="input" id="help-note" name="note" maxlength="400" placeholder="Describe what you were trying…"></textarea><button class="btn btn-primary" type="submit">Preview note</button><span class="form-status" data-status role="status"></span><small class="field-help">This note remains in the page and is not sent to support.</small></form></article></section>`, '');
  }
  function termsPage() {
    return shellPage(`<header class="section-heading"><span class="eyebrow">Terms</span><h1>Kindness and clear boundaries.</h1><p>These terms describe this local product preview.</p></header><section class="card info-panel"><h2>What this Preview is</h2><p>KindMeet is a browser-only interface with fictional sample profiles and scripted interactions. It does not create online accounts, contact other people or provide a dating or safety service.</p><h2>Your information</h2><p>Profile text and local interaction state are stored in this browser and can be inspected by anyone with access to it. Sign-in text and passwords are ignored and never stored or sent. Do not enter sensitive personal, financial or location details.</p><h2>Payments and communication</h2><p>Plans, activity, matches, notifications and transactions are illustrative only. No payments, messages, calls, identity checks or reports are delivered or processed.</p><h2>Local use</h2><p>You can clear local account data from Settings or Privacy. Availability of cached pages depends on whether this browser previously loaded them successfully.</p><a class="btn btn-outline" href="${route('privacy.html')}">Privacy details</a></section>`, '');
  }
  let installPromptEvent = null;
  let pwaListenersReady = false;
  function pwaBaseUrl() {
    const script = [...document.scripts].find((item) => item.src && item.src.includes('/assets/js/app.js'));
    return script ? new URL('../../', script.src) : null;
  }
  function refreshPwaControls() {
    if (typeof navigator === 'undefined') return;
    const status = $('[data-connectivity]');
    const installButtons = document.querySelectorAll('[data-action="install-app"]');
    const installed = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
    if (status) { status.textContent = navigator.onLine ? 'Online · local preview' : 'Offline · cached pages and local data only'; status.classList.toggle('is-offline', !navigator.onLine); }
    installButtons.forEach((button) => { button.hidden = installed; button.textContent = installPromptEvent ? 'Install app' : 'Install options'; });
  }
  function registerPwaWorker() {
    if (typeof navigator === 'undefined' || !navigator.serviceWorker || typeof window === 'undefined' || !window.addEventListener) return;
    if (!pwaListenersReady) {
      pwaListenersReady = true;
      window.addEventListener('beforeinstallprompt', (event) => { event.preventDefault(); installPromptEvent = event; refreshPwaControls(); });
      window.addEventListener('appinstalled', () => { installPromptEvent = null; refreshPwaControls(); showToast('KindMeet is installed on this device.'); });
      window.addEventListener('online', refreshPwaControls); window.addEventListener('offline', refreshPwaControls);
    }
    if (!registerPwaWorker.registered) {
      const base = pwaBaseUrl();
      if (base) navigator.serviceWorker.register(new URL('service-worker.js', base).href, { scope: base.href }).then(() => { registerPwaWorker.registered = true; }).catch(() => {});
    }
    refreshPwaControls();
  }
  async function installPwa() {
    if (!installPromptEvent) { showToast('Use your browser’s menu or the Install help guide for this device.'); return; }
    installPromptEvent.prompt(); const result = await installPromptEvent.userChoice; installPromptEvent = null;
    showToast(result?.outcome === 'accepted' ? 'Installation accepted by your browser.' : 'Installation was dismissed. You can install later from the browser menu.'); refreshPwaControls();
  }

  function renderPage() {
    const renderers = {
      home, login: () => authForm('login'), register: () => authForm('register'), onboarding, discover, likes, matches, messages, profile: profilePage, settings, privacy, safety, premium, community, events, admin, verification, notifications: notificationsPage, 'video-dating': videoDating, help: helpPage, terms: termsPage,
    };
    $('#app').innerHTML = (renderers[page] || renderers.home)();
    const bind = (selector, handler) => { const form = $(selector); if (form) form.addEventListener('submit', handler); };
    bind('#help-form', (event) => { event.preventDefault(); const status = $('[data-status]', event.currentTarget); if (status) { status.textContent = 'Draft ready. It remains on this page and was not sent to support.'; status.className = 'form-status success'; } });
    bind('#auth-form', onAuthSubmit); bind('#profile-form', saveProfile); bind('#preferences-form', savePreferences); bind('#discover-filter-form', savePreferences); bind('#message-form', sendMessage); bind('#onboarding-form', saveOnboarding); bind('#story-form', saveStory); bind('#intro-form', saveIntro);
    document.querySelectorAll?.('.prompt-response-form').forEach((form) => form.addEventListener('submit', savePromptResponse));
    document.documentElement.dataset.theme = state.theme;
    refreshPwaControls(); registerPwaWorker();
  }
  function onAuthSubmit(event) {
    event.preventDefault(); const form = event.currentTarget; const status = $('[data-status]', form); const button = $('button[type="submit"]', form); if (status) status.textContent = '';
    if (button) { button.disabled = true; button.textContent = 'Please wait…'; }
    try { submitAuth(form); } catch (error) { if (status) { status.textContent = error.message; status.className = 'form-status error-text'; } if (button) { button.disabled = false; button.textContent = button.dataset.label; } }
  }
  function advanceOnboarding(direction) {
    const form = $('#onboarding-form'); if (form) saveOnboarding({ preventDefault() {}, currentTarget: form });
    const step = Number(preview.onboarding.step) || 0;
    if (direction === 'skip') { preview.onboarding = { step: 2, completed: true }; savePreview(); go(route('discover.html')); return; }
    if (direction === 'back') preview.onboarding.step = Math.max(0, step - 1);
    else if (step >= 2) { preview.onboarding = { step: 2, completed: true }; savePreview(); go(route('discover.html')); return; }
    else preview.onboarding.step = step + 1;
    savePreview(); renderPage();
  }
  function adminAction(action, button) {
    const id = button.dataset.id;
    if (action === 'admin-user') {
      const hidden = preview.adminDemo.hiddenSampleIds;
      preview.adminDemo.hiddenSampleIds = hidden.includes(id) ? hidden.filter((item) => item !== id) : [...hidden, id];
    } else if (action === 'admin-report') {
      const current = preview.adminDemo.reportStatus[id] || '';
      if (current) delete preview.adminDemo.reportStatus[id];
      else preview.adminDemo.reportStatus[id] = 'Marked reviewed locally · demo only';
    } else if (action === 'admin-verification') {
      preview.adminDemo.verificationStatus[id] = preview.adminDemo.verificationStatus[id] ? 'Not checked · demo' : 'Example label toggled · not verified';
    } else if (action === 'admin-content') {
      preview.adminDemo.contentStatus[id] = preview.adminDemo.contentStatus[id] === 'Hidden in this browser' ? 'Visible in demo' : 'Hidden in this browser';
    } else if (action === 'admin-notification') {
      preview.adminDemo.notificationStatus[id] = preview.adminDemo.notificationStatus[id] === 'Dismissed in demo' ? 'Preview only' : 'Dismissed in demo';
    } else if (action === 'admin-setting') {
      const setting = button.dataset.setting; preview.adminDemo.settings[setting] = !preview.adminDemo.settings[setting];
    }
    savePreview(); renderPage(); showToast('Demo admin state changed locally. No service action occurred.');
  }
  document.addEventListener('input', (event) => {
    if (event.target?.id !== 'admin-user-search') return;
    const q = event.target.value.trim().toLowerCase();
    document.querySelectorAll('.admin-user').forEach((row) => { row.hidden = !row.dataset.search.includes(q); });
  });
  document.addEventListener('change', (event) => {
    const target = event.target;
    if (target.matches?.('[data-action="travel-city"]')) { preview.datingControls.travelCity = target.value; savePreview(); showToast(target.value ? `Travel destination set to sample ${target.value}.` : 'Sample travel destination cleared.'); }
    if (target.matches?.('[data-action="double-date"]')) { preview.doubleDate = target.checked; savePreview(); showToast('Double-date demo preference updated locally.'); }
    if (target.matches?.('[data-action="toggle-pause"]')) { preview.datingControls.paused = target.checked; savePreview(); showToast('Sample discovery pause updated locally.'); }
    if (target.matches?.('[data-action="toggle-incognito"]')) { preview.datingControls.incognito = target.checked; savePreview(); showToast('Incognito presentation setting updated locally.'); }
    if (target.matches?.('[data-action="notification-setting"]')) { preview.notificationSettings[target.dataset.setting] = target.checked; savePreview(); showToast('Local notification preference saved.'); }
  });
  document.addEventListener('click', (event) => {
    const button = event.target.closest?.('[data-action]'); if (!button) return;
    switch (button.dataset.action) {
      case 'theme': toggleTheme(); break;
      case 'install-app': installPwa(); break;
      case 'notification-read': { const item = preview.notifications.find((notification) => notification.id === button.dataset.id); if (item) item.read = true; savePreview(); renderPage(); break; }
      case 'notifications-read-all': preview.notifications.forEach((item) => { item.read = true; }); savePreview(); renderPage(); showToast('All local notices marked read.'); break;
      case 'notifications-clear': preview.notifications = []; savePreview(); renderPage(); showToast('Local notification list cleared.'); break;
      case 'video-room': case 'video-invite': { const status = $('[data-video-status]'); if (status) status.textContent = button.dataset.action === 'video-room' ? 'Virtual room preview opened. No camera, microphone or live connection was started.' : 'Sample invitation preview ready. No one was invited or notified.'; break; }
      case 'logout': logout(); break;
      case 'swipe': performSwipe(button); break;
      case 'rewind': rewindSwipe(); break;
      case 'report': reportProfile(button); break;
      case 'block': blockProfile(button); break;
      case 'delete-account': deleteAccount(); break;
      case 'favorite': toggleFavorite(button.dataset.id); break;
      case 'clear-filters': preview.preferences = Object.assign({}, freshDefaults().preferences); savePreview(); renderPage(); break;
      case 'toggle-pause': preview.datingControls.paused = !preview.datingControls.paused; savePreview(); renderPage(); break;
      case 'toggle-incognito': preview.datingControls.incognito = !preview.datingControls.incognito; savePreview(); renderPage(); break;
      case 'refresh-picks': preview.aiDemo.dismissedRecommendationIds = []; savePreview(); renderPage(); showToast('Sample recommendations refreshed locally.'); break;
      case 'starter': { const input = $('#message-body'); if (input) { input.value = button.dataset.text || ''; input.focus(); } break; }
      case 'insert-chip': { const input = $('#message-body'); if (input) { input.value = `${input.value}${input.value ? ' ' : ''}${button.dataset.text || ''}`; input.focus(); } break; }
      case 'reaction': { const threadId = button.dataset.conversation; const sampleId = threadId.replace(/^preview-/, ''); const list = preview.messages[threadId] || (preview.messages[threadId] = (seedConversations[sampleId] || []).map((message, index) => ({ ...message, id: `seed-${sampleId}-${index}` }))); const index = Number(button.dataset.index); if (list[index]) { const reaction = button.dataset.reaction || '♡'; list[index].reaction = list[index].reaction === reaction ? '' : reaction; savePreview(); renderPage(); } break; }
      case 'media-preview': { const status = $('[data-media-status]'); const box = $('[data-media-preview]'); if (box) { box.hidden = false; box.innerHTML = button.dataset.kind === 'voice' ? '<div class="voice-placeholder"><span aria-hidden="true">◖))</span><strong>Sample voice-note preview</strong><small>No microphone, recording or audio file.</small></div>' : '<img src="assets/images/sample-maya.jpg" alt="Fictional sample photo preview"><div><strong>Sample photo/video preview</strong><small>Placeholder only · no camera, file access or upload.</small></div>'; } if (status) { status.textContent = 'Preview opened locally; nothing was captured, attached or delivered.'; status.className = 'form-status success'; } break; }
      case 'call-open': { const panel = $('#call-panel'); if (panel) { panel.hidden = false; panel.querySelector('.eyebrow').textContent = `Simulated ${button.dataset.kind} call`; } break; }
      case 'call-close': { const panel = $('#call-panel'); if (panel) panel.hidden = true; break; }
      case 'call-state': { const active = !preview.adminDemo.callActive; preview.adminDemo.callActive = active; savePreview(); button.textContent = active ? 'End simulated call' : 'Start simulated call'; const status = $('[data-call-status]'); if (status) status.textContent = active ? 'Simulated call active · no camera or microphone access.' : 'Simulated call ended.'; break; }
      case 'call-toggle': { const flag = button.dataset.flag === 'muted' ? 'callMuted' : 'callVideoPlaceholder'; preview.adminDemo[flag] = !preview.adminDemo[flag]; savePreview(); const status = $('[data-call-status]'); if (status) status.textContent = `${button.dataset.flag === 'muted' ? (preview.adminDemo[flag] ? 'Mute preview on.' : 'Mute preview off.') : (preview.adminDemo[flag] ? 'Video placeholder shown.' : 'Video placeholder hidden.')} No device is accessed.`; break; }
      case 'gallery-prev': case 'gallery-next': { const count = samples.length; const current = Number(state.user.profile.photoIndex || 0); state.user.profile.photoIndex = (current + (button.dataset.action === 'gallery-next' ? 1 : count - 1)) % count; savePreview(); renderPage(); break; }
      case 'bio-suggest': { const suggestions = ['I find joy in slow mornings, good conversation and discovering a new place one walk at a time.', 'Curious by nature, happiest with kind people, a favorite playlist and an unhurried coffee.', 'Bookshops, green spaces and trying recipes with friends are my kind of weekend.']; const target = $('#bio'); if (target) target.value = suggestions[(Number(state.user.profile.interests?.length || 0)) % suggestions.length]; const status = $('[data-helper-status]'); if (status) status.textContent = 'Predefined demo suggestion inserted as a draft. Save your profile to keep it.'; break; }
      case 'profile-tips': { const status = $('[data-helper-status]'); if (status) status.textContent = 'Sample tips: add one specific interest, answer a prompt with a small story, and say what a good conversation feels like. These are predefined suggestions, not connected AI.'; break; }
      case 'intro-preview': { const status = $('[data-status]', $('#intro-form')); const kind = button.dataset.kind || 'text'; if (status) status.textContent = `${kind === 'voice' ? 'Voice' : 'Video'} intro preview (text-only): “${state.user.profile.introScript || 'Add a short script above.'}” No media was recorded.`; break; }
      case 'onboarding-next': advanceOnboarding('next'); break;
      case 'onboarding-back': advanceOnboarding('back'); break;
      case 'onboarding-skip': advanceOnboarding('skip'); break;
      case 'story-view': preview.storiesSeen = preview.storiesSeen.includes(button.dataset.id) ? preview.storiesSeen : [...preview.storiesSeen, button.dataset.id]; savePreview(); button.classList.add('seen'); showToast('Sample story opened. Views are local and fictional.'); break;
      case 'group-toggle': { const memberships = preview.communityMemberships.length ? preview.communityMemberships : preview.joined; preview.communityMemberships = memberships.includes(button.dataset.id) ? memberships.filter((id) => id !== button.dataset.id) : [...memberships, button.dataset.id]; savePreview(); renderPage(); showToast('Sample group membership updated locally.'); break; }
      case 'poll-vote': preview.pollVotes[button.dataset.poll] = button.dataset.option; savePreview(); renderPage(); showToast('Poll vote saved in this browser only.'); break;
      case 'double-date': preview.doubleDate = !preview.doubleDate; savePreview(); renderPage(); showToast(`Double-date demo ${preview.doubleDate ? 'enabled' : 'disabled'} locally.`); break;
      case 'event-save': { const id = button.dataset.id; preview.savedEvents = preview.savedEvents.includes(id) ? preview.savedEvents.filter((item) => item !== id) : [...preview.savedEvents, id]; savePreview(); renderPage(); showToast('Sample event save updated locally. No booking was made.'); break; }
      case 'event-rsvp': { const id = button.dataset.id; preview.eventRsvps[id] = preview.eventRsvps[id] === 'going' ? '' : 'going'; savePreview(); renderPage(); showToast('Local event RSVP preview updated. No one was notified.'); break; }
      case 'plan-select': preview.checkoutSimulation = { status: 'review', selectedPlan: button.dataset.plan }; savePreview(); renderPage(); break;
      case 'checkout-start': preview.checkoutSimulation.status = 'review'; preview.checkoutSimulation.selectedPlan = preview.plan; savePreview(); renderPage(); break;
      case 'checkout-cancel': preview.checkoutSimulation.status = 'cancelled'; savePreview(); renderPage(); showToast('Demo plan selection cancelled. Current tier unchanged.'); break;
      case 'checkout-confirm': preview.plan = preview.checkoutSimulation.selectedPlan || 'free'; preview.checkoutSimulation.status = 'completed'; preview.checkoutSimulation.completedAt = new Date().toISOString(); savePreview(); renderPage(); showToast(`${planLabel(preview.plan)} demo status saved locally. No payment was taken.`); break;
      case 'plan-free': preview.plan = 'free'; preview.checkoutSimulation = { status: 'idle', selectedPlan: 'free' }; savePreview(); renderPage(); showToast('Demo tier reset to Free locally.'); break;
      case 'admin-user': case 'admin-report': case 'admin-verification': case 'admin-content': case 'admin-notification': case 'admin-setting': adminAction(button.dataset.action, button); break;
      case 'verification-preview': preview.adminDemo.verificationStatus[button.dataset.id] = preview.adminDemo.verificationStatus[button.dataset.id] ? 'Not checked · demo' : 'Example label toggled · not verified'; savePreview(); renderPage(); showToast('No identity check occurred; no badge was awarded.'); break;
    }
  });
  document.documentElement.dataset.theme = state.theme;
  renderPage();
})();
