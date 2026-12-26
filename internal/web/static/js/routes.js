/**
 * Hash routing and the "where did I come from?" back links. Hash routing keeps
 * the Go server free from SPA fallbacks and makes every open nested test case
 * a normal browser-history entry.
 */

export const ENTITY_PATHS = {
  step: "steps",
  case: "cases",
  suite: "suites",
  plan: "plans",
  valueSet: "value-sets",
};

const BACK_DEFAULTS = {
  step: { href: "#/steps", label: "Все шаги" },
  case: { href: "#/cases", label: "Все тест-кейсы" },
  suite: { href: "#/suites", label: "Все тест-сьюты" },
  plan: { href: "#/plans", label: "Все тест-планы" },
  valueSet: { href: "#/value-sets", label: "Все наборы значений" },
};

const TITLES = {
  dashboard: "flexycases — шаги, тест-кейсы и планы",
  steps: "Шаги — flexycases",
  cases: "Тест-кейсы — flexycases",
  suites: "Тест-сьюты — flexycases",
  plans: "Тест-планы — flexycases",
  "value-sets": "Наборы значений — flexycases",
  settings: "Настройки — flexycases",
  docs: "Документация — flexycases",
  step: "Шаг — flexycases",
  case: "Тест-кейс — flexycases",
  suite: "Тест-сьют — flexycases",
  plan: "Тест-план — flexycases",
  valueSet: "Набор значений — flexycases",
  preview: "Предпросмотр плана — flexycases",
  notFound: "Страница не найдена — flexycases",
};

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function parseHash(hash) {
  const raw = (hash || "#/").replace(/^#/, "") || "/";
  const [pathPart, queryPart = ""] = raw.split("?");
  const segments = pathPart.split("/").filter(Boolean).map(safeDecode);
  const query = new URLSearchParams(queryPart);
  const route = { name: "notFound", id: null, query, section: null };

  if (segments.length === 0) {
    return { ...route, name: "dashboard", section: "dashboard" };
  }
  if (segments.length === 1) {
    const name = segments[0];
    if (["steps", "cases", "suites", "plans", "value-sets", "docs"].includes(name)) {
      return { ...route, name, section: name };
    }
    if (name === "settings") {
      return { ...route, name, section: "settings" };
    }
    if (name === "data") {
      return { ...route, name: "settings", section: "settings", query: new URLSearchParams("section=data") };
    }
    return route;
  }
  if (segments.length === 2) {
    const [collection, id] = segments;
    const names = { steps: "step", cases: "case", suites: "suite", plans: "plan", "value-sets": "valueSet" };
    if (names[collection] && id) {
      return { ...route, name: names[collection], id, section: collection };
    }
    return route;
  }
  if (segments.length === 3 && segments[0] === "plans" && segments[2] === "preview" && segments[1]) {
    return { ...route, name: "preview", id: segments[1], section: "plans" };
  }
  return route;
}

export function navigate(href) {
  const target = href.startsWith("#") ? href : `#${href}`;
  if (window.location.hash === target) return;
  window.location.hash = target;
}

export function entityHref(type, id, from = null) {
  const base = ENTITY_PATHS[type];
  if (!base) return "#/";
  const params = new URLSearchParams();
  if (from && from.id) {
    params.set("from", from.id);
    params.set("fromType", from.type || "case");
    if (from.title) params.set("fromTitle", from.title);
  }
  const query = params.toString();
  return `#/${base}/${encodeURIComponent(id)}${query ? `?${query}` : ""}`;
}

/**
 * Reads the return context from a route query. A case opened from another
 * case remembers its parent title; a case opened from the normal list simply
 * returns to the list.
 */
export function readBack(query, entityType) {
  const fallback = BACK_DEFAULTS[entityType] || BACK_DEFAULTS.case;
  const from = query.get("from");
  const fromType = query.get("fromType") || "case";
  const path = ENTITY_PATHS[fromType];
  if (!from || !path) return { ...fallback };
  const label = query.get("fromTitle") || "Назад";
  return { href: `#/${path}/${encodeURIComponent(from)}`, label };
}

export function setActiveNav(section) {
  document.querySelectorAll(".nav-link[data-nav]").forEach((link) => {
    link.classList.toggle("is-active", link.dataset.nav === section);
  });
}

export function routeTitle(route) {
  return TITLES[route.name] || TITLES.notFound;
}
