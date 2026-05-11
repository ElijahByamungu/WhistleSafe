"use strict";

/**
 * journalist.js — Journalist dashboard logic.
 *
 * Security model:
 *   - Admin token: held in a closure variable, never in localStorage.
 *   - Private key: held in a closure variable, never in localStorage or DOM.
 *   - Decryption: happens entirely client-side via WhistleCrypto.decryptMessage().
 *   - The server returns ciphertext; plaintext never leaves the browser.
 */

(function () {
  // ── Sensitive state (closure — never persisted) ──────────────────────────
  let adminToken  = "";
  let privateKey  = "";   // base64url 32-byte private key
  let submissions = [];   // cached list from server
  let activeCodename = null;

  // ── Auth screen refs ──────────────────────────────────────────────────────
  const authScreen   = document.getElementById("auth-screen");
  const authForm     = document.getElementById("auth-form");
  const authTokenEl  = document.getElementById("auth-token");
  const authError    = document.getElementById("auth-error");
  const authBtn      = document.getElementById("auth-btn");
  const authBtnText  = document.getElementById("auth-btn-text");
  const authSpinner  = document.getElementById("auth-spinner");
  const toggleAuthPw = document.getElementById("toggle-auth-pw");

  // ── Dashboard refs ────────────────────────────────────────────────────────
  const dashboard    = document.getElementById("dashboard");

  // Sidebar nav
  const navItems     = document.querySelectorAll(".nav-item[data-view]");
  const navBadge     = document.getElementById("nav-badge");

  // Views
  const viewSubs     = document.getElementById("view-submissions");
  const viewSettings = document.getElementById("view-settings");

  // Key status
  const keyDot       = document.getElementById("key-dot");
  const keyStatusTxt = document.getElementById("key-status-text");

  // Key banner
  const keyBanner    = document.getElementById("key-banner");
  const keyBannerTxt = document.getElementById("key-banner-text");
  const keyBannerBtn = document.getElementById("key-banner-btn");

  // Table
  const subCount     = document.getElementById("submissions-count");
  const emptyState   = document.getElementById("empty-state");
  const tableError   = document.getElementById("table-error");
  const tableErrMsg  = document.getElementById("table-error-msg");
  const subTable     = document.getElementById("sub-table");
  const subTableBody = document.getElementById("sub-table-body");

  // Detail panel
  const panelOverlay = document.getElementById("panel-overlay");
  const detailPanel  = document.getElementById("detail-panel");
  const detailCodename = document.getElementById("detail-codename");
  const detailMeta   = document.getElementById("detail-meta");
  const closePanel   = document.getElementById("close-panel");
  const decryptBtn   = document.getElementById("decrypt-btn");
  const decryptedMsg = document.getElementById("decrypted-msg");
  const replyInput   = document.getElementById("reply-input");
  const replyError   = document.getElementById("reply-error");
  const sendReplyBtn = document.getElementById("send-reply-btn");
  const replyBtnText = document.getElementById("reply-btn-text");
  const replySpinner = document.getElementById("reply-spinner");
  const existingReply    = document.getElementById("existing-reply");
  const existingReplyTxt = document.getElementById("existing-reply-text");

  // Key modal
  const keyModal       = document.getElementById("key-modal");
  const keyDropZone    = document.getElementById("key-drop-zone");
  const keyFileInput   = document.getElementById("key-file-input");
  const keyPasteInput  = document.getElementById("key-paste-input");
  const keyError       = document.getElementById("key-error");
  const keyModalCancel = document.getElementById("key-modal-cancel");
  const keyModalLoad   = document.getElementById("key-modal-load");

  // Settings
  const settingsKeyStatus  = document.getElementById("settings-key-status");
  const settingsLoadKey    = document.getElementById("settings-load-key");
  const settingsClearKey   = document.getElementById("settings-clear-key");
  const signoutBtn         = document.getElementById("signout-btn");
  const loadKeyBtn         = document.getElementById("load-key-btn");
  const refreshBtn         = document.getElementById("refresh-btn");

  // ── Auth ─────────────────────────────────────────────────────────────────
  toggleAuthPw.addEventListener("click", () => {
    const show = authTokenEl.type === "password";
    authTokenEl.type = show ? "text" : "password";
    toggleAuthPw.textContent = show ? "Hide" : "Show";
  });

  authForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    authError.classList.remove("visible");
    const token = authTokenEl.value.trim();
    if (!token) return;

    setAuthLoading(true);

    // Validate token by hitting a protected endpoint
    try {
      const resp = await fetch("/api/admin/submissions", {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (resp.status === 401 || resp.status === 403) {
        authError.classList.add("visible");
        authTokenEl.focus();
        return;
      }

      if (resp.status === 503) {
        authError.textContent = "Admin endpoints are disabled on this server.";
        authError.classList.add("visible");
        return;
      }

      if (!resp.ok) {
        authError.textContent = "Server error. Try again.";
        authError.classList.add("visible");
        return;
      }

      // Auth success
      adminToken = token;
      authTokenEl.value = "";
      authScreen.hidden = true;
      dashboard.hidden  = false;

      const data = await resp.json();
      renderSubmissions(data);

    } catch (_) {
      authError.textContent = "Could not reach the server.";
      authError.classList.add("visible");
    } finally {
      setAuthLoading(false);
    }
  });

  function setAuthLoading(on) {
    authBtn.disabled        = on;
    authBtnText.textContent = on ? "Signing in…" : "Sign in";
    authSpinner.hidden      = !on;
  }

  // ── Navigation ────────────────────────────────────────────────────────────
  navItems.forEach((item) => {
    item.addEventListener("click", () => {
      navItems.forEach((i) => { i.classList.remove("active"); i.removeAttribute("aria-current"); });
      item.classList.add("active");
      item.setAttribute("aria-current", "page");

      const view = item.dataset.view;
      viewSubs.hidden     = view !== "submissions";
      viewSettings.hidden = view !== "settings";
    });
  });

  // ── Refresh ───────────────────────────────────────────────────────────────
  refreshBtn.addEventListener("click", fetchSubmissions);

  async function fetchSubmissions() {
    try {
      const resp = await fetch("/api/admin/submissions", {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      if (!resp.ok) throw new Error(resp.status);
      renderSubmissions(await resp.json());
    } catch (err) {
      showTableError(`Failed to load submissions (${err.message}).`);
    }
  }

  // ── Render submissions table ──────────────────────────────────────────────
  function renderSubmissions(data) {
    submissions = data;
    const newCount = data.filter((s) => s.status === "new").length;

    subCount.textContent = data.length
      ? `${data.length} submission${data.length !== 1 ? "s" : ""}`
      : "";

    if (newCount > 0) {
      navBadge.textContent = newCount;
      navBadge.hidden = false;
    } else {
      navBadge.hidden = true;
    }

    if (data.length === 0) {
      subTable.hidden  = true;
      emptyState.hidden = false;
      tableError.hidden = true;
      return;
    }

    emptyState.hidden = true;
    tableError.hidden = true;
    subTable.hidden   = false;
    subTableBody.innerHTML = "";

    data.forEach((sub) => {
      const tr = document.createElement("tr");
      tr.className = "sub-row";
      tr.tabIndex  = 0;
      tr.setAttribute("role", "button");
      tr.setAttribute("aria-label", `Open submission ${sub.codename}`);

      const statusBadge = `<span class="badge badge--${sub.status}">${sub.status}</span>`;
      const hasReply    = sub.has_reply
        ? `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>`
        : "";

      tr.innerHTML =
        `<td><span class="sub-codename">${escHtml(sub.codename)}</span></td>` +
        `<td><span class="sub-date">${fmtDate(sub.created_at)}</span></td>` +
        `<td><span class="sub-files">${sub.has_files ? "Yes" : "—"}</span></td>` +
        `<td>${statusBadge}${hasReply}</td>`;

      tr.addEventListener("click", () => openPanel(sub.codename));
      tr.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openPanel(sub.codename); }
      });

      subTableBody.appendChild(tr);
    });
  }

  function showTableError(msg) {
    subTable.hidden   = true;
    emptyState.hidden = true;
    tableError.hidden = false;
    tableErrMsg.textContent = msg;
  }

  // ── Detail panel ──────────────────────────────────────────────────────────
  async function openPanel(codename) {
    activeCodename = codename;

    detailCodename.textContent = codename;
    detailMeta.textContent     = "";
    decryptedMsg.textContent   = "";
    decryptedMsg.classList.remove("visible");
    replyInput.value           = "";
    existingReply.hidden       = true;
    hideReplyError();

    // Show panel
    detailPanel.hidden = false;
    panelOverlay.classList.add("visible");
    panelOverlay.setAttribute("aria-hidden", "false");
    requestAnimationFrame(() => detailPanel.classList.add("open"));
    closePanel.focus();

    // Fetch full submission (includes ciphertext for client-side decrypt)
    try {
      const resp = await fetch(`/api/admin/submission/${encodeURIComponent(codename)}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });

      if (!resp.ok) {
        detailMeta.textContent = "Failed to load submission.";
        return;
      }

      const sub = await resp.json();
      detailPanel.dataset.ciphertext = sub.ciphertext;

      const d = new Date(sub.created_at);
      detailMeta.textContent =
        `Received ${d.toLocaleDateString()} · Status: ${sub.status}` +
        (sub.has_files ? " · Has files" : "");

      if (sub.reply) {
        existingReply.hidden        = false;
        existingReplyTxt.textContent = sub.reply;
        replyInput.placeholder      = "Update the reply…";
      }

    } catch (_) {
      detailMeta.textContent = "Error loading submission.";
    }
  }

  function closeDetailPanel() {
    detailPanel.classList.remove("open");
    panelOverlay.classList.remove("visible");
    panelOverlay.setAttribute("aria-hidden", "true");
    setTimeout(() => { detailPanel.hidden = true; }, 260);
    // Deselect row
    document.querySelectorAll(".sub-row.selected").forEach((r) => r.classList.remove("selected"));
    activeCodename = null;
  }

  closePanel.addEventListener("click", closeDetailPanel);
  panelOverlay.addEventListener("click", closeDetailPanel);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !detailPanel.hidden) closeDetailPanel();
  });

  // ── Decrypt ───────────────────────────────────────────────────────────────
  decryptBtn.addEventListener("click", () => {
    if (!privateKey) {
      openKeyModal();
      return;
    }

    const ciphertext = detailPanel.dataset.ciphertext;
    if (!ciphertext) {
      decryptedMsg.textContent = "No ciphertext available.";
      decryptedMsg.classList.add("visible");
      return;
    }

    try {
      const plaintext = WhistleCrypto.decryptMessage(ciphertext, privateKey);
      decryptedMsg.textContent = plaintext;
      decryptedMsg.classList.add("visible");
    } catch (err) {
      decryptedMsg.textContent = `Decryption failed: ${err.message}`;
      decryptedMsg.classList.add("visible");
    }
  });

  // ── Reply ─────────────────────────────────────────────────────────────────
  sendReplyBtn.addEventListener("click", async () => {
    hideReplyError();
    const message = replyInput.value.trim();
    if (!message) {
      showReplyError("Please enter a reply message.");
      replyInput.focus();
      return;
    }

    setReplyLoading(true);

    try {
      const resp = await fetch(`/api/admin/reply/${encodeURIComponent(activeCodename)}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ message }),
      });

      if (!resp.ok) {
        let detail = "Failed to send reply.";
        try { const d = await resp.json(); if (d.detail) detail = d.detail; } catch (_) {}
        showReplyError(detail);
        return;
      }

      // Update existing reply display
      existingReply.hidden        = false;
      existingReplyTxt.textContent = message;
      replyInput.value            = "";

      // Refresh table in background
      fetchSubmissions();

    } catch (_) {
      showReplyError("Network error. Could not send reply.");
    } finally {
      setReplyLoading(false);
    }
  });

  function setReplyLoading(on) {
    sendReplyBtn.disabled    = on;
    replyBtnText.textContent = on ? "Sending…" : "Send reply";
    replySpinner.hidden      = !on;
  }

  function showReplyError(msg) { replyError.textContent = msg; replyError.hidden = false; }
  function hideReplyError()    { replyError.textContent = "";  replyError.hidden = true; }

  // ── Key loading ───────────────────────────────────────────────────────────
  function openKeyModal() {
    keyPasteInput.value = "";
    keyError.hidden     = true;
    keyModal.hidden     = false;
    requestAnimationFrame(() => keyModal.classList.add("open"));
    keyPasteInput.focus();
  }

  function closeKeyModal() {
    keyModal.classList.remove("open");
    setTimeout(() => { keyModal.hidden = true; }, 260);
    keyPasteInput.value = "";
    keyError.hidden     = true;
  }

  [loadKeyBtn, keyBannerBtn, settingsLoadKey].forEach((btn) => {
    btn?.addEventListener("click", openKeyModal);
  });

  keyModalCancel.addEventListener("click", closeKeyModal);

  // File drag-drop for keys.json
  keyDropZone.addEventListener("click", () => keyFileInput.click());
  keyDropZone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); keyFileInput.click(); }
  });
  keyDropZone.addEventListener("dragover", (e) => { e.preventDefault(); keyDropZone.classList.add("drop-zone--over"); });
  keyDropZone.addEventListener("dragleave", () => keyDropZone.classList.remove("drop-zone--over"));
  keyDropZone.addEventListener("drop", (e) => {
    e.preventDefault();
    keyDropZone.classList.remove("drop-zone--over");
    const file = e.dataTransfer.files[0];
    if (file) readKeyFile(file);
  });
  keyFileInput.addEventListener("change", () => {
    if (keyFileInput.files[0]) readKeyFile(keyFileInput.files[0]);
    keyFileInput.value = "";
  });

  function readKeyFile(file) {
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const text = ev.target.result;
        const json = JSON.parse(text);
        // Accept keys.json format: { private_key: "base64url" }
        if (json.private_key) {
          keyPasteInput.value = json.private_key;
        } else {
          showKeyError("keys.json must contain a \"private_key\" field.");
        }
      } catch (_) {
        // Not JSON — maybe a raw key file
        keyPasteInput.value = ev.target.result.trim();
      }
    };
    reader.readAsText(file);
  }

  keyModalLoad.addEventListener("click", () => {
    const raw = keyPasteInput.value.trim();
    if (!raw) { showKeyError("Please paste your private key or drop keys.json."); return; }

    // Validate: must be 44 chars of URL-safe base64 (= 32 bytes)
    try {
      const decoded = WhistleCrypto.b64urlDecode(raw);
      if (decoded.length !== 32) throw new Error(`Expected 32 bytes, got ${decoded.length}.`);
    } catch (err) {
      showKeyError(`Invalid private key: ${err.message}`);
      return;
    }

    privateKey = raw;
    closeKeyModal();
    setKeyLoaded(true);
  });

  function setKeyLoaded(loaded) {
    if (loaded) {
      keyDot.classList.add("loaded");
      keyStatusTxt.textContent    = "Private key loaded";
      keyBanner.classList.add("loaded");
      keyBannerTxt.textContent    = "Private key loaded — decryption available";
      keyBannerBtn.textContent    = "Change key";
      settingsKeyStatus.textContent = "Loaded (in-memory only)";
    } else {
      keyDot.classList.remove("loaded");
      keyStatusTxt.textContent    = "No private key loaded";
      keyBanner.classList.remove("loaded");
      keyBannerTxt.innerHTML      =
        `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:inline;vertical-align:-2px;margin-right:6px"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>` +
        "Private key not loaded — decryption unavailable";
      keyBannerBtn.textContent    = "Load key";
      settingsKeyStatus.textContent = "Not loaded";
    }
  }

  function showKeyError(msg) { keyError.textContent = msg; keyError.hidden = false; }

  // ── Settings ──────────────────────────────────────────────────────────────
  settingsClearKey.addEventListener("click", () => {
    privateKey = "";
    setKeyLoaded(false);
  });

  signoutBtn.addEventListener("click", () => {
    adminToken = "";
    privateKey = "";
    submissions = [];
    dashboard.hidden  = true;
    authScreen.hidden = false;
    authTokenEl.value = "";
    authTokenEl.focus();
    setKeyLoaded(false);
  });

  // ── Helpers ───────────────────────────────────────────────────────────────
  function escHtml(s) {
    return s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtDate(iso) {
    try {
      const d = new Date(iso);
      return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
    } catch (_) {
      return iso;
    }
  }
})();
