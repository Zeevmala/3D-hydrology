import { describe, expect, it } from "vitest";
import { withSiteBase } from "../vite.config.ts";

const PAGE = `<!doctype html>
<html lang="he">
  <head>
    <meta charset="utf-8" />
    <link rel="icon" href="favicon.svg" />
    <link rel="stylesheet" href="./assets/notFound.css">
  </head>
  <body><a href="./">back</a></body>
</html>`;

/** What a browser does with the page's relative URLs when the host serves it at `servedAt`. */
function resolved(html: string, servedAt: string): string[] {
  const base = /<base href="([^"]+)"/.exec(html)?.[1];
  const from = new URL(base ?? servedAt, servedAt).href;
  return [...html.matchAll(/(?:<link[^>]*|<a) href="([^"]+)"/g)].map((m) => new URL(m[1] as string, from).pathname);
}

describe("404.html base", () => {
  // GitHub Pages serves the one 404.html at whatever path was asked for.
  const nested = "https://owner.github.io/3D-hydrology/no/such/page";

  it("resolves the stylesheet, the icon and the way back against the site, not the missing path", () => {
    const html = withSiteBase(PAGE, "/3D-hydrology/");
    expect(html.indexOf("<base ")).toBeLessThan(html.indexOf("<link "));
    expect(resolved(html, nested)).toEqual(["/3D-hydrology/favicon.svg", "/3D-hydrology/assets/notFound.css", "/3D-hydrology/"]);
    expect(resolved(withSiteBase(PAGE, "/"), "https://map.test/a/b/c")).toEqual(["/favicon.svg", "/assets/notFound.css", "/"]);
  });

  it("shows what the page does without a base: the reason for it", () => {
    expect(resolved(PAGE, nested)).toEqual(["/3D-hydrology/no/such/favicon.svg", "/3D-hydrology/no/such/assets/notFound.css", "/3D-hydrology/no/such/"]);
  });

  it("leaves the page alone when no site base is given, and refuses one that is not an absolute directory", () => {
    expect(withSiteBase(PAGE, undefined)).toBe(PAGE);
    expect(withSiteBase(PAGE, "")).toBe(PAGE);
    expect(() => withSiteBase(PAGE, "3D-hydrology")).toThrowError(/HYDRO3D_SITE_BASE/);
    expect(() => withSiteBase(PAGE, "/3D-hydrology")).toThrowError(/HYDRO3D_SITE_BASE/);
    expect(() => withSiteBase(PAGE, '/a"><script>/')).toThrowError(/HYDRO3D_SITE_BASE/);
  });
});
