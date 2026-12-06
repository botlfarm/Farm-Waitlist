import {
  parseSafeRichMessageSegments,
  renderMessageToPlainText,
  renderMessageToSafeHtml,
} from '../shared/generators';
import type {
  AppSettings,
  BackupInfo,
  BackupPreviewStatus,
  CheckpointSummary,
  CustomerProfile,
  CustomerSuggestion,
  GithubPublishStatus,
  OdooConnectionStatus,
  OrderItemLine,
  OrderMergeItemStrategy,
  OrderRecord,
  OrderTimingType,
  PickupChannel,
  PublicAvailabilityResult,
  SandboxStatus,
  StandingCadence,
  StandingOrder,
  SupplyMode,
  SyncLog,
  TrackedItem,
  WorkspacePayload,
} from '../shared/types';

export class ApiError extends Error {
  public readonly status: number;
  public readonly payload: Record<string, unknown>;

  constructor(status: number, message: string, payload: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.payload = payload;
  }
}

async function requestJson<T>(relativePath: string, init?: RequestInit): Promise<T> {
  // Always use relative ./api/... URLs for Home Assistant Ingress subpath compatibility
  const url = relativePath.startsWith('./') ? relativePath : `./${relativePath.replace(/^\/+/, '')}`;
  const hasBody = init?.body !== undefined;
  const isFormData = init?.body instanceof FormData;
  const effectiveBody =
    !hasBody && init?.method && init.method.toUpperCase() !== 'GET' && init.method.toUpperCase() !== 'HEAD'
      ? '{}'
      : init?.body;
  const response = await fetch(url, {
    ...init,
    body: effectiveBody,
    headers: {
      ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
      ...(init?.headers ?? {}),
    },
  });

  const text = await response.text();
  let data: unknown = {};
  let parsedAsJson = !text;
  if (text) {
    try {
      data = JSON.parse(text);
      parsedAsJson = true;
    } catch {
      data = { error: text };
      parsedAsJson = false;
    }
  }

  if (!response.ok) {
    const obj = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
    const msg =
      typeof obj.error === 'string'
        ? obj.error
        : typeof obj.message === 'string'
          ? obj.message
          : `Request failed (${response.status})`;
    throw new ApiError(response.status, msg, obj);
  }

  if (!parsedAsJson) {
    throw new ApiError(
      response.status,
      'Unexpected non-JSON response from server. Please reload and try again.'
    );
  }

  return data as T;
}

/**
 * Clipboard copy utility with legacy document.execCommand('copy') fallback
 * for non-HTTPS local Home Assistant Ingress iframes.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }

  if (typeof document === 'undefined') return false;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.left = '-9999px';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  try {
    const ok = document.execCommand('copy');
    return Boolean(ok);
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}

/**
 * Copies a message with clickable HTML links (text/html + text/plain) for email composers,
 * guaranteeing clean, email-safe HTML (no inherited dark-mode background or light text colors)
 * across both the Async Clipboard API and the legacy execCommand('copy') fallback used in
 * non-HTTPS local Home Assistant Ingress iframes.
 */
