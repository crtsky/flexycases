/**
 * Shared rendering of expanded plan content: resolved steps, nested cases and
 * variable scopes. Used both by the full plan preview and by inline expansion
 * inside the plan editor.
 */

import { esc, highlightUnresolved, icon, plural, typeBadge } from "./ui.js";

export function countSteps(items) {
  let total = 0;
  for (const item of items || []) {
    if (item.type === "step") total += 1;
    else if (item.type === "case" && item.case) total += countSteps(item.case.items);
  }
  return total;
}

export function setVariableChips(setVariables) {
  if (!setVariables || setVariables.length === 0) return "";
  const chips = setVariables.map((entry) => `<span class="set-variable-chip" title="В шагах используется первое значение. Все значения — в блоке «Переменные»"><span>${esc(entry.setTitle)}</span><b>${esc(entry.selected || "—")}</b></span>`).join("");
  return `<span class="set-variable-chips">${chips}</span>`;
}

export function countNestedCases(items) {
  let total = 0;
  for (const item of items || []) {
    if (item.type === "case") total += 1;
  }
  return total;
}

export function scopeMarkup(scope, setVariables = []) {
  const entries = Object.entries(scope || {}).sort(([left], [right]) => left.localeCompare(right, "ru"));
  if (entries.length === 0) return "";
  const byName = new Map((setVariables || []).map((entry) => [entry.name, entry]));
  const items = entries.map(([name, value]) => {
    const setEntry = byName.get(name);
    if (!setEntry) {
      return `<span class="scope-item"><b>${esc(name)}</b><span>= ${esc(value)}</span></span>`;
    }
    const values = (setEntry.values || []).map((item) => item === setEntry.selected
      ? `<strong>${esc(item || "—")}</strong>`
      : esc(item || "—")).join(", ");
    return `<span class="scope-item is-set" title="В шагах используется первое значение">
      <b>${esc(name)}</b>
      <span class="scope-set-title">${esc(setEntry.setTitle)}</span>
      <span class="scope-set-values">${values || "—"}</span>
    </span>`;
  }).join("");
  const open = (setVariables || []).length > 0 ? " open" : "";
  return `<details class="scope"${open}>
    <summary>Переменные: ${entries.length}</summary>
    <div class="scope-grid">${items}</div>
  </details>`;
}

export function chevronMarkup() {
  return `<span class="preview-chevron">${icon("chevron")}</span>`;
}

export function renderedItems(items, counter, { caseHref = null } = {}) {
  return (items || []).map((item) => {
    if (item.type === "step" && item.step) {
      counter.value += 1;
      return renderedStepMarkup(item.step, counter.value);
    }
    if (item.type === "case" && item.case) {
      const nested = item.case;
      const childCounter = counter;
      const href = typeof caseHref === "function" ? caseHref(nested) : "";
      const title = href
        ? `<a class="render-case-link" href="${esc(href)}">${esc(nested.title)}</a>`
        : esc(nested.title);
      const openLink = href
        ? `<a class="item-open render-case-open" href="${esc(href)}">Открыть${icon("external")}</a>`
        : "";
      return `<details class="render-case" data-case-id="${esc(nested.id)}">
        <summary class="render-case-head">
          <span class="render-case-arrow">${icon("case")}</span>
          <h3 class="render-case-title">${title}</h3>
          ${typeBadge("nested")}
          ${openLink}
          ${chevronMarkup()}
        </summary>
        <div class="render-case-body">
          ${renderedCaseContent(nested, childCounter, { nested: true, caseHref })}
        </div>
      </details>`;
    }
    return "";
  }).join("");
}

export function stepsListMarkup(cases = []) {
  const steps = [];
  const walk = (testCase) => {
    for (const item of testCase?.items || []) {
      if (item.type === "step" && item.step) steps.push(item.step);
      else if (item.type === "case" && item.case) walk(item.case);
    }
  };
  for (const testCase of cases) walk(testCase);
  if (steps.length === 0) return `<div class="steps-only-empty">В этих кейсах нет шагов.</div>`;
  return `<div class="steps-only-list">${steps.map((step, index) => renderedStepMarkup(step, index + 1)).join("")}</div>`;
}

export function renderedCaseContent(testCase, counter = { value: 0 }, { nested = false, caseHref = null } = {}) {
  return `${testCase.description ? `<p class="preview-case-desc">${esc(testCase.description)}</p>` : ""}
    ${scopeMarkup(testCase.displayScope || testCase.scope, testCase.setVariables)}
    ${testCase.items?.length
      ? `<div class="render-items${nested ? " is-nested" : ""}">${renderedItems(testCase.items, counter, { caseHref })}</div>`
      : `<p class="panel-note">${nested ? "Вложенный кейс пока пуст." : "В этом тест-кейсе пока нет шагов."}</p>`}`;
}

