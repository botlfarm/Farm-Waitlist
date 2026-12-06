import { describe, expect, it } from 'vitest';
import {
  buildPublicAvailabilityJsonPayload,
  format24HourTimeTo12Hour,
  formatHoldCutoffDuration,
  formatOrderItemsSummary,
  formatQty,
  generatePublicAvailability,
  isSafeHttpUrl,
  normalizeCutoffRules,
  normalizeGranularity,
  parseKeywordRulesInput,
  renderPreApprovalMessage,
  resolveEffectiveOrderDeadline,
  resolveHoldCutoffValues,
  resolveOrderHoldStatus,
  resolvePublicOrderCutoffValues,
  roundPublicAvailabilityQty,
  serializeAvailabilityForHash,
} from '../../src/shared/generators';
import {
  buildCustomerKey,
  computeCustomerSummary,
  findMatchingCustomerProfile,
  getCustomerOrders,
  isSameCustomerIdentity,
  normalizeCustomerEmail,
  normalizeCustomerName,
} from '../../src/shared/customerProfiles';
import {
  buildOrderOdooChain,
  findReplacementCandidates,
  isStandingRecurringOrder,
  scoreDuplicateOrder,
  selectPrimaryOdooSide,
} from '../../src/shared/orderMatching';
import {
  channelHasScheduleRestriction,
  computeNextBumpDate,
  computeTier,
  evaluateCandidateSlotDates,
  findEarliestValidSlotDate,
  isChannelActiveOnDate,
  previewOrderMoveProjections,
  projectDailySupply,
} from '../../src/shared/supplyEngine';
import {
  addDays,
  computeStandingOccurrenceDates,
  diffDays,
  formatAgingBadge,
  formatDateKeyInTimezone,
  formatDateLongNoYear,
  formatDateNoYear,
  formatDateNumeric,
  formatFullDisplayDate,
  formatLocalDateNoYear,
  formatLocalDateTime,
  formatLocalDateTimeNoYear,
  formatLocalSqlTimestamp,
  formatLocalTimeHHMM,
  formatShortCalendarDate,
  formatWeekdayLong,
  getAgingHoldHours,
  getIsoWeekday,
  getMondayOfWeek,
  getTodayDateKey,
  isDateInFullIgnoredRanges,
  isDateInIgnoredRanges,
  listDateRange,
  localDateTimeToUtcIso,
  parseOdooUtcToDate,
} from '../../src/shared/timezone';
import type {
  DailySupplyEntry,
  OrderRecord,
  PickupChannel,
  TrackedItem,
} from '../../src/shared/types';

function makeOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
  return {
    id: 1,
    source: 'manual',
    status: 'waitlist',
    timingType: 'asap',
    requestedDate: null,
    slottedDate: null,
    isLocked: false,
    customerName: 'Alex Rivera',
    customerNameOverridden: false,
    customerEmail: 'alex@example.com',
    customerPhone: '203-555-0199',
    pickupChannelId: null,
    freeTextPickup: null,
    notes: null,
    preApprovedAt: null,
    standingOrderId: null,
    standingOccurrenceDate: null,
    odooQuotationId: null,
    odooQuotationName: null,
    odooPartnerId: null,
    odooCreatedAtLocal: null,
    odooRawNotes: null,
    odooRawLines: [],
    odooUpdatedAfterSlot: false,
    odooMissingFlagged: false,
    odooSuggestedConfirmed: null,
    items: [{ trackedItemId: 1, quantity: 4 }],
    chatter: [],
    createdAt: '2026-11-23T14:00:00.000Z',
    updatedAt: '2026-11-23T14:00:00.000Z',
    ...overrides,
  };
}

const eggsItem: TrackedItem = {
  id: 1,
  name: 'Standard Eggs',
  unitLabel: 'dozens',
  isActive: true,
  supplyMode: 'continuous',
  defaultDailyProduction: 10,
  globalSafetyBuffer: 4,
  includeInPublicSnippet: true,
  keywordRules: ['standard'],
  sortOrder: 0,
  createdAt: '',
  updatedAt: '',
};

