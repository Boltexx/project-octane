// Render the Octane installer backgrounds with the same S2 icon and sky as the browser.
// Run pnpm -C frame installer-art with Playwright Chromium and ffmpeg installed.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright";

const at = (path) => fileURLToPath(new URL(path, import.meta.url));
const out = (name) => at(`../../desktop/installer/${name}`);

const logo = pathToFileURL(at("../../assets/brand/octane-s2.svg")).href;

/** The baked sky's size and horizon, as `shared/sky/place.ts` has them. */
const PICTURE = { width: 3344, height: 1882, horizon: 0.69 };
function placeSky(width, horizon) {
  const scale = Math.max(width / PICTURE.width, horizon / (PICTURE.horizon * PICTURE.height));
  const w = PICTURE.width * scale;
  const h = PICTURE.height * scale;
  return { x: (width - w) / 2, y: horizon - PICTURE.horizon * h, w, h };
}

const sky = pathToFileURL(at("../src/shared/sky/assets/sky-day.avif")).href;

/** A page as large as the art: the sky laid on the paper it dissolves into,
 *  with whatever stands on it. */
function page(width, height, horizon, body) {
  const place = placeSky(width, horizon);
  return `<!doctype html><meta charset="utf-8"><style>
    html, body { margin: 0; width: ${width}px; height: ${height}px; overflow: hidden; background: #f7f7f8; }
    .sky { position: absolute; left: ${place.x}px; top: ${place.y}px; width: ${place.w}px; height: ${place.h}px; }
    svg { position: absolute; overflow: visible; }
  </style><img class="sky" src="${sky}" alt="">${body}`;
}

function brand(top, size, font, stacked = false) {
  return `<div style="position:absolute;left:0;right:0;top:${top}px;display:flex;
    flex-direction:${stacked ? "column" : "row"};align-items:center;justify-content:center;
    gap:${stacked ? 12 : 7}px;font:600 ${font}px 'Segoe UI',sans-serif;letter-spacing:-.03em;
    color:white;text-shadow:0 1px 5px #12307088">
    <img src="${logo}" width="${size}" height="${size}" alt="">Octane Browser</div>`;
}

/** The disk image's window: the app and Applications side by side in the
 *  sky, a quiet arrow between them, and the sky dissolving below. The icons'
 *  centres are `bundle.macOS.dmg` positions in `tauri.macos.conf.json`. */
const DMG = { width: 660, height: 400, icons: 156, app: 205, folder: 455 };
const dmg = page(
  DMG.width,
  DMG.height,
  300,
  `${brand(25, 42, 23)}
  <svg style="left:0;top:0;width:${DMG.width}px;height:${DMG.height}px;
      filter:drop-shadow(0 1px 8px rgb(18 48 112 / 24%))"
    viewBox="0 0 ${DMG.width} ${DMG.height}" fill="none" stroke="rgb(255 255 255 / 88%)"
    stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round">
    <path d="M${DMG.app + 84} ${DMG.icons} H${DMG.folder - 84}"/>
    <path d="M${DMG.folder - 92} ${DMG.icons - 8} L${DMG.folder - 84} ${DMG.icons} L${DMG.folder - 92} ${DMG.icons + 8}"/>
  </svg>`,
);

/** The Windows installer's first and last pages carry the sky down their
 *  left edge, the name across its top. */
const sidebar = page(164, 314, 250, brand(35, 72, 16, true));
/** Its inner pages carry a strip of it at the top right. */
const header = page(150, 57, 74, brand(14, 29, 13));

const scratch = mkdtempSync(join(tmpdir(), "octane-installer-"));
const browser = await chromium.launch({ executablePath: process.env.EDENIUM_TEST_CHROMIUM });
async function render(html, width, height, scale) {
  const file = join(scratch, `${width}x${height}.html`);
  writeFileSync(file, html);
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: scale,
  });
  const tab = await context.newPage();
  await tab.goto(pathToFileURL(file).href);
  await tab.evaluate(() => Promise.all([...document.images].map((image) => image.decode())));
  const png = join(scratch, `${width}x${height}.png`);
  await tab.screenshot({ path: png });
  await context.close();
  return png;
}

try {
  // Drawn at twice its size and marked 144 dpi, so Finder shows it at the
  // window's size and sharp on a Retina display.
  const background = await render(dmg, DMG.width, DMG.height, 2);
  const jpeg = execFileSync(
    "ffmpeg",
    ["-v", "error", "-i", background, "-q:v", "2", "-f", "image2pipe", "-vcodec", "mjpeg", "-"],
    { maxBuffer: 8 * 1024 * 1024 },
  );
  // Specify the Retina display size in the JPEG's JFIF density fields.
  if (jpeg.readUInt16BE(0) !== 0xffd8) throw new Error("Invalid JPEG");
  const jfif = Buffer.from("ffe000104a46494600010201009000900000", "hex");
  const start = jpeg.toString("ascii", 6, 11) === "JFIF\0" ? 4 + jpeg.readUInt16BE(4) : 2;
  writeFileSync(
    out("dmg-background.jpg"),
    Buffer.concat([jpeg.subarray(0, 2), jfif, jpeg.subarray(start)]),
  );
  // NSIS reads 24-bit bitmaps.
  for (const [html, width, height, file] of [
    [sidebar, 164, 314, "nsis-sidebar.bmp"],
    [header, 150, 57, "nsis-header.bmp"],
  ]) {
    const png = await render(html, width, height, 1);
    execFileSync("ffmpeg", ["-v", "error", "-y", "-i", png, "-pix_fmt", "bgr24", out(file)]);
  }
} finally {
  await browser.close();
  rmSync(scratch, { recursive: true });
}