function renderedStepMarkup(step, number) {
  const action = step.renderedBody
    ? `<div class="render-step-body">${highlightUnresolved(step.renderedBody)}</div>`
    : `<div class="render-step-body render-step-empty">Действие не заполнено.</div>`;
  const expected = step.renderedExpected
    ? `<div class="render-step-body">${highlightUnresolved(step.renderedExpected)}</div>`
    : `<div class="render-step-body render-step-empty">Ожидаемое поведение не описано.</div>`;
  return `<article class="render-step">
    <span class="render-step-index" title="Шаг ${number}" aria-label="Шаг ${number}"><span class="render-step-prefix">Шаг</span><span>${number}</span></span>
    <div class="render-step-content">
      <div class="render-step-title">${highlightUnresolved(step.renderedTitle || "")}</div>
      <div class="render-step-section">
        <div class="render-step-label">Действие</div>
        ${action}
      </div>
      <div class="render-step-section">
        <div class="render-step-label">Ожидаемое поведение</div>
        ${expected}
      </div>
    </div>
  </article>`;
}

export function previewCaseMarkup(testCase, number = 1, { open = false, href = null, nestedCaseHref = null, collapsible = true } = {}) {
  const steps = countSteps(testCase.items);
  const nested = countNestedCases(testCase.items);
  const title = href
    ? `<a class="preview-case-link" href="${esc(href)}">${esc(testCase.title)}</a>`
    : esc(testCase.title);
  const openLink = href
    ? `<a class="item-open preview-case-open" href="${esc(href)}">Открыть${icon("external")}</a>`
    : "";
  const headTag = collapsible ? "summary" : "div";
  const head = `<${headTag} class="preview-case-head">
      <span class="preview-case-index">${String(number).padStart(2, "0")}</span>
      <div class="preview-case-title-wrap">
        <h2 class="preview-case-title">${title}</h2>
        <div class="preview-case-meta">
          ${steps} ${plural(steps, ["шаг", "шага", "шагов"])}${nested ? ` · ${nested} влож.` : ""}
          ${setVariableChips(testCase.setVariables)}
          ${openLink}
        </div>
      </div>
      ${collapsible ? chevronMarkup() : ""}
    </${headTag}>`;
  const body = `<div class="preview-case-body">
      ${renderedCaseContent(testCase, { value: 0 }, { caseHref: nestedCaseHref })}
    </div>`;
  if (!collapsible) {
    return `<section class="preview-case is-static" data-case-id="${esc(testCase.id)}">
      ${head}
      ${body}
    </section>`;
  }
  return `<details class="preview-case" data-case-id="${esc(testCase.id)}"${open ? " open" : ""}>
    ${head}
    ${body}
  </details>`;
}

export function previewSuiteMarkup(group, { open = false, casesOpen = false, caseHref = null, nestedCaseHref = null, collapsible = true } = {}) {
  const steps = group.cases.reduce((total, { testCase }) => total + countSteps(testCase.items), 0);
  const headTag = collapsible ? "summary" : "div";
  const head = `<${headTag} class="preview-suite-head">
      <span class="preview-suite-icon">${icon("suite")}</span>
      <div class="preview-suite-title-wrap">
        <span class="preview-entry-label">Тест-сьют</span>
        <h2 class="preview-suite-title">${esc(group.suite.title)}</h2>
        <div class="preview-suite-meta">${group.cases.length} ${plural(group.cases.length, ["кейс", "кейса", "кейсов"])} · ${steps} ${plural(steps, ["шаг", "шага", "шагов"])}</div>
      </div>
      ${collapsible ? chevronMarkup() : ""}
    </${headTag}>`;
  const cases = `<div class="preview-suite-cases">
      ${group.cases.map(({ testCase, number }) => previewCaseMarkup(testCase, number, {
        open: casesOpen,
        href: caseHref ? caseHref(testCase) : null,
        nestedCaseHref,
        collapsible,
      })).join("")}
    </div>`;
  if (!collapsible) {
    return `<section class="preview-suite is-static" data-suite-id="${esc(group.suite.id)}">
      ${head}
      ${cases}
    </section>`;
  }
  return `<details class="preview-suite" data-suite-id="${esc(group.suite.id)}"${open ? " open" : ""}>
    ${head}
    ${cases}
  </details>`;
}
