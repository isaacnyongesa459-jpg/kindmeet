/*
 * KindMeet shared UI: navigation, mobile drawer, footer, auth-gate modal,
 * toasts, loading skeletons and PWA install helpers.
 *
 * Loaded as a classic script after config.js and data.js; helpers are global.
 */

/* ------------------------------------------------------------------ */
/* Navigation model                                                     */
/* ------------------------------------------------------------------ */

const NAV_PRIMARY = [
  { page: 'home', href: 'index.html', label: 'Home' },
  { page: 'discover', href: 'discover.html', label: 'Discover' },
  { page: 'browse', href: 'browse.html', label: 'Browse Profiles' },
  { page: 'matches', href: 'matches.html', label: 'Matches' },
  { page: 'events', href: 'events.html', label: 'Events' },
  { page: 'games', href: 'games.html', label: 'Games', badge: 'Play' },
];

const NAV_MORE = [
  { page: 'how', href: 'how-it-works.html', label: 'How It Works' },
  { page: 'membership', href: 'membership.html', label: 'Membership Plans' },
  { page: 'premium', href: 'premium.html', label: 'Premium Features' },
  { page: 'christmas', href: 'christmas.html', label: '🎄 Christmas Festival' },
  { page: 'wallet', href: 'wallet.html', label: 'Wallet' },
  { page: 'notifications', href: 'notifications.html', label: 'Notifications' },
  { page: 'security', href: 'security.html', label: 'Security' },
  { page: 'help', href: 'help.html', label: 'Help' },
  { page: 'stores', href: 'stores.html', label: 'Local Stores' },
  { page: 'about', href: 'about.html', label: 'About Us' },
  { page: 'contact', href: 'contact.html', label: 'Contact Us' },
  { page: 'faq', href: 'faq.html', label: 'FAQ' },
  { page: 'privacy', href: 'privacy.html', label: 'Privacy Policy' },
  { page: 'terms', href: 'terms.html', label: 'Terms and Conditions' },
];


const NAV_SECTIONS = [
  { title: 'Main', items: [
    ['Home','index.html','heart'], ['Discover','discover.html','sparkles'], ['Browse Profiles','browse.html','search'],
    ['Likes Received','likes.html','heart'], ['My Matches','matches.html','users'],
  ]},
  { title: 'Connect & Communicate', items: [
    ['Tap Game','games.html','dice','Play'],
    ['Messages','messages.html','message'], ['Voice Calls','messages.html?feature=voice-calls','phone'],
    ['Video Calls','messages.html?feature=video-calls','video'],
    ['Conversations','messages.html','message'],
  ]},
  { title: 'Explore KindMeet', items: [
    ['Christmas Festival','christmas.html','gift'], ['Events & Meetups','events.html','calendar','Soon'], ['Dating Communities','community.html','users','Soon'],
    ['Local Stores','stores.html','coffee','Soon'],
  ]},
  { title: 'Premium Experience', items: [
    ['KindMeet Premium','premium.html','crown'], ['Membership Plans','membership.html','crown'],
    ['See Who Likes Me','likes.html','heart'], ['Wallet','wallet.html','wallet'],
    ['Earnings','earnings.html','coins'], ['Referrals','referrals.html','gift'],
  ]},
  { title: 'KindMeet Marketplace', items: [
    ['Local Stores','stores.html','coffee','Soon'], ['Events','events.html','calendar','Soon'],
  ]},
  { title: 'Safety & Trust', items: [
    ['Verified Profiles','verification.html','shield'], ['Safety Centre','safety.html','shield'], ['Security Centre','security.html','lock'],
    ['Blocked Users','security.html#blocked','lock'],
    ['Privacy Centre','privacy.html','eyeoff'], ['Dating Safety Tips','safety.html','info'],
  ]},
  { title: 'Account', items: [
    ['My Dashboard','dashboard.html','user'], ['My Profile','profile.html','user'], ['Edit Profile','settings.html','settings'],
    ['Subscription Management','membership.html','crown'], ['Notifications','notifications.html','bell'],
    ['Wallet','wallet.html','wallet'], ['Settings','settings.html','settings'],
  ]},
  { title: 'Preferences', items: [
    ['Language','settings.html#language-select','globe'], ['Country & Region','settings.html#country-region','map'],
    ['Currency','settings.html#currency','gift'],
    ['Appearance','settings.html#appearance','settings'], ['Notification Preferences','notifications.html','mail'], ['Privacy Preferences','settings.html#privacy-preferences','lock'],
  ]},
  { title: 'Support', items: [
    ['How It Works','how-it-works.html','info'], ['About KindMeet','about.html','heart'], ['Contact Us','contact.html','mail'],
    ['Help Centre','help.html','info'], ['FAQ','faq.html','info'], ['Security','security.html','shield'], ['Privacy Policy','privacy.html','lock'], ['Terms & Conditions','terms.html','info'],
  ]},
];

const NAV_FOOTER_GROUPS = [
  {
    title: 'Explore',
    links: [
      { href: 'discover.html', label: 'Discover' },
      { href: 'christmas.html', label: '🎄 Christmas Festival' },
      { href: 'games.html', label: 'Tap Game' },
      { href: 'browse.html', label: 'Browse Profiles' },
      { href: 'matches.html', label: 'Matches' },
      { href: 'events.html', label: 'Events' },
      { href: 'stores.html', label: 'Local Stores' },
    ],
  },
  {
    title: 'Company',
    links: [
      { href: 'about.html', label: 'About Us' },
      { href: 'how-it-works.html', label: 'How It Works' },
      { href: 'contact.html', label: 'Contact Us' },
      { href: 'help.html', label: 'Help Centre' },
      { href: 'faq.html', label: 'FAQ' },
      { href: 'community.html', label: 'Communities' },
    ],
  },
  {
    title: 'Membership',
    links: [
      { href: 'membership.html', label: 'Membership Plans' },
      { href: 'premium.html', label: 'Premium Features' },
      { href: 'wallet.html', label: 'Wallet' },
      { href: 'notifications.html', label: 'Notifications' },
      { href: 'safety.html', label: 'Safety Centre' },
      { href: 'security.html', label: 'Security Centre' },
      { href: 'verification.html', label: 'Verification' },
      { href: 'login.html', label: 'Log in' },
    ],
  },
  {
    title: 'Legal',
    links: [
      { href: 'privacy.html', label: 'Privacy Policy' },
      { href: 'terms.html', label: 'Terms and Conditions' },
    ],
  },
];

