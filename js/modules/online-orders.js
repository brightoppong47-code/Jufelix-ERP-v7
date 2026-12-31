import { initializeApp } from "https://www.gstatic.com/firebasejs/12.2.1/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
} from "https://www.gstatic.com/firebasejs/12.2.1/firebase-auth.js";
import { shopRequest } from "../core/shop-api.js";
const auth = getAuth(initializeApp(window.JUFELIX_FIREBASE_CONFIG));
const $ = (id) => document.getElementById(id);
const node = (tag, text, className) => {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = String(text);
  if (className) e.className = className;
  return e;
};
const money = (cents) =>
  "GHS " +
  Number(cents / 100).toLocaleString("en-GH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const transitions = {
  new: ["contacted", "cancelled"],
  contacted: ["confirmed", "cancelled"],
  confirmed: ["fulfilled", "cancelled"],
  fulfilled: [],
  cancelled: [],
};
let orders = [],
  cursor = null,
  busy = false,
  session = 0;
function render() {
  const term = $("orderSearch").value.trim().toLowerCase(),
    status = $("orderFilter").value;
  const matches = orders.filter(
    (o) =>
      (!status || o.status === status) &&
      [o.id, o.name, o.phone].join(" ").toLowerCase().includes(term),
  );
  const fragment = document.createDocumentFragment();
  for (const order of matches) {
    const card = node("article", undefined, "order-card"),
      head = node("header");
    head.append(
      node("h2", order.name),
      node("span", order.status, "order-status"),
    );
    const contact = node("a", order.phone);
    contact.href = "tel:" + order.phone.replace(/[^+0-9]/g, "");
    const reference = node("p", "Reference: " + order.id);
    card.append(
      head,
      reference,
      contact,
      node(
        "p",
        new Date(order.createdAt).toLocaleString("en-GH", {
          timeZone: "Africa/Accra",
        }),
      ),
    );
    if (order.note) card.append(node("p", order.note));
    const items = node("ul");
    for (const item of order.items)
      items.append(
        node(
          "li",
          item.quantity +
            " × " +
            item.name +
            " · " +
            money(item.quantity * item.priceCents),
        ),
      );
    card.append(
      items,
      node("strong", "Estimated total: " + money(order.totalCents)),
    );
    if (transitions[order.status]?.length) {
      const form = node("form"),
        label = node("label", "Update status"),
        select = node("select");
      select.setAttribute("aria-label", "New status for " + order.id);
      for (const status of transitions[order.status]) {
        const option = node("option", status);
        option.value = status;
        select.append(option);
      }
      label.append(select);
      const save = node("button", "Save status");
      save.type = "submit";
      form.append(label, save);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (busy) return;
        busy = true;
        save.disabled = true;
        try {
          await shopRequest(
            {
              action: "update",
              id: order.id,
              expectedStatus: order.status,
              status: select.value,
            },
            await auth.currentUser.getIdToken(),
          );
          order.history.push({
            from: order.status,
            to: select.value,
            at: Date.now(),
          });
          order.status = select.value;
          $("ordersMessage").textContent = "Order status saved.";
          render();
        } catch (error) {
          $("ordersMessage").textContent = error.message;
        } finally {
          busy = false;
          save.disabled = false;
        }
      });
      card.append(form);
    }
    if (order.history?.length) {
      const details = node("details"),
        summary = node("summary", "Status history");
      details.append(summary);
      for (const change of order.history)
        details.append(
          node(
            "p",
            change.from +
              " → " +
              change.to +
              " · " +
              new Date(change.at).toLocaleString("en-GH", {
                timeZone: "Africa/Accra",
              }),
          ),
        );
      card.append(details);
    }
    fragment.append(card);
  }
  if (!matches.length)
    fragment.append(
      node(
        "p",
        orders.length
          ? "No matching orders in the requests loaded so far."
          : "No online requests yet. Share your store link to get started.",
      ),
    );
  $("onlineOrders").replaceChildren(fragment);
}
async function load(reset = false) {
  if (busy || !auth.currentUser) return;
  const current = session;
  busy = true;
  $("refreshOrders").disabled = true;
  $("moreOrders").disabled = true;
  $("ordersMessage").textContent = "Loading order requests…";
  try {
    const result = await shopRequest(
      { action: "list", cursor: reset ? null : cursor },
      await auth.currentUser.getIdToken(),
    );
    if (current !== session) return;
    if (reset) orders = [];
    const byId = new Map(orders.map((o) => [o.id, o]));
    for (const order of result.orders) byId.set(order.id, order);
    orders = [...byId.values()];
    cursor = result.cursor;
    $("orderControls").hidden = false;
    $("moreOrders").hidden = !cursor;
    $("ordersMessage").textContent =
      orders.length +
      " requests loaded. Search and filters apply to these requests.";
    render();
  } catch (error) {
    if (current === session) $("ordersMessage").textContent = error.message;
  } finally {
    busy = false;
    $("refreshOrders").disabled = false;
    $("moreOrders").disabled = false;
  }
}
onAuthStateChanged(auth, (user) => {
  session++;
  orders = [];
  cursor = null;
  $("onlineOrders").replaceChildren();
  $("orderControls").hidden = true;
  $("ordersSignIn").hidden = !!user;
  if (user) load(true);
  else
    $("ordersMessage").textContent =
      "Sign in with your active administrator account to view online orders.";
});
$("orderSearch").addEventListener("input", render);
$("orderFilter").addEventListener("change", render);
$("refreshOrders").addEventListener("click", () => load(true));
$("moreOrders").addEventListener("click", () => load());
