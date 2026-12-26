/**
 * Shared editor building blocks: save state, variable scope editor, drag
 * sorting and entity-summary normalization.
 */

import { openValueSetPicker } from "./value-set-picker.js";
import {
  esc,
  icon,
  pageError,
  plural,
  showToast,
  typeBadge,
  variableChips,
} from "./ui.js";

const VARIABLE_NAME = /^[\p{L}_][\p{L}\p{N}_.-]*$/u;
const VALUE_SET_PREFIX = "{{@set:";
const VALUE_SET_SUFFIX = "}}";

export function valueSetToken(id) {
  return VALUE_SET_PREFIX + id + VALUE_SET_SUFFIX;
}

export function valueSetIdFromValue(value) {
  const text = String(value ?? "");
  if (!text.startsWith(VALUE_SET_PREFIX) || !text.endsWith(VALUE_SET_SUFFIX)) return null;
  const id = text.slice(VALUE_SET_PREFIX.length, text.length - VALUE_SET_SUFFIX.length);
  return id || null;
}

export function backMarkup(back) {
  return `<a class="back-link" href="${esc(back.href)}">${icon("arrow-left")}${esc(back.label)}</a>`;
}

export function saveStateMarkup() {
  return `<button class="save-state is-saved" type="button" data-save-state aria-live="polite">
    <span class="save-dot"></span><span data-save-label>Сохранено</span>
  </button>`;
}

export function editorHeader({ back, type, label, actions = "" }) {
  return `<div class="editor-top">
    <div class="editor-top-left">
      ${backMarkup(back)}
      ${type ? typeBadge(type, label) : ""}
    </div>
    <div class="editor-top-right">
      ${saveStateMarkup()}
      ${actions}
    </div>
  </div>`;
}

const SAVE_LABELS = {
  pending: "Есть изменения",
  saving: "Сохраняем…",
  saved: "Сохранено",
  error: "Ошибка сохранения",
};

/**
 * Returns the callback passed to createSaver. It updates the header button
 * without re-rendering the editor (and therefore never steals input focus).
 */
export function createSaveStatus(button) {
  return (status, error = null) => {
    if (!button) return;
    button.classList.remove("is-pending", "is-saving", "is-saved", "is-error");
    button.classList.add(`is-${status}`);
    const label = button.querySelector("[data-save-label]");
    if (label) label.textContent = SAVE_LABELS[status] || SAVE_LABELS.saved;
    button.title = error?.message || "Изменения сохраняются автоматически. Нажмите, чтобы сохранить сейчас.";
  };
}

export function bindSaveStatus(button, saver) {
  if (!button) return;
  button.addEventListener("click", async () => {
    if (!saver.isDirty()) return;
    try {
      await saver.flush();
    } catch (failure) {
      showToast(failure?.message || "Не удалось сохранить изменения", {
        type: "error",
        details: failure?.details || [],
      });
    }
  });
}

export function loadingMarkup(text = "Загружаем…") {
  return `<div class="boot"><span class="boot-mark"></span>${esc(text)}</div>`;
}

export function renderLoadFailure(container, failure, back = { href: "#/", label: "На главную" }) {
  const notFound = failure?.status === 404;
  const title = notFound ? "Объект не найден" : "Не удалось загрузить";
  const text = notFound
    ? "Возможно, он был удалён или ссылка устарела."
    : failure?.message || "Сервер не ответил. Попробуйте ещё раз.";
  container.innerHTML = pageError({
    code: notFound ? "404" : "Ошибка",
    title,
    text,
    action: `<div class="page-actions">
      <a class="btn btn-secondary" href="${esc(back.href)}">${icon("arrow-left")}${esc(back.label)}</a>
      ${notFound ? "" : `<button class="btn btn-primary" type="button" data-reload>${icon("refresh")}Повторить</button>`}
    </div>`,
  });
  if (!notFound) {
    container.querySelector("[data-reload]")?.addEventListener("click", () => window.location.reload());
  }
}

export function normalizeCaseSummary(source) {
  const stepCount = Number(source?.stepCount || 0);
  const nestedCount = Number(source?.nestedCount || 0);
  return {
    id: source?.id || "",
    title: source?.title || "Без названия",
    description: source?.description || "",
    stepCount,
    nestedCount,
    itemCount: Number(source?.itemCount ?? stepCount + nestedCount),
    updatedAt: source?.updatedAt || "",
  };
}

export function normalizeSuiteSummary(source) {
  return {
    id: source?.id || "",
    title: source?.title || "Без названия",
    description: source?.description || "",
    caseCount: Number(source?.caseCount ?? source?.cases?.length ?? 0),
    planCount: Number(source?.planCount || 0),
    updatedAt: source?.updatedAt || "",
  };
}

export function variableChipsForStep(body) {
  return variableChips(extractVariableNames(body), 4);
}

function extractVariableNames(text) {
  const names = [];
  const seen = new Set();
  for (const match of String(text || "").matchAll(/\{\{\s*([\p{L}_][\p{L}\p{N}_.-]*)\s*\}\}/gu)) {
    if (!seen.has(match[1])) {
      seen.add(match[1]);
      names.push(match[1]);
    }
  }
  return names;
}

