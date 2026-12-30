import * as THREE from 'three';

/**
 * Custom Procedural GLSL Shader Enhancements patched cleanly into Three.js Materials
 * via onBeforeCompile (inspired by Undercroak's frogs.js procedural skin & vertex deformation!).
 */

export interface HorrorShaderUniforms {
  uTime: { value: number };
  uChase: { value: number };
  uWaterCamPos: { value: THREE.Vector3 };
  uReflPos: { value: THREE.Vector4[] };
  uReflColor: { value: THREE.Vector3[] };
}

/** Shared global shader uniforms updated once per frame in HorrorScene */
export const horrorShaderUniforms: HorrorShaderUniforms = {
  uTime: { value: 0 },
  uChase: { value: 0 },
  uWaterCamPos: { value: new THREE.Vector3() },
  uReflPos: {
    value: Array.from({ length: 5 }, () => new THREE.Vector4(0, -99, 0, 0)),
  },
  uReflColor: {
    value: Array.from({ length: 5 }, () => new THREE.Vector3(0.4, 0.5, 0.6)),
  },
};

/**
 * Enhances the Entity's wrinkled old-woman face material with:
 * 1. Infinite-resolution procedural GLSL necrotic cracks, leathery pores & asymmetric orbital depth
 * 2. Wet glistening roughness modulation inside sunken eye hollows, weeping blood trails & gaping mouth
 * 3. Living asymmetric muscle snarl quiver + crimson subsurface chase glow
 * 4. Anti-whiteout luminance compression so bright lights NEVER bleach her horrifying face flat white!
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
        // Uncanny asymmetric muscle snarl & cheek/jaw tremor (intensifies sharply when chasing!)
        float jawMask = smoothstep(-0.02, -0.19, position.y) * smoothstep(0.05, 0.20, position.z);
        float browMask = smoothstep(0.03, 0.14, position.y) * smoothstep(0.10, 0.22, position.z);
        float quiver = sin(uTime * 21.0 + position.x * 27.0) * (0.0024 + uChase * 0.0055);
        float cheekTwitch = sin(uTime * 7.5) * pow(max(0.0, sin(uTime * 3.1)), 6.0) * 0.0055 * smoothstep(0.0, 0.14, position.x);
        transformed.y += quiver * jawMask - cheekTwitch * browMask * 0.6;
        transformed.z += abs(quiver) * 0.55 * jawMask + cheekTwitch * jawMask;`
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
        // Multi-scale necrotic fissures, dried corpse skin cracks & fine leather pores
        vec2 wp = vEntLocalPos.xy * vec2(36.0, 58.0);
        float fineCrease = n2_ent(wp + vec2(0.0, sin(vEntLocalPos.x * 21.0) * 1.9));
        float pores = n2_ent(vEntLocalPos.xy * 124.0);
        float cracks = 1.0 - abs(n2_ent(vEntLocalPos.xy * 28.0 + vec2(3.1, 1.7)) * 2.0 - 1.0);
        float crackLine = smoothstep(0.84, 0.97, cracks);
        float ridge = smoothstep(0.26, 0.74, fineCrease);
        float wrinkleShade = mix(0.68, 1.05, ridge) * mix(0.88, 1.05, pores) * (1.0 - crackLine * 0.42);

        // Asymmetric sunken eye cavities & deeply hollowed mouth/cheek shadows (uncanny horror proportions!)
        float socketL = 1.0 - smoothstep(0.030, 0.088, length((vEntLocalPos.xy - vec2(-0.074, 0.038)) * vec2(1.0, 1.15)));
        float socketR = 1.0 - smoothstep(0.028, 0.084, length((vEntLocalPos.xy - vec2(0.071, 0.029)) * vec2(1.05, 1.05)));
        float mouthCav = 1.0 - smoothstep(0.036, 0.105, length((vEntLocalPos.xy - vec2(0.004, -0.132)) * vec2(0.76, 1.45)));
        float cavityDark = (1.0 - 0.56 * max(socketL, socketR)) * (1.0 - 0.62 * mouthCav);
        diffuseColor.rgb *= wrinkleShade * cavityDark;

        // Weeping wet dark blood/ichor streaks from both sockets & torn mouth corners
        float tearL = exp(-pow((vEntLocalPos.x + 0.068) * 34.0, 2.0)) * smoothstep(0.035, -0.11, vEntLocalPos.y) * smoothstep(-0.19, -0.05, vEntLocalPos.y);
        float tearR = exp(-pow((vEntLocalPos.x - 0.066) * 32.0, 2.0)) * smoothstep(0.028, -0.12, vEntLocalPos.y) * smoothstep(-0.20, -0.04, vEntLocalPos.y);
        float ichorMask = clamp((tearL + tearR) * (0.65 + 0.35 * fineCrease) + mouthCav * 0.55, 0.0, 1.0);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.18, 0.015, 0.02), ichorMask * 0.72);

        // Pulsing bruised veins & crimson subsurface chase flush
        float vein = smoothstep(0.74, 0.91, n2_ent(vEntLocalPos.xy * 28.0 + vec2(0.0, uTime * 0.18)));
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.16, 0.66, 0.70), vein * (0.24 + uChase * 0.34));`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        // Glistening wet ichor inside eyes, tears & snarling mouth so flashlight catches a sickening wet sheen!
        float wetSockL = 1.0 - smoothstep(0.028, 0.075, length(vEntLocalPos.xy - vec2(-0.074, 0.038)));
        float wetSockR = 1.0 - smoothstep(0.028, 0.075, length(vEntLocalPos.xy - vec2(0.071, 0.029)));
        float wetMouth = 1.0 - smoothstep(0.040, 0.105, length((vEntLocalPos.xy - vec2(0.004, -0.132)) * vec2(0.78, 1.35)));
        float wetFace = clamp(max(max(wetSockL, wetSockR), wetMouth), 0.0, 1.0);
        roughnessFactor = mix(roughnessFactor, 0.16, wetFace * 0.85);`
      )
      .replace(
        '#include <opaque_fragment>',
        `// Subtle eerie crimson subsurface rim glow when chasing + anti-whiteout highlight shoulder
        outgoingLight += vec3(0.06, 0.004, 0.005) * uChase;
        outgoingLight = outgoingLight / (vec3(1.0) + outgoingLight * 0.40);
        #include <opaque_fragment>`
      );
  };
  mat.customProgramCacheKey = () => 'dlb_entity_face_v2';
  return mat;
}

/**
 * Shared GLSL snippet for AAA Horror Split-Tone Color Shading:
 * - Pushes deep shadows toward cool cinematic teal-indigo while warming bright highlights
 * - Adds subtle filmic S-curve contrast and dynamic crimson chase dread shift (uChase)!
 */