/* All page keys that belong to the public navigation (used for active state). */
const PAGE_TITLES = {
  home: 'Home',
  discover: 'Discover',
  browse: 'Browse Profiles',
  profile: 'Profile',
  matches: 'Matches',
  events: 'Events',
  how: 'How It Works',
  membership: 'Membership Plans',
  premium: 'Premium Features',
  stores: 'Local Stores',
  about: 'About Us',
  contact: 'Contact Us',
  faq: 'FAQ',
  privacy: 'Privacy Policy',
  terms: 'Terms and Conditions',
  login: 'Log in',
  register: 'Sign up',
  dashboard: 'Dashboard',
  likes: 'Likes',
  messages: 'Messages',
  settings: 'Settings',
  safety: 'Safety Centre',
  verification: 'Verification',
  community: 'Communities',
  wallet: 'Wallet',
  earnings: 'Earnings',
  referrals: 'Referrals',
  notifications: 'Notifications',
  security: 'Security Centre',
  help: 'Help Centre',
  games: 'Tap Game',
  christmas: 'Christmas Love Festival',
};

/* Mobile bottom navigation: Discover, Likes, Messages, Wallet, Profile.
 * Games stays reachable from the desktop primary nav, drawer and footer. */
const NAV_BOTTOM = [
  { page: 'discover', href: 'discover.html', label: 'Discover', glyph: 'sparkles' },
  { page: 'likes', href: 'likes.html', label: 'Likes', glyph: 'heart' },
  { page: 'messages', href: 'messages.html', label: 'Messages', glyph: 'message' },
  { page: 'wallet', href: 'wallet.html', label: 'Wallet', glyph: 'wallet' },
  { page: 'profile', href: 'profile.html', label: 'Profile', glyph: 'user' },
];
/* Pages without their own bottom-nav tab highlight their closest tab. */
const BOTTOM_ACTIVE = {
  home: 'discover', browse: 'discover', games: 'discover', christmas: 'discover',
  matches: 'messages',
  dashboard: 'profile', settings: 'profile',
  earnings: 'wallet', referrals: 'wallet', premium: 'wallet', membership: 'wallet',
};


/* Kiswahili (and future locales): nav labels translate through
 * locales/*.json keys; English label is the fallback and default. */
const NAV_LABEL_KEYS = {
  'Home': 'nav.home', 'Discover': 'nav.discover', 'Browse Profiles': 'nav.browse',
  'Matches': 'nav.matches', 'My Matches': 'nav.myMatches', 'Events': 'nav.events',
  'Games': 'nav.games', 'Tap Game': 'nav.tapGame', 'How It Works': 'nav.howItWorks',
  'Membership Plans': 'nav.membership', 'Premium Features': 'nav.premiumFeatures',
  'KindMeet Premium': 'nav.premium', 'Christmas Festival': 'nav.christmas',
  'Wallet': 'nav.wallet', 'Notifications': 'nav.notifications', 'Security': 'nav.security',
  'Help': 'nav.help', 'Help Centre': 'nav.helpCentre', 'Local Stores': 'nav.stores',
  'About Us': 'nav.about', 'Contact Us': 'nav.contact', 'FAQ': 'nav.faq',
  'Privacy Policy': 'nav.privacy', 'Terms and Conditions': 'nav.terms',
  'Terms & Conditions': 'nav.terms', 'Likes': 'nav.likes', 'Likes Received': 'nav.likesReceived',
  'See Who Likes Me': 'nav.seeWhoLikesMe', 'Messages': 'nav.messages',
  'Voice Calls': 'nav.voiceCalls', 'Video Calls': 'nav.videoCalls',
  'Conversations': 'nav.conversations', 'Profile': 'nav.profile',
  'My Profile': 'nav.myProfile', 'Edit Profile': 'nav.editProfile',
  'My Dashboard': 'nav.dashboard', 'Settings': 'nav.settings',
  'Earnings': 'nav.earnings', 'Referrals': 'nav.referrals',
  'Verified Profiles': 'nav.verifiedProfiles', 'Safety Centre': 'nav.safety',
  'Security Centre': 'nav.securityCentre', 'Blocked Users': 'nav.blockedUsers',
  'Privacy Centre': 'nav.privacyCentre', 'Dating Safety Tips': 'nav.safetyTips',
  'Subscription Management': 'nav.subscription', 'Language': 'nav.language',
  'Country & Region': 'nav.countryRegion', 'Currency': 'nav.currency',
  'Appearance': 'nav.appearance', 'Notification Preferences': 'nav.notificationPreferences',
  'Privacy Preferences': 'nav.privacyPreferences', 'Events & Meetups': 'nav.eventsMeetups',
  'Dating Communities': 'nav.communities', 'Verification': 'nav.verification',
  'Log in': 'nav.login', 'Sign up': 'nav.signup', 'Sign Out': 'nav.signOut',
  'Main': 'nav.sectionMain', 'Connect & Communicate': 'nav.sectionConnect',
  'Explore KindMeet': 'nav.sectionExplore', 'Premium Experience': 'nav.sectionPremium',
  'KindMeet Marketplace': 'nav.sectionMarketplace', 'Safety & Trust': 'nav.sectionSafety',
  'Account': 'nav.sectionAccount', 'Preferences': 'nav.sectionPreferences',
  'Support': 'nav.sectionSupport', 'Explore': 'nav.sectionExploreShort',
  'Company': 'nav.sectionCompany', 'Membership': 'nav.sectionMembership',
  'Legal': 'nav.sectionLegal', 'More': 'nav.more',
};
function trLabel(label) {
  const key = NAV_LABEL_KEYS[label];
  if (!key || !window.KINDMEET_I18N) return label;
  const value = window.KINDMEET_I18N.t(key);
  return value && value !== key ? value : label;
}

function bottomNavMarkup(active) {
  const current = BOTTOM_ACTIVE[active] || active;
  return `<nav class="km-bottom-nav" aria-label="Primary">
    ${NAV_BOTTOM.map((item) => `<a href="${KM_BASE}${item.href}" data-nav-page="${item.page}"${item.page === current ? ' class="active" aria-current="page"' : ''}>${icon(item.glyph, 21)}<span>${trLabel(item.label)}</span>${item.page === 'messages' ? '<span class="km-nav-badge" data-messages-unread hidden></span>' : ''}</a>`).join('')}
  </nav>`;
}

