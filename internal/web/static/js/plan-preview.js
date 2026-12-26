/**
 * Full plan view. The server flattens suite entries into cases; this module
 * groups cases by plan entry index and renders suites, cases and nested cases
 * as individually collapsible details.
 */

import { api } from "./api.js";
import { esc, icon, plural, emptyState, typeBadge } from "./ui.js";
import { loadingMarkup, renderLoadFailure } from "./components.js";
import { countSteps, previewCaseMarkup, previewSuiteMarkup } from "./plan-content.js";

function variableList(names) {
  if (!names || names.length === 0) return "";
  const visible = names.slice(0, 12).map((name) => `<code class="mono">{{${esc(name)}}}</code>`).join(", ");
  return names.length > 12 ? `${visible} и ещё ${names.length - 12}` : visible;
}

function issueBanners(rendered) {
  const banners = [];
  if (rendered.missingVariables?.length) {
    banners.push(`<div class="issue-banner">
      ${icon("alert")}
      <div>
        <strong>Не определены переменные</strong>
        <p>${variableList(rendered.missingVariables)}. Плейсхолдеры остались в тексте — добавьте значения в план, сьют или кейс.</p>
      </div>
    </div>`);
  }
  if (rendered.cyclicVariables?.length) {
    banners.push(`<div class="issue-banner is-danger">
      ${icon("alert")}
      <div>
        <strong>Циклические ссылки в переменных</strong>
        <p>${variableList(rendered.cyclicVariables)}. Значения ссылаются друг на друга по кругу, поэтому не могут быть подставлены.</p>
      </div>
    </div>`);
  }
  return banners.join("");
}

// The render endpoint returns top-level cases in plan order and marks each with
// the source plan entry index. Use that index to rebuild exact suite groups.
function groupPlanCases(cases) {
  const groups = [];
  cases.forEach((testCase, index) => {
    const number = index + 1;
    const entryKey = Number.isInteger(testCase.entryIndex) ? testCase.entryIndex : index;
    if (testCase.suite) {
      const last = groups[groups.length - 1];
      if (last?.type === "suite" && last.entryIndex === entryKey) {
        last.cases.push({ testCase, number });
      } else {
        groups.push({ type: "suite", suite: testCase.suite, entryIndex: entryKey, cases: [{ testCase, number }] });
      }
    } else {
      groups.push({ type: "case", testCase, number });
    }
  });
  return groups;
}

function casesMarkup(rendered) {
  return groupPlanCases(rendered.cases).map((group) => group.type === "suite"
    ? previewSuiteMarkup(group)
    : previewCaseMarkup(group.testCase, group.number)).join("");
}

export async function renderPlanPreview(pageRoot, route, signal) {
  pageRoot.innerHTML = loadingMarkup("Собираем тест-план…");
  let rendered;
  try {
    rendered = await api.renderPlan(route.id, signal);
  } catch (failure) {
    if (failure?.name === "AbortError" || signal.aborted) return;
    renderLoadFailure(pageRoot, failure, { href: `#/plans/${encodeURIComponent(route.id)}`, label: "К тест-плану" });
    return;
  }
  if (signal.aborted || !pageRoot.isConnected) return;

  const planHref = `#/plans/${encodeURIComponent(rendered.plan.id)}`;
  const totalSteps = rendered.cases.reduce((total, testCase) => total + countSteps(testCase.items), 0);
  document.title = `${rendered.plan.title || "Тест-план"} — предпросмотр — flexycases`;

  const content = rendered.cases.length === 0
    ? emptyState({
      iconName: "plan",
      title: "В плане пока ничего нет",
      text: "Добавьте тест-сьют или отдельный тест-кейс — здесь появится сценарий с подставленными переменными.",
      iconClass: "is-blue",
      actions: `<a class="btn btn-primary" href="${esc(planHref)}">${icon("arrow-left")}К редактору плана</a>`,
    })
    : `<div class="preview-toolbar">
        <span class="preview-toolbar-note">${icon("info")}Раскройте нужный тест-сьют или тест-кейс — остальные останутся свёрнутыми.</span>
        <div class="preview-toolbar-actions">
          <button class="btn btn-secondary btn-sm" type="button" data-action="expand-all">${icon("arrow-down")}Развернуть всё</button>
          <button class="btn btn-ghost btn-sm" type="button" data-action="collapse-all">${icon("arrow-up")}Свернуть всё</button>
        </div>
      </div>
      <div class="preview-cases">
        ${casesMarkup(rendered)}
      </div>`;

  pageRoot.innerHTML = `<div class="page preview-page">
    <div class="editor-top">
      <div class="editor-top-left">
        <a class="back-link" href="${esc(planHref)}">${icon("arrow-left")}К тест-плану</a>
        ${typeBadge("plan")}
      </div>
      <div class="editor-top-right">
        <button class="btn btn-secondary btn-sm" type="button" data-action="refresh">${icon("refresh")}Обновить</button>
        <a class="btn btn-primary btn-sm" href="${esc(planHref)}">${icon("arrow-left")}Редактировать план</a>
      </div>
    </div>

    <div class="preview-head">
      <div class="page-head-copy">
        <div class="eyebrow">План выполнения</div>
        <h1 class="page-title">${esc(rendered.plan.title)}</h1>
        <p class="page-subtitle">Порядок выполнения, вложенные тест-кейсы и подставленные значения. Конфликты переменных уже разрешены по приоритету.</p>
        <div class="preview-summary">
          <span class="summary-pill">${icon("case")}${rendered.cases.length} ${plural(rendered.cases.length, ["кейс", "кейса", "кейсов"])}</span>
          <span class="summary-pill">${icon("step")}${totalSteps} ${plural(totalSteps, ["шаг", "шага", "шагов"])}</span>
        </div>
      </div>
    </div>

    ${issueBanners(rendered)}

    ${content}
  </div>`;

  const changes = pageRoot.querySelectorAll("details.preview-case, details.preview-suite, details.render-case");
  pageRoot.querySelector('[data-action="expand-all"]')?.addEventListener("click", () => {
    changes.forEach((details) => { details.open = true; });
  });
  pageRoot.querySelector('[data-action="collapse-all"]')?.addEventListener("click", () => {
    changes.forEach((details) => { details.open = false; });
  });
  pageRoot.querySelector('[data-action="refresh"]')?.addEventListener("click", () => window.location.reload());
}
