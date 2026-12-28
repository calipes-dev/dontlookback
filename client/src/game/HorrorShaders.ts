import * as THREE from 'three';

/**
 * Custom Procedural GLSL Shader Enhancements patched cleanly into Three.js Materials
 * via onBeforeCompile (inspired by Undercroak's frogs.js procedural skin & vertex deformation!).
 */

export interface HorrorShaderUniforms {
  uTime: { value: number };
  uChase: { value: number };
}

/** Shared global shader uniforms updated once per frame in HorrorScene */
export const horrorShaderUniforms: HorrorShaderUniforms = {
  uTime: { value: 0 },
  uChase: { value: 0 },
};

/**
 * Enhances the Entity's wrinkled old-woman face material with:
 * 1. Infinite-resolution procedural GLSL aged-skin pores, fine leather creases & bruised temple depth
 * 2. Subtle organic living-horror vertex jaw/cheek quiver during chases
 * 3. Anti-whiteout luminance compression so bright lights NEVER bleach her wrinkled skin white!
 */
export function enhanceEntityFaceMaterial(mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = horrorShaderUniforms.uTime;
    shader.uniforms.uChase = horrorShaderUniforms.uChase;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uChase;
        varying vec3 vEntLocalPos;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vEntLocalPos = position;
        // Subtle living muscle snarl quiver on lower jaw/cheeks when chasing
        float jawMask = smoothstep(-0.02, -0.18, position.y) * smoothstep(0.05, 0.18, position.z);
        float quiver = sin(uTime * 19.0 + position.x * 24.0) * (0.002 + uChase * 0.0045);
        transformed.y += quiver * jawMask;
        transformed.z += abs(quiver) * 0.5 * jawMask;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uChase;
        varying vec3 vEntLocalPos;
        float h21_ent(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float n2_ent(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(h21_ent(i), h21_ent(i + vec2(1.0, 0.0)), f.x),
            mix(h21_ent(i + vec2(0.0, 1.0)), h21_ent(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        // Procedural multi-scale micro-wrinkles & leathery corpse pores (stays razor-sharp at extreme close-up!)
        vec2 wp = vEntLocalPos.xy * vec2(34.0, 56.0);
        float fineCrease = n2_ent(wp + vec2(0.0, sin(vEntLocalPos.x * 18.0) * 1.6));
        float pores = n2_ent(vEntLocalPos.xy * 115.0);
        float ridge = smoothstep(0.28, 0.72, fineCrease);
        // Darken deep micro-wrinkles & subtle mottled necrotic patina
        float wrinkleShade = mix(0.76, 1.04, ridge) * mix(0.9, 1.04, pores);
        // Deepen orbital sockets & sunken cheek shadows even further for dramatic horror contrast
        float socketL = 1.0 - smoothstep(0.032, 0.082, length(vEntLocalPos.xy - vec2(-0.072, 0.034)));
        float socketR = 1.0 - smoothstep(0.032, 0.082, length(vEntLocalPos.xy - vec2(0.072, 0.034)));
        float socketDark = 1.0 - 0.35 * max(socketL, socketR);
        diffuseColor.rgb *= wrinkleShade * socketDark;
        // Subtle pulsing blood-vein tint during chase
        float vein = smoothstep(0.76, 0.92, n2_ent(vEntLocalPos.xy * 26.0 + vec2(0.0, uTime * 0.15)));
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.12, 0.76, 0.78), vein * (0.2 + uChase * 0.25));`
      )
      .replace(
        '#include <opaque_fragment>',
        `// Soft highlight shoulder compression so bright lights NEVER wash her wrinkled skin to flat white!
        outgoingLight = outgoingLight / (vec3(1.0) + outgoingLight * 0.42);
        #include <opaque_fragment>`
      );
  };
  mat.customProgramCacheKey = () => 'dlb_entity_face_v1';
  return mat;
}

/**
 * Enhances the Entity's tattered Victorian mourning gown with:
 * 1. Live GPU vertex cloth hem billowing & eerie ghost-wind sway (zero CPU vertex cost!)
 * 2. Procedural mud/blood-soaked decay darkening toward the ragged hem
 */
export function enhanceEntityRobeMaterial(mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = horrorShaderUniforms.uTime;
    shader.uniforms.uChase = horrorShaderUniforms.uChase;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uChase;
        varying float vRobeY;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vRobeY = position.y;
        // Rippling cloth motion strongest near the bottom tattered hem (y < 1.0)
        float hemMask = 1.0 - smoothstep(0.14, 1.18, position.y);
        float speed = 3.2 + uChase * 5.2;
        float wave = sin(uTime * speed + position.x * 7.5 + position.z * 6.5);
        float wave2 = cos(uTime * (speed * 0.7) - position.z * 9.0);
        transformed.x += wave * (0.022 + uChase * 0.026) * hemMask;
        transformed.z += wave2 * (0.026 + uChase * 0.032) * hemMask;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying float vRobeY;`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        // Grimy blood-stained hem fade near the floor
        float hemGrime = 1.0 - smoothstep(0.12, 0.72, vRobeY);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.03, 0.04), hemGrime * 0.62);`
      );
  };
  mat.customProgramCacheKey = () => 'dlb_entity_robe_v1';
  return mat;
}

/**
 * Enhances Survivor coat/clothing material with lightweight procedural fabric weave & lower-hem grime!
 */
export function enhanceSurvivorClothMaterial(mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vClothPos;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vClothPos = position;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vClothPos;`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        // Crisp woven tweed cross-hatch micro-texture + subtle horror dirt near coat hem
        float weave = sin(vClothPos.x * 160.0) * sin(vClothPos.y * 160.0) * 0.055;
        float hemDirt = 1.0 - smoothstep(-0.12, 0.14, vClothPos.y);
        diffuseColor.rgb *= (1.0 + weave);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.58, hemDirt * 0.55);`
      );
  };
  mat.customProgramCacheKey = () => 'dlb_surv_cloth_v1';
  return mat;
}
