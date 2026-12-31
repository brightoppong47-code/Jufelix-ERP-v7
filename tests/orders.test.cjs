const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  makeService,
  normalizeRequest,
  pricedItems,
} = require("../functions/order-service");
const request = () => ({
  requestId: "a".repeat(32),
  name: "Ama",
  phone: "024 123 4567",
  note: "Collect at shop",
  items: [{ id: "p1", quantity: 2, priceCents: 1250 }],
});
const doc = (data) => ({ exists: !!data, data: () => data });
function store() {
  const data = new Map([
    [
      "publicCatalogue/p1",
      { name: "Item", published: true, available: true, sellingPrice: 12.5 },
    ],
    ["users/admin", { role: "admin", status: "active" }],
    ["users/staff", { role: "sales-officer", status: "active" }],
    ["users/inactive", { role: "admin", status: "inactive" }],
  ]);
  let tail = Promise.resolve();
  const ref = (path) => ({ path, get: async () => doc(data.get(path)) });
  const db = {
    collection: (name) => ({
      doc: (id) => ref(name + "/" + id),
      orderBy: () => ({
        limit: () => ({ get: async () => ({ size: 0, docs: [] }) }),
      }),
    }),
    runTransaction: (fn) => {
      const run = tail.then(async () => {
        const writes = [];
        let writing = false;
        const tx = {
          get: async (r) => {
            assert.equal(writing, false, "all reads must precede writes");
            return doc(data.get(r.path));
          },
          create: (r, v) => {
            writing = true;
            assert.equal(data.has(r.path), false);
            writes.push([r.path, v]);
          },
          set: (r, v) => {
            writing = true;
            writes.push([r.path, v]);
          },
          update: (r, v) => {
            writing = true;
            writes.push([r.path, { ...data.get(r.path), ...v }]);
          },
        };
        const value = await fn(tx);
        writes.forEach(([key, value]) => data.set(key, value));
        return value;
      });
      tail = run.catch(() => {});
      return run;
    },
  };
  return { data, service: makeService(db, () => ({ toMillis: () => 12345 })) };
}
test("validates a Ghana phone number and computes server-priced totals", async () => {
  const { data, service } = store();
  const result = await service.submit(request(), "test-ip", 1000);
  assert.equal(result.totalCents, 2500);
  const order = data.get("onlineOrders/" + "a".repeat(32));
  assert.equal(order.phone, "0241234567");
  assert.equal(order.status, "new");
  assert.equal(order.items[0].name, "Item");
  assert.equal(data.get("publicCatalogue/p1").sellingPrice, 12.5);
  assert.ok(![...data.keys()].some((key) => /^(sales|products)\//.test(key)));
});
test("concurrent double submissions create one order and consume one rate allowance", async () => {
  const { data, service } = store();
  const result = await Promise.all([
    service.submit(request(), "ip", 1000),
    service.submit(request(), "ip", 1000),
  ]);
  assert.deepEqual(result[0], result[1]);
  assert.equal(
    [...data.keys()].filter((k) => k.startsWith("onlineOrders/")).length,
    1,
  );
  assert.ok(
    [...data]
      .filter(([k]) => k.startsWith("shopRateLimits/"))
      .every(([, v]) => v.count === 1),
  );
});
test("same reference with changed contents is rejected", async () => {
  const { service } = store();
  await service.submit(request(), "ip");
  await assert.rejects(
    service.submit({ ...request(), name: "Other person" }, "ip"),
    /already used/,
  );
});
test("client price tampering cannot alter server prices or create an order", async () => {
  const { service, data } = store();
  await assert.rejects(
    service.submit(
      { ...request(), items: [{ id: "p1", quantity: 2, priceCents: 1 }] },
      "ip",
    ),
    /price has changed/,
  );
  assert.equal(
    [...data.keys()].filter((k) => k.startsWith("onlineOrders/")).length,
    0,
  );
});
for (const [label, patch] of [
  ["unpublished", { published: false }],
  ["out of stock", { available: false }],
  ["missing", null],
])
  test(label + " products are rejected", async () => {
    const { data, service } = store();
    if (patch)
      data.set("publicCatalogue/p1", {
        ...data.get("publicCatalogue/p1"),
        ...patch,
      });
    else data.delete("publicCatalogue/p1");
    await assert.rejects(
      service.submit(request(), "ip"),
      /no longer available/,
    );
  });
for (const quantity of [0, 21, 1.5, -2, NaN])
  test("rejects invalid quantity " + quantity, () => {
    const input = request();
    input.items[0].quantity = quantity;
    assert.throws(() => normalizeRequest(input), /units/);
  });
test("rejects duplicate products, invalid paths, invalid phone and oversized notes", () => {
  const base = request();
  assert.throws(
    () => normalizeRequest({ ...base, items: [...base.items, ...base.items] }),
    /repeated/,
  );
  assert.throws(
    () =>
      normalizeRequest({
        ...base,
        items: [{ ...base.items[0], id: "users/admin" }],
      }),
    /product/,
  );
  assert.throws(() => normalizeRequest({ ...base, phone: "abc" }), /phone/);
  assert.throws(
    () => normalizeRequest({ ...base, note: "a".repeat(301) }),
    /note/,
  );
});
test("five requests per hour limit persists across request IDs, while retries still work", async () => {
  const { service } = store();
  for (let i = 1; i <= 5; i++)
    await service.submit(
      { ...request(), requestId: String(i).repeat(32) },
      "ip",
      1000,
    );
  await assert.rejects(
    service.submit({ ...request(), requestId: "6".repeat(32) }, "ip", 1000),
    /Too many/,
  );
  assert.equal(
    (
      await service.submit(
        { ...request(), requestId: "1".repeat(32) },
        "ip",
        1000,
      )
    ).totalCents,
    2500,
  );
});
test("staff and inactive admins cannot read orders or update their status", async () => {
  const { service } = store();
  for (const uid of ["staff", "inactive", "missing"]) {
    await assert.rejects(service.list(uid, {}), /administrator/);
    await assert.rejects(
      service.update(uid, {
        id: "a".repeat(32),
        status: "contacted",
        expectedStatus: "new",
      }),
      /administrator/,
    );
  }
});
test("active admin can list requests", async () => {
  const { service } = store();
  assert.deepEqual(await service.list("admin", {}), {
    orders: [],
    cursor: null,
  });
});
test("status workflow records the actor and guards concurrent changes and final states", async () => {
  const { service, data } = store();
  await service.submit(request(), "ip");
  const id = "a".repeat(32);
  await service.update("admin", {
    id,
    status: "contacted",
    expectedStatus: "new",
  });
  await assert.rejects(
    service.update("admin", { id, status: "cancelled", expectedStatus: "new" }),
    /Another administrator/,
  );
  await service.update("admin", {
    id,
    status: "confirmed",
    expectedStatus: "contacted",
  });
  await service.update("admin", {
    id,
    status: "fulfilled",
    expectedStatus: "confirmed",
  });
  await assert.rejects(
    service.update("admin", {
      id,
      status: "contacted",
      expectedStatus: "fulfilled",
    }),
    /cannot move/,
  );
  assert.equal(data.get("onlineOrders/" + id).history.length, 3);
  assert.equal(data.get("onlineOrders/" + id).history[0].by, "admin");
  assert.equal(data.get("publicCatalogue/p1").available, true);
});