const AAA_COLOR_SHADE_FN = `
vec3 aaaColorShade(vec3 col, float chase) {
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float shadowMask = 1.0 - smoothstep(0.02, 0.36, lum);
  float highMask = smoothstep(0.42, 1.15, lum);
  // Cinematic horror split-tone: cold cyan-slate shadows + warm tungsten flashlight highlights
  vec3 graded = col * mix(vec3(1.0), vec3(0.84, 0.94, 1.10), shadowMask * 0.42);
  graded *= mix(vec3(1.0), vec3(1.07, 1.01, 0.93), highMask * 0.36);
  // Dynamic dread shift during active Entity chase (desaturates slightly & warms crimson midtones)
  vec3 chaseTint = mix(vec3(lum), graded * vec3(1.12, 0.88, 0.88), 0.78);
  graded = mix(graded, chaseTint, clamp(chase, 0.0, 1.0) * 0.38);
  return graded;
}
`;

/**
 * Enhances the Entity's tattered Victorian mourning gown with:
 * 1. Live GPU vertex cloth hem billowing & eerie ghost-wind sway (zero CPU vertex cost!)
 * 2. Procedural mud/blood-soaked decay darkening & wet sheen toward the ragged hem
 * 3. AAA Fresnel rim-light masking & split-tone horror color shading so her silhouette pops in dark halls!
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
        uniform float uChase;
        varying float vRobeY;
        ${AAA_COLOR_SHADE_FN}`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        // Grimy wet blood-soaked hem fade near the floor
        float hemGrime = 1.0 - smoothstep(0.12, 0.76, vRobeY);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.15, 0.02, 0.03), hemGrime * 0.68);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float hemWet = 1.0 - smoothstep(0.12, 0.58, vRobeY);
        roughnessFactor = mix(roughnessFactor, 0.28, hemWet * 0.7);`
      )
      .replace(
        '#include <opaque_fragment>',
        `// AAA Fresnel eerie silhouette rim light (pale moonlight -> menacing crimson when chasing!)
        vec3 entRimView = normalize(vViewPosition);
        float entFresnel = pow(1.0 - clamp(abs(dot(normal, entRimView)), 0.0, 1.0), 3.0);
        vec3 rimCol = mix(vec3(0.18, 0.22, 0.30), vec3(0.45, 0.05, 0.07), uChase);
        outgoingLight += rimCol * entFresnel * 0.42;
        outgoingLight = aaaColorShade(outgoingLight, uChase);
        #include <opaque_fragment>`
      );
  };
  mat.customProgramCacheKey = () => 'dlb_entity_robe_v3';
  return mat;
}

/**
 * Enhances Survivor coat/clothing material with procedural fabric weave,
 * damp hem masking, AAA moonlit Fresnel rim lighting & split-tone horror color shading!
 */
