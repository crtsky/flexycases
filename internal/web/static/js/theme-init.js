(function () {
  try {
    var theme = window.localStorage.getItem("flexycases.theme");
    var colors = { light: "#f2eee6", cool: "#eef2f7", sand: "#ece6d8", rose: "#f7edf0", mint: "#eaf4ef", dark: "#101411", ocean: "#08121f", forest: "#0d140e", midnight: "#0c1020", plum: "#150f1d", sunset: "#1a0f0c", mono: "#121212" };
    if (Object.prototype.hasOwnProperty.call(colors, theme)) {
      document.documentElement.dataset.theme = theme;
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", colors[theme]);
    }
  } catch (error) {
    // Storage can be unavailable; the default light palette remains.
  }
})();
