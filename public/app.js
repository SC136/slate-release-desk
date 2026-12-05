/**
 * Slate front end. No framework: a handful of DOM helpers, one fetch, and
 * localStorage for history. Rendering is textContent-only, never innerHTML
 * with model text.
 */

const $ = (selector) => document.querySelector(selector);

const HISTORY_KEY = "slate.history.v2";
const CONFIG_KEY = "slate.model.v2";

const state = {
  status: { model: "", endpoint: "", serverKey: false },
  config: { baseUrl: "", model: "", key: "" },
  variation: 1,
  busy: false,
  entry: null,
  history: [],
  timer: null,
  started: 0,
};

const els = {
  form: $("#briefForm"),
  topic: $("#topic"),
  genre: $("#genre"),
  tone: $("#tone"),
  audience: $("#audience"),
  details: $("#details"),
  generate: $("#generate"),
  example: $("#example"),
  note: $("#formNote"),
  empty: $("#empty"),
  loading: $("#loading"),
  loadingText: $("#loadingText"),
  loadingHint: $("#loadingHint"),
  result: $("#result"),
  sheetMeta: $("#sheetMeta"),
  historyWrap: $("#historyWrap"),
  history: $("#history"),
  clearHistory: $("#clearHistory"),
  modelBtn: $("#modelBtn"),
  modelLabel: $("#modelLabel"),
  modelDot: $("#modelDot"),
  dialog: $("#modelDialog"),
  dialogForm: $("#modelForm"),
  closeDialog: $("#closeDialog"),
  cfgBaseUrl: $("#cfgBaseUrl"),
  cfgModel: $("#cfgModel"),
  cfgKey: $("#cfgKey"),
  keyHint: $("#keyHint"),
  forgetKey: $("#forgetKey"),
  footNote: $("#footNote"),
};

