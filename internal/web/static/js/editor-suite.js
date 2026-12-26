/**
 * Test suite editor: an ordered list of test cases plus a suite-scoped variable
 * layer. Suites are what plans can include as a reusable group.
 */

import { api } from "./api.js";
import { session } from "./session.js";
import { entityHref, navigate, readBack } from "./routes.js";
import {
  attachDragSort,
  bindSaveStatus,
  createSaveStatus,
  editorHeader,
  loadingMarkup,
  mountVariablesPanel,
  normalizeCaseSummary,
  reorderArray,
  renderLoadFailure,
  variablesFromRows,
  variablesToRows,
} from "./components.js";
import {
  confirmDialog,
  createSaver,
  esc,
  icon,
  openPalette,
  plural,
  showToast,
  typeBadge,
} from "./ui.js";
import { createInlineExpansion, inlineCasePanelMarkup, inlineStepsMarkup, inlineToggleMarkup } from "./inline-expansion.js";
import { exportSuiteToTfs } from "./tfs-export.js";

function caseItemMarkup(entry, index, total, state, { expanded, steps, loading, busy, preview }) {
  const summary = normalizeCaseSummary(entry.case);
  const href = entityHref("case", entry.refId, {
    type: "suite",
    id: state.id,
    title: state.title || "Тест-сьют",
  });
  return `<article class="item-card expandable-item-card${expanded ? " is-expanded" : ""}" data-index="${index}" data-type="case">
    <button class="drag-handle" type="button" draggable="true" aria-label="Перетащить тест-кейс" title="Перетащить">${icon("grip")}</button>
    <div class="item-content">
      <div class="item-kicker">
        <span class="item-index">${String(index + 1).padStart(2, "0")}</span>
        ${typeBadge("case")}
      </div>
      <h3 class="item-title"><a class="item-title-link" href="${esc(href)}">${esc(summary.title)}</a></h3>
      ${summary.description ? `<div class="item-body"><div class="item-desc">${esc(summary.description)}</div></div>` : ""}
      <div class="item-counts">
        <span class="badge">${summary.stepCount} ${plural(summary.stepCount, ["шаг", "шага", "шагов"])}</span>
        <span class="badge">${summary.nestedCount} влож.</span>
      </div>
    </div>
    <div class="item-actions">
      <a class="item-open" href="${esc(href)}">Открыть${icon("external")}</a>
      ${inlineToggleMarkup({ expanded: expanded && !steps, loading, busy, controlsId: `suite-case-preview-${index}` })}
      ${inlineStepsMarkup({ expanded: steps, loading, busy, controlsId: `suite-case-preview-${index}` })}
      <button class="btn btn-icon" type="button" data-item-action="up" aria-label="Поднять выше" title="Поднять выше"${index === 0 ? " disabled" : ""}>${icon("arrow-up")}</button>
      <button class="btn btn-icon" type="button" data-item-action="down" aria-label="Опустить ниже" title="Опустить ниже"${index === total - 1 ? " disabled" : ""}>${icon("arrow-down")}</button>
      <button class="btn btn-icon btn-delete" type="button" data-item-action="remove" aria-label="Убрать тест-кейс" title="Убрать">${icon("trash")}</button>
    </div>
    ${preview}
  </article>`;
}

