// Everything the guest and the admin page share: the connection to the server,
// the current song and the search. Each page calls startApp() with its own parts.

const MAX_RECONNECT_DELAY = 15000;
const OFFLINE_NOTICE_DELAY_MS = 1500;
const SEARCH_DEBOUNCE_MS = 250;
const SEARCH_TIMEOUT_MS = 12000;
const ADD_SONG_TIMEOUT_MS = 8000;

const byId = (id) => document.getElementById(id);

/* Connection */

let ws = null;
let stopped = false;
let page = null;

// A single reconnect timer, so a flaky connection cannot stack up timers.
let reconnectTimer = null;
let reconnectDelay = 1000;
let offlineTimer = null;

/**
 * auth: fields sent along with every message ({ sessionCode } or { adminCode })
 * onOpen: called after every (re)connect
 * onForbidden: the server does not accept the code
 * onMessage: gets every message that is not handled here
 */
function startApp(options) {
  page = options;
  setupSearch();
  connect();

  // Phones cut the connection in the background. Do not wait for the timer then.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && reconnectTimer) {
      reconnectDelay = 1000;
      connect();
    }
  });
}

function stopApp() {
  stopped = true;
  clearTimeout(reconnectTimer);
  clearTimeout(offlineTimer);
  byId("offline").hidden = true;
  if (ws) {
    ws.close();
  }
}

function connect() {
  if (stopped) {
    return;
  }
  clearTimeout(reconnectTimer);
  reconnectTimer = null;

  const protocol = location.protocol === "http:" ? "ws://" : "wss://";
  ws = new WebSocket(protocol + location.host + "/main");

  ws.onopen = () => {
    reconnectDelay = 1000;
    clearTimeout(offlineTimer);
    offlineTimer = null;
    byId("offline").hidden = true;
    // Ask for the current state once. Everything after that is pushed by the server.
    send("refresh");
    if (searchUnsent) {
      sendSearch();
    }
    if (page.onOpen) {
      page.onOpen();
    }
  };
  ws.onmessage = handleMessage;
  ws.onclose = () => {
    failPendingSearch();
    scheduleReconnect();
  };
}

function scheduleReconnect() {
  if (stopped || reconnectTimer) {
    return;
  }
  if (!offlineTimer) {
    // Short interruptions are not worth a notice.
    offlineTimer = setTimeout(() => {
      byId("offline").hidden = false;
    }, OFFLINE_NOTICE_DELAY_MS);
  }
  reconnectTimer = setTimeout(connect, reconnectDelay);
  reconnectDelay = Math.min(reconnectDelay * 2, MAX_RECONNECT_DELAY);
}

// The server silently drops a message that equals the previous search. A search that is sent
// again on purpose, e.g. after a timeout, would never be answered without this number.
let requestId = 0;

function send(action, content) {
  if (stopped || !ws || ws.readyState !== WebSocket.OPEN) {
    return false;
  }
  ws.send(
    JSON.stringify({
      ...page.auth,
      action: action,
      content: content === undefined ? "" : content,
      requestId: ++requestId,
    })
  );
  return true;
}

function handleMessage(messageEvent) {
  const text = messageEvent.data;

  if (text === "forbidden" || text === "close") {
    stopApp();
    page.onForbidden();
    return;
  }
  if (text.startsWith("QUEUE-LENGTH: ")) {
    finishAddSong(Number(text.replace("QUEUE-LENGTH: ", "")));
    return;
  }

  let message;
  try {
    message = JSON.parse(text);
  } catch (e) {
    console.error("Error parsing JSON:", e);
    return;
  }

  if (message.type === "search") {
    showSearchResults(message.results);
  } else if (message.type === "played-update") {
    // Somebody requested a song, so the markers on open search results are stale.
    refreshSearch();
  } else if (message.type === undefined && message["auth-url"] === undefined) {
    showState(message);
  }
  if (page.onMessage) {
    page.onMessage(message);
  }
}

/* Current song */

function showImage(img, src) {
  if (img.getAttribute("src") === src) {
    return;
  }
  img.classList.remove("is-loaded");
  if (!src) {
    img.removeAttribute("src");
    return;
  }
  img.onload = () => img.classList.add("is-loaded");
  img.src = src;
}

