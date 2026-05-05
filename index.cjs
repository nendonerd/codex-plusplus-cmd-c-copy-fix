let disposers = [];
let attachedWebContents = new WeakSet();

function disposeAll() {
  for (const dispose of disposers.splice(0)) {
    try {
      dispose();
    } catch {}
  }
}

function isPlainCopyInput(input) {
  if (!input || input.type !== "keyDown") return false;

  const key = String(input.key || "").toLowerCase();
  const code = String(input.code || "");
  const isC = key === "c" || code === "KeyC";
  if (!isC || input.alt || input.shift) return false;

  if (process.platform === "darwin") {
    return input.meta === true && input.control !== true;
  }

  return input.control === true && input.meta !== true;
}

function isPlainCopyKeyboardEvent(event) {
  const key = String(event.key || "").toLowerCase();
  const code = String(event.code || "");
  const isC = key === "c" || code === "KeyC";
  if (!isC || event.altKey || event.shiftKey) return false;

  const isMac = /Mac|iPhone|iPad|iPod/.test(navigator.platform || "");
  if (isMac) {
    return event.metaKey === true && event.ctrlKey !== true;
  }

  return event.ctrlKey === true && event.metaKey !== true;
}

function startMain(api) {
  const { app, webContents } = require("electron");
  const log = api.log || console;

  function attachToWebContents(wc) {
    if (!wc || wc.isDestroyed() || attachedWebContents.has(wc)) return;
    attachedWebContents.add(wc);

    const onBeforeInput = (_event, input) => {
      if (!isPlainCopyInput(input) || wc.isDestroyed()) return;

      try {
        wc.copy();
      } catch (error) {
        log.warn("webContents.copy() failed", String(error && error.message ? error.message : error));
      }
    };

    const onDestroyed = () => {
      try {
        wc.removeListener("before-input-event", onBeforeInput);
      } catch {}
    };

    wc.on("before-input-event", onBeforeInput);
    wc.once("destroyed", onDestroyed);

    disposers.push(() => {
      try {
        wc.removeListener("before-input-event", onBeforeInput);
        wc.removeListener("destroyed", onDestroyed);
      } catch {}
    });
  }

  for (const wc of webContents.getAllWebContents()) {
    attachToWebContents(wc);
  }

  const onCreated = (_event, wc) => attachToWebContents(wc);
  app.on("web-contents-created", onCreated);
  disposers.push(() => app.removeListener("web-contents-created", onCreated));

  log.info("Cmd-C main copy fallback attached");
}

async function writeClipboardText(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall through to execCommand. Some Electron app schemes expose the
      // Clipboard API but still reject writeText without user activation.
    }
  }

  const selection = window.getSelection();
  const ranges = [];
  if (selection) {
    for (let index = 0; index < selection.rangeCount; index += 1) {
      ranges.push(selection.getRangeAt(index));
    }
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "true");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  textarea.style.top = "0";
  document.body.appendChild(textarea);
  textarea.select();

  try {
    document.execCommand("copy");
  } finally {
    textarea.remove();
    if (selection && ranges.length > 0) {
      selection.removeAllRanges();
      for (const range of ranges) {
        selection.addRange(range);
      }
    }
  }
}

function startRenderer(api) {
  const log = api.log || console;

  const onKeyDown = (event) => {
    if (!isPlainCopyKeyboardEvent(event)) return;

    const selection = window.getSelection();
    const text = selection && !selection.isCollapsed ? selection.toString() : "";
    if (!text) return;

    event.preventDefault();
    event.stopImmediatePropagation();

    writeClipboardText(text).catch((error) => {
      log.warn("renderer clipboard copy failed", String(error && error.message ? error.message : error));
    });
  };

  document.addEventListener("keydown", onKeyDown, true);
  disposers.push(() => document.removeEventListener("keydown", onKeyDown, true));

  log.info("Cmd-C renderer selection fallback attached");
}

module.exports = {
  start(api) {
    disposeAll();
    attachedWebContents = new WeakSet();

    if (api.process === "main") {
      startMain(api);
      return;
    }

    startRenderer(api);
  },

  stop() {
    disposeAll();
    attachedWebContents = new WeakSet();
  }
};
