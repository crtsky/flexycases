#!/usr/bin/env node
/**
 * Creates a realistic demo library for screenshots and manual exploration.
 * The script is intentionally one-shot: if the demo plan already exists it
 * exits without creating duplicates.
 *
 *   BASE_URL=http://localhost:8080 node scripts/demo.mjs
 */

import { authCookie, withCookie } from "./test-auth.mjs";

const baseUrl = (process.env.BASE_URL || "http://localhost:8080").replace(/\/+$/, "");
const planTitle = "Демо · Регресс перед релизом";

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
    try { payload = JSON.parse(text); } catch { payload = text; }
  }
  if (response.status !== expectedStatus) {
    throw new Error(`${method} ${path}: expected HTTP ${expectedStatus}, got ${response.status}: ${text}`);
  }
  return payload;
}

async function main() {
  sessionCookie = (await authCookie(baseUrl)).cookie;
  const existing = await call("GET", `/search?q=${encodeURIComponent(planTitle)}&limit=5`);
  if (existing.plans.some((plan) => plan.title === planTitle)) {
    console.log(`Demo already exists: ${existing.plans.find((plan) => plan.title === planTitle).id}`);
    return;
  }

  const step = (title, description, body, expected) => call("POST", "/steps", { title, description, body, expected }, 201);

  const loginStep = await step("Открыть страницу входа", "Старт сценария авторизации", "Открыть {{base_url}}/login", "Открывается форма входа с полями логина и пароля.");
  const signInStep = await step("Войти в систему", "Авторизация тестовым пользователем", "Ввести логин {{login}}\nВвести пароль {{password}}\nНажать «Войти»", "Открывается личный кабинет пользователя «{{user_name}}».");
  const catalogStep = await step("Открыть каталог", "Переход к списку товаров", "Открыть {{base_url}}/catalog", "Отображается каталог товаров.");
  const addStep = await step("Добавить товар в корзину", "Добавление товара из каталога", "Найти товар «{{product_name}}»\nНажать «В корзину»", "Счётчик корзины увеличивается, товар «{{product_name}}» доступен в корзине.");
  const basketStep = await step("Проверить корзину", "Сверка количества в корзине", "Открыть корзину", "В корзине ровно {{quantity}} шт. товара «{{product_name}}».");
  const checkoutStep = await step("Оформить заказ", "Финальный шаг оформления", "Нажать «Оформить заказ»", "Появляется сообщение «{{expected_message}}».");
  const recoveryStep = await step("Запросить восстановление", "Отправка письма для сброса пароля", "Нажать «Забыли пароль?» и ввести {{email}}", "Отображается подтверждение отправки письма на {{email}}.");

  const successCase = await call("POST", "/cases", {
    title: "Успешный вход",
    description: "Пользователь входит под тестовыми данными и видит личный кабинет.",
    variables: { login: "demo.user@example.test", password: "demo-password", user_name: "Демо-пользователь" },
    items: [{ type: "step", refId: loginStep.id }, { type: "step", refId: signInStep.id }],
  }, 201);

  const basketCase = await call("POST", "/cases", {
    title: "Товар в корзине",
    description: "Найти товар в каталоге, добавить его и проверить количество.",
    variables: { product_name: "Кофе в зёрнах", quantity: "2" },
    items: [
      { type: "step", refId: catalogStep.id },
      { type: "step", refId: addStep.id },
      { type: "step", refId: basketStep.id },
    ],
  }, 201);

  const recoveryCase = await call("POST", "/cases", {
    title: "Восстановление пароля",
    description: "Запрос письма для сброса пароля.",
    variables: { email: "demo.user@example.test" },
    items: [
      { type: "step", refId: loginStep.id },
      { type: "step", refId: recoveryStep.id },
    ],
  }, 201);

  const orderCase = await call("POST", "/cases", {
    title: "Оформление заказа",
    description: "Вложенный сценарий: вход, корзина и подтверждение заказа.",
    variables: {},
    items: [
      { type: "case", refId: successCase.id },
      { type: "case", refId: basketCase.id },
      { type: "step", refId: checkoutStep.id },
    ],
  }, 201);

  const suite = await call("POST", "/suites", {
    title: "Демо · Смоук заказа",
    description: "Авторизация, восстановление пароля и полный путь заказа.",
    variables: {
      base_url: "https://shop.example.test",
      expected_message: "Заказ оформлен",
    },
    caseIds: [successCase.id, orderCase.id, recoveryCase.id],
  }, 201);

  const plan = await call("POST", "/plans", {
    title: planTitle,
    description: "Демонстрационный план: сьют со вложенностями и отдельный кейс с переменными плана.",
    variables: {
      env: "stage",
      base_url: "https://shop.example.test",
      expected_message: "Заказ оформлен",
    },
    entries: [
      { type: "suite", refId: suite.id },
      { type: "case", refId: basketCase.id },
    ],
  }, 201);

  console.log(`Plan: ${plan.title}`);
  console.log(`URL: ${baseUrl}/#/plans/${plan.id}/preview`);
}

main().catch((error) => {
  console.error(`Demo setup failed: ${error.message}`);
  process.exitCode = 1;
});
