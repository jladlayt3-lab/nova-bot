import JSZip from 'jszip';
import { ASSET_MANIFEST, type AssetSpec } from '../../packages/shared/assetManifest.ts';

const DB_NAME = 'nova_invasion_assets_v3';
const STORE_NAME = 'assets';

function openAssetDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'filename' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getCachedAssetFromIdb(filename: string): Promise<Blob | null> {
  try {
    const db = await openAssetDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(filename);
      req.onsuccess = () => resolve(req.result?.blob || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function putCachedAssetInIdb(filename: string, blob: Blob): Promise<void> {
  try {
    const db = await openAssetDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put({ filename, blob, updatedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore storage quota failures
  }
}

export async function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (e) => reject(e);
    img.src = src;
  });
}

/**
 * Step 2 Pipeline:
 * 1. Flood-fill white background removal from image edges (preserves interior bright highlights!)
 * 2. Edge feathering (1.5px smooth alpha falloff along boundary) to prevent white halos
 * 3. Trim to tight alpha bounding box
 * 4. Resize cleanly into fixed dimensions (spec.width x spec.height)
 */
export async function processImageToTransparentPng(
  base64: string,
  mimeType: string,
  spec: AssetSpec
): Promise<{ blob: Blob; base64: string }> {
  const srcUrl = base64.startsWith('data:') ? base64 : `data:${mimeType};base64,${base64}`;
  const img = await loadImageElement(srcUrl);

  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = w;
  srcCanvas.height = h;
  const ctx = srcCanvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);

  if (!spec.isolateWhiteBg) {
    // Full background cover-fit resize
    const outCanvas = document.createElement('canvas');
    outCanvas.width = spec.width;
    outCanvas.height = spec.height;
    const octx = outCanvas.getContext('2d')!;
    const scale = Math.max(spec.width / w, spec.height / h);
    const dw = w * scale;
    const dh = h * scale;
    octx.drawImage(srcCanvas, (spec.width - dw) / 2, (spec.height - dh) / 2, dw, dh);
    const blob = await new Promise<Blob>((res) => outCanvas.toBlob((b) => res(b!), 'image/png'));
    const outB64 = outCanvas.toDataURL('image/png');
    return { blob, base64: outB64 };
  }

  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  const isNearWhite = (idx: number) => {
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    return lum >= 230 && maxC - minC <= 28;
  };

  // Flood-fill background mask from all 4 borders
  const visited = new Uint8Array(w * h);
  const bgMask = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;

  const pushIfWhite = (x: number, y: number) => {
    if (x < 0 || x >= w || y < 0 || y >= h) return;
    const p = y * w + x;
    if (visited[p]) return;
    visited[p] = 1;
    if (isNearWhite(p * 4)) {
      bgMask[p] = 1;
      queue[tail++] = p;
    }
  };

  for (let x = 0; x < w; x++) {
    pushIfWhite(x, 0);
    pushIfWhite(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    pushIfWhite(0, y);
    pushIfWhite(w - 1, y);
  }

  while (head < tail) {
    const p = queue[head++];
    const x = p % w;
    const y = (p - x) / w;
    pushIfWhite(x + 1, y);
    pushIfWhite(x - 1, y);
    pushIfWhite(x, y + 1);
    pushIfWhite(x, y - 1);
  }

  // Apply transparency + 1px edge feathering on neighbors of background
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const idx = p * 4;
      if (bgMask[p] === 1) {
        data[idx + 3] = 0;
      } else {
        // Feather bright edge pixels directly adjacent to removed background
        let adjBg = 0;
        if (x > 0 && bgMask[p - 1]) adjBg++;
        if (x < w - 1 && bgMask[p + 1]) adjBg++;
        if (y > 0 && bgMask[p - w]) adjBg++;
        if (y < h - 1 && bgMask[p + w]) adjBg++;
        if (adjBg > 0) {
          const r = data[idx];
          const g = data[idx + 1];
          const b = data[idx + 2];
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          if (lum > 195) {
            const factor = Math.max(0.12, 1 - (lum - 195) / 65);
            data[idx + 3] = Math.round(data[idx + 3] * factor);
          }
        }
      }
    }
  }
  ctx.putImageData(imgData, 0, 0);

  // Trim bounding box
  let minX = w;
  let minY = h;
  let maxX = 0;
  let maxY = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 18) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX <= minX || maxY <= minY) {
    minX = 0;
    minY = 0;
    maxX = w - 1;
    maxY = h - 1;
  }

  const trimW = maxX - minX + 1;
  const trimH = maxY - minY + 1;
  const outCanvas = document.createElement('canvas');
  outCanvas.width = spec.width;
  outCanvas.height = spec.height;
  const octx = outCanvas.getContext('2d')!;
  const pad = Math.round(Math.min(spec.width, spec.height) * 0.04);
  const availW = spec.width - pad * 2;
  const availH = spec.height - pad * 2;
  const scale = Math.min(availW / trimW, availH / trimH);
  const dw = trimW * scale;
  const dh = trimH * scale;
  octx.drawImage(
    srcCanvas,
    minX,
    minY,
    trimW,
    trimH,
    (spec.width - dw) / 2,
    (spec.height - dh) / 2,
    dw,
    dh
  );

  const blob = await new Promise<Blob>((res) => outCanvas.toBlob((b) => res(b!), 'image/png'));
  const outB64 = outCanvas.toDataURL('image/png');
  return { blob, base64: outB64 };
}

