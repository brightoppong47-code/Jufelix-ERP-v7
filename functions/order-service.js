"use strict";
const { createHash } = require("node:crypto");
class ShopError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (message, status = 400) => {
  throw new ShopError(status, message);
};
const hash = (value) => createHash("sha256").update(value).digest("hex");
const transitions = {
  new: ["contacted", "cancelled"],
  contacted: ["confirmed", "cancelled"],
  confirmed: ["fulfilled", "cancelled"],
  fulfilled: [],
  cancelled: [],
};
function normalizeRequest(body) {
  if (!body || typeof body !== "object") fail("Invalid request.");
  if (!/^[a-f0-9]{32}$/.test(body.requestId || ""))
    fail("Invalid request reference.");
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const phone =
    typeof body.phone === "string" ? body.phone.replace(/[\s()-]/g, "") : "";
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (!name || name.length > 100)
    fail("Enter your name (up to 100 characters).");
  if (!/^\+?\d{9,15}$/.test(phone)) fail("Enter a valid phone number.");
  if (note.length > 300) fail("Keep your note within 300 characters.");
  if (
    !Array.isArray(body.items) ||
    !body.items.length ||
    body.items.length > 15
  )
    fail("Choose between 1 and 15 different products.");
  const ids = new Set();
  const items = body.items
    .map((item) => {
      if (
        !item ||
        typeof item.id !== "string" ||
        !item.id ||
        item.id.length > 200 ||
        item.id.includes("/") ||
        item.id === "." ||
        item.id === ".."
      )
        fail("Invalid product.");
      if (ids.has(item.id)) fail("A product is repeated in this order.");
      ids.add(item.id);
      if (
        !Number.isInteger(item.quantity) ||
        item.quantity < 1 ||
        item.quantity > 20
      )
        fail("Choose 1 to 20 units per product.");
      if (!Number.isSafeInteger(item.priceCents) || item.priceCents < 0)
        fail("Invalid product price.");
      return {
        id: item.id,
        quantity: item.quantity,
        priceCents: item.priceCents,
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
  return { requestId: body.requestId, name, phone, note, items };
}
function pricedItems(input, snapshots) {
  return input.items.map((item, i) => {
    const product = snapshots[i].exists ? snapshots[i].data() : null;
    if (
      !product ||
      product.published !== true ||
      product.available !== true ||
      typeof product.name !== "string"
    )
      fail(
        "An item is no longer available. Refresh the store and review your order.",
        409,
      );
    if (typeof product.sellingPrice !== "number")
      fail(
        "A product price needs to be updated. Please contact the shop.",
        409,
      );
    const cents = Math.round(product.sellingPrice * 100);
    if (!Number.isSafeInteger(cents) || cents < 0 || cents !== item.priceCents)
      fail(
        "A product price has changed. Refresh the store and review your order.",
        409,
      );
    return {
      id: item.id,
      name: product.name.slice(0, 200),
      quantity: item.quantity,
      priceCents: cents,
    };
  });
}
function makeService(db, timestamp) {
  return {
    async submit(body, ip, now = Date.now()) {
      const input = normalizeRequest(body),
        fingerprint = hash(JSON.stringify(input));
      const orderRef = db.collection("onlineOrders").doc(input.requestId);
      const bucket = Math.floor(now / 3600000);
      const limits = [
        db
          .collection("shopRateLimits")
          .doc("ip-" + hash(String(ip)) + "-" + bucket),
        db
          .collection("shopRateLimits")
          .doc("phone-" + hash(input.phone) + "-" + bucket),
      ];
      return db.runTransaction(async (tx) => {
        const existing = await tx.get(orderRef);
        if (existing.exists) {
          const order = existing.data();
          if (order.fingerprint !== fingerprint)
            fail(
              "This request reference was already used. Start a new order.",
              409,
            );
          return { id: input.requestId, totalCents: order.totalCents };
        }
        const usage = await Promise.all(limits.map((ref) => tx.get(ref)));
        if (usage.some((doc) => doc.exists && doc.data().count >= 5))
          fail(
            "Too many order requests. Please try again later or contact the shop.",
            429,
          );
        const snapshots = await Promise.all(
          input.items.map((item) =>
            tx.get(db.collection("publicCatalogue").doc(item.id)),
          ),
        );
        const items = pricedItems(input, snapshots);
        const totalCents = items.reduce(
          (sum, item) => sum + item.quantity * item.priceCents,
          0,
        );
        if (!Number.isSafeInteger(totalCents))
          fail("The order total is too large.");
        tx.create(orderRef, {
          name: input.name,
          phone: input.phone,
          note: input.note,
          items,
          totalCents,
          fingerprint,
          status: "new",
          createdAt: timestamp(),
          updatedAt: timestamp(),
          history: [],
        });
        limits.forEach((ref, i) =>
          tx.set(ref, {
            count: (usage[i].exists ? usage[i].data().count : 0) + 1,
            expiresAt: new Date(now + 7200000),
          }),
        );
        return { id: input.requestId, totalCents };
      });
    },
    async admin(uid) {
      const profile = await db.collection("users").doc(uid).get();
      const user = profile.exists ? profile.data() : {};
      if (
        user.status !== "active" ||
        !["admin", "administrator"].includes(user.role)
      )
        fail("An active administrator account is required.", 403);
    },
    async list(uid, body) {
      await this.admin(uid);
      // Filter locally after fetching: avoids composite indexes on an existing project.
      let query = db.collection("onlineOrders").orderBy("createdAt", "desc");
      if (body.cursor) {
        if (!/^[a-f0-9]{32}$/.test(body.cursor)) fail("Invalid page cursor.");
        const cursor = await db
          .collection("onlineOrders")
          .doc(body.cursor)
          .get();
        if (!cursor.exists) fail("Page cursor expired. Reload the orders.");
        query = query.startAfter(cursor);
      }
      const page = await query.limit(30).get();
      return {
        orders: page.docs.map((doc) => {
          const value = doc.data();
          return {
            id: doc.id,
            name: value.name,
            phone: value.phone,
            note: value.note,
            items: value.items,
            totalCents: value.totalCents,
            status: value.status,
            createdAt: value.createdAt?.toMillis() || 0,
            updatedAt: value.updatedAt?.toMillis() || 0,
            history: value.history || [],
          };
        }),
        cursor: page.size === 30 ? page.docs.at(-1).id : null,
      };
    },
    async update(uid, body) {
      if (
        !/^[a-f0-9]{32}$/.test(body.id || "") ||
        !Object.hasOwn(transitions, body.status)
      )
        fail("Invalid order update.");
      await this.admin(uid);
      const ref = db.collection("onlineOrders").doc(body.id);
      return db.runTransaction(async (tx) => {
        const profile = await tx.get(db.collection("users").doc(uid));
        if (
          !profile.exists ||
          profile.data().status !== "active" ||
          !["admin", "administrator"].includes(profile.data().role)
        )
          fail("An active administrator account is required.", 403);
        const snapshot = await tx.get(ref);
        if (!snapshot.exists) fail("Order not found.", 404);
        const current = snapshot.data();
        if (body.expectedStatus !== current.status)
          fail(
            "Another administrator updated this order. Reload and review it.",
            409,
          );
        if (!transitions[current.status]?.includes(body.status))
          fail("This order cannot move to that status.", 409);
        tx.update(ref, {
          status: body.status,
          updatedAt: timestamp(),
          history: [
            ...(current.history || []),
            { from: current.status, to: body.status, by: uid, at: Date.now() },
          ],
        });
        return { id: body.id, status: body.status };
      });
    },
  };
}
module.exports = {
  makeService,
  normalizeRequest,
  pricedItems,
  ShopError,
  transitions,
};
