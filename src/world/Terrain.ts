import * as THREE from 'three';
import { MaterialLibrary } from '../materials/MaterialLibrary';

export class Terrain {
  public mesh: THREE.Mesh;
  public waterMesh: THREE.Mesh;
  public riverLinerGroup: THREE.Group;
  private scene: THREE.Scene;
  public size: number;
  public segments: number;
  public contourUniforms: Record<string, { value: any }>;
  public material: THREE.MeshStandardMaterial;
  private roadDesignHeightMap: Map<number, number> = new Map();
  private roadBedIndices: Set<number> = new Set();

  constructor(scene: THREE.Scene, size: number = 1600, segments: number = 256) {
    this.scene = scene;
    this.size = size;
    this.segments = segments;

    const geometry = new THREE.PlaneGeometry(size, size, segments, segments);
    geometry.rotateX(-Math.PI / 2); // Orient horizontally in XZ plane

    this.material = MaterialLibrary.getInstance().getMaterial('grass').clone();
    this.material.roughness = 0.92;
    this.material.metalness = 0.0;
    this.material.envMap = null;
    this.material.envMapIntensity = 0.0;
    this.material.roughnessMap = null;
    this.material.bumpMap = null;
    this.material.normalScale = new THREE.Vector2(0.35, 0.35);
    this.material.clippingPlanes = null;

    const terrainRepeat = Math.max(1, Math.round(size / 24));
    const textureKeys: Array<'map' | 'normalMap' | 'roughnessMap' | 'bumpMap' | 'aoMap'> = [
      'map',
      'normalMap',
      'roughnessMap',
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
        clonedTex.anisotropy = 4;
        clonedTex.needsUpdate = true;
        (this.material as any)[key] = clonedTex;
      }
    }

    // Topographic Contour Lines & Slope Shading Uniforms
    this.contourUniforms = {
      uContourActive: { value: 1.0 },
      uContourInterval: { value: 2.0 },
      uMajorContourInterval: { value: 10.0 },
      uContourColor: { value: new THREE.Color(0x183818) }, // Deep topographic moss line
      uMajorContourColor: { value: new THREE.Color(0x0a1e0a) }, // Crisp dark index contour line
    };
    this.material.userData.contourUniforms = this.contourUniforms;

    this.material.customProgramCacheKey = () => 'terrain_contour_shader_v2';
    this.material.onBeforeCompile = (shader) => {
      shader.uniforms.uContourActive = this.contourUniforms.uContourActive;
      shader.uniforms.uContourInterval = this.contourUniforms.uContourInterval;
      shader.uniforms.uMajorContourInterval = this.contourUniforms.uMajorContourInterval;
      shader.uniforms.uContourColor = this.contourUniforms.uContourColor;
      shader.uniforms.uMajorContourColor = this.contourUniforms.uMajorContourColor;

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

      // 2. Fragment shader: render crisp anti-aliased contour lines and slope cliff tint
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWorldPositionTerrain;
        varying vec3 vWorldNormalTerrain;
        uniform float uContourActive;
        uniform float uContourInterval;
        uniform float uMajorContourInterval;
        uniform vec3 uContourColor;
        uniform vec3 uMajorContourColor;`
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        `#include <dithering_fragment>
        if (uContourActive > 0.5) {
          float elev = vWorldPositionTerrain.y;

          // Slope calculation: 0 on horizontal ground, 1 on vertical cliff
          float slope = 1.0 - clamp(abs(vWorldNormalTerrain.y), 0.0, 1.0);

          // Smooth alluvial riverbed soil blend (no jagged -0.15m grid contour threshold)
          float riverbedBlend = 1.0 - smoothstep(-0.42, 0.02, elev);
          vec3 riverbedMud = vec3(0.22, 0.20, 0.16);
          vec3 wetBank = vec3(0.20, 0.24, 0.16);
          float riverbedDepth = clamp((-elev) / 1.5, 0.0, 1.0);
          vec3 riverBedColor = mix(gl_FragColor.rgb, mix(wetBank, riverbedMud, riverbedDepth), 0.85);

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

          // Rocky cliff shading for mountain slopes (> 18 deg)
          vec3 rockCliff = vec3(0.36, 0.33, 0.28);
          float cliffFactor = smoothstep(0.25, 0.60, slope);

          // Hypsometric elevation gradient: subtle earthy highlands
          float highAlt = clamp(elev / 35.0, 0.0, 1.0);
          vec3 highTint = mix(gl_FragColor.rgb, vec3(0.42, 0.44, 0.30), highAlt * 0.45);

          vec3 baseColor = mix(highTint, rockCliff, cliffFactor * 0.75);

          // Blend minor and major contour lines
          vec3 withMinor = mix(baseColor, uContourColor, minorLine * 0.50);
          vec3 withMajor = mix(withMinor, uMajorContourColor, majorLine * 0.92);

          gl_FragColor.rgb = mix(withMajor, riverBedColor, riverbedBlend);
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
    this.mesh.name = 'Terrain';

    scene.add(this.mesh);

    // Continuous tropical river water plane at Y = -0.45m
    const waterGeom = new THREE.PlaneGeometry(size, size);
    waterGeom.rotateX(-Math.PI / 2);
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x0EA5E9,
      transparent: true,
      opacity: 0.82,
      roughness: 0.15,
      metalness: 0.1,
      depthWrite: true,
      polygonOffset: true,
      polygonOffsetFactor: 2.0,
      polygonOffsetUnits: 2.0,
    });
    this.waterMesh = new THREE.Mesh(waterGeom, waterMat);
    this.waterMesh.position.y = -0.45;
    this.waterMesh.receiveShadow = true;
    this.waterMesh.name = 'RiverWaterPlane';
    scene.add(this.waterMesh);

