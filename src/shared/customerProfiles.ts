import { isStandingRecurringOrder } from './orderMatching';
import type {
  CustomerOrderSummary,
  CustomerProfile,
  OrderRecord,
  StandingOrder,
} from './types';

export interface CustomerIdentityInput {
  customerKey?: string | null;
  customerName: string;
  customerEmail?: string | null;
  odooPartnerId?: number | null;
}

export function normalizeCustomerName(name: string | null | undefined): string {
  return String(name ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function normalizeCustomerEmail(email: string | null | undefined): string | null {
  const trimmed = String(email ?? '').trim().toLowerCase();
  if (!trimmed || !trimmed.includes('@')) return null;
  return trimmed;
}

/**
 * Produces a stable canonical customer key:
 * 1. `odoo:<partnerId>` when linked to an Odoo partner ID
 * 2. `email:<normalizedEmail>` when an email is available
 * 3. `name:<normalizedName>` otherwise
 */
export function buildCustomerKey(input: CustomerIdentityInput): string {
  if (
    typeof input.odooPartnerId === 'number' &&
    Number.isInteger(input.odooPartnerId) &&
    input.odooPartnerId > 0
  ) {
    return `odoo:${input.odooPartnerId}`;
  }
  const email = normalizeCustomerEmail(input.customerEmail);
  if (email) {
    return `email:${email}`;
  }
  const name = normalizeCustomerName(input.customerName);
  return `name:${name}`;
}

/**
 * Checks whether two customer identities represent the same customer by comparing
 * Odoo partner ID, normalized email, or exact normalized display name.
 */
export function isSameCustomerIdentity(
  a: CustomerIdentityInput,
  b: CustomerIdentityInput
): boolean {
  if (a.customerKey && b.customerKey && a.customerKey === b.customerKey) {
    return true;
  }
  if (
    typeof a.odooPartnerId === 'number' &&
    a.odooPartnerId > 0 &&
    typeof b.odooPartnerId === 'number' &&
    b.odooPartnerId > 0 &&
    a.odooPartnerId === b.odooPartnerId
  ) {
    return true;
  }
  const emailA = normalizeCustomerEmail(a.customerEmail);
  const emailB = normalizeCustomerEmail(b.customerEmail);
  if (emailA && emailB && emailA === emailB) {
    return true;
  }
  const nameA = normalizeCustomerName(a.customerName);
  const nameB = normalizeCustomerName(b.customerName);
  if (nameA && nameB && nameA === nameB) {
    return true;
  }
  return false;
}

/**
 * Finds the matching saved CustomerProfile for an order, standing order, or customer input.
 * Priority: exact key > Odoo partner ID > normalized email > exact normalized name.
 */
export function findMatchingCustomerProfile(
  target: CustomerIdentityInput,
  profiles: CustomerProfile[] | undefined | null
): CustomerProfile | null {
  if (!profiles || profiles.length === 0) return null;

  if (target.customerKey) {
    const byKey = profiles.find((p) => p.customerKey === target.customerKey);
    if (byKey) return byKey;
  }

  if (
    typeof target.odooPartnerId === 'number' &&
    Number.isInteger(target.odooPartnerId) &&
    target.odooPartnerId > 0
  ) {
    const byPartner = profiles.find((p) => p.odooPartnerId === target.odooPartnerId);
    if (byPartner) return byPartner;
  }

  const normEmail = normalizeCustomerEmail(target.customerEmail);
  if (normEmail) {
    const byEmail = profiles.find((p) => p.normalizedEmail && p.normalizedEmail === normEmail);
    if (byEmail) return byEmail;
  }

  const normName = normalizeCustomerName(target.customerName);
  if (normName) {
    const byName = profiles.find((p) => p.normalizedName === normName);
    if (byName) return byName;
  }

  return null;
}

/**
 * Returns all orders (active + ignored) that belong to the target customer, sorted newest first.
 */
export function getCustomerOrders(
  target: CustomerIdentityInput,
  allOrders: OrderRecord[]
): OrderRecord[] {
  return allOrders
    .filter((order) =>
      isSameCustomerIdentity(target, {
        customerName: order.customerName,
        customerEmail: order.customerEmail,
        odooPartnerId: order.odooPartnerId,
      })
    )
    .sort((a, b) => {
      const dateA = a.slottedDate || a.requestedDate || a.createdAt.slice(0, 10);
      const dateB = b.slottedDate || b.requestedDate || b.createdAt.slice(0, 10);
      if (dateA !== dateB) return dateB.localeCompare(dateA);
      return b.id - a.id;
    });
}

/**
 * Computes customer reliability & waitlist completion statistics across all orders (including ignored
 * and deliberately cancelled holds) and optional standing rules.
 *
 * - `waitlistCount`: non-standing orders (Odoo + manual, including ignored/cancelled)
 * - `completedCount`: non-standing orders with `status === 'confirmed'`
 * - `cancelledCount`: non-standing orders deliberately marked `status === 'cancelled'`
 * - `inProgressCount`: active non-standing orders still in `waitlist` / `slotted` / `pre_approved`
 *   that are not cancelled/missing in Odoo and not past their pickup date
 * - `notCompletedCount`: non-standing orders that were deliberately cancelled, ignored,
 *   cancelled/missing in Odoo without being confirmed, or missed past their scheduled pickup date
 * - `standingOrderCount`: active or paused standing recurring rules matching the customer
 */
export function computeCustomerSummary(
  target: CustomerIdentityInput,
  allOrders: OrderRecord[],
  standingOrders: StandingOrder[] = [],
  today?: string
): CustomerOrderSummary {
  const matchedOrders = getCustomerOrders(target, allOrders);

  let waitlistCount = 0;
  let completedCount = 0;
  let cancelledCount = 0;
  let inProgressCount = 0;
  let notCompletedCount = 0;

  for (const order of matchedOrders) {
    if (isStandingRecurringOrder(order)) {
      continue;
    }
    waitlistCount += 1;
    if (order.status === 'confirmed') {
      completedCount += 1;
    } else if (order.status === 'cancelled') {
      cancelledCount += 1;
      notCompletedCount += 1;
    } else if (
      order.status === 'ignored' ||
      order.odooMissingFlagged ||
      Boolean(today && order.slottedDate && order.slottedDate < today)
    ) {
      notCompletedCount += 1;
    } else {
      inProgressCount += 1;
    }
  }

  let standingOrderCount = 0;
  for (const rule of standingOrders) {
    const contactEmail = normalizeCustomerEmail(rule.customerContact);
    if (
      isSameCustomerIdentity(target, {
        customerName: rule.customerName,
        customerEmail: contactEmail,
        odooPartnerId: null,
      })
    ) {
      standingOrderCount += 1;
    }
  }

  const completionRate =
    waitlistCount > 0 ? Math.round((completedCount / waitlistCount) * 100) : null;

  return {
    waitlistCount,
    completedCount,
    cancelledCount,
    inProgressCount,
    notCompletedCount,
    standingOrderCount,
    completionRate,
  };
}