export async function copyRichMessageToClipboard(rawMessage: string): Promise<boolean> {
  const html = renderMessageToSafeHtml(rawMessage);
  const plainText = renderMessageToPlainText(rawMessage);
  const segments = parseSafeRichMessageSegments(rawMessage);
  const hasLinks = segments.some((s) => s.type === 'link');

  if (!hasLinks) {
    return copyTextToClipboard(plainText);
  }

  if (
    typeof navigator !== 'undefined' &&
    typeof ClipboardItem !== 'undefined' &&
    typeof navigator.clipboard?.write === 'function'
  ) {
    try {
      const item = new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([plainText], { type: 'text/plain' }),
      });
      await navigator.clipboard.write([item]);
      return true;
    } catch {
      // Fall through to safe copy-event / DOM copy
    }
  }

  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    const container = document.createElement('div');
    container.setAttribute('contenteditable', 'true');
    // Explicitly isolate from the app's dark theme so browsers never serialize
    // white-text-on-black-background inline styles into email composers.
    container.style.all = 'initial';
    container.style.position = 'fixed';
    container.style.top = '-9999px';
    container.style.left = '-9999px';
    container.style.whiteSpace = 'pre-wrap';
    container.style.background = 'transparent';
    container.style.backgroundColor = 'transparent';
    container.style.color = '#000000';
    container.style.fontFamily = 'Arial, Helvetica, sans-serif';
    container.style.fontSize = '14px';

    for (const seg of segments) {
      if (seg.type === 'newline') {
        container.appendChild(document.createElement('br'));
      } else if (seg.type === 'link') {
        const anchor = document.createElement('a');
        anchor.href = seg.href;
        anchor.textContent = seg.label;
        anchor.style.color = '#1155cc';
        anchor.style.backgroundColor = 'transparent';
        container.appendChild(anchor);
      } else {
        container.appendChild(document.createTextNode(seg.text));
      }
    }

    // Intercept the browser's copy event to write strictly clean, unstyled email-safe HTML
    // directly into clipboardData (bypassing Chromium/Safari computed-style serialization).
    let intercepted = false;
    const handleCopy = (event: ClipboardEvent) => {
      if (!event.clipboardData) return;
      event.preventDefault();
      event.clipboardData.setData('text/html', html);
      event.clipboardData.setData('text/plain', plainText);
      intercepted = true;
    };

    document.addEventListener('copy', handleCopy, true);
    document.body.appendChild(container);
    const selection = window.getSelection();
    const range = document.createRange();
    try {
      range.selectNodeContents(container);
      selection?.removeAllRanges();
      selection?.addRange(range);
      const ok = document.execCommand('copy');
      selection?.removeAllRanges();
      if (ok || intercepted) return true;
    } catch {
      // Fall through to plain text copy
    } finally {
      document.removeEventListener('copy', handleCopy, true);
      document.body.removeChild(container);
    }
  }

  return copyTextToClipboard(plainText);
}

