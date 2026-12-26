/**
 * Named value-set editor. A set is a reusable list of variable values; any
 * case, suite or plan variable can select it; the plan lists all of its values.
 */

import { api } from "./api.js";
import { session } from "./session.js";
import { navigate, readBack } from "./routes.js";
import {
  bindSaveStatus,
  createSaveStatus,
  editorHeader,
  loadingMarkup,
  renderLoadFailure,
} from "./components.js";
import { confirmDialog, createSaver, esc, icon, showToast } from "./ui.js";

const MAX_VALUES = 100;

function valueRowMarkup(value, index, total) {
  return `<div class="value-row" data-value-row data-index="${index}">
    <span class="value-number">${String(index + 1).padStart(2, "0")}</span>
    <input class="value-input" data-value-input type="text" maxlength="20000" autocomplete="off" spellcheck="false"
      aria-label="Значение ${index + 1}" placeholder="Например, superadmin" value="${esc(value)}">
    <div class="value-actions">
      <button class="btn btn-icon" type="button" data-value-action="up" aria-label="Поднять выше" title="Поднять выше"${index === 0 ? " disabled" : ""}>${icon("arrow-up")}</button>
      <button class="btn btn-icon" type="button" data-value-action="down" aria-label="Опустить ниже" title="Опустить ниже"${index === total - 1 ? " disabled" : ""}>${icon("arrow-down")}</button>
      <button class="btn btn-icon btn-delete" type="button" data-value-action="remove" aria-label="Удалить значение" title="Удалить">${icon("trash")}</button>
    </div>
  </div>`;
}