/* Bottom-nav Messages unread badge: real count from
 * GET /api/messages/unread-count ({totalUnread}), capped at 99+.
 * Refreshed on render (throttled), every minute while signed in,
 * and immediately when app.js reports a new total (mark-read,
 * conversation list, socket events) via window.KindMeetUnread. */
let messagesUnreadCount = 0;
let messagesUnreadFetchedAt = 0;
let messagesUnreadTimer = null;

function setMessagesUnreadBadge(count) {
  messagesUnreadCount = Math.max(0, Number(count) || 0);
  document.querySelectorAll('[data-messages-unread]').forEach((badge) => {
    badge.textContent = messagesUnreadCount > 99 ? '99+' : String(messagesUnreadCount);
    badge.hidden = messagesUnreadCount === 0;
    const link = badge.closest('a');
    if (link) {
      link.setAttribute('aria-label', messagesUnreadCount
        ? `Messages, ${messagesUnreadCount} unread`
        : 'Messages');
    }
  });
}

async function refreshMessagesUnreadBadge(force = false) {
  if (document.body?.dataset.page === 'admin' || !isSignedIn()
    || typeof api !== 'function' || (typeof connected === 'function' && !connected())) {
    setMessagesUnreadBadge(0);
    return;
  }
  if (!force && Date.now() - messagesUnreadFetchedAt < 15000) {
    setMessagesUnreadBadge(messagesUnreadCount);
    return;
  }
  messagesUnreadFetchedAt = Date.now();
  try {
    const result = await api('/api/messages/unread-count');
    setMessagesUnreadBadge(result?.totalUnread ?? result?.unreadCount ?? result?.count ?? 0);
  } catch { /* keep the last known badge; next poll retries */ }
}

function startMessagesUnreadPolling() {
  if (messagesUnreadTimer) return;
  refreshMessagesUnreadBadge();
  messagesUnreadTimer = setInterval(() => {
    if (!document.hidden) refreshMessagesUnreadBadge(true);
  }, 60000);
  window.addEventListener('kindmeet:session', () => refreshMessagesUnreadBadge(true));
}

window.KindMeetUnread = {
  set: (count) => { messagesUnreadFetchedAt = Date.now(); setMessagesUnreadBadge(count); },
  refresh: refreshMessagesUnreadBadge,
};

/* Topbar notification bell (signed-in only, never on admin): real unread
 * count from GET /api/notifications/unread-count ({unreadCount}), capped
 * at 99+. Refreshed on render (throttled), every minute while signed in,
 * on window focus / tab visible again, on kindmeet:session, and whenever
 * the notifications page reports a change via window.KindMeetNotifications.
 * The backend does not emit a notification socket event yet, so polling
 * is the source of truth (app.js also refreshes on 'notification:new'
 * if the chat socket ever receives one). */
let notificationsUnreadCount = 0;
let notificationsUnreadFetchedAt = 0;
let notificationsUnreadTimer = null;
let notificationsListenersBound = false;

function notificationBellMarkup() {
  if (document.body?.dataset.page === 'admin' || !getSession()) return '';
  const label = notificationsUnreadCount
    ? `Notifications, ${notificationsUnreadCount} unread`
    : 'Notifications';
  return `<a class="km-bell" href="${KM_BASE}notifications.html" data-notifications-bell aria-label="${label}" title="Notifications">${icon('bell', 20)}<span class="km-bell-badge" data-notifications-unread${notificationsUnreadCount ? '' : ' hidden'}>${notificationsUnreadCount > 99 ? '99+' : notificationsUnreadCount || ''}</span></a>`;
}

function setNotificationsUnreadBadge(count) {
  notificationsUnreadCount = Math.max(0, Number(count) || 0);
  document.querySelectorAll('[data-notifications-unread]').forEach((badge) => {
    badge.textContent = notificationsUnreadCount > 99 ? '99+' : String(notificationsUnreadCount);
    badge.hidden = notificationsUnreadCount === 0;
    const link = badge.closest('a');
    if (link) {
      link.setAttribute('aria-label', notificationsUnreadCount
        ? `Notifications, ${notificationsUnreadCount} unread`
        : 'Notifications');
    }
  });
}

async function refreshNotificationsUnreadBadge(force = false) {
  if (document.body?.dataset.page === 'admin' || !isSignedIn()
    || typeof api !== 'function' || (typeof connected === 'function' && !connected())) {
    setNotificationsUnreadBadge(0);
    return;
  }
  if (!force && Date.now() - notificationsUnreadFetchedAt < 15000) {
    setNotificationsUnreadBadge(notificationsUnreadCount);
    return;
  }
  notificationsUnreadFetchedAt = Date.now();
  try {
    const result = await api('/api/notifications/unread-count');
    setNotificationsUnreadBadge(result?.unreadCount ?? result?.count ?? 0);
  } catch { /* keep the last known badge; next poll retries */ }
}

function startNotificationsUnreadPolling() {
  if (!notificationsListenersBound) {
    notificationsListenersBound = true;
    window.addEventListener('kindmeet:session', () => syncNotificationBell(true));
    window.addEventListener('focus', () => { if (!document.hidden) refreshNotificationsUnreadBadge(); });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) refreshNotificationsUnreadBadge();
    });
  }
  if (notificationsUnreadTimer) return;
  refreshNotificationsUnreadBadge();
  notificationsUnreadTimer = setInterval(() => {
    if (!document.hidden) refreshNotificationsUnreadBadge(true);
  }, 60000);
}

/* The header re-renders with the page (and refreshHeader swaps the auth
 * slot on session changes), so re-apply the bell to the fresh topbar:
 * insert it for signed-in members, remove it for guests, restore the
 * known badge immediately, then refetch (throttled) + keep polling. */
function syncNotificationBell(forceRefresh = false) {
  if (document.body?.dataset.page === 'admin') return;
  const actions = document.querySelector('.topbar .top-actions');
  if (!actions) return;
  const existing = actions.querySelector('[data-notifications-bell]');
  if (!getSession()) {
    existing?.remove();
    setNotificationsUnreadBadge(0);
    return;
  }
  if (!existing) {
    const authSlot = actions.querySelector('.auth-slot');
    if (authSlot) authSlot.insertAdjacentHTML('beforebegin', notificationBellMarkup());
    else actions.insertAdjacentHTML('afterbegin', notificationBellMarkup());
  }
  setNotificationsUnreadBadge(notificationsUnreadCount);
  startNotificationsUnreadPolling();
  refreshNotificationsUnreadBadge(forceRefresh);
}

