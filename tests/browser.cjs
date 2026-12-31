const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const server = spawn(
  "python3",
  ["-m", "http.server", "8765", "--bind", "127.0.0.1"],
  { cwd: root, stdio: "ignore" },
);
const base = "http://127.0.0.1:8765";
const products = Array.from({ length: 55 }, (_, i) => ({
  id: "p" + String(i).padStart(3, "0"),
  name: "Product " + String(i).padStart(3, "0"),
  category: i % 2 ? "Home" : "Essentials",
  description: "Useful product details " + i,
  sellingPrice: i + 1,
  available: i !== 3,
  published: true,
}));
const firestore = `export const collection=(db,name)=>({name});export const documentId=()=>'';export const where=()=>({});export const orderBy=()=>({});export const startAfter=doc=>({offset:doc.offset+1});export const limit=size=>({size});export const query=(...args)=>args;export const getFirestore=()=>({});export const initializeFirestore=()=>({});export const persistentLocalCache=()=>({});export const persistentMultipleTabManager=()=>({});export async function getDocsFromCache(){return {empty:true,docs:[]};}export async function getDocsFromServer(args){if(window.__serverFail)throw Error('offline');const offset=args.find(a=>a.offset)?.offset||0;const size=args.find(a=>a.size)?.size||24;const docs=window.__products.slice(offset,offset+size).map((p,i)=>({id:p.id,offset:offset+i,data:()=>p}));return {docs,size:docs.length,empty:!docs.length};}`;
const auth = `export const getAuth=()=>({currentUser:window.__user?{uid:'admin',getIdToken:async()=>'test-token'}:null});export const onAuthStateChanged=(auth,fn)=>setTimeout(()=>fn(auth.currentUser),0);export const signOut=async()=>{};`;
const app = `export const initializeApp=()=>({});export const getApps=()=>[];export const getApp=()=>({});`;
let passed = 0,
  browser;
