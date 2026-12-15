// Applies the saved theme before first paint, so there is no flash of the wrong theme.
// gld.theme is "light", "dark" or "system" (also the default); core.js keeps it applied after load.
(function () {
  var pref = "system";
  try {
    var saved = localStorage.getItem("gld.theme");
    if (saved === "light" || saved === "dark") pref = saved;
  } catch (e) { /* storage blocked: follow the system */ }
  var dark = pref === "dark" || (pref === "system" && !!window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
  document.documentElement.setAttribute("data-theme-pref", pref);
})();