function showState(state) {
  const active = state.active !== false;
  setPaused(!active);

  if (state["Not-playing"]) {
    byId("song-name").textContent = active ? "Gerade läuft nichts" : "Gerade pausiert";
    byId("song-artists").textContent = active
      ? "Sobald ein Song startet, siehst du ihn hier."
      : "Songwünsche sind im Moment nicht möglich.";
  } else {
    byId("song-name").textContent = state.name || "";
    byId("song-artists").textContent = state.artists || "";
  }

  showImage(byId("song-cover"), state.albumImageUrl || "");
  showImage(byId("ambient-cover"), state.albumImageUrl || "");

  const link = byId("song-link");
  if (state.uri && state.uri.startsWith("spotify:")) {
    link.href = state.uri;
  } else {
    link.removeAttribute("href");
  }
}

function setPaused(paused) {
  document.body.classList.toggle("is-paused", paused);
  searchInput.disabled = paused;
  if (paused) {
    // An outstanding search is not answered anymore once the server is paused.
    lastQuery = null;
    lastResults = null;
    clearSearch();
  }
}

/* Song lists */

function createSongItem(song) {
  const item = document.createElement("li");
  item.className = "song";

  // Browsers draw a frame around an image without a source, so use a plain box then.
  const cover = document.createElement(song.albumImageUrl ? "img" : "div");
  cover.className = "song-cover";
  if (song.albumImageUrl) {
    cover.alt = "";
    cover.src = song.albumImageUrl;
  }

  const text = document.createElement("div");
  text.className = "song-text";
  text.append(createLine("song-name", song.name), createLine("song-artists", song.artists));

  item.append(cover, text);
  return item;
}

function createLine(className, content) {
  const line = document.createElement("p");
  line.className = className;
  line.textContent = content;
  line.title = content;
  return line;
}

/* Search */

const searchInput = byId("searchbar");
const searchStatus = byId("search-status");
const searchList = byId("search-results");
const searchClear = byId("search-clear");

const SEARCH_HINT = "Tipp: Mit Titel und Künstler findest du den Song am schnellsten.";

let searchDebounceTimer = null;
let searchTimer = null;
let addSongTimer = null;
let addingSong = null;

// The last answer is kept, so typing the same query again does not need another search.
let lastQuery = null;
let lastResults = null;

// Set while a search waits for the connection. Only for searches that were never sent: a search
// the server fails on closes the connection, so repeating it would reconnect in a loop.
let searchUnsent = false;

function setupSearch() {
  setStatus(SEARCH_HINT);
  // Somebody may have been typing before this script was loaded.
  updateSearchLayout();
  searchUnsent = currentQuery() !== "";

  // Debounced, so holding down a key does not trigger one Spotify search per character.
  searchInput.addEventListener("input", () => {
    updateSearchLayout();
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(sendSearch, SEARCH_DEBOUNCE_MS);
  });
  byId("search-form").addEventListener("submit", (event) => {
    event.preventDefault();
    clearTimeout(searchDebounceTimer);
    sendSearch();
    // Closes the keyboard on phones, so the results are visible.
    searchInput.blur();
  });
  searchClear.addEventListener("click", () => {
    clearSearch();
    setStatus(SEARCH_HINT);
    searchInput.focus();
  });
}

function currentQuery() {
  return searchInput.value.trim();
}

function setStatus(message, tone) {
  searchStatus.textContent = message;
  searchStatus.dataset.tone = tone || "";
}

function updateSearchLayout() {
  const searching = currentQuery() !== "";
  document.body.classList.toggle("is-searching", searching);
  searchClear.hidden = searchInput.value === "";
}

function clearSearch() {
  clearTimeout(searchDebounceTimer);
  clearTimeout(searchTimer);
  searchTimer = null;
  searchUnsent = false;
  searchInput.value = "";
  showSongs([]);
  updateSearchLayout();
}

function sendSearch() {
  if (addingSong) {
    return;
  }
  const query = currentQuery();
  if (!query) {
    clearSearch();
    setStatus(SEARCH_HINT);
    return;
  }
  if (query.toLowerCase() === lastQuery) {
    if (lastResults) {
      showSearchResults(lastResults);
    }
    return;
  }
  if (!send("search", query)) {
    searchUnsent = true;
    showSongs([]);
    setStatus("Keine Verbindung. Die Suche startet, sobald sie wieder steht.");
    return;
  }
  searchUnsent = false;
  lastQuery = query.toLowerCase();
  lastResults = null;
  showSearchLoading();
}

