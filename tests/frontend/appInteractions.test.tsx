// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../../src/App';
import { computeDragAutoScrollStep } from '../../src/components/CalendarWorkspace';
import { resetCustomerAutocompleteSessionCache } from '../../src/components/CustomerAutocompleteInput';
import { copyRichMessageToClipboard } from '../../src/lib/api';
import type { OrderRecord, PublicAvailabilityResult, WorkspacePayload } from '../../src/shared/types';

function makeBaseWorkspace(overrides?: Partial<WorkspacePayload>): WorkspacePayload {
  return {
    today: '2026-11-23',
    startDate: '2026-11-23',
    endDate: '2027-01-03',
    weeks: 6,
    settings: {
      timezone: 'America/New_York',
      odooSyncInterval: 'manual',
      odooSyncCutoffDate: '2026-11-01',
      odooIgnoredDateRanges: [],
      preApprovalTemplate:
        "Hey {{name}}, you're pre-approved for {{items_summary}} on {{date}} ({{channel}}).",
      holdThresholdHours: 48,
      backupScheduleEnabled: true,
      backupRetentionDays: 14,
      publicSnippetWeeks: 3,
    },
    odooStatus: {
      configured: true,
      source: 'env',
      urlHost: 'farm.odoo.com',
      database: 'farm_db',
    },
    lastSync: null,
    items: [
      {
        id: 1,
        name: 'Standard Eggs',
        unitLabel: 'dozens',
        isActive: true,
        supplyMode: 'continuous',
        defaultDailyProduction: 15,
        globalSafetyBuffer: 4,
        includeInPublicSnippet: true,
        keywordRules: ['standard'],
        sortOrder: 0,
        createdAt: '2026-11-23T00:00:00Z',
        updatedAt: '2026-11-23T00:00:00Z',
      },
      {
        id: 2,
        name: 'Pullet Eggs',
        unitLabel: 'dozens',
        isActive: true,
        supplyMode: 'continuous',
        defaultDailyProduction: 8,
        globalSafetyBuffer: 2,
        includeInPublicSnippet: true,
        keywordRules: ['pullet'],
        sortOrder: 1,
        createdAt: '2026-11-23T00:00:00Z',
        updatedAt: '2026-11-23T00:00:00Z',
      },
    ],
    channels: [
      {
        id: 1,
        name: 'Farm Store',
        allowedWeekdays: [1, 2, 3, 4, 5, 6, 7],
        colorToken: 'sky',
        isActive: true,
        sortOrder: 0,
      },
    ],
    days: [
      {
        date: '2026-11-23',
        isoWeekday: 1,
        isToday: true,
        isPast: false,
        byItem: {
          1: {
            trackedItemId: 1,
            date: '2026-11-23',
            startingBalance: 15,
            estProduced: 15,
            actualOnHand: 15,
            slottedQty: 2,
            endingBalance: 13,
            nextDayStarting: 28,
            effectiveBuffer: 4,
            extraBuffer: 0,
            hasBufferOverride: false,
            isCascadeAnchor: false,
            isManualProducedOverride: false,
            rawSellableOpen: 9,
            sellableOpen: 9,
            availablePhysical: 13,
            reservedForFuture: 0,
            constrainedByDate: null,
            tier: 'green',
            notes: null,
          },
          2: {
            trackedItemId: 2,
            date: '2026-11-23',
            startingBalance: 8,
            estProduced: 8,
            actualOnHand: 8,
            slottedQty: 0,
            endingBalance: 8,
            nextDayStarting: 16,
            effectiveBuffer: 2,
            extraBuffer: 0,
            hasBufferOverride: false,
            isCascadeAnchor: false,
            isManualProducedOverride: false,
            rawSellableOpen: 6,
            sellableOpen: 6,
            availablePhysical: 8,
            reservedForFuture: 0,
            constrainedByDate: null,
            tier: 'green',
            notes: null,
          },
        },
      },
      {
        date: '2026-11-24',
        isoWeekday: 2,
        isToday: false,
        isPast: false,
        byItem: {
          1: {
            trackedItemId: 1,
            date: '2026-11-24',
            startingBalance: 28,
            estProduced: 15,
            actualOnHand: null,
            slottedQty: 0,
            endingBalance: 28,
            nextDayStarting: 43,
            effectiveBuffer: 4,
            extraBuffer: 0,
            hasBufferOverride: false,
            isCascadeAnchor: false,
            isManualProducedOverride: false,
            rawSellableOpen: 24,
            sellableOpen: 24,
            availablePhysical: 28,
            reservedForFuture: 0,
            constrainedByDate: null,
            tier: 'green',
            notes: null,
          },
          2: {
            trackedItemId: 2,
            date: '2026-11-24',
            startingBalance: 16,
            estProduced: 8,
            actualOnHand: null,
            slottedQty: 0,
            endingBalance: 16,
            nextDayStarting: 24,
            effectiveBuffer: 2,
            extraBuffer: 0,
            hasBufferOverride: false,
            isCascadeAnchor: false,
            isManualProducedOverride: false,
            rawSellableOpen: 14,
            sellableOpen: 14,
            availablePhysical: 16,
            reservedForFuture: 0,
            constrainedByDate: null,
            tier: 'green',
            notes: null,
          },
        },
      },
    ],
    orders: [
      {
        id: 10,
        source: 'odoo',
        status: 'slotted',
        timingType: 'specific_date',
        requestedDate: '2026-11-23',
        slottedDate: '2026-11-23',
        isLocked: false,
        customerName: 'Clara Farmer',
        customerNameOverridden: false,
        customerEmail: 'clara@example.com',
        customerPhone: '555-0199',
        pickupChannelId: 1,
        freeTextPickup: null,
        notes: 'Please pack fresh',
        preApprovedAt: null,
        standingOrderId: null,
        standingOccurrenceDate: null,
        odooQuotationId: 500,
        odooQuotationName: 'S00500',
        odooPartnerId: 42,
        odooCreatedAtLocal: '2026-11-22 18:10:00',
        odooRawNotes: '2 dzn Standard Eggs',
        odooRawLines: ['2 × Standard Eggs'],
        odooUpdatedAfterSlot: false,
        odooMissingFlagged: false,
        odooSuggestedConfirmed: null,
        items: [{ trackedItemId: 1, quantity: 2 }],
        chatter: [
          {
            id: 1,
            orderId: 10,
            odooMessageId: 901,
            authorName: 'Clara Farmer',
            messageType: 'email',
            subtypeName: 'Discussions',
            bodyText: 'Can I grab these Monday afternoon?',
            createdAtUtc: '2026-11-22 23:10:00',
            createdAtLocal: '2026-11-22 18:10:00',
          },
        ],
        createdAt: '2026-11-22T23:10:00Z',
        updatedAt: '2026-11-22T23:10:00Z',
      },
      {
        id: 11,
        source: 'manual',
        status: 'waitlist',
        timingType: 'asap',
        requestedDate: null,
        slottedDate: null,
        isLocked: false,
        customerName: 'Waitlist Walt',
        customerNameOverridden: false,
        customerEmail: null,
        customerPhone: '555-0200',
        pickupChannelId: 1,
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
        items: [{ trackedItemId: 1, quantity: 3 }],
        chatter: [],
        createdAt: '2026-11-23T12:00:00Z',
        updatedAt: '2026-11-23T12:00:00Z',
      },
    ],
    overdueOrders: [],
    reconciliationOrders: [],
    ignoredOrders: [],
    standingOrders: [],
    checkpoints: [
      { id: 1, label: 'Slot Clara Farmer -> 2026-11-23', isManual: false, createdAt: '2026-11-23T12:00:00Z' },
    ],
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Farm Waitlist Frontend DOM & Interaction Tests', () => {
  it('shows blank-slate onboarding when 0 Tracked Items exist and navigates to Settings on click', async () => {
    const emptyWs = makeBaseWorkspace({ items: [], channels: [], orders: [] });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(emptyWs), { status: 200 });
        }
        return new Response(JSON.stringify([]), { status: 200 });
      })
    );

    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByTestId('blank-slate-onboarding')).toBeInTheDocument();
    await user.click(screen.getByTestId('blank-slate-open-settings-btn'));
    expect(await screen.findByTestId('settings-view')).toBeInTheDocument();
  });

  it('supports focused item vs All Items toggle, Day Drawer cascade forward, Order Drawer chatter + Pre-Approval copy, Drag-and-Drop slotting, and Undo', async () => {
    const ws = makeBaseWorkspace();
    const fetchCalls: Array<{ url: string; method: string; body?: string }> = [];

    const snippetPayload: PublicAvailabilityResult = {
      generatedAtDisplay: 'Nov 23, 2026, 10:00 AM EST',
      timezone: 'America/New_York',
      weeks: 3,
      days: [
        {
          date: '2026-11-23',
          displayDate: 'Nov 23',
          weekdayLabel: 'Mon',
          channelNames: ['Farm Store'],
          items: [
            {
              trackedItemId: 1,
              itemName: 'Standard Eggs',
              unitLabel: 'dozens',
              status: 'Available',
              approxAvailable: 9,
              approxLabel: 'Available (~9 dozens)',
            },
          ],
        },
      ],
      calendarDays: [
        {
          date: '2026-11-23',
          displayDate: 'Nov 23',
          weekdayLabel: 'Mon',
          isoWeekday: 1,
          isPast: false,
          isToday: true,
          channelNames: ['Farm Store'],
          items: [
            {
              trackedItemId: 1,
              itemName: 'Standard Eggs',
              unitLabel: 'dozens',
              status: 'Available',
              approxAvailable: 9,
              approxLabel: 'Available (~9 dozens)',
            },
          ],
        },
      ],
      html: '<section>Upcoming Pickup Availability</section>',
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        fetchCalls.push({ url: input, method, body: typeof init?.body === 'string' ? init.body : undefined });

        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input.startsWith('./api/supply/')) {
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        if (input === './api/orders/10/pre-approve') {
          return new Response(
            JSON.stringify({
              order: { ...ws.orders[0], status: 'pre_approved' },
              message: "Hey Clara Farmer, you're pre-approved for 2 dozens Standard Eggs on Mon, Nov 23, 2026 (Farm Store).",
            }),
            { status: 200 }
          );
        }
        if (input === './api/orders/11/slot') {
          return new Response(
            JSON.stringify({ ...ws.orders[1], status: 'slotted', slottedDate: '2026-11-24' }),
            { status: 200 }
          );
        }
        if (input === './api/checkpoints/undo') {
          return new Response(JSON.stringify({ restoredLabel: 'Slot Clara Farmer -> 2026-11-23' }), {
            status: 200,
          });
        }
        if (input.startsWith('./api/snippet')) {
          return new Response(JSON.stringify(snippetPayload), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    render(<App />);

    // 1. Default Focused Item mode shows single-item breakdown on calendar cell
    expect(await screen.findByTestId('day-metrics-2026-11-23')).toBeInTheDocument();

    // Switch to All Items overview mode
    await user.click(screen.getByTestId('focus-item-all'));
    expect(screen.getByTestId('day-all-metrics-2026-11-23')).toBeInTheDocument();

    // Switch back to Standard Eggs
    await user.click(screen.getByTestId('focus-item-1'));
    expect(screen.getByTestId('day-metrics-2026-11-23')).toBeInTheDocument();

    // 2. Open Day Detail Drawer and Cascade Forward
    await user.click(screen.getByTestId('day-header-2026-11-23'));
    expect(await screen.findByTestId('day-detail-drawer')).toBeInTheDocument();
    const prodInput = screen.getByTestId('day-est-produced-input');
    await user.clear(prodInput);
    await user.type(prodInput, '18');
    await user.click(screen.getByTestId('day-cascade-forward-btn'));

    await waitFor(() => {
      const call = fetchCalls.find((c) => c.url === './api/supply/1/2026-11-23' && c.method === 'PUT');
      expect(call).toBeDefined();
      expect(JSON.parse(call!.body!)).toMatchObject({ estProduced: 18, cascadeForward: true });
    });

    // 3. Click Order Chip -> Inspect Odoo Chatter -> Click Pre-Approve -> Copy Message
    await user.click(screen.getByTestId('order-chip-10'));
    expect(await screen.findByTestId('order-detail-drawer')).toBeInTheDocument();
    expect(screen.getByTestId('chatter-msg-901')).toHaveTextContent(
      'Can I grab these Monday afternoon?'
    );

    await user.click(screen.getByTestId('order-pre-approve-btn'));
    expect(await screen.findByTestId('pre-approval-modal')).toBeInTheDocument();
    await user.click(screen.getByTestId('copy-pre-approval-btn'));
    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining("Hey Clara Farmer, you're pre-approved")
    );
    await user.click(screen.getByTestId('close-pre-approval-modal-btn'));
    await user.click(screen.getByTestId('close-order-drawer-btn'));

    // 4. Drag and Drop Waitlist Order 11 onto 2026-11-24
    const queueCard = screen.getByTestId('queue-order-11');
    const targetDay = screen.getByTestId('calendar-day-2026-11-24');
    const dataTransfer = {
      data: {} as Record<string, string>,
      setData(type: string, val: string) {
        this.data[type] = val;
      },
      getData(type: string) {
        return this.data[type] ?? '';
      },
      effectAllowed: 'move',
      dropEffect: 'move',
    };
    fireEvent.dragStart(queueCard, { dataTransfer });
    fireEvent.dragOver(targetDay, { dataTransfer });
    fireEvent.drop(targetDay, { dataTransfer });

    await waitFor(() => {
      const slotCall = fetchCalls.find((c) => c.url === './api/orders/11/slot');
      expect(slotCall).toBeDefined();
      expect(JSON.parse(slotCall!.body!)).toMatchObject({ date: '2026-11-24' });
    });

    // 5. Undo Last Action
    await user.click(screen.getByTestId('undo-action-btn'));
    await waitFor(() => {
      expect(fetchCalls.some((c) => c.url === './api/checkpoints/undo')).toBe(true);
    });

    // 6. Public Availability Snippet View + Copy HTML
    await user.click(screen.getByTestId('nav-snippet'));
    const preview = await screen.findByTestId('snippet-live-preview');
    expect(preview).toBeInTheDocument();
    expect(screen.getByTestId('snippet-calendar-grid')).toBeInTheDocument();
    expect(preview).toHaveTextContent('~9 dozens');
    await user.click(screen.getByTestId('copy-html-snippet-btn'));
    expect(writeText).toHaveBeenCalledWith('<section>Upcoming Pickup Availability</section>');
  });

  it('opens and closes the mobile navigation drawer and switches views cleanly', async () => {
    const ws = makeBaseWorkspace();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        return new Response(JSON.stringify([]), { status: 200 });
      })
    );

    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByTestId('calendar-grid')).toBeInTheDocument();
    await user.click(screen.getByTestId('mobile-nav-toggle'));
    expect(screen.getByTestId('mobile-nav-drawer')).toBeInTheDocument();

    await user.click(screen.getByTestId('mobile-nav-settings'));
    expect(await screen.findByTestId('settings-view')).toBeInTheDocument();
    expect(screen.queryByTestId('mobile-nav-drawer')).not.toBeInTheDocument();
  });

  it('shows earliest-open hint on waitlist cards and schedules via 1-tap Schedule First Available inside OrderDetailDrawer', async () => {
    const ws = makeBaseWorkspace();
    // Make Day 1 have low open stock (1 open) so Waitlist Walt (3 dozens) fits first on Day 2 (24 open -> 21 left)
    ws.days[0].byItem[1].startingBalance = 7;
    ws.days[0].byItem[1].endingBalance = 5;
    ws.days[0].byItem[1].rawSellableOpen = 1;
    ws.days[0].byItem[1].sellableOpen = 1;
    ws.days[0].byItem[1].availablePhysical = 5;

    const slotCalls: Array<{ url: string; body: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input === './api/orders/11/slot') {
          slotCalls.push({ url: input, body: String(init?.body ?? '') });
          return new Response(
            JSON.stringify({ ...ws.orders[1], status: 'slotted', slottedDate: '2026-11-24' }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    const user = userEvent.setup();
    render(<App />);

    // Waitlist card displays earliest open date hint (Tue, Nov 24)
    const earliestHint = await screen.findByTestId('queue-earliest-11');
    expect(earliestHint).toHaveTextContent('Nov 24');

    // Tap waitlist card -> OrderDetailDrawer opens with Pickup & Schedule panel
    await user.click(screen.getByTestId('queue-order-11'));
    expect(await screen.findByTestId('order-scheduler-panel')).toBeInTheDocument();

    // Availability date list starts condensed (no nested scroll box); clicking expands it inline
    expect(screen.queryByTestId('slot-availability-list')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('toggle-availability-picker-btn'));
    const availabilityList = screen.getByTestId('slot-availability-list');
    expect(availabilityList).not.toHaveClass('overflow-y-auto');

    // Day 1 shows Buffer (1 open -> -2 buffer), Day 2 shows Fits (24 open -> 21 left)
    expect(screen.getByTestId('slot-candidate-2026-11-23')).toHaveTextContent('Buffer');
    expect(screen.getByTestId('slot-candidate-2026-11-24')).toHaveTextContent('Fits');
    expect(screen.getByTestId('slot-candidate-2026-11-24')).toHaveTextContent('24 open → 21 left');

    // 1-tap Schedule First Available slots immediately onto 2026-11-24
    const firstBtn = screen.getByTestId('schedule-first-available-btn');
    expect(firstBtn).toHaveTextContent('Nov 24');
    await user.click(firstBtn);

    await waitFor(() => {
      expect(slotCalls).toHaveLength(1);
      expect(JSON.parse(slotCalls[0].body)).toMatchObject({ date: '2026-11-24', forceWeekday: false });
    });
  });

  it('ranks exact duplicate ahead of same-first-name customer and lets user pick a single date when merging orders on different dates', async () => {
    const ws = makeBaseWorkspace();
    ws.orders = [
      {
        ...ws.orders[0],
        id: 17,
        status: 'confirmed',
        slottedDate: '2026-11-23',
        customerName: 'Alex Kreopolides',
        customerEmail: 'other@example.com',
        odooQuotationId: 1700,
        odooQuotationName: 'S00700',
        odooPartnerId: 700,
      },
      {
        ...ws.orders[0],
        id: 9,
        status: 'confirmed',
        slottedDate: '2026-11-24',
        customerName: 'Alex Carpenter',
        customerEmail: 'alex.c@example.com',
        odooQuotationId: 1744,
        odooQuotationName: 'S00767',
        odooPartnerId: 910,
      },
      {
        ...ws.orders[0],
        id: 41,
        status: 'confirmed',
        slottedDate: '2026-11-23',
        customerName: 'Alex Carpenter',
        customerEmail: 'alex.c@example.com',
        odooQuotationId: 1745,
        odooQuotationName: 'S00768',
        odooPartnerId: 910,
      },
    ];

    const mergeCalls: Array<{ url: string; body: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input === './api/orders/9/merge') {
          mergeCalls.push({ url: input, body: String(init?.body ?? '') });
          return new Response(
            JSON.stringify({
              order: { ...ws.orders[1], slottedDate: '2026-11-23', mergedOdooNames: ['S00768'] },
              mergedOrderId: 41,
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    const user = userEvent.setup();
    render(<App />);

    // Click Alex Carpenter's Nov 24 chip (id: 9)
    await user.click(await screen.findByTestId('order-chip-9'));
    const dupBanner = await screen.findByTestId('possible-duplicate-banner');
    // Must suggest Alex Carpenter (S00768), NOT Alex Kreopolides (S00700)!
    expect(dupBanner).toHaveTextContent('Alex Carpenter · S00768');
    expect(dupBanner).not.toHaveTextContent('Alex Kreopolides');

    // Open merge panel -> should display both date buttons for Nov 24 vs Nov 23
    await user.click(screen.getByTestId('open-merge-duplicate-btn'));
    expect(screen.getByTestId('merge-date-target')).toHaveTextContent('Keep Nov 24');
    expect(screen.getByTestId('merge-date-source')).toHaveTextContent('Move to Nov 23');

    // Pick Nov 23 as the single kept date and verify summary updates
    await user.click(screen.getByTestId('merge-date-source'));
    expect(screen.getByTestId('merge-result-summary')).toHaveTextContent('1 order on Nov 23');
    expect(screen.getByTestId('merge-result-summary')).toHaveTextContent('duplicate on Nov 24 will be removed');

    // Confirm merge -> sends keepDate: '2026-11-23' and closes drawer
    await user.click(screen.getByTestId('confirm-merge-orders-btn'));

    await waitFor(() => {
      expect(mergeCalls).toHaveLength(1);
      expect(JSON.parse(mergeCalls[0].body)).toEqual({
        sourceOrderId: 41,
        itemStrategy: 'keep_target',
        keepDate: '2026-11-23',
      });
    });

    await waitFor(() => {
      expect(screen.queryByTestId('order-detail-drawer')).not.toBeInTheDocument();
    });
  });

  it('flags future manual On-Hand overrides on the calendar and offers a 1-click reconnect button inside Today DayDetailDrawer', async () => {
    const ws = makeBaseWorkspace();
    // Simulate Tomorrow (2026-11-24) having a manual actualOnHand override of 11 that disconnects Today (2026-11-23)
    ws.days[1].byItem[1].actualOnHand = 11;
    ws.days[1].byItem[1].startingBalance = 11;

    const supplyCalls: Array<{ url: string; body: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input === './api/supply/1/2026-11-24') {
          supplyCalls.push({ url: input, body: String(init?.body ?? '') });
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    const user = userEvent.setup();
    render(<App />);

    // Calendar cell for Tomorrow (2026-11-24) visibly flags the future Override badge
    expect(await screen.findByTestId('day-future-override-2026-11-24')).toHaveTextContent('Override');

    // Clicking Today (2026-11-23) warns that Tomorrow has a manual override disconnecting Today
    await user.click(screen.getByTestId('day-header-2026-11-23'));
    const warning = await screen.findByTestId('day-next-override-warning');
    expect(warning).toHaveTextContent('Nov 24');
    expect(warning).toHaveTextContent('11 dozens');

    // 1-click reconnect clears actualOnHand on 2026-11-24
    await user.click(screen.getByTestId('clear-next-day-override-btn'));
    await waitFor(() => {
      expect(supplyCalls).toHaveLength(1);
      expect(JSON.parse(supplyCalls[0].body)).toMatchObject({ actualOnHand: null });
    });
  });

  it('allows backspacing egg quantities to empty and typing a new number without leaving a leading 0', async () => {
    const ws = makeBaseWorkspace();
    const updateCalls: Array<{ url: string; method: string; body: string }> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input === './api/orders' && method === 'POST') {
          updateCalls.push({ url: input, method, body: String(init?.body ?? '') });
          return new Response(JSON.stringify({ ...ws.orders[0], id: 99 }), { status: 201 });
        }
        if (input === './api/orders/10' && method === 'PUT') {
          updateCalls.push({ url: input, method, body: String(init?.body ?? '') });
          return new Response(JSON.stringify(ws.orders[0]), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    const user = userEvent.setup();
    render(<App />);

    // 1. Test Quick Add Order modal quantity input
    await user.click(await screen.findByTestId('quick-add-order-btn'));
    const qaQty = await screen.findByTestId('quick-add-item-qty-0');
    expect(qaQty).toHaveValue('1');

    await user.click(qaQty);
    await user.keyboard('{Backspace}');
    expect(qaQty).toHaveValue('');

    await user.type(qaQty, '6');
    expect(qaQty).toHaveValue('6');

    await user.type(screen.getByTestId('quick-add-customer-input'), 'Hannah Eggbuyer');
    await user.click(screen.getByTestId('quick-add-submit-btn'));

    await waitFor(() => {
      const postCall = updateCalls.find((c) => c.url === './api/orders' && c.method === 'POST');
      expect(postCall).toBeDefined();
      expect(JSON.parse(postCall!.body).items).toEqual([{ trackedItemId: 1, quantity: 6 }]);
    });

    // 2. Test OrderDetailDrawer quantity input
    await user.click(screen.getByTestId('order-chip-10'));
    const drawerQty = await screen.findByTestId('order-item-qty-0');
    expect(drawerQty).toHaveValue('2');

    await user.click(drawerQty);
    await user.keyboard('{Backspace}');
    expect(drawerQty).toHaveValue('');

    await user.type(drawerQty, '4.5');
    expect(drawerQty).toHaveValue('4.5');

    await user.click(screen.getByTestId('order-save-btn'));
    await waitFor(() => {
      const putCall = updateCalls.find((c) => c.url === './api/orders/10' && c.method === 'PUT');
      expect(putCall).toBeDefined();
      expect(JSON.parse(putCall!.body).items).toEqual([{ trackedItemId: 1, quantity: 4.5 }]);
    });
  });

  it('supports switching between multiple pre-approval templates with clickable HTML link preview', async () => {
    const ws = makeBaseWorkspace();
    ws.settings.preApprovalTemplates = [
      {
        id: 'default-email',
        name: 'Default Email',
        format: 'html',
        body: 'Hi {{name}}, place your order for {{items_summary}} at <a href="https://botlfarm.com/shop">BOTL Farm Store</a> for {{date}}.',
        isDefault: true,
        channelIds: [],
        itemIds: [],
      },
      {
        id: 'text-sms',
        name: 'Text / SMS',
        format: 'plain',
        body: 'Hi {{name}}! Ready for {{date}} ({{channel}}): https://botlfarm.com/shop',
        isDefault: false,
        channelIds: [],
        itemIds: [],
      },
    ];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input === './api/orders/10/pre-approve') {
          return new Response(
            JSON.stringify({
              order: { ...ws.orders[0], status: 'pre_approved' },
              message:
                'Hi Clara Farmer, place your order for 2 dozens Standard Eggs at <a href="https://botlfarm.com/shop">BOTL Farm Store</a> for Mon, Nov 23, 2026.',
              selectedTemplateId: 'default-email',
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByTestId('order-chip-10'));
    await user.click(await screen.findByTestId('order-pre-approve-btn'));
    expect(await screen.findByTestId('pre-approval-modal')).toBeInTheDocument();

    // Live HTML link preview renders clickable <a> tag safely
    const preview = screen.getByTestId('pre-approval-preview');
    const link = preview.querySelector('a');
    expect(link).not.toBeNull();
    expect(link).toHaveAttribute('href', 'https://botlfarm.com/shop');
    expect(link).toHaveTextContent('BOTL Farm Store');
    expect(screen.getByTestId('copy-pre-approval-btn')).toHaveTextContent('Copy Email (with Links)');
    expect(screen.getByTestId('copy-pre-approval-plain-btn')).toBeInTheDocument();

    // Switch to Text / SMS template -> updates message for this order
    await user.click(screen.getByTestId('pre-approval-template-btn-text-sms'));
    expect(screen.getByTestId('pre-approval-message-textarea')).toHaveValue(
      'Hi Clara Farmer! Ready for Mon, Nov 23, 2026 (Farm Store): https://botlfarm.com/shop'
    );
    expect(screen.getByTestId('copy-pre-approval-btn')).toHaveTextContent('Copy Message');
  });

  it('displays the simple Order List view with dates, per-item quantities, totals, multi-select status and channel filters, and opens OrderDetailDrawer on row click', async () => {
    const ws = makeBaseWorkspace();
    ws.channels.push({
      id: 2,
      name: 'Saturday Market',
      allowedWeekdays: [6],
      specificDates: [],
      colorToken: 'amber',
      isActive: true,
      sortOrder: 1,
    });
    ws.orders.push(
      {
        ...ws.orders[0],
        id: 12,
        status: 'confirmed',
        slottedDate: '2026-11-24',
        pickupChannelId: 2,
        customerName: 'Sam Pullet',
        odooQuotationId: null,
        odooQuotationName: null,
        items: [
          { trackedItemId: 1, quantity: 4 },
          { trackedItemId: 2, quantity: 3 },
        ],
      },
      {
        ...ws.orders[0],
        id: 13,
        status: 'pre_approved',
        slottedDate: '2026-11-24',
        pickupChannelId: null,
        customerName: 'Una Unassigned',
        odooQuotationId: null,
        odooQuotationName: null,
        items: [{ trackedItemId: 1, quantity: 1 }],
      }
    );

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByTestId('nav-orders'));
    expect(await screen.findByTestId('order-list-view')).toBeInTheDocument();

    // Summary totals across all 4 orders: Standard Eggs = 2 + 3 + 4 + 1 = 10 dozens, Pullet Eggs = 3 dozens
    expect(screen.getByTestId('order-list-total-item-1')).toHaveTextContent('10 dozens');
    expect(screen.getByTestId('order-list-total-item-2')).toHaveTextContent('3 dozens');

    // Table rows exist for all 4 orders
    expect(screen.getByTestId('order-list-row-10')).toHaveTextContent('Clara Farmer');
    expect(screen.getByTestId('order-list-row-11')).toHaveTextContent('Waitlist Walt');
    expect(screen.getByTestId('order-list-row-12')).toHaveTextContent('Sam Pullet');
    expect(screen.getByTestId('order-list-row-13')).toHaveTextContent('Una Unassigned');

    // Multi-select Status filter: select Confirmed, then also select Pre-Approved
    await user.click(screen.getByTestId('order-list-status-filter'));
    await user.click(screen.getByTestId('order-list-status-option-confirmed'));
    expect(screen.getByTestId('order-list-status-filter')).toHaveTextContent('Confirmed');
    expect(screen.queryByTestId('order-list-row-10')).not.toBeInTheDocument();
    expect(screen.getByTestId('order-list-row-12')).toHaveTextContent('Sam Pullet');
    expect(screen.getByTestId('order-list-total-item-1')).toHaveTextContent('4 dozens');
    expect(screen.getByTestId('order-list-total-item-2')).toHaveTextContent('3 dozens');

    await user.click(screen.getByTestId('order-list-status-option-pre_approved'));
    expect(screen.getByTestId('order-list-status-filter')).toHaveTextContent('2 Statuses');
    expect(screen.getByTestId('order-list-row-12')).toBeInTheDocument();
    expect(screen.getByTestId('order-list-row-13')).toBeInTheDocument();
    expect(screen.queryByTestId('order-list-row-10')).not.toBeInTheDocument();
    expect(screen.getByTestId('order-list-total-item-1')).toHaveTextContent('5 dozens');

    // Multi-select Channel filter: combine Saturday Market (id=2) and Unassigned Channel
    await user.click(screen.getByTestId('order-list-channel-filter'));
    await user.click(screen.getByTestId('order-list-channel-option-2'));
    expect(screen.getByTestId('order-list-channel-filter')).toHaveTextContent('Saturday Market');
    expect(screen.getByTestId('order-list-row-12')).toBeInTheDocument();
    expect(screen.queryByTestId('order-list-row-13')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('order-list-channel-option-unassigned'));
    expect(screen.getByTestId('order-list-channel-filter')).toHaveTextContent('2 Channels');
    expect(screen.getByTestId('order-list-row-12')).toBeInTheDocument();
    expect(screen.getByTestId('order-list-row-13')).toBeInTheDocument();

    // Remove the Pre-Approved chip directly from the active filters bar -> only Sam Pullet remains
    await user.click(screen.getByTestId('order-list-active-status-pre_approved'));
    expect(screen.queryByTestId('order-list-row-13')).not.toBeInTheDocument();
    expect(screen.getByTestId('order-list-row-12')).toBeInTheDocument();

    // Clicking Clear filters restores all 4 orders and resets trigger labels
    await user.click(screen.getByTestId('order-list-clear-filters-btn'));
    expect(screen.getByTestId('order-list-status-filter')).toHaveTextContent('All Statuses');
    expect(screen.getByTestId('order-list-channel-filter')).toHaveTextContent('All Channels');
    expect(screen.getByTestId('order-list-row-10')).toBeInTheDocument();
    expect(screen.getByTestId('order-list-row-11')).toBeInTheDocument();
    expect(screen.getByTestId('order-list-row-12')).toBeInTheDocument();
    expect(screen.getByTestId('order-list-row-13')).toBeInTheDocument();

    // Clicking a row opens the OrderDetailDrawer for that order
    await user.click(screen.getByTestId('order-list-row-12'));
    expect(await screen.findByTestId('order-detail-drawer')).toBeInTheDocument();
    expect(screen.getByTestId('order-customer-name-input')).toHaveValue('Sam Pullet');
  });

  it('allows editing header title, intro text, footer text, and auto-advance Today toggle on Availability Snippet', async () => {
    const ws = makeBaseWorkspace();
    const settingsSaves: Array<Record<string, unknown>> = [];
    let currentSnippetHtml = '<section class="fw-cal">Default HTML</section>';

    const buildSnippetResponse = (): PublicAvailabilityResult => ({
      generatedAtDisplay: 'Nov 23, 2026, 10:00 AM EST',
      timezone: 'America/New_York',
      weeks: 3,
      headerTitle: ws.settings.publicSnippetHeaderTitle || 'Upcoming Pickup Availability',
      headerText: ws.settings.publicSnippetHeaderText || '',
      footerText: ws.settings.publicSnippetFooterText ?? 'Default footer',
      autoAdvanceToday: ws.settings.publicSnippetAutoAdvanceToday ?? true,
      days: [
        {
          date: '2026-11-23',
          displayDate: 'Nov 23',
          weekdayLabel: 'Mon',
          channelNames: ['Farm Store'],
          items: [
            {
              trackedItemId: 1,
              itemName: 'Standard Eggs',
              unitLabel: 'dozens',
              status: 'Available',
              approxAvailable: 9,
              approxLabel: 'Available (~9 dozens)',
            },
          ],
        },
      ],
      calendarDays: [
        {
          date: '2026-11-23',
          displayDate: 'Nov 23',
          weekdayLabel: 'Mon',
          isoWeekday: 1,
          isPast: false,
          isToday: true,
          channelNames: ['Farm Store'],
          items: [
            {
              trackedItemId: 1,
              itemName: 'Standard Eggs',
              unitLabel: 'dozens',
              status: 'Available',
              approxAvailable: 9,
              approxLabel: 'Available (~9 dozens)',
            },
          ],
        },
      ],
      html: currentSnippetHtml,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input === './api/settings' && init?.method === 'PUT') {
          const patch = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
          settingsSaves.push(patch);
          ws.settings = { ...ws.settings, ...patch };
          currentSnippetHtml = `<section class="fw-cal"><h3>${String(patch.publicSnippetHeaderTitle ?? '')}</h3><p>${String(patch.publicSnippetFooterText ?? '')}</p></section>`;
          return new Response(JSON.stringify({ settings: ws.settings, odooStatus: ws.odooStatus }), {
            status: 200,
          });
        }
        if (input.startsWith('./api/snippet')) {
          return new Response(JSON.stringify(buildSnippetResponse()), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByTestId('nav-snippet'));
    expect(await screen.findByTestId('snippet-customize-panel')).toBeInTheDocument();

    // Edit header title, header intro text (with store link), and footer text
    await user.type(screen.getByTestId('snippet-header-title-input'), 'BOTL Farm Eggs');
    await user.type(
      screen.getByTestId('snippet-header-text-input'),
      'Shop at https://botlfarm.com/shop'
    );
    const footerInput = screen.getByTestId('snippet-footer-text-input');
    await user.clear(footerInput);
    await user.type(footerInput, 'Updated farm pickup disclaimer.');

    // Live preview immediately reflects all custom header/footer text + clickable link
    expect(screen.getByTestId('snippet-preview-title')).toHaveTextContent('BOTL Farm Eggs');
    const introPreview = screen.getByTestId('snippet-preview-header-text');
    expect(introPreview.querySelector('a')).toHaveAttribute('href', 'https://botlfarm.com/shop');
    expect(screen.getByTestId('snippet-preview-footer-text')).toHaveTextContent(
      'Updated farm pickup disclaimer.'
    );

    // Clicking "Save & Copy HTML" persists settings, refreshes snippet, and copies updated HTML
    await user.click(screen.getByTestId('copy-html-snippet-btn'));

    await waitFor(() => {
      expect(settingsSaves).toHaveLength(1);
      expect(settingsSaves[0]).toMatchObject({
        publicSnippetHeaderTitle: 'BOTL Farm Eggs',
        publicSnippetHeaderText: 'Shop at https://botlfarm.com/shop',
        publicSnippetFooterText: 'Updated farm pickup disclaimer.',
        publicSnippetAutoAdvanceToday: true,
      });
      expect(writeText).toHaveBeenCalledWith(
        expect.stringContaining('BOTL Farm Eggs')
      );
    });
  });

  it('supports Weeks Ahead, Paused mode presets, flexible cutoff rules, dimmed past days, and GitHub Pages live publishing on Availability Snippet', async () => {
    const ws = makeBaseWorkspace({
      githubPublishStatus: {
        tokenConfigured: true,
        tokenSource: 'ha_options',
        repo: '',
        branch: 'main',
        filePath: 'availability.json',
        publicUrl: null,
        mode: 'manual',
        interval: '30m',
        lastPublishedAt: null,
        lastPublishStatus: 'never',
        lastPublishError: null,
        lastPublishedHash: null,
      },
    });

    const settingsSaves: Array<Record<string, unknown>> = [];
    const publishCalls: Array<Record<string, unknown>> = [];

    const buildSnippet = (): PublicAvailabilityResult => ({
      generatedAtDisplay: 'Nov 24, 2026, 4:30 PM EST',
      timezone: 'America/New_York',
      weeks: ws.settings.publicSnippetWeeks,
      paused: ws.settings.publicSnippetEnabled === false,
      pausedMessage: ws.settings.publicSnippetPausedMessage ?? 'Availability is currently unknown.',
      showSameDay: ws.settings.publicSnippetShowSameDay !== false,
      cutoffRules: ws.settings.publicSnippetCutoffRules ?? [],
      liveEmbedHtml: ws.settings.githubPublishRepo
        ? `<section class="fw-cal" data-fw-src="https://myfarm.github.io/avail/availability.json"></section>`
        : null,
      githubPublishStatus: ws.githubPublishStatus,
      days: [],
      calendarDays: [
        {
          date: '2026-11-23',
          displayDate: 'Nov 23',
          weekdayLabel: 'Mon',
          isoWeekday: 1,
          isPast: true,
          isToday: false,
          isOrderingClosed: false,
          channelNames: [],
          items: [],
        },
        {
          date: '2026-11-24',
          displayDate: 'Nov 24',
          weekdayLabel: 'Tue',
          isoWeekday: 2,
          isPast: false,
          isToday: true,
          isOrderingClosed: false,
          channelNames: ['Farm Store'],
          items: [
            {
              trackedItemId: 1,
              itemName: 'Standard Eggs',
              unitLabel: 'dozens',
              status: 'Available',
              approxAvailable: 8,
              approxLabel: 'Available (~8 dozens)',
            },
          ],
        },
      ],
      html: '<section class="fw-cal">Snapshot</section>',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input === './api/settings' && init?.method === 'PUT') {
          const patch = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
          settingsSaves.push(patch);
          ws.settings = { ...ws.settings, ...patch };
          if (typeof patch.githubPublishRepo === 'string' && ws.githubPublishStatus) {
            ws.githubPublishStatus = {
              ...ws.githubPublishStatus,
              repo: patch.githubPublishRepo,
              publicUrl: patch.githubPublishRepo
                ? 'https://myfarm.github.io/avail/availability.json'
                : null,
              mode: patch.githubPublishMode === 'auto' ? 'auto' : 'manual',
            };
          }
          return new Response(
            JSON.stringify({
              settings: ws.settings,
              odooStatus: ws.odooStatus,
              githubPublishStatus: ws.githubPublishStatus,
            }),
            { status: 200 }
          );
        }
        if (input === './api/snippet/github/publish' && init?.method === 'POST') {
          const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
          publishCalls.push(body);
          if (ws.githubPublishStatus) {
            ws.githubPublishStatus = {
              ...ws.githubPublishStatus,
              lastPublishedAt: '2026-11-24T21:30:00Z',
              lastPublishStatus: 'success',
              lastPublishError: null,
            };
          }
          return new Response(
            JSON.stringify({
              published: true,
              skipped: false,
              hash: 'abc123',
              publicUrl: 'https://myfarm.github.io/avail/availability.json',
              publishedAt: '2026-11-24T21:30:00Z',
              githubPublishStatus: ws.githubPublishStatus,
            }),
            { status: 200 }
          );
        }
        if (input.startsWith('./api/snippet')) {
          return new Response(JSON.stringify(buildSnippet()), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByTestId('nav-snippet'));
    expect(await screen.findByTestId('snippet-rules-panel')).toBeInTheDocument();

    // Past day is rendered visibly (dimmed, not hidden on mobile)
    const pastDay = await screen.findByTestId('snippet-past-day-2026-11-23');
    expect(pastDay).toBeInTheDocument();
    expect(pastDay.className).not.toContain('hidden');

    // Toggle Same-Day Availability off -> Today immediately previews "Ordering Closed"
    await user.click(screen.getByTestId('snippet-show-same-day-checkbox'));
    expect(screen.getByTestId('snippet-day-closed-2026-11-24')).toHaveTextContent('Ordering Closed');

    // Add a flexible Friday 4 PM cutoff rule
    await user.click(screen.getByTestId('add-cutoff-preset-fri'));
    expect(screen.getByTestId('cutoff-rule-0')).toBeInTheDocument();
    expect(screen.getByTestId('cutoff-rule-mode-0')).toHaveValue('weekly_day');

    // Switch to Paused / Off-Season and pick "Closed for Season" preset
    await user.click(screen.getByTestId('snippet-mode-paused'));
    await user.click(screen.getByTestId('snippet-paused-preset-off_season'));
    expect(screen.getByTestId('snippet-preview-paused')).toHaveTextContent(
      'closed for the season'
    );

    // Configure open-source GitHub repo, switch to Automatic Sync, and Publish Now
    await user.type(screen.getByTestId('github-repo-input'), 'myfarm/avail');
    await user.click(screen.getByTestId('github-mode-auto'));
    expect(screen.getByTestId('github-derived-public-url')).toHaveTextContent(
      'https://myfarm.github.io/avail/availability.json'
    );

    await user.click(screen.getByTestId('github-publish-now-btn'));

    await waitFor(() => {
      expect(settingsSaves.length).toBeGreaterThanOrEqual(1);
      expect(settingsSaves[0]).toMatchObject({
        publicSnippetEnabled: false,
        publicSnippetShowSameDay: false,
        githubPublishRepo: 'myfarm/avail',
        githubPublishMode: 'auto',
      });
      expect(publishCalls).toHaveLength(1);
    });

    // Copy Live Embed Code copies the live auto-updating embed snippet
    await user.click(screen.getByTestId('copy-live-embed-btn'));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        expect.stringContaining('https://myfarm.github.io/avail/availability.json')
      );
    });
  });

  it('displays inline Morning, Harvest, and End-of-Day expected counts with live adjustments and submits actualEndOfDay', async () => {
    const ws = makeBaseWorkspace();
    ws.days[0].byItem[1].expectedStartingBalance = 14;
    ws.days[0].byItem[1].actualOnHand = null;
    ws.days[0].byItem[1].startingBalance = 14;
    ws.days[0].byItem[1].slottedQty = 4;
    ws.days[0].byItem[1].endingBalance = 10;
    ws.days[0].byItem[1].expectedProduced = 15;
    ws.days[0].byItem[1].estProduced = 15;
    ws.days[0].byItem[1].isManualProducedOverride = false;
    ws.days[0].byItem[1].expectedNextDayStarting = 25;
    ws.days[0].byItem[1].nextDayStarting = 25;
    ws.days[0].byItem[1].actualEndOfDay = null;

    const supplySaves: Array<Record<string, unknown>> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input === './api/supply/1/2026-11-23' && init?.method === 'PUT') {
          supplySaves.push(JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>);
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByTestId('day-header-2026-11-23'));
    expect(await screen.findByTestId('day-detail-drawer')).toBeInTheDocument();

    // Expected counts sit inline next to their adjustment inputs
    expect(screen.getByTestId('day-morning-expected')).toHaveTextContent('14');
    expect(screen.getByTestId('day-harvest-expected')).toHaveTextContent('+15');
    expect(screen.getByTestId('day-eod-expected')).toHaveTextContent('25');
    expect(screen.getByTestId('day-tomorrow-starting')).toHaveTextContent('25 dozens');

    // Adjusting Morning Count to 16 immediately updates expected End-of-Day to 16 - 4 + 15 = 27
    await user.type(screen.getByTestId('day-actual-on-hand-input'), '16');
    expect(screen.getByTestId('day-eod-expected')).toHaveTextContent('27');
    expect(screen.getByTestId('day-tomorrow-starting')).toHaveTextContent('27 dozens');

    // Adjusting End of Day (After Harvest) to 23 pins tomorrow's starting count to 23
    await user.type(screen.getByTestId('day-actual-end-of-day-input'), '23');
    expect(screen.getByTestId('day-tomorrow-starting')).toHaveTextContent('23 dozens');
    expect(screen.getByTestId('day-tomorrow-starting')).toHaveTextContent('(actual EOD)');

    await user.click(screen.getByTestId('day-save-btn'));

    await waitFor(() => {
      expect(supplySaves).toHaveLength(1);
      expect(supplySaves[0]).toMatchObject({
        actualOnHand: 16,
        estProduced: null,
        actualEndOfDay: 23,
        cascadeForward: false,
      });
    });
  });

  it('shows a non-blocking warning modal when overwriting Morning or End-of-Day count on a non-today date', async () => {
    const ws = makeBaseWorkspace();
    const supplySaves: Array<{ url: string; body: Record<string, unknown> }> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input.startsWith('./api/supply/') && init?.method === 'PUT') {
          supplySaves.push({
            url: input,
            body: JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>,
          });
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    const user = userEvent.setup();
    render(<App />);

    // Open Tomorrow (2026-11-24, not today 2026-11-23)
    await user.click(await screen.findByTestId('day-header-2026-11-24'));
    expect(await screen.findByTestId('day-detail-drawer')).toBeInTheDocument();

    // Overwrite End-of-Day count on a non-today date -> clicking Save Day pops up the warning modal
    await user.type(screen.getByTestId('day-actual-end-of-day-input'), '19');
    await user.click(screen.getByTestId('day-save-btn'));

    const modal = await screen.findByTestId('non-today-override-modal');
    expect(modal).toBeInTheDocument();
    expect(modal).toHaveTextContent(/Additional Safety Buffer/i);
    expect(modal).toHaveTextContent(/Afternoon Harvest/i);
    expect(supplySaves).toHaveLength(0);

    // Go Back & Adjust dismisses without saving
    await user.click(screen.getByTestId('cancel-non-today-override-btn'));
    expect(screen.queryByTestId('non-today-override-modal')).not.toBeInTheDocument();
    expect(supplySaves).toHaveLength(0);

    // Clicking Save Day again and choosing "Save Override Anyway" proceeds (not a hard stop)
    await user.click(screen.getByTestId('day-save-btn'));
    await user.click(await screen.findByTestId('confirm-non-today-override-btn'));

    await waitFor(() => {
      expect(supplySaves).toHaveLength(1);
      expect(supplySaves[0].url).toBe('./api/supply/1/2026-11-24');
      expect(supplySaves[0].body).toMatchObject({ actualEndOfDay: 19 });
    });

    // Editing only Afternoon Harvest / Extra Buffer on a non-today date saves directly with no warning
    await user.click(await screen.findByTestId('day-header-2026-11-24'));
    await user.type(screen.getByTestId('day-extra-buffer-input'), '5');
    await user.click(screen.getByTestId('day-save-btn'));
    expect(screen.queryByTestId('non-today-override-modal')).not.toBeInTheDocument();

    await waitFor(() => {
      expect(supplySaves).toHaveLength(2);
      expect(supplySaves[1].body).toMatchObject({ extraBuffer: 5 });
    });
  });

  it('shows arrival dates prominently on unslotted waitlist cards and supports drag-and-drop reordering', async () => {
    const ws = makeBaseWorkspace();
    ws.today = '2026-11-24';
    ws.orders = [
      {
        ...ws.orders[1],
        id: 201,
        customerName: 'Zoe Newest',
        status: 'waitlist',
        slottedDate: null,
        odooCreatedAtLocal: '2026-11-22 15:00:00',
        createdAt: '2026-11-22T20:00:00Z',
        waitlistSortOrder: null,
      },
      {
        ...ws.orders[1],
        id: 202,
        customerName: 'Alice First',
        status: 'waitlist',
        slottedDate: null,
        odooCreatedAtLocal: '2026-11-18 09:00:00',
        createdAt: '2026-11-18T14:00:00Z',
        waitlistSortOrder: null,
      },
      {
        ...ws.orders[1],
        id: 203,
        customerName: 'Ben Middle',
        status: 'waitlist',
        slottedDate: null,
        odooCreatedAtLocal: null,
        createdAt: '2026-11-20T16:00:00Z',
        waitlistSortOrder: null,
      },
    ];

    const reorderCalls: Array<Record<string, unknown>> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input === './api/orders/waitlist-order' && init?.method === 'PUT') {
          const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
          reorderCalls.push(body);
          if (body.reset === true) {
            ws.orders = ws.orders.map((o) => ({ ...o, waitlistSortOrder: null }));
          } else if (Array.isArray(body.orderIds)) {
            const ids = body.orderIds as number[];
            ws.orders = ws.orders.map((o) => {
              const idx = ids.indexOf(o.id);
              return idx >= 0 ? { ...o, waitlistSortOrder: idx } : o;
            });
          }
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    const user = userEvent.setup();
    render(<App />);

    // Default sort is oldest arrival date first: Alice (Nov 18), Ben (Nov 20), Zoe (Nov 22)
    expect(await screen.findByTestId('queue-arrived-202')).toHaveTextContent('Arrived Nov 18');
    expect(screen.getByTestId('queue-arrived-202')).toHaveTextContent('6d ago');
    expect(screen.getByTestId('queue-arrived-203')).toHaveTextContent('Arrived Nov 20');
    expect(screen.getByTestId('queue-arrived-201')).toHaveTextContent('Arrived Nov 22');

    const getQueueIds = () =>
      Array.from(document.querySelectorAll('[data-testid^="queue-order-"]')).map((el) =>
        Number(el.getAttribute('data-testid')?.replace('queue-order-', ''))
      );
    expect(getQueueIds()).toEqual([202, 203, 201]);

    // Drag Zoe (201) onto Alice (202) to move Zoe to the top of the waitlist
    const dragCard = screen.getByTestId('queue-order-201');
    const targetCard = screen.getByTestId('queue-order-202');
    const dataTransfer = {
      data: {} as Record<string, string>,
      effectAllowed: 'move',
      setData(type: string, val: string) {
        this.data[type] = val;
      },
      getData(type: string) {
        return this.data[type] ?? '';
      },
    };

    fireEvent.dragStart(dragCard, { dataTransfer });
    fireEvent.dragOver(targetCard, { dataTransfer });
    fireEvent.drop(targetCard, { dataTransfer });

    await waitFor(() => {
      expect(reorderCalls).toHaveLength(1);
      expect(reorderCalls[0]).toEqual({ orderIds: [201, 202, 203] });
      expect(getQueueIds()).toEqual([201, 202, 203]);
    });

    // Reset to Arrival restores oldest-first order
    await user.click(await screen.findByTestId('reset-waitlist-order-btn'));
    await waitFor(() => {
      expect(reorderCalls).toHaveLength(2);
      expect(reorderCalls[1]).toEqual({ reset: true });
      expect(getQueueIds()).toEqual([202, 203, 201]);
    });
  });

  it('auto-scrolls the waitlist container and calendar viewport when dragging near edges', async () => {
    // 1. Pure velocity curve check
    expect(computeDragAutoScrollStep(300, 100, 500, 88)).toBe(0);
    expect(computeDragAutoScrollStep(120, 100, 500, 88)).toBeLessThan(0);
    expect(computeDragAutoScrollStep(102, 100, 500, 88)).toBeLessThan(
      computeDragAutoScrollStep(160, 100, 500, 88)
    );
    expect(computeDragAutoScrollStep(485, 100, 500, 88)).toBeGreaterThan(0);
    expect(computeDragAutoScrollStep(498, 100, 500, 88)).toBeGreaterThan(
      computeDragAutoScrollStep(430, 100, 500, 88)
    );

    const ws = makeBaseWorkspace();
    ws.orders = [
      ...ws.orders,
      {
        ...ws.orders[1],
        id: 301,
        customerName: 'Waitlist Extra',
        status: 'waitlist',
        slottedDate: null,
      },
    ];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    // Control animation frames deterministically
    let nextRafId = 1;
    const rafQueue = new Map<number, FrameRequestCallback>();
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    });
    const cancelRafSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
      rafQueue.delete(id);
    });
    const scrollBySpy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});

    const flushRaf = () => {
      const entries = Array.from(rafQueue.entries());
      rafQueue.clear();
      for (const [, cb] of entries) cb(performance.now());
    };

    try {
      render(<App />);

      const queueScroll = await screen.findByTestId('unslotted-queue-scroll');
      const dragCard = screen.getByTestId('queue-order-11');

      // Mock a tall scrollable waitlist container on desktop (x: 900..1220, y: 100..500)
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
      Object.defineProperty(queueScroll, 'scrollHeight', { configurable: true, value: 1400 });
      Object.defineProperty(queueScroll, 'clientHeight', { configurable: true, value: 400 });
      queueScroll.scrollTop = 200;
      vi.spyOn(queueScroll, 'getBoundingClientRect').mockReturnValue({
        top: 100,
        bottom: 500,
        left: 900,
        right: 1220,
        width: 320,
        height: 400,
        x: 900,
        y: 100,
        toJSON: () => ({}),
      });

      const dataTransfer = {
        data: {} as Record<string, string>,
        effectAllowed: 'move',
        setData(type: string, val: string) {
          this.data[type] = val;
        },
        getData(type: string) {
          return this.data[type] ?? '';
        },
      };

      const dispatchDragOver = (clientX: number, clientY: number) => {
        const ev = new MouseEvent('dragover', {
          bubbles: true,
          cancelable: true,
          clientX,
          clientY,
        });
        window.dispatchEvent(ev);
      };

      // Start dragging card and hover near bottom edge of waitlist -> waitlist scrollTop increases
      fireEvent.dragStart(dragCard, { dataTransfer });
      dispatchDragOver(1050, 490);
      flushRaf();
      expect(queueScroll.scrollTop).toBeGreaterThan(200);
      const afterDown = queueScroll.scrollTop;

      // Move pointer near top edge of waitlist -> waitlist scrollTop decreases
      dispatchDragOver(1050, 108);
      flushRaf();
      expect(queueScroll.scrollTop).toBeLessThan(afterDown);

      // Drag over calendar area near bottom of screen -> window.scrollBy scrolls viewport down
      scrollBySpy.mockClear();
      dispatchDragOver(300, 785);
      flushRaf();
      expect(scrollBySpy).toHaveBeenCalled();
      expect(scrollBySpy.mock.calls[0][0]).toBe(0);
      expect(scrollBySpy.mock.calls[0][1]).toBeGreaterThan(0);

      // End drag -> stops rAF loop and does not scroll further
      scrollBySpy.mockClear();
      fireEvent.dragEnd(dragCard);
      expect(cancelRafSpy).toHaveBeenCalled();
      flushRaf();
      expect(scrollBySpy).not.toHaveBeenCalled();
    } finally {
      rafSpy.mockRestore();
      cancelRafSpy.mockRestore();
      scrollBySpy.mockRestore();
    }
  });

  it('live-bumps waitlist cards while dragging and live-previews calendar quantities across dates when hovering before dropping', async () => {
    const ws = makeBaseWorkspace();
    ws.today = '2026-11-23';
    // Day 0 (Nov 23): start=20, slotted=2 (id 10), end=18, buf=4, open=14, prod=10 -> nextStart=28
    // Day 1 (Nov 24): start=28, slotted=0, end=28, buf=4, open=24, prod=10 -> nextStart=38
    ws.orders = [
      ws.orders[0], // id 10, slotted on 2026-11-23, qty 2
      {
        ...ws.orders[1],
        id: 401,
        customerName: 'First Waitlister',
        status: 'waitlist',
        slottedDate: null,
        odooCreatedAtLocal: '2026-11-18 09:00:00',
        items: [{ id: 1, trackedItemId: 1, quantity: 3 }],
      },
      {
        ...ws.orders[1],
        id: 402,
        customerName: 'Second Waitlister',
        status: 'waitlist',
        slottedDate: null,
        odooCreatedAtLocal: '2026-11-20 09:00:00',
        items: [{ id: 2, trackedItemId: 1, quantity: 5 }],
      },
    ];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    render(<App />);

    expect(await screen.findByTestId('queue-order-401')).toBeInTheDocument();

    const getQueueIds = () =>
      Array.from(document.querySelectorAll('[data-testid^="queue-order-"]')).map((el) =>
        Number(el.getAttribute('data-testid')?.replace('queue-order-', ''))
      );
    expect(getQueueIds()).toEqual([401, 402]);

    const dataTransfer = {
      data: {} as Record<string, string>,
      effectAllowed: 'move',
      dropEffect: 'move',
      setData(type: string, val: string) {
        this.data[type] = val;
      },
      getData(type: string) {
        return this.data[type] ?? '';
      },
    };

    // 1. Live-bump waitlist cards during dragOver BEFORE dropping
    const secondCard = screen.getByTestId('queue-order-402');
    const firstCard = screen.getByTestId('queue-order-401');
    fireEvent.dragStart(secondCard, { dataTransfer });
    fireEvent.dragOver(firstCard, { dataTransfer });

    // List immediately bumps 402 ahead of 401 BEFORE drop!
    expect(getQueueIds()).toEqual([402, 401]);

    // 2. Drag the same 5-dozen order over Day 0 (2026-11-23) -> live preview updates Day 0 AND Day 1!
    // Base fixture: Day 0 start=15, slotted=2, buf=4 -> open=9, harv=+15 -> Day 1 start=28, open=24
    const day0 = screen.getByTestId('calendar-day-2026-11-23');
    expect(screen.getByTestId('day-metrics-2026-11-23')).toHaveTextContent('Can Sell9dozens');
    expect(screen.getByTestId('day-metrics-2026-11-24')).toHaveTextContent('Can Sell24dozens');

    fireEvent.dragOver(day0, { dataTransfer });

    // Preview chip renders on Day 0
    expect(screen.getByTestId('drag-preview-chip')).toHaveTextContent('Second Waitlister');
    // Day 0 drops from 9 -> 4 open (-5), slotted jumps from (-2) -> (-7)
    expect(screen.getByTestId('day-metrics-2026-11-23')).toHaveTextContent('Can Sell4dozens');
    expect(screen.getByTestId('day-metrics-2026-11-23')).toHaveTextContent('(-7)');
    expect(screen.getByTestId('day-preview-delta-2026-11-23')).toHaveTextContent('-5');
    // Day 1 forward carry-over also drops live from 28 on-hand / 24 open -> 23 on-hand / 19 open (-5)!
    expect(screen.getByTestId('day-metrics-2026-11-24')).toHaveTextContent('Can Sell19dozens');
    expect(screen.getByTestId('day-metrics-2026-11-24')).toHaveTextContent('On Hand23');
    expect(screen.getByTestId('day-preview-delta-2026-11-24')).toHaveTextContent('-5');

    // 3. Move hover to Day 1 (2026-11-24) -> Day 0 reverts to 9 open, Day 1 shows 28 (-5) & 19 open
    const day1 = screen.getByTestId('calendar-day-2026-11-24');
    fireEvent.dragOver(day1, { dataTransfer });
    expect(screen.getByTestId('day-metrics-2026-11-23')).toHaveTextContent('Can Sell9dozens');
    expect(screen.getByTestId('day-metrics-2026-11-24')).toHaveTextContent('Can Sell19dozens');
    expect(screen.getByTestId('day-metrics-2026-11-24')).toHaveTextContent('(-5)');

    // 4. Cancel drag (dragEnd without drop) -> all numbers & waitlist order snap cleanly back to baseline
    fireEvent.dragEnd(secondCard);
    expect(screen.queryByTestId('drag-preview-chip')).not.toBeInTheDocument();
    expect(screen.getByTestId('day-metrics-2026-11-23')).toHaveTextContent('Can Sell9dozens');
    expect(screen.getByTestId('day-metrics-2026-11-24')).toHaveTextContent('Can Sell24dozens');
    expect(getQueueIds()).toEqual([401, 402]);
  });

  it('never flags recurring standing orders as duplicates and lets users dismiss non-duplicate merge banners', async () => {
    const ws = makeBaseWorkspace();
    ws.orders = [
      // Two weekly recurring standing orders for the same customer
      {
        ...ws.orders[0],
        id: 501,
        source: 'standing',
        standingOrderId: 12,
        standingOccurrenceDate: '2026-11-23',
        slottedDate: '2026-11-23',
        customerName: 'Weekly Wanda',
        customerEmail: 'wanda@example.com',
        customerPhone: '555-1111',
        odooQuotationId: null,
        odooQuotationName: null,
        odooPartnerId: null,
        isLocked: true,
      },
      {
        ...ws.orders[0],
        id: 502,
        source: 'standing',
        standingOrderId: 12,
        standingOccurrenceDate: '2026-11-24',
        slottedDate: '2026-11-24',
        customerName: 'Weekly Wanda',
        customerEmail: 'wanda@example.com',
        customerPhone: '555-1111',
        odooQuotationId: null,
        odooQuotationName: null,
        odooPartnerId: null,
        isLocked: true,
      },
      // A one-off manual order for Weekly Wanda too — still must NOT flag standing orders as duplicates
      {
        ...ws.orders[0],
        id: 503,
        source: 'manual',
        standingOrderId: null,
        standingOccurrenceDate: null,
        slottedDate: '2026-11-24',
        customerName: 'Weekly Wanda',
        customerEmail: 'wanda@example.com',
        customerPhone: '555-1111',
        odooQuotationId: null,
        odooQuotationName: null,
        odooPartnerId: null,
        isLocked: false,
      },
      // Two regular non-standing orders for the same customer -> SHOULD show duplicate banner with Dismiss button
      {
        ...ws.orders[0],
        id: 504,
        source: 'manual',
        standingOrderId: null,
        standingOccurrenceDate: null,
        slottedDate: '2026-11-23',
        customerName: 'Separate Sam',
        customerEmail: 'sam@example.com',
        customerPhone: '555-2222',
        odooQuotationId: null,
        odooQuotationName: null,
        odooPartnerId: null,
        isLocked: false,
      },
      {
        ...ws.orders[0],
        id: 505,
        source: 'manual',
        standingOrderId: null,
        standingOccurrenceDate: null,
        slottedDate: '2026-11-24',
        customerName: 'Separate Sam',
        customerEmail: 'sam@example.com',
        customerPhone: '555-2222',
        odooQuotationId: null,
        odooQuotationName: null,
        odooPartnerId: null,
        isLocked: false,
      },
    ];

    const dismissCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input === './api/orders/504/dismiss-duplicate' && init?.method === 'POST') {
          const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
          dismissCalls.push({ url: input, body });
          const otherId = Number(body.otherOrderId);
          ws.orders = ws.orders.map((o) => {
            if (o.id === 504) {
              return { ...o, dismissedDuplicateOrderIds: [...(o.dismissedDuplicateOrderIds ?? []), otherId] };
            }
            if (o.id === otherId) {
              return { ...o, dismissedDuplicateOrderIds: [...(o.dismissedDuplicateOrderIds ?? []), 504] };
            }
            return o;
          });
          return new Response(JSON.stringify({ ok: true, orderIdA: 504, orderIdB: otherId }), {
            status: 200,
          });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    const user = userEvent.setup();
    render(<App />);

    // 1. Opening a recurring standing order (501) shows NO duplicate banner and NO Merge button
    await user.click(await screen.findByTestId('order-chip-501'));
    expect(await screen.findByTestId('order-detail-drawer')).toBeInTheDocument();
    expect(screen.queryByTestId('possible-duplicate-banner')).not.toBeInTheDocument();
    expect(screen.queryByTestId('toggle-merge-panel-btn')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('close-order-drawer-btn'));

    // 2. Opening Wanda's one-off manual order (503) also does NOT flag her standing orders (501/502) as duplicates
    await user.click(screen.getByTestId('order-chip-503'));
    expect(await screen.findByTestId('order-detail-drawer')).toBeInTheDocument();
    expect(screen.queryByTestId('possible-duplicate-banner')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('close-order-drawer-btn'));

    // 3. Opening Separate Sam (504) DOES show possible-duplicate-banner for 505, with Not a Duplicate button
    await user.click(screen.getByTestId('order-chip-504'));
    const banner = await screen.findByTestId('possible-duplicate-banner');
    expect(banner).toHaveTextContent('Separate Sam');

    // Click "Not a Duplicate" -> calls API and hides banner
    await user.click(screen.getByTestId('dismiss-duplicate-btn'));
    await waitFor(() => {
      expect(dismissCalls).toHaveLength(1);
      expect(dismissCalls[0].body).toEqual({ otherOrderId: 505 });
      expect(screen.queryByTestId('possible-duplicate-banner')).not.toBeInTheDocument();
    });

    // 4. Opening the other side (505) also does NOT show the dismissed duplicate banner
    await user.click(screen.getByTestId('close-order-drawer-btn'));
    await user.click(screen.getByTestId('order-chip-505'));
    expect(await screen.findByTestId('order-detail-drawer')).toBeInTheDocument();
    expect(screen.queryByTestId('possible-duplicate-banner')).not.toBeInTheDocument();
  });

  it('lets users click a potential duplicate to compare its full details and Odoo chatter before merging or dismissing', async () => {
    const ws = makeBaseWorkspace();
    ws.orders = [
      {
        ...ws.orders[0],
        id: 601,
        source: 'odoo',
        status: 'slotted',
        slottedDate: '2026-11-23',
        customerName: 'Clara Barton',
        customerEmail: 'clara@example.com',
        customerPhone: '555-3333',
        odooQuotationId: 901,
        odooQuotationName: 'S00901',
        odooPartnerId: 401,
        notes: 'Original farm pickup order',
        chatter: [
          {
            id: 1,
            orderId: 601,
            odooMessageId: 9901,
            authorName: 'Clara Barton',
            messageType: 'email',
            subtypeName: 'Discussions',
            bodyText: 'Looking forward to Monday pickup!',
            createdAtUtc: '2026-11-21 15:00:00',
            createdAtLocal: '2026-11-21 10:00:00',
          },
        ],
      },
      {
        ...ws.orders[0],
        id: 602,
        source: 'odoo',
        status: 'waitlist',
        slottedDate: null,
        customerName: 'Clara Barton',
        customerEmail: 'clara@example.com',
        customerPhone: '555-3333',
        odooQuotationId: 902,
        odooQuotationName: 'S00902',
        odooPartnerId: 401,
        notes: 'Second order for neighbor gift',
        odooRawLines: ['3 × Standard Eggs (Dozen)'],
        items: [{ id: 9, trackedItemId: 1, quantity: 3 }],
        chatter: [
          {
            id: 2,
            orderId: 602,
            odooMessageId: 9902,
            authorName: 'Clara Barton',
            messageType: 'comment',
            subtypeName: 'Discussions',
            bodyText: 'CRITICAL CHATTER: This is a separate order for my sister, please do NOT cancel!',
            createdAtUtc: '2026-11-22 18:30:00',
            createdAtLocal: '2026-11-22 13:30:00',
          },
        ],
      },
    ];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    const user = userEvent.setup();
    render(<App />);

    // Open order 601 -> see possible duplicate banner mentioning chatter count
    await user.click(await screen.findByTestId('order-chip-601'));
    const banner = await screen.findByTestId('possible-duplicate-banner');
    expect(banner).toHaveTextContent('S00902');
    expect(banner).toHaveTextContent('1 chatter');

    // Click the potential duplicate to expand full details & chatter inline for comparison
    await user.click(screen.getByTestId('inspect-duplicate-btn'));
    const compareCard = await screen.findByTestId('duplicate-comparison-card');
    expect(compareCard).toHaveTextContent('Second order for neighbor gift');
    expect(compareCard).toHaveTextContent('3 × Standard Eggs (Dozen)');
    const chatterBox = screen.getByTestId('duplicate-compare-chatter');
    expect(chatterBox).toHaveTextContent(
      'CRITICAL CHATTER: This is a separate order for my sister, please do NOT cancel!'
    );

    // Also verify chatter is visible inside the Merge panel preview before confirming
    await user.click(screen.getByTestId('open-merge-duplicate-btn'));
    const mergeDetails = await screen.findByTestId('merge-source-details');
    expect(mergeDetails).toHaveTextContent(
      'CRITICAL CHATTER: This is a separate order for my sister, please do NOT cancel!'
    );

    // Clicking "Open" switches drawer directly to order 602
    await user.click(screen.getByTestId('merge-open-source-order-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('order-detail-drawer')).toHaveTextContent('S00902');
    });
  });

  it('copies pre-approval rich HTML without dark-mode background or light text styles on fallback copy', async () => {
    // Simulate HTTP Ingress environment where navigator.clipboard.write throws
    const origClipboard = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        write: vi.fn().mockRejectedValue(new Error('NotAllowedError')),
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });

    const writtenClipboard: Record<string, string> = {};
    const execCommandSpy = vi.fn(() => {
      const copyEvent = new Event('copy', { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(copyEvent, 'clipboardData', {
        value: {
          setData: (type: string, value: string) => {
            writtenClipboard[type] = value;
          },
        },
      });
      document.dispatchEvent(copyEvent);
      return true;
    });
    const origExecCommand = document.execCommand;
    document.execCommand = execCommandSpy;

    try {
      const ok = await copyRichMessageToClipboard(
        'Hey Jane, order at <a href="https://farmstore.example.com/pre">Online Farm Store</a>\nThanks!'
      );
      expect(ok).toBe(true);
      expect(writtenClipboard['text/html']).toBe(
        '<div>Hey Jane, order at <a href="https://farmstore.example.com/pre" target="_blank" rel="noopener noreferrer">Online Farm Store</a><br>Thanks!</div>'
      );
      expect(writtenClipboard['text/html']).not.toMatch(/background|rgb\(|#0f1419|#e6edf3|color:/i);
      expect(writtenClipboard['text/plain']).toBe(
        'Hey Jane, order at Online Farm Store (https://farmstore.example.com/pre)\nThanks!'
      );
    } finally {
      document.execCommand = origExecCommand;
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: origClipboard,
      });
    }
  });

  it('autocompletes customer names from synced Odoo contacts in Quick Add and auto-fills phone and email', async () => {
    resetCustomerAutocompleteSessionCache();
    const ws = makeBaseWorkspace({
      odooStatus: {
        configured: true,
        source: 'env',
        urlHost: 'farm.odoo.com',
        database: 'farm_db',
      },
      odooCustomersCount: 2,
    });

    const createdOrders: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input.startsWith('./api/customers')) {
          return new Response(
            JSON.stringify({
              customers: [
                {
                  key: 'odoo:1001',
                  name: 'Elena Vance',
                  email: 'elena@farm.test',
                  phone: '555-1001',
                  odooPartnerId: 1001,
                  source: 'odoo',
                },
                {
                  key: 'odoo:1002',
                  name: 'Marcus Reed',
                  email: 'marcus@farm.test',
                  phone: '555-1002',
                  odooPartnerId: 1002,
                  source: 'odoo',
                },
              ],
              odooCustomersCount: 2,
              odooConfigured: true,
            }),
            { status: 200 }
          );
        }
        if (input === './api/orders' && init?.method === 'POST') {
          createdOrders.push(JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>);
          return new Response(JSON.stringify({ ...ws.orders[1], id: 999 }), { status: 201 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByTestId('quick-add-order-btn'));
    const nameInput = await screen.findByTestId('quick-add-customer-input');
    await user.type(nameInput, 'Ele');

    // Autocomplete dropdown lists Elena Vance with Odoo badge
    const option = await screen.findByTestId('customer-option-0');
    expect(option).toHaveTextContent('Elena Vance');
    expect(option).toHaveTextContent('Odoo');

    // Selecting Elena auto-fills Name, Phone, and Email
    fireEvent.mouseDown(option);

    expect(nameInput).toHaveValue('Elena Vance');
    expect(screen.getByTestId('quick-add-phone-input')).toHaveValue('555-1001');
    expect(screen.getByTestId('quick-add-email-input')).toHaveValue('elena@farm.test');

    // Submit order verifies auto-filled contact fields are sent
    await user.click(screen.getByTestId('quick-add-submit-btn'));
    await waitFor(() => {
      expect(createdOrders).toHaveLength(1);
      expect(createdOrders[0]).toMatchObject({
        customerName: 'Elena Vance',
        customerPhone: '555-1001',
        customerEmail: 'elena@farm.test',
      });
    });
  });

  it('displays Requested Pickup Date prominently in the waitlist, allows setting it in Quick Add, and supports editing & 1-tap slotting in OrderDetailDrawer', async () => {
    const ws = makeBaseWorkspace();
    ws.orders = [
      ws.orders[0],
      {
        ...ws.orders[1],
        id: 11,
        status: 'waitlist',
        timingType: 'specific_date',
        requestedDate: '2026-11-28',
        slottedDate: null,
        customerName: 'Bob Request',
      },
    ];

    const createdPayloads: Array<Record<string, unknown>> = [];
    const updatedPayloads: Array<Record<string, unknown>> = [];
    const slotPayloads: Array<Record<string, unknown>> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input.startsWith('./api/customers')) {
          return new Response(
            JSON.stringify({ customers: [], odooCustomersCount: 0, odooConfigured: false }),
            { status: 200 }
          );
        }
        if (input === './api/orders' && init?.method === 'POST') {
          createdPayloads.push(JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>);
          return new Response(JSON.stringify({ ...ws.orders[1], id: 901 }), { status: 201 });
        }
        if (input === './api/orders/11' && init?.method === 'PUT') {
          updatedPayloads.push(JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>);
          return new Response(JSON.stringify(ws.orders[1]), { status: 200 });
        }
        if (input === './api/orders/11/slot' && init?.method === 'POST') {
          slotPayloads.push(JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>);
          return new Response(JSON.stringify({ ...ws.orders[1], slottedDate: '2026-11-28', status: 'slotted' }), {
            status: 200,
          });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    const user = userEvent.setup();
    render(<App />);

    // 1. Waitlist card prominently displays the customer's Requested Pickup Date
    const requestedBadge = await screen.findByTestId('queue-requested-pickup-11');
    expect(requestedBadge).toHaveTextContent('Requested Pickup: Sat, Nov 28');

    // 2. Quick Add modal lets user set an optional Requested Pickup Date while adding to Waitlist Queue
    await user.click(screen.getByTestId('quick-add-order-btn'));
    await user.type(await screen.findByTestId('quick-add-customer-input'), 'Wendy Waitlist');
    fireEvent.change(screen.getByTestId('quick-add-date-input'), {
      target: { value: '2026-11-27' },
    });
    await user.click(screen.getByTestId('quick-add-submit-btn'));

    await waitFor(() => {
      expect(createdPayloads).toHaveLength(1);
      expect(createdPayloads[0]).toMatchObject({
        customerName: 'Wendy Waitlist',
        timingType: 'asap',
        requestedDate: '2026-11-27',
      });
    });

    // 3. Opening Bob Request in OrderDetailDrawer shows prominent header pill, editable input, and 1-tap requested date slot button
    await user.click(screen.getByTestId('queue-order-11'));
    expect(await screen.findByTestId('order-header-requested-pickup')).toHaveTextContent(
      'Requested Pickup: Sat, Nov 28'
    );
    const reqInput = screen.getByTestId('order-requested-date-input');
    expect(reqInput).toHaveValue('2026-11-28');

    const slotReqBtn = screen.getByTestId('slot-requested-date-btn');
    expect(slotReqBtn).toHaveTextContent('Slot on Requested Date · Sat, Nov 28');

    // Edit Requested Pickup Date and save -> sends requestedDate to PUT /api/orders/11
    fireEvent.change(reqInput, { target: { value: '2026-11-29' } });
    expect(screen.getByTestId('order-header-requested-pickup')).toHaveTextContent(
      'Requested Pickup: Sun, Nov 29'
    );
    await user.click(screen.getByTestId('order-save-btn'));

    await waitFor(() => {
      expect(updatedPayloads).toHaveLength(1);
      expect(updatedPayloads[0]).toMatchObject({ requestedDate: '2026-11-29' });
    });
  });

  it('prevents hover flicker across calendar cells and keeps dropped orders settled optimistically while saving', async () => {
    const ws = makeBaseWorkspace();
    ws.today = '2026-11-23';

    const slotGate: { resolve?: () => void } = {};
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input === './api/orders/11/slot') {
          await new Promise<void>((resolve) => {
            slotGate.resolve = resolve;
          });
          ws.orders = ws.orders.map((o) =>
            o.id === 11 ? { ...o, status: 'slotted', slottedDate: '2026-11-24' } : o
          );
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    render(<App />);

    const queueCard = await screen.findByTestId('queue-order-11');
    const day0 = screen.getByTestId('calendar-day-2026-11-23');
    const day1 = screen.getByTestId('calendar-day-2026-11-24');

    const dataTransfer = {
      data: {} as Record<string, string>,
      effectAllowed: 'move',
      dropEffect: 'move',
      setData(type: string, val: string) {
        this.data[type] = val;
      },
      getData(type: string) {
        return this.data[type] ?? '';
      },
    };

    fireEvent.dragStart(queueCard, { dataTransfer });
    fireEvent.dragOver(day0, { dataTransfer });
    expect(screen.getByTestId('drag-preview-chip')).toHaveTextContent('Waitlist Walt');

    // Leaving day0 does not instantaneously flash preview off before entering day1
    fireEvent.dragLeave(day0, { dataTransfer });
    expect(screen.getByTestId('drag-preview-chip')).toBeInTheDocument();

    fireEvent.dragOver(day1, { dataTransfer });
    expect(screen.getByTestId('drag-preview-chip')).toHaveTextContent('Waitlist Walt');
    expect(screen.getByTestId('day-metrics-2026-11-24')).toHaveTextContent('Can Sell21dozens');

    // Drop onto day1 while POST /api/orders/11/slot is still in flight -> no snap-back!
    fireEvent.drop(day1, { dataTransfer });
    expect(screen.queryByTestId('queue-order-11')).not.toBeInTheDocument();
    expect(screen.getByTestId('order-chip-11')).toHaveTextContent('Waitlist Walt');
    expect(screen.getByTestId('day-metrics-2026-11-24')).toHaveTextContent('Can Sell21dozens');

    // Resolve server request and ensure settled state stays clean
    slotGate.resolve?.();
    await waitFor(() => {
      expect(screen.getByTestId('order-chip-11')).toBeInTheDocument();
    });
  });

  it('shows Pull from Odoo and Publish to Website side by side on the calendar toolbar and publishes with force', async () => {
    const user = userEvent.setup();
    const ws = makeBaseWorkspace({
      githubPublishStatus: {
        tokenConfigured: true,
        tokenSource: 'env',
        mode: 'auto',
        repo: 'myfarm/public-availability',
        branch: 'main',
        filePath: 'availability.json',
        interval: '1h',
        idleMinutes: 15,
        publicUrl: 'https://myfarm.github.io/public-availability/availability.json',
        lastPublishedAt: '2026-11-23T08:00:00.000Z',
        lastEditedAt: '2026-11-23T10:15:00.000Z',
        hasUnpublishedEdits: true,
        lastPublishedHash: 'abc123',
        lastPublishStatus: 'success',
        lastPublishError: null,
      },
    });

    const publishBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input === './api/snippet/github/publish') {
          publishBodies.push(JSON.parse(String(init?.body ?? '{}')));
          ws.githubPublishStatus = {
            ...ws.githubPublishStatus!,
            lastPublishedAt: '2026-11-23T10:20:00.000Z',
            hasUnpublishedEdits: false,
          };
          return new Response(
            JSON.stringify({
              ok: true,
              skipped: false,
              changed: true,
              message: 'Published live availability to GitHub Pages.',
              publicUrl: 'https://myfarm.github.io/public-availability/availability.json',
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    render(<App />);

    const pullBtn = await screen.findByTestId('sync-now-btn');
    const publishBtn = screen.getByTestId('publish-availability-btn');

    expect(pullBtn).toHaveTextContent('Pull from Odoo');
    expect(publishBtn).toHaveTextContent('Publish to Website');
    expect(publishBtn).toHaveAttribute('data-pending-edits', 'true');
    expect(publishBtn).not.toBeDisabled();

    await user.click(publishBtn);

    await waitFor(() => {
      expect(publishBodies).toEqual([{ force: true }]);
    });
    await waitFor(() => {
      expect(screen.getByTestId('publish-availability-btn')).not.toHaveAttribute(
        'data-pending-edits'
      );
    });
  });

  it('matches a cancelled Odoo waitlist quotation to a newly arrived replacement quotation via side-by-side review modal and shows the full Odoo chain in the drawer', async () => {
    const user = userEvent.setup();
    const cancelledWaitlistOrder = {
      id: 51,
      source: 'odoo' as const,
      status: 'pre_approved' as const,
      timingType: 'asap' as const,
      requestedDate: null,
      slottedDate: '2026-11-24',
      isLocked: false,
      customerName: 'Sarah Miller',
      customerNameOverridden: false,
      customerEmail: 'sarah@example.com',
      customerPhone: '555-3333',
      pickupChannelId: 1,
      freeTextPickup: null,
      notes: 'Waitlist request',
      preApprovedAt: '2026-11-23T15:00:00Z',
      standingOrderId: null,
      standingOccurrenceDate: null,
      odooQuotationId: 100,
      odooQuotationName: 'S00100',
      odooPartnerId: 801,
      odooCreatedAtLocal: '2026-11-23 09:00:00',
      odooRawNotes: 'Waitlist request',
      odooRawLines: ['2 × Standard Eggs'],
      odooUpdatedAfterSlot: false,
      odooMissingFlagged: true,
      odooSuggestedConfirmed: null,
      mergedOdooNames: [] as string[],
      dismissedDuplicateOrderIds: [] as number[],
      waitlistSortOrder: null,
      createdAt: '2026-11-23T14:00:00Z',
      updatedAt: '2026-11-23T15:00:00Z',
      items: [{ trackedItemId: 1, quantity: 2 }],
      chatter: [],
    };
    const newReplacementQuotation = {
      ...cancelledWaitlistOrder,
      id: 52,
      status: 'waitlist' as const,
      slottedDate: null,
      notes: 'Storefront Order #5542',
      preApprovedAt: null,
      odooQuotationId: 105,
      odooQuotationName: 'S00105',
      odooCreatedAtLocal: '2026-11-24 10:00:00',
      odooRawNotes: 'Storefront Order #5542',
      odooRawLines: ['3 × Standard Eggs'],
      odooMissingFlagged: false,
      items: [{ trackedItemId: 1, quantity: 3 }],
    };

    const ws = makeBaseWorkspace();
    ws.orders = [...ws.orders, cancelledWaitlistOrder, newReplacementQuotation];
    ws.reconciliationOrders = [cancelledWaitlistOrder];

    const mergePayloads: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input === './api/orders/51/merge') {
          const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          mergePayloads.push({ url: input, body: parsed });
          const chained = {
            ...cancelledWaitlistOrder,
            odooQuotationId: 105,
            odooQuotationName: 'S00105',
            mergedOdooNames: ['S00100'],
            odooMissingFlagged: false,
            items: [{ trackedItemId: 1, quantity: 3 }],
          };
          ws.orders = ws.orders
            .filter((o) => o.id !== 52)
            .map((o) => (o.id === 51 ? chained : o));
          ws.reconciliationOrders = [];
          return new Response(JSON.stringify({ order: chained, mergedOrderId: 52 }), {
            status: 200,
          });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    render(<App />);

    const banner = await screen.findByTestId('reconciliation-banner');
    expect(banner).toHaveTextContent('Cancelled / Removed in Odoo');
    expect(banner).not.toHaveTextContent('Confirm paid');
    expect(banner).toHaveTextContent('Matches S00105');

    const replaceBtn = screen.getByTestId('reconcile-replace-51');
    expect(replaceBtn).toHaveTextContent('Review & Match S00105');

    await user.click(replaceBtn);

    // Clicking Review & Match opens the side-by-side comparison modal without mutating yet
    const modal = await screen.findByTestId('order-merge-modal');
    expect(mergePayloads).toHaveLength(0);
    expect(screen.getByTestId('merge-target-card')).toHaveTextContent('S00100');
    expect(screen.getByTestId('merge-target-card')).toHaveTextContent('Cancelled Pre-Order');
    expect(screen.getByTestId('merge-source-card')).toHaveTextContent('S00105');
    expect(screen.getByTestId('merge-source-card')).toHaveTextContent('Actual Replacement Order');
    expect(screen.getByTestId('merge-result-summary')).toHaveTextContent('3 dozens Standard Eggs');
    expect(screen.getByTestId('merge-result-summary')).toHaveTextContent('S00100');
    expect(screen.getByTestId('merge-result-summary')).toHaveTextContent('S00105');
    expect(modal).toBeInTheDocument();

    await user.click(screen.getByTestId('confirm-merge-orders-btn'));

    await waitFor(() => {
      expect(mergePayloads).toEqual([
        {
          url: './api/orders/51/merge',
          body: {
            sourceOrderId: 52,
            itemStrategy: 'use_source',
            keepDate: '2026-11-24',
          },
        },
      ]);
    });

    await waitFor(() => {
      expect(screen.queryByTestId('order-merge-modal')).not.toBeInTheDocument();
      expect(screen.queryByTestId('reconciliation-banner')).not.toBeInTheDocument();
    });

    // Open the chained order on the calendar and verify full chain S00100 -> S00105 is displayed
    await user.click(screen.getByTestId('order-chip-51'));
    const chainBadge = await screen.findByTestId('order-merged-refs');
    expect(chainBadge).toHaveTextContent('Chain: S00100 → S00105');
  });

  it('places Items at the top of OrderDetailDrawer, keeps general Notes separate from Odoo Order Details, and expands availability inline without nested scroll', async () => {
    const user = userEvent.setup();
    const ws = makeBaseWorkspace();
    ws.orders = [
      {
        ...ws.orders[0],
        id: 77,
        source: 'odoo',
        status: 'slotted',
        slottedDate: '2026-11-23',
        customerName: 'Clara Hens',
        odooQuotationId: 770,
        odooQuotationName: 'S00770',
        notes: 'Odoo web form submission: 2 doz eggs for Farm Pickup',
        odooRawNotes: 'Odoo web form submission: 2 doz eggs for Farm Pickup',
        odooRawLines: ['Standard Chicken Eggs x 2'],
      },
    ];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    render(<App />);

    await user.click(await screen.findByTestId('order-chip-77'));
    const itemsSection = await screen.findByTestId('order-items-section');
    const schedulerPanel = screen.getByTestId('order-scheduler-panel');

    // Items section appears BEFORE Pickup & Schedule in DOM order
    expect(
      itemsSection.compareDocumentPosition(schedulerPanel) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    // General Notes field stays empty (does NOT duplicate Odoo Order Details), while Odoo Order Details renders separately
    const notesInput = screen.getByTestId('order-notes-input') as HTMLTextAreaElement;
    expect(notesInput.value).toBe('');
    expect(screen.getByTestId('order-odoo-raw-section')).toHaveTextContent(
      'Odoo web form submission: 2 doz eggs for Farm Pickup'
    );

    // Date availability picker starts collapsed and expands inline without overflow-y-auto (no scroll-in-scroll)
    expect(screen.queryByTestId('slot-availability-list')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('toggle-availability-picker-btn'));
    const slotList = screen.getByTestId('slot-availability-list');
    expect(slotList).toBeInTheDocument();
    expect(slotList.className).not.toContain('overflow-y-auto');
  });

  it('lets users set Ignored Off-Season Date Ranges to Ignore completely (clearing already-imported Odoo orders)', async () => {
    const user = userEvent.setup();
    const ws = makeBaseWorkspace();
    ws.settings.odooIgnoredDateRanges = [
      {
        id: 'existing-range-1',
        startDate: '2025-01-01',
        endDate: '2025-03-31',
        label: 'Winter 2025',
        ignoreExisting: false,
      },
    ];

    const savedSettingPatches: Array<Record<string, unknown>> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input === './api/settings' && init?.method === 'PUT') {
          const parsed = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
          savedSettingPatches.push(parsed);
          if (Array.isArray(parsed.odooIgnoredDateRanges)) {
            ws.settings.odooIgnoredDateRanges = parsed.odooIgnoredDateRanges as typeof ws.settings.odooIgnoredDateRanges;
          }
          return new Response(
            JSON.stringify({
              settings: ws.settings,
              odooStatus: ws.odooStatus,
              removedIgnoredOrdersCount: 5,
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    render(<App />);

    await user.click(await screen.findByTestId('nav-settings'));
    await user.click(await screen.findByTestId('settings-tab-odoo'));

    // Existing range starts as "New imports only" with 1-click "Ignore Existing Too" button
    const existingRow = await screen.findByTestId('ignored-range-row-existing-range-1');
    expect(existingRow).toHaveTextContent('New imports only');
    await user.click(screen.getByTestId('toggle-ignored-range-mode-existing-range-1'));

    await waitFor(() => {
      expect(savedSettingPatches).toHaveLength(1);
      const ranges = savedSettingPatches[0].odooIgnoredDateRanges as Array<{
        id: string;
        ignoreExisting?: boolean;
      }>;
      expect(ranges.find((r) => r.id === 'existing-range-1')?.ignoreExisting).toBe(true);
    });
    expect(screen.getByTestId('ignored-range-row-existing-range-1')).toHaveTextContent(
      'Ignore completely'
    );

    // Add a new range with the "Ignore completely" checkbox checked
    await user.type(screen.getByTestId('ignored-range-start-input'), '2025-07-01');
    await user.type(screen.getByTestId('ignored-range-end-input'), '2025-08-31');
    await user.type(screen.getByTestId('ignored-range-label-input'), 'Summer 2025');
    await user.click(screen.getByTestId('ignored-range-complete-checkbox'));
    await user.click(screen.getByTestId('add-ignored-range-btn'));

    await waitFor(() => {
      expect(savedSettingPatches).toHaveLength(2);
      const ranges = savedSettingPatches[1].odooIgnoredDateRanges as Array<{
        startDate: string;
        endDate: string;
        label?: string;
        ignoreExisting?: boolean;
      }>;
      expect(ranges).toContainEqual(
        expect.objectContaining({
          startDate: '2025-07-01',
          endDate: '2025-08-31',
          label: 'Summer 2025',
          ignoreExisting: true,
        })
      );
    });
  });

  it('starts Sandbox Mode from Settings > Backup & Restore, displays global top banner across tabs, disables live publish/backups, and returns to live DB on exit', async () => {
    const user = userEvent.setup();
    const ws = makeBaseWorkspace({
      githubPublishStatus: {
        tokenConfigured: true,
        tokenSource: 'ha_options',
        repo: 'myfarm/avail',
        branch: 'main',
        filePath: 'availability.json',
        publicUrl: 'https://myfarm.github.io/avail/availability.json',
        mode: 'manual',
        interval: '30m',
        lastPublishedAt: null,
        lastPublishStatus: 'never',
        lastPublishError: null,
        lastPublishedHash: null,
      },
      sandboxStatus: {
        active: false,
        startedAt: null,
        snapshotFilename: null,
      },
    });

    const backupsList: Array<{
      filename: string;
      trigger: 'manual' | 'pre-sandbox';
      sizeBytes: number;
      createdAt: string;
    }> = [
      {
        filename: 'manual-20261124-120000-000.db',
        trigger: 'manual',
        sizeBytes: 4096,
        createdAt: '2026-11-24T12:00:00.000Z',
      },
    ];
    let enterCalls = 0;
    let exitCalls = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input === './api/backups' && (!init?.method || init.method === 'GET')) {
          return new Response(JSON.stringify(backupsList), { status: 200 });
        }
        if (input === './api/sandbox/enter' && init?.method === 'POST') {
          enterCalls += 1;
          const snapshot = {
            filename: 'pre-sandbox-20261125-100000-000.db',
            trigger: 'pre-sandbox' as const,
            sizeBytes: 4096,
            createdAt: '2026-11-25T10:00:00.000Z',
          };
          backupsList.unshift(snapshot);
          ws.sandboxStatus = {
            active: true,
            startedAt: '2026-11-25T10:00:00.000Z',
            snapshotFilename: snapshot.filename,
          };
          return new Response(
            JSON.stringify({ sandboxStatus: ws.sandboxStatus, backup: snapshot }),
            { status: 201 }
          );
        }
        if (input === './api/sandbox/exit' && init?.method === 'POST') {
          exitCalls += 1;
          ws.sandboxStatus = {
            active: false,
            startedAt: null,
            snapshotFilename: null,
          };
          return new Response(JSON.stringify({ sandboxStatus: ws.sandboxStatus }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    render(<App />);

    // Initially live — no sandbox banner
    await screen.findByTestId('nav-settings');
    expect(screen.queryByTestId('sandbox-mode-banner')).not.toBeInTheDocument();

    // Navigate to Settings -> Backup & Restore and enter Sandbox Mode
    await user.click(screen.getByTestId('nav-settings'));
    await user.click(await screen.findByTestId('settings-tab-backups'));
    expect(await screen.findByTestId('sandbox-mode-card')).toBeInTheDocument();

    await user.click(screen.getByTestId('enter-sandbox-btn'));

    // Global top banner appears immediately & live backup creation is disabled
    const banner = await screen.findByTestId('sandbox-mode-banner');
    expect(banner).toHaveTextContent(/sandbox mode/i);
    expect(banner).toHaveTextContent(/not permanent/i);
    expect(enterCalls).toBe(1);
    expect(screen.getByTestId('create-backup-now-btn')).toBeDisabled();

    // Navigating to Calendar keeps the global top banner visible and disables live website publishing
    await user.click(screen.getByTestId('nav-calendar'));
    expect(screen.getByTestId('sandbox-mode-banner')).toBeInTheDocument();
    expect(await screen.findByTestId('publish-availability-btn')).toBeDisabled();

    // Exiting Sandbox Mode via the top banner restores live DB and removes the banner
    await user.click(screen.getByTestId('exit-sandbox-btn'));
    await waitFor(() => {
      expect(exitCalls).toBe(1);
      expect(screen.queryByTestId('sandbox-mode-banner')).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('publish-availability-btn')).not.toBeDisabled();
  });

  it('supports Self Consumption and Walk-Up / Market consumption on daily egg numbers with live preview, saving without override warning, and calendar badges', async () => {
    const user = userEvent.setup();
    const ws = makeBaseWorkspace();
    ws.days[1].byItem[1].startingBalance = 20;
    ws.days[1].byItem[1].expectedStartingBalance = 20;
    ws.days[1].byItem[1].slottedQty = 4;
    ws.days[1].byItem[1].selfConsumption = 0;
    ws.days[1].byItem[1].walkUpConsumption = 0;
    ws.days[1].byItem[1].endingBalance = 16;
    ws.days[1].byItem[1].estProduced = 10;
    ws.days[1].byItem[1].expectedProduced = 10;
    ws.days[1].byItem[1].nextDayStarting = 26;
    ws.days[1].byItem[1].expectedNextDayStarting = 26;
    ws.days[1].byItem[1].effectiveBuffer = 4;
    ws.days[1].byItem[1].rawSellableOpen = 12;
    ws.days[1].byItem[1].sellableOpen = 12;

    const supplyUpdates: Array<{ url: string; body: Record<string, unknown> }> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input.startsWith('./api/supply/') && init?.method === 'PUT') {
          const parsed = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
          supplyUpdates.push({ url: input, body: parsed });
          const sc = Number(parsed.selfConsumption ?? 0);
          const wu = Number(parsed.walkUpConsumption ?? 0);
          ws.days[1].byItem[1] = {
            ...ws.days[1].byItem[1],
            selfConsumption: sc,
            walkUpConsumption: wu,
            endingBalance: 20 - 4 - sc - wu,
            nextDayStarting: 20 - 4 - sc - wu + 10,
            sellableOpen: 20 - 4 - sc - wu - 4,
            rawSellableOpen: 20 - 4 - sc - wu - 4,
          };
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    render(<App />);

    // Open Tuesday (future day, 2026-11-24) DayDetailDrawer
    await user.click(await screen.findByTestId('day-header-2026-11-24'));
    expect(await screen.findByTestId('day-detail-drawer')).toBeInTheDocument();
    expect(screen.getByTestId('day-remaining-before-harvest')).toHaveTextContent('16');
    expect(screen.getByTestId('day-tomorrow-starting')).toHaveTextContent('26 dozens');

    // Enter 3 dozens for Self Consumption -> live numbers immediately recalculate
    const selfInput = screen.getByTestId('day-self-consumption-input');
    await user.type(selfInput, '3');
    expect(screen.getByTestId('day-remaining-before-harvest')).toHaveTextContent('13');
    expect(screen.getByTestId('day-eod-expected')).toHaveTextContent('23');
    expect(screen.getByTestId('day-tomorrow-starting')).toHaveTextContent('23 dozens');

    // Enter 4 dozens for Walk-Up / Market consumption right below Self Consumption -> live numbers recalculate further
    const walkUpInput = screen.getByTestId('day-walk-up-consumption-input');
    await user.type(walkUpInput, '4');
    expect(screen.getByTestId('day-remaining-before-harvest')).toHaveTextContent('9');
    expect(screen.getByTestId('day-eod-expected')).toHaveTextContent('19');
    expect(screen.getByTestId('day-tomorrow-starting')).toHaveTextContent('19 dozens');

    // Saving Self / Walk-Up Consumption on a non-today date should NOT trigger the morning/EOD override confirmation modal
    await user.click(screen.getByTestId('day-save-btn'));
    expect(screen.queryByTestId('non-today-override-modal')).not.toBeInTheDocument();

    await waitFor(() => {
      expect(supplyUpdates).toHaveLength(1);
      expect(supplyUpdates[0].url).toBe('./api/supply/1/2026-11-24');
      expect(supplyUpdates[0].body.selfConsumption).toBe(3);
      expect(supplyUpdates[0].body.walkUpConsumption).toBe(4);
    });

    // Calendar cell now shows both compact Self -3 and Walk-Up -4 lines
    expect(await screen.findByTestId('day-self-consumption-2026-11-24')).toHaveTextContent('Self-3');
    expect(await screen.findByTestId('day-walk-up-consumption-2026-11-24')).toHaveTextContent('Walk-Up-4');
  });

  it('inserts new name/date template variables with live preview in Settings and shows email, phone copy buttons, and mailto link in PreApprovalModal', async () => {
    const user = userEvent.setup();
    const ws = makeBaseWorkspace();
    ws.orders[0] = {
      ...ws.orders[0],
      id: 10,
      customerName: 'Alice Farmhand',
      customerEmail: 'alice@example.com',
      customerPhone: '555-867-5309',
      slottedDate: '2026-11-23',
      odooQuotationName: 'S00501',
    };
    ws.settings.preApprovalTemplates = [
      {
        id: 'default-email',
        name: 'Default Email',
        format: 'html',
        body: 'Hi {{first_name}}, your {{items_summary}} is ready for {{date_short}}!',
        isDefault: true,
        channelIds: [],
        itemIds: [],
      },
    ];

    const writeMock = vi.fn().mockResolvedValue(undefined);
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    const origClipboard = navigator.clipboard;
    const origClipboardItem = (globalThis as { ClipboardItem?: unknown }).ClipboardItem;
    const capturedClipboardPayloads: Array<Record<string, Blob>> = [];
    class MockClipboardItem {
      items: Record<string, Blob>;
      constructor(items: Record<string, Blob>) {
        this.items = items;
        capturedClipboardPayloads.push(items);
      }
    }
    Object.defineProperty(globalThis, 'ClipboardItem', {
      configurable: true,
      value: MockClipboardItem,
    });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        write: writeMock,
        writeText: writeTextMock,
      },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input === './api/orders/10/pre-approve' && init?.method === 'POST') {
          const updated = { ...ws.orders[0], status: 'pre_approved' as const };
          ws.orders[0] = updated;
          return new Response(
            JSON.stringify({
              order: updated,
              selectedTemplateId: 'default-email',
              message:
                'Hi Alice, your 2 dozens Standard Eggs is ready for Mon, Nov 23! Order at <a href="https://botlfarm.com/shop">BOTL Farm Store</a>.',
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    try {
      render(<App />);

      // 1. Settings -> Templates shows new variable chips & updates live sample preview
      await user.click(await screen.findByTestId('nav-settings'));
      await user.click(await screen.findByTestId('settings-tab-templates'));

      const preview = await screen.findByTestId('settings-template-preview');
      expect(preview).toHaveTextContent('Hi Alex, your 2 dozens Standard Eggs is ready for Sat, Nov 28!');

      await user.click(screen.getByTestId('template-var-last_name'));
      await user.click(screen.getByTestId('template-var-weekday'));
      expect(screen.getByTestId('settings-template-textarea')).toHaveValue(
        'Hi {{first_name}}, your {{items_summary}} is ready for {{date_short}}! {{last_name}} {{weekday}}'
      );
      expect(screen.getByTestId('settings-template-preview')).toHaveTextContent('Rivera Saturday');

      // 2. Return to Calendar, open order 10, click Pre-Approve -> verify Email, Phone, Copy buttons & mailto link
      await user.click(screen.getByTestId('nav-calendar'));
      await user.click(await screen.findByTestId('order-chip-10'));
      await user.click(await screen.findByTestId('order-pre-approve-btn'));

      expect(await screen.findByTestId('pre-approval-modal')).toBeInTheDocument();
      expect(screen.getByTestId('pre-approval-customer-email')).toHaveTextContent('alice@example.com');
      expect(screen.getByTestId('pre-approval-customer-phone')).toHaveTextContent('555-867-5309');

      // Direct copy buttons copy email & phone cleanly
      await user.click(screen.getByTestId('pre-approval-copy-email-btn'));
      expect(writeTextMock).toHaveBeenCalledWith('alice@example.com');

      await user.click(screen.getByTestId('pre-approval-copy-phone-btn'));
      expect(writeTextMock).toHaveBeenCalledWith('555-867-5309');

      // Mailto link opens in a new tab with clean plain-text body (no raw HTML tags)
      const mailtoLink = screen.getByTestId('pre-approval-mailto-link');
      expect(mailtoLink).toHaveAttribute('target', '_blank');
      expect(mailtoLink).toHaveAttribute('rel', 'noopener noreferrer');
      const href = mailtoLink.getAttribute('href') ?? '';
      expect(href.startsWith('mailto:alice@example.com?subject=')).toBe(true);
      const decodedHref = decodeURIComponent(href);
      expect(decodedHref).toContain('Order Pre-Approved — Mon, Nov 23 (S00501)');
      expect(decodedHref).toContain(
        'Hi Alice, your 2 dozens Standard Eggs is ready for Mon, Nov 23! Order at BOTL Farm Store (https://botlfarm.com/shop).'
      );
      expect(decodedHref).not.toContain('<a href=');

      // Single click on Open in Email also copies clickable-link HTML version to clipboard and shows confirmation hint
      await user.click(mailtoLink);
      expect(writeMock).toHaveBeenCalledTimes(1);
      expect(capturedClipboardPayloads).toHaveLength(1);
      const htmlBlobText = await capturedClipboardPayloads[0]['text/html'].text();
      expect(htmlBlobText).toContain(
        '<a href="https://botlfarm.com/shop" target="_blank" rel="noopener noreferrer">BOTL Farm Store</a>'
      );
      expect(await screen.findByTestId('pre-approval-mailto-copied-hint')).toHaveTextContent(
        /clickable-link version copied to clipboard/i
      );
    } finally {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: origClipboard,
      });
      Object.defineProperty(globalThis, 'ClipboardItem', {
        configurable: true,
        value: origClipboardItem,
      });
    }
  });

  it('previews a backup in read-only mode with a persistent top banner, disables mutations across views/drawers, and supports Exit Preview & Restore This Backup', async () => {
    const user = userEvent.setup();
    const liveWs = makeBaseWorkspace({
      odooStatus: {
        configured: true,
        source: 'env',
        urlHost: 'farm.odoo.com',
        database: 'farm_db',
      },
      githubPublishStatus: {
        tokenConfigured: true,
        tokenSource: 'ha_options',
        repo: 'myfarm/avail',
        branch: 'main',
        filePath: 'availability.json',
        publicUrl: 'https://myfarm.github.io/avail/availability.json',
        mode: 'manual',
        interval: '30m',
        lastPublishedAt: null,
        lastPublishStatus: 'never',
        lastPublishError: null,
        lastPublishedHash: null,
      },
    });
    liveWs.orders[0] = { ...liveWs.orders[0], id: 10, customerName: 'Live Sally' };

    const backupFile = 'manual-20261124-120000-000.db';
    const previewWs = makeBaseWorkspace({
      odooStatus: liveWs.odooStatus,
      githubPublishStatus: liveWs.githubPublishStatus,
      backupPreviewStatus: {
        active: true,
        filename: backupFile,
        startedAt: '2026-11-25T10:00:00.000Z',
        backupCreatedAt: '2026-11-24T12:00:00.000Z',
      },
    });
    previewWs.orders[0] = { ...previewWs.orders[0], id: 10, customerName: 'Backup Betty' };

    const backupsList = [
      {
        filename: backupFile,
        trigger: 'manual' as const,
        sizeBytes: 4096,
        createdAt: '2026-11-24T12:00:00.000Z',
      },
    ];

    let isPreviewing = false;
    let enterCount = 0;
    let exitCount = 0;
    let restoreCount = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(isPreviewing ? previewWs : liveWs), { status: 200 });
        }
        if (input === './api/backups' && (!init?.method || init.method === 'GET')) {
          return new Response(JSON.stringify(backupsList), { status: 200 });
        }
        if (input === './api/backups/preview/enter' && init?.method === 'POST') {
          enterCount += 1;
          isPreviewing = true;
          return new Response(
            JSON.stringify({ backupPreviewStatus: previewWs.backupPreviewStatus }),
            { status: 200 }
          );
        }
        if (input === './api/backups/preview/exit' && init?.method === 'POST') {
          exitCount += 1;
          isPreviewing = false;
          return new Response(
            JSON.stringify({
              backupPreviewStatus: {
                active: false,
                filename: null,
                startedAt: null,
                backupCreatedAt: null,
              },
            }),
            { status: 200 }
          );
        }
        if (input === './api/backups/preview/restore' && init?.method === 'POST') {
          restoreCount += 1;
          isPreviewing = false;
          liveWs.orders[0] = { ...liveWs.orders[0], customerName: 'Backup Betty' };
          return new Response(
            JSON.stringify({
              ok: true,
              restoredFrom: backupFile,
              safetySnapshot: {
                filename: 'pre-restore-20261125-100500-000.db',
                trigger: 'pre-restore',
                sizeBytes: 4096,
                createdAt: '2026-11-25T10:05:00.000Z',
              },
              backupPreviewStatus: {
                active: false,
                filename: null,
                startedAt: null,
                backupCreatedAt: null,
              },
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    render(<App />);

    // Live order is shown initially and no preview banner exists
    expect(await screen.findByTestId('order-chip-10')).toHaveTextContent('Live Sally');
    expect(screen.queryByTestId('backup-preview-banner')).not.toBeInTheDocument();

    // Navigate to Settings -> Backup & Restore and click Preview on the snapshot
    await user.click(screen.getByTestId('nav-settings'));
    await user.click(await screen.findByTestId('settings-tab-backups'));
    await user.click(await screen.findByTestId(`backup-preview-${backupFile}`));

    // App switches to Calendar showing backup snapshot data & global Read-Only Backup Preview banner
    const banner = await screen.findByTestId('backup-preview-banner');
    expect(banner).toHaveTextContent(/read-only backup preview/i);
    expect(banner).toHaveTextContent(backupFile);
    expect(banner).toHaveTextContent(/no changes can be made/i);
    expect(enterCount).toBe(1);
    expect(await screen.findByTestId('order-chip-10')).toHaveTextContent('Backup Betty');

    // Mutation controls across TopBar & Calendar toolbar are disabled
    expect(screen.getByTestId('quick-add-order-btn')).toBeDisabled();
    expect(screen.getByTestId('sync-now-btn')).toBeDisabled();
    expect(screen.getByTestId('publish-availability-btn')).toBeDisabled();
    expect(screen.getByTestId('auto-slot-asap-btn')).toBeDisabled();
    expect(screen.getByTestId('checkpoint-menu-btn')).toBeDisabled();

    // Inspection still works: open DayDetailDrawer & verify Save Day is disabled
    await user.click(screen.getByTestId('day-header-2026-11-23'));
    expect(await screen.findByTestId('day-detail-drawer')).toBeInTheDocument();
    expect(screen.getByTestId('day-save-btn')).toBeDisabled();
    await user.click(screen.getByTestId('close-day-drawer-btn'));

    // Open OrderDetailDrawer & verify Save Changes is disabled
    await user.click(screen.getByTestId('order-chip-10'));
    expect(await screen.findByTestId('order-detail-drawer')).toBeInTheDocument();
    expect(screen.getByTestId('order-save-btn')).toBeDisabled();
    await user.click(screen.getByTestId('close-order-drawer-btn'));

    // Checking Settings -> Backup & Restore shows active Previewing badge & disables Sandbox/Create Snapshot
    await user.click(screen.getByTestId('nav-settings'));
    await user.click(await screen.findByTestId('settings-tab-backups'));
    expect(await screen.findByTestId(`backup-previewing-badge-${backupFile}`)).toBeInTheDocument();
    expect(screen.getByTestId('enter-sandbox-btn')).toBeDisabled();
    expect(screen.getByTestId('create-backup-now-btn')).toBeDisabled();

    // Exit Preview via the top banner returns to live DB and re-enables actions
    await user.click(screen.getByTestId('exit-backup-preview-btn'));
    await waitFor(() => {
      expect(exitCount).toBe(1);
      expect(screen.queryByTestId('backup-preview-banner')).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('quick-add-order-btn')).not.toBeDisabled();

    // Re-enter preview and restore directly from the top banner (2-step confirmation)
    await user.click(await screen.findByTestId(`backup-preview-${backupFile}`));
    expect(await screen.findByTestId('backup-preview-banner')).toBeInTheDocument();

    await user.click(screen.getByTestId('preview-restore-backup-btn'));
    await user.click(await screen.findByTestId('preview-confirm-restore-btn'));

    await waitFor(() => {
      expect(restoreCount).toBe(1);
      expect(screen.queryByTestId('backup-preview-banner')).not.toBeInTheDocument();
    });
    expect(await screen.findByTestId('order-chip-10')).toHaveTextContent('Backup Betty');
  });

  it('prompts Confirm, Bump, and Return to Waitlist for past-date & expired-hold orders and exposes hold cutoff variables in template settings', async () => {
    const user = userEvent.setup();
    const ws = makeBaseWorkspace();
    ws.today = '2026-11-24';

    const pastOrder = {
      ...ws.orders[0],
      id: 40,
      customerName: 'Past Paula',
      status: 'pre_approved' as const,
      slottedDate: '2026-11-23',
      preApprovedAt: '2026-11-22T12:00:00Z',
    };
    const expiredHoldOrder = {
      ...ws.orders[0],
      id: 41,
      customerName: 'Hold Hannah',
      status: 'pre_approved' as const,
      slottedDate: '2026-11-25',
      preApprovedAt: '2026-11-21T12:00:00Z',
    };
    ws.orders = [pastOrder, expiredHoldOrder];
    ws.overdueOrders = [pastOrder];
    ws.expiredHoldOrders = [expiredHoldOrder];
    ws.settings.publicSnippetCutoffRules = [
      {
        id: 'cutoff-1day',
        enabled: true,
        mode: 'days_before',
        daysBefore: 1,
        cutoffWeekday: 5,
        cutoffTime: '16:00',
        pickupWeekdays: [],
      },
    ];
    ws.settings.preApprovalTemplates = [
      {
        id: 'default',
        name: 'Default',
        format: 'html',
        body: 'Hi {{first_name}}!',
        channelIds: [],
        itemIds: [],
        isDefault: true,
      },
    ];

    const confirmedIds: number[] = [];
    const bumpedCalls: Array<{ id: number; date?: string }> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input === './api/orders/40' && init?.method === 'PUT') {
          const body = JSON.parse(String(init.body ?? '{}')) as { status?: string };
          if (body.status === 'confirmed') {
            confirmedIds.push(40);
            ws.overdueOrders = [];
            ws.orders = ws.orders.map((o) => (o.id === 40 ? { ...o, status: 'confirmed' } : o));
          }
          return new Response(JSON.stringify(ws.orders[0]), { status: 200 });
        }
        if (input === './api/orders/41/bump' && init?.method === 'POST') {
          const body = JSON.parse(String(init.body ?? '{}')) as { date?: string };
          bumpedCalls.push({ id: 41, date: body.date });
          ws.expiredHoldOrders = [];
          ws.orders = ws.orders.map((o) =>
            o.id === 41 ? { ...o, slottedDate: body.date ?? '2026-11-26' } : o
          );
          return new Response(
            JSON.stringify({
              order: ws.orders.find((o) => o.id === 41),
              previousDate: '2026-11-25',
              bumpedToDate: body.date ?? '2026-11-26',
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    render(<App />);

    // Both past-date and expired-hold orders appear in the Needs Attention banner
    const banner = await screen.findByTestId('overdue-banner');
    expect(banner).toHaveTextContent('Past Paula');
    expect(banner).toHaveTextContent('Hold Hannah');
    expect(screen.getByTestId('overdue-bump-40')).toHaveTextContent(/Today \(Tue, Nov 24\)/);
    expect(screen.getByTestId('overdue-bump-41')).toHaveTextContent(/Thu, Nov 26/);

    // Click Mark Confirmed on Past Paula
    await user.click(screen.getByTestId('overdue-confirm-40'));
    await waitFor(() => {
      expect(confirmedIds).toEqual([40]);
      expect(screen.queryByTestId('overdue-order-40')).not.toBeInTheDocument();
    });

    // Click Bump on Hold Hannah -> moves to Thu, Nov 26 and clears banner
    await user.click(screen.getByTestId('overdue-bump-41'));
    await waitFor(() => {
      expect(bumpedCalls).toEqual([{ id: 41, date: '2026-11-26' }]);
      expect(screen.queryByTestId('overdue-banner')).not.toBeInTheDocument();
    });

    // Navigate to Settings -> Message Templates and insert combined Deadline + Hold cutoff variables
    await user.click(screen.getByTestId('nav-settings'));
    await user.click(await screen.findByTestId('settings-tab-templates'));
    await user.click(await screen.findByTestId('template-var-place_order_by'));
    await user.click(screen.getByTestId('template-var-place_order_by_date'));
    await user.click(screen.getByTestId('template-var-place_order_by_time'));
    await user.click(screen.getByTestId('template-var-hold_cutoff'));
    await user.click(screen.getByTestId('template-var-hold_cutoff_by'));
    await user.click(screen.getByTestId('template-var-hold_cutoff_date'));

    expect(screen.getByTestId('settings-template-textarea')).toHaveValue(
      'Hi {{first_name}}! {{place_order_by}} {{place_order_by_date}} {{place_order_by_time}} {{hold_cutoff}} {{hold_cutoff_by}} {{hold_cutoff_date}}'
    );
    // 48h hold from Wed Nov 25 2:00 PM aligns to the 4:00 PM cutoff rule -> Fri, Nov 27 at 4:00 PM
    expect(screen.getByTestId('settings-template-preview')).toHaveTextContent(
      'Hi Alex! Fri, Nov 27 at 4:00 PM Fri, Nov 27 4:00 PM 48 hours Fri, Nov 27 at 4:00 PM Fri, Nov 27'
    );

    // Changing Hold Cutoff Hours to 24 updates the combined deadline immediately (Thu Nov 26 aligned to 4:00 PM cutoff)
    const holdInput = screen.getByTestId('settings-hold-hours-input');
    await user.clear(holdInput);
    await user.type(holdInput, '24');
    expect(screen.getByTestId('settings-template-preview')).toHaveTextContent(
      'Hi Alex! Thu, Nov 26 at 4:00 PM Thu, Nov 26 4:00 PM 24 hours Thu, Nov 26 at 4:00 PM Thu, Nov 26'
    );

    // Changing Hold Cutoff Hours to 72 caps the combined deadline at the pickup date's Public Order Cutoff (Fri, Nov 27 at 4:00 PM)
    await user.clear(holdInput);
    await user.type(holdInput, '72');
    expect(screen.getByTestId('settings-template-preview')).toHaveTextContent(
      'Hi Alex! Fri, Nov 27 at 4:00 PM Fri, Nov 27 4:00 PM 72 hours Fri, Nov 27 at 4:00 PM Fri, Nov 27'
    );

    // Public Order Cutoff variables reflect the configured Availability Snippet cutoff rule (1 day before at 4:00 PM)
    await user.click(screen.getByTestId('template-var-order_cutoff'));
    await user.click(screen.getByTestId('template-var-order_cutoff_date'));
    await user.click(screen.getByTestId('template-var-order_cutoff_time'));
    expect(screen.getByTestId('settings-template-textarea')).toHaveValue(
      'Hi {{first_name}}! {{place_order_by}} {{place_order_by_date}} {{place_order_by_time}} {{hold_cutoff}} {{hold_cutoff_by}} {{hold_cutoff_date}} {{order_cutoff}} {{order_cutoff_date}} {{order_cutoff_time}}'
    );
    expect(screen.getByTestId('settings-template-preview')).toHaveTextContent(
      'Hi Alex! Fri, Nov 27 at 4:00 PM Fri, Nov 27 4:00 PM 72 hours Fri, Nov 27 at 4:00 PM Fri, Nov 27 Fri, Nov 27 at 4:00 PM Fri, Nov 27 4:00 PM'
    );
  });

  it('sends valid JSON body on Settings backup restore, clarifies Previous DB snapshots, shows restore banner, and resets stale focusedItemId', async () => {
    const user = userEvent.setup();
    const initialWs = makeBaseWorkspace();
    const restoredWs = makeBaseWorkspace({
      items: [
        {
          ...initialWs.items[0],
          id: 99,
          name: 'Restored Pasture Eggs',
        },
      ],
      days: initialWs.days.map((d) => ({
        ...d,
        byItem: {
          99: {
            ...d.byItem[1],
            trackedItemId: 99,
          },
        },
      })),
      orders: [
        {
          ...initialWs.orders[0],
          id: 99,
          customerName: 'Restored Rebecca',
          items: [{ trackedItemId: 99, quantity: 4 }],
        },
      ],
    });

    const targetBackup = 'manual-2026-11-23T12-00-00-000Z.db';
    let restored = false;
    const backupsList = [
      {
        filename: targetBackup,
        trigger: 'manual',
        createdAt: '2026-11-23T12:00:00Z',
        sizeBytes: 2100000,
      },
    ];
    const restoreRequests: Array<{ url: string; body: unknown }> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(restored ? restoredWs : initialWs), { status: 200 });
        }
        if (input === './api/backups' && (!init?.method || init.method === 'GET')) {
          return new Response(JSON.stringify(backupsList), { status: 200 });
        }
        if (input === `./api/backups/${encodeURIComponent(targetBackup)}/restore` && init?.method === 'POST') {
          restoreRequests.push({ url: input, body: init.body });
          restored = true;
          backupsList.unshift({
            filename: 'pre-restore-2026-11-23T14-20-00-000Z.db',
            trigger: 'pre-restore',
            createdAt: '2026-11-23T14:20:00Z',
            sizeBytes: 135168,
          });
          return new Response(
            JSON.stringify({
              restoredFrom: targetBackup,
              safetySnapshot: backupsList[0],
              appliedVersions: [],
              itemsCount: 1,
              ordersCount: 1,
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    render(<App />);
    expect(await screen.findByTestId('order-chip-10')).toHaveTextContent('Clara Farmer');

    await user.click(screen.getByTestId('nav-settings'));
    await user.click(await screen.findByTestId('settings-tab-backups'));
    await user.click(await screen.findByTestId(`backup-restore-${targetBackup}`));
    await user.click(await screen.findByTestId(`backup-confirm-restore-${targetBackup}`));

    // Restore POST must include a valid JSON body ('{}') and display unmistakable confirmation banner
    await waitFor(() => {
      expect(restoreRequests).toHaveLength(1);
      expect(restoreRequests[0].body).toBe('{}');
    });

    const successBanner = await screen.findByTestId('backup-restore-success-banner');
    expect(successBanner).toHaveTextContent(targetBackup);
    expect(successBanner).toHaveTextContent('1 active item');
    expect(successBanner).toHaveTextContent('1 active order');
    expect(successBanner).toHaveTextContent('pre-restore-2026-11-23T14-20-00-000Z.db');

    // Newly created pre-restore snapshot is labeled clearly as Previous DB (before restore)
    expect(screen.getByText('Previous DB (before restore)')).toBeInTheDocument();

    // Clicking View Restored Calendar switches to Calendar and auto-recovers focusedItemId to restored item #99
    await user.click(screen.getByTestId('backup-restore-go-calendar-btn'));
    expect(await screen.findByTestId('order-chip-99')).toHaveTextContent('Restored Rebecca');
    expect(await screen.findByTestId('day-metrics-2026-11-23')).toBeInTheDocument();
  });

  it('presents cancelled pre-order and actual replacement order side by side, defaults to actual order date/items, and previews exact changes before approving', async () => {
    const user = userEvent.setup();
    const cancelledPreOrder = {
      id: 81,
      source: 'odoo' as const,
      status: 'pre_approved' as const,
      timingType: 'specific_date' as const,
      requestedDate: '2026-11-24',
      slottedDate: '2026-11-24',
      isLocked: false,
      customerName: 'Hannah Brooks',
      customerNameOverridden: false,
      customerEmail: 'hannah@example.com',
      customerPhone: '555-7171',
      pickupChannelId: 1,
      freeTextPickup: null,
      notes: 'Original Tuesday pre-order',
      preApprovedAt: '2026-11-22T15:00:00Z',
      standingOrderId: null,
      standingOccurrenceDate: null,
      odooQuotationId: 810,
      odooQuotationName: 'S00810',
      odooPartnerId: 901,
      odooCreatedAtLocal: '2026-11-22 10:00:00',
      odooRawNotes: 'Waitlist request for Tue',
      odooRawLines: ['2 × Standard Eggs'],
      odooUpdatedAfterSlot: false,
      odooMissingFlagged: true,
      odooSuggestedConfirmed: null,
      mergedOdooNames: [] as string[],
      dismissedDuplicateOrderIds: [] as number[],
      waitlistSortOrder: null,
      createdAt: '2026-11-22T15:00:00Z',
      updatedAt: '2026-11-22T15:00:00Z',
      items: [{ trackedItemId: 1, quantity: 2 }],
      chatter: [
        {
          id: 1,
          orderId: 81,
          odooMessageId: 8101,
          authorName: 'Farm Staff',
          bodyText: 'Pre-approved for Tuesday Nov 24',
          createdAtUtc: '2026-11-22T15:15:00Z',
          createdAtLocal: '2026-11-22 10:15:00',
          messageType: 'comment' as const,
          subtypeName: 'Note',
        },
      ],
    };

    const actualReplacementOrder = {
      ...cancelledPreOrder,
      id: 82,
      status: 'confirmed' as const,
      requestedDate: '2026-11-28',
      slottedDate: '2026-11-28',
      pickupChannelId: 2,
      notes: 'Customer placed actual storefront order for Saturday',
      preApprovedAt: null,
      odooQuotationId: 820,
      odooQuotationName: 'S00820',
      odooCreatedAtLocal: '2026-11-23 11:30:00',
      odooRawNotes: 'Paid Saturday Market pickup',
      odooRawLines: ['3 × Standard Eggs'],
      odooMissingFlagged: false,
      items: [{ trackedItemId: 1, quantity: 3 }],
      chatter: [
        {
          id: 2,
          orderId: 82,
          odooMessageId: 8201,
          authorName: 'Hannah Brooks',
          bodyText: 'Switched to Saturday pickup with an extra dozen',
          createdAtUtc: '2026-11-23T16:31:00Z',
          createdAtLocal: '2026-11-23 11:31:00',
          messageType: 'email' as const,
          subtypeName: 'Discussions',
        },
      ],
    };

    const ws = makeBaseWorkspace();
    ws.channels = [
      ...ws.channels,
      {
        id: 2,
        name: 'Saturday Farmers Market',
        allowedWeekdays: [6],
        colorToken: 'emerald',
        isActive: true,
        sortOrder: 1,
      },
    ];
    ws.orders = [...ws.orders, cancelledPreOrder, actualReplacementOrder];
    ws.reconciliationOrders = [cancelledPreOrder];

    const mergePayloads: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input === './api/orders/81/merge') {
          const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          mergePayloads.push({ url: input, body: parsed });
          const merged = {
            ...cancelledPreOrder,
            status: 'confirmed' as const,
            slottedDate: String(parsed.keepDate),
            pickupChannelId: 2,
            odooQuotationId: 820,
            odooQuotationName: 'S00820',
            mergedOdooNames: ['S00810'],
            odooMissingFlagged: false,
            items: [{ trackedItemId: 1, quantity: 3 }],
          };
          ws.orders = ws.orders.filter((o) => o.id !== 82).map((o) => (o.id === 81 ? merged : o));
          ws.reconciliationOrders = [];
          return new Response(JSON.stringify({ order: merged, mergedOrderId: 82 }), {
            status: 200,
          });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    render(<App />);

    const banner = await screen.findByTestId('reconciliation-banner');
    expect(banner).toHaveTextContent('Different dates');
    const reviewBtn = screen.getByTestId('reconcile-replace-81');
    expect(reviewBtn).toHaveTextContent('Review & Match S00820');
    await user.click(reviewBtn);

    // Side-by-side modal renders both orders with full details & chatter
    await screen.findByTestId('order-merge-modal');
    const targetCard = screen.getByTestId('merge-target-card');
    const sourceCard = screen.getByTestId('merge-source-card');
    expect(targetCard).toHaveTextContent('Cancelled Pre-Order');
    expect(targetCard).toHaveTextContent('S00810');
    expect(targetCard).toHaveTextContent('Tue, Nov 24');
    expect(targetCard).toHaveTextContent('Farm Store');
    expect(targetCard).toHaveTextContent('2 dozens Standard Eggs');
    expect(targetCard).toHaveTextContent('Pre-approved for Tuesday Nov 24');

    expect(sourceCard).toHaveTextContent('Actual Replacement Order');
    expect(sourceCard).toHaveTextContent('S00820');
    expect(sourceCard).toHaveTextContent('Sat, Nov 28');
    expect(sourceCard).toHaveTextContent('Saturday Farmers Market');
    expect(sourceCard).toHaveTextContent('3 dozens Standard Eggs');
    expect(sourceCard).toHaveTextContent('Switched to Saturday pickup with an extra dozen');

    // Actual replacement order date (Nov 28) is recommended and selected by default
    expect(screen.getByTestId('merge-date-source')).toHaveTextContent('Move to Nov 28');
    expect(screen.getByTestId('merge-date-source')).toHaveTextContent('Selected · Recommended');
    expect(screen.getByTestId('merge-date-target')).toHaveTextContent('Keep Nov 24');

    const summary = screen.getByTestId('merge-result-summary');
    expect(summary).toHaveTextContent('1 order on Nov 28');
    expect(summary).toHaveTextContent('duplicate on Nov 24 will be removed');
    expect(summary).toHaveTextContent('Confirmed');
    expect(summary).toHaveTextContent('Saturday Farmers Market');
    expect(summary).toHaveTextContent('3 dozens Standard Eggs');
    expect(summary).toHaveTextContent('S00810');
    expect(summary).toHaveTextContent('S00820');

    // User can toggle to the cancelled pre-order date and see the preview update immediately
    await user.click(screen.getByTestId('merge-date-target'));
    expect(screen.getByTestId('merge-result-summary')).toHaveTextContent('1 order on Nov 24');
    expect(screen.getByTestId('merge-result-summary')).toHaveTextContent(
      'duplicate on Nov 28 will be removed'
    );

    // Switch back to the recommended actual order date and approve
    await user.click(screen.getByTestId('merge-date-source'));
    await user.click(screen.getByTestId('confirm-merge-orders-btn'));

    await waitFor(() => {
      expect(mergePayloads).toEqual([
        {
          url: './api/orders/81/merge',
          body: {
            sourceOrderId: 82,
            itemStrategy: 'use_source',
            keepDate: '2026-11-28',
          },
        },
      ]);
    });
  });

  it('dims past calendar days clearly and collapses past days of the week on mobile with 1-tap Show/Hide toggle', async () => {
    const user = userEvent.setup();
    const base = makeBaseWorkspace();
    const sampleMetrics = base.days[0].byItem;
    const ws = makeBaseWorkspace({
      today: '2026-11-26',
      days: [
        { date: '2026-11-23', isoWeekday: 1, isToday: false, isPast: true, byItem: sampleMetrics },
        { date: '2026-11-24', isoWeekday: 2, isToday: false, isPast: true, byItem: sampleMetrics },
        { date: '2026-11-25', isoWeekday: 3, isToday: false, isPast: true, byItem: sampleMetrics },
        { date: '2026-11-26', isoWeekday: 4, isToday: true, isPast: false, byItem: sampleMetrics },
        { date: '2026-11-27', isoWeekday: 5, isToday: false, isPast: false, byItem: sampleMetrics },
        { date: '2026-11-28', isoWeekday: 6, isToday: false, isPast: false, byItem: sampleMetrics },
        { date: '2026-11-29', isoWeekday: 7, isToday: false, isPast: false, byItem: sampleMetrics },
      ],
      orders: [
        {
          ...base.orders[0],
          id: 10,
          slottedDate: '2026-11-24',
          status: 'confirmed',
        },
      ],
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    render(<App />);

    // Past days are clearly dimmed and labeled · Past, while Today is active
    const monPast = await screen.findByTestId('calendar-day-2026-11-23');
    const tuePast = screen.getByTestId('calendar-day-2026-11-24');
    const thuToday = screen.getByTestId('calendar-day-2026-11-26');

    expect(monPast).toHaveAttribute('data-past', 'true');
    expect(monPast).toHaveAttribute('data-mobile-collapsed', 'true');
    expect(monPast.className).toContain('opacity-45');
    expect(monPast.className).toContain('hidden md:flex');
    expect(screen.getByTestId('day-header-2026-11-23')).toHaveTextContent('· Past');

    expect(thuToday).not.toHaveAttribute('data-past');
    expect(thuToday).not.toHaveAttribute('data-mobile-collapsed');
    expect(thuToday.className).not.toContain('hidden md:flex');
    expect(screen.getByTestId('day-header-2026-11-26')).toHaveTextContent('· Today');

    // Mobile toggle bar summarizes the 3 collapsed past days and past order count
    const toggleBtn = screen.getByTestId('mobile-past-days-toggle-2026-11-23');
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
    expect(toggleBtn).toHaveTextContent('3 past days (Mon–Wed)');
    expect(toggleBtn).toHaveTextContent('· 1 order');
    expect(toggleBtn).toHaveTextContent('Show');

    // Clicking Show expands the past days on mobile; clicking Hide collapses them again
    await user.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    expect(toggleBtn).toHaveTextContent('Hide');
    expect(monPast).not.toHaveAttribute('data-mobile-collapsed');
    expect(tuePast).not.toHaveAttribute('data-mobile-collapsed');
    expect(monPast.className).not.toContain('hidden md:flex');

    await user.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
    expect(monPast).toHaveAttribute('data-mobile-collapsed', 'true');
    expect(monPast.className).toContain('hidden md:flex');
  });

  it('lets operators configure per-item tracking and public display granularities in Settings and applies tracking step in DayDetailDrawer', async () => {
    const user = userEvent.setup();
    const ws = makeBaseWorkspace();
    ws.items[0] = {
      ...ws.items[0],
      trackingGranularity: 0.25,
      publicDisplayGranularity: 1,
    };

    const createdItems: Array<Record<string, unknown>> = [];
    const updatedItems: Array<{ url: string; body: Record<string, unknown> }> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input === './api/items' && init?.method === 'POST') {
          const parsed = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
          createdItems.push(parsed);
          const created = {
            ...ws.items[0],
            id: 99,
            name: String(parsed.name ?? 'New Item'),
            unitLabel: String(parsed.unitLabel ?? 'lbs'),
            trackingGranularity: Number(parsed.trackingGranularity ?? 0.5),
            publicDisplayGranularity: Number(parsed.publicDisplayGranularity ?? 1),
          };
          ws.items = [...ws.items, created];
          return new Response(JSON.stringify(created), { status: 201 });
        }
        if (input.startsWith('./api/items/') && init?.method === 'PUT') {
          const parsed = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
          updatedItems.push({ url: input, body: parsed });
          const id = Number(input.split('/').pop());
          ws.items = ws.items.map((it) => (it.id === id ? { ...it, ...parsed } : it));
          return new Response(JSON.stringify(ws.items.find((it) => it.id === id)), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    render(<App />);

    // 1. Open DayDetailDrawer for Mon Nov 23 -> numeric inputs use Standard Eggs' trackingGranularity (0.25)
    await user.click(await screen.findByTestId('day-header-2026-11-23'));
    expect(await screen.findByTestId('day-detail-drawer')).toBeInTheDocument();
    expect(screen.getByTestId('day-actual-on-hand-input')).toHaveAttribute('step', '0.25');
    expect(screen.getByTestId('day-self-consumption-input')).toHaveAttribute('step', '0.25');
    expect(screen.getByTestId('day-walk-up-consumption-input')).toHaveAttribute('step', '0.25');
    expect(screen.getByTestId('day-est-produced-input')).toHaveAttribute('step', '0.25');
    expect(screen.getByTestId('day-actual-end-of-day-input')).toHaveAttribute('step', '0.25');
    expect(screen.getByTestId('day-extra-buffer-input')).toHaveAttribute('step', '0.25');
    expect(screen.getByTestId('day-buffer-override-input')).toHaveAttribute('step', '0.25');
    await user.click(screen.getByTestId('close-day-drawer-btn'));

    // 2. Navigate to Settings -> Tracked Items
    await user.click(screen.getByTestId('nav-settings'));
    expect(await screen.findByTestId('settings-view')).toBeInTheDocument();

    // Existing item row shows current granularities and allows inline edits
    const trackSelect = screen.getByTestId('item-tracking-granularity-1') as HTMLSelectElement;
    const publicSelect = screen.getByTestId('item-public-granularity-1') as HTMLSelectElement;
    expect(trackSelect.value).toBe('0.25');
    expect(publicSelect.value).toBe('1');

    await user.selectOptions(publicSelect, '5');
    await waitFor(() => {
      expect(updatedItems).toContainEqual({
        url: './api/items/1',
        body: { publicDisplayGranularity: 5 },
      });
    });

    await user.selectOptions(trackSelect, '0.5');
    await waitFor(() => {
      expect(updatedItems).toContainEqual({
        url: './api/items/1',
        body: { trackingGranularity: 0.5 },
      });
    });

    // 3. Add a new Tracked Item with custom tracking and public display granularities
    await user.type(screen.getByTestId('settings-item-name-input'), 'Duck Eggs');
    await user.selectOptions(screen.getByTestId('settings-item-tracking-granularity-select'), '0.1');
    await user.selectOptions(screen.getByTestId('settings-item-public-granularity-select'), '0.5');
    expect(screen.getByTestId('settings-item-prod-input')).toHaveAttribute('step', '0.1');
    await user.click(screen.getByTestId('settings-add-item-btn'));

    await waitFor(() => {
      expect(createdItems).toHaveLength(1);
      expect(createdItems[0]).toMatchObject({
        name: 'Duck Eggs',
        trackingGranularity: 0.1,
        publicDisplayGranularity: 0.5,
      });
    });

    // 4. Edit existing Tracked Item's Odoo auto-match keywords and buffer inline
    await user.click(screen.getByTestId('edit-item-1'));
    expect(screen.getByTestId('edit-item-form-1')).toBeInTheDocument();
    const keywordsInput = screen.getByTestId('edit-item-keywords-1');
    await user.clear(keywordsInput);
    await user.type(keywordsInput, 'standard, large eggs, pasture eggs, STANDARD');
    const bufferInput = screen.getByTestId('edit-item-buffer-1');
    await user.clear(bufferInput);
    await user.type(bufferInput, '6');
    await user.click(screen.getByTestId('save-item-edit-1'));

    await waitFor(() => {
      expect(updatedItems).toContainEqual({
        url: './api/items/1',
        body: {
          name: 'Standard Eggs',
          unitLabel: 'dozens',
          supplyMode: 'continuous',
          defaultDailyProduction: 15,
          globalSafetyBuffer: 6,
          keywordRules: ['standard', 'large eggs', 'pasture eggs'],
        },
      });
    });
    await waitFor(() => {
      expect(screen.queryByTestId('edit-item-form-1')).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('item-keywords-display-1')).toHaveTextContent(
      'standard, large eggs, pasture eggs'
    );
  });

  it('opens Quick Add Order modal pre-filled with the clicked date when clicking blank space on a calendar day, without interfering with order chips or day headers', async () => {
    const user = userEvent.setup();
    const ws = makeBaseWorkspace({
      channels: [
        {
          id: 1,
          name: 'Saturday Market',
          allowedWeekdays: [6],
          specificDates: [],
          colorToken: 'amber',
          isActive: true,
          sortOrder: 0,
        },
        {
          id: 2,
          name: 'Farm Store',
          allowedWeekdays: [1, 2, 3, 4, 5, 6, 7],
          specificDates: [],
          colorToken: 'sky',
          isActive: true,
          sortOrder: 1,
        },
      ],
    });
    const createdOrders: Array<Record<string, unknown>> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        const method = (init?.method ?? 'GET').toUpperCase();
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input === './api/orders' && method === 'POST') {
          const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          createdOrders.push(body);
          return new Response(JSON.stringify({ id: 99, ...body }), { status: 201 });
        }
        if (input.startsWith('./api/orders/')) {
          return new Response(JSON.stringify({ order: ws.orders[0], chatter: [] }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    render(<App />);
    expect(await screen.findByTestId('calendar-grid')).toBeInTheDocument();

    // 1. Clicking an existing order chip opens Order Detail Drawer, NOT Quick Add
    await user.click(screen.getByTestId('order-chip-10'));
    expect(await screen.findByTestId('order-detail-drawer')).toBeInTheDocument();
    expect(screen.queryByTestId('quick-add-modal')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('close-order-drawer-btn'));

    // 2. Clicking the day header opens Day Detail Drawer, NOT Quick Add
    await user.click(screen.getByTestId('day-header-2026-11-24'));
    expect(await screen.findByTestId('day-detail-drawer')).toBeInTheDocument();
    expect(screen.queryByTestId('quick-add-modal')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('close-day-drawer-btn'));

    // 3. Clicking the blank body area of Tue, Nov 24 opens Quick Add pre-filled with 2026-11-24,
    //    "Slot on Date" mode, and prefers Farm Store (active on Tue) over Saturday Market
    await user.click(screen.getByTestId('calendar-day-body-2026-11-24'));
    expect(await screen.findByTestId('quick-add-modal')).toBeInTheDocument();
    expect(screen.getByTestId('quick-add-date-input')).toHaveValue('2026-11-24');
    expect(screen.getByTestId('quick-add-channel-select')).toHaveValue('2');
    expect(screen.getByTestId('quick-add-submit-btn')).toHaveTextContent('Add & Slot on Date');

    await user.type(screen.getByTestId('quick-add-customer-input'), 'Blank Click Bella');
    await user.click(screen.getByTestId('quick-add-submit-btn'));

    await waitFor(() => {
      expect(createdOrders).toHaveLength(1);
      expect(createdOrders[0]).toMatchObject({
        customerName: 'Blank Click Bella',
        timingType: 'specific_date',
        requestedDate: '2026-11-24',
        pickupChannelId: 2,
      });
    });
    await waitFor(() => {
      expect(screen.queryByTestId('quick-add-modal')).not.toBeInTheDocument();
    });

    // 4. Opening Quick Add from the top header button resets back to ASAP Queue with an empty date
    await user.click(screen.getByTestId('quick-add-order-btn'));
    expect(await screen.findByTestId('quick-add-modal')).toBeInTheDocument();
    expect(screen.getByTestId('quick-add-date-input')).toHaveValue('');
    expect(screen.getByTestId('quick-add-submit-btn')).toHaveTextContent('Add to Waitlist Queue');
  });

  it('extends expired holds by hours or specific date from the Needs Attention banner and saves per-order custom hold overrides in OrderDetailDrawer', async () => {
    const user = userEvent.setup();
    const expiredOrder1: OrderRecord = {
      id: 401,
      source: 'manual',
      status: 'pre_approved',
      timingType: 'specific_date',
      requestedDate: '2026-11-28',
      slottedDate: '2026-11-28',
      isLocked: false,
      customerName: 'Hold Hannah',
      customerNameOverridden: false,
      customerEmail: 'hannah@example.com',
      customerPhone: null,
      pickupChannelId: 1,
      freeTextPickup: null,
      notes: null,
      preApprovedAt: '2026-11-20T15:00:00.000Z',
      customHoldHours: null,
      holdUntil: null,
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
      items: [{ trackedItemId: 1, quantity: 2 }],
      chatter: [],
      createdAt: '2026-11-20T15:00:00.000Z',
      updatedAt: '2026-11-20T15:00:00.000Z',
    };
    const expiredOrder2: OrderRecord = {
      ...expiredOrder1,
      id: 402,
      customerName: 'Date Derek',
      slottedDate: '2026-11-29',
      requestedDate: '2026-11-29',
    };

    const ws = makeBaseWorkspace();
    ws.settings.publicSnippetCutoffRules = [
      {
        id: 'daily-4pm',
        enabled: true,
        mode: 'days_before',
        daysBefore: 1,
        cutoffWeekday: 5,
        cutoffTime: '16:00',
        pickupWeekdays: [],
      },
    ];
    ws.orders = [...ws.orders, expiredOrder1, expiredOrder2];
    ws.expiredHoldOrders = [expiredOrder1, expiredOrder2];

    const extendCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const updateCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const preApproveCalls: Array<{ url: string; body: Record<string, unknown> }> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        const method = (init?.method ?? 'GET').toUpperCase();
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input.endsWith('/extend-hold') && method === 'POST') {
          const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          extendCalls.push({ url: input, body });
          const match = /\/orders\/(\d+)\/extend-hold$/.exec(input);
          const id = match ? Number(match[1]) : 0;
          const nextIso = body.untilDate
            ? '2026-12-01T04:59:59.000Z'
            : '2026-11-26T18:00:00.000Z';
          ws.orders = ws.orders.map((o) => (o.id === id ? { ...o, holdUntil: nextIso } : o));
          ws.expiredHoldOrders = (ws.expiredHoldOrders ?? []).filter((o) => o.id !== id);
          const updated = ws.orders.find((o) => o.id === id)!;
          return new Response(
            JSON.stringify({
              order: updated,
              holdUntil: nextIso,
              effectiveDeadlineLabel: body.untilDate ? 'Mon, Nov 30 at 4:00 PM' : 'Thu, Nov 26 at 1:00 PM',
            }),
            { status: 200 }
          );
        }
        if (/^\.\/api\/orders\/\d+$/.test(input) && method === 'PUT') {
          const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          updateCalls.push({ url: input, body });
          const id = Number(input.split('/').pop());
          ws.orders = ws.orders.map((o) =>
            o.id === id
              ? {
                  ...o,
                  customHoldHours:
                    body.customHoldHours !== undefined
                      ? (body.customHoldHours as number | null)
                      : o.customHoldHours,
                }
              : o
          );
          return new Response(JSON.stringify(ws.orders.find((o) => o.id === id)), { status: 200 });
        }
        if (input.endsWith('/pre-approve') && method === 'POST') {
          const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          preApproveCalls.push({ url: input, body });
          const match = /\/orders\/(\d+)\/pre-approve$/.exec(input);
          const id = match ? Number(match[1]) : 0;
          const target = ws.orders.find((o) => o.id === id) ?? ws.orders[0];
          return new Response(
            JSON.stringify({
              order: { ...target, status: 'pre_approved', customHoldHours: 96 },
              message: 'Pre-approved with custom hold',
              selectedTemplateId: null,
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    render(<App />);

    // Both expired holds appear in Needs Attention banner with the cutoff-aligned email deadline label
    expect(await screen.findByTestId('overdue-banner')).toBeInTheDocument();
    expect(screen.getByTestId('overdue-order-401')).toHaveTextContent(
      'Order deadline (Sun, Nov 22 at 4:00 PM) passed'
    );
    expect(screen.getByTestId('overdue-order-402')).toBeInTheDocument();

    // 1. Extend Hold Hannah (401) by +48h directly from Needs Attention banner
    await user.click(screen.getByTestId('overdue-extend-hold-401'));
    expect(screen.getByTestId('overdue-extend-panel-401')).toBeInTheDocument();
    await user.click(screen.getByTestId('overdue-extend-48h-401'));

    await waitFor(() => {
      expect(extendCalls).toContainEqual({
        url: './api/orders/401/extend-hold',
        body: { addHours: 48 },
      });
    });
    await waitFor(() => {
      expect(screen.queryByTestId('overdue-order-401')).not.toBeInTheDocument();
    });

    // 2. Extend Date Derek (402) until a specific date (2026-11-30)
    await user.click(screen.getByTestId('overdue-extend-hold-402'));
    const dateInput = screen.getByTestId('overdue-extend-date-input-402');
    fireEvent.change(dateInput, { target: { value: '2026-11-30' } });
    await user.click(screen.getByTestId('overdue-extend-date-apply-402'));

    await waitFor(() => {
      expect(extendCalls).toContainEqual({
        url: './api/orders/402/extend-hold',
        body: { untilDate: '2026-11-30' },
      });
    });
    await waitFor(() => {
      expect(screen.queryByTestId('overdue-banner')).not.toBeInTheDocument();
    });

    // 3. Open OrderDetailDrawer on order 10, set a custom 72h hold via preset, and save
    await user.click(screen.getByTestId('order-chip-10'));
    expect(await screen.findByTestId('order-hold-override-section')).toBeInTheDocument();
    await user.click(screen.getByTestId('order-custom-hold-preset-72'));
    expect(screen.getByTestId('order-custom-hold-hours-input')).toHaveValue(72);
    await user.click(screen.getByTestId('order-save-btn'));

    await waitFor(() => {
      expect(updateCalls).toHaveLength(1);
      expect(updateCalls[0].url).toBe('./api/orders/10');
      expect(updateCalls[0].body.customHoldHours).toBe(72);
      expect(updateCalls[0].body.holdUntilDate).toBeUndefined();
    });

    // 4. Re-open order 10, set a specific Hold Until date, and click Pre-Approve -> forwards override to pre-approve API
    await user.click(screen.getByTestId('order-chip-10'));
    const drawerHoldDateInput = await screen.findByTestId('order-hold-until-date-input');
    fireEvent.change(drawerHoldDateInput, { target: { value: '2026-12-01' } });
    await user.click(screen.getByTestId('order-pre-approve-btn'));

    await waitFor(() => {
      expect(preApproveCalls).toContainEqual({
        url: './api/orders/10/pre-approve',
        body: { customHoldHours: 72, holdUntilDate: '2026-12-01' },
      });
    });
  });

  it('modifies a standing order (quantity & timing) with a chosen effective date, cancels scheduled changes, and jumps from OrderDetailDrawer', async () => {
    const user = userEvent.setup();
    const standingRule = {
      id: 77,
      customerName: 'Oak Street Bakery',
      customerContact: '555-0144',
      pickupChannelId: 1,
      cadence: 'weekly' as 'weekly' | 'biweekly' | 'monthly',
      weekday: 2, // Tuesday
      startDate: '2026-11-17',
      isActive: true,
      notes: 'Side entrance',
      items: [{ trackedItemId: 1, quantity: 4 }],
      scheduledChanges: [] as Array<{
        id: number;
        standingOrderId: number;
        effectiveDate: string;
        customerName: string;
        customerContact: string | null;
        pickupChannelId: number | null;
        cadence: 'weekly' | 'biweekly' | 'monthly';
        weekday: number;
        notes: string | null;
        items: Array<{ trackedItemId: number; quantity: number }>;
        createdAt: string;
        updatedAt: string;
      }>,
      createdAt: '2026-11-17T10:00:00.000Z',
      updatedAt: '2026-11-17T10:00:00.000Z',
    };

    const standingInstance: OrderRecord = {
      id: 501,
      source: 'standing',
      status: 'slotted',
      timingType: 'specific_date',
      requestedDate: '2026-11-24',
      slottedDate: '2026-11-24',
      isLocked: true,
      customerName: 'Oak Street Bakery',
      customerNameOverridden: false,
      customerEmail: null,
      customerPhone: '555-0144',
      pickupChannelId: 1,
      freeTextPickup: null,
      notes: 'Side entrance',
      preApprovedAt: null,
      standingOrderId: 77,
      standingOccurrenceDate: '2026-11-24',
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
      createdAt: '2026-11-17T10:00:00.000Z',
      updatedAt: '2026-11-17T10:00:00.000Z',
    };

    const ws = makeBaseWorkspace();
    ws.standingOrders = [standingRule];
    ws.orders = [...ws.orders, standingInstance];

    const putCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const deleteRevCalls: string[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        const method = (init?.method ?? 'GET').toUpperCase();
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input === './api/standing-orders/77' && method === 'PUT') {
          const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          putCalls.push({ url: input, body });
          const effDate = String(body.effectiveDate ?? ws.today);
          if (effDate > ws.today) {
            standingRule.scheduledChanges = [
              {
                id: 901,
                standingOrderId: 77,
                effectiveDate: effDate,
                customerName: String(body.customerName ?? standingRule.customerName),
                customerContact: (body.customerContact as string | null) ?? null,
                pickupChannelId: (body.pickupChannelId as number | null) ?? null,
                cadence: (body.cadence as 'weekly' | 'biweekly' | 'monthly') ?? standingRule.cadence,
                weekday: Number(body.weekday ?? standingRule.weekday),
                notes: (body.notes as string | null) ?? null,
                items: body.items as Array<{ trackedItemId: number; quantity: number }>,
                createdAt: '2026-11-23T12:00:00.000Z',
                updatedAt: '2026-11-23T12:00:00.000Z',
              },
            ];
          } else {
            standingRule.cadence =
              (body.cadence as 'weekly' | 'biweekly' | 'monthly') ?? standingRule.cadence;
            standingRule.weekday = Number(body.weekday ?? standingRule.weekday);
            standingRule.items = body.items as Array<{ trackedItemId: number; quantity: number }>;
          }
          return new Response(JSON.stringify(standingRule), { status: 200 });
        }
        if (input === './api/standing-orders/77/revisions/901' && method === 'DELETE') {
          deleteRevCalls.push(input);
          standingRule.scheduledChanges = [];
          return new Response(JSON.stringify(standingRule), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    render(<App />);

    // 1. Click standing order chip 501 on calendar -> click "Edit Standing Rule" -> opens modal pre-filled with 2026-11-24
    await user.click(await screen.findByTestId('order-chip-501'));
    await user.click(await screen.findByTestId('order-edit-standing-rule-btn'));

    expect(await screen.findByTestId('standing-edit-modal')).toBeInTheDocument();
    expect(screen.getByTestId('standing-edit-effective-date-input')).toHaveValue('2026-11-24');

    // 2. Change quantity 4 -> 8, switch cadence to Bi-Weekly and weekday to Fri, and schedule for 2026-12-05
    fireEvent.change(screen.getByTestId('standing-edit-effective-date-input'), {
      target: { value: '2026-12-05' },
    });
    await user.selectOptions(screen.getByTestId('standing-edit-cadence-select'), 'biweekly');
    await user.selectOptions(screen.getByTestId('standing-edit-weekday-select'), '5');
    const qtyInput = screen.getByTestId('standing-edit-item-qty-0');
    await user.clear(qtyInput);
    await user.type(qtyInput, '8');

    await user.click(screen.getByTestId('standing-edit-save-btn'));

    await waitFor(() => {
      expect(putCalls).toHaveLength(1);
      expect(putCalls[0].body).toMatchObject({
        effectiveDate: '2026-12-05',
        cadence: 'biweekly',
        weekday: 5,
        items: [{ trackedItemId: 1, quantity: 8 }],
      });
    });

    // Scheduled change strip appears on rule 77
    expect(await screen.findByTestId('standing-revision-901')).toHaveTextContent(
      'Starting Sat, Dec 5:'
    );

    // 3. Cancel the scheduled future change
    await user.click(screen.getByTestId('standing-revision-delete-901'));
    await waitFor(() => {
      expect(deleteRevCalls).toEqual(['./api/standing-orders/77/revisions/901']);
    });
    await waitFor(() => {
      expect(screen.queryByTestId('standing-revision-901')).not.toBeInTheDocument();
    });

    // 4. Click Edit on rule 77 directly, choose Immediately (Today), update qty to 6, and save
    await user.click(screen.getByTestId('standing-edit-77'));
    expect(await screen.findByTestId('standing-edit-modal')).toBeInTheDocument();
    await user.click(screen.getByTestId('standing-edit-eff-today-btn'));
    expect(screen.getByTestId('standing-edit-effective-date-input')).toHaveValue('2026-11-23');
    const qtyInput2 = screen.getByTestId('standing-edit-item-qty-0');
    await user.clear(qtyInput2);
    await user.type(qtyInput2, '6');
    await user.click(screen.getByTestId('standing-edit-save-btn'));

    await waitFor(() => {
      expect(putCalls).toHaveLength(2);
      expect(putCalls[1].body).toMatchObject({
        effectiveDate: '2026-11-23',
        items: [{ trackedItemId: 1, quantity: 6 }],
      });
    });
  });

  it('tracks customer notes, waitlist completion summary, and poor-performer flags across Order Drawer, Calendar, Queue, Orders filter, Standing Orders, and Quick Add', async () => {
    const ws = makeBaseWorkspace();
    ws.today = '2026-11-25';
    ws.orders = [
      // 1. Slotted pre-approved order for Nora NoShow (past-due so also appears in Needs Attention banner)
      {
        ...ws.orders[0],
        id: 801,
        customerName: 'Nora NoShow',
        customerEmail: 'nora@example.com',
        odooPartnerId: 901,
        status: 'pre_approved',
        slottedDate: '2026-11-23',
        preApprovedAt: '2026-11-21T15:00:00.000Z',
        items: [{ id: 1, trackedItemId: 1, quantity: 2 }],
      },
      // 2. Active unslotted waitlist order for Nora NoShow
      {
        ...ws.orders[1],
        id: 802,
        customerName: 'Nora NoShow',
        customerEmail: 'nora@example.com',
        odooPartnerId: 901,
        status: 'waitlist',
        slottedDate: null,
        items: [{ id: 2, trackedItemId: 1, quantity: 3 }],
      },
      // 3. Completed confirmed order for Nora NoShow
      {
        ...ws.orders[0],
        id: 803,
        customerName: 'Nora NoShow',
        customerEmail: 'nora@example.com',
        odooPartnerId: 901,
        status: 'confirmed',
        slottedDate: '2026-11-24',
        items: [{ id: 3, trackedItemId: 1, quantity: 1 }],
      },
      // 4. Unflagged other customer for Orders Flagged filter verification
      {
        ...ws.orders[0],
        id: 804,
        customerName: 'Reliable Ray',
        customerEmail: 'ray@example.com',
        odooPartnerId: 902,
        status: 'confirmed',
        slottedDate: '2026-11-24',
        items: [{ id: 4, trackedItemId: 1, quantity: 2 }],
      },
    ];
    ws.ignoredOrders = [
      {
        ...ws.orders[1],
        id: 805,
        customerName: 'Nora NoShow',
        customerEmail: 'nora@example.com',
        odooPartnerId: 901,
        status: 'ignored',
        slottedDate: null,
        items: [{ id: 5, trackedItemId: 1, quantity: 2 }],
      },
    ];
    ws.overdueOrders = [ws.orders[0]];
    ws.standingOrders = [
      {
        id: 55,
        customerName: 'Nora NoShow',
        customerContact: 'nora@example.com',
        pickupChannelId: 1,
        cadence: 'weekly',
        weekday: 6,
        startDate: '2026-11-01',
        isActive: true,
        notes: null,
        items: [{ trackedItemId: 1, quantity: 2 }],
        createdAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-11-01T00:00:00.000Z',
      },
    ];
    ws.customerProfiles = [];

    const profileSaves: Array<Record<string, unknown>> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        const method = (init?.method ?? 'GET').toUpperCase();
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input.startsWith('./api/customers')) {
          const noraProfile = ws.customerProfiles?.[0];
          return new Response(
            JSON.stringify({
              customers: [
                {
                  key: 'odoo:901',
                  name: 'Nora NoShow',
                  email: 'nora@example.com',
                  phone: '555-0199',
                  odooPartnerId: 901,
                  source: 'odoo',
                  isFlagged: Boolean(noraProfile?.isFlagged),
                  flagReason: noraProfile?.flagReason ?? null,
                  notes: noraProfile?.notes ?? '',
                  waitlistCount: 4,
                  completedCount: 1,
                },
              ],
              odooCustomersCount: 1,
              odooConfigured: true,
            }),
            { status: 200 }
          );
        }
        if (input === './api/customer-profiles' && method === 'PUT') {
          const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          profileSaves.push(body);
          const nextProfile = {
            customerKey: 'odoo:901',
            displayName: String(body.displayName ?? 'Nora NoShow'),
            normalizedName: 'nora noshow',
            normalizedEmail: 'nora@example.com',
            odooPartnerId: 901,
            isFlagged: Boolean(body.isFlagged),
            flagReason: (body.flagReason as string | null) ?? null,
            notes: String(body.notes ?? ''),
            createdAt: '2026-11-25T15:00:00.000Z',
            updatedAt: '2026-11-25T15:00:00.000Z',
          };
          ws.customerProfiles = [nextProfile];
          return new Response(JSON.stringify({ profile: nextProfile }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    const user = userEvent.setup();
    render(<App />);

    // 1. Open Nora's order 801 -> inspect Customer History & Notes summary stats
    await user.click(await screen.findByTestId('order-chip-801'));
    expect(await screen.findByTestId('customer-profile-section')).toBeInTheDocument();
    const stats = screen.getByTestId('customer-summary-stats');
    expect(stats).toHaveTextContent('Waitlists: 4');
    expect(stats).toHaveTextContent('Completed: 1');
    expect(stats).toHaveTextContent('(25%)');
    expect(stats).toHaveTextContent('Not completed: 2');
    expect(stats).toHaveTextContent('Standing: 1');

    // Expand customer order history and confirm all 4 waitlist entries (including ignored #805) are shown
    await user.click(screen.getByTestId('customer-history-toggle-btn'));
    expect(screen.getByTestId('customer-history-row-801')).toBeInTheDocument();
    expect(screen.getByTestId('customer-history-row-805')).toHaveTextContent('Dismissed');

    // 2. Toggle Flag Customer, add Flag Reason & persistent Customer Notes, and Save
    await user.click(screen.getByTestId('customer-flag-toggle-btn'));
    await user.type(screen.getByTestId('customer-flag-reason-input'), 'No-show after pre-approval');
    await user.type(
      screen.getByTestId('customer-notes-input'),
      'Did not place final order after pre-approval twice.'
    );
    await user.click(screen.getByTestId('customer-profile-save-btn'));

    await waitFor(() => {
      expect(profileSaves).toHaveLength(2);
      expect(profileSaves[0]).toMatchObject({
        displayName: 'Nora NoShow',
        isFlagged: true,
      });
      expect(profileSaves[1]).toMatchObject({
        displayName: 'Nora NoShow',
        email: 'nora@example.com',
        odooPartnerId: 901,
        isFlagged: true,
        flagReason: 'No-show after pre-approval',
        notes: 'Did not place final order after pre-approval twice.',
      });
    });

    // Header flag badge appears immediately in the Order Detail Drawer
    expect(await screen.findByTestId('order-header-customer-flag')).toHaveTextContent('Flagged');
    await user.click(screen.getByTestId('close-order-drawer-btn'));

    // 3. Flag badges appear immediately on Calendar chip, Waitlist Queue card, and Needs Attention banner
    expect(screen.getByTestId('customer-flag-chip-801')).toBeInTheDocument();
    expect(screen.getByTestId('customer-flag-overdue-801')).toBeInTheDocument();
    expect(screen.getByTestId('customer-flag-queue-802')).toBeInTheDocument();
    expect(screen.getByTestId('queue-customer-flag-summary-802')).toHaveTextContent('1/4 completed');
    expect(screen.getByTestId('queue-customer-flag-summary-802')).toHaveTextContent(
      'No-show after pre-approval'
    );

    // 4. Navigate to Orders page -> switch to All scope so past & active orders are visible, check flag badge & Flagged filter
    await user.click(screen.getByTestId('nav-orders'));
    await user.click(await screen.findByTestId('order-list-scope-all'));
    expect(await screen.findByTestId('customer-flag-list-801')).toBeInTheDocument();
    expect(screen.getByTestId('order-list-row-804')).toBeInTheDocument();

    await user.click(screen.getByTestId('order-list-flagged-filter'));
    expect(screen.getByTestId('order-list-row-801')).toBeInTheDocument();
    expect(screen.queryByTestId('order-list-row-804')).not.toBeInTheDocument();
    expect(screen.getByTestId('order-list-active-flagged')).toBeInTheDocument();

    // 5. Navigate to Standing Orders -> flag badge appears next to Nora's standing rule
    await user.click(screen.getByTestId('nav-standing'));
    expect(await screen.findByTestId('customer-flag-standing-55')).toBeInTheDocument();

    // 6. Open Quick Add modal and type Nora -> inline warning banner immediately alerts operator
    await user.click(screen.getByTestId('quick-add-order-btn'));
    const customerInput = await screen.findByTestId('quick-add-customer-input');
    await user.type(customerInput, 'Nora NoShow');
    const warning = await screen.findByTestId('quick-add-customer-warning');
    expect(warning).toHaveTextContent('Flagged Customer');
    expect(warning).toHaveTextContent('No-show after pre-approval');
    expect(warning).toHaveTextContent('Waitlists: 4 · Completed: 1 (25%)');
    expect(warning).toHaveTextContent('Did not place final order after pre-approval twice.');
  });

  it('filters the Unslotted Waitlist (Active and Ignored tabs) via live search while preserving true queue rank', async () => {
    const ws = makeBaseWorkspace();
    ws.today = '2026-11-24';
    ws.orders = [
      {
        ...ws.orders[1],
        id: 901,
        customerName: 'Alice Apple',
        customerEmail: 'alice@example.com',
        odooQuotationName: 'S00501',
        status: 'waitlist',
        slottedDate: null,
        odooCreatedAtLocal: '2026-11-18 09:00:00',
        notes: 'Prefers morning pickup',
        items: [{ id: 1, trackedItemId: 1, quantity: 2 }],
      },
      {
        ...ws.orders[1],
        id: 902,
        customerName: 'Bob Berry',
        customerEmail: 'bob@example.com',
        odooQuotationName: 'S00502',
        status: 'waitlist',
        slottedDate: null,
        odooCreatedAtLocal: '2026-11-19 09:00:00',
        notes: 'Call before Saturday market',
        items: [{ id: 2, trackedItemId: 1, quantity: 4 }],
      },
      {
        ...ws.orders[1],
        id: 903,
        customerName: 'Clara Clementine',
        customerEmail: 'clara@example.com',
        odooQuotationName: 'S00503',
        status: 'waitlist',
        slottedDate: null,
        odooCreatedAtLocal: '2026-11-20 09:00:00',
        notes: 'Extra carton requested',
        items: [{ id: 3, trackedItemId: 1, quantity: 3 }],
      },
    ];
    ws.ignoredOrders = [
      {
        ...ws.orders[1],
        id: 904,
        customerName: 'Dan Dismissed',
        odooQuotationName: 'S00504',
        status: 'ignored',
        slottedDate: null,
      },
      {
        ...ws.orders[1],
        id: 905,
        customerName: 'Eva Excluded',
        odooQuotationName: 'S00505',
        status: 'ignored',
        slottedDate: null,
      },
    ];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByTestId('queue-order-901')).toBeInTheDocument();
    expect(screen.getByTestId('queue-order-902')).toBeInTheDocument();
    expect(screen.getByTestId('queue-order-903')).toBeInTheDocument();

    // 1. Search by customer name ("Clara") -> isolates #3 while preserving true rank #3
    const searchInput = screen.getByTestId('waitlist-search-input');
    await user.type(searchInput, 'clara');
    expect(screen.queryByTestId('queue-order-901')).not.toBeInTheDocument();
    expect(screen.queryByTestId('queue-order-902')).not.toBeInTheDocument();
    expect(screen.getByTestId('queue-order-903')).toBeInTheDocument();
    expect(screen.getByTestId('queue-rank-903')).toHaveTextContent('#3');
    expect(screen.getByTestId('waitlist-search-count')).toHaveTextContent('Showing 1 of 3');
    // Reorder arrows are hidden while filtered so partial subset isn't scrambled
    expect(screen.queryByTestId('queue-move-up-903')).not.toBeInTheDocument();

    // 2. Clear via inline X button -> all 3 orders return
    await user.click(screen.getByTestId('waitlist-search-clear-btn'));
    expect(searchInput).toHaveValue('');
    expect(screen.getByTestId('queue-order-901')).toBeInTheDocument();
    expect(screen.getByTestId('queue-order-902')).toBeInTheDocument();
    expect(screen.getByTestId('queue-order-903')).toBeInTheDocument();

    // 3. Search by Odoo quotation ref ("S00502") -> matches Bob Berry (#2)
    await user.type(searchInput, 'S00502');
    expect(screen.getByTestId('queue-order-902')).toBeInTheDocument();
    expect(screen.getByTestId('queue-rank-902')).toHaveTextContent('#2');
    expect(screen.queryByTestId('queue-order-901')).not.toBeInTheDocument();

    // 4. Non-matching search displays clean empty state with Clear search button
    await user.clear(searchInput);
    await user.type(searchInput, 'nonexistent-buyer');
    expect(screen.getByTestId('waitlist-search-empty')).toHaveTextContent('nonexistent-buyer');
    await user.click(screen.getByTestId('waitlist-search-empty-clear-btn'));
    expect(searchInput).toHaveValue('');
    expect(screen.getByTestId('queue-order-901')).toBeInTheDocument();

    // 5. Switch to Ignored tab and filter ignored orders
    await user.click(screen.getByTestId('toggle-ignored-orders-btn'));
    expect(screen.getByTestId('ignored-order-904')).toBeInTheDocument();
    expect(screen.getByTestId('ignored-order-905')).toBeInTheDocument();
    await user.type(searchInput, 'Eva');
    expect(screen.queryByTestId('ignored-order-904')).not.toBeInTheDocument();
    expect(screen.getByTestId('ignored-order-905')).toBeInTheDocument();
    expect(screen.getByTestId('waitlist-search-count')).toHaveTextContent('Showing 1 of 2');
  });

  it('cancels holds from Needs Attention banner and Order Drawer with reasons, tracks cancellations across customer history/queue/quick-add/orders, and restores to waitlist', async () => {
    const ws = makeBaseWorkspace();
    ws.today = '2026-11-23';
    const orderExpired = {
      ...ws.orders[0],
      id: 951,
      customerName: 'Nadia Flake',
      customerEmail: 'nadia@example.com',
      odooPartnerId: 951,
      status: 'pre_approved' as const,
      slottedDate: '2026-11-23',
      preApprovedAt: '2026-11-20T12:00:00.000Z',
      items: [{ id: 1, trackedItemId: 1, quantity: 3 }],
    };
    const orderSlotted = {
      ...ws.orders[0],
      id: 952,
      customerName: 'Nadia Flake',
      customerEmail: 'nadia@example.com',
      odooPartnerId: 951,
      status: 'slotted' as const,
      slottedDate: '2026-11-24',
      items: [{ id: 2, trackedItemId: 1, quantity: 2 }],
    };
    const orderWaitlist = {
      ...ws.orders[1],
      id: 953,
      customerName: 'Nadia Flake',
      customerEmail: 'nadia@example.com',
      odooPartnerId: 951,
      status: 'waitlist' as const,
      slottedDate: null,
      items: [{ id: 3, trackedItemId: 1, quantity: 2 }],
    };
    ws.orders = [orderExpired, orderSlotted, orderWaitlist];
    ws.expiredHoldOrders = [orderExpired];
    ws.overdueOrders = [];
    ws.cancelledOrders = [];
    ws.customerProfiles = [];

    const cancelCalls: Array<{ id: number; body: Record<string, unknown> }> = [];
    const restoreCalls: number[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        const method = (init?.method ?? 'GET').toUpperCase();
        if (input.startsWith('./api/workspace')) {
          return new Response(JSON.stringify(ws), { status: 200 });
        }
        if (input.startsWith('./api/customers')) {
          return new Response(
            JSON.stringify({
              customers: [
                {
                  key: 'odoo:951',
                  name: 'Nadia Flake',
                  email: 'nadia@example.com',
                  phone: null,
                  odooPartnerId: 951,
                  source: 'odoo',
                  isFlagged: (ws.customerProfiles?.length ?? 0) > 0,
                  flagReason: ws.customerProfiles?.[0]?.flagReason ?? null,
                  notes: '',
                  waitlistCount: 3,
                  completedCount: 0,
                  cancelledCount: ws.cancelledOrders?.length ?? 0,
                },
              ],
              odooCustomersCount: 1,
              odooConfigured: true,
            }),
            { status: 200 }
          );
        }
        const cancelMatch = input.match(/^\.\/api\/orders\/(\d+)\/cancel-hold$/);
        if (cancelMatch && method === 'POST') {
          const orderId = Number(cancelMatch[1]);
          const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          cancelCalls.push({ id: orderId, body });
          const target = ws.orders.find((o) => o.id === orderId)!;
          const cancelledRecord = {
            ...target,
            status: 'cancelled' as const,
            slottedDate: null,
            preApprovedAt: null,
            holdUntil: null,
            isLocked: false,
            cancelledAt: '2026-11-25T16:00:00.000Z',
            cancelReason: (body.reason as string | null) ?? null,
          };
          ws.orders = ws.orders.filter((o) => o.id !== orderId);
          ws.expiredHoldOrders = (ws.expiredHoldOrders ?? []).filter((o) => o.id !== orderId);
          ws.cancelledOrders = [cancelledRecord, ...(ws.cancelledOrders ?? [])];
          if (body.flagCustomer) {
            ws.customerProfiles = [
              {
                customerKey: 'odoo:951',
                displayName: 'Nadia Flake',
                normalizedName: 'nadia flake',
                normalizedEmail: 'nadia@example.com',
                odooPartnerId: 951,
                isFlagged: true,
                flagReason: (body.reason as string | null) ?? null,
                notes: '',
                createdAt: '2026-11-25T16:00:00.000Z',
                updatedAt: '2026-11-25T16:00:00.000Z',
              },
            ];
          }
          return new Response(JSON.stringify(cancelledRecord), { status: 200 });
        }
        const restoreMatch = input.match(/^\.\/api\/orders\/(\d+)\/restore-cancelled$/);
        if (restoreMatch && method === 'POST') {
          const orderId = Number(restoreMatch[1]);
          restoreCalls.push(orderId);
          const target = (ws.cancelledOrders ?? []).find((o) => o.id === orderId)!;
          const restoredRecord = {
            ...target,
            status: 'waitlist' as const,
            cancelledAt: null,
            cancelReason: null,
          };
          ws.cancelledOrders = (ws.cancelledOrders ?? []).filter((o) => o.id !== orderId);
          ws.orders = [...ws.orders, restoredRecord];
          return new Response(JSON.stringify(restoredRecord), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    const user = userEvent.setup();
    render(<App />);

    // 1. Cancel expired hold #951 directly from Needs Attention banner with Missed deadline + Also flag customer
    await user.click(await screen.findByTestId('overdue-cancel-hold-951'));
    expect(await screen.findByTestId('overdue-cancel-panel-951')).toBeInTheDocument();
    await user.click(screen.getByTestId('overdue-cancel-reason-deadline-951'));
    await user.click(screen.getByTestId('overdue-cancel-flag-checkbox-951'));
    await user.click(screen.getByTestId('overdue-cancel-confirm-951'));

    await waitFor(() => {
      expect(cancelCalls).toHaveLength(1);
      expect(cancelCalls[0]).toEqual({
        id: 951,
        body: { reason: 'Missed deadline', flagCustomer: true },
      });
    });

    // Waitlist queue card #953 now shows flagged & 1 cancelled cue immediately
    expect(await screen.findByTestId('queue-customer-flag-summary-953')).toHaveTextContent(
      '1 cancelled'
    );

    // 2. Open slotted order #952 in OrderDetailDrawer and Cancel Hold with a custom reason
    await user.click(await screen.findByTestId('order-chip-952'));
    expect(await screen.findByTestId('customer-summary-stats')).toHaveTextContent('Cancelled: 1');
    await user.click(screen.getByTestId('order-cancel-hold-btn'));
    expect(await screen.findByTestId('order-cancel-hold-panel')).toBeInTheDocument();
    await user.type(screen.getByTestId('order-cancel-reason-input'), 'Customer changed mind');
    await user.click(screen.getByTestId('order-cancel-confirm-btn'));

    await waitFor(() => {
      expect(cancelCalls).toHaveLength(2);
      expect(cancelCalls[1]).toEqual({
        id: 952,
        body: { reason: 'Customer changed mind', flagCustomer: false },
      });
      expect(screen.queryByTestId('order-detail-drawer')).not.toBeInTheDocument();
    });

    // 3. Quick Add immediately warns about Nadia's 2 cancelled holds
    await user.click(screen.getByTestId('quick-add-order-btn'));
    await user.type(await screen.findByTestId('quick-add-customer-input'), 'Nadia Flake');
    const warning = await screen.findByTestId('quick-add-customer-warning');
    expect(warning).toHaveTextContent('Cancelled: 2');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    // 4. Orders page -> Cancelled scope tab lists both cancelled holds with reasons, and opening #952 shows banner, history & Restore
    await user.click(screen.getByTestId('nav-orders'));
    await user.click(await screen.findByTestId('order-list-scope-cancelled'));
    expect(await screen.findByTestId('order-list-row-951')).toBeInTheDocument();
    expect(screen.getByTestId('order-list-row-952')).toBeInTheDocument();
    expect(screen.getByTestId('order-list-cancel-reason-951')).toHaveTextContent('Missed deadline');
    expect(screen.getByTestId('customer-cancel-count-list-951')).toHaveTextContent('2 cancelled');

    await user.click(screen.getByTestId('order-list-row-952'));
    expect(await screen.findByTestId('order-cancelled-banner')).toHaveTextContent('Hold Cancelled');
    expect(screen.getByTestId('order-cancelled-reason')).toHaveTextContent('Customer changed mind');
    expect(screen.getByTestId('customer-summary-stats')).toHaveTextContent('Cancelled: 2');

    // Expand customer order history to verify both cancelled entries show 'Cancelled' + reason
    await user.click(screen.getByTestId('customer-history-toggle-btn'));
    expect(screen.getByTestId('customer-history-row-951')).toHaveTextContent('Cancelled');
    expect(screen.getByTestId('customer-history-row-951')).toHaveTextContent('Missed deadline');

    await user.click(screen.getByTestId('order-restore-cancelled-btn'));
    await waitFor(() => {
      expect(restoreCalls).toEqual([952]);
    });
  });
});








