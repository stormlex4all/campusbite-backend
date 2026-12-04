# CampusBite – Node.js backend API

REST API for **CampusBite**, a surplus-food marketplace for students and vendors of Red deer polytechnic.
It is the single backend for the **React web app** and **React Native (Expo) app** that will be built later, and can optionally serve the built React app itself.

> **Current scope (step 1 of the build): features 1, 2, 12 and 13 only** – accounts and roles, vendor store profiles, clear validation, and the admin panel. Listings, reservations, notifications, QR pickup and the vendor summary (features 3–11, 14) are added in later steps.

Stack: Node.js 22 · Express 4 · MongoDB (Mongoose 8) · Zod · JWT · Jest + Supertest.

## Quick start

```bash
npm install
cp .env.example .env        # then edit JWT_ACCESS_SECRET etc.
npm run seed                # creates the first admin (ADMIN_EMAIL / ADMIN_PASSWORD)
npm run seed:demo           # optional: two demo vendors and a customer (password Password123!)
npm run dev                 # http://localhost:4000/api/health
```

**Upgrading an existing database:** the `student` role is now `customer` (students, teachers, staff, anyone with an accepted email). Run `npm run rename-student-role` once against each database that already has accounts. It is safe to run twice.

We used MongoDB Atlas (free tier).
For multi-document transactions use a replica set (Atlas already is one; locally, a single-node replica set is enough).
On a standalone `mongod` the API still works: stock is protected by atomic conditional updates with compensation. `USE_TRANSACTIONS=auto` detects which mode applies.

## Scripts

| Script                              | What it does                         |
| ----------------------------------- | ------------------------------------ |
| `npm start` / `npm run dev`         | run the API (dev uses nodemon)       |
| `npm run seed`, `npm run seed:demo` | create the admin / demo data         |
| `npm test`                          | all tests (needs MongoDB, see below) |
| `npm run test:unit`                 | unit tests only, no database needed  |

Same MongoDB Atlas serves the integration tests too

## Environment variables

See `.env.example` (every variable is documented there and validated at startup by `src/config`). Important ones: `MONGODB_URI`, `JWT_ACCESS_SECRET` (required, 16+ chars, in production), `SCHOOL_EMAIL_DOMAINS` (customers must register with one of these), `CORS_ORIGINS`, `CLIENT_BUILD_DIR` (optionally serve the React build).

## Response format

```jsonc
// success
{ "success": true, "data": { ... }, "meta": { "page": 1, "limit": 20, "total": 57, "totalPages": 3 } }
// failure (same shape for every error; show error.message to users, branch on error.code)
{ "success": false, "error": { "code": "SOLD_OUT", "message": "Sorry, this offer has sold out...", "details": [ { "field": "quantity", "message": "..." } ] } }
```

Validation is enforced on the server for every request (`400 VALIDATION_ERROR` with per-field `details`). Client-side validation in React / React Native is only a convenience.

## Authentication flow (web and mobile)

1. `POST /api/auth/register` (customers) or `POST /api/auth/login` → `{ user, tokens: { accessToken, refreshToken } }`.
2. Send `Authorization: Bearer <accessToken>` (15 min lifetime).
3. On `401` from an expired access token call `POST /api/auth/refresh { refreshToken }`. Refresh tokens **rotate**: store the new pair every time. Re-using an old refresh token revokes the whole session family.
4. `POST /api/auth/logout { refreshToken }` revokes it. On React Native keep tokens in `expo-secure-store`; on the web prefer memory plus the refresh token in storage you are comfortable with.

Suspending a user takes effect immediately (the user is re-loaded on every request) and their refresh tokens are revoked.

## Endpoints (all under `/api`)

**Public:** `GET /health` · `GET /meta/options` (roles, statuses, weekdays, school email domains, password rules) · `POST /auth/register` (customers) · `POST /auth/login` · `POST /auth/refresh` · `POST /auth/logout`

**Any signed-in user:** `GET/PATCH /auth/me` · `POST /auth/change-password` · `GET /vendors?q=` and `GET /vendors/:id` (only stores whose owner account is active)

**Vendor:** `GET /vendor/profile` · `PATCH /vendor/profile` (storeName, description, building, counterLocation, openingHours, pickupInstructions)

