import * as THREE from 'three';
import { MaterialLibrary } from '../materials/MaterialLibrary';
import type { WasmCoreInstance } from '../wasm/WasmCoreBridge';
import {
  MAP_SIZE_PRESETS,
  MAX_MAP_SIZE_METERS,
  TERRAIN_CHUNK_SIZE_METERS,
  type MapSizePreset,
  type MapSizeMeters,
  type GameMode,
} from './MapCustomGenerator';

export {
  MAP_SIZE_PRESETS,
  MAX_MAP_SIZE_METERS,
  TERRAIN_CHUNK_SIZE_METERS,
  type MapSizePreset,
  type MapSizeMeters,
  type GameMode,
};

export interface TerrainChunkMeta {
  cx: number;
  cz: number;
  rowStart: number;
  rowEnd: number;
  colStart: number;
  colEnd: number;
  widthM: number;
  lengthM: number;
}

export type GeographicPresetMode =
  | 'mainland'
  | 'coastal_beach'
  | 'island'
  | 'archipelago'
  | 'mountain_valley'
  | 'caldera_lake';

export type TerrainSculptMode =
  | 'raise'
  | 'lower'
  | 'flatten'
  | 'smooth'
  | 'river'
  | 'mountain_ridge'
  | 'lake_basin'
  | 'beach_coast'
  | 'island_raise';

export interface LakeBasinInstance {
  id: string;
  x: number;
  z: number;
  radius: number;
  waterLevelY: number;
  mesh: THREE.Mesh;
}

export type GroundSupportSurfaceKind = 'asphalt' | 'sidewalk' | 'terrain';

/**
 * Single Source of Truth for ground support elevation at world (x, z).
 * Strictly resolves the exact asphalt carriageway, raised sidewalk, or raw terrain height
 * WITHOUT ever raycasting streetlights, traffic poles, bollards, tree canopies, or roofs.
 */
export function getExactGroundSupportY(
  terrain: Terrain | null | undefined,
  roadManager: any | null | undefined,
  x: number,
  z: number,
  surfaceKind: GroundSupportSurfaceKind = 'terrain',
  fallbackCurbStep: number = 0.10
): number {
  const rawTerrainY = terrain ? terrain.getHeightAt(x, z) : 0;
  if (surfaceKind === 'terrain') {
    return rawTerrainY;
  }

  const resolvedRoadMgr =
    roadManager ??
    terrain?.roadManager ??
    (terrain as any)?.scene?.userData?._activeRoadManager ??
    null;

  if (resolvedRoadMgr && typeof resolvedRoadMgr.getRoadSurfaceInfoAt === 'function') {
    const info = resolvedRoadMgr.getRoadSurfaceInfoAt(x, z);
    if (info) {
      const withinRoadCorridor =
        info.inJunction ||
        info.inCulDeSacAsphalt ||
        info.sample.distance <= info.sample.corridorHalfWidth + 1.5;
      if (withinRoadCorridor) {
        if (surfaceKind === 'asphalt') {
          return info.asphaltY;
        }
        // If point is specifically on the raised sidewalk or edge margin of a vehicular/pedestrian road
        if (info.sample.edge?.type === 'pedestrian') {
          return info.asphaltY;
        }
        return info.sidewalkY;
      }
    }
  }

  // Fallback outside road corridors (e.g. parking lots, plazas, or standalone tests without RoadManager)
  const designY = terrain
    ? (typeof terrain.getDesignSurfaceHeightAt === 'function'
        ? terrain.getDesignSurfaceHeightAt(x, z)
        : rawTerrainY)
    : 0;
  const base = Math.max(designY, rawTerrainY);

  // Only treat genuine sub-water riverbeds (designY < -0.20m) as bridge decks,
  // never sub-asphalt -0.38m roadbed trenches whose pre-recess designY is >= 0!
  const isWaterBed = designY < -0.20;
  if (surfaceKind === 'asphalt') {
    return isWaterBed ? 0.38 : base + 0.10;
  }
  // Sidewalk / plaza fallback
  if (resolvedRoadMgr) {
    // Outside any road corridor: plaza/lot apron sits flush at +0.06m over design ground
    return Math.max(0, base) + 0.06;
  }
  return (isWaterBed ? 0.38 : base + 0.10) + Math.max(0.10, fallbackCurbStep);
}

export class Terrain {
  public static readonly CHUNK_SIZE_M = TERRAIN_CHUNK_SIZE_METERS;
  public static readonly MAX_MAP_SIZE_M = MAX_MAP_SIZE_METERS;

  public mesh: THREE.Mesh;
  public chunkGroup: THREE.Group;
  public chunkMeshes: THREE.Mesh[] = [];
  public chunkGridSize: number = 2;
  public unifiedHeightmap: Float32Array;
  public expansionPreviewGroup: THREE.Group;
  public activeExpansionPreviewSize: number | null = null;
  public waterMesh: THREE.Mesh;
  public riverLinerGroup: THREE.Group;
  public lakeWaterGroup: THREE.Group;
  public lakeBasins: LakeBasinInstance[] = [];
  public wasmCore: WasmCoreInstance | null = null;
  public activeGeographicPreset: GeographicPresetMode = 'mainland';
  public landscapeManager?: any;
  public roadManager?: any;
  public buildingManager?: any;
  public lotManager?: any;
  public riverManager?: any;
  private scene: THREE.Scene;
  public size: number;
  public segments: number;
  public contourUniforms: Record<string, { value: any }>;
  public material: THREE.MeshStandardMaterial;
  private overrideMaterial: THREE.Material | null = null;
  private roadDesignHeightMap: Map<number, number> = new Map();
  private roadBedIndices: Set<number> = new Set();

  constructor(scene: THREE.Scene, size: number = 400, segments: number = 256) {
    this.scene = scene;
    if (scene && scene.userData) {
      scene.userData._activeTerrain = this;
    }
    this.size = size;
    this.segments = segments;

    const geometry = new THREE.PlaneGeometry(size, size, segments, segments);
    geometry.rotateX(-Math.PI / 2); // Orient horizontally in XZ plane

    const matLib = MaterialLibrary.getInstance();
    const grassMat = matLib.getMaterial('grass');
    const soilMat = matLib.getMaterial('soil');
    const sandMat = matLib.getMaterial('sand_beach');
    const rockMat = matLib.getMaterial('rock_cliff');

    this.material = grassMat.clone();
    this.material.color.setHex(0xffffff);
    this.material.vertexColors = true;
    this.material.roughness = 0.94;
    this.material.roughnessMap = null;
    this.material.metalness = 0.0;
    this.material.envMap = MaterialLibrary.getGlobalEnvMap();
    this.material.envMapIntensity = 0.22;
    this.material.bumpMap = null;
    this.material.normalScale = new THREE.Vector2(0.78, 0.78);
    this.material.clippingPlanes = null;
    matLib.registerExternalEnvMapMaterial(this.material);

    const terrainRepeat = Math.max(1, Math.round(size / 8));
    const textureKeys: Array<'map' | 'normalMap' | 'bumpMap' | 'aoMap'> = [
      'map',
      'normalMap',
      'bumpMap',
      'aoMap',
    ];
    for (const key of textureKeys) {
      const tex = this.material[key];
      if (tex && tex instanceof THREE.Texture) {
        const clonedTex = tex.clone();
        clonedTex.wrapS = THREE.RepeatWrapping;
        clonedTex.wrapT = THREE.RepeatWrapping;
        clonedTex.repeat.set(terrainRepeat, terrainRepeat);
        clonedTex.generateMipmaps = true;
        clonedTex.minFilter = THREE.LinearMipmapLinearFilter;
        clonedTex.magFilter = THREE.LinearFilter;
        clonedTex.anisotropy = 16;
        clonedTex.needsUpdate = true;
        matLib.syncClonedTextureOnLoad(tex, clonedTex);
        (this.material as any)[key] = clonedTex;
      }
    }

    // Topographic Contour Lines & Multi-Layer Photorealistic Biome Splatting Uniforms
    this.contourUniforms = {
      uContourActive: { value: 1.0 },
      uContourInterval: { value: 2.0 },
      uMajorContourInterval: { value: 10.0 },
      uContourColor: { value: new THREE.Color(0x183818) }, // Deep topographic moss line
      uMajorContourColor: { value: new THREE.Color(0x0a1e0a) }, // Crisp dark index contour line
      uCoastalWaterPresent: { value: 0.0 },
      uGrassMap: { value: grassMat.map },
      uSoilMap: { value: soilMat.map },
      uSandMap: { value: sandMat.map },
      uRockMap: { value: rockMat.map },
      uGrassNormal: { value: grassMat.normalMap },
      uRockNormal: { value: rockMat.normalMap },
    };
    this.material.userData.contourUniforms = this.contourUniforms;

    this.material.customProgramCacheKey = () => 'terrain_photoreal_biome_splat_v6';
    this.material.onBeforeCompile = (shader) => {
      shader.uniforms.uContourActive = this.contourUniforms.uContourActive;
      shader.uniforms.uContourInterval = this.contourUniforms.uContourInterval;
      shader.uniforms.uMajorContourInterval = this.contourUniforms.uMajorContourInterval;
      shader.uniforms.uContourColor = this.contourUniforms.uContourColor;
      shader.uniforms.uMajorContourColor = this.contourUniforms.uMajorContourColor;
      shader.uniforms.uCoastalWaterPresent = this.contourUniforms.uCoastalWaterPresent;
      shader.uniforms.uGrassMap = this.contourUniforms.uGrassMap;
      shader.uniforms.uSoilMap = this.contourUniforms.uSoilMap;
      shader.uniforms.uSandMap = this.contourUniforms.uSandMap;
      shader.uniforms.uRockMap = this.contourUniforms.uRockMap;
      shader.uniforms.uGrassNormal = this.contourUniforms.uGrassNormal;
      shader.uniforms.uRockNormal = this.contourUniforms.uRockNormal;

      // 1. Export world position and normal from vertex shader
      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWorldPositionTerrain;
        varying vec3 vWorldNormalTerrain;`
      );

      shader.vertexShader = shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vWorldPositionTerrain = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWorldNormalTerrain = normalize(mat3(modelMatrix) * normal);`
      );

      // 2. Fragment shader: world-space dual-scale anti-tiling biome splatting + calm topographic contours
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWorldPositionTerrain;
        varying vec3 vWorldNormalTerrain;
        uniform float uContourActive;
        uniform float uContourInterval;
        uniform float uMajorContourInterval;
        uniform vec3 uContourColor;
        uniform vec3 uMajorContourColor;
        uniform float uCoastalWaterPresent;
        uniform sampler2D uGrassMap;
        uniform sampler2D uSoilMap;
        uniform sampler2D uSandMap;
        uniform sampler2D uRockMap;
        uniform sampler2D uGrassNormal;
        uniform sampler2D uRockNormal;

        vec3 sampleAntiTileTerrain(sampler2D tex, vec2 worldXZ, float scaleM) {
          vec2 uvNear = worldXZ / scaleM;
          vec2 rotUv = vec2(worldXZ.x * 0.8 - worldXZ.y * 0.6, worldXZ.x * 0.6 + worldXZ.y * 0.8) / (scaleM * 3.7);
          vec3 nearCol = texture2D(tex, uvNear).rgb;
          vec3 farCol = texture2D(tex, rotUv + vec2(0.37, 0.71)).rgb;
          return mix(nearCol, farCol, 0.32);
        }`
      );

      // Multi-layer photographic biome splatting (Sand shoreline only -> Grass/Soil -> Steep Cliff Rock -> Granite Peak)
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          vec2 wp = vWorldPositionTerrain.xz;
          float elev = vWorldPositionTerrain.y;
          float slope = clamp(1.0 - max(vWorldNormalTerrain.y, 0.0), 0.0, 1.0);

          vec3 grassTex = sampleAntiTileTerrain(uGrassMap, wp, 4.2) * vec3(0.82, 1.06, 0.78);
          vec3 soilTex = sampleAntiTileTerrain(uSoilMap, wp, 5.2);
          vec3 sandTex = sampleAntiTileTerrain(uSandMap, wp, 4.0);
          vec3 rockTex = sampleAntiTileTerrain(uRockMap, wp, 6.0);

          float organicPatch = sin(wp.x * 0.065 + cos(wp.y * 0.055) * 1.4) * 0.5 + 0.5;
          vec3 lushBase = mix(grassTex, soilTex, smoothstep(0.64, 0.92, organicPatch) * 0.15);

          float cliffMask = smoothstep(0.11, 0.28, slope);
          float highRockMask = smoothstep(22.0, 34.0, elev);
          float rockWeight = clamp(max(cliffMask, highRockMask), 0.0, 1.0);

          float sandMask = 0.0;
          float seaMask = 0.0;
          // Continuous per-pixel multi-frequency organic shoreline noise (eliminates blocky grid-vertex staircases!)
          float shoreNoise =
            sin(wp.x * 0.042 + cos(wp.y * 0.048) * 1.35) * 0.28 +
            sin(wp.x * 0.115 - wp.y * 0.098 + 1.7) * 0.13 +
            cos(wp.x * 0.27 + wp.y * 0.23) * 0.055;
          float effElev = elev + shoreNoise;

          if (uCoastalWaterPresent > 0.5) {
            // Smooth continuous beach band driven by per-pixel world height + organic noise
            float aboveDeepSea = smoothstep(-0.65, -0.08, effElev);
            float belowGrassLine = 1.0 - smoothstep(1.18, 2.35, effElev);
            sandMask = aboveDeepSea * belowGrassLine;
            seaMask = 1.0 - smoothstep(-0.55, -0.05, effElev);
          } else {
            #ifdef USE_COLOR
              float warmSpread = vColor.r - vColor.b;
              float notGreenDominant = 1.0 - smoothstep(0.03, 0.10, vColor.g - vColor.r);
              sandMask = smoothstep(0.06, 0.20, warmSpread) * smoothstep(0.35, 0.65, vColor.r) * notGreenDominant * (1.0 - smoothstep(1.2, 2.4, effElev));
              seaMask = smoothstep(0.04, 0.16, vColor.b - vColor.g) * (1.0 - smoothstep(-0.40, 0.10, effElev));
            #endif
          }

          vec3 biomeAlbedo = mix(lushBase, sandTex, sandMask * (1.0 - cliffMask * 0.75));
          biomeAlbedo = mix(biomeAlbedo, rockTex, rockWeight);
          biomeAlbedo = mix(biomeAlbedo, vec3(0.10, 0.24, 0.34), seaMask * 0.85);
          diffuseColor.rgb = biomeAlbedo;
        #endif`
      );