export async function generateAndCacheSingleAsset(
  spec: AssetSpec,
  force = false
): Promise<string> {
  // Check server / IndexedDB cache first unless forced
  if (!force) {
    const idbBlob = await getCachedAssetFromIdb(spec.filename);
    if (idbBlob) {
      return URL.createObjectURL(idbBlob);
    }
  }

  const genRes = await fetch('/api/assets/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: spec.filename, force }),
  });
  const genData = await genRes.json();
  if (!genRes.ok) {
    throw new Error(genData.error || `Failed to generate ${spec.filename}`);
  }

  // If already processed & saved on disk and not forcing, fetch & store in IDB
  if (genData.cached && genData.url && !force) {
    const imgBlob = await fetch(genData.url).then((r) => r.blob());
    await putCachedAssetInIdb(spec.filename, imgBlob);
    return URL.createObjectURL(imgBlob);
  }

  const { blob, base64 } = await processImageToTransparentPng(
    genData.base64,
    genData.mimeType || 'image/png',
    spec
  );

  // Save processed transparent PNG to /public/assets/<filename> AND IndexedDB
  await fetch('/api/assets/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: spec.filename, pngBase64: base64 }),
  });

  await putCachedAssetInIdb(spec.filename, blob);
  return URL.createObjectURL(blob);
}

export async function hydrateCachedAssets(): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  const manifestRes = await fetch('/api/assets/manifest').then((r) => r.json()).catch(() => ({ assets: [] }));
  const serverAssets: Array<{ filename: string; exists: boolean; url: string | null }> = manifestRes.assets || [];
  const serverMap = new Map(serverAssets.map((a) => [a.filename, a]));

  for (const spec of ASSET_MANIFEST) {
    const idbBlob = await getCachedAssetFromIdb(spec.filename);
    if (idbBlob) {
      result[spec.filename] = URL.createObjectURL(idbBlob);
      continue;
    }
    const srv = serverMap.get(spec.filename);
    if (srv?.exists && srv.url) {
      try {
        const blob = await fetch(srv.url).then((r) => r.blob());
        await putCachedAssetInIdb(spec.filename, blob);
        result[spec.filename] = URL.createObjectURL(blob);
      } catch {
        // leave unhydrated if fetch fails
      }
    }
  }
  return result;
}

export async function downloadAssetsZip(assetUrls: Record<string, string>) {
  const zip = new JSZip();
  const folder = zip.folder('assets')!;
  for (const spec of ASSET_MANIFEST) {
    const url = assetUrls[spec.filename];
    if (!url) continue;
    const blob = await fetch(url).then((r) => r.blob());
    folder.file(spec.filename, blob);
  }
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(zipBlob);
  link.download = 'nova_invasion_assets.zip';
  link.click();
}
