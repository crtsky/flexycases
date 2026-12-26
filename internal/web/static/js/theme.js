/**
 * Color theme selection. CSS variables for every palette live in app.css;
 * the selected theme is stored locally and applied before the stylesheet via
 * theme-init.js to avoid a flash of the wrong palette.
 */

const STORAGE_KEY = "flexycases.theme";
export const THEMES = {
  light: { label: "Светлая", meta: "#f2eee6" },
  cool: { label: "Прохладная", meta: "#eef2f7" },
  sand: { label: "Песочная", meta: "#ece6d8" },
  rose: { label: "Розовая", meta: "#f7edf0" },
  mint: { label: "Мята", meta: "#eaf4ef" },
  dark: { label: "Тёмная", meta: "#101411" },
  ocean: { label: "Океан", meta: "#08121f" },
  forest: { label: "Лес", meta: "#0d140e" },
  midnight: { label: "Полночь", meta: "#0c1020" },
  plum: { label: "Слива", meta: "#150f1d" },
  sunset: { label: "Закат", meta: "#1a0f0c" },
  mono: { label: "Графит", meta: "#121212" },
};

function storedTheme() {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return Object.prototype.hasOwnProperty.call(THEMES, value) ? value : null;
  } catch {
    return null;
  }
}

export function applyTheme(theme, { persist = true } = {}) {
  const name = Object.prototype.hasOwnProperty.call(THEMES, theme) ? theme : "light";
  document.documentElement.dataset.theme = name;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", THEMES[name].meta);
  document.querySelectorAll("[data-theme-option]").forEach((button) => {
    const active = button.dataset.themeOption === name;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", active ? "true" : "false");
  });
  if (persist) {
    try {
      window.localStorage.setItem(STORAGE_KEY, name);
    } catch {
      // Theme still applies for this page when storage is unavailable.
    }
  }
}

export function currentTheme() {
  return document.documentElement.dataset.theme || "light";
}

export function bindThemeButtons(root = document) {
  root.querySelectorAll("[data-theme-option]").forEach((button) => {
    button.addEventListener("click", () => applyTheme(button.dataset.themeOption));
  });
}

export function initTheme() {
  applyTheme(storedTheme() || "light", { persist: false });
  bindThemeButtons();
}
