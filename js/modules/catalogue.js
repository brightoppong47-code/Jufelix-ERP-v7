import { initializeApp } from "https://www.gstatic.com/firebasejs/12.2.1/firebase-app.js";
import {
  collection,
  documentId,
  getDocsFromCache,
  getDocsFromServer,
  getFirestore,
  initializeFirestore,
  limit,
  orderBy,
  persistentLocalCache,
  persistentMultipleTabManager,
  query,
  startAfter,
  where,
} from "https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js";
import { shopRequest } from "../core/shop-api.js";
const $ = (id) => document.getElementById(id);
const money = (value) =>
  "GHS " +
  Number(value || 0).toLocaleString("en-GH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const PAGE_SIZE = 24,
  CART_KEY = "jufelix_store_cart_v1",
  PENDING_KEY = "jufelix_store_pending_v1";
const node = (tag, text, className) => {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = String(text);
  if (className) e.className = className;
  return e;
};
const safeImage = (value) =>
  typeof value === "string" &&
  (/^data:image\/(png|jpeg|webp);base64,/i.test(value) ||
    /^https:\/\//i.test(value))
    ? value
    : "";
let products = [],
  cart = new Map(),
  loadingComplete = false,
  visibleLimit = PAGE_SIZE,
  sending = false,
  loading = false,
  toastTimer;
try {
  const saved = JSON.parse(localStorage.getItem(CART_KEY) || "[]");
  if (Array.isArray(saved))
    cart = new Map(
      saved
        .filter(
          (entry) =>
            Array.isArray(entry) &&
            typeof entry[0] === "string" &&
            Number.isInteger(entry[1]) &&
            entry[1] >= 1 &&
            entry[1] <= 20,
        )
        .slice(0, 15),
    );
} catch {
  /* Private browsing may disable storage. */
}
function persistCart() {
  try {
    localStorage.setItem(CART_KEY, JSON.stringify([...cart]));
  } catch {
    /* Cart still works in memory. */
  }
}
function toast(message) {
  $("toast").textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").textContent = ""), 2400);
}
function normalize(snapshot) {
  const p = { ...snapshot.data(), id: snapshot.id };
  p.sellingPrice = Number(p.sellingPrice);
  return typeof p.name === "string" &&
    p.name.trim() &&
    Number.isFinite(p.sellingPrice) &&
    p.sellingPrice >= 0 &&
    p.published === true
    ? {
        ...p,
        category: typeof p.category === "string" ? p.category : "",
        description: typeof p.description === "string" ? p.description : "",
        available: p.available === true,
      }
    : null;
}
function merge(docs) {
  const byId = new Map(products.map((p) => [p.id, p]));
  docs
    .map(normalize)
    .filter(Boolean)
    .forEach((p) => byId.set(p.id, p));
  products = [...byId.values()];
}
function categories() {
  const selected = $("category").value,
    all = node("option", "All categories");
  all.value = "";
  $("category").replaceChildren(all);
  [...new Set(products.map((p) => p.category).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b))
    .forEach((value) => {
      const opt = node("option", value);
      opt.value = value;
      $("category").append(opt);
    });
  if ([...$("category").options].some((o) => o.value === selected))
    $("category").value = selected;
}
function photo(product) {
  const area = node("div", undefined, "photo"),
    source = safeImage(product.image || product.imageUrl);
  if (source) {
    const image = node("img");
    image.src = source;
    image.alt = product.name;
    image.loading = "lazy";
    image.decoding = "async";
    image.width = 260;
    image.height = 225;
    image.addEventListener(
      "error",
      () => area.replaceChildren(node("span", "📦")),
      { once: true },
    );
    area.append(image);
  } else area.append(node("span", "📦"));
  return area;
}
function add(product) {
  if (sending) return;
  if (!product.available) {
    toast("This item is currently unavailable.");
    return;
  }
  if (
    (cart.get(product.id) || 0) >= 20 ||
    (!cart.has(product.id) && cart.size >= 15)
  ) {
    toast("Each order supports 15 products and 20 units per product.");
    return;
  }
  cart.set(product.id, (cart.get(product.id) || 0) + 1);
  persistCart();
  updateCart();
  toast(product.name + " added to your order");
  $("orderMessage").textContent = "";
  $("orderMessage").className = "";
}
function productCard(product) {
  const card = node("article", undefined, "card"),
    content = node("div", undefined, "content");
  content.append(
    node("span", product.category || "Jufelix collection", "category"),
    node("h3", product.name),
    node(
      "span",
      product.available ? "Available to order" : "Currently unavailable",
      product.available ? "badge" : "badge unavailable",
    ),
    node("div", money(product.sellingPrice), "price"),
  );
  const actions = node("div", undefined, "card-actions"),
    button = node("button", product.available ? "Add to order" : "Unavailable");
  button.disabled = !product.available;
  button.addEventListener("click", () => add(product));
  const details = node("button", "↗", "secondary details");
  details.setAttribute("aria-label", "View details for " + product.name);
  details.addEventListener("click", () => showProduct(product));
  actions.append(button, details);
  content.append(actions);
  card.append(photo(product), content);
  return card;
}
function showProduct(product) {
  const heading = node("h2", product.name);
  heading.id = "productTitle";
  const button = node(
    "button",
    product.available ? "Add to order" : "Currently unavailable",
  );
  button.disabled = !product.available;
  button.addEventListener("click", () => {
    add(product);
    $("productDialog").close();
  });
  $("productDetail").replaceChildren(
    photo(product),
    node("div", product.category || "Jufelix collection", "category"),
    heading,
    node(
      "p",
      product.description ||
        "Contact our team for more information about this product.",
    ),
    node("div", money(product.sellingPrice), "price"),
    button,
  );
  $("productDialog").showModal();
}
function render() {
  const term = $("search").value.trim().toLowerCase(),
    category = $("category").value,
    available = $("availableOnly").checked;
  const matches = products
    .filter(
      (p) =>
        (!category || p.category === category) &&
        (!available || p.available) &&
        [p.name, p.category, p.description]
          .join(" ")
          .toLowerCase()
          .includes(term),
    )
    .sort((a, b) =>
      $("sort").value === "price-low"
        ? a.sellingPrice - b.sellingPrice
        : $("sort").value === "price-high"
          ? b.sellingPrice - a.sellingPrice
          : a.name.localeCompare(b.name),
    );
  const fragment = document.createDocumentFragment();
  matches
    .slice(0, visibleLimit)
    .forEach((p) => fragment.append(productCard(p)));
  if (!matches.length) {
    const empty = node("div", undefined, "empty-state");
    empty.append(
      node(
        "h3",
        products.length
          ? "No matching products"
          : "The collection is on its way",
      ),
      node(
        "p",
        products.length
          ? "Try a different search or clear your filters."
          : "Please check back soon or contact our team.",
        "muted",
      ),
    );
    fragment.append(empty);
  }
  $("products").replaceChildren(fragment);
  $("products").setAttribute("aria-busy", String(loading));
  $("count").textContent =
    matches.length +
    " product" +
    (matches.length === 1 ? "" : "s") +
    (loadingComplete ? "" : " loaded so far");
  $("more").hidden = matches.length <= visibleLimit;
  $("clearFilters").hidden =
    !term && !category && !available && $("sort").value === "name";
}
function updateCart() {
  let total = 0,
    count = 0;
  cart.forEach((qty, id) => {
    const p = products.find((p) => p.id === id);
    if (p) {
      count += qty;
      total += Math.round(p.sellingPrice * 100) * qty;
    }
  });
  $("cartSummary").textContent =
    count + " item" + (count === 1 ? "" : "s") + " · " + money(total / 100);
  $("cartCount").textContent = String(count);
  $("orderTotal").textContent = money(total / 100);
  $("review").disabled = !count || sending;
  $("send").disabled = !count || sending;
  $("emptyCart").hidden = count > 0;
  $("headerCart").disabled = sending;
}
function review() {
  if (sending) return;
  $("orderRows").replaceChildren();
  cart.forEach((qty, id) => {
    const p = products.find((p) => p.id === id);
    if (!p) return;
    const row = node("div", undefined, "row"),
      info = node("div");
    info.append(
      node("strong", p.name),
      node("div", money(p.sellingPrice) + " each", "muted"),
    );
    const input = node("input");
    input.type = "number";
    input.min = "1";
    input.max = "20";
    input.value = qty;
    input.setAttribute("aria-label", "Quantity for " + p.name);
    input.addEventListener("change", () => {
      if (sending) return;
      const value = Math.min(
        20,
        Math.max(1, Math.trunc(Number(input.value) || 1)),
      );
      input.value = value;
      cart.set(id, value);
      persistCart();
      updateCart();
    });
    const remove = node("button", "Remove", "secondary");
    remove.addEventListener("click", () => {
      if (sending) return;
      cart.delete(id);
      persistCart();
      review();
      updateCart();
    });
    row.append(info, input, remove);
    $("orderRows").append(row);
  });
  updateCart();
}
function openOrder() {
  review();
  $("orderDialog").showModal();
}
$("headerCart").addEventListener("click", openOrder);
$("review").addEventListener("click", openOrder);
$("close").addEventListener("click", () => $("orderDialog").close());
$("closeProduct").addEventListener("click", () => $("productDialog").close());
for (const id of ["search", "category", "sort", "availableOnly"])
  $(id).addEventListener(id === "search" ? "input" : "change", () => {
    visibleLimit = PAGE_SIZE;
    render();
  });
$("clearFilters").addEventListener("click", () => {
  $("search").value = "";
  $("category").value = "";
  $("sort").value = "name";
  $("availableOnly").checked = false;
  visibleLimit = PAGE_SIZE;
  render();
});
$("more").addEventListener("click", () => {
  visibleLimit += PAGE_SIZE;
  render();
});
async function pendingId(payload) {
  const data = new TextEncoder().encode(JSON.stringify(payload));
  const digest = [
    ...new Uint8Array(await crypto.subtle.digest("SHA-256", data)),
  ]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  let pending;
  try {
    pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) || "null");
  } catch {}
  if (pending?.digest === digest && /^[a-f0-9]{32}$/.test(pending.id))
    return pending.id;
  const id = crypto.randomUUID().replaceAll("-", "");
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ digest, id }));
  } catch {}
  return id;
}
let memoryPending;
$("orderForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (sending || !cart.size) return;
  const fields = Object.fromEntries(new FormData(event.currentTarget));
  const items = [...cart]
    .map(([id, quantity]) => ({
      id,
      quantity,
      priceCents: Math.round(
        (products.find((p) => p.id === id)?.sellingPrice ?? NaN) * 100,
      ),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  if (items.some((item) => !Number.isSafeInteger(item.priceCents))) {
    $("orderMessage").textContent =
      "Some selected products are still loading. Please wait and review your order.";
    return;
  }
  sending = true;
  $("send").textContent = "Sending your request…";
  $("orderMessage").textContent = "";
  $("orderMessage").className = "";
  $("orderForm")
    .querySelectorAll("input,textarea")
    .forEach((e) => (e.disabled = true));
  $("orderRows")
    .querySelectorAll("button,input")
    .forEach((e) => (e.disabled = true));
  updateCart();
  try {
    const payload = {
      action: "submit",
      name: fields.name.trim(),
      phone: fields.phone.trim(),
      note: fields.note.trim(),
      items,
    };
    const signature = JSON.stringify(payload);
    if (memoryPending?.signature !== signature)
      memoryPending = { signature, id: await pendingId(payload) };
    const result = await shopRequest({
      ...payload,
      requestId: memoryPending.id,
    });
    if (!/^[a-f0-9]{32}$/.test(result.id || ""))
      throw new Error("Could not confirm your order reference. Please retry.");
    cart.clear();
    persistCart();
    memoryPending = null;
    try {
      sessionStorage.removeItem(PENDING_KEY);
    } catch {}
    $("orderForm").reset();
    review();
    $("orderMessage").className = "success";
    $("orderMessage").textContent =
      "Order request received! Your reference is " +
      result.id +
      ". Our team will contact you to confirm availability and delivery.";
  } catch (error) {
    $("orderMessage").className = "error";
    $("orderMessage").textContent =
      error.message || "Could not confirm your request. Please retry.";
  } finally {
    sending = false;
    $("send").textContent = "Send order request";
    $("orderForm")
      .querySelectorAll("input,textarea")
      .forEach((e) => (e.disabled = false));
    $("orderRows")
      .querySelectorAll("button,input")
      .forEach((e) => (e.disabled = false));
    updateCart();
  }
});
const app = initializeApp(window.JUFELIX_FIREBASE_CONFIG);
let database;
try {
  database = initializeFirestore(app, {
    localCache: persistentLocalCache({
      tabManager: persistentMultipleTabManager(),
    }),
  });
} catch {
  database = getFirestore(app);
}
function catalogueQuery(cursor) {
  return query(
    collection(database, "publicCatalogue"),
    where("published", "==", true),
    orderBy(documentId()),
    ...(cursor ? [startAfter(cursor)] : []),
    limit(PAGE_SIZE),
  );
}
async function load() {
  if (loading) return;
  loading = true;
  loadingComplete = false;
  $("retry").hidden = true;
  $("status").classList.remove("error");
  let fromServer = false;
  try {
    if (!products.length) {
      try {
        const cached = await getDocsFromCache(catalogueQuery());
        if (!cached.empty) {
          merge(cached.docs);
          categories();
          render();
          updateCart();
          $("status").textContent =
            "Showing saved products while checking for updates…";
        }
      } catch {}
    }
    let cursor;
    do {
      const snapshot = await getDocsFromServer(catalogueQuery(cursor));
      if (!fromServer) {
        products = [];
        fromServer = true;
      }
      merge(snapshot.docs);
      categories();
      render();
      updateCart();
      cursor = snapshot.size === PAGE_SIZE ? snapshot.docs.at(-1) : null;
      if (cursor) {
        $("status").textContent =
          "You can browse now. More products are loading…";
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
    } while (cursor);
    loadingComplete = true;
    let changed = false;
    cart.forEach((qty, id) => {
      if (!products.some((p) => p.id === id && p.available)) {
        cart.delete(id);
        changed = true;
      }
    });
    if (changed) {
      persistCart();
      toast("Your saved order was updated: unavailable items were removed.");
    }
    $("status").textContent =
      "Collection updated. Our team confirms availability and delivery after you send your request.";
  } catch {
    loadingComplete = false;
    $("retry").hidden = false;
    $("status").classList.add("error");
    $("status").textContent = products.length
      ? "Showing the products loaded so far. Some items may be missing or out of date. Retry for the latest collection."
      : "Unable to load the collection. Check your connection and retry, or contact us on WhatsApp.";
  } finally {
    loading = false;
    categories();
    render();
    updateCart();
  }
}
$("retry").addEventListener("click", load);
updateCart();
load();
