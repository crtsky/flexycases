/**
 * Shared inline expansion support for the test case and test suite editors.
 * Expansion state, rendering, stale markers and refresh follow the same
 * interaction pattern as the test plan editor.
 */

import { esc, icon } from "./ui.js";
import { previewCaseMarkup, stepsListMarkup } from "./plan-content.js";

export function inlineToggleMarkup({ expanded, loading, busy, controlsId }) {
  const label = loading ? "Загрузка…" : expanded ? "Свернуть" : "Раскрыть";
  const title = expanded ? "Свернуть содержимое" : "Раскрыть содержимое здесь";
  return `<button class="item-open item-toggle${expanded ? " is-open" : ""}" type="button" data-item-action="toggle"
    aria-expanded="${expanded}"${expanded && controlsId ? ` aria-controls="${esc(controlsId)}"` : ""} title="${title}"${busy ? " disabled" : ""}>${icon("chevron")}${label}</button>`;
}

export function inlineStepsMarkup({ expanded, loading, busy, controlsId }) {
  const label = loading ? "Загрузка…" : "Шаги";
  const title = expanded ? "Скрыть список шагов" : "Показать только список шагов";
  return `<button class="item-open item-steps-toggle${expanded ? " is-open" : ""}" type="button" data-item-action="steps"
    aria-expanded="${expanded}" aria-pressed="${expanded}"${expanded && controlsId ? ` aria-controls="${esc(controlsId)}"` : ""} title="${title}"${busy ? " disabled" : ""}>${icon("list")}${label}</button>`;
}

export function inlineCasePanelMarkup({ id, title, renderedCase, loading, stale, busy, caseHref, steps = false, iconName = "case", number = 1 }) {
  const staleMarkup = stale && !loading
    ? `<span class="entry-inline-stale">${icon("info")}Переменные изменились</span>
       <button class="entry-inline-refresh" type="button" data-inline-action="refresh"${busy ? " disabled" : ""}>${icon("refresh")}Обновить</button>`
    : "";
  const stepsHead = steps
    ? `<div class="entry-inline-head"><span class="entry-inline-title">${icon(iconName)}${esc(title)}</span>${staleMarkup}</div>`
    : "";
  const fullStale = !steps && staleMarkup && !loading
    ? `<div class="entry-inline-head">${staleMarkup}</div>`
    : "";
  const body = loading
    ? `<div class="entry-inline-loading"><span class="spinner"></span>Собираем шаги и подставленные переменные…</div>`
    : renderedCase
      ? (steps
        ? stepsListMarkup([renderedCase])
        : `${fullStale}${previewCaseMarkup(renderedCase, number, { open: true, nestedCaseHref: caseHref, collapsible: false })}`)
      : `<div class="entry-inline-empty">Не удалось получить содержимое тест-кейса.</div>`;
  return `<div class="entry-inline" id="${esc(id)}">${stepsHead}${body}</div>`;
}

export function createInlineExpansion({ fetchData, buildCache, flush, onChange, onError }) {
  const expanded = new Set();
  const steps = new Set();
  let cache = new Map();
  let loaded = false;
  let stale = false;
  let version = 0;
  let busy = false;
  let pending = null;
  let request = 0;
  let staleRenderTimer = null;

  function invalidate() {
    request += 1;
    window.clearTimeout(staleRenderTimer);
    staleRenderTimer = null;
    expanded.clear();
    steps.clear();
    cache = new Map();
    loaded = false;
    stale = false;
    version += 1;
    pending = null;
  }

  function markStale() {
    version += 1;
    stale = true;
    if (expanded.size === 0) return;
    window.clearTimeout(staleRenderTimer);
    staleRenderTimer = window.setTimeout(() => {
      staleRenderTimer = null;
      if (expanded.size > 0) onChange();
    }, 160);
  }

  async function fetchCache() {
    const currentRequest = ++request;
    const versionAtStart = version;
    const priorStale = stale;
    stale = false;
    try {
      const data = await fetchData();
      if (currentRequest !== request) return false;
      cache = buildCache(data);
      loaded = true;
      stale = version !== versionAtStart;
      return true;
    } catch (failure) {
      if (currentRequest === request) stale = priorStale || version !== versionAtStart;
      throw failure;
    }
  }

  async function ensureData() {
    if (loaded && !stale) return true;
    return fetchCache();
  }

  async function toggle(key, mode = "full") {
    if (busy) return;
    if (expanded.has(key)) {
      const currentMode = steps.has(key) ? "steps" : "full";
      if (currentMode === mode) {
        expanded.delete(key);
        steps.delete(key);
      } else if (mode === "steps") {
        steps.add(key);
      } else {
        steps.delete(key);
      }
      onChange();
      return;
    }
    try {
      await flush();
    } catch (failure) {
      onError?.(failure);
      return;
    }
    busy = true;
    pending = key;
    expanded.add(key);
    if (mode === "steps") steps.add(key);
    else steps.delete(key);
    onChange();
    try {
      const ok = await ensureData();
      if (!ok) {
        expanded.delete(key);
        steps.delete(key);
      }
    } catch (failure) {
      expanded.delete(key);
      steps.delete(key);
      onError?.(failure);
    } finally {
      busy = false;
      pending = null;
      onChange();
    }
  }

  async function refresh() {
    if (busy) return;
    try {
      await flush();
    } catch (failure) {
      onError?.(failure);
      return;
    }
    busy = true;
    pending = null;
    onChange();
    try {
      await ensureData();
    } catch (failure) {
      onError?.(failure);
    } finally {
      busy = false;
      onChange();
    }
  }

  return {
    isExpanded: (key) => expanded.has(key),
    isSteps: (key) => steps.has(key),
    isLoading: (key) => busy && pending === key,
    isBusy: () => busy,
    isStale: () => stale,
    get: (key) => cache.get(key) || null,
    toggle,
    refresh,
    markStale,
    invalidate,
  };
}
