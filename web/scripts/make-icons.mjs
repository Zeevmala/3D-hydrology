#!/usr/bin/env node
/**
 * Draws the favicon, the app icons and manifest.webmanifest from the Cartowolf tokens, so
 * their colours follow the design system. Run after refreshing src/design/tokens.json:
 *
 *   npm run icons                                  # SVG files and the manifest
 *   NODE_PATH=$(npm root -g) npm run icons -- --png  # also the PNG sizes, rendered with Playwright
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const dark = JSON.parse(readFileSync(`${root}src/design/tokens.json`, "utf8")).dark;
const token = (name) => {
  const value = dark[name];
  if (typeof value !== "string") throw new Error(`tokens.json has no dark token ${name}`);
  return value;
};

const ground = token("cw-map-muted-land");
const mainStream = token("cw-data-cat-6");
const tributary = token("cw-data-cat-1");
const drop = token("cw-data-selection");
const casing = token("cw-data-casing");

/** `inset` shrinks the drawing into the safe zone a maskable icon needs. */
const icon = (radius, inset) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="${radius}" fill="${ground}"/>
  <g transform="translate(${inset} ${inset}) scale(${(64 - 2 * inset) / 64})" fill="none" stroke-linecap="round" stroke-linejoin="round">
    <path d="M47 11C44 23 40 31 32 40" stroke="${tributary}" stroke-width="4"/>
    <path d="M15 15c9 10 5 19 17 25s13 8 18 15" stroke="${mainStream}" stroke-width="6"/>
    <circle cx="15" cy="15" r="5" fill="${drop}" stroke="${casing}" stroke-width="2"/>
  </g>
</svg>
`;

mkdirSync(`${root}public/icons`, { recursive: true });
writeFileSync(`${root}public/favicon.svg`, icon(12, 0));
writeFileSync(`${root}public/icons/icon.svg`, icon(0, 0));
writeFileSync(`${root}public/icons/icon-maskable.svg`, icon(0, 8));

writeFileSync(
  `${root}public/manifest.webmanifest`,
  `${JSON.stringify(
    {
      name: "לאן זורם הגשם · Where the rain goes",
      short_name: "לאן זורם הגשם",
      description: "A 3D map of the streams of Israel and its neighbours. Pick a point and see the path its water takes to the sea.",
      lang: "he",
      dir: "rtl",
      start_url: "./",
      scope: "./",
      display: "standalone",
      background_color: token("cw-surface-0"),
      theme_color: ground,
      icons: [
        { src: "icons/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
        { src: "icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
        { src: "icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
        { src: "icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
    },
    null,
    2,
  )}\n`,
);

if (process.argv.includes("--png")) {
  const { chromium } = createRequire(import.meta.url)("playwright");
  const browser = await chromium.launch();
  try {
    for (const [file, source, size] of [
      ["icon-192.png", icon(0, 0), 192],
      ["icon-512.png", icon(0, 0), 512],
      ["icon-maskable-512.png", icon(0, 8), 512],
    ]) {
      const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
      await page.setContent(`<body style="margin:0">${source.replace("<svg ", `<svg width="${size}" height="${size}" `)}</body>`);
      await page.screenshot({ path: `${root}public/icons/${file}`, omitBackground: false });
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
console.log("icons and manifest written");
