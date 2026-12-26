/**
 * Settings page. Its sections live behind a small internal navigation:
 * "Данные" (backup/restore) and "Тема" (color palette). The old #/data link
 * is redirected here by the router.
 */

import { api } from "./api.js";
import { loadingMarkup, renderLoadFailure } from "./components.js";
import { navigate } from "./routes.js";
import { confirmDialog, esc, icon, plural, showToast } from "./ui.js";
import { THEMES, applyTheme, bindThemeButtons, currentTheme } from "./theme.js";

function countItems(backup, key) {
  return Array.isArray(backup?.[key]) ? backup[key].length : 0;
}

function backupSummary(backup) {
  return [
    [countItems(backup, "steps"), ["шаг", "шага", "шагов"]],
    [countItems(backup, "cases"), ["кейс", "кейса", "кейсов"]],
    [countItems(backup, "suites"), ["сьют", "сьюта", "сьютов"]],
    [countItems(backup, "plans"), ["план", "плана", "планов"]],
    [countItems(backup, "valueSets"), ["набор", "набора", "наборов"]],
  ].map(([count, forms]) => `${count} ${plural(count, forms)}`).join(" · ");
}

function countsMarkup(counts) {
  return counts.map(({ value, forms }) => `<span class="data-count"><b>${value}</b> ${esc(plural(value, forms))}</span>`).join("");
}

function settingsNav(section) {
  const item = (key, href, iconName, label) => `<a class="settings-nav-item${section === key ? " is-active" : ""}" href="${href}"${section === key ? ' aria-current="page"' : ""}>${icon(iconName)}${label}</a>`;
  return `<nav class="settings-nav" aria-label="Разделы настроек">
    ${item("data", "#/settings?section=data", "download", "Данные")}
    ${item("theme", "#/settings?section=theme", "spark", "Тема")}
  </nav>`;
}

function themeOptionsMarkup() {
  const active = currentTheme();
  return Object.entries(THEMES).map(([key, theme]) => `<button class="theme-tile${key === active ? " is-active" : ""}" type="button" data-theme-option="${esc(key)}" aria-pressed="${key === active ? "true" : "false"}">
    <span class="theme-tile-swatch is-${esc(key)}" aria-hidden="true"></span>
    <span class="theme-tile-label">${esc(theme.label)}</span>
  </button>`).join("");
}

function dataSectionMarkup(counts) {
  return `<section class="settings-section">
    <div class="settings-section-head">
      <h2>Данные</h2>
      <p>Резервная копия и восстановление всего пространства: шагов, тест-кейсов, сьютов, планов и наборов значений.</p>
    </div>

    <div class="data-grid">
      <section class="panel data-card">
        <div class="panel-head"><h2 class="panel-title">${icon("download")}Резервная копия</h2></div>
        <p class="panel-note">Скачайте JSON-файл со всеми объектами библиотеки. В него входят шаги, кейсы, сьюты, планы, наборы значений, переменные и связи.</p>
        <div class="data-counts">${countsMarkup(counts)}</div>
        <div class="data-actions">
          <a class="btn btn-primary" href="/api/backup" download>${icon("download")}Скачать все данные</a>
        </div>
        <p class="panel-footnote">Логин, пароль и сессия в файл не попадают.</p>
      </section>

      <section class="panel data-card data-danger-card">
        <div class="panel-head"><h2 class="panel-title">${icon("alert")}Восстановление</h2></div>
        <p class="panel-note">Загрузите ранее скачанную копию. Текущие шаги, кейсы, сьюты, планы и наборы значений будут заменены данными из файла.</p>
        <label class="data-file-field" for="restore-file">
          <span>Файл резервной копии</span>
          <input id="restore-file" data-restore-file type="file" accept=".json,application/json">
        </label>
        <div class="data-error hidden" data-restore-error role="alert"></div>
        <div class="data-actions">
          <button class="btn btn-danger" type="button" data-action="restore" disabled>${icon("refresh")}Восстановить</button>
        </div>
        <div class="data-warning">${icon("alert")}<span>Восстановление необратимо. Перед ним скачайте резервную копию текущих данных.</span></div>
      </section>
    </div>

    <section class="data-note">
      <h2>Что произойдёт при восстановлении</h2>
      <p>Все текущие объекты будут удалены и заменены объектами из файла. Порядок шагов, вложенность кейсов, порядок элементов планов, переменные и наборы значений сохранятся.</p>
    </section>
  </section>`;
}

