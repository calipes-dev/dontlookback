import * as THREE from 'three';
import { LocationTheme } from '@shared/types';

export type IblThemeKey = LocationTheme | 'menu';

/**
 * Procedural AAA Image-Based Lighting (IBL) via Three.js PMREMGenerator.
 *
 * Bakes a lightweight theme-tuned HDR reflection environment once per theme (~6ms, cached forever,
 * ZERO per-frame GPU cost!) so metallic pipes, wet mud/water/blood puddles, flashlight bezels,
 * survivor tactical armor, and the Entity's bloody cleaver reflect rich environmental highlights
 * instead of flat black.
 */
export class HorrorEnvironmentIBL {
  private pmrem: THREE.PMREMGenerator;
  private cache = new Map<IblThemeKey, THREE.WebGLRenderTarget>();

  constructor(renderer: THREE.WebGLRenderer) {
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.pmrem.compileEquirectangularShader();
  }

  public getEnvironment(theme: IblThemeKey): THREE.Texture {
    const cached = this.cache.get(theme);
    if (cached) return cached.texture;

    const envScene = new THREE.Scene();

    const palette: Record<
      IblThemeKey,
      {
        bg: number;
        ceil: number;
        floor: number;
        stripA: number;
        stripB: number;
        accent: number;
      }
    > = {
      hospital: {
        bg: 0x0a1719,
        ceil: 0x173136,
        floor: 0x091012,
        stripA: 0xbefcf5,
        stripB: 0x7dd3fc,
        accent: 0xef4444,
      },
      school: {
        bg: 0x14100d,
        ceil: 0x261d16,
        floor: 0x0f0b09,
        stripA: 0xffdfad,
        stripB: 0x93c5fd,
        accent: 0xf59e0b,
      },
      underground: {
        bg: 0x09101c,
        ceil: 0x172336,
        floor: 0x0c0b0b,
        stripA: 0x9ec5fe,
        stripB: 0xfb923c,
        accent: 0xdc2626,
      },
      amusement_park: {
        bg: 0x0c1528,
        ceil: 0x1e3054,
        floor: 0x0a0d14,
        stripA: 0xcbd5f5,
        stripB: 0xfde08d,
        accent: 0xf43f5e,
      },
      menu: {
        bg: 0x110e10,
        ceil: 0x241d1c,
        floor: 0x0c090a,
        stripA: 0xffd79e,
        stripB: 0x7c98b6,
        accent: 0x991b1b,
      },
    };

    const p = palette[theme];
    envScene.background = new THREE.Color(p.bg);

    // Enclosing studio box (subtle ambient bounce)
    const roomGeo = new THREE.BoxGeometry(16, 8, 16);
    const roomMat = new THREE.MeshBasicMaterial({ color: p.ceil, side: THREE.BackSide });
    const room = new THREE.Mesh(roomGeo, roomMat);
    envScene.add(room);

    // Dark floor bounce card
    const floorGeo = new THREE.PlaneGeometry(16, 16);
    const floorMat = new THREE.MeshBasicMaterial({ color: p.floor });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -3.9;
    envScene.add(floor);

    // Overhead emissive ceiling light strips (creates crisp specular reflections in puddles, blood & metal!)
    const stripGeo = new THREE.PlaneGeometry(5.5, 0.9);
    const stripMatA = new THREE.MeshBasicMaterial({ color: p.stripA });
    const stripMatB = new THREE.MeshBasicMaterial({ color: p.stripB });
    [
      [-3.5, 3.85, -3.2, stripMatA],
      [3.5, 3.85, 3.2, stripMatA],
      [0, 3.85, -5.5, stripMatB],
      [-5.2, 1.4, 0, stripMatB],
      [5.2, 1.2, 0, stripMatA],
    ].forEach(([x, y, z, mat]) => {
      const m = new THREE.Mesh(stripGeo, mat as THREE.Material);
      m.position.set(x as number, y as number, z as number);
      m.lookAt(0, 0, 0);
      envScene.add(m);
    });

    // Subtle horror crimson/amber horizon accent panel for dramatic grazing rim reflections
    const accentGeo = new THREE.PlaneGeometry(4.2, 1.4);
    const accentMat = new THREE.MeshBasicMaterial({ color: p.accent });
    const accent = new THREE.Mesh(accentGeo, accentMat);
    accent.position.set(0, 0.8, 7.6);
    accent.lookAt(0, 0.5, 0);
    envScene.add(accent);

    const rt = this.pmrem.fromScene(envScene, 0.045);
    this.cache.set(theme, rt);

    // Dispose temporary scene geometries/materials immediately
    roomGeo.dispose();
    roomMat.dispose();
    floorGeo.dispose();
    floorMat.dispose();
    stripGeo.dispose();
    stripMatA.dispose();
    stripMatB.dispose();
    accentGeo.dispose();
    accentMat.dispose();

    return rt.texture;
  }

  public dispose(): void {
    for (const rt of this.cache.values()) {
      rt.dispose();
    }
    this.cache.clear();
    this.pmrem.dispose();
  }
}
