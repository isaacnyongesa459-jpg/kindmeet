import { createHash } from 'node:crypto';
import {
  findCoinPackage, findPlan, DEFAULT_WALLET_LIMITS,
} from '../config/catalog.js';
import {
  applyWalletTransaction, computePremiumUntil, ensureWallet, walletBalances, codedError,
} from './fulfillment.js';

// Unified USD wallet operations. Each runs in one DB transaction, debits
// are conditional on the balance (no negative / double-spend), and every
// operation is idempotent on the client-supplied key (namespaced by user
// and operation): a retry returns the original result, never a second
// debit. Ledger entries for two-sided operations share a base reference
// (unique per entry via :usd/:coin or :out/:in suffixes).

const referenceFor = (prefix, userId, idempotencyKey) =>
  `${prefix}-${createHash('sha256').update(`${userId}:${idempotencyKey}`).digest('hex').slice(0, 20)}`;

const formatUsd = (cents) => `$${(cents / 100).toFixed(2)}`;

async function existingEntry(tx, idempotencyKey) {
  return tx.walletTransaction.findUnique({ where: { idempotencyKey } });
}

// A unique-constraint race means the duplicate won; report its result.
async function duplicateResult(db, userId, idempotencyKey, build) {
  const existing = await existingEntry(db, idempotencyKey);
  if (!existing) return null;
  const wallet = await ensureWallet(db, userId);
  return build(existing, walletBalances(wallet));
}

export async function buyCoinsWithUsd(db, { userId, packageId, idempotencyKey, limits = DEFAULT_WALLET_LIMITS }) {
  const pkg = findCoinPackage(packageId);
  if (!pkg) throw codedError('UNKNOWN_PACKAGE_OR_PLAN');
  if (pkg.priceUsdCents < (limits.buyCoinsMinUsdCents ?? DEFAULT_WALLET_LIMITS.buyCoinsMinUsdCents)) {
    throw codedError('BUY_COINS_BELOW_MINIMUM', { buyCoinsMinUsdCents: limits.buyCoinsMinUsdCents });
  }
  const key = `buy-coins:${userId}:${idempotencyKey}`;
  const reference = referenceFor('BC', userId, idempotencyKey);
  const build = (entry, balances) => ({
    ...balances, coins: pkg.coins, packageId: pkg.id,
    priceUsdCents: pkg.priceUsdCents, reference, duplicate: true,
  });
  try {
    return await db.$transaction(async (tx) => {
      const existing = await existingEntry(tx, `${key}:usd`);
      if (existing) {
        if (existing.metadata?.packageId !== pkg.id) throw codedError('IDEMPOTENCY_KEY_CONFLICT');
        return build(existing, walletBalances(await ensureWallet(tx, userId)));
      }
      const metadata = { packageId: pkg.id, coins: pkg.coins, priceUsdCents: pkg.priceUsdCents, source: 'usd_wallet' };
      await applyWalletTransaction(tx, {
        userId, type: 'COIN_PURCHASE', amountCoins: 0, amountUsdCents: -pkg.priceUsdCents,
        currency: 'USD', reference: `${reference}:usd`,
        description: `Bought ${pkg.coins} coins with wallet balance`,
        referenceType: 'coin_package', referenceId: pkg.id,
        idempotencyKey: `${key}:usd`, metadata,
      });
      const credited = await applyWalletTransaction(tx, {
        userId, type: 'COIN_PURCHASE', amountCoins: pkg.coins,
        currency: 'COIN', reference: `${reference}:coin`,
        description: `Bought ${pkg.coins} coins with wallet balance`,
        referenceType: 'coin_package', referenceId: pkg.id,
        idempotencyKey: `${key}:coin`, metadata,
      });
      await tx.notification.create({
        data: { userId, type: 'payment', title: 'Coins added', body: `${pkg.coins} coins were added to your wallet.`, data: { reference } },
      });
      return {
        ...walletBalances(credited), coins: pkg.coins, packageId: pkg.id,
        priceUsdCents: pkg.priceUsdCents, reference, duplicate: false,
      };
    });
  } catch (error) {
    if (error?.code === 'P2002') {
      const dup = await duplicateResult(db, userId, `${key}:usd`, build);
      if (dup) return dup;
    }
    throw error;
  }
}

