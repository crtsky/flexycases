/**
 * Application shell: dashboard, library lists, hash router, global shortcuts
 * and the "create entity" dialog.
 */

import { api } from "./api.js";
import { session } from "./session.js";
import { entityHref, navigate, parseHash, routeTitle, setActiveNav } from "./routes.js";
import { renderCaseEditor } from "./editor-case.js";
import { renderStepEditor } from "./editor-step.js";
import { renderSuiteEditor } from "./editor-suite.js";
import { renderPlanEditor } from "./editor-plan.js";
import { renderPlanPreview } from "./plan-preview.js";
import { renderValueSetEditor } from "./editor-value-set.js";
import { renderSettingsPage } from "./settings-page.js";
import { renderDocsPage } from "./docs-page.js";
import { openValueSetCreateDialog } from "./value-set-picker.js";
import {
  emptyState,
  esc,
  excerpt,
  formatDateTime,
  highlightVariables,
  icon,
  openPalette,
  pageError,
  plural,
  promptDialog,
  showToast,
  timeAgo,
  typeBadge,
  typeMeta,
  variableChips,
  variableNames,
} from "./ui.js";
import { loadingMarkup, renderLoadFailure } from "./components.js";
import { initTheme } from "./theme.js";

const appRoot = document.getElementById("app");
let pageController = null;
let lastRenderedHash = "";
let routerQueue = Promise.resolve();

// ---------------------------------------------------------------------------
// Create dialog
// ---------------------------------------------------------------------------

const CREATE_CONFIG = {
  step: {
    title: "Новый шаг",
    label: "Название шага",
    placeholder: "Например, Войти в личный кабинет",
    iconName: "step",
    confirmLabel: "Создать шаг",
    submit: (title) => api.createStep({ title, description: "", body: "", expected: "" }),
    href: (created) => entityHref("step", created.id),
  },
  case: {
    title: "Новый тест-кейс",
    label: "Название тест-кейса",
    placeholder: "Например, Оформление заказа",
    iconName: "case",
    confirmLabel: "Создать тест-кейс",
    submit: (title) => api.createCase({ title, description: "", variables: {}, items: [] }),
    href: (created) => entityHref("case", created.id),
  },
  suite: {
    title: "Новый тест-сьют",
    label: "Название тест-сьюта",
    placeholder: "Например, Смоук авторизации",
    iconName: "suite",
    confirmLabel: "Создать тест-сьют",
    submit: (title) => api.createSuite({ title, description: "", variables: {}, caseIds: [] }),
    href: (created) => entityHref("suite", created.id),
  },
  plan: {
    title: "Новый тест-план",
    label: "Название тест-плана",
    placeholder: "Например, Регресс перед релизом",
    iconName: "plan",
    confirmLabel: "Создать тест-план",
    submit: (title) => api.createPlan({ title, description: "", variables: {}, entries: [] }),
    href: (created) => entityHref("plan", created.id),
  },
};

