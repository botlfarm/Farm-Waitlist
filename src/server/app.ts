import express, { type Express, type Request, type Response } from 'express';
import fs from 'fs';
import multer from 'multer';
import os from 'os';
import path from 'path';
import {
  DEFAULT_PUBLIC_DISPLAY_GRANULARITY,
  DEFAULT_TRACKING_GRANULARITY,
  normalizeGranularity,
  renderPreApprovalMessage,
  resolveOrderHoldStatus,
  selectBestPreApprovalTemplate,
} from '../shared/generators';
import { findMatchingCustomerProfile } from '../shared/customerProfiles';
import { isStandingRecurringOrder, selectPrimaryOdooSide } from '../shared/orderMatching';
import {
  computeNextBumpDate,
  findEarliestValidSlotDate,
  isWeekdayAllowedForChannel,
  projectDailySupply,
} from '../shared/supplyEngine';
import {
  DEFAULT_TIMEZONE,
  addDays,
  compareWaitlistOrders,
  getMondayOfWeek,
  getTodayDateKey,
  localDateTimeToUtcIso,
} from '../shared/timezone';
import type {
  AppSettings,
  OrderItemLine,
  OrderMergeItemStrategy,
  OrderStatus,
  OrderTimingType,
  StandingCadence,
  WorkspacePayload,
} from '../shared/types';
import {
  captureCheckpoint,
  listCheckpoints,
  restoreCheckpointById,
  undoLastCheckpoint,
} from './checkpointService';
import {
  getRedactedGithubPublishStatus,
  getRedactedOdooStatus,
  type RuntimeConfig,
} from './config';
import type { DatabaseManager } from './db';
import {
  computeAvailabilityPayloadHash,
  testGithubPublishConnection,
} from './githubPublisher';
import {
  getLatestSyncLog,
  purgeOdooOrdersInFullIgnoredRanges,
  syncOdooCustomers,
  syncOdooQuotations,
  testOdooConnection,
  type FetchLike,
} from './odooService';
import {
  countOdooCustomers,
  getOrderById,
  listAllOrders,
  listCustomerDirectory,
  listCustomerProfiles,
  listDailySupplyEntries,
  listPickupChannels,
  listTrackedItems,
  upsertCustomerProfile,
} from './repository';
import { buildSnippetForDatabase, publishSnippetSnapshotToGithub } from './snippetService';
import { listStandingOrders, materializeStandingOrders } from './standingEngine';

export interface CreateAppOptions {
  dbManager: DatabaseManager;
  config: RuntimeConfig;
  fetchFn?: FetchLike;
  getNow?: () => Date;
  onSettingsUpdated?: (settings: AppSettings) => void;
}

const VALID_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_STATUSES: OrderStatus[] = [
  'waitlist',
  'slotted',
  'pre_approved',
  'confirmed',
  'ignored',
  'cancelled',
];
const VALID_CADENCES: StandingCadence[] = ['weekly', 'biweekly', 'monthly'];

function parsePositiveId(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function sanitizeOrderItems(raw: unknown): OrderItemLine[] {
  if (!Array.isArray(raw)) return [];
  const merged = new Map<number, number>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const itemId = Number((entry as { trackedItemId?: unknown }).trackedItemId);
    const qty = Number((entry as { quantity?: unknown }).quantity);
    if (Number.isInteger(itemId) && itemId > 0 && Number.isFinite(qty) && qty > 0) {
      merged.set(itemId, Math.round(((merged.get(itemId) ?? 0) + qty) * 1000) / 1000);
    }
  }
  return Array.from(merged.entries()).map(([trackedItemId, quantity]) => ({
    trackedItemId,
    quantity,
  }));
}

const AVAILABILITY_MUTATION_ROUTES: Array<{ method: string; pattern: RegExp }> = [
  { method: 'POST', pattern: /^\/items$/ },
  { method: 'PUT', pattern: /^\/items\/\d+$/ },
  { method: 'DELETE', pattern: /^\/items\/\d+$/ },
  { method: 'POST', pattern: /^\/channels$/ },
  { method: 'PUT', pattern: /^\/channels\/\d+$/ },
  { method: 'DELETE', pattern: /^\/channels\/\d+$/ },
  { method: 'PUT', pattern: /^\/supply\/\d+\/[^/]+$/ },
  { method: 'POST', pattern: /^\/orders$/ },
  { method: 'PUT', pattern: /^\/orders\/\d+$/ },
  { method: 'DELETE', pattern: /^\/orders\/\d+$/ },
  {
    method: 'POST',
    pattern: /^\/orders\/\d+\/(slot|pre-approve|extend-hold|release-hold|cancel-hold|restore-cancelled|bump|ignore|restore-ignored|reconcile|merge)$/,
  },
  { method: 'POST', pattern: /^\/orders\/auto-slot$/ },
  { method: 'POST', pattern: /^\/standing-orders$/ },
  { method: 'PUT', pattern: /^\/standing-orders\/\d+$/ },
  { method: 'DELETE', pattern: /^\/standing-orders\/\d+$/ },
  { method: 'DELETE', pattern: /^\/standing-orders\/\d+\/revisions\/\d+$/ },
  { method: 'POST', pattern: /^\/standing-orders\/\d+\/skip$/ },
  { method: 'POST', pattern: /^\/checkpoints\/undo$/ },
  { method: 'POST', pattern: /^\/checkpoints\/\d+\/restore$/ },
  { method: 'POST', pattern: /^\/backups\/preview\/restore$/ },
  { method: 'POST', pattern: /^\/backups\/[^/]+\/restore$/ },
  { method: 'POST', pattern: /^\/backups\/upload$/ },
];

const AVAILABILITY_AFFECTING_SETTINGS_KEYS: Array<keyof AppSettings> = [
  'timezone',
  'publicSnippetWeeks',
  'publicSnippetEnabled',
  'publicSnippetPausedPreset',
  'publicSnippetPausedMessage',
  'publicSnippetShowSameDay',
  'publicSnippetCutoffRules',
  'publicSnippetHeaderTitle',
  'publicSnippetHeaderText',
  'publicSnippetFooterText',
  'publicSnippetAutoAdvanceToday',
];