export async function buyPremiumWithUsd(db, { userId, planId, idempotencyKey, plans, plan: resolvedPlan }) {
  // Price comes from the server catalogue / admin-priced config the
  // route resolved, never from the client.
  const plan = resolvedPlan?.id === planId ? resolvedPlan : findPlan(planId, plans);
  if (!plan) throw codedError('UNKNOWN_PACKAGE_OR_PLAN');
  const key = `buy-premium:${userId}:${idempotencyKey}`;
  const reference = referenceFor('BP', userId, idempotencyKey);
  const build = (entry, balances) => ({
    ...balances, planId: plan.id, priceUsdCents: plan.priceUsdCents,
    premiumUntil: entry.metadata?.premiumUntil || null, reference, duplicate: true,
  });
  try {
    return await db.$transaction(async (tx) => {
      const existing = await existingEntry(tx, key);
      if (existing) {
        if (existing.metadata?.planId !== plan.id) throw codedError('IDEMPOTENCY_KEY_CONFLICT');
        return build(existing, walletBalances(await ensureWallet(tx, userId)));
      }
      const user = await tx.user.findUnique({ where: { id: userId }, select: { premiumUntil: true } });
      const premiumUntil = computePremiumUntil(user?.premiumUntil, plan.durationDays);
      const debited = await applyWalletTransaction(tx, {
        userId, type: 'PREMIUM_PURCHASE', amountCoins: 0, amountUsdCents: -plan.priceUsdCents,
        currency: 'USD', reference,
        description: `Bought ${plan.name} with wallet balance`,
        referenceType: 'plan', referenceId: plan.id,
        idempotencyKey: key,
        metadata: {
          planId: plan.id, priceUsdCents: plan.priceUsdCents,
          premiumUntil: premiumUntil.toISOString(), source: 'usd_wallet',
        },
      });
      await tx.subscription.create({
        data: { userId, planId: plan.id, status: 'ACTIVE', currentPeriodEnd: premiumUntil, paymentId: null },
      });
      await tx.user.update({ where: { id: userId }, data: { premiumUntil } });
      await tx.notification.create({
        data: { userId, type: 'subscription', title: 'Premium active', body: `Your Premium is active until ${premiumUntil.toISOString().slice(0, 10)}.`, data: { reference } },
      });
      return {
        ...walletBalances(debited), planId: plan.id, priceUsdCents: plan.priceUsdCents,
        premiumUntil, reference, duplicate: false,
      };
    });
  } catch (error) {
    if (error?.code === 'P2002') {
      const dup = await duplicateResult(db, userId, key, build);
      if (dup) return dup;
    }
    throw error;
  }
}

const recipientView = (user) => (user ? {
  id: user.id,
  displayName: user.profile?.displayName || 'KindMeet member',
  city: user.profile?.city || null,
} : null);

const recipientSelect = {
  id: true, status: true, deletedAt: true,
  profile: { select: { displayName: true, city: true } },
};

// Exact lookup by user id, referral code, or email. Returns only
// { id, displayName, city } — never the email or referral code. Inactive
// or deleted accounts are indistinguishable from "not found".
export async function findRecipient(db, query) {
  const q = typeof query === 'string' ? query.trim() : '';
  if (!q || q.length > 254) return null;
  const attempts = [{ id: q }, { referralCode: q.toUpperCase() }];
  if (q.includes('@')) attempts.push({ email: q.toLowerCase() });
  for (const where of attempts) {
    const user = await db.user.findUnique({ where, select: recipientSelect });
    if (user) {
      if (user.status !== 'ACTIVE' || user.deletedAt) return null;
      return recipientView(user);
    }
  }
  return null;
}

