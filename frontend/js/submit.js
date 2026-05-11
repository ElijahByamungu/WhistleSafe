"use strict";

/**
 * submit.js — index.html interactions
 *
 * API contract:
 *   POST /api/submit  { ciphertext, passphrase, encrypted_files }
 *   → 201             { codename }
 *
 * The passphrase is generated client-side, sent to the server for bcrypt
 * hashing, and passed to confirm.html via the URL hash (never query string).
 */

(function () {
  // ── State ─────────────────────────────────────────────────────────────────
  let publicKey     = null;
  let selectedFiles = [];
  let passphrase    = "";   // generated once on first key-ready, shown on confirm

  // ── DOM ───────────────────────────────────────────────────────────────────
  const encBar      = document.getElementById("enc-bar");
  const encBarText  = document.getElementById("enc-bar-text");
  const encBarRight = document.getElementById("enc-bar-right");

  const form        = document.getElementById("submit-form");
  const messageEl   = document.getElementById("message-input");
  const charCount   = document.getElementById("char-count");
  const dropZone    = document.getElementById("drop-zone");
  const fileInput   = document.getElementById("file-input");
  const fileList    = document.getElementById("file-list");
  const formError   = document.getElementById("form-error");
  const messageError= document.getElementById("message-error");
  const submitBtn   = document.getElementById("submit-btn");
  const submitLabel = document.getElementById("submit-btn-label");
  const submitSpin  = document.getElementById("submit-spinner");

  // ── Scroll animations ─────────────────────────────────────────────────────
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => {
        if (e.isIntersecting) { e.target.classList.add("in-view"); io.unobserve(e.target); }
      }),
      { threshold: 0.15 }
    );
    document.querySelectorAll(".step-card, .trust-item").forEach((el) => io.observe(el));
  } else {
    document.querySelectorAll(".step-card, .trust-item").forEach((el) => el.classList.add("in-view"));
  }

  // Stagger trust items
  document.querySelectorAll(".trust-item").forEach((el, i) => {
    el.style.transitionDelay = `${i * 0.1}s`;
  });

  // ── Hero CTA smooth scroll ────────────────────────────────────────────────
  document.getElementById("hero-cta")?.addEventListener("click", (e) => {
    e.preventDefault();
    document.getElementById("submit")?.scrollIntoView({ behavior: "smooth" });
  });

  // ── Character counter ─────────────────────────────────────────────────────
  messageEl.addEventListener("input", () => {
    const n = messageEl.value.length;
    charCount.textContent = `${n.toLocaleString()} character${n !== 1 ? "s" : ""}`;
  });

  // ── Encryption init ───────────────────────────────────────────────────────
  function setEncStatus(state, keyFingerprint) {
    encBar.className = "enc-bar";
    if (state === "loading") {
      encBar.classList.add("enc-bar--loading");
      encBarText.textContent = "Initializing encryption…";
      encBarRight.hidden = true;
    } else if (state === "ready") {
      encBar.classList.add("enc-bar--ready");
      encBarText.textContent = "End-to-end encryption active";
      if (keyFingerprint) {
        encBarRight.textContent = keyFingerprint;
        encBarRight.hidden = false;
      }
      submitBtn.disabled = false;
    } else if (state === "error") {
      encBar.classList.add("enc-bar--error");
      encBarText.textContent = "Encryption unavailable — do not submit";
      encBarRight.hidden = true;
      submitBtn.disabled = true;
    }
  }

  async function initEncryption() {
    setEncStatus("loading");
    try {
      publicKey  = await WhistleCrypto.fetchPublicKey();
      passphrase = WhistleCrypto.generatePassphrase();
      // Show first 8 chars of key as fingerprint
      const fp   = publicKey.slice(0, 8) + "…";
      setEncStatus("ready", fp);
    } catch (_) {
      setEncStatus("error");
    }
  }

  initEncryption();

  // ── Drop zone ─────────────────────────────────────────────────────────────
  dropZone.addEventListener("click", () => fileInput.click());
  dropZone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInput.click(); }
  });
  fileInput.addEventListener("change", () => { addFiles(Array.from(fileInput.files)); fileInput.value = ""; });
  dropZone.addEventListener("dragover",  (e) => { e.preventDefault(); dropZone.classList.add("drop-zone--over"); });
  dropZone.addEventListener("dragleave", ()  => dropZone.classList.remove("drop-zone--over"));
  dropZone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropZone.classList.remove("drop-zone--over");
    addFiles(Array.from(e.dataTransfer.files));
  });

  function addFiles(incoming) {
    const MAX = 50 * 1024 * 1024;
    const errs = [];
    for (const f of incoming) {
      if (selectedFiles.some((x) => x.name === f.name && x.size === f.size)) continue;
      if (f.size > MAX) { errs.push(`"${f.name}" exceeds 50 MB.`); continue; }
      selectedFiles.push(f);
    }
    renderFiles();
    if (errs.length) showFormError(errs.join(" "));
    else             hideFormError();
  }

  function renderFiles() {
    fileList.innerHTML = "";
    selectedFiles.forEach((f, i) => {
      const li = document.createElement("li");
      li.className = "file-row";
      li.innerHTML =
        `<span class="file-row-name">${esc(f.name)}</span>` +
        `<span class="file-row-size">${fmtBytes(f.size)}</span>` +
        `<button class="file-row-remove" type="button" aria-label="Remove ${esc(f.name)}" data-i="${i}">` +
        `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>`;
      fileList.appendChild(li);
    });
    fileList.querySelectorAll(".file-row-remove").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedFiles.splice(parseInt(btn.dataset.i, 10), 1);
        renderFiles();
      });
    });
  }

  // ── Submit ────────────────────────────────────────────────────────────────
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideFormError();
    messageError.hidden = true;

    if (!publicKey) {
      showFormError("Encryption is not ready. Please wait or reload.");
      return;
    }

    const message = messageEl.value.trim();
    if (!message) {
      messageError.textContent = "Please enter a message.";
      messageError.hidden = false;
      messageEl.focus();
      return;
    }

    setLoading(true, "Encrypting…");

    try {
      const ciphertext = WhistleCrypto.encryptMessage(message, publicKey);

      const encrypted_files = [];
      for (const f of selectedFiles) {
        const enc = await WhistleCrypto.encryptFile(f, publicKey);
        encrypted_files.push({ name: enc.name, data: enc.data });
      }

      setLoading(true, "Sending…");

      const resp = await fetch("/api/submit", {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body:    JSON.stringify({ ciphertext, passphrase, encrypted_files }),
      });

      if (resp.status === 429) { showFormError("Too many submissions. Please wait a minute."); return; }
      if (!resp.ok) {
        let detail = "Submission failed. Please try again.";
        try { const d = await resp.json(); if (d.detail) detail = d.detail; } catch (_) {}
        showFormError(detail);
        return;
      }

      const { codename } = await resp.json();

      // Pass credentials in hash — never query string (server logs / Referer)
      const params = new URLSearchParams({ codename, passphrase });
      window.location.href = `confirm.html#${params}`;

    } catch (err) {
      console.error("[WhistleSafe submit]", err);
      const msg = err?.message || "";
      if (msg.includes("public key") || msg.includes("Encryption failed")) {
        showFormError("Encryption error — the server key may not be configured. Contact the administrator.");
      } else {
        showFormError("An unexpected error occurred. Check your connection.");
      }
    } finally {
      setLoading(false, "Encrypt & Submit");
    }
  });

  // ── Helpers ───────────────────────────────────────────────────────────────
  function setLoading(on, label) {
    submitBtn.disabled      = on || !publicKey;
    submitLabel.textContent = label;
    submitSpin.hidden       = !on;
  }

  function showFormError(msg) { formError.textContent = msg; formError.hidden = false; }
  function hideFormError()    { formError.textContent = "";  formError.hidden = true; }

  function esc(s) {
    return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
  }

  function fmtBytes(n) {
    if (n < 1024)            return `${n} B`;
    if (n < 1024 * 1024)     return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / 1048576).toFixed(1)} MB`;
  }
})();