export function variablesToRows(variables) {
  return Object.entries(variables || {})
    .sort(([left], [right]) => left.localeCompare(right, "ru"))
    .map(([name, value]) => ({ name, value: String(value ?? "") }));
}

export function validateVariables(rows) {
  const errors = [];
  const seen = new Map();
  rows.forEach((row, index) => {
    const name = String(row.name || "").trim();
    if (!name) {
      errors.push({ index, field: "name", message: `Строка ${index + 1}: укажите имя переменной` });
      return;
    }
    if (!VARIABLE_NAME.test(name)) {
      errors.push({ index, field: "name", message: `«${name}»: недопустимое имя переменной` });
    } else if (seen.has(name)) {
      errors.push({ index, field: "name", message: `Переменная «${name}» уже объявлена` });
    } else {
      seen.set(name, index);
    }
  });
  return errors;
}

export function variablesFromRows(rows) {
  const errors = validateVariables(rows);
  const variables = {};
  for (const row of rows) {
    const name = String(row.name || "").trim();
    if (name) variables[name] = String(row.value ?? "");
  }
  return { variables, errors };
}

function uniqueVariableName(rows) {
  const used = new Set(rows.map((row) => String(row.name || "").trim()));
  if (!used.has("variable")) return "variable";
  for (let index = 2; index < 10000; index += 1) {
    const candidate = `variable_${index}`;
    if (!used.has(candidate)) return candidate;
  }
  return `variable_${Date.now()}`;
}

/**
 * Mounts the editable variable list. The rows array is mutated in place so the
 * parent editor always serializes what the user currently sees.
 */
export function mountVariablesPanel(mount, rows, onChange = () => {}, { valueSets = [] } = {}) {
  const sortedSets = [...valueSets].sort((left, right) => String(left.title || "").localeCompare(String(right.title || ""), "ru"));
  let pickerOpen = false;
  mount.innerHTML = `<div class="vars-list" data-vars-list></div>
    <div class="vars-error hidden" data-vars-error></div>
    <button class="panel-add" type="button" data-vars-add>${icon("plus")}Добавить переменную</button>`;
  const list = mount.querySelector("[data-vars-list]");
  const errorNode = mount.querySelector("[data-vars-error]");
  const addButton = mount.querySelector("[data-vars-add]");

  function applyValidation() {
    const errors = validateVariables(rows);
    const invalidRows = new Set(errors.map((error) => error.index));
    list.querySelectorAll(".var-row").forEach((rowNode, index) => {
      rowNode.querySelectorAll(".var-input").forEach((input) => {
        input.classList.toggle("is-invalid", invalidRows.has(index) && input.dataset.varField === "name");
      });
    });
    if (errors.length === 0) {
      errorNode.classList.add("hidden");
      errorNode.textContent = "";
    } else {
      const visible = errors.slice(0, 2).map((error) => error.message);
      if (errors.length > 2) visible.push(`и ещё ${errors.length - 2}`);
      errorNode.textContent = visible.join(" · ");
      errorNode.classList.remove("hidden");
    }
  }

  function render(focusIndex = -1) {
    if (rows.length === 0) {
      list.innerHTML = `<div class="vars-empty">Переменных пока нет. Добавьте пару «имя → значение» — шаги подставят её через <span class="mono">{{имя}}</span>.</div>`;
    } else {
      list.innerHTML = rows.map((row, index) => {
        const setId = valueSetIdFromValue(row.value);
        const currentSet = setId ? sortedSets.find((item) => item.id === setId) : null;
        let valueControl;
        if (setId) {
          const title = currentSet?.title || row.setTitle || "Набор недоступен";
          valueControl = `<span class="var-set-current">
            <button class="var-set-pill" type="button" data-vars-set-open aria-label="Изменить набор значений" title="Изменить набор значений">${icon("values")}<span>${esc(title)}</span></button>
            <button class="var-set-clear" type="button" data-vars-set-clear aria-label="Вернуть обычное значение" title="Вернуть обычное значение">${icon("x")}</button>
          </span>`;
        } else {
          valueControl = `<input class="var-input is-value" data-var-field="value" type="text" maxlength="20000" autocomplete="off" spellcheck="false"
            aria-label="Значение переменной ${index + 1}" placeholder="значение" value="${esc(row.value)}">`;
        }
        const setToggle = !setId
          ? `<button class="var-set-toggle" type="button" data-vars-set-open aria-label="Выбрать набор значений" title="Выбрать набор значений">${icon("values")}</button>`
          : "";
        return `<div class="var-row" data-var-row data-index="${index}">
          <input class="var-input is-name" data-var-field="name" type="text" maxlength="100" autocomplete="off" spellcheck="false"
            aria-label="Имя переменной ${index + 1}" placeholder="имя" value="${esc(row.name)}">
          <div class="var-value-cell">${valueControl}${setToggle}</div>
          <button class="var-remove" type="button" data-vars-remove aria-label="Удалить переменную">${icon("x")}</button>
        </div>`;
      }).join("");
    }
    applyValidation();
    if (focusIndex >= 0) {
      list.querySelector(`.var-row[data-index="${focusIndex}"] .is-name`)?.focus();
    }
  }

  list.addEventListener("input", (event) => {
    const input = event.target.closest(".var-input");
    if (!input) return;
    const rowNode = input.closest(".var-row");
    if (!rowNode) return;
    const row = rows[Number(rowNode.dataset.index)];
    if (!row) return;
    row[input.dataset.varField] = input.value;
    if (input.dataset.varField === "value") row.plainValue = input.value;
    applyValidation();
    onChange();
  });

  list.addEventListener("click", async (event) => {
    const setButton = event.target.closest("[data-vars-set-open]");
    if (setButton) {
      const rowNode = setButton.closest(".var-row");
      if (!rowNode || pickerOpen) return;
      const row = rows[Number(rowNode.dataset.index)];
      if (!row) return;
      const currentId = valueSetIdFromValue(row.value);
      pickerOpen = true;
      let result = null;
      try {
        result = await openValueSetPicker({ valueSets: sortedSets, selectedId: currentId });
      } finally {
        pickerOpen = false;
      }
      if (!result || !mount.isConnected) return;
      if (result.type === "plain") {
        row.value = row.plainValue ?? "";
        row.setTitle = "";
      } else {
        if (!currentId) row.plainValue = row.value;
        row.value = valueSetToken(result.set.id);
        row.setTitle = result.set.title;
        if (!sortedSets.some((item) => item.id === result.set.id)) {
          sortedSets.push(result.set);
          sortedSets.sort((left, right) => String(left.title || "").localeCompare(String(right.title || ""), "ru"));
        }
      }
      render();
      onChange();
      return;
    }
    const clearButton = event.target.closest("[data-vars-set-clear]");
    if (clearButton) {
      const rowNode = clearButton.closest(".var-row");
      if (!rowNode) return;
      const row = rows[Number(rowNode.dataset.index)];
      if (!row) return;
      row.value = row.plainValue ?? "";
      row.setTitle = "";
      render();
      onChange();
      return;
    }
    const button = event.target.closest("[data-vars-remove]");
    if (!button) return;
    const rowNode = button.closest(".var-row");
    if (!rowNode) return;
    rows.splice(Number(rowNode.dataset.index), 1);
    render();
    onChange();
    addButton.focus();
  });

  addButton.addEventListener("click", () => {
    rows.push({ name: uniqueVariableName(rows), value: "" });
    render(rows.length - 1);
    onChange();
  });

  render();
}

