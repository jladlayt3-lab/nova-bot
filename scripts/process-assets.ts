import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ASSET_MANIFEST } from '../packages/shared/assetManifest.ts';

const SRC_DIR = path.resolve(process.cwd(), 'src', 'assets', 'images');
const OUT_DIR = path.resolve(process.cwd(), 'public', 'assets');

if (!fs.existsSync(OUT_DIR)) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
}

const srcFiles = fs.readdirSync(SRC_DIR).filter((f) => /\.(jpg|jpeg|png)$/i.test(f));

function findLatestSource(filename: string): string {
  const effectiveName =
    filename === 'bg_base_map.png'
      ? 'bg_battle_arena.png'
      : filename === 'bg_battle_arena.png'
        ? 'bg_battle_arena_land.png'
        : filename;
  const base = effectiveName.replace(/\.png$/i, '');
  const matches = srcFiles
    .filter((f) => f.startsWith(`${base}_`))
    .sort(); // timestamp suffix sorts chronologically; pick latest
  if (matches.length === 0) {
    throw new Error(`No generated source found for ${filename}`);
  }
  return path.join(SRC_DIR, matches[matches.length - 1]);
}

console.log(`Processing ${ASSET_MANIFEST.length} assets into ${OUT_DIR}...`);

for (const spec of ASSET_MANIFEST) {
  const srcPath = findLatestSource(spec.filename);
  const outPath = path.join(OUT_DIR, spec.filename);

  if (!spec.isolateWhiteBg) {
    // Full background cover-fit resize with crisp Lanczos & subtle unsharp mask
    execFileSync('convert', [
      srcPath,
      '-filter',
      'Lanczos',
      '-resize',
      `${spec.width}x${spec.height}^`,
      '-gravity',
      'center',
      '-extent',
      `${spec.width}x${spec.height}`,
      '-unsharp',
      '0x0.8+0.7+0.02',
      '-strip',
      `PNG32:${outPath}`,
    ]);
  } else {
    const pad = Math.round(Math.min(spec.width, spec.height) * 0.04);
    const innerW = spec.width - pad * 2;
    const innerH = spec.height - pad * 2;

    const args: string[] = [srcPath];

    // Special crop for vfx_laser_cyan which generated 3 stacked beams -> keep crisp middle beam
    if (spec.filename === 'vfx_laser_cyan.png') {
      args.push('-gravity', 'center', '-crop', '100%x34%+0+0', '+repage');
    }
    // Rotate vfx_laser_red so its bolt head points horizontally RIGHT (0 deg)
    if (spec.filename === 'vfx_laser_red.png') {
      args.push('-background', 'white', '-rotate', '210', '+repage');
    }

    // Flood-fill pure white background from border (preserving white interior highlights),
    // shave border, gently feather outer alpha edge, trim tight bounding box, Lanczos resize & sharpen.
    args.push(
      '-alpha',
      'set',
      '-bordercolor',
      'white',
      '-border',
      '3',
      '-fuzz',
      '11%',
      '-fill',
      'none',
      '-draw',
      'color 0,0 floodfill',
      '-shave',
      '3x3',
      '-channel',
      'A',
      '-blur',
      '0x0.6',
      '-level',
      '16%,90%',
      '+channel',
      '-trim',
      '+repage',
      '-filter',
      'Lanczos',
      '-resize',
      `${innerW}x${innerH}`,
      '-unsharp',
      '0x0.7+0.6+0.02',
      '-background',
      'none',
      '-gravity',
      'center',
      '-extent',
      `${spec.width}x${spec.height}`,
      '-strip',
      `PNG32:${outPath}`
    );

    execFileSync('convert', args);
  }
}

// Clean up any obsolete asset PNGs no longer in ASSET_MANIFEST
const activeFilenames = new Set(ASSET_MANIFEST.map((s) => s.filename));
for (const existingFile of fs.readdirSync(OUT_DIR)) {
  if (existingFile.endsWith('.png') && !activeFilenames.has(existingFile)) {
    fs.unlinkSync(path.join(OUT_DIR, existingFile));
    console.log(`Removed obsolete asset: ${existingFile}`);
  }
}

// Verify all active outputs exist and are non-empty valid PNGs
let missing = 0;
for (const spec of ASSET_MANIFEST) {
  const outPath = path.join(OUT_DIR, spec.filename);
  if (!fs.existsSync(outPath) || fs.statSync(outPath).size < 100) {
    console.error(`Missing or empty: ${spec.filename}`);
    missing++;
  }
}

console.log(`Done! Processed ${ASSET_MANIFEST.length - missing}/${ASSET_MANIFEST.length} PNGs.`);
if (missing > 0) process.exit(1);