    this.riverLinerGroup = new THREE.Group();
    this.riverLinerGroup.name = 'TerrainRiverbankLinerGroup';
    scene.add(this.riverLinerGroup);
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
    this.clearRiverLiners();
    this.roadDesignHeightMap.clear();
    this.roadBedIndices.clear();
    this.size = newSize;
    this.mesh.geometry.dispose();
    const newGeom = new THREE.PlaneGeometry(newSize, newSize, this.segments, this.segments);
    newGeom.rotateX(-Math.PI / 2);
    this.mesh.geometry = newGeom;

    if (this.waterMesh) {
      this.waterMesh.geometry.dispose();
      const newWaterGeom = new THREE.PlaneGeometry(newSize, newSize);
      newWaterGeom.rotateX(-Math.PI / 2);
      this.waterMesh.geometry = newWaterGeom;
    }

    if (this.material.map) {
      this.material.map.repeat.set(newSize / 8, newSize / 8);
      if (this.material.map.image) {
        this.material.map.needsUpdate = true;
      }
    }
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
  }

  /**
   * Modifies terrain elevation within a circular brush radius with smooth cosine falloff.
   * Supports 'raise', 'lower', and 'flatten' modes.
   */
  public modifyElevation(
    centerX: number,
    centerZ: number,
    radius: number,
    deltaY: number,
    mode: 'raise' | 'lower' | 'flatten' | 'river' = 'raise',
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

    for (let r = minRow; r <= maxRow; r++) {
      for (let c = minCol; c <= maxCol; c++) {
        const idx = r * stride + c;
        if (idx >= pos.count) continue;

        const vx = pos.getX(idx);
        const vz = pos.getZ(idx);
        const dist = Math.hypot(vx - centerX, vz - centerZ);

        if (dist <= radius) {
          const falloff = 0.5 * (1 + Math.cos(Math.PI * (dist / radius)));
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
          }
          this.roadDesignHeightMap.delete(idx);
          this.roadBedIndices.delete(idx);
        }
      }
    }

    pos.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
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

          if (currentY > targetY) {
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
      const colors: number[] = [];
      const indices: number[] = [];

      for (let i = 0; i < bankSnapshot.length; i++) {
        const s = bankSnapshot[i];
        const rawCrestY = side === -1 ? s.crestYLeft : s.crestYRight;
        const rawOuterY = side === -1 ? s.outerYLeft : s.outerYRight;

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
          colors.push(col.r, col.g, col.b);
        }

        if (i > 0) {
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

      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      geom.setIndex(indices);
      geom.computeVertexNormals();

      const mat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.92,
        metalness: 0.0,
        envMapIntensity: 0.0,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });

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
    const bedHalfWidth = baseHalfWidth + 2.5;
    const totalRadius = Math.max(bedHalfWidth + 1.5, baseHalfWidth + Math.max(0.5, shoulderWidth));
    const shoulderSpan = Math.max(0.5, totalRadius - bedHalfWidth);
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
            closestSegLen = Math.sqrt(l2);
          }
        }

        const minDist = Math.sqrt(minDistSq);
        if (minDist >= totalRadius) continue;

        let desiredY: number;
        if (minDist <= bedHalfWidth) {
          // Recess full road + sidewalk subgrade bed (halfWidth + 2.5m) by >= 0.35m below lowest local road elevation
          // so coarse terrain triangles on steep hills/uphill curves can never protrude as green strips through asphalt.
          const localLowRefY = closestSegLen <= 6.0 ? Math.min(targetRoadY, closestSegLowY) : targetRoadY;
          const recessedBedY = localLowRefY - 0.36;
          desiredY = recessedBedY;
          this.roadDesignHeightMap.set(idx, targetRoadY);
          this.roadBedIndices.add(idx);
        } else {
          // Never overwrite another road's recessed subgrade trench via outer shoulder interpolation
          if (this.roadBedIndices.has(idx)) continue;
          const ratio = (minDist - bedHalfWidth) / shoulderSpan;
          const blend = 0.5 * (1.0 + Math.cos(Math.PI * THREE.MathUtils.clamp(ratio, 0, 1)));
          const shoulderStartY = targetRoadY - 0.16;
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
            desiredY = targetY - 0.22;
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
  }

  /**
   * Resets all terrain vertices to completely flat elevation (Y = 0) (Tahap 2).
   */
  public resetFlat(): void {
    this.clearRiverLiners();
    this.roadDesignHeightMap.clear();
    this.roadBedIndices.clear();
    const pos = this.mesh.geometry.attributes.position;
    if (!pos) return;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, 0);
    }
    pos.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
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

  public dispose(): void {
    this.clearRiverLiners();
    if (this.riverLinerGroup?.parent) {
      this.riverLinerGroup.parent.remove(this.riverLinerGroup);
    }
    this.mesh.geometry.dispose();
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
