# Changelog

All notable changes to Farm Waitlist are documented in this file by timestamp.

## 2026-12-06 06:15

### Added

- **Cancel Hold & Customer Cancellation Tracking**: added a dedicated **Cancel Hold** action (distinct from **Dismiss / Ignore**) in the **Needs Attention** banner and **Order Detail Drawer** so you can deliberately cancel holds when customers miss ordering deadlines, change their mind, or no-show—with quick reason presets (**Missed deadline**, **Changed mind**, **No-show**), an optional custom note, an optional one-step **Also flag customer** toggle, immediate daily inventory release, automatic Odoo re-import suppression, 1-click **Undo**, and **Restore to Waitlist**. Customer cancellation tallies now appear in **Customer History & Notes** (with cancellation reasons), **Waitlist Queue** cards, **Quick Add** warnings, customer autocomplete suggestions, and a dedicated **Cancelled** tab and status filter on the **Orders** page.

## 2026-12-06 05:35

### Added

- **Unslotted Waitlist Search**: added a live search bar inside the **Unslotted Waitlist** sidebar (filtering both active waitlist orders and ignored Odoo quotations by customer name, email/phone, Odoo quotation reference, tracked item, pickup channel, requested date, or notes) with match count, one-click clear, preserved priority queue ranks, and full drag-onto-calendar slotting while filtered.

## 2026-12-06 05:10

### Added

- **Customer Notes, Waitlist Reliability Summary & Poor-Performer Flagging**: added a persistent **Customer History & Notes** section inside the **Order Detail Drawer** displaying how many waitlists a customer has joined, how many they completed (with completion rate), how many were not completed, and an expandable full order history across Odoo, manual, and ignored waitlist records. You can record general customer notes (such as no-shows or unplaced pre-orders) and toggle a **Flag Customer** marker with an optional short reason (all backed by 1-click Undo checkpoints); flagged customers immediately display a clear flag indicator next to their name across the **Calendar**, **Waitlist Queue** (with completion ratio and note preview), **Needs Attention** & **Reconciliation** banners, **Orders** list (including a new **Flagged** filter toggle), **Standing Orders**, customer autocomplete suggestions, and an instant inline warning banner inside **Quick Add** whenever a new order comes in from them.

## 2026-12-05 11:40

### Added

- **Modify Standing Orders with Effective Date Selection**: added an **Edit** modal on the **Standing Orders** page (plus an **Edit Standing Rule** shortcut inside any standing order's **Order Detail Drawer**) so you can adjust recurring quantities, items, cadence (`Weekly` / `Bi-Weekly` / `Monthly`), pickup day, pickup channel, customer details, or notes and choose exactly when the change takes effect (**Immediately (Today)**, quick-pick upcoming occurrences, or any custom future date). Future-dated changes preserve earlier calendar slots on the current rule, display as editable/cancellable scheduled changes on the rule card, promote automatically on the effective date, and support 1-click Undo.

## 2026-12-05 09:05

### Fixed

- **Hold Expiration Alerts Match Pre-Approval Email Deadlines**: unified hold expiration checks (`Needs Attention` banner, calendar chips, and `Order Detail Drawer`) with the exact combined deadline rendered in pre-approval email templates (`{{place_order_by}}` / `{{hold_cutoff_by}}`). Alerts now fire only when the customer's actual email deadline (aligned to your Public Order Cutoff time or capped at the pickup's order cutoff) has passed — never prematurely at the raw hold-hour mark — while explicit **Extend Hold** and **Hold Until Date** overrides remain honored past cutoffs.

## 2026-12-05 08:50

### Added

- **Extend Expired Holds from Needs Attention Banner & Order Drawer**: added an **Extend Hold** action directly on pre-approved orders in the **Needs Attention** banner and inside the **Order Detail Drawer** so you can extend a hold by additional hours (`+24h`, `+48h`, `+72h`, or any custom number of hours) or keep the hold active through a specific calendar date (all backed by 1-click Undo checkpoints).
- **Per-Order Custom Hold Time Overrides**: added a **Custom Hold Time** section in the **Order Detail Drawer** allowing individual orders to override the global default hold cutoff with a custom hour duration (`24h`, `48h`, `72h`, `96h`, `1 wk`, or custom hours) or an explicit hold-until date; overrides apply consistently across hold expiration checks, calendar chips, Needs Attention alerts, and generated pre-approval messages.