describe('Shared Supply Engine Unit Tests & Cross-Function Parity', () => {
  it('computes availability tiers accurately across green, amber, and red thresholds', () => {
    expect(computeTier(5, 1)).toBe('green');
    expect(computeTier(4, 0)).toBe('green');
    expect(computeTier(2, -2)).toBe('amber');
    expect(computeTier(0, -4)).toBe('amber');
    expect(computeTier(-0.5, -4.5)).toBe('red');
  });

  it('evaluates pickup channel schedules and restrictions for weekly, specific-date, and flexible channels', () => {
    const flexible = { allowedWeekdays: [], specificDates: [] };
    const everyDay = { allowedWeekdays: [1, 2, 3, 4, 5, 6, 7], specificDates: [] };
    const satOnly = { allowedWeekdays: [6], specificDates: [] };
    const eventOnly = { allowedWeekdays: [], specificDates: ['2026-11-26'] };
    const hybrid = { allowedWeekdays: [6], specificDates: ['2026-11-25'] };

    expect(channelHasScheduleRestriction(flexible)).toBe(false);
    expect(channelHasScheduleRestriction(everyDay)).toBe(false);
    expect(channelHasScheduleRestriction(satOnly)).toBe(true);
    expect(channelHasScheduleRestriction(eventOnly)).toBe(true);
    expect(channelHasScheduleRestriction(hybrid)).toBe(true);

    // 2026-11-25 is Wed (3), 2026-11-26 is Thu (4), 2026-11-28 is Sat (6)
    expect(isChannelActiveOnDate(flexible, '2026-11-25')).toBe(true);
    expect(isChannelActiveOnDate(satOnly, '2026-11-25')).toBe(false);
    expect(isChannelActiveOnDate(satOnly, '2026-11-28')).toBe(true);
    expect(isChannelActiveOnDate(eventOnly, '2026-11-26')).toBe(true);
    expect(isChannelActiveOnDate(eventOnly, '2026-11-28')).toBe(false);
    expect(isChannelActiveOnDate(hybrid, '2026-11-25')).toBe(true);
    expect(isChannelActiveOnDate(hybrid, '2026-11-28')).toBe(true);
  });

  it('computes the next valid bump date respecting active channel weekdays and specific event dates', () => {
    const channels: PickupChannel[] = [
      {
        id: 1,
        name: 'Wed & Sat Pickup',
        allowedWeekdays: [3, 6],
        specificDates: [],
        colorToken: 'sky',
        isActive: true,
        sortOrder: 0,
      },
      {
        id: 2,
        name: 'Special Holiday Pop-Up',
        allowedWeekdays: [],
        specificDates: ['2026-12-01'],
        colorToken: 'emerald',
        isActive: true,
        sortOrder: 1,
      },
    ];

    // Past-slotted order bumps starting from today (Thu 2026-11-26 -> Sat 2026-11-28)
    expect(
      computeNextBumpDate(
        { slottedDate: '2026-11-25', pickupChannelId: 1 },
        channels,
        '2026-11-26'
      )
    ).toBe('2026-11-28');

    // Today-slotted order bumps strictly past today (Sat 2026-11-28 -> Wed 2026-12-02)
    expect(
      computeNextBumpDate(
        { slottedDate: '2026-11-28', pickupChannelId: 1 },
        channels,
        '2026-11-28'
      )
    ).toBe('2026-12-02');

    // Specific-date event channel jumps to its scheduled event date
    expect(
      computeNextBumpDate(
        { slottedDate: '2026-11-25', pickupChannelId: 2 },
        channels,
        '2026-11-26'
      )
    ).toBe('2026-12-01');

    // Unassigned channel bumps to today if overdue, or next day if today/future
    expect(
      computeNextBumpDate({ slottedDate: '2026-11-24', pickupChannelId: null }, channels, '2026-11-26')
    ).toBe('2026-11-26');
    expect(
      computeNextBumpDate({ slottedDate: '2026-11-26', pickupChannelId: null }, channels, '2026-11-26')
    ).toBe('2026-11-27');
  });

  it('maintains strict cross-function parity across projectDailySupply, previewOrderMoveProjections, evaluateCandidateSlotDates, findEarliestValidSlotDate, and generatePublicAvailability with all consumption/buffer fields populated', () => {
    const entries: DailySupplyEntry[] = [
      {
        id: 1,
        trackedItemId: 1,
        date: '2026-11-23',
        actualOnHand: 15,
        estProduced: null,
        actualEndOfDay: null,
        isCascadeAnchor: false,
        bufferOverride: null,
        extraBuffer: 0,
        selfConsumption: 3,
        walkUpConsumption: 2,
        notes: null,
      },
      {
        id: 2,
        trackedItemId: 1,
        date: '2026-11-24',
        actualOnHand: null,
        estProduced: 6,
        actualEndOfDay: null,
        isCascadeAnchor: false,
        bufferOverride: null,
        extraBuffer: 2,
        selfConsumption: 1,
        walkUpConsumption: 5,
        notes: null,
      },
      {
        id: 3,
        trackedItemId: 1,
        date: '2026-11-25',
        actualOnHand: null,
        estProduced: null,
        actualEndOfDay: null,
        isCascadeAnchor: false,
        bufferOverride: null,
        extraBuffer: 0,
        selfConsumption: 2,
        walkUpConsumption: 1,
        notes: null,
      },
    ];

    const existingOrder = makeOrder({
      id: 10,
      status: 'confirmed',
      slottedDate: '2026-11-24',
      items: [{ trackedItemId: 1, quantity: 4 }],
    });
    const candidateOrder = makeOrder({
      id: 11,
      status: 'waitlist',
      slottedDate: null,
      items: [{ trackedItemId: 1, quantity: 6 }],
    });

    const baseDays = projectDailySupply({
      items: [eggsItem],
      entries,
      orders: [existingOrder],
      startDate: '2026-11-23',
      endDate: '2026-11-28',
      today: '2026-11-23',
    });

    // Candidate evaluator must match previewOrderMoveProjections AND authoritative projectDailySupply on every day
    const candidates = evaluateCandidateSlotDates({
      order: candidateOrder,
      days: baseDays,
      items: [eggsItem],
      channels: [],
      today: '2026-11-23',
    });

    for (const cand of candidates) {
      const preview = previewOrderMoveProjections(baseDays, [eggsItem], candidateOrder, cand.date);
      const authoritative = projectDailySupply({
        items: [eggsItem],
        entries,
        orders: [
          existingOrder,
          { ...candidateOrder, status: 'slotted', slottedDate: cand.date },
        ],
        startDate: '2026-11-23',
        endDate: '2026-11-28',
        today: '2026-11-23',
      });

      expect(preview).toEqual(authoritative);
      const authDay = authoritative.find((d) => d.date === cand.date)!.byItem[1];
      expect(cand.items[0].afterOpen).toBe(authDay.sellableOpen);
      expect(cand.items[0].afterEnding).toBe(authDay.availablePhysical);
    }

    // findEarliestValidSlotDate must choose the exact same date as evaluateCandidateSlotDates's isFirstAvailable
    const firstFromCandidates = candidates.find((c) => c.isFirstAvailable)?.date ?? null;
    const earliest = findEarliestValidSlotDate({
      order: candidateOrder,
      items: [eggsItem],
      entries,
      existingOrders: [existingOrder],
      channels: [],
      today: '2026-11-23',
      startDate: '2026-11-23',
      endDate: '2026-11-28',
    });
    expect(earliest).toBe(firstFromCandidates);

    // Public snippet availability must equal Math.max(0, Math.floor(sellableOpen)) from projectDailySupply
    const snippet = generatePublicAvailability({
      items: [eggsItem],
      days: baseDays,
      channels: [],
      today: '2026-11-23',
      weeks: 1,
      timezone: 'America/New_York',
      now: new Date('2026-11-23T15:00:00Z'),
    });
    for (const day of snippet.days) {
      const proj = baseDays.find((d) => d.date === day.date)?.byItem[1];
      if (!proj) continue;
      expect(day.items[0].approxAvailable).toBe(Math.max(0, Math.floor(proj.sellableOpen)));
    }
  });
});

describe('Shared Order Matching Unit Tests', () => {
  it('detects recurring standing orders cleanly', () => {
    expect(isStandingRecurringOrder(makeOrder({ source: 'standing' }))).toBe(true);
    expect(isStandingRecurringOrder(makeOrder({ source: 'manual', standingOrderId: 9 }))).toBe(true);
    expect(isStandingRecurringOrder(makeOrder({ source: 'odoo', standingOrderId: null }))).toBe(false);
  });

  it('scores duplicate orders across partner ID, name, email, phone and excludes standing orders', () => {
    const a = makeOrder({
      id: 1,
      odooPartnerId: 50,
      customerName: 'Jane Doe',
      customerEmail: 'JANE@example.com',
      customerPhone: '(203) 555-1234',
    });
    const exactMatch = makeOrder({
      id: 2,
      odooPartnerId: 50,
      customerName: 'jane   doe',
      customerEmail: 'jane@example.com',
      customerPhone: '2035551234',
    });
    const substringFirstName = makeOrder({
      id: 3,
      odooPartnerId: null,
      customerName: 'Jane',
      customerEmail: null,
      customerPhone: null,
    });
    const shortFullName = makeOrder({
      id: 30,
      odooPartnerId: null,
      customerName: 'Amy Doe',
      customerEmail: null,
      customerPhone: null,
    });
    const shortFirstNameOnly = makeOrder({
      id: 31,
      odooPartnerId: null,
      customerName: 'Amy',
      customerEmail: null,
      customerPhone: null,
    });
    const differentLastName = makeOrder({
      id: 4,
      odooPartnerId: null,
      customerName: 'Jane Smith',
      customerEmail: null,
      customerPhone: null,
    });
    const standing = makeOrder({ id: 5, source: 'standing', customerName: 'Jane Doe' });

    expect(scoreDuplicateOrder(a, exactMatch)).toBe(100 + 90 + 85 + 80);
    expect(scoreDuplicateOrder(a, substringFirstName)).toBe(40);
    expect(scoreDuplicateOrder(shortFullName, shortFirstNameOnly)).toBe(25);
    expect(scoreDuplicateOrder(a, differentLastName)).toBe(0);
    expect(scoreDuplicateOrder(a, standing)).toBe(0);
  });

  it('ranks replacement candidates for cancelled Odoo quotations and respects dismissals', () => {
    const cancelled = makeOrder({
      id: 10,
      source: 'odoo',
      status: 'pre_approved',
      odooQuotationId: 100,
      odooQuotationName: 'S00100',
      odooMissingFlagged: true,
      odooCreatedAtLocal: '2026-11-20 09:00:00',
      customerName: 'Sam Patel',
      customerEmail: 'sam@example.com',
      dismissedDuplicateOrderIds: [13],
      items: [{ trackedItemId: 1, quantity: 3 }],
    });

    const bestReplacement = makeOrder({
      id: 11,
      source: 'odoo',
      status: 'waitlist',
      odooQuotationId: 105,
      odooQuotationName: 'S00105',
      odooCreatedAtLocal: '2026-11-22 10:00:00',
      customerName: 'Sam Patel',
      customerEmail: 'sam@example.com',
      items: [{ trackedItemId: 1, quantity: 3 }],
    });

    const manualOrder = makeOrder({
      id: 12,
      source: 'manual',
      status: 'slotted',
      customerName: 'Sam Patel',
      customerEmail: null,
      items: [{ trackedItemId: 1, quantity: 2 }],
    });

    const dismissedOrder = makeOrder({
      id: 13,
      source: 'odoo',
      status: 'waitlist',
      odooQuotationId: 106,
      customerName: 'Sam Patel',
      customerEmail: 'sam@example.com',
    });

    const ranked = findReplacementCandidates(cancelled, [
      cancelled,
      manualOrder,
      dismissedOrder,
      bestReplacement,
    ]);
    expect(ranked.map((r) => r.order.id)).toEqual([11, 12]);
    expect(ranked[0].reasons).toContain('new in waitlist');
    expect(ranked[0].reasons).toContain('same items');
  });

  it('selects the primary Odoo quotation side and builds deduplicated chronological Odoo order chains', () => {
    const cancelled = {
      odooQuotationId: 100,
      odooCreatedAtLocal: '2026-11-20 09:00:00',
      status: 'pre_approved' as const,
      odooMissingFlagged: true,
    };
    const activeNewer = {
      odooQuotationId: 105,
      odooCreatedAtLocal: '2026-11-22 09:00:00',
      status: 'waitlist' as const,
      odooMissingFlagged: false,
    };
    const activeConfirmed = {
      odooQuotationId: 102,
      odooCreatedAtLocal: '2026-11-21 09:00:00',
      status: 'confirmed' as const,
      odooMissingFlagged: false,
    };
    const manualOnly = {
      odooQuotationId: null,
      odooCreatedAtLocal: null,
      status: 'slotted' as const,
      odooMissingFlagged: false,
    };

    expect(selectPrimaryOdooSide(cancelled, activeNewer)).toBe('source');
    expect(selectPrimaryOdooSide(activeNewer, cancelled)).toBe('target');
    expect(selectPrimaryOdooSide(activeNewer, activeConfirmed)).toBe('source');
    expect(selectPrimaryOdooSide(manualOnly, activeNewer)).toBe('source');
    expect(selectPrimaryOdooSide(activeNewer, manualOnly)).toBe('target');

    expect(
      buildOrderOdooChain({
        odooQuotationName: 'S00105',
        mergedOdooNames: ['S00100', ' S00102 ', 'S00100', 'S00105', ''],
      })
    ).toEqual(['S00100', 'S00102', 'S00105']);
  });
});