/* ------------------------------------------------------------------ utils */

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function readJSON(storage, key, fallback) {
  try {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJSON(storage, key, value) {
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode, quota — the app still works, it just forgets */
  }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

function flash(button, label = "Copied") {
  const original = button.dataset.label || button.textContent;
  button.dataset.label = original;
  button.dataset.done = "1";
  button.textContent = label;
  setTimeout(() => {
    button.dataset.done = "0";
    button.textContent = original;
  }, 1400);
}

function copyButton(text, label = "Copy") {
  const button = el("button", "copy", label);
  button.type = "button";
  button.addEventListener("click", async () => {
    if (await copyText(text)) flash(button);
    else button.textContent = "Select manually";
  });
  return button;
}

function iconCopyButton(text) {
  const button = el("button", "iconbtn");
  button.type = "button";
  button.setAttribute("aria-label", "Copy title");
  button.innerHTML =
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';
  button.addEventListener("click", async () => {
    if (await copyText(text)) flash(button, "✓");
  });
  return button;
}

function hasKey() {
  return Boolean(state.status.serverKey || state.config.key);
}

function setNote(message, kind = "") {
  els.note.textContent = message;
  els.note.dataset.kind = kind;
}

/* ------------------------------------------------------------------ model */

function restoreConfig() {
  const saved = readJSON(sessionStorage, CONFIG_KEY, null);
  if (saved && typeof saved === "object") {
    state.config = {
      baseUrl: String(saved.baseUrl || ""),
      model: String(saved.model || ""),
      key: String(saved.key || ""),
    };
  }
}

function activeModel() {
  return state.config.model || state.status.model || "";
}

function renderModelChip() {
  const model = activeModel();
  let label;
  let dot;
  if (hasKey()) {
    label = state.status.serverKey && !state.config.key ? `model · ${model}` : `your key · ${model}`;
    dot = "live";
  } else {
    label = "draft mode · no model";
    dot = "draft";
  }
  els.modelLabel.textContent = label;
  els.modelDot.dataset.state = dot;
  els.modelBtn.title = state.status.serverKey
    ? "The server holds a key. Click to point at another endpoint."
    : "Click to connect an OpenAI-compatible model.";
}

async function loadStatus() {
  try {
    const response = await fetch("/api/status");
    if (!response.ok) throw new Error("status");
    const data = await response.json();
    state.status = {
      model: data.model || "",
      endpoint: data.endpoint || "",
      serverKey: Boolean(data.serverKey),
    };
  } catch {
    state.status = { model: "", endpoint: "", serverKey: false };
  }
  renderModelChip();
  if (state.status.serverKey) els.footNote.textContent = "Server key active · briefs are not stored.";
}

/* ------------------------------------------------------------------ brief */

const EXAMPLE = {
  type: "song",
  topic: "Neon Tide — a three-minute synth-pop single about leaving a city at 4am",
  genre: "synth-pop, analog drum machine",
  tone: "plainspoken",
  audience: "late-night playlist people, 22–35",
  details: "Out 12 December. Written and produced by Ines Arriaga. Mixed by Theo Lune. Video shot in Lisbon on 16mm. Link: [link]",
};

function readBrief() {
  const type = els.form.querySelector('input[name="type"]:checked')?.value || "song";
  return {
    type,
    topic: els.topic.value.trim(),
    genre: els.genre.value.trim(),
    tone: els.tone.value,
    audience: els.audience.value.trim(),
    details: els.details.value.trim(),
  };
}

function fillBrief(brief) {
  const radio = els.form.querySelector(`input[name="type"][value="${brief.type || "song"}"]`);
  if (radio) radio.checked = true;
  els.topic.value = brief.topic || "";
  els.genre.value = brief.genre || "";
  els.tone.value = brief.tone || "plainspoken";
  els.audience.value = brief.audience || "";
  els.details.value = brief.details || "";
}

/* ------------------------------------------------------------------ state */

function setBusy(isBusy, mode) {
  state.busy = isBusy;
  els.generate.disabled = isBusy;
  document.body.dataset.busy = String(isBusy);

  if (isBusy) {
    els.empty.hidden = true;
    els.result.hidden = true;
    els.loading.hidden = false;
    state.started = Date.now();
    els.loadingHint.textContent =
      mode === "draft"
        ? "No model connected, so this is a scaffold you fill in."
        : "A model pass usually takes 8–20 seconds.";
    tick();
    state.timer = setInterval(tick, 1000);
  } else if (state.timer) {
    clearInterval(state.timer);
    state.timer = null;
  }
}

function tick() {
  const seconds = Math.round((Date.now() - state.started) / 1000);
  els.loadingText.textContent = `Writing — ${seconds}s`;
}

/* ------------------------------------------------------------------ render */

function render(data) {
  const { result, source, model, elapsedMs } = data;
  state.entry = data;

  els.loading.hidden = true;
  els.empty.hidden = true;
  els.result.hidden = false;
  els.result.textContent = "";

  els.sheetMeta.textContent =
    source === "model"
      ? `${model} · ${(elapsedMs / 1000).toFixed(1)}s`
      : "draft scaffold · no model";

  /* head */
  const head = el("div", "result__head");
  const heading = el("h2", "result__title", result.brief?.topic || "Release copy");
  const tools = el("div", "result__tools");

  const copyAll = el("button", "btn btn--ghost", "Copy all");
  copyAll.type = "button";
  copyAll.addEventListener("click", async () => {
    if (await copyText(plainText(result))) flash(copyAll, "Copied ✓");
  });

  const again = el("button", "btn btn--ghost", "Another pass");
  again.type = "button";
  again.addEventListener("click", () => {
    state.variation += 1;
    generate();
  });

  tools.append(copyAll, again);
  head.append(heading, tools);

  /* titles */
  const titleBlock = el("section", "block");
  const titleHead = el("div", "block__head");
  const titleLabel = el("h3", "block__title");
  titleLabel.append(document.createTextNode("Titles"), el("span", "block__count", String(result.titles.length)));
  titleHead.append(titleLabel, copyButton(result.titles.map((t) => t.title).join("\n")));

  const list = el("ol", "titles");
  for (const item of result.titles) {
    const row = el("li", "title");
    const text = el("span", "title__text", item.title);
    const meta = el("span", "title__meta");
    if (item.angle) meta.append(el("span", "title__angle", item.angle));
    const chars = el("span", "title__chars", `${item.title.length}`);
    if (item.title.length > 70) chars.dataset.long = "1";
    meta.append(chars);
    row.append(text, meta, iconCopyButton(item.title));
    list.append(row);
  }
  titleBlock.append(titleHead, list);

  /* description */
  const descBlock = el("section", "block");
  const descHead = el("div", "block__head");
  const descLabel = el("h3", "block__title");
  descLabel.append(document.createTextNode("Description"), el("span", "block__count", `${result.description.length} chars`));
  descHead.append(descLabel, copyButton(result.description));
  descBlock.append(descHead, el("pre", "description", result.description));

  /* hashtags */
  const tagBlock = el("section", "block");
  const tagHead = el("div", "block__head");
  const tagLabel = el("h3", "block__title");
  tagLabel.append(document.createTextNode("Hashtags"), el("span", "block__count", String(result.hashtags.length)));
  tagHead.append(tagLabel, copyButton(result.hashtags.join(" ")));
  const tags = el("div", "tags");
  for (const tag of result.hashtags) {
    const chip = el("button", "tag", tag);
    chip.type = "button";
    chip.title = "Click to copy";
    chip.addEventListener("click", async () => {
      if (await copyText(tag)) flash(chip, "✓");
    });
    tags.append(chip);
  }
  tagBlock.append(tagHead, tags);

  /* thumbnail text */
  const thumbBlock = el("section", "block");
  const thumbHead = el("div", "block__head");
  const thumbLabel = el("h3", "block__title");
  thumbLabel.append(document.createTextNode("Thumbnail text"), el("span", "block__count", String(result.thumbnailText.length)));
  thumbHead.append(thumbLabel, copyButton(result.thumbnailText.join("\n")));
  const thumbs = el("div", "thumbs");
  for (const line of result.thumbnailText) {
    const row = el("div", "thumb");
    row.append(el("span", "thumb__text", line), copyButton(line));
    thumbs.append(row);
  }
  thumbBlock.append(thumbHead, thumbs);

  /* foot */
  const foot = el("div", "result__foot");
  const note = el(
    "p",
    "result__note",
    source === "model"
      ? "Check every fact before publishing. Placeholders in brackets are for you to fill."
      : "Draft scaffold: it only uses what you typed. Connect a model for written copy."
  );
  const connect = el("button", "btn btn--ghost", source === "model" ? "Model settings" : "Connect a model");
  connect.type = "button";
  connect.addEventListener("click", openDialog);
  foot.append(note, connect);

  els.result.append(head, titleBlock, descBlock, tagBlock, thumbBlock, foot);
  els.result.scrollIntoView({ behavior: "smooth", block: "start" });
}

function plainText(result) {
  const titles = result.titles.map((item, index) => `${String(index + 1).padStart(2, "0")}. ${item.title}`).join("\n");
  return [
    "TITLES",
    titles,
    "",
    "DESCRIPTION",
    result.description,
    "",
    "HASHTAGS",
    result.hashtags.join(" "),
    "",
    "THUMBNAIL TEXT",
    result.thumbnailText.join("\n"),
  ].join("\n");
}

/* ------------------------------------------------------------------ generate */

async function generate(explicitMode) {
  if (state.busy) return;

  const brief = readBrief();
  if (brief.topic.length < 3) {
    setNote("Give the desk a topic first — one line is enough.", "error");
    els.topic.focus();
    return;
  }

  const mode = explicitMode || (hasKey() ? "model" : "draft");
  setNote("");
  setBusy(true, mode);

  try {
    const response = await fetch("/api/generate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        brief,
        mode,
        variation: state.variation,
        modelConfig: hasKey()
          ? { baseUrl: state.config.baseUrl, model: state.config.model, apiKey: state.config.key }
          : undefined,
      }),
    });
    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      if (data.error === "no_key") {
        setNote("No model connected. Add a key, or write a draft scaffold instead.", "error");
        els.empty.hidden = false;
        els.loading.hidden = true;
        return;
      }
      throw new Error(data.message || "The desk could not finish that brief.");
    }

    render(data);
    remember(brief, data);
    if (data.source === "draft") {
      setNote("Draft mode — connect a model for real copy.", "ok");
    }
    state.variation = 1;
  } catch (error) {
    els.loading.hidden = true;
    if (!els.result.hidden) {
      /* keep the previous sheet up */
    } else {
      els.empty.hidden = false;
    }
    setNote(error.message || "Something went wrong. Try again.", "error");
  } finally {
    setBusy(false, mode);
    if (els.loading.hidden === false) els.loading.hidden = true;
  }
}

