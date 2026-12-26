import { api } from "./api.js";
import { initTheme } from "./theme.js";

const form = document.querySelector(".auth-form");
const username = document.querySelector("#auth-username");
const password = document.querySelector("#auth-password");
const errorNode = document.querySelector("[data-auth-error]");
const submit = document.querySelector("[data-auth-submit]");

initTheme();

function showError(message) {
  errorNode.textContent = message;
  errorNode.classList.remove("hidden");
}

function setBusy(busy) {
  submit.disabled = busy;
  submit.textContent = busy ? "Входим…" : "Войти";
  username.disabled = busy;
  password.disabled = busy;
}

async function checkSession() {
  try {
    const status = await api.authStatus();
    if (status.authenticated) {
      window.location.replace("/");
      return;
    }
  } catch {
    // The form still works if the status endpoint is temporarily unavailable.
  }
  username.focus();
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = username.value.trim();
  const secret = password.value;
  if (!name || !secret) {
    showError("Введите логин и пароль");
    (name ? password : username).focus();
    return;
  }
  errorNode.classList.add("hidden");
  setBusy(true);
  try {
    await api.login(name, secret);
    window.location.replace("/");
  } catch (failure) {
    showError(failure?.message || "Не удалось войти");
    password.select();
    setBusy(false);
  }
});

checkSession();
