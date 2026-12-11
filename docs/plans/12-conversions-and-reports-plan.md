# Plan 12: Conversions and advanced reports (milestone M10)

**Covers:** from [phase-2-tasks.md](../phase-2-tasks.md):

- CNV-01 to CNV-05 (conversion tracking)
- RPX-01 to RPX-05 (advanced reports)
- WEB-01 for these features

**Result:**

- Advertisers measure sales and sign-ups from their ads: conversions, conversion rate, cost per conversion and ROAS.
- Every role gets:
  - the pincode breakdown
  - period comparison and saved views
  - PDF reports
  - scheduled daily or weekly email reports
  - a video funnel

**Written:** 2026-12-11.

---

## Part A: Decisions

| #   | Decision                | This plan uses                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | Where conversions live  | **As events.** Event types `conversion` and `view_conversion` are added to `EventType` and written to the `events` collection. Each one copies the dimensions of the click or view it came from: advertiser, campaign, ad, publisher, site, unit, geo, device, OS. The existing rollup then counts them with no second pipeline. They are never billable (`costMicros` 0)                                                                                                                                                                                                                                                              |
| C2  | Value                   | `valueMicros` on the event (new optional field), summed into a new rollup metric `conversionValueMicros`. The value is in INR. Values above ₹10,00,000 are capped and flagged                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| C3  | Duplicates              | The unique `dedupeKey` field: `cv:<goalId>:<orderId>` when an order id is given; otherwise `cv:<goalId>:<clickId>` for `one_per_click` goals. `every` goals without an order id get no key, so each one counts. A duplicate insert is answered as `duplicate` and not counted                                                                                                                                                                                                                                                                                                                                                          |
| C4  | Click id                | `/ad-server/click` makes a random click id (16 bytes, base64url) and adds `adsp_cid=<id>` to the landing URL, unless the ad turned it off (`appendClickId`, default on). The id travels with the queued click event and is stored on it (`clickId`, new sparse index). The landing URL keeps its own query and hash; an existing `adsp_cid` is replaced                                                                                                                                                                                                                                                                                |
| C5  | Valid click             | A conversion counts only if the click event exists, is valid (no `invalidReason`), belongs to the goal's advertiser, and is at most `clickWindowDays` (default 7) old. The click event might not be processed yet (the queue lags a few seconds), so the endpoint retries the lookup 3 times over 10 s inside a job, not in the request                                                                                                                                                                                                                                                                                                |
| C6  | Endpoints               | Public, on the ad server host, CORS `*`, no cookies read server-side:<br>- `POST /ad-server/conv` (JSON from `conv.js`)<br>- `GET /ad-server/conv.gif` (pixel, returns a 1×1 GIF)<br>- `POST /ad-server/conv/postback` (server to server, `X-Adspherio-Signature` = HMAC-SHA256 of the body with the advertiser's postback secret)<br>All three validate with Zod, are rate limited per IP and per goal, and enqueue a `conversion` job. The job does C5 and C3 and writes a `conversionHits` log row for "Test my setup". The log is kept 30 days                                                                                     |
| C7  | `conv.js`               | New small entry in `packages/ad-tag` (separate bundle, < 3 KB gz). On every page of the advertiser's site it stores `adsp_cid` from the URL in a first-party cookie `_adsp_cid` (Max-Age = click window, `SameSite=Lax`, `Secure` on https). `adsp('convert', {goal, value, orderId})` sends it. With view-through on, the ad tag cannot set cookies on the advertiser's site, so view-through uses the ad server's own cookie `adsp_vid`: an ad server cookie, `SameSite=None; Secure`, set on the viewable event, 1 day. Browsers that block third-party cookies simply record no view-through. This is stated in the setup screen   |
| C8  | Goals                   | `conversionGoals` collection: advertiserId, name, type (`purchase`, `signup`, `lead`, `other`), counting (`every`, `one_per_click`), default value (paise, optional), status (`active`, `archived`), public goal key (random, used in the snippet), timestamps. At most 20 active goals per advertiser. Postback secret per advertiser on the advertiser profile: encrypted, shown once, can be rotated                                                                                                                                                                                                                                |
| C9  | Per-goal numbers        | A small rollup `conversionDaily` keyed (date, advertiserId, campaignId, adId, goalId, attribution) with count and value. It is filled by the same rollup run from the conversion events, so the reports can filter by goal and the campaign page can show a per-goal table                                                                                                                                                                                                                                                                                                                                                             |
| C10 | Report columns          | `conversions`, `conversionRate` (conversions ÷ clicks), `costPerConversion` (spend ÷ conversions), `conversionValue`, `roas` (value ÷ spend), `viewConversions` (its own column, never added). Only advertisers and admins see them. Publishers never see conversion data (the shared schema strips it from publisher scope)                                                                                                                                                                                                                                                                                                           |
| C11 | Pincode rollup (RPX-01) | New `statsPincodeDaily` keyed (date, adId, adUnitId, pincode) with dimensions advertiser, campaign, publisher, site and metrics impressions, viewable impressions, clicks, spend, conversions. Filled from events that have `geo.pincode`. The report group `pincode` reads it. Rows under 10 impressions are folded into "Other (small areas)". The column header says "Pincode (approximate)"                                                                                                                                                                                                                                        |
| C12 | Compare (RPX-02)        | The report query takes `compare=previous`. The API returns `previous` totals and, for date-like groupings, the previous series aligned by offset. The web shows ▲/▼ % columns and a dotted line on the chart                                                                                                                                                                                                                                                                                                                                                                                                                           |
| C13 | Saved views (RPX-02)    | `reportViews` collection: userId, name, query (validated with the report query schema), created/updated. At most 30 per user                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| C14 | PDF (RPX-03)            | The export job gets format `pdf`. pdfkit renders: logo, account name, range, filters, total cards, a simple line chart of the main metric (drawn with pdfkit paths), and the table (first 1,000 rows, with a note when cut). Uses the invoice fonts (Noto Sans for ₹), so no headless browser is needed                                                                                                                                                                                                                                                                                                                                |
| C15 | Schedules (RPX-04)      | `reportSchedules` collection: userId, savedViewId or inline query, frequency (`daily`, `weekly`), format (`csv`, `xlsx`, `pdf`), recipients (≤ 5; addresses other than the account email are confirmed by a link first), status, lastSentAt, failures. One repeat job at 08:00 IST: due schedules are queued one by one. The date range is relative: yesterday, or the last 7 days ending yesterday. The email holds the totals, the file attached when < 5 MB (otherwise a link valid 7 days), and an unsubscribe link (signed token). 3 failures in a row → paused, and the owner is told. Suspended accounts' schedules are skipped |
| C16 | Video funnel (RPX-05)   | Read from the existing video metrics: starts, 25/50/75/100%, views, skips. Skips are new in the rollup (`videoSkips` metric). Average watch time is approximated from the quartiles (no new events) and labelled "about"                                                                                                                                                                                                                                                                                                                                                                                                               |
| C17 | Privacy                 | Conversions hold no personal data: no email, no name, no order contents. The order id is hashed (SHA-256 with a server key) before it is stored or used in `dedupeKey`. The privacy policy and `docs/data-retention.md` are updated: conversion events follow the raw-event retention, the hit log is kept 30 days                                                                                                                                                                                                                                                                                                                     |

## Part B: Steps

**Batch 1: conversions in the API (CNV-01, CNV-02, CNV-03, CNV-05 rollup)**

1. Shared code:
   - enums `ConversionGoalType`, `ConversionCounting`, `ConversionAttribution`
   - new event types
   - Zod schemas for goals, the conversion calls, settings and report columns
2. Models:
   - `conversionGoals`, `conversionHits`, `conversionDaily`
   - event fields `clickId`, `valueMicros`, `goalId`, `attribution`
   - ad field `appendClickId`
   - settings `conversion.clickWindowDays` and `viewWindowDays`, and the `viewThroughEnabled` default
   - a migration for the new indexes
3. Click id on `/ad-server/click`, carried through the event queue to the stored click.
4. Conversion endpoints, the `conversion` job and the hit log.
5. View id cookie on viewable events (only when the advertiser turned view-through on), and view-through matching.
6. Rollup:
   - new metrics `conversions`, `viewConversions`, `conversionValueMicros`, `videoSkips`
   - the `conversionDaily` merge
   - the `statsPincodeDaily` merge
7. Goals API: list, create, edit, archive; the postback secret (rotate, shown once).
8. Tests:
   - goal rules
   - click id in the redirect
   - each endpoint (valid, duplicate, outside window, invalid click, wrong advertiser, bad signature)
   - rollup totals
   - the `conv.js` unit test

**Batch 2: report features in the API (CNV-05, RPX-01 to RPX-05)**

1. Report columns and the `goal` filter; the `pincode` grouping; publisher scope stripping.
2. `compare=previous`; saved views CRUD.
3. PDF export format.
4. Schedules:
   - CRUD
   - recipient confirmation
   - the 08:00 IST job
   - the email template
   - unsubscribe
   - failure handling
5. Video funnel endpoint.
6. Tests for each, including a fake-clock schedule run and a PDF whose totals equal the JSON report.

**Batch 3: web (CNV-04 and report screens)**

1. Advertiser → Conversions:
   - the goals list and form
   - install code tabs (script, pixel, postback) with copy buttons
   - "Test my setup" (last 20 hits, refreshing)
2. Campaign wizard: the goals to report on. Ad editor: the "Add click id to my link" switch.
3. Reports page:
   - conversion columns
   - goal filter
   - Pincode grouping
   - compare switch
   - saved views menu
   - PDF download
   - "Email me this report" dialog
4. Settings → Email reports: the list of schedules, pause and delete.
5. Video funnel chart on the campaign and ad pages.
6. Admin settings: the conversion windows.
7. Web tests for the new screens.

**Batch 4: wrap-up**

1. e2e:
   - click a demo ad, convert on a demo shop page, see the conversion in the report
   - create a schedule and check that the email arrives in Mailpit
2. `security-reviewer` on the conversion endpoints and schedules; fix what it finds.
3. Docs:
   - `docs/data-model.md`
   - `docs/data-retention.md`
   - the privacy text in the app and website
   - `phase-2-tasks.md` ticks
4. Website (WEB-01):
   - the reports feature page and FAQ gain conversions, PDF and email reports
   - remove "Conversion tracking" and "PDF and scheduled email reports" from Coming soon
   - a help page for conversion setup

Each batch: lint, typecheck, tests, local check in the browser, push to `main`, CI green.

## Part C: Out of scope here

- CPA pricing (decision 0.2 in the task file)
- Conversions from apps: the SDK sends them in M13
- Cross-device attribution