export function enhanceSurvivorClothMaterial(mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uChase = horrorShaderUniforms.uChase;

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
        uniform float uChase;
        varying vec3 vClothPos;
        ${AAA_COLOR_SHADE_FN}`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        // Crisp woven tweed cross-hatch micro-texture + subtle damp mud/grime mask near coat hem
        float weave = sin(vClothPos.x * 165.0) * sin(vClothPos.y * 165.0) * 0.06;
        float hemDirt = 1.0 - smoothstep(-0.12, 0.16, vClothPos.y);
        diffuseColor.rgb *= (1.0 + weave);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.52, hemDirt * 0.6);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float hemDamp = 1.0 - smoothstep(-0.12, 0.12, vClothPos.y);
        roughnessFactor = mix(roughnessFactor, 0.45, hemDamp * 0.45);`
      )
      .replace(
        '#include <opaque_fragment>',
        `// AAA cool moonlit Fresnel shoulder/coat rim light for crisp dark-corridor readability
        vec3 clothView = normalize(vViewPosition);
        float clothRim = pow(1.0 - clamp(abs(dot(normal, clothView)), 0.0, 1.0), 3.4);
        outgoingLight += vec3(0.14, 0.20, 0.28) * clothRim * 0.48;
        outgoingLight = aaaColorShade(outgoingLight, uChase);
        #include <opaque_fragment>`
      );
  };
  mat.customProgramCacheKey = () => 'dlb_surv_cloth_v3';
  return mat;
}

/**
 * Wet Surface PBR Shader for Water puddles, Wet Mud, and Fresh/Pooled Blood!
 * Implements physically-inspired wet surface shading:
 * - Animated concentric drip/rain ripples in world space (water & fresh blood)
 * - Darkened saturated wet albedo (water lowers diffuse bounce by 30-50%)
 * - Ultra-low glossy roughness + grazing-angle Fresnel wet reflection glint!
 */