window.KindMeetNotifications = {
  set: (count) => { notificationsUnreadFetchedAt = Date.now(); setNotificationsUnreadBadge(count); },
  refresh: refreshNotificationsUnreadBadge,
};

/* Relocate the single bottom nav to <body> level. position:fixed is trapped
 * by any ancestor with transform/filter/will-change/contain (that was the
 * original bug: the #app page-fade transform made the nav scroll with the
 * page). As a direct child of body, no shell/page animation can ever
 * displace it again. Re-renders replace #app, so this runs on every
 * 'kindmeet:rendered' and de-duplicates: the freshly rendered nav (inside
 * #app, first in DOM order) wins and carries the current active tab. */
function mountBottomNav() {
  if (document.body?.dataset.page === 'admin') return;
  const navs = document.querySelectorAll('.km-bottom-nav');
  if (!navs.length) { syncNotificationBell(); return; }
  const [nav, ...duplicates] = navs;
  duplicates.forEach((el) => el.remove());
  if (nav.parentElement !== document.body) document.body.appendChild(nav);
  // Fresh markup starts with a hidden badge: re-apply the known count
  // immediately, then refetch (throttled) + keep the minute poll alive.
  setMessagesUnreadBadge(messagesUnreadCount);
  startMessagesUnreadPolling();
  refreshMessagesUnreadBadge();
  // The topbar re-rendered with the page: re-apply the notification bell.
  syncNotificationBell();
}

/* ------------------------------------------------------------------ */
/* Inline icons (stroke SVG, lucide-style)                              */
/* ------------------------------------------------------------------ */

const ICON_PATHS = {
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  video: '<rect x="3" y="5" width="13" height="14" rx="2"/><path d="m16 10 5-3v10l-5-3"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  map: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  heart: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  users: '<circle cx="9" cy="8" r="4"/><path d="M1 21a8 8 0 0 1 16 0M17 4.5a4 4 0 0 1 0 7M23 21a8 8 0 0 0-5-7.4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  star: '<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1Z"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/>',
  sparkles: '<path d="m12 3 1.9 5.8L20 10l-6.1 1.2L12 17l-1.9-5.8L4 10l6.1-1.2Z"/><path d="M19 17v4M17 19h4"/>',
  zap: '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8Z"/>',
  infinity: '<path d="M6 12c0-2 1.5-4 4-4 3 0 4 8 8 8a4 4 0 0 0 0-8c-4 0-5 8-8 8-2.5 0-4-2-4-4Z"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  eyeoff: '<path d="M9.9 4.2A9.1 9.1 0 0 1 12 4c7 0 10 8 10 8a17.6 17.6 0 0 1-2.2 3.2M6.6 6.6C3.7 8.6 2 12 2 12s3 8 10 8a9.7 9.7 0 0 0 5.4-1.6M2 2l20 20"/>',
  handshake: '<path d="m11 17 2 2a1 1 0 1 0 3-3M14 14l2.5 2.5a1 1 0 1 0 3-3L12 6l-2 2-2-2-3 3 3 3"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  login: '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3"/>',
  mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/>',
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2Z"/>',
  message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z"/>',
  bookmark: '<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2Z"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9c.14.4.36.76.66 1.05.3.3.66.5 1.05.64H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7M7.5 8a2.5 2.5 0 0 1 0-5C11 3 12 8 12 8s1-5 4.5-5a2.5 2.5 0 0 1 0 5"/>',
  coffee: '<path d="M17 8h1a4 4 0 1 1 0 8h-1M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4ZM6 2v2M10 2v2M14 2v2"/>',
  crown: '<path d="m2 6 4 4 6-6 6 6 4-4v12H2Z"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 15-6.7L21 8M21 3v5h-5M21 12a9 9 0 0 1-15 6.7L3 16M3 21v-5h5"/>',
  wallet: '<path d="M21 12V7H5a2 2 0 0 1 0-4h14v4"/><path d="M3 5v14a2 2 0 0 0 2 2h16v-5"/><path d="M18 12a2 2 0 0 0 0 4h4v-4Z"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  coins: '<circle cx="8" cy="8" r="6"/><path d="M18.09 10.37A6 6 0 1 1 10.34 18"/><path d="M7 6h1v4"/><path d="m16.71 13.88.7.71-2.82 2.82"/>',
  dice: '<rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="8.5" cy="8.5" r="1.4" fill="currentColor" stroke="none"/><circle cx="15.5" cy="15.5" r="1.4" fill="currentColor" stroke="none"/><circle cx="15.5" cy="8.5" r="1.4" fill="currentColor" stroke="none"/><circle cx="8.5" cy="15.5" r="1.4" fill="currentColor" stroke="none"/>',
};

