import { GoogleGenAI } from '@google/genai';
import fs from 'fs';
import path from 'path';
import { ASSET_MANIFEST, ASSET_MAP } from '../../packages/shared/assetManifest.ts';

const PUBLIC_ASSETS_DIR = path.resolve(process.cwd(), 'public', 'assets');
const REF_SCREENSHOT_DIR = path.resolve(process.cwd(), 'public', 'assets', 'aistudio');

let cachedAi: GoogleGenAI | null = null;
let cachedApiKey = '';
function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured. Please select a paid API key.');
  }
  if (!cachedAi || cachedApiKey !== apiKey) {
    cachedApiKey = apiKey;
    cachedAi = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAi;
}

export function ensureAssetsDir() {
  if (!fs.existsSync(PUBLIC_ASSETS_DIR)) {
    fs.mkdirSync(PUBLIC_ASSETS_DIR, { recursive: true });
  }
}

export function getGeneratedAssetsStatus() {
  ensureAssetsDir();
  return ASSET_MANIFEST.map((spec) => {
    const filePath = path.join(PUBLIC_ASSETS_DIR, spec.filename);
    const exists = fs.existsSync(filePath);
    return {
      ...spec,
      exists,
      url: exists ? `/assets/${spec.filename}` : null,
    };
  });
}

export function saveProcessedAsset(filename: string, pngBase64: string) {
  ensureAssetsDir();
  if (!ASSET_MAP[filename]) {
    throw new Error(`Unknown asset filename: ${filename}`);
  }
  const safeName = path.basename(filename);
  const target = path.resolve(PUBLIC_ASSETS_DIR, safeName);
  if (!target.startsWith(PUBLIC_ASSETS_DIR + path.sep)) {
    throw new Error('Invalid asset path');
  }
  const cleanB64 = pngBase64.replace(/^data:image\/\w+;base64,/, '');
  fs.writeFileSync(target, Buffer.from(cleanB64, 'base64'));
  return { filename: safeName, url: `/assets/${safeName}` };
}

export async function generateRawAssetWithGemini(filename: string, force = false) {
  ensureAssetsDir();
  const spec = ASSET_MAP[filename];
  if (!spec) {
    throw new Error(`Unknown asset: ${filename}`);
  }

  const existingPath = path.resolve(PUBLIC_ASSETS_DIR, spec.filename);
  if (!force && fs.existsSync(existingPath)) {
    const buf = fs.readFileSync(existingPath);
    return {
      filename: spec.filename,
      cached: true,
      mimeType: 'image/png',
      base64: buf.toString('base64'),
      url: `/assets/${spec.filename}`,
    };
  }

  const ai = getAiClient();

  // Attach style reference screenshots from /public/assets/aistudio/
  const parts: Array<any> = [];
  for (const refName of spec.refScreenshots) {
    const refPath = path.resolve(REF_SCREENSHOT_DIR, refName);
    if (fs.existsSync(refPath)) {
      const refData = fs.readFileSync(refPath).toString('base64');
      parts.push({
        inlineData: {
          mimeType: 'image/jpeg',
          data: refData,
        },
      });
    }
  }
  parts.push({ text: spec.prompt });

  let lastErr: Error | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite-image',
        contents: { parts },
        config: {
          imageConfig: {
            aspectRatio: spec.aspectRatio,
          },
        },
      });

      for (const part of response.candidates?.[0]?.content?.parts ?? []) {
        if (part.inlineData?.data) {
          const mimeType = part.inlineData.mimeType || 'image/png';
          const base64 = part.inlineData.data;
          // If no alpha removal needed (full backgrounds), also save straight to /public/assets/
          if (!spec.isolateWhiteBg) {
            fs.writeFileSync(existingPath, Buffer.from(base64, 'base64'));
          }
          return {
            filename: spec.filename,
            cached: false,
            mimeType,
            base64,
            url: !spec.isolateWhiteBg ? `/assets/${spec.filename}` : null,
          };
        }
      }
      throw new Error('Gemini returned no image part');
    } catch (err: any) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
    }
  }

  throw lastErr || new Error('Image generation failed after retries');
}