async function openCreateEntity(kind) {
  if (kind === "valueSet") {
    const created = await openValueSetCreateDialog();
    if (created) navigate(entityHref("valueSet", created.id));
    return;
  }
  const config = CREATE_CONFIG[kind];
  if (!config) return;
  const created = await promptDialog({
    title: config.title,
    label: config.label,
    placeholder: config.placeholder,
    iconName: config.iconName,
    confirmLabel: config.confirmLabel,
    onSubmit: config.submit,
  });
  if (created && typeof created === "object") navigate(config.href(created));
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

function pluralText(count, forms) {
  return `${count} ${plural(count, forms)}`;
}

function recentCaseMarkup(item) {
  return `<a class="recent-item" href="${esc(entityHref("case", item.id))}">
    <span class="recent-icon is-case">${icon("case")}</span>
    <span>
      <span class="recent-title">${esc(item.title)}</span>
      <span class="recent-meta">
        <span>${pluralText(item.stepCount, ["шаг", "шага", "шагов"])}</span>
        <span>${pluralText(item.nestedCount, ["вложенный кейс", "вложенных кейса", "вложенных кейсов"])}</span>
        <span title="${esc(formatDateTime(item.updatedAt))}">${esc(timeAgo(item.updatedAt))}</span>
      </span>
    </span>
    <span class="recent-arrow">${icon("arrow-right")}</span>
  </a>`;
}

function recentPlanMarkup(item) {
  return `<a class="recent-item" href="${esc(entityHref("plan", item.id))}">
    <span class="recent-icon is-plan">${icon("plan")}</span>
    <span>
      <span class="recent-title">${esc(item.title)}</span>
      <span class="recent-meta">
        <span>${pluralText(item.entryCount, ["элемент", "элемента", "элементов"])}</span>
        <span>${pluralText(item.caseCount, ["кейс", "кейса", "кейсов"])}</span>
        <span title="${esc(formatDateTime(item.updatedAt))}">${esc(timeAgo(item.updatedAt))}</span>
      </span>
    </span>
    <span class="recent-arrow">${icon("arrow-right")}</span>
  </a>`;
}

function statsMarkup(stats) {
  const cards = [
    { href: "#/steps", iconName: "step", iconClass: "", value: stats.steps, label: "Шагов в библиотеке" },
    { href: "#/cases", iconName: "case", iconClass: "is-case", value: stats.cases, label: "Тест-кейсов" },
    { href: "#/suites", iconName: "suite", iconClass: "is-suite", value: stats.suites, label: "Тест-сьютов" },
    { href: "#/plans", iconName: "plan", iconClass: "is-plan", value: stats.plans, label: "Тест-планов" },
  ];
  return cards.map((card) => `<a class="stat-card" href="${card.href}">
    <span class="stat-icon ${card.iconClass}">${icon(card.iconName)}</span>
    <span><span class="stat-value">${card.value}</span><span class="stat-label">${card.label}</span></span>
  </a>`).join("");
}

async function renderDashboard(pageRoot, signal) {
  pageRoot.innerHTML = loadingMarkup("Собираем обзор…");
  let stats;
  let cases;
  let plans;
  try {
    [stats, cases, plans] = await Promise.all([
      api.stats(signal),
      api.listCases("", signal),
      api.listPlans("", signal),
    ]);
  } catch (failure) {
    if (failure?.name === "AbortError" || signal.aborted) return;
    renderLoadFailure(pageRoot, failure, { href: "#/", label: "На главную" });
    return;
  }
  if (signal.aborted || !pageRoot.isConnected) return;

  const caseItems = cases.slice(0, 4);
  const planItems = plans.slice(0, 4);

  pageRoot.innerHTML = `<div class="page dashboard">
    <section class="hero">
      <div class="hero-copy">
        <div class="eyebrow">Библиотека тестирования</div>
        <h1 class="hero-title">Шаг атомарный.<br><span>Используй где угодно.</span></h1>
        <p class="hero-text">Опишите атомарный шаг — действие и ожидаемое поведение — и собирайте из него тест-кейсы, вкладывайте сценарии друг в друга и объединяйте в планы. Переменные подружатся сами — по приоритету кейса, сьюта и плана.</p>
        <div class="hero-actions">
          <button class="btn btn-lime" type="button" data-action="new-case">${icon("plus")}Создать тест-кейс</button>
          <a class="btn btn-ghost" href="#/steps">${icon("step")}Открыть шаги</a>
        </div>
      </div>
      <div class="hero-art" aria-hidden="true">
        <div class="art-stack">
          <span class="art-badge">SHARED STEP</span>
          <div class="art-line art-line-a"></div>
          <div class="art-line art-line-b"></div>
          <div class="art-card art-card-a">
            <div class="art-card-top"><span>Шаг</span><span>01</span></div>
            <div class="art-card-title">Открыть корзину</div>
            <div class="art-card-body">Один шаг — во всех сценариях</div>
          </div>
          <div class="art-card art-card-b">
            <div class="art-card-top"><span>Переменная</span><span>{{env}}</span></div>
            <div class="art-card-title">checkout</div>
            <div class="art-card-body">Значение приходит из кейса</div>
          </div>
          <div class="art-card art-card-c">
            <div class="art-card-top"><span>Вложено</span><span>↳</span></div>
            <div class="art-card-title">Оплата заказа</div>
            <div class="art-card-body">Кейс раскрывается в плане</div>
          </div>
        </div>
      </div>
    </section>

    <section class="dash-section dash-tips">
      <div class="section-head">
        <div>
          <h2 class="section-title">Как это работает</h2>
          <p class="section-subtitle">Три идеи, на которых держится flexycases.</p>
        </div>
      </div>
      <div class="tips-list">
        <div class="tip">
          <span class="tip-index">01</span>
          <div><strong>Шаг атомарный</strong><p>Одно действие и одно ожидаемое поведение. Опишите шаг в библиотеке, находите его быстрым поиском и добавляйте в любой сценарий — изменение подхватят все кейсы.</p></div>
        </div>
        <div class="tip">
          <span class="tip-index">02</span>
          <div><strong>Кейс внутри кейса</strong><p>Вложите готовый сценарий как элемент другого кейса. В плане он раскроется на месте и сохранит порядок шагов.</p></div>
        </div>
        <div class="tip">
          <span class="tip-index">03</span>
          <div><strong>Переменные по приоритету</strong><p>План → сьют → кейс. Значение кейса перекрывает остальные, а вложенный кейс может перекрыть значения родителя.</p></div>
        </div>
      </div>
    </section>

    <section class="stats-grid" aria-label="Сводка библиотеки">
      ${statsMarkup(stats)}
    </section>

    <div class="dash-grid">
      <section class="dash-section">
        <div class="section-head">
          <div>
            <h2 class="section-title">Недавние тест-кейсы</h2>
            <p class="section-subtitle">Продолжите работу с последнего сценария.</p>
          </div>
          <a class="section-link" href="#/cases">Все кейсы${icon("arrow-right")}</a>
        </div>
        ${caseItems.length > 0
          ? `<div class="recent-list">${caseItems.map(recentCaseMarkup).join("")}</div>`
          : `<div class="recent-empty">Кейсов пока нет. <button class="section-link" type="button" data-action="new-case">Создать первый тест-кейс</button></div>`}
      </section>

      <section class="dash-section">
        <div class="section-head">
          <div>
            <h2 class="section-title">Тест-планы</h2>
            <p class="section-subtitle">Сценарии, собранные в порядок выполнения.</p>
          </div>
          <a class="section-link" href="#/plans">Все планы${icon("arrow-right")}</a>
        </div>
        ${planItems.length > 0
          ? `<div class="recent-list">${planItems.map(recentPlanMarkup).join("")}</div>`
          : `<div class="recent-empty">Планов пока нет. <button class="section-link" type="button" data-action="new-plan">Создать первый тест-план</button></div>`}
      </section>
    </div>

  </div>`;

  pageRoot.addEventListener("click", (event) => {
    const actionNode = event.target.closest("[data-action]");
    if (!actionNode) return;
    if (actionNode.dataset.action === "new-case") void openCreateEntity("case");
    if (actionNode.dataset.action === "new-plan") void openCreateEntity("plan");
  });
}

// ---------------------------------------------------------------------------
// Library lists
// ---------------------------------------------------------------------------

function valueSetCard(item) {
  const values = item.values || [];
  const preview = values.slice(0, 4).map((value) => `<span class="value-set-preview">${esc(excerpt(value, 26) || "пусто")}</span>`).join("");
  const more = values.length > 4 ? `<span class="value-set-preview is-more">+${values.length - 4}</span>` : "";
  return `<a class="entity-card" href="${esc(entityHref("valueSet", item.id))}">
    <div class="entity-card-top">
      ${typeBadge("valueSet")}
      <span class="card-arrow">Открыть${icon("arrow-right")}</span>
    </div>
    <h2 class="entity-card-title">${esc(item.title)}</h2>
    <p class="entity-description">${item.description ? esc(excerpt(item.description, 155)) : "<span class=\"muted\">Без описания</span>"}</p>
    <div class="value-set-card-values">${preview}${more}</div>
    <div class="entity-footer">
      <span>${pluralText(values.length, ["значение", "значения", "значений"])}</span>
      <span title="${esc(formatDateTime(item.updatedAt))}">${esc(timeAgo(item.updatedAt))}</span>
    </div>
  </a>`;
}

function stepCard(item) {
  const variables = Array.from(new Set([...variableNames(item.body), ...variableNames(item.expected)]));
  return `<a class="entity-card" href="${esc(entityHref("step", item.id))}">
    <div class="entity-card-top">
      ${typeBadge("step")}
      <span class="card-arrow">Открыть${icon("arrow-right")}</span>
    </div>
    <h2 class="entity-card-title">${esc(item.title)}</h2>
    <div class="entity-step-parts">
      <div class="entity-step-part">
        <span class="entity-step-label">Действие</span>
        <span class="entity-step-text">${item.body ? highlightVariables(excerpt(item.body, 125)) : '<span class="muted">Не задано</span>'}</span>
      </div>
      <div class="entity-step-part">
        <span class="entity-step-label">Ожидаемое поведение</span>
        <span class="entity-step-text">${item.expected ? highlightVariables(excerpt(item.expected, 125)) : '<span class="muted">Не задано</span>'}</span>
      </div>
    </div>
    ${variableChips(variables, 4)}
    <div class="entity-footer">
      <span>${pluralText(item.usageCount, ["использование", "использования", "использований"])}</span>
      <span title="${esc(formatDateTime(item.updatedAt))}">${esc(timeAgo(item.updatedAt))}</span>
    </div>
  </a>`;
}

function caseCard(item) {
  return `<a class="entity-card" href="${esc(entityHref("case", item.id))}">
    <div class="entity-card-top">
      ${typeBadge("case")}
      <span class="card-arrow">Открыть${icon("arrow-right")}</span>
    </div>
    <h2 class="entity-card-title">${esc(item.title)}</h2>
    <p class="entity-description">${item.description ? esc(excerpt(item.description, 155)) : '<span class="muted">Без описания</span>'}</p>
    <div class="entity-footer">
      <span>${pluralText(item.stepCount, ["шаг", "шага", "шагов"])} · ${pluralText(item.nestedCount, ["вложенный", "вложенных", "вложенных"])}</span>
      <span title="${esc(formatDateTime(item.updatedAt))}">${esc(timeAgo(item.updatedAt))}</span>
    </div>
  </a>`;
}

function suiteCard(item) {
  return `<a class="entity-card" href="${esc(entityHref("suite", item.id))}">
    <div class="entity-card-top">
      ${typeBadge("suite")}
      <span class="card-arrow">Открыть${icon("arrow-right")}</span>
    </div>
    <h2 class="entity-card-title">${esc(item.title)}</h2>
    <p class="entity-description">${item.description ? esc(excerpt(item.description, 155)) : '<span class="muted">Без описания</span>'}</p>
    <div class="entity-footer">
      <span>${pluralText(item.caseCount, ["кейс", "кейса", "кейсов"])}</span>
      <span title="${esc(formatDateTime(item.updatedAt))}">${esc(timeAgo(item.updatedAt))}</span>
    </div>
  </a>`;
}

function planCard(item) {
  return `<a class="entity-card" href="${esc(entityHref("plan", item.id))}">
    <div class="entity-card-top">
      ${typeBadge("plan")}
      <span class="card-arrow">Открыть${icon("arrow-right")}</span>
    </div>
    <h2 class="entity-card-title">${esc(item.title)}</h2>
    <p class="entity-description">${item.description ? esc(excerpt(item.description, 155)) : '<span class="muted">Без описания</span>'}</p>
    <div class="entity-footer">
      <span>${pluralText(item.entryCount, ["элемент", "элемента", "элементов"])} · ${pluralText(item.caseCount, ["кейс", "кейса", "кейсов"])}</span>
      <span title="${esc(formatDateTime(item.updatedAt))}">${esc(timeAgo(item.updatedAt))}</span>
    </div>
  </a>`;
}

function compactRow({ type, href, title, subtitle = "", extra = "", meta = "", updatedAt = "" }) {
  const metaInfo = typeMeta(type);
  const iconClass = type === "step" ? "is-step" : metaInfo.iconClass;
  return `<a class="compact-row" href="${esc(href)}">
    <span class="compact-row-icon ${iconClass}">${icon(metaInfo.icon)}</span>
    <div class="compact-row-main">
      <span class="compact-row-title">${esc(title)}</span>
      ${subtitle ? `<span class="compact-row-description">${esc(subtitle)}</span>` : ""}
      ${extra ? `<div class="compact-row-extra">${extra}</div>` : ""}
    </div>
    <div class="compact-row-side">
      <span class="compact-row-meta">${meta}</span>
      <span class="compact-row-time" title="${esc(formatDateTime(updatedAt))}">${esc(timeAgo(updatedAt))}</span>
    </div>
    <span class="compact-row-arrow">${icon("arrow-right")}</span>
  </a>`;
}

function valueSetCompact(item) {
  const values = item.values || [];
  const preview = values.slice(0, 3).map((value) => `<span class="value-set-preview">${esc(excerpt(value, 24) || "пусто")}</span>`).join("");
  const more = values.length > 3 ? `<span class="value-set-preview is-more">+${values.length - 3}</span>` : "";
  return compactRow({
    type: "valueSet",
    href: entityHref("valueSet", item.id),
    title: item.title,
    subtitle: item.description || "",
    extra: values.length > 0 ? `<span class="compact-row-values">${preview}${more}</span>` : "",
    meta: pluralText(values.length, ["значение", "значения", "значений"]),
    updatedAt: item.updatedAt,
  });
}

function stepCompact(item) {
  const variables = Array.from(new Set([...variableNames(item.body), ...variableNames(item.expected)]));
  return compactRow({
    type: "step",
    href: entityHref("step", item.id),
    title: item.title,
    subtitle: item.body || item.description || "",
    extra: variableChips(variables, 4),
    meta: pluralText(item.usageCount, ["использование", "использования", "использований"]),
    updatedAt: item.updatedAt,
  });
}

function caseCompact(item) {
  return compactRow({
    type: "case",
    href: entityHref("case", item.id),
    title: item.title,
    subtitle: item.description || "",
    meta: `${pluralText(item.stepCount, ["шаг", "шага", "шагов"])} · ${pluralText(item.nestedCount, ["вложенный", "вложенных", "вложенных"])}`,
    updatedAt: item.updatedAt,
  });
}

function suiteCompact(item) {
  return compactRow({
    type: "suite",
    href: entityHref("suite", item.id),
    title: item.title,
    subtitle: item.description || "",
    meta: pluralText(item.caseCount, ["кейс", "кейса", "кейсов"]),
    updatedAt: item.updatedAt,
  });
}

function planCompact(item) {
  return compactRow({
    type: "plan",
    href: entityHref("plan", item.id),
    title: item.title,
    subtitle: item.description || "",
    meta: `${pluralText(item.entryCount, ["элемент", "элемента", "элементов"])} · ${pluralText(item.caseCount, ["кейс", "кейса", "кейсов"])}`,
    updatedAt: item.updatedAt,
  });
}

const LIST_CONFIG = {
  "value-sets": {
    kind: "valueSet",
    eyebrow: "Данные",
    title: "Наборы значений",
    subtitle: "Именованные списки значений для переменных. В плане значения набора перечисляются в блоке «Переменные», а первое значение подставляется в шаги и ожидания.",
    createLabel: "Создать набор значений",
    searchPlaceholder: "Поиск набора по названию, описанию или ID…",
    emptyTitle: "Пока нет наборов значений",
    emptyText: "Создайте набор, добавьте в него значения и выберите набор в переменной кейса, сьюта или плана.",
    emptyIcon: "values",
    emptyIconClass: "is-teal",
    countForms: ["набор", "набора", "наборов"],
    load: (query, signal) => api.listValueSets(query, signal),
    card: valueSetCard,
    compact: valueSetCompact,
    initialSkeleton: true,
  },
  steps: {
    kind: "step",
    eyebrow: "Библиотека",
    title: "Шаги",
    subtitle: "Опишите атомарный шаг — действие и ожидаемое поведение — и добавляйте его в любой тест-кейс. Поиск работает по названию, тексту и ID.",
    createLabel: "Создать шаг",
    searchPlaceholder: "Поиск по названию, тексту или ID…",
    emptyTitle: "Пока нет шагов",
    emptyText: "Начните с библиотеки: опишите первый атомарный шаг — действие и ожидаемое поведение, — а затем собирайте из него тест-кейсы. Переменные задаются в области кейса, сьюта или плана.",
    emptyIcon: "step",
    emptyIconClass: "",
    countForms: ["шаг", "шага", "шагов"],
    load: (query, signal) => api.listSteps(query, signal),
    card: stepCard,
    compact: stepCompact,
    initialSkeleton: true,
  },
  cases: {
    kind: "case",
    eyebrow: "Тест-дизайн",
    title: "Тест-кейсы",
    subtitle: "Сценарии из переиспользуемых шагов и вложенных тест-кейсов. Один шаг меняется — меняется всё, где он используется.",
    createLabel: "Создать тест-кейс",
    searchPlaceholder: "Поиск кейса по названию, описанию или ID…",
    emptyTitle: "Пока нет тест-кейсов",
    emptyText: "Создайте первый кейс, добавьте в него шаги из библиотеки и попробуйте вложить готовый сценарий.",
    emptyIcon: "case",
    emptyIconClass: "is-teal",
    countForms: ["тест-кейс", "тест-кейса", "тест-кейсов"],
    load: (query, signal) => api.listCases(query, signal),
    card: caseCard,
    compact: caseCompact,
    initialSkeleton: true,
  },
  suites: {
    kind: "suite",
    eyebrow: "Группы",
    title: "Тест-сьюты",
    subtitle: "Группы тест-кейсов с общим набором переменных. Сьют можно целиком добавить в план — кейсы раскроются в заданном порядке.",
    createLabel: "Создать тест-сьют",
    searchPlaceholder: "Поиск сьюта по названию, описанию или ID…",
    emptyTitle: "Пока нет тест-сьютов",
    emptyText: "Соберите группу тест-кейсов и задайте переменные, которые должны работать для всех кейсов в плане.",
    emptyIcon: "suite",
    emptyIconClass: "is-lime",
    countForms: ["тест-сьют", "тест-сьюта", "тест-сьютов"],
    load: (query, signal) => api.listSuites(query, signal),
    card: suiteCard,
    compact: suiteCompact,
    initialSkeleton: true,
  },
  plans: {
    kind: "plan",
    eyebrow: "Запуск",
    title: "Тест-планы",
    subtitle: "Порядок выполнения из сьютов и отдельных кейсов. Переменные плана — базовый слой, который перекрывают сьют и кейс.",
    createLabel: "Создать тест-план",
    searchPlaceholder: "Поиск плана по названию, описанию или ID…",
    emptyTitle: "Пока нет тест-планов",
    emptyText: "Объедините тест-сьюты и отдельные кейсы в план, а затем откройте предпросмотр, чтобы увидеть раскрытые шаги.",
    emptyIcon: "plan",
    emptyIconClass: "is-blue",
    countForms: ["тест-план", "тест-плана", "тест-планов"],
    load: (query, signal) => api.listPlans(query, signal),
    card: planCard,
    compact: planCompact,
    initialSkeleton: true,
  },
};

const LIST_VIEW_KEY = "flexycases.listView";

function readListView() {
  try {
    return window.localStorage.getItem(LIST_VIEW_KEY) === "list" ? "list" : "cards";
  } catch {
    return "cards";
  }
}

function writeListView(view) {
  try {
    window.localStorage.setItem(LIST_VIEW_KEY, view);
  } catch {
    // The current page still switches; persistence is optional.
  }
}

function listViewSwitchMarkup(view) {
  const options = [
    { id: "cards", label: "Карточки", iconName: "grid" },
    { id: "list", label: "Компактно", iconName: "list" },
  ];
  return `<div class="view-switch" role="group" aria-label="Вид списка">${options.map((option) => `<button class="view-option${option.id === view ? " is-active" : ""}" type="button" data-list-view="${option.id}" aria-pressed="${option.id === view}">${icon(option.iconName)}${esc(option.label)}</button>`).join("")}</div>`;
}

function skeletons(count = 6) {
  return Array.from({ length: count }, () => `<div class="skeleton" aria-hidden="true"></div>`).join("");
}

function listEmptyMarkup(config, query) {
  if (query) {
    return emptyState({
      iconName: "search",
      title: "Ничего не найдено",
      text: `По запросу «${query}» совпадений нет. Попробуйте изменить формулировку или сбросить поиск.`,
      actions: `<button class="btn btn-secondary" type="button" data-action="clear-search">${icon("x")}Сбросить поиск</button>`,
    });
  }
  return emptyState({
    iconName: config.emptyIcon,
    title: config.emptyTitle,
    text: config.emptyText,
    iconClass: config.emptyIconClass,
    actions: `<button class="btn btn-primary" type="button" data-action="create">${icon("plus")}${esc(config.createLabel)}</button>`,
  });
}

async function renderListPage(pageRoot, kind, signal) {
  const config = LIST_CONFIG[kind];
  let view = readListView();
  pageRoot.innerHTML = `<div class="page">
    <div class="page-head">
      <div class="page-head-copy">
        <div class="eyebrow">${esc(config.eyebrow)}</div>
        <h1 class="page-title">${esc(config.title)}</h1>
        <p class="page-subtitle">${esc(config.subtitle)}</p>
      </div>
      <div class="page-actions">
        <button class="btn btn-primary" type="button" data-action="create">${icon("plus")}${esc(config.createLabel)}</button>
      </div>
    </div>
    <div class="toolbar">
      <label class="search-field">
        ${icon("search")}
        <input type="search" data-search autocomplete="off" spellcheck="false" placeholder="${esc(config.searchPlaceholder)}" aria-label="${esc(config.searchPlaceholder)}">
      </label>
      <div class="toolbar-actions">
        ${listViewSwitchMarkup(view)}
        <div class="toolbar-meta"><span class="result-count" data-count aria-live="polite">Загружаем…</span></div>
      </div>
    </div>
    <div class="${view === "list" ? "compact-list" : "card-grid"}" data-grid>${skeletons()}</div>
  </div>`;

  const searchInput = pageRoot.querySelector("[data-search]");
  const grid = pageRoot.querySelector("[data-grid]");
  const countNode = pageRoot.querySelector("[data-count]");
  let sequence = 0;
  let currentQuery = "";
  let currentCount = 0;
  let currentItems = [];

  function countLabel() {
    if (currentQuery) return `Найдено: ${currentCount}`;
    return `${currentCount} ${plural(currentCount, config.countForms)}`;
  }

  function applyViewClass() {
    grid.className = view === "list" ? "compact-list" : "card-grid";
  }

  function renderItems(items) {
    applyViewClass();
    if (items.length === 0) {
      grid.classList.remove("loading-grid");
      grid.innerHTML = listEmptyMarkup(config, currentQuery);
      return;
    }
    grid.classList.remove("loading-grid");
    grid.innerHTML = view === "list"
      ? items.map((item) => config.compact(item)).join("")
      : items.map((item) => config.card(item)).join("");
  }

  function setView(next) {
    if (next !== "cards" && next !== "list") return;
    view = next;
    writeListView(view);
    pageRoot.querySelectorAll("[data-list-view]").forEach((button) => {
      const active = button.dataset.listView === view;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    });
    renderItems(currentItems);
  }

  async function load(rawQuery) {
    const query = rawQuery.trim();
    currentQuery = query;
    const request = ++sequence;
    grid.setAttribute("aria-busy", "true");
    countNode.textContent = "Ищем…";
    try {
      const items = await config.load(query, signal);
      if (request !== sequence || signal.aborted || !pageRoot.isConnected) return;
      currentCount = items.length;
      currentItems = items;
      renderItems(items);
      countNode.textContent = countLabel();
    } catch (failure) {
      if (failure?.name === "AbortError" || request !== sequence || signal.aborted) return;
      grid.innerHTML = emptyState({
        iconName: "alert",
        title: "Не удалось загрузить",
        text: failure?.message || "Сервер не ответил. Попробуйте ещё раз.",
        actions: `<button class="btn btn-secondary" type="button" data-action="retry">${icon("refresh")}Повторить</button>`,
      });
      countNode.textContent = "Ошибка";
    } finally {
      grid.setAttribute("aria-busy", "false");
    }
  }

  let searchTimer = null;
  searchInput.addEventListener("input", () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => load(searchInput.value), 180);
  });
  searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && searchInput.value) {
      searchInput.value = "";
      load("");
    }
  });

  pageRoot.addEventListener("click", (event) => {
    const viewNode = event.target.closest("[data-list-view]");
    if (viewNode) {
      setView(viewNode.dataset.listView);
      return;
    }
    const actionNode = event.target.closest("[data-action]");
    if (!actionNode) return;
    const action = actionNode.dataset.action;
    if (action === "create") {
      void openCreateEntity(config.kind);
    } else if (action === "clear-search") {
      searchInput.value = "";
      searchInput.focus();
      load("");
    } else if (action === "retry") {
      load(searchInput.value);
    }
  });

  grid.classList.add("loading-grid");
  load("");
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

