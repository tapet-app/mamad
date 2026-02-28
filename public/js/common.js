// ── Socket Connection ───────────────────────────────────────────────────
const socket = io();

// ── Utility Functions ───────────────────────────────────────────────────

function show(el) {
  el.classList.add('active');
  el.classList.remove('hidden');
}

function hide(el) {
  el.classList.remove('active');
  el.classList.add('hidden');
}

function showScreen(screenId) {
  document.querySelectorAll('.screen').forEach(s => {
    s.classList.remove('active');
  });
  const screen = document.getElementById(screenId);
  if (screen) screen.classList.add('active');
}

function $(selector) {
  return document.querySelector(selector);
}

function $$(selector) {
  return document.querySelectorAll(selector);
}
