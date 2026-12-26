/**
 * Test plan editor. A plan is an ordered mix of suite references and direct
 * test case references, plus the lowest-priority variable scope. Expanding an
 * entry shows its resolved content inline, without leaving the editor.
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
  normalizeSuiteSummary,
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
import { previewCaseMarkup, previewSuiteMarkup, stepsListMarkup } from "./plan-content.js";
import { inlineStepsMarkup, inlineToggleMarkup } from "./inline-expansion.js";

function planEntryMarkup(entry, index, total, state, { expanded, steps, loading, busy, preview }) {
  const controlsId = `plan-entry-preview-${index}`;
  const toggle = inlineToggleMarkup({ expanded: expanded && !steps, loading, busy, controlsId });
  const stepsToggle = inlineStepsMarkup({ expanded: steps, loading, busy, controlsId });

  if (entry.type === "suite") {
    const summary = normalizeSuiteSummary(entry.suite);
    const href = entityHref("suite", entry.refId, {
      type: "plan",
      id: state.id,
      title: state.title || "Тест-план",
    });
    return `<article class="item-card expandable-item-card${expanded ? " is-expanded" : ""}" data-index="${index}" data-type="suite">
      <button class="drag-handle" type="button" draggable="true" aria-label="Перетащить тест-сьют" title="Перетащить">${icon("grip")}</button>
      <div class="item-content">
        <div class="item-kicker">
          <span class="item-index">${String(index + 1).padStart(2, "0")}</span>
          ${typeBadge("suite")}
        </div>
        <h3 class="item-title"><a class="item-title-link" href="${esc(href)}">${esc(summary.title)}</a></h3>
        ${summary.description ? `<div class="item-body"><div class="item-desc">${esc(summary.description)}</div></div>` : ""}
        <div class="item-counts">
          <span class="badge">${summary.caseCount} ${plural(summary.caseCount, ["кейс", "кейса", "кейсов"])}</span>
          <span class="badge">раскрывается здесь</span>
        </div>
      </div>
      <div class="item-actions">
        <a class="item-open" href="${esc(href)}">Открыть${icon("external")}</a>
        ${toggle}
        ${stepsToggle}
        <button class="btn btn-icon" type="button" data-item-action="up" aria-label="Поднять выше" title="Поднять выше"${index === 0 ? " disabled" : ""}>${icon("arrow-up")}</button>
        <button class="btn btn-icon" type="button" data-item-action="down" aria-label="Опустить ниже" title="Опустить ниже"${index === total - 1 ? " disabled" : ""}>${icon("arrow-down")}</button>
        <button class="btn btn-icon btn-delete" type="button" data-item-action="remove" aria-label="Убрать тест-сьют" title="Убрать">${icon("trash")}</button>
      </div>
      ${preview}
    </article>`;
  }
  const summary = normalizeCaseSummary(entry.case);
  const href = entityHref("case", entry.refId, {
    type: "plan",
    id: state.id,
    title: state.title || "Тест-план",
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
      ${toggle}
      ${stepsToggle}
      <button class="btn btn-icon" type="button" data-item-action="up" aria-label="Поднять выше" title="Поднять выше"${index === 0 ? " disabled" : ""}>${icon("arrow-up")}</button>
      <button class="btn btn-icon" type="button" data-item-action="down" aria-label="Опустить ниже" title="Опустить ниже"${index === total - 1 ? " disabled" : ""}>${icon("arrow-down")}</button>
      <button class="btn btn-icon btn-delete" type="button" data-item-action="remove" aria-label="Убрать тест-кейс" title="Убрать">${icon("trash")}</button>
    </div>
    ${preview}
  </article>`;
}

function planCaseHref(testCase, state) {
  return entityHref("case", testCase.id, {
    type: "plan",
    id: state.id,
    title: state.title || "Тест-план",
  });
}

function inlinePreviewMarkup(entry, index, { expanded, steps, loading, stale, busy, cases, state }) {
  if (!expanded) return "";
  const staleMarkup = stale && !loading
    ? `<span class="entry-inline-stale">${icon("info")}Переменные изменились</span>
       <button class="entry-inline-refresh" type="button" data-inline-action="refresh"${busy ? " disabled" : ""}>${icon("refresh")}Обновить</button>`
    : "";
  const stepsHead = steps
    ? `<div class="entry-inline-head"><span class="entry-inline-title">${icon("step")}Шаги</span>${staleMarkup}</div>`
    : "";
  const fullStale = !steps && staleMarkup && !loading
    ? `<div class="entry-inline-head">${staleMarkup}</div>`
    : "";
  const nestedCaseHref = (nested) => planCaseHref(nested, state);

  let body = "";
  if (loading) {
    body = `<div class="entry-inline-loading"><span class="spinner"></span>Собираем шаги и подставленные переменные…</div>`;
  } else if (steps) {
    body = stepsListMarkup(cases);
  } else if (entry.type === "suite") {
    body = cases.length > 0
      ? `${fullStale}${previewSuiteMarkup({
        suite: entry.suite || { id: entry.refId, title: "Тест-сьют" },
        cases: cases.map((testCase) => ({ testCase, number: testCase.planNumber || 1 })),
      }, {
        open: true,
        casesOpen: true,
        caseHref: (testCase) => planCaseHref(testCase, state),
        nestedCaseHref,
        collapsible: false,
      })}`
      : `<div class="entry-inline-empty">В сьюте пока нет тест-кейсов.</div>`;
  } else if (cases.length > 0) {
    body = `${fullStale}${cases.map((testCase) => previewCaseMarkup(testCase, testCase.planNumber || 1, {
      open: true,
      nestedCaseHref,
      collapsible: false,
    })).join("")}`;
  } else {
    body = `<div class="entry-inline-empty">Не удалось получить содержимое тест-кейса.</div>`;
  }

  return `<div class="entry-inline" id="plan-entry-preview-${index}">${stepsHead}${body}</div>`;
}

function expandedCaseCount(entries) {
  return entries.reduce((total, entry) => total + (entry.type === "suite"
    ? Number(entry.suite?.caseCount || 0)
    : 1), 0);
}

export async function renderPlanEditor(pageRoot, route, signal) {
  pageRoot.innerHTML = loadingMarkup("Загружаем тест-план…");
  let plan;
  let availableSets;
  try {
    [plan, availableSets] = await Promise.all([api.getPlan(route.id, signal), api.listValueSets("", signal)]);
  } catch (failure) {
    if (failure?.name === "AbortError" || signal.aborted) return;
    renderLoadFailure(pageRoot, failure, readBack(route.query, "plan"));
    return;
  }
  if (signal.aborted || !pageRoot.isConnected) return;

  const back = readBack(route.query, "plan");
  const state = {
    id: plan.id,
    title: plan.title || "",
    description: plan.description || "",
    vars: variablesToRows(plan.variables),
    entries: (plan.entries || []).map((entry) => entry.type === "suite"
      ? { type: "suite", refId: entry.refId, suite: normalizeSuiteSummary(entry.suite) }
      : { type: "case", refId: entry.refId, case: normalizeCaseSummary(entry.case) }),
  };
  document.title = `${state.title || "Тест-план"} — flexycases`;

  const previewHref = `#/plans/${encodeURIComponent(state.id)}/preview`;
  pageRoot.innerHTML = `<div class="editor-page">
    ${editorHeader({
      back,
      type: "plan",
      label: "Тест-план",
      actions: `<a class="btn btn-secondary btn-sm" href="${esc(previewHref)}">${icon("eye")}Предпросмотр</a>`,
    })}
    <div class="editor-grid">
      <div class="editor-main">
        <label class="sr-only" for="plan-title">Название тест-плана</label>
        <input class="title-input" id="plan-title" data-title type="text" maxlength="200" autocomplete="off"
          placeholder="Название тест-плана" value="${esc(state.title)}">
        <label class="sr-only" for="plan-description">Описание тест-плана</label>
        <textarea class="description-input" id="plan-description" data-description maxlength="20000" rows="2"
          placeholder="Что проверяет план? Например: регресс оформления заказа перед релизом.">${esc(state.description)}</textarea>

        <section class="items-block" aria-label="План выполнения">
          <div class="items-head">
            <div class="items-title">План выполнения <span class="count-pill" data-items-count>0</span></div>
            <span class="items-hint" data-case-count></span>
          </div>
          <div class="item-list" data-items></div>
          <div class="add-row">
            <button class="add-action is-suite" type="button" data-action="add-suite">
              <span class="add-action-icon">${icon("plus")}</span>
              <span><strong>Добавить тест-сьют</strong><span>Все его кейсы раскроются по порядку</span></span>
            </button>
            <button class="add-action is-nested" type="button" data-action="add-case">
              <span class="add-action-icon">${icon("layers")}</span>
              <span><strong>Добавить тест-кейс</strong><span>Один сценарий вне сьюта</span></span>
            </button>
          </div>
        </section>
      </div>

      <aside class="editor-aside">
        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">${icon("braces")}Переменные плана</h3></div>
          <p class="panel-note">Самый низкий приоритет. Их перекрывают переменные сьюта, кейса и вложенных кейсов.</p>
          <div class="priority-chain" aria-label="Приоритет переменных">
            <span class="priority-pill is-strong">план</span><span class="priority-arrow">→</span>
            <span class="priority-pill">сьют</span><span class="priority-arrow">→</span>
            <span class="priority-pill">кейс</span>
          </div>
          <div data-variables-mount></div>
          <div class="panel-divider"></div>
          <p class="panel-footnote">ID плана: <span class="mono">${esc(state.id)}</span></p>
        </section>

        <section class="danger-zone">
          <div class="panel-head"><h3 class="panel-title">${icon("alert")}Удаление</h3></div>
          <p class="panel-note">План можно удалить в любой момент. Шаги, кейсы и сьюты останутся в библиотеке.</p>
          <button class="btn btn-danger btn-block" type="button" data-action="delete">${icon("trash")}Удалить тест-план</button>
        </section>
      </aside>
    </div>
  </div>`;

  const titleInput = pageRoot.querySelector("[data-title]");
  const descriptionInput = pageRoot.querySelector("[data-description]");
  const itemsList = pageRoot.querySelector("[data-items]");
  const itemsCount = pageRoot.querySelector("[data-items-count]");
  const caseCountNode = pageRoot.querySelector("[data-case-count]");
  const saveButton = pageRoot.querySelector("[data-save-state]");
  const deleteButton = pageRoot.querySelector('[data-action="delete"]');

  async function save() {
    const title = state.title.trim();
    if (!title) throw new Error("Укажите название тест-плана");
    const { variables, errors } = variablesFromRows(state.vars);
    if (errors.length > 0) throw new Error(errors[0].message);
    await api.updatePlan(state.id, {
      title,
      description: state.description,
      variables,
      entries: state.entries.map((entry) => ({ type: entry.type, refId: entry.refId })),
    });
  }

  const applySaveStatus = createSaveStatus(saveButton);
  const saver = createSaver(save, applySaveStatus);
  applySaveStatus("saved");
  bindSaveStatus(saveButton, saver);
  session.currentSaver = saver;

  // Inline preview state. Only one render request runs at a time; structural
  // edits invalidate both the request and all open previews.
  const expandedEntries = new Set();
  const stepsEntries = new Set();
  let inlineCases = new Map();
  let inlineLoaded = false;
  let inlineStale = false;
  let inlineVersion = 0;
  let inlineBusy = false;
  let inlinePendingIndex = null;
  let inlineRequest = 0;
  let staleRenderTimer = null;

  function invalidateInline() {
    inlineRequest += 1;
    window.clearTimeout(staleRenderTimer);
    staleRenderTimer = null;
    expandedEntries.clear();
    stepsEntries.clear();
    inlineCases = new Map();
    inlineLoaded = false;
    inlineStale = false;
    inlineVersion += 1;
    inlinePendingIndex = null;
  }

  function markInlineStale() {
    inlineVersion += 1;
    inlineStale = true;
    if (expandedEntries.size === 0) return;
    window.clearTimeout(staleRenderTimer);
    staleRenderTimer = window.setTimeout(() => {
      staleRenderTimer = null;
      if (expandedEntries.size > 0) renderEntries();
    }, 160);
  }

  async function fetchInlineData() {
    const request = ++inlineRequest;
    const versionAtStart = inlineVersion;
    const priorStale = inlineStale;
    inlineStale = false;
    try {
      const rendered = await api.renderPlan(state.id);
      if (request !== inlineRequest) return false;
      const next = new Map();
      rendered.cases.forEach((testCase, caseIndex) => {
        testCase.planNumber = caseIndex + 1;
        if (!Number.isInteger(testCase.entryIndex)) return;
        if (!next.has(testCase.entryIndex)) next.set(testCase.entryIndex, []);
        next.get(testCase.entryIndex).push(testCase);
      });
      inlineCases = next;
      inlineLoaded = true;
      inlineStale = inlineVersion !== versionAtStart;
      return true;
    } catch (failure) {
      if (request === inlineRequest) inlineStale = priorStale || inlineVersion !== versionAtStart;
      throw failure;
    }
  }

  async function ensureInlineData() {
    if (inlineLoaded && !inlineStale) return true;
    return fetchInlineData();
  }

  async function refreshInline() {
    if (inlineBusy) return;
    try {
      await saver.flush();
    } catch (failure) {
      showToast(failure?.message || "Не удалось сохранить изменения", { type: "error" });
      return;
    }
    inlineBusy = true;
    inlinePendingIndex = null;
    renderEntries();
    try {
      await ensureInlineData();
    } catch (failure) {
      showToast(failure?.message || "Не удалось обновить содержимое плана", {
        type: "error",
        details: failure?.details || [],
      });
    } finally {
      inlineBusy = false;
      renderEntries();
    }
  }

  async function toggleInline(index, mode = "full") {
    if (inlineBusy) return;
    if (expandedEntries.has(index)) {
      const currentMode = stepsEntries.has(index) ? "steps" : "full";
      if (currentMode === mode) {
        expandedEntries.delete(index);
        stepsEntries.delete(index);
      } else if (mode === "steps") {
        stepsEntries.add(index);
      } else {
        stepsEntries.delete(index);
      }
      renderEntries();
      return;
    }
    try {
      await saver.flush();
    } catch (failure) {
      showToast(failure?.message || "Не удалось сохранить изменения", { type: "error" });
      return;
    }
    inlineBusy = true;
    inlinePendingIndex = index;
    expandedEntries.add(index);
    if (mode === "steps") stepsEntries.add(index);
    else stepsEntries.delete(index);
    renderEntries();
    try {
      const ok = await ensureInlineData();
      if (!ok) {
        expandedEntries.delete(index);
        stepsEntries.delete(index);
      }
    } catch (failure) {
      expandedEntries.delete(index);
      stepsEntries.delete(index);
      showToast(failure?.message || "Не удалось раскрыть содержимое", {
        type: "error",
        details: failure?.details || [],
      });
    } finally {
      inlineBusy = false;
      inlinePendingIndex = null;
      renderEntries();
    }
  }

  function renderEntries() {
    if (state.entries.length === 0) {
      itemsList.innerHTML = `<div class="items-empty">
        <span class="empty-icon is-blue">${icon("plan")}</span>
        <p>Соберите план из тест-сьютов и отдельных тест-кейсов. Порядок элементов станет порядком выполнения.</p>
      </div>`;
    } else {
      itemsList.innerHTML = state.entries.map((entry, index) => {
        const expanded = expandedEntries.has(index);
        const steps = stepsEntries.has(index);
        const loading = inlineBusy && inlinePendingIndex === index;
        const preview = inlinePreviewMarkup(entry, index, {
          expanded,
          steps,
          loading,
          stale: inlineStale,
          busy: inlineBusy,
          cases: inlineCases.get(index) || [],
          state,
        });
        return planEntryMarkup(entry, index, state.entries.length, state, {
          expanded,
          steps,
          loading,
          busy: inlineBusy,
          preview,
        });
      }).join("");
    }
    const cases = expandedCaseCount(state.entries);
    itemsCount.textContent = String(state.entries.length);
    caseCountNode.textContent = `${cases} ${plural(cases, ["кейс", "кейса", "кейсов"])} в плане`;
  }

  titleInput.addEventListener("input", () => {
    state.title = titleInput.value;
    document.title = `${state.title.trim() || "Тест-план"} — flexycases`;
    saver.markDirty();
  });
  descriptionInput.addEventListener("input", () => {
    state.description = descriptionInput.value;
    saver.markDirty();
  });

  mountVariablesPanel(pageRoot.querySelector("[data-variables-mount]"), state.vars, () => {
    markInlineStale();
    saver.markDirty();
  }, { valueSets: availableSets });

  attachDragSort(itemsList, (from, target, before) => {
    invalidateInline();
    state.entries = reorderArray(state.entries, from, target, before);
    renderEntries();
    saver.markDirty();
  });

  itemsList.addEventListener("click", (event) => {
    const refreshButton = event.target.closest('[data-inline-action="refresh"]');
    if (refreshButton) {
      void refreshInline();
      return;
    }

    const button = event.target.closest("[data-item-action]");
    if (!button) return;
    const card = button.closest(".item-card");
    if (!card) return;
    const index = Number(card.dataset.index);
    const action = button.dataset.itemAction;

    if (action === "toggle" || action === "steps") {
      void toggleInline(index, action === "steps" ? "steps" : "full");
      return;
    }
    if (action === "up" && index > 0) {
      invalidateInline();
      state.entries = reorderArray(state.entries, index, index - 1, true);
    } else if (action === "down" && index < state.entries.length - 1) {
      invalidateInline();
      state.entries = reorderArray(state.entries, index, index + 1, false);
    } else if (action === "remove") {
      invalidateInline();
      state.entries.splice(index, 1);
    } else {
      return;
    }
    renderEntries();
    saver.markDirty();
  });

  pageRoot.addEventListener("click", (event) => {
    const actionNode = event.target.closest("[data-action]");
    if (!actionNode) return;
    if (actionNode.dataset.action === "add-suite") {
      openPalette({
        title: "Добавить тест-сьют в план",
        collections: ["suites"],
        allowCreate: "suites",
        onCreate: (title) => api.createSuite({ title, description: "", variables: {}, caseIds: [] }),
        onChoose: (createdSuite) => {
          invalidateInline();
          state.entries.push({ type: "suite", refId: createdSuite.id, suite: normalizeSuiteSummary(createdSuite) });
          renderEntries();
          saver.markDirty();
          window.requestAnimationFrame(() => itemsList.lastElementChild?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
        },
      });
    } else if (actionNode.dataset.action === "add-case") {
      openPalette({
        title: "Добавить тест-кейс в план",
        collections: ["cases"],
        allowCreate: "cases",
        onCreate: (title) => api.createCase({ title, description: "", variables: {}, items: [] }),
        onChoose: (createdCase) => {
          invalidateInline();
          state.entries.push({ type: "case", refId: createdCase.id, case: normalizeCaseSummary(createdCase) });
          renderEntries();
          saver.markDirty();
          window.requestAnimationFrame(() => itemsList.lastElementChild?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
        },
      });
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
      title: "Удалить тест-план?",
      message: `План «${state.title.trim() || "Без названия"}» будет удалён. Шаги, кейсы и сьюты останутся в библиотеке.`,
      confirmLabel: "Удалить",
      danger: true,
      iconName: "trash",
    });
    if (!confirmed) return;
    try {
      await api.deletePlan(state.id);
    } catch (failure) {
      showToast(failure?.message || "Не удалось удалить тест-план", {
        type: "error",
        details: failure?.details || [],
      });
      return;
    }
    saver.dispose();
    session.currentSaver = null;
    showToast("Тест-план удалён");
    navigate("#/plans");
  });

  renderEntries();
}