      // Preserve biome chroma (green grass vs sand vs slate peak) without crushing Linear-sRGB green to grey.
      // Attenuate per-vertex chroma across coastal shorelines so coarse grid vertex steps never telegraph through smooth beach transitions.
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#if defined( USE_COLOR_ALPHA )
          float vLuma = max(0.08, dot(vColor.rgb, vec3(0.299, 0.587, 0.114)));
          vec3 biomeChroma = clamp(vColor.rgb / vLuma, 0.58, 1.36);
          float coastalDamp = uCoastalWaterPresent > 0.5 ? (1.0 - smoothstep(1.8, 3.8, vWorldPositionTerrain.y)) : 0.0;
          diffuseColor.rgb *= mix(vec3(1.0), biomeChroma, 0.36 * (1.0 - coastalDamp * 0.92));
          diffuseColor.a *= vColor.a;
        #elif defined( USE_COLOR )
          float vLuma = max(0.08, dot(vColor.rgb, vec3(0.299, 0.587, 0.114)));
          vec3 biomeChroma = clamp(vColor.rgb / vLuma, 0.58, 1.36);
          float coastalDamp = uCoastalWaterPresent > 0.5 ? (1.0 - smoothstep(1.8, 3.8, vWorldPositionTerrain.y)) : 0.0;
          diffuseColor.rgb *= mix(vec3(1.0), biomeChroma, 0.36 * (1.0 - coastalDamp * 0.92));
        #endif`
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        `#include <dithering_fragment>
        if (uContourActive > 0.5) {
          float elev = vWorldPositionTerrain.y;

          // Topographic contour lines on land (elev >= 0.10m)
          float landContourMask = smoothstep(0.08, 0.25, elev);

          // Minor contour lines (every 2m)
          float minorVal = abs(fract(elev / uContourInterval - 0.5) - 0.5);
          float minorW = max(fwidth(elev / uContourInterval), 0.0015);
          float minorLine = (1.0 - smoothstep(0.0, minorW * 1.6, minorVal)) * landContourMask;

          // Major index contour lines (every 10m)
          float majorVal = abs(fract(elev / uMajorContourInterval - 0.5) - 0.5);
          float majorW = max(fwidth(elev / uMajorContourInterval), 0.0015);
          float majorLine = (1.0 - smoothstep(0.0, majorW * 2.4, majorVal)) * landContourMask;

          vec3 withMinor = mix(gl_FragColor.rgb, uContourColor, minorLine * 0.20);
          vec3 withMajor = mix(withMinor, uMajorContourColor, majorLine * 0.45);

          gl_FragColor.rgb = withMajor;
        }`
      );

      // Exclude terrain mesh from 2D architectural floor plan slice clipping
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <clipping_planes_fragment>',
        '/* Terrain mesh is exempt from 2D floor plan clipping */'
      );
    };

    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.receiveShadow = true;
    this.mesh.visible = false; // Visual rendering handled by frustum-culled 200m x 200m chunks below
    this.mesh.name = 'Terrain';
    scene.add(this.mesh);

    this.unifiedHeightmap = new Float32Array((segments + 1) * (segments + 1));

    this.chunkGroup = new THREE.Group();
    this.chunkGroup.name = 'TerrainChunkGroup';
    scene.add(this.chunkGroup);

    this.expansionPreviewGroup = new THREE.Group();
    this.expansionPreviewGroup.name = 'TerrainExpansionPreviewGroup';
    this.expansionPreviewGroup.visible = false;
    scene.add(this.expansionPreviewGroup);

    // Continuous tropical river/sea water plane at Y = -0.45m using real Fresnel animated water shader
    const waterGeom = new THREE.PlaneGeometry(size, size);
    waterGeom.rotateX(-Math.PI / 2);
    const waterMat = matLib.getMaterial('water').clone();
    waterMat.depthWrite = true;
    waterMat.polygonOffset = true;
    waterMat.polygonOffsetFactor = 2.0;
    waterMat.polygonOffsetUnits = 2.0;
    this.waterMesh = new THREE.Mesh(waterGeom, waterMat);
    this.waterMesh.position.y = -0.45;
    this.waterMesh.receiveShadow = true;
    this.waterMesh.name = 'RiverWaterPlane';
    scene.add(this.waterMesh);

    this.riverLinerGroup = new THREE.Group();
    this.riverLinerGroup.name = 'TerrainRiverbankLinerGroup';
    scene.add(this.riverLinerGroup);

    this.lakeWaterGroup = new THREE.Group();
    this.lakeWaterGroup.name = 'LakeWaterGroup';
    scene.add(this.lakeWaterGroup);

    this.updateTerrainBiomeColors();
    this.rebuildChunkMeshes();
  }

  private clearChunkMeshes(): void {
    for (const chunkMesh of this.chunkMeshes) {
      const g = chunkMesh.geometry;
      // Detach shared attributes from master geometry before disposing chunk's index buffer
      g.deleteAttribute('position');
      g.deleteAttribute('normal');
      g.deleteAttribute('color');
      g.deleteAttribute('uv');
      g.dispose();
      this.chunkGroup.remove(chunkMesh);
    }
    this.chunkMeshes = [];
  }

  /**
   * Rebuilds modular 200m x 200m frustum-culled visual terrain chunks backed by the
   * unified heightmap geometry attributes so WASM TerrainKernel and terrain.mesh callers stay 100% synced.
   */
  public rebuildChunkMeshes(): void {
    this.clearChunkMeshes();
    const masterGeom = this.mesh?.geometry;
    const pos = masterGeom?.attributes?.position as THREE.BufferAttribute | undefined;
    if (!masterGeom || !pos || pos.count === 0) return;

    const stride = this.segments + 1;
    if (this.unifiedHeightmap.length !== pos.count) {
      this.unifiedHeightmap = new Float32Array(pos.count);
    }
    for (let i = 0; i < pos.count; i++) {
      this.unifiedHeightmap[i] = pos.getY(i);
    }

    const chunksPerSide = Math.max(1, Math.round(this.size / Terrain.CHUNK_SIZE_M));
    this.chunkGridSize = chunksPerSide;

    const normAttr = masterGeom.attributes.normal as THREE.BufferAttribute | undefined;
    const colorAttr = masterGeom.attributes.color as THREE.BufferAttribute | undefined;
    const uvAttr = masterGeom.attributes.uv as THREE.BufferAttribute | undefined;
    const activeMat = this.overrideMaterial ?? this.material;

    for (let cz = 0; cz < chunksPerSide; cz++) {
      const rowStart = Math.round((cz * this.segments) / chunksPerSide);
      const rowEnd = Math.round(((cz + 1) * this.segments) / chunksPerSide);
      if (rowEnd <= rowStart) continue;

      for (let cx = 0; cx < chunksPerSide; cx++) {
        const colStart = Math.round((cx * this.segments) / chunksPerSide);
        const colEnd = Math.round(((cx + 1) * this.segments) / chunksPerSide);
        if (colEnd <= colStart) continue;

        const cellCount = (rowEnd - rowStart) * (colEnd - colStart);
        const maxVertexIndex = rowEnd * stride + colEnd;
        const indices =
          maxVertexIndex > 65535
            ? new Uint32Array(cellCount * 6)
            : new Uint16Array(cellCount * 6);

        let ptr = 0;
        for (let r = rowStart; r < rowEnd; r++) {
          for (let c = colStart; c < colEnd; c++) {
            const a = r * stride + c;
            const b = (r + 1) * stride + c;
            const d = r * stride + (c + 1);
            const e = (r + 1) * stride + (c + 1);
            // Match Three.js PlaneGeometry rotated -PI/2 winding order (upward +Y normal)
            indices[ptr++] = a;
            indices[ptr++] = b;
            indices[ptr++] = d;
            indices[ptr++] = b;
            indices[ptr++] = e;
            indices[ptr++] = d;
          }
        }

        const chunkGeom = new THREE.BufferGeometry();
        chunkGeom.setAttribute('position', pos);
        if (normAttr) chunkGeom.setAttribute('normal', normAttr);
        if (colorAttr) chunkGeom.setAttribute('color', colorAttr);
        if (uvAttr) chunkGeom.setAttribute('uv', uvAttr);
        chunkGeom.setIndex(new THREE.BufferAttribute(indices, 1));

        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        let minZ = Infinity;
        let maxZ = -Infinity;

        for (let r = rowStart; r <= rowEnd; r++) {
          for (let c = colStart; c <= colEnd; c++) {
            const idx = r * stride + c;
            const vx = pos.getX(idx);
            const vy = this.unifiedHeightmap[idx];
            const vz = pos.getZ(idx);
            if (vx < minX) minX = vx;
            if (vx > maxX) maxX = vx;
            if (vy < minY) minY = vy;
            if (vy > maxY) maxY = vy;
            if (vz < minZ) minZ = vz;
            if (vz > maxZ) maxZ = vz;
          }
        }

        chunkGeom.boundingBox = new THREE.Box3(
          new THREE.Vector3(minX, minY, minZ),
          new THREE.Vector3(maxX, maxY, maxZ)
        );
        chunkGeom.boundingSphere = new THREE.Sphere();
        chunkGeom.boundingBox.getBoundingSphere(chunkGeom.boundingSphere);

        const chunkMesh = new THREE.Mesh(chunkGeom, activeMat);
        chunkMesh.name = `TerrainChunk_${cx}_${cz}`;
        chunkMesh.frustumCulled = true;
        chunkMesh.receiveShadow = true;
        chunkMesh.userData.chunkMeta = {
          cx,
          cz,
          rowStart,
          rowEnd,
          colStart,
          colEnd,
          widthM: maxX - minX,
          lengthM: maxZ - minZ,
        } satisfies TerrainChunkMeta;

        this.chunkGroup.add(chunkMesh);
        this.chunkMeshes.push(chunkMesh);
      }
    }
  }

  /**
   * Synchronizes unifiedHeightmap Float32Array and updates per-chunk boundingBox/boundingSphere
   * and shared normal/color attribute references after heightmap or biome edits.
   */
  public syncChunksFromHeightmap(
    minRow?: number,
    maxRow?: number,
    minCol?: number,
    maxCol?: number
  ): void {
    const masterGeom = this.mesh?.geometry;
    const pos = masterGeom?.attributes?.position as THREE.BufferAttribute | undefined;
    if (!masterGeom || !pos || pos.count === 0) return;

    if (this.unifiedHeightmap.length !== pos.count) {
      this.unifiedHeightmap = new Float32Array(pos.count);
    }

    const stride = this.segments + 1;
    const r0 = minRow !== undefined ? Math.max(0, minRow) : 0;
    const r1 = maxRow !== undefined ? Math.min(this.segments, maxRow) : this.segments;
    const c0 = minCol !== undefined ? Math.max(0, minCol) : 0;
    const c1 = maxCol !== undefined ? Math.min(this.segments, maxCol) : this.segments;

    for (let r = r0; r <= r1; r++) {
      const rowBase = r * stride;
      for (let c = c0; c <= c1; c++) {
        const idx = rowBase + c;
        if (idx < pos.count) {
          this.unifiedHeightmap[idx] = pos.getY(idx);
        }
      }
    }

    const normAttr = masterGeom.attributes.normal as THREE.BufferAttribute | undefined;
    const colorAttr = masterGeom.attributes.color as THREE.BufferAttribute | undefined;

    for (let i = 0; i < this.chunkMeshes.length; i++) {
      const chunkMesh = this.chunkMeshes[i];
      const meta = chunkMesh.userData.chunkMeta as TerrainChunkMeta | undefined;
      if (!meta) continue;

      if (chunkMesh.geometry.attributes.position !== pos) {
        chunkMesh.geometry.setAttribute('position', pos);
      }
      if (normAttr && chunkMesh.geometry.attributes.normal !== normAttr) {
        chunkMesh.geometry.setAttribute('normal', normAttr);
      }
      if (colorAttr && chunkMesh.geometry.attributes.color !== colorAttr) {
        chunkMesh.geometry.setAttribute('color', colorAttr);
      }

      if (
        meta.rowEnd < r0 ||
        meta.rowStart > r1 ||
        meta.colEnd < c0 ||
        meta.colStart > c1
      ) {
        continue;
      }

      let minY = Infinity;
      let maxY = -Infinity;
      for (let r = meta.rowStart; r <= meta.rowEnd; r++) {
        const rowBase = r * stride;
        for (let c = meta.colStart; c <= meta.colEnd; c++) {
          const h = this.unifiedHeightmap[rowBase + c];
          if (h < minY) minY = h;
          if (h > maxY) maxY = h;
        }
      }

      if (chunkMesh.geometry.boundingBox) {
        chunkMesh.geometry.boundingBox.min.y = minY;
        chunkMesh.geometry.boundingBox.max.y = maxY;
        if (!chunkMesh.geometry.boundingSphere) {
          chunkMesh.geometry.boundingSphere = new THREE.Sphere();
        }
        chunkMesh.geometry.boundingBox.getBoundingSphere(chunkMesh.geometry.boundingSphere);
      }
    }
  }

  public getUnifiedHeightmap(): Float32Array {
    this.syncChunksFromHeightmap();
    return this.unifiedHeightmap;
  }

  public setMaterialOverride(mat: THREE.Material | null): void {
    this.overrideMaterial = mat;
    const targetMat = mat ?? this.material;
    this.mesh.material = targetMat;
    for (const chunkMesh of this.chunkMeshes) {
      chunkMesh.material = targetMat;
    }
  }

  /**
   * Live Expansion Boundary Preview (Matte Pastel Crimson Pink perimeter + Seal Blue belt, 0 neon)
   * shown when hovering over larger map presets in TerraformSubToolbar.
   */
  public setExpansionPreviewBounds(previewSize: number | null): void {
    while (this.expansionPreviewGroup.children.length > 0) {
      const child = this.expansionPreviewGroup.children[0];
      child.traverse((obj) => {
        const m = obj as THREE.Mesh | THREE.Line;
        if (m.geometry) m.geometry.dispose();
        if (Array.isArray(m.material)) {
          m.material.forEach((mat) => mat.dispose());
        } else if (m.material) {
          m.material.dispose();
        }
      });
      this.expansionPreviewGroup.remove(child);
    }

    if (
      previewSize === null ||
      !Number.isFinite(previewSize) ||
      previewSize <= this.size ||
      previewSize > Terrain.MAX_MAP_SIZE_M
    ) {
      this.activeExpansionPreviewSize = null;
      this.expansionPreviewGroup.visible = false;
      return;
    }

    const safeTarget = Math.min(Terrain.MAX_MAP_SIZE_M, Math.round(previewSize));
    const curHalf = this.size * 0.5;
    const nextHalf = safeTarget * 0.5;
    const previewY = 0.65;

    // 1. Crisp Crimson Pink (#FD6E8E) outer perimeter border
    const outerPts = [
      new THREE.Vector3(-nextHalf, previewY, -nextHalf),
      new THREE.Vector3(nextHalf, previewY, -nextHalf),
      new THREE.Vector3(nextHalf, previewY, nextHalf),
      new THREE.Vector3(-nextHalf, previewY, nextHalf),
    ];
    const outerLineGeom = new THREE.BufferGeometry().setFromPoints(outerPts);
    const outerLineMat = new THREE.LineBasicMaterial({
      color: 0xfd6e8e,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    const outerLine = new THREE.LineLoop(outerLineGeom, outerLineMat);
    outerLine.name = 'ExpansionPreviewOuterBorder';
    this.expansionPreviewGroup.add(outerLine);

    // 2. Current boundary reference line in Seal Blue (#D3EFFA)
    const innerPts = [
      new THREE.Vector3(-curHalf, previewY, -curHalf),
      new THREE.Vector3(curHalf, previewY, -curHalf),
      new THREE.Vector3(curHalf, previewY, curHalf),
      new THREE.Vector3(-curHalf, previewY, curHalf),
    ];
    const innerLineGeom = new THREE.BufferGeometry().setFromPoints(innerPts);
    const innerLineMat = new THREE.LineBasicMaterial({
      color: 0xd3effa,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const innerLine = new THREE.LineLoop(innerLineGeom, innerLineMat);
    innerLine.name = 'ExpansionPreviewInnerBorder';
    this.expansionPreviewGroup.add(innerLine);

    // 3. Translucent matte pastel outer expansion belt (4 rectangular strips)
    const beltMat = new THREE.MeshBasicMaterial({
      color: 0xd3effa,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const beltThick = nextHalf - curHalf;
    const strips: Array<[number, number, number, number]> = [
      [0, -(curHalf + beltThick * 0.5), safeTarget, beltThick],
      [0, curHalf + beltThick * 0.5, safeTarget, beltThick],
      [-(curHalf + beltThick * 0.5), 0, beltThick, this.size],
      [curHalf + beltThick * 0.5, 0, beltThick, this.size],
    ];
    strips.forEach(([sx, sz, sw, sl], idx) => {
      const stripGeom = new THREE.PlaneGeometry(sw, sl);
      stripGeom.rotateX(-Math.PI / 2);
      const stripMesh = new THREE.Mesh(stripGeom, beltMat);
      stripMesh.position.set(sx, previewY - 0.12, sz);
      stripMesh.name = `ExpansionPreviewBelt_${idx}`;
      this.expansionPreviewGroup.add(stripMesh);
    });

    this.activeExpansionPreviewSize = safeTarget;
    this.expansionPreviewGroup.visible = true;
  }

  public setDependencies(deps: {
    landscapeManager?: any;
    roadManager?: any;
    buildingManager?: any;
    lotManager?: any;
    riverManager?: any;
  }): void {
    if (deps.landscapeManager !== undefined) this.landscapeManager = deps.landscapeManager;
    if (deps.roadManager !== undefined) this.roadManager = deps.roadManager;
    if (deps.buildingManager !== undefined) this.buildingManager = deps.buildingManager;
    if (deps.lotManager !== undefined) this.lotManager = deps.lotManager;
    if (deps.riverManager !== undefined) this.riverManager = deps.riverManager;
  }

  public clearLakeBasins(): void {
    if (!this.lakeWaterGroup) return;
    while (this.lakeWaterGroup.children.length > 0) {
      const child = this.lakeWaterGroup.children[0];
      child.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry?.dispose();
          if (Array.isArray(m.material)) {
            m.material.forEach((mat) => mat.dispose());
          } else if (m.material) {
            m.material.dispose();
          }
        }
      });
      this.lakeWaterGroup.remove(child);
    }
    this.lakeBasins = [];
  }

  public isPointInLakeWater(x: number, z: number, padding: number = 0.5): boolean {
    for (const lake of this.lakeBasins) {
      const r = lake.radius + padding;
      const dx = x - lake.x;
      const dz = z - lake.z;
      if (dx * dx + dz * dz <= r * r) {
        return true;
      }
    }
    return false;
  }

  public addOrUpdateLakeWaterMesh(
    centerX: number,
    centerZ: number,
    radius: number,
    waterLevelY: number
  ): THREE.Mesh {
    const safeRadius = Math.max(4.0, radius);
    // Check if an existing lake basin overlaps closely and can be merged/updated
    for (const existing of this.lakeBasins) {
      const dist = Math.hypot(centerX - existing.x, centerZ - existing.z);
      if (dist <= Math.max(safeRadius, existing.radius) * 0.75) {
        const mergedR = Math.max(existing.radius, dist * 0.5 + safeRadius * 0.75);
        existing.x = (existing.x + centerX) * 0.5;
        existing.z = (existing.z + centerZ) * 0.5;
        existing.radius = mergedR;
        existing.waterLevelY = Math.max(existing.waterLevelY, waterLevelY);
        existing.mesh.geometry.dispose();
        existing.mesh.geometry = new THREE.CylinderGeometry(mergedR, mergedR, 0.08, 36);
        existing.mesh.position.set(existing.x, existing.waterLevelY, existing.z);
        return existing.mesh;
      }
    }

    const activeRiverMgr =
      this.riverManager ?? (this.scene?.userData?._activeRiverManager as any) ?? null;

    let mesh: THREE.Mesh;
    if (activeRiverMgr && typeof activeRiverMgr.createLakeWaterMesh === 'function') {
      mesh = activeRiverMgr.createLakeWaterMesh(centerX, centerZ, safeRadius, waterLevelY);
    } else {
      const geom = new THREE.CylinderGeometry(safeRadius, safeRadius, 0.08, 36);
      const waterMat = MaterialLibrary.getInstance().getMaterial('lake_water').clone();
      waterMat.depthWrite = true;
      waterMat.polygonOffset = true;
      waterMat.polygonOffsetFactor = 1.5;
      waterMat.polygonOffsetUnits = 1.5;
      mesh = new THREE.Mesh(geom, waterMat);
      mesh.name = 'LakeWaterMesh';
      mesh.position.set(centerX, waterLevelY, centerZ);
      mesh.receiveShadow = true;
    }

    this.lakeWaterGroup.add(mesh);
    this.lakeBasins.push({
      id: `lake_${Date.now()}_${this.lakeBasins.length}`,
      x: centerX,
      z: centerZ,
      radius: safeRadius,
      waterLevelY,
      mesh,
    });
    return mesh;
  }

  /**
   * Computes terrain slope angle (in degrees) and height gradient (gradX, gradZ) at world (x, z).
   */
  public getSlopeAndGradientAt(x: number, z: number): { gradX: number; gradZ: number; slopeDeg: number } {
    const half = this.size / 2;
    const eps = Math.max(1.0, (this.size / Math.max(16, this.segments)) * 0.65);
    const hx1 = this.getHeightAt(Math.min(half, x + eps), z);
    const hx0 = this.getHeightAt(Math.max(-half, x - eps), z);
    const hz1 = this.getHeightAt(x, Math.min(half, z + eps));
    const hz0 = this.getHeightAt(x, Math.max(-half, z - eps));
    const gradX = (hx1 - hx0) / (2 * eps);
    const gradZ = (hz1 - hz0) / (2 * eps);
    const slopeDeg = THREE.MathUtils.radToDeg(Math.atan(Math.hypot(gradX, gradZ)));
    return { gradX, gradZ, slopeDeg };
  }

  public getSlopeDegreesAt(x: number, z: number): number {
    return this.getSlopeAndGradientAt(x, z).slopeDeg;
  }

  /**
   * Automatic Multi-Biome Terrain Vertex Coloring (Tahap 3.1):
   * Colors terrain vertices by elevation and slope:
   * - Seabed (y < -0.35m): Deep Ocean Sand Blue (#1E4E68 -> #2B6A8A)
   * - Sandy Beach (-0.35m <= y <= +1.50m): Warm Golden Beach Sand (#EAD6B8 -> #F3E5AB)
   * - Green Lowland (+1.50m < y <= +14.0m, slope < 28 deg): Tropical Grass Green (#5B8C5A -> #4D7C4D)
   * - Mountain Rock Cliff (slope >= 28 deg or y > +16.0m sloped): Slate Cliff Rock (#64748B -> #475569)
   * - High Alpine Peak (y > +36.0m): Peak Granite (#94A3B8 -> #CBD5E1)
   */
  public attachWasmCore(core: WasmCoreInstance | null): void {
    this.wasmCore = core;
    if (core) {
      this.syncHeightsToWasm();
    }
  }

  public syncHeightsToWasm(): boolean {
    const core = this.wasmCore;
    const pos = this.mesh?.geometry?.attributes?.position as THREE.BufferAttribute | undefined;
    if (!core || !pos) return false;
    const stride = this.segments + 1;
    if (this.segments > core.maxTerrainSegments || pos.count !== stride * stride) return false;

    const ex = core.exports;
    ex.terrain_configure(this.size, this.segments);
    const heightsView = core.f32View(ex.terrain_heights_ptr(), pos.count);
    for (let i = 0; i < pos.count; i++) {
      heightsView[i] = pos.getY(i);
    }
    ex.terrain_clear_lakes();
    for (let l = 0; l < this.lakeBasins.length; l++) {
      const lake = this.lakeBasins[l];
      ex.terrain_add_lake(lake.x, lake.z, lake.radius, lake.waterLevelY);
    }
    return true;
  }

  public updateTerrainBiomeColors(): void {
    const geom = this.mesh?.geometry;
    if (!geom) return;
    const pos = geom.attributes.position as THREE.BufferAttribute | undefined;
    if (!pos || pos.count === 0) return;

    this.material.vertexColors = true;
    this.material.roughness = 0.92;
    this.material.metalness = 0.0;

    let colorAttr = geom.attributes.color as THREE.BufferAttribute | undefined;
    if (!colorAttr || colorAttr.count !== pos.count) {
      colorAttr = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3);
      geom.setAttribute('color', colorAttr);
    }

    const isCoastalPreset =
      this.activeGeographicPreset === 'coastal_beach' ||
      this.activeGeographicPreset === 'island' ||
      this.activeGeographicPreset === 'archipelago' ||
      this.activeGeographicPreset === 'caldera_lake';
    if (this.contourUniforms?.uCoastalWaterPresent) {
      this.contourUniforms.uCoastalWaterPresent.value = isCoastalPreset ? 1.0 : 0.0;
    }

    // Accelerated C++20/WASM SIMD128 zero-copy path (2-pass chamfer + normals + Linear-sRGB biome colors)
    if (this.wasmCore && this.syncHeightsToWasm()) {
      const ex = this.wasmCore.exports;
      const heightsView = this.wasmCore.f32View(ex.terrain_heights_ptr(), pos.count);
      const hasRoadTrenches = this.roadBedIndices.size > 0 || this.roadDesignHeightMap.size > 0;
      if (hasRoadTrenches) {
        // Mask sub-asphalt roadbed trenches (y ≈ -0.38m) with their surface design height so road trenches never trigger false coastal beach sand
        for (const idx of this.roadBedIndices) {
          if (idx >= 0 && idx < pos.count) {
            const surfY = this.roadDesignHeightMap.get(idx) ?? 0.0;
            heightsView[idx] = Math.max(pos.getY(idx), surfY);
          }
        }
        for (const [idx, surfY] of this.roadDesignHeightMap.entries()) {
          if (idx >= 0 && idx < pos.count && pos.getY(idx) < -0.25 && surfY >= -0.25) {
            heightsView[idx] = surfY;
          }
        }
      }
      ex.terrain_update_biome_colors(isCoastalPreset ? 1 : 0);
      if (hasRoadTrenches) {
        for (const idx of this.roadBedIndices) {
          if (idx >= 0 && idx < pos.count) {
            heightsView[idx] = pos.getY(idx);
          }
        }
        for (const idx of this.roadDesignHeightMap.keys()) {
          if (idx >= 0 && idx < pos.count) {
            heightsView[idx] = pos.getY(idx);
          }
        }
      }
      const normalsView = this.wasmCore.f32View(ex.terrain_normals_ptr(), pos.count * 3);
      let normalAttr = geom.attributes.normal as THREE.BufferAttribute | undefined;
      if (!normalAttr || normalAttr.count !== pos.count) {
        normalAttr = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3);
        geom.setAttribute('normal', normalAttr);
      }
      (normalAttr.array as Float32Array).set(normalsView);
      normalAttr.needsUpdate = true;
      const colorsView = this.wasmCore.f32View(ex.terrain_colors_ptr(), pos.count * 3);
      (colorAttr.array as Float32Array).set(colorsView);
      colorAttr.needsUpdate = true;
      this.syncChunksFromHeightmap();
      return;
    }

    if (!geom.attributes.normal) {
      geom.computeVertexNormals();
    }
    const norm = geom.attributes.normal as THREE.BufferAttribute | undefined;

    const cDeepSea = new THREE.Color(0x1e4e68);
    const cShallowSea = new THREE.Color(0x2b6a8a);
    const cWetSand = new THREE.Color(0xead6b8);
    const cDrySand = new THREE.Color(0xf3e5ab);
    const cGrassLow = new THREE.Color(0x5b8c5a);
    const cGrassHigh = new THREE.Color(0x4d7c4d);
    const cCliffLight = new THREE.Color(0x64748b);
    const cCliffDark = new THREE.Color(0x475569);
    const cPeakLow = new THREE.Color(0x94a3b8);
    const cPeakHigh = new THREE.Color(0xcbd5e1);
    const tmpCol = new THREE.Color();

    // O(N) 2-pass grid chamfer distance to underwater vertices (y < -0.35m) so sandy beaches
    // render along authentic sea/coast/river/lake shores without turning dry flat inland cities into sand.
    const stride = this.segments + 1;
    const isGrid = pos.count === stride * stride;
    const step = this.size / Math.max(1, this.segments);
    const beachRadiusCells = Math.max(2, Math.ceil(28.0 / Math.max(0.5, step)));
    const INF_CELLS = 1e6;
    const nearWaterCells = new Int32Array(pos.count);
    let hasSeaWater = false;

    for (let i = 0; i < pos.count; i++) {
      const isRoadTrench =
        this.roadBedIndices.has(i) ||
        (this.roadDesignHeightMap.has(i) && (this.roadDesignHeightMap.get(i) ?? 0) >= -0.25);
      if (pos.getY(i) < -0.35 && !isRoadTrench) {
        nearWaterCells[i] = 0;
        hasSeaWater = true;
      } else {
        nearWaterCells[i] = INF_CELLS;
      }
    }

    if (hasSeaWater && isGrid) {
      for (let r = 0; r < stride; r++) {
        for (let c = 0; c < stride; c++) {
          const idx = r * stride + c;
          let d = nearWaterCells[idx];
          if (r > 0) d = Math.min(d, nearWaterCells[idx - stride] + 1);
          if (c > 0) d = Math.min(d, nearWaterCells[idx - 1] + 1);
          nearWaterCells[idx] = d;
        }
      }
      for (let r = stride - 1; r >= 0; r--) {
        for (let c = stride - 1; c >= 0; c--) {
          const idx = r * stride + c;
          let d = nearWaterCells[idx];
          if (r < stride - 1) d = Math.min(d, nearWaterCells[idx + stride] + 1);
          if (c < stride - 1) d = Math.min(d, nearWaterCells[idx + 1] + 1);
          nearWaterCells[idx] = d;
        }
      }
    }

    // (isCoastalPreset computed above)

    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const y = pos.getY(i);
      const vz = pos.getZ(i);

      const ny = norm ? THREE.MathUtils.clamp(Math.abs(norm.getY(i)), 0, 1) : 1.0;
      const slopeDeg = THREE.MathUtils.radToDeg(Math.acos(ny));

      // Check if vertex sits inside or on the shoreline of an elevated lake basin
      let nearLakeShore = false;
      let underLakeWater = false;
      for (let l = 0; l < this.lakeBasins.length; l++) {
        const lake = this.lakeBasins[l];
        const d = Math.hypot(vx - lake.x, vz - lake.z);
        if (d <= lake.radius * 0.92 && y < lake.waterLevelY - 0.15) {
          underLakeWater = true;
          break;
        } else if (d <= lake.radius + 6.0 && y <= lake.waterLevelY + 1.25) {
          nearLakeShore = true;
        }
      }

      const isNearCoastWater =
        nearLakeShore ||
        (hasSeaWater && (!isGrid || nearWaterCells[i] <= beachRadiusCells)) ||
        isCoastalPreset;

      const isRoadTrench =
        this.roadBedIndices.has(i) ||
        (this.roadDesignHeightMap.has(i) && (this.roadDesignHeightMap.get(i) ?? 0) >= -0.25);
      const effectiveBiomeY = isRoadTrench
        ? Math.max(y, this.roadDesignHeightMap.get(i) ?? 0.0)
        : y;

      if (effectiveBiomeY < -0.35 || underLakeWater) {
        // Seabed / Deep Lake Bed (#1E4E68 -> #2B6A8A)
        const t = THREE.MathUtils.clamp((effectiveBiomeY - -3.2) / (-0.35 - -3.2), 0, 1);
        tmpCol.lerpColors(cDeepSea, cShallowSea, t);
      } else if ((effectiveBiomeY <= 1.50 && isNearCoastWater) || nearLakeShore) {
        // Sandy Beach (-0.35m <= y <= +1.50m near water) (#EAD6B8 -> #F3E5AB)
        const t = THREE.MathUtils.clamp((effectiveBiomeY - -0.35) / (1.50 - -0.35), 0, 1);
        tmpCol.lerpColors(cWetSand, cDrySand, t);
      } else if (effectiveBiomeY > 36.0) {
        // High Alpine Peak (y > +36.0m) (#94A3B8 -> #CBD5E1)
        const t = THREE.MathUtils.clamp((effectiveBiomeY - 36.0) / 10.0, 0, 1);
        tmpCol.lerpColors(cPeakLow, cPeakHigh, t);
      } else if (slopeDeg >= 28.0 || (effectiveBiomeY > 16.0 && slopeDeg >= 5.5)) {
        // Mountain Rock Cliff / Steep Highland Slope (#64748B -> #475569)
        const t = THREE.MathUtils.clamp((slopeDeg - 12.0) / 28.0, 0, 1);
        tmpCol.lerpColors(cCliffLight, cCliffDark, t);
      } else {
        // Tropical Green Lowland (slope < 28 deg) (#5B8C5A -> #4D7C4D)
        const t = THREE.MathUtils.clamp((effectiveBiomeY - 1.50) / (14.0 - 1.50), 0, 1);
        tmpCol.lerpColors(cGrassLow, cGrassHigh, t);
      }

      colorAttr.setXYZ(i, tmpCol.r, tmpCol.g, tmpCol.b);
    }

    colorAttr.needsUpdate = true;
    this.syncChunksFromHeightmap();
  }

  public clearRiverLiners(): void {
    if (!this.riverLinerGroup) return;
    while (this.riverLinerGroup.children.length > 0) {
      const child = this.riverLinerGroup.children[0];
      child.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry?.dispose();
          if (Array.isArray(m.material)) {
            m.material.forEach((mat) => mat.dispose());
          } else if (m.material) {
            m.material.dispose();
          }
        }
      });
      this.riverLinerGroup.remove(child);
    }
  }

  public resize(newSize: number): void {
    this.setExpansionPreviewBounds(null);
    this.clearRiverLiners();
    this.roadDesignHeightMap.clear();
    this.roadBedIndices.clear();
    this.size = Math.min(Terrain.MAX_MAP_SIZE_M, Math.max(100, Math.round(newSize)));
    this.mesh.geometry.dispose();
    const newGeom = new THREE.PlaneGeometry(this.size, this.size, this.segments, this.segments);
    newGeom.rotateX(-Math.PI / 2);
    this.mesh.geometry = newGeom;

    if (this.waterMesh) {
      this.waterMesh.geometry.dispose();
      const newWaterGeom = new THREE.PlaneGeometry(this.size, this.size);
      newWaterGeom.rotateX(-Math.PI / 2);
      this.waterMesh.geometry = newWaterGeom;
    }

    if (this.material.map) {
      this.material.map.repeat.set(this.size / 8, this.size / 8);
      if (this.material.map.image) {
        this.material.map.needsUpdate = true;
      }
    }
    this.updateTerrainBiomeColors();
    this.rebuildChunkMeshes();
  }

  public setContourLinesVisible(enabled: boolean): void {
    if (this.contourUniforms && this.contourUniforms.uContourActive) {
      this.contourUniforms.uContourActive.value = enabled ? 1.0 : 0.0;
    }
  }

  public isContourLinesVisible(): boolean {
    return this.contourUniforms && this.contourUniforms.uContourActive ? this.contourUniforms.uContourActive.value > 0.5 : true;
  }

  /**
   * Continuous bilinear interpolation of terrain elevation at any world (x, z) coordinates.
   */
  public getHeightAt(x: number, z: number): number {
    const half = this.size / 2;
    const normX = (x + half) / this.size;
    const normZ = (z + half) / this.size;

    if (normX < 0 || normX > 1 || normZ < 0 || normZ > 1) {
      return 0;
    }

    const pos = this.mesh.geometry.attributes.position;
    if (!pos) return 0;

    const colF = normX * this.segments;
    const rowF = normZ * this.segments;
    const c0 = Math.floor(colF);
    const r0 = Math.floor(rowF);
    const c1 = Math.min(this.segments, c0 + 1);
    const r1 = Math.min(this.segments, r0 + 1);
    const tx = colF - c0;
    const tz = rowF - r0;

    const stride = this.segments + 1;
    const i00 = r0 * stride + c0;
    const i10 = r0 * stride + c1;
    const i01 = r1 * stride + c0;
    const i11 = r1 * stride + c1;

    const count = pos.count;
    if (i11 >= count) return 0;

    const h00 = pos.getY(i00);
    const h10 = pos.getY(i10);
    const h01 = pos.getY(i01);
    const h11 = pos.getY(i11);

    const h0 = h00 * (1 - tx) + h10 * tx;
    const h1 = h01 * (1 - tx) + h11 * tx;

    return h0 * (1 - tz) + h1 * tz;
  }

  /**
   * Returns pre-recess design ground elevation at (x, z), reading roadDesignHeightMap
   * for vertices lowered inside road subgrade trenches so repeated road grading and
   * road/building mesh builders see canonical ground heights rather than the -0.22m bed.
   */
  public getDesignSurfaceHeightAt(x: number, z: number): number {
    const half = this.size / 2;
    const normX = (x + half) / this.size;
    const normZ = (z + half) / this.size;

    if (normX < 0 || normX > 1 || normZ < 0 || normZ > 1) {
      return 0;
    }

    const pos = this.mesh.geometry.attributes.position;
    if (!pos) return 0;

    const colF = normX * this.segments;
    const rowF = normZ * this.segments;
    const c0 = Math.floor(colF);
    const r0 = Math.floor(rowF);
    const c1 = Math.min(this.segments, c0 + 1);
    const r1 = Math.min(this.segments, r0 + 1);
    const tx = colF - c0;
    const tz = rowF - r0;

    const stride = this.segments + 1;
    const i00 = r0 * stride + c0;
    const i10 = r0 * stride + c1;
    const i01 = r1 * stride + c0;
    const i11 = r1 * stride + c1;

    const count = pos.count;
    if (i11 >= count) return 0;

    if (
      !this.roadDesignHeightMap.has(i00) &&
      !this.roadDesignHeightMap.has(i10) &&
      !this.roadDesignHeightMap.has(i01) &&
      !this.roadDesignHeightMap.has(i11)
    ) {
      return this.getHeightAt(x, z);
    }

    const h00 = this.roadDesignHeightMap.get(i00) ?? pos.getY(i00);
    const h10 = this.roadDesignHeightMap.get(i10) ?? pos.getY(i10);
    const h01 = this.roadDesignHeightMap.get(i01) ?? pos.getY(i01);
    const h11 = this.roadDesignHeightMap.get(i11) ?? pos.getY(i11);

    const h0 = h00 * (1 - tx) + h10 * tx;
    const h1 = h01 * (1 - tx) + h11 * tx;

    return h0 * (1 - tz) + h1 * tz;
  }

  public clearRoadBedMask(): void {
    this.roadBedIndices.clear();
    this.wasmCore?.exports.terrain_clear_road_bed_mask?.();
  }

  public syncRoadMaskToWasm(): void {
    const core = this.wasmCore;
    if (!core || typeof core.exports.terrain_set_road_design_entry !== 'function') return;
    const ex = core.exports;
    ex.terrain_clear_road_bed_mask?.();
    for (const [idx, val] of this.roadDesignHeightMap.entries()) {
      ex.terrain_set_road_design_entry(idx, val, this.roadBedIndices.has(idx) ? 1 : 0);
    }
    for (const idx of this.roadBedIndices) {
      if (!this.roadDesignHeightMap.has(idx)) {
        const pos = this.mesh?.geometry?.attributes?.position;
        const y = pos && idx < pos.count ? pos.getY(idx) : 0;
        ex.terrain_set_road_design_entry(idx, y, 1);
      }
    }
  }

  /**
   * Single Source of Truth ground support elevation query (Arscity v7.5).
   * Returns exact surface height for 'asphalt', 'sidewalk', or 'terrain' at world (x, z),
   * never snapping onto poles, bollards, trees, or building roofs.
   */
  public getExactGroundSupportY(
    x: number,
    z: number,
    surfaceKind: GroundSupportSurfaceKind = 'terrain',
    fallbackCurbStep: number = 0.10
  ): number {
    return getExactGroundSupportY(this, this.roadManager, x, z, surfaceKind, fallbackCurbStep);
  }

  public getDesignVertexHeight(idx: number): number {
    const pos = this.mesh?.geometry?.attributes?.position;
    if (!pos || idx < 0 || idx >= pos.count) return 0;
    return this.roadDesignHeightMap.get(idx) ?? pos.getY(idx);
  }

  /**
   * Modifies terrain elevation within a circular brush radius with smooth cosine falloff.
   * Supports all 9 geography sculpt modes: 'raise', 'lower', 'flatten', 'smooth', 'river',
   * 'mountain_ridge', 'lake_basin', 'beach_coast', and 'island_raise'.
   */
  public computeNormalsFast(): void {
    const geom = this.mesh?.geometry;
    if (!geom) return;
    const pos = geom.attributes.position as THREE.BufferAttribute | undefined;
    if (!pos || pos.count === 0) return;

    if (this.wasmCore && this.syncHeightsToWasm()) {
      const ex = this.wasmCore.exports;
      ex.terrain_compute_normals();
      const normalsView = this.wasmCore.f32View(ex.terrain_normals_ptr(), pos.count * 3);
      let normalAttr = geom.attributes.normal as THREE.BufferAttribute | undefined;
      if (!normalAttr || normalAttr.count !== pos.count) {
        normalAttr = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3);
        geom.setAttribute('normal', normalAttr);
      }
      (normalAttr.array as Float32Array).set(normalsView);
      normalAttr.needsUpdate = true;
      return;
    }
    geom.computeVertexNormals();
  }

  public modifyElevation(
    centerX: number,
    centerZ: number,
    radius: number,
    deltaY: number,
    mode: TerrainSculptMode = 'raise',
    targetHeight?: number
  ): void {
    const pos = this.mesh.geometry.attributes.position;
    if (!pos) return;

    const half = this.size / 2;
    const step = this.size / this.segments;
    const minCol = Math.max(0, Math.floor(((centerX - radius) + half) / step));
    const maxCol = Math.min(this.segments, Math.ceil(((centerX + radius) + half) / step));
    const minRow = Math.max(0, Math.floor(((centerZ - radius) + half) / step));
    const maxRow = Math.min(this.segments, Math.ceil(((centerZ + radius) + half) / step));

    const stride = this.segments + 1;
    const baseCenterY = this.getHeightAt(centerX, centerZ);
    const lakeWaterY = mode === 'lake_basin' ? Math.max(-0.35, baseCenterY - 0.25) : -0.45;

    if (this.wasmCore && this.syncHeightsToWasm()) {
      const modeCodeMap: Record<TerrainSculptMode, number> = {
        raise: 0,
        lower: 1,
        flatten: 2,
        smooth: 3,
        mountain_ridge: 4,
        lake_basin: 5,
        beach_coast: 6,
        island_raise: 7,
        river: 8,
      };
      const modeCode = modeCodeMap[mode] ?? 0;
      const ex = this.wasmCore.exports;
      ex.terrain_apply_sculpt_brush(
        modeCode,
        centerX,
        centerZ,
        radius,
        deltaY,
        mode === 'lake_basin' ? lakeWaterY : (targetHeight ?? 0)
      );
      const heightsView = this.wasmCore.f32View(ex.terrain_heights_ptr(), pos.count);
      const rSq = radius * radius;
      for (let r = minRow; r <= maxRow; r++) {
        for (let c = minCol; c <= maxCol; c++) {
          const idx = r * stride + c;
          if (idx >= pos.count) continue;
          pos.setY(idx, heightsView[idx]);
          const dx = pos.getX(idx) - centerX;
          const dz = pos.getZ(idx) - centerZ;
          if (dx * dx + dz * dz <= rSq) {
            this.roadDesignHeightMap.delete(idx);
            this.roadBedIndices.delete(idx);
          }
        }
      }
      if (mode === 'lake_basin') {
        this.addOrUpdateLakeWaterMesh(centerX, centerZ, radius * 0.82, lakeWaterY);
      }
      pos.needsUpdate = true;
      this.updateTerrainBiomeColors();
      return;
    }

    if (mode === 'smooth') {
      const oldYCopy = new Float32Array(pos.count);
      for (let i = 0; i < pos.count; i++) {
        oldYCopy[i] = pos.getY(i);
      }
      const smoothRate = Math.min(0.85, Math.max(0.15, (deltaY || 1.0) * 0.4));
      for (let r = minRow; r <= maxRow; r++) {
        for (let c = minCol; c <= maxCol; c++) {
          const idx = r * stride + c;
          if (idx >= pos.count) continue;
          const vx = pos.getX(idx);
          const vz = pos.getZ(idx);
          const dist = Math.hypot(vx - centerX, vz - centerZ);
          if (dist <= radius) {
            const falloff = 0.5 * (1 + Math.cos(Math.PI * (dist / radius)));
            const rPrev = Math.max(0, r - 1);
            const rNext = Math.min(this.segments, r + 1);
            const cPrev = Math.max(0, c - 1);
            const cNext = Math.min(this.segments, c + 1);
            const avgNeighborY =
              (oldYCopy[rPrev * stride + c] +
                oldYCopy[rNext * stride + c] +
                oldYCopy[r * stride + cPrev] +
                oldYCopy[r * stride + cNext]) *
              0.25;
            const curY = oldYCopy[idx];
            pos.setY(idx, THREE.MathUtils.lerp(curY, avgNeighborY, falloff * smoothRate));
            this.roadDesignHeightMap.delete(idx);
            this.roadBedIndices.delete(idx);
          }
        }
      }
      pos.needsUpdate = true;
      this.mesh.geometry.computeVertexNormals();
      this.updateTerrainBiomeColors();
      return;
    }

    for (let r = minRow; r <= maxRow; r++) {
      for (let c = minCol; c <= maxCol; c++) {
        const idx = r * stride + c;
        if (idx >= pos.count) continue;

        const vx = pos.getX(idx);
        const vz = pos.getZ(idx);
        const dist = Math.hypot(vx - centerX, vz - centerZ);

        if (dist <= radius) {
          const normDist = dist / Math.max(0.1, radius);
          const falloff = 0.5 * (1 + Math.cos(Math.PI * normDist));
          const currentY = pos.getY(idx);

          if (mode === 'raise') {
            const newY = currentY < -0.15 ? Math.min(currentY + deltaY * falloff, -0.22) : currentY + deltaY * falloff;
            pos.setY(idx, newY);
          } else if (mode === 'lower') {
            pos.setY(idx, currentY - deltaY * falloff);
          } else if (mode === 'river') {
            const riverDepth = -1.8;
            if (currentY > riverDepth) {
              const excavateSpeed = Math.min(1.0, (deltaY || 1.2) * 0.45);
              const newY = currentY + (riverDepth - currentY) * falloff * excavateSpeed;
              pos.setY(idx, Math.max(riverDepth, newY));
            }
          } else if (mode === 'flatten') {
            const target = targetHeight !== undefined ? targetHeight : 0;
            pos.setY(idx, currentY + (target - currentY) * falloff);
          } else if (mode === 'mountain_ridge') {
            const ridgeWave =
              1.0 +
              0.22 * Math.sin(vx * 0.14 + vz * 0.11) +
              0.15 * Math.cos(vx * 0.08 - vz * 0.13);
            const peakLift = Math.max(2.5, deltaY * 3.8) * Math.pow(falloff, 1.15) * ridgeWave;
            const newY = Math.min(42.0, Math.max(currentY, Math.max(0, currentY) + peakLift));
            pos.setY(idx, newY);
          } else if (mode === 'lake_basin') {
            // Dish-shaped lake basin with gentle sandy/stony shore at outer rim (0.72..1.0)
            let desiredY: number;
            if (normDist <= 0.72) {
              const innerT = normDist / 0.72;
              const dishDepth = 2.2 * (1.0 - innerT * innerT * 0.65);
              desiredY = lakeWaterY - dishDepth;
            } else {
              const rimT = (normDist - 0.72) / 0.28;
              const smoothRim = rimT * rimT * (3 - 2 * rimT);
              desiredY = THREE.MathUtils.lerp(lakeWaterY - 0.55, Math.max(lakeWaterY + 0.45, currentY), smoothRim);
            }
            const carveBlend = Math.min(1.0, Math.max(0.45, deltaY * 0.5)) * falloff;
            pos.setY(idx, THREE.MathUtils.lerp(currentY, desiredY, carveBlend));
          } else if (mode === 'beach_coast') {
            // Gentle coastal sandy beach profile: inner half becomes 0.35m..1.45m golden sand, outer edge dips to -1.2m shallow water
            const radialVecX = vx - centerX;
            const radialVecZ = vz - centerZ;
            const wave = Math.sin((radialVecX + radialVecZ) * 0.08) * 0.12;
            const beachTargetY =
              normDist < 0.65
                ? 0.40 + (1.0 - normDist / 0.65) * 0.95 + wave
                : THREE.MathUtils.lerp(0.40, -1.15, (normDist - 0.65) / 0.35);
            const speed = Math.min(1.0, Math.max(0.45, deltaY * 0.55)) * falloff;
            pos.setY(idx, THREE.MathUtils.lerp(currentY, beachTargetY, speed));
          } else if (mode === 'island_raise') {
            // Tropical island dome: center rises to +2.8m..+4.2m, surrounded by a 0.35m..1.50m sandy beach ring and shallow sea moat
            let islandTargetY: number;
            if (normDist <= 0.48) {
              islandTargetY = 1.55 + (1.0 - normDist / 0.48) * 2.2;
            } else if (normDist <= 0.82) {
              const beachT = (normDist - 0.48) / 0.34;
              islandTargetY = THREE.MathUtils.lerp(1.55, 0.35, beachT);
            } else {
              const seaT = (normDist - 0.82) / 0.18;
              islandTargetY = THREE.MathUtils.lerp(0.35, -1.25, seaT);
            }
            const raiseSpeed = Math.min(1.0, Math.max(0.55, deltaY * 0.6)) * falloff;
            pos.setY(idx, THREE.MathUtils.lerp(currentY, islandTargetY, raiseSpeed));
          }
          this.roadDesignHeightMap.delete(idx);
          this.roadBedIndices.delete(idx);
        }
      }
    }

    if (mode === 'lake_basin') {
      this.addOrUpdateLakeWaterMesh(centerX, centerZ, radius * 0.82, lakeWaterY);
    }

    pos.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
    this.updateTerrainBiomeColors();
  }

  /**
   * Flattens a rectangular terrain area (e.g. building footprint or lot parcel) to a uniform target elevation.
   */
  public flattenArea(minX: number, minZ: number, maxX: number, maxZ: number, targetHeight: number = 0): void {
    const pos = this.mesh.geometry.attributes.position;
    if (!pos) return;

    const half = this.size / 2;
    const step = this.size / this.segments;
    const minCol = Math.max(0, Math.floor((minX + half) / step));
    const maxCol = Math.min(this.segments, Math.ceil((maxX + half) / step));
    const minRow = Math.max(0, Math.floor((minZ + half) / step));
    const maxRow = Math.min(this.segments, Math.ceil((maxZ + half) / step));

    const stride = this.segments + 1;

    for (let r = minRow; r <= maxRow; r++) {
      for (let c = minCol; c <= maxCol; c++) {
        const idx = r * stride + c;
        if (idx >= pos.count) continue;

        const vx = pos.getX(idx);
        const vz = pos.getZ(idx);
        if (vx >= minX && vx <= maxX && vz >= minZ && vz <= maxZ) {
          pos.setY(idx, targetHeight);
          this.roadDesignHeightMap.delete(idx);
          this.roadBedIndices.delete(idx);
        }
      }
    }

    pos.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
    this.updateTerrainBiomeColors();
  }

  /**
   * Automatically flattens the ground directly under a lot parcel.
   */
  public flattenUnderLot(
    lot: { position: { x: number; z: number }; width: number; length: number },
    targetHeight?: number
  ): void {
    const h = targetHeight !== undefined ? targetHeight : this.getHeightAt(lot.position.x, lot.position.z);
    const halfW = lot.width / 2 + 1.0;
    const halfL = lot.length / 2 + 1.0;
    this.flattenArea(
      lot.position.x - halfW,
      lot.position.z - halfL,
      lot.position.x + halfW,
      lot.position.z + halfL,
      h
    );
  }

  /**
   * Measures the elevation difference across a building footprint to determine talud foundation depth.
   */
  public getElevationDeltaAcrossFootprint(
    centerX: number,
    centerZ: number,
    width: number,
    length: number
  ): { minH: number; maxH: number; deltaH: number } {
    const hw = width / 2;
    const hl = length / 2;
    const samples = [
      this.getHeightAt(centerX, centerZ),
      this.getHeightAt(centerX - hw, centerZ - hl),
      this.getHeightAt(centerX + hw, centerZ - hl),
      this.getHeightAt(centerX - hw, centerZ + hl),
      this.getHeightAt(centerX + hw, centerZ + hl)
    ];

    const minH = Math.min(...samples);
    const maxH = Math.max(...samples);
    return { minH, maxH, deltaH: maxH - minH };
  }

  /**
   * Samples a 2, 3, or 4-point Bezier curve at parameter t in [0, 1].
   */
  public sampleBezierPoints(points: THREE.Vector3[], t: number): THREE.Vector3 {
    if (points.length === 2) {
      return new THREE.Vector3().lerpVectors(points[0], points[1], t);
    }
    if (points.length === 3) {
      const p0 = points[0];
      const p1 = points[1];
      const p2 = points[2];
      const u = 1 - t;
      return new THREE.Vector3(
        u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
        u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
        u * u * p0.z + 2 * u * t * p1.z + t * t * p2.z
      );
    }
    const p0 = points[0];
    const p1 = points[1];
    const p2 = points[2];
    const p3 = points[3];
    const u = 1 - t;
    const tt = t * t;
    const uu = u * u;
    return new THREE.Vector3(
      uu * u * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + tt * t * p3.x,
      uu * u * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + tt * t * p3.y,
      uu * u * p0.z + 3 * uu * t * p1.z + 3 * u * tt * p2.z + tt * t * p3.z
    );
  }

  public getCurveLength(points: THREE.Vector3[]): number {
    let len = 0;
    const steps = 16;
    let prev = points[0];
    for (let i = 1; i <= steps; i++) {
      const curr = this.sampleBezierPoints(points, i / steps);
      len += prev.distanceTo(curr);
      prev = curr;
    }
    return len;
  }

  private distToSegmentSquared(
    px: number,
    pz: number,
    ax: number,
    az: number,
    bx: number,
    bz: number
  ): number {
    const dx = bx - ax;
    const dz = bz - az;
    const l2 = dx * dx + dz * dz;
    if (l2 === 0) {
      const dpx = px - ax;
      const dpz = pz - az;
      return dpx * dpx + dpz * dpz;
    }
    let t = ((px - ax) * dx + (pz - az) * dz) / l2;
    t = Math.max(0, Math.min(1, t));
    const projX = ax + t * dx;
    const projZ = az + t * dz;
    const rx = px - projX;
    const rz = pz - projZ;
    return rx * rx + rz * rz;
  }

  /**
   * Smoothly carves a continuous U-channel river trench along a Bezier or polyline curve,
   * and builds smooth curved riverbank liner strips to cover coarse terrain grid triangles
   * at the waterline in Orbit and First-Person views.
   */
  public carveRiverTrench(
    curvePoints: THREE.Vector3[],
    width: number,
    depth: number,
    createBankLiner: boolean = true
  ): { indices: number[]; oldHeights: number[] } {
    const pos = this.mesh.geometry.attributes.position;
    if (!pos || curvePoints.length < 2) return { indices: [], oldHeights: [] };

    const startElev = this.getHeightAt(curvePoints[0].x, curvePoints[0].z);
    const endElev = this.getHeightAt(curvePoints[curvePoints.length - 1].x, curvePoints[curvePoints.length - 1].z);

    const curveLen = this.getCurveLength(curvePoints);
    const sampleCount = Math.max(48, Math.ceil(curveLen * 2));
    const samples: THREE.Vector3[] = [];
    for (let i = 0; i <= sampleCount; i++) {
      samples.push(this.sampleBezierPoints(curvePoints, i / sampleCount));
    }

    const halfW = width * 0.5;
    const trenchRadius = width * 0.75;
    const step = this.size / this.segments;

    // Pre-sample natural riverbank elevations along smooth Bezier edges BEFORE carving
    const bankSnapshot = createBankLiner
      ? this.sampleRiverbankProfile(samples, halfW, Math.max(trenchRadius + 1.0, halfW + step * 0.85))
      : null;

    let minX = Infinity, maxX = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;

    for (const pt of samples) {
      minX = Math.min(minX, pt.x - trenchRadius);
      maxX = Math.max(maxX, pt.x + trenchRadius);
      minZ = Math.min(minZ, pt.z - trenchRadius);
      maxZ = Math.max(maxZ, pt.z + trenchRadius);
    }

    const half = this.size / 2;
    const minCol = Math.max(0, Math.floor((minX + half) / step));
    const maxCol = Math.min(this.segments, Math.ceil((maxX + half) / step));
    const minRow = Math.max(0, Math.floor((minZ + half) / step));
    const maxRow = Math.min(this.segments, Math.ceil((maxZ + half) / step));

    const stride = this.segments + 1;
    const modifiedIndices: number[] = [];
    const oldHeights: number[] = [];

    for (let r = minRow; r <= maxRow; r++) {
      for (let c = minCol; c <= maxCol; c++) {
        const idx = r * stride + c;
        if (idx >= pos.count) continue;

        const vx = pos.getX(idx);
        const vz = pos.getZ(idx);

        let minDistSq = Infinity;
        let closestSeg = 0;
        for (let s = 0; s < samples.length - 1; s++) {
          const dSq = this.distToSegmentSquared(
            vx, vz,
            samples[s].x, samples[s].z,
            samples[s + 1].x, samples[s + 1].z
          );
          if (dSq < minDistSq) {
            minDistSq = dSq;
            closestSeg = s;
          }
        }
        const minDist = Math.sqrt(minDistSq);

        if (minDist < trenchRadius) {
          const currentY = pos.getY(idx);
          const tProgress = closestSeg / Math.max(1, samples.length - 2);
          const riverbedBaseY = THREE.MathUtils.lerp(startElev, endElev, tProgress) - depth;

          // Inside the riverbed channel, carve down to riverbedBaseY
          // Near the bank edges (between width * 0.5 and trenchRadius), smoothly transition up to bank
          let targetY: number;
          if (minDist <= halfW) {
            targetY = riverbedBaseY;
          } else {
            const bankRatio = (minDist - halfW) / Math.max(0.1, trenchRadius - halfW);
            const smoothT = 0.5 * (1.0 - Math.cos(Math.PI * bankRatio));
            targetY = THREE.MathUtils.lerp(riverbedBaseY, currentY, smoothT);
          }

          if (currentY > targetY && currentY > -0.55) {
            modifiedIndices.push(idx);
            oldHeights.push(currentY);
            pos.setY(idx, targetY);
            this.roadDesignHeightMap.delete(idx);
            this.roadBedIndices.delete(idx);
          }
        }
      }
    }

    pos.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();

    if (createBankLiner && bankSnapshot) {
      this.appendSmoothRiverbankLiners(bankSnapshot, halfW, Math.max(trenchRadius + 1.0, halfW + step * 0.85));
    }

    this.syncChunksFromHeightmap(minRow, maxRow, minCol, maxCol);
    return { indices: modifiedIndices, oldHeights };
  }

  private sampleRiverbankProfile(
    samples: THREE.Vector3[],
    halfW: number,
    outerOffset: number
  ): Array<{
    pt: THREE.Vector3;
    lat: THREE.Vector3;
    crestYLeft: number;
    outerYLeft: number;
    crestYRight: number;
    outerYRight: number;
  }> {
    const out: Array<{
      pt: THREE.Vector3;
      lat: THREE.Vector3;
      crestYLeft: number;
      outerYLeft: number;
      crestYRight: number;
      outerYRight: number;
    }> = [];
    const crestOffset = halfW + 1.1;

    for (let i = 0; i < samples.length; i++) {
      const prev = samples[Math.max(0, i - 1)];
      const next = samples[Math.min(samples.length - 1, i + 1)];
      const tan = new THREE.Vector3().subVectors(next, prev);
      tan.y = 0;
      if (tan.lengthSq() < 1e-6) tan.set(0, 0, 1);
      else tan.normalize();
      const lat = new THREE.Vector3(-tan.z, 0, tan.x).normalize();

      const pt = samples[i];
      const lcX = pt.x - lat.x * crestOffset;
      const lcZ = pt.z - lat.z * crestOffset;
      const loX = pt.x - lat.x * outerOffset;
      const loZ = pt.z - lat.z * outerOffset;
      const rcX = pt.x + lat.x * crestOffset;
      const rcZ = pt.z + lat.z * crestOffset;
      const roX = pt.x + lat.x * outerOffset;
      const roZ = pt.z + lat.z * outerOffset;

      out.push({
        pt,
        lat,
        crestYLeft: this.getHeightAt(lcX, lcZ),
        outerYLeft: this.getHeightAt(loX, loZ),
        crestYRight: this.getHeightAt(rcX, rcZ),
        outerYRight: this.getHeightAt(roX, roZ),
      });
    }
    return out;
  }

  private appendSmoothRiverbankLiners(
    bankSnapshot: Array<{
      pt: THREE.Vector3;
      lat: THREE.Vector3;
      crestYLeft: number;
      outerYLeft: number;
      crestYRight: number;
      outerYRight: number;
    }>,
    halfW: number,
    outerOffset: number
  ): void {
    if (bankSnapshot.length < 2 || !this.riverLinerGroup) return;
    const waterY = this.waterMesh ? this.waterMesh.position.y : -0.45;
    const innerOffset = Math.max(0.5, halfW - 1.2);
    const shoreOffset = halfW;
    const crestOffset = halfW + 1.1;

    const wetStoneColor = new THREE.Color(0x3f4a3c);
    const shoreEarthColor = new THREE.Color(0x4b5f38);
    const grassEdgeColor = new THREE.Color(0x3d5529);

    ([-1, 1] as const).forEach((side) => {
      const positions: number[] = [];
      const uvs: number[] = [];
      const colors: number[] = [];
      const indices: number[] = [];
      const validRows: boolean[] = new Array(bankSnapshot.length).fill(false);

      for (let i = 0; i < bankSnapshot.length; i++) {
        const s = bankSnapshot[i];
        const rawCrestY = side === -1 ? s.crestYLeft : s.crestYRight;
        const rawOuterY = side === -1 ? s.outerYLeft : s.outerYRight;
        const centerBedY = this.getHeightAt(s.pt.x, s.pt.z);

        // Clip riverbank liners strictly to real dry-land banks bordering a submerged river channel:
        // never span open ocean/estuaries (rawCrestY < waterY + 0.14) or dry uncarved hillside ridges!
        const isDryBankAtWater =
          rawCrestY >= waterY + 0.14 &&
          rawOuterY >= waterY + 0.04 &&
          centerBedY <= waterY + 0.25;
        validRows[i] = isDryBankAtWater;

        // Keep bank shoreline smooth above coarse grid triangles, while staying safely below bridge decks (>= 0.10m)
        const shoreY = Math.min(rawCrestY - 0.04, waterY + 0.15);
        const crestY = Math.max(shoreY + 0.08, Math.min(rawCrestY + 0.02, rawOuterY + 0.02));
        const innerY = Math.min(shoreY - 0.35, waterY - 0.38);
        const farY = rawOuterY - 0.16;

        const pts: Array<[number, number, THREE.Color]> = [
          [innerOffset, innerY, wetStoneColor],
          [shoreOffset, shoreY, wetStoneColor],
          [crestOffset, crestY, shoreEarthColor],
          [outerOffset, farY, grassEdgeColor],
        ];

        for (const [latDist, y, col] of pts) {
          const wx = s.pt.x + s.lat.x * (side * latDist);
          const wz = s.pt.z + s.lat.z * (side * latDist);
          positions.push(wx, y, wz);
          uvs.push(wx * 0.22, wz * 0.22);
          colors.push(col.r, col.g, col.b);
        }

        if (i > 0 && validRows[i] && validRows[i - 1]) {
          const prevBase = (i - 1) * 4;
          const curBase = i * 4;
          for (let strip = 0; strip < 3; strip++) {
            const p0 = prevBase + strip;
            const p1 = prevBase + strip + 1;
            const c0 = curBase + strip;
            const c1 = curBase + strip + 1;
            if (side === -1) {
              indices.push(p0, c0, p1);
              indices.push(p1, c0, c1);
            } else {
              indices.push(p0, p1, c0);
              indices.push(p1, c1, c0);
            }
          }
        }
      }

      if (indices.length === 0) return;

      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      geom.setIndex(indices);
      geom.computeVertexNormals();

      const grassBaseMat = MaterialLibrary.getInstance().getMaterial('grass');
      const mat = grassBaseMat.clone();
      mat.color.setHex(0xffffff);
      mat.vertexColors = true;
      mat.roughness = 0.94;
      mat.roughnessMap = null;
      mat.metalness = 0.0;
      mat.envMap = MaterialLibrary.getGlobalEnvMap();
      mat.envMapIntensity = 0.22;
      MaterialLibrary.getInstance().registerExternalEnvMapMaterial(mat);
      mat.polygonOffset = true;
      mat.polygonOffsetFactor = -1;
      mat.polygonOffsetUnits = -1;

      const linerMesh = new THREE.Mesh(geom, mat);
      linerMesh.name = side === -1 ? 'TerrainRiverbankLiner_Left' : 'TerrainRiverbankLiner_Right';
      linerMesh.receiveShadow = true;
      this.riverLinerGroup.add(linerMesh);
    });
  }

  /**
   * Grades terrain vertices along a non-bridge road corridor so the carriageway and
   * sidewalks rest on a laterally level bed matching the smoothed longitudinal profile,
   * with smooth cosine cut/fill shoulder transitions on surrounding hills.
   * Never overwrites carved river channels (elev < -0.25m) or bridge spans.
   */
  public gradeRoadCorridor(
    samples: Array<{ x: number; z: number; y: number; isBridge?: boolean }>,
    halfWidth: number,
    shoulderWidth: number = 5.5
  ): { modifiedCount: number } {
    const pos = this.mesh.geometry.attributes.position;
    if (!pos || samples.length < 2) return { modifiedCount: 0 };

    const validSegs: Array<{
      ax: number;
      az: number;
      ay: number;
      bx: number;
      bz: number;
      by: number;
    }> = [];

    for (let i = 0; i < samples.length - 1; i++) {
      const a = samples[i];
      const b = samples[i + 1];
      if (a.isBridge || b.isBridge || a.y < -0.20 || b.y < -0.20) continue;
      validSegs.push({
        ax: a.x,
        az: a.z,
        ay: a.y,
        bx: b.x,
        bz: b.z,
        by: b.y,
      });
    }

    if (validSegs.length === 0) return { modifiedCount: 0 };

    const baseHalfWidth = Math.max(0.5, halfWidth);
    const maxBedHalfWidth = baseHalfWidth + 2.5;
    const totalRadius = Math.max(maxBedHalfWidth + 1.5, baseHalfWidth + Math.max(2.0, shoulderWidth));
    const step = this.size / this.segments;
    const pad = totalRadius + step;

    let minX = Infinity, maxX = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    for (const seg of validSegs) {
      minX = Math.min(minX, seg.ax - pad, seg.bx - pad);
      maxX = Math.max(maxX, seg.ax + pad, seg.bx + pad);
      minZ = Math.min(minZ, seg.az - pad, seg.bz - pad);
      maxZ = Math.max(maxZ, seg.az + pad, seg.bz + pad);
    }

    const half = this.size / 2;
    const minCol = Math.max(0, Math.floor((minX + half) / step));
    const maxCol = Math.min(this.segments, Math.ceil((maxX + half) / step));
    const minRow = Math.max(0, Math.floor((minZ + half) / step));
    const maxRow = Math.min(this.segments, Math.ceil((maxZ + half) / step));
    const stride = this.segments + 1;

    if (
      this.wasmCore &&
      validSegs.length <= 2048 &&
      typeof this.wasmCore.exports.terrain_grade_road_corridor === 'function' &&
      this.syncHeightsToWasm()
    ) {
      const ex = this.wasmCore.exports;
      this.syncRoadMaskToWasm();
      ex.terrain_reset_road_grade_segs();
      for (let s = 0; s < validSegs.length; s++) {
        const seg = validSegs[s];
        ex.terrain_add_road_grade_seg(seg.ax, seg.az, seg.ay, seg.bx, seg.bz, seg.by);
      }
      const modifiedCount = ex.terrain_grade_road_corridor(halfWidth, shoulderWidth);
      if (modifiedCount > 0) {
        const heightsView = this.wasmCore.f32View(ex.terrain_heights_ptr(), pos.count);
        const roadDesignView = this.wasmCore.f32View(ex.terrain_road_design_y_ptr(), pos.count);
        const hasDesignView = this.wasmCore.u8View(ex.terrain_has_road_design_ptr(), pos.count);
        const bedMaskView = this.wasmCore.u8View(ex.terrain_road_bed_mask_ptr(), pos.count);
        const normalsView = this.wasmCore.f32View(ex.terrain_normals_ptr(), pos.count * 3);

        for (let r = minRow; r <= maxRow; r++) {
          for (let c = minCol; c <= maxCol; c++) {
            const idx = r * stride + c;
            if (idx >= pos.count) continue;
            pos.setY(idx, heightsView[idx]);
            if (hasDesignView[idx] === 1) {
              this.roadDesignHeightMap.set(idx, roadDesignView[idx]);
            }
            if (bedMaskView[idx] === 1) {
              this.roadBedIndices.add(idx);
            }
          }
        }
        let normalAttr = this.mesh.geometry.attributes.normal as THREE.BufferAttribute | undefined;
        if (!normalAttr || normalAttr.count !== pos.count) {
          normalAttr = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3);
          this.mesh.geometry.setAttribute('normal', normalAttr);
        }
        (normalAttr.array as Float32Array).set(normalsView);
        normalAttr.needsUpdate = true;
        pos.needsUpdate = true;
        this.syncChunksFromHeightmap(minRow, maxRow, minCol, maxCol);
      }
      return { modifiedCount };
    }

    let modifiedCount = 0;

    for (let r = minRow; r <= maxRow; r++) {
      for (let c = minCol; c <= maxCol; c++) {
        const idx = r * stride + c;
        if (idx >= pos.count) continue;

        const currentY = pos.getY(idx);
        const existingDesignY = this.roadDesignHeightMap.get(idx);
        const effectiveCurrentY = existingDesignY !== undefined ? existingDesignY : currentY;
        // Preserve carved underwater river trenches while still allowing trenched roadbeds
        if (effectiveCurrentY < -0.25) continue;

        const vx = pos.getX(idx);
        const vz = pos.getZ(idx);

        let minDistSq = Infinity;
        let targetRoadY = effectiveCurrentY;
        let closestSegLowY = effectiveCurrentY;
        let closestSegLen = Infinity;
        let closestSegSlope = 0;

        for (let s = 0; s < validSegs.length; s++) {
          const seg = validSegs[s];
          const dx = seg.bx - seg.ax;
          const dz = seg.bz - seg.az;
          const l2 = dx * dx + dz * dz;
          let tProj = 0;
          if (l2 > 1e-6) {
            tProj = THREE.MathUtils.clamp(((vx - seg.ax) * dx + (vz - seg.az) * dz) / l2, 0, 1);
          }
          const projX = seg.ax + tProj * dx;
          const projZ = seg.az + tProj * dz;
          const rx = vx - projX;
          const rz = vz - projZ;
          const dSq = rx * rx + rz * rz;
          if (dSq < minDistSq) {
            minDistSq = dSq;
            targetRoadY = THREE.MathUtils.lerp(seg.ay, seg.by, tProj);
            closestSegLowY = Math.min(seg.ay, seg.by);
            const segLen = Math.sqrt(l2);
            closestSegLen = segLen;
            closestSegSlope = Math.abs(seg.by - seg.ay) / Math.max(0.1, segLen);
          }
        }

        const minDist = Math.sqrt(minDistSq);
        if (minDist >= totalRadius) continue;

        const isElevatedOrSloped = Math.abs(targetRoadY) >= 0.08 || closestSegSlope > 0.015;
        const effectiveBedHalfWidth = isElevatedOrSloped ? maxBedHalfWidth : baseHalfWidth + 0.35;
        const effectiveShoulderSpan = Math.max(0.5, totalRadius - effectiveBedHalfWidth);

        let desiredY: number;
        if (minDist <= effectiveBedHalfWidth) {
          // Recess road + sidewalk subgrade bed tightly on flat ground (+0.35m) so lots/sidewalks
          // never expose under-terrain gaps, while extending +2.5m on hills/ramps to prevent z-fighting.
          const localLowRefY = closestSegLen <= 6.0 ? Math.min(targetRoadY, closestSegLowY) : targetRoadY;
          const isDryLand = localLowRefY >= -0.05;
          const recessDepth = isDryLand && !isElevatedOrSloped ? 0.16 : 0.36;
          let recessedBedY = localLowRefY - recessDepth;
          if (isDryLand) {
            recessedBedY = Math.max(recessedBedY, -0.32);
          }
          desiredY = recessedBedY;
          this.roadDesignHeightMap.set(idx, targetRoadY);
          this.roadBedIndices.add(idx);
        } else {
          // Never overwrite another road's recessed subgrade trench via outer shoulder interpolation
          if (this.roadBedIndices.has(idx)) continue;
          const ratio = (minDist - effectiveBedHalfWidth) / effectiveShoulderSpan;
          const blend = 0.5 * (1.0 + Math.cos(Math.PI * THREE.MathUtils.clamp(ratio, 0, 1)));
          const shoulderStartY = !isElevatedOrSloped && targetRoadY >= -0.05 ? targetRoadY : targetRoadY - 0.16;
          desiredY = THREE.MathUtils.lerp(currentY, shoulderStartY, blend);
        }

        if (Math.abs(desiredY - currentY) > 1e-4) {
          pos.setY(idx, desiredY);
          modifiedCount++;
        }
      }
    }

    if (modifiedCount > 0) {
      pos.needsUpdate = true;
      this.mesh.geometry.computeVertexNormals();
      this.syncChunksFromHeightmap(minRow, maxRow, minCol, maxCol);
    }

    return { modifiedCount };
  }

  /**
   * Grades a level circular terrain pad for hillside road intersections with
   * smooth cosine shoulder blending around the outer radius.
   */
  public gradeCircularPad(
    cx: number,
    cz: number,
    targetY: number,
    flatRadius: number,
    blendWidth: number = 4.5,
    recessBed: boolean = true
  ): void {
    const pos = this.mesh.geometry.attributes.position;
    if (!pos || targetY < -0.20) return;

    const totalR = Math.max(0.5, flatRadius) + Math.max(0.5, blendWidth);
    const half = this.size / 2;
    const step = this.size / this.segments;
    const minCol = Math.max(0, Math.floor((cx - totalR + half) / step));
    const maxCol = Math.min(this.segments, Math.ceil((cx + totalR + half) / step));
    const minRow = Math.max(0, Math.floor((cz - totalR + half) / step));
    const maxRow = Math.min(this.segments, Math.ceil((cz + totalR + half) / step));
    const stride = this.segments + 1;

    if (
      this.wasmCore &&
      typeof this.wasmCore.exports.terrain_grade_circular_pad === 'function' &&
      this.syncHeightsToWasm()
    ) {
      const ex = this.wasmCore.exports;
      this.syncRoadMaskToWasm();
      const modifiedCount = ex.terrain_grade_circular_pad(
        cx,
        cz,
        targetY,
        flatRadius,
        blendWidth,
        recessBed ? 1 : 0
      );
      if (modifiedCount > 0) {
        const heightsView = this.wasmCore.f32View(ex.terrain_heights_ptr(), pos.count);
        const roadDesignView = this.wasmCore.f32View(ex.terrain_road_design_y_ptr(), pos.count);
        const hasDesignView = this.wasmCore.u8View(ex.terrain_has_road_design_ptr(), pos.count);
        const bedMaskView = this.wasmCore.u8View(ex.terrain_road_bed_mask_ptr(), pos.count);
        const normalsView = this.wasmCore.f32View(ex.terrain_normals_ptr(), pos.count * 3);

        for (let r = minRow; r <= maxRow; r++) {
          for (let c = minCol; c <= maxCol; c++) {
            const idx = r * stride + c;
            if (idx >= pos.count) continue;
            pos.setY(idx, heightsView[idx]);
            if (hasDesignView[idx] === 1) {
              this.roadDesignHeightMap.set(idx, roadDesignView[idx]);
            }
            if (bedMaskView[idx] === 1) {
              this.roadBedIndices.add(idx);
            }
          }
        }
        let normalAttr = this.mesh.geometry.attributes.normal as THREE.BufferAttribute | undefined;
        if (!normalAttr || normalAttr.count !== pos.count) {
          normalAttr = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3);
          this.mesh.geometry.setAttribute('normal', normalAttr);
        }
        (normalAttr.array as Float32Array).set(normalsView);
        normalAttr.needsUpdate = true;
        pos.needsUpdate = true;
        this.syncChunksFromHeightmap(minRow, maxRow, minCol, maxCol);
      }
      return;
    }

    let changed = false;
    for (let r = minRow; r <= maxRow; r++) {
      for (let c = minCol; c <= maxCol; c++) {
        const idx = r * stride + c;
        if (idx >= pos.count) continue;

        const currentY = pos.getY(idx);
        const existingDesignY = this.roadDesignHeightMap.get(idx);
        if ((existingDesignY !== undefined ? existingDesignY : currentY) < -0.25) continue;

        const vx = pos.getX(idx);
        const vz = pos.getZ(idx);
        const dist = Math.hypot(vx - cx, vz - cz);
        if (dist >= totalR) continue;

        let desiredY: number;
        if (dist <= flatRadius) {
          if (recessBed) {
            this.roadDesignHeightMap.set(idx, targetY);
            this.roadBedIndices.add(idx);
            let padBedY = targetY - 0.22;
            if (targetY >= -0.05) {
              padBedY = Math.max(padBedY, -0.32);
            }
            desiredY = padBedY;
          } else {
            desiredY = targetY;
          }
        } else {
          if (recessBed && this.roadBedIndices.has(idx)) continue;
          const ratio = (dist - flatRadius) / Math.max(0.1, blendWidth);
          const blend = 0.5 * (1.0 + Math.cos(Math.PI * THREE.MathUtils.clamp(ratio, 0, 1)));
          const shoulderStartY = recessBed ? targetY - 0.05 : targetY;
          desiredY = THREE.MathUtils.lerp(currentY, shoulderStartY, blend);
        }

        if (Math.abs(desiredY - currentY) > 1e-4) {
          pos.setY(idx, desiredY);
          changed = true;
        }
      }
    }

    if (changed) {
      pos.needsUpdate = true;
      this.mesh.geometry.computeVertexNormals();
      this.syncChunksFromHeightmap(minRow, maxRow, minCol, maxCol);
    }
  }

  /**
   * Smoothly cut-and-fills an oriented rectangular building + forecourt lot terrace
   * with cosine slope shoulder blending. Preserves carved river trenches (Y < -0.25m)
   * and optional protected road corridors. Returns vertex history for full Undo/Redo.
   */
  public gradeLotPad(
    cx: number,
    cz: number,
    rotationY: number,
    minLocalX: number,
    maxLocalX: number,
    minLocalZ: number,
    maxLocalZ: number,
    targetY: number,
    shoulderWidth: number = 4.2,
    isProtected?: (wx: number, wz: number) => boolean
  ): { indices: number[]; previousHeights: number[]; modifiedCount: number } {
    const pos = this.mesh.geometry.attributes.position;
    if (!pos || targetY < -0.20) {
      return { indices: [], previousHeights: [], modifiedCount: 0 };
    }

    const pMinX = minLocalX - 0.55;
    const pMaxX = maxLocalX + 0.55;
    const pMinZ = minLocalZ - 0.55;
    const pMaxZ = maxLocalZ + 0.65;
    const safeShoulder = Math.max(0.5, shoulderWidth);

    const cosR = Math.cos(rotationY);
    const sinR = Math.sin(rotationY);
    const outerCorners = [
      [pMinX - safeShoulder, pMinZ - safeShoulder],
      [pMaxX + safeShoulder, pMinZ - safeShoulder],
      [pMaxX + safeShoulder, pMaxZ + safeShoulder],
      [pMinX - safeShoulder, pMaxZ + safeShoulder],
    ];

    let minWorldX = Infinity, maxWorldX = -Infinity;
    let minWorldZ = Infinity, maxWorldZ = -Infinity;
    for (const [lx, lz] of outerCorners) {
      const wx = cx + lx * cosR + lz * sinR;
      const wz = cz - lx * sinR + lz * cosR;
      if (wx < minWorldX) minWorldX = wx;
      if (wx > maxWorldX) maxWorldX = wx;
      if (wz < minWorldZ) minWorldZ = wz;
      if (wz > maxWorldZ) maxWorldZ = wz;
    }

    const half = this.size / 2;
    const step = this.size / this.segments;
    const minCol = Math.max(0, Math.floor((minWorldX + half) / step));
    const maxCol = Math.min(this.segments, Math.ceil((maxWorldX + half) / step));
    const minRow = Math.max(0, Math.floor((minWorldZ + half) / step));
    const maxRow = Math.min(this.segments, Math.ceil((maxWorldZ + half) / step));
    const stride = this.segments + 1;

    const indices: number[] = [];
    const previousHeights: number[] = [];
    let modifiedCount = 0;

    for (let r = minRow; r <= maxRow; r++) {
      for (let c = minCol; c <= maxCol; c++) {
        const idx = r * stride + c;
        if (idx >= pos.count) continue;

        const currentY = pos.getY(idx);
        if (currentY < -0.25 || this.roadBedIndices.has(idx)) continue;

        const vx = pos.getX(idx);
        const vz = pos.getZ(idx);
        if (isProtected && isProtected(vx, vz)) continue;

        const dx = vx - cx;
        const dz = vz - cz;
        const lx = dx * cosR - dz * sinR;
        const lz = dx * sinR + dz * cosR;

        const ox = Math.max(0, pMinX - lx, lx - pMaxX);
        const oz = Math.max(0, pMinZ - lz, lz - pMaxZ);
        const distOut = Math.hypot(ox, oz);
        if (distOut >= safeShoulder) continue;

        const ratio = distOut / safeShoulder;
        const blend = distOut <= 0 ? 1.0 : 0.5 * (1.0 + Math.cos(Math.PI * THREE.MathUtils.clamp(ratio, 0, 1)));
        const desiredY = THREE.MathUtils.lerp(currentY, targetY, blend);

        if (Math.abs(desiredY - currentY) > 1e-4) {
          indices.push(idx);
          previousHeights.push(currentY);
          pos.setY(idx, desiredY);
          this.roadDesignHeightMap.delete(idx);
          modifiedCount++;
        }
      }
    }

    if (modifiedCount > 0) {
      pos.needsUpdate = true;
      this.mesh.geometry.computeVertexNormals();
      this.syncChunksFromHeightmap(minRow, maxRow, minCol, maxCol);
    }

    return { indices, previousHeights, modifiedCount };
  }

  /**
   * Restores original elevations for specified vertex indices (used for Undo).
   */
  public restoreElevations(indices: number[], heights: number[]): void {
    const pos = this.mesh.geometry.attributes.position;
    if (!pos || indices.length !== heights.length) return;

    for (let i = 0; i < indices.length; i++) {
      pos.setY(indices[i], heights[i]);
      this.roadDesignHeightMap.delete(indices[i]);
      this.roadBedIndices.delete(indices[i]);
    }

    pos.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
    this.updateTerrainBiomeColors();
  }

  /**
   * Resets all terrain vertices to completely flat elevation (Y = 0) (Tahap 2).
   */
  public resetFlat(): void {
    this.clearRiverLiners();
    this.clearLakeBasins();
    this.roadDesignHeightMap.clear();
    this.roadBedIndices.clear();
    const pos = this.mesh.geometry.attributes.position;
    if (!pos) return;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, 0);
    }
    pos.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
    this.updateTerrainBiomeColors();
  }

  /**
   * Evaluates target elevation for any of the 6 live geographic presets at world (vx, vz) for map size `mapSize`.
   */
  public computeGeographicPresetElevation(
    mode: GeographicPresetMode,
    vx: number,
    vz: number,
    mapSize: number = this.size
  ): number {
    const half = Math.max(100, mapSize * 0.5);
    const nx = vx / half; // [-1, 1]
    const nz = vz / half; // [-1, 1]
    const r = Math.hypot(nx, nz);
    const angle = Math.atan2(nz, nx);
    const waveFine = Math.sin(vx * 0.032) * Math.cos(vz * 0.032) * 1.2 + Math.sin(vx * 0.06 + vz * 0.045) * 0.65;

    switch (mode) {
      case 'mainland': {
        // Broad buildable lowland plain in center, gentle rolling hills around outer perimeter
        if (r <= 0.45) {
          return 2.4 + Math.sin(vx * 0.015) * Math.cos(vz * 0.015) * 0.4;
        }
        const t = THREE.MathUtils.clamp((r - 0.45) / 0.55, 0, 1);
        const smooth = t * t * (3 - 2 * t);
        return 2.4 + smooth * 11.5 + Math.max(0, waveFine * smooth * 1.6);
      }

      case 'coastal_beach': {
        // Southern/Eastern bay is crystal ocean, wide golden sandy beach belt (0.25..1.65m),
        // central tropical lowland plain, and northern pine-clad highland ridge (15..28m).
        const coastLineZ = half * (0.22 + 0.09 * Math.sin(nx * Math.PI * 1.5) + 0.05 * Math.cos(nx * Math.PI * 2.5));
        const distInland = coastLineZ - vz; // positive inland (north), negative in sea (south)

        if (distInland < -18) {
          const seaT = THREE.MathUtils.clamp((-distInland - 18) / (half * 0.45), 0, 1);
          return THREE.MathUtils.lerp(-0.55, -2.6, seaT);
        }
        if (distInland <= 0) {
          const shoreT = (distInland + 18) / 18;
          return THREE.MathUtils.lerp(-0.55, 0.25, shoreT);
        }
        if (distInland <= 22) {
          // Gentle sandy beach belt: 0.25m to 1.60m over 22m (~3.5 deg slope -> prime coconut palm habitat!)
          const beachT = distInland / 22;
          return THREE.MathUtils.lerp(0.28, 1.60, beachT);
        }
        const inlandT = THREE.MathUtils.clamp((distInland - 22) / (half * 1.05), 0, 1);
        if (inlandT <= 0.52) {
          const lowT = inlandT / 0.52;
          return THREE.MathUtils.lerp(1.65, 6.5, lowT) + waveFine * 0.35;
        }
        const mtnT = (inlandT - 0.52) / 0.48;
        const smoothMtn = mtnT * mtnT * (3 - 2 * mtnT);
        return 6.5 + smoothMtn * 22.0 + waveFine * 1.8;
      }

      case 'island': {
        // Single tropical island surrounded by golden sandy beach and turquoise sea, with a northern volcanic peak
        const coastR = 0.68 + 0.08 * Math.sin(angle * 3.0 + 0.5) + 0.05 * Math.cos(angle * 2.0 - 0.4);
        const distFromCoast = (coastR - r) * half; // positive inside island, negative in ocean

        if (distFromCoast < -14) {
          const seaT = THREE.MathUtils.clamp((-distFromCoast - 14) / (half * 0.3), 0, 1);
          return THREE.MathUtils.lerp(-0.55, -2.8, seaT);
        }
        if (distFromCoast <= 0) {
          return THREE.MathUtils.lerp(-0.55, 0.25, (distFromCoast + 14) / 14);
        }
        if (distFromCoast <= 20) {
          // Golden sandy beach belt all around the island (0.28m to 1.60m)
          return THREE.MathUtils.lerp(0.28, 1.60, distFromCoast / 20);
        }
        // Inner island lowland + northern volcanic highland peak (at nx = 0, nz = -0.22)
        const baseLowland = 1.65 + Math.min(4.5, (distFromCoast - 20) * 0.08);
        const dPeak = Math.hypot(nx - 0.0, nz + 0.22);
        const peakLift = dPeak < 0.38 ? Math.pow(0.5 * (1 + Math.cos(Math.PI * (dPeak / 0.38))), 1.2) * 21.5 : 0;
        return baseLowland + peakLift + waveFine * 0.4;
      }

      case 'archipelago': {
        // Group of 5 tropical islands separated by navigable sea straits
        const islands: Array<{ cx: number; cz: number; rad: number; peakH: number }> = [
          { cx: 0.0, cz: 0.0, rad: 0.36, peakH: 5.5 },
          { cx: -0.52, cz: -0.46, rad: 0.26, peakH: 22.0 },
          { cx: 0.54, cz: -0.44, rad: 0.25, peakH: 19.5 },
          { cx: -0.50, cz: 0.48, rad: 0.24, peakH: 16.0 },
          { cx: 0.50, cz: 0.50, rad: 0.26, peakH: 8.5 },
        ];
        let maxElev = -2.4;
        for (const isl of islands) {
          const dx = nx - isl.cx;
          const dz = nz - isl.cz;
          const a = Math.atan2(dz, dx);
          const localRad = isl.rad * (1.0 + 0.10 * Math.sin(a * 3.0 + isl.cx * 4.0));
          const d = Math.hypot(dx, dz);
          const inlandM = (localRad - d) * half;

          let islElev: number;
          if (inlandM < -12) {
            islElev = -2.4;
          } else if (inlandM <= 0) {
            islElev = THREE.MathUtils.lerp(-0.55, 0.25, (inlandM + 12) / 12);
          } else if (inlandM <= 16) {
            islElev = THREE.MathUtils.lerp(0.28, 1.58, inlandM / 16);
          } else {
            const coreRatio = THREE.MathUtils.clamp(1.0 - d / Math.max(0.05, localRad * 0.72), 0, 1);
            const smoothCore = coreRatio * coreRatio * (3 - 2 * coreRatio);
            islElev = 1.65 + smoothCore * isl.peakH + waveFine * 0.4;
          }
          if (islElev > maxElev) maxElev = islElev;
        }
        return maxElev;
      }

      case 'mountain_valley': {
        // Broad fertile central valley surrounded by tall pine-forested mountain ranges and alpine granite peaks (>36m)
        const valleyDist = Math.hypot(nx * 0.85, nz * 1.05);
        if (valleyDist <= 0.32) {
          return 2.6 + Math.sin(vx * 0.02) * Math.cos(vz * 0.02) * 0.45;
        }
        const mtnT = THREE.MathUtils.clamp((valleyDist - 0.32) / 0.65, 0, 1);
        const smooth = mtnT * mtnT * (3 - 2 * mtnT);
        const ridgeMod = 0.82 + 0.28 * Math.sin(angle * 4.0 + 0.6) + 0.15 * Math.cos(angle * 3.0);
        return Math.min(41.5, 2.6 + smooth * 37.5 * ridgeMod + waveFine * 1.6 * smooth);
      }

      case 'caldera_lake': {
        // Majestic mountain caldera ring with a crystal-clear central caldera lake (lake water at Y = 4.8m)
        // plus a coastal sandy beach on the southern outer flank so both pines and palms thrive
        if (r <= 0.22) {
          // Central caldera lake basin (water surface at Y = 4.8m, floor dips to Y = 1.8m)
          const lakeT = r / 0.22;
          return THREE.MathUtils.lerp(1.8, 5.1, lakeT * lakeT);
        }
        if (r <= 0.34) {
          // Gentle lakeshore terrace around caldera rim (5.1m to 8.5m)
          const terraceT = (r - 0.22) / 0.12;
          return THREE.MathUtils.lerp(5.1, 8.5, terraceT);
        }
        if (r <= 0.76) {
          // Highland caldera mountain ring (14m to 36m -> dense highland pine forest belt!)
          const ringPhase = Math.sin(((r - 0.34) / 0.42) * Math.PI);
          const ridgeVar = 0.88 + 0.18 * Math.cos(angle * 5.0);
          return 8.5 + ringPhase * 26.5 * ridgeVar + waveFine * 1.2;
        }
        // Outer flank transitions down toward lowland/coastal shore (0.4m..8.5m)
        const outerT = THREE.MathUtils.clamp((r - 0.76) / 0.24, 0, 1);
        if (nz > 0.45) {
          return THREE.MathUtils.lerp(8.5, -1.2, outerT);
        }
        return THREE.MathUtils.lerp(8.5, 1.1, outerT);
      }
    }
  }

  /**
   * Six Live In-Game Geographic Presets Generator (Tahap 3.2):
   * Supports 'mainland', 'coastal_beach', 'island', 'archipelago', 'mountain_valley', and 'caldera_lake'.
   * Preserves ground elevations under existing buildings, lots, and roads (`preserveBuiltAreas: true`),
   * then runs `gradeTerrainForAllRoads()`, `resnapAllPropsToTerrain()`, and `populateBiomeFloraInRegion()`.
   */
  public applyGeographicPresetInGame(
    mode: GeographicPresetMode,
    options?: {
      preserveBuiltAreas?: boolean;
      roadManager?: any;
      buildingManager?: any;
      lotManager?: any;
      landscapeManager?: any;
      riverManager?: any;
    }
  ): void {
    this.activeGeographicPreset = mode;
    this.clearRiverLiners();
    this.clearLakeBasins();

    const preserveBuilt = options?.preserveBuiltAreas ?? true;
    const roadMgr = options?.roadManager ?? this.roadManager ?? (this.scene?.userData?._activeRoadManager as any);
    const bldMgr = options?.buildingManager ?? this.buildingManager ?? (this.scene?.userData?._activeBuildingManager as any);
    const lotMgr = options?.lotManager ?? this.lotManager ?? (this.scene?.userData?._activeLotManager as any);
    const landMgr = options?.landscapeManager ?? this.landscapeManager ?? (this.scene?.userData?._activeLandscapeManager as any);
    const rivMgr = options?.riverManager ?? this.riverManager ?? (this.scene?.userData?._activeRiverManager as any);
    if (rivMgr) this.riverManager = rivMgr;

    const pos = this.mesh.geometry.attributes.position;
    if (!pos) return;

    // Collect protected built footprints (buildings, lots, road corridors) so existing city never breaks
    const protectedCircles: Array<{ x: number; z: number; innerR: number; outerR: number; y: number }> = [];
    if (preserveBuilt) {
      if (bldMgr?.buildings) {
        for (const bld of bldMgr.buildings.values()) {
          const innerR = Math.hypot(bld.width || 10, bld.length || 10) * 0.55 + 4.0;
          protectedCircles.push({
            x: bld.position.x,
            z: bld.position.z,
            innerR,
            outerR: innerR + 12.0,
            y: bld.position.y,
          });
        }
      }
      if (lotMgr?.lots) {
        for (const lot of lotMgr.lots.values()) {
          const innerR = Math.hypot(lot.width || 12, lot.length || 12) * 0.52 + 3.0;
          protectedCircles.push({
            x: lot.position.x,
            z: lot.position.z,
            innerR,
            outerR: innerR + 10.0,
            y: lot.position.y || this.getHeightAt(lot.position.x, lot.position.z),
          });
        }
      }
      if (roadMgr?.graph?.edges) {
        for (const edge of roadMgr.graph.edges.values()) {
          const pts = edge.controlPoints;
          if (!pts || pts.length < 2) continue;
          const steps = Math.max(4, Math.ceil((edge.length || 20) / 8));
          for (let s = 0; s <= steps; s++) {
            const pt = this.sampleBezierPoints(pts, s / steps);
            protectedCircles.push({
              x: pt.x,
              z: pt.z,
              innerR: 7.5,
              outerR: 17.5,
              y: this.getDesignSurfaceHeightAt(pt.x, pt.z),
            });
          }
        }
      }
    }

    this.roadDesignHeightMap.clear();
    this.roadBedIndices.clear();

    if (
      this.wasmCore &&
      typeof this.wasmCore.exports.terrain_apply_geographic_preset === 'function' &&
      this.syncHeightsToWasm()
    ) {
      const presetCodeMap: Record<GeographicPresetMode, number> = {
        mainland: 0,
        coastal_beach: 1,
        island: 2,
        archipelago: 3,
        mountain_valley: 4,
        caldera_lake: 5,
      };
      const ex = this.wasmCore.exports;
      ex.terrain_reset_protected_circles();
      if (preserveBuilt && protectedCircles.length > 0) {
        const limit = Math.min(protectedCircles.length, 1024);
        for (let p = 0; p < limit; p++) {
          const pc = protectedCircles[p];
          ex.terrain_add_protected_circle(pc.x, pc.z, pc.innerR, pc.outerR, pc.y);
        }
      }
      ex.terrain_apply_geographic_preset(presetCodeMap[mode] ?? 0);
      const heightsView = this.wasmCore.f32View(ex.terrain_heights_ptr(), pos.count);
      for (let i = 0; i < pos.count; i++) {
        pos.setY(i, heightsView[i]);
      }
      if (mode === 'caldera_lake') {
        this.addOrUpdateLakeWaterMesh(0, 0, this.size * 0.115, 4.8);
      }
      pos.needsUpdate = true;
      this.updateTerrainBiomeColors();
    } else {
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vz = pos.getZ(i);
        const oldY = pos.getY(i);
        let targetY = this.computeGeographicPresetElevation(mode, vx, vz, this.size);

        if (preserveBuilt && protectedCircles.length > 0) {
          let maxWeight = 0;
          let refY = oldY;
          for (let p = 0; p < protectedCircles.length; p++) {
            const pc = protectedCircles[p];
            const d = Math.hypot(vx - pc.x, vz - pc.z);
            if (d <= pc.innerR) {
              maxWeight = 1.0;
              refY = pc.y;
              break;
            } else if (d < pc.outerR) {
              const ratio = (d - pc.innerR) / (pc.outerR - pc.innerR);
              const w = 0.5 * (1.0 + Math.cos(Math.PI * ratio));
              if (w > maxWeight) {
                maxWeight = w;
                refY = pc.y;
              }
            }
          }
          if (maxWeight > 0) {
            targetY = THREE.MathUtils.lerp(targetY, refY, maxWeight);
          }
        }

        pos.setY(i, targetY);
      }

      if (mode === 'caldera_lake') {
        this.addOrUpdateLakeWaterMesh(0, 0, this.size * 0.115, 4.8);
      }

      pos.needsUpdate = true;
      this.mesh.geometry.computeVertexNormals();
      this.updateTerrainBiomeColors();
    }

    if (roadMgr && typeof roadMgr.gradeTerrainForAllRoads === 'function') {
      roadMgr.gradeTerrainForAllRoads();
      this.updateTerrainBiomeColors();
    }

    if (landMgr) {
      if (typeof landMgr.resnapAllPropsToTerrain === 'function') {
        landMgr.resnapAllPropsToTerrain(this, roadMgr);
      }
      if (typeof landMgr.populateBiomeFloraInRegion === 'function') {
        landMgr.populateBiomeFloraInRegion(this, roadMgr, bldMgr, {
          minX: -this.size * 0.5,
          maxX: this.size * 0.5,
          minZ: -this.size * 0.5,
          maxZ: this.size * 0.5,
          clearExistingUnprotected: true,
        });
      }
    }
  }

  /**
   * Live In-Game Map Expansion (Tahap 4.1):
   * Supports expanding map bounds seamlessly (400m -> 600m -> 800m -> 1000m -> 1200m).
   * - Preserves 100% of existing elevations inside [-oldSize/2, +oldSize/2] via exact bilinear interpolation
   *   so the center (0, 0), existing buildings, roads, and rivers remain completely unchanged.
   * - Smoothly generates active biome contours (coastal sandy beaches & mountain pine slopes) in the new outer belt.
   * - Automatically triggers `populateBiomeFloraInRegion` on the newly expanded outer belt.
   */
  public expandMapBounds(
    newSize: number,
    optionsOrLandscapeMgr?: any,
    roadManagerArg?: any,
    buildingManagerArg?: any
  ): {
    oldSize: number;
    newSize: number;
    preservedCenterHeight: number;
    plantedInNewBelt: number;
  } {
    this.setExpansionPreviewBounds(null);
    const safeNewSize = Math.min(Terrain.MAX_MAP_SIZE_M, Math.max(this.size, Math.round(newSize)));
    const oldSize = this.size;
    const oldHalf = oldSize * 0.5;
    const oldSegments = this.segments;
    const centerBefore = this.getHeightAt(0, 0);

    let landMgr: any = this.landscapeManager ?? (this.scene?.userData?._activeLandscapeManager as any);
    let roadMgr: any = this.roadManager ?? (this.scene?.userData?._activeRoadManager as any);
    let bldMgr: any = this.buildingManager ?? (this.scene?.userData?._activeBuildingManager as any);

    if (optionsOrLandscapeMgr) {
      if (typeof optionsOrLandscapeMgr.populateBiomeFloraInRegion === 'function') {
        landMgr = optionsOrLandscapeMgr;
        if (roadManagerArg) roadMgr = roadManagerArg;
        if (buildingManagerArg) bldMgr = buildingManagerArg;
      } else if (typeof optionsOrLandscapeMgr === 'object') {
        if (optionsOrLandscapeMgr.landscapeManager) landMgr = optionsOrLandscapeMgr.landscapeManager;
        if (optionsOrLandscapeMgr.roadManager) roadMgr = optionsOrLandscapeMgr.roadManager;
        if (optionsOrLandscapeMgr.buildingManager) bldMgr = optionsOrLandscapeMgr.buildingManager;
      }
    }

    if (safeNewSize === oldSize) {
      return {
        oldSize,
        newSize: safeNewSize,
        preservedCenterHeight: centerBefore,
        plantedInNewBelt: 0,
      };
    }

    // 1. Snapshot old heights for exact bilinear interpolation across [-oldHalf, +oldHalf]
    const oldPos = this.mesh.geometry.attributes.position;
    const oldHeights = new Float32Array(oldPos.count);
    for (let i = 0; i < oldPos.count; i++) {
      oldHeights[i] = oldPos.getY(i);
    }

    const sampleOldHeight = (x: number, z: number): number => {
      const clampedX = THREE.MathUtils.clamp(x, -oldHalf, oldHalf);
      const clampedZ = THREE.MathUtils.clamp(z, -oldHalf, oldHalf);
      const normX = (clampedX + oldHalf) / oldSize;
      const normZ = (clampedZ + oldHalf) / oldSize;

      const colF = normX * oldSegments;
      const rowF = normZ * oldSegments;
      const c0 = Math.floor(colF);
      const r0 = Math.floor(rowF);
      const c1 = Math.min(oldSegments, c0 + 1);
      const r1 = Math.min(oldSegments, r0 + 1);
      const tx = colF - c0;
      const tz = rowF - r0;

      const stride = oldSegments + 1;
      const i00 = r0 * stride + c0;
      const i10 = r0 * stride + c1;
      const i01 = r1 * stride + c0;
      const i11 = r1 * stride + c1;

      const h00 = oldHeights[i00] ?? 0;
      const h10 = oldHeights[i10] ?? 0;
      const h01 = oldHeights[i01] ?? 0;
      const h11 = oldHeights[i11] ?? 0;

      const h0 = h00 * (1 - tx) + h10 * tx;
      const h1 = h01 * (1 - tx) + h11 * tx;
      return h0 * (1 - tz) + h1 * tz;
    };

    // 2. Keep even, chunk-aligned segment count (<= 320 for WASM TerrainKernel ABI) so (0, 0) is an exact vertex and every 200m chunk stitches cleanly
    const chunksPerSide = Math.max(1, Math.round(safeNewSize / Terrain.CHUNK_SIZE_M));
    const alignStep = Math.max(2, chunksPerSide * (chunksPerSide % 2 === 0 ? 1 : 2));
    const maxAlignedSegs = Math.max(alignStep, Math.floor(320 / alignStep) * alignStep);
    const scaledSegs = Math.round((oldSegments * (safeNewSize / oldSize)) / alignStep) * alignStep;
    const minAlignedSegs = Math.ceil(oldSegments / alignStep) * alignStep;
    const newSegments = Math.min(maxAlignedSegs, Math.max(minAlignedSegs, scaledSegs));

    const canUseWasm = Boolean(
      this.wasmCore &&
      oldSegments <= this.wasmCore.maxTerrainSegments &&
      newSegments <= this.wasmCore.maxTerrainSegments &&
      this.syncHeightsToWasm()
    );

    if (canUseWasm && this.wasmCore) {
      const presetCodeMap: Record<GeographicPresetMode, number> = {
        mainland: 0,
        coastal_beach: 1,
        island: 2,
        archipelago: 3,
        mountain_valley: 4,
        caldera_lake: 5,
      };
      const presetCode = presetCodeMap[this.activeGeographicPreset] ?? 0;

      this.size = safeNewSize;
      this.segments = newSegments;
      this.roadDesignHeightMap.clear();
      this.roadBedIndices.clear();

      this.mesh.geometry.dispose();
      const newGeom = new THREE.PlaneGeometry(safeNewSize, safeNewSize, newSegments, newSegments);
      newGeom.rotateX(-Math.PI / 2);

      const newPos = newGeom.attributes.position as THREE.BufferAttribute;
      const ex = this.wasmCore.exports;
      ex.terrain_expand_bounds_bilinear(
        oldSize,
        oldSegments,
        safeNewSize,
        newSegments,
        presetCode,
        centerBefore
      );
      ex.terrain_compute_normals();

      const heightsView = this.wasmCore.f32View(ex.terrain_heights_ptr(), newPos.count);
      const normalsView = this.wasmCore.f32View(ex.terrain_normals_ptr(), newPos.count * 3);
      for (let i = 0; i < newPos.count; i++) {
        newPos.setY(i, heightsView[i]);
      }
      let normalAttr = newGeom.attributes.normal as THREE.BufferAttribute | undefined;
      if (!normalAttr || normalAttr.count !== newPos.count) {
        normalAttr = new THREE.BufferAttribute(new Float32Array(newPos.count * 3), 3);
        newGeom.setAttribute('normal', normalAttr);
      }
      (normalAttr.array as Float32Array).set(normalsView);
      normalAttr.needsUpdate = true;
      newPos.needsUpdate = true;
      this.mesh.geometry = newGeom;
    } else {
      this.size = safeNewSize;
      this.segments = newSegments;
      this.roadDesignHeightMap.clear();
      this.roadBedIndices.clear();

      this.mesh.geometry.dispose();
      const newGeom = new THREE.PlaneGeometry(safeNewSize, safeNewSize, newSegments, newSegments);
      newGeom.rotateX(-Math.PI / 2);

      const newPos = newGeom.attributes.position;
      const beltSpan = Math.max(10, (safeNewSize - oldSize) * 0.5);

      for (let i = 0; i < newPos.count; i++) {
        const vx = newPos.getX(i);
        const vz = newPos.getZ(i);

        if (Math.abs(vx) < 1e-4 && Math.abs(vz) < 1e-4) {
          newPos.setY(i, centerBefore);
          continue;
        }

        if (Math.abs(vx) <= oldHalf && Math.abs(vz) <= oldHalf) {
          // Inside previous map bounds: preserve 100% via bilinear interpolation
          newPos.setY(i, sampleOldHeight(vx, vz));
        } else {
          // Inside newly expanded outer belt: blend smoothly from old boundary into multi-biome continuation
          const edgeX = THREE.MathUtils.clamp(vx, -oldHalf, oldHalf);
          const edgeZ = THREE.MathUtils.clamp(vz, -oldHalf, oldHalf);
          const edgeY = sampleOldHeight(edgeX, edgeZ);
          const distOut = Math.hypot(vx - edgeX, vz - edgeZ);
          const tOut = THREE.MathUtils.clamp(distOut / beltSpan, 0, 1);
          const smoothT = tOut * tOut * (3 - 2 * tOut);

          let outerBiomeY: number;
          if (this.activeGeographicPreset !== 'mainland') {
            outerBiomeY = this.computeGeographicPresetElevation(this.activeGeographicPreset, vx, vz, safeNewSize);
          } else {
            // Default multi-biome outer belt: northern/western pine mountains (16m..30m) & southern/eastern coastal beach (0.35m..1.50m) + sea (-1.6m)
            const angle = Math.atan2(vz, vx);
            const wave = Math.sin(vx * 0.03) * Math.cos(vz * 0.03) * 1.2;
            if (vz <= 0) {
              // Northern highland pine slopes (15m to 32m, 8..26 deg slope)
              outerBiomeY = 14.5 + tOut * 16.5 * (0.85 + 0.2 * Math.cos(angle * 3.0)) + wave;
            } else {
              // Southern coastal sandy beach transitioning to ocean
              if (tOut < 0.62) {
                const beachT = tOut / 0.62;
                outerBiomeY = THREE.MathUtils.lerp(1.55, 0.32, beachT);
              } else {
                const seaT = (tOut - 0.62) / 0.38;
                outerBiomeY = THREE.MathUtils.lerp(0.25, -1.65, seaT);
              }
            }
          }

          newPos.setY(i, THREE.MathUtils.lerp(edgeY, outerBiomeY, smoothT));
        }
      }

      newPos.needsUpdate = true;
      newGeom.computeVertexNormals();
      this.mesh.geometry = newGeom;
    }

    // 3. Resize sea/river water plane to match new map size
    if (this.waterMesh) {
      this.waterMesh.geometry.dispose();
      const newWaterGeom = new THREE.PlaneGeometry(safeNewSize, safeNewSize);
      newWaterGeom.rotateX(-Math.PI / 2);
      this.waterMesh.geometry = newWaterGeom;
    }

    if (this.material.map) {
      const terrainRepeat = Math.max(1, Math.round(safeNewSize / 24));
      this.material.map.repeat.set(terrainRepeat, terrainRepeat);
      if (this.material.map.image) {
        this.material.map.needsUpdate = true;
      }
    }

    this.updateTerrainBiomeColors();
    this.rebuildChunkMeshes();

    // 4. Populate biome flora (Coconut Palms on new sandy beaches & Pines on new mountain slopes) strictly in the 4 new outer belt strips
    let plantedInNewBelt = 0;
    if (landMgr && typeof landMgr.populateBiomeFloraInRegion === 'function') {
      const newHalf = safeNewSize * 0.5;
      const strips = [
        // North strip
        { minX: -newHalf, maxX: newHalf, minZ: -newHalf, maxZ: -oldHalf },
        // South strip
        { minX: -newHalf, maxX: newHalf, minZ: oldHalf, maxZ: newHalf },
        // West strip (between oldHalf Z)
        { minX: -newHalf, maxX: -oldHalf, minZ: -oldHalf, maxZ: oldHalf },
        // East strip (between oldHalf Z)
        { minX: oldHalf, maxX: newHalf, minZ: -oldHalf, maxZ: oldHalf },
      ];
      for (const strip of strips) {
        const res = landMgr.populateBiomeFloraInRegion(this, roadMgr, bldMgr, {
          ...strip,
          clearExistingUnprotected: false,
        });
        plantedInNewBelt += res.totalPlanted;
      }
    }

    return {
      oldSize,
      newSize: safeNewSize,
      preservedCenterHeight: this.getHeightAt(0, 0),
      plantedInNewBelt,
    };
  }

  /**
   * Carves a scenic tropical river valley bisecting the map (Tahap 2).
   * Generates a gentle S-curve river trench to depth -2.2m and width 18m,
   * revealing the crystal-clear water plane at Y = -0.45m.
   */
  public generateTropicalRiverValley(): THREE.Vector3[] {
    this.clearRiverLiners();
    const curvePoints = [
      new THREE.Vector3(-140, 0, -90),
      new THREE.Vector3(-45, 0, -25),
      new THREE.Vector3(35, 0, 35),
      new THREE.Vector3(140, 0, 105),
    ];
    this.carveRiverTrench(curvePoints, 18, 2.2);
    return curvePoints;
  }

  /**
   * Smoothly carves one or more custom river channels by mode, width (8-36m), and flow angle.
   */
  public generateCustomRiverChannels(
    curves2D: Array<Array<[number, number]>>,
    widthMeters: number = 18,
    isConfluence: boolean = false
  ): THREE.Vector3[][] {
    this.clearRiverLiners();
    const outCurves: THREE.Vector3[][] = [];
    const safeWidth = Math.max(8, Math.min(36, widthMeters));
    curves2D.forEach((pts2D, idx) => {
      const vecs = pts2D.map(([x, z]) => new THREE.Vector3(x, 0, z));
      const w = idx > 0 && isConfluence ? Math.max(8, safeWidth * 0.72) : safeWidth;
      const depth = idx > 0 && isConfluence ? 1.85 : 2.35;
      this.carveRiverTrench(vecs, w, depth);
      outCurves.push(vecs);
    });
    return outCurves;
  }

  /**
   * Sculpts a gentle river-valley terrain depression framing the river corridor.
   * Guarantees that the main landmass base elevation stays strictly above water (Y >= baseElevation, default 0.30m).
   */
  public generateRiverValleySlope(curves2D: Array<Array<[number, number]>>, baseElevation: number = 0.30): void {
    this.clearRiverLiners();
    this.roadDesignHeightMap.clear();
    this.roadBedIndices.clear();
    const pos = this.mesh.geometry.attributes.position;
    if (!pos) return;

    const valleyHalfWidth = 135;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      let minDist = Infinity;
      for (const pts of curves2D) {
        if (pts.length < 2) continue;
        for (let s = 0; s < pts.length - 1; s++) {
          const d = Math.sqrt(
            this.distToSegmentSquared(vx, vz, pts[s][0], pts[s][1], pts[s + 1][0], pts[s + 1][1])
          );
          if (d < minDist) minDist = d;
        }
      }
      if (!Number.isFinite(minDist)) {
        minDist = Math.abs(vz);
      }
      if (minDist <= 32) {
        pos.setY(i, baseElevation);
      } else {
        const slopeT = Math.min(1.0, (minDist - 32) / valleyHalfWidth);
        const smooth = slopeT * slopeT * (3 - 2 * slopeT);
        const undulation = Math.sin(vx * 0.03) * Math.cos(vz * 0.03) * 1.4;
        const elev = smooth * 7.5 + Math.max(0, undulation * smooth);
        pos.setY(i, baseElevation + elev);
      }
    }
    pos.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
    this.updateTerrainBiomeColors();
  }

  /**
   * Generates rolling perimeter hills scaled by configurable hillHeight (4m - 24m).
   * Guarantees that the main landmass base elevation is strictly >= baseElevation (default 0.30m).
   */
  public generateHillsWithHeight(hillHeight: number = 12, baseElevation: number = 0.30): void {
    this.clearRiverLiners();
    this.roadDesignHeightMap.clear();
    this.roadBedIndices.clear();
    const pos = this.mesh.geometry.attributes.position;
    if (!pos) return;
    const hScale = Math.max(2, Math.min(30, hillHeight)) / 12.0;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      const distFromCenter = Math.hypot(vx, vz);
      if (distFromCenter <= 76) {
        pos.setY(i, baseElevation);
      } else {
        const hillRatio = Math.min(1.0, (distFromCenter - 76) / 95);
        const wave = Math.sin(vx * 0.035) * Math.cos(vz * 0.035) * 4.5 + Math.sin(vx * 0.075 + vz * 0.055) * 2.0;
        const elevation = (hillRatio * 9.5 + Math.max(0, wave * hillRatio)) * hScale;
        pos.setY(i, Math.max(baseElevation, baseElevation + elevation));
      }
    }
    pos.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
    this.updateTerrainBiomeColors();
  }

  /**
   * Generates smooth natural perimeter hills around the district border (Tahap 2).
   * Keeps the central buildable basin (radius < 85m) flat at Y = 0 while sculpting
   * rolling perimeter hills up to 14m high on the outer borders.
   */
  public generateNaturalPerimeterHills(): void {
    this.generateHillsWithHeight(12, 0.0);
  }

  public setSubsurfaceXRay(enabled: boolean): void {
    if (enabled) {
      this.material.transparent = true;
      this.material.opacity = 0.32;
      this.material.depthWrite = false;
      this.material.needsUpdate = true;
    } else {
      this.material.transparent = false;
      this.material.opacity = 1.0;
      this.material.depthWrite = true;
      this.material.needsUpdate = true;
    }
  }

  /**
   * Samples sandy shoreline contours and navigable open-water coastal/strait routes across
   * the current terrain heightmap (supports 400m to 2000m scale) for MarineAndSkyEcosystem.
   */
  public sampleWaterAndShorelineZones(stepM?: number): {
    shorelinePoints: Array<{ x: number; y: number; z: number; nx: number; nz: number }>;
    openWaterPaths: Array<THREE.Vector3[]>;
    hasCoastOrStrait: boolean;
    waterCellRatio: number;
  } {
    const half = this.size * 0.5;
    const gridStep = Math.max(12, Math.min(48, Math.round(stepM ?? this.size / 36)));
    const shorelinePoints: Array<{ x: number; y: number; z: number; nx: number; nz: number }> = [];
    const deepWaterPoints: Array<{ x: number; z: number }> = [];
    let totalSamples = 0;
    let waterSamples = 0;

    for (let z = -half + gridStep; z <= half - gridStep; z += gridStep) {
      for (let x = -half + gridStep; x <= half - gridStep; x += gridStep) {
        totalSamples++;
        const h = this.getHeightAt(x, z);
        if (h < -0.50) {
          waterSamples++;
          if (h < -0.65) {
            deepWaterPoints.push({ x, z });
          }
          continue;
        }
        // Detect sandy shoreline boundary where land sits near water level (-0.50..+0.90) next to submerged water
        if (h >= -0.50 && h <= 0.95) {
          const hE = this.getHeightAt(Math.min(half, x + gridStep * 0.75), z);
          const hW = this.getHeightAt(Math.max(-half, x - gridStep * 0.75), z);
          const hS = this.getHeightAt(x, Math.min(half, z + gridStep * 0.75));
          const hN = this.getHeightAt(x, Math.max(-half, z - gridStep * 0.75));
          const touchesWater = hE < -0.48 || hW < -0.48 || hS < -0.48 || hN < -0.48;
          if (touchesWater) {
            // Normal pointing from land outward toward deeper water
            const gx = hW - hE;
            const gz = hN - hS;
            const gLen = Math.hypot(gx, gz) || 1;
            shorelinePoints.push({
              x,
              y: -0.40,
              z,
              nx: gx / gLen,
              nz: gz / gLen,
            });
          }
        }
      }
    }

    const openWaterPaths: Array<THREE.Vector3[]> = [];
    const isSegmentOverWater = (ax: number, az: number, bx: number, bz: number): boolean => {
      const checks = 6;
      for (let c = 1; c < checks; c++) {
        const u = c / checks;
        const mx = ax + (bx - ax) * u;
        const mz = az + (bz - az) * u;
        if (this.getHeightAt(mx, mz) >= -0.45) return false;
      }
      return true;
    };

    if (deepWaterPoints.length >= 6) {
      // Group deep water cells into contiguous open-water shipping/ferry lanes that never cross dry land
      const safeWater = deepWaterPoints.filter((p) => (
        this.getHeightAt(p.x + 8, p.z) < -0.48 &&
        this.getHeightAt(p.x - 8, p.z) < -0.48 &&
        this.getHeightAt(p.x, p.z + 8) < -0.48 &&
        this.getHeightAt(p.x, p.z - 8) < -0.48
      ));

      const sortedByAngle = [...safeWater].sort(
        (a, b) => Math.atan2(a.z, a.x) - Math.atan2(b.z, b.x)
      );

      if (sortedByAngle.length >= 4) {
        const stride = Math.max(1, Math.floor(sortedByAngle.length / 22));
        const chains: Array<THREE.Vector3[]> = [];
        let currentChain: THREE.Vector3[] = [];
        for (let i = 0; i < sortedByAngle.length; i += stride) {
          const pt = sortedByAngle[i];
          const v = new THREE.Vector3(pt.x, -0.42, pt.z);
          if (currentChain.length === 0) {
            currentChain.push(v);
            continue;
          }
          const prev = currentChain[currentChain.length - 1];
          const d = prev.distanceTo(v);
          if (d < 18) continue;
          if (d <= Math.max(160, this.size * 0.28) && isSegmentOverWater(prev.x, prev.z, v.x, v.z)) {
            currentChain.push(v);
          } else {
            if (currentChain.length >= 3) chains.push(currentChain);
            currentChain = [v];
          }
        }
        if (currentChain.length >= 3) chains.push(currentChain);
        chains.sort((a, b) => b.length - a.length);
        for (let ci = 0; ci < Math.min(3, chains.length); ci++) {
          openWaterPaths.push(chains[ci]);
        }
      }
    }

    const waterCellRatio = totalSamples > 0 ? waterSamples / totalSamples : 0;
    const isCoastalMode =
      this.activeGeographicPreset === 'coastal_beach' ||
      this.activeGeographicPreset === 'island' ||
      this.activeGeographicPreset === 'archipelago';
    const hasCoastOrStrait = isCoastalMode || shorelinePoints.length >= 4 || waterCellRatio >= 0.08;

    return {
      shorelinePoints,
      openWaterPaths,
      hasCoastOrStrait,
      waterCellRatio,
    };
  }

  public dispose(): void {
    this.setExpansionPreviewBounds(null);
    this.clearChunkMeshes();
    this.clearRiverLiners();
    this.clearLakeBasins();
    if (this.chunkGroup?.parent) {
      this.chunkGroup.parent.remove(this.chunkGroup);
    }
    if (this.expansionPreviewGroup?.parent) {
      this.expansionPreviewGroup.parent.remove(this.expansionPreviewGroup);
    }
    if (this.riverLinerGroup?.parent) {
      this.riverLinerGroup.parent.remove(this.riverLinerGroup);
    }
    if (this.lakeWaterGroup?.parent) {
      this.lakeWaterGroup.parent.remove(this.lakeWaterGroup);
    }
    MaterialLibrary.getInstance().unregisterExternalEnvMapMaterial(this.material);
    this.mesh.geometry.dispose();
    if (this.mesh.parent) {
      this.mesh.parent.remove(this.mesh);
    }
    this.material.dispose();
    if (this.waterMesh) {
      this.waterMesh.geometry.dispose();
      (this.waterMesh.material as THREE.Material).dispose();
      if (this.waterMesh.parent) {
        this.waterMesh.parent.remove(this.waterMesh);
      }
    }
  }
}