/** Asks for the same query again without touching what is on the screen. */
function refreshSearch() {
  lastResults = null;
  lastQuery = null;
  const query = currentQuery();
  if (query && !addingSong && send("search", query)) {
    lastQuery = query.toLowerCase();
  }
}

function showSearchLoading() {
  setStatus("");
  searchList.classList.add("is-loading");
  searchList.setAttribute("aria-busy", "true");
  if (!searchList.children.length) {
    for (let i = 0; i < 3; i++) {
      const item = createSongItem({ name: "", artists: "" });
      item.setAttribute("aria-hidden", "true");
      item.querySelectorAll("p").forEach((line) => {
        const bar = document.createElement("span");
        bar.className = "placeholder-line";
        line.replaceWith(bar);
      });
      searchList.append(item);
    }
  }
  clearTimeout(searchTimer);
  searchTimer = setTimeout(failPendingSearch, SEARCH_TIMEOUT_MS);
}

function failPendingSearch() {
  const pending = searchTimer !== null;
  lastQuery = null;
  lastResults = null;
  if (pending) {
    failSearch("Die Suche hat nicht geklappt. Versuch es noch einmal.");
  }
}

function failSearch(message) {
  clearTimeout(searchTimer);
  searchTimer = null;
  lastQuery = null;
  showSongs([]);
  setStatus(message, "error");
}

function showSearchResults(results) {
  clearTimeout(searchTimer);
  searchTimer = null;
  lastResults = results;
  if (!currentQuery() || addingSong) {
    return;
  }
  showSongs(results);
  setStatus(results.length ? "" : "Nichts gefunden. Probier es mit Titel und Künstler.");
}

function showSongs(songs) {
  searchList.classList.remove("is-loading");
  searchList.removeAttribute("aria-busy");
  searchList.replaceChildren(...songs.map(createResultItem));
}

function createResultItem(song) {
  const item = createSongItem(song);
  if (song.inQueue) {
    item.querySelector(".song-text").append(createLine("song-note", "Schon gewünscht"));
  }

  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn";
  button.textContent = "Hinzufügen";
  button.setAttribute("aria-label", `${song.name} von ${song.artists} hinzufügen`);
  button.addEventListener("click", () => addSong(song));
  item.append(button);
  return item;
}

function setResultButtonsDisabled(disabled) {
  searchList.querySelectorAll("button").forEach((button) => {
    button.disabled = disabled;
  });
}

function addSong(song) {
  if (addingSong) {
    return;
  }
  if (!send("add-song", song.uri)) {
    setStatus("Keine Verbindung. Versuch es gleich noch einmal.", "error");
    return;
  }
  clearTimeout(searchDebounceTimer);
  addingSong = song;
  searchInput.readOnly = true;
  setResultButtonsDisabled(true);
  setStatus(`„${song.name}“ wird hinzugefügt …`);
  addSongTimer = setTimeout(() => {
    endAddSong();
    setStatus(
      `Keine Rückmeldung zu „${song.name}“. Schau kurz in die Warteschlange, bevor du es noch einmal versuchst.`,
      "error"
    );
  }, ADD_SONG_TIMEOUT_MS);
}

function endAddSong() {
  clearTimeout(addSongTimer);
  addingSong = null;
  searchInput.readOnly = false;
  setResultButtonsDisabled(false);
}

/** minutes is -1 when the server could not find the song in the queue (yet). */
function finishAddSong(minutes) {
  if (!addingSong) {
    return;
  }
  const name = addingSong.name;
  endAddSong();
  clearSearch();
  if (minutes < 0) {
    setStatus(`„${name}“ wurde gesendet. Die Warteschlange wird noch aktualisiert.`);
  } else if (minutes <= 1) {
    setStatus(`„${name}“ ist drin und läuft gleich.`, "success");
  } else {
    setStatus(`„${name}“ ist drin und läuft in etwa ${minutes} Minuten.`, "success");
  }
}
