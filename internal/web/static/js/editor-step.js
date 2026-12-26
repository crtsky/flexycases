/**
 * Reusable step editor. A step is atomic: an action plus its expected behavior.
 * Steps have no private variable definitions; values come from the case, suite
 * or plan scope during rendering.
 */

import { api } from "./api.js";
import { session } from "./session.js";
import { entityHref, navigate, readBack } from "./routes.js";
import {
  bindSaveStatus,
  createSaveStatus,
  editorHeader,
  loadingMarkup,
  renderLoadFailure,
} from "./components.js";
import {
  confirmDialog,
  createSaver,
  esc,
  icon,
  plural,
  showToast,
  variableChips,
  variableNames,
} from "./ui.js";

export async function renderStepEditor(pageRoot, route, signal) {
  pageRoot.innerHTML = loadingMarkup("Загружаем шаг…");
  let step;
  try {
    step = await api.getStep(route.id, signal);
  } catch (failure) {
    if (failure?.name === "AbortError" || signal.aborted) return;
    renderLoadFailure(pageRoot, failure, readBack(route.query, "step"));
    return;
  }
  if (signal.aborted || !pageRoot.isConnected) return;

  const back = readBack(route.query, "step");
  const state = {
    id: step.id,
    title: step.title || "",
    description: step.description || "",
    body: step.body || "",
    expected: step.expected || "",
    usageCount: Number(step.usageCount || 0),
    usages: step.usages || [],
  };
  document.title = `${state.title || "Шаг"} — flexycases`;

  const usagesMarkup = state.usages.length > 0
    ? `<div class="usage-list">${state.usages.map((usage) => `<a class="usage-item" href="${esc(entityHref("case", usage.id, { type: "step", id: state.id, title: state.title || "Шаг" }))}">
        <span>${esc(usage.title)}</span>${icon("external")}
      </a>`).join("")}</div>`
    : `<p class="usage-empty">Шаг пока не используется в тест-кейсах.</p>`;

  pageRoot.innerHTML = `<div class="editor-page">
    ${editorHeader({ back, type: "step", label: "Шаг" })}
    <div class="editor-grid">
      <div class="editor-main">
        <label class="sr-only" for="step-title">Название шага</label>
        <input class="title-input" id="step-title" data-title type="text" maxlength="200" autocomplete="off"
          placeholder="Название шага" value="${esc(state.title)}">
        <label class="sr-only" for="step-description">Описание шага</label>
        <textarea class="description-input" id="step-description" data-description maxlength="20000" rows="2"
          placeholder="Коротко объясните, что делает шаг.">${esc(state.description)}</textarea>

        <section class="items-block step-content" aria-label="Содержимое шага">
          <div class="step-section">
            <div class="body-toolbar">
              <label class="items-title" for="step-body">Действие</label>
              <div class="variables-preview" data-body-vars-preview></div>
            </div>
            <textarea class="step-body-input is-action" id="step-body" data-body maxlength="200000" spellcheck="false"
              placeholder="Что делает тестировщик? Например:&#10;Откройте форму входа&#10;Введите логин {{login}} и пароль {{password}}&#10;Нажмите «Войти»">${esc(state.body)}</textarea>
            <p class="field-hint">Одно атомарное действие. Переменные записываются как <span class="mono">{{имя}}</span>.</p>
          </div>

          <div class="step-section">
            <div class="body-toolbar">
              <label class="items-title" for="step-expected">Ожидаемое поведение</label>
              <div class="variables-preview" data-expected-vars-preview></div>
            </div>
            <textarea class="step-body-input is-expected" id="step-expected" data-expected maxlength="20000" spellcheck="false"
              placeholder="Что должно произойти после действия? Например:&#10;Открывается личный кабинет пользователя {{user_name}}">${esc(state.expected)}</textarea>
            <p class="field-hint">Проверяемый результат. Значения переменных задаются в тест-кейсе, тест-сьюте или тест-плане — кейс имеет наивысший приоритет.</p>
          </div>
        </section>
      </div>

      <aside class="editor-aside">
        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">${icon("link")}Использование</h3></div>
          <p class="panel-note">${state.usageCount > 0
            ? `Шаг входит в ${state.usageCount} ${plural(state.usageCount, ["тест-кейс", "тест-кейса", "тест-кейсов"])}. Правки действия и ожидаемого поведения сразу применятся ко всем.`
            : "Один шаг можно добавить в любое количество тест-кейсов — повторно описывать его не нужно."}</p>
          ${usagesMarkup}
          <div class="panel-divider"></div>
          <p class="panel-footnote">ID шага: <span class="mono">${esc(state.id)}</span></p>
        </section>

        <section class="danger-zone">
          <div class="panel-head"><h3 class="panel-title">${icon("alert")}Удаление</h3></div>
          <p class="panel-note">${state.usageCount > 0
            ? "Пока шаг используется в тест-кейсах, удалить его нельзя. Сначала уберите его из кейсов."
            : "Шаг не используется. Его можно безопасно удалить из библиотеки."}</p>
          <button class="btn btn-danger btn-block" type="button" data-action="delete"${state.usageCount > 0 ? " disabled" : ""}>${icon("trash")}Удалить шаг</button>
        </section>
      </aside>
    </div>
  </div>`;

  const titleInput = pageRoot.querySelector("[data-title]");
  const descriptionInput = pageRoot.querySelector("[data-description]");
  const bodyInput = pageRoot.querySelector("[data-body]");
  const expectedInput = pageRoot.querySelector("[data-expected]");
  const bodyVariablesPreview = pageRoot.querySelector("[data-body-vars-preview]");
  const expectedVariablesPreview = pageRoot.querySelector("[data-expected-vars-preview]");
  const saveButton = pageRoot.querySelector("[data-save-state]");
  const deleteButton = pageRoot.querySelector('[data-action="delete"]');

  function variablePreviewMarkup(text) {
    const names = variableNames(text);
    return names.length > 0
      ? `<span class="variables-preview-label">Переменные:</span>${variableChips(names, 6)}`
      : `<span class="muted">Без переменных</span>`;
  }

  function renderVariablePreviews() {
    bodyVariablesPreview.innerHTML = variablePreviewMarkup(state.body);
    expectedVariablesPreview.innerHTML = variablePreviewMarkup(state.expected);
  }

  async function save() {
    const title = state.title.trim();
    if (!title) throw new Error("Укажите название шага");
    await api.updateStep(state.id, {
      title,
      description: state.description,
      body: state.body,
      expected: state.expected,
    });
  }

  const applySaveStatus = createSaveStatus(saveButton);
  const saver = createSaver(save, applySaveStatus);
  applySaveStatus("saved");
  bindSaveStatus(saveButton, saver);
  session.currentSaver = saver;

  titleInput.addEventListener("input", () => {
    state.title = titleInput.value;
    document.title = `${state.title.trim() || "Шаг"} — flexycases`;
    saver.markDirty();
  });
  descriptionInput.addEventListener("input", () => {
    state.description = descriptionInput.value;
    saver.markDirty();
  });
  bodyInput.addEventListener("input", () => {
    state.body = bodyInput.value;
    bodyVariablesPreview.innerHTML = variablePreviewMarkup(state.body);
    saver.markDirty();
  });
  expectedInput.addEventListener("input", () => {
    state.expected = expectedInput.value;
    expectedVariablesPreview.innerHTML = variablePreviewMarkup(state.expected);
    saver.markDirty();
  });

  deleteButton.addEventListener("click", async () => {
    if (deleteButton.disabled) return;
    try {
      await saver.flush();
    } catch (failure) {
      showToast(failure?.message || "Не удалось сохранить изменения", { type: "error" });
      return;
    }
    const confirmed = await confirmDialog({
      title: "Удалить шаг?",
      message: `Шаг «${state.title.trim() || "Без названия"}» исчезнет из библиотеки. Это действие нельзя отменить.`,
      confirmLabel: "Удалить",
      danger: true,
      iconName: "trash",
    });
    if (!confirmed) return;
    try {
      await api.deleteStep(state.id);
    } catch (failure) {
      showToast(failure?.message || "Не удалось удалить шаг", {
        type: "error",
        details: failure?.details || [],
      });
      return;
    }
    saver.dispose();
    session.currentSaver = null;
    showToast("Шаг удалён");
    navigate("#/steps");
  });

  renderVariablePreviews();
}