async function renderPage(target) {
  const route = parseHash(target);
  setActiveNav(route.section);
  document.title = routeTitle(route);

  if (pageController) pageController.abort();
  pageController = new AbortController();
  const signal = pageController.signal;

  const pageRoot = document.createElement("div");
  pageRoot.className = "route-page";
  appRoot.replaceChildren(pageRoot);
  window.scrollTo({ top: 0, left: 0, behavior: "auto" });

  try {
    if (route.name === "dashboard") {
      await renderDashboard(pageRoot, signal);
    } else if (["steps", "cases", "suites", "plans", "value-sets"].includes(route.name)) {
      await renderListPage(pageRoot, route.name, signal);
    } else if (route.name === "settings") {
      await renderSettingsPage(pageRoot, route, signal);
    } else if (route.name === "docs") {
      renderDocsPage(pageRoot, route, signal);
    } else if (route.name === "step") {
      await renderStepEditor(pageRoot, route, signal);
    } else if (route.name === "case") {
      await renderCaseEditor(pageRoot, route, signal);
    } else if (route.name === "suite") {
      await renderSuiteEditor(pageRoot, route, signal);
    } else if (route.name === "plan") {
      await renderPlanEditor(pageRoot, route, signal);
    } else if (route.name === "valueSet") {
      await renderValueSetEditor(pageRoot, route, signal);
    } else if (route.name === "preview") {
      await renderPlanPreview(pageRoot, route, signal);
    } else {
      pageRoot.innerHTML = pageError({
        code: "404",
        title: "Такой страницы нет",
        text: "Проверьте адрес или вернитесь к библиотеке. Возможно, ссылка устарела.",
        action: `<a class="btn btn-primary" href="#/">${icon("arrow-left")}На главную</a>`,
      });
    }
  } catch (failure) {
    if (failure?.name === "AbortError") return;
    console.error(failure);
    renderLoadFailure(pageRoot, failure, { href: "#/", label: "На главную" });
  }
}

