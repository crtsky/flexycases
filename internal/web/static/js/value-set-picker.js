/**
 * Searchable value-set picker and a quick-create form. Both are used from the
 * variable panel; the create form is also used by the value-set library.
 */

import { api } from "./api.js";
import { esc, excerpt, icon, mountOverlay, plural } from "./ui.js";

let dialogSequence = 0;

function dialogId(prefix) {
  dialogSequence += 1;
  return `${prefix}-${dialogSequence}`;
}

function valuePreview(values = [], limit = 3) {
  const visible = values.slice(0, limit).map((value) => `<span class="value-set-preview">${esc(excerpt(value, 24) || "пусто")}</span>`).join("");
  const rest = values.length > limit ? `<span class="value-set-preview is-more">+${values.length - limit}</span>` : "";
  return visible || rest ? visible + rest : `<span class="value-set-option-empty">Значений пока нет</span>`;
}

/**
 * Creates a value set with one-per-line values. Resolves with the created set
 * or null when canceled.
 */
export function openValueSetCreateDialog() {
  return new Promise((resolve) => {
    const titleId = dialogId("value-set-create-title");
    const inputId = dialogId("value-set-create-title-input");
    const valuesId = dialogId("value-set-create-values");
    const html = `<section class="dialog value-set-create-dialog" role="dialog" aria-modal="true" aria-labelledby="${titleId}">
      <span class="dialog-icon">${icon("values")}</span>
      <h2 id="${titleId}">Новый набор значений</h2>
      <p>Назовите набор и перечислите значения — по одному в строке. Потом набор можно дополнить или описать в редакторе.</p>
      <form novalidate>
        <label class="dialog-label" for="${inputId}">Название набора</label>
        <input id="${inputId}" data-create-title type="text" maxlength="200" autocomplete="off" placeholder="Например, Роли">
        <label class="dialog-label" for="${valuesId}">Значения</label>
        <textarea id="${valuesId}" data-create-values rows="5" autocomplete="off" spellcheck="false" placeholder="суперадмин&#10;админ&#10;аналитик"></textarea>
        <div class="dialog-hint">Каждое значение — с новой строки. Значения можно изменить позже.</div>
        <div class="dialog-error hidden" data-dialog-error></div>
        <div class="dialog-actions">
          <button class="btn btn-ghost" type="button" data-dialog-cancel>Отмена</button>
          <button class="btn btn-primary" type="submit" data-dialog-submit>Создать набор</button>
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
    const titleInput = handle.panel.querySelector("[data-create-title]");
    const valuesInput = handle.panel.querySelector("[data-create-values]");
    const error = handle.panel.querySelector("[data-dialog-error]");
    const cancel = handle.panel.querySelector("[data-dialog-cancel]");
    const submit = handle.panel.querySelector("[data-dialog-submit]");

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
      titleInput.disabled = busy;
      valuesInput.disabled = busy;
      submit.textContent = busy ? "Создаём…" : "Создать набор";
    };

    cancel.addEventListener("click", () => finish(null));
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const title = titleInput.value.trim();
      const values = valuesInput.value.split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
      if (!title) {
        showError("Укажите название набора");
        titleInput.focus();
        return;
      }
      if (values.length === 0) {
        showError("Добавьте хотя бы одно значение — по одному в строке");
        valuesInput.focus();
        return;
      }
      if (values.length > 100) {
        showError("В одном наборе может быть не больше 100 значений");
        valuesInput.focus();
        return;
      }
      if (values.some((value) => value.length > 20000)) {
        showError("Одно из значений слишком длинное");
        valuesInput.focus();
        return;
      }
      error.classList.add("hidden");
      setBusy(true);
      try {
        const created = await api.createValueSet({ title, description: "", values });
        finish(created);
      } catch (failure) {
        showError(failure?.message || "Не удалось создать набор значений");
        setBusy(false);
        titleInput.focus();
      }
    });

    window.requestAnimationFrame(() => titleInput.focus());
  });
}

/**
 * Searchable picker. Resolves with { type: "set", set }, { type: "plain" },
 * or null when canceled.
 */
export function openValueSetPicker({ valueSets = [], selectedId = null } = {}) {
  return new Promise((resolve) => {
    const sets = [...valueSets].sort((left, right) => String(left.title || "").localeCompare(String(right.title || ""), "ru"));
    const titleId = dialogId("value-set-picker-title");
    const html = `<section class="dialog value-set-picker" role="dialog" aria-modal="true" aria-labelledby="${titleId}">
      <div class="value-set-picker-head">
        <span class="value-set-picker-icon">${icon("values")}</span>
        <div class="value-set-picker-heading">
          <h2 id="${titleId}">Выбрать набор значений</h2>
          <p>Найдите набор по названию или значениям и примените его к переменной.</p>
        </div>
        <button class="palette-close" type="button" data-picker-close aria-label="Закрыть">${icon("x")}</button>
      </div>
      <label class="value-set-picker-search">
        ${icon("search")}
        <input type="search" data-picker-search autocomplete="off" spellcheck="false" placeholder="Поиск набора по названию или значению…" aria-label="Поиск набора значений">
      </label>
      <div class="value-set-picker-list" data-picker-list role="listbox" aria-label="Наборы значений"></div>
      <div class="value-set-picker-foot">
        <span class="value-set-picker-count" data-picker-count></span>
        <div class="value-set-picker-actions">
          ${selectedId ? `<button class="btn btn-ghost" type="button" data-picker-plain>Обычное значение</button>` : ""}
          <button class="btn btn-secondary" type="button" data-picker-create>${icon("plus")}Создать набор</button>
        </div>
      </div>
    </section>`;
    const handle = mountOverlay(html, {
      onDismiss: () => {
        handle.close();
        resolve(null);
      },
    });
    const search = handle.panel.querySelector("[data-picker-search]");
    const list = handle.panel.querySelector("[data-picker-list]");
    const count = handle.panel.querySelector("[data-picker-count]");
    const close = handle.panel.querySelector("[data-picker-close]");
    const create = handle.panel.querySelector("[data-picker-create]");
    const plain = handle.panel.querySelector("[data-picker-plain]");
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      handle.close();
      resolve(result);
    };

    function setOptionMarkup(set) {
      const selected = set.id === selectedId;
      const values = set.values || [];
      return `<button class="value-set-option${selected ? " is-active" : ""}" type="button" role="option" aria-selected="${selected}" data-picker-set="${esc(set.id)}">
        <span class="value-set-option-icon">${icon("values")}</span>
        <span class="value-set-option-main">
          <span class="value-set-option-title">${esc(set.title)}</span>
          ${set.description ? `<span class="value-set-option-description">${esc(excerpt(set.description, 140))}</span>` : ""}
          <span class="value-set-option-values">${valuePreview(values)}</span>
        </span>
        <span class="value-set-option-side">
          <span>${plural(values.length, ["значение", "значения", "значений"])}</span>
          ${selected ? `<span class="value-set-option-check">${icon("check")}</span>` : ""}
        </span>
      </button>`;
    }

    function renderList() {
      const query = search.value.trim();
      const normalized = query.toLowerCase();
      const items = normalized
        ? sets.filter((set) => [set.title, set.description, ...(set.values || [])].some((part) => String(part || "").toLowerCase().includes(normalized)))
        : sets;
      count.textContent = normalized
        ? `Найдено: ${items.length}`
        : `${sets.length} ${plural(sets.length, ["набор", "набора", "наборов"])}`;
      if (sets.length === 0) {
        list.innerHTML = `<div class="value-set-picker-empty">
          <span class="empty-icon is-teal">${icon("values")}</span>
          <strong>Наборов значений пока нет</strong>
          <p>Создайте первый набор — значения можно перечислить сразу в окне создания.</p>
        </div>`;
        return;
      }
      if (items.length === 0) {
        list.innerHTML = `<div class="value-set-picker-empty">
          <span class="empty-icon is-teal">${icon("search")}</span>
          <strong>Ничего не найдено</strong>
          <p>Попробуйте другое название, описание или значение.</p>
        </div>`;
        return;
      }
      list.innerHTML = items.map((set) => setOptionMarkup(set)).join("");
      const selected = list.querySelector(".value-set-option.is-active");
      if (selected) window.requestAnimationFrame(() => selected.scrollIntoView({ block: "nearest" }));
    }

    search.addEventListener("input", renderList);
    close.addEventListener("click", () => finish(null));
    list.addEventListener("click", (event) => {
      const option = event.target.closest("[data-picker-set]");
      if (!option) return;
      const set = sets.find((item) => item.id === option.dataset.pickerSet);
      if (set) finish({ type: "set", set });
    });
    plain?.addEventListener("click", () => finish({ type: "plain" }));
    create.addEventListener("click", async () => {
      handle.close();
      const created = await openValueSetCreateDialog();
      finish(created ? { type: "set", set: created } : null);
    });

    renderList();
    window.requestAnimationFrame(() => {
      search.focus();
      const selected = list.querySelector(".value-set-option.is-active");
      if (selected) selected.scrollIntoView({ block: "nearest" });
    });
  });
}