**Vendor menu items (recurring items):** `GET/POST /vendor/menu-items` · `GET/PATCH /vendor/menu-items/:id` · `POST /vendor/menu-items/:id/archive|restore` · `POST /vendor/menu-items/:id/images` (multipart: `image` file + `alt` text; JPEG/PNG/WebP, checked by content, up to `MAX_IMAGES_PER_ITEM`) · `DELETE /vendor/menu-items/:id/images/:imageId`

**Vendor listings:** `POST /vendor/listings` with `source: "menu_item"` (+ `menuItemId`, optional `price`) or `source: "one_off"` (+ `title`, `description`, `price`), plus `quantityTotal`, optional `maxPerReservation` (the most one customer can reserve at once, 1 to 200, default 10), `pickupStart`, `pickupEnd` (max 12 h) · `GET /vendor/listings?status=active|closed|archived|all` · `GET /vendor/listings/:id` · `PATCH /vendor/listings/:id` (any of `title`, `description`, `price`, `quantityTotal`, `maxPerReservation`, and `pickupStart` + `pickupEnd` together) · `POST /vendor/listings/:id/close|reopen|archive|restore`. Editing never goes below the portions already reserved, an archived or ended listing cannot be edited, restoring brings a listing back _closed_, and archived listings stay available as history. The pickup window can only be widened (earlier start or later end), never shortened (`WINDOW_SHORTENING_BLOCKED`), because customers may already have seen it and made plans.

**Listing history (audit trail):** `GET /vendor/listings/:id/history` returns the owner's listing history, newest first: created, edited (with `from` and `to` for each changed field), closed, reopened, archived, restored, and who did it. Edits that change nothing and repeated close/archive calls are not recorded. Admins can read the same rows with `GET /admin/audit-logs?entityType=listing&entityId=<id>`; without `entityType` that endpoint lists administrator actions only. Rows are written by the `AuditObserver` from `listing.*` events; the audit log has an `entity` field (`type`, `id`, `label`) for records that are not users, and `actor.role`.

**Customers see:** `GET /vendors/:id/listings` (live listings only: open, not ended, portions left). Photos are served as `/uploads/<file>`.

**Search and filter offers (customers):** `GET /listings` with any of `query (q)` (part of the food or store name), `vendorId`, `maxPrice` (dollars), `pickupFrom` and `pickupTo` (offers whose pickup window overlaps those times), plus `page` and `limit`. `dietary` (comma-separated tags such as `vegan,halal`; an offer must state every tag, and offers with no dietary information never match). Filters combine; results are soonest pickup first and carry the price, portions left, pickup window and the store. Closed, archived, ended and sold-out offers and offers from inactive stores are never returned. `GET /listings/:id` gives one offer's details (404 `OFFER_NOT_FOUND` once it is closed, archived or over; an offer whose last portion just went is still shown as `sold_out`).

**Dietary and allergen information:** menu items and listings carry `dietary: { tags, allergenNotes }`. Tags are `vegetarian`, `vegan`, `halal`, `kosher`, `gluten_free`, `dairy_free`, `nut_free`; notes are up to 300 characters. Empty tags and empty notes mean unknown, not safe. A listing copies its menu item's details unless it gives its own, and changes appear in the listing history. These are vendor statements, not certifications or guarantees.

**Food reservations (customers):** `POST /reservations` with `listingId`, `quantity` (at most the listing's `maxPerReservation`) and `expected` (`price`, `pickupStart`, `pickupEnd`: the terms the customer saw on screen). One atomic conditional update checks that the listing is open and not over, that those terms are still current and that enough portions are left, and takes the portions; the reservation (its own copy of the food name, price, pickup window and where to collect, plus a unique pickup code like `K7M2-9QXP`) is saved in the same transaction when the database has transactions (a replica set or Atlas), otherwise the portions are put back if saving fails. Payment is at pickup. Conflicts are `409`: `LISTING_TERMS_CHANGED` (the price or window changed; `error.details[0].current` is the current offer to review), `SOLD_OUT`, `NOT_ENOUGH_PORTIONS` (`details[0].available`), `OFFER_UNAVAILABLE` (closed, archived, over, or the store is inactive). Asking for more than the vendor allows is `422 QUANTITY_LIMIT_EXCEEDED` (`details[0].max`). `GET /reservations?status=&page=&limit=` is My Reservations (newest first) and `GET /reservations/:id` opens one of your own (someone else's is `404 RESERVATION_NOT_FOUND`). Each reservation publishes a `reservation.created` event.

