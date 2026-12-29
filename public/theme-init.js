(function () {
  try {
    var t = localStorage.getItem("endurance_coach_theme_v1");
    if (t !== "light" && t !== "dark") {
      t = "dark"; // Carbon x Volt default
    }
    document.documentElement.setAttribute("data-theme", t);
    var meta = document.getElementById("meta-theme-color");
    if (meta) {
      meta.setAttribute("content", t === "light" ? "#e5e8df" : "#000000");
    }
  } catch (e) {}
})();
