// Private admin panel RBAC (Phase C). Pure helpers, unit-testable.
//
// Roles: SUPER_ADMIN (everything, only role that creates admins /
// assigns roles / reads the audit log), FINANCE (money: transactions,
// subscriptions, withdrawals, refunds, premium pricing), MODERATOR
// (users, reports, photos, game tasks, verification), SUPPORT
// (read users/reports, social scheduling). Ordinary members have no
// admin role and get 403 from every /api/admin endpoint.
//
// Legacy mapping: role=ADMIN -> SUPER_ADMIN, role=MODERATOR ->
// MODERATOR (also backfilled into adminRole by the migration), so an
// existing admin keeps working before/without the backfill.
export const ADMIN_ROLES = ['SUPER_ADMIN', 'FINANCE', 'MODERATOR', 'SUPPORT'];

export function effectiveAdminRole(user) {
  if (!user) return null;
  if (ADMIN_ROLES.includes(user.adminRole)) return user.adminRole;
  if (user.role === 'ADMIN') return 'SUPER_ADMIN';
  if (user.role === 'MODERATOR') return 'MODERATOR';
  return null;
}

export const isAdminUser = (user) => effectiveAdminRole(user) !== null;

// Permission groups used by the admin router, one entry per endpoint
// family. SUPER_ADMIN is listed explicitly everywhere it applies.
export const ADMIN_PERMISSIONS = {
  stats: ['SUPER_ADMIN', 'FINANCE', 'MODERATOR', 'SUPPORT'],
  analyticsUsers: ['SUPER_ADMIN', 'MODERATOR', 'SUPPORT'],
  analyticsReports: ['SUPER_ADMIN', 'MODERATOR', 'SUPPORT'],
  analyticsFinance: ['SUPER_ADMIN', 'FINANCE'],
  analyticsGame: ['SUPER_ADMIN', 'MODERATOR'],
  analyticsWithdrawals: ['SUPER_ADMIN', 'FINANCE'],
  analyticsReferrals: ['SUPER_ADMIN', 'FINANCE'],
  analyticsPremium: ['SUPER_ADMIN', 'FINANCE'],
  usersRead: ['SUPER_ADMIN', 'MODERATOR', 'SUPPORT'],
  usersStatus: ['SUPER_ADMIN', 'MODERATOR'],
  reportsRead: ['SUPER_ADMIN', 'MODERATOR', 'SUPPORT'],
  reportsReview: ['SUPER_ADMIN', 'MODERATOR'],
  photos: ['SUPER_ADMIN', 'MODERATOR'],
  finance: ['SUPER_ADMIN', 'FINANCE'],
  premiumConfig: ['SUPER_ADMIN', 'FINANCE'],
  festivalConfig: ['SUPER_ADMIN', 'MODERATOR'],
  game: ['SUPER_ADMIN', 'MODERATOR'],
  verification: ['SUPER_ADMIN', 'MODERATOR'],
  social: ['SUPER_ADMIN', 'SUPPORT'],
  adminsManage: ['SUPER_ADMIN'],
  auditRead: ['SUPER_ADMIN'],
  // Phase D analytics. Overview/activity are open to every admin role
  // but their payloads are section-filtered per role in
  // services/analytics.js (Finance sees money, Moderator safety,
  // Support limited user/engagement views, Super Admin everything).
  analyticsOverview: ['SUPER_ADMIN', 'FINANCE', 'MODERATOR', 'SUPPORT'],
  analyticsRegistrations: ['SUPER_ADMIN', 'MODERATOR', 'SUPPORT'],
  analyticsSubscriptions: ['SUPER_ADMIN', 'FINANCE'],
  analyticsFinancial: ['SUPER_ADMIN', 'FINANCE'],
  analyticsActivity: ['SUPER_ADMIN', 'FINANCE', 'MODERATOR', 'SUPPORT'],
  analyticsEngagement: ['SUPER_ADMIN', 'MODERATOR', 'SUPPORT'],
  analyticsGeography: ['SUPER_ADMIN', 'MODERATOR', 'SUPPORT'],
};

export const canAdmin = (adminRole, permission) =>
  Boolean(adminRole) && (ADMIN_PERMISSIONS[permission] || []).includes(adminRole);

// Which analytics sections a role may see (dashboard renders only
// these; the API omits the rest rather than returning empty data).
export function analyticsSectionsFor(adminRole) {
  const sections = [];
  if (canAdmin(adminRole, 'analyticsUsers')) sections.push('users');
  if (canAdmin(adminRole, 'analyticsReports')) sections.push('reports');
  if (canAdmin(adminRole, 'analyticsFinance')) sections.push('finance');
  if (canAdmin(adminRole, 'analyticsGame')) sections.push('gameTasks');
  if (canAdmin(adminRole, 'analyticsWithdrawals')) sections.push('withdrawals');
  if (canAdmin(adminRole, 'analyticsReferrals')) sections.push('referrals');
  if (canAdmin(adminRole, 'analyticsPremium')) sections.push('premium');
  return sections;
}