function icon(name, size = 18, cls = '') {
  const paths = ICON_PATHS[name] || ICON_PATHS.info;
  return `<svg class="icon ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}

/* ------------------------------------------------------------------ */
/* Session helpers                                                      */
/* ------------------------------------------------------------------ */

const SESSION_KEY = 'kindmeet_session';
/* The admin console lives one directory deeper (admin/index.html), so every
 * root-relative link, fetch and the service worker must be prefixed there. */
const KM_BASE = document.body?.dataset.page === 'admin' ? '../' : '';

/* Keys written by earlier local-only builds. They are removed on sight so no
 * stale local account, wallet or notification data can resurface. */
const LEGACY_LOCAL_KEYS = [
  'kindmeet_demo', 'kindmeet_demo_seen', 'kindmeet_demo_likes', 'kindmeet_demo_favs',
  'kindmeet_demo_plan', 'kindmeet_wallet_v1', 'kindmeet_notifications_v1',
  'kindmeet_security_v1', 'kindmeet_party_v1', 'kindmeet_profile',
];

function clearLegacyLocalData() {
  try {
    LEGACY_LOCAL_KEYS.forEach((key) => localStorage.removeItem(key));
    const raw = localStorage.getItem(SESSION_KEY);
    if (raw && JSON.parse(raw)?.demo) localStorage.removeItem(SESSION_KEY);
  } catch {}
}

function getSession() {
  if (typeof state !== 'undefined' && state.user) {
    return { id: state.user.id || '', name: state.user.profile?.displayName || state.user.displayName || state.user.email || 'Member', email: state.user.email || '', role: state.user.role || '', adminRole: state.user.adminRole || '' };
  }
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (raw) {
      const session = JSON.parse(raw);
      if (session && !session.demo && session.email) return session;
    }
  } catch {}
  return null;
}

const isSignedIn = () => Boolean(getSession());

async function signOut() {
  // Always ask the API to revoke the httpOnly refresh cookie, even when the
  // in-memory access token is already gone (e.g. after a failed refresh);
  // otherwise the cookie session would survive sign-out on a shared device.
  if (typeof connected === 'function' && connected()) {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch {}
  }
  if (typeof state !== 'undefined') { state.accessToken = null; state.user = null; }
  localStorage.removeItem(SESSION_KEY);
  clearLegacyLocalData();
  toast('You have been signed out.', 'info');
  window.dispatchEvent(new CustomEvent('kindmeet:session'));
}

function currentPathWithQuery() {
  const file = location.pathname.split('/').pop() || 'index.html';
  return `${document.body?.dataset.page === 'admin' ? 'admin/' : ''}${file}${location.search}`;
}

/* ------------------------------------------------------------------ */
/* Auth gate                                                            */
/* ------------------------------------------------------------------ */

function gateMarkup() {
  const next = encodeURIComponent(currentPathWithQuery());
  return `<div class="modal-backdrop" data-gate-close></div>
  <div class="modal-card gate" role="dialog" aria-modal="true" aria-labelledby="gate-title" aria-describedby="gate-desc" tabindex="-1">
    <button class="modal-x" type="button" data-gate-close aria-label="Close">${icon('close', 20)}</button>
    <div class="gate-icon">${icon('lock', 26)}</div>
    <h2 id="gate-title">Create a free account or sign in to continue.</h2>
    <p id="gate-desc" class="muted" data-gate-reason>Browsing is always free. You only need an account for member features.</p>
    <div class="gate-actions">
      <a class="btn btn-primary full" href="${KM_BASE}register.html?next=${next}">Create free account</a>
      <a class="btn btn-outline full" href="${KM_BASE}login.html?next=${next}">Sign in</a>
    </div>
    <p class="muted small">Just exploring? <a href="${KM_BASE}how-it-works.html">See how KindMeet works</a> — no account needed.</p>
  </div>`;
}

/**
 * Runs an account-specific action, or shows the sign-in gate for guests.
 * @param {() => void|Promise<void>} action
 * @param {string} reason  Short sentence explaining what needs an account.
 */
function requireAuth(action, reason = 'You only need an account for member features.') {
  if (isSignedIn()) return action();
  openGate(reason);
}

function openGate(reason) {
  closeGate();
  const root = document.getElementById('gate-root');
  if (!root) return;
  root.innerHTML = gateMarkup();
  root.querySelector('[data-gate-reason]').textContent = reason;
  root.hidden = false;
  document.body.classList.add('no-scroll');
  setTimeout(() => root.querySelector('.modal-card')?.focus(), 10);
}

function closeGate() {
  const root = document.getElementById('gate-root');
  if (!root || root.hidden) return;
  root.hidden = true;
  root.innerHTML = '';
  document.body.classList.remove('no-scroll');
}

function bindGateEvents() {
  const root = document.getElementById('gate-root');
  root.addEventListener('click', (event) => {
    if (event.target.closest('[data-gate-close]')) closeGate();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !root.hidden) closeGate();
  });
}

/* ------------------------------------------------------------------ */
/* Toasts                                                               */
/* ------------------------------------------------------------------ */

function toast(message, variant = 'default', ms = 2800) {
  let host = document.getElementById('toast-host');
  if (!host) {
    host = document.createElement('div');
    host.id = 'toast-host';
    host.setAttribute('role', 'status');
    host.setAttribute('aria-live', 'polite');
    document.body.appendChild(host);
  }
  const el = document.createElement('div');
  el.className = `toast toast-${variant}`;
  el.innerHTML = `${icon(variant === 'error' ? 'info' : variant === 'success' ? 'check' : 'sparkles', 16)}<span></span>`;
  el.querySelector('span').textContent = message;
  host.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 250); }, ms);
}

/* ------------------------------------------------------------------ */
/* Loading / empty states                                               */
/* ------------------------------------------------------------------ */

function skeletonCard() {
  return `<article class="card skeleton-card" aria-hidden="true">
    <div class="sk sk-image"></div>
    <div class="sk-body"><div class="sk sk-line w60"></div><div class="sk sk-line w40"></div><div class="sk sk-line w90"></div><div class="sk sk-tags"><span></span><span></span><span></span></div></div>
  </article>`;
}

const skeletonGrid = (count = 6) => `<div class="grid" aria-busy="true" aria-label="Loading profiles">${Array.from({ length: count }, skeletonCard).join('')}</div>`;

function emptyState({ iconName = 'search', title = 'Nothing here yet', text = '', action = '' } = {}) {
  return `<div class="card panel empty-state" role="status">
    <div class="empty-icon">${icon(iconName, 28)}</div>
    <h3>${escapeHtml(title)}</h3>
    <p class="muted">${escapeHtml(text)}</p>
    ${action}
  </div>`;
}

/* ------------------------------------------------------------------ */
/* Layout: header, drawer, footer                                       */
/* ------------------------------------------------------------------ */

const BRAND = `<span class="brand-mark" aria-hidden="true">${icon('heart', 20)}</span>kind<span>meet</span>`;

function navLink(item, active) {
  const isActive = item.page === active;
  return `<a class="nav-link${isActive ? ' active' : ''}" href="${item.href}"${isActive ? ' aria-current="page"' : ''}>${trLabel(item.label)}${item.badge ? `<span class="nav-badge">${item.badge}</span>` : ''}</a>`;
}

function sidebarItem([label, href, glyph, badge], active) {
  const target = href.split('?')[0].replace('.html', '');
  const pageKey = ({ 'how-it-works': 'how' })[target] || target;
  const activePage = pageKey === 'index' ? active === 'home' : pageKey === active;
  return `<a class="sidebar-link${activePage ? ' active' : ''}" href="${href}" data-drawer-link${activePage ? ' aria-current="page"' : ''}>${icon(glyph, 17)}<span class="sidebar-link-label">${trLabel(label)}</span>${badge ? `<span class="sidebar-badge${badge === 'Not connected' ? ' is-muted' : ''}">${badge}</span>` : ''}</a>`;
}

function headerAuth() {
  const session = getSession();
  if (!session) {
    return `<a class="btn btn-soft hide-mobile" href="${KM_BASE}login.html">${trLabel('Log in')}</a><a class="btn btn-primary" href="${KM_BASE}register.html">${trLabel('Sign up')}</a>`;
  }
  const initial = escapeHtml((session.name || 'M').trim().charAt(0).toUpperCase());
  return `<a class="user-chip" href="${KM_BASE}dashboard.html" title="Your dashboard"><span class="avatar">${initial}</span><span class="hide-mobile">${escapeHtml((session.name || 'Member').split(' ')[0])}</span></a>
    <button class="btn-icon hide-mobile" type="button" data-signout aria-label="Sign out" title="Sign out">${icon('logout', 18)}</button>`;
}


/* Language selector for the nav drawer: same five supported languages as
 * Settings, switchable any time and persisted by i18n.js (which also
 * syncs the choice to the member's account preference when signed in). */
function languageSelectorMarkup() {
  const i18n = window.KINDMEET_I18N;
  const options = i18n?.languageOptions?.() || [
    { code: 'en', label: 'English' }, { code: 'sw', label: 'Kiswahili' },
    { code: 'fr', label: 'Français' }, { code: 'ar', label: 'العربية' },
    { code: 'ur', label: 'اردو' },
  ];
  const current = i18n?.current || 'en';
  const label = i18n?.t('language.selectorLabel');
  return `<div class="drawer-language"><label class="form-label" for="drawer-language-select">${escapeHtml(label && label !== 'language.selectorLabel' ? label : 'Language')}</label><select class="select" id="drawer-language-select" data-language-select aria-label="Language">${options.map((option) => `<option value="${option.code}"${option.code === current ? ' selected' : ''}>${escapeHtml(option.label)}</option>`).join('')}</select></div>`;
}

function headerMarkup(active, admin) {
  if (admin) {
    return `<div class="shell"><header class="topbar">
      <a class="brand" href="../index.html">${BRAND}</a>
      <span class="muted">Admin workspace</span>
      <a class="btn btn-primary" href="../index.html">Exit</a>
    </header>`;
  }
  const moreActive = NAV_MORE.some((item) => item.page === active);
  return `<div class="shell">
  <a class="skip-link" href="#main">Skip to content</a>
  <header class="topbar" id="topbar">
    <a class="brand" href="index.html" aria-label="KindMeet home">${BRAND}</a>
    <nav class="nav" aria-label="Primary">${NAV_PRIMARY.map((item) => navLink(item, active)).join('')}
      <details class="nav-more${moreActive ? ' is-active' : ''}">
        <summary class="nav-link"${moreActive ? ' aria-current="true"' : ''}>${trLabel('More')} ${icon('chevron', 14)}</summary>
        <div class="nav-menu" role="menu">
          ${NAV_MORE.map((item) => navLink(item, active).replace('class="nav-link', 'class="menu-link')).join('')}
        </div>
      </details>
    </nav>
    <div class="top-actions" id="top-actions">
      <button class="btn btn-soft hide-mobile install-btn" type="button" data-install hidden>${icon('download', 16)} Install app</button>
      ${notificationBellMarkup()}
      <div class="auth-slot">${headerAuth()}</div>
      <button class="hamburger" type="button" id="menu-toggle" aria-label="Open KindMeet navigation" aria-expanded="false" aria-controls="drawer">${icon('menu', 22)}</button>
    </div>
  </header>
  <div class="drawer-backdrop" id="drawer-backdrop" hidden></div>
  <aside class="drawer" id="drawer" aria-label="KindMeet navigation" aria-hidden="true" hidden>
    <div class="drawer-head"><a class="brand" href="index.html">${BRAND}</a><button class="btn-icon" type="button" id="drawer-close" aria-label="Close navigation">${icon('close', 20)}</button></div>
    <div class="drawer-auth">${headerAuth()}</div>
    ${languageSelectorMarkup()}
    <nav class="drawer-nav" aria-label="KindMeet sections">
      ${NAV_SECTIONS.map((section) => `<section class="drawer-section"><h2 class="drawer-title">${trLabel(section.title)}</h2><div class="drawer-group">${section.items.map((item) => sidebarItem(item, active)).join('')}</div></section>`).join('')}
      ${getSession() ? `<button class="sidebar-link sidebar-signout" type="button" data-signout>${icon('logout', 17)}<span class="sidebar-link-label">${trLabel('Sign Out')}</span></button>` : ''}
    </nav>
    <button class="btn btn-soft full install-btn" type="button" data-install hidden>${icon('download', 16)} Install app</button>
  </aside>`;
}


/* Official KindMeet social accounts — single source of truth. Exact URLs
   as provided; do not modify or invent handles. */
const SOCIAL_LINKS = [
  { id: 'instagram', name: 'Instagram', action: 'Follow', url: 'https://www.instagram.com/kindmeet.love?lqvp=MWZwcDVraXoxcXl1dQ==', description: 'Photos, stories and community moments from KindMeet.' },
  { id: 'facebook', name: 'Facebook', action: 'Follow', url: 'https://www.facebook.com/share/1FTSiqbqwh/', description: 'News, updates and conversations with our community.' },
  { id: 'telegram', name: 'Telegram', action: 'Join', url: 'https://t.me/kindmeetlove', description: 'Announcements and updates, straight to your phone.' },
  { id: 'whatsapp', name: 'WhatsApp Channel', action: 'Join', url: 'https://whatsapp.com/channel/0029VbDz7PX05MUVtqxl6F3q', description: 'Channel updates on WhatsApp — no group chat, just news.' },
  { id: 'tiktok', name: 'TikTok', action: 'Follow', url: 'https://www.tiktok.com/@kindmeet.love?_r=1&_t=ZS-9CTb6UzFzUn', description: 'Short videos, dating tips and KindMeet highlights.' },
  { id: 'x', name: 'X', action: 'Follow', url: 'https://x.com/kindmeetlove', description: 'Updates and conversation on X.' },
  { id: 'gmail', name: 'Gmail', action: 'Email us', url: 'mailto:Kindmeet.love@gmail.com', description: 'Questions, support and partnership enquiries.' },
];

const SOCIAL_ICON_PATHS = {
  instagram: '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.2" cy="6.8" r="1" fill="currentColor" stroke="none"/>',
  facebook: '<path d="M15.5 3H13a4 4 0 0 0-4 4v2.5H6.5V13H9v8h3.6v-8h2.7l.5-3.5h-3.2V7.2c0-.7.5-1.2 1.2-1.2h1.7z" fill="currentColor" stroke="none"/>',
  telegram: '<path d="M21 4 3.4 11.1c-.9.35-.87 1.35-.16 1.7l4.5 1.4 1.75 5.3c.22.6.11.84.72.84.47 0 .68-.22.94-.48l2.25-2.2 4.7 3.46c.86.48 1.48.23 1.7-.8l3.08-14.5c.3-1.25-.45-1.82-1.28-1.42zM8.1 13.5l9.7-6.1c.46-.28.88-.13.54.16l-8.24 7.44-.33 3.5z" fill="currentColor" stroke="none"/>',
  whatsapp: '<path d="M12 3.5a8.5 8.5 0 0 0-7.3 12.8L3.5 20.5l4.3-1.1A8.5 8.5 0 1 0 12 3.5zm4.9 12.1c-.2.6-1.2 1.1-1.7 1.2-.4.1-1 .2-3.1-.7-2.6-1-4.3-3.7-4.4-3.9-.1-.2-1.1-1.4-1.1-2.7s.7-1.9.9-2.2c.2-.2.5-.3.7-.3h.5c.2 0 .4 0 .6.5l.9 2.1c.1.2.1.4 0 .6l-.4.6-.4.5c-.1.1-.3.3-.1.6.2.3.8 1.3 1.7 2.1 1.2 1 2.1 1.4 2.4 1.5.3.1.5.1.6-.1l1-1.2c.2-.3.4-.2.7-.1l2 .9c.3.2.5.3.6.4 0 .1 0 .7-.2 1.2z" fill="currentColor" stroke="none"/>',
  tiktok: '<path d="M16.6 3c.4 2.3 1.9 3.9 4.4 4.1v3c-1.7 0-3.2-.5-4.4-1.4v6.6c0 3.4-2.4 5.7-5.6 5.7A5.5 5.5 0 0 1 5.5 15.5c0-3.2 2.7-5.7 6-5.4v3.1c-1.5-.4-2.9.7-2.9 2.3 0 1.4 1.1 2.4 2.4 2.4 1.5 0 2.5-1.1 2.5-2.9V3z" fill="currentColor" stroke="none"/>',
  x: '<path d="M17.9 3H21l-6.8 7.8L22.2 21h-6.3l-4.9-6.4L5.4 21H2.2l7.3-8.3L2 3h6.4l4.4 5.9L17.9 3zm-1.1 16.1h1.7L7.6 4.8H5.8l11 14.3z" fill="currentColor" stroke="none"/>',
  gmail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 7 8.5 6 8.5-6"/>',
};

function socialIcon(id, size = 20) {
  return `<svg class="social-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${SOCIAL_ICON_PATHS[id] || ''}</svg>`;
}