/**
 * HTML5 drag sorting for cards with a [draggable] .drag-handle. Movement is
 * delegated to the editor so the same behavior can be used by case, suite and
 * plan lists.
 */
export function attachDragSort(list, onMove) {
  let dragIndex = null;

  const clearMarks = () => {
    list.querySelectorAll(".item-card").forEach((card) => {
      card.classList.remove("is-drop-before", "is-drop-after");
    });
  };

  list.addEventListener("dragstart", (event) => {
    const handle = event.target.closest(".drag-handle");
    if (!handle) return;
    const card = handle.closest(".item-card");
    if (!card) return;
    dragIndex = Number(card.dataset.index);
    card.classList.add("is-dragging");
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", String(dragIndex));
  });

  list.addEventListener("dragover", (event) => {
    if (dragIndex === null) return;
    const card = event.target.closest(".item-card");
    if (!card) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    clearMarks();
    const rect = card.getBoundingClientRect();
    card.classList.add(event.clientY < rect.top + rect.height / 2 ? "is-drop-before" : "is-drop-after");
  });

  list.addEventListener("drop", (event) => {
    if (dragIndex === null) return;
    const card = event.target.closest(".item-card");
    if (!card) return;
    event.preventDefault();
    const targetIndex = Number(card.dataset.index);
    const before = event.clientY < card.getBoundingClientRect().top + card.getBoundingClientRect().height / 2;
    const from = dragIndex;
    dragIndex = null;
    clearMarks();
    list.querySelectorAll(".item-card.is-dragging").forEach((node) => node.classList.remove("is-dragging"));
    if (Number.isFinite(from) && Number.isFinite(targetIndex) && from !== targetIndex) {
      onMove(from, targetIndex, before);
    }
  });

  list.addEventListener("dragend", () => {
    dragIndex = null;
    clearMarks();
    list.querySelectorAll(".item-card.is-dragging").forEach((node) => node.classList.remove("is-dragging"));
  });
}

/**
 * Moves an array item around without relying on object identity (the same
 * test case may legitimately be added twice).
 */
export function reorderArray(items, from, target, before) {
  if (from === target || from < 0 || target < 0) return items;
  let insertAt = target + (before ? 0 : 1);
  if (from < insertAt) insertAt -= 1;
  const next = items.slice();
  const [moving] = next.splice(from, 1);
  next.splice(insertAt, 0, moving);
  return next;
}

export function entityCountText(summary) {
  return `${summary.stepCount} ${plural(summary.stepCount, ["шаг", "шага", "шагов"])} · ${summary.nestedCount} влож.`;
}