async function processHashChange() {
  const target = window.location.hash || "#/";
  if (target === lastRenderedHash) return;

  if (session.currentSaver) {
    try {
      await session.currentSaver.flush();
    } catch (failure) {
      showToast(failure?.message || "Не удалось сохранить изменения", {
        type: "error",
        details: failure?.details || [],
      });
      window.history.replaceState(null, "", lastRenderedHash || "#/");
      return;
    }
    session.currentSaver.dispose();
    session.currentSaver = null;
  }

  await renderPage(target);
  lastRenderedHash = target;
}

function scheduleHashChange() {
  routerQueue = routerQueue
    .then(processHashChange)
    .catch((failure) => {
      console.error(failure);
      showToast("Не удалось открыть страницу", { type: "error" });
    });
}

function openGlobalPalette() {
  const collectionToType = { steps: "step", cases: "case", suites: "suite", plans: "plan" };
  openPalette({
    title: "Быстрый переход",
    collections: ["steps", "cases", "suites", "plans"],
    onChoose: (item, collection) => {
      navigate(entityHref(collectionToType[collection], item.id));
    },
  });
}

async function hydrateAuth() {
  try {
    const status = await api.authStatus();
    if (!status.authenticated) {
      window.location.assign("/login");
      return;
    }
    const nameNode = document.getElementById("auth-username");
    if (nameNode) nameNode.textContent = status.username;
  } catch {
    // A network failure will be shown by the first page request.
  }
}

