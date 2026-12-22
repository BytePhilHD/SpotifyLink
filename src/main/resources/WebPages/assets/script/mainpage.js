// The code is the whole query string, e.g. "/?ABCDE" or "/?ABCDE/" from a shared link.
const sessionCode = (location.search.match(/^\?([a-z]+)/i) || ["", ""])[1].toUpperCase();

/* Session code */

const codeInput = byId("code-input");
const codeError = byId("code-error");

function showCodePage(error) {
  byId("player-page").hidden = true;
  byId("code-page").hidden = false;
  byId("ambient-cover").classList.remove("is-loaded");
  showCodeError(error);
  codeInput.focus();
}

function showCodeError(message) {
  codeError.textContent = message || "";
  codeError.hidden = !message;
  codeInput.setAttribute("aria-invalid", message ? "true" : "false");
}

codeInput.addEventListener("input", () => showCodeError(""));

byId("code-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const code = codeInput.value.replace(/[^a-z]/gi, "").toUpperCase();
  if (!code) {
    showCodeError("Gib den Session-Code ein.");
    codeInput.focus();
    return;
  }
  location.search = code;
});

/* Queue */

const queue = byId("queue");

// The server only polls the queue while somebody is actually looking at it.
queue.addEventListener("toggle", () => {
  send("queue-subscribe", queue.open ? "on" : "off");
});

function showQueue(songs) {
  byId("queue-list").replaceChildren(...songs.slice(0, 3).map(createSongItem));
  byId("queue-empty").textContent = "Die Warteschlange ist leer. Such dir einen Song aus.";
  byId("queue-empty").hidden = songs.length > 0;
}

/* Start */

if (sessionCode) {
  byId("player-page").hidden = false;
  startApp({
    auth: { sessionCode: sessionCode },
    onOpen: () => {
      if (queue.open) {
        send("queue-subscribe", "on");
      }
    },
    onForbidden: () =>
      showCodePage(`Der Code ${sessionCode} ist nicht gültig. Frag den Host nach dem aktuellen Code.`),
    onMessage: (message) => {
      if (message.type === "queue") {
        showQueue(message.results);
      }
    },
  });
} else {
  showCodePage();
}
