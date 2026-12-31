/* Progressive navigation enhancements; never changes records or permissions. */
(() => {
  function enhance() {
    const sidebar = document.getElementById("sidebar");
    if (!sidebar) return;
    const main = document.querySelector("main");
    if (main && !document.querySelector(".ui-skip")) {
      if (!main.id) main.id = "mainContent";
      main.tabIndex = -1;
      const skip = document.createElement("a");
      skip.className = "ui-skip";
      skip.href = "#" + main.id;
      skip.textContent = "Skip to content";
      document.body.prepend(skip);
    }
    const current = sidebar.querySelector(".sidebar-link.active");
    current?.setAttribute("aria-current", "page");
    if (!sidebar.querySelector(".nav-search")) {
      const label = document.createElement("label");
      label.className = "nav-search";
      const caption = document.createElement("span");
      caption.textContent = "Find a page";
      const input = document.createElement("input");
      input.type = "search";
      input.placeholder = "Sales, inventory, customers…";
      input.autocomplete = "off";
      input.setAttribute("aria-label", "Find a page");
      label.append(caption, input);
      sidebar.querySelector(".sidebar-user")?.after(label);
      const empty = document.createElement("p");
      empty.className = "nav-empty";
      empty.hidden = true;
      empty.textContent = "No matching pages.";
      sidebar.querySelector("nav")?.after(empty);
      const links = [...sidebar.querySelectorAll(".sidebar-link")];
      // Visibility after the existing role filter is the source of truth.
      const permitted = links.filter((link) => link.style.display !== "none");
      input.addEventListener("input", () => {
        const term = input.value.trim().toLowerCase();
        permitted.forEach(
          (link) =>
            (link.style.display = link.textContent.toLowerCase().includes(term)
              ? "flex"
              : "none"),
        );
        empty.hidden = permitted.some((link) => link.style.display !== "none");
        sidebar.querySelectorAll(".sidebar-section-title").forEach((title) => {
          let next = title.nextElementSibling,
            visible = false;
          while (next && !next.classList.contains("sidebar-section-title")) {
            visible ||=
              next.classList.contains("sidebar-link") &&
              next.style.display !== "none";
            next = next.nextElementSibling;
          }
          title.style.display = visible ? "block" : "none";
        });
      });
    }
    const button = document.getElementById("topbarMenuButton");
    button?.setAttribute("aria-controls", "sidebar");
    syncDrawer();
    if (!document.querySelector(".ui-connection")) {
      const status = document.createElement("span");
      status.className = "ui-connection";
      status.setAttribute("role", "status");
      document.querySelector(".topbar-right")?.prepend(status);
    }
    updateConnection();
  }
  function updateConnection() {
    const status = document.querySelector(".ui-connection");
    if (status) {
      status.textContent = navigator.onLine ? "Online" : "Offline";
      status.classList.toggle("offline", !navigator.onLine);
      status.title = "Device connection; cloud sync is shown by each page.";
    }
  }
  function syncDrawer() {
    const sidebar = document.getElementById("sidebar");
    if (!sidebar) return;
    const mobile = matchMedia("(max-width:900px)").matches;
    const open = sidebar.classList.contains("sidebar-open");
    sidebar.inert = mobile && !open;
    const button = document.getElementById("topbarMenuButton");
    button?.setAttribute("aria-expanded", String(open));
    button?.setAttribute(
      "aria-label",
      open ? "Close navigation menu" : "Open navigation menu",
    );
  }
  document.addEventListener("DOMContentLoaded", () => {
    enhance();
    const sidebar = document.getElementById("sidebar");
    if (sidebar)
      new MutationObserver(syncDrawer).observe(sidebar, {
        attributes: true,
        attributeFilter: ["class"],
      });
  });
  document.addEventListener("jufelix:settingsChanged", () =>
    queueMicrotask(enhance),
  );
  window.addEventListener("resize", syncDrawer);
  window.addEventListener("online", updateConnection);
  window.addEventListener("offline", updateConnection);
  document.addEventListener("keydown", (event) => {
    const sidebar = document.getElementById("sidebar");
    if (
      !sidebar?.classList.contains("sidebar-open") ||
      !matchMedia("(max-width:900px)").matches
    )
      return;
    if (event.key === "Escape") {
      window.JufelixSidebar?.close();
      document.getElementById("topbarMenuButton")?.focus();
    }
    if (event.key === "Tab") {
      const stops = [...sidebar.querySelectorAll("a,button,input")].filter(
        (e) => !e.disabled && e.getClientRects().length,
      );
      const first = stops[0],
        last = stops.at(-1);
      if (!first) return;
      if (
        event.shiftKey &&
        (document.activeElement === first ||
          !sidebar.contains(document.activeElement))
      ) {
        event.preventDefault();
        last.focus();
      } else if (
        !event.shiftKey &&
        (document.activeElement === last ||
          !sidebar.contains(document.activeElement))
      ) {
        event.preventDefault();
        first.focus();
      }
    }
  });
})();
