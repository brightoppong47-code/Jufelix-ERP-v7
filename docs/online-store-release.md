# Jufelix store and UI release

## Included

- Shared spacing, readable mobile forms, touch targets, table scrolling, theme support and reduced motion.
- Role-filtered page search, keyboard-accessible drawer, active-page indication and device connection status.
- Store search, category, availability and price sorting; lazy photos; product details; progressive cards; saved cart (IDs and quantities only).
- Customer name/phone/note checkout and saved order reference. Admin-only order list, search, status workflow and audit history.
- A separate Firebase Functions codebase for order submission and administration. The server loads published prices itself and atomically saves idempotent requests. These requests never change ERP stock, sales, payments, customers or balances.

## Release gates

The new frontend is not production-ready until the new backend is deployed and its endpoint enabled. `config/shop-config.js` deliberately starts with an empty endpoint. Checkout shows a setup message and a contact link; it cannot claim that an order has been received.

1. Verify Firebase ownership/access for project `jufelix-erp-v7` and the existing Firestore rules. Export/retain the current rules and data before release. Confirm that Functions billing and permissions are available. No existing Firebase functions, rules or collections should be replaced.
2. New collections `onlineOrders` and `shopRateLimits` must be inaccessible through client SDKs, both authenticated and anonymous. Only the Admin SDK in the function uses them. Inspect every overlapping wildcard rule: adding a restrictive rule cannot override an existing broad allow. Preserve the existing permissions for all ERP collections. Do not merge this release until anonymous/staff reads and writes to the new collections are verified denied.
3. Deploy only the separate `jufelix-shop` functions codebase (function `jufelixShop`, us-central1, Node 22). `firebase.json` does not deploy Firestore rules or change the ERP database. The HTTP handler permits the verified GitHub Pages origin only. Add a future custom origin explicitly in the handler when its domain is verified.
4. Set Firestore TTL on `shopRateLimits.expiresAt` or schedule an administrative cleanup; these documents contain hashed rate-limit keys and no clear phone/IP. TTL deletion can be delayed; it does not affect the hourly window.
5. Test the deployed function using an identified test product/request and the authorized admin account. Verify the request is saved once on retry; anonymous and sales-officer list/update calls return 401/403; price changes and unavailable products are rejected. Confirm original ERP records and totals are unchanged. No test order should become a sale.
6. Copy the exact deployed HTTPS function URL into `config/shop-config.js`, and run all checks again. Deploy the backend before merging/publishing the frontend. Keep the old frontend commit and endpoint config for rollback.
7. Verify the live store on phone/desktop, the existing login and POS, receipt, branch switching and permissions. Confirm installed PWA updates to cache v15. Verify admin publishing and store-link copying. Publishing remains manual; ERP price or availability changes require republishing.

## Operation

The default new-order workflow is new → contacted → confirmed → fulfilled, with cancellation before fulfilment. Staff complete actual purchases through the existing Sales / POS screen. Order status changes do not count as sales and cannot be silently reverted. The server preserves actor/time history and checks the expected status to reject concurrent edits.

The public endpoint permits five new requests per IP and five per normalized phone per hour. Saved requests use a client-generated 128-bit reference and a server fingerprint. A retry with the same payload returns the same reference; altered payloads cannot overwrite that request. Rate limiting is a basic abuse control, not a customer verification or reservation mechanism. Assess App Check/CAPTCHA before wider public promotion.

Customer details remain in the order record until an authorized retention policy is agreed. They are not stored in the browser cart, exposed by the public catalogue, or logged by this implementation. Admin listing fetches 30 records at a time; search/status filters explicitly apply to loaded records. Contacting the customer is manual.

## Verification

`npm ci`, `npm ci --prefix functions`, `npm run check`, `npm test`, then `npx playwright install chromium` and `npm run test:browser`. Set `CHROMIUM_PATH` only when an existing supported Chromium binary is used.

Automated tests use isolated fixtures, never the production Firebase database. They exercise request validation, authoritative prices, unavailable items, duplicate retries, rate limits, permissions, status history, mobile/desktop navigation and checkout. A real Firestore emulator/deployed smoke test is still required to validate actual transactions and effective project rules before enabling the endpoint.