export function enhanceWetSurfaceMaterial(
  mat: THREE.MeshStandardMaterial,
  kind: 'water' | 'mud' | 'blood'
): THREE.MeshStandardMaterial {
  const isWater = kind === 'water';
  const isBlood = kind === 'blood';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = horrorShaderUniforms.uTime;
    shader.uniforms.uChase = horrorShaderUniforms.uChase;
    if (isWater) {
      shader.uniforms.uWaterCamPos = horrorShaderUniforms.uWaterCamPos;
      shader.uniforms.uReflPos = horrorShaderUniforms.uReflPos;
      shader.uniforms.uReflColor = horrorShaderUniforms.uReflColor;
    }

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWetWorldPos;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 wetWp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wetWp = instanceMatrix * wetWp;
        #endif
        wetWp = modelMatrix * wetWp;
        vWetWorldPos = wetWp.xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uChase;
        ${
          isWater
            ? `
        uniform vec3 uWaterCamPos;
        uniform vec4 uReflPos[5];
        uniform vec3 uReflColor[5];`
            : ''
        }
        varying vec3 vWetWorldPos;
        ${AAA_COLOR_SHADE_FN}
        float wetWave(vec2 wp, float t) {
          // Gentle organic standing-water fluid swell (zero circles or rings!)
          float w1 = sin(wp.x * 3.1 + wp.y * 1.9 + t * 1.15);
          float w2 = cos(wp.x * 2.2 - wp.y * 3.6 - t * 0.92);
          return (w1 * 0.55 + w2 * 0.45) * 0.5 + 0.5;
        }`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float waveS = wetWave(vWetWorldPos.xz, uTime);
        float mudGrain = sin(vWetWorldPos.x * 19.0) * cos(vWetWorldPos.z * 21.0) * 0.5 + 0.5;
        // Physically darkened wet albedo (circle-free glassy water!)
        ${
          isWater
            ? `diffuseColor.rgb = mix(diffuseColor.rgb * 0.56, vec3(0.14, 0.24, 0.34), waveS * 0.22);`
            : isBlood
            ? `diffuseColor.rgb = mix(diffuseColor.rgb * 0.64, vec3(0.45, 0.03, 0.04), clamp(waveS * 0.18 + 0.14, 0.0, 0.5));`
            : `diffuseColor.rgb *= mix(0.62, 0.86, mudGrain);`
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float wetVar = sin(vWetWorldPos.x * 4.5 + vWetWorldPos.z * 3.8) * 0.5 + 0.5;
        ${
          isWater
            ? `roughnessFactor = clamp(0.03 + wetWave(vWetWorldPos.xz * 1.4, uTime) * 0.04, 0.02, 0.09);`
            : isBlood
            ? `roughnessFactor = mix(0.07, 0.20, wetVar);`
            : `roughnessFactor = mix(0.18, 0.42, wetVar);`
        }`
      )
      .replace(
        '#include <opaque_fragment>',
        `// Grazing-angle Fresnel wet clearcoat sheen + nearby character water reflection + AAA split-tone polish
        vec3 wetViewDir = normalize(vViewPosition);
        float wetFresnel = pow(1.0 - clamp(abs(dot(normal, wetViewDir)), 0.0, 1.0), 2.6);
        vec3 wetTint = ${
          isWater
            ? 'vec3(0.24, 0.38, 0.52)'
            : isBlood
            ? 'vec3(0.36, 0.04, 0.05)'
            : 'vec3(0.16, 0.12, 0.09)'
        };
        outgoingLight += wetTint * wetFresnel * ${isWater ? '0.62' : isBlood ? '0.42' : '0.26'};
        ${
          isWater
            ? `
        // Real-time glassy mirror reflection of nearby Survivors & the Entity when looking near the water!
        vec3 toFrag = vWetWorldPos - uWaterCamPos;
        float camDist = length(toFrag);
        if (camDist < 13.0) {
          float nearFade = smoothstep(13.0, 2.4, camDist);
          float wx = sin(vWetWorldPos.x * 5.2 + uTime * 1.5) * 0.018;
          float wz = cos(vWetWorldPos.z * 4.8 - uTime * 1.3) * 0.018;
          vec3 waterN = normalize(vec3(wx, 1.0, wz));
          vec3 reflRay = reflect(toFrag / max(0.001, camDist), waterN);
          float rXZLen = length(reflRay.xz);
          if (reflRay.y > 0.03 && rXZLen > 0.02) {
            vec2 rDir = reflRay.xz / rXZLen;
            float slope = reflRay.y / rXZLen;
            vec3 reflAccum = vec3(0.0);
            float reflAlpha = 0.0;
            for (int ri = 0; ri < 5; ri++) {
              vec4 rp = uReflPos[ri];
              if (rp.w > 0.5) {
                vec2 toC = rp.xz - vWetWorldPos.xz;
                float tAlong = dot(toC, rDir);
                if (tAlong > 0.04 && tAlong < 8.0) {
                  float wobble = sin(vWetWorldPos.x * 6.5 + vWetWorldPos.z * 6.0 + uTime * 2.1) * 0.02;
                  float lat = abs(toC.x * rDir.y - toC.y * rDir.x) + wobble;
                  float h = slope * tAlong - rp.y;
                  float proxFade = smoothstep(8.0, 0.6, tAlong);
                  if (rp.w < 1.5) {
                    // Survivor reflection: legs, colored coat torso, pale head & warm flashlight glow
                    float legMask = smoothstep(0.11, 0.04, abs(lat - 0.088)) * smoothstep(0.0, 0.08, h) * (1.0 - smoothstep(0.72, 0.80, h));
                    float coatW = mix(0.24, 0.19, smoothstep(0.72, 1.36, h));
                    float torsoMask = (1.0 - smoothstep(coatW - 0.04, coatW + 0.04, lat)) * smoothstep(0.68, 0.78, h) * (1.0 - smoothstep(1.34, 1.44, h));
                    float headMask = (1.0 - smoothstep(0.11, 0.16, length(vec2(lat, (h - 1.56) * 0.85)))) * smoothstep(1.36, 1.44, h);
                    float bodyMask = clamp(max(max(legMask * 0.85, torsoMask), headMask), 0.0, 1.0) * proxFade;
                    if (bodyMask > 0.01) {
                      vec3 cCol = uReflColor[ri] * 0.95;
                      vec3 segCol = mix(uReflColor[ri] * 0.34, cCol, torsoMask);
                      segCol = mix(segCol, vec3(0.78, 0.66, 0.58), headMask);
                      reflAccum = mix(reflAccum, segCol, bodyMask);
                      reflAlpha = max(reflAlpha, bodyMask);
                    }
                  } else {
                    // Entity reflection: tall tattered dark cloak + pale skull + glowing crimson eyes!
                    float robeW = mix(0.38, 0.24, smoothstep(0.0, 1.85, h));
                    float robeMask = (1.0 - smoothstep(robeW - 0.05, robeW + 0.05, lat)) * smoothstep(0.0, 0.1, h) * (1.0 - smoothstep(1.78, 1.92, h));
                    float skullMask = (1.0 - smoothstep(0.14, 0.21, length(vec2(lat, (h - 2.08) * 0.8)))) * smoothstep(1.80, 1.90, h);
                    float eyeGlow = (1.0 - smoothstep(0.025, 0.06, length(vec2(abs(lat - 0.065), h - 2.10))));
                    float entMask = clamp(max(robeMask, skullMask), 0.0, 1.0) * proxFade;
                    if (entMask > 0.01 || eyeGlow > 0.05) {
                      vec3 eCol = mix(vec3(0.14, 0.11, 0.15), vec3(0.55, 0.50, 0.48), skullMask);
                      eCol += vec3(1.15, 0.08, 0.10) * eyeGlow * 1.4;
                      float m = max(entMask, eyeGlow * proxFade);
                      reflAccum = mix(reflAccum, eCol, m);
                      reflAlpha = max(reflAlpha, m);
                    }
                  }
                }
              }
            }
            float reflStrength = reflAlpha * nearFade * (0.48 + wetFresnel * 0.46) * smoothstep(0.12, 0.55, diffuseColor.a);
            outgoingLight = mix(outgoingLight, outgoingLight * 0.45 + reflAccum * 0.92, clamp(reflStrength, 0.0, 0.88));
          }
        }`
            : ''
        }
        outgoingLight = aaaColorShade(outgoingLight, uChase);
        #include <opaque_fragment>`
      );
  };
  mat.customProgramCacheKey = () => `dlb_wet_${kind}_v3`;
  return mat;
}

