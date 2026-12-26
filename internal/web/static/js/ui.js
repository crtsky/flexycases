/**
 * Reusable UI primitives: escaping, icons, toasts, dialogs, the Obsidian-like
 * quick switcher and the autosave controller used by all editors.
 */

import { api } from "./api.js";

export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[character]));
}

export function icon(name, extraClass = "") {
  const className = extraClass ? `icon ${extraClass}` : "icon";
  return `<svg class="${className}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}

const TYPE_META = {
  step: { label: "Шаг", icon: "step", badge: "type-step", iconClass: "" },
  case: { label: "Тест-кейс", icon: "case", badge: "type-case", iconClass: "is-case" },
  suite: { label: "Тест-сьют", icon: "suite", badge: "type-suite", iconClass: "is-suite" },
  plan: { label: "Тест-план", icon: "plan", badge: "type-plan", iconClass: "is-plan" },
  nested: { label: "Вложенный кейс", icon: "layers", badge: "type-nested", iconClass: "is-case" },
  valueSet: { label: "Набор значений", icon: "values", badge: "type-valueset", iconClass: "is-values" },
};

export function typeMeta(type) {
  return TYPE_META[type] || TYPE_META.step;
}

export function typeBadge(type, label) {
  const meta = typeMeta(type);
  return `<span class="type-badge ${meta.badge}">${icon(meta.icon)}${esc(label || meta.label)}</span>`;
}

export function variableNames(text) {
  const found = [];
  const seen = new Set();
  const expression = /\{\{\s*([\p{L}_][\p{L}\p{N}_.-]*)\s*\}\}/gu;
  for (const match of String(text || "").matchAll(expression)) {
    if (!seen.has(match[1])) {
      seen.add(match[1]);
      found.push(match[1]);
    }
  }
  return found;
}

export function highlightVariables(text) {
  return esc(text).replace(/\{\{\s*([\p{L}_][\p{L}\p{N}_.-]*)\s*\}\}/gu, (_, name) =>
    `<span class="var-highlight">{{${esc(name)}}}</span>`);
}

export function highlightUnresolved(text) {
  return esc(text).replace(/\{\{\s*([\p{L}_][\p{L}\p{N}_.-]*)\s*\}\}/gu, (_, name) =>
    `<span class="missing-var">{{${esc(name)}}}</span>`);
}

export function variableChips(names, limit = 4) {
  const values = Array.from(new Set(names || []));
  if (values.length === 0) return "";
  const visible = values.slice(0, limit);
  const rest = values.length - visible.length;
  return `<div class="variable-chips">${visible.map((name) =>
    `<span class="variable-chip">{{${esc(name)}}}</span>`).join("")}${rest > 0
    ? `<span class="variable-chip is-more">+${rest}</span>` : ""}</div>`;
}

export function excerpt(text, length = 140) {
  const compact = String(text || "").replace(/\s+/g, " ").trim();
  if (compact.length <= length) return compact;
  return `${compact.slice(0, length - 1).trimEnd()}…`;
}

export function plural(count, forms) {
  const value = Math.abs(Number(count) || 0);
  const mod10 = value % 10;
  const mod100 = value % 100;
  if (mod10 === 1 && mod100 !== 11) return forms[0];
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1];
  return forms[2];
}

export function formatDateTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function timeAgo(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const seconds = (date.getTime() - Date.now()) / 1000;
  const absolute = Math.abs(seconds);
  if (absolute < 45) return "только что";
  const formatter = new Intl.RelativeTimeFormat("ru", { numeric: "auto" });
  if (absolute < 3600) return formatter.format(Math.round(seconds / 60), "minute");
  if (absolute < 86400) return formatter.format(Math.round(seconds / 3600), "hour");
  if (absolute < 86400 * 30) return formatter.format(Math.round(seconds / 86400), "day");
  if (absolute < 86400 * 365) return formatter.format(Math.round(seconds / (86400 * 30)), "month");
  return formatter.format(Math.round(seconds / (86400 * 365)), "year");
}

export function emptyState({ iconName = "spark", title, text, actions = "", compact = false, iconClass = "" }) {
  return `<div class="empty${compact ? " is-compact" : ""}">
    <span class="empty-icon ${iconClass}">${icon(iconName)}</span>
    <h2>${esc(title)}</h2>
    <p>${esc(text)}</p>
    ${actions ? `<div class="empty-actions">${actions}</div>` : ""}
  </div>`;
}

export function pageError({ code = "Не найдено", title, text, action = "" }) {
  return `<div class="error-page">
    <span class="error-code">${esc(code)}</span>
    <h1>${esc(title)}</h1>
    <p>${esc(text)}</p>
    ${action}
  </div>`;
}

export function showToast(message, { type = "success", details = [], duration = 4200 } = {}) {
  const root = document.getElementById("toasts");
  if (!root) return;
  const detailText = Array.isArray(details) ? details.join(" · ") : String(details || "");
  const iconName = type === "error" ? "alert" : type === "info" ? "info" : "check";
  const toast = document.createElement("div");
  toast.className = `toast toast-${type}`;
  toast.setAttribute("role", type === "error" ? "alert" : "status");
  toast.innerHTML = `<span class="toast-icon">${icon(iconName)}</span>
    <div class="toast-body">
      <div class="toast-message">${esc(message)}</div>
      ${detailText ? `<div class="toast-details">${esc(detailText)}</div>` : ""}
    </div>
    <button class="toast-close" type="button" aria-label="Закрыть уведомление">${icon("x")}</button>`;

  let timeout = null;
  let remove = () => {};
  const close = () => {
    window.clearTimeout(timeout);
    toast.classList.add("is-leaving");
    window.setTimeout(remove, 160);
  };
  remove = () => {
    window.clearTimeout(timeout);
    toast.remove();
  };
  toast.querySelector(".toast-close").addEventListener("click", close);
  timeout = window.setTimeout(close, duration);

  // Pause auto-dismiss while the user reads an error.
  toast.addEventListener("mouseenter", () => window.clearTimeout(timeout));
  toast.addEventListener("mouseleave", () => { timeout = window.setTimeout(close, 2600); });

  root.appendChild(toast);
  while (root.children.length > 4) root.firstElementChild.remove();
}

let overlaySequence = 0;

/**
 * Mounts a modal overlay with focus trapping, Escape handling and backdrop
 * dismissal. onDismiss is called only for user-initiated dismissal; the caller
 * can lock dismissal while an async action is in flight.
 */
export function mountOverlay(html, { onDismiss } = {}) {
  const root = document.getElementById("overlays");
  const overlay = document.createElement("div");
  overlay.className = "overlay";
  overlay.innerHTML = html;
  const panel = overlay.firstElementChild;
  const trigger = document.activeElement;
  let closed = false;
  let dismissible = true;

  const focusableSelector = [
    "a[href]", "button:not([disabled])", "input:not([disabled])",
    "textarea:not([disabled])", "select:not([disabled])", "[tabindex]:not([tabindex='-1'])",
  ].join(",");

  function onKeydown(event) {
    if (event.key === "Escape") {
      if (!dismissible) return;
      event.preventDefault();
      overlay.dispatchEvent(new CustomEvent("overlay:dismiss"));
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = Array.from(panel.querySelectorAll(focusableSelector)).filter((element) =>
      element.offsetParent !== null || element === document.activeElement);
    if (focusable.length === 0) {
      event.preventDefault();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener("keydown", onKeydown, true);
    overlay.remove();
    if (!root.querySelector(".overlay")) document.body.classList.remove("modal-open");
    if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
  }

  function dismiss() {
    if (closed || !dismissible) return;
    if (onDismiss) onDismiss();
    close();
  }

  overlay.addEventListener("mousedown", (event) => {
    if (event.target === overlay && dismissible) dismiss();
  });
  overlay.addEventListener("overlay:dismiss", dismiss);
  document.addEventListener("keydown", onKeydown, true);
  root.appendChild(overlay);
  document.body.classList.add("modal-open");

  return {
    overlay,
    panel,
    close,
    dismiss,
    setDismissible(value) { dismissible = Boolean(value); },
  };
}

function nextId(prefix) {
  overlaySequence += 1;
  return `${prefix}-${overlaySequence}`;
}

export function confirmDialog({
  title,
  message,
  confirmLabel = "Удалить",
  cancelLabel = "Отмена",
  danger = false,
  iconName = "alert",
}) {
  return new Promise((resolve) => {
    const titleId = nextId("dialog-title");
    const html = `<section class="dialog" role="dialog" aria-modal="true" aria-labelledby="${titleId}">
      <span class="dialog-icon ${danger ? "is-danger" : ""}">${icon(danger ? "alert" : iconName)}</span>
      <h2 id="${titleId}">${esc(title)}</h2>
      <p>${esc(message).replace(/\n/g, "<br>")}</p>
      <div class="dialog-actions">
        <button class="btn btn-ghost" type="button" data-dialog-cancel>${esc(cancelLabel)}</button>
        <button class="btn ${danger ? "btn-danger" : "btn-primary"}" type="button" data-dialog-confirm>${esc(confirmLabel)}</button>
      </div>
    </section>`;
    const handle = mountOverlay(html, {
      onDismiss: () => {
        handle.close();
        resolve(false);
      },
    });
    const cancel = handle.panel.querySelector("[data-dialog-cancel]");
    const confirm = handle.panel.querySelector("[data-dialog-confirm]");
    const finish = (value) => {
      handle.close();
      resolve(value);
    };
    cancel.addEventListener("click", () => finish(false));
    confirm.addEventListener("click", () => finish(true));
    window.requestAnimationFrame(() => (danger ? cancel : confirm).focus());
  });
}

/**
 * Small one-field form. When onSubmit is provided, the dialog stays open on
 * failure and displays the server error, preserving what the user typed.
 */
export function promptDialog({
  title,
  message = "",
  label = "Название",
  placeholder = "",
  value = "",
  confirmLabel = "Создать",
  iconName = "plus",
  onSubmit = null,
}) {
  return new Promise((resolve) => {
    const titleId = nextId("dialog-title");
    const inputId = nextId("dialog-input");
    const html = `<section class="dialog" role="dialog" aria-modal="true" aria-labelledby="${titleId}">
      <span class="dialog-icon">${icon(iconName)}</span>
      <h2 id="${titleId}">${esc(title)}</h2>
      ${message ? `<p>${esc(message)}</p>` : ""}
      <form novalidate>
        <label class="dialog-label" for="${inputId}">${esc(label)}</label>
        <input id="${inputId}" type="text" maxlength="200" autocomplete="off" placeholder="${esc(placeholder)}" value="${esc(value)}">
        <div class="dialog-error hidden" data-dialog-error></div>
        <div class="dialog-actions">
          <button class="btn btn-ghost" type="button" data-dialog-cancel>Отмена</button>
          <button class="btn btn-primary" type="submit" data-dialog-submit>${esc(confirmLabel)}</button>
        </div>
      </form>
    </section>`;
    const handle = mountOverlay(html, {
      onDismiss: () => {
        handle.close();
        resolve(null);
      },
    });
    const form = handle.panel.querySelector("form");
    const input = handle.panel.querySelector("input");
    const error = handle.panel.querySelector("[data-dialog-error]");
    const submit = handle.panel.querySelector("[data-dialog-submit]");
    const cancel = handle.panel.querySelector("[data-dialog-cancel]");

    const finish = (result) => {
      handle.close();
      resolve(result);
    };
    const showError = (text) => {
      error.textContent = text;
      error.classList.remove("hidden");
    };
    const setBusy = (busy) => {
      handle.setDismissible(!busy);
      submit.disabled = busy;
      cancel.disabled = busy;
      input.disabled = busy;
      submit.textContent = busy ? "Сохраняем…" : confirmLabel;
    };

    cancel.addEventListener("click", () => finish(null));
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const name = input.value.trim();
      if (!name) {
        showError("Введите название");
        input.focus();
        return;
      }
      error.classList.add("hidden");
      if (!onSubmit) {
        finish(name);
        return;
      }
      setBusy(true);
      try {
        const result = await onSubmit(name);
        finish(result ?? name);
      } catch (failure) {
        showError(failure?.message || "Не удалось сохранить");
        setBusy(false);
        input.focus();
      }
    });

    window.requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
  });
}

const COLLECTION_META = {
  steps: {
    label: "Шаги",
    createLabel: "шаг",
    icon: "step",
    iconClass: "",
    placeholder: "Поиск шага по названию, тексту или ID…",
    searchPlaceholder: "Найти или создать шаг…",
  },
  cases: {
    label: "Тест-кейсы",
    createLabel: "тест-кейс",
    icon: "case",
    iconClass: "is-case",
    placeholder: "Поиск тест-кейса по названию или ID…",
    searchPlaceholder: "Найти или создать тест-кейс…",
  },
  suites: {
    label: "Тест-сьюты",
    createLabel: "тест-сьют",
    icon: "suite",
    iconClass: "is-suite",
    placeholder: "Поиск тест-сьюта по названию или ID…",
    searchPlaceholder: "Найти или создать тест-сьют…",
  },
  plans: {
    label: "Тест-планы",
    createLabel: "тест-план",
    icon: "plan",
    iconClass: "is-plan",
    placeholder: "Поиск тест-плана по названию или ID…",
    searchPlaceholder: "Найти тест-план…",
  },
};

const SEARCH_FIELDS = { steps: "steps", cases: "cases", suites: "suites", plans: "plans" };

function paletteSubtitle(collection, item) {
  if (collection === "steps") return excerpt(item.body || item.description, 110) || "Без описания";
  return excerpt(item.description, 110) || "Без описания";
}

function paletteMeta(collection, item) {
  if (collection === "steps") {
    return `${item.usageCount} ${plural(item.usageCount, ["кейс", "кейса", "кейсов"])}`;
  }
  if (collection === "cases") {
    return `${item.stepCount} ${plural(item.stepCount, ["шаг", "шага", "шагов"])} · ${item.nestedCount} влож.`;
  }
  if (collection === "suites") {
    return `${item.caseCount} ${plural(item.caseCount, ["кейс", "кейса", "кейсов"])}`;
  }
  return `${item.entryCount} эл. · ${item.caseCount} кейсов`;
}

/**
 * Opens the Obsidian-style fuzzy palette. A single collection turns it into a
 * focused "add step / add case" picker; several collections render tabs and
 * power Ctrl+K navigation. Creating an item inline requires allowCreate.
 */
export function openPalette({
  title = "Быстрый переход",
  collections = ["steps", "cases", "suites", "plans"],
  allowCreate = null,
  onCreate = null,
  onChoose = () => {},
}) {
  const collectionList = collections.filter((key) => COLLECTION_META[key]);
  if (collectionList.length === 0) return;
  let activeCollection = collectionList[0];
  let query = "";
  let result = null;
  let loading = true;
  let loadError = null;
  let selected = 0;
  let requestId = 0;
  let controller = null;
  let busy = false;
  let closed = false;

  const tabsHtml = collectionList.length > 1
    ? `<div class="palette-tabs" role="tablist">${collectionList.map((key, index) => {
      const meta = COLLECTION_META[key];
      return `<button class="palette-tab${index === 0 ? " is-active" : ""}" type="button" role="tab" aria-selected="${index === 0}" data-collection="${key}">${icon(meta.icon)}${esc(meta.label)}</button>`;
    }).join("")}</div>`
    : "";

  const allowCreateInView = Boolean(allowCreate && onCreate && collectionList.includes(allowCreate));
  const placeholder = allowCreateInView
    ? COLLECTION_META[activeCollection].searchPlaceholder
    : "Поиск по названию или ID…";

  const titleId = nextId("palette-title");
  const html = `<section class="palette" role="dialog" aria-modal="true" aria-labelledby="${titleId}">
    <h2 class="sr-only" id="${titleId}">${esc(title)}</h2>
    <div class="palette-head">
      ${icon("search")}
      <input class="palette-search" type="text" autocomplete="off" spellcheck="false" placeholder="${esc(placeholder)}" aria-label="${esc(title)}">
      <button class="palette-close" type="button" aria-label="Закрыть">${icon("x")}</button>
    </div>
    ${tabsHtml}
    <div class="palette-results" role="listbox"></div>
    <div class="palette-foot">
      <span class="palette-key"><kbd>↑</kbd><kbd>↓</kbd> выбрать</span>
      <span class="palette-key"><kbd>Enter</kbd> открыть</span>
      <span class="palette-key"><kbd>Esc</kbd> закрыть</span>
    </div>
  </section>`;

  const handle = mountOverlay(html, {
    onDismiss: () => {
      closePalette();
    },
  });
  const input = handle.panel.querySelector(".palette-search");
  const results = handle.panel.querySelector(".palette-results");
  const tabs = Array.from(handle.panel.querySelectorAll(".palette-tab"));

  function closePalette() {
    if (closed) return;
    closed = true;
    if (controller) controller.abort();
    handle.close();
  }

  function currentItems() {
    if (!result) return [];
    return result[SEARCH_FIELDS[activeCollection]] || [];
  }

  function hasExactMatch(items) {
    const needle = query.trim().toLocaleLowerCase("ru");
    return Boolean(needle) && items.some((item) => String(item.title).toLocaleLowerCase("ru") === needle);
  }

  function canCreate() {
    return allowCreateInView && activeCollection === allowCreate && Boolean(query.trim()) && !busy
      && !hasExactMatch(currentItems());
  }

  function visibleItems() {
    const items = currentItems();
    if (!canCreate()) return items;
    return [...items, { __create: true, __title: query.trim() }];
  }

  function itemHtml(collection, item, index) {
    const meta = COLLECTION_META[collection];
    if (item.__create) {
      return `<button class="palette-item palette-item-create" id="palette-option-${index}" type="button" role="option" data-index="${index}">
        <span class="palette-item-icon is-create">${icon("plus")}</span>
        <span class="palette-item-main">
          <span class="palette-item-title">Создать ${meta.createLabel} «${esc(item.__title)}»</span>
          <span class="palette-item-sub">Появится в библиотеке и сразу добавится сюда</span>
        </span>
        <span class="palette-item-meta">Enter</span>
      </button>`;
    }
    return `<button class="palette-item" id="palette-option-${index}" type="button" role="option" data-index="${index}">
      <span class="palette-item-icon ${meta.iconClass}">${icon(meta.icon)}</span>
      <span class="palette-item-main">
        <span class="palette-item-title">${esc(item.title)}</span>
        <span class="palette-item-sub">${esc(paletteSubtitle(collection, item))}</span>
      </span>
      <span class="palette-item-meta">${esc(paletteMeta(collection, item))}</span>
    </button>`;
  }

  function updateSelection() {
    const nodes = Array.from(results.querySelectorAll(".palette-item"));
    nodes.forEach((node, index) => {
      const active = index === selected;
      node.classList.toggle("is-selected", active);
      node.setAttribute("aria-selected", active ? "true" : "false");
      if (active) node.scrollIntoView({ block: "nearest" });
    });
    const activeItem = nodes[selected];
    if (activeItem) input.setAttribute("aria-activedescendant", activeItem.id);
  }

  function renderResults() {
    if (loading) {
      results.innerHTML = `<div class="palette-loading"><span class="spinner"></span>Ищем совпадения…</div>`;
      return;
    }
    if (loadError) {
      results.innerHTML = `<div class="palette-empty">Не удалось загрузить список. ${esc(loadError.message || "")}</div>`;
      return;
    }
    const items = visibleItems();
    if (items.length === 0) {
      results.innerHTML = `<div class="palette-empty">${esc(
        query.trim()
          ? "Ничего не найдено. Попробуйте другое название или ID."
          : "Пока ничего нет. Начните вводить название, чтобы найти или создать элемент.",
      )}</div>`;
      return;
    }
    results.innerHTML = items.map((item, index) => itemHtml(activeCollection, item, index)).join("");
    updateSelection();
  }

  function refreshPlaceholder() {
    input.placeholder = allowCreateInView && activeCollection === allowCreate
      ? COLLECTION_META[activeCollection].searchPlaceholder
      : "Поиск по названию или ID…";
  }

  function search() {
    if (closed) return;
    const currentRequest = ++requestId;
    if (controller) controller.abort();
    controller = new AbortController();
    loading = true;
    loadError = null;
    renderResults();
    api.search(query, 20, controller.signal).then((payload) => {
      if (closed || currentRequest !== requestId) return;
      result = payload;
      loading = false;
      selected = 0;
      renderResults();
    }).catch((failure) => {
      if (failure?.name === "AbortError" || closed || currentRequest !== requestId) return;
      loading = false;
      loadError = failure;
      renderResults();
    });
  }

  async function choose(index) {
    if (busy) return;
    const items = visibleItems();
    const item = items[index];
    if (!item) return;
    if (item.__create) {
      busy = true;
      handle.setDismissible(false);
      loading = true;
      renderResults();
      try {
        const created = await onCreate(item.__title, activeCollection);
        if (!created) throw new Error("Не удалось создать элемент");
        busy = false;
        closePalette();
        await onChoose(created, activeCollection);
      } catch (failure) {
        busy = false;
        loading = false;
        handle.setDismissible(true);
        renderResults();
        showToast(failure?.message || "Не удалось создать элемент", { type: "error" });
      }
      return;
    }
    busy = true;
    closePalette();
    try {
      await onChoose(item, activeCollection);
    } catch (failure) {
      showToast(failure?.message || "Не удалось выполнить действие", { type: "error" });
    }
  }

  input.addEventListener("input", () => {
    query = input.value;
    selected = 0;
    requestId += 1;
    if (controller) controller.abort();
    window.clearTimeout(search.timer);
    search.timer = window.setTimeout(search, 120);
  });

  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const count = visibleItems().length;
      if (count === 0) return;
      selected = (selected + 1) % count;
      updateSelection();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      const count = visibleItems().length;
      if (count === 0) return;
      selected = (selected - 1 + count) % count;
      updateSelection();
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(selected);
    }
  });

  results.addEventListener("click", (event) => {
    const node = event.target.closest(".palette-item");
    if (!node) return;
    choose(Number(node.dataset.index));
  });

  results.addEventListener("mouseover", (event) => {
    const node = event.target.closest(".palette-item");
    if (!node) return;
    const index = Number(node.dataset.index);
    if (Number.isFinite(index) && index !== selected) {
      selected = index;
      updateSelection();
    }
  });

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      if (tab.dataset.collection === activeCollection) return;
      activeCollection = tab.dataset.collection;
      tabs.forEach((candidate) => {
        const isActive = candidate === tab;
        candidate.classList.toggle("is-active", isActive);
        candidate.setAttribute("aria-selected", isActive ? "true" : "false");
      });
      selected = 0;
      refreshPlaceholder();
      renderResults();
    });
  });

  handle.panel.querySelector(".palette-close").addEventListener("click", closePalette);

  window.requestAnimationFrame(() => input.focus());
  search();
}

/**
 * Sequenced autosave controller. It:
 *  - debounces edits,
 *  - serializes save requests,
 *  - keeps edits that happen during a request,
 *  - reports pending/saving/saved/error status,
 *  - exposes flush() for navigation and explicit retry.
 */
export function createSaver(saveFn, onStatus = () => {}) {
  let revision = 0;
  let dirty = false;
  let saving = false;
  let disposed = false;
  let timer = null;
  let inFlight = null;
  let lastError = null;

  const notify = (status, error = null) => {
    if (!disposed) onStatus(status, error);
  };

  function schedule(delay) {
    if (disposed) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = null;
      run().catch(() => {});
    }, delay);
  }

  function run() {
    if (disposed) return Promise.resolve();
    if (saving && inFlight) return inFlight;
    if (!dirty) return Promise.resolve();
    window.clearTimeout(timer);
    timer = null;
    const currentRevision = revision;
    dirty = false;
    saving = true;
    lastError = null;
    notify("saving");
    inFlight = (async () => {
      try {
        await saveFn();
        if (revision === currentRevision) {
          notify("saved");
        } else {
          dirty = true;
          notify("pending");
        }
      } catch (failure) {
        dirty = true;
        lastError = failure;
        notify("error", failure);
        throw failure;
      } finally {
        saving = false;
        inFlight = null;
        if (dirty && !lastError && !disposed) schedule(350);
      }
    })();
    return inFlight;
  }

  return {
    markDirty() {
      if (disposed) return;
      revision += 1;
      dirty = true;
      lastError = null;
      notify("pending");
      schedule(650);
    },
    async flush() {
      if (disposed) return;
      window.clearTimeout(timer);
      timer = null;
      lastError = null;
      while (saving || dirty) {
        if (saving && inFlight) {
          try {
            await inFlight;
          } catch {
            // The error is rethrown below after the loop.
          }
          if (lastError) break;
          continue;
        }
        if (!dirty) break;
        try {
          await run();
        } catch {
          break;
        }
      }
      window.clearTimeout(timer);
      timer = null;
      if (lastError) throw lastError;
      if (dirty) throw new Error("Не удалось сохранить изменения");
    },
    isDirty() {
      return dirty || saving;
    },
    dispose() {
      disposed = true;
      window.clearTimeout(timer);
      timer = null;
    },
  };
}
