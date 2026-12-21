import * as THREE from 'three';
import { MaterialLibrary } from '../materials/MaterialLibrary';

export type VehicleBodyTintProfile = 'neutral' | 'mint_green';

export interface SelectiveVehiclePaintTintOptions {
  mode: 'instanced' | 'uniform';
  colorHex?: number;
  strength?: number;
  bodyTintProfile?: VehicleBodyTintProfile;
}

export interface SelectiveVehiclePaintTintHandle {
  setColorHex?: (hex: number) => void;
}

export function getVehicleBodyTintProfile(kind: string): VehicleBodyTintProfile {
  return kind === 'maxi_scooter' ? 'mint_green' : 'neutral';
}

function buildPaintMaskGlsl(profile: VehicleBodyTintProfile): string {
  if (profile === 'mint_green') {
    // Recognizes bright mint/teal-green scooter body panels while excluding dark tires/seats,
    // neutral chrome/silver/grey metal, and warm red/amber headlights/taillights.
    return `
  float isMintHue = smoothstep(0.01, 0.06, baseRgb.g - baseRgb.r * 1.04)
                  * smoothstep(-0.04, 0.03, baseRgb.g - baseRgb.b * 0.92);
  float mintLuma = smoothstep(0.28, 0.42, luma);
  float notWarmLight = 1.0 - smoothstep(0.02, 0.10, baseRgb.r - baseRgb.g);
  float paintMask = isMintHue * mintLuma * notWarmLight;`;
  }
  // Default 'neutral': targets bright, low-saturation painted body panels only.
  return `
  float paintMask = smoothstep(0.20, 0.44, luma) * (1.0 - smoothstep(0.30, 0.56, sat));`;
}

/**
 * Injects lightweight selective automotive paint tinting into a MeshStandardMaterial or MeshPhysicalMaterial.
 *
 * Supports two mask profiles:
 * - 'neutral' (hatchback, mpv, sedan, shuttle, compact_scooter): tints bright low-saturation panels.
 * - 'mint_green' (maxi_scooter): tints mint/teal-green painted fairings while protecting tires, chrome, and lamps.
 */
export function applySelectiveVehiclePaintTint(
  material: THREE.Material,
  options: SelectiveVehiclePaintTintOptions
): SelectiveVehiclePaintTintHandle {
  const std = material as THREE.MeshStandardMaterial;
  const isPhysical = Boolean((material as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial);
  if (!std || !(std.isMeshStandardMaterial || isPhysical)) {
    return {};
  }

  const profile: VehicleBodyTintProfile = options.bodyTintProfile ?? 'neutral';
  const strength = THREE.MathUtils.clamp(options.strength ?? 0.9, 0.0, 1.0);
  const targetColor = new THREE.Color(options.colorHex ?? 0xffffff);

  // Subtle automotive clearcoat sheen on physical materials + shared studio envMap
  if (isPhysical) {
    const phys = material as THREE.MeshPhysicalMaterial;
    if ((phys.clearcoat ?? 0) < 0.35) {
      phys.clearcoat = 0.52;
      phys.clearcoatRoughness = Math.min(phys.clearcoatRoughness ?? 0.22, 0.22);
    }
  }
  if (!std.envMap) {
    const envMap = MaterialLibrary.getGlobalEnvMap();
    if (envMap) {
      std.envMap = envMap;
      std.envMapIntensity = Math.max(std.envMapIntensity ?? 0, 0.45);
    }
  }

  const uniformTint = { value: targetColor.clone() };
  const uniformStrength = { value: strength };
  const modeKey = `arscity_vehicle_tint_${options.mode}_${profile}_v2`;
  const maskGlsl = buildPaintMaskGlsl(profile);

  std.userData = {
    ...std.userData,
    hasSelectiveVehicleTint: true,
    vehicleTintMode: options.mode,
    vehicleBodyTintProfile: profile,
  };

  std.customProgramCacheKey = () => modeKey;
  std.onBeforeCompile = (shader) => {
    shader.uniforms.uVehicleTintStrength = uniformStrength;
    if (options.mode === 'uniform') {
      shader.uniforms.uVehiclePaintTint = uniformTint;
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
uniform vec3 uVehiclePaintTint;
uniform float uVehicleTintStrength;`
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `{
  vec3 baseRgb = diffuseColor.rgb;
  float luma = dot(baseRgb, vec3(0.2126, 0.7152, 0.0722));
  float maxC = max(baseRgb.r, max(baseRgb.g, baseRgb.b));
  float minC = min(baseRgb.r, min(baseRgb.g, baseRgb.b));
  float sat = maxC > 0.001 ? (maxC - minC) / maxC : 0.0;${maskGlsl}
  vec3 tintedRgb = clamp(vec3(luma * 1.12) * uVehiclePaintTint, 0.0, 1.0);
  diffuseColor.rgb = mix(baseRgb, tintedRgb, paintMask * uVehicleTintStrength);
}`
      );
    } else {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
uniform float uVehicleTintStrength;`
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#ifdef USE_COLOR_ALPHA
  diffuseColor.a *= vColor.a;
#endif
{
  vec3 baseRgb = diffuseColor.rgb;
  vec3 targetTint = vec3(1.0);
  #if defined( USE_COLOR ) || defined( USE_INSTANCING_COLOR )
    targetTint = vColor.rgb;
  #endif
  float luma = dot(baseRgb, vec3(0.2126, 0.7152, 0.0722));
  float maxC = max(baseRgb.r, max(baseRgb.g, baseRgb.b));
  float minC = min(baseRgb.r, min(baseRgb.g, baseRgb.b));
  float sat = maxC > 0.001 ? (maxC - minC) / maxC : 0.0;${maskGlsl}
  vec3 tintedRgb = clamp(vec3(luma * 1.12) * targetTint, 0.0, 1.0);
  diffuseColor.rgb = mix(baseRgb, tintedRgb, paintMask * uVehicleTintStrength);
}`
      );
    }
  };
  std.needsUpdate = true;

  if (options.mode === 'uniform') {
    return {
      setColorHex: (hex: number) => {
        uniformTint.value.setHex(hex);
      },
    };
  }
  return {};
}
