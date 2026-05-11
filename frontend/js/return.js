"use strict";

/**
 * return.js — Reply check page for sources.
 *
 * States rendered:
 *   new      — submission received, not yet read
 *   read     — read by journalist, no reply yet
 *   replied  — reply available; text shown with a brief unscramble animation
 *   (401)    — wrong codename or passphrase
 *   (429)    — rate limited
 *   (5xx)    — server error
 */

document.addEventListener("DOMContentLoaded", () => {
  const form        = document.getElementById("check-form");
  const codenameEl  = document.getElementById("codename");
  const passphraseEl= document.getElementById("passphrase");
  const togglePwBtn = document.getElementById("toggle-pw");
  const checkAgain  = document.getElementById("check-again");
  const checkBtn    = document.getElementById("check-btn");
  const checkText   = document.getElementById("check-btn-text");
  const spinner     = document.getElementById("spinner");
  const errorBox    = document.getElementById("error-box");
  const formCard    = document.getElementById("form-card");
  const resultCard  = document.getElementById("result-card");
  const replyText   = document.getElementById("reply-text");

  const REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ── Toggle passphrase visibility ────────────────────────────────────────
  togglePwBtn.addEventListener("click", () => {
    const show = passphraseEl.type === "password";
    passphraseEl.type    = show ? "text" : "password";
    togglePwBtn.textContent = show ? "Hide" : "Show";
    togglePwBtn.setAttribute("aria-label", show ? "Hide passphrase" : "Show passphrase");
  });

  // ── Check again ─────────────────────────────────────────────────────────
  checkAgain.addEventListener("click", () => {
    resultCard.hidden = true;
    formCard.hidden   = false;
    hideAllResults();
    clearError();
    passphraseEl.value = "";
    passphraseEl.type  = "password";
    togglePwBtn.textContent = "Show";
    passphraseEl.focus();
  });

  // ── Form submit ─────────────────────────────────────────────────────────
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearError();

    const codename   = codenameEl.value.trim().toLowerCase();
    const passphrase = passphraseEl.value;

    if (!codename) {
      showError("Please enter your codename.");
      codenameEl.focus();
      return;
    }
    if (!passphrase) {
      showError("Please enter your passphrase.");
      passphraseEl.focus();
      return;
    }

    setLoading(true);

    try {
      const resp = await fetch("/api/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ codename, passphrase }),
      });

      if (resp.status === 429) {
        showError("Too many attempts. Please wait a minute and try again.");
        return;
      }

      if (resp.status === 401) {
        showError("Wrong codename or passphrase. Please check and try again.");
        return;
      }

      if (!resp.ok) {
        showError("Server error. Please try again later.");
        return;
      }

      const { status, reply } = await resp.json();
      showResult(status, reply || "");

    } catch (_) {
      showError("Could not reach the server. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  });

  // ── Result rendering ─────────────────────────────────────────────────────
  function showResult(status, reply) {
    hideAllResults();
    formCard.hidden   = true;
    resultCard.hidden = false;

    if (status === "new") {
      document.getElementById("result-new").hidden = false;
    } else if (status === "read") {
      document.getElementById("result-read").hidden = false;
    } else if (status === "replied") {
      document.getElementById("result-replied").hidden = false;
      if (REDUCED) {
        replyText.textContent = reply;
      } else {
        unscramble(replyText, reply);
      }
    }
  }

  function hideAllResults() {
    ["result-new", "result-read", "result-replied"].forEach((id) => {
      document.getElementById(id).hidden = true;
    });
    if (replyText) replyText.textContent = "";
  }

  // ── Unscramble animation ─────────────────────────────────────────────────
  // Each character starts as a random printable ASCII glyph, then resolves to
  // the real character over ~800ms. Gives a terminal / decryption feel.
  const GLYPHS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*-+=<>?";

  function unscramble(el, finalText) {
    const DURATION = 900;   // ms total
    const STAGGER  = 30;    // ms between each character settling
    const chars = finalText.split("");
    const settled = new Array(chars.length).fill(false);
    const start = performance.now();

    function tick(now) {
      const elapsed = now - start;
      let output = "";

      for (let i = 0; i < chars.length; i++) {
        const settleAt = i * STAGGER;
        if (elapsed >= settleAt) {
          settled[i] = true;
        }
        if (settled[i]) {
          output += chars[i];
        } else if (chars[i] === " " || chars[i] === "\n") {
          output += chars[i];
        } else {
          output += GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
        }
      }

      el.textContent = output;

      if (elapsed < DURATION + chars.length * STAGGER) {
        requestAnimationFrame(tick);
      } else {
        el.textContent = finalText;
      }
    }

    requestAnimationFrame(tick);
  }

  // ── Helpers ──────────────────────────────────────────────────────────────
  function setLoading(on) {
    checkBtn.disabled       = on;
    checkText.textContent   = on ? "Checking…" : "Check for reply";
    spinner.hidden          = !on;
  }

  function showError(msg) {
    errorBox.textContent = msg;
    errorBox.hidden      = false;
  }

  function clearError() {
    errorBox.textContent = "";
    errorBox.hidden      = true;
  }
});
