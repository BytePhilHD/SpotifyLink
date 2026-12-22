const form = document.getElementById("login-form");
const passwordInput = document.getElementById("pw");
const loginButton = document.getElementById("login-button");
const errorText = document.getElementById("login-error");

const LOGIN_TIMEOUT_MS = 8000;

let ws = null;
let loginTimer = null;

function showError(message) {
  clearTimeout(loginTimer);
  loginButton.disabled = false;
  errorText.textContent = message;
  errorText.hidden = false;
}

function login(password) {
  // One connection per attempt, so an expired connection can never swallow a login.
  if (ws) {
    ws.onmessage = null;
    ws.onclose = null;
    ws.close();
  }

  const protocol = location.protocol === "http:" ? "ws://" : "wss://";
  ws = new WebSocket(protocol + location.host + "/login");
  ws.onopen = () => ws.send("LOGIN: " + password);
  ws.onmessage = (messageEvent) => {
    const answer = messageEvent.data;
    ws.onclose = null;
    if (answer.startsWith("CORRECT ")) {
      clearTimeout(loginTimer);
      location.href = "/admin.html?" + answer.replace("CORRECT ", "");
    } else {
      passwordInput.setAttribute("aria-invalid", "true");
      showError("Das Passwort stimmt nicht.");
      passwordInput.select();
    }
  };
  ws.onclose = () => showError("Der Server ist nicht erreichbar. Versuch es noch einmal.");

  clearTimeout(loginTimer);
  loginTimer = setTimeout(
    () => showError("Der Server antwortet nicht. Versuch es noch einmal."),
    LOGIN_TIMEOUT_MS
  );
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!passwordInput.value) {
    showError("Gib das Passwort ein.");
    passwordInput.focus();
    return;
  }
  errorText.hidden = true;
  loginButton.disabled = true;
  login(passwordInput.value);
});

passwordInput.addEventListener("input", () => {
  passwordInput.removeAttribute("aria-invalid");
  errorText.hidden = true;
});

// Coming back from the admin page restores this one with the button still disabled.
window.addEventListener("pageshow", () => {
  loginButton.disabled = false;
});
