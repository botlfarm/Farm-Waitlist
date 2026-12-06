import { CalendarClock, Pause, Pencil, Play, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  findMatchingCustomerProfile,
  normalizeCustomerEmail,
} from '../shared/customerProfiles';
import { formatQty } from '../shared/generators';
import {
  ISO_WEEKDAY_LABELS,
  addDays,
  computeStandingOccurrenceDates,
  formatDateNoYear,
} from '../shared/timezone';
import type {
  CustomerProfile,
  OrderItemLine,
  PickupChannel,
  StandingCadence,
  StandingOrder,
  StandingOrderRevision,
  TrackedItem,
} from '../shared/types';
import { CustomerAutocompleteInput } from './CustomerAutocompleteInput';
import { CustomerFlagBadge } from './CustomerFlagBadge';

export interface StandingOrderUpdatePayload {
  customerName: string;
  customerContact: string | null;
  pickupChannelId: number | null;
  cadence: StandingCadence;
  weekday: number;
  notes: string | null;
  items: OrderItemLine[];
  effectiveDate: string;
  editingRevisionId?: number;
}

interface StandingOrdersViewProps {
  today: string;
  items: TrackedItem[];
  channels: PickupChannel[];
  standingOrders: StandingOrder[];
  customerProfiles?: CustomerProfile[];
  odooConfigured?: boolean;
  readOnly?: boolean;
  initialEditTarget?: { standingOrderId: number; effectiveDate?: string } | null;
  onClearInitialEditTarget?: () => void;
  onCreate: (payload: {
    customerName: string;
    customerContact?: string;
    pickupChannelId?: number | null;
    cadence: StandingCadence;
    weekday: number;
    startDate: string;
    isActive: boolean;
    notes?: string;
    items: OrderItemLine[];
  }) => Promise<void>;
  onUpdate?: (id: number, payload: StandingOrderUpdatePayload) => Promise<void>;
  onDeleteRevision?: (standingId: number, revisionId: number) => Promise<void>;
  onToggleActive: (standing: StandingOrder) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
}