function themeSectionMarkup() {
  return `<section class="settings-section">
    <div class="settings-section-head">
      <h2>Тема</h2>
      <p>Цветовая схема всего интерфейса. Выбор применяется сразу и сохраняется в браузере.</p>
    </div>
    <div class="settings-theme-grid" role="group" aria-label="Цветовая тема">
      ${themeOptionsMarkup()}
    </div>
  </section>`;
}

function bindRestore(pageRoot) {
  const fileInput = pageRoot.querySelector("[data-restore-file]");
  const restoreButton = pageRoot.querySelector('[data-action="restore"]');
  const errorNode = pageRoot.querySelector("[data-restore-error]");
  let selectedBackup = null;

  const showError = (message) => {
    errorNode.textContent = message;
    errorNode.classList.remove("hidden");
  };
  const setRestoreBusy = (busy) => {
    restoreButton.disabled = busy || !selectedBackup;
    restoreButton.innerHTML = busy ? `${icon("refresh")}Восстанавливаем…` : `${icon("refresh")}Восстановить`;
    fileInput.disabled = busy;
  };

  fileInput.addEventListener("change", async () => {
    selectedBackup = null;
    restoreButton.disabled = true;
    errorNode.classList.add("hidden");
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (parsed?.format !== "flexycases-backup") throw new Error("Это не файл резервной копии flexycases");
      if (parsed?.version !== 1) throw new Error(`Неподдерживаемая версия резервной копии: ${parsed?.version ?? "—"}`);
      selectedBackup = parsed;
      restoreButton.disabled = false;
      errorNode.classList.add("hidden");
    } catch (failure) {
      showError(failure?.message || "Не удалось прочитать файл резервной копии");
    }
  });

  restoreButton.addEventListener("click", async () => {
    if (!selectedBackup) return;
    const confirmed = await confirmDialog({
      title: "Заменить все данные?",
      message: `Текущие объекты будут полностью заменены.\nВ файле: ${backupSummary(selectedBackup)}.\nОтменить восстановление будет нельзя.`,
      confirmLabel: "Восстановить",
      danger: true,
      iconName: "alert",
    });
    if (!confirmed) return;
    setRestoreBusy(true);
    try {
      await api.restore(selectedBackup);
      showToast("Данные восстановлены");
      navigate("#/");
    } catch (failure) {
      showError(failure?.message || "Не удалось восстановить данные");
      showToast(failure?.message || "Не удалось восстановить данные", {
        type: "error",
        details: failure?.details || [],
      });
    } finally {
      setRestoreBusy(false);
    }
  });
}

export async function renderSettingsPage(pageRoot, route, signal) {
  const section = route.query?.get("section") === "theme" ? "theme" : "data";
  pageRoot.innerHTML = loadingMarkup("Загружаем настройки…");

  let stats = null;
  let sets = null;
  if (section === "data") {
    try {
      [stats, sets] = await Promise.all([api.stats(signal), api.listValueSets("", signal)]);
    } catch (failure) {
      if (failure?.name === "AbortError" || signal.aborted) return;
      renderLoadFailure(pageRoot, failure, { href: "#/", label: "На главную" });
      return;
    }
    if (signal.aborted || !pageRoot.isConnected) return;
  }

  const counts = section === "data"
    ? [
      { value: stats.steps, forms: ["шаг", "шага", "шагов"] },
      { value: stats.cases, forms: ["кейс", "кейса", "кейсов"] },
      { value: stats.suites, forms: ["сьют", "сьюта", "сьютов"] },
      { value: stats.plans, forms: ["план", "плана", "планов"] },
      { value: sets.length, forms: ["набор значений", "набора значений", "наборов значений"] },
    ]
    : [];

  pageRoot.innerHTML = `<div class="page settings-page">
    <div class="page-head">
      <div class="page-head-copy">
        <div class="eyebrow">Сервис</div>
        <h1 class="page-title">Настройки</h1>
        <p class="page-subtitle">Данные библиотеки и оформление интерфейса.</p>
      </div>
    </div>
    <div class="settings-layout">
      ${settingsNav(section)}
      <div class="settings-content">
        ${section === "theme" ? themeSectionMarkup() : dataSectionMarkup(counts)}
      </div>
    </div>
  </div>`;

  if (section === "theme") {
    applyTheme(currentTheme(), { persist: false });
    bindThemeButtons(pageRoot);
  } else {
    bindRestore(pageRoot);
  }
}