/* External http links open safely in a new tab; mailto links stay in-place
   so the visitor's email app opens without a blank browser tab. */
function socialLinkAttrs(l) {
  return l.url.startsWith('mailto:') ? '' : ' target="_blank" rel="noopener noreferrer"';
}

function socialIconsMarkup() {
  return `<nav class="footer-social" aria-label="KindMeet on social media">${SOCIAL_LINKS.map((l) => `<a class="footer-social-link social-${l.id}" href="${l.url}"${socialLinkAttrs(l)} aria-label="${l.url.startsWith('mailto:') ? `Email KindMeet at ${l.url.slice(7)}` : `KindMeet on ${l.name} (opens in a new tab)`}">${socialIcon(l.id, 20)}</a>`).join('')}</nav>`;
}

function socialCardsMarkup() {
  return `<div class="social-grid">${SOCIAL_LINKS.map((l) => `<article class="social-card social-${l.id}">
      <span class="social-card-icon">${socialIcon(l.id, 26)}</span>
      <h3>${l.name}</h3>
      <p class="muted">${l.description}</p>
      <a class="btn btn-soft social-card-btn" href="${l.url}"${socialLinkAttrs(l)} aria-label="${l.url.startsWith('mailto:') ? `${l.action} at ${l.url.slice(7)}` : `${l.action} KindMeet on ${l.name} (opens in a new tab)`}">${l.action}</a>
    </article>`).join('')}</div>`;
}