export async function renderSuiteEditor(pageRoot, route, signal) {
  pageRoot.innerHTML = loadingMarkup("Загружаем тест-сьют…");
  let suite;
  let availableSets;
  try {
    [suite, availableSets] = await Promise.all([api.getSuite(route.id, signal), api.listValueSets("", signal)]);
  } catch (failure) {
    if (failure?.name === "AbortError" || signal.aborted) return;
    renderLoadFailure(pageRoot, failure, readBack(route.query, "suite"));
    return;
  }
  if (signal.aborted || !pageRoot.isConnected) return;

  const back = readBack(route.query, "suite");
  const state = {
    id: suite.id,
    title: suite.title || "",
    description: suite.description || "",
    vars: variablesToRows(suite.variables),
    cases: (suite.cases || []).map((entry) => ({ refId: entry.id, case: normalizeCaseSummary(entry) })),
  };
  document.title = `${state.title || "Тест-сьют"} — flexycases`;

  pageRoot.innerHTML = `<div class="editor-page">
    ${editorHeader({ back, type: "suite", label: "Тест-сьют", actions: `<button class="btn btn-secondary btn-sm" type="button" data-action="export-tfs">${icon("download")}Экспорт в TFS</button>` })}
    <div class="editor-grid">
      <div class="editor-main">
        <label class="sr-only" for="suite-title">Название тест-сьюта</label>
        <input class="title-input" id="suite-title" data-title type="text" maxlength="200" autocomplete="off"
          placeholder="Название тест-сьюта" value="${esc(state.title)}">
        <label class="sr-only" for="suite-description">Описание тест-сьюта</label>
        <textarea class="description-input" id="suite-description" data-description maxlength="20000" rows="2"
          placeholder="Для чего собран сьют? Например: смоук проверки авторизации.">${esc(state.description)}</textarea>

        <section class="items-block" aria-label="Тест-кейсы сьюта">
          <div class="items-head">
            <div class="items-title">Тест-кейсы в сьюте <span class="count-pill" data-items-count>0</span></div>
            <span class="items-hint">Порядок определяет порядок раскрытия в плане</span>
          </div>
          <div class="item-list" data-items></div>
          <div class="add-row is-single">
            <button class="add-action is-nested" type="button" data-action="add-case">
              <span class="add-action-icon">${icon("plus")}</span>
              <span><strong>Добавить тест-кейс</strong><span>Найти в библиотеке или создать новый</span></span>
            </button>
          </div>
        </section>
      </div>

      <aside class="editor-aside">
        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">${icon("braces")}Переменные сьюта</h3></div>
          <p class="panel-note">Работают для всех кейсов, добавленных в план через этот сьют. Значение кейса перекрывает значение сьюта, а сьют перекрывает план.</p>
          <div class="priority-chain" aria-label="Приоритет переменных">
            <span class="priority-pill">план</span><span class="priority-arrow">→</span>
            <span class="priority-pill is-strong">сьют</span><span class="priority-arrow">→</span>
            <span class="priority-pill">кейс</span>
          </div>
          <div data-variables-mount></div>
          <div class="panel-divider"></div>
          <p class="panel-footnote">ID сьюта: <span class="mono">${esc(state.id)}</span></p>
        </section>

        <section class="danger-zone">
          <div class="panel-head"><h3 class="panel-title">${icon("alert")}Удаление</h3></div>
          <p class="panel-note">Сьют нельзя удалить, пока он включён в тест-план. Сами тест-кейсы останутся в библиотеке.</p>
          <button class="btn btn-danger btn-block" type="button" data-action="delete">${icon("trash")}Удалить тест-сьют</button>
        </section>
      </aside>
    </div>
  </div>`;

  const titleInput = pageRoot.querySelector("[data-title]");
  const descriptionInput = pageRoot.querySelector("[data-description]");
  const itemsList = pageRoot.querySelector("[data-items]");
  const itemsCount = pageRoot.querySelector("[data-items-count]");
  const saveButton = pageRoot.querySelector("[data-save-state]");
  const deleteButton = pageRoot.querySelector('[data-action="delete"]');
  const exportButton = pageRoot.querySelector('[data-action="export-tfs"]');

  async function save() {
    const title = state.title.trim();
    if (!title) throw new Error("Укажите название тест-сьюта");
    const { variables, errors } = variablesFromRows(state.vars);
    if (errors.length > 0) throw new Error(errors[0].message);
    await api.updateSuite(state.id, {
      title,
      description: state.description,
      variables,
      caseIds: state.cases.map((entry) => entry.refId),
    });
  }

  const applySaveStatus = createSaveStatus(saveButton);
  const saver = createSaver(save, applySaveStatus);
  applySaveStatus("saved");
  bindSaveStatus(saveButton, saver);
  session.currentSaver = saver;

  const inline = createInlineExpansion({
    fetchData: () => api.renderSuite(state.id),
    buildCache: (rendered) => {
      const byId = new Map((rendered.cases || []).map((testCase) => [testCase.id, testCase]));
      return new Map(state.cases
        .map((entry, index) => [index, byId.get(entry.refId)])
        .filter(([, testCase]) => Boolean(testCase)));
    },
    flush: () => saver.flush(),
    onChange: () => renderCases(),
    onError: (failure) => showToast(failure?.message || "Не удалось раскрыть тест-кейс", {
      type: "error",
      details: failure?.details || [],
    }),
  });

  function renderCases() {
    if (state.cases.length === 0) {
      itemsList.innerHTML = `<div class="items-empty">
        <span class="empty-icon is-teal">${icon("case")}</span>
        <p>Добавьте тест-кейсы в сьют. Один и тот же кейс можно включить несколько раз — например, с разными данными на уровне плана.</p>
      </div>`;
    } else {
      itemsList.innerHTML = state.cases.map((entry, index) => {
        const expanded = inline.isExpanded(index);
        const steps = inline.isSteps(index);
        const loading = inline.isLoading(index);
        const preview = expanded
          ? inlineCasePanelMarkup({
            id: `suite-case-preview-${index}`,
            title: steps ? "Шаги" : "Содержимое тест-кейса",
            iconName: steps ? "step" : "case",
            renderedCase: inline.get(index),
            steps,
            loading,
            stale: inline.isStale(),
            busy: inline.isBusy(),
            number: index + 1,
            caseHref: (nestedCase) => entityHref("case", nestedCase.id, {
              type: "suite",
              id: state.id,
              title: state.title || "Тест-сьют",
            }),
          })
          : "";
        return caseItemMarkup(entry, index, state.cases.length, state, { expanded, steps, loading, busy: inline.isBusy(), preview });
      }).join("");
    }
    itemsCount.textContent = String(state.cases.length);
  }

  titleInput.addEventListener("input", () => {
    state.title = titleInput.value;
    document.title = `${state.title.trim() || "Тест-сьют"} — flexycases`;
    saver.markDirty();
  });
  descriptionInput.addEventListener("input", () => {
    state.description = descriptionInput.value;
    saver.markDirty();
  });

  mountVariablesPanel(pageRoot.querySelector("[data-variables-mount]"), state.vars, () => {
    inline.markStale();
    saver.markDirty();
  }, { valueSets: availableSets });

  attachDragSort(itemsList, (from, target, before) => {
    inline.invalidate();
    state.cases = reorderArray(state.cases, from, target, before);
    renderCases();
    saver.markDirty();
  });

  itemsList.addEventListener("click", (event) => {
    const refreshButton = event.target.closest('[data-inline-action="refresh"]');
    if (refreshButton) {
      void inline.refresh();
      return;
    }
    const button = event.target.closest("[data-item-action]");
    if (!button) return;
    const card = button.closest(".item-card");
    if (!card) return;
    const index = Number(card.dataset.index);
    const action = button.dataset.itemAction;
    if (action === "toggle" || action === "steps") {
      void inline.toggle(index, action === "steps" ? "steps" : "full");
      return;
    }
    inline.invalidate();
    if (action === "up" && index > 0) {
      state.cases = reorderArray(state.cases, index, index - 1, true);
    } else if (action === "down" && index < state.cases.length - 1) {
      state.cases = reorderArray(state.cases, index, index + 1, false);
    } else if (action === "remove") {
      state.cases.splice(index, 1);
    } else {
      return;
    }
    renderCases();
    saver.markDirty();
  });

  async function exportCurrentSuite() {
    if (!exportButton || exportButton.disabled) return;
    try {
      await saver.flush();
    } catch (failure) {
      showToast(failure?.message || "Не удалось сохранить изменения", { type: "error" });
      return;
    }
    const original = exportButton.innerHTML;
    exportButton.disabled = true;
    exportButton.innerHTML = `${icon("refresh")}Собираем…`;
    try {
      const exported = await exportSuiteToTfs(state.id, state.title);
      if (exported) showToast("CSV для TFS скачан");
    } catch (failure) {
      showToast(failure?.message || "Не удалось экспортировать тест-сьют", {
        type: "error",
        details: failure?.details || [],
      });
    } finally {
      exportButton.disabled = false;
      exportButton.innerHTML = original;
    }
  }

  pageRoot.addEventListener("click", (event) => {
    const actionNode = event.target.closest("[data-action]");
    if (!actionNode) return;
    if (actionNode.dataset.action === "export-tfs") {
      void exportCurrentSuite();
      return;
    }
    if (actionNode.dataset.action !== "add-case") return;
    openPalette({
      title: "Добавить тест-кейс в сьют",
      collections: ["cases"],
      allowCreate: "cases",
      onCreate: (title) => api.createCase({ title, description: "", variables: {}, items: [] }),
      onChoose: (createdCase) => {
        inline.invalidate();
        state.cases.push({ refId: createdCase.id, case: normalizeCaseSummary(createdCase) });
        renderCases();
        saver.markDirty();
        window.requestAnimationFrame(() => {
          itemsList.lastElementChild?.scrollIntoView({ block: "nearest", behavior: "smooth" });
        });
      },
    });
  });

  deleteButton.addEventListener("click", async () => {
    try {
      await saver.flush();
    } catch (failure) {
      showToast(failure?.message || "Не удалось сохранить изменения", { type: "error" });
      return;
    }
    const confirmed = await confirmDialog({
      title: "Удалить тест-сьют?",
      message: `Сьют «${state.title.trim() || "Без названия"}» будет удалён. Тест-кейсы из него останутся в библиотеке.`,
      confirmLabel: "Удалить",
      danger: true,
      iconName: "trash",
    });
    if (!confirmed) return;
    try {
      await api.deleteSuite(state.id);
    } catch (failure) {
      showToast(failure?.message || "Не удалось удалить тест-сьют", {
        type: "error",
        details: failure?.details || [],
      });
      return;
    }
    saver.dispose();
    session.currentSaver = null;
    showToast("Тест-сьют удалён");
    navigate("#/suites");
  });

  renderCases();
}
