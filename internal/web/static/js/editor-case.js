/**
 * Test case editor: ordered step and nested-case items with autosave, fuzzy
 * adding and variable overrides.
 */

import { api } from "./api.js";
import { session } from "./session.js";
import { entityHref, navigate, readBack } from "./routes.js";
import {
  bindSaveStatus,
  createSaveStatus,
  editorHeader,
  entityCountText,
  loadingMarkup,
  mountVariablesPanel,
  normalizeCaseSummary,
  reorderArray,
  renderLoadFailure,
  attachDragSort,
  variablesFromRows,
  variablesToRows,
} from "./components.js";
import {
  confirmDialog,
  createSaver,
  esc,
  highlightVariables,
  icon,
  openPalette,
  showToast,
  typeBadge,
  variableChips,
  variableNames,
} from "./ui.js";
import { createInlineExpansion, inlineCasePanelMarkup, inlineStepsMarkup, inlineToggleMarkup } from "./inline-expansion.js";
import { exportCaseToTfs } from "./tfs-export.js";

function itemActions(index, total, extra = "") {
  return `<div class="item-actions">
    <a class="item-open" href="__OPEN__">Открыть${icon("external")}</a>
    ${extra}
    <button class="btn btn-icon" type="button" data-item-action="up" aria-label="Поднять выше" title="Поднять выше"${index === 0 ? " disabled" : ""}>${icon("arrow-up")}</button>
    <button class="btn btn-icon" type="button" data-item-action="down" aria-label="Опустить ниже" title="Опустить ниже"${index === total - 1 ? " disabled" : ""}>${icon("arrow-down")}</button>
    <button class="btn btn-icon btn-delete" type="button" data-item-action="remove" aria-label="Убрать элемент" title="Убрать">${icon("trash")}</button>
  </div>`;
}

function stepItemMarkup(item, index, total, state) {
  const step = item.step || { id: item.refId, title: "Шаг недоступен", description: "", body: "", expected: "" };
  const href = entityHref("step", item.refId, {
    type: "case",
    id: state.id,
    title: state.title || "Тест-кейс",
  });
  const variables = Array.from(new Set([...variableNames(step.body), ...variableNames(step.expected)]));
  const parts = `<div class="item-body step-parts">
    <div class="step-part">
      <div class="step-part-label">Действие</div>
      <div class="item-body-text">${step.body ? highlightVariables(step.body) : '<span class="muted">Не задано</span>'}</div>
    </div>
    <div class="step-part">
      <div class="step-part-label">Ожидаемое поведение</div>
      <div class="item-body-text">${step.expected ? highlightVariables(step.expected) : '<span class="muted">Не задано</span>'}</div>
    </div>
  </div>`;
  const description = step.description
    ? `<div class="item-body"><div class="item-desc">${esc(step.description)}</div></div>`
    : "";
  return `<article class="item-card" data-index="${index}" data-type="step">
    <button class="drag-handle" type="button" draggable="true" aria-label="Перетащить шаг" title="Перетащить">${icon("grip")}</button>
    <div class="item-content">
      <div class="item-kicker">
        <span class="item-index">${String(index + 1).padStart(2, "0")}</span>
        ${typeBadge("step")}
      </div>
      <h3 class="item-title"><a class="item-title-link" href="${href}">${esc(step.title)}</a></h3>
      ${description}
      ${parts}
      ${variableChips(variables, 5)}
    </div>
    ${itemActions(index, total).replace("__OPEN__", href)}
  </article>`;
}

