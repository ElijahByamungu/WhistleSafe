"use strict";

/**
 * confirm.js — Post-submission credential display page.
 *
 * Reads codename + passphrase from the URL hash (set by submit.js).
 * Never touches localStorage or sessionStorage.
 * Clears the hash from the address bar immediately after reading.
 */

(function () {
  // ── Read credentials from hash ──────────────────────────────────────────
  const rawHash = window.location.hash.slice(1);

  // Immediately scrub the hash so credentials don't persist in browser history
  if (history.replaceState) {
    history.replaceState(null, "", window.location.pathname);
  }

  let codename   = "";
  let passphrase = "";

  if (rawHash) {
    try {
      const p  = new URLSearchParams(rawHash);
      codename   = p.get("codename")   || "";
      passphrase = p.get("passphrase") || "";
    } catch (_) {}
  }

  // If we have no credentials (direct navigation / refresh), show a notice
  const codenameEl   = document.getElementById("codename-display");
  const passphraseEl = document.getElementById("passphrase-display");

  if (!codename || !passphrase) {
    if (codenameEl)   codenameEl.textContent   = "— not available —";
    if (passphraseEl) passphraseEl.textContent = "— not available —";
    return;
  }

  codenameEl.textContent   = codename;
  passphraseEl.textContent = passphrase;

  // ── Populate print block ────────────────────────────────────────────────
  document.getElementById("print-codename").textContent   = codename;
  document.getElementById("print-passphrase").textContent = passphrase;
  document.getElementById("print-return-url").textContent =
    window.location.origin + "/return.html";

  // ── Copy buttons ────────────────────────────────────────────────────────
  setupCopyBtn("copy-codename",   codename);
  setupCopyBtn("copy-passphrase", passphrase);

  document.getElementById("copy-all-btn").addEventListener("click", async () => {
    const text = `WhistleSafe submission credentials\n\nCodename:   ${codename}\nPassphrase: ${passphrase}\n\nReturn to: ${window.location.origin}/return.html`;
    await copyText(text, document.getElementById("copy-all-btn"));
  });

  // ── Print button ────────────────────────────────────────────────────────
  document.getElementById("print-btn").addEventListener("click", () => window.print());

  // ── Helpers ──────────────────────────────────────────────────────────────
  function setupCopyBtn(btnId, text) {
    const btn       = document.getElementById(btnId);
    const copyIcon  = btn.querySelector(".copy-icon");
    const checkIcon = btn.querySelector(".check-icon");

    btn.addEventListener("click", async () => {
      const ok = await copyText(text, btn);
      if (ok) {
        copyIcon.style.display  = "none";
        checkIcon.style.display = "";
        setTimeout(() => {
          copyIcon.style.display  = "";
          checkIcon.style.display = "none";
        }, 2000);
      }
    });
  }

  async function copyText(text, _btn) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {
      // Fallback for non-https or browsers without clipboard API
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.cssText = "position:fixed;opacity:0;pointer-events:none";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    }
  }
})();
