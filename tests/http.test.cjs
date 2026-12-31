const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
function handler() {
  let fn;
  const calls = [];
  const service = {
    submit: async (body) => {
      calls.push(body);
      return { id: "a".repeat(32), totalCents: 500 };
    },
    list: async (uid) => ({ orders: [], uid }),
    update: async () => ({ status: "contacted" }),
  };
  const { ShopError } = require("../functions/order-service");
  const fakeRequire = (name) => {
    if (name === "firebase-functions/v2/https")
      return {
        onRequest: (options, callback) => {
          assert.deepEqual(
            [...options.cors],
            ["https://brightoppong47-code.github.io"],
          );
          fn = callback;
        },
      };
    if (name === "firebase-admin/app") return { initializeApp: () => {} };
    if (name === "firebase-admin/firestore")
      return {
        getFirestore: () => ({}),
        FieldValue: { serverTimestamp: () => 0 },
      };
    if (name === "firebase-admin/auth")
      return {
        getAuth: () => ({
          verifyIdToken: async (token) => {
            if (token !== "valid") throw Error("bad token");
            return { uid: "admin" };
          },
        }),
      };
    if (name === "./order-service")
      return { makeService: () => service, ShopError };
    throw Error(name);
  };
  vm.runInNewContext(
    fs.readFileSync(require.resolve("../functions/index.js"), "utf8"),
    { exports: {}, require: fakeRequire, console },
  );
  return { fn, calls };
}
async function invoke(fn, patch = {}) {
  const headers = {
    origin: "https://brightoppong47-code.github.io",
    authorization: "",
    ...patch.headers,
  };
  const req = {
    method: "POST",
    body: { action: "submit" },
    rawBody: Buffer.from("{}"),
    is: (type) => type === "application/json",
    get: (key) => headers[key],
    ip: "test",
    ...patch,
  };
  const res = {
    code: 200,
    set: () => {},
    status(code) {
      this.code = code;
      return this;
    },
    json(value) {
      this.value = value;
      return this;
    },
  };
  await fn(req, res);
  return res;
}
test("HTTP submission returns a saved receipt without private data", async () => {
  const { fn, calls } = handler();
  const result = await invoke(fn);
  assert.equal(result.code, 200);
  assert.equal(result.value.totalCents, 500);
  assert.equal(calls.length, 1);
  assert.equal(result.value.phone, undefined);
});
test("HTTP rejects wrong origin, oversized requests, invalid content type and GET", async () => {
  const { fn, calls } = handler();
  assert.equal(
    (await invoke(fn, { headers: { origin: "https://untrusted.example" } }))
      .code,
    403,
  );
  assert.equal((await invoke(fn, { rawBody: Buffer.alloc(20001) })).code, 400);
  assert.equal((await invoke(fn, { is: () => false })).code, 400);
  assert.equal((await invoke(fn, { method: "GET" })).code, 405);
  assert.equal(calls.length, 0);
});
test("HTTP requires a verified Firebase token before listing orders", async () => {
  const { fn } = handler();
  assert.equal((await invoke(fn, { body: { action: "list" } })).code, 401);
  assert.equal(
    (
      await invoke(fn, {
        body: { action: "list" },
        headers: { authorization: "Bearer invalid" },
      })
    ).code,
    401,
  );
  const result = await invoke(fn, {
    body: { action: "list" },
    headers: { authorization: "Bearer valid" },
  });
  assert.equal(result.code, 200);
  assert.equal(result.value.uid, "admin");
});
