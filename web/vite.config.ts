import { rmSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

/**
 * index.html carries the production Content-Security-Policy. The dev server injects styles as
 * <style> elements and talks to the page over a WebSocket, which that policy forbids, so in
 * development only the policy is widened by exactly those two things.
 */
function devContentSecurityPolicy(): Plugin {
  return {
    name: "hydro3d-dev-csp",
    apply: "serve",
    transformIndexHtml: (html) => html.replace("style-src 'self';", "style-src 'self' 'unsafe-inline';").replace("connect-src 'self'", "connect-src 'self' ws: wss:"),
  };
}

/**
 * Synthetic data is never deployed. `public/` is copied whole into the build, so the fixture
 * directory is removed from it again unless HYDRO3D_FIXTURE_IN_BUILD=1 asks to keep it, which
 * is for checking a built site locally against the fixture.
 */
function dropFixtureFromBuild(): Plugin {
  let outDir = "dist";
  return {
    name: "hydro3d-drop-fixture",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      if (process.env.HYDRO3D_FIXTURE_IN_BUILD !== "1") rmSync(resolve(outDir, "fixture"), { recursive: true, force: true });
    },
  };
}

export default defineConfig({
  // Relative base: the same build works at a domain root and under /3D-hydrology/ on GitHub Pages.
  base: "./",
  // A missing file answers 404, not index.html, so a missing data directory is seen as missing.
  appType: "mpa",
  worker: { format: "es" },
  build: { target: "es2022", chunkSizeWarningLimit: 1500, rolldownOptions: { input: { main: "index.html", notFound: "404.html" } } },
  plugins: [devContentSecurityPolicy(), dropFixtureFromBuild()],
});