function nestedItemMarkup(item, index, total, state, { expanded, steps, loading, busy, preview }) {
  const summary = normalizeCaseSummary(item.case);
  const href = entityHref("case", item.refId, {
    type: "case",
    id: state.id,
    title: state.title || "Тест-кейс",
  });
  const description = summary.description
    ? `<div class="item-body"><div class="item-desc">${esc(summary.description)}</div></div>`
    : `<div class="item-body"><span class="muted">Без описания.</span></div>`;
  return `<article class="item-card is-nested expandable-item-card${expanded ? " is-expanded" : ""}" data-index="${index}" data-type="case">
    <button class="drag-handle" type="button" draggable="true" aria-label="Перетащить вложенный тест-кейс" title="Перетащить">${icon("grip")}</button>
    <div class="item-content">
      <div class="item-kicker">
        <span class="item-index">${String(index + 1).padStart(2, "0")}</span>
        ${typeBadge("nested")}
      </div>
      <h3 class="item-title"><a class="item-title-link" href="${href}">${esc(summary.title)}</a></h3>
      ${description}
      <div class="item-counts">
        <span class="badge">${esc(entityCountText(summary))}</span>
      </div>
    </div>
    ${itemActions(index, total,
      inlineToggleMarkup({ expanded: expanded && !steps, loading, busy, controlsId: `case-item-preview-${index}` }) +
      inlineStepsMarkup({ expanded: steps, loading, busy, controlsId: `case-item-preview-${index}` })
    ).replace("__OPEN__", href)}
    ${preview}
  </article>`;
}