**Cancelling a reservation (customers):** `POST /reservations/:id/cancel` cancels your own active reservation until its pickup window ends, before or during the window, so food nobody will collect goes back on offer (the reservation shows `canCancel` and `cancelUntil`). The status change (a conditional update, active to cancelled) and the return of the portions to the listing happen in one transaction when the database has transactions (otherwise the status is put back if returning the portions fails), so the portions are restored exactly once: repeating the request, or sending it twice at the same moment, returns the cancelled reservation and restores nothing more. The listing's own status is never touched, so a closed listing stays closed. Once the window has ended it is `409 CANCELLATION_CUTOFF_PASSED`; collected or missed reservations are `409 RESERVATION_NOT_CANCELLABLE`; someone else's reservation is `404`. Each cancellation publishes a `reservation.cancelled` event (the in-app notification and vendor queue will listen to it).

**Pickup verification and QR pickup (vendors):** the customer shows the pickup code (as text and as a QR code that holds the same code) at the counter. `GET /vendor/reservations?status=active|collected|cancelled|missed|all&page=&limit=` is the store's own queue (active by default, soonest pickup first). `GET /vendor/reservations/lookup?code=` finds a reservation in the vendor's own queue from the typed or scanned code (any case, with or without the dash or spaces; a malformed code is `422 INVALID_PICKUP_CODE`; a code that belongs to another store is `404 RESERVATION_NOT_FOUND`, exactly like an unknown one; limited to 60 look-ups a minute per user). `GET /vendor/reservations/:id` opens one. `POST /vendor/reservations/:id/collect` with `{ "paymentConfirmed": true }` marks it collected once the vendor has been paid at the counter. It checks ownership, status and pickup time, then does one conditional update (active and inside the pickup window to collected, with `collectedAt` and `collectedBy`), so two taps or two counters cannot both collect it. Conflicts are `409`: `ALREADY_COLLECTED`, `RESERVATION_CANCELLED`, `RESERVATION_MISSED`, `PICKUP_NOT_STARTED` (`details[0].pickupStart`) and `PICKUP_WINDOW_ENDED`. The scanner in the web app sends the decoded code to the same look-up route as manual entry. Each collection publishes a `reservation.collected` event (history, notifications and the vendor summary will listen to it).

**Reservation history (customers):** `GET /reservations?status=active|collected|cancelled|missed&page=&limit=` is the customer's history (newest first, all statuses when `status` is left out; an unknown status is `400`) and `GET /reservations/:id` opens one. Each record carries the food, quantity, unit price and agreed total, the pickup window and where to collect (store, building, counter), the status and, for the status it is in, `collectedAt`, `cancelledAt` or `missedAt`. A reservation keeps its own copy of what was agreed, so it stays in history unchanged after the listing is edited, closed or archived. The queries only ever read the signed-in customer's own records. The web app shows the pickup code only for reserved (active) ones. An active reservation whose pickup window has ended is saved as `missed` (with `missedAt`) the next time it is read, in one conditional update that only touches active reservations, by My Reservations and by the vendor's pickup queue (there is no background job). The portions are not put back on offer, because expired food is not relisted automatically. Cancelling does not run that update first, so a window that has just ended still answers `409 CANCELLATION_CUTOFF_PASSED`.

