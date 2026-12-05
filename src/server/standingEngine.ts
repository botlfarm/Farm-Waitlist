import type Database from 'better-sqlite3';
import { addDays, computeStandingOccurrenceDates } from '../shared/timezone';
import type {
  StandingCadence,
  StandingOrder,
  StandingOrderItemLine,
  StandingOrderRevision,
} from '../shared/types';

export { computeStandingOccurrenceDates };

interface RawStandingRow {
  id: number;
  customer_name: string;
  customer_contact: string | null;
  pickup_channel_id: number | null;
  cadence: StandingCadence;
  weekday: number;
  start_date: string;
  is_active: number;
  notes: string | null;
  items_json: string;
  created_at: string;
  updated_at: string;
}

interface RawStandingRevisionRow {
  id: number;
  standing_order_id: number;
  effective_date: string;
  customer_name: string;
  customer_contact: string | null;
  pickup_channel_id: number | null;
  cadence: StandingCadence;
  weekday: number;
  notes: string | null;
  items_json: string;
  created_at: string;
  updated_at: string;
}

function parseStandingItems(raw: string): StandingOrderItemLine[] {
  try {
    const parsed = JSON.parse(raw) as StandingOrderItemLine[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function listStandingOrders(db: Database.Database): StandingOrder[] {
  const rows = db
    .prepare('SELECT * FROM standing_orders ORDER BY is_active DESC, customer_name ASC')
    .all() as RawStandingRow[];

  const revRows = db
    .prepare('SELECT * FROM standing_order_revisions ORDER BY effective_date ASC, id ASC')
    .all() as RawStandingRevisionRow[];

  const revisionsByStandingId = new Map<number, StandingOrderRevision[]>();
  for (const rev of revRows) {
    const list = revisionsByStandingId.get(rev.standing_order_id) ?? [];
    list.push({
      id: rev.id,
      standingOrderId: rev.standing_order_id,
      effectiveDate: rev.effective_date,
      customerName: rev.customer_name,
      customerContact: rev.customer_contact,
      pickupChannelId: rev.pickup_channel_id,
      cadence: rev.cadence,
      weekday: rev.weekday,
      notes: rev.notes,
      items: parseStandingItems(rev.items_json),
      createdAt: rev.created_at,
      updatedAt: rev.updated_at,
    });
    revisionsByStandingId.set(rev.standing_order_id, list);
  }

  return rows.map((r) => ({
    id: r.id,
    customerName: r.customer_name,
    customerContact: r.customer_contact,
    pickupChannelId: r.pickup_channel_id,
    cadence: r.cadence,
    weekday: r.weekday,
    startDate: r.start_date,
    isActive: Boolean(r.is_active),
    notes: r.notes,
    items: parseStandingItems(r.items_json),
    scheduledChanges: revisionsByStandingId.get(r.id) ?? [],
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

interface EffectiveSegment {
  effectiveStart: string;
  effectiveEnd: string;
  cadenceAnchor: string;
  customerName: string;
  customerContact: string | null;
  pickupChannelId: number | null;
  cadence: StandingCadence;
  weekday: number;
  notes: string | null;
  items: StandingOrderItemLine[];
}

function itemsMatch(
  existing: Array<{ tracked_item_id: number; quantity: number }>,
  desired: StandingOrderItemLine[]
): boolean {
  if (existing.length !== desired.length) return false;
  const mapA = new Map<number, number>();
  for (const row of existing) {
    mapA.set(row.tracked_item_id, (mapA.get(row.tracked_item_id) ?? 0) + row.quantity);
  }
  const mapB = new Map<number, number>();
  for (const line of desired) {
    mapB.set(line.trackedItemId, (mapB.get(line.trackedItemId) ?? 0) + line.quantity);
  }
  if (mapA.size !== mapB.size) return false;
  for (const [itemId, qty] of mapA.entries()) {
    if (Math.abs((mapB.get(itemId) ?? -1) - qty) > 1e-6) return false;
  }
  return true;
}

/**
 * Promotes any scheduled revisions whose effectiveDate <= today into the base standing_orders row
 * (preserving biweekly/monthly cadence parity whenever cadence & weekday did not change),
 * then deletes those now-active revision rows.
 */
function promoteDueRevisions(db: Database.Database, today: string, nowIso: string): void {
  const templates = listStandingOrders(db);
  for (const template of templates) {
    const revisions = template.scheduledChanges ?? [];
    const dueRevs = revisions.filter((rev) => rev.effectiveDate <= today);
    if (dueRevs.length === 0) continue;

    let cadenceAnchor = template.startDate;
    let prevCadence = template.cadence;
    let prevWeekday = template.weekday;

    for (const rev of dueRevs) {
      if (rev.cadence !== prevCadence || rev.weekday !== prevWeekday) {
        cadenceAnchor = rev.effectiveDate;
        prevCadence = rev.cadence;
        prevWeekday = rev.weekday;
      }
    }

    const latest = dueRevs[dueRevs.length - 1];
    db.prepare(
      `UPDATE standing_orders SET
         customer_name = ?,
         customer_contact = ?,
         pickup_channel_id = ?,
         cadence = ?,
         weekday = ?,
         start_date = ?,
         notes = ?,
         items_json = ?,
         updated_at = ?
       WHERE id = ?`
    ).run(
      latest.customerName,
      latest.customerContact,
      latest.pickupChannelId,
      latest.cadence,
      latest.weekday,
      cadenceAnchor,
      latest.notes,
      JSON.stringify(latest.items),
      nowIso,
      template.id
    );

    db.prepare(
      'DELETE FROM standing_order_revisions WHERE standing_order_id = ? AND effective_date <= ?'
    ).run(template.id, today);
  }
}

/**
 * Materializes active standing orders across [today, horizonEnd] as locked slotted orders,
 * honoring effective-dated scheduled revisions (`standing_order_revisions`) and per-occurrence
 * exceptions (`skipped`, `modified`, `deleted`).
 * Syncs unmodified `'slotted'` occurrences in-place when quantities, items, channel, or notes change.
 * Never overwrites past orders, confirmed/pre-approved orders, or user-modified occurrences.
 */
export function materializeStandingOrders(
  db: Database.Database,
  today: string,
  horizonEnd: string
): { createdCount: number; updatedCount: number; removedPausedCount: number } {
  const nowIso = new Date().toISOString();

  // Build valid tracked item ID set to avoid FK failures if an item was removed
  const validItemIds = new Set(
    (db.prepare('SELECT id FROM tracked_items').all() as Array<{ id: number }>).map((r) => r.id)
  );

  let createdCount = 0;
  let updatedCount = 0;
  let removedPausedCount = 0;

  const tx = db.transaction(() => {
    promoteDueRevisions(db, today, nowIso);
    const templates = listStandingOrders(db);

    for (const template of templates) {
      if (!template.isActive) {
        // Remove future untouched slotted standing instances for paused rules
        const info = db
          .prepare(
            `DELETE FROM orders
             WHERE source = 'standing'
               AND standing_order_id = ?
               AND standing_occurrence_date >= ?
               AND status = 'slotted'`
          )
          .run(template.id, today);
        removedPausedCount += info.changes;
        continue;
      }

      const exceptionRows = db
        .prepare(
          'SELECT occurrence_date, action FROM standing_order_exceptions WHERE standing_order_id = ?'
        )
        .all(template.id) as Array<{ occurrence_date: string; action: string }>;
      const exceptionSet = new Set(exceptionRows.map((e) => e.occurrence_date));

      const existingRows = db
        .prepare(
          `SELECT id, standing_occurrence_date, status, customer_name, customer_phone, pickup_channel_id, notes
           FROM orders
           WHERE source = 'standing' AND standing_order_id = ? AND standing_occurrence_date IS NOT NULL`
        )
        .all(template.id) as Array<{
        id: number;
        standing_occurrence_date: string;
        status: string;
        customer_name: string;
        customer_phone: string | null;
        pickup_channel_id: number | null;
        notes: string | null;
      }>;
      const existingByDate = new Map(existingRows.map((r) => [r.standing_occurrence_date, r]));

      // Build contiguous timeline segments from base rule + future scheduled revisions
      const futureRevs = (template.scheduledChanges ?? []).filter((r) => r.effectiveDate > today);
      const segments: EffectiveSegment[] = [];

      const baseEnd = futureRevs.length > 0 ? addDays(futureRevs[0].effectiveDate, -1) : horizonEnd;
      segments.push({
        effectiveStart: template.startDate,
        effectiveEnd: baseEnd,
        cadenceAnchor: template.startDate,
        customerName: template.customerName,
        customerContact: template.customerContact,
        pickupChannelId: template.pickupChannelId,
        cadence: template.cadence,
        weekday: template.weekday,
        notes: template.notes,
        items: template.items,
      });

      for (let i = 0; i < futureRevs.length; i++) {
        const rev = futureRevs[i];
        const prev = segments[segments.length - 1];
        const sameSchedule = rev.cadence === prev.cadence && rev.weekday === prev.weekday;
        const nextEnd =
          i + 1 < futureRevs.length ? addDays(futureRevs[i + 1].effectiveDate, -1) : horizonEnd;
        segments.push({
          effectiveStart: rev.effectiveDate,
          effectiveEnd: nextEnd,
          cadenceAnchor: sameSchedule ? prev.cadenceAnchor : rev.effectiveDate,
          customerName: rev.customerName,
          customerContact: rev.customerContact,
          pickupChannelId: rev.pickupChannelId,
          cadence: rev.cadence,
          weekday: rev.weekday,
          notes: rev.notes,
          items: rev.items,
        });
      }

      // Map each target occurrence date in [today, horizonEnd] to its governing segment
      const targetByDate = new Map<string, EffectiveSegment>();
      for (const seg of segments) {
        const winStart = seg.effectiveStart > today ? seg.effectiveStart : today;
        const winEnd = seg.effectiveEnd < horizonEnd ? seg.effectiveEnd : horizonEnd;
        if (winStart > winEnd) continue;

        const validItems = seg.items.filter(
          (line) => validItemIds.has(line.trackedItemId) && line.quantity > 0
        );
        if (validItems.length === 0) continue;

        const dates = computeStandingOccurrenceDates(
          {
            cadence: seg.cadence,
            weekday: seg.weekday,
            startDate: seg.cadenceAnchor,
          },
          winStart,
          winEnd
        );

        for (const occDate of dates) {
          targetByDate.set(occDate, { ...seg, items: validItems });
        }
      }

      // Clean up future unmodified occurrences that no longer match edited cadence/weekday/start
      for (const existing of existingRows) {
        if (
          existing.standing_occurrence_date >= today &&
          existing.status === 'slotted' &&
          !targetByDate.has(existing.standing_occurrence_date) &&
          !exceptionSet.has(existing.standing_occurrence_date)
        ) {
          db.prepare('DELETE FROM orders WHERE id = ?').run(existing.id);
        }
      }

      const itemSelectStmt = db.prepare(
        'SELECT tracked_item_id, quantity FROM order_items WHERE order_id = ?'
      );
      const itemDeleteStmt = db.prepare('DELETE FROM order_items WHERE order_id = ?');
      const itemInsertStmt = db.prepare(
        'INSERT INTO order_items (order_id, tracked_item_id, quantity) VALUES (?, ?, ?)'
      );

      for (const [occDate, seg] of targetByDate.entries()) {
        if (exceptionSet.has(occDate)) continue;

        const existing = existingByDate.get(occDate);
        if (existing) {
          // Only sync unmodified slotted occurrences; never overwrite pre_approved or confirmed orders
          if (existing.status !== 'slotted') continue;

          const existingItems = itemSelectStmt.all(existing.id) as Array<{
            tracked_item_id: number;
            quantity: number;
          }>;
          const fieldsMatch =
            existing.customer_name === seg.customerName &&
            (existing.customer_phone ?? null) === (seg.customerContact ?? null) &&
            (existing.pickup_channel_id ?? null) === (seg.pickupChannelId ?? null) &&
            (existing.notes ?? null) === (seg.notes ?? null);

          if (!fieldsMatch || !itemsMatch(existingItems, seg.items)) {
            db.prepare(
              `UPDATE orders SET
                 customer_name = ?,
                 customer_phone = ?,
                 pickup_channel_id = ?,
                 notes = ?,
                 updated_at = ?
               WHERE id = ?`
            ).run(
              seg.customerName,
              seg.customerContact,
              seg.pickupChannelId,
              seg.notes,
              nowIso,
              existing.id
            );
            itemDeleteStmt.run(existing.id);
            for (const line of seg.items) {
              itemInsertStmt.run(existing.id, line.trackedItemId, line.quantity);
            }
            updatedCount += 1;
          }
          continue;
        }

        const insertRes = db
          .prepare(
            `INSERT INTO orders (
               source, status, timing_type, requested_date, slotted_date, is_locked,
               customer_name, customer_name_overridden, customer_phone, pickup_channel_id,
               notes, standing_order_id, standing_occurrence_date, created_at, updated_at
             ) VALUES (
               'standing', 'slotted', 'specific_date', ?, ?, 1,
               ?, 0, ?, ?,
               ?, ?, ?, ?, ?
             )`
          )
          .run(
            occDate,
            occDate,
            seg.customerName,
            seg.customerContact,
            seg.pickupChannelId,
            seg.notes,
            template.id,
            occDate,
            nowIso,
            nowIso
          );

        const orderId = Number(insertRes.lastInsertRowid);
        for (const line of seg.items) {
          itemInsertStmt.run(orderId, line.trackedItemId, line.quantity);
        }
        createdCount += 1;
      }
    }
  });

  tx();
  return { createdCount, updatedCount, removedPausedCount };
}
