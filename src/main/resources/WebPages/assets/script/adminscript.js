let sessionCode = null;

startApp({
  auth: { adminCode: location.search.replace("?", "") },
  onForbidden: () => {
    location.href = "/login.html";
  },
  onMessage: (message) => {
    if (message["auth-url"] !== undefined) {
      location.href = message["auth-url"];
      return;
    }
    if (message.user !== undefined) {
      byId("username").textContent = message.user;
    }
    if (message.running !== undefined) {
      setSwitch(message.running);
    }
    if (message.sessionCode !== undefined) {
      showSessionCode(message.sessionCode);
    }
  },
});

/* Playback */

byId("back-button").onclick = () => send("BACK");
byId("play-button").onclick = () => send("PLAYPAUSE");
byId("forward-button").onclick = () => send("NEXT");

/* Settings */

const stateSwitch = byId("toggle-state");

function setSwitch(on) {
  stateSwitch.setAttribute("aria-checked", String(on));
}

stateSwitch.onclick = () => {
  if (send("TOGGLE-STATE")) {
    setSwitch(stateSwitch.getAttribute("aria-checked") !== "true");
  }
};

byId("change-user-button").onclick = () => send("CHANGEUSER");

const newCodeDialog = byId("new-code-dialog");

byId("generate-session-code").onclick = () => {
  newCodeDialog.returnValue = "";
  newCodeDialog.showModal();
};
newCodeDialog.addEventListener("close", () => {
  if (newCodeDialog.returnValue === "confirm") {
    send("NEW-SESSION");
  }
});

/* Sharing */

const shareButton = byId("share-session-button");
const copyButton = byId("copy-session-button");
let copyTimer = null;

function showSessionCode(code) {
  sessionCode = code;
  byId("session-code").textContent = code;
  byId("guest-link").href = "/?" + code;
  shareButton.disabled = false;
  copyButton.disabled = false;
}

function sessionLink() {
  return location.origin + "/?" + sessionCode + "/";
}

shareButton.onclick = () => {
  const shareData = {
    title: "Partykeller Music",
    text: `Füge Songs zur Warteschlange hinzu!\nZugangscode: ${sessionCode} oder nutze den Link:\n`,
    url: sessionLink(),
  };
  if (navigator.share) {
    navigator.share(shareData).catch((err) => {
      console.error("Share failed:", err.message);
    });
  } else {
    const text = `${shareData.title}\n${shareData.text}${shareData.url}`;
    window.open("https://api.whatsapp.com/send?text=" + encodeURIComponent(text), "_blank");
  }
};

copyButton.onclick = async () => {
  const copied = await copyText(sessionLink());
  copyButton.textContent = copied ? "Kopiert" : "Kopieren nicht möglich";
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => {
    copyButton.textContent = "Link kopieren";
  }, 2000);
};

async function copyText(text) {
  // The clipboard API only exists on https and localhost, but the app often runs on
  // plain http in the local network.
  if (navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      // Fall through to the old way.
    }
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.append(area);
  area.select();
  const copied = document.execCommand("copy");
  area.remove();
  copyButton.focus();
  return copied;
}
