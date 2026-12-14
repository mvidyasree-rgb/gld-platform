// Applies the saved theme before first paint, so there is no flash of the wrong theme.
(function () {
  try {
    var saved = localStorage.getItem("gld.theme");
    var dark = saved ? saved === "dark" : window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
  } catch (e) {
    document.documentElement.setAttribute("data-theme", "light");
  }
})();