/**
 * Hard-Surface Metallic PBR Shader for tactical survivor gear, pipes, grates, cleavers & iron restraints:
 * Adds brushed-metal micro-anisotropy, chamfer edge-wear masking, and crevice grime!
 */
export function enhanceHardSurfaceMaterial(mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uChase = horrorShaderUniforms.uChase;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vHsPos;
        varying vec3 vHsNorm;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vHsPos = position;
        vHsNorm = normalize(normal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uChase;
        varying vec3 vHsPos;
        varying vec3 vHsNorm;
        ${AAA_COLOR_SHADE_FN}`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        // Brushed metallic grain + edge-wear chamfer mask
        float brush = sin(vHsPos.y * 190.0 + vHsPos.x * 35.0) * 0.045;
        float bevel = pow(1.0 - abs(vHsNorm.y), 2.0) * 0.11;
        diffuseColor.rgb *= (0.95 + brush + bevel);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float grime = sin(vHsPos.x * 24.0) * cos(vHsPos.z * 24.0) * 0.08;
        roughnessFactor = clamp(roughnessFactor + grime, 0.12, 0.84);`
      )
      .replace(
        '#include <opaque_fragment>',
        `outgoingLight = aaaColorShade(outgoingLight, uChase);
        #include <opaque_fragment>`
      );
  };
  mat.customProgramCacheKey = () => 'dlb_hardsurface_v2';
  return mat;
}

/**
 * AAA Multi-Layer World-Space PBR Masking & Color Shading for Floors & Walls:
 * - Layer 1 (Height/AO Crevice Mask): wall-base rising damp & floor/ceiling crevice AO shadow
 * - Layer 2 (Organic Grime/Moss Splat Mask): 2-octave procedural wear & dirt patches modulating albedo + roughness
 * - Layer 3 (Wet Reflection Mask): coherent damp floor trails dropping roughness to 0.18 so PMREM IBL & lights gleam!
 * - Plus AAA Split-Tone Horror Color Shading (cool shadows + warm tungsten highlights + chase tension tint)
 */
