// Runs before first paint so an English page is never painted right-to-left.
// Keep in step with langFromSearch() in src/i18n.ts.
(function () {
  if (new URLSearchParams(location.search).get("lang") === "en") {
    document.documentElement.lang = "en";
    document.documentElement.dir = "ltr";
  }
})();