describe('Shared Generators Helper Unit Tests', () => {
  it('formats quantities, item summaries, 12-hour times, and hold cutoff durations cleanly', () => {
    expect(formatQty(3)).toBe('3');
    expect(formatQty(2.5)).toBe('2.5');
    expect(formatQty(1.2500001)).toBe('1.25');

    const itemsById = new Map<number, TrackedItem>([[1, eggsItem]]);
    expect(formatOrderItemsSummary({ items: [] }, itemsById)).toBe('your requested items');
    expect(
      formatOrderItemsSummary(
        {
          items: [
            { trackedItemId: 1, quantity: 2.5 },
            { trackedItemId: 99, quantity: 3 },
          ],
        },
        itemsById
      )
    ).toBe('2.5 dozens Standard Eggs + 3 units');

    expect(format24HourTimeTo12Hour('00:05')).toBe('12:05 AM');
    expect(format24HourTimeTo12Hour('12:00')).toBe('12:00 PM');
    expect(format24HourTimeTo12Hour('16:30')).toBe('4:30 PM');
    expect(format24HourTimeTo12Hour('invalid')).toBe('invalid');

    expect(formatHoldCutoffDuration(1)).toBe('1 hour');
    expect(formatHoldCutoffDuration(48)).toBe('48 hours');
    expect(formatHoldCutoffDuration(0)).toBe('48 hours');
  });

  it('resolves hold cutoff and public order cutoff template values across rule modes', () => {
    const hold = resolveHoldCutoffValues({
      holdThresholdHours: 24,
      baseIso: '2026-11-26T19:00:00.000Z', // Thu Nov 26 2:00 PM EST
      timezone: 'America/New_York',
    });
    expect(hold.holdCutoff).toBe('24 hours');
    expect(hold.holdCutoffDate).toBe('Fri, Nov 27');
    expect(hold.holdCutoffBy).toBe('Fri, Nov 27 at 2:00 PM');

    const cutoffFromRules = resolvePublicOrderCutoffValues({
      pickupDate: '2026-11-28', // Saturday
      showSameDay: false,
      cutoffRules: [
        {
          id: 'r1',
          enabled: true,
          mode: 'days_before',
          daysBefore: 1,
          cutoffWeekday: 5,
          cutoffTime: '16:00',
          pickupWeekdays: [6],
        },
        {
          id: 'r2',
          enabled: true,
          mode: 'weekly_day',
          daysBefore: 1,
          cutoffWeekday: 4, // Thursday earlier than Friday
          cutoffTime: '18:00',
          pickupWeekdays: [6],
        },
      ],
    });
    expect(cutoffFromRules.hasRule).toBe(true);
    expect(cutoffFromRules.hasExplicitCutoffTime).toBe(true);
    expect(cutoffFromRules.cutoffDateYmd).toBe('2026-11-26');
    expect(cutoffFromRules.cutoffTimeHHMM).toBe('18:00');
    expect(cutoffFromRules.orderCutoffDate).toBe('Thu, Nov 26');
    expect(cutoffFromRules.orderCutoffTime).toBe('6:00 PM');
    expect(cutoffFromRules.orderCutoff).toBe('Thu, Nov 26 at 6:00 PM');

    const fallbackNoSameDay = resolvePublicOrderCutoffValues({
      pickupDate: '2026-11-28',
      showSameDay: false,
      cutoffRules: [],
    });
    expect(fallbackNoSameDay.orderCutoff).toBe('Fri, Nov 27 at 11:59 PM');
    expect(fallbackNoSameDay.hasExplicitCutoffTime).toBe(false);
    expect(fallbackNoSameDay.cutoffDateYmd).toBe('2026-11-27');

    const missingDate = resolvePublicOrderCutoffValues({ pickupDate: null });
    expect(missingDate.hasRule).toBe(false);
    expect(missingDate.cutoffDateYmd).toBeNull();
    expect(missingDate.orderCutoff).toBe('the order cutoff');
  });

  it('combines Hold Cutoff and Public Order Cutoff via resolveEffectiveOrderDeadline (earlier of aligned hold or pickup cutoff)', () => {
    const fourPmDailyRule = [
      {
        id: 'daily-4pm',
        enabled: true,
        mode: 'days_before' as const,
        daysBefore: 1,
        cutoffWeekday: 5,
        cutoffTime: '16:00',
        pickupWeekdays: [],
      },
    ];

    // Example 1: 48h hold, 4pm cutoff, approved 1pm on Dec 3, pickup Dec 8 (cutoff Dec 7 at 4pm) -> Dec 5 at 4:00 PM
    const holdWins = resolveEffectiveOrderDeadline({
      holdThresholdHours: 48,
      baseIso: '2026-12-03T18:00:00.000Z', // Thu Dec 3, 1:00 PM EST
      timezone: 'America/New_York',
      pickupDate: '2026-12-08',
      cutoffRules: fourPmDailyRule,
      showSameDay: true,
    });
    expect(holdWins.placeOrderBy).toBe('Sat, Dec 5 at 4:00 PM');
    expect(holdWins.placeOrderByDate).toBe('Sat, Dec 5');
    expect(holdWins.placeOrderByTime).toBe('4:00 PM');
    expect(holdWins.dateYmd).toBe('2026-12-05');
    expect(holdWins.timeHHMM).toBe('16:00');
    expect(holdWins.source).toBe('hold');
    expect(holdWins.alignedToCutoffTime).toBe(true);
    expect(holdWins.cappedByOrderCutoff).toBe(false);

    // Example 2: Same 48h hold + 4pm cutoff + approved 1pm on Dec 3, pickup Dec 5 (cutoff Dec 4 at 4pm) -> Dec 4 at 4:00 PM
    const cutoffWins = resolveEffectiveOrderDeadline({
      holdThresholdHours: 48,
      baseIso: '2026-12-03T18:00:00.000Z', // Thu Dec 3, 1:00 PM EST
      timezone: 'America/New_York',
      pickupDate: '2026-12-05',
      cutoffRules: fourPmDailyRule,
      showSameDay: true,
    });
    expect(cutoffWins.placeOrderBy).toBe('Fri, Dec 4 at 4:00 PM');
    expect(cutoffWins.placeOrderByDate).toBe('Fri, Dec 4');
    expect(cutoffWins.placeOrderByTime).toBe('4:00 PM');
    expect(cutoffWins.source).toBe('order_cutoff');
    expect(cutoffWins.cappedByOrderCutoff).toBe(true);

    // Approved AFTER 4pm (Dec 3 at 6:00 PM EST) -> raw +48h is Dec 5 at 6:00 PM > 4pm -> advances to Dec 6 at 4:00 PM
    const approvedAfterCutoff = resolveEffectiveOrderDeadline({
      holdThresholdHours: 48,
      baseIso: '2026-12-03T23:00:00.000Z', // Thu Dec 3, 6:00 PM EST
      timezone: 'America/New_York',
      pickupDate: '2026-12-10',
      cutoffRules: fourPmDailyRule,
    });
    expect(approvedAfterCutoff.placeOrderBy).toBe('Sun, Dec 6 at 4:00 PM');
    expect(approvedAfterCutoff.source).toBe('hold');

    // Approved after 4pm for Dec 6 pickup (cutoff Dec 5 at 4pm) -> still capped to Dec 5 at 4:00 PM
    const afterCutoffCapped = resolveEffectiveOrderDeadline({
      holdThresholdHours: 48,
      baseIso: '2026-12-03T23:00:00.000Z',
      timezone: 'America/New_York',
      pickupDate: '2026-12-06',
      cutoffRules: fourPmDailyRule,
    });
    expect(afterCutoffCapped.placeOrderBy).toBe('Sat, Dec 5 at 4:00 PM');
    expect(afterCutoffCapped.source).toBe('order_cutoff');

    // Weekly cutoff rule (Thursday 6:00 PM for Saturday pickups)
    const weeklyRule = [
      {
        id: 'thu-6pm-sat',
        enabled: true,
        mode: 'weekly_day' as const,
        daysBefore: 1,
        cutoffWeekday: 4,
        cutoffTime: '18:00',
        pickupWeekdays: [6],
      },
    ];
    const weeklyCapped = resolveEffectiveOrderDeadline({
      holdThresholdHours: 48,
      baseIso: '2026-11-25T19:00:00.000Z', // Wed Nov 25, 2:00 PM EST
      timezone: 'America/New_York',
      pickupDate: '2026-11-28', // Saturday
      cutoffRules: weeklyRule,
    });
    expect(weeklyCapped.placeOrderBy).toBe('Thu, Nov 26 at 6:00 PM');
    expect(weeklyCapped.source).toBe('order_cutoff');

    // No explicit cutoff rules, showSameDay=false -> caps at day before 11:59 PM without altering earlier hold time
    const noSameDayHoldWins = resolveEffectiveOrderDeadline({
      holdThresholdHours: 48,
      baseIso: '2026-12-03T18:00:00.000Z',
      timezone: 'America/New_York',
      pickupDate: '2026-12-10',
      cutoffRules: [],
      showSameDay: false,
    });
    expect(noSameDayHoldWins.placeOrderBy).toBe('Sat, Dec 5 at 1:00 PM');
    expect(noSameDayHoldWins.alignedToCutoffTime).toBe(false);

    const noSameDayCutoffWins = resolveEffectiveOrderDeadline({
      holdThresholdHours: 48,
      baseIso: '2026-12-03T18:00:00.000Z',
      timezone: 'America/New_York',
      pickupDate: '2026-12-05',
      cutoffRules: [],
      showSameDay: false,
    });
    expect(noSameDayCutoffWins.placeOrderBy).toBe('Fri, Dec 4 at 11:59 PM');
    expect(noSameDayCutoffWins.source).toBe('order_cutoff');

    // No cutoff rules & showSameDay=true -> falls back cleanly to raw hold expiry
    const rawFallback = resolveEffectiveOrderDeadline({
      holdThresholdHours: 48,
      baseIso: '2026-12-03T18:00:00.000Z',
      timezone: 'America/New_York',
      pickupDate: '2026-12-05',
      cutoffRules: [],
      showSameDay: true,
    });
    expect(rawFallback.placeOrderBy).toBe('Sat, Dec 5 at 1:00 PM');
    expect(rawFallback.source).toBe('hold');
    expect(rawFallback.alignedToCutoffTime).toBe(false);
    expect(rawFallback.cappedByOrderCutoff).toBe(false);

    // Date-based holdUntil ("hold until Dec 7" at 23:59 local) aligns to Dec 7 at 4:00 PM (same day, not Dec 8!)
    const holdUntilDec7 = localDateTimeToUtcIso('2026-12-07', '23:59', 'America/New_York');
    const dateHoldDeadline = resolveEffectiveOrderDeadline({
      holdThresholdHours: 48,
      baseIso: '2026-12-03T18:00:00.000Z',
      holdUntil: holdUntilDec7,
      timezone: 'America/New_York',
      pickupDate: '2026-12-10',
      cutoffRules: fourPmDailyRule,
    });
    expect(dateHoldDeadline.placeOrderBy).toBe('Mon, Dec 7 at 4:00 PM');
    expect(dateHoldDeadline.source).toBe('hold');

    // Explicit date-based holdUntil overrides an earlier pickup cutoff so manual extensions take effect
    const dateHoldOverride = resolveEffectiveOrderDeadline({
      holdThresholdHours: 48,
      baseIso: '2026-12-03T18:00:00.000Z',
      holdUntil: holdUntilDec7,
      timezone: 'America/New_York',
      pickupDate: '2026-12-06',
      cutoffRules: fourPmDailyRule,
    });
    expect(dateHoldOverride.placeOrderBy).toBe('Mon, Dec 7 at 4:00 PM');
    expect(dateHoldOverride.source).toBe('hold');
    expect(dateHoldOverride.cappedByOrderCutoff).toBe(false);
    expect(dateHoldOverride.expiresAtIso).toBe('2026-12-07T21:00:00.000Z');

    // renderPreApprovalMessage honors per-order customHoldHours (72h) and explicit holdUntil
    const customHoldOrder = makeOrder({
      customerName: 'Riley Custom',
      status: 'pre_approved',
      slottedDate: '2026-12-12',
      preApprovedAt: '2026-12-03T18:00:00.000Z', // Dec 3 1pm EST
      customHoldHours: 72,
    });
    const renderedCustom = renderPreApprovalMessage({
      template: 'Window: {{hold_cutoff}} | By: {{place_order_by}}',
      order: customHoldOrder,
      items: [eggsItem],
      channels: [],
      holdThresholdHours: 48,
      timezone: 'America/New_York',
      publicSnippetCutoffRules: fourPmDailyRule,
    });
    expect(renderedCustom).toBe('Window: 72 hours | By: Sun, Dec 6 at 4:00 PM');
  });

  it('validates safe HTTP URLs, normalizes cutoff rules, and strips volatile clock fields in serializeAvailabilityForHash', () => {
    expect(isSafeHttpUrl('https://botlfarm.com/shop')).toBe(true);
    expect(isSafeHttpUrl('http://localhost:3000/test')).toBe(true);
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('data:text/html,hi')).toBe(false);
    expect(isSafeHttpUrl('not a url')).toBe(false);

    const normalized = normalizeCutoffRules([
      {
        id: 'dup',
        enabled: true,
        mode: 'days_before',
        daysBefore: 99,
        cutoffWeekday: 9,
        cutoffTime: 'bad',
        pickupWeekdays: [6, 3, 6, 99],
      },
      {
        id: 'dup',
        enabled: false,
        mode: 'weekly_day',
        daysBefore: -5,
        cutoffWeekday: 5,
        cutoffTime: '14:30',
        pickupWeekdays: [6],
      },
      null,
    ]);
    expect(normalized).toHaveLength(2);
    expect(normalized[0]).toEqual({
      id: 'dup',
      enabled: true,
      mode: 'days_before',
      daysBefore: 14,
      cutoffWeekday: 5,
      cutoffTime: '16:00',
      pickupWeekdays: [3, 6],
    });
    expect(normalized[1].id).toBe('dup-2');
    expect(normalized[1].enabled).toBe(false);
    expect(normalized[1].daysBefore).toBe(0);

    // serializeAvailabilityForHash ignores generatedAt/today/isPast/isToday/isOrderingClosed
    const days = projectDailySupply({
      items: [eggsItem],
      entries: [],
      orders: [],
      startDate: '2026-11-23',
      endDate: '2026-11-29',
      today: '2026-11-23',
    });
    const resA = generatePublicAvailability({
      items: [eggsItem],
      days,
      channels: [],
      today: '2026-11-23',
      weeks: 1,
      timezone: 'America/New_York',
      now: new Date('2026-11-23T15:00:00Z'),
    });
    const resB = generatePublicAvailability({
      items: [eggsItem],
      days,
      channels: [],
      today: '2026-11-23',
      weeks: 1,
      timezone: 'America/New_York',
      now: new Date('2026-11-23T23:55:00Z'),
    });
    const payloadA = buildPublicAvailabilityJsonPayload(resA);
    const payloadB = buildPublicAvailabilityJsonPayload(resB);
    expect(serializeAvailabilityForHash(payloadA)).toBe(serializeAvailabilityForHash(payloadB));
  });

  it('normalizes item granularities and conservatively rounds public availability quantities', () => {
    expect(normalizeGranularity(undefined, 0.5)).toBe(0.5);
    expect(normalizeGranularity(null, 1)).toBe(1);
    expect(normalizeGranularity(0, 1)).toBe(1);
    expect(normalizeGranularity(-2, 0.5)).toBe(0.5);
    expect(normalizeGranularity('not-a-number', 1)).toBe(1);
    expect(normalizeGranularity(0.001, 0.5)).toBe(0.01);
    expect(normalizeGranularity(250, 1)).toBe(100);
    expect(normalizeGranularity(0.25, 0.5)).toBe(0.25);
    expect(normalizeGranularity('5', 1)).toBe(5);

    // Default whole-number display (granularity = 1): never leaks decimals like 0.5 or 2.5
    expect(roundPublicAvailabilityQty(0, 1)).toBe(0);
    expect(roundPublicAvailabilityQty(-3, 1)).toBe(0);
    expect(roundPublicAvailabilityQty(0.5, 1)).toBe(0);
    expect(roundPublicAvailabilityQty(0.95, 1)).toBe(0);
    expect(roundPublicAvailabilityQty(1, 1)).toBe(1);
    expect(roundPublicAvailabilityQty(2.5, 1)).toBe(2);
    expect(roundPublicAvailabilityQty(6.9, 1)).toBe(6);

    // Half, quarter, tenth, and bulk-increment granularities
    expect(roundPublicAvailabilityQty(0.25, 0.5)).toBe(0);
    expect(roundPublicAvailabilityQty(0.5, 0.5)).toBe(0.5);
    expect(roundPublicAvailabilityQty(2.75, 0.5)).toBe(2.5);
    expect(roundPublicAvailabilityQty(2.6, 0.25)).toBe(2.5);
    expect(roundPublicAvailabilityQty(2.75, 0.25)).toBe(2.75);
    expect(roundPublicAvailabilityQty(0.3, 0.1)).toBe(0.3);
    expect(roundPublicAvailabilityQty(4.9, 5)).toBe(0);
    expect(roundPublicAvailabilityQty(14.5, 5)).toBe(10);
    expect(roundPublicAvailabilityQty(27, 10)).toBe(20);

    // Keyword parsing trims whitespace, splits on commas/newlines, removes empties, and deduplicates case-insensitively
    expect(parseKeywordRulesInput('')).toEqual([]);
    expect(parseKeywordRulesInput(' , , \n ')).toEqual([]);
    expect(
      parseKeywordRulesInput(' Standard Eggs, large eggs , standard eggs,\nPasture Eggs,  ')
    ).toEqual(['Standard Eggs', 'large eggs', 'Pasture Eggs']);
  });

  it('applies per-item publicDisplayGranularity consistently across generatePublicAvailability HTML and JSON payload', () => {
    const wholeEggs: TrackedItem = {
      ...eggsItem,
      id: 1,
      name: 'Standard Eggs',
      unitLabel: 'dozens',
      defaultDailyProduction: 10,
      globalSafetyBuffer: 0,
      trackingGranularity: 0.5,
      publicDisplayGranularity: 1,
    };
    const halfDuckEggs: TrackedItem = {
      ...eggsItem,
      id: 2,
      name: 'Duck Eggs',
      unitLabel: 'dozens',
      defaultDailyProduction: 4,
      globalSafetyBuffer: 0,
      trackingGranularity: 0.5,
      publicDisplayGranularity: 0.5,
    };
    const bulkGreens: TrackedItem = {
      ...eggsItem,
      id: 3,
      name: 'Salad Mix',
      unitLabel: 'bags',
      defaultDailyProduction: 20,
      globalSafetyBuffer: 0,
      trackingGranularity: 1,
      publicDisplayGranularity: 5,
    };

    const days = projectDailySupply({
      items: [wholeEggs, halfDuckEggs, bulkGreens],
      entries: [
        {
          id: 1,
          trackedItemId: 1,
          date: '2026-11-23',
          actualOnHand: 0.5,
          estProduced: 0,
          actualEndOfDay: null,
          isCascadeAnchor: false,
          bufferOverride: null,
          notes: null,
        },
        {
          id: 2,
          trackedItemId: 2,
          date: '2026-11-23',
          actualOnHand: 2.75,
          estProduced: 0,
          actualEndOfDay: null,
          isCascadeAnchor: false,
          bufferOverride: null,
          notes: null,
        },
        {
          id: 3,
          trackedItemId: 3,
          date: '2026-11-23',
          actualOnHand: 14,
          estProduced: 0,
          actualEndOfDay: null,
          isCascadeAnchor: false,
          bufferOverride: null,
          notes: null,
        },
      ],
      orders: [],
      startDate: '2026-11-23',
      endDate: '2026-11-29',
      today: '2026-11-23',
    });

    const res = generatePublicAvailability({
      items: [wholeEggs, halfDuckEggs, bulkGreens],
      days,
      channels: [],
      today: '2026-11-23',
      weeks: 1,
      timezone: 'America/New_York',
      now: new Date('2026-11-23T15:00:00Z'),
    });
    const jsonPayload = buildPublicAvailabilityJsonPayload(res, new Date('2026-11-23T15:00:00Z'));

    const dayResult = res.days.find((d) => d.date === '2026-11-23')!;
    const dayJson = jsonPayload.calendarDays.find((d) => d.date === '2026-11-23')!;
    expect(dayJson.items).toEqual(dayResult.items);

    // 0.5 dozens tracked with whole-number public display -> 0 / Waitlist Full (never ~0.5)
    const eggsOut = dayResult.items.find((i) => i.trackedItemId === 1)!;
    expect(eggsOut.approxAvailable).toBe(0);
    expect(eggsOut.status).toBe('Waitlist Full');
    expect(eggsOut.approxLabel).toBe('Waitlist Full');
    expect(res.html).not.toContain('~0.5 dozens');

    // 2.75 dozens tracked with 0.5 public display -> 2.5
    const duckOut = dayResult.items.find((i) => i.trackedItemId === 2)!;
    expect(duckOut.approxAvailable).toBe(2.5);
    expect(duckOut.status).toBe('Limited');
    expect(duckOut.approxLabel).toBe('Limited (~2.5 dozens)');
    expect(res.html).toContain('~2.5 dozens');

    // 14 bags tracked with 5-unit public display -> 10
    const greensOut = dayResult.items.find((i) => i.trackedItemId === 3)!;
    expect(greensOut.approxAvailable).toBe(10);
    expect(greensOut.status).toBe('Available');
    expect(greensOut.approxLabel).toBe('Available (~10 bags)');
    expect(res.html).toContain('~10 bags');
  });
});

