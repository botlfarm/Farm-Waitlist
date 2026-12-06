import {
  ArrowRight,
  Ban,
  Calendar,
  CalendarCheck,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Eye,
  Flag,
  GitMerge,
  Lock,
  Mail,
  MessageSquare,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CustomerAutocompleteInput } from './CustomerAutocompleteInput';
import { CustomerFlagBadge } from './CustomerFlagBadge';
import {
  computeCustomerSummary,
  findMatchingCustomerProfile,
  getCustomerOrders,
} from '../shared/customerProfiles';
import { formatQty, resolveOrderHoldStatus } from '../shared/generators';
import {
  buildOrderOdooChain,
  findReplacementCandidates,
  isStandingRecurringOrder,
  resolveMergeDateOptions,
  scoreDuplicateOrder,
} from '../shared/orderMatching';
import {
  channelHasScheduleRestriction,
  computeNextBumpDate,
  evaluateCandidateSlotDates,
  type CandidateSlotDate,
  type CandidateSlotFit,
} from '../shared/supplyEngine';
import {
  DEFAULT_TIMEZONE,
  ISO_WEEKDAY_LABELS,
  addDays,
  formatAgingBadge,
  formatDateKeyInTimezone,
  formatDateNoYear,
  formatShortCalendarDate,
  getAgingHoldHours,
  getIsoWeekday,
} from '../shared/timezone';
import type {
  CalendarDayProjection,
  CustomerProfile,
  OrderItemLine,
  OrderRecord,
  OrderStatus,
  PickupChannel,
  SnippetCutoffRule,
  StandingOrder,
  TrackedItem,
} from '../shared/types';

export type OrderSavePatch = Partial<{
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
  pickupChannelId: number | null;
  status: OrderStatus;
  requestedDate: string | null;
  slottedDate: string | null;
  isLocked: boolean;
  notes: string | null;
  items: OrderItemLine[];
  clearOdooUpdatedFlag: boolean;
  customHoldHours: number | null;
  holdUntil: string | null;
  holdUntilDate: string | null;
}>;

interface OrderDetailDrawerProps {
  order: OrderRecord | null;
  allOrders?: OrderRecord[];
  ignoredOrders?: OrderRecord[];
  cancelledOrders?: OrderRecord[];
  standingOrders?: StandingOrder[];
  customerProfiles?: CustomerProfile[];
  items: TrackedItem[];
  channels: PickupChannel[];
  days: CalendarDayProjection[];
  today: string;
  timezone?: string;
  weeks: number;
  holdThresholdHours: number;
  publicSnippetCutoffRules?: SnippetCutoffRule[];
  publicSnippetShowSameDay?: boolean;
  odooConfigured?: boolean;
  readOnly?: boolean;
  onClose: () => void;
  onSelectOrder?: (orderId: number) => void;
  onSaveOrder: (orderId: number, patch: OrderSavePatch) => Promise<void>;
  onSaveCustomerProfile?: (payload: {
    customerKey?: string | null;
    displayName: string;
    email?: string | null;
    odooPartnerId?: number | null;
    isFlagged: boolean;
    flagReason?: string | null;
    notes: string;
  }) => Promise<void>;
  onQuickSlotOrder: (
    orderId: number,
    date: string,
    draftPatch?: OrderSavePatch
  ) => Promise<void>;
  onExtendWeeks: () => void;
  onPreApprove: (
    orderId: number,
    overrides?: { customHoldHours?: number | null; holdUntilDate?: string | null }
  ) => Promise<void>;
  onExtendHold?: (
    orderId: number,
    payload: { addHours?: number; untilDate?: string }
  ) => Promise<void>;
  onConfirmOrder?: (orderId: number) => Promise<void>;
  onBumpOrder?: (orderId: number, targetDate?: string) => Promise<void>;
  onReleaseHold: (orderId: number) => Promise<void>;
  onCancelHold?: (
    orderId: number,
    payload?: { reason?: string | null; flagCustomer?: boolean }
  ) => Promise<void>;
  onRestoreCancelled?: (orderId: number) => Promise<void>;
  onIgnore: (orderId: number) => Promise<void>;
  onRestoreIgnored: (orderId: number) => Promise<void>;
  onReconcile: (orderId: number, action: 'confirm' | 'keep' | 'ignore') => Promise<void>;
  onOpenMergeReview?: (
    targetOrderId: number,
    sourceOrderId: number | null,
    mode: 'replace' | 'merge'
  ) => void;
  onDismissDuplicate?: (orderId: number, otherOrderId: number) => Promise<void>;
  onDeleteOrder: (orderId: number) => Promise<void>;
  onSkipStandingOccurrence: (standingId: number, occurrenceDate: string) => Promise<void>;
  onEditStandingRule?: (standingId: number, occurrenceDate?: string) => void;
}

const STATUS_STEPS: Array<{ value: OrderStatus; label: string }> = [
  { value: 'waitlist', label: 'Waitlist' },
  { value: 'slotted', label: 'Slotted' },
  { value: 'pre_approved', label: 'Pre-Approved' },
  { value: 'confirmed', label: 'Confirmed' },
];

function fitStyle(fit: CandidateSlotFit): { label: string; text: string; rowHover: string } {
  switch (fit) {
    case 'fits':
      return {
        label: 'Fits',
        text: 'text-[#4ADE80]',
        rowHover: 'hover:bg-[#16A34A]/10',
      };
    case 'buffer':
      return {
        label: 'Buffer',
        text: 'text-[#FBBF24]',
        rowHover: 'hover:bg-[#D97706]/10',
      };
    case 'deficit':
      return {
        label: 'Short',
        text: 'text-[#F87171]',
        rowHover: 'hover:bg-[#DC2626]/10',
      };
    default:
      return {
        label: 'Select',
        text: 'text-[#38BDF8]',
        rowHover: 'hover:bg-[#1E2730]',
      };
  }
}

function formatCandidateDateLabel(dateYmd: string, isoWeekday: number, isToday: boolean): string {
  const base = `${ISO_WEEKDAY_LABELS[isoWeekday]}, ${formatShortCalendarDate(dateYmd)}`;
  return isToday ? `${base} (Today)` : base;
}