## 2026-12-03 10:05

### Changed

- **Multi-Select Status & Channel Filters on Orders Page**: upgraded the **Statuses** and **Channels** filters on the **Orders** page to multi-select checkbox dropdowns so you can combine any set of statuses and pickup channels (including Unassigned Channel) at once, with removable active filter chips and a one-click **Clear filters** button.

## 2026-11-30 08:25

### Added

- **Click Blank Calendar Day to Quick-Add Order**: clicking any open/blank space inside a calendar day cell now opens the **Quick Add Manual Order** modal automatically set to **Slot on Date** with that exact date pre-filled (and defaults to an active pickup channel open on that day), while clicking the day header still opens the Day Detail Drawer and clicking an order chip still opens the Order Detail Drawer.

## 2026-11-28 10:45

### Added

- **Combined Hold + Order Cutoff Pre-Approval Deadlines**: added `{{place_order_by}}`, `{{place_order_by_date}}`, and `{{place_order_by_time}}` template variables under a dedicated **Deadline** row in **Settings → Message Templates**. Deadlines align your Hold window to your active Public Order Cutoff time (for example, a 48-hour hold with a 4:00 PM cutoff approved at 1:00 PM on the 3rd yields the 5th at 4:00 PM) and automatically cap at the pickup date's order cutoff whenever that comes sooner.

### Changed

- **Cutoff-Aware Hold Deadlines (`{{hold_cutoff_by}}` / `{{hold_cutoff_date}}`)**: existing templates using `{{hold_cutoff_by}}` or `{{hold_cutoff_date}}` now automatically align to your active Public Order Cutoff time and cap at the pickup date's order cutoff whenever Public Order Cutoff Rules are configured (falling back to the raw hold duration when no cutoff rules are set).

## 2026-11-28 09:30

### Added

- **Inline Tracked Item & Odoo Auto-Match Keywords Editor**: added an **Edit** button to every configured Tracked Item in **Settings → Tracked Items** so you can edit Odoo Auto-Match Keywords (as well as item name, unit label, supply mode, default daily production, and safety buffer) directly in place without deleting or recreating the item.

### Changed

- **Timestamped Changelog & Conflict-Free GitHub Releases**: moved `CHANGELOG.md` and `farm-waitlist/CHANGELOG.md` to clean timestamp headings (`YYYY-MM-DD HH:MM`) managed strictly here; GitHub Actions still auto-generates semver version numbers, builds multi-arch Home Assistant images, and creates GitHub Releases from new changelog entries without ever modifying `CHANGELOG.md`, `farm-waitlist/CHANGELOG.md`, or `package.json`.

## 2026-11-27 19:30

### Added

- **Per-Item Tracking & Public Display Granularity**: added configurable **Internal Tracking Step** (default `0.5`) and **Public Calendar Display** (default `1` / whole numbers) settings to every Tracked Item in **Settings → Tracked Items** (both when creating items and inline on existing items). The public availability calendar now conservatively rounds down to each item's configured public display granularity—showing whole numbers by default with zero decimals—while internal supply tracking keeps full fractional precision.

### Changed

- **Pre-Approval "Open in Email" New-Tab & 1-Click Clickable-Link Copy**: clicking **Open in Email** in the Pre-Approval modal now opens the pre-filled email compose window in a new tab (`target="_blank"`) while simultaneously copying the clickable-link HTML version of the message to your clipboard in the same single click so you can paste formatted hyperlinks straight into the body.
- **Dimmer Past Calendar Days & Mobile Collapse**: past days on the main calendar are now clearly dimmed and labeled `· Past` (brightening smoothly on hover/focus so you can still review past orders or counts), and on mobile screens past days of the current week start collapsed into a 1-tap **Show / Hide** summary bar so mobile opens straight onto Today.

### Fixed

- **Live Drag-and-Drop Supply Preview Accuracy**: fixed the calendar's live drag-and-drop preview to subtract daily **Self Consumption** and **Walk-Up / Market** counts identically to the authoritative supply forecast, so dragging an order across days shows the exact post-drop numbers without shifting unrelated days.

## 2026-11-26

### Changed