export function StandingOrdersView({
  today,
  items,
  channels,
  standingOrders,
  customerProfiles = [],
  odooConfigured = false,
  readOnly = false,
  initialEditTarget = null,
  onClearInitialEditTarget,
  onCreate,
  onUpdate,
  onDeleteRevision,
  onToggleActive,
  onDelete,
}: StandingOrdersViewProps) {
  const activeItems = items.filter((i) => i.isActive);
  const itemsById = new Map(items.map((i) => [i.id, i]));
  const channelsById = new Map(channels.map((c) => [c.id, c]));

  // Create form state
  const [customerName, setCustomerName] = useState('');
  const [customerContact, setCustomerContact] = useState('');
  const [pickupChannelId, setPickupChannelId] = useState('');
  const [cadence, setCadence] = useState<StandingCadence>('weekly');
  const [weekday, setWeekday] = useState<number>(6); // Default Saturday
  const [startDate, setStartDate] = useState(today);
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Array<{ trackedItemId: number; qtyText: string }>>(
    activeItems[0] ? [{ trackedItemId: activeItems[0].id, qtyText: '1' }] : []
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Edit modal state
  const [editingRule, setEditingRule] = useState<StandingOrder | null>(null);
  const [editingRevisionId, setEditingRevisionId] = useState<number | null>(null);
  const [editCustomerName, setEditCustomerName] = useState('');
  const [editCustomerContact, setEditCustomerContact] = useState('');
  const [editPickupChannelId, setEditPickupChannelId] = useState('');
  const [editCadence, setEditCadence] = useState<StandingCadence>('weekly');
  const [editWeekday, setEditWeekday] = useState<number>(6);
  const [editNotes, setEditNotes] = useState('');
  const [editLines, setEditLines] = useState<Array<{ trackedItemId: number; qtyText: string }>>([]);
  const [editEffectiveDate, setEditEffectiveDate] = useState(today);
  const [editError, setEditError] = useState<string | null>(null);
  const [editSaving, setEditSaving] = useState(false);

  const openEditModal = (
    rule: StandingOrder,
    options?: { revision?: StandingOrderRevision; effectiveDate?: string }
  ) => {
    const src = options?.revision ?? rule;
    setEditingRule(rule);
    setEditingRevisionId(options?.revision ? options.revision.id : null);
    setEditCustomerName(src.customerName);
    setEditCustomerContact(src.customerContact ?? '');
    setEditPickupChannelId(src.pickupChannelId ? String(src.pickupChannelId) : '');
    setEditCadence(src.cadence);
    setEditWeekday(src.weekday);
    setEditNotes(src.notes ?? '');
    setEditLines(
      src.items.length > 0
        ? src.items.map((l) => ({
            trackedItemId: l.trackedItemId,
            qtyText: String(l.quantity),
          }))
        : activeItems[0]
          ? [{ trackedItemId: activeItems[0].id, qtyText: '1' }]
          : []
    );
    const defaultEff = options?.revision
      ? options.revision.effectiveDate >= today
        ? options.revision.effectiveDate
        : today
      : options?.effectiveDate && options.effectiveDate >= today
        ? options.effectiveDate
        : today;
    setEditEffectiveDate(defaultEff);
    setEditError(null);
  };

  const closeEditModal = () => {
    setEditingRule(null);
    setEditingRevisionId(null);
    setEditError(null);
  };

  // Support deep-linking from OrderDetailDrawer ("Edit Standing Rule")
  useEffect(() => {
    if (!initialEditTarget) return;
    const rule = standingOrders.find((r) => r.id === initialEditTarget.standingOrderId);
    if (rule) {
      openEditModal(rule, { effectiveDate: initialEditTarget.effectiveDate });
    }
    onClearInitialEditTarget?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialEditTarget, standingOrders]);

  const upcomingOccurrencesForEdit = useMemo(() => {
    if (!editingRule) return [];
    return computeStandingOccurrenceDates(
      {
        cadence: editingRule.cadence,
        weekday: editingRule.weekday,
        startDate: editingRule.startDate,
      },
      addDays(today, 1),
      addDays(today, 95)
    ).slice(0, 2);
  }, [editingRule, today]);

  const addLine = () => {
    const nextItem =
      activeItems.find((i) => !lines.some((l) => l.trackedItemId === i.id)) ?? activeItems[0];
    if (!nextItem) return;
    setLines([...lines, { trackedItemId: nextItem.id, qtyText: '1' }]);
  };

  const addEditLine = () => {
    const nextItem =
      activeItems.find((i) => !editLines.some((l) => l.trackedItemId === i.id)) ?? activeItems[0];
    if (!nextItem) return;
    setEditLines([...editLines, { trackedItemId: nextItem.id, qtyText: '1' }]);
  };

  const handleSubmit = async () => {
    setError(null);
    if (!customerName.trim()) {
      setError('Customer name is required.');
      return;
    }
    const validLines: OrderItemLine[] = lines
      .map((l) => ({ trackedItemId: l.trackedItemId, quantity: Number(l.qtyText) }))
      .filter((l) => Number.isFinite(l.quantity) && l.quantity > 0);
    if (validLines.length === 0) {
      setError('Add at least one Tracked Item.');
      return;
    }
    setSaving(true);
    try {
      await onCreate({
        customerName: customerName.trim(),
        customerContact: customerContact.trim() || undefined,
        pickupChannelId: pickupChannelId ? Number(pickupChannelId) : null,
        cadence,
        weekday,
        startDate,
        isActive: true,
        notes: notes.trim() || undefined,
        items: validLines,
      });
      setCustomerName('');
      setCustomerContact('');
      setNotes('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create standing order');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async () => {
    if (!editingRule || !onUpdate) return;
    setEditError(null);
    if (!editCustomerName.trim()) {
      setEditError('Customer name is required.');
      return;
    }
    const validLines: OrderItemLine[] = editLines
      .map((l) => ({ trackedItemId: l.trackedItemId, quantity: Number(l.qtyText) }))
      .filter((l) => Number.isFinite(l.quantity) && l.quantity > 0);
    if (validLines.length === 0) {
      setEditError('Add at least one Tracked Item with a positive quantity.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(editEffectiveDate)) {
      setEditError('Choose a valid effective date.');
      return;
    }
    if (editEffectiveDate < today) {
      setEditError('Effective date cannot be in the past.');
      return;
    }

    setEditSaving(true);
    try {
      await onUpdate(editingRule.id, {
        customerName: editCustomerName.trim(),
        customerContact: editCustomerContact.trim() || null,
        pickupChannelId: editPickupChannelId ? Number(editPickupChannelId) : null,
        cadence: editCadence,
        weekday: editWeekday,
        notes: editNotes.trim() || null,
        items: validLines,
        effectiveDate: editEffectiveDate,
        ...(editingRevisionId ? { editingRevisionId } : {}),
      });
      closeEditModal();
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to update standing order');
    } finally {
      setEditSaving(false);
    }
  };

  const formatItemsSummary = (itemLines: OrderItemLine[]) =>
    itemLines
      .map((l) => {
        const item = itemsById.get(l.trackedItemId);
        return `${formatQty(l.quantity)} ${item?.unitLabel ?? ''} ${item?.name ?? ''}`.trim();
      })
      .join(' + ');

  const isScheduledFutureEdit =
    Boolean(editingRule) &&
    editEffectiveDate > today &&
    editEffectiveDate > (editingRule?.startDate ?? today);

  return (
    <main className="mx-auto max-w-6xl px-6 py-8" data-testid="standing-orders-view">
      <div className="mb-6">
        <h1 className="font-['Plus_Jakarta_Sans'] text-2xl font-bold text-[#F0F6FC]">
          Standing Recurring Orders
        </h1>
        <p className="mt-1 text-sm text-[#8B949E]">
          Active standing rules materialize automatically onto the calendar as locked slots before
          ASAP waitlist orders are scheduled. Edit any rule to adjust quantities, items, or timing
          immediately or starting on a future date.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Create Standing Rule Form */}
        <section className="rounded-lg border border-[#283340] bg-[#161D24] p-5 lg:col-span-5">
          <h2 className="font-['Plus_Jakarta_Sans'] text-base font-bold text-[#F0F6FC]">
            Add Standing Order Rule
          </h2>

          {error && (
            <div className="mt-3 rounded-md border border-[#DC2626]/60 bg-[#DC2626]/10 p-3 text-xs text-[#F87171]">
              {error}
            </div>
          )}

          <fieldset disabled={readOnly} className="contents">
            <div className="mt-4 space-y-4">
              <CustomerAutocompleteInput
                id="so-name"
                testId="standing-customer-input"
                label="Customer Name"
                value={customerName}
                placeholder="e.g., Oak Street Bakery"
                odooConfigured={odooConfigured}
                onChange={setCustomerName}
                onSelectCustomer={(cust) => {
                  const contact = [cust.phone, cust.email].filter(Boolean).join(' · ');
                  if (contact) setCustomerContact(contact);
                }}
              />

              <div>
                <label
                  htmlFor="so-contact"
                  className="mb-1 block text-xs font-medium text-[#C9D1D9]"
                >
                  Phone / Email
                </label>
                <input
                  id="so-contact"
                  data-testid="standing-contact-input"
                  type="text"
                  value={customerContact}
                  onChange={(e) => setCustomerContact(e.target.value)}
                  placeholder="Optional contact info"
                  className="min-h-[40px] w-full rounded-md border border-[#283340] bg-[#0F1419] px-3 py-2 text-sm text-[#F0F6FC] placeholder:text-[#6E7681]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="so-cadence"
                    className="mb-1 block text-xs font-medium text-[#C9D1D9]"
                  >
                    Cadence
                  </label>
                  <select
                    id="so-cadence"
                    data-testid="standing-cadence-select"
                    value={cadence}
                    onChange={(e) => setCadence(e.target.value as StandingCadence)}
                    className="min-h-[40px] w-full rounded-md border border-[#283340] bg-[#0F1419] px-3 py-2 text-sm text-[#F0F6FC]"
                  >
                    <option value="weekly">Weekly</option>
                    <option value="biweekly">Bi-Weekly</option>
                    <option value="monthly">Monthly</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="so-weekday"
                    className="mb-1 block text-xs font-medium text-[#C9D1D9]"
                  >
                    Pickup Day
                  </label>
                  <select
                    id="so-weekday"
                    data-testid="standing-weekday-select"
                    value={weekday}
                    onChange={(e) => setWeekday(Number(e.target.value))}
                    className="min-h-[40px] w-full rounded-md border border-[#283340] bg-[#0F1419] px-3 py-2 text-sm text-[#F0F6FC]"
                  >
                    {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                      <option key={d} value={d}>
                        {ISO_WEEKDAY_LABELS[d]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="so-channel"
                    className="mb-1 block text-xs font-medium text-[#C9D1D9]"
                  >
                    Pickup Channel
                  </label>
                  <select
                    id="so-channel"
                    data-testid="standing-channel-select"
                    value={pickupChannelId}
                    onChange={(e) => setPickupChannelId(e.target.value)}
                    className="min-h-[40px] w-full rounded-md border border-[#283340] bg-[#0F1419] px-3 py-2 text-sm text-[#F0F6FC]"
                  >
                    <option value="">Any / Unassigned</option>
                    {channels.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="so-start"
                    className="mb-1 block text-xs font-medium text-[#C9D1D9]"
                  >
                    Start Date
                  </label>
                  <input
                    id="so-start"
                    data-testid="standing-start-date-input"
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="min-h-[40px] w-full rounded-md border border-[#283340] bg-[#0F1419] px-3 py-2 font-mono text-sm text-[#F0F6FC]"
                  />
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-medium text-[#C9D1D9]">Recurring Items</label>
                  <button
                    type="button"
                    onClick={addLine}
                    disabled={activeItems.length === 0}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#38BDF8] hover:underline disabled:opacity-40"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Item
                  </button>
                </div>
                {activeItems.length === 0 ? (
                  <p className="text-xs text-[#8B949E]">Add Tracked Items in Settings first.</p>
                ) : (
                  <div className="space-y-2">
                    {lines.map((line, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <select
                          data-testid={`standing-item-select-${idx}`}
                          value={line.trackedItemId}
                          onChange={(e) => {
                            const next = [...lines];
                            next[idx] = { ...line, trackedItemId: Number(e.target.value) };
                            setLines(next);
                          }}
                          className="min-h-[38px] flex-1 rounded-md border border-[#283340] bg-[#0F1419] px-2.5 py-1.5 text-sm text-[#F0F6FC]"
                        >
                          {activeItems.map((i) => (
                            <option key={i.id} value={i.id}>
                              {i.name} ({i.unitLabel})
                            </option>
                          ))}
                        </select>
                        <input
                          data-testid={`standing-item-qty-${idx}`}
                          type="text"
                          inputMode="decimal"
                          placeholder="Qty"
                          value={line.qtyText}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (raw !== '' && !/^\d*\.?\d*$/.test(raw)) return;
                            const next = [...lines];
                            next[idx] = { ...line, qtyText: raw };
                            setLines(next);
                          }}
                          className="min-h-[38px] w-20 rounded-md border border-[#283340] bg-[#0F1419] px-2 py-1.5 font-mono text-sm tabular-nums text-[#F0F6FC] placeholder:text-[#6E7681]"
                        />
                        {lines.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setLines(lines.filter((_, i) => i !== idx))}
                            aria-label="Remove item"
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[#283340] bg-[#0F1419] text-[#8B949E] hover:border-[#F87171] hover:text-[#F87171]"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label
                  htmlFor="so-notes"
                  className="mb-1 block text-xs font-medium text-[#C9D1D9]"
                >
                  Notes
                </label>
                <input
                  id="so-notes"
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional recurring note"
                  className="min-h-[40px] w-full rounded-md border border-[#283340] bg-[#0F1419] px-3 py-2 text-sm text-[#F0F6FC] placeholder:text-[#6E7681]"
                />
              </div>

              <button
                type="button"
                disabled={readOnly || saving || activeItems.length === 0}
                data-testid="standing-submit-btn"
                onClick={() => void handleSubmit()}
                className="min-h-[40px] w-full rounded-md bg-[#0EA5E9] px-4 py-2 text-sm font-semibold text-[#0B1117] transition-colors hover:bg-[#38BDF8] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {saving ? 'Creating...' : 'Create Standing Order'}
              </button>
            </div>
          </fieldset>
        </section>

        {/* Standing Orders Table */}
        <section className="rounded-lg border border-[#283340] bg-[#161D24] p-5 lg:col-span-7">
          <h2 className="font-['Plus_Jakarta_Sans'] text-base font-bold text-[#F0F6FC]">
            Configured Rules ({standingOrders.length})
          </h2>

          {standingOrders.length === 0 ? (
            <p className="mt-6 text-sm text-[#8B949E]">
              No standing recurring orders configured yet.
            </p>
          ) : (
            <div className="mt-4 divide-y divide-[#283340]">
              {standingOrders.map((rule) => {
                const ch = rule.pickupChannelId ? channelsById.get(rule.pickupChannelId) : null;
                const scheduledChanges = rule.scheduledChanges ?? [];
                return (
                  <div
                    key={rule.id}
                    data-testid={`standing-rule-${rule.id}`}
                    className="flex flex-col gap-2.5 py-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-[#F0F6FC]">
                            {rule.customerName}
                          </span>
                          <CustomerFlagBadge
                            profile={findMatchingCustomerProfile(
                              {
                                customerName: rule.customerName,
                                customerEmail: normalizeCustomerEmail(rule.customerContact),
                                odooPartnerId: null,
                              },
                              customerProfiles
                            )}
                            testId={`customer-flag-standing-${rule.id}`}
                          />
                          <span
                            className={`text-xs font-medium ${
                              rule.isActive ? 'text-[#4ADE80]' : 'text-[#8B949E]'
                            }`}
                          >
                            {rule.isActive ? 'Active' : 'Paused'}
                          </span>
                          {rule.startDate > today && (
                            <span className="rounded bg-[#0EA5E9]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#38BDF8]">
                              Starts {formatDateNoYear(rule.startDate)}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-xs text-[#8B949E]">
                          <span className="capitalize">{rule.cadence}</span> on{' '}
                          {ISO_WEEKDAY_LABELS[rule.weekday]}
                          {ch ? ` · ${ch.name}` : ''}
                          {rule.customerContact ? ` · ${rule.customerContact}` : ''}
                        </div>
                        <div className="mt-1 font-mono text-xs tabular-nums text-[#C9D1D9]">
                          {formatItemsSummary(rule.items)}
                        </div>
                        {rule.notes && (
                          <div className="mt-1 text-xs text-[#8B949E]">{rule.notes}</div>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        {onUpdate && (
                          <button
                            type="button"
                            disabled={readOnly}
                            data-testid={`standing-edit-${rule.id}`}
                            onClick={() => openEditModal(rule)}
                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-[#283340] bg-[#0F1419] px-3 py-1.5 text-xs font-medium text-[#38BDF8] hover:border-[#38BDF8] disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            Edit
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={readOnly}
                          data-testid={`standing-toggle-${rule.id}`}
                          onClick={() => void onToggleActive(rule)}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-[#283340] bg-[#0F1419] px-3 py-1.5 text-xs font-medium text-[#E6EDF3] hover:border-[#38BDF8] disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          {rule.isActive ? (
                            <>
                              <Pause className="h-3.5 w-3.5" />
                              Pause
                            </>
                          ) : (
                            <>
                              <Play className="h-3.5 w-3.5" />
                              Resume
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={readOnly}
                          data-testid={`standing-delete-${rule.id}`}
                          onClick={() => void onDelete(rule.id)}
                          className="flex h-9 w-9 items-center justify-center rounded-md border border-[#283340] bg-[#0F1419] text-[#8B949E] hover:border-[#F87171] hover:text-[#F87171] disabled:cursor-not-allowed disabled:opacity-45"
                          aria-label={`Delete standing order for ${rule.customerName}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    {scheduledChanges.length > 0 && (
                      <div className="space-y-1.5 pl-1">
                        {scheduledChanges.map((rev) => {
                          const revCh = rev.pickupChannelId
                            ? channelsById.get(rev.pickupChannelId)
                            : null;
                          return (
                            <div
                              key={rev.id}
                              data-testid={`standing-revision-${rev.id}`}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#F59E0B]/40 bg-[#D97706]/10 px-3 py-2 text-xs"
                            >
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[#FDE68A]">
                                <CalendarClock className="h-3.5 w-3.5 shrink-0 text-[#FBBF24]" />
                                <span className="font-semibold">
                                  Starting {formatDateNoYear(rev.effectiveDate)}:
                                </span>
                                <span className="capitalize text-[#FEF3C7]">
                                  {rev.cadence} on {ISO_WEEKDAY_LABELS[rev.weekday]}
                                  {revCh ? ` · ${revCh.name}` : ''}
                                </span>
                                <span className="font-mono text-[#FEF3C7]">
                                  · {formatItemsSummary(rev.items)}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                {onUpdate && (
                                  <button
                                    type="button"
                                    disabled={readOnly}
                                    data-testid={`standing-revision-edit-${rev.id}`}
                                    onClick={() => openEditModal(rule, { revision: rev })}
                                    className="rounded border border-[#F59E0B]/50 bg-[#0F1419] px-2 py-0.5 text-[11px] font-medium text-[#FCD34D] hover:border-[#FBBF24] disabled:opacity-45"
                                  >
                                    Edit
                                  </button>
                                )}
                                {onDeleteRevision && (
                                  <button
                                    type="button"
                                    disabled={readOnly}
                                    data-testid={`standing-revision-delete-${rev.id}`}
                                    onClick={() => void onDeleteRevision(rule.id, rev.id)}
                                    className="rounded border border-[#DC2626]/50 bg-[#0F1419] px-2 py-0.5 text-[11px] font-medium text-[#FCA5A5] hover:border-[#F87171] disabled:opacity-45"
                                  >
                                    Cancel Change
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Edit Standing Order Modal */}
      {editingRule && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-standing-title"
          data-testid="standing-edit-modal"
          onClick={closeEditModal}
        >
          <div
            className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-lg border border-[#283340] bg-[#161D24] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#283340] px-5 py-4">
              <div>
                <h2
                  id="edit-standing-title"
                  className="font-['Plus_Jakarta_Sans'] text-base font-bold text-[#F0F6FC]"
                >
                  {editingRevisionId ? 'Edit Scheduled Standing Change' : 'Modify Standing Order'}
                </h2>
                <p className="mt-0.5 text-xs text-[#8B949E]">
                  {editingRule.customerName} · Currently{' '}
                  <span className="capitalize">{editingRule.cadence}</span> on{' '}
                  {ISO_WEEKDAY_LABELS[editingRule.weekday]}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close edit standing order dialog"
                onClick={closeEditModal}
                className="flex h-8 w-8 items-center justify-center rounded-md text-[#8B949E] hover:bg-[#1E2730] hover:text-[#F0F6FC]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {editError && (
                <div className="rounded-md border border-[#DC2626]/60 bg-[#DC2626]/10 p-3 text-xs text-[#F87171]">
                  {editError}
                </div>
              )}

              {/* Effective Date Picker Card */}
              <div className="rounded-md border border-[#0EA5E9]/40 bg-[#0EA5E9]/10 p-3.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#38BDF8]">
                  <CalendarClock className="h-4 w-4 shrink-0" />
                  <span>When should this change take effect?</span>
                </div>
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="standing-edit-eff-today-btn"
                    onClick={() => setEditEffectiveDate(today)}
                    className={`rounded border px-2.5 py-1 text-xs font-medium transition-colors ${
                      editEffectiveDate === today
                        ? 'border-[#38BDF8] bg-[#0EA5E9]/25 text-[#F0F6FC]'
                        : 'border-[#283340] bg-[#0F1419] text-[#C9D1D9] hover:border-[#38BDF8]/60'
                    }`}
                  >
                    Immediately (Today · {formatDateNoYear(today)})
                  </button>
                  {upcomingOccurrencesForEdit[0] && (
                    <button
                      type="button"
                      data-testid="standing-edit-eff-next-btn"
                      onClick={() => setEditEffectiveDate(upcomingOccurrencesForEdit[0])}
                      className={`rounded border px-2.5 py-1 text-xs font-medium transition-colors ${
                        editEffectiveDate === upcomingOccurrencesForEdit[0]
                          ? 'border-[#38BDF8] bg-[#0EA5E9]/25 text-[#F0F6FC]'
                          : 'border-[#283340] bg-[#0F1419] text-[#C9D1D9] hover:border-[#38BDF8]/60'
                      }`}
                    >
                      Next {formatDateNoYear(upcomingOccurrencesForEdit[0])}
                    </button>
                  )}
                  {upcomingOccurrencesForEdit[1] && (
                    <button
                      type="button"
                      data-testid="standing-edit-eff-following-btn"
                      onClick={() => setEditEffectiveDate(upcomingOccurrencesForEdit[1])}
                      className={`rounded border px-2.5 py-1 text-xs font-medium transition-colors ${
                        editEffectiveDate === upcomingOccurrencesForEdit[1]
                          ? 'border-[#38BDF8] bg-[#0EA5E9]/25 text-[#F0F6FC]'
                          : 'border-[#283340] bg-[#0F1419] text-[#C9D1D9] hover:border-[#38BDF8]/60'
                      }`}
                    >
                      {formatDateNoYear(upcomingOccurrencesForEdit[1])}
                    </button>
                  )}
                </div>
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <label
                    htmlFor="so-edit-effective-date"
                    className="text-xs font-medium text-[#C9D1D9]"
                  >
                    Effective Date:
                  </label>
                  <input
                    id="so-edit-effective-date"
                    data-testid="standing-edit-effective-date-input"
                    type="date"
                    min={today}
                    value={editEffectiveDate}
                    onChange={(e) => setEditEffectiveDate(e.target.value)}
                    className="min-h-[36px] rounded-md border border-[#283340] bg-[#0F1419] px-2.5 py-1 font-mono text-xs text-[#F0F6FC] focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-[#BAE6FD]">
                  {isScheduledFutureEdit
                    ? `Scheduled change: keeps the current rule through ${formatDateNoYear(addDays(editEffectiveDate, -1))}, then applies these updated settings starting ${formatDateNoYear(editEffectiveDate)}.`
                    : 'Takes effect immediately: updates today and all future unmodified calendar slots. Earlier dates and manually edited weeks remain untouched.'}
                </p>
              </div>

              <CustomerAutocompleteInput
                id="so-edit-name"
                testId="standing-edit-customer-input"
                label="Customer Name"
                value={editCustomerName}
                placeholder="e.g., Oak Street Bakery"
                odooConfigured={odooConfigured}
                onChange={setEditCustomerName}
                onSelectCustomer={(cust) => {
                  const contact = [cust.phone, cust.email].filter(Boolean).join(' · ');
                  if (contact) setEditCustomerContact(contact);
                }}
              />

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="so-edit-contact"
                    className="mb-1 block text-xs font-medium text-[#C9D1D9]"
                  >
                    Phone / Email
                  </label>
                  <input
                    id="so-edit-contact"
                    data-testid="standing-edit-contact-input"
                    type="text"
                    value={editCustomerContact}
                    onChange={(e) => setEditCustomerContact(e.target.value)}
                    placeholder="Optional contact info"
                    className="min-h-[40px] w-full rounded-md border border-[#283340] bg-[#0F1419] px-3 py-2 text-sm text-[#F0F6FC] placeholder:text-[#6E7681]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="so-edit-channel"
                    className="mb-1 block text-xs font-medium text-[#C9D1D9]"
                  >
                    Pickup Channel
                  </label>
                  <select
                    id="so-edit-channel"
                    data-testid="standing-edit-channel-select"
                    value={editPickupChannelId}
                    onChange={(e) => setEditPickupChannelId(e.target.value)}
                    className="min-h-[40px] w-full rounded-md border border-[#283340] bg-[#0F1419] px-3 py-2 text-sm text-[#F0F6FC]"
                  >
                    <option value="">Any / Unassigned</option>
                    {channels.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="so-edit-cadence"
                    className="mb-1 block text-xs font-medium text-[#C9D1D9]"
                  >
                    Cadence
                  </label>
                  <select
                    id="so-edit-cadence"
                    data-testid="standing-edit-cadence-select"
                    value={editCadence}
                    onChange={(e) => setEditCadence(e.target.value as StandingCadence)}
                    className="min-h-[40px] w-full rounded-md border border-[#283340] bg-[#0F1419] px-3 py-2 text-sm text-[#F0F6FC]"
                  >
                    <option value="weekly">Weekly</option>
                    <option value="biweekly">Bi-Weekly</option>
                    <option value="monthly">Monthly</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="so-edit-weekday"
                    className="mb-1 block text-xs font-medium text-[#C9D1D9]"
                  >
                    Pickup Day
                  </label>
                  <select
                    id="so-edit-weekday"
                    data-testid="standing-edit-weekday-select"
                    value={editWeekday}
                    onChange={(e) => setEditWeekday(Number(e.target.value))}
                    className="min-h-[40px] w-full rounded-md border border-[#283340] bg-[#0F1419] px-3 py-2 text-sm text-[#F0F6FC]"
                  >
                    {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                      <option key={d} value={d}>
                        {ISO_WEEKDAY_LABELS[d]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-medium text-[#C9D1D9]">Recurring Items</label>
                  <button
                    type="button"
                    data-testid="standing-edit-add-item-btn"
                    onClick={addEditLine}
                    disabled={activeItems.length === 0}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#38BDF8] hover:underline disabled:opacity-40"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Item
                  </button>
                </div>
                <div className="space-y-2">
                  {editLines.map((line, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <select
                        data-testid={`standing-edit-item-select-${idx}`}
                        value={line.trackedItemId}
                        onChange={(e) => {
                          const next = [...editLines];
                          next[idx] = { ...line, trackedItemId: Number(e.target.value) };
                          setEditLines(next);
                        }}
                        className="min-h-[38px] flex-1 rounded-md border border-[#283340] bg-[#0F1419] px-2.5 py-1.5 text-sm text-[#F0F6FC]"
                      >
                        {items.map((i) => (
                          <option key={i.id} value={i.id}>
                            {i.name} ({i.unitLabel})
                          </option>
                        ))}
                      </select>
                      <input
                        data-testid={`standing-edit-item-qty-${idx}`}
                        type="text"
                        inputMode="decimal"
                        placeholder="Qty"
                        value={line.qtyText}
                        onChange={(e) => {
                          const raw = e.target.value;
                          if (raw !== '' && !/^\d*\.?\d*$/.test(raw)) return;
                          const next = [...editLines];
                          next[idx] = { ...line, qtyText: raw };
                          setEditLines(next);
                        }}
                        className="min-h-[38px] w-20 rounded-md border border-[#283340] bg-[#0F1419] px-2 py-1.5 font-mono text-sm tabular-nums text-[#F0F6FC] placeholder:text-[#6E7681]"
                      />
                      {editLines.length > 1 && (
                        <button
                          type="button"
                          data-testid={`standing-edit-item-remove-${idx}`}
                          onClick={() => setEditLines(editLines.filter((_, i) => i !== idx))}
                          aria-label="Remove item"
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[#283340] bg-[#0F1419] text-[#8B949E] hover:border-[#F87171] hover:text-[#F87171]"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="so-edit-notes"
                  className="mb-1 block text-xs font-medium text-[#C9D1D9]"
                >
                  Notes
                </label>
                <input
                  id="so-edit-notes"
                  data-testid="standing-edit-notes-input"
                  type="text"
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder="Optional recurring note"
                  className="min-h-[40px] w-full rounded-md border border-[#283340] bg-[#0F1419] px-3 py-2 text-sm text-[#F0F6FC] placeholder:text-[#6E7681]"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[#283340] px-5 py-3.5">
              <button
                type="button"
                data-testid="standing-edit-cancel-btn"
                onClick={closeEditModal}
                className="min-h-[38px] rounded-md border border-[#283340] bg-[#0F1419] px-4 py-1.5 text-xs font-medium text-[#C9D1D9] hover:border-[#3B4958]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={readOnly || editSaving}
                data-testid="standing-edit-save-btn"
                onClick={() => void handleSaveEdit()}
                className="min-h-[38px] rounded-md bg-[#0EA5E9] px-4 py-1.5 text-xs font-semibold text-[#0B1117] transition-colors hover:bg-[#38BDF8] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {editSaving
                  ? 'Saving...'
                  : isScheduledFutureEdit
                    ? `Schedule Change (${formatDateNoYear(editEffectiveDate)})`
                    : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
