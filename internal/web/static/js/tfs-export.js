/**
 * TFS / Azure DevOps Server test-case export.
 *
 * The generated CSV follows the "Import test cases from CSV/XLSX" layout:
 * every manual test step is a separate row, and repeated header fields tie the
 * rows to one test case. Nested test cases are flattened because TFS has no
 * native equivalent of flexycases' recursive case graph.
 */

import { api } from "./api.js";
import { esc, icon, mountOverlay, plural } from "./ui.js";

const TFS_HEADERS = ["ID", "Work Item Type", "Title", "Test Step", "Step Action", "Step Expected", "Area Path", "Assigned To", "State"];
const STORAGE_KEY = "flexycases.tfsExport";
let dialogSequence = 0;

function nextId(prefix) {
  dialogSequence += 1;
  return `${prefix}-${dialogSequence}`;
}

function csvCell(value) {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function safeFilenamePart(value) {
  const cleaned = String(value || "")
    .trim()
    .replace(/[^\p{L}\p{N}._-]+/gu, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 90);
  return cleaned || "export";
}

export function tfsFileName(title) {
  return `flexycases-TFS-${safeFilenamePart(title)}.csv`;
}

export function flattenRenderedCase(testCase, { nestedHeadings = true } = {}) {
  const rows = [];
  let number = 0;

  function add(action, expected) {
    number += 1;
    rows.push({ number, action: action || "", expected: expected || "" });
  }

  function walk(current) {
    for (const item of current.items || []) {
      if (item.type === "step" && item.step) {
        add(item.step.renderedBody, item.step.renderedExpected);
      } else if (item.type === "case" && item.case) {
        if (nestedHeadings) add(`Вложенный кейс: ${item.case.title}`, "");
        walk(item.case);
      }
    }
  }

  walk(testCase);
  if (rows.length === 0) add("", "");
  return rows;
}

export function buildTfsCsv(cases, { areaPath = "", assignedTo = "", state = "Design", nestedHeadings = true } = {}) {
  const rows = [TFS_HEADERS];
  for (const testCase of cases) {
    for (const step of flattenRenderedCase(testCase, { nestedHeadings })) {
      rows.push([
        "",
        "Test Case",
        testCase.title || "",
        String(step.number),
        step.action,
        step.expected,
        areaPath,
        assignedTo,
        state,
      ]);
    }
  }
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

function collectIssues(cases) {
  const missing = [];
  const cyclic = [];
  const addUnique = (target, names) => {
    for (const name of names || []) {
      if (!target.includes(name)) target.push(name);
    }
  };
  for (const testCase of cases) {
    addUnique(missing, testCase.missingVariables);
    addUnique(cyclic, testCase.cyclicVariables);
  }
  return { missing, cyclic };
}

function issueNames(names) {
  const visible = names.slice(0, 10).map((name) => `<code class="mono">{{${esc(name)}}}</code>`).join(", ");
  return names.length > 10 ? `${visible} и ещё ${names.length - 10}` : visible;
}

function issueMarkup(cases) {
  const { missing, cyclic } = collectIssues(cases);
  const titleCounts = new Map();
  for (const testCase of cases) {
    const title = testCase.title || "Без названия";
    titleCounts.set(title, (titleCounts.get(title) || 0) + 1);
  }
  const duplicateTitles = Array.from(titleCounts.entries()).filter(([, count]) => count > 1).map(([title]) => title);
  const parts = [];
  if (missing.length > 0) {
    parts.push(`<div class="tfs-issues">
      ${icon("alert")}
      <div>
        <strong>Не определены переменные</strong>
        <p>${issueNames(missing)}. В файл попадут плейсхолдеры — добавьте значения в кейс или сьют перед экспортом.</p>
      </div>
    </div>`);
  }
  if (cyclic.length > 0) {
    parts.push(`<div class="tfs-issues is-cyclic">
      ${icon("alert")}
      <div>
        <strong>Циклические ссылки в переменных</strong>
        <p>${issueNames(cyclic)}. Эти значения не могут быть подставлены.</p>
      </div>
    </div>`);
  }
  if (duplicateTitles.length > 0) {
    const visible = duplicateTitles.slice(0, 8).map((title) => `<code class="mono">${esc(title)}</code>`).join(", ");
    const suffix = duplicateTitles.length > 8 ? ` и ещё ${duplicateTitles.length - 8}` : "";
    parts.push(`<div class="tfs-issues">
      ${icon("alert")}
      <div>
        <strong>Повторяются названия тест-кейсов</strong>
        <p>${visible}${suffix}. TFS может объединить строки с одинаковым Title; перед экспортом переименуйте кейсы.</p>
      </div>
    </div>`);
  }
  return parts.join("");
}

function readOptions() {
  const defaults = { areaPath: "", assignedTo: "", state: "Design", nestedHeadings: true };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const saved = JSON.parse(raw);
    return {
      areaPath: typeof saved.areaPath === "string" ? saved.areaPath : defaults.areaPath,
      assignedTo: typeof saved.assignedTo === "string" ? saved.assignedTo : defaults.assignedTo,
      state: typeof saved.state === "string" ? saved.state : defaults.state,
      nestedHeadings: typeof saved.nestedHeadings === "boolean" ? saved.nestedHeadings : defaults.nestedHeadings,
    };
  } catch {
    return defaults;
  }
}

function saveOptions(options) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(options));
  } catch {
    // Storage may be unavailable in private mode; export still works.
  }
}

