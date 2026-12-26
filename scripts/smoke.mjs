#!/usr/bin/env node
/**
 * End-to-end API smoke test for flexycases.
 *
 * Creates a small graph, verifies nested cases, variable priority, forced
 * cycle detection, search and delete guards, then removes everything it made.
 * Run against a live instance:
 *
 *   BASE_URL=http://localhost:8080 node scripts/smoke.mjs
 */

import assert from "node:assert/strict";
import { authCookie, withCookie } from "./test-auth.mjs";

const baseUrl = (process.env.BASE_URL || "http://localhost:8080").replace(/\/+$/, "");
const runId = `smoke-${Date.now().toString(36)}`;
const keep = process.env.KEEP === "1";

let sessionCookie = "";

async function call(method, path, body, expectedStatus = 200) {
  const response = await fetch(`${baseUrl}/api${path}`, {
    method,
    headers: withCookie(body === undefined ? {} : { "Content-Type": "application/json" }, sessionCookie),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }
  if (response.status !== expectedStatus) {
    throw new Error(`${method} ${path}: expected HTTP ${expectedStatus}, got ${response.status}: ${text}`);
  }
  return payload;
}

const made = { plan: null, suite: null, caseA: null, caseB: null, step: null, variantPlan: null, variantCase: null, variantStep: null, sets: [] };
const log = (message) => console.log(`• ${message}`);

async function main() {
  sessionCookie = (await authCookie(baseUrl)).cookie;
  const health = await call("GET", "/health");
  assert.equal(health.status, "ok");
  assert.equal(health.database, "ok");
  log(`health ok (${health.version})`);

  const [initialStats, initialSteps, initialCases, initialSuites, initialPlans] = await Promise.all([
    call("GET", "/stats"),
    call("GET", "/steps"),
    call("GET", "/cases"),
    call("GET", "/suites"),
    call("GET", "/plans"),
  ]);
  assert.equal(initialStats.steps, initialSteps.length);
  assert.equal(initialStats.cases, initialCases.length);
  assert.equal(initialStats.suites, initialSuites.length);
  assert.equal(initialStats.plans, initialPlans.length);
  log("dashboard stats match library counts, including empty sections");

  const step = await call("POST", "/steps", {
    title: `${runId} — общий шаг`,
    description: "Проверяет приоритет переменных",
    body: "env={{env}} | shared={{shared}} | suite={{suiteOnly}} | plan={{planOnly}} | case={{caseOnly}}",
    expected: "Ожидается {{env}} / {{shared}} / {{suiteOnly}} / {{planOnly}} / {{caseOnly}}",
  }, 201);
  assert.equal(step.expected, "Ожидается {{env}} / {{shared}} / {{suiteOnly}} / {{planOnly}} / {{caseOnly}}");
  made.step = step.id;

  const caseB = await call("POST", "/cases", {
    title: `${runId} — вложенный B`,
    description: "Использует общий шаг и переопределяет shared",
    variables: { shared: "B" },
    items: [{ type: "step", refId: step.id }],
  }, 201);
  made.caseB = caseB.id;

  const caseA = await call("POST", "/cases", {
    title: `${runId} — родительский A`,
    description: "Содержит шаг и вложенный кейс B",
    variables: { env: "caseA", shared: "A", caseOnly: "CA" },
    items: [
      { type: "step", refId: step.id },
      { type: "case", refId: caseB.id },
    ],
  }, 201);
  made.caseA = caseA.id;
  assert.equal(caseA.stepCount, 1);
  assert.equal(caseA.nestedCount, 1);
  assert.equal(caseA.items[1].type, "case");
  assert.equal(caseA.items[1].case.title, `${runId} — вложенный B`);
  log("nested case graph and ordered items created");

  // Direct reference A -> B makes A unreachable from B. Adding B -> A would
  // close a cycle and must be rejected by the graph validation.
  const cycle = await call("PUT", `/cases/${caseB.id}`, {
    title: caseB.title,
    description: caseB.description,
    variables: caseB.variables,
    items: [{ type: "case", refId: caseA.id }, { type: "step", refId: step.id }],
  }, 400);
  assert.equal(cycle.error.code, "invalid_reference");
  const caseBCheck = await call("GET", `/cases/${caseB.id}`);
  assert.equal(caseBCheck.items.length, 1);
  assert.equal(caseBCheck.items[0].type, "step");
  log("indirect cycle rejected without corrupting B");

  const suite = await call("POST", "/suites", {
    title: `${runId} — сьют`,
    description: "Сьют с переопределением переменных",
    variables: { shared: "suite", suiteOnly: "S" },
    caseIds: [caseA.id, caseB.id],
  }, 201);
  made.suite = suite.id;

  const plan = await call("POST", "/plans", {
    title: `${runId} — план`,
    description: "Сьют + прямой кейс",
    variables: { env: "plan", shared: "plan", planOnly: "P", suiteOnly: "PS", caseOnly: "PC" },
    entries: [{ type: "suite", refId: suite.id }, { type: "case", refId: caseB.id }],
  }, 201);
  made.plan = plan.id;
  log("suite and plan created");

  const caseRender = await call("GET", `/cases/${caseA.id}/render`);
  assert.equal(caseRender.id, caseA.id);
  assert.equal(caseRender.items[0].step.renderedBody, "env=caseA | shared=A | suite={{suiteOnly}} | plan={{planOnly}} | case=CA");
  assert.equal(caseRender.items[1].case.scope.shared, "B");
  const suiteRender = await call("GET", `/suites/${suite.id}/render`);
  assert.equal(suiteRender.suite.id, suite.id);
  assert.equal(suiteRender.cases.length, 2);
  assert.equal(suiteRender.cases[0].items[0].step.renderedBody, "env=caseA | shared=A | suite=S | plan={{planOnly}} | case=CA");
  assert.equal(suiteRender.cases[0].items[1].case.items[0].step.renderedBody, "env=caseA | shared=B | suite=S | plan={{planOnly}} | case=CA");
  log("case and suite rendering use their local scopes");

  const rendered = await call("GET", `/plans/${plan.id}/render`);
  assert.equal(rendered.cases.length, 3);
  assert.equal(rendered.missingVariables?.length || 0, 0);

  const parent = rendered.cases[0];
  assert.equal(parent.id, caseA.id);
  assert.equal(parent.entryIndex, 0);
  assert.equal(parent.suite.title, `${runId} — сьют`);
  assert.equal(parent.items[0].step.renderedBody, "env=caseA | shared=A | suite=S | plan=P | case=CA");
  assert.equal(parent.items[0].step.renderedExpected, "Ожидается caseA / A / S / P / CA");

  const nested = parent.items[1].case;
  assert.equal(nested.id, caseB.id);
  assert.equal(nested.suite, undefined);
  assert.equal(nested.entryIndex, undefined);
  assert.equal(nested.items[0].step.renderedBody, "env=caseA | shared=B | suite=S | plan=P | case=CA");
  assert.equal(nested.items[0].step.renderedExpected, "Ожидается caseA / B / S / P / CA");
  assert.equal(nested.scope.shared, "B");
  assert.equal(nested.scope.suiteOnly, "S");

  const direct = rendered.cases[2];
  assert.equal(direct.entryIndex, 1);
  assert.equal(direct.id, caseB.id);
  assert.equal(direct.suite, undefined);
  assert.equal(direct.items[0].step.renderedBody, "env=plan | shared=B | suite=PS | plan=P | case=PC");
  assert.equal(direct.items[0].step.renderedExpected, "Ожидается plan / B / PS / P / PC");
  assert.equal(direct.scope.caseOnly, "PC");
  log("plan rendering resolved plan < suite < case priority and nested inheritance");

  // Named value sets list their values once in the plan.
  const roleSet = await call("POST", "/value-sets", {
    title: `${runId} — роли`, description: "Роли для вариантов", values: ["admin", "user"],
  }, 201);
  made.sets.push(roleSet.id);
  const emailSet = await call("POST", "/value-sets", {
    title: `${runId} — email`, description: "Email для вариантов", values: ["a@example.test", "b@example.test"],
  }, 201);
  made.sets.push(emailSet.id);
  const variantStep = await call("POST", "/steps", {
    title: `${runId} — вариант`, description: "Шаг с двумя наборами", body: "{{role}} / {{email}}", expected: "Ожидается {{role}} и {{email}}",
  }, 201);
  made.variantStep = variantStep.id;
  const variantCase = await call("POST", "/cases", {
    title: `${runId} — вариантный кейс`, description: "Использует два набора", variables: { role: `{{@set:${roleSet.id}}}`, email: `{{@set:${emailSet.id}}}` },
    items: [{ type: "step", refId: variantStep.id }],
  }, 201);
  made.variantCase = variantCase.id;
  const variantPlan = await call("POST", "/plans", {
    title: `${runId} — вариантный план`, description: "План с набором значений", variables: {}, entries: [{ type: "case", refId: variantCase.id }],
  }, 201);
  made.variantPlan = variantPlan.id;
  const renderedVariantCase = await call("GET", `/plans/${variantPlan.id}/render`);
  assert.equal(renderedVariantCase.cases.length, 1);
  const listedCase = renderedVariantCase.cases[0];
  assert.equal(listedCase.scope.role, "admin");
  assert.equal(listedCase.scope.email, "a@example.test");
  assert.equal(listedCase.items[0].step.renderedBody, "admin / a@example.test");
  assert.equal(listedCase.items[0].step.renderedExpected, "Ожидается admin и a@example.test");
  assert.equal(listedCase.setVariables.length, 2);
  const setVariables = Object.fromEntries(listedCase.setVariables.map((entry) => [entry.name, entry]));
  assert.equal(setVariables.role.setTitle, `${runId} — роли`);
  assert.deepEqual(setVariables.role.values, ["admin", "user"]);
  assert.equal(setVariables.role.selected, "admin");
  assert.deepEqual(setVariables.email.values, ["a@example.test", "b@example.test"]);
  assert.equal(setVariables.email.selected, "a@example.test");
  const setConflict = await call("DELETE", `/value-sets/${roleSet.id}`, undefined, 409);
  assert.equal(setConflict.error.code, "in_use");
  log("value sets are listed once in the plan and guard deletion");

  const stepDetail = await call("GET", `/steps/${step.id}`);
  assert.equal(stepDetail.usageCount, 2);
  assert.equal(stepDetail.expected, "Ожидается {{env}} / {{shared}} / {{suiteOnly}} / {{planOnly}} / {{caseOnly}}");

  const search = await call("GET", `/search?q=${encodeURIComponent(runId)}&limit=20`);
  assert.ok(search.steps.some((item) => item.id === step.id));
  assert.ok(search.cases.some((item) => item.id === caseA.id));
  const idSearch = await call("GET", `/search?q=${encodeURIComponent(step.id)}&limit=20`);
  assert.ok(idSearch.steps.some((item) => item.id === step.id));
  log("quick search finds title and ID");

  const stepConflict = await call("DELETE", `/steps/${step.id}`, undefined, 409);
  assert.equal(stepConflict.error.code, "in_use");
  const caseConflict = await call("DELETE", `/cases/${caseA.id}`, undefined, 409);
  assert.equal(caseConflict.error.code, "in_use");
  const suiteConflict = await call("DELETE", `/suites/${suite.id}`, undefined, 409);
  assert.equal(suiteConflict.error.code, "in_use");
  log("usage guards return 409 with references");

  const stats = await call("GET", "/stats");
  assert.ok(stats.steps >= 1 && stats.cases >= 2 && stats.plans >= 1);

  if (!keep) {
    await call("DELETE", `/plans/${variantPlan.id}`, undefined, 204);
    await call("DELETE", `/cases/${variantCase.id}`, undefined, 204);
    await call("DELETE", `/steps/${variantStep.id}`, undefined, 204);
    for (const setId of made.sets) {
      await call("DELETE", `/value-sets/${setId}`, undefined, 204);
    }
    await call("DELETE", `/plans/${plan.id}`, undefined, 204);
    await call("DELETE", `/suites/${suite.id}`, undefined, 204);
    await call("PUT", `/cases/${caseA.id}`, {
      title: caseA.title,
      description: caseA.description,
      variables: caseA.variables,
      items: [{ type: "step", refId: step.id }],
    });
    await call("DELETE", `/cases/${caseA.id}`, undefined, 204);
    await call("DELETE", `/cases/${caseB.id}`, undefined, 204);
    await call("DELETE", `/steps/${step.id}`, undefined, 204);
    made.plan = made.suite = made.caseA = made.caseB = made.step = null;
    made.variantPlan = made.variantCase = made.variantStep = null;
    made.sets = [];
    log("cleanup complete");
  } else {
    console.log(`KEEP=1 — created objects left in place (${runId})`);
  }

  console.log("\nSmoke test passed.");
}

main().catch(async (error) => {
  console.error(`\nSmoke test failed: ${error.message}`);
  if (!keep) {
    // Best-effort cleanup so repeated runs do not pollute the library.
    const safely = async (method, path, body, expected) => {
      try {
        if (path.includes("undefined") || path.includes("null")) return;
        await call(method, path, body, expected);
      } catch {
        // Ignore cleanup failures and keep the original error visible.
      }
    };
    if (made.variantPlan) await safely("DELETE", `/plans/${made.variantPlan}`, undefined, 204);
    if (made.variantCase) await safely("DELETE", `/cases/${made.variantCase}`, undefined, 204);
    if (made.variantStep) await safely("DELETE", `/steps/${made.variantStep}`, undefined, 204);
    for (const setId of made.sets || []) await safely("DELETE", `/value-sets/${setId}`, undefined, 204);
    if (made.plan) await safely("DELETE", `/plans/${made.plan}`, undefined, 204);
    if (made.suite) await safely("DELETE", `/suites/${made.suite}`, undefined, 204);
    if (made.caseA && made.step) {
      await safely("PUT", `/cases/${made.caseA}`, {
        title: `${runId} — родительский A`,
        description: "Содержит шаг и вложенный кейс B",
        variables: { env: "caseA", shared: "A", caseOnly: "CA" },
        items: [{ type: "step", refId: made.step }],
      }, 200);
    }
    if (made.caseA) await safely("DELETE", `/cases/${made.caseA}`, undefined, 204);
    if (made.caseB) await safely("DELETE", `/cases/${made.caseB}`, undefined, 204);
    if (made.step) await safely("DELETE", `/steps/${made.step}`, undefined, 204);
  }
  process.exitCode = 1;
});