function DuplicateOrderDetailsBody({
  candidate,
  items,
  channels,
  chatterTestId = 'duplicate-compare-chatter',
}: {
  candidate: OrderRecord;
  items: TrackedItem[];
  channels: PickupChannel[];
  chatterTestId?: string;
}) {
  const channelName = candidate.pickupChannelId
    ? channels.find((c) => c.id === candidate.pickupChannelId)?.name ?? null
    : null;
  const arrivalLabel = candidate.odooCreatedAtLocal || candidate.createdAt.slice(0, 16).replace('T', ' ');
  const trimmedNotes = (candidate.notes || '').trim();
  const trimmedRawNotes = (candidate.odooRawNotes || '').trim();
  const showSeparateRawNotes = Boolean(trimmedRawNotes && trimmedRawNotes !== trimmedNotes);

  return (
    <div className="space-y-3 text-xs text-[#C9D1D9]">
      {/* Metadata summary grid */}
      <div className="grid grid-cols-1 gap-1.5 rounded-md border border-[#283340] bg-[#0B1117] p-2.5 text-[11px] sm:grid-cols-2">
        <div>
          <span className="text-[#8B949E]">Status: </span>
          <span className="font-semibold capitalize text-[#F0F6FC]">
            {candidate.status.replace('_', ' ')}
          </span>
        </div>
        <div>
          <span className="text-[#8B949E]">Scheduled: </span>
          <span className="font-mono text-[#F0F6FC]">
            {candidate.slottedDate ? formatShortCalendarDate(candidate.slottedDate) : 'Unslotted'}
          </span>
        </div>
        <div>
          <span className="text-[#8B949E]">Arrived: </span>
          <span className="font-mono text-[#C9D1D9]">{arrivalLabel}</span>
        </div>
        <div>
          <span className="text-[#8B949E]">Channel: </span>
          <span className="text-[#C9D1D9]">
            {channelName || candidate.freeTextPickup || 'Unassigned'}
          </span>
        </div>
        {candidate.requestedDate && (
          <div>
            <span className="text-[#8B949E]">Requested Date: </span>
            <span className="font-mono text-[#FBBF24]">
              {formatShortCalendarDate(candidate.requestedDate)}
            </span>
          </div>
        )}
        {(candidate.customerPhone || candidate.customerEmail) && (
          <div className="sm:col-span-2">
            <span className="text-[#8B949E]">Contact: </span>
            <span className="text-[#C9D1D9]">
              {[candidate.customerPhone, candidate.customerEmail].filter(Boolean).join(' · ')}
            </span>
          </div>
        )}
      </div>

      {/* Tracked Items + Raw Odoo Lines */}
      <div>
        <div className="text-[11px] font-semibold text-[#F0F6FC]">Items</div>
        <div className="mt-1 font-mono text-[11px] text-[#C9D1D9]">
          {candidate.items.length === 0
            ? 'No tracked items assigned'
            : candidate.items
                .map((l) => {
                  const meta = items.find((i) => i.id === l.trackedItemId);
                  return `${formatQty(l.quantity)} ${meta ? `${meta.unitLabel} ${meta.name}` : `#${l.trackedItemId}`}`;
                })
                .join(', ')}
        </div>
        {candidate.odooRawLines.length > 0 && (
          <ul className="mt-1.5 space-y-0.5 text-[11px] text-[#8B949E]">
            {candidate.odooRawLines.map((rawLine, idx) => (
              <li key={idx} className="font-mono">
                • {rawLine}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Notes & Odoo Raw Notes */}
      {(trimmedNotes || showSeparateRawNotes) && (
        <div>
          <div className="text-[11px] font-semibold text-[#F0F6FC]">Notes</div>
          {trimmedNotes && (
            <pre className="mt-1 whitespace-pre-wrap rounded border border-[#283340] bg-[#0B1117] p-2 font-sans text-[11px] leading-relaxed text-[#C9D1D9]">
              {trimmedNotes}
            </pre>
          )}
          {showSeparateRawNotes && (
            <pre className="mt-1.5 whitespace-pre-wrap rounded border border-[#283340] bg-[#0B1117] p-2 font-sans text-[11px] leading-relaxed text-[#8B949E]">
              {trimmedRawNotes}
            </pre>
          )}
        </div>
      )}

      {/* Full Odoo Chatter for comparison */}
      <div data-testid={chatterTestId}>
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-[#F0F6FC]">
            Odoo Chatter ({candidate.chatter.length})
          </span>
          {candidate.chatter.length > 0 && (
            <span className="text-[10px] text-[#8B949E]">Comments &amp; Emails</span>
          )}
        </div>
        {candidate.chatter.length === 0 ? (
          <p className="mt-1 text-[11px] text-[#8B949E]">
            No chatter messages on this order.
          </p>
        ) : (
          <div className="mt-1.5 max-h-56 space-y-2 overflow-y-auto pr-0.5">
            {candidate.chatter.map((msg) => (
              <div
                key={msg.id}
                data-testid={`duplicate-chatter-msg-${msg.odooMessageId}`}
                className="rounded border border-[#283340] bg-[#0B1117] p-2.5"
              >
                <div className="flex items-center justify-between gap-2 text-[11px] text-[#8B949E]">
                  <span className="inline-flex items-center gap-1 font-medium text-[#E6EDF3]">
                    {msg.messageType === 'email' ? (
                      <Mail className="h-3 w-3 text-[#38BDF8]" aria-hidden="true" />
                    ) : (
                      <MessageSquare className="h-3 w-3 text-[#8B949E]" aria-hidden="true" />
                    )}
                    {msg.authorName}
                  </span>
                  <span className="font-mono text-[10px] tabular-nums">{msg.createdAtLocal}</span>
                </div>
                <p className="mt-1.5 whitespace-pre-wrap text-[11px] leading-relaxed text-[#C9D1D9]">
                  {msg.bodyText}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function OrderDetailDrawer({
  order,
  allOrders = [],
  ignoredOrders = [],
  cancelledOrders = [],
  standingOrders = [],
  customerProfiles = [],
  items,
  channels,
  days,
  today,
  timezone = DEFAULT_TIMEZONE,
  weeks,
  holdThresholdHours,
  publicSnippetCutoffRules,
  publicSnippetShowSameDay,
  odooConfigured = false,
  readOnly = false,
  onClose,
  onSelectOrder,
  onSaveOrder,
  onSaveCustomerProfile,
  onQuickSlotOrder,
  onExtendWeeks,
  onPreApprove,
  onExtendHold,
  onConfirmOrder,
  onBumpOrder,
  onReleaseHold,
  onCancelHold,
  onRestoreCancelled,
  onIgnore,
  onRestoreIgnored,
  onReconcile,
  onOpenMergeReview,
  onDismissDuplicate,
  onDeleteOrder,
  onSkipStandingOccurrence,
  onEditStandingRule,
}: OrderDetailDrawerProps) {
  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [pickupChannelId, setPickupChannelId] = useState<string>('');
  const [requestedDate, setRequestedDate] = useState<string>('');
  const [slottedDate, setSlottedDate] = useState<string>('');
  const [status, setStatus] = useState<OrderStatus>('waitlist');
  const [isLocked, setIsLocked] = useState(false);
  const [notes, setNotes] = useState('');
  const [customHoldHoursText, setCustomHoldHoursText] = useState('');
  const [holdUntilDate, setHoldUntilDate] = useState('');
  const [initialHoldUntilDate, setInitialHoldUntilDate] = useState('');
  const [extendOpen, setExtendOpen] = useState(false);
  const [extendCustomHours, setExtendCustomHours] = useState('24');
  const [extendUntilDate, setExtendUntilDate] = useState('');
  const [extendSubmitting, setExtendSubmitting] = useState(false);
  const [cancelHoldOpen, setCancelHoldOpen] = useState(false);
  const [cancelHoldReason, setCancelHoldReason] = useState('');
  const [cancelHoldFlagCustomer, setCancelHoldFlagCustomer] = useState(false);
  const [cancelHoldSubmitting, setCancelHoldSubmitting] = useState(false);
  const [orderItems, setOrderItems] = useState<
    Array<{ rowKey: string; trackedItemId: number; qtyText: string }>
  >([]);
  const [saving, setSaving] = useState(false);
  const [slottingTarget, setSlottingTarget] = useState<string | null>(null);
  const [availabilityExpanded, setAvailabilityExpanded] = useState(false);
  const [showAllAvailabilityDates, setShowAllAvailabilityDates] = useState(false);
  const [onlyOpenDates, setOnlyOpenDates] = useState(false);
  const [showOffChannel, setShowOffChannel] = useState(false);

  // Customer profile notes & flag state
  const [customerFlagged, setCustomerFlagged] = useState(false);
  const [customerFlagReason, setCustomerFlagReason] = useState('');
  const [customerNotes, setCustomerNotes] = useState('');
  const [savingCustomerProfile, setSavingCustomerProfile] = useState(false);
  const [showCustomerHistory, setShowCustomerHistory] = useState(false);

  // Duplicate inspection & dismissal state
  const [dismissingDuplicateId, setDismissingDuplicateId] = useState<number | null>(null);
  const [localDismissedIds, setLocalDismissedIds] = useState<number[]>([]);
  const [inspectingDuplicateId, setInspectingDuplicateId] = useState<number | null>(null);
  const [showAllDuplicates, setShowAllDuplicates] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const rowKeyCounter = useRef(0);

  const combinedOrdersForHistory = useMemo(() => {
    const byId = new Map<number, OrderRecord>();
    for (const o of allOrders) byId.set(o.id, o);
    for (const o of ignoredOrders) byId.set(o.id, o);
    for (const o of cancelledOrders) byId.set(o.id, o);
    if (order) byId.set(order.id, order);
    return Array.from(byId.values());
  }, [allOrders, ignoredOrders, cancelledOrders, order]);

  const matchedCustomerProfile = useMemo(() => {
    if (!order) return null;
    return findMatchingCustomerProfile(
      {
        customerName: order.customerName,
        customerEmail: order.customerEmail,
        odooPartnerId: order.odooPartnerId,
      },
      customerProfiles
    );
  }, [order, customerProfiles]);

  const customerSummary = useMemo(() => {
    if (!order) return null;
    return computeCustomerSummary(
      {
        customerName: order.customerName,
        customerEmail: order.customerEmail,
        odooPartnerId: order.odooPartnerId,
      },
      combinedOrdersForHistory,
      standingOrders,
      today
    );
  }, [order, combinedOrdersForHistory, standingOrders, today]);

  const customerHistoryOrders = useMemo(() => {
    if (!order) return [];
    return getCustomerOrders(
      {
        customerName: order.customerName,
        customerEmail: order.customerEmail,
        odooPartnerId: order.odooPartnerId,
      },
      combinedOrdersForHistory
    ).filter((o) => !isStandingRecurringOrder(o));
  }, [order, combinedOrdersForHistory]);

  useEffect(() => {
    if (!order) return;
    setCustomerFlagged(Boolean(matchedCustomerProfile?.isFlagged));
    setCustomerFlagReason(matchedCustomerProfile?.flagReason ?? '');
    setCustomerNotes(matchedCustomerProfile?.notes ?? '');
  }, [order?.id, matchedCustomerProfile]);

  useEffect(() => {
    setShowCustomerHistory(false);
  }, [order?.id]);

  const getInitialGeneralNotes = (ord: OrderRecord): string => {
    const trimmedNotes = (ord.notes ?? '').trim();
    const trimmedRawNotes = (ord.odooRawNotes ?? '').trim();
    if (ord.source === 'odoo' && trimmedNotes !== '' && trimmedNotes === trimmedRawNotes) {
      return '';
    }
    return ord.notes ?? '';
  };

  useEffect(() => {
    if (!order) return;
    setCustomerName(order.customerName);
    setCustomerEmail(order.customerEmail ?? '');
    setCustomerPhone(order.customerPhone ?? '');
    setPickupChannelId(order.pickupChannelId ? String(order.pickupChannelId) : '');
    setRequestedDate(order.requestedDate ?? '');
    setSlottedDate(order.slottedDate ?? '');
    setStatus(order.status);
    setIsLocked(order.isLocked);
    setNotes(getInitialGeneralNotes(order));
    setCustomHoldHoursText(order.customHoldHours ? String(order.customHoldHours) : '');
    const derivedHoldDate =
      order.holdUntil && !Number.isNaN(new Date(order.holdUntil).getTime())
        ? formatDateKeyInTimezone(new Date(order.holdUntil), timezone)
        : '';
    setHoldUntilDate(derivedHoldDate);
    setInitialHoldUntilDate(derivedHoldDate);
    setExtendOpen(false);
    setExtendCustomHours('24');
    setExtendUntilDate(addDays(today, 2));
    setCancelHoldOpen(false);
    setCancelHoldReason('');
    setCancelHoldFlagCustomer(false);
    setOrderItems(
      order.items.map((l, idx) => ({
        rowKey: `init-${order.id}-${idx}-${l.trackedItemId}`,
        trackedItemId: l.trackedItemId,
        qtyText: formatQty(l.quantity),
      }))
    );
    setAvailabilityExpanded(false);
    setShowAllAvailabilityDates(false);
    setOnlyOpenDates(false);
    setShowOffChannel(false);
    setSlottingTarget(null);
    setDismissingDuplicateId(null);
    setLocalDismissedIds([]);
    setInspectingDuplicateId(null);
    setShowAllDuplicates(false);
  }, [order, timezone, today]);

  const mergeCandidates = useMemo(() => {
    if (!order || isStandingRecurringOrder(order)) {
      return { likely: [] as OrderRecord[], others: [] as OrderRecord[] };
    }
    const dismissedSet = new Set<number>([
      ...(order.dismissedDuplicateOrderIds ?? []),
      ...localDismissedIds,
    ]);
    const eligible = allOrders.filter(
      (o) =>
        o.id !== order.id &&
        o.status !== 'ignored' &&
        o.status !== 'cancelled' &&
        !isStandingRecurringOrder(o)
    );
    const likelyScored: Array<{ cand: OrderRecord; score: number }> = [];
    const others: OrderRecord[] = [];
    for (const cand of eligible) {
      const isDismissed =
        dismissedSet.has(cand.id) || (cand.dismissedDuplicateOrderIds ?? []).includes(order.id);
      const score = isDismissed ? 0 : scoreDuplicateOrder(order, cand);
      if (score > 0) {
        likelyScored.push({ cand, score });
      } else {
        others.push(cand);
      }
    }
    likelyScored.sort((a, b) => b.score - a.score || b.cand.id - a.cand.id);
    return { likely: likelyScored.map((entry) => entry.cand), others };
  }, [allOrders, order, localDismissedIds]);

  const parsedChannelId = pickupChannelId ? Number(pickupChannelId) : null;
  const selectedChannel = useMemo(
    () => (parsedChannelId ? channels.find((c) => c.id === parsedChannelId) ?? null : null),
    [channels, parsedChannelId]
  );
  const channelRestrictsWeekdays = Boolean(
    selectedChannel && channelHasScheduleRestriction(selectedChannel)
  );

  const parsedOrderItems = useMemo<OrderItemLine[]>(
    () =>
      orderItems
        .map((l) => ({ trackedItemId: l.trackedItemId, quantity: Number(l.qtyText) }))
        .filter((l) => Number.isFinite(l.quantity) && l.quantity > 0),
    [orderItems]
  );

  const candidateDates = useMemo<CandidateSlotDate[]>(() => {
    if (!order) return [];
    return evaluateCandidateSlotDates({
      order,
      draftItems: parsedOrderItems,
      draftPickupChannelId: parsedChannelId,
      draftRequestedDate: requestedDate || null,
      days,
      items,
      channels,
      today,
    });
  }, [order, parsedOrderItems, parsedChannelId, requestedDate, days, items, channels, today]);

  const firstAvailable = useMemo(
    () => candidateDates.find((c) => c.isFirstAvailable) ?? null,
    [candidateDates]
  );

  const requestedDateCandidate = useMemo(
    () => (requestedDate ? candidateDates.find((c) => c.date === requestedDate) ?? null : null),
    [candidateDates, requestedDate]
  );

  const visibleCandidates = useMemo(() => {
    return candidateDates.filter((c) => {
      if (!showOffChannel && !c.channelAllowed) return false;
      if (onlyOpenDates && c.fit !== 'fits') return false;
      return true;
    });
  }, [candidateDates, showOffChannel, onlyOpenDates]);

  if (!order) return null;

  const agingHours =
    order.status === 'pre_approved' ? getAgingHoldHours(order.preApprovedAt) : null;
  const holdStatus = resolveOrderHoldStatus({
    status: order.status,
    preApprovedAt: order.preApprovedAt,
    customHoldHours: order.customHoldHours,
    holdUntil: order.holdUntil,
    defaultHoldHours: holdThresholdHours,
    timezone,
    pickupDate: order.slottedDate || order.requestedDate,
    cutoffRules: publicSnippetCutoffRules,
    showSameDay: publicSnippetShowSameDay,
  });
  const isHoldOverThreshold = holdStatus.isExpired;

  const parsedCustomHoldHours: number | null = (() => {
    const trimmed = customHoldHoursText.trim();
    if (!trimmed) return null;
    const n = Number(trimmed);
    if (!Number.isFinite(n) || n < 1 || n > 720) return null;
    return Math.round(n);
  })();
  const holdUntilDateChanged = holdUntilDate !== initialHoldUntilDate;

  const validDraftItems = parsedOrderItems;
  const itemsSummary =
    validDraftItems.length === 0
      ? 'No items assigned yet'
      : validDraftItems
          .map((l) => {
            const meta = items.find((i) => i.id === l.trackedItemId);
            return `${formatQty(l.quantity)} ${meta ? `${meta.unitLabel} ${meta.name}` : `#${l.trackedItemId}`}`;
          })
          .join(', ');

  const addItemLine = () => {
    const unused = items.find((i) => !orderItems.some((l) => l.trackedItemId === i.id)) ?? items[0];
    if (!unused) return;
    rowKeyCounter.current += 1;
    setOrderItems([
      ...orderItems,
      { rowKey: `new-${rowKeyCounter.current}`, trackedItemId: unused.id, qtyText: '1' },
    ]);
  };

  const buildDraftPatch = (): OrderSavePatch => ({
    customerName: customerName.trim() || order.customerName,
    customerEmail: customerEmail.trim() || null,
    customerPhone: customerPhone.trim() || null,
    pickupChannelId: parsedChannelId,
    requestedDate: requestedDate || null,
    isLocked,
    notes: notes.trim() || null,
    items: validDraftItems,
    clearOdooUpdatedFlag: true,
    customHoldHours: parsedCustomHoldHours,
    ...(holdUntilDateChanged ? { holdUntilDate: holdUntilDate || null } : {}),
  });

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveOrder(order.id, {
        ...buildDraftPatch(),
        status,
        slottedDate: slottedDate || null,
      });
    } finally {
      setSaving(false);
    }
  };

  const hasDraftEdits = (): boolean => {
    if ((customerName.trim() || order.customerName) !== order.customerName) return true;
    if ((customerEmail.trim() || null) !== order.customerEmail) return true;
    if ((customerPhone.trim() || null) !== order.customerPhone) return true;
    if (parsedChannelId !== order.pickupChannelId) return true;
    if ((requestedDate || null) !== order.requestedDate) return true;
    if (isLocked !== order.isLocked) return true;
    if ((parsedCustomHoldHours ?? null) !== (order.customHoldHours ?? null)) return true;
    if (holdUntilDateChanged) return true;
    const baselineNotes = getInitialGeneralNotes(order).trim() || null;
    if ((notes.trim() || null) !== baselineNotes) return true;
    if (validDraftItems.length !== order.items.length) return true;
    return validDraftItems.some(
      (line, idx) =>
        line.trackedItemId !== order.items[idx]?.trackedItemId ||
        line.quantity !== order.items[idx]?.quantity
    );
  };

  const handleSubmitExtendHold = async (payload: { addHours?: number; untilDate?: string }) => {
    if (!onExtendHold || readOnly || extendSubmitting) return;
    setExtendSubmitting(true);
    try {
      await onExtendHold(order.id, payload);
      setExtendOpen(false);
    } finally {
      setExtendSubmitting(false);
    }
  };

  const handleSubmitCancelHold = async () => {
    if (!onCancelHold || readOnly || cancelHoldSubmitting) return;
    setCancelHoldSubmitting(true);
    try {
      await onCancelHold(order.id, {
        reason: cancelHoldReason.trim() || null,
        flagCustomer: cancelHoldFlagCustomer,
      });
      setCancelHoldOpen(false);
      setCancelHoldReason('');
      setCancelHoldFlagCustomer(false);
    } finally {
      setCancelHoldSubmitting(false);
    }
  };

  const handleQuickSlot = async (targetDate: string) => {
    if (readOnly || isLocked) return;
    setSlottingTarget(targetDate);
    try {
      await onQuickSlotOrder(order.id, targetDate, hasDraftEdits() ? buildDraftPatch() : undefined);
    } finally {
      setSlottingTarget(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60"
      data-testid="order-detail-drawer"
      role="dialog"
      aria-modal="true"
      aria-label={`Order details for ${order.customerName}`}
    >
      <div className="flex h-full w-full max-w-xl flex-col border-l border-[#283340] bg-[#161D24] text-[#E6EDF3]">
        <div className="flex items-start justify-between border-b border-[#283340] px-4 py-3.5 sm:px-6 sm:py-4">
          <div className="min-w-0 flex-1 pr-3">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#8B949E]">
              <span className="capitalize">{order.source}</span>
              {order.mergedOdooNames && order.mergedOdooNames.length > 0 ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span
                    data-testid="order-merged-refs"
                    className="inline-flex items-center gap-1 rounded border border-[#38BDF8]/40 bg-[#0EA5E9]/10 px-1.5 py-0.5 font-mono text-[11px] text-[#7DD3FC]"
                    title="Full linked Odoo order chain (waitlist → active order). Notes & chatter from every step are combined, and earlier cancelled quotations will not re-import."
                  >
                    Chain: {buildOrderOdooChain(order).join(' → ')}
                  </span>
                </>
              ) : (
                order.odooQuotationName && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-[#C9D1D9]">{order.odooQuotationName}</span>
                  </>
                )
              )}
              {order.odooCreatedAtLocal && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{order.odooCreatedAtLocal}</span>
                </>
              )}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-2">
              <h2 className="truncate font-['Plus_Jakarta_Sans'] text-lg font-bold text-[#F0F6FC]">
                {order.customerName}
              </h2>
              <CustomerFlagBadge
                profile={
                  customerFlagged
                    ? {
                        customerKey: matchedCustomerProfile?.customerKey ?? '',
                        displayName: order.customerName,
                        normalizedName: order.customerName.trim().toLowerCase(),
                        normalizedEmail: order.customerEmail,
                        odooPartnerId: order.odooPartnerId,
                        isFlagged: true,
                        flagReason: customerFlagReason.trim() || null,
                        notes: customerNotes,
                        createdAt: matchedCustomerProfile?.createdAt ?? '',
                        updatedAt: matchedCustomerProfile?.updatedAt ?? '',
                      }
                    : null
                }
                summary={customerSummary}
                showReason
                testId="order-header-customer-flag"
              />
            </div>
            {requestedDate && (
              <div
                data-testid="order-header-requested-pickup"
                className="mt-1.5 inline-flex items-center gap-1.5 rounded border border-[#D97706]/50 bg-[#D97706]/15 px-2 py-0.5 text-[11px] font-semibold text-[#FBBF24]"
              >
                <Calendar className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>
                  Requested Pickup: {ISO_WEEKDAY_LABELS[getIsoWeekday(requestedDate)]},{' '}
                  {formatShortCalendarDate(requestedDate)}
                </span>
              </div>
            )}
          </div>
          <button
            type="button"
            data-testid="close-order-drawer-btn"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-[#8B949E] hover:bg-[#1E2730] hover:text-[#F0F6FC]"
            aria-label="Close order drawer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div
          ref={scrollContainerRef}
          className="flex-1 space-y-5 overflow-y-auto px-4 py-4 sm:space-y-6 sm:px-6 sm:py-5"
        >
          {/* Cancelled Hold Banner */}
          {order.status === 'cancelled' && (
            <div
              data-testid="order-cancelled-banner"
              className="flex flex-col gap-2.5 rounded-md border border-[#DC2626]/60 bg-[#DC2626]/12 px-4 py-3 text-xs text-[#FCA5A5]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-[#F87171]">
                  <Ban className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Hold Cancelled</span>
                  {order.cancelledAt && !Number.isNaN(new Date(order.cancelledAt).getTime()) && (
                    <span className="font-mono text-[11px] font-normal text-[#FCA5A5]/90">
                      · {formatDateNoYear(formatDateKeyInTimezone(new Date(order.cancelledAt), timezone))}
                    </span>
                  )}
                </div>
                {onRestoreCancelled && !readOnly && (
                  <button
                    type="button"
                    data-testid="order-restore-cancelled-btn"
                    onClick={() => void onRestoreCancelled(order.id)}
                    className="inline-flex min-h-[30px] items-center gap-1.5 rounded-md border border-[#38BDF8]/60 bg-[#0F1419] px-3 py-1 text-xs font-semibold text-[#38BDF8] transition-colors hover:bg-[#1E2730]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    Restore to Waitlist
                  </button>
                )}
              </div>
              {order.cancelReason ? (
                <p data-testid="order-cancelled-reason" className="text-xs text-[#E6EDF3]">
                  <span className="font-semibold text-[#FCA5A5]">Reason:</span> {order.cancelReason}
                </p>
              ) : (
                <p className="text-[11px] text-[#FCA5A5]/80">
                  Inventory was released and this cancellation is tracked in customer history.
                </p>
              )}
            </div>
          )}

          {/* Cancelled / Removed Odoo Quotation Reconciliation Box */}
          {order.odooMissingFlagged && (() => {
            const replacementCandidates = findReplacementCandidates(order, allOrders);
            const topReplacement = replacementCandidates[0]?.order ?? null;
            const replaceDateOpts = topReplacement
              ? resolveMergeDateOptions(order, topReplacement)
              : null;
            const hasDiffReplaceDates = Boolean(
              replaceDateOpts?.hasDifferentDates &&
                replaceDateOpts.targetDate &&
                replaceDateOpts.sourceDate
            );

            return (
              <div
                data-testid="order-reconcile-box"
                className="rounded-md border border-[#D97706]/60 bg-[#D97706]/10 p-4 text-sm"
              >
                <p className="font-semibold text-[#FBBF24]">
                  Quotation Cancelled / Removed in Odoo
                </p>
                {topReplacement ? (
                  <p className="mt-1 text-xs text-[#E6EDF3]">
                    Matches newer order{' '}
                    <span className="font-mono font-semibold text-[#7DD3FC]">
                      {topReplacement.odooQuotationName || `#${topReplacement.id}`}
                    </span>{' '}
                    ({topReplacement.status === 'waitlist'
                      ? 'new in Waitlist'
                      : topReplacement.status.replace('_', ' ')}
                    {replaceDateOpts?.sourceDate
                      ? ` · ${
                          replaceDateOpts.sourceDateKind === 'requested'
                            ? 'Requested'
                            : 'Scheduled'
                        } ${formatShortCalendarDate(replaceDateOpts.sourceDate)}`
                      : ''}
                    ).{' '}
                    {hasDiffReplaceDates && replaceDateOpts?.targetDate && replaceDateOpts?.sourceDate
                      ? `These two orders have different dates (${formatShortCalendarDate(replaceDateOpts.targetDate)} vs ${formatShortCalendarDate(replaceDateOpts.sourceDate)}). Compare them side by side to choose the date and items before approving.`
                      : 'Compare both orders side by side to review the date, items, and notes before approving.'}
                  </p>
                ) : (
                  <p className="mt-1 text-xs text-[#E6EDF3]">
                    {order.odooSuggestedConfirmed
                      ? `No matching waitlist quotation found locally, but Odoo Sales Order ${order.odooSuggestedConfirmed.odooOrderName} (${order.odooSuggestedConfirmed.partnerName}) exists.`
                      : 'This quotation is no longer active in Odoo. Compare with another active order below, or keep/remove this order.'}
                  </p>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {topReplacement && onOpenMergeReview ? (
                    <button
                      type="button"
                      disabled={readOnly}
                      data-testid="drawer-reconcile-replace-btn"
                      onClick={() => onOpenMergeReview(order.id, topReplacement.id, 'replace')}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md bg-[#0EA5E9] px-3 py-1.5 text-xs font-semibold text-[#0B1117] hover:bg-[#38BDF8] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <GitMerge className="h-3.5 w-3.5" aria-hidden="true" />
                      Review &amp; Match {topReplacement.odooQuotationName || 'New Order'}
                    </button>
                  ) : onOpenMergeReview &&
                    (mergeCandidates.likely.length > 0 || mergeCandidates.others.length > 0) ? (
                    <button
                      type="button"
                      disabled={readOnly}
                      data-testid="drawer-reconcile-compare-btn"
                      onClick={() =>
                        onOpenMergeReview(
                          order.id,
                          mergeCandidates.likely[0]?.id ?? mergeCandidates.others[0]?.id ?? null,
                          'replace'
                        )
                      }
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-[#38BDF8]/50 bg-[#0F1419] px-3 py-1.5 text-xs font-medium text-[#7DD3FC] hover:border-[#38BDF8] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <GitMerge className="h-3.5 w-3.5" aria-hidden="true" />
                      Compare &amp; Match Order
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={readOnly}
                    data-testid="drawer-reconcile-keep-btn"
                    onClick={() => void onReconcile(order.id, 'keep')}
                    className="min-h-[36px] rounded-md border border-[#283340] bg-[#1E2730] px-3 py-1.5 text-xs font-medium text-[#C9D1D9] hover:border-[#38BDF8] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    Keep Order &amp; Clear Flag
                  </button>
                  <button
                    type="button"
                    disabled={readOnly}
                    data-testid="drawer-reconcile-remove-btn"
                    onClick={() => void onReconcile(order.id, 'ignore')}
                    className="min-h-[36px] rounded-md border border-[#DC2626]/50 bg-[#DC2626]/10 px-3 py-1.5 text-xs font-medium text-[#FCA5A5] hover:border-[#F87171] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    Remove Cancelled Order
                  </button>
                  {order.odooSuggestedConfirmed && (
                    <button
                      type="button"
                      disabled={readOnly}
                      data-testid="drawer-reconcile-confirm-btn"
                      onClick={() => void onReconcile(order.id, 'confirm')}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md bg-[#16A34A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#22C55E] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Mark Confirmed
                    </button>
                  )}
                </div>
              </div>
            );
          })()}

          {/* Odoo Updated After Slotting Notice */}
          {order.odooUpdatedAfterSlot && (
            <div
              data-testid="order-odoo-updated-notice"
              className="rounded-md border border-[#38BDF8]/50 bg-[#38BDF8]/10 px-4 py-3 text-xs text-[#BAE6FD]"
            >
              Quantities or details were updated in Odoo after this order was slotted. Review items below and save to acknowledge.
            </div>
          )}

          {/* Smart Possible Duplicate Banner -> opens Side-by-Side Merge Comparison Modal */}
          {onOpenMergeReview &&
            order.status !== 'ignored' &&
            order.status !== 'cancelled' &&
            mergeCandidates.likely.length > 0 && (
              <div
                data-testid="possible-duplicate-banner"
                className="space-y-2.5 rounded-md border border-[#38BDF8]/50 bg-[#0EA5E9]/10 px-3.5 py-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-[#38BDF8]">
                    Possible Duplicate Order Found ({mergeCandidates.likely.length})
                  </p>
                  <span className="text-[11px] text-[#8B949E]">
                    Compare side by side before merging
                  </span>
                </div>

                <div className="space-y-2">
                  {(showAllDuplicates
                    ? mergeCandidates.likely
                    : mergeCandidates.likely.slice(0, 1)
                  ).map((cand, idx) => {
                    const isInspecting = inspectingDuplicateId === cand.id;
                    return (
                      <div
                        key={cand.id}
                        className="rounded-md border border-[#283340] bg-[#11171D] p-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            data-testid={
                              idx === 0
                                ? 'inspect-duplicate-btn'
                                : `inspect-duplicate-btn-${cand.id}`
                            }
                            data-candidate-id={cand.id}
                            onClick={() =>
                              setInspectingDuplicateId((prev) =>
                                prev === cand.id ? null : cand.id
                              )
                            }
                            className="group flex min-w-0 flex-1 items-center gap-2 text-left"
                          >
                            <Eye
                              className="h-3.5 w-3.5 shrink-0 text-[#38BDF8]"
                              aria-hidden="true"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-semibold text-[#F0F6FC] group-hover:text-[#38BDF8] group-hover:underline">
                                {cand.customerName}
                                {cand.odooQuotationName ? ` · ${cand.odooQuotationName}` : ''}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-[#8B949E]">
                                <span className="capitalize">{cand.status.replace('_', ' ')}</span>
                                <span>·</span>
                                <span>
                                  {cand.slottedDate
                                    ? formatShortCalendarDate(cand.slottedDate)
                                    : cand.requestedDate
                                      ? `Req ${formatShortCalendarDate(cand.requestedDate)}`
                                      : 'Unslotted'}
                                </span>
                                {cand.chatter.length > 0 && (
                                  <>
                                    <span>·</span>
                                    <span className="text-[#38BDF8]">
                                      {cand.chatter.length} chatter
                                    </span>
                                  </>
                                )}
                                <span>·</span>
                                <span className="text-[#38BDF8]">
                                  {isInspecting ? 'Hide Details' : 'Inspect Details'}
                                </span>
                              </div>
                            </div>
                          </button>

                          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                            {onDismissDuplicate && (
                              <button
                                type="button"
                                data-testid={
                                  idx === 0
                                    ? 'dismiss-duplicate-btn'
                                    : `dismiss-duplicate-btn-${cand.id}`
                                }
                                disabled={readOnly || dismissingDuplicateId === cand.id}
                                onClick={async () => {
                                  setDismissingDuplicateId(cand.id);
                                  setLocalDismissedIds((prev) =>
                                    prev.includes(cand.id) ? prev : [...prev, cand.id]
                                  );
                                  if (inspectingDuplicateId === cand.id) {
                                    setInspectingDuplicateId(null);
                                  }
                                  try {
                                    await onDismissDuplicate(order.id, cand.id);
                                  } finally {
                                    setDismissingDuplicateId(null);
                                  }
                                }}
                                className="inline-flex min-h-[32px] shrink-0 items-center rounded-md border border-[#283340] bg-[#161D24] px-2.5 py-1 text-xs font-medium text-[#C9D1D9] hover:border-[#8B949E] hover:text-[#F0F6FC] disabled:cursor-not-allowed disabled:opacity-45"
                              >
                                Not a Duplicate
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={readOnly}
                              data-testid={
                                idx === 0
                                  ? 'open-merge-duplicate-btn'
                                  : `open-merge-duplicate-btn-${cand.id}`
                              }
                              onClick={() => {
                                setInspectingDuplicateId(null);
                                onOpenMergeReview(
                                  order.id,
                                  cand.id,
                                  order.odooMissingFlagged || cand.odooMissingFlagged
                                    ? 'replace'
                                    : 'merge'
                                );
                              }}
                              className="inline-flex min-h-[32px] shrink-0 items-center gap-1.5 rounded-md bg-[#0EA5E9] px-2.5 py-1 text-xs font-semibold text-[#0B1117] hover:bg-[#38BDF8] disabled:cursor-not-allowed disabled:opacity-45"
                            >
                              <GitMerge className="h-3.5 w-3.5" aria-hidden="true" />
                              Compare &amp; Merge
                            </button>
                          </div>
                        </div>

                        {/* Expanded Quick Inspection Card */}
                        {isInspecting && (
                          <div
                            data-testid="duplicate-comparison-card"
                            className="mt-3 border-t border-[#283340] pt-3"
                          >
                            <div className="mb-2 flex items-center justify-between gap-2">
                              <span className="text-[11px] font-semibold text-[#38BDF8]">
                                Full Potential Duplicate Details
                              </span>
                              <div className="flex items-center gap-2">
                                {onSelectOrder && (
                                  <button
                                    type="button"
                                    data-testid="switch-to-duplicate-btn"
                                    onClick={() => onSelectOrder(cand.id)}
                                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#38BDF8] hover:underline"
                                  >
                                    <ExternalLink className="h-3 w-3" />
                                    Open Order
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setInspectingDuplicateId(null)}
                                  className="text-[11px] text-[#8B949E] hover:text-[#F0F6FC]"
                                >
                                  Close
                                </button>
                              </div>
                            </div>
                            <DuplicateOrderDetailsBody
                              candidate={cand}
                              items={items}
                              channels={channels}
                              chatterTestId="duplicate-compare-chatter"
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {mergeCandidates.likely.length > 1 && (
                  <button
                    type="button"
                    data-testid="toggle-extra-duplicates-btn"
                    onClick={() => setShowAllDuplicates((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#38BDF8] hover:underline"
                  >
                    {showAllDuplicates
                      ? 'Show top match only'
                      : `Show ${mergeCandidates.likely.length - 1} more possible ${
                          mergeCandidates.likely.length - 1 === 1 ? 'match' : 'matches'
                        }`}
                  </button>
                )}
              </div>
            )}

          {/* Aging / Past-Date Pre-Approved Hold Notice */}
          {order.status === 'pre_approved' &&
            (agingHours !== null ||
              holdStatus.hasExplicitHoldUntil ||
              Boolean(order.slottedDate && order.slottedDate < today)) &&
            (() => {
              const isPastDate = Boolean(order.slottedDate && order.slottedDate < today);
              const nextBumpDate = computeNextBumpDate(order, channels, today);
              const bumpLabel =
                nextBumpDate === today
                  ? `Today (${formatDateNoYear(nextBumpDate)})`
                  : formatDateNoYear(nextBumpDate);
              const parsedExtendHours = Number(extendCustomHours);
              const canApplyExtendHours =
                Number.isFinite(parsedExtendHours) &&
                parsedExtendHours >= 1 &&
                parsedExtendHours <= 720;

              return (
                <div
                  className={`flex flex-col gap-2.5 rounded-md border px-4 py-3 text-xs ${
                    isPastDate
                      ? 'border-[#DC2626]/60 bg-[#DC2626]/10 text-[#FCA5A5]'
                      : isHoldOverThreshold
                        ? 'border-[#D97706]/70 bg-[#D97706]/10 text-[#FBBF24]'
                        : 'border-[#283340] bg-[#1E2730] text-[#C9D1D9]'
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    {isPastDate && (
                      <span className="rounded bg-[#DC2626]/25 px-1.5 py-0.5 text-[10px] font-semibold text-[#F87171]">
                        Past pickup date
                      </span>
                    )}
                    {isHoldOverThreshold && (
                      <span className="rounded bg-[#D97706]/25 px-1.5 py-0.5 text-[10px] font-semibold text-[#FBBF24]">
                        Hold expired
                      </span>
                    )}
                    {agingHours !== null && (
                      <span className="font-semibold">{formatAgingBadge(agingHours)}</span>
                    )}
                    <span className="text-[#8B949E]">
                      {holdStatus.cappedByOrderCutoff && holdStatus.deadlineLabel
                        ? `Order cutoff: ${holdStatus.deadlineLabel}`
                        : holdStatus.hasExplicitHoldUntil && holdStatus.deadlineLabel
                          ? `Hold until ${holdStatus.deadlineLabel}`
                          : holdStatus.alignedToCutoffTime && holdStatus.deadlineLabel
                            ? `Order deadline: ${holdStatus.deadlineLabel}${order.customHoldHours ? ` (${holdStatus.effectiveHoldHours}h custom)` : ''}`
                            : order.customHoldHours
                              ? `Custom hold cutoff: ${holdStatus.effectiveHoldHours}h`
                              : `Pre-approved hold cutoff: ${holdThresholdHours}h`}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {onConfirmOrder && (
                      <button
                        type="button"
                        disabled={readOnly}
                        data-testid="order-confirm-hold-btn"
                        onClick={() => void onConfirmOrder(order.id)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-[#16A34A]/60 bg-[#16A34A]/15 px-3 py-1.5 text-xs font-semibold text-[#4ADE80] hover:bg-[#16A34A]/25 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        Mark Confirmed
                      </button>
                    )}
                    {onExtendHold && (
                      <button
                        type="button"
                        disabled={readOnly}
                        data-testid="order-extend-hold-btn"
                        aria-expanded={extendOpen}
                        onClick={() => setExtendOpen((prev) => !prev)}
                        className={`inline-flex min-h-[34px] items-center gap-1 rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                          extendOpen
                            ? 'border-[#FBBF24] bg-[#D97706]/25 text-[#FEF3C7]'
                            : 'border-[#F59E0B]/60 bg-[#D97706]/15 text-[#FCD34D] hover:bg-[#D97706]/25'
                        }`}
                      >
                        <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                        Extend Hold
                      </button>
                    )}
                    {onBumpOrder && order.slottedDate && (
                      <button
                        type="button"
                        disabled={readOnly}
                        data-testid="order-bump-hold-btn"
                        onClick={() => void onBumpOrder(order.id, nextBumpDate)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-[#38BDF8]/60 bg-[#0EA5E9]/15 px-3 py-1.5 text-xs font-semibold text-[#38BDF8] hover:bg-[#0EA5E9]/25 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <span>Bump</span>
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{bumpLabel}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={readOnly}
                      data-testid="order-release-hold-btn"
                      onClick={() => void onReleaseHold(order.id)}
                      className="min-h-[34px] shrink-0 whitespace-nowrap rounded-md border border-[#D97706]/70 bg-[#0F1419] px-3 py-1.5 text-xs font-semibold text-[#FBBF24] hover:bg-[#D97706]/20 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      Release Hold / Return to Waitlist
                    </button>
                    {onCancelHold && !isStandingRecurringOrder(order) && (
                      <button
                        type="button"
                        disabled={readOnly}
                        data-testid="order-hold-cancel-btn"
                        onClick={() => {
                          setExtendOpen(false);
                          setCancelHoldOpen(true);
                        }}
                        className="inline-flex min-h-[34px] shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-[#DC2626]/70 bg-[#DC2626]/15 px-3 py-1.5 text-xs font-semibold text-[#F87171] hover:bg-[#DC2626]/25 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                        Cancel Hold
                      </button>
                    )}
                  </div>

                  {extendOpen && onExtendHold && (
                    <div
                      data-testid="order-extend-hold-panel"
                      className="flex flex-col gap-2 rounded-md border border-[#F59E0B]/40 bg-[#0F1419] p-3 text-[11px]"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-[#FCD34D]">Add time:</span>
                        {[24, 48, 72].map((hrs) => (
                          <button
                            key={hrs}
                            type="button"
                            disabled={readOnly || extendSubmitting}
                            data-testid={`order-extend-${hrs}h-btn`}
                            onClick={() => void handleSubmitExtendHold({ addHours: hrs })}
                            className="min-h-[28px] rounded border border-[#F59E0B]/50 bg-[#D97706]/15 px-2.5 py-1 font-mono font-semibold text-[#FCD34D] hover:bg-[#D97706]/30 disabled:opacity-45"
                          >
                            +{hrs}h
                          </button>
                        ))}
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min={1}
                            max={720}
                            step={1}
                            aria-label="Custom extension hours"
                            data-testid="order-extend-hours-input"
                            value={extendCustomHours}
                            onChange={(e) => setExtendCustomHours(e.target.value)}
                            className="h-[28px] w-16 rounded border border-[#283340] bg-[#161D24] px-2 font-mono text-[11px] text-[#F0F6FC] focus:border-[#FBBF24] focus:outline-none"
                          />
                          <span className="text-[#8B949E]">h</span>
                          <button
                            type="button"
                            disabled={readOnly || extendSubmitting || !canApplyExtendHours}
                            data-testid="order-extend-hours-apply-btn"
                            onClick={() =>
                              void handleSubmitExtendHold({
                                addHours: Math.round(parsedExtendHours),
                              })
                            }
                            className="min-h-[28px] rounded border border-[#38BDF8]/50 bg-[#0EA5E9]/15 px-2.5 py-1 font-semibold text-[#38BDF8] hover:bg-[#0EA5E9]/25 disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            Add
                          </button>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 border-t border-[#283340] pt-2">
                        <span className="font-semibold text-[#C9D1D9]">Or hold until date:</span>
                        <input
                          type="date"
                          min={today}
                          aria-label="Extend hold until date"
                          data-testid="order-extend-date-input"
                          value={extendUntilDate}
                          onChange={(e) => setExtendUntilDate(e.target.value)}
                          className="h-[28px] rounded border border-[#283340] bg-[#161D24] px-2 font-mono text-[11px] text-[#F0F6FC] focus:border-[#FBBF24] focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={
                            readOnly ||
                            extendSubmitting ||
                            !extendUntilDate ||
                            extendUntilDate < today
                          }
                          data-testid="order-extend-date-apply-btn"
                          onClick={() =>
                            void handleSubmitExtendHold({ untilDate: extendUntilDate })
                          }
                          className="min-h-[28px] rounded border border-[#16A34A]/60 bg-[#16A34A]/15 px-2.5 py-1 font-semibold text-[#4ADE80] hover:bg-[#16A34A]/25 disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          Set Date
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

          {/* Customer History, Flag & Persistent Customer Notes */}
          {customerSummary && (
            <section
              data-testid="customer-profile-section"
              aria-label="Customer History and Notes"
              className={`rounded-lg border p-3.5 sm:p-4 ${
                customerFlagged
                  ? 'border-[#DC2626]/60 bg-[#DC2626]/8'
                  : 'border-[#283340] bg-[#11171D]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <h3 className="font-['Plus_Jakarta_Sans'] text-xs font-bold text-[#F0F6FC]">
                      Customer History &amp; Notes
                    </h3>
                    <div
                      data-testid="customer-summary-stats"
                      className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] tabular-nums text-[#C9D1D9]"
                    >
                      <span>
                        Waitlists:{' '}
                        <strong className="font-mono font-semibold text-[#F0F6FC]">
                          {customerSummary.waitlistCount}
                        </strong>
                      </span>
                      <span aria-hidden="true" className="text-[#484F58]">
                        ·
                      </span>
                      <span>
                        Completed:{' '}
                        <strong className="font-mono font-semibold text-[#4ADE80]">
                          {customerSummary.completedCount}
                        </strong>
                        {customerSummary.completionRate !== null && (
                          <span className="ml-1 font-mono text-[#8B949E]">
                            ({customerSummary.completionRate}%)
                          </span>
                        )}
                      </span>
                      {customerSummary.cancelledCount > 0 && (
                        <>
                          <span aria-hidden="true" className="text-[#484F58]">
                            ·
                          </span>
                          <span className="text-[#F87171]">
                            Cancelled:{' '}
                            <strong className="font-mono font-semibold">
                              {customerSummary.cancelledCount}
                            </strong>
                          </span>
                        </>
                      )}
                      {customerSummary.notCompletedCount > 0 && (
                        <>
                          <span aria-hidden="true" className="text-[#484F58]">
                            ·
                          </span>
                          <span className="text-[#FBBF24]">
                            Not completed:{' '}
                            <strong className="font-mono font-semibold">
                              {customerSummary.notCompletedCount}
                            </strong>
                          </span>
                        </>
                      )}
                      {customerSummary.standingOrderCount > 0 && (
                        <>
                          <span aria-hidden="true" className="text-[#484F58]">
                            ·
                          </span>
                          <span className="text-[#7DD3FC]">
                            Standing: {customerSummary.standingOrderCount}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {onSaveCustomerProfile && (
                  <button
                    type="button"
                    disabled={readOnly || savingCustomerProfile}
                    data-testid="customer-flag-toggle-btn"
                    onClick={async () => {
                      const nextFlagged = !customerFlagged;
                      setCustomerFlagged(nextFlagged);
                      setSavingCustomerProfile(true);
                      try {
                        await onSaveCustomerProfile({
                          customerKey: matchedCustomerProfile?.customerKey ?? null,
                          displayName: customerName.trim() || order.customerName,
                          email: customerEmail.trim() || order.customerEmail,
                          odooPartnerId: order.odooPartnerId,
                          isFlagged: nextFlagged,
                          flagReason: nextFlagged ? customerFlagReason.trim() || null : null,
                          notes: customerNotes,
                        });
                      } catch {
                        setCustomerFlagged(!nextFlagged);
                      } finally {
                        setSavingCustomerProfile(false);
                      }
                    }}
                    className={`inline-flex min-h-[30px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                      customerFlagged
                        ? 'border-[#DC2626]/70 bg-[#DC2626]/20 text-[#FCA5A5] hover:bg-[#DC2626]/30'
                        : 'border-[#283340] bg-[#161D24] text-[#C9D1D9] hover:border-[#DC2626]/60 hover:text-[#FCA5A5]'
                    }`}
                  >
                    <Flag
                      className={`h-3.5 w-3.5 ${
                        customerFlagged ? 'fill-[#DC2626]/50 text-[#F87171]' : 'text-[#8B949E]'
                      }`}
                      aria-hidden="true"
                    />
                    {customerFlagged ? 'Flagged' : 'Flag Customer'}
                  </button>
                )}
              </div>

              {customerFlagged && (
                <div className="mt-2.5">
                  <label
                    htmlFor="customer-flag-reason"
                    className="mb-1 block text-[11px] font-medium text-[#FCA5A5]"
                  >
                    Flag Reason (optional)
                  </label>
                  <input
                    id="customer-flag-reason"
                    data-testid="customer-flag-reason-input"
                    type="text"
                    disabled={readOnly}
                    maxLength={240}
                    placeholder="e.g., No-show on pre-order, didn't place order after hold..."
                    value={customerFlagReason}
                    onChange={(e) => setCustomerFlagReason(e.target.value)}
                    className="min-h-[34px] w-full rounded-md border border-[#DC2626]/40 bg-[#0F1419] px-2.5 py-1.5 text-xs text-[#F0F6FC] placeholder:text-[#6E7681] focus:border-[#F87171] focus:outline-none disabled:opacity-60"
                  />
                </div>
              )}

              <div className="mt-2.5">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label
                    htmlFor="customer-profile-notes"
                    className="text-[11px] font-medium text-[#C9D1D9]"
                  >
                    Customer Notes
                  </label>
                  <span className="text-[10px] text-[#8B949E]">
                    Follows this customer across all orders
                  </span>
                </div>
                <textarea
                  id="customer-profile-notes"
                  data-testid="customer-notes-input"
                  rows={2}
                  disabled={readOnly}
                  maxLength={5000}
                  placeholder="Record no-shows, late pickups, missed pre-orders, or general customer notes..."
                  value={customerNotes}
                  onChange={(e) => setCustomerNotes(e.target.value)}
                  className="w-full rounded-md border border-[#283340] bg-[#0F1419] px-2.5 py-1.5 text-xs text-[#F0F6FC] placeholder:text-[#6E7681] focus:border-[#38BDF8] focus:outline-none disabled:opacity-60"
                />
              </div>

              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                {customerHistoryOrders.length > 0 ? (
                  <button
                    type="button"
                    data-testid="customer-history-toggle-btn"
                    onClick={() => setShowCustomerHistory((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#38BDF8] hover:underline"
                  >
                    {showCustomerHistory ? (
                      <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {showCustomerHistory
                      ? 'Hide order history'
                      : `View order history (${customerHistoryOrders.length})`}
                  </button>
                ) : (
                  <span className="text-[11px] text-[#8B949E]">No waitlist orders recorded yet</span>
                )}

                {onSaveCustomerProfile &&
                  !readOnly &&
                  (customerNotes.trim() !== (matchedCustomerProfile?.notes ?? '').trim() ||
                    (customerFlagged ? customerFlagReason.trim() : '') !==
                      (matchedCustomerProfile?.flagReason ?? '').trim()) && (
                    <button
                      type="button"
                      disabled={savingCustomerProfile}
                      data-testid="customer-profile-save-btn"
                      onClick={async () => {
                        setSavingCustomerProfile(true);
                        try {
                          await onSaveCustomerProfile({
                            customerKey: matchedCustomerProfile?.customerKey ?? null,
                            displayName: customerName.trim() || order.customerName,
                            email: customerEmail.trim() || order.customerEmail,
                            odooPartnerId: order.odooPartnerId,
                            isFlagged: customerFlagged,
                            flagReason: customerFlagged
                              ? customerFlagReason.trim() || null
                              : null,
                            notes: customerNotes,
                          });
                        } finally {
                          setSavingCustomerProfile(false);
                        }
                      }}
                      className="inline-flex min-h-[30px] items-center gap-1 rounded-md bg-[#0EA5E9] px-3 py-1 text-xs font-semibold text-[#0B1117] hover:bg-[#38BDF8] disabled:opacity-50"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      {savingCustomerProfile ? 'Saving...' : 'Save Customer Notes'}
                    </button>
                  )}
              </div>

              {showCustomerHistory && customerHistoryOrders.length > 0 && (
                <div
                  data-testid="customer-history-list"
                  className="mt-2.5 max-h-44 space-y-1.5 overflow-y-auto border-t border-[#283340] pt-2.5"
                >
                  {customerHistoryOrders.map((hist) => {
                    const isCurrent = hist.id === order.id;
                    const dateLabel = hist.slottedDate
                      ? formatDateNoYear(hist.slottedDate)
                      : hist.requestedDate
                        ? `Req ${formatDateNoYear(hist.requestedDate)}`
                        : hist.createdAt.slice(0, 10);
                    const statusLabel =
                      hist.status === 'confirmed'
                        ? 'Completed'
                        : hist.status === 'cancelled'
                          ? 'Cancelled'
                          : hist.status === 'ignored'
                            ? 'Dismissed'
                            : hist.status === 'pre_approved'
                              ? 'Pre-Approved'
                              : hist.status === 'slotted'
                                ? 'Slotted'
                                : 'Waitlist';
                    const statusColor =
                      hist.status === 'confirmed'
                        ? 'text-[#4ADE80]'
                        : hist.status === 'cancelled' ||
                            hist.status === 'ignored' ||
                            hist.odooMissingFlagged
                          ? 'text-[#F87171]'
                          : hist.status === 'pre_approved'
                            ? 'text-[#FBBF24]'
                            : 'text-[#8B949E]';
                    const qtySummary = hist.items
                      .map((l) => {
                        const it = items.find((i) => i.id === l.trackedItemId);
                        return `${formatQty(l.quantity)} ${it?.name ?? `#${l.trackedItemId}`}`;
                      })
                      .join(', ');

                    return (
                      <div
                        key={hist.id}
                        data-testid={`customer-history-row-${hist.id}`}
                        className={`flex items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-[11px] ${
                          isCurrent
                            ? 'border-[#38BDF8]/50 bg-[#0EA5E9]/10'
                            : 'border-[#283340]/80 bg-[#0F1419]'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2">
                            <span className="font-mono tabular-nums text-[#E6EDF3]">
                              {dateLabel}
                            </span>
                            <span className={`font-semibold ${statusColor}`}>{statusLabel}</span>
                            {hist.odooQuotationName && (
                              <span className="font-mono text-[10px] text-[#8B949E]">
                                {hist.odooQuotationName}
                              </span>
                            )}
                            {isCurrent && (
                              <span className="text-[10px] font-medium text-[#38BDF8]">
                                (Current)
                              </span>
                            )}
                          </div>
                          {hist.status === 'cancelled' && hist.cancelReason && (
                            <p className="truncate text-[10px] text-[#FCA5A5]">
                              Reason: {hist.cancelReason}
                            </p>
                          )}
                          {qtySummary && (
                            <p className="truncate text-[10px] text-[#8B949E]">{qtySummary}</p>
                          )}
                        </div>
                        {!isCurrent && onSelectOrder && (
                          <button
                            type="button"
                            onClick={() => onSelectOrder(hist.id)}
                            className="shrink-0 text-[11px] font-medium text-[#38BDF8] hover:underline"
                          >
                            Open
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* 1. Order Items (Top of card for immediate visibility & quick edits) */}
          <fieldset disabled={readOnly} className="contents">
          <section
            data-testid="order-items-section"
            aria-label="Order Items"
            className="rounded-lg border border-[#283340] bg-[#11171D] p-3.5 sm:p-4"
          >
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <h3 className="font-['Plus_Jakarta_Sans'] text-sm font-bold text-[#F0F6FC]">
                  Items
                </h3>
                {validDraftItems.length > 0 && (
                  <span className="truncate font-mono text-[11px] tabular-nums text-[#8B949E]">
                    {itemsSummary}
                  </span>
                )}
              </div>
              <button
                type="button"
                data-testid="order-add-item-line-btn"
                onClick={addItemLine}
                disabled={items.length === 0}
                className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[#38BDF8] hover:underline disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Item
              </button>
            </div>
            {orderItems.length === 0 ? (
              <p className="text-xs text-[#8B949E]">
                No items assigned yet. Add items here or dismiss if unrelated.
              </p>
            ) : (
              <div className="space-y-2">
                {orderItems.map((line, idx) => (
                  <div key={line.rowKey} className="flex items-center gap-2">
                    <select
                      data-testid={`order-item-select-${idx}`}
                      value={line.trackedItemId}
                      onChange={(e) => {
                        const next = [...orderItems];
                        next[idx] = { ...line, trackedItemId: Number(e.target.value) };
                        setOrderItems(next);
                      }}
                      className="min-h-[38px] flex-1 rounded-md border border-[#283340] bg-[#0F1419] px-3 py-1.5 text-sm text-[#F0F6FC] focus:border-[#38BDF8] focus:outline-none"
                    >
                      {items.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name} ({item.unitLabel})
                        </option>
                      ))}
                    </select>
                    <input
                      data-testid={`order-item-qty-${idx}`}
                      type="text"
                      inputMode="decimal"
                      placeholder="Qty"
                      value={line.qtyText}
                      onChange={(e) => {
                        const raw = e.target.value;
                        if (raw !== '' && !/^\d*\.?\d*$/.test(raw)) return;
                        const next = [...orderItems];
                        next[idx] = { ...line, qtyText: raw };
                        setOrderItems(next);
                      }}
                      className="min-h-[38px] w-20 rounded-md border border-[#283340] bg-[#0F1419] px-2.5 py-1.5 font-mono text-sm tabular-nums text-[#F0F6FC] placeholder:text-[#6E7681] focus:border-[#38BDF8] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setOrderItems(orderItems.filter((_, i) => i !== idx))}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-[#8B949E] hover:bg-[#1E2730] hover:text-[#F87171]"
                      aria-label="Remove item line"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
          </fieldset>

          {/* 2. Pickup & Schedule (Compact fields + Click-to-Expand Inline Availability Picker) */}
          {order.status !== 'ignored' && order.status !== 'cancelled' && (
            <section
              data-testid="order-scheduler-panel"
              aria-label="Schedule Pickup Slot"
              className="rounded-lg border border-[#283340] bg-[#11171D] p-3.5 sm:p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CalendarCheck className="h-4 w-4 text-[#38BDF8]" aria-hidden="true" />
                  <h3 className="font-['Plus_Jakarta_Sans'] text-sm font-bold text-[#F0F6FC]">
                    Pickup &amp; Schedule
                  </h3>
                </div>
                {order.slottedDate && order.status !== 'waitlist' && (
                  <span className="font-mono text-xs tabular-nums text-[#38BDF8]">
                    Scheduled: {formatShortCalendarDate(order.slottedDate)}
                  </span>
                )}
              </div>

              {/* Compact 2-Column Row: Pickup Date + Pickup Channel */}
              <fieldset disabled={readOnly} className="contents">
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="order-slotted-date"
                    className="mb-1 block text-xs font-medium text-[#C9D1D9]"
                  >
                    Pickup Date
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="order-slotted-date"
                      data-testid="order-slotted-date-input"
                      type="date"
                      value={slottedDate}
                      onChange={(e) => {
                        setSlottedDate(e.target.value);
                        if (e.target.value && status === 'waitlist') {
                          setStatus('slotted');
                        }
                      }}
                      className="min-h-[38px] min-w-0 flex-1 rounded-md border border-[#283340] bg-[#0F1419] px-2.5 py-1.5 font-mono text-xs text-[#F0F6FC] focus:border-[#38BDF8] focus:outline-none"
                    />
                    {slottedDate && (
                      <button
                        type="button"
                        data-testid="clear-slotted-date-btn"
                        onClick={() => {
                          setSlottedDate('');
                          setStatus('waitlist');
                        }}
                        className="min-h-[38px] shrink-0 rounded-md border border-[#283340] bg-[#0F1419] px-2.5 py-1.5 text-xs font-medium text-[#8B949E] hover:text-[#F0F6FC]"
                      >
                        Unassign
                      </button>
                    )}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="order-channel"
                    className="mb-1 flex items-center justify-between gap-2 text-xs font-medium text-[#C9D1D9]"
                  >
                    <span>Pickup Channel</span>
                    {selectedChannel && channelHasScheduleRestriction(selectedChannel) && (
                      <span className="truncate font-mono text-[11px] text-[#8B949E]">
                        {selectedChannel.allowedWeekdays.length > 0
                          ? selectedChannel.allowedWeekdays
                              .map((d) => ISO_WEEKDAY_LABELS[d])
                              .join(' / ')
                          : `${(selectedChannel.specificDates ?? []).length} event date(s)`}
                      </span>
                    )}
                  </label>
                  <select
                    id="order-channel"
                    data-testid="order-channel-select"
                    value={pickupChannelId}
                    onChange={(e) => setPickupChannelId(e.target.value)}
                    className="min-h-[38px] w-full rounded-md border border-[#283340] bg-[#0F1419] px-2.5 py-1.5 text-sm text-[#F0F6FC] focus:border-[#38BDF8] focus:outline-none"
                  >
                    <option value="">Unassigned / Any Day</option>
                    {channels.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {order.freeTextPickup && (
                <p className="mt-1.5 text-[11px] text-[#8B949E]">
                  Form pickup text: {order.freeTextPickup}
                </p>
              )}

              {/* Requested Pickup Date (Subtle when empty, amber when customer specified a date) */}
              <div
                className={`mt-3 rounded-md border p-2.5 ${
                  requestedDate
                    ? 'border-[#D97706]/40 bg-[#D97706]/8'
                    : 'border-[#283340] bg-[#0F1419]/60'
                }`}
              >
                <div className="flex items-end gap-2">
                  <div className="flex-1">
                    <label
                      htmlFor="order-requested-date"
                      className={`mb-1 flex items-center gap-1.5 text-xs font-medium ${
                        requestedDate ? 'font-semibold text-[#FBBF24]' : 'text-[#8B949E]'
                      }`}
                    >
                      <Calendar className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Requested Pickup Date</span>
                    </label>
                    <input
                      id="order-requested-date"
                      data-testid="order-requested-date-input"
                      type="date"
                      value={requestedDate}
                      onChange={(e) => setRequestedDate(e.target.value)}
                      className="min-h-[36px] w-full rounded-md border border-[#283340] bg-[#0F1419] px-2.5 py-1.5 font-mono text-xs text-[#F0F6FC] focus:border-[#FBBF24] focus:outline-none"
                    />
                  </div>
                  {requestedDate && (
                    <button
                      type="button"
                      data-testid="clear-requested-date-btn"
                      onClick={() => setRequestedDate('')}
                      className="min-h-[36px] shrink-0 rounded-md border border-[#283340] bg-[#0F1419] px-2.5 py-1.5 text-xs font-medium text-[#8B949E] hover:text-[#F0F6FC]"
                    >
                      Clear
                    </button>
                  )}
                </div>
                {requestedDate && order.slottedDate !== requestedDate && (
                  <button
                    type="button"
                    data-testid="slot-requested-date-btn"
                    disabled={isLocked || slottingTarget !== null}
                    onClick={() => void handleQuickSlot(requestedDate)}
                    className={`mt-2 flex min-h-[36px] w-full items-center justify-between gap-2 rounded-md border px-3 py-1.5 text-left text-xs font-semibold transition-colors disabled:opacity-50 ${
                      requestedDateCandidate?.fit === 'fits'
                        ? 'border-[#22C55E]/60 bg-[#16A34A]/15 text-[#4ADE80] hover:bg-[#16A34A]/25'
                        : 'border-[#D97706]/60 bg-[#D97706]/15 text-[#FBBF24] hover:bg-[#D97706]/25'
                    }`}
                  >
                    <span className="truncate">
                      {slottingTarget === requestedDate
                        ? 'Scheduling...'
                        : `Slot on Requested Date · ${ISO_WEEKDAY_LABELS[getIsoWeekday(requestedDate)]}, ${formatShortCalendarDate(requestedDate)}`}
                    </span>
                    {requestedDateCandidate && (
                      <span className="shrink-0 font-mono text-[11px]">
                        {fitStyle(requestedDateCandidate.fit).label}
                      </span>
                    )}
                  </button>
                )}
              </div>

              {isLocked && (
                <p className="mt-3 rounded-md border border-[#38BDF8]/40 bg-[#38BDF8]/10 px-3 py-2 text-xs text-[#BAE6FD]">
                  This order is locked. Unlock it below before rescheduling to a different date.
                </p>
              )}

              {/* Primary 1-Tap Schedule First Available Action */}
              {validDraftItems.length === 0 ? (
                <p className="mt-3 rounded-md border border-[#283340] bg-[#0F1419] px-3 py-2 text-xs text-[#8B949E]">
                  Add at least one item above to see live availability and the earliest open date.
                </p>
              ) : firstAvailable ? (
                <button
                  type="button"
                  data-testid="schedule-first-available-btn"
                  disabled={readOnly || isLocked || slottingTarget !== null}
                  onClick={() => void handleQuickSlot(firstAvailable.date)}
                  className="mt-3 flex min-h-[42px] w-full items-center justify-between gap-2 rounded-md bg-[#0EA5E9] px-3.5 py-2 text-left text-sm font-semibold text-[#0B1117] transition-colors hover:bg-[#38BDF8] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      {slottingTarget === firstAvailable.date
                        ? 'Scheduling...'
                        : `Schedule First Available · ${formatCandidateDateLabel(
                            firstAvailable.date,
                            firstAvailable.isoWeekday,
                            firstAvailable.isToday
                          )}`}
                    </span>
                  </span>
                  {firstAvailable.items.length === 1 && (
                    <span className="shrink-0 font-mono text-xs font-bold tabular-nums">
                      {formatQty(firstAvailable.items[0].afterOpen)} left
                    </span>
                  )}
                </button>
              ) : (
                <div
                  data-testid="no-open-slot-notice"
                  className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#D97706]/50 bg-[#D97706]/10 px-3 py-2 text-xs text-[#FBBF24]"
                >
                  <span>No dates fit above safety buffer in the next {weeks} weeks.</span>
                  <button
                    type="button"
                    data-testid="drawer-extend-weeks-btn"
                    onClick={onExtendWeeks}
                    className="shrink-0 rounded border border-[#D97706]/70 bg-[#0F1419] px-2.5 py-1 text-xs font-semibold text-[#FBBF24] hover:bg-[#D97706]/20"
                  >
                    Load +2 Weeks
                  </button>
                </div>
              )}
              </fieldset>

              {/* Click-to-Expand Inline Date Availability Picker (Zero nested scroll) */}
              {candidateDates.length > 0 && (() => {
                const openCount = candidateDates.filter(
                  (c) => (showOffChannel || c.channelAllowed) && c.fit === 'fits'
                ).length;
                const INITIAL_VISIBLE_LIMIT = 10;
                const displayedCandidates = showAllAvailabilityDates
                  ? visibleCandidates
                  : visibleCandidates.slice(0, INITIAL_VISIBLE_LIMIT);
                const hiddenCount = Math.max(0, visibleCandidates.length - displayedCandidates.length);

                return (
                  <div className="mt-3 border-t border-[#283340] pt-3">
                    <button
                      type="button"
                      data-testid="toggle-availability-picker-btn"
                      aria-expanded={availabilityExpanded}
                      onClick={() => setAvailabilityExpanded((prev) => !prev)}
                      className="flex min-h-[38px] w-full items-center justify-between gap-2 rounded-md border border-[#283340] bg-[#0F1419] px-3 py-2 text-left text-xs transition-colors hover:border-[#38BDF8]/60"
                    >
                      <span className="flex min-w-0 items-center gap-2 font-medium text-[#E6EDF3]">
                        <Calendar className="h-3.5 w-3.5 shrink-0 text-[#38BDF8]" aria-hidden="true" />
                        <span className="truncate">
                          {availabilityExpanded
                            ? 'Hide Date Availability'
                            : 'Pick From Available Dates'}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2 text-[11px] text-[#8B949E]">
                        {validDraftItems.length > 0 ? (
                          <span className={openCount > 0 ? 'text-[#4ADE80]' : 'text-[#FBBF24]'}>
                            {openCount} open
                          </span>
                        ) : (
                          <span>{visibleCandidates.length} dates</span>
                        )}
                        {availabilityExpanded ? (
                          <ChevronUp className="h-4 w-4 text-[#8B949E]" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-4 w-4 text-[#8B949E]" aria-hidden="true" />
                        )}
                      </span>
                    </button>

                    {availabilityExpanded && (
                      <div className="mt-2.5 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="text-[11px] text-[#8B949E]">
                            Tap a date to slot ({visibleCandidates.length})
                          </span>
                          <div className="flex items-center gap-3">
                            {validDraftItems.length > 0 && (
                              <button
                                type="button"
                                data-testid="filter-open-dates-btn"
                                onClick={() => setOnlyOpenDates((prev) => !prev)}
                                className={`text-xs font-medium transition-colors ${
                                  onlyOpenDates
                                    ? 'text-[#4ADE80]'
                                    : 'text-[#8B949E] hover:text-[#E6EDF3]'
                                }`}
                              >
                                {onlyOpenDates ? 'Showing open only' : 'Open only'}
                              </button>
                            )}
                            {channelRestrictsWeekdays && (
                              <button
                                type="button"
                                data-testid="toggle-off-channel-dates-btn"
                                onClick={() => setShowOffChannel((prev) => !prev)}
                                className={`text-xs font-medium transition-colors ${
                                  showOffChannel
                                    ? 'text-[#38BDF8]'
                                    : 'text-[#8B949E] hover:text-[#E6EDF3]'
                                }`}
                              >
                                {showOffChannel ? 'Hide off-channel' : 'Show off-channel'}
                              </button>
                            )}
                          </div>
                        </div>

                        {visibleCandidates.length === 0 ? (
                          <div className="rounded-md border border-[#283340] bg-[#0F1419] px-3 py-4 text-center text-xs text-[#8B949E]">
                            No matching dates in the current {weeks}-week window.{' '}
                            {onlyOpenDates && (
                              <button
                                type="button"
                                onClick={() => setOnlyOpenDates(false)}
                                className="font-medium text-[#38BDF8] hover:underline"
                              >
                                Show all dates
                              </button>
                            )}
                          </div>
                        ) : (
                          <>
                            <div
                              data-testid="slot-availability-list"
                              className="divide-y divide-[#283340] rounded-md border border-[#283340] bg-[#0F1419]"
                            >
                              {displayedCandidates.map((cand) => {
                                const style = fitStyle(cand.fit);
                                const isBusy = slottingTarget === cand.date;
                                return (
                                  <button
                                    key={cand.date}
                                    type="button"
                                    data-testid={`slot-candidate-${cand.date}`}
                                    disabled={readOnly || isLocked || slottingTarget !== null}
                                    onClick={() => void handleQuickSlot(cand.date)}
                                    className={`flex min-h-[46px] w-full flex-col gap-0.5 px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                                      cand.isCurrentSlot ? 'bg-[#38BDF8]/10' : style.rowHover
                                    }`}
                                  >
                                    <div className="flex w-full items-center justify-between gap-2">
                                      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                                        <span className="font-semibold text-[#F0F6FC]">
                                          {formatCandidateDateLabel(
                                            cand.date,
                                            cand.isoWeekday,
                                            cand.isToday
                                          )}
                                        </span>
                                        {cand.isFirstAvailable && (
                                          <span className="font-semibold text-[#4ADE80]">
                                            Earliest
                                          </span>
                                        )}
                                        {cand.isCurrentSlot && (
                                          <span className="font-semibold text-[#38BDF8]">
                                            Current
                                          </span>
                                        )}
                                        {cand.isRequestedDate && (
                                          <span className="font-semibold text-[#FBBF24]">
                                            Requested
                                          </span>
                                        )}
                                        {!cand.channelAllowed && (
                                          <span className="text-[#8B949E]">Off-channel</span>
                                        )}
                                      </div>
                                      <span
                                        className={`shrink-0 text-xs font-semibold ${style.text}`}
                                      >
                                        {isBusy ? 'Slotting...' : style.label}
                                      </span>
                                    </div>

                                    {cand.items.length > 0 && (
                                      <div className="flex flex-col gap-0.5 font-mono text-[11px] tabular-nums text-[#C9D1D9]">
                                        {cand.items.map((snap) => (
                                          <div
                                            key={snap.trackedItemId}
                                            className="flex flex-wrap items-center justify-between gap-x-2"
                                          >
                                            <span className="truncate text-[#8B949E]">
                                              {cand.items.length > 1 ? `${snap.itemName}: ` : ''}
                                              {formatQty(snap.currentOpen)} open →{' '}
                                              <span
                                                className={
                                                  snap.minDownstreamEnding < 0
                                                    ? 'font-semibold text-[#F87171]'
                                                    : snap.minDownstreamOpen < 0
                                                      ? 'font-semibold text-[#FBBF24]'
                                                      : 'font-semibold text-[#4ADE80]'
                                                }
                                              >
                                                {snap.afterEnding < 0
                                                  ? `${formatQty(snap.afterEnding)} short`
                                                  : snap.afterOpen < 0
                                                    ? `${formatQty(snap.afterOpen)} buffer`
                                                    : `${formatQty(snap.afterOpen)} left`}
                                              </span>
                                            </span>
                                            {snap.constrainingDate && (
                                              <span className="text-[10px] text-[#FBBF24]">
                                                dips {formatShortCalendarDate(snap.constrainingDate)}
                                              </span>
                                            )}
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </button>
                                );
                              })}
                            </div>

                            {(hiddenCount > 0 || showAllAvailabilityDates) &&
                              visibleCandidates.length > INITIAL_VISIBLE_LIMIT && (
                                <button
                                  type="button"
                                  data-testid="show-all-availability-dates-btn"
                                  onClick={() => setShowAllAvailabilityDates((prev) => !prev)}
                                  className="w-full rounded-md border border-[#283340] bg-[#0F1419] px-3 py-1.5 text-center text-xs font-medium text-[#38BDF8] hover:border-[#38BDF8]/60"
                                >
                                  {showAllAvailabilityDates
                                    ? 'Show fewer dates'
                                    : `Show all ${visibleCandidates.length} dates (+${hiddenCount} more)`}
                                </button>
                              )}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}
            </section>
          )}

          {/* 3. Status Pipeline + Pre-Approve Trigger */}
          <fieldset disabled={readOnly} className="contents">
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-[#C9D1D9]">Status</label>
              <button
                type="button"
                data-testid="order-lock-toggle-btn"
                onClick={() => setIsLocked((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                  isLocked
                    ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-[#38BDF8]'
                    : 'border-[#283340] bg-[#1E2730] text-[#8B949E] hover:text-[#E6EDF3]'
                }`}
              >
                {isLocked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                {isLocked ? 'Locked Slot' : 'Unlocked'}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {STATUS_STEPS.map((step) => (
                <button
                  key={step.value}
                  type="button"
                  data-testid={`order-status-${step.value}`}
                  onClick={() => setStatus(step.value)}
                  className={`min-h-[38px] whitespace-nowrap rounded-md border px-2 py-1.5 text-xs font-medium transition-colors ${
                    status === step.value
                      ? 'border-[#38BDF8] bg-[#0EA5E9] text-[#0B1117]'
                      : 'border-[#283340] bg-[#0F1419] text-[#C9D1D9] hover:border-[#3B4958]'
                  }`}
                >
                  {step.label}
                </button>
              ))}
            </div>
            {order.status !== 'ignored' && order.status !== 'cancelled' && (
              <>
                <div
                  data-testid="order-hold-override-section"
                  className="rounded-md border border-[#283340] bg-[#11171D] p-3"
                >
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <CalendarClock className="h-3.5 w-3.5 text-[#FCD34D]" aria-hidden="true" />
                      <span className="text-xs font-semibold text-[#C9D1D9]">
                        Custom Hold Time
                      </span>
                    </div>
                    <span className="text-[11px] text-[#8B949E]">
                      {holdUntilDate
                        ? `Hold until ${formatDateNoYear(holdUntilDate)}`
                        : parsedCustomHoldHours
                          ? `${parsedCustomHoldHours}h override (default ${holdThresholdHours}h)`
                          : `Using default (${holdThresholdHours}h)`}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <div className="mb-1 flex items-center justify-between">
                        <label
                          htmlFor="order-custom-hold-hours"
                          className="text-[11px] font-medium text-[#8B949E]"
                        >
                          Custom Duration (hours)
                        </label>
                        {customHoldHoursText && (
                          <button
                            type="button"
                            data-testid="order-custom-hold-clear-btn"
                            onClick={() => setCustomHoldHoursText('')}
                            className="text-[10px] font-medium text-[#38BDF8] hover:underline"
                          >
                            Use default
                          </button>
                        )}
                      </div>
                      <input
                        id="order-custom-hold-hours"
                        data-testid="order-custom-hold-hours-input"
                        type="number"
                        min={1}
                        max={720}
                        step={1}
                        placeholder={`Default (${holdThresholdHours}h)`}
                        value={customHoldHoursText}
                        onChange={(e) => setCustomHoldHoursText(e.target.value)}
                        className="w-full rounded-md border border-[#283340] bg-[#0F1419] px-2.5 py-1.5 font-mono text-xs text-[#F0F6FC] placeholder:text-[#6E7681] focus:border-[#38BDF8] focus:outline-none"
                      />
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {[
                          { hrs: 24, label: '24h' },
                          { hrs: 48, label: '48h' },
                          { hrs: 72, label: '72h' },
                          { hrs: 96, label: '96h' },
                          { hrs: 168, label: '1 wk' },
                        ].map((preset) => (
                          <button
                            key={preset.hrs}
                            type="button"
                            data-testid={`order-custom-hold-preset-${preset.hrs}`}
                            onClick={() => setCustomHoldHoursText(String(preset.hrs))}
                            className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium transition-colors ${
                              parsedCustomHoldHours === preset.hrs
                                ? 'border-[#FBBF24] bg-[#D97706]/25 text-[#FEF3C7]'
                                : 'border-[#283340] bg-[#0F1419] text-[#8B949E] hover:border-[#3B4958] hover:text-[#E6EDF3]'
                            }`}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div className="mb-1 flex items-center justify-between">
                        <label
                          htmlFor="order-hold-until-date"
                          className="text-[11px] font-medium text-[#8B949E]"
                        >
                          Or Hold Until Date
                        </label>
                        {holdUntilDate && (
                          <button
                            type="button"
                            data-testid="order-hold-until-clear-btn"
                            onClick={() => setHoldUntilDate('')}
                            className="text-[10px] font-medium text-[#38BDF8] hover:underline"
                          >
                            Clear date
                          </button>
                        )}
                      </div>
                      <input
                        id="order-hold-until-date"
                        data-testid="order-hold-until-date-input"
                        type="date"
                        min={today}
                        value={holdUntilDate}
                        onChange={(e) => setHoldUntilDate(e.target.value)}
                        className="w-full rounded-md border border-[#283340] bg-[#0F1419] px-2.5 py-1.5 font-mono text-xs text-[#F0F6FC] focus:border-[#38BDF8] focus:outline-none"
                      />
                      <p className="mt-1 text-[10px] text-[#6E7681]">
                        When set, overrides the hour window through this date.
                      </p>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  data-testid="order-pre-approve-btn"
                  onClick={() =>
                    void onPreApprove(order.id, {
                      customHoldHours: parsedCustomHoldHours,
                      ...(holdUntilDateChanged ? { holdUntilDate: holdUntilDate || null } : {}),
                    })
                  }
                  className="min-h-[40px] w-full rounded-md border border-[#22C55E]/60 bg-[#16A34A]/15 px-4 py-2 text-sm font-semibold text-[#4ADE80] transition-colors hover:bg-[#16A34A]/25"
                >
                  Pre-Approve &amp; Open Copy Message
                </button>
              </>
            )}
          </section>

          {/* 4. General Notes (Strictly internal notes, never duplicating Odoo order details) */}
          <section className="border-t border-[#283340] pt-4">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label htmlFor="order-notes" className="text-xs font-semibold text-[#C9D1D9]">
                Notes
              </label>
              <span className="text-[11px] text-[#8B949E]">General farm notes</span>
            </div>
            <textarea
              id="order-notes"
              data-testid="order-notes-input"
              rows={2}
              placeholder="Add general notes for this order..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full rounded-md border border-[#283340] bg-[#0F1419] px-3 py-2 text-sm text-[#F0F6FC] placeholder:text-[#6E7681] focus:border-[#38BDF8] focus:outline-none"
            />
          </section>

          {/* 5. Customer Contact Details */}
          <section className="grid grid-cols-1 gap-3 border-t border-[#283340] pt-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <CustomerAutocompleteInput
                id="order-customer-name"
                testId="order-customer-name-input"
                label="Customer Name"
                labelRight={
                  order.customerNameOverridden ? (
                    <span className="text-[11px] text-[#38BDF8]">
                      Local override preserved on Odoo sync
                    </span>
                  ) : undefined
                }
                value={customerName}
                odooConfigured={odooConfigured}
                onChange={setCustomerName}
                onSelectCustomer={(cust) => {
                  if (cust.email) setCustomerEmail(cust.email);
                  if (cust.phone) setCustomerPhone(cust.phone);
                }}
              />
            </div>

            <div>
              <label htmlFor="order-email" className="mb-1 block text-xs font-medium text-[#C9D1D9]">
                Email
              </label>
              <input
                id="order-email"
                data-testid="order-email-input"
                type="email"
                value={customerEmail}
                onChange={(e) => setCustomerEmail(e.target.value)}
                className="min-h-[38px] w-full rounded-md border border-[#283340] bg-[#0F1419] px-3 py-1.5 text-sm text-[#F0F6FC] focus:border-[#38BDF8] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="order-phone" className="mb-1 block text-xs font-medium text-[#C9D1D9]">
                Phone
              </label>
              <input
                id="order-phone"
                data-testid="order-phone-input"
                type="text"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                className="min-h-[38px] w-full rounded-md border border-[#283340] bg-[#0F1419] px-3 py-1.5 text-sm text-[#F0F6FC] focus:border-[#38BDF8] focus:outline-none"
              />
            </div>
          </section>
          </fieldset>

          {/* 6. Raw Odoo Quotation Payload & Lines */}
          {(order.odooRawNotes || order.odooRawLines.length > 0) && (
            <div className="border-t border-[#283340] pt-4" data-testid="order-odoo-raw-section">
              <h3 className="text-xs font-semibold text-[#C9D1D9]">Odoo Order Details</h3>
              {order.odooRawLines.length > 0 && (
                <ul className="mt-2 space-y-1 text-xs text-[#C9D1D9]">
                  {order.odooRawLines.map((rawLine, idx) => (
                    <li key={idx} className="font-mono text-[#C9D1D9]">
                      • {rawLine}
                    </li>
                  ))}
                </ul>
              )}
              {order.odooRawNotes && (
                <pre className="mt-2 whitespace-pre-wrap rounded-md border border-[#283340] bg-[#0F1419] p-3 font-sans text-xs text-[#C9D1D9]">
                  {order.odooRawNotes}
                </pre>
              )}
            </div>
          )}

          {/* Synced Odoo Chatter Thread (Filtered comment & email messages) */}
          {order.source === 'odoo' && (
            <div className="border-t border-[#283340] pt-4" data-testid="order-chatter-section">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-xs font-semibold text-[#F0F6FC]">
                  Odoo Chatter ({order.chatter.length})
                </h3>
                <span className="text-[11px] text-[#8B949E]">Comments &amp; Emails · Local Time</span>
              </div>
              {order.chatter.length === 0 ? (
                <p className="text-xs text-[#8B949E]">No comment or email messages synced yet.</p>
              ) : (
                <div className="space-y-3">
                  {order.chatter.map((msg) => (
                    <div
                      key={msg.id}
                      data-testid={`chatter-msg-${msg.odooMessageId}`}
                      className="rounded-md border border-[#283340] bg-[#0F1419] p-3"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs text-[#8B949E]">
                        <span className="inline-flex items-center gap-1.5 font-medium text-[#E6EDF3]">
                          {msg.messageType === 'email' ? (
                            <Mail className="h-3.5 w-3.5 text-[#38BDF8]" aria-hidden="true" />
                          ) : (
                            <MessageSquare className="h-3.5 w-3.5 text-[#8B949E]" aria-hidden="true" />
                          )}
                          {msg.authorName}
                        </span>
                        <span className="font-mono text-[11px] tabular-nums">
                          {msg.createdAtLocal}
                        </span>
                      </div>
                      <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-[#C9D1D9]">
                        {msg.bodyText}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Inline Cancel Hold Confirmation Panel */}
        {!readOnly &&
          cancelHoldOpen &&
          onCancelHold &&
          order.status !== 'ignored' &&
          order.status !== 'cancelled' &&
          !isStandingRecurringOrder(order) && (
            <div
              data-testid="order-cancel-hold-panel"
              className="space-y-2.5 border-t border-[#DC2626]/50 bg-[#1B1317] px-4 py-3 text-xs sm:px-6"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-[#F87171]">
                  <Ban className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Cancel Hold — releases inventory &amp; tracks in customer history</span>
                </div>
                <button
                  type="button"
                  disabled={cancelHoldSubmitting}
                  onClick={() => setCancelHoldOpen(false)}
                  className="text-[11px] text-[#8B949E] hover:text-[#F0F6FC]"
                >
                  Close
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { key: 'deadline', label: 'Missed deadline' },
                  { key: 'mind', label: 'Changed mind' },
                  { key: 'noshow', label: 'No-show' },
                ].map((preset) => (
                  <button
                    key={preset.key}
                    type="button"
                    disabled={cancelHoldSubmitting}
                    data-testid={`order-cancel-reason-${preset.key}`}
                    onClick={() => setCancelHoldReason(preset.label)}
                    className={`min-h-[26px] rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      cancelHoldReason === preset.label
                        ? 'border-[#F87171] bg-[#DC2626]/30 text-[#FEE2E2]'
                        : 'border-[#283340] bg-[#0F1419] text-[#C9D1D9] hover:border-[#DC2626]/60 hover:text-[#FCA5A5]'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <input
                type="text"
                maxLength={240}
                disabled={cancelHoldSubmitting}
                aria-label="Cancellation reason"
                data-testid="order-cancel-reason-input"
                placeholder="Optional reason (e.g. Missed 4pm deadline, changed mind)..."
                value={cancelHoldReason}
                onChange={(e) => setCancelHoldReason(e.target.value)}
                className="min-h-[34px] w-full rounded-md border border-[#283340] bg-[#0F1419] px-2.5 py-1.5 text-xs text-[#F0F6FC] placeholder:text-[#6E7681] focus:border-[#F87171] focus:outline-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-[#FCA5A5]">
                  <input
                    type="checkbox"
                    disabled={cancelHoldSubmitting}
                    data-testid="order-cancel-flag-checkbox"
                    checked={cancelHoldFlagCustomer}
                    onChange={(e) => setCancelHoldFlagCustomer(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-[#DC2626]/60 bg-[#0F1419] accent-[#DC2626]"
                  />
                  Also flag customer
                </label>
                <button
                  type="button"
                  disabled={cancelHoldSubmitting}
                  data-testid="order-cancel-confirm-btn"
                  onClick={() => void handleSubmitCancelHold()}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md bg-[#DC2626] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#B91C1C] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                  {cancelHoldSubmitting ? 'Cancelling...' : 'Confirm Cancel Hold'}
                </button>
              </div>
            </div>
          )}

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#283340] px-4 py-3.5 sm:px-6 sm:py-4">
          {readOnly ? (
            <>
              <span className="text-xs font-medium text-[#7DD3FC]">
                Read-only backup preview — exit preview to edit this order
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled
                  data-testid="order-save-btn"
                  className="min-h-[40px] whitespace-nowrap rounded-md bg-[#0EA5E9] px-5 py-2 text-sm font-semibold text-[#0B1117] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  Save Changes
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {onOpenMergeReview &&
                  order.status !== 'ignored' &&
                  order.status !== 'cancelled' &&
                  (mergeCandidates.likely.length > 0 || mergeCandidates.others.length > 0) && (
                    <button
                      type="button"
                      data-testid="toggle-merge-panel-btn"
                      onClick={() =>
                        onOpenMergeReview(
                          order.id,
                          mergeCandidates.likely[0]?.id ?? null,
                          order.odooMissingFlagged ? 'replace' : 'merge'
                        )
                      }
                      className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-md border border-[#38BDF8]/50 bg-[#1E2730] px-3 py-1.5 text-xs font-medium text-[#38BDF8] hover:bg-[#25313D]"
                    >
                      <GitMerge className="h-3.5 w-3.5" />
                      Compare &amp; Merge...
                    </button>
                  )}
                {onCancelHold &&
                  order.status !== 'ignored' &&
                  order.status !== 'cancelled' &&
                  !isStandingRecurringOrder(order) && (
                    <button
                      type="button"
                      data-testid="order-cancel-hold-btn"
                      aria-expanded={cancelHoldOpen}
                      onClick={() => setCancelHoldOpen((prev) => !prev)}
                      className={`inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors ${
                        cancelHoldOpen
                          ? 'border-[#F87171] bg-[#DC2626]/30 text-[#FEE2E2]'
                          : 'border-[#DC2626]/60 bg-[#DC2626]/12 text-[#F87171] hover:bg-[#DC2626]/25'
                      }`}
                    >
                      <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                      Cancel Hold
                    </button>
                  )}
                {order.source === 'odoo' &&
                  order.status !== 'ignored' &&
                  order.status !== 'cancelled' && (
                    <button
                      type="button"
                      data-testid="order-ignore-btn"
                      onClick={() => void onIgnore(order.id)}
                      className="min-h-[38px] whitespace-nowrap rounded-md border border-[#283340] bg-[#1E2730] px-3 py-1.5 text-xs font-medium text-[#C9D1D9] hover:border-[#F87171] hover:text-[#F87171]"
                    >
                      Dismiss / Ignore
                    </button>
                  )}
                {order.status === 'ignored' && (
                  <button
                    type="button"
                    data-testid="order-restore-ignored-btn"
                    onClick={() => void onRestoreIgnored(order.id)}
                    className="min-h-[38px] whitespace-nowrap rounded-md border border-[#38BDF8]/60 bg-[#1E2730] px-3 py-1.5 text-xs font-medium text-[#38BDF8]"
                  >
                    Restore to Waitlist
                  </button>
                )}
                {order.source === 'standing' &&
                  order.standingOrderId &&
                  onEditStandingRule && (
                    <button
                      type="button"
                      data-testid="order-edit-standing-rule-btn"
                      onClick={() =>
                        onEditStandingRule(
                          order.standingOrderId!,
                          order.standingOccurrenceDate ?? undefined
                        )
                      }
                      className="min-h-[38px] whitespace-nowrap rounded-md border border-[#38BDF8]/50 bg-[#1E2730] px-3 py-1.5 text-xs font-medium text-[#38BDF8] hover:border-[#38BDF8]"
                    >
                      Edit Standing Rule
                    </button>
                  )}
                {order.source === 'standing' &&
                  order.standingOrderId &&
                  order.standingOccurrenceDate && (
                    <button
                      type="button"
                      data-testid="order-skip-standing-btn"
                      onClick={() =>
                        void onSkipStandingOccurrence(
                          order.standingOrderId!,
                          order.standingOccurrenceDate!
                        )
                      }
                      className="min-h-[38px] whitespace-nowrap rounded-md border border-[#283340] bg-[#1E2730] px-3 py-1.5 text-xs font-medium text-[#FBBF24] hover:border-[#FBBF24]"
                    >
                      Skip This Week
                    </button>
                  )}
                {order.source !== 'odoo' && (
                  <button
                    type="button"
                    data-testid="order-delete-btn"
                    onClick={() => void onDeleteOrder(order.id)}
                    className="min-h-[38px] whitespace-nowrap rounded-md border border-[#283340] bg-[#1E2730] px-3 py-1.5 text-xs font-medium text-[#F87171] hover:border-[#F87171]"
                  >
                    Delete
                  </button>
                )}
              </div>

              <button
                type="button"
                disabled={saving}
                data-testid="order-save-btn"
                onClick={() => void handleSave()}
                className="min-h-[40px] whitespace-nowrap rounded-md bg-[#0EA5E9] px-5 py-2 text-sm font-semibold text-[#0B1117] transition-colors hover:bg-[#38BDF8] disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