function downloadCsv(filename, csv) {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const link = document.createElement("a");
  link.download = filename;
  link.rel = "noopener";
  if (typeof window.URL?.createObjectURL === "function") {
    link.href = window.URL.createObjectURL(blob);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => window.URL.revokeObjectURL(link.href), 1000);
    return;
  }
  link.href = `data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function stepCount(cases, nestedHeadings) {
  return cases.reduce((total, testCase) => total + flattenRenderedCase(testCase, { nestedHeadings }).length, 0);
}

function openTfsDialog({ title, lead, cases, filename }) {
  return new Promise((resolve) => {
    const saved = readOptions();
    const titleId = nextId("tfs-title");
    const assignedId = nextId("tfs-assigned");
    const areaId = nextId("tfs-area");
    const stateId = nextId("tfs-state");
    const nestedId = nextId("tfs-nested");
    const html = `<section class="dialog tfs-dialog" role="dialog" aria-modal="true" aria-labelledby="${titleId}">
      <span class="dialog-icon">${icon("download")}</span>
      <h2 id="${titleId}">${esc(title)}</h2>
      <p>${esc(lead)}</p>
      <div class="tfs-summary">
        <span class="tfs-summary-item">${icon("layers")}${cases.length} ${plural(cases.length, ["тест-кейс", "тест-кейса", "тест-кейсов"])}</span>
        <span class="tfs-summary-item">${icon("step")}<span data-tfs-step-count></span></span>
        <span class="tfs-summary-file" title="${esc(filename)}">${icon("file")}${esc(filename)}</span>
      </div>
      ${issueMarkup(cases)}
      <form class="tfs-form" novalidate>
        <div class="tfs-field">
          <label class="dialog-label" for="${assignedId}">Assigned To <span class="tfs-required">обязательно</span></label>
          <input id="${assignedId}" data-tfs-field="assignedTo" type="text" maxlength="255" autocomplete="off"
            placeholder="user@example.com" value="${esc(saved.assignedTo)}">
          <span class="tfs-hint">Логин или email пользователя TFS, на которого будут назначены тест-кейсы.</span>
        </div>
        <div class="tfs-field">
          <label class="dialog-label" for="${areaId}">Area Path <span class="tfs-optional">необязательно для TFS Server</span></label>
          <input id="${areaId}" data-tfs-field="areaPath" type="text" maxlength="255" autocomplete="off"
            placeholder="Project\\Area" value="${esc(saved.areaPath)}">
          <span class="tfs-hint">Для Azure DevOps Services поле обязательно; для TFS Server можно оставить пустым.</span>
        </div>
        <div class="tfs-field">
          <label class="dialog-label" for="${stateId}">State <span class="tfs-required">обязательно</span></label>
          <input id="${stateId}" data-tfs-field="state" type="text" maxlength="120" autocomplete="off"
            placeholder="Design" value="${esc(saved.state)}">
          <span class="tfs-hint">Состояние из процесса проекта. Для нового тест-кейса обычно Design.</span>
        </div>
        <label class="tfs-check" for="${nestedId}">
          <input class="tfs-checkbox" id="${nestedId}" data-tfs-field="nestedHeadings" type="checkbox"${saved.nestedHeadings ? " checked" : ""}>
          <span class="tfs-check-copy">
            <strong>Добавлять заголовки вложенных кейсов отдельными шагами</strong>
            <span>TFS не поддерживает вложенные тест-кейсы, поэтому они разворачиваются в шаги. Заголовок помогает не потерять границы сценария.</span>
          </span>
        </label>
        <div class="dialog-error hidden" data-dialog-error></div>
        <div class="dialog-actions">
          <button class="btn btn-ghost" type="button" data-tfs-cancel>Отмена</button>
          <button class="btn btn-primary" type="submit" data-tfs-download>${icon("download")}Скачать CSV</button>
        </div>
      </form>
    </section>`;
    const handle = mountOverlay(html, {
      onDismiss: () => {
        handle.close();
        resolve(null);
      },
    });
    const panel = handle.panel;
    const assigned = panel.querySelector('[data-tfs-field="assignedTo"]');
    const areaPath = panel.querySelector('[data-tfs-field="areaPath"]');
    const state = panel.querySelector('[data-tfs-field="state"]');
    const nestedHeadings = panel.querySelector('[data-tfs-field="nestedHeadings"]');
    const stepCountNode = panel.querySelector("[data-tfs-step-count]");
    const error = panel.querySelector("[data-dialog-error]");
    const cancel = panel.querySelector("[data-tfs-cancel]");

    const updateStepCount = () => {
      const count = stepCount(cases, nestedHeadings.checked);
      stepCountNode.textContent = `${count} ${plural(count, ["шаг", "шага", "шагов"])}`;
    };
    nestedHeadings.addEventListener("change", updateStepCount);
    updateStepCount();

    const showError = (text) => {
      error.textContent = text;
      error.classList.remove("hidden");
    };
    const finish = (result) => {
      handle.close();
      resolve(result);
    };
    cancel.addEventListener("click", () => finish(null));
    panel.querySelector("form").addEventListener("submit", (event) => {
      event.preventDefault();
      const options = {
        assignedTo: assigned.value.trim(),
        areaPath: areaPath.value.trim(),
        state: state.value.trim(),
        nestedHeadings: nestedHeadings.checked,
      };
      if (!options.assignedTo) {
        showError("Укажите Assigned To — обязательное поле TFS.");
        assigned.focus();
        return;
      }
      if (!options.state) {
        showError("Укажите State — обязательное поле TFS.");
        state.focus();
        return;
      }
      saveOptions(options);
      finish(options);
    });
    window.requestAnimationFrame(() => assigned.focus());
  });
}

async function exportRenderedCases({ title, lead, filenameTitle, cases }) {
  const filename = tfsFileName(filenameTitle);
  const options = await openTfsDialog({ title, lead, cases, filename });
  if (!options) return false;
  downloadCsv(filename, buildTfsCsv(cases, options));
  return true;
}

export async function exportCaseToTfs(caseId, fallbackTitle = "Тест-кейс") {
  const rendered = await api.renderCase(caseId);
  return exportRenderedCases({
    title: "Экспорт тест-кейса в TFS",
    lead: "CSV для импорта в Test Plans → Import test cases from CSV/XLSX. ID оставлен пустым — TFS создаст новый тест-кейс.",
    filenameTitle: rendered.title || fallbackTitle,
    cases: [rendered],
  });
}

export async function exportSuiteToTfs(suiteId, fallbackTitle = "Тест-сьют") {
  const rendered = await api.renderSuite(suiteId);
  if (!rendered.cases?.length) throw new Error("В сьюте нет тест-кейсов для экспорта");
  return exportRenderedCases({
    title: "Экспорт тест-сьюта в TFS",
    lead: "CSV для импорта в Test Plans → Import test cases from CSV/XLSX. ID оставлен пустым — будут созданы новые тест-кейсы; выберите целевой тест-сьют в TFS.",
    filenameTitle: rendered.suite?.title || fallbackTitle,
    cases: rendered.cases,
  });
}
