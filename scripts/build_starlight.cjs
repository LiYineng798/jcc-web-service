// Offline asset build. Run with Node, sharp 0.35.6 and the exported emote folder:
// node scripts/build_starlight.cjs <export-root> [output-directory]
'use strict';

const sharp = require('sharp');
const path = require('node:path');
const fs = require('node:fs/promises');

if (!process.argv[2]) throw new Error('Provide the local emote export folder');
const root = path.resolve(process.argv[2]);
const output = path.resolve(process.argv[3] || path.join(__dirname, '../static/starlight'));

// Match the opaque ink in each original to the same 136% stage, keeping
// the existing placement of the stills. Omit the source spawn/despawn flash.
const actors = [
  { name: 'cheer', icon: '01-好棒', clip: 'lzall_bang', start: 13,
    size: 304, poster: 1.28, film: 1.55, x: 0, y: .04 },
  { name: 'kiss', icon: '02-饭撒一下', clip: 'yilisi_fansa', start: 15,
    size: 256, poster: 1.21, film: 1.85, x: -.018, y: -.027 },
  { name: 'wish', icon: '03-实名羡慕', clip: 'gewenpink_xianmu', start: 15,
    size: 256, poster: 1.14, film: 1.24, x: .03, y: .024 },
];

function blur(mask, size, sigma) {
  return sharp(mask, { raw: { width: size, height: size, channels: 1 } })
    .greyscale().blur(sigma).raw().toBuffer();
}

const clamp = n => Math.min(1, Math.max(0, n));

// Supersample the rounded paper cut and two soft contact shadows, once
// at build time. No SVG filters, masks or shadow paints during playback.
async function printFrame(input, size, scale, dx = 0, dy = 0, motion = false) {
  const side = Math.round(scale * size);
  const left = Math.round((size - side) / 2 + dx * size);
  const top = Math.round((size - side) / 2 + dy * size);
  const image = await input.ensureAlpha().resize(side, side).raw().toBuffer();
  const pixels = size * size;
  const rgba = Buffer.alloc(pixels * 4);
  const mask = Buffer.alloc(pixels);
  for (let i = 0; i < pixels; i++) {
    const x = i % size - left, y = Math.floor(i / size) - top;
    if (x < 0 || y < 0 || x >= side || y >= side) continue;
    const p = (x + y * side) * 4;
    // Remove translucent arena lighting without outlining the residual haze.
    const alpha = clamp((image[p + 3] / 255 - (motion ? .18 : .06)) / (motion ? .82 : .94));
    const q = i * 4;
    rgba[q] = image[p];
    rgba[q + 1] = image[p + 1];
    rgba[q + 2] = image[p + 2];
    rgba[q + 3] = Math.round(alpha * 255);
    mask[i] = Math.round(255 * clamp((alpha - .32) * 5));
  }
  const feather = await blur(mask, size, size * .013);
  const edge = feather.map(v => Math.round(255 * clamp((v - 17) / 27)));
  const contact = await blur(edge, size, size * .009);
  const falloff = await blur(edge, size, size * .025);
  const near = Math.round(size * .008) * size;
  const far = Math.round(size * .025) * size;
  for (let i = 0; i < pixels; i++) {
    const q = 4 * i, ink = rgba[q + 3] / 255;
    if (ink === 1) continue;
    const paper = (1 - ink) * .96 * edge[i] / 255;
    const shade = (1 - ink - paper) *
      (.16 * (contact[i - near] || 0) + .115 * (falloff[i - far] || 0)) / 255;
    const alpha = ink + paper + shade;
    if (!alpha) continue;
    const underside = (contact[i - near] || 0) / 255;
    rgba[q] = Math.round((ink * rgba[q] + paper * 255 + shade * 58) / alpha);
    rgba[q + 1] = Math.round((ink * rgba[q + 1] + paper * (254 - 6 * underside) + shade * 34) / alpha);
    rgba[q + 2] = Math.round((ink * rgba[q + 2] + paper * (252 - 13 * underside) + shade * 22) / alpha);
    rgba[q + 3] = Math.round(alpha * 255);
  }
  return rgba;
}