export async function renderValueSetEditor(pageRoot, route, signal) {
  pageRoot.innerHTML = loadingMarkup("Загружаем набор значений…");
  let item;
  try {
    item = await api.getValueSet(route.id, signal);
  } catch (failure) {
    if (failure?.name === "AbortError" || signal.aborted) return;
    renderLoadFailure(pageRoot, failure, readBack(route.query, "valueSet"));
    return;
  }
  if (signal.aborted || !pageRoot.isConnected) return;

  const back = readBack(route.query, "valueSet");
  const state = {
    id: item.id,
    title: item.title || "",
    description: item.description || "",
    values: (item.values || []).length > 0 ? item.values.slice() : [""],
  };
  document.title = `${state.title || "Набор значений"} — flexycases`;

  pageRoot.innerHTML = `<div class="editor-page">
    ${editorHeader({ back, type: "valueSet", label: "Набор значений" })}
    <div class="editor-grid">
      <div class="editor-main">
        <label class="sr-only" for="value-set-title">Название набора значений</label>
        <input class="title-input" id="value-set-title" data-title type="text" maxlength="200" autocomplete="off"
          placeholder="Например, Роли" value="${esc(state.title)}">
        <label class="sr-only" for="value-set-description">Описание набора значений</label>
        <textarea class="description-input" id="value-set-description" data-description maxlength="20000" rows="2"
          placeholder="Когда и зачем использовать этот набор. Например, роли пользователей для проверки сценария.">${esc(state.description)}</textarea>

        <section class="items-block" aria-label="Значения набора">
          <div class="items-head">
            <div class="items-title">Значения <span class="count-pill" data-values-count>0</span></div>
            <span class="items-hint">Первое значение подставляется в шаги и ожидания</span>
          </div>
          <div class="value-list" data-values></div>
          <div class="add-row is-single">
            <button class="add-action" type="button" data-action="add-value">
              <span class="add-action-icon">${icon("plus")}</span>
              <span><strong>Добавить значение</strong><span>Например, роль или email для отдельного прогона</span></span>
            </button>
          </div>
        </section>
      </div>

      <aside class="editor-aside">
        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">${icon("values")}Как использовать</h3></div>
          <p class="panel-note">Набор — это список возможных значений одной переменной. Выберите набор в строке переменной кейса, сьюта или плана.</p>
          <ol class="value-set-howto">
            <li>Откройте кейс, сьют или план.</li>
            <li>В строке значения нажмите кнопку с иконкой набора и выберите этот набор.</li>
            <li>В каждом месте, где в шагах или ожиданиях стоит <span class="mono">{{имя}}</span>, подставится первое значение набора.</li>
          </ol>
          <div class="panel-divider"></div>
          <p class="panel-note">Если в области видимости несколько наборов, план покажет кейс один раз и перечислит значения каждого набора в блоке «Переменные». Порядок значений задаёт, какое из них станет первым.</p>
        </section>

        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">${icon("info")}ID набора</h3></div>
          <p class="panel-footnote">Значение переменной хранит ссылку на набор. ID: <span class="mono">${esc(state.id)}</span></p>
        </section>

        <section class="danger-zone">
          <div class="panel-head"><h3 class="panel-title">${icon("alert")}Удаление</h3></div>
          <p class="panel-note">Набор, выбранный в переменной, удалить нельзя. Сначала снимите ссылку в кейсе, сьюте или плане.</p>
          <button class="btn btn-danger btn-block" type="button" data-action="delete">${icon("trash")}Удалить набор значений</button>
        </section>
      </aside>
    </div>
  </div>`;

  const titleInput = pageRoot.querySelector("[data-title]");
  const descriptionInput = pageRoot.querySelector("[data-description]");
  const valuesList = pageRoot.querySelector("[data-values]");
  const valuesCount = pageRoot.querySelector("[data-values-count]");
  const saveButton = pageRoot.querySelector("[data-save-state]");
  const deleteButton = pageRoot.querySelector('[data-action="delete"]');

  async function save() {
    const title = state.title.trim();
    if (!title) throw new Error("Укажите название набора");
    if (state.values.length === 0) throw new Error("Добавьте хотя бы одно значение");
    await api.updateValueSet(state.id, {
      title,
      description: state.description,
      values: state.values,
    });
  }

  const applySaveStatus = createSaveStatus(saveButton);
  const saver = createSaver(save, applySaveStatus);
  applySaveStatus("saved");
  bindSaveStatus(saveButton, saver);
  session.currentSaver = saver;

  function renderValues(focusIndex = -1) {
    if (state.values.length === 0) {
      valuesList.innerHTML = `<div class="items-empty">
        <span class="empty-icon is-teal">${icon("values")}</span>
        <p>Добавьте первое значение — например, суперадмин, админ или аналитик.</p>
      </div>`;
    } else {
      valuesList.innerHTML = state.values.map((value, index) => valueRowMarkup(value, index, state.values.length)).join("");
    }
    valuesCount.textContent = String(state.values.length);
    if (focusIndex >= 0) {
      valuesList.querySelector(`.value-row[data-index="${focusIndex}"] .value-input`)?.focus();
    }
  }

  titleInput.addEventListener("input", () => {
    state.title = titleInput.value;
    document.title = `${state.title.trim() || "Набор значений"} — flexycases`;
    saver.markDirty();
  });
  descriptionInput.addEventListener("input", () => {
    state.description = descriptionInput.value;
    saver.markDirty();
  });

  valuesList.addEventListener("input", (event) => {
    const input = event.target.closest("[data-value-input]");
    if (!input) return;
    const row = input.closest(".value-row");
    if (!row) return;
    state.values[Number(row.dataset.index)] = input.value;
    saver.markDirty();
  });

  valuesList.addEventListener("click", (event) => {
    const button = event.target.closest("[data-value-action]");
    if (!button) return;
    const row = button.closest(".value-row");
    if (!row) return;
    const index = Number(row.dataset.index);
    const action = button.dataset.valueAction;
    if (action === "up" && index > 0) {
      [state.values[index - 1], state.values[index]] = [state.values[index], state.values[index - 1]];
    } else if (action === "down" && index < state.values.length - 1) {
      [state.values[index + 1], state.values[index]] = [state.values[index], state.values[index + 1]];
    } else if (action === "remove") {
      state.values.splice(index, 1);
    } else {
      return;
    }
    renderValues();
    saver.markDirty();
  });

  pageRoot.addEventListener("click", (event) => {
    const actionNode = event.target.closest("[data-action]");
    if (!actionNode) return;
    if (actionNode.dataset.action === "add-value") {
      if (state.values.length >= MAX_VALUES) {
        showToast(`В одном наборе может быть не больше ${MAX_VALUES} значений`, { type: "error" });
        return;
      }
      state.values.push("");
      renderValues(state.values.length - 1);
      saver.markDirty();
    }
  });

  deleteButton.addEventListener("click", async () => {
    try {
      await saver.flush();
    } catch (failure) {
      showToast(failure?.message || "Не удалось сохранить изменения", { type: "error" });
      return;
    }
    const confirmed = await confirmDialog({
      title: "Удалить набор значений?",
      message: `Набор «${state.title.trim() || "Без названия"}» будет удалён. Значения переменных в кейсах, сьютах и планах перестанут находить этот набор.`,
      confirmLabel: "Удалить",
      danger: true,
      iconName: "trash",
    });
    if (!confirmed) return;
    try {
      await api.deleteValueSet(state.id);
    } catch (failure) {
      showToast(failure?.message || "Не удалось удалить набор значений", {
        type: "error",
        details: failure?.details || [],
      });
      return;
    }
    saver.dispose();
    session.currentSaver = null;
    showToast("Набор значений удалён");
    navigate("#/value-sets");
  });

  renderValues();
}
