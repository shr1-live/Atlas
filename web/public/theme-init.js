// Sets data-theme before first paint. External file so the CSP needs no inline script.
try {
  var t = localStorage.getItem("atlas-theme");
  if (t === "light" || t === "dark") document.documentElement.setAttribute("data-theme", t);
} catch (e) {}
