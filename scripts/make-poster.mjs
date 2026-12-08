// Draws the demo poster and writes art/poster.png, the master that scripts/build-art.mjs
// resizes. Run with `npm run assets:poster`, then `npm run assets:art`.
//
// The picture is generated from the code below, so it has no outside source and no licence
// to track: a lake at dusk, a lodge on the far shore, pines and string lights.
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const serif = "Georgia, 'Liberation Serif', 'Times New Roman', serif";

// A small fixed-seed generator, so the same poster comes out every time.
let seed = 20270702;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
const between = (a, b) => a + (b - a) * rand();

const stars = Array.from({ length: 90 }, () => {
  const y = between(20, 400);
  return `<circle cx="${between(0, 1000).toFixed(1)}" cy="${y.toFixed(1)}" r="${between(0.6, 1.8).toFixed(2)}" fill="#fff3e2" opacity="${(between(0.25, 0.9) * (1 - y / 520)).toFixed(2)}"/>`;
}).join("");

/** A ridge line across the poster: a filled silhouette with a wandering top edge. */
function ridge(base, height, step, fill) {
  let d = `M0 ${base}`;
  for (let x = 0; x <= 1000; x += step) {
    d += ` L${x} ${(base - height * (0.35 + 0.65 * rand())).toFixed(1)}`;
  }
  return `<path d="${d} L1000 ${base} L1000 700 L0 700 Z" fill="${fill}"/>`;
}

/** A pine: stacked triangles on a short trunk, with its foot at (x, y). */
function pine(x, y, h, fill) {
  const w = h * 0.36;
  let out = `<rect x="${x - h * 0.02}" y="${y - h * 0.12}" width="${h * 0.04}" height="${h * 0.12}" fill="${fill}"/>`;
  for (let i = 0; i < 4; i += 1) {
    const top = y - h + h * 0.2 * i;
    const bottom = top + h * 0.42;
    const half = (w / 2) * (0.5 + i * 0.17);
    out += `<path d="M${x} ${top} L${x + half} ${bottom} L${x - half} ${bottom} Z" fill="${fill}"/>`;
  }
  return out;
}

const farPines = Array.from({ length: 46 }, (_, i) => {
  const x = i * 22 + between(-6, 6);
  // Leave a clearing for the lodge.
  if (x > 585 && x < 765) return "";
  return pine(x, 612, between(46, 92), "#2a1420");
}).join("");

const nearPines = [
  [-10, 1010, 420],
  [70, 1020, 330],
  [140, 1015, 250],
  [860, 1015, 260],
  [930, 1020, 350],
  [1010, 1010, 440],
]
  .map(([x, y, h]) => pine(x, y, h, "#150910"))
  .join("");

/** A string of lights sagging between two points, with a glowing bulb every so often. */
function lights(x1, y1, x2, y2, sag, count) {
  const cx = (x1 + x2) / 2;
  const cy = (y1 + y2) / 2 + sag;
  let bulbs = "";
  for (let i = 1; i < count; i += 1) {
    const t = i / count;
    const x = (1 - t) ** 2 * x1 + 2 * (1 - t) * t * cx + t ** 2 * x2;
    const y = (1 - t) ** 2 * y1 + 2 * (1 - t) * t * cy + t ** 2 * y2;
    bulbs += `<circle cx="${x.toFixed(1)}" cy="${(y + 7).toFixed(1)}" r="16" fill="url(#bulbGlow)"/><circle cx="${x.toFixed(1)}" cy="${(y + 7).toFixed(1)}" r="4.2" fill="#ffe9bd"/>`;
  }
  return `<path d="M${x1} ${y1} Q${cx} ${cy} ${x2} ${y2}" fill="none" stroke="#150910" stroke-width="2"/>${bulbs}`;
}

const ripples = Array.from({ length: 26 }, () => {
  const y = between(640, 960);
  const w = between(30, 150) * (0.5 + (y - 640) / 400);
  const x = between(0, 1000);
  return `<rect x="${(x - w / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="2" rx="1" fill="#f3d5a0" opacity="${between(0.05, 0.2).toFixed(2)}"/>`;
}).join("");

