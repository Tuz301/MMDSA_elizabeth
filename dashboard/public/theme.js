// Runs before the page is drawn, so that a dark screen does not flash white.
// It is a file, not inline, because the content policy refuses inline scripts.
// src/lib/theme.ts makes every change after this.
(function () {
  var chosen = null;
  try {
    chosen = localStorage.getItem("mmdsa.theme");
  } catch (e) {
    // Storage can be blocked. The device setting still works.
  }
  var dark = chosen ? chosen === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme = dark ? "dark" : "light";
})();