export function enhanceArchitectureMaterial(
  mat: THREE.MeshStandardMaterial,
  kind: 'floor' | 'wall'
): THREE.MeshStandardMaterial {
  const isWall = kind === 'wall';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uChase = horrorShaderUniforms.uChase;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vArchWorldPos;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 archWp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          archWp = instanceMatrix * archWp;
        #endif
        archWp = modelMatrix * archWp;
        vArchWorldPos = archWp.xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uChase;
        varying vec3 vArchWorldPos;
        ${AAA_COLOR_SHADE_FN}
        float archSplatMask(vec2 p) {
          float a = sin(p.x * 0.42 + cos(p.y * 0.37)) * 0.5 + cos(p.y * 0.51 - sin(p.x * 0.29)) * 0.5;
          float b = sin(p.x * 1.45 - p.y * 1.15) * cos(p.y * 1.6 + p.x * 0.9) * 0.35;
          return clamp(a * 0.65 + b * 0.35 + 0.5, 0.0, 1.0);
        }`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        ${
          isWall
            ? `
        // Layer 1: Height/AO crevice mask (rising floor damp + ceiling shadow)
        float baseDamp = 1.0 - smoothstep(0.0, 0.92, vArchWorldPos.y);
        float topAO = smoothstep(2.75, 3.5, vArchWorldPos.y);
        // Layer 2: Organic grime / water-stain vertical drip mask
        float grimeMask = archSplatMask(vec2(vArchWorldPos.x + vArchWorldPos.z, vArchWorldPos.y * 0.65));
        float dripStreak = smoothstep(0.68, 0.95, sin((vArchWorldPos.x + vArchWorldPos.z) * 2.4 + grimeMask * 2.2) * 0.5 + 0.5);
        diffuseColor.rgb *= (1.0 - baseDamp * (0.30 + grimeMask * 0.18)) * (1.0 - topAO * 0.28);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.68, 0.72, 0.66), dripStreak * 0.24);`
            : `
        // Layer 2: Organic grime/wear splat mask + Layer 3: Coherent wet sheen reflection mask
        float dampMask = smoothstep(0.46, 0.84, archSplatMask(vArchWorldPos.xz));
        float grimeMask = smoothstep(0.55, 0.92, archSplatMask(vArchWorldPos.xz * 1.9 + vec2(4.2, -3.1)));
        diffuseColor.rgb *= mix(1.0, 0.68, dampMask * 0.62);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.76, 0.74, 0.70), grimeMask * 0.32);`
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        ${
          isWall
            ? `
        float wallWetMask = (1.0 - smoothstep(0.0, 0.78, vArchWorldPos.y));
        float wallGrime = archSplatMask(vec2(vArchWorldPos.x + vArchWorldPos.z, vArchWorldPos.y));
        roughnessFactor = mix(roughnessFactor, 0.36, wallWetMask * 0.52);
        roughnessFactor = mix(roughnessFactor, 0.96, wallGrime * 0.25);`
            : `
        // Wet floor reflection mask drops roughness down to 0.18 so PMREM IBL & flashlight gleam realistically!
        float floorWetMask = smoothstep(0.46, 0.84, archSplatMask(vArchWorldPos.xz));
        float floorDustMask = smoothstep(0.60, 0.92, archSplatMask(vArchWorldPos.xz * 2.1 + vec2(7.3, 1.9)));
        roughnessFactor = mix(roughnessFactor, 0.95, floorDustMask * 0.3);
        roughnessFactor = mix(roughnessFactor, 0.18, floorWetMask * 0.82);`
        }`
      )
      .replace(
        '#include <opaque_fragment>',
        `outgoingLight = aaaColorShade(outgoingLight, uChase);
        #include <opaque_fragment>`
      );
  };
  mat.customProgramCacheKey = () => `dlb_arch_${kind}_v2`;
  return mat;
}

/**
 * AAA Realistic Plumage & Bat-Membrane Shader with:
 * 1. Directional Shadow Shading (deep belly/under-wing self-shadow AO + directional hemisphere contrast)
 * 2. Micro-barb brown feather grain (owl) or subtle leathery vein sheen (bat)
 * 3. Moonlit Fresnel silhouette rim + horror split-tone color grading (rich warm chestnut highlights, cool indigo crevices)
 */