export const api = {
  getWorkspace: (weeks = 6) => requestJson<WorkspacePayload>(`./api/workspace?weeks=${weeks}`),

  // Tracked Items
  createItem: (body: {
    name: string;
    unitLabel: string;
    isActive: boolean;
    supplyMode: SupplyMode;
    defaultDailyProduction: number;
    globalSafetyBuffer: number;
    includeInPublicSnippet: boolean;
    trackingGranularity?: number;
    publicDisplayGranularity?: number;
    keywordRules: string[];
  }) =>
    requestJson<TrackedItem>('./api/items', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateItem: (id: number, body: Partial<TrackedItem>) =>
    requestJson<TrackedItem>(`./api/items/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  deleteItem: (id: number) =>
    requestJson<{ deleted: boolean }>(`./api/items/${id}`, { method: 'DELETE' }),

  // Pickup Channels
  createChannel: (body: {
    name: string;
    allowedWeekdays: number[];
    specificDates?: string[];
    colorToken?: string;
    isActive?: boolean;
  }) =>
    requestJson<PickupChannel>('./api/channels', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateChannel: (id: number, body: Partial<PickupChannel>) =>
    requestJson<PickupChannel>(`./api/channels/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  deleteChannel: (id: number) =>
    requestJson<{ deleted: boolean }>(`./api/channels/${id}`, { method: 'DELETE' }),

  // Daily Supply
  updateDailySupply: (
    itemId: number,
    date: string,
    body: {
      actualOnHand: number | null;
      estProduced: number | null;
      actualEndOfDay?: number | null;
      cascadeForward: boolean;
      bufferOverride: number | null;
      extraBuffer?: number;
      selfConsumption?: number;
      walkUpConsumption?: number;
      notes?: string | null;
    }
  ) =>
    requestJson<{ ok: boolean }>(`./api/supply/${itemId}/${date}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  // Orders
  createOrder: (body: {
    customerName: string;
    customerEmail?: string;
    customerPhone?: string;
    timingType: OrderTimingType;
    requestedDate?: string | null;
    pickupChannelId?: number | null;
    freeTextPickup?: string;
    notes?: string;
    isLocked?: boolean;
    forceWeekday?: boolean;
    items: OrderItemLine[];
  }) =>
    requestJson<OrderRecord>('./api/orders', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateOrder: (
    id: number,
    body: Partial<{
      customerName: string;
      customerEmail: string | null;
      customerPhone: string | null;
      pickupChannelId: number | null;
      status: OrderRecord['status'];
      requestedDate: string | null;
      slottedDate: string | null;
      isLocked: boolean;
      notes: string | null;
      items: OrderItemLine[];
      clearOdooUpdatedFlag: boolean;
      customHoldHours: number | null;
      holdUntil: string | null;
      holdUntilDate: string | null;
    }>
  ) =>
    requestJson<OrderRecord>(`./api/orders/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  deleteOrder: (id: number) =>
    requestJson<{ deleted: boolean }>(`./api/orders/${id}`, { method: 'DELETE' }),

  slotOrder: (
    id: number,
    body: { date: string | null; forceWeekday?: boolean; overrideLock?: boolean }
  ) =>
    requestJson<OrderRecord>(`./api/orders/${id}/slot`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  preApproveOrder: (
    id: number,
    options?: {
      customHoldHours?: number | null;
      holdUntilDate?: string | null;
      holdUntil?: string | null;
    }
  ) =>
    requestJson<{ order: OrderRecord; message: string; selectedTemplateId?: string | null }>(
      `./api/orders/${id}/pre-approve`,
      {
        method: 'POST',
        ...(options ? { body: JSON.stringify(options) } : {}),
      }
    ),

  extendOrderHold: (
    id: number,
    payload: { addHours?: number; untilDate?: string }
  ) =>
    requestJson<{
      order: OrderRecord;
      holdUntil: string;
      effectiveExpiresAt?: string;
      effectiveDeadlineLabel?: string | null;
    }>(`./api/orders/${id}/extend-hold`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  bumpOrder: (id: number, date?: string) =>
    requestJson<{ order: OrderRecord; previousDate: string | null; bumpedToDate: string }>(
      `./api/orders/${id}/bump`,
      {
        method: 'POST',
        body: JSON.stringify(date ? { date } : {}),
      }
    ),

  releaseHold: (id: number) =>
    requestJson<OrderRecord>(`./api/orders/${id}/release-hold`, { method: 'POST' }),

  cancelHoldOrder: (
    id: number,
    payload?: { reason?: string | null; flagCustomer?: boolean }
  ) =>
    requestJson<OrderRecord>(`./api/orders/${id}/cancel-hold`, {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    }),

  restoreCancelledOrder: (id: number) =>
    requestJson<OrderRecord>(`./api/orders/${id}/restore-cancelled`, { method: 'POST' }),

  ignoreOrder: (id: number) =>
    requestJson<OrderRecord>(`./api/orders/${id}/ignore`, { method: 'POST' }),

  restoreIgnoredOrder: (id: number) =>
    requestJson<OrderRecord>(`./api/orders/${id}/restore-ignored`, { method: 'POST' }),

  reconcileOrder: (id: number, action: 'confirm' | 'keep' | 'ignore') =>
    requestJson<OrderRecord>(`./api/orders/${id}/reconcile`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),

  mergeOrders: (
    targetOrderId: number,
    sourceOrderId: number,
    itemStrategy: OrderMergeItemStrategy = 'keep_target',
    keepDate?: string | null
  ) =>
    requestJson<{ order: OrderRecord; mergedOrderId: number }>(
      `./api/orders/${targetOrderId}/merge`,
      {
        method: 'POST',
        body: JSON.stringify({
          sourceOrderId,
          itemStrategy,
          ...(keepDate !== undefined ? { keepDate } : {}),
        }),
      }
    ),

  dismissDuplicateOrder: (orderId: number, otherOrderId: number) =>
    requestJson<{ ok: boolean; orderIdA: number; orderIdB: number }>(
      `./api/orders/${orderId}/dismiss-duplicate`,
      {
        method: 'POST',
        body: JSON.stringify({ otherOrderId }),
      }
    ),

  reorderWaitlistOrders: (payload: { orderIds: number[] } | { reset: true }) =>
    requestJson<{ ok: boolean }>('./api/orders/waitlist-order', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  autoSlotAsap: (weeks = 6) =>
    requestJson<{
      slottedCount: number;
      skippedCount: number;
      placements: Array<{ orderId: number; customerName: string; date: string }>;
    }>('./api/orders/auto-slot', {
      method: 'POST',
      body: JSON.stringify({ weeks }),
    }),

  // Standing Orders
  createStandingOrder: (body: {
    customerName: string;
    customerContact?: string;
    pickupChannelId?: number | null;
    cadence: StandingCadence;
    weekday: number;
    startDate: string;
    isActive: boolean;
    notes?: string;
    items: OrderItemLine[];
  }) =>
    requestJson<StandingOrder>('./api/standing-orders', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateStandingOrder: (
    id: number,
    body: Partial<StandingOrder> & {
      effectiveDate?: string;
      editingRevisionId?: number;
    }
  ) =>
    requestJson<StandingOrder>(`./api/standing-orders/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  deleteStandingOrderRevision: (id: number, revisionId: number) =>
    requestJson<StandingOrder>(`./api/standing-orders/${id}/revisions/${revisionId}`, {
      method: 'DELETE',
    }),

  deleteStandingOrder: (id: number) =>
    requestJson<{ deleted: boolean }>(`./api/standing-orders/${id}`, { method: 'DELETE' }),

  skipStandingOccurrence: (id: number, occurrenceDate: string) =>
    requestJson<{ skipped: boolean }>(`./api/standing-orders/${id}/skip`, {
      method: 'POST',
      body: JSON.stringify({ occurrenceDate }),
    }),

  // Settings & Odoo
  updateSettings: (patch: Partial<AppSettings>) =>
    requestJson<{
      settings: AppSettings;
      odooStatus: OdooConnectionStatus;
      githubPublishStatus?: GithubPublishStatus;
      removedIgnoredOrdersCount?: number;
    }>('./api/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  testOdoo: () =>
    requestJson<{ ok: boolean; message: string }>('./api/odoo/test', { method: 'POST' }),

  syncOdoo: () =>
    requestJson<{ syncLog: SyncLog }>('./api/odoo/sync', { method: 'POST' }),

  listCustomers: (query = '', limit = 50) => {
    const params = new URLSearchParams();
    if (query.trim()) params.set('q', query.trim());
    params.set('limit', String(limit));
    return requestJson<{
      customers: CustomerSuggestion[];
      odooCustomersCount: number;
      odooConfigured: boolean;
    }>(`./api/customers?${params.toString()}`);
  },

  syncOdooCustomers: () =>
    requestJson<{
      fetchedCount: number;
      syncedCount: number;
      odooCustomersCount: number;
    }>('./api/odoo/customers/sync', { method: 'POST' }),

  listCustomerProfiles: () =>
    requestJson<{ profiles: CustomerProfile[] }>('./api/customer-profiles'),

  saveCustomerProfile: (payload: {
    customerKey?: string | null;
    displayName: string;
    email?: string | null;
    odooPartnerId?: number | null;
    isFlagged: boolean;
    flagReason?: string | null;
    notes: string;
  }) =>
    requestJson<{ profile: CustomerProfile }>('./api/customer-profiles', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  // Public Availability Snippet & GitHub Pages Live Sync
  getSnippet: (weeks?: number) =>
    requestJson<PublicAvailabilityResult>(
      weeks !== undefined ? `./api/snippet?weeks=${weeks}` : './api/snippet'
    ),

  testGithubPublish: (payload?: {
    repo?: string;
    branch?: string;
    filePath?: string;
    publicUrl?: string;
  }) =>
    requestJson<{ ok: boolean; message: string; publicUrl: string | null }>(
      './api/snippet/github/test',
      {
        method: 'POST',
        body: JSON.stringify(payload ?? {}),
      }
    ),

  publishSnippetToGithub: (payload?: {
    force?: boolean;
    repo?: string;
    branch?: string;
    filePath?: string;
    publicUrl?: string;
  }) =>
    requestJson<{
      published: boolean;
      skipped: boolean;
      reason?: string;
      hash: string;
      publicUrl: string;
      publishedAt: string;
      commitSha?: string;
      githubPublishStatus: GithubPublishStatus;
    }>('./api/snippet/github/publish', {
      method: 'POST',
      body: JSON.stringify(payload ?? { force: true }),
    }),

  // Checkpoints & Undo
  createCheckpoint: (label?: string) =>
    requestJson<CheckpointSummary>('./api/checkpoints', {
      method: 'POST',
      body: JSON.stringify({ label }),
    }),

  undoLastAction: () =>
    requestJson<{ restoredLabel: string }>('./api/checkpoints/undo', { method: 'POST' }),

  restoreCheckpoint: (id: number) =>
    requestJson<{ restoredLabel: string }>(`./api/checkpoints/${id}/restore`, { method: 'POST' }),

  // Backups
  listBackups: () => requestJson<BackupInfo[]>('./api/backups'),

  createBackup: () => requestJson<BackupInfo>('./api/backups', { method: 'POST' }),

  restoreBackup: (filename: string) =>
    requestJson<{
      restored: boolean;
      safetySnapshot: BackupInfo;
      itemsCount?: number;
      ordersCount?: number;
    }>(`./api/backups/${encodeURIComponent(filename)}/restore`, { method: 'POST' }),

  uploadBackup: (file: File) => {
    const fd = new FormData();
    fd.append('database', file);
    return requestJson<{
      restored: boolean;
      safetySnapshot: BackupInfo;
      itemsCount?: number;
      ordersCount?: number;
    }>('./api/backups/upload', {
      method: 'POST',
      body: fd,
    });
  },

  backupDownloadUrl: (filename: string) =>
    `./api/backups/${encodeURIComponent(filename)}/download`,

  // Backup Preview (Read-Only Mode)
  getBackupPreviewStatus: () => requestJson<BackupPreviewStatus>('./api/backups/preview'),

  enterBackupPreview: (filename: string) =>
    requestJson<{ backupPreviewStatus: BackupPreviewStatus }>('./api/backups/preview/enter', {
      method: 'POST',
      body: JSON.stringify({ filename }),
    }),

  exitBackupPreview: () =>
    requestJson<{ backupPreviewStatus: BackupPreviewStatus }>('./api/backups/preview/exit', {
      method: 'POST',
    }),

  restorePreviewedBackup: () =>
    requestJson<{
      restored: boolean;
      filename: string;
      restoredFrom: string;
      safetySnapshot: BackupInfo;
      backupPreviewStatus: BackupPreviewStatus;
      itemsCount?: number;
      ordersCount?: number;
    }>('./api/backups/preview/restore', {
      method: 'POST',
    }),

  // Sandbox Mode
  getSandboxStatus: () => requestJson<SandboxStatus>('./api/sandbox'),

  enterSandbox: () =>
    requestJson<{ sandboxStatus: SandboxStatus; backup: BackupInfo }>('./api/sandbox/enter', {
      method: 'POST',
    }),

  exitSandbox: () =>
    requestJson<{ sandboxStatus: SandboxStatus }>('./api/sandbox/exit', {
      method: 'POST',
    }),
};
