// Builds public/invite-card.png, the link preview image for Signal, iMessage and similar.
// Run with `npm run assets:card`. The output is committed.
//
// This image is public: anyone with the link sees it without the event password. It carries
// the title and the hosts' monogram only. No poster artwork, no venue, no date.
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Georgia where the machine has it; Liberation Serif is its stand-in on the build box.
const serif = "Georgia, 'Liberation Serif', 'Times New Roman', serif";

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#221119"/><stop offset=".54" stop-color="#30141d"/><stop offset="1" stop-color="#112723"/>
    </linearGradient>
    <radialGradient id="glowL" cx="18%" cy="70%" r="46%"><stop offset="0" stop-color="#612f34"/><stop offset="1" stop-color="#612f34" stop-opacity="0"/></radialGradient>
    <radialGradient id="glowR" cx="77%" cy="47%" r="32%"><stop offset="0" stop-color="#74503a"/><stop offset="1" stop-color="#74503a" stop-opacity="0"/></radialGradient>
    <linearGradient id="gold" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#f3d5a0"/><stop offset="1" stop-color="#dcb67a"/></linearGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <rect width="1200" height="630" fill="url(#glowL)"/>
  <rect width="1200" height="630" fill="url(#glowR)"/>
  <path d="M170 630V400a430 430 0 0 1 860 0v230" fill="#2d1721" fill-opacity=".55" stroke="#c99b62" stroke-opacity=".35" stroke-width="2"/>
  <path d="M120 630V400a480 480 0 0 1 960 0v230" fill="none" stroke="#e8b579" stroke-opacity=".16" stroke-width="2"/>
  <text x="600" y="150" text-anchor="middle" font-family="${serif}" font-style="italic" font-size="64" fill="#ebc685" letter-spacing="-6">A<tspan font-size="42">&amp;</tspan>S</text>
  <line x1="545" y1="176" x2="655" y2="176" stroke="#ebc685" stroke-opacity=".4" stroke-width="2"/>
  <text x="600" y="232" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-weight="600" font-size="24" fill="#ebc685" letter-spacing="6">YOU’RE INVITED TO</text>
  <text x="600" y="346" text-anchor="middle" font-family="${serif}" font-size="100" fill="#fff3e2" letter-spacing="-4">Alex &amp; Sam’s</text>
  <text x="600" y="450" text-anchor="middle" font-family="${serif}" font-style="italic" font-size="100" fill="url(#gold)" letter-spacing="-4">Summer Weekend</text>
  <text x="600" y="548" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-weight="600" font-size="22" fill="#e0cbbb" letter-spacing="6">A DEMO EVENT</text>
</svg>`;

const out = path.join(root, "public/invite-card.png");
await sharp(Buffer.from(svg)).png({ compressionLevel: 9, palette: false }).toFile(out);
console.log(`Wrote ${path.relative(root, out)}`);
