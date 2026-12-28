import * as THREE from 'three';
import { LocationTheme } from '@shared/types';
import { createThemeTextures } from './ProceduralTextures';

export interface WorkerThemeTextures {
  floor: THREE.Texture;
  floorNormal: THREE.Texture | null;
  wall: THREE.Texture;
  wallNormal: THREE.Texture | null;
  ceiling: THREE.Texture;
}

const cache = new Map<string, WorkerThemeTextures>();
let workerInstance: Worker | null = null;
let reqCounter = 1;

function makeDataTex(
  buf: ArrayBuffer,
  size: number,
  repeatX: number,
  repeatY: number,
  isColor: boolean
): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array(buf), size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates high-detail tileable floor, wall & ceiling albedo + tangent-space normal maps
 * off the main thread in a dedicated Web Worker (inspired by Undercroak's painter.js!).
 * Results are cached per theme+quality and fall back cleanly if Workers are unsupported.
 */
export async function paintThemeTexturesAsync(
  theme: LocationTheme,
  isMobile: boolean
): Promise<WorkerThemeTextures> {
  const size = isMobile ? 256 : 512;
  const withNormals = !isMobile;
  const key = `${theme}_${size}_${withNormals ? 'n' : 'c'}`;
  const cached = cache.get(key);
  if (cached) return cached;

  if (typeof Worker === 'undefined') {
    const fb = createThemeTextures(theme);
    const wrapped: WorkerThemeTextures = {
      floor: fb.floor,
      floorNormal: null,
      wall: fb.wall,
      wallNormal: null,
      ceiling: fb.ceiling,
    };
    cache.set(key, wrapped);
    return wrapped;
  }

  try {
    if (!workerInstance) {
      workerInstance = new Worker(new URL('./textureWorker.ts', import.meta.url), {
        type: 'module',
      });
    }
    const id = reqCounter++;
    const result = await new Promise<{
      size: number;
      floorColor: ArrayBuffer;
      floorNormal: ArrayBuffer | null;
      wallColor: ArrayBuffer;
      wallNormal: ArrayBuffer | null;
      ceilingColor: ArrayBuffer;
    }>((resolve, reject) => {
      const w = workerInstance!;
      const timeout = window.setTimeout(() => {
        w.removeEventListener('message', onMsg);
        w.removeEventListener('error', onErr);
        reject(new Error('textureWorker timeout'));
      }, 6000);

      const onMsg = (ev: MessageEvent) => {
        if (ev.data?.id !== id) return;
        window.clearTimeout(timeout);
        w.removeEventListener('message', onMsg);
        w.removeEventListener('error', onErr);
        resolve(ev.data);
      };
      const onErr = (err: ErrorEvent) => {
        window.clearTimeout(timeout);
        w.removeEventListener('message', onMsg);
        w.removeEventListener('error', onErr);
        reject(err);
      };
      w.addEventListener('message', onMsg);
      w.addEventListener('error', onErr);
      w.postMessage({ id, theme, size, withNormals });
    });

    const floorRepeat = theme === 'amusement_park' ? 28 : 34;
    const out: WorkerThemeTextures = {
      floor: makeDataTex(result.floorColor, result.size, floorRepeat, floorRepeat, true),
      floorNormal: result.floorNormal
        ? makeDataTex(result.floorNormal, result.size, floorRepeat, floorRepeat, false)
        : null,
      wall: makeDataTex(result.wallColor, result.size, 1, 1, true),
      wallNormal: result.wallNormal
        ? makeDataTex(result.wallNormal, result.size, 1, 1, false)
        : null,
      ceiling: makeDataTex(result.ceilingColor, result.size, 24, 24, true),
    };
    cache.set(key, out);
    return out;
  } catch {
    const fb = createThemeTextures(theme);
    const wrapped: WorkerThemeTextures = {
      floor: fb.floor,
      floorNormal: null,
      wall: fb.wall,
      wallNormal: null,
      ceiling: fb.ceiling,
    };
    cache.set(key, wrapped);
    return wrapped;
  }
}