export async function renderCaseEditor(pageRoot, route, signal) {
  pageRoot.innerHTML = loadingMarkup("Загружаем тест-кейс…");
  let item;
  let availableSets;
  try {
    [item, availableSets] = await Promise.all([api.getCase(route.id, signal), api.listValueSets("", signal)]);
  } catch (failure) {
    if (failure?.name === "AbortError" || signal.aborted) return;
    const back = readBack(route.query, "case");
    renderLoadFailure(pageRoot, failure, back);
    return;
  }
  if (signal.aborted || !pageRoot.isConnected) return;

  const back = readBack(route.query, "case");
  const state = {
    id: item.id,
    title: item.title || "",
    description: item.description || "",
    vars: variablesToRows(item.variables),
    dedupeRepeated: item.dedupeRepeated === true,
    items: (item.items || []).map((entry) => entry.type === "case"
      ? { type: "case", refId: entry.refId, case: normalizeCaseSummary(entry.case) }
      : {
        type: "step",
        refId: entry.refId,
        step: {
          id: entry.step?.id || entry.refId,
          title: entry.step?.title || "Шаг недоступен",
          description: entry.step?.description || "",
          body: entry.step?.body || "",
          expected: entry.step?.expected || "",
        },
      }),
  };
  document.title = `${state.title || "Тест-кейс"} — flexycases`;

  pageRoot.innerHTML = `<div class="editor-page">
    ${editorHeader({ back, type: "case", label: "Тест-кейс", actions: `<button class="btn btn-secondary btn-sm" type="button" data-action="export-tfs">${icon("download")}Экспорт в TFS</button>` })}
    <div class="editor-grid">
      <div class="editor-main">
        <label class="sr-only" for="case-title">Название тест-кейса</label>
        <input class="title-input" id="case-title" data-title type="text" maxlength="200" autocomplete="off"
          placeholder="Название тест-кейса" value="${esc(state.title)}">
        <label class="sr-only" for="case-description">Описание тест-кейса</label>
        <textarea class="description-input" id="case-description" data-description maxlength="20000" rows="2"
          placeholder="Что проверяет этот сценарий? Например: успешный вход и переход в личный кабинет.">${esc(state.description)}</textarea>

        <section class="items-block" aria-label="Шаги тест-кейса">
          <div class="items-head">
            <div class="items-title">Шаги и вложенные кейсы <span class="count-pill" data-items-count>0</span></div>
            <span class="items-hint">Порядок меняется перетаскиванием или стрелками</span>
          </div>
          <div class="item-list" data-items></div>
          <div class="add-row">
            <button class="add-action" type="button" data-action="add-step">
              <span class="add-action-icon">${icon("plus")}</span>
              <span><strong>Добавить шаг</strong><span>Найти в библиотеке или создать</span></span>
            </button>
            <button class="add-action is-nested" type="button" data-action="add-case">
              <span class="add-action-icon">${icon("layers")}</span>
              <span><strong>Вложить тест-кейс</strong><span>Сценарий раскроется как шаг</span></span>
            </button>
          </div>
        </section>
      </div>

      <aside class="editor-aside">
        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">${icon("braces")}Переменные тест-кейса</h3></div>
          <p class="panel-note">Подставляются в шаги как <span class="mono">{{имя}}</span>. Значение кейса перекрывает сьют и план.</p>
          <div class="priority-chain" aria-label="Приоритет переменных">
            <span class="priority-pill">план</span><span class="priority-arrow">→</span>
            <span class="priority-pill">сьют</span><span class="priority-arrow">→</span>
            <span class="priority-pill is-strong">кейс</span>
          </div>
          <div data-variables-mount></div>
          <div class="panel-divider"></div>
          <div class="case-repeat-setting">
            <label class="switch-row" for="case-dedupe-repeated">
              <input id="case-dedupe-repeated" type="checkbox" data-dedupe-repeated${state.dedupeRepeated ? " checked" : ""}>
              <span class="switch-track" aria-hidden="true"><span class="switch-thumb"></span></span>
              <span class="switch-copy">
                <strong>Не дублировать общие шаги и кейсы</strong>
                <span>Если один и тот же шаг или вложенный кейс встречается в разных ветках, показывать только первое вхождение.</span>
              </span>
            </label>
          </div>
          <div class="panel-divider"></div>
          <p class="panel-footnote">ID кейса: <span class="mono">${esc(state.id)}</span></p>
        </section>
        <section class="danger-zone">
          <div class="panel-head"><h3 class="panel-title">${icon("alert")}Удаление</h3></div>
          <p class="panel-note">Кейс нельзя удалить, пока он используется в другом кейсе, сьюте или плане.</p>
          <button class="btn btn-danger btn-block" type="button" data-action="delete">${icon("trash")}Удалить тест-кейс</button>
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
  const dedupeInput = pageRoot.querySelector("[data-dedupe-repeated]");

  async function save() {
    const title = state.title.trim();
    if (!title) throw new Error("Укажите название тест-кейса");
    const { variables, errors } = variablesFromRows(state.vars);
    if (errors.length > 0) throw new Error(errors[0].message);
    await api.updateCase(state.id, {
      title,
      description: state.description,
      variables,
      dedupeRepeated: state.dedupeRepeated,
      items: state.items.map((entry) => ({ type: entry.type, refId: entry.refId })),
    });
  }

  const applySaveStatus = createSaveStatus(saveButton);
  const saver = createSaver(save, applySaveStatus);
  applySaveStatus("saved");
  bindSaveStatus(saveButton, saver);
  session.currentSaver = saver;

  const inline = createInlineExpansion({
    fetchData: () => api.renderCase(state.id),
    buildCache: (rendered) => {
      const byId = new Map();
      for (const item of rendered.items || []) {
        if (item.type === "case" && item.case) byId.set(item.case.id, item.case);
      }
      return new Map(state.items
        .map((entry, index) => entry.type === "case" ? [index, byId.get(entry.refId)] : null)
        .filter(Boolean));
    },
    flush: () => saver.flush(),
    onChange: () => renderItems(),
    onError: (failure) => showToast(failure?.message || "Не удалось раскрыть вложенный кейс", {
      type: "error",
      details: failure?.details || [],
    }),
  });

  dedupeInput.addEventListener("change", () => {
    state.dedupeRepeated = dedupeInput.checked;
    inline.invalidate();
    renderItems();
    saver.markDirty();
  });

  function renderItems() {
    if (state.items.length === 0) {
      itemsList.innerHTML = `<div class="items-empty">
        <span class="empty-icon is-teal">${icon("layers")}</span>
        <p>Соберите сценарий из переиспользуемых шагов или вложите готовый тест-кейс. Быстрый поиск откроется по кнопкам ниже.</p>
      </div>`;
    } else {
      itemsList.innerHTML = state.items.map((entry, index) => {
        if (entry.type !== "case") {
          return stepItemMarkup(entry, index, state.items.length, state);
        }
        const expanded = inline.isExpanded(index);
        const steps = inline.isSteps(index);
        const loading = inline.isLoading(index);
        const preview = expanded
          ? inlineCasePanelMarkup({
            id: `case-item-preview-${index}`,
            title: steps ? "Шаги" : "Содержимое вложенного кейса",
            iconName: steps ? "step" : "case",
            renderedCase: inline.get(index),
            steps,
            loading,
            stale: inline.isStale(),
            busy: inline.isBusy(),
            number: index + 1,
            caseHref: (nestedCase) => entityHref("case", nestedCase.id, {
              type: "case",
              id: state.id,
              title: state.title || "Тест-кейс",
            }),
          })
          : "";
        return nestedItemMarkup(entry, index, state.items.length, state, { expanded, steps, loading, busy: inline.isBusy(), preview });
      }).join("");
    }
    itemsCount.textContent = String(state.items.length);
  }

  function addItem(entry) {
    inline.invalidate();
    state.items.push(entry);
    renderItems();
    saver.markDirty();
    window.requestAnimationFrame(() => {
      itemsList.lastElementChild?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
  }

  function openStepPalette() {
    openPalette({
      title: "Добавить шаг",
      collections: ["steps"],
      allowCreate: "steps",
      onCreate: (title) => api.createStep({ title, description: "", body: "", expected: "" }),
      onChoose: (step) => {
        addItem({
          type: "step",
          refId: step.id,
          step: {
            id: step.id,
            title: step.title,
            description: step.description || "",
            body: step.body || "",
            expected: step.expected || "",
          },
        });
      },
    });
  }

  function openCasePalette() {
    openPalette({
      title: "Вложить тест-кейс",
      collections: ["cases"],
      allowCreate: "cases",
      onCreate: (title) => api.createCase({ title, description: "", variables: {}, items: [] }),
      onChoose: (createdCase) => {
        addItem({ type: "case", refId: createdCase.id, case: normalizeCaseSummary(createdCase) });
      },
    });
  }

  titleInput.addEventListener("input", () => {
    state.title = titleInput.value;
    document.title = `${state.title.trim() || "Тест-кейс"} — flexycases`;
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
    state.items = reorderArray(state.items, from, target, before);
    renderItems();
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
      state.items = reorderArray(state.items, index, index - 1, true);
    } else if (action === "down" && index < state.items.length - 1) {
      state.items = reorderArray(state.items, index, index + 1, false);
    } else if (action === "remove") {
      state.items.splice(index, 1);
    } else {
      return;
    }
    renderItems();
    saver.markDirty();
  });

  async function exportCurrentCase() {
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
      const exported = await exportCaseToTfs(state.id, state.title);
      if (exported) showToast("CSV для TFS скачан");
    } catch (failure) {
      showToast(failure?.message || "Не удалось экспортировать тест-кейс", {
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
    const action = actionNode.dataset.action;
    if (action === "export-tfs") {
      void exportCurrentCase();
    } else if (action === "add-step") {
      openStepPalette();
    } else if (action === "add-case") {
      openCasePalette();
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
      title: "Удалить тест-кейс?",
      message: `Кейс «${state.title.trim() || "Без названия"}» исчезнет из библиотеки. Шаги и вложенные кейсы останутся на месте.`,
      confirmLabel: "Удалить",
      danger: true,
      iconName: "trash",
    });
    if (!confirmed) return;
    try {
      await api.deleteCase(state.id);
    } catch (failure) {
      showToast(failure?.message || "Не удалось удалить тест-кейс", {
        type: "error",
        details: failure?.details || [],
      });
      return;
    }
    saver.dispose();
    session.currentSaver = null;
    showToast("Тест-кейс удалён");
    navigate("#/cases");
  });

  renderItems();
}