export function enhanceScoutPlumageMaterial(
  mat: THREE.MeshStandardMaterial,
  kind: 'owl' | 'bat'
): THREE.MeshStandardMaterial {
  const isOwl = kind === 'owl';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = horrorShaderUniforms.uTime;
    shader.uniforms.uChase = horrorShaderUniforms.uChase;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vScoutLocalPos;
        varying vec3 vScoutWorldNorm;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vScoutLocalPos = position;
        vScoutWorldNorm = normalize(mat3(modelMatrix) * normal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uChase;
        varying vec3 vScoutLocalPos;
        varying vec3 vScoutWorldNorm;
        ${AAA_COLOR_SHADE_FN}`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        ${
          isOwl
            ? `
        // Layered realistic brown owl feather barb grain & mottled shadow depth
        float barb = sin(vScoutLocalPos.y * 145.0 + sin(vScoutLocalPos.x * 55.0) * 1.8) * 0.085;
        float scallop = smoothstep(-0.2, 0.8, sin(vScoutLocalPos.y * 38.0 + cos(vScoutLocalPos.x * 32.0) * 1.4));
        float bellyShadow = smoothstep(-0.35, 0.45, vScoutWorldNorm.y);
        diffuseColor.rgb *= (0.94 + barb) * mix(0.68, 1.08, bellyShadow) * mix(0.84, 1.06, scallop);`
            : `
        // Fine nocturnal bat fur & translucent wing-membrane vein contrast
        float fur = sin(vScoutLocalPos.x * 130.0) * cos(vScoutLocalPos.y * 110.0) * 0.07;
        float underShadow = smoothstep(-0.4, 0.5, vScoutWorldNorm.y);
        diffuseColor.rgb *= (0.92 + fur) * mix(0.62, 1.08, underShadow);`
        }`
      )
      .replace(
        '#include <opaque_fragment>',
        `// Shadow Shading: deep sky-to-ground hemisphere shadow + crisp moonlit Fresnel edge rim
        float hemiShade = mix(0.58, 1.12, clamp(vScoutWorldNorm.y * 0.5 + 0.5, 0.0, 1.0));
        outgoingLight *= hemiShade;
        vec3 scView = normalize(vViewPosition);
        float scRim = pow(1.0 - clamp(abs(dot(normal, scView)), 0.0, 1.0), 2.8);
        vec3 rimTint = ${isOwl ? 'vec3(0.32, 0.20, 0.12)' : 'vec3(0.28, 0.10, 0.14)'};
        // Subtle eerie crimson rim boost when chasing / spotting!
        rimTint = mix(rimTint, vec3(0.62, 0.06, 0.08), uChase * 0.65);
        outgoingLight += rimTint * scRim * 0.52;
        outgoingLight = aaaColorShade(outgoingLight, uChase);
        #include <opaque_fragment>`
      );
  };
  mat.customProgramCacheKey = () => `dlb_scout_${kind}_v1`;
  return mat;
}

/**
 * AAA Flowing River Water Material (for Amusement Park Bridge River & Two-Building Hospital/School River):
 * - GPU vertex swells flowing downstream with calm banks
 * - Dual-layer directional river current advection (faster in deep center, slower eddies near banks!)
 * - Depth color shading (midnight-teal abyss -> turquoise-slate shallows) + animated white bank foam & streaks
 * - Real-time character reflections + Fresnel moonlit water specular + AAA horror color shading!
 */