describe('Shared Timezone & Date Utility Unit Tests', () => {
  it('parses Odoo UTC strings and formats local dates/times accurately across EST/EDT', () => {
    const dt = parseOdooUtcToDate('2026-11-24 02:30:00');
    expect(dt.toISOString()).toBe('2026-11-24T02:30:00.000Z');
    expect(Number.isNaN(parseOdooUtcToDate('').getTime())).toBe(true);
    expect(parseOdooUtcToDate('2026-11-24T02:30:00+00:00').toISOString()).toBe(
      '2026-11-24T02:30:00.000Z'
    );

    // 2026-11-24 02:30:00 UTC is 2026-11-23 21:30:00 EST (previous calendar day!)
    expect(formatDateKeyInTimezone(dt, 'America/New_York')).toBe('2026-11-23');
    expect(getTodayDateKey('America/New_York', dt)).toBe('2026-11-23');
    expect(formatLocalSqlTimestamp(dt, 'America/New_York')).toBe('2026-11-23 21:30:00');
    expect(formatLocalTimeHHMM(dt, 'America/New_York')).toBe('21:30');
    expect(formatLocalDateNoYear(dt, 'America/New_York')).toBe('Mon, Nov 23');
    expect(formatLocalDateTimeNoYear(dt, 'America/New_York')).toBe('Mon, Nov 23 at 9:30 PM');
    expect(formatLocalDateTime(dt, 'America/New_York')).toContain('Nov 23, 2026');
  });

  it('performs DST-safe calendar arithmetic, ISO weekday helpers, range checks, and display formatting', () => {
    expect(addDays('2026-03-07', 2)).toBe('2026-03-09'); // crosses US spring-forward DST
    expect(diffDays('2026-11-23', '2026-11-28')).toBe(5);
    expect(getIsoWeekday('2026-11-23')).toBe(1); // Monday
    expect(getIsoWeekday('2026-11-29')).toBe(7); // Sunday
    expect(getMondayOfWeek('2026-11-29')).toBe('2026-11-23');
    expect(listDateRange('2026-11-23', '2026-11-25')).toEqual([
      '2026-11-23',
      '2026-11-24',
      '2026-11-25',
    ]);

    const ranges = [
      { id: '1', startDate: '2026-01-01', endDate: '2026-02-15', label: 'Winter', ignoreExisting: false },
      { id: '2', startDate: '2026-07-01', endDate: '2026-07-10', label: 'Summer', ignoreExisting: true },
    ];
    expect(isDateInIgnoredRanges('2026-01-20', ranges)).toBe(true);
    expect(isDateInIgnoredRanges('2026-03-01', ranges)).toBe(false);
    expect(isDateInFullIgnoredRanges('2026-01-20', ranges)).toBe(false);
    expect(isDateInFullIgnoredRanges('2026-07-05', ranges)).toBe(true);

    expect(formatShortCalendarDate('2026-11-28')).toBe('Nov 28');
    expect(formatFullDisplayDate('2026-11-28')).toBe('Sat, Nov 28, 2026');
    expect(formatDateNoYear('2026-11-28')).toBe('Sat, Nov 28');
    expect(formatDateLongNoYear('2026-11-28')).toBe('Saturday, November 28');
    expect(formatDateNumeric('2026-11-28')).toBe('11/28');
    expect(formatWeekdayLong('2026-11-28')).toBe('Saturday');

    const now = new Date('2026-11-25T15:00:00.000Z');
    expect(getAgingHoldHours(null, now)).toBeNull();
    expect(getAgingHoldHours('2026-11-25T03:00:00.000Z', now)).toBe(12);
    expect(formatAgingBadge(12.8)).toBe('Waiting 12h');
    expect(formatAgingBadge(50)).toBe('Waiting 2d');
  });

  it('converts local dates/times with localDateTimeToUtcIso (EST/EDT) and evaluates per-order hold status with resolveOrderHoldStatus', () => {
    // EST (-05:00): 2026-12-10 23:59:59 EST -> 2026-12-11T04:59:59.000Z
    expect(localDateTimeToUtcIso('2026-12-10', '23:59', 'America/New_York')).toBe(
      '2026-12-11T04:59:59.000Z'
    );
    // EDT (-04:00): 2026-07-10 16:00:00 EDT -> 2026-07-10T20:00:00.000Z
    expect(localDateTimeToUtcIso('2026-07-10', '16:00', 'America/New_York')).toBe(
      '2026-07-10T20:00:00.000Z'
    );
    expect(() => localDateTimeToUtcIso('bad-date', '23:59')).toThrow();
    expect(() => localDateTimeToUtcIso('2026-12-10', '25:00')).toThrow();

    const now = new Date('2026-12-05T18:00:00.000Z'); // 50 hours after Dec 3 16:00Z
    const preApprovedAt = '2026-12-03T16:00:00.000Z';

    // Default 48h hold is expired at 50h
    const defaultStatus = resolveOrderHoldStatus({
      status: 'pre_approved',
      preApprovedAt,
      defaultHoldHours: 48,
      now,
    });
    expect(defaultStatus.isExpired).toBe(true);
    expect(defaultStatus.effectiveHoldHours).toBe(48);
    expect(defaultStatus.isCustomHold).toBe(false);
    expect(defaultStatus.hoursRemaining).toBeCloseTo(-2, 5);

    // Custom 72h hold is still active at 50h (22h remaining)
    const customHoursStatus = resolveOrderHoldStatus({
      status: 'pre_approved',
      preApprovedAt,
      customHoldHours: 72,
      defaultHoldHours: 48,
      now,
    });
    expect(customHoursStatus.isExpired).toBe(false);
    expect(customHoursStatus.effectiveHoldHours).toBe(72);
    expect(customHoursStatus.isCustomHold).toBe(true);
    expect(customHoursStatus.hasExplicitHoldUntil).toBe(false);
    expect(customHoursStatus.hoursRemaining).toBeCloseTo(22, 5);

    // Explicit holdUntil takes precedence over default/custom hours
    const extendedStatus = resolveOrderHoldStatus({
      status: 'pre_approved',
      preApprovedAt,
      customHoldHours: 24,
      holdUntil: '2026-12-07T04:59:59.000Z',
      defaultHoldHours: 48,
      now,
    });
    expect(extendedStatus.isExpired).toBe(false);
    expect(extendedStatus.isCustomHold).toBe(true);
    expect(extendedStatus.hasExplicitHoldUntil).toBe(true);
    expect(extendedStatus.expiresAtIso).toBe('2026-12-07T04:59:59.000Z');

    // Non-pre_approved orders are never flagged expired
    const confirmedStatus = resolveOrderHoldStatus({
      status: 'confirmed',
      preApprovedAt,
      defaultHoldHours: 48,
      now,
    });
    expect(confirmedStatus.isExpired).toBe(false);

    // Cutoff-aligned alerts match the pre-approval email deadline:
    // 48h hold + 4:00 PM daily cutoff, approved Thu Dec 3 at 1:00 PM EST -> email says Sat, Dec 5 at 4:00 PM
    const fourPmRule = [
      {
        id: 'daily-4pm',
        enabled: true,
        mode: 'days_before' as const,
        daysBefore: 1,
        cutoffWeekday: 5,
        cutoffTime: '16:00',
        pickupWeekdays: [],
      },
    ];
    const approvedDec3At1Pm = '2026-12-03T18:00:00.000Z';

    // At Sat Dec 5 2:00 PM EST (49h elapsed — past raw 48h, BEFORE 4:00 PM email deadline): NOT expired!
    const beforeAlignedDeadline = resolveOrderHoldStatus({
      status: 'pre_approved',
      preApprovedAt: approvedDec3At1Pm,
      defaultHoldHours: 48,
      timezone: 'America/New_York',
      pickupDate: '2026-12-10',
      cutoffRules: fourPmRule,
      now: new Date('2026-12-05T19:00:00.000Z'), // Sat Dec 5, 2:00 PM EST
    });
    expect(beforeAlignedDeadline.isExpired).toBe(false);
    expect(beforeAlignedDeadline.deadlineLabel).toBe('Sat, Dec 5 at 4:00 PM');
    expect(beforeAlignedDeadline.expiresAtIso).toBe('2026-12-05T21:00:00.000Z');
    expect(beforeAlignedDeadline.alignedToCutoffTime).toBe(true);
    expect(beforeAlignedDeadline.cappedByOrderCutoff).toBe(false);

    // At Sat Dec 5 4:00 PM EST: EXPIRED right at the email deadline!
    const atAlignedDeadline = resolveOrderHoldStatus({
      status: 'pre_approved',
      preApprovedAt: approvedDec3At1Pm,
      defaultHoldHours: 48,
      timezone: 'America/New_York',
      pickupDate: '2026-12-10',
      cutoffRules: fourPmRule,
      now: new Date('2026-12-05T21:00:00.000Z'), // Sat Dec 5, 4:00 PM EST
    });
    expect(atAlignedDeadline.isExpired).toBe(true);

    // When pickup is Sat Dec 5 (order cutoff Fri Dec 4 at 4:00 PM), alert fires at Fri Dec 4 4:00 PM (even though only 27h elapsed)
    const cappedByPickupCutoff = resolveOrderHoldStatus({
      status: 'pre_approved',
      preApprovedAt: approvedDec3At1Pm,
      defaultHoldHours: 48,
      timezone: 'America/New_York',
      pickupDate: '2026-12-05',
      cutoffRules: fourPmRule,
      now: new Date('2026-12-04T21:00:00.000Z'), // Fri Dec 4, 4:00 PM EST
    });
    expect(cappedByPickupCutoff.isExpired).toBe(true);
    expect(cappedByPickupCutoff.cappedByOrderCutoff).toBe(true);
    expect(cappedByPickupCutoff.deadlineSource).toBe('order_cutoff');
    expect(cappedByPickupCutoff.deadlineLabel).toBe('Fri, Dec 4 at 4:00 PM');

    // Explicit holdUntil extension overrides a passed pickup order cutoff so the alert clears
    const extendedPastPickupCutoff = resolveOrderHoldStatus({
      status: 'pre_approved',
      preApprovedAt: approvedDec3At1Pm,
      holdUntil: '2026-12-05T22:00:00.000Z', // Extended +24h to Sat Dec 5 5:00 PM EST
      defaultHoldHours: 48,
      timezone: 'America/New_York',
      pickupDate: '2026-12-05',
      cutoffRules: fourPmRule,
      now: new Date('2026-12-04T22:00:00.000Z'), // Fri Dec 4, 5:00 PM EST
    });
    expect(extendedPastPickupCutoff.isExpired).toBe(false);
    expect(extendedPastPickupCutoff.cappedByOrderCutoff).toBe(false);
    expect(extendedPastPickupCutoff.deadlineLabel).toBe('Sat, Dec 5 at 5:00 PM');
  });

  it('computes standing order occurrence dates across weekly, biweekly (preserving anchor parity), and monthly cadences', () => {
    expect(
      computeStandingOccurrenceDates(
        { cadence: 'weekly', weekday: 6, startDate: '2026-12-01' },
        '2026-12-05',
        '2026-12-26'
      )
    ).toEqual(['2026-12-05', '2026-12-12', '2026-12-19', '2026-12-26']);

    // Biweekly anchored on Nov 7 (Sat): Nov 7, Nov 21, Dec 5, Dec 19, Jan 2
    // Even when horizonStart starts on an off-week (Dec 10), parity stays anchored to Nov 7!
    expect(
      computeStandingOccurrenceDates(
        { cadence: 'biweekly', weekday: 6, startDate: '2026-11-07' },
        '2026-12-10',
        '2027-01-05'
      )
    ).toEqual(['2026-12-19', '2027-01-02']);

    // Monthly anchored on 1st Saturday of Nov 2026 (Nov 7) -> 1st Saturday of Dec (Dec 5) & Jan (Jan 2)
    expect(
      computeStandingOccurrenceDates(
        { cadence: 'monthly', weekday: 6, startDate: '2026-11-07' },
        '2026-12-01',
        '2027-01-31'
      )
    ).toEqual(['2026-12-05', '2027-01-02']);

    // Returns empty when startDate is beyond horizonEnd
    expect(
      computeStandingOccurrenceDates(
        { cadence: 'weekly', weekday: 5, startDate: '2027-02-01' },
        '2026-12-01',
        '2026-12-31'
      )
    ).toEqual([]);
  });
});