export function createApiRouter(options: CreateAppOptions): express.Router {
  const { dbManager, config, fetchFn, getNow = () => new Date(), onSettingsUpdated } = options;
  const router = express.Router();

  // Strict server-side read-only guard while previewing a backup snapshot:
  // Blocks every POST/PUT/PATCH/DELETE except exiting preview, switching previewed backup, or explicitly restoring a backup.
  router.use((req, res, next) => {
    if (
      dbManager.isBackupPreviewActive() &&
      req.method !== 'GET' &&
      req.method !== 'HEAD' &&
      req.method !== 'OPTIONS'
    ) {
      const allowedPreviewWrite =
        req.path === '/backups/preview/exit' ||
        req.path === '/backups/preview/enter' ||
        req.path === '/backups/preview/restore' ||
        /^\/backups\/[^/]+\/restore$/.test(req.path);
      if (!allowedPreviewWrite) {
        res.status(409).json({
          error: 'Read-only Backup Preview is active. Exit Backup Preview to make changes.',
          readOnlyPreview: true,
        });
        return;
      }
    }
    next();
  });

  function computeCurrentSnippetHash(now: Date): string {
    const { jsonPayload } = buildSnippetForDatabase({
      dbManager,
      config,
      now,
      skipMaterialize: true,
    });
    return computeAvailabilityPayloadHash(jsonPayload);
  }

  function reconcileAvailabilityEditedFlag(hashBefore: string | null, mutationNow: Date): void {
    try {
      const hashAfter = computeCurrentSnippetHash(mutationNow);
      if (hashBefore !== null && hashAfter === hashBefore) {
        return;
      }
      const currentSettings = dbManager.getSettings();
      if (
        currentSettings.githubLastPublishedHash &&
        hashAfter === currentSettings.githubLastPublishedHash
      ) {
        // Edit (e.g. Undo or revert) brought public availability back to what is already live
        dbManager.updateSettings({
          availabilityLastEditedAt: currentSettings.githubLastPublishedAt ?? null,
        });
      } else {
        dbManager.markAvailabilityEdited(mutationNow);
      }
    } catch {
      dbManager.markAvailabilityEdited(mutationNow);
    }
  }

  // Stamp availabilityLastEditedAt synchronously ONLY when a real user mutation actually changes
  // the public availability payload (waitlist-only notes, unslotted orders, midnight rollovers,
  // cutoff clock ticks, and background Odoo syncs intentionally do NOT trigger a publish).
  router.use((req, res, next) => {
    const matchesAvailabilityMutation = AVAILABILITY_MUTATION_ROUTES.some(
      (rule) => rule.method === req.method && rule.pattern.test(req.path)
    );
    if (matchesAvailabilityMutation && !dbManager.isBackupPreviewActive()) {
      const mutationNow = getNow();
      let hashBefore: string | null = null;
      try {
        hashBefore = computeCurrentSnippetHash(mutationNow);
      } catch {
        hashBefore = null;
      }
      const origJson = res.json.bind(res);
      res.json = ((body: unknown) => {
        if (res.statusCode >= 200 && res.statusCode < 300 && !dbManager.isBackupPreviewActive()) {
          reconcileAvailabilityEditedFlag(hashBefore, mutationNow);
        }
        return origJson(body);
      }) as Response['json'];
    }
    next();
  });

  const upload = multer({
    dest: path.join(os.tmpdir(), 'farm-waitlist-uploads'),
    limits: { fileSize: 100 * 1024 * 1024 }, // 100 MB max SQLite upload
  });

  function getHorizon(weeksParam?: unknown): {
    today: string;
    startDate: string;
    endDate: string;
    weeks: number;
    timezone: string;
  } {
    const settings = dbManager.getSettings();
    const timezone = settings.timezone || config.timezone || DEFAULT_TIMEZONE;
    const today = getTodayDateKey(timezone, getNow());
    const parsedWeeks = Number(weeksParam);
    const weeks =
      Number.isInteger(parsedWeeks) && parsedWeeks >= 6 && parsedWeeks <= 26 ? parsedWeeks : 6;
    const startDate = getMondayOfWeek(today);
    const endDate = addDays(startDate, weeks * 7 - 1);
    return { today, startDate, endDate, weeks, timezone };
  }

  function buildWorkspace(weeksParam?: unknown): WorkspacePayload {
    const db = dbManager.db;
    const { today, startDate, endDate, weeks } = getHorizon(weeksParam);

    // Ensure standing orders are materialized across the active horizon (skipped in read-only backup preview!)
    if (!dbManager.isBackupPreviewActive()) {
      materializeStandingOrders(db, today, endDate);
    }

    const settings = dbManager.getSettings();
    const items = listTrackedItems(db);
    const channels = listPickupChannels(db);
    const entries = listDailySupplyEntries(db);
    const allOrders = listAllOrders(db);
    const activeOrders = allOrders.filter(
      (o) => o.status !== 'ignored' && o.status !== 'cancelled'
    );
    const ignoredOrders = allOrders.filter((o) => o.status === 'ignored');
    const cancelledOrders = allOrders.filter((o) => o.status === 'cancelled');

    const days = projectDailySupply({
      items,
      entries,
      orders: activeOrders,
      startDate,
      endDate,
      today,
    });

    const now = getNow();
    const holdCutoffHours = Math.max(1, settings.holdThresholdHours || 48);

    const overdueOrders = activeOrders.filter(
      (o) =>
        o.slottedDate !== null &&
        o.slottedDate < today &&
        (o.status === 'slotted' || o.status === 'pre_approved')
    );

    const workspaceTz = settings.timezone || config.timezone || DEFAULT_TIMEZONE;
    const expiredHoldOrders = activeOrders.filter((o) => {
      if (o.status !== 'pre_approved' || !o.slottedDate || o.slottedDate < today) {
        return false;
      }
      return resolveOrderHoldStatus({
        status: o.status,
        preApprovedAt: o.preApprovedAt,
        customHoldHours: o.customHoldHours,
        holdUntil: o.holdUntil,
        defaultHoldHours: holdCutoffHours,
        timezone: workspaceTz,
        pickupDate: o.slottedDate || o.requestedDate,
        cutoffRules: settings.publicSnippetCutoffRules,
        showSameDay: settings.publicSnippetShowSameDay,
        now,
      }).isExpired;
    });

    const reconciliationOrders = activeOrders.filter(
      (o) => o.source === 'odoo' && o.odooMissingFlagged && o.status !== 'confirmed'
    );

    return {
      today,
      startDate,
      endDate,
      weeks,
      settings,
      odooStatus: getRedactedOdooStatus(config),
      odooCustomersCount: countOdooCustomers(db),
      githubPublishStatus: getRedactedGithubPublishStatus(config, settings),
      lastSync: getLatestSyncLog(db),
      items,
      channels,
      days,
      orders: activeOrders,
      overdueOrders,
      expiredHoldOrders,
      reconciliationOrders,
      ignoredOrders,
      cancelledOrders,
      standingOrders: listStandingOrders(db),
      customerProfiles: listCustomerProfiles(db),
      checkpoints: listCheckpoints(db),
      sandboxStatus: dbManager.getSandboxStatus(),
      backupPreviewStatus: dbManager.getBackupPreviewStatus(),
    };
  }

  // Health check
  router.get('/health', (_req: Request, res: Response) => {
    res.json({ ok: true, app: 'farm-waitlist', timezone: dbManager.getSettings().timezone });
  });

  // Main workspace bootstrap
  router.get('/workspace', (req: Request, res: Response) => {
    try {
      res.json(buildWorkspace(req.query.weeks));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load workspace' });
    }
  });

  // --- Tracked Items CRUD ---
  router.post('/items', (req: Request, res: Response) => {
    const db = dbManager.db;
    const {
      name,
      unitLabel = 'dozens',
      isActive = true,
      supplyMode = 'continuous',
      defaultDailyProduction = 0,
      globalSafetyBuffer = 0,
      includeInPublicSnippet = true,
      trackingGranularity = DEFAULT_TRACKING_GRANULARITY,
      publicDisplayGranularity = DEFAULT_PUBLIC_DISPLAY_GRANULARITY,
      keywordRules = [],
    } = req.body ?? {};

    if (typeof name !== 'string' || !name.trim()) {
      res.status(400).json({ error: 'Item name is required' });
      return;
    }
    if (supplyMode !== 'continuous' && supplyMode !== 'discrete') {
      res.status(400).json({ error: 'Invalid supply mode' });
      return;
    }

    const nowIso = new Date().toISOString();
    const keywords = Array.isArray(keywordRules)
      ? keywordRules.map((k) => String(k).trim()).filter(Boolean)
      : [];
    const normalizedTrackingGranularity = normalizeGranularity(
      trackingGranularity,
      DEFAULT_TRACKING_GRANULARITY
    );
    const normalizedPublicDisplayGranularity = normalizeGranularity(
      publicDisplayGranularity,
      DEFAULT_PUBLIC_DISPLAY_GRANULARITY
    );
    const maxSort = (
      db.prepare('SELECT COALESCE(MAX(sort_order), -1) as m FROM tracked_items').get() as {
        m: number;
      }
    ).m;

    const info = db
      .prepare(
        `INSERT INTO tracked_items (
          name, unit_label, is_active, supply_mode, default_daily_production,
          global_safety_buffer, include_in_public_snippet, tracking_granularity,
          public_display_granularity, keyword_rules_json,
          sort_order, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        name.trim(),
        String(unitLabel).trim() || 'units',
        isActive ? 1 : 0,
        supplyMode,
        Number(defaultDailyProduction) || 0,
        Math.max(0, Number(globalSafetyBuffer) || 0),
        includeInPublicSnippet ? 1 : 0,
        normalizedTrackingGranularity,
        normalizedPublicDisplayGranularity,
        JSON.stringify(keywords),
        maxSort + 1,
        nowIso,
        nowIso
      );

    const created = listTrackedItems(db).find((i) => i.id === Number(info.lastInsertRowid));
    res.status(201).json(created);
  });

  router.put('/items/:id', (req: Request, res: Response) => {
    const id = parsePositiveId(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Invalid item ID' });
      return;
    }
    const db = dbManager.db;
    const existing = listTrackedItems(db).find((i) => i.id === id);
    if (!existing) {
      res.status(404).json({ error: 'Tracked item not found' });
      return;
    }

    const body = req.body ?? {};
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : existing.name;
    const unitLabel =
      typeof body.unitLabel === 'string' && body.unitLabel.trim()
        ? body.unitLabel.trim()
        : existing.unitLabel;
    const isActive = typeof body.isActive === 'boolean' ? body.isActive : existing.isActive;
    const supplyMode =
      body.supplyMode === 'continuous' || body.supplyMode === 'discrete'
        ? body.supplyMode
        : existing.supplyMode;
    const defaultDailyProduction =
      body.defaultDailyProduction !== undefined
        ? Number(body.defaultDailyProduction) || 0
        : existing.defaultDailyProduction;
    const globalSafetyBuffer =
      body.globalSafetyBuffer !== undefined
        ? Math.max(0, Number(body.globalSafetyBuffer) || 0)
        : existing.globalSafetyBuffer;
    const includeInPublicSnippet =
      typeof body.includeInPublicSnippet === 'boolean'
        ? body.includeInPublicSnippet
        : existing.includeInPublicSnippet;
    const trackingGranularity =
      body.trackingGranularity !== undefined
        ? normalizeGranularity(
            body.trackingGranularity,
            existing.trackingGranularity ?? DEFAULT_TRACKING_GRANULARITY
          )
        : (existing.trackingGranularity ?? DEFAULT_TRACKING_GRANULARITY);
    const publicDisplayGranularity =
      body.publicDisplayGranularity !== undefined
        ? normalizeGranularity(
            body.publicDisplayGranularity,
            existing.publicDisplayGranularity ?? DEFAULT_PUBLIC_DISPLAY_GRANULARITY
          )
        : (existing.publicDisplayGranularity ?? DEFAULT_PUBLIC_DISPLAY_GRANULARITY);
    const keywordRules = Array.isArray(body.keywordRules)
      ? body.keywordRules.map((k: unknown) => String(k).trim()).filter(Boolean)
      : existing.keywordRules;

    db.prepare(
      `UPDATE tracked_items SET
         name = ?, unit_label = ?, is_active = ?, supply_mode = ?,
         default_daily_production = ?, global_safety_buffer = ?,
         include_in_public_snippet = ?, tracking_granularity = ?,
         public_display_granularity = ?, keyword_rules_json = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      name,
      unitLabel,
      isActive ? 1 : 0,
      supplyMode,
      defaultDailyProduction,
      globalSafetyBuffer,
      includeInPublicSnippet ? 1 : 0,
      trackingGranularity,
      publicDisplayGranularity,
      JSON.stringify(keywordRules),
      new Date().toISOString(),
      id
    );

    const updated = listTrackedItems(db).find((i) => i.id === id);
    res.json(updated);
  });

  router.delete('/items/:id', (req: Request, res: Response) => {
    const id = parsePositiveId(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Invalid item ID' });
      return;
    }
    const info = dbManager.db.prepare('DELETE FROM tracked_items WHERE id = ?').run(id);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Tracked item not found' });
      return;
    }
    res.json({ deleted: true });
  });

  // --- Pickup Channels CRUD ---
  router.post('/channels', (req: Request, res: Response) => {
    const db = dbManager.db;
    const {
      name,
      allowedWeekdays = [1, 2, 3, 4, 5, 6, 7],
      specificDates = [],
      colorToken = 'sky',
      isActive = true,
    } = req.body ?? {};

    if (typeof name !== 'string' || !name.trim()) {
      res.status(400).json({ error: 'Channel name is required' });
      return;
    }
    const weekdays = Array.isArray(allowedWeekdays)
      ? Array.from(
          new Set(
            allowedWeekdays
              .map(Number)
              .filter((d) => Number.isInteger(d) && d >= 1 && d <= 7)
          )
        ).sort((a, b) => a - b)
      : [1, 2, 3, 4, 5, 6, 7];

    const dates = Array.isArray(specificDates)
      ? Array.from(
          new Set(
            specificDates
              .map((d) => String(d).trim())
              .filter((d) => VALID_DATE_RE.test(d))
          )
        ).sort()
      : [];

    const maxSort = (
      db.prepare('SELECT COALESCE(MAX(sort_order), -1) as m FROM pickup_channels').get() as {
        m: number;
      }
    ).m;

    const info = db
      .prepare(
        `INSERT INTO pickup_channels (name, allowed_weekdays_json, specific_dates_json, color_token, is_active, sort_order)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        name.trim(),
        JSON.stringify(weekdays),
        JSON.stringify(dates),
        String(colorToken),
        isActive ? 1 : 0,
        maxSort + 1
      );

    const created = listPickupChannels(db).find((c) => c.id === Number(info.lastInsertRowid));
    res.status(201).json(created);
  });

  router.put('/channels/:id', (req: Request, res: Response) => {
    const id = parsePositiveId(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Invalid channel ID' });
      return;
    }
    const db = dbManager.db;
    const existing = listPickupChannels(db).find((c) => c.id === id);
    if (!existing) {
      res.status(404).json({ error: 'Pickup channel not found' });
      return;
    }
    const body = req.body ?? {};
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : existing.name;
    const weekdays: number[] = Array.isArray(body.allowedWeekdays)
      ? Array.from(
          new Set<number>(
            body.allowedWeekdays
              .map((d: unknown) => Number(d))
              .filter((d: number) => Number.isInteger(d) && d >= 1 && d <= 7)
          )
        ).sort((a, b) => a - b)
      : existing.allowedWeekdays;
    const dates: string[] = Array.isArray(body.specificDates)
      ? Array.from(
          new Set<string>(
            body.specificDates
              .map((d: unknown) => String(d).trim())
              .filter((d: string) => VALID_DATE_RE.test(d))
          )
        ).sort()
      : (existing.specificDates ?? []);
    const colorToken = typeof body.colorToken === 'string' ? body.colorToken : existing.colorToken;
    const isActive = typeof body.isActive === 'boolean' ? body.isActive : existing.isActive;

    db.prepare(
      `UPDATE pickup_channels
       SET name = ?, allowed_weekdays_json = ?, specific_dates_json = ?, color_token = ?, is_active = ?
       WHERE id = ?`
    ).run(name, JSON.stringify(weekdays), JSON.stringify(dates), colorToken, isActive ? 1 : 0, id);

    res.json(listPickupChannels(db).find((c) => c.id === id));
  });

  router.delete('/channels/:id', (req: Request, res: Response) => {
    const id = parsePositiveId(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Invalid channel ID' });
      return;
    }
    const info = dbManager.db.prepare('DELETE FROM pickup_channels WHERE id = ?').run(id);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Pickup channel not found' });
      return;
    }
    res.json({ deleted: true });
  });

  // --- Daily Supply Entry (Actual On-Hand, Est. Produced, Cascade Forward, Buffer Override) ---
  router.put('/supply/:itemId/:date', (req: Request, res: Response) => {
    const itemId = parsePositiveId(String(req.params.itemId));
    const date = String(req.params.date);
    if (!itemId || !VALID_DATE_RE.test(date)) {
      res.status(400).json({ error: 'Invalid itemId or date (YYYY-MM-DD)' });
      return;
    }

    const db = dbManager.db;
    const item = listTrackedItems(db).find((i) => i.id === itemId);
    if (!item) {
      res.status(404).json({ error: 'Tracked item not found' });
      return;
    }

    const body = req.body ?? {};
    const actualOnHand =
      body.actualOnHand === null || body.actualOnHand === '' || body.actualOnHand === undefined
        ? null
        : Number(body.actualOnHand);
    const estProduced =
      body.estProduced === null || body.estProduced === '' || body.estProduced === undefined
        ? null
        : Number(body.estProduced);
    const actualEndOfDay =
      body.actualEndOfDay === null ||
      body.actualEndOfDay === '' ||
      body.actualEndOfDay === undefined
        ? null
        : Number(body.actualEndOfDay);
    const bufferOverride =
      body.bufferOverride === null || body.bufferOverride === '' || body.bufferOverride === undefined
        ? null
        : Math.max(0, Number(body.bufferOverride));
    const extraBuffer =
      body.extraBuffer === null || body.extraBuffer === '' || body.extraBuffer === undefined
        ? 0
        : Math.max(0, Number(body.extraBuffer));
    const selfConsumption =
      body.selfConsumption === null ||
      body.selfConsumption === '' ||
      body.selfConsumption === undefined
        ? 0
        : Math.max(0, Number(body.selfConsumption));
    const walkUpConsumption =
      body.walkUpConsumption === null ||
      body.walkUpConsumption === '' ||
      body.walkUpConsumption === undefined
        ? 0
        : Math.max(0, Number(body.walkUpConsumption));
    const cascadeForward = Boolean(body.cascadeForward);
    const notes = typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null;

    if (
      (actualOnHand !== null && !Number.isFinite(actualOnHand)) ||
      (estProduced !== null && !Number.isFinite(estProduced)) ||
      (actualEndOfDay !== null && !Number.isFinite(actualEndOfDay)) ||
      (bufferOverride !== null && !Number.isFinite(bufferOverride)) ||
      !Number.isFinite(extraBuffer) ||
      !Number.isFinite(selfConsumption) ||
      !Number.isFinite(walkUpConsumption)
    ) {
      res.status(400).json({ error: 'Numeric supply values must be finite numbers' });
      return;
    }

    captureCheckpoint(db, `Supply update (${item.name} on ${date})`);

    db.prepare(
      `INSERT INTO daily_supply_entries (
         tracked_item_id, date, actual_on_hand, est_produced, actual_end_of_day, is_cascade_anchor, buffer_override, extra_buffer, self_consumption, walk_up_consumption, notes
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(tracked_item_id, date) DO UPDATE SET
         actual_on_hand = excluded.actual_on_hand,
         est_produced = excluded.est_produced,
         actual_end_of_day = excluded.actual_end_of_day,
         is_cascade_anchor = excluded.is_cascade_anchor,
         buffer_override = excluded.buffer_override,
         extra_buffer = excluded.extra_buffer,
         self_consumption = excluded.self_consumption,
         walk_up_consumption = excluded.walk_up_consumption,
         notes = excluded.notes`
    ).run(
      itemId,
      date,
      actualOnHand,
      estProduced,
      actualEndOfDay,
      cascadeForward && estProduced !== null ? 1 : 0,
      bufferOverride,
      extraBuffer,
      selfConsumption,
      walkUpConsumption,
      notes
    );

    res.json({ ok: true });
  });

  // --- Orders CRUD & Scheduling ---
  router.get('/orders', (_req: Request, res: Response) => {
    res.json(listAllOrders(dbManager.db));
  });

  router.post('/orders', (req: Request, res: Response) => {
    const db = dbManager.db;
    const body = req.body ?? {};
    const customerName = typeof body.customerName === 'string' ? body.customerName.trim() : '';
    if (!customerName) {
      res.status(400).json({ error: 'Customer name is required' });
      return;
    }

    const timingType = body.timingType === 'specific_date' ? 'specific_date' : 'asap';
    const requestedDate =
      typeof body.requestedDate === 'string' && VALID_DATE_RE.test(body.requestedDate)
        ? body.requestedDate
        : null;

    if (timingType === 'specific_date' && !requestedDate) {
      res.status(400).json({ error: 'Specific date is required when timing is Specific Date' });
      return;
    }

    const pickupChannelId =
      body.pickupChannelId !== undefined && body.pickupChannelId !== null && body.pickupChannelId !== ''
        ? parsePositiveId(String(body.pickupChannelId))
        : null;

    const items = sanitizeOrderItems(body.items);
    if (items.length === 0) {
      res.status(400).json({ error: 'Add at least one Tracked Item with quantity > 0' });
      return;
    }

    // Validate weekday for specific_date unless forceWeekday is set
    if (timingType === 'specific_date' && requestedDate && !body.forceWeekday) {
      const check = isWeekdayAllowedForChannel(
        requestedDate,
        pickupChannelId,
        listPickupChannels(db)
      );
      if (!check.allowed) {
        res.status(409).json({
          error: `${check.channelName} is not scheduled for that date.`,
          weekdayWarning: true,
          channelName: check.channelName,
          allowedWeekdays: check.allowedWeekdays,
          specificDates: check.specificDates,
        });
        return;
      }
    }

    const customHoldHoursRaw = body.customHoldHours;
    let initialCustomHoldHours: number | null = null;
    if (customHoldHoursRaw !== undefined && customHoldHoursRaw !== null && customHoldHoursRaw !== '') {
      const parsed = Number(customHoldHoursRaw);
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 720) {
        res.status(400).json({ error: 'Custom hold hours must be between 1 and 720' });
        return;
      }
      initialCustomHoldHours = Math.round(parsed);
    }

    const tz = dbManager.getSettings().timezone || config.timezone || DEFAULT_TIMEZONE;
    let initialHoldUntil: string | null = null;
    if (typeof body.holdUntilDate === 'string' && body.holdUntilDate.trim()) {
      const ymd = body.holdUntilDate.trim();
      if (!VALID_DATE_RE.test(ymd)) {
        res.status(400).json({ error: 'Invalid hold-until date format (YYYY-MM-DD)' });
        return;
      }
      initialHoldUntil = localDateTimeToUtcIso(ymd, '23:59', tz);
    } else if (typeof body.holdUntil === 'string' && body.holdUntil.trim()) {
      const parsedDt = new Date(body.holdUntil.trim());
      if (Number.isNaN(parsedDt.getTime())) {
        res.status(400).json({ error: 'Invalid holdUntil timestamp' });
        return;
      }
      initialHoldUntil = parsedDt.toISOString();
    }

    captureCheckpoint(db, `Add order (${customerName})`);

    const nowIso = new Date().toISOString();
    const initialStatus: OrderStatus = timingType === 'specific_date' ? 'slotted' : 'waitlist';
    const slottedDate = timingType === 'specific_date' ? requestedDate : null;

    const tx = db.transaction(() => {
      const info = db
        .prepare(
          `INSERT INTO orders (
             source, status, timing_type, requested_date, slotted_date, is_locked,
             customer_name, customer_name_overridden, customer_email, customer_phone,
             pickup_channel_id, free_text_pickup, notes, custom_hold_hours, hold_until, created_at, updated_at
           ) VALUES (
             'manual', ?, ?, ?, ?, ?,
             ?, 0, ?, ?,
             ?, ?, ?, ?, ?, ?, ?
           )`
        )
        .run(
          initialStatus,
          timingType,
          requestedDate,
          slottedDate,
          body.isLocked ? 1 : 0,
          customerName,
          body.customerEmail ? String(body.customerEmail).trim() : null,
          body.customerPhone ? String(body.customerPhone).trim() : null,
          pickupChannelId,
          body.freeTextPickup ? String(body.freeTextPickup).trim() : null,
          body.notes ? String(body.notes).trim() : null,
          initialCustomHoldHours,
          initialHoldUntil,
          nowIso,
          nowIso
        );

      const orderId = Number(info.lastInsertRowid);
      const itemStmt = db.prepare(
        'INSERT INTO order_items (order_id, tracked_item_id, quantity) VALUES (?, ?, ?)'
      );
      for (const line of items) {
        itemStmt.run(orderId, line.trackedItemId, line.quantity);
      }
      return orderId;
    });

    const createdId = tx();
    res.status(201).json(getOrderById(db, createdId));
  });

  router.put('/orders/waitlist-order', (req: Request, res: Response) => {
    const db = dbManager.db;
    const body = req.body ?? {};

    if (body.reset === true) {
      db.prepare(`UPDATE orders SET waitlist_sort_order = NULL WHERE status = 'waitlist' OR slotted_date IS NULL`).run();
      res.json({ ok: true });
      return;
    }

    if (!Array.isArray(body.orderIds)) {
      res.status(400).json({ error: 'orderIds array or reset: true is required' });
      return;
    }

    const cleanedIds = Array.from(
      new Set(
        body.orderIds
          .map((v: unknown) => Number(v))
          .filter((n: number) => Number.isInteger(n) && n > 0)
      )
    ) as number[];

    const tx = db.transaction(() => {
      const updateStmt = db.prepare('UPDATE orders SET waitlist_sort_order = ? WHERE id = ?');
      cleanedIds.forEach((orderId, index) => {
        updateStmt.run(index, orderId);
      });
    });
    tx();

    res.json({ ok: true });
  });

  router.put('/orders/:id', (req: Request, res: Response) => {
    const id = parsePositiveId(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Invalid order ID' });
      return;
    }
    const db = dbManager.db;
    const existing = getOrderById(db, id);
    if (!existing) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }

    const body = req.body ?? {};
    const nextCustomerName =
      typeof body.customerName === 'string' && body.customerName.trim()
        ? body.customerName.trim()
        : existing.customerName;
    const nameChanged = nextCustomerName !== existing.customerName;
    const nextNameOverridden = existing.customerNameOverridden || nameChanged;

    const nextStatus: OrderStatus =
      typeof body.status === 'string' && VALID_STATUSES.includes(body.status as OrderStatus)
        ? (body.status as OrderStatus)
        : existing.status;

    const nextSlottedDate =
      body.slottedDate === null || body.slottedDate === ''
        ? null
        : typeof body.slottedDate === 'string' && VALID_DATE_RE.test(body.slottedDate)
          ? body.slottedDate
          : existing.slottedDate;

    const nextRequestedDate =
      body.requestedDate === null || body.requestedDate === ''
        ? null
        : typeof body.requestedDate === 'string' && VALID_DATE_RE.test(body.requestedDate)
          ? body.requestedDate
          : existing.requestedDate;
    const nextTimingType: OrderTimingType =
      body.requestedDate !== undefined
        ? nextRequestedDate
          ? 'specific_date'
          : 'asap'
        : existing.timingType;

    const nextChannelId =
      body.pickupChannelId === null || body.pickupChannelId === ''
        ? null
        : body.pickupChannelId !== undefined
          ? parsePositiveId(String(body.pickupChannelId))
          : existing.pickupChannelId;

    const nextLocked = typeof body.isLocked === 'boolean' ? body.isLocked : existing.isLocked;
    const nextNotes =
      body.notes !== undefined
        ? body.notes
          ? String(body.notes).trim()
          : null
        : existing.notes;
    const nextEmail =
      body.customerEmail !== undefined
        ? body.customerEmail
          ? String(body.customerEmail).trim()
          : null
        : existing.customerEmail;
    const nextPhone =
      body.customerPhone !== undefined
        ? body.customerPhone
          ? String(body.customerPhone).trim()
          : null
        : existing.customerPhone;
    const clearOdooUpdatedFlag = body.clearOdooUpdatedFlag ? 0 : existing.odooUpdatedAfterSlot ? 1 : 0;

    let nextCustomHoldHours: number | null = existing.customHoldHours ?? null;
    if (body.customHoldHours !== undefined) {
      if (body.customHoldHours === null || body.customHoldHours === '') {
        nextCustomHoldHours = null;
      } else {
        const parsed = Number(body.customHoldHours);
        if (!Number.isFinite(parsed) || parsed < 1 || parsed > 720) {
          res.status(400).json({ error: 'Custom hold hours must be between 1 and 720' });
          return;
        }
        nextCustomHoldHours = Math.round(parsed);
      }
    }

    const tz = dbManager.getSettings().timezone || config.timezone || DEFAULT_TIMEZONE;
    let nextHoldUntil: string | null = existing.holdUntil ?? null;
    if (body.holdUntilDate !== undefined) {
      if (body.holdUntilDate === null || body.holdUntilDate === '') {
        nextHoldUntil = null;
      } else if (typeof body.holdUntilDate === 'string' && VALID_DATE_RE.test(body.holdUntilDate.trim())) {
        nextHoldUntil = localDateTimeToUtcIso(body.holdUntilDate.trim(), '23:59', tz);
      } else {
        res.status(400).json({ error: 'Invalid hold-until date format (YYYY-MM-DD)' });
        return;
      }
    } else if (body.holdUntil !== undefined) {
      if (body.holdUntil === null || body.holdUntil === '') {
        nextHoldUntil = null;
      } else if (typeof body.holdUntil === 'string' && VALID_DATE_RE.test(body.holdUntil.trim())) {
        nextHoldUntil = localDateTimeToUtcIso(body.holdUntil.trim(), '23:59', tz);
      } else if (typeof body.holdUntil === 'string') {
        const parsedDt = new Date(body.holdUntil.trim());
        if (Number.isNaN(parsedDt.getTime())) {
          res.status(400).json({ error: 'Invalid holdUntil timestamp' });
          return;
        }
        nextHoldUntil = parsedDt.toISOString();
      } else {
        res.status(400).json({ error: 'Invalid holdUntil timestamp' });
        return;
      }
    }

    if (nextStatus === 'cancelled' && isStandingRecurringOrder(existing)) {
      res.status(400).json({
        error: 'Standing recurring order occurrences cannot be cancelled as a hold. Skip or edit the occurrence instead.',
      });
      return;
    }

    let nextCancelReason: string | null = existing.cancelReason ?? null;
    if (body.cancelReason !== undefined) {
      if (body.cancelReason === null || body.cancelReason === '') {
        nextCancelReason = null;
      } else if (typeof body.cancelReason === 'string') {
        const trimmedReason = body.cancelReason.trim();
        if (trimmedReason.length > 240) {
          res.status(400).json({ error: 'Cancellation reason must be 240 characters or fewer' });
          return;
        }
        nextCancelReason = trimmedReason || null;
      } else {
        res.status(400).json({ error: 'Cancellation reason must be text' });
        return;
      }
    }

    // If modifying a materialized standing occurrence, record exception so re-materialization doesn't overwrite it
    captureCheckpoint(db, `Edit order (${existing.customerName})`);

    const nowIso = new Date().toISOString();
    const isCancelledStatus = nextStatus === 'cancelled';
    const nextPreApprovedAt =
      nextStatus === 'pre_approved'
        ? existing.preApprovedAt ?? nowIso
        : nextStatus === 'waitlist' || isCancelledStatus
          ? null
          : existing.preApprovedAt;
    if (nextStatus === 'waitlist' || isCancelledStatus) {
      nextHoldUntil = null;
    }
    const nextCancelledAt = isCancelledStatus ? existing.cancelledAt ?? nowIso : null;
    if (!isCancelledStatus) {
      nextCancelReason = null;
    }

    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE orders SET
           customer_name = ?,
           customer_name_overridden = ?,
           customer_email = ?,
           customer_phone = ?,
           pickup_channel_id = ?,
           status = ?,
           timing_type = ?,
           requested_date = ?,
           slotted_date = ?,
           is_locked = ?,
           notes = ?,
           pre_approved_at = ?,
           custom_hold_hours = ?,
           hold_until = ?,
           cancelled_at = ?,
           cancel_reason = ?,
           odoo_missing_flagged = ?,
           odoo_updated_after_slot = ?,
           updated_at = ?
         WHERE id = ?`
      ).run(
        nextCustomerName,
        nextNameOverridden ? 1 : 0,
        nextEmail,
        nextPhone,
        nextChannelId,
        nextStatus,
        nextTimingType,
        nextRequestedDate,
        nextStatus === 'waitlist' || isCancelledStatus ? null : nextSlottedDate,
        isCancelledStatus ? 0 : nextLocked ? 1 : 0,
        nextNotes,
        nextPreApprovedAt,
        nextCustomHoldHours,
        nextHoldUntil,
        nextCancelledAt,
        nextCancelReason,
        isCancelledStatus ? 0 : existing.odooMissingFlagged ? 1 : 0,
        clearOdooUpdatedFlag,
        nowIso,
        id
      );

      if (Array.isArray(body.items)) {
        const sanitized = sanitizeOrderItems(body.items);
        db.prepare('DELETE FROM order_items WHERE order_id = ?').run(id);
        const stmt = db.prepare(
          'INSERT INTO order_items (order_id, tracked_item_id, quantity) VALUES (?, ?, ?)'
        );
        for (const line of sanitized) {
          stmt.run(id, line.trackedItemId, line.quantity);
        }
      }

      if (existing.source === 'standing' && existing.standingOrderId && existing.standingOccurrenceDate) {
        db.prepare(
          `INSERT INTO standing_order_exceptions (standing_order_id, occurrence_date, action, override_order_id)
           VALUES (?, ?, 'modified', ?)
           ON CONFLICT(standing_order_id, occurrence_date) DO UPDATE SET action = 'modified', override_order_id = excluded.override_order_id`
        ).run(existing.standingOrderId, existing.standingOccurrenceDate, id);
      }
    });
    tx();

    res.json(getOrderById(db, id));
  });

  router.delete('/orders/:id', (req: Request, res: Response) => {
    const id = parsePositiveId(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Invalid order ID' });
      return;
    }
    const db = dbManager.db;
    const existing = getOrderById(db, id);
    if (!existing) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }

    captureCheckpoint(db, `Delete order (${existing.customerName})`);

    const tx = db.transaction(() => {
      if (existing.source === 'standing' && existing.standingOrderId && existing.standingOccurrenceDate) {
        db.prepare(
          `INSERT INTO standing_order_exceptions (standing_order_id, occurrence_date, action, override_order_id)
           VALUES (?, ?, 'deleted', NULL)
           ON CONFLICT(standing_order_id, occurrence_date) DO UPDATE SET action = 'deleted', override_order_id = NULL`
        ).run(existing.standingOrderId, existing.standingOccurrenceDate);
      }
      db.prepare('DELETE FROM orders WHERE id = ?').run(id);
    });
    tx();

    res.json({ deleted: true });
  });

  // Slot / move an order onto a date (or back to waitlist if date is null)
  router.post('/orders/:id/slot', (req: Request, res: Response) => {
    const id = parsePositiveId(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Invalid order ID' });
      return;
    }
    const db = dbManager.db;
    const existing = getOrderById(db, id);
    if (!existing) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }

    const { date, forceWeekday = false, overrideLock = false } = req.body ?? {};
    if (existing.isLocked && !overrideLock && date !== existing.slottedDate) {
      res.status(409).json({
        error: 'This order is locked. Unlock it first before moving to another date.',
        locked: true,
      });
      return;
    }

    if (date !== null && (typeof date !== 'string' || !VALID_DATE_RE.test(date))) {
      res.status(400).json({ error: 'Invalid date format (expected YYYY-MM-DD or null)' });
      return;
    }

    if (date && !forceWeekday) {
      const check = isWeekdayAllowedForChannel(
        date,
        existing.pickupChannelId,
        listPickupChannels(db)
      );
      if (!check.allowed) {
        res.status(409).json({
          error: `${check.channelName} is not scheduled for that date.`,
          weekdayWarning: true,
          channelName: check.channelName,
          allowedWeekdays: check.allowedWeekdays,
          specificDates: check.specificDates,
        });
        return;
      }
    }

    captureCheckpoint(
      db,
      date ? `Slot ${existing.customerName} -> ${date}` : `Un-slot ${existing.customerName}`
    );

    const nextStatus: OrderStatus =
      date === null
        ? 'waitlist'
        : existing.status === 'waitlist'
          ? 'slotted'
          : existing.status;

    db.prepare(
      `UPDATE orders
       SET slotted_date = ?,
           status = ?,
           pre_approved_at = CASE WHEN ? = 'waitlist' THEN NULL ELSE pre_approved_at END,
           hold_until = CASE WHEN ? = 'waitlist' THEN NULL ELSE hold_until END,
           updated_at = ?
       WHERE id = ?`
    ).run(date, nextStatus, nextStatus, nextStatus, new Date().toISOString(), id);

    if (existing.source === 'standing' && existing.standingOrderId && existing.standingOccurrenceDate) {
      db.prepare(
        `INSERT INTO standing_order_exceptions (standing_order_id, occurrence_date, action, override_order_id)
         VALUES (?, ?, 'modified', ?)
         ON CONFLICT(standing_order_id, occurrence_date) DO UPDATE SET action = 'modified', override_order_id = excluded.override_order_id`
      ).run(existing.standingOrderId, existing.standingOccurrenceDate, id);
    }

    res.json(getOrderById(db, id));
  });

  // Pre-Approve order -> marks status=pre_approved, records pre_approved_at (and optional custom hold override), returns ready-to-copy message
  router.post('/orders/:id/pre-approve', (req: Request, res: Response) => {
    const id = parsePositiveId(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Invalid order ID' });
      return;
    }
    const db = dbManager.db;
    const existing = getOrderById(db, id);
    if (!existing) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }

    const body = req.body ?? {};
    const settings = dbManager.getSettings();
    const tz = settings.timezone || config.timezone || DEFAULT_TIMEZONE;

    let nextCustomHoldHours: number | null = existing.customHoldHours ?? null;
    if (body.customHoldHours !== undefined) {
      if (body.customHoldHours === null || body.customHoldHours === '') {
        nextCustomHoldHours = null;
      } else {
        const parsed = Number(body.customHoldHours);
        if (!Number.isFinite(parsed) || parsed < 1 || parsed > 720) {
          res.status(400).json({ error: 'Custom hold hours must be between 1 and 720' });
          return;
        }
        nextCustomHoldHours = Math.round(parsed);
      }
    }

    let nextHoldUntil: string | null = existing.holdUntil ?? null;
    if (body.holdUntilDate !== undefined) {
      if (body.holdUntilDate === null || body.holdUntilDate === '') {
        nextHoldUntil = null;
      } else if (typeof body.holdUntilDate === 'string' && VALID_DATE_RE.test(body.holdUntilDate.trim())) {
        nextHoldUntil = localDateTimeToUtcIso(body.holdUntilDate.trim(), '23:59', tz);
      } else {
        res.status(400).json({ error: 'Invalid hold-until date format (YYYY-MM-DD)' });
        return;
      }
    } else if (body.holdUntil !== undefined) {
      if (body.holdUntil === null || body.holdUntil === '') {
        nextHoldUntil = null;
      } else if (typeof body.holdUntil === 'string') {
        const parsedDt = new Date(body.holdUntil.trim());
        if (Number.isNaN(parsedDt.getTime())) {
          res.status(400).json({ error: 'Invalid holdUntil timestamp' });
          return;
        }
        nextHoldUntil = parsedDt.toISOString();
      } else {
        res.status(400).json({ error: 'Invalid holdUntil timestamp' });
        return;
      }
    }

    captureCheckpoint(db, `Pre-approve ${existing.customerName}`);

    const nowDate = getNow();
    const nowIso = nowDate.toISOString();
    db.prepare(
      `UPDATE orders
       SET status = 'pre_approved',
           pre_approved_at = COALESCE(pre_approved_at, ?),
           custom_hold_hours = ?,
           hold_until = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(nowIso, nextCustomHoldHours, nextHoldUntil, nowIso, id);

    const updated = getOrderById(db, id)!;
    const templates = settings.preApprovalTemplates ?? [];
    const matchedTemplate = selectBestPreApprovalTemplate(templates, updated);
    const message = renderPreApprovalMessage({
      template: matchedTemplate?.body ?? settings.preApprovalTemplate,
      order: updated,
      items: listTrackedItems(db),
      channels: listPickupChannels(db),
      holdThresholdHours: settings.holdThresholdHours,
      timezone: tz,
      now: nowDate,
      publicSnippetCutoffRules: settings.publicSnippetCutoffRules,
      publicSnippetShowSameDay: settings.publicSnippetShowSameDay,
    });

    res.json({
      order: updated,
      message,
      selectedTemplateId: matchedTemplate?.id ?? null,
    });
  });

  // Extend a pre-approved order's hold either by additional hours (+Nh) or until a specific local date (YYYY-MM-DD)
  router.post('/orders/:id/extend-hold', (req: Request, res: Response) => {
    const id = parsePositiveId(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Invalid order ID' });
      return;
    }
    const db = dbManager.db;
    const existing = getOrderById(db, id);
    if (!existing) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }

    const body = req.body ?? {};
    const untilDateRaw = typeof body.untilDate === 'string' ? body.untilDate.trim() : '';
    const hasUntilDate = untilDateRaw.length > 0;
    const hasAddHours =
      body.addHours !== undefined && body.addHours !== null && body.addHours !== '';

    if (!hasUntilDate && !hasAddHours) {
      res.status(400).json({ error: 'Provide either addHours or untilDate to extend a hold' });
      return;
    }

    const nowDate = getNow();
    const nowIso = nowDate.toISOString();
    const settings = dbManager.getSettings();
    const tz = settings.timezone || config.timezone || DEFAULT_TIMEZONE;
    const today = getTodayDateKey(tz, nowDate);

    const effectivePickupDate = existing.slottedDate || existing.requestedDate;
    let nextHoldUntil: string;
    let checkpointLabel: string;

    if (hasUntilDate) {
      if (!VALID_DATE_RE.test(untilDateRaw)) {
        res.status(400).json({ error: 'Invalid untilDate format (expected YYYY-MM-DD)' });
        return;
      }
      if (untilDateRaw < today) {
        res.status(400).json({ error: 'Hold-until date must be today or in the future' });
        return;
      }
      nextHoldUntil = localDateTimeToUtcIso(untilDateRaw, '23:59', tz);
      const previewStatus = resolveOrderHoldStatus({
        status: 'pre_approved',
        preApprovedAt: existing.preApprovedAt ?? nowIso,
        customHoldHours: existing.customHoldHours,
        holdUntil: nextHoldUntil,
        defaultHoldHours: settings.holdThresholdHours,
        timezone: tz,
        pickupDate: effectivePickupDate,
        cutoffRules: settings.publicSnippetCutoffRules,
        showSameDay: settings.publicSnippetShowSameDay,
        now: nowDate,
      });
      if (previewStatus.isExpired) {
        res.status(400).json({
          error: previewStatus.deadlineLabel
            ? `That date's order cutoff (${previewStatus.deadlineLabel}) has already passed — choose a later date or add hours instead`
            : 'Hold-until deadline has already passed — choose a later date or add hours instead',
        });
        return;
      }
      checkpointLabel = `Extend hold (${existing.customerName} until ${untilDateRaw})`;
    } else {
      const parsedHours = Number(body.addHours);
      if (!Number.isFinite(parsedHours) || parsedHours < 1 || parsedHours > 720) {
        res.status(400).json({ error: 'Extension hours must be between 1 and 720' });
        return;
      }
      const safeHours = Math.round(parsedHours);
      const currentStatus = resolveOrderHoldStatus({
        status: existing.status,
        preApprovedAt: existing.preApprovedAt,
        customHoldHours: existing.customHoldHours,
        holdUntil: existing.holdUntil,
        defaultHoldHours: settings.holdThresholdHours,
        timezone: tz,
        pickupDate: effectivePickupDate,
        cutoffRules: settings.publicSnippetCutoffRules,
        showSameDay: settings.publicSnippetShowSameDay,
        now: nowDate,
      });
      const baseMs = Math.max(
        nowDate.getTime(),
        currentStatus.expiresAtIso ? new Date(currentStatus.expiresAtIso).getTime() : nowDate.getTime()
      );
      nextHoldUntil = new Date(baseMs + safeHours * 3_600_000).toISOString();
      checkpointLabel = `Extend hold (${existing.customerName} +${safeHours}h)`;
    }

    captureCheckpoint(db, checkpointLabel);

    db.prepare(
      `UPDATE orders
       SET hold_until = ?,
           pre_approved_at = CASE WHEN status = 'pre_approved' THEN COALESCE(pre_approved_at, ?) ELSE pre_approved_at END,
           updated_at = ?
       WHERE id = ?`
    ).run(nextHoldUntil, nowIso, nowIso, id);

    const updatedOrder = getOrderById(db, id)!;
    const updatedStatus = resolveOrderHoldStatus({
      status: updatedOrder.status,
      preApprovedAt: updatedOrder.preApprovedAt,
      customHoldHours: updatedOrder.customHoldHours,
      holdUntil: updatedOrder.holdUntil,
      defaultHoldHours: settings.holdThresholdHours,
      timezone: tz,
      pickupDate: updatedOrder.slottedDate || updatedOrder.requestedDate,
      cutoffRules: settings.publicSnippetCutoffRules,
      showSameDay: settings.publicSnippetShowSameDay,
      now: nowDate,
    });

    res.json({
      order: updatedOrder,
      holdUntil: nextHoldUntil,
      effectiveExpiresAt: updatedStatus.expiresAtIso ?? nextHoldUntil,
      effectiveDeadlineLabel: updatedStatus.deadlineLabel,
    });
  });

  // Bump an overdue or expired-hold order forward to the next valid pickup day & reset pre-approved hold timer
  router.post('/orders/:id/bump', (req: Request, res: Response) => {
    const id = parsePositiveId(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Invalid order ID' });
      return;
    }
    const db = dbManager.db;
    const existing = getOrderById(db, id);
    if (!existing) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }

    const { today } = getHorizon();
    const channels = listPickupChannels(db);
    const requestedTarget = typeof req.body?.date === 'string' ? req.body.date.trim() : '';
    if (requestedTarget && !VALID_DATE_RE.test(requestedTarget)) {
      res.status(400).json({ error: 'Invalid target date format (YYYY-MM-DD)' });
      return;
    }

    const targetDate = requestedTarget || computeNextBumpDate(existing, channels, today);
    const previousDate = existing.slottedDate;
    const nowIso = getNow().toISOString();

    captureCheckpoint(db, `Bump ${existing.customerName} -> ${targetDate}`);

    const nextStatus: OrderStatus =
      existing.status === 'waitlist' ? 'slotted' : existing.status;
    const nextPreApprovedAt =
      nextStatus === 'pre_approved' ? nowIso : existing.preApprovedAt;

    db.prepare(
      `UPDATE orders
       SET slotted_date = ?, status = ?, pre_approved_at = ?, hold_until = NULL, updated_at = ?
       WHERE id = ?`
    ).run(targetDate, nextStatus, nextPreApprovedAt, nowIso, id);

    if (existing.source === 'standing' && existing.standingOrderId && existing.standingOccurrenceDate) {
      db.prepare(
        `INSERT INTO standing_order_exceptions (standing_order_id, occurrence_date, action, override_order_id)
         VALUES (?, ?, 'modified', ?)
         ON CONFLICT(standing_order_id, occurrence_date) DO UPDATE SET action = 'modified', override_order_id = excluded.override_order_id`
      ).run(existing.standingOrderId, existing.standingOccurrenceDate, id);
    }

    res.json({
      order: getOrderById(db, id)!,
      previousDate,
      bumpedToDate: targetDate,
    });
  });

  // Release Hold -> returns order to Waitlist & clears slotted_date/pre_approved_at
  router.post('/orders/:id/release-hold', (req: Request, res: Response) => {
    const id = parsePositiveId(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Invalid order ID' });
      return;
    }
    const db = dbManager.db;
    const existing = getOrderById(db, id);
    if (!existing) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }

    captureCheckpoint(db, `Release hold (${existing.customerName})`);

    db.prepare(
      `UPDATE orders
       SET status = 'waitlist', slotted_date = NULL, pre_approved_at = NULL, hold_until = NULL, is_locked = 0, updated_at = ?
       WHERE id = ?`
    ).run(new Date().toISOString(), id);

    res.json(getOrderById(db, id));
  });

  // Cancel Hold -> deliberately marks an order/hold as cancelled (distinct from ignored/dismissed noise),
  // releases its inventory slot, optionally records a reason & flags the customer for future prioritization.
  router.post('/orders/:id/cancel-hold', (req: Request, res: Response) => {
    const id = parsePositiveId(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Invalid order ID' });
      return;
    }
    const db = dbManager.db;
    const existing = getOrderById(db, id);
    if (!existing) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    if (isStandingRecurringOrder(existing)) {
      res.status(400).json({
        error: 'Standing recurring order occurrences cannot be cancelled as a hold. Skip or edit the occurrence instead.',
      });
      return;
    }

    const rawReason = req.body?.reason;
    let cleanReason: string | null = null;
    if (rawReason !== undefined && rawReason !== null) {
      if (typeof rawReason !== 'string') {
        res.status(400).json({ error: 'Cancellation reason must be text' });
        return;
      }
      const trimmed = rawReason.trim();
      if (trimmed.length > 240) {
        res.status(400).json({ error: 'Cancellation reason must be 240 characters or fewer' });
        return;
      }
      cleanReason = trimmed || null;
    }

    const flagCustomer = req.body?.flagCustomer === true;

    captureCheckpoint(db, `Cancel hold (${existing.customerName})`);

    const nowIso = getNow().toISOString();
    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE orders
         SET status = 'cancelled',
             slotted_date = NULL,
             pre_approved_at = NULL,
             hold_until = NULL,
             is_locked = 0,
             odoo_missing_flagged = 0,
             odoo_suggested_confirmed_json = NULL,
             cancelled_at = ?,
             cancel_reason = ?,
             updated_at = ?
         WHERE id = ?`
      ).run(nowIso, cleanReason, nowIso, id);

      if (flagCustomer && existing.customerName.trim()) {
        const existingProfiles = listCustomerProfiles(db);
        const existingProfile = findMatchingCustomerProfile(
          {
            customerName: existing.customerName,
            customerEmail: existing.customerEmail,
            odooPartnerId: existing.odooPartnerId,
          },
          existingProfiles
        );
        upsertCustomerProfile(db, {
          customerKey: existingProfile?.customerKey ?? null,
          displayName: existingProfile?.displayName || existing.customerName,
          email: existing.customerEmail ?? existingProfile?.normalizedEmail ?? null,
          odooPartnerId: existing.odooPartnerId ?? existingProfile?.odooPartnerId ?? null,
          isFlagged: true,
          flagReason: existingProfile?.flagReason || cleanReason || 'Cancelled hold',
          notes: existingProfile?.notes ?? '',
        });
      }
    });
    tx();

    res.json(getOrderById(db, id));
  });

  // Restore a cancelled hold back to the unslotted Waitlist
  router.post('/orders/:id/restore-cancelled', (req: Request, res: Response) => {
    const id = parsePositiveId(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Invalid order ID' });
      return;
    }
    const db = dbManager.db;
    const existing = getOrderById(db, id);
    if (!existing) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }

    captureCheckpoint(db, `Restore cancelled order (${existing.customerName})`);

    db.prepare(
      `UPDATE orders
       SET status = 'waitlist',
           cancelled_at = NULL,
           cancel_reason = NULL,
           updated_at = ?
       WHERE id = ?`
    ).run(new Date().toISOString(), id);

    res.json(getOrderById(db, id));
  });

  // Dismiss / Ignore Odoo quotation (or restore from Ignored)
  router.post('/orders/:id/ignore', (req: Request, res: Response) => {
    const id = parsePositiveId(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Invalid order ID' });
      return;
    }
    const db = dbManager.db;
    const existing = getOrderById(db, id);
    if (!existing) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }

    captureCheckpoint(db, `Ignore quotation (${existing.customerName})`);

    db.prepare(
      `UPDATE orders SET status = 'ignored', slotted_date = NULL, odoo_missing_flagged = 0, updated_at = ? WHERE id = ?`
    ).run(new Date().toISOString(), id);

    res.json(getOrderById(db, id));
  });

  router.post('/orders/:id/restore-ignored', (req: Request, res: Response) => {
    const id = parsePositiveId(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Invalid order ID' });
      return;
    }
    const db = dbManager.db;
    const existing = getOrderById(db, id);
    if (!existing) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }

    db.prepare(`UPDATE orders SET status = 'waitlist', updated_at = ? WHERE id = ?`).run(
      new Date().toISOString(),
      id
    );
    res.json(getOrderById(db, id));
  });

  // 1-click manual reconciliation for deleted Odoo quotations
  router.post('/orders/:id/reconcile', (req: Request, res: Response) => {
    const id = parsePositiveId(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Invalid order ID' });
      return;
    }
    const db = dbManager.db;
    const existing = getOrderById(db, id);
    if (!existing) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    const action = req.body?.action;
    if (action !== 'confirm' && action !== 'keep' && action !== 'ignore') {
      res.status(400).json({ error: 'Action must be "confirm", "keep", or "ignore"' });
      return;
    }

    captureCheckpoint(
      db,
      action === 'confirm'
        ? `Confirm reconciled order (${existing.customerName})`
        : action === 'ignore'
          ? `Remove cancelled Odoo order (${existing.customerName})`
          : `Keep order & clear missing flag (${existing.customerName})`
    );

    const nowIso = new Date().toISOString();
    if (action === 'confirm') {
      db.prepare(
        `UPDATE orders
         SET status = 'confirmed',
             odoo_missing_flagged = 0,
             odoo_missing_dismissed = 0,
             odoo_suggested_confirmed_json = NULL,
             updated_at = ?
         WHERE id = ?`
      ).run(nowIso, id);
    } else if (action === 'ignore') {
      db.prepare(
        `UPDATE orders
         SET status = 'ignored',
             slotted_date = NULL,
             is_locked = 0,
             odoo_missing_flagged = 0,
             odoo_missing_dismissed = 0,
             odoo_suggested_confirmed_json = NULL,
             updated_at = ?
         WHERE id = ?`
      ).run(nowIso, id);
    } else {
      db.prepare(
        `UPDATE orders
         SET odoo_missing_flagged = 0,
             odoo_missing_dismissed = 1,
             odoo_suggested_confirmed_json = NULL,
             updated_at = ?
         WHERE id = ?`
      ).run(nowIso, id);
    }
    res.json(getOrderById(db, id));
  });

  // Merge another duplicate or add-on order/quotation into this target order (with Undo checkpoint & anti-re-import link)
  router.post('/orders/:id/merge', (req: Request, res: Response) => {
    const targetId = parsePositiveId(String(req.params.id));
    const sourceId = parsePositiveId(String(req.body?.sourceOrderId ?? ''));
    if (!targetId || !sourceId) {
      res.status(400).json({ error: 'Valid target and source order IDs are required' });
      return;
    }
    if (targetId === sourceId) {
      res.status(400).json({ error: 'Cannot merge an order with itself' });
      return;
    }

    const db = dbManager.db;
    const target = getOrderById(db, targetId);
    const source = getOrderById(db, sourceId);
    if (!target || !source) {
      res.status(404).json({ error: 'One or both orders could not be found' });
      return;
    }

    const rawStrategy = req.body?.itemStrategy;
    const itemStrategy: OrderMergeItemStrategy =
      rawStrategy === 'use_source' || rawStrategy === 'combine' ? rawStrategy : 'keep_target';

    const hasKeepDate =
      req.body !== null &&
      typeof req.body === 'object' &&
      Object.prototype.hasOwnProperty.call(req.body, 'keepDate');
    let explicitKeepDate: string | null | undefined;
    if (hasKeepDate) {
      const rawKeepDate = req.body.keepDate;
      if (rawKeepDate === null || rawKeepDate === '') {
        explicitKeepDate = null;
      } else if (typeof rawKeepDate === 'string' && VALID_DATE_RE.test(rawKeepDate)) {
        explicitKeepDate = rawKeepDate;
      } else {
        res.status(400).json({ error: 'Invalid keepDate format (expected YYYY-MM-DD or null)' });
        return;
      }
    }

    captureCheckpoint(
      db,
      `Merge ${source.odooQuotationName || source.customerName} -> ${target.odooQuotationName || target.customerName}`
    );

    const statusRank: Record<OrderStatus, number> = {
      ignored: -1,
      cancelled: -1,
      waitlist: 0,
      slotted: 1,
      pre_approved: 2,
      confirmed: 3,
    };

    let nextStatus: OrderStatus =
      statusRank[source.status] > statusRank[target.status] ? source.status : target.status;
    const nextSlottedDate =
      explicitKeepDate !== undefined
        ? explicitKeepDate
        : (target.slottedDate ?? source.slottedDate ?? null);
    if (nextSlottedDate && nextStatus === 'waitlist') {
      nextStatus = 'slotted';
    } else if (!nextSlottedDate && nextStatus === 'slotted') {
      nextStatus = 'waitlist';
    }

    const nextLocked = target.isLocked || source.isLocked;
    const targetEffectiveDate = target.slottedDate || target.requestedDate || null;
    const sourceEffectiveDate = source.slottedDate || source.requestedDate || null;
    const pickedSourceDate = Boolean(
      explicitKeepDate &&
        sourceEffectiveDate &&
        explicitKeepDate === sourceEffectiveDate &&
        sourceEffectiveDate !== targetEffectiveDate
    );
    const preferSourceChannel =
      pickedSourceDate ||
      Boolean(
        target.odooMissingFlagged &&
          !source.odooMissingFlagged &&
          (source.pickupChannelId !== null || Boolean(source.freeTextPickup))
      );
    const nextPickupChannelId = preferSourceChannel
      ? (source.pickupChannelId ?? target.pickupChannelId ?? null)
      : (target.pickupChannelId ?? source.pickupChannelId ?? null);
    const nextFreeTextPickup = preferSourceChannel
      ? (source.freeTextPickup ?? target.freeTextPickup ?? null)
      : (target.freeTextPickup ?? source.freeTextPickup ?? null);
    const nextRequestedDate =
      explicitKeepDate !== undefined
        ? pickedSourceDate
          ? (source.requestedDate ?? explicitKeepDate)
          : (explicitKeepDate ?? target.requestedDate ?? source.requestedDate ?? null)
        : (target.requestedDate ?? source.requestedDate ?? null);
    const nextTimingType = nextRequestedDate ? 'specific_date' : target.timingType;
    const nextEmail = target.customerEmail ?? source.customerEmail ?? null;
    const nextPhone = target.customerPhone ?? source.customerPhone ?? null;
    const nextPreApprovedAt = target.preApprovedAt ?? source.preApprovedAt ?? null;

    // Resolve merged item lines
    let mergedItems: OrderItemLine[] = [];
    if (itemStrategy === 'keep_target') {
      mergedItems = target.items.length > 0 ? target.items : source.items;
    } else if (itemStrategy === 'use_source') {
      mergedItems = source.items.length > 0 ? source.items : target.items;
    } else {
      const qtyByItem = new Map<number, number>();
      for (const line of [...target.items, ...source.items]) {
        const prev = qtyByItem.get(line.trackedItemId) ?? 0;
        qtyByItem.set(
          line.trackedItemId,
          Math.round((prev + Number(line.quantity)) * 1000) / 1000
        );
      }
      mergedItems = Array.from(qtyByItem.entries())
        .filter(([, qty]) => qty > 0)
        .map(([trackedItemId, quantity]) => ({ trackedItemId, quantity }));
    }

    // Merge distinct notes, raw Odoo notes, and raw lines cleanly
    const sourceLabel = source.odooQuotationName || source.customerName;
    const combineDistinctText = (primary: string | null, secondary: string | null): string | null => {
      const a = (primary || '').trim();
      const b = (secondary || '').trim();
      if (!a && !b) return null;
      if (!a) return b;
      if (!b || a === b || a.includes(b)) return a;
      return `${a}\n\n[Merged from ${sourceLabel}]\n${b}`;
    };

    const extractGeneralNotes = (ord: {
      source: string;
      notes: string | null;
      odooRawNotes: string | null;
    }): string | null => {
      const trimmedNotes = (ord.notes || '').trim();
      if (!trimmedNotes) return null;
      const trimmedRaw = (ord.odooRawNotes || '').trim();
      if (ord.source === 'odoo' && trimmedRaw && trimmedNotes === trimmedRaw) {
        return null;
      }
      return ord.notes;
    };

    const nextNotes = combineDistinctText(
      extractGeneralNotes(target),
      extractGeneralNotes(source)
    );
    const nextOdooRawNotes = combineDistinctText(target.odooRawNotes, source.odooRawNotes);

    // Determine primary Odoo linkage vs suppressed merged_odoo_links history entry.
    // Active (non-missing) quotations always beat cancelled/missing ones, confirmed beats
    // unconfirmed, and a newer active draft (e.g., replacement order) replaces an older waitlist draft
    // so cancelling the old waitlist quotation in Odoo never breaks sync or triggers alerts.
    const rawPrimaryPref = req.body?.primaryOdooPreference;
    const primarySide: 'target' | 'source' =
      rawPrimaryPref === 'source' && source.odooQuotationId !== null
        ? 'source'
        : rawPrimaryPref === 'target' && target.odooQuotationId !== null
          ? 'target'
          : selectPrimaryOdooSide(target, source);

    let nextOrderSource = target.source;
    let nextOdooId = target.odooQuotationId;
    let nextOdooName = target.odooQuotationName;
    let nextOdooPartnerId = target.odooPartnerId ?? source.odooPartnerId ?? null;
    // Preserve earliest arrival timestamp when chaining waitlist -> replacement order
    const earliestArrival =
      target.odooCreatedAtLocal && source.odooCreatedAtLocal
        ? target.odooCreatedAtLocal <= source.odooCreatedAtLocal
          ? target.odooCreatedAtLocal
          : source.odooCreatedAtLocal
        : (target.odooCreatedAtLocal ?? source.odooCreatedAtLocal ?? null);
    let nextOdooCreatedAtLocal = earliestArrival;
    let nextCustomerName = target.customerName;
    let suppressedOdooLink: { id: number; name: string | null } | null = null;

    if (!target.odooQuotationId && source.odooQuotationId) {
      // Target was manual/standing; adopt source's Odoo identity directly
      nextOdooId = source.odooQuotationId;
      nextOdooName = source.odooQuotationName;
      nextOdooPartnerId = source.odooPartnerId ?? target.odooPartnerId ?? null;
      nextOdooCreatedAtLocal = source.odooCreatedAtLocal ?? target.odooCreatedAtLocal ?? null;
      if (target.source === 'manual') {
        nextOrderSource = 'odoo';
      }
    } else if (target.odooQuotationId && source.odooQuotationId) {
      if (primarySide === 'source') {
        suppressedOdooLink = { id: target.odooQuotationId, name: target.odooQuotationName };
        nextOdooId = source.odooQuotationId;
        nextOdooName = source.odooQuotationName;
        nextOdooPartnerId = source.odooPartnerId ?? target.odooPartnerId ?? null;
        if (
          !target.customerNameOverridden &&
          /^Order\s+/i.test(target.customerName) &&
          source.customerName &&
          !/^Order\s+/i.test(source.customerName)
        ) {
          nextCustomerName = source.customerName;
        }
      } else {
        suppressedOdooLink = { id: source.odooQuotationId, name: source.odooQuotationName };
      }
    }

    const nextRawLines =
      primarySide === 'source'
        ? Array.from(new Set([...source.odooRawLines, ...target.odooRawLines]))
        : Array.from(new Set([...target.odooRawLines, ...source.odooRawLines]));

    const nowIso = new Date().toISOString();

    const tx = db.transaction(() => {
      // Clear source's unique odoo_quotation_id first to avoid UNIQUE collision if target adopts it
      if (source.odooQuotationId !== null) {
        db.prepare('UPDATE orders SET odoo_quotation_id = NULL WHERE id = ?').run(source.id);
      }

      db.prepare(
        `UPDATE orders SET
           source = ?,
           status = ?,
           timing_type = ?,
           requested_date = ?,
           slotted_date = ?,
           is_locked = ?,
           customer_name = ?,
           customer_email = ?,
           customer_phone = ?,
           pickup_channel_id = ?,
           free_text_pickup = ?,
           notes = ?,
           pre_approved_at = ?,
           odoo_quotation_id = ?,
           odoo_quotation_name = ?,
           odoo_partner_id = ?,
           odoo_created_at_local = ?,
           odoo_raw_notes = ?,
           odoo_raw_lines_json = ?,
           odoo_updated_after_slot = 0,
           odoo_missing_flagged = 0,
           odoo_missing_dismissed = 0,
           odoo_suggested_confirmed_json = NULL,
           updated_at = ?
         WHERE id = ?`
      ).run(
        nextOrderSource,
        nextStatus,
        nextTimingType,
        nextRequestedDate,
        nextStatus === 'waitlist' ? null : nextSlottedDate,
        nextLocked ? 1 : 0,
        nextCustomerName,
        nextEmail,
        nextPhone,
        nextPickupChannelId,
        nextFreeTextPickup,
        nextNotes,
        nextPreApprovedAt,
        nextOdooId,
        nextOdooName,
        nextOdooPartnerId,
        nextOdooCreatedAtLocal,
        nextOdooRawNotes,
        JSON.stringify(nextRawLines),
        nowIso,
        target.id
      );

      // Update merged order items
      db.prepare('DELETE FROM order_items WHERE order_id = ?').run(target.id);
      const itemStmt = db.prepare(
        'INSERT INTO order_items (order_id, tracked_item_id, quantity) VALUES (?, ?, ?)'
      );
      for (const line of mergedItems) {
        itemStmt.run(target.id, line.trackedItemId, line.quantity);
      }

      // Copy chatter messages from source onto target without duplicating message IDs
      db.prepare(
        `INSERT OR IGNORE INTO order_chatter (
           order_id, odoo_message_id, author_name, message_type, subtype_name,
           body_text, created_at_utc, created_at_local
         )
         SELECT ?, odoo_message_id, author_name, message_type, subtype_name,
                body_text, created_at_utc, created_at_local
         FROM order_chatter
         WHERE order_id = ?`
      ).run(target.id, source.id);

      // Repoint any prior merged_odoo_links from source -> target before deleting source
      db.prepare('UPDATE merged_odoo_links SET target_order_id = ? WHERE target_order_id = ?').run(
        target.id,
        source.id
      );

      if (suppressedOdooLink) {
        db.prepare(
          `INSERT OR REPLACE INTO merged_odoo_links (odoo_quotation_id, target_order_id, odoo_quotation_name, merged_at)
           VALUES (?, ?, ?, ?)`
        ).run(suppressedOdooLink.id, target.id, suppressedOdooLink.name, nowIso);
      }

      if (source.source === 'standing' && source.standingOrderId && source.standingOccurrenceDate) {
        db.prepare(
          `INSERT INTO standing_order_exceptions (standing_order_id, occurrence_date, action, override_order_id)
           VALUES (?, ?, 'deleted', NULL)
           ON CONFLICT(standing_order_id, occurrence_date) DO UPDATE SET action = 'deleted', override_order_id = NULL`
        ).run(source.standingOrderId, source.standingOccurrenceDate);
      }

      db.prepare('DELETE FROM orders WHERE id = ?').run(source.id);
    });
    tx();

    res.json({ order: getOrderById(db, target.id), mergedOrderId: source.id });
  });

  // Dismiss a suggested possible-duplicate order pair (symmetrical & persisted in SQLite)
  router.post('/orders/:id/dismiss-duplicate', (req: Request, res: Response) => {
    const db = dbManager.db;
    const orderId = Number(req.params.id);
    const otherOrderId = Number(req.body?.otherOrderId);

    if (
      !Number.isInteger(orderId) ||
      orderId <= 0 ||
      !Number.isInteger(otherOrderId) ||
      otherOrderId <= 0
    ) {
      res.status(400).json({ error: 'Valid order IDs are required.' });
      return;
    }
    if (orderId === otherOrderId) {
      res.status(400).json({ error: 'Cannot dismiss an order against itself.' });
      return;
    }

    const orderA = getOrderById(db, orderId);
    const orderB = getOrderById(db, otherOrderId);
    if (!orderA || !orderB) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }

    const idA = Math.min(orderId, otherOrderId);
    const idB = Math.max(orderId, otherOrderId);
    const nowIso = new Date().toISOString();

    db.prepare(
      `INSERT OR IGNORE INTO dismissed_duplicate_pairs (order_id_a, order_id_b, dismissed_at)
       VALUES (?, ?, ?)`
    ).run(idA, idB, nowIso);

    res.json({ ok: true, orderIdA: idA, orderIdB: idB });
  });

  // Auto-Slot ASAP Orders
  router.post('/orders/auto-slot', (req: Request, res: Response) => {
    const db = dbManager.db;
    const { today, startDate, endDate, timezone } = getHorizon(req.body?.weeks);

    materializeStandingOrders(db, today, endDate);

    const items = listTrackedItems(db);
    const channels = listPickupChannels(db);
    const entries = listDailySupplyEntries(db);
    const allOrders = listAllOrders(db).filter(
      (o) => o.status !== 'ignored' && o.status !== 'cancelled'
    );

    const asapQueue = allOrders
      .filter((o) => o.status === 'waitlist' && o.timingType === 'asap' && o.items.length > 0)
      .sort((a, b) => compareWaitlistOrders(a, b, timezone));

    if (asapQueue.length === 0) {
      res.json({ slottedCount: 0, skippedCount: 0, placements: [] });
      return;
    }

    captureCheckpoint(db, `Auto-slot ${asapQueue.length} ASAP order(s)`);

    const workingOrders = allOrders.map((o) => ({ ...o }));
    const placements: Array<{ orderId: number; customerName: string; date: string }> = [];
    let skippedCount = 0;

    const tx = db.transaction(() => {
      for (const order of asapQueue) {
        const chosenDate = findEarliestValidSlotDate({
          order,
          items,
          entries,
          existingOrders: workingOrders,
          channels,
          today,
          startDate,
          endDate,
        });

        if (chosenDate) {
          db.prepare(
            `UPDATE orders SET slotted_date = ?, status = 'slotted', updated_at = ? WHERE id = ?`
          ).run(chosenDate, new Date().toISOString(), order.id);

          const ref = workingOrders.find((w) => w.id === order.id);
          if (ref) {
            ref.slottedDate = chosenDate;
            ref.status = 'slotted';
          }
          placements.push({
            orderId: order.id,
            customerName: order.customerName,
            date: chosenDate,
          });
        } else {
          skippedCount += 1;
        }
      }
    });
    tx();

    res.json({ slottedCount: placements.length, skippedCount, placements });
  });

  // --- Standing Orders CRUD ---
  router.get('/standing-orders', (_req: Request, res: Response) => {
    res.json(listStandingOrders(dbManager.db));
  });

  router.post('/standing-orders', (req: Request, res: Response) => {
    const db = dbManager.db;
    const body = req.body ?? {};
    const customerName = typeof body.customerName === 'string' ? body.customerName.trim() : '';
    const cadence = VALID_CADENCES.includes(body.cadence) ? body.cadence : 'weekly';
    const weekday = Number(body.weekday);
    const items = sanitizeOrderItems(body.items);

    if (!customerName) {
      res.status(400).json({ error: 'Customer name is required' });
      return;
    }
    if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) {
      res.status(400).json({ error: 'Weekday must be 1 (Mon) through 7 (Sun)' });
      return;
    }
    if (items.length === 0) {
      res.status(400).json({ error: 'Add at least one Tracked Item' });
      return;
    }

    const { today, endDate } = getHorizon();
    const startDate =
      typeof body.startDate === 'string' && VALID_DATE_RE.test(body.startDate)
        ? body.startDate
        : today;
    const pickupChannelId =
      body.pickupChannelId !== undefined && body.pickupChannelId !== null && body.pickupChannelId !== ''
        ? parsePositiveId(String(body.pickupChannelId))
        : null;

    const nowIso = new Date().toISOString();
    const info = db
      .prepare(
        `INSERT INTO standing_orders (
           customer_name, customer_contact, pickup_channel_id, cadence, weekday,
           start_date, is_active, notes, items_json, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        customerName,
        body.customerContact ? String(body.customerContact).trim() : null,
        pickupChannelId,
        cadence,
        weekday,
        startDate,
        body.isActive === false ? 0 : 1,
        body.notes ? String(body.notes).trim() : null,
        JSON.stringify(items),
        nowIso,
        nowIso
      );

    materializeStandingOrders(db, today, endDate);
    const created = listStandingOrders(db).find((s) => s.id === Number(info.lastInsertRowid));
    res.status(201).json(created);
  });

  router.put('/standing-orders/:id', (req: Request, res: Response) => {
    const id = parsePositiveId(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Invalid standing order ID' });
      return;
    }
    const db = dbManager.db;
    const existing = listStandingOrders(db).find((s) => s.id === id);
    if (!existing) {
      res.status(404).json({ error: 'Standing order not found' });
      return;
    }

    const body = req.body ?? {};
    const { today, endDate } = getHorizon();
    const editingRevisionId =
      body.editingRevisionId !== undefined && body.editingRevisionId !== null && body.editingRevisionId !== ''
        ? parsePositiveId(String(body.editingRevisionId))
        : null;

    const editingRevision = editingRevisionId
      ? (existing.scheduledChanges ?? []).find((r) => r.id === editingRevisionId) ?? null
      : null;

    if (editingRevisionId && !editingRevision) {
      res.status(404).json({ error: 'Scheduled standing order change not found' });
      return;
    }

    const baseSource = editingRevision ?? existing;

    const customerName =
      typeof body.customerName === 'string'
        ? body.customerName.trim()
        : baseSource.customerName;
    if (!customerName) {
      res.status(400).json({ error: 'Customer name is required' });
      return;
    }

    const cadence =
      body.cadence !== undefined
        ? VALID_CADENCES.includes(body.cadence)
          ? (body.cadence as StandingCadence)
          : null
        : baseSource.cadence;
    if (!cadence) {
      res.status(400).json({ error: 'Invalid cadence (expected weekly, biweekly, or monthly)' });
      return;
    }

    const weekday =
      body.weekday !== undefined ? Number(body.weekday) : baseSource.weekday;
    if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) {
      res.status(400).json({ error: 'Weekday must be 1 (Mon) through 7 (Sun)' });
      return;
    }

    const items = Array.isArray(body.items) ? sanitizeOrderItems(body.items) : baseSource.items;
    if (items.length === 0) {
      res.status(400).json({ error: 'Add at least one Tracked Item' });
      return;
    }

    const pickupChannelId =
      body.pickupChannelId === null || body.pickupChannelId === ''
        ? null
        : body.pickupChannelId !== undefined
          ? parsePositiveId(String(body.pickupChannelId))
          : baseSource.pickupChannelId;

    const customerContact =
      body.customerContact !== undefined
        ? body.customerContact
          ? String(body.customerContact).trim()
          : null
        : baseSource.customerContact;

    const notes =
      body.notes !== undefined
        ? body.notes
          ? String(body.notes).trim()
          : null
        : baseSource.notes;

    const isActive = typeof body.isActive === 'boolean' ? body.isActive : existing.isActive;

    const rawEffectiveDate =
      typeof body.effectiveDate === 'string' ? body.effectiveDate.trim() : '';
    const hasEffectiveDate = rawEffectiveDate.length > 0;
    if (hasEffectiveDate) {
      if (!VALID_DATE_RE.test(rawEffectiveDate)) {
        res.status(400).json({ error: 'Invalid effectiveDate format (expected YYYY-MM-DD)' });
        return;
      }
      if (rawEffectiveDate < today) {
        res.status(400).json({ error: 'Effective date cannot be in the past' });
        return;
      }
    }

    const isFutureScheduledChange =
      hasEffectiveDate && rawEffectiveDate > today && rawEffectiveDate > existing.startDate;
    const nowIso = new Date().toISOString();

    if (isFutureScheduledChange) {
      captureCheckpoint(
        db,
        `Schedule standing order change (${customerName} from ${rawEffectiveDate})`
      );

      const tx = db.transaction(() => {
        if (editingRevision) {
          db.prepare(
            'DELETE FROM standing_order_revisions WHERE id = ? AND standing_order_id = ?'
          ).run(editingRevision.id, id);
        }
        db.prepare(
          `INSERT INTO standing_order_revisions (
             standing_order_id, effective_date, customer_name, customer_contact,
             pickup_channel_id, cadence, weekday, notes, items_json, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(standing_order_id, effective_date) DO UPDATE SET
             customer_name = excluded.customer_name,
             customer_contact = excluded.customer_contact,
             pickup_channel_id = excluded.pickup_channel_id,
             cadence = excluded.cadence,
             weekday = excluded.weekday,
             notes = excluded.notes,
             items_json = excluded.items_json,
             updated_at = excluded.updated_at`
        ).run(
          id,
          rawEffectiveDate,
          customerName,
          customerContact,
          pickupChannelId,
          cadence,
          weekday,
          notes,
          JSON.stringify(items),
          nowIso,
          nowIso
        );
      });
      tx();
    } else {
      const onlyActiveToggle =
        Object.keys(body).length === 1 && typeof body.isActive === 'boolean';
      captureCheckpoint(
        db,
        onlyActiveToggle
          ? `${isActive ? 'Resume' : 'Pause'} standing order (${existing.customerName})`
          : `Update standing order (${customerName})`
      );

      const timingChanged = cadence !== existing.cadence || weekday !== existing.weekday;
      let nextStartDate = existing.startDate;
      if (hasEffectiveDate) {
        if (rawEffectiveDate <= existing.startDate || timingChanged) {
          nextStartDate = rawEffectiveDate;
        }
      } else if (typeof body.startDate === 'string' && VALID_DATE_RE.test(body.startDate)) {
        nextStartDate = body.startDate;
      }

      const tx = db.transaction(() => {
        if (editingRevision) {
          db.prepare(
            'DELETE FROM standing_order_revisions WHERE id = ? AND standing_order_id = ?'
          ).run(editingRevision.id, id);
        }
        db.prepare(
          `UPDATE standing_orders SET
             customer_name = ?, customer_contact = ?, pickup_channel_id = ?, cadence = ?,
             weekday = ?, start_date = ?, is_active = ?, notes = ?, items_json = ?, updated_at = ?
           WHERE id = ?`
        ).run(
          customerName,
          customerContact,
          pickupChannelId,
          cadence,
          weekday,
          nextStartDate,
          isActive ? 1 : 0,
          notes,
          JSON.stringify(items),
          nowIso,
          id
        );
      });
      tx();
    }

    materializeStandingOrders(db, today, endDate);
    res.json(listStandingOrders(db).find((s) => s.id === id));
  });

  router.delete('/standing-orders/:id/revisions/:revisionId', (req: Request, res: Response) => {
    const id = parsePositiveId(String(req.params.id));
    const revisionId = parsePositiveId(String(req.params.revisionId));
    if (!id || !revisionId) {
      res.status(400).json({ error: 'Invalid standing order or revision ID' });
      return;
    }
    const db = dbManager.db;
    const existing = listStandingOrders(db).find((s) => s.id === id);
    if (!existing) {
      res.status(404).json({ error: 'Standing order not found' });
      return;
    }
    const rev = (existing.scheduledChanges ?? []).find((r) => r.id === revisionId);
    if (!rev) {
      res.status(404).json({ error: 'Scheduled change not found' });
      return;
    }

    captureCheckpoint(
      db,
      `Cancel scheduled standing change (${existing.customerName} on ${rev.effectiveDate})`
    );

    db.prepare(
      'DELETE FROM standing_order_revisions WHERE id = ? AND standing_order_id = ?'
    ).run(revisionId, id);

    const { today, endDate } = getHorizon();
    materializeStandingOrders(db, today, endDate);
    res.json(listStandingOrders(db).find((s) => s.id === id));
  });

  router.delete('/standing-orders/:id', (req: Request, res: Response) => {
    const id = parsePositiveId(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Invalid standing order ID' });
      return;
    }
    const db = dbManager.db;
    const existing = listStandingOrders(db).find((s) => s.id === id);
    if (existing) {
      captureCheckpoint(db, `Delete standing order (${existing.customerName})`);
    }
    const { today } = getHorizon();
    const tx = db.transaction(() => {
      db.prepare(
        `DELETE FROM orders
         WHERE source = 'standing' AND standing_order_id = ? AND standing_occurrence_date >= ? AND status = 'slotted'`
      ).run(id, today);
      db.prepare('DELETE FROM standing_orders WHERE id = ?').run(id);
    });
    tx();
    res.json({ deleted: true });
  });

  router.post('/standing-orders/:id/skip', (req: Request, res: Response) => {
    const id = parsePositiveId(String(req.params.id));
    const occurrenceDate = String(req.body?.occurrenceDate || '');
    if (!id || !VALID_DATE_RE.test(occurrenceDate)) {
      res.status(400).json({ error: 'Invalid standing order ID or occurrenceDate' });
      return;
    }
    const db = dbManager.db;
    captureCheckpoint(db, `Skip standing occurrence (${occurrenceDate})`);
    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO standing_order_exceptions (standing_order_id, occurrence_date, action, override_order_id)
         VALUES (?, ?, 'skipped', NULL)
         ON CONFLICT(standing_order_id, occurrence_date) DO UPDATE SET action = 'skipped', override_order_id = NULL`
      ).run(id, occurrenceDate);
      db.prepare(
        `DELETE FROM orders WHERE source = 'standing' AND standing_order_id = ? AND standing_occurrence_date = ?`
      ).run(id, occurrenceDate);
    });
    tx();
    res.json({ skipped: true });
  });

  // --- Settings ---
  router.get('/settings', (_req: Request, res: Response) => {
    const settings = dbManager.getSettings();
    res.json({
      settings,
      odooStatus: getRedactedOdooStatus(config),
      githubPublishStatus: getRedactedGithubPublishStatus(config, settings),
    });
  });

  router.put('/settings', (req: Request, res: Response) => {
    const patch = (req.body ?? {}) as Partial<AppSettings>;
    const previous = dbManager.getSettings();
    const snippetFieldChanged = AVAILABILITY_AFFECTING_SETTINGS_KEYS.some(
      (key) =>
        patch[key] !== undefined && JSON.stringify(patch[key]) !== JSON.stringify(previous[key])
    );
    const shouldCheckSnippetDiff = snippetFieldChanged || patch.odooIgnoredDateRanges !== undefined;
    const mutationNow = getNow();
    let hashBefore: string | null = null;
    if (shouldCheckSnippetDiff) {
      try {
        hashBefore = computeCurrentSnippetHash(mutationNow);
      } catch {
        hashBefore = null;
      }
    }

    let updated = dbManager.updateSettings(patch);

    let removedIgnoredOrdersCount = 0;
    if (patch.odooIgnoredDateRanges !== undefined) {
      const purged = purgeOdooOrdersInFullIgnoredRanges(
        dbManager.db,
        updated.odooIgnoredDateRanges,
        updated.timezone
      );
      removedIgnoredOrdersCount = purged.removedCount;
    }

    if (shouldCheckSnippetDiff) {
      reconcileAvailabilityEditedFlag(hashBefore, mutationNow);
      updated = dbManager.getSettings();
    }

    onSettingsUpdated?.(updated);
    res.json({
      settings: updated,
      odooStatus: getRedactedOdooStatus(config),
      githubPublishStatus: getRedactedGithubPublishStatus(config, updated),
      removedIgnoredOrdersCount,
    });
  });

  // --- Odoo 19.3 Integration ---
  router.post('/odoo/test', async (_req: Request, res: Response) => {
    try {
      const result = await testOdooConnection(config.odoo, fetchFn);
      res.json(result);
    } catch (err) {
      res.status(502).json({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to connect to Odoo',
      });
    }
  });

  router.post('/odoo/sync', async (_req: Request, res: Response) => {
    try {
      const db = dbManager.db;
      const result = await syncOdooQuotations({
        db,
        odoo: config.odoo,
        settings: dbManager.getSettings(),
        trackedItems: listTrackedItems(db),
        channels: listPickupChannels(db),
        fetchFn,
      });
      res.json(result);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Odoo sync failed',
      });
    }
  });

  // --- Customer Directory & Odoo Partner Autocomplete ---
  router.get('/customers', (req: Request, res: Response) => {
    const db = dbManager.db;
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const limit = req.query.limit !== undefined ? Number(req.query.limit) : 50;
    const customers = listCustomerDirectory(db, q, limit);
    res.json({
      customers,
      odooCustomersCount: countOdooCustomers(db),
      odooConfigured: Boolean(config.odoo),
    });
  });

  router.get('/customer-profiles', (_req: Request, res: Response) => {
    const db = dbManager.db;
    res.json({ profiles: listCustomerProfiles(db) });
  });

  router.put('/customer-profiles', (req: Request, res: Response) => {
    const db = dbManager.db;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawName =
      typeof body.displayName === 'string'
        ? body.displayName
        : typeof body.customerName === 'string'
          ? body.customerName
          : '';
    const displayName = rawName.trim();
    if (!displayName) {
      res.status(400).json({ error: 'Customer display name is required' });
      return;
    }

    const customerKey =
      typeof body.customerKey === 'string' && body.customerKey.trim()
        ? body.customerKey.trim()
        : null;
    const email =
      typeof body.email === 'string'
        ? body.email.trim() || null
        : typeof body.customerEmail === 'string'
          ? body.customerEmail.trim() || null
          : null;
    const rawPartnerId = body.odooPartnerId;
    const odooPartnerId =
      typeof rawPartnerId === 'number' && Number.isInteger(rawPartnerId) && rawPartnerId > 0
        ? rawPartnerId
        : null;
    const isFlagged = Boolean(body.isFlagged);
    const rawFlagReason = typeof body.flagReason === 'string' ? body.flagReason.trim() : '';
    if (rawFlagReason.length > 240) {
      res.status(400).json({ error: 'Flag reason must be 240 characters or fewer' });
      return;
    }
    const rawNotes = typeof body.notes === 'string' ? body.notes : '';
    if (rawNotes.length > 5000) {
      res.status(400).json({ error: 'Customer notes must be 5000 characters or fewer' });
      return;
    }

    const label = isFlagged
      ? `Update customer profile & flag (${displayName})`
      : `Update customer profile (${displayName})`;
    captureCheckpoint(db, label);

    const profile = upsertCustomerProfile(db, {
      customerKey,
      displayName,
      email,
      odooPartnerId,
      isFlagged,
      flagReason: rawFlagReason || null,
      notes: rawNotes,
    });
    res.json({ profile });
  });

  router.post('/odoo/customers/sync', async (_req: Request, res: Response) => {
    try {
      const db = dbManager.db;
      const result = await syncOdooCustomers({
        db,
        odoo: config.odoo,
        fetchFn,
      });
      res.json({
        ...result,
        odooCustomersCount: countOdooCustomers(db),
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to sync Odoo customers',
      });
    }
  });

  // --- Public Website Availability Snippet & GitHub Pages Live Sync ---
  router.get('/snippet', (req: Request, res: Response) => {
    const parsedWeeks = req.query.weeks !== undefined ? Number(req.query.weeks) : undefined;
    const { snippet } = buildSnippetForDatabase({
      dbManager,
      config,
      weeksOverride: parsedWeeks && Number.isFinite(parsedWeeks) ? parsedWeeks : undefined,
      now: getNow(),
    });
    res.json(snippet);
  });

  router.post('/snippet/github/test', async (req: Request, res: Response) => {
    try {
      const settings = dbManager.getSettings();
      const body = (req.body ?? {}) as Record<string, unknown>;
      const repo =
        typeof body.repo === 'string' && body.repo.trim()
          ? body.repo.trim()
          : (settings.githubPublishRepo ?? '').trim() ||
            (config.githubPublish?.defaultRepo ?? '').trim();
      const branch =
        typeof body.branch === 'string' && body.branch.trim()
          ? body.branch.trim()
          : (settings.githubPublishBranch ?? '').trim() || 'main';
      const filePath =
        typeof body.filePath === 'string' && body.filePath.trim()
          ? body.filePath.trim()
          : (settings.githubPublishPath ?? '').trim() || 'availability.json';
      const customPublicUrl =
        typeof body.publicUrl === 'string'
          ? body.publicUrl.trim()
          : (settings.githubPublishPublicUrl ?? '').trim();

      const result = await testGithubPublishConnection({
        token: config.githubPublish?.token ?? '',
        repo,
        branch,
        filePath,
        customPublicUrl,
        fetchFn: fetchFn as typeof fetch | undefined,
      });
      res.json(result);
    } catch (err) {
      res.status(502).json({
        ok: false,
        message: err instanceof Error ? err.message : 'GitHub connection test failed',
        publicUrl: null,
      });
    }
  });

  router.post('/snippet/github/publish', async (req: Request, res: Response) => {
    if (dbManager.isSandboxActive()) {
      res.status(409).json({
        error: 'Live website publishing is disabled while in Sandbox Mode. Exit Sandbox Mode first.',
      });
      return;
    }
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const force = body.force === undefined ? true : Boolean(body.force);
      const overrides = {
        repo: typeof body.repo === 'string' ? body.repo : undefined,
        branch: typeof body.branch === 'string' ? body.branch : undefined,
        filePath: typeof body.filePath === 'string' ? body.filePath : undefined,
        customPublicUrl: typeof body.publicUrl === 'string' ? body.publicUrl : undefined,
      };
      const result = await publishSnippetSnapshotToGithub({
        dbManager,
        config,
        force,
        overrides,
        now: getNow(),
        fetchFn: fetchFn as typeof fetch | undefined,
      });
      res.json(result);
    } catch (err) {
      const settings = dbManager.getSettings();
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to publish availability to GitHub',
        githubPublishStatus: getRedactedGithubPublishStatus(config, settings),
      });
    }
  });

  // --- Undo & Checkpoints ---
  router.get('/checkpoints', (_req: Request, res: Response) => {
    res.json(listCheckpoints(dbManager.db));
  });

  router.post('/checkpoints', (req: Request, res: Response) => {
    const label =
      typeof req.body?.label === 'string' && req.body.label.trim()
        ? req.body.label.trim()
        : `Manual checkpoint (${new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })})`;
    const created = captureCheckpoint(dbManager.db, label, true);
    res.status(201).json(created);
  });

  router.post('/checkpoints/undo', (_req: Request, res: Response) => {
    try {
      const result = undoLastCheckpoint(dbManager.db);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Nothing to undo' });
    }
  });

  router.post('/checkpoints/:id/restore', (req: Request, res: Response) => {
    const id = parsePositiveId(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Invalid checkpoint ID' });
      return;
    }
    try {
      const result = restoreCheckpointById(dbManager.db, id, false);
      res.json(result);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Restore failed' });
    }
  });

  // --- SQLite Backup & Restore ---
  router.get('/backups', (_req: Request, res: Response) => {
    res.json(dbManager.listBackups());
  });

  router.post('/backups', async (_req: Request, res: Response) => {
    if (dbManager.isSandboxActive()) {
      res.status(409).json({
        error: 'Exit Sandbox Mode before creating live database backups.',
      });
      return;
    }
    try {
      const info = await dbManager.createBackup('manual');
      res.status(201).json(info);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Backup failed' });
    }
  });

  router.get('/backups/:filename/download', (req: Request, res: Response) => {
    try {
      const filename = String(req.params.filename);
      const safePath = dbManager.resolveSafeBackupPath(filename);
      if (!fs.existsSync(safePath)) {
        res.status(404).json({ error: 'Backup not found' });
        return;
      }
      res.download(safePath, filename);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid filename' });
    }
  });

  // --- Read-Only Backup Preview ---
  router.get('/backups/preview', (_req: Request, res: Response) => {
    res.json(dbManager.getBackupPreviewStatus());
  });

  router.post('/backups/preview/enter', (req: Request, res: Response) => {
    if (dbManager.isSandboxActive()) {
      res.status(409).json({
        error: 'Exit Sandbox Mode before previewing a backup.',
      });
      return;
    }
    const filename = typeof req.body?.filename === 'string' ? req.body.filename.trim() : '';
    if (!filename) {
      res.status(400).json({ error: 'Backup filename is required.' });
      return;
    }
    try {
      const result = dbManager.enterBackupPreview(filename, config.timezone);
      onSettingsUpdated?.(dbManager.getSettings());
      res.status(200).json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to open backup preview',
      });
    }
  });

  router.post('/backups/preview/exit', (_req: Request, res: Response) => {
    try {
      const result = dbManager.exitBackupPreview();
      onSettingsUpdated?.(dbManager.getSettings());
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to exit backup preview',
      });
    }
  });

  router.post('/backups/preview/restore', async (_req: Request, res: Response) => {
    const preview = dbManager.getBackupPreviewStatus();
    if (!preview.active || !preview.filename) {
      res.status(409).json({ error: 'No backup preview is currently active.' });
      return;
    }
    try {
      const safePath = dbManager.resolveSafeBackupPath(preview.filename);
      if (!fs.existsSync(safePath)) {
        res.status(404).json({ error: 'Previewed backup file no longer exists.' });
        return;
      }
      const result = await dbManager.restoreFromFile(safePath, config.timezone);
      onSettingsUpdated?.(dbManager.getSettings());
      res.json({
        restored: true,
        filename: preview.filename,
        restoredFrom: preview.filename,
        ...result,
        backupPreviewStatus: dbManager.getBackupPreviewStatus(),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Restore failed' });
    }
  });

  router.post('/backups/:filename/restore', async (req: Request, res: Response) => {
    if (dbManager.isSandboxActive()) {
      res.status(409).json({
        error: 'Exit Sandbox Mode before restoring a live database backup.',
      });
      return;
    }
    try {
      const filename = String(req.params.filename);
      const safePath = dbManager.resolveSafeBackupPath(filename);
      if (!fs.existsSync(safePath)) {
        res.status(404).json({ error: 'Backup not found' });
        return;
      }
      const result = await dbManager.restoreFromFile(safePath, config.timezone);
      onSettingsUpdated?.(dbManager.getSettings());
      res.json({ restored: true, filename, restoredFrom: filename, ...result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Restore failed' });
    }
  });

  router.post('/backups/upload', upload.single('database'), async (req: Request, res: Response) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'No .db file uploaded' });
      return;
    }
    if (dbManager.isSandboxActive()) {
      if (fs.existsSync(file.path)) {
        fs.unlinkSync(file.path);
      }
      res.status(409).json({
        error: 'Exit Sandbox Mode before restoring a live database backup.',
      });
      return;
    }
    try {
      const result = await dbManager.restoreFromFile(file.path, config.timezone);
      onSettingsUpdated?.(dbManager.getSettings());
      res.json({ restored: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Uploaded file invalid' });
    } finally {
      if (fs.existsSync(file.path)) {
        fs.unlinkSync(file.path);
      }
    }
  });

  // --- Sandbox Mode ---
  router.get('/sandbox', (_req: Request, res: Response) => {
    res.json(dbManager.getSandboxStatus());
  });

  router.post('/sandbox/enter', async (_req: Request, res: Response) => {
    if (dbManager.isSandboxActive()) {
      res.status(409).json({
        error: 'Sandbox Mode is already active.',
        sandboxStatus: dbManager.getSandboxStatus(),
      });
      return;
    }
    try {
      const result = await dbManager.enterSandbox();
      onSettingsUpdated?.(dbManager.getSettings());
      res.status(201).json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to start Sandbox Mode',
      });
    }
  });

  router.post('/sandbox/exit', (_req: Request, res: Response) => {
    try {
      const result = dbManager.exitSandbox();
      onSettingsUpdated?.(dbManager.getSettings());
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to exit Sandbox Mode',
      });
    }
  });

  return router;
}

export function createExpressApp(options: CreateAppOptions): Express {
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use('/api', createApiRouter(options));
  return app;
}