export async function transferUsd(db, {
  senderId, recipientId, amountUsdCents, idempotencyKey, note,
  limits = DEFAULT_WALLET_LIMITS, now = new Date(),
}) {
  if (recipientId === senderId) throw codedError('SELF_TRANSFER');
  if (!Number.isInteger(amountUsdCents)
    || amountUsdCents < limits.transferMinUsdCents
    || amountUsdCents > limits.transferMaxUsdCents) {
    throw codedError('TRANSFER_AMOUNT_OUT_OF_RANGE', {
      transferMinUsdCents: limits.transferMinUsdCents,
      transferMaxUsdCents: limits.transferMaxUsdCents,
    });
  }
  const cleanNote = typeof note === 'string' && note.trim() ? note.trim().slice(0, 200) : null;
  const key = `transfer:${senderId}:${idempotencyKey}`;
  const reference = referenceFor('TR', senderId, idempotencyKey);
  const build = (entry, balances) => ({
    ...balances, amountUsdCents, recipientId, reference, duplicate: true,
  });
  try {
    return await db.$transaction(async (tx) => {
      const existing = await existingEntry(tx, `${key}:out`);
      if (existing) {
        if (existing.counterpartyUserId !== recipientId
          || existing.amountUsdCents !== -amountUsdCents) {
          throw codedError('IDEMPOTENCY_KEY_CONFLICT');
        }
        return build(existing, walletBalances(await ensureWallet(tx, senderId)));
      }
      const recipient = await tx.user.findUnique({ where: { id: recipientId }, select: recipientSelect });
      if (!recipient || recipient.status !== 'ACTIVE' || recipient.deletedAt) {
        throw codedError('RECIPIENT_NOT_FOUND');
      }
      // Daily cap (UTC day) over completed outgoing transfers. Checked
      // inside the transaction before the conditional debit; the debit
      // itself is what guarantees no overdraw under concurrency.
      const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
      const sentToday = await tx.walletTransaction.aggregate({
        where: { userId: senderId, type: 'TRANSFER_OUT', createdAt: { gte: dayStart } },
        _sum: { amountUsdCents: true },
      });
      const alreadySent = Math.abs(sentToday._sum.amountUsdCents || 0);
      if (alreadySent + amountUsdCents > limits.transferDailyMaxUsdCents) {
        throw codedError('DAILY_TRANSFER_LIMIT_EXCEEDED', {
          transferDailyMaxUsdCents: limits.transferDailyMaxUsdCents,
        });
      }
      const metadata = { source: 'usd_wallet', ...(cleanNote ? { note: cleanNote } : {}) };
      const debited = await applyWalletTransaction(tx, {
        userId: senderId, type: 'TRANSFER_OUT', amountCoins: 0, amountUsdCents: -amountUsdCents,
        currency: 'USD', reference: `${reference}:out`, counterpartyUserId: recipientId,
        description: cleanNote ? `Transfer sent: ${cleanNote}` : 'Transfer sent',
        referenceType: 'transfer', referenceId: reference,
        idempotencyKey: `${key}:out`, metadata,
      });
      await applyWalletTransaction(tx, {
        userId: recipientId, type: 'TRANSFER_IN', amountCoins: 0, amountUsdCents,
        currency: 'USD', reference: `${reference}:in`, counterpartyUserId: senderId,
        description: cleanNote ? `Transfer received: ${cleanNote}` : 'Transfer received',
        referenceType: 'transfer', referenceId: reference,
        idempotencyKey: `${key}:in`, metadata,
      });
      await tx.notification.create({
        data: {
          userId: senderId, type: 'transfer', title: 'Transfer sent',
          body: `You sent ${formatUsd(amountUsdCents)} to ${recipientView(recipient).displayName}.`,
          data: { reference, recipientId, amountUsdCents },
        },
      });
      await tx.notification.create({
        data: {
          userId: recipientId, type: 'transfer', title: 'Transfer received',
          body: `You received ${formatUsd(amountUsdCents)} in your KindMeet wallet.${cleanNote ? ` Note: ${cleanNote}` : ''}`,
          data: { reference, senderId, amountUsdCents },
        },
      });
      return {
        ...walletBalances(debited), amountUsdCents,
        recipient: recipientView(recipient), recipientId, reference, duplicate: false,
      };
    });
  } catch (error) {
    if (error?.code === 'P2002') {
      const dup = await duplicateResult(db, senderId, `${key}:out`, build);
      if (dup) return dup;
    }
    throw error;
  }
}