describe('Shared Customer Profiles & Reliability Summary Unit Tests', () => {
  it('normalizes names/emails and builds canonical customer keys by partner ID, email, then name', () => {
    expect(normalizeCustomerName('  Alice   VAN   Doren ')).toBe('alice van doren');
    expect(normalizeCustomerName(null)).toBe('');

    expect(normalizeCustomerEmail('  ALICE@Farm.com ')).toBe('alice@farm.com');
    expect(normalizeCustomerEmail('not-an-email')).toBeNull();
    expect(normalizeCustomerEmail('')).toBeNull();

    expect(
      buildCustomerKey({
        customerName: 'Alice Smith',
        customerEmail: 'alice@example.com',
        odooPartnerId: 42,
      })
    ).toBe('odoo:42');
    expect(
      buildCustomerKey({
        customerName: 'Alice Smith',
        customerEmail: 'ALICE@Example.com',
        odooPartnerId: null,
      })
    ).toBe('email:alice@example.com');
    expect(
      buildCustomerKey({
        customerName: '  Alice   Smith ',
        customerEmail: null,
        odooPartnerId: null,
      })
    ).toBe('name:alice smith');
  });

  it('matches customer identities and profiles across customerKey, Odoo partner ID, email, and name', () => {
    expect(
      isSameCustomerIdentity(
        { customerName: 'Alice S.', odooPartnerId: 88, customerEmail: null },
        { customerName: 'Alice Smith', odooPartnerId: 88, customerEmail: 'alice@example.com' }
      )
    ).toBe(true);
    expect(
      isSameCustomerIdentity(
        { customerName: 'Different Name', customerEmail: 'ALICE@example.com' },
        { customerName: 'Alice Smith', customerEmail: 'alice@example.com' }
      )
    ).toBe(true);
    expect(
      isSameCustomerIdentity(
        { customerName: '  Alice   Smith ', customerEmail: null },
        { customerName: 'alice smith', customerEmail: null }
      )
    ).toBe(true);
    expect(
      isSameCustomerIdentity(
        { customerName: 'Alice Smith', customerEmail: 'alice@example.com' },
        { customerName: 'Bob Jones', customerEmail: 'bob@example.com' }
      )
    ).toBe(false);

    const profiles = [
      {
        customerKey: 'odoo:88',
        displayName: 'Alice Smith',
        normalizedName: 'alice smith',
        normalizedEmail: 'alice@example.com',
        odooPartnerId: 88,
        isFlagged: true,
        flagReason: 'No-show twice',
        notes: 'Missed Friday pickup without notice.',
        createdAt: '2026-12-01T10:00:00.000Z',
        updatedAt: '2026-12-01T10:00:00.000Z',
      },
      {
        customerKey: 'name:bob jones',
        displayName: 'Bob Jones',
        normalizedName: 'bob jones',
        normalizedEmail: null,
        odooPartnerId: null,
        isFlagged: false,
        flagReason: null,
        notes: 'Prefers afternoon pickup.',
        createdAt: '2026-12-01T10:00:00.000Z',
        updatedAt: '2026-12-01T10:00:00.000Z',
      },
    ];

    expect(findMatchingCustomerProfile({ customerName: 'Anyone', customerKey: 'odoo:88' }, profiles)?.customerKey).toBe('odoo:88');
    expect(findMatchingCustomerProfile({ customerName: 'A. Smith', odooPartnerId: 88 }, profiles)?.customerKey).toBe('odoo:88');
    expect(findMatchingCustomerProfile({ customerName: 'A. S.', customerEmail: 'ALICE@example.com' }, profiles)?.customerKey).toBe('odoo:88');
    expect(findMatchingCustomerProfile({ customerName: '  bob   jones ' }, profiles)?.customerKey).toBe('name:bob jones');
    expect(findMatchingCustomerProfile({ customerName: 'Unknown Person' }, profiles)).toBeNull();
    expect(findMatchingCustomerProfile({ customerName: 'Alice Smith' }, [])).toBeNull();
  });

  it('sorts customer order history newest-first and computes waitlist completion summary accurately', () => {
    const orders: OrderRecord[] = [
      makeOrder({
        id: 1,
        customerName: 'Alice Smith',
        customerEmail: 'alice@example.com',
        odooPartnerId: 88,
        status: 'confirmed',
        slottedDate: '2026-11-10',
      }),
      makeOrder({
        id: 2,
        customerName: 'Alice Smith',
        customerEmail: 'alice@example.com',
        odooPartnerId: 88,
        status: 'ignored',
        slottedDate: null,
        createdAt: '2026-11-15T12:00:00.000Z',
      }),
      makeOrder({
        id: 3,
        customerName: 'Alice Smith',
        customerEmail: null,
        odooPartnerId: null,
        status: 'pre_approved',
        slottedDate: '2026-11-20', // past today (2026-12-06) -> not completed
      }),
      makeOrder({
        id: 4,
        customerName: 'Alice Smith',
        customerEmail: 'alice@example.com',
        odooPartnerId: 88,
        status: 'waitlist',
        slottedDate: null,
        requestedDate: '2026-12-10',
      }),
      makeOrder({
        id: 7,
        customerName: 'Alice Smith',
        customerEmail: 'alice@example.com',
        odooPartnerId: 88,
        status: 'cancelled',
        slottedDate: null,
        createdAt: '2026-11-18T12:00:00.000Z',
        cancelledAt: '2026-11-22T15:00:00.000Z',
        cancelReason: 'Missed deadline',
      }),
      // Standing recurring occurrence should NOT inflate waitlist counts
      makeOrder({
        id: 5,
        source: 'standing',
        standingOrderId: 9,
        standingOccurrenceDate: '2026-12-12',
        customerName: 'Alice Smith',
        status: 'slotted',
        slottedDate: '2026-12-12',
      }),
      // Unrelated customer
      makeOrder({
        id: 6,
        customerName: 'Other Buyer',
        status: 'confirmed',
        slottedDate: '2026-12-01',
      }),
    ];

    const standingOrders = [
      {
        id: 9,
        customerName: 'Alice Smith',
        customerContact: 'alice@example.com',
        pickupChannelId: 1,
        cadence: 'weekly' as const,
        weekday: 6,
        startDate: '2026-11-01',
        isActive: true,
        notes: null,
        items: [{ trackedItemId: 1, quantity: 2 }],
        createdAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-11-01T00:00:00.000Z',
      },
    ];

    const history = getCustomerOrders(
      { customerName: 'Alice Smith', customerEmail: 'alice@example.com', odooPartnerId: 88 },
      orders
    );
    expect(history.map((o) => o.id)).toEqual([5, 4, 3, 7, 2, 1]);

    const summary = computeCustomerSummary(
      { customerName: 'Alice Smith', customerEmail: 'alice@example.com', odooPartnerId: 88 },
      orders,
      standingOrders,
      '2026-12-06'
    );
    expect(summary).toEqual({
      waitlistCount: 5,
      completedCount: 1,
      inProgressCount: 1,
      notCompletedCount: 3,
      cancelledCount: 1,
      standingOrderCount: 1,
      completionRate: 20,
    });

    const emptySummary = computeCustomerSummary(
      { customerName: 'Brand New Customer' },
      orders,
      standingOrders,
      '2026-12-06'
    );
    expect(emptySummary).toEqual({
      waitlistCount: 0,
      completedCount: 0,
      inProgressCount: 0,
      notCompletedCount: 0,
      cancelledCount: 0,
      standingOrderCount: 0,
      completionRate: null,
    });
  });

  it('excludes cancelled holds from supply projections, move previews, candidate slotting, and duplicate matching', () => {
    const cancelledOrder = makeOrder({
      id: 91,
      customerName: 'Cancelled Carla',
      customerEmail: 'carla@example.com',
      odooPartnerId: 501,
      status: 'cancelled',
      slottedDate: '2026-11-24',
      cancelledAt: '2026-11-23T18:00:00.000Z',
      cancelReason: 'Changed mind',
      items: [{ trackedItemId: 1, quantity: 8 }],
    });
    const activeOrder = makeOrder({
      id: 92,
      customerName: 'Cancelled Carla',
      customerEmail: 'carla@example.com',
      odooPartnerId: 501,
      status: 'waitlist',
      slottedDate: null,
      items: [{ trackedItemId: 1, quantity: 2 }],
    });

    const daysWithCancelled = projectDailySupply({
      items: [eggsItem],
      entries: [],
      orders: [cancelledOrder],
      startDate: '2026-11-23',
      endDate: '2026-11-25',
      today: '2026-11-23',
    });
    const daysWithout = projectDailySupply({
      items: [eggsItem],
      entries: [],
      orders: [],
      startDate: '2026-11-23',
      endDate: '2026-11-25',
      today: '2026-11-23',
    });
    expect(daysWithCancelled[1].byItem[1].slottedQty).toBe(0);
    expect(daysWithCancelled[1].byItem[1].sellableOpen).toBe(daysWithout[1].byItem[1].sellableOpen);

    // Move preview and candidate slot evaluation also ignore cancelled orders
    const previewDays = previewOrderMoveProjections(
      daysWithCancelled,
      [eggsItem],
      activeOrder,
      '2026-11-24'
    );
    expect(previewDays[1].byItem[1].slottedQty).toBe(2);

    const candidates = evaluateCandidateSlotDates({
      days: daysWithCancelled,
      items: [eggsItem],
      channels: [],
      order: activeOrder,
      draftItems: activeOrder.items,
      draftPickupChannelId: null,
      today: '2026-11-23',
    });
    expect(candidates.find((c) => c.date === '2026-11-24')?.items[0]?.currentOpen).toBe(
      daysWithout[1].byItem[1].sellableOpen
    );

    // Duplicate & replacement scoring ignores cancelled holds
    expect(scoreDuplicateOrder(activeOrder, cancelledOrder)).toBe(0);
    expect(scoreDuplicateOrder(cancelledOrder, activeOrder)).toBe(0);
    expect(findReplacementCandidates(activeOrder, [cancelledOrder])).toHaveLength(0);
  });
});