function socialSectionMarkup() {
  return `<section class="section social-section" aria-labelledby="social-heading">
    <div class="section-head"><div><div class="eyebrow">Community</div><h2 id="social-heading">Stay Connected with KindMeet</h2><p class="muted">Join our growing community, follow our latest updates, discover exciting opportunities and never miss what's happening at KindMeet.</p></div></div>
    ${socialCardsMarkup()}
  </section>`;
}

function socialPanelMarkup() {
  return `<section class="card panel social-panel" aria-labelledby="social-panel-heading">
    <h2 id="social-panel-heading">Social Media</h2>
    <p class="muted">Follow KindMeet's official accounts for updates and community news.</p>
    ${socialCardsMarkup()}
  </section>`;
}

function socialStripMarkup() {
  return `<section class="card panel social-strip" aria-label="KindMeet community">
    <div class="social-strip-copy"><h2>Join the KindMeet community</h2><p class="muted">Follow our official accounts for updates and opportunities.</p></div>
    ${socialIconsMarkup()}
  </section>`;
}

function footerMarkup() {
  return `<footer class="footer" id="footer">
    <div class="footer-top">
      <div class="footer-brand">
        <a class="brand" href="${KM_BASE}index.html">${BRAND}</a>
        <p class="muted">A softer way to date. Meet people with real intentions, in a space built on kindness and privacy.</p>
        <p class="footer-contact">${icon('mail', 15)} <a href="mailto:Kindmeet.love@gmail.com">Kindmeet.love@gmail.com</a></p>
        <p class="footer-contact footer-safety">${icon('shield', 15)} <a href="${KM_BASE}safety.html">Your Safety &amp; Privacy</a></p>
        <button class="btn btn-soft install-btn" type="button" data-install hidden>${icon('download', 16)} Install the app</button>
        ${socialIconsMarkup()}
      </div>
      ${NAV_FOOTER_GROUPS.map((group) => `<div class="footer-col"><h4>${trLabel(group.title)}</h4><ul>${group.links.map((l) => `<li><a href="${KM_BASE}${l.href}" >${trLabel(l.label)}</a></li>`).join('')}</ul></div>`).join('')}
    </div>
    <div class="footer-bottom">
      <span>© 2026 KindMeet. All rights reserved.</span>
      <span>Adults 18+ only · Member profiles are private and shown only to signed-in members.</span>
    </div>
  </footer>`;
}

/**
 * Wraps page content in the shared shell. Kept compatible with the previous
 * `layout(content, active, admin)` signature used across the app.
 */