const sunPath = Array.from({ length: 14 }, (_, i) => {
  const y = 632 + i * 22;
  const w = 150 - i * 6 + between(-18, 18);
  return `<rect x="${(330 - w / 2).toFixed(1)}" y="${y}" width="${w.toFixed(1)}" height="${(5 + i * 0.4).toFixed(1)}" rx="3" fill="#f6c98a" opacity="${(0.5 - i * 0.03).toFixed(2)}"/>`;
}).join("");

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="2560" height="2560" viewBox="0 0 1000 1000">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#1c1017"/><stop offset=".38" stop-color="#3a1a2a"/>
      <stop offset=".68" stop-color="#8a3f45"/><stop offset=".88" stop-color="#d98a55"/>
      <stop offset="1" stop-color="#f3c27c"/>
    </linearGradient>
    <linearGradient id="lake" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#b56a4c"/><stop offset=".25" stop-color="#6a3140"/>
      <stop offset="1" stop-color="#1c1017"/>
    </linearGradient>
    <radialGradient id="sun" cx="50%" cy="50%" r="50%">
      <stop offset="0" stop-color="#fff0cf"/><stop offset=".3" stop-color="#f9d391" stop-opacity=".85"/>
      <stop offset="1" stop-color="#f3c27c" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="bulbGlow" cx="50%" cy="50%" r="50%">
      <stop offset="0" stop-color="#ffdf9e" stop-opacity=".75"/><stop offset="1" stop-color="#ffdf9e" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="gold" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#f3d5a0"/><stop offset="1" stop-color="#dcb67a"/>
    </linearGradient>
  </defs>

  <rect width="1000" height="640" fill="url(#sky)"/>
  ${stars}
  <circle cx="330" cy="590" r="210" fill="url(#sun)"/>
  <circle cx="330" cy="590" r="46" fill="#fff0cf"/>
  ${ridge(625, 190, 62, "#5b2b3c")}
  ${ridge(628, 120, 44, "#431f30")}
  <rect y="606" width="1000" height="30" fill="#2a1420"/>
  ${farPines}

  <!-- The lodge, with lit windows. -->
  <g fill="#1d0d16">
    <path d="M600 612 V560 L675 512 L750 560 V612 Z"/>
    <path d="M588 566 L675 506 L762 566 L754 572 L675 520 L596 572 Z"/>
    <rect x="712" y="512" width="14" height="34"/>
  </g>
  <g fill="#ffd98f">
    <rect x="616" y="572" width="20" height="24" rx="2"/><rect x="648" y="572" width="20" height="24" rx="2"/>
    <rect x="682" y="572" width="20" height="24" rx="2"/><rect x="714" y="572" width="20" height="24" rx="2"/>
    <path d="M663 558 L675 540 L687 558 Z"/>
  </g>
  <circle cx="675" cy="584" r="95" fill="url(#bulbGlow)" opacity=".5"/>

  <rect y="632" width="1000" height="368" fill="url(#lake)"/>
  ${sunPath}
  <g opacity=".5">
    <rect x="616" y="640" width="20" height="40" fill="#ffd98f" opacity=".35"/><rect x="648" y="640" width="20" height="46" fill="#ffd98f" opacity=".3"/>
    <rect x="682" y="640" width="20" height="42" fill="#ffd98f" opacity=".32"/><rect x="714" y="640" width="20" height="38" fill="#ffd98f" opacity=".28"/>
  </g>
  ${ripples}

  <!-- A dock reaching into the lake. -->
  <g fill="#150910">
    <path d="M430 1000 L470 760 L560 760 L610 1000 Z"/>
    <rect x="462" y="742" width="8" height="40"/><rect x="556" y="742" width="8" height="40"/>
  </g>
  <g stroke="#3a1a2a" stroke-width="2" opacity=".8">
    <line x1="463" y1="800" x2="569" y2="800"/><line x1="455" y1="850" x2="579" y2="850"/>
    <line x1="446" y1="905" x2="591" y2="905"/><line x1="437" y1="960" x2="602" y2="960"/>
  </g>

  ${nearPines}
  ${lights(-20, 36, 520, 60, 110, 13)}
  ${lights(520, 60, 1020, 30, 120, 13)}

  <text x="500" y="262" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-weight="600" font-size="20" fill="#ebc685" letter-spacing="7">JULY 2027</text>
  <text x="500" y="340" text-anchor="middle" font-family="${serif}" font-size="78" fill="#fff3e2" letter-spacing="-2">Alex &amp; Sam’s</text>
  <text x="500" y="424" text-anchor="middle" font-family="${serif}" font-style="italic" font-size="78" fill="url(#gold)" letter-spacing="-2">Summer Weekend</text>
</svg>`;

await mkdir(path.join(root, "art"), { recursive: true });
const out = path.join(root, "art/poster.png");
await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toFile(out);
console.log(`Wrote ${path.relative(root, out)}`);