function raw(data, size) {
  return sharp(data, { animated: true, raw: { width: size, height: data.length / (4 * size), channels: 4, pageHeight: size } });
}

// One premultiplied dissolve frame at each seam, with identical resting
// poses at the two ends. This avoids live crossfades and doubled contours.
function bridge(a, b) {
  const result = Buffer.alloc(a.length);
  for (let i = 0; i < a.length; i += 4) {
    const x = a[i + 3], y = b[i + 3];
    if (!(x + y)) continue;
    for (let c = i; c < i + 3; c++) result[c] = (a[c] * x + b[c] * y) / (x + y);
    result[i + 3] = (x + y) / 2;
  }
  return result;
}

// Use finer alpha steps around the faint penumbra than on opaque ink.
// Uniform alpha quantization otherwise produces visible rings on cream surfaces.
function quantize(data) {
  for (let p = 3; p < data.length; p += 4) {
    const a = data[p];
    const step = a < 36 ? 3 : a < 80 ? 6 : 12;
    data[p] = a > 245 ? 255 : Math.round(a / step) * step;
  }
  return data;
}

async function build(actor) {
  const { name, icon, clip, start, size, poster, film, x, y } = actor;
  const stage = size * 2;
  const seal = async (input, ...args) => raw(await printFrame(input, stage, ...args), stage)
    .resize(size, size).sharpen({ sigma: .65, m1: .34, m2: 1.1 }).raw().toBuffer();
  const rest = await seal(sharp(path.join(root, 'matched', icon + '.png')), poster / 1.36);

  const source = path.join(root, 'atlas/motion', 'effect_biaoqing_' + clip + '.webp');
  const { data, info } = await sharp(source, { page: start, pages: 29 }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const stride = info.width * info.width * 4;
  if (data.length !== 29 * stride) throw new Error('Unexpected clip dimensions: ' + clip);
  const frames = [], delay = [];
  for (let i = 0; i < 29; i++) {
    const page = data.subarray(i * stride, (i + 1) * stride);
    frames.push(await seal(raw(page, info.width), film / 1.36, x / 1.36, y / 1.36, true));
    delay.push(i % 3 === 0 ? 34 : 33);
  }
  const sequence = Buffer.concat([rest, bridge(rest, frames[0]), ...frames, bridge(frames.at(-1), rest), rest]);
  // 1240 ms including the first and last holds. Both tiers share the same clock.
  for (const hd of [false, true]) {
    const filename = name + (hd ? '-motion-hd.webp' : '-motion.webp');
    const width = hd ? size : size / 2;
    await raw(rest, size).resize(width, width).webp({ quality: 90, effort: 5 })
      .toFile(path.join(output, name + (hd ? '-hd.webp' : '.webp')));
    const pixels = await raw(sequence, size).resize(width, width).raw().toBuffer();
    const result = await raw(quantize(pixels), width)
      .webp({ quality: hd ? 81 : 82, effort: 5, loop: 0, delay: [65, 38, ...delay, 44, 126] })
      .toFile(path.join(output, filename));
    const meta = await sharp(path.join(output, filename), { animated: true }).metadata();
    if (meta.pages !== 33 || meta.delay.reduce((a, b) => a + b) !== 1240) throw new Error('Invalid timeline: ' + filename);
    console.log(filename, width, result.size);
  }
}

async function main() {
  await fs.mkdir(output, { recursive: true });
  for (const actor of actors) await build(actor);
  for (const [name, clip] of [['hopeful', 'anniebp_waku'], ['puzzled', 'gewenpink_why']]) {
    const input = sharp(path.join(root, 'atlas/thumbs', 'effect_biaoqing_' + clip + '.webp'));
    const frame = await printFrame(input, 328, 1);
    await raw(frame, 328).resize(164, 164).webp({ quality: 91, effort: 5 }).toFile(path.join(output, name + '.webp'));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