async function logout() {
  if (session.currentSaver) {
    try {
      await session.currentSaver.flush();
    } catch (failure) {
      showToast(failure?.message || "Не удалось сохранить изменения", { type: "error" });
      return;
    }
    session.currentSaver.dispose();
    session.currentSaver = null;
  }
  try {
    await api.logout();
  } catch {
    // The login page will confirm the session state on load.
  }
  window.location.assign("/login");
}

function boot() {
  initTheme();
  void hydrateAuth();
  const logoutButton = document.getElementById("logout-button");
  if (logoutButton) logoutButton.addEventListener("click", () => void logout());
  const quickButton = document.getElementById("open-palette");
  if (quickButton) quickButton.addEventListener("click", openGlobalPalette);

  if (!window.location.hash) {
    window.history.replaceState(null, "", "#/");
  }

  window.addEventListener("hashchange", scheduleHashChange);
  window.addEventListener("beforeunload", (event) => {
    if (session.currentSaver?.isDirty()) {
      event.preventDefault();
      event.returnValue = "";
    }
  });
  window.addEventListener("keydown", (event) => {
    const modifier = event.ctrlKey || event.metaKey;
    if (modifier && event.key.toLowerCase() === "k") {
      event.preventDefault();
      if (document.querySelector(".overlay")) return;
      openGlobalPalette();
      return;
    }
    if (modifier && event.key.toLowerCase() === "s") {
      if (!session.currentSaver) return;
      event.preventDefault();
      if (!session.currentSaver.isDirty()) return;
      session.currentSaver.flush().catch((failure) => {
        showToast(failure?.message || "Не удалось сохранить изменения", {
          type: "error",
          details: failure?.details || [],
        });
      });
    }
  });

  scheduleHashChange();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}