**Vendor activity summary (vendors):** `GET /vendor/summary?from=YYYY-MM-DD&to=YYYY-MM-DD` (both optional, both days included; the last 7 days up to today when left out; at most 366 days; a bad or backwards range is `400`). Days start and end at midnight in the school's time zone (`APP_TIMEZONE`, default `America/Edmonton`), whatever zone the server runs in. The range selects food by the day its pickup window starts, and the response has `portions` (`listed`, `adjusted`, `collected`, `cancelled`, `missed`, `reserved` = still waiting for pickup), `collectedValue` (dollars) and `collectedReservations`, `listings` (how many were listed), `activeListings` and `upcomingPickups` (each `{ total, items }`, soonest first, up to 10 items, for what is on offer and waiting for pickup from now on). The figures come from MongoDB aggregation pipelines whose first stage matches only the signed-in vendor's own listings and reservations. `listed` is the quantity first listed, kept in `quantityInitial` and never changed by edits; `adjusted` is the net change edits made to it afterwards (each edit is also in the listing's history). Listings made before this feature have no `quantityInitial`, so their current total is used. `collectedValue` adds up the price each reservation agreed (`totalCents`) for collected reservations only, so a later price change, uncollected orders and cancelled orders do not affect it. Reservations nobody collected by the end of their window are saved as missed first, so the counts are current. The counts are operational measures, not claims of measured environmental impact.

**Admin:** `GET /admin/users?role=&status=&q=` · `GET /admin/users/:id` · `POST /admin/vendors` (provision a vendor account + store) · `POST /admin/users/:id/approve` · `POST /admin/users/:id/suspend {reason}` · `POST /admin/users/:id/reactivate` · `GET /admin/audit-logs?action=&target=`

## Features in this step

| #   | Feature                                                                      | Code                                                                                                                                                                             |
| --- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| 1   | Customer/vendor accounts with roles                                           | `modules/auth`, `modules/users`, `factories/UserFactory`, `middleware/authenticate                                                                                               | authorize` |
| 2   | Vendor store profiles                                                        | `modules/vendors`                                                                                                                                                                |
| 12  | Clear validation and consistent errors                                       | Zod validators + `middleware/validate`, `core/errors/ErrorFactory`, `middleware/errorHandler` (every error: `{success:false, error:{code, message, details:[{field,message}]}}`) |
| –   | Recurring menu items with photos, and listings (from a menu item or one-off) | `modules/menu`, `modules/listings`, `storage/` (StorageFactory), `middleware/uploadImage`, `utils/imageType`                                                                     |
| 13  | Admin panel (approve, suspend, reactivate, audit log)                        | `modules/admin`, `observers/AuditObserver`                                                                                                                                       |

## Design patterns

- **Singleton** – `Config`, `Logger`, `Database`, `EventBus` (`getInstance()`, `reset()` for tests).
- **Factory** – `ErrorFactory` (typed API errors) and `UserFactory` (customer/vendor/admin creation rules).
- **Observer** – `core/Subject` (exact, `prefix.*` and `*` subscriptions; a failing observer never breaks a request) → `EventBus`. Admin services publish domain events (`admin.vendor.provisioned`, `admin.user.suspended`, …); `AuditObserver` records them without the services knowing about it. Later steps add more observers (e.g. notifications).

## Structure

```
src/
  config/        Config singleton (validated env)
  core/          Logger, Database, Subject/EventBus, errors, http helpers
  factories/     UserFactory
  observers/     AuditObserver, registerObservers()
  middleware/    authenticate, authorize, validate, errorHandler, rateLimiters
  modules/       auth, users, vendors, admin, meta
                 (each: model, validators, service, controller, routes)
scripts/seed.js  admin + demo data
tests/           unit/ and integration/
```

Layering: routes → validators → controller (HTTP only) → service (business rules) → model. Controllers contain no business logic and services never touch `req`/`res`.

## Notes for the React and React Native clients

- CORS is an allow-list (`CORS_ORIGINS`); native apps are not affected by CORS. For a phone on your LAN use your machine's IP as the API base URL, not `localhost`.
- `GET /api/meta/options` lets both clients build forms from server-side lists so they never drift.
- Show `error.message` to users; use `error.details[].field` to mark the matching form field and `error.code` for logic.

## Menu items, photos and listings

- A **menu item** is a recurring product the vendor saves once (name, usual price, up to 4 photos). A **listing** is one offer for one pickup window. It is created from a menu item (name, description, price and photos are **copied**, so later edits never change an existing listing) or as a one-off.
- Photos: `IMAGE_STORAGE=mongo` (default) keeps them in the `photos` collection of MongoDB, so they survive restarts and redeploys on hosts with a temporary disk such as Render's free tier; `IMAGE_STORAGE=local` writes files under `UPLOAD_DIR` instead. Both use random names and are served from `/uploads/<key>` (long cache, `ETag`/304 for database storage). Uploads are limited by `MAX_IMAGE_MB` (default 2) and `MAX_IMAGES_PER_ITEM`; the type is read from the file's first bytes, then the photo is rotated upright, shrunk to fit `IMAGE_MAX_SIDE` pixels (default 1200) and re-encoded, which also removes EXIF metadata such as GPS location. Storage sits behind `StorageFactory`, so a cloud driver (Cloudinary, S3) can replace these later with one new class and one `case`. The per-item limit is enforced atomically in the database; a photo whose database update fails is removed again. Removing a photo from a menu item keeps it while a listing still uses it. To move photos you already have on disk into MongoDB (keeping their names): `node scripts/migrate-images-to-mongo.js`. To go the other way (switch to `IMAGE_STORAGE=local`): `node scripts/export-images-from-mongo.js` writes the photos from MongoDB to files under `UPLOAD_DIR` with the same names.