export function createFlowingRiverMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0x0f3246,
    roughness: 0.08,
    metalness: 0.14,
    transparent: true,
    opacity: 0.88,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = horrorShaderUniforms.uTime;
    shader.uniforms.uChase = horrorShaderUniforms.uChase;
    shader.uniforms.uWaterCamPos = horrorShaderUniforms.uWaterCamPos;
    shader.uniforms.uReflPos = horrorShaderUniforms.uReflPos;
    shader.uniforms.uReflColor = horrorShaderUniforms.uReflColor;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        varying vec3 vRivWorldPos;
        varying vec2 vRivUv;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vRivUv = uv;
        vec4 rivWp0 = modelMatrix * vec4(transformed, 1.0);
        float bankMask = smoothstep(0.0, 0.22, min(uv.y, 1.0 - uv.y));
        float swell1 = sin(rivWp0.x * 0.75 - uTime * 2.15 + rivWp0.z * 0.45) * 0.048;
        float swell2 = cos(rivWp0.x * 1.45 - uTime * 3.05 - rivWp0.z * 0.85) * 0.026;
        // PlaneGeometry lies in local XY before rotation.x = -PI/2 -> displace along local Z (world +Y!)
        transformed.z += (swell1 + swell2) * bankMask;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vRivWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uChase;
        uniform vec3 uWaterCamPos;
        uniform vec4 uReflPos[5];
        uniform vec3 uReflColor[5];
        varying vec3 vRivWorldPos;
        varying vec2 vRivUv;
        ${AAA_COLOR_SHADE_FN}
        float rivHash(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.12);
          return fract(p.x * p.y);
        }
        float rivNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(rivHash(i), rivHash(i + vec2(1.0, 0.0)), f.x),
            mix(rivHash(i + vec2(0.0, 1.0)), rivHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float edgeDist = min(vRivUv.y, 1.0 - vRivUv.y);
        float centerFactor = smoothstep(0.0, 0.42, edgeDist);
        float flowSpeed = 1.45 + centerFactor * 0.85;
        vec2 fp1 = vec2(vRivWorldPos.x * 0.42 - uTime * flowSpeed * 0.55, vRivWorldPos.z * 0.72);
        vec2 fp2 = vec2(vRivWorldPos.x * 0.95 - uTime * flowSpeed * 0.95, vRivWorldPos.z * 1.45 + sin(vRivWorldPos.x * 0.35 + uTime) * 0.35);
        float n1 = rivNoise(fp1);
        float n2 = rivNoise(fp2);
        float flowWave = n1 * 0.6 + n2 * 0.4;

        // Depth & current color shading: deep eerie teal-blue center -> murky blue-green shallows
        vec3 deepCol = vec3(0.032, 0.115, 0.19);
        vec3 shallowCol = vec3(0.085, 0.23, 0.30);
        vec3 riverBase = mix(shallowCol, deepCol, centerFactor);
        riverBase = mix(riverBase * 0.82, riverBase * 1.32, flowWave);

        // Animated white foam lapping along both riverbanks + subtle rushing current streaks
        float bankFoam = smoothstep(0.13, 0.01, edgeDist) * smoothstep(0.32, 0.78, n2 + sin(vRivWorldPos.x * 1.8 - uTime * 2.6) * 0.18);
        float streakFoam = smoothstep(0.76, 0.94, n1 * n2 * 1.45) * centerFactor * 0.55;
        float totalFoam = clamp(bankFoam * 0.75 + streakFoam, 0.0, 0.88);
        diffuseColor.rgb = mix(riverBase, vec3(0.72, 0.86, 0.94), totalFoam);
        diffuseColor.a = mix(0.74, 0.92, clamp(centerFactor + totalFoam * 0.4, 0.0, 1.0));`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float rivRoughWave = sin(vRivWorldPos.x * 2.6 - uTime * 3.4 + vRivWorldPos.z * 1.9) * 0.5 + 0.5;
        roughnessFactor = clamp(0.05 + rivRoughWave * 0.08, 0.04, 0.16);`
      )
      .replace(
        '#include <opaque_fragment>',
        `// Fresnel moonlit river sheen + directional flow specular sparkles + nearby character reflections!
        vec3 rivViewDir = normalize(vViewPosition);
        float rivFresnel = pow(1.0 - clamp(abs(dot(normal, rivViewDir)), 0.0, 1.0), 2.5);
        float glint = pow(max(0.0, sin(vRivWorldPos.x * 3.4 - uTime * 4.2 + cos(vRivWorldPos.z * 2.9 + uTime * 1.8))), 12.0);
        outgoingLight += vec3(0.22, 0.40, 0.56) * rivFresnel * 0.68 + vec3(0.45, 0.64, 0.78) * glint * 0.28;

        vec3 rToFrag = vRivWorldPos - uWaterCamPos;
        float rCamDist = length(rToFrag);
        if (rCamDist < 16.0) {
          float nearF = smoothstep(16.0, 2.5, rCamDist);
          float wx = sin(vRivWorldPos.x * 4.0 - uTime * 3.2) * 0.032;
          float wz = cos(vRivWorldPos.z * 4.5 + uTime * 2.2) * 0.032;
          vec3 waterN = normalize(vec3(wx, 1.0, wz));
          vec3 reflRay = reflect(rToFrag / max(0.001, rCamDist), waterN);
          float rXZLen = length(reflRay.xz);
          if (reflRay.y > 0.03 && rXZLen > 0.02) {
            vec2 rDir = reflRay.xz / rXZLen;
            float slope = reflRay.y / rXZLen;
            vec3 reflCol = vec3(0.0);
            float reflA = 0.0;
            for (int ri = 0; ri < 5; ri++) {
              vec4 rp = uReflPos[ri];
              if (rp.w > 0.5) {
                vec2 toC = rp.xz - vRivWorldPos.xz;
                float tAlong = dot(toC, rDir);
                if (tAlong > 0.04 && tAlong < 8.5) {
                  float lat = abs(toC.x * rDir.y - toC.y * rDir.x) + sin(vRivWorldPos.x * 5.0 - uTime * 3.6) * 0.03;
                  float h = slope * tAlong - rp.y;
                  float pf = smoothstep(8.5, 0.5, tAlong);
                  float sil = (1.0 - smoothstep(0.18, 0.28, lat)) * smoothstep(0.0, 0.15, h) * (1.0 - smoothstep(1.55, 1.85, h)) * pf;
                  if (sil > 0.01) {
                    vec3 cCol = rp.w < 1.5 ? uReflColor[ri] * 0.85 : vec3(0.28, 0.12, 0.14);
                    reflCol = mix(reflCol, cCol, sil);
                    reflA = max(reflA, sil);
                  }
                }
              }
            }
            outgoingLight = mix(outgoingLight, outgoingLight * 0.55 + reflCol * 0.85, clamp(reflA * nearF * (0.38 + rivFresnel * 0.42), 0.0, 0.72));
          }
        }
        outgoingLight = aaaColorShade(outgoingLight, uChase);
        #include <opaque_fragment>`
      );
  };
  mat.customProgramCacheKey = () => 'dlb_flowing_river_v1';
  return mat;
}