/* ------------------------------------------------------------------ history */

function remember(brief, data) {
  const entry = {
    at: Date.now(),
    brief,
    source: data.source,
    model: data.model || null,
    result: data.result,
  };
  state.history = [entry, ...state.history].slice(0, 8);
  writeJSON(localStorage, HISTORY_KEY, state.history);
  renderHistory();
}

function renderHistory() {
  els.history.textContent = "";
  els.historyWrap.hidden = state.history.length === 0;

  for (const entry of state.history) {
    const item = el("li");
    const button = el("button", "history__item");
    button.type = "button";
    const label = el("span", null, entry.brief.topic);
    const when = el("em", null, entry.source === "draft" ? "draft" : "model");
    button.append(label, when);
    button.addEventListener("click", () => {
      fillBrief(entry.brief);
      render({
        result: entry.result,
        source: entry.source,
        model: entry.model || "",
        elapsedMs: 0,
      });
      setNote("");
    });
    item.append(button);
    els.history.append(item);
  }
}

/* ------------------------------------------------------------------ dialog */

function openDialog() {
  els.cfgBaseUrl.value = state.config.baseUrl || state.status.endpoint || "";
  els.cfgModel.value = state.config.model || state.status.model || "";
  els.cfgKey.value = state.config.key;
  els.keyHint.textContent = state.status.serverKey ? "server key is set — leave blank to use it" : "required unless the server has one";
  els.dialog.showModal();
}