const check = async (name, fn) => {
  await fn();
  passed++;
  console.log("PASS " + name);
};
async function context(role = "admin", mobile = true) {
  const context = await browser.newContext({
    viewport: mobile
      ? { width: 390, height: 844 }
      : { width: 1440, height: 1000 },
    reducedMotion: "reduce",
  });
  context.setDefaultTimeout(12000);
  context.setDefaultNavigationTimeout(12000);
  await context.addInitScript(
    ({ products, role }) => {
      window.__products = products;
      window.__user = true;
      localStorage.setItem(
        "jufelix_v7_current_user",
        JSON.stringify({
          fullName: "Test User",
          role,
          status: "active",
          branchName: "Head Office",
        }),
      );
      localStorage.setItem("jufelix_v7_theme", "royal-purple");
    },
    { products, role },
  );
  await context.route("**/*", async (route) => {
    const url = route.request().url();
    if (url.startsWith(base)) return route.continue();
    if (url.includes("firebase-app.js"))
      return route.fulfill({ contentType: "text/javascript", body: app });
    if (url.includes("firebase-firestore.js"))
      return route.fulfill({ contentType: "text/javascript", body: firestore });
    if (url.includes("firebase-auth.js"))
      return route.fulfill({ contentType: "text/javascript", body: auth });
    return route.abort();
  });
  await context.route("**/config/shop-config.js*", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: "window.JUFELIX_SHOP_API='https://shop.test';",
    }),
  );
  return context;
}
(async () => {
  for (let n = 0; n < 40; n++) {
    try {
      if ((await fetch(base)).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 50));
  }
  browser = await chromium.launch({
    ...(process.env.CHROMIUM_PATH
      ? { executablePath: process.env.CHROMIUM_PATH }
      : {}),
    headless: true,
    args: ["--no-sandbox"],
  });
  const ctx = await context(),
    page = await ctx.newPage(),
    errors = [];
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error("PAGE ERROR", e.message);
  });
  page.on("requestfailed", (r) =>
    console.error("FAILED REQUEST", r.url(), r.failure()),
  );
  page.on("console", (m) => {
    if (m.type() === "error") console.error("CONSOLE", m.text());
  });
  await page.goto(base + "/catalogue.html");
  await page.waitForFunction(() =>
    document
      .getElementById("status")
      .textContent.includes("Collection updated"),
  );
  await check("mobile store renders 24 cards and fits viewport", async () => {
    assert.equal(await page.locator("#products .card").count(), 24);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  });
  await check("show more reveals the next page", async () => {
    await page.locator("#more").click();
    assert.equal(await page.locator("#products .card").count(), 48);
  });
  await check(
    "search, category, availability and price sort work together",
    async () => {
      await page.locator("#search").fill("Product 00");
      await page.locator("#category").selectOption("Home");
      await page.locator("#availableOnly").check();
      await page.locator("#sort").selectOption("price-high");
      const names = await page.locator("#products h3").allTextContents();
      assert.deepEqual(names, [
        "Product 009",
        "Product 007",
        "Product 005",
        "Product 001",
      ]);
    },
  );
  await check("empty state and clear filters work", async () => {
    await page.locator("#search").fill("missing-product");
    assert.match(await page.locator("#products").innerText(), /No matching/);
    await page.locator("#clearFilters").click();
    assert.equal(await page.locator("#products .card").count(), 24);
  });
  await check("product details dialog can add a product", async () => {
    await page
      .getByRole("button", {
        name: "View details for Product 000",
        exact: true,
      })
      .click();
    assert.equal(
      await page.locator("#productTitle").innerText(),
      "Product 000",
    );
    await page.locator("#productDetail button").click();
    assert.equal(await page.locator("#cartCount").innerText(), "1");
  });
  await check(
    "cart survives reload and quantity updates the checkout total",
    async () => {
      await page.reload();
      await page.waitForFunction(() =>
        document
          .getElementById("status")
          .textContent.includes("Collection updated"),
      );
      assert.equal(await page.locator("#cartCount").innerText(), "1");
      await page.locator("#review").click();
      await page.locator("#orderRows input").fill("3");
      await page.locator("#orderRows input").press("Tab");
      assert.equal(await page.locator("#orderTotal").innerText(), "GHS 3.00");
    },
  );
  const submitted = [];
  let fail = true;
  await page.route("https://shop.test/", async (route) => {
    const body = route.request().postDataJSON();
    submitted.push(body);
    await new Promise((r) => setTimeout(r, 80));
    await route.fulfill({
      status: fail ? 503 : 200,
      contentType: "application/json",
      body: JSON.stringify(
        fail
          ? { error: "Connection interrupted. Retry your order." }
          : { id: body.requestId, totalCents: 300 },
      ),
    });
  });
  await check(
    "failed request keeps cart and retry reuses reference; success shows saved reference",
    async () => {
      await page.locator("#customerName").fill("Ama Test");
      await page.locator("#customerPhone").fill("024 123 4567");
      await page.locator("#location").fill("Pickup");
      await page.locator("#send").click();
      await page.waitForFunction(() =>
        document.getElementById("orderMessage").classList.contains("error"),
      );
      assert.equal(await page.locator("#cartCount").innerText(), "3");
      fail = false;
      await page.locator("#send").click();
      await page.waitForFunction(() =>
        document.getElementById("orderMessage").classList.contains("success"),
      );
      assert.equal(submitted.length, 2);
      assert.equal(submitted[0].requestId, submitted[1].requestId);
      assert.match(
        await page.locator("#orderMessage").innerText(),
        new RegExp(submitted[1].requestId),
      );
      assert.equal(await page.locator("#cartCount").innerText(), "0");
      assert.ok(await page.locator("#send").isDisabled());
    },
  );
  await page.locator("#close").click();
  await check(
    "missing order backend gives a clear message and never a false receipt",
    async () => {
      await page
        .locator("#products .card")
        .first()
        .getByRole("button", { name: "Add to order", exact: true })
        .click();
      await page.locator("#review").click();
      await page.locator("#customerName").fill("Ama");
      await page.locator("#customerPhone").fill("0241234567");
      await page.evaluate(() => (window.JUFELIX_SHOP_API = ""));
      await page.locator("#send").click();
      await page.waitForFunction(() =>
        document.getElementById("orderMessage").classList.contains("error"),
      );
      assert.match(
        await page.locator("#orderMessage").innerText(),
        /being set up/,
      );
      assert.equal(await page.locator("#cartCount").innerText(), "1");
    },
  );
  await page.locator("#close").click();
  await check("offline catalogue has a working retry", async () => {
    const offline = await context();
    await offline.addInitScript(() => (window.__serverFail = true));
    const op = await offline.newPage();
    await op.goto(base + "/catalogue.html");
    await op.locator("#retry").waitFor({ state: "visible" });
    await op.evaluate(() => (window.__serverFail = false));
    await op.locator("#retry").click();
    await op.waitForFunction(() =>
      document
        .getElementById("status")
        .textContent.includes("Collection updated"),
    );
    await offline.close();
  });
  await ctx.close();
  for (const mobile of [true, false]) {
    const c = await context("admin", mobile);
    const p = await c.newPage();
    await c.route("**/js/**", async (route) => {
      const pathname = new URL(route.request().url()).pathname;
      const keep = [
        "/js/components/sidebar.js",
        "/js/components/topbar.js",
        "/js/components/experience.js",
        "/js/core/permissions.js",
        "/js/core/theme.js",
      ];
      if (keep.some((s) => pathname.endsWith(s))) return route.continue();
      return route.fulfill({ contentType: "text/javascript", body: "" });
    });
    await p.goto(base + "/dashboard.html");
    await p
      .getByRole("searchbox", { name: "Find a page" })
      .waitFor({ state: mobile ? "hidden" : "visible" });
    await check(
      (mobile ? "mobile" : "desktop") +
        " staff navigation preserves active page and permissions",
      async () => {
        assert.equal(
          await p
            .locator(".sidebar-link[aria-current=page]")
            .getAttribute("href"),
          "dashboard.html",
        );
        if (mobile) {
          await p.locator("#topbarMenuButton").click();
          await p.getByRole("searchbox", { name: "Find a page" }).waitFor();
        }
        await p.getByRole("searchbox", { name: "Find a page" }).fill("Online");
        assert.equal(await p.locator(".sidebar-link:visible").count(), 2);
        await p.getByRole("searchbox", { name: "Find a page" }).fill("");
        assert.ok(
          await p.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
      },
    );
    if (mobile)
      await check(
        "mobile drawer supports Escape, focus return and inert closed state",
        async () => {
          await p.getByRole("searchbox", { name: "Find a page" }).focus();
          await p.keyboard.press("Escape");
          assert.equal(
            await p.locator("#topbarMenuButton").getAttribute("aria-expanded"),
            "false",
          );
          assert.ok(await p.locator("#sidebar").evaluate((e) => e.inert));
          assert.equal(
            await p.evaluate(() => document.activeElement.id),
            "topbarMenuButton",
          );
        },
      );
    await c.close();
  }
  const staff = await context("sales-officer"),
    sp = await staff.newPage();
  await staff.route("**/js/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (
      [
        "/js/components/sidebar.js",
        "/js/components/topbar.js",
        "/js/components/experience.js",
        "/js/core/permissions.js",
        "/js/core/theme.js",
      ].some((s) => pathname.endsWith(s))
    )
      return route.continue();
    return route.fulfill({ contentType: "text/javascript", body: "" });
  });
  await sp.goto(base + "/sales.html");
  await sp.locator("#topbarMenuButton").click();
  await check(
    "page search cannot expose admin links to sales officers",
    async () => {
      await sp.getByRole("searchbox", { name: "Find a page" }).fill("");
      assert.equal(await sp.locator('a[href="online-orders.html"]').count(), 0);
      assert.equal(await sp.locator('a[href="users.html"]:visible').count(), 0);
    },
  );
  await staff.close();
  for (const width of [320, 1440]) {
    const c = await context();
    const p = await c.newPage();
    await p.setViewportSize({ width, height: 900 });
    await p.goto(base + "/catalogue.html");
    await p.waitForFunction(() =>
      document
        .getElementById("status")
        .textContent.includes("Collection updated"),
    );
    await check(width + "px store and checkout fit the screen", async () => {
      assert.ok(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      await p
        .locator("#products .card")
        .first()
        .getByRole("button", { name: "Add to order", exact: true })
        .click();
      await p.locator("#review").click();
      assert.ok(
        await p
          .locator("#orderDialog")
          .evaluate((e) => e.scrollWidth <= e.clientWidth),
      );
    });
    await c.close();
  }
  const admin = await context(),
    ap = await admin.newPage();
  const id = "b".repeat(32);
  await ap.route("https://shop.test/", (route) => {
    const body = route.request().postDataJSON();
    return route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(
        body.action === "list"
          ? {
              orders: [
                {
                  id,
                  name: "Ama",
                  phone: "0241234567",
                  note: "Pickup",
                  items: [{ name: "Item", quantity: 2, priceCents: 500 }],
                  totalCents: 1000,
                  status: "new",
                  createdAt: 100000,
                  history: [],
                },
              ],
              cursor: null,
            }
          : { id, status: body.status },
      ),
    });
  });
  await ap.goto(base + "/online-orders.html");
  await ap.locator(".order-card").waitFor();
  await check("admin can find order and update status", async () => {
    await ap.locator("#orderSearch").fill("Ama");
    assert.equal(await ap.locator(".order-card").count(), 1);
    await ap.locator(".order-card select").selectOption("contacted");
    await ap.locator(".order-card button").click();
    await ap.waitForFunction(
      () => document.querySelector(".order-status").textContent === "contacted",
    );
    assert.match(
      await ap.locator(".order-card details").innerText(),
      /Status history/,
    );
    assert.ok(
      await ap.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  });
  await admin.close();
  assert.deepEqual(errors, [], "no store JavaScript runtime errors");
  console.log(
    passed +
      " browser checks passed. All data and API responses were isolated fixtures.",
  );
})()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await browser?.close();
    server.kill();
  });
