/**
 * Thin JSON client for the flexycases REST API.
 * All UI modules go through this file so error handling stays consistent.
 */

export class ApiError extends Error {
  constructor(message, { status = 0, code = "network_error", field = "", details = [] } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.field = field;
    this.details = details;
  }
}

async function request(path, { method = "GET", body, signal } = {}) {
  const headers = { Accept: "application/json" };
  const init = { method, headers, signal };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(`/api${path}`, init);
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    throw new ApiError("Нет связи с сервером. Проверьте, что flexycases запущен.", {
      code: "network_error",
    });
  }

  if (response.status === 401 && !path.startsWith("/auth/")) {
    window.location.assign("/login");
  }

  if (response.status === 204) return null;
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    // The handler below falls back to the HTTP status when the body is not JSON.
  }

  if (!response.ok) {
    const apiError = payload?.error;
    throw new ApiError(apiError?.message || `Ошибка запроса (${response.status})`, {
      status: response.status,
      code: apiError?.code || "http_error",
      field: apiError?.field || "",
      details: apiError?.details || [],
    });
  }
  return payload;
}

function withQuery(path, params) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params || {})) {
    if (value !== undefined && value !== null && value !== "") {
      search.set(key, String(value));
    }
  }
  const suffix = search.toString();
  return suffix ? `${path}?${suffix}` : path;
}

const json = (body) => ({ body });

export const api = {
  // Authentication and portable data
  authStatus: () => request("/auth/status"),
  login: (username, password) => request("/auth/login", { method: "POST", ...json({ username, password }) }),
  logout: () => request("/auth/logout", { method: "POST" }),
  backup: () => request("/backup"),
  restore: (backup) => request("/restore", { method: "POST", ...json(backup) }),

  // Generic
  stats: (signal) => request("/stats", { signal }),
  search: (q = "", limit = 20, signal) => request(withQuery("/search", { q, limit }), { signal }),

  // Value sets
  listValueSets: (q = "", signal) => request(withQuery("/value-sets", { q }), { signal }),
  getValueSet: (id, signal) => request(`/value-sets/${encodeURIComponent(id)}`, { signal }),
  createValueSet: (input) => request("/value-sets", { method: "POST", ...json(input) }),
  updateValueSet: (id, input) => request(`/value-sets/${encodeURIComponent(id)}`, { method: "PUT", ...json(input) }),
  deleteValueSet: (id) => request(`/value-sets/${encodeURIComponent(id)}`, { method: "DELETE" }),

  // Steps
  listSteps: (q = "", signal) => request(withQuery("/steps", { q }), { signal }),
  getStep: (id, signal) => request(`/steps/${encodeURIComponent(id)}`, { signal }),
  createStep: (input) => request("/steps", { method: "POST", ...json(input) }),
  updateStep: (id, input) => request(`/steps/${encodeURIComponent(id)}`, { method: "PUT", ...json(input) }),
  deleteStep: (id) => request(`/steps/${encodeURIComponent(id)}`, { method: "DELETE" }),

  // Test cases
  listCases: (q = "", signal) => request(withQuery("/cases", { q }), { signal }),
  getCase: (id, signal) => request(`/cases/${encodeURIComponent(id)}`, { signal }),
  renderCase: (id, signal) => request(`/cases/${encodeURIComponent(id)}/render`, { signal }),
  createCase: (input) => request("/cases", { method: "POST", ...json(input) }),
  updateCase: (id, input) => request(`/cases/${encodeURIComponent(id)}`, { method: "PUT", ...json(input) }),
  deleteCase: (id) => request(`/cases/${encodeURIComponent(id)}`, { method: "DELETE" }),

  // Test suites
  listSuites: (q = "", signal) => request(withQuery("/suites", { q }), { signal }),
  getSuite: (id, signal) => request(`/suites/${encodeURIComponent(id)}`, { signal }),
  renderSuite: (id, signal) => request(`/suites/${encodeURIComponent(id)}/render`, { signal }),
  createSuite: (input) => request("/suites", { method: "POST", ...json(input) }),
  updateSuite: (id, input) => request(`/suites/${encodeURIComponent(id)}`, { method: "PUT", ...json(input) }),
  deleteSuite: (id) => request(`/suites/${encodeURIComponent(id)}`, { method: "DELETE" }),

  // Test plans
  listPlans: (q = "", signal) => request(withQuery("/plans", { q }), { signal }),
  getPlan: (id, signal) => request(`/plans/${encodeURIComponent(id)}`, { signal }),
  createPlan: (input) => request("/plans", { method: "POST", ...json(input) }),
  updatePlan: (id, input) => request(`/plans/${encodeURIComponent(id)}`, { method: "PUT", ...json(input) }),
  deletePlan: (id) => request(`/plans/${encodeURIComponent(id)}`, { method: "DELETE" }),
  renderPlan: (id, signal) => request(`/plans/${encodeURIComponent(id)}/render`, { signal }),
};