- **Side-by-Side Order Compare & Merge Review Modal**: matching a cancelled pre-order with a replacement order or merging duplicate orders now opens a spacious 2-column comparison modal showing both orders side by side (role, status, pickup date, pickup channel, items, notes, and Odoo chatter with differences highlighted), a pickup date & items picker that defaults to the actual/active order over a cancelled pre-order, and a live **What Will Change When You Approve** summary before any changes are applied.

### Fixed

- **Prevented Midnight Availability Snippet Timestamp Bumps**: routine non-availability edits (such as adding unslotted waitlist orders or updating order notes) no longer leave a pending-publish flag that waits until midnight to republish when yesterday rolls into the past, skipped no-op checks now clear any stale pending flag immediately, and background auto-publishes display the exact time availability was edited rather than when the background sync timer woke up.
- **Backup Restore Reliability & Clarity**: fixed empty-body JSON `POST` requests on restore endpoints (which reverse proxies and Home Assistant Ingress could reject), normalized created snapshots out of WAL mode and validated WAL backups in a temporary copy so no stray `-wal`/`-shm` sidecars are created in the backups folder, automatically reset focused item selection when a restored database uses different item IDs, labeled automatic `pre-restore` snapshots clearly as **Previous DB (before restore)**, and added a post-restore confirmation banner showing exact restored item/order counts with a 1-click **View Restored Calendar** button.

## 2026-11-25

### Added