function layout(content, active = '', admin = false) {
  document.body.dataset.active = active;
  if (admin) return `${headerMarkup(active, true)}<main class="page" id="main">${content}</main>${footerMarkup()}</div>`;
  return `${headerMarkup(active)}<main class="page" id="main">${content}</main>${footerMarkup()}${bottomNavMarkup(active)}<div id="gate-root" hidden></div><div id="language-suggestion-root" hidden></div></div>`;
}

/* ------------------------------------------------------------------ */
/* Header behaviour                                                     */
/* ------------------------------------------------------------------ */

function refreshHeader() {
  const slot = document.querySelector('.auth-slot');
  if (slot) slot.innerHTML = headerAuth();
  document.querySelectorAll('.drawer-auth').forEach((el) => { el.innerHTML = headerAuth(); });
  syncNotificationBell();
}

function openDrawer(open) {
  const drawer = document.getElementById('drawer');
  const backdrop = document.getElementById('drawer-backdrop');
  const toggle = document.getElementById('menu-toggle');
  if (!drawer || !backdrop || !toggle) return;
  clearTimeout(drawer._closeTimer);
  toggle.setAttribute('aria-expanded', String(open));
  drawer.setAttribute('aria-hidden', String(!open));
  document.body.classList.toggle('no-scroll', open);
  if (open) {
    drawer.hidden = false;
    backdrop.hidden = false;
    requestAnimationFrame(() => drawer.classList.add('open'));
    drawer.querySelector('a, button')?.focus({ preventScroll: true });
  } else {
    drawer.classList.remove('open');
    toggle.focus({ preventScroll: true });
    drawer._closeTimer = setTimeout(() => { drawer.hidden = true; backdrop.hidden = true; }, 340);
  }
}

function bindShellEvents() {
  document.addEventListener('click', (event) => {
    if (event.target.closest('#menu-toggle')) return openDrawer(true);
    if (event.target.closest('#drawer-close') || event.target.closest('#drawer-backdrop')) return openDrawer(false);
    if (event.target.closest('[data-drawer-link]')) openDrawer(false);
    if (event.target.closest('[data-signout]')) { openDrawer(false); signOut().then(() => location.reload()); }
    const details = document.querySelector('details.nav-more[open]');
    if (details && !details.contains(event.target)) details.removeAttribute('open');
  });
  document.addEventListener('change', async (event) => {
    const select = event.target.closest?.('[data-language-select]');
    if (!select) return;
    const ok = await window.KINDMEET_I18N?.setLanguage(select.value);
    if (!ok) {
      select.value = window.KINDMEET_I18N?.current || 'en';
      toast(window.KINDMEET_I18N?.t('language.notSupported') || 'Language unavailable.', 'info');
    }
    // kindmeet:language re-renders the page (app.js) with the new locale.
  });
  window.addEventListener('kindmeet:language', (event) => {
    document.querySelectorAll('[data-language-select]').forEach((select) => { select.value = event.detail?.code || 'en'; });
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      openDrawer(false);
      document.querySelector('details.nav-more[open]')?.removeAttribute('open');
    }
  });
  window.addEventListener('resize', () => { if (innerWidth > 980) openDrawer(false); });
}

/* ------------------------------------------------------------------ */
/* PWA: install prompt + service worker                                 */
/* ------------------------------------------------------------------ */

let deferredInstall = null;

function bindInstall() {
  const updateButtons = () => {
    document.querySelectorAll('[data-install]').forEach((btn) => { btn.hidden = !deferredInstall; });
  };
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstall = event;
    updateButtons();
  });
  window.addEventListener('appinstalled', () => {
    deferredInstall = null;
    updateButtons();
    toast('KindMeet was installed. Find it on your home screen.', 'success');
  });
  document.addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-install]');
    if (!btn) return;
    if (deferredInstall) {
      deferredInstall.prompt();
      await deferredInstall.userChoice.catch(() => {});
      deferredInstall = null;
      updateButtons();
    } else if (/iphone|ipad|ipod/i.test(navigator.userAgent)) {
      toast('On iPhone: tap Share, then “Add to Home Screen”.', 'info', 4200);
    } else {
      toast('Use your browser menu → “Install app” / “Add to Home Screen”.', 'info', 4200);
    }
  });
  if (window.matchMedia('(display-mode: standalone)').matches) document.body.classList.add('installed');
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${KM_BASE}sw.js`).catch(() => {});
  });
}

/* ------------------------------------------------------------------ */
/* Boot                                                                 */
/* ------------------------------------------------------------------ */

function initShell(admin = false) {
  if (!admin) {
    bindGateEvents();
    const suggestionRoot = document.getElementById('language-suggestion-root');
    if (window.KINDMEET_I18N && suggestionRoot) {
      window.KINDMEET_I18N.onSuggestion = (content) => {
        suggestionRoot.innerHTML = `<div class="language-modal-backdrop"></div><section class="language-modal" role="dialog" aria-modal="true" aria-labelledby="language-suggestion-title"><span class="eyebrow">${escapeHtml(content.title)}</span><h2 id="language-suggestion-title"></h2><p class="muted language-suggestion-note"></p><div class="language-modal-actions"><button type="button" class="btn btn-primary" data-language-accept>${escapeHtml(content.accept)}</button><button type="button" class="btn btn-outline" data-language-keep>${escapeHtml(content.keep)}</button><a class="btn btn-soft" href="${KM_BASE}settings.html" data-language-choose>${escapeHtml(content.choose)}</a></div></section>`;
        suggestionRoot.querySelector('h2').textContent = content.message;
        suggestionRoot.querySelector('.language-suggestion-note').textContent = content.note;
        suggestionRoot.hidden = false;
        suggestionRoot.querySelector('[data-language-accept]')?.focus();
        suggestionRoot.onclick = async (event) => {
          if (event.target.closest('[data-language-accept]')) {
            await window.KINDMEET_I18N.setLanguage(content.language);
            window.KINDMEET_I18N.dismissCountry(content.country);
            suggestionRoot.hidden = true;
          } else if (event.target.closest('[data-language-keep], .language-modal-backdrop')) {
            window.KINDMEET_I18N.dismissCountry(content.country);
            suggestionRoot.hidden = true;
          } else if (event.target.closest('[data-language-choose]')) {
            window.KINDMEET_I18N.dismissCountry(content.country);
            suggestionRoot.hidden = true;
          }
        };
      };
    }
    document.getElementById('gate-root')?.setAttribute('aria-hidden', 'false');
  }
  mountBottomNav();
  window.addEventListener('kindmeet:rendered', mountBottomNav);
  bindShellEvents();
  bindInstall();
  registerServiceWorker();
}
