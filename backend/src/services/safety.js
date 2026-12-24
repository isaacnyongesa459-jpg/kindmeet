// Blocking and reporting core logic, with the database client injected
// so enforcement and admin review are unit-testable. Routes stay thin.
//
// Enforcement summary (verified against the existing routes):
//  - discovery list excludes blocked either way (discovery.js GET /)
//  - likes exclude blocked either way (discovery.js GET /likes)
//  - swipes/likes toward a blocked member return 403 BLOCKED
//  - matches list excludes blocked either way (discovery.js)
//  - sending a message in an existing conversation returns 403
//    BLOCKED when either member blocked the other (messages.js)

export const REPORT_CATEGORIES = ['harassment', 'scam', 'fake', 'inappropriate', 'other'];
export const REPORT_STATUSES = ['OPEN', 'UNDER_REVIEW', 'RESOLVED', 'DISMISSED'];

export async function isBlockedEitherWay(db, a, b) {
  return Boolean(await db.block.findFirst({
    where: { OR: [{ blockerId: a, blockedId: b }, { blockerId: b, blockedId: a }] },
    select: { blockerId: true },
  }));
}

export async function blockUser(db, { blockerId, targetUserId }) {
  if (targetUserId === blockerId) return { error: 'CANNOT_BLOCK_SELF', status: 400 };
  const target = await db.user.findUnique({ where: { id: targetUserId }, select: { id: true } });
  if (!target) return { error: 'TARGET_NOT_FOUND', status: 404 };
  await db.block.upsert({
    where: { blockerId_blockedId: { blockerId, blockedId: targetUserId } },
    update: {},
    create: { blockerId, blockedId: targetUserId },
  });
  return { ok: true, blocked: true, targetUserId };
}

export async function unblockUser(db, { blockerId, targetUserId }) {
  const removed = await db.block.deleteMany({ where: { blockerId, blockedId: targetUserId } });
  return { ok: true, blocked: false, targetUserId, removed: removed.count };
}

// Creates a report. A repeat of the same category against the same
// member within 24h returns the existing open report instead of
// stacking duplicates. `alsoBlock` blocks the member in the same
// transaction. A conversationId, when supplied, must be a conversation
// the reporter belongs to (chat reports carry their context).
export async function createReport(db, {
  reporterId, targetUserId, reason, details, conversationId, alsoBlock = false, now = new Date(),
}) {
  if (targetUserId === reporterId) return { error: 'CANNOT_REPORT_SELF', status: 400 };
  if (!REPORT_CATEGORIES.includes(reason)) return { error: 'VALIDATION_ERROR', status: 422 };
  const target = await db.user.findUnique({ where: { id: targetUserId }, select: { id: true } });
  if (!target) return { error: 'TARGET_NOT_FOUND', status: 404 };
  if (conversationId) {
    const member = await db.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId, userId: reporterId } },
      select: { userId: true },
    });
    if (!member) return { error: 'FORBIDDEN', status: 403 };
  }
  const run = async (tx) => {
    const existing = await tx.report.findFirst({
      where: {
        reporterId, targetId: targetUserId, reason,
        status: { in: ['OPEN', 'UNDER_REVIEW'] },
        createdAt: { gt: new Date(now.getTime() - 24 * 60 * 60 * 1000) },
      },
      orderBy: { createdAt: 'desc' },
    });
    const report = existing || await tx.report.create({
      data: {
        reporterId, targetId: targetUserId, reason,
        details: details || null, conversationId: conversationId || null,
      },
    });
    let blocked = false;
    if (alsoBlock) {
      await tx.block.upsert({
        where: { blockerId_blockedId: { blockerId: reporterId, blockedId: targetUserId } },
        update: {},
        create: { blockerId: reporterId, blockedId: targetUserId },
      });
      blocked = true;
    }
    return { ok: true, report, duplicate: Boolean(existing), blocked };
  };
  return db.$transaction ? db.$transaction(run) : run(db);
}

const REVIEW_ACTIONS = {
  under_review: { reportStatus: 'UNDER_REVIEW' },
  resolve: { reportStatus: 'RESOLVED' },
  dismiss: { reportStatus: 'DISMISSED' },
  suspend: { reportStatus: 'RESOLVED', userStatus: 'SUSPENDED' },
  ban: { reportStatus: 'RESOLVED', userStatus: 'BANNED' },
};
export const REPORT_REVIEW_ACTIONS = Object.keys(REVIEW_ACTIONS);

// Admin review of one report: moves the report and, for suspend/ban,
// the target account (revoking its sessions) in one transaction.
// Admins cannot action themselves or another admin through a report.
export async function reviewReport(db, { reportId, adminId, action, adminNote, now = new Date() }) {
  const spec = REVIEW_ACTIONS[action];
  if (!spec) return { error: 'VALIDATION_ERROR', status: 422 };
  const run = async (tx) => {
    const report = await tx.report.findUnique({ where: { id: reportId } });
    if (!report) return { error: 'REPORT_NOT_FOUND', status: 404 };
    let target = null;
    if (spec.userStatus) {
      if (report.targetId === adminId) return { error: 'CANNOT_CHANGE_OWN_STATUS', status: 422 };
      const targetUser = await tx.user.findUnique({
        where: { id: report.targetId }, select: { id: true, role: true, status: true },
      });
      if (!targetUser) return { error: 'USER_NOT_FOUND', status: 404 };
      if (targetUser.role === 'ADMIN') return { error: 'CANNOT_MODERATE_ADMIN', status: 403 };
      target = await tx.user.update({
        where: { id: report.targetId },
        data: { status: spec.userStatus, tokenVersion: { increment: 1 } },
        select: { id: true, email: true, role: true, status: true },
      });
      await tx.refreshToken.updateMany({
        where: { userId: report.targetId, revokedAt: null }, data: { revokedAt: now },
      });
    }
    const updated = await tx.report.update({
      where: { id: reportId },
      data: {
        status: spec.reportStatus,
        reviewedById: adminId,
        reviewedAt: now,
        ...(adminNote !== undefined ? { adminNote: adminNote || null } : {}),
      },
    });
    return { ok: true, report: updated, target };
  };
  return db.$transaction ? db.$transaction(run) : run(db);
}