function saveConfig() {
  const key = els.cfgKey.value.trim();
  state.config = {
    baseUrl: els.cfgBaseUrl.value.trim(),
    model: els.cfgModel.value.trim(),
    key,
  };
  writeJSON(sessionStorage, CONFIG_KEY, state.config);
  renderModelChip();
  setNote(key || state.status.serverKey ? "Model connected." : "Key cleared — draft mode.", "ok");
}

/* ------------------------------------------------------------------ boot */

els.form.addEventListener("submit", (event) => {
  event.preventDefault();
  generate();
});

document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
    event.preventDefault();
    if (!els.dialog.open) generate();
  }
});

els.example.addEventListener("click", () => {
  fillBrief(EXAMPLE);
  els.topic.focus();
  generate();
});

els.clearHistory.addEventListener("click", () => {
  state.history = [];
  writeJSON(localStorage, HISTORY_KEY, []);
  renderHistory();
});

els.modelBtn.addEventListener("click", openDialog);
els.closeDialog.addEventListener("click", () => els.dialog.close());
els.forgetKey.addEventListener("click", () => {
  state.config.key = "";
  els.cfgKey.value = "";
  writeJSON(sessionStorage, CONFIG_KEY, state.config);
  renderModelChip();
  setNote("Key forgotten for this tab.", "ok");
});
els.dialogForm.addEventListener("submit", () => saveConfig());

restoreConfig();
renderHistory();
loadStatus();
renderModelChip();