- **Overdue & Hold Cutoff Action Prompts**: unconfirmed **Pre-Approved** orders whose pickup day has passed or whose **Hold Cutoff** timer has expired now surface in the top **Needs Attention** banner (and inside the Order Detail Drawer) with 1-click **Mark Confirmed**, **Bump → Next Pickup Day** (respecting the pickup channel's active days and resetting the hold timer), and **Return to Waitlist** buttons—all with Undo support.
- **Hold & Public Order Cutoff Template Variables**: added `{{hold_cutoff}}` (e.g., `48 hours`), `{{hold_cutoff_by}}`, and `{{hold_cutoff_date}}` (tied to your Hold Cutoff Threshold) plus `{{order_cutoff}}` (e.g., `Fri, Nov 27 at 4:00 PM`), `{{order_cutoff_date}}`, and `{{order_cutoff_time}}` (automatically calculated from your active Public Order Cutoff Rules in **Availability Snippet** for the order's pickup date) to **Settings → Templates & Holds** with live sample previews.
- **Walk-Up / Market** consumption line right below **Self Consumption** in daily supply numbers (Day Detail Drawer & calendar cells): record day-of walk-up and market sales not tracked elsewhere so they deduct from daily stock, carry-over, and future ATP reservations cleanly without creating separate orders.
- **Read-Only Backup Preview Mode** in Settings → **Backup & Restore**: click **Preview** on any stored SQLite snapshot to browse its calendar, orders, supply counts, standing orders, and settings in strict read-only mode before deciding whether to restore it—complete with a persistent top banner showing the previewed filename, all edits and background jobs safely blocked, 1-click **Exit Preview & Return to Live**, and a 2-step **Restore This Backup** button.
- **Expanded Pre-Approval Message Template Variables & Quick Contact Actions**: added `{{first_name}}` and `{{last_name}}` (split on whitespace), year-free and alternate date formats (`{{date_short}}` e.g. `Sat, Nov 28`, `{{date_long}}`, `{{date_md}}`, `{{date_numeric}}`, `{{weekday}}`), and `{{order_ref}}` with live sample previews in Settings; the Pre-Approval modal now also displays the customer's **Email** and **Phone** with 1-click **Copy** buttons and a pre-filled **Open in Email (`mailto:`)** link.
- **Self Consumption** line in daily supply numbers (Day Detail Drawer & calendar cells): record eggs/items set aside for personal or farm use so they deduct from daily availability, carry-over, and future ATP reservations just like an order without cluttering your order list or needing to be moved around.
- **Sandbox Mode** in Settings → **Backup & Restore**: automatically saves a `pre-sandbox` backup snapshot of your live database and opens a separate duplicate copy for safe experimentation, with a persistent amber top banner across the entire app, live website publishing and scheduled jobs paused while active, and 1-click exit back to your untouched live database.
- **Ignore completely** option for **Ignored Off-Season Date Ranges** in Settings: choose whether a date range skips new imports only or also immediately clears already-imported Odoo orders in that range off your waitlist, calendar, and alerts (with 1-click Undo support), plus a 1-click toggle on existing ranges.
- Quick **Publish to Website** button right next to **Pull from Odoo** on the main calendar toolbar, complete with an amber pending-edits indicator whenever unpublished availability changes exist.
- 1-click **Replace with New Quotation** matching for cancelled/removed Odoo waitlist quotations: automatically matches newly arrived quotations in the waitlist for the same customer, preserves the scheduled calendar slot and combined notes/chatter, and displays the full **Order Chain** (e.g., `S00100 → S00105`) in the Order Detail Drawer.

### Changed

- Cleaned up the **Order Detail Drawer**: moved **Items** to the top of the card, replaced the nested scrolling availability box with a condensed click-to-expand inline date availability picker, and stopped copying Odoo Order Details into the general **Notes** box so internal farm notes stay clean and duplicate-free.
- Redesigned the **Cancelled / Removed in Odoo** reconciliation banner and drawer prompt to match newly arrived replacement quotations (plus **Keep** and **Remove** actions) instead of assuming external payment.
- Merging a cancelled or older waitlist quotation with a newer active Odoo quotation now promotes the live replacement quotation as the primary tracked Odoo ID so future syncs keep updating chatter, quantities, and final confirmation automatically.
- Clicking **Keep** on a removed Odoo quotation now stays dismissed across future Odoo syncs.
- Renamed **Sync Now** to **Pull from Odoo** (and **Publish Now** to **Publish to Website**) across the calendar toolbar and Public Availability Snippet view so pulling orders from Odoo and publishing public availability are unmistakably distinct.
- Moved GitHub Actions version bumps and commit/push to run **after** all tests and both `aarch64`/`amd64` Docker builds succeed so failed builds never bump versions prematurely.

## 2026-11-24

### Added

- Prominent **Requested Pickup Date** on Waitlist cards, Order List, Quick Add (including unslotted waitlist orders), and Order Detail Drawer with 1-tap slotting onto the requested date.
- Read-only Odoo `"Requested Pickup"` quotation field auto-discovery (plus `"Requested Pickup: ..."` text parsing in notes and chatter).
- Read-only Odoo customer directory sync (`res.partner`) powering customer name autocomplete with phone/email auto-fill across Quick Add, Order Details, and Standing Orders.
- Clickable potential duplicate comparison in the Order Detail Drawer and merge panel showing full order details, notes, raw Odoo lines, and Odoo chatter before merging or dismissing.
- Persistent **"Not a Duplicate"** dismissal for duplicate order warnings, plus automatic exclusion of recurring standing orders from duplicate suggestions.
- Live drag-and-drop waitlist reordering with live list bumping, edge-triggered auto-scrolling, and live calendar inventory forecast preview while hovering over dates before dropping.
- Inline Morning, Harvest, and End-of-Day inventory count adjustments in the Day Detail Drawer with a non-blocking warning when editing non-today counts.
- Public Availability Snippet enhancements: configurable Weeks Ahead, Paused mode with quick presets, flexible ordering cutoff rules (showing "Ordering Closed"), dimmed past days on mobile, and fixed-interval change-only GitHub Pages publishing (automatically adding a friendly default `README.md` if the target repo does not already have one).

### Changed

- Hardened GitHub Pages **Automatic Sync** with two guardrails: auto-publishing now only triggers after real user edits to inventory, orders, or snippet settings (never on midnight date rollovers or cutoff clock ticks, preserving an honest *"Availability accurate as of..."* timestamp), and waits for a configurable **Quiet Delay** (default 15 min idle) so mid-session changes are never pushed prematurely.
- Waitlist queue now highlights arrival dates prominently and sorts oldest arrivals first by default until manually reordered.
- Smoothed waitlist and calendar drag-and-drop interactions with FLIP card glide transitions, anti-jitter swap guards, animated calendar preview slot expansion, zero-flicker cell hover transitions, optimistic drop settling, and frame-rate-normalized edge auto-scrolling.

### Fixed

- Fixed pre-approval rich copy pasting white text on a dark/black background into email clients.

## 2026-11-23

### Added

- Initial release of Farm Waitlist Home Assistant add-on with calendar supply forecasting, waitlist scheduling, standing recurring orders, Odoo 19.3 read-only sync, pre-approval templates, public availability snippet, and SQLite backups.
