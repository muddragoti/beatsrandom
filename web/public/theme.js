// Runs before the page draws, so a saved choice never flashes the wrong colours.
try {
  const t = localStorage.getItem("theme");
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
} catch {
  /* storage is blocked: follow the system */
}
