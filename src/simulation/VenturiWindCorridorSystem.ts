import * as THREE from 'three';
import type { BuildingManager } from '../buildings/BuildingManager';
import type { Terrain } from '../world/Terrain';
import type { GraphicsQuality } from '../core/engine/GraphicsPresets';

export interface VenturiCorridor {
  id: string;
  buildingAId: string;
  buildingBId: string;
  center: THREE.Vector3;
  axisDir: THREE.Vector3; // Unit vector along canyon flow channel
  crossDir: THREE.Vector3; // Perpendicular across canyon width
  gapWidthM: number;
  lengthM: number;
  avgHeightM: number;
  venturiMultiplier: number; // 1.25..2.85 wind speed amplification
}

interface StreamlineStrand {
  corridorIdx: number;
  laneOffset: number;
  heightOffset: number;
  phase: number;
  speedMul: number;
  mesh: THREE.Mesh;
  baseMaterial: THREE.MeshBasicMaterial;
}

interface DriftingLeaf {
  corridorIdx: number;
  progress: number;
  lateral: number;
  height: number;
  spinPhase: number;
  spinSpeed: number;
  scale: number;
  colorIdx: number;
}

const LEAF_PALETTE_HEX = [0x4d7c0f, 0x65a30d, 0xa16207, 0xca8a04, 0x3f6212];

/**
 * VenturiWindCorridorSystem (Arscity v9.0 Gate 1)
 *
 * Detects real aerodynamic Venturi wind canyons between neighboring tall buildings
 * (height >= 8.5m, separation 3m..24m), renders soft 3D translucent wind streamlines
 * and swirling drifting leaf particles visible in 1:1 and Orbit, and couples the
 * localized Venturi acceleration directly into WindShader tree sway intensity.
 */
export class VenturiWindCorridorSystem {
  public readonly rootGroup: THREE.Group;
  private readonly streamlineGroup: THREE.Group;
  private readonly leafMesh: THREE.InstancedMesh;
  private readonly leafGeo: THREE.BufferGeometry;
  private readonly leafMat: THREE.MeshStandardMaterial;

  private corridors: VenturiCorridor[] = [];
  private strands: StreamlineStrand[] = [];
  private leaves: DriftingLeaf[] = [];
  private simTime: number = 0;
  private quality: GraphicsQuality = 'ultra';
  private isHiddenFor2D: boolean = false;
  private lastPeakMultiplier: number = 1.0;

  private readonly _mat = new THREE.Matrix4();
  private readonly _pos = new THREE.Vector3();
  private readonly _quat = new THREE.Quaternion();
  private readonly _euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly _scale = new THREE.Vector3();
  private readonly _color = new THREE.Color();

  public static readonly MAX_CORRIDORS = 14;
  public static readonly MAX_LEAVES = 96;

  constructor(scene: THREE.Scene) {
    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'VenturiWindCorridorsGroup';
    this.rootGroup.userData.excludeFromGTAO = true;
    scene.add(this.rootGroup);

    this.streamlineGroup = new THREE.Group();
    this.streamlineGroup.name = 'VenturiStreamlinesGroup';
    this.streamlineGroup.userData.excludeFromGTAO = true;
    this.rootGroup.add(this.streamlineGroup);

    // Tapered diamond botanical leaf geometry (4 tris)
    const leafShape = new THREE.Shape();
    leafShape.moveTo(0, -0.14);
    leafShape.quadraticCurveTo(0.085, 0, 0, 0.16);
    leafShape.quadraticCurveTo(-0.085, 0, 0, -0.14);
    this.leafGeo = new THREE.ShapeGeometry(leafShape, 3);
    this.leafGeo.rotateX(-Math.PI * 0.42);

    this.leafMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.72,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });

    this.leafMesh = new THREE.InstancedMesh(this.leafGeo, this.leafMat, VenturiWindCorridorSystem.MAX_LEAVES);
    this.leafMesh.name = 'VenturiDriftingLeaves';
    this.leafMesh.frustumCulled = false;
    this.leafMesh.castShadow = false;
    this.leafMesh.receiveShadow = false;
    this.leafMesh.count = 0;
    this.leafMesh.userData.isNoCollision = true;
    this.rootGroup.add(this.leafMesh);
  }

  public setGraphicsQuality(quality: GraphicsQuality): void {
    this.quality = quality;
  }

  public set2DModeHidden(hidden: boolean): void {
    this.isHiddenFor2D = hidden;
    this.rootGroup.visible = !hidden && this.corridors.length > 0;
  }

  /**
   * Scans neighboring tall buildings to detect real Venturi canyon corridors
   * where building height & narrow canyon spacing accelerate airflow.
   */
  public rebuildCorridors(
    buildingManager?: BuildingManager | null,
    terrain?: Terrain | null
  ): VenturiCorridor[] {
    this.clearStreamlineMeshes();
    this.corridors = [];
    this.leaves = [];
    this.lastPeakMultiplier = 1.0;

    if (!buildingManager || buildingManager.buildings.size < 2) {
      this.leafMesh.count = 0;
      this.rootGroup.visible = false;
      return this.corridors;
    }

    const tallBuildings: Array<{
      id: string;
      x: number;
      y: number;
      z: number;
      halfW: number;
      halfL: number;
      rotY: number;
      height: number;
    }> = [];

    for (const b of buildingManager.buildings.values()) {
      const h = (b.floorCount || 1) * (b.floorHeight || 3.4);
      if (h < 8.0) continue; // Tall neighboring buildings (>= ~2.5-3 floors) create Venturi canyons
      tallBuildings.push({
        id: b.id,
        x: b.position.x,
        y: terrain ? terrain.getHeightAt(b.position.x, b.position.z) : b.position.y,
        z: b.position.z,
        halfW: Math.max(2.5, (b.width || 8) * 0.5),
        halfL: Math.max(2.5, (b.length || 8) * 0.5),
        rotY: b.rotationY || 0,
        height: h,
      });
    }

    const candidates: VenturiCorridor[] = [];
    for (let i = 0; i < tallBuildings.length; i++) {
      const a = tallBuildings[i];
      for (let j = i + 1; j < tallBuildings.length; j++) {
        const b = tallBuildings[j];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const centerDist = Math.hypot(dx, dz);
        if (centerDist < 4.0 || centerDist > 42.0) continue;

        const crossDir = new THREE.Vector3(dx, 0, dz).normalize();
        const cosA = Math.cos(a.rotY);
        const sinA = Math.sin(a.rotY);
        const projA =
          a.halfW * Math.abs(cosA * crossDir.x - sinA * crossDir.z) +
          a.halfL * Math.abs(sinA * crossDir.x + cosA * crossDir.z);

        const cosB = Math.cos(b.rotY);
        const sinB = Math.sin(b.rotY);
        const projB =
          b.halfW * Math.abs(cosB * crossDir.x - sinB * crossDir.z) +
          b.halfL * Math.abs(sinB * crossDir.x + cosB * crossDir.z);

        // True physical open-air wall-to-wall canyon spacing along crossDir (0 building wall clipping!)
        const gapWidthM = centerDist - (projA + projB);
        if (gapWidthM < 1.8 || gapWidthM > 22.0) continue;

        const avgHeightM = (a.height + b.height) * 0.5;
        const canyonRatio = avgHeightM / Math.max(3.0, gapWidthM);
        if (canyonRatio < 0.45) continue;

        const venturiMultiplier = Number(
          THREE.MathUtils.clamp(1.0 + canyonRatio * 0.52, 1.25, 2.85).toFixed(2)
        );

        const axisDir = new THREE.Vector3(-crossDir.z, 0, crossDir.x).normalize();
        // Center strictly in the middle of the open canyon gap between facing walls
        const gapShift = (projA - projB) * 0.5;
        const cx = (a.x + b.x) * 0.5 + crossDir.x * gapShift;
        const cz = (a.z + b.z) * 0.5 + crossDir.z * gapShift;
        const cy = terrain ? terrain.getHeightAt(cx, cz) : (a.y + b.y) * 0.5;
        const alongExtentA =
          a.halfW * Math.abs(cosA * axisDir.x - sinA * axisDir.z) +
          a.halfL * Math.abs(sinA * axisDir.x + cosA * axisDir.z);
        const alongExtentB =
          b.halfW * Math.abs(cosB * axisDir.x - sinB * axisDir.z) +
          b.halfL * Math.abs(sinB * axisDir.x + cosB * axisDir.z);
        const lengthM = Math.max(12.0, Math.min(30.0, (alongExtentA + alongExtentB) * 1.15 + 4.0));

        candidates.push({
          id: `venturi_${a.id}_${b.id}`,
          buildingAId: a.id,
          buildingBId: b.id,
          center: new THREE.Vector3(cx, cy, cz),
          axisDir,
          crossDir,
          gapWidthM: Number(gapWidthM.toFixed(2)),
          lengthM: Number(lengthM.toFixed(1)),
          avgHeightM: Number(avgHeightM.toFixed(1)),
          venturiMultiplier,
        });
      }
    }

    // Sort strongest corridors first and deduplicate overlapping canyon centers
    candidates.sort((u, v) => v.venturiMultiplier - u.venturiMultiplier);
    for (const c of candidates) {
      if (this.corridors.length >= VenturiWindCorridorSystem.MAX_CORRIDORS) break;
      const tooClose = this.corridors.some((existing) => existing.center.distanceTo(c.center) < 11.0);
      if (!tooClose) {
        this.corridors.push(c);
        if (c.venturiMultiplier > this.lastPeakMultiplier) {
          this.lastPeakMultiplier = c.venturiMultiplier;
        }
      }
    }

    this.buildStreamlineMeshes();
    this.seedDriftingLeaves();
    this.rootGroup.visible = !this.isHiddenFor2D && this.corridors.length > 0;
    return this.corridors;
  }

  private clearStreamlineMeshes(): void {
    for (const s of this.strands) {
      this.streamlineGroup.remove(s.mesh);
      s.mesh.geometry.dispose();
      s.baseMaterial.dispose();
    }
    this.strands = [];
  }

  private createStreamlineRibbonGeometry(lengthM: number, waveAmpM: number = 0.14, safeHalfGap: number = 0.6): THREE.BufferGeometry {
    // 3 staggered tapered translucent horizontal wind ribbons merged into 1 single draw call per corridor
    const segs = 12;
    const widthMax = 0.14;
    const subCount = 3;
    const vertsPerSub = (segs + 1) * 2;
    const positions = new Float32Array(subCount * vertsPerSub * 3);
    const colors = new Float32Array(subCount * vertsPerSub * 3);
    const indices: number[] = [];

    const laneSpread = Math.min(0.65, safeHalfGap * 0.48);
    const subOffsets: Array<[number, number, number]> = [
      [-laneSpread, -0.55, -lengthM * 0.24],
      [0.0, 0.25, 0.0],
      [laneSpread, 1.05, lengthM * 0.24],
    ];

    for (let k = 0; k < subCount; k++) {
      const [ox, oy, oz] = subOffsets[k];
      const baseV = k * vertsPerSub;
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const z = (t - 0.5) * lengthM + oz;
        const envelope = Math.sin(t * Math.PI); // Smooth tapered nose & tail
        const halfW = widthMax * (0.20 + 0.80 * envelope);
        const waveX = ox + Math.sin(t * Math.PI * 2.0 + k * 1.4) * waveAmpM;
        const waveY = oy + Math.cos(t * Math.PI * 1.5 + k * 0.9) * 0.12;

        const idxL = baseV + i * 2;
        const idxR = baseV + i * 2 + 1;

        positions[idxL * 3 + 0] = waveX - halfW;
        positions[idxL * 3 + 1] = waveY;
        positions[idxL * 3 + 2] = z;

        positions[idxR * 3 + 0] = waveX + halfW;
        positions[idxR * 3 + 1] = waveY;
        positions[idxR * 3 + 2] = z;

        // Matte Seal Blue / Soft architectural air tint (0 neon glow)
        const cVal = 0.85 + 0.15 * envelope;
        colors[idxL * 3 + 0] = 0.83 * cVal;
        colors[idxL * 3 + 1] = 0.94 * cVal;
        colors[idxL * 3 + 2] = 0.99 * cVal;

        colors[idxR * 3 + 0] = 0.83 * cVal;
        colors[idxR * 3 + 1] = 0.94 * cVal;
        colors[idxR * 3 + 2] = 0.99 * cVal;

        if (i < segs) {
          indices.push(idxL, idxR, idxL + 2);
          indices.push(idxR, idxR + 2, idxL + 2);
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  private buildStreamlineMeshes(): void {
    const strandsPerCorridor = 1;
    for (let ci = 0; ci < this.corridors.length; ci++) {
      const c = this.corridors[ci];
      const yaw = Math.atan2(c.axisDir.x, c.axisDir.z);
      const safeHalfGap = Math.max(0.12, c.gapWidthM * 0.5 - 0.52);
      const waveAmp = Math.min(0.16, safeHalfGap * 0.35);
      for (let s = 0; s < strandsPerCorridor; s++) {
        const ribbonLen = Math.max(4.2, Math.min(8.2, c.lengthM * 0.36));
        const geo = this.createStreamlineRibbonGeometry(ribbonLen, waveAmp, safeHalfGap);
        const mat = new THREE.MeshBasicMaterial({
          color: 0xdbf2fc,
          vertexColors: true,
          transparent: true,
          opacity: 0.34,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.name = `VenturiStreamline_${ci}_${s}`;
        mesh.rotation.y = yaw;
        mesh.renderOrder = 5;
        mesh.userData.isNoCollision = true;
        mesh.userData.excludeFromGTAO = true;
        this.streamlineGroup.add(mesh);

        const laneOffset = 0;
        const heightOffset = 2.15 + (ci % 3) * 0.55;

        this.strands.push({
          corridorIdx: ci,
          laneOffset,
          heightOffset,
          phase: ci * 0.19,
          speedMul: 0.92 + (ci % 3) * 0.14,
          mesh,
          baseMaterial: mat,
        });
      }
    }
  }

  private seedDriftingLeaves(): void {
    if (this.corridors.length === 0) return;
    const targetLeaves = Math.min(VenturiWindCorridorSystem.MAX_LEAVES, this.corridors.length * 8);
    for (let i = 0; i < targetLeaves; i++) {
      const corridorIdx = i % this.corridors.length;
      const seed = (i * 37 + 13) % 100 / 100;
      const seed2 = (i * 71 + 29) % 100 / 100;
      this.leaves.push({
        corridorIdx,
        progress: seed,
        lateral: (seed2 - 0.5) * 2.0,
        height: 0.55 + seed * 3.8,
        spinPhase: seed * Math.PI * 2,
        spinSpeed: 2.8 + seed2 * 4.5,
        scale: 0.85 + seed2 * 0.65,
        colorIdx: i % LEAF_PALETTE_HEX.length,
      });
    }
    for (let i = 0; i < this.leaves.length; i++) {
      this._color.setHex(LEAF_PALETTE_HEX[this.leaves[i].colorIdx]);
      this.leafMesh.setColorAt(i, this._color);
    }
    if (this.leafMesh.instanceColor) {
      this.leafMesh.instanceColor.needsUpdate = true;
    }
  }

  /**
   * Returns localized Venturi amplification factor (>= 1.0) at a world position.
   */
  public getVenturiMultiplierAt(worldX: number, worldZ: number): number {
    let best = 1.0;
    for (let i = 0; i < this.corridors.length; i++) {
      const c = this.corridors[i];
      const dx = worldX - c.center.x;
      const dz = worldZ - c.center.z;
      const along = Math.abs(dx * c.axisDir.x + dz * c.axisDir.z);
      const across = Math.abs(dx * c.crossDir.x + dz * c.crossDir.z);
      const halfL = c.lengthM * 0.5 + 4.0;
      const halfW = c.gapWidthM * 0.5 + 3.0;
      if (along <= halfL && across <= halfW) {
        const falloff =
          (1.0 - THREE.MathUtils.clamp(along / halfL, 0, 1) * 0.45) *
          (1.0 - THREE.MathUtils.clamp(across / halfW, 0, 1) * 0.45);
        const eff = 1.0 + (c.venturiMultiplier - 1.0) * falloff;
        if (eff > best) best = eff;
      }
    }
    return Number(best.toFixed(2));
  }

  /**
   * Returns effective wind speed (m/s) at world position including Venturi canyon speedup.
   */
  public getWindSpeedAt(worldX: number, worldZ: number, baseWindMs: number = 3.2): number {
    return Number((baseWindMs * this.getVenturiMultiplierAt(worldX, worldZ)).toFixed(2));
  }

  /**
   * Returns WindShader global/camera-proximate sway multiplier coupled to nearby Venturi canyons.
   */
  public getCoupledWindShaderStrength(baseWeatherWindStrength: number, focusPos?: THREE.Vector3 | null): number {
    if (this.corridors.length === 0) return baseWeatherWindStrength;
    const localMul = focusPos
      ? this.getVenturiMultiplierAt(focusPos.x, focusPos.z)
      : 1.0 + (this.lastPeakMultiplier - 1.0) * 0.35;
    const boost = THREE.MathUtils.clamp(baseWeatherWindStrength * (0.75 + 0.25 * localMul), 0.2, 3.8);
    return Number(boost.toFixed(3));
  }

  public getCorridors(): ReadonlyArray<VenturiCorridor> {
    return this.corridors;
  }

  public getTelemetry(): {
    corridorCount: number;
    peakVenturiMultiplier: number;
    activeStreamlines: number;
    activeDriftingLeaves: number;
  } {
    const activeStreamlines = this.isHiddenFor2D
      ? 0
      : this.strands.filter((s) => s.mesh.visible).length;
    return {
      corridorCount: this.corridors.length,
      peakVenturiMultiplier: this.lastPeakMultiplier,
      activeStreamlines,
      activeDriftingLeaves: this.isHiddenFor2D ? 0 : this.leafMesh.count,
    };
  }

  public update(dtSec: number, baseWindStrength: number, cameraPos?: THREE.Vector3): void {
    const dt = Math.max(0, Math.min(0.08, dtSec));
    if (dt <= 0 || this.corridors.length === 0 || this.isHiddenFor2D) {
      if (this.isHiddenFor2D) this.rootGroup.visible = false;
      return;
    }

    this.rootGroup.visible = true;
    this.simTime += dt;
    const windSpeedFactor = Math.max(0.55, baseWindStrength);

    const qualityStrandStep = this.quality === 'low' ? 2 : 1;
    const maxVisibleLeaves =
      this.quality === 'low'
        ? Math.min(this.leaves.length, 24)
        : this.quality === 'medium'
          ? Math.min(this.leaves.length, 52)
          : this.leaves.length;

    // 1. Animate translucent 3D wind streamlines along each Venturi canyon axis
    for (let i = 0; i < this.strands.length; i++) {
      const s = this.strands[i];
      if (i % qualityStrandStep !== 0) {
        s.mesh.visible = false;
        continue;
      }
      const c = this.corridors[s.corridorIdx];
      if (!c) {
        s.mesh.visible = false;
        continue;
      }

      // Distance culling for crisp performance while visible in both 1:1 and close/mid Orbit
      if (cameraPos && cameraPos.distanceToSquared(c.center) > 190 * 190) {
        s.mesh.visible = false;
        continue;
      }

      s.mesh.visible = true;
      const cycle = (s.phase + this.simTime * 0.24 * c.venturiMultiplier * windSpeedFactor * s.speedMul) % 1.0;
      const along = (cycle - 0.5) * c.lengthM;
      const safeHalfGap = Math.max(0.12, c.gapWidthM * 0.5 - 0.45);
      const gustWave = Math.sin(this.simTime * 2.8 + s.phase * 12.0) * Math.min(0.18, safeHalfGap * 0.25);
      const clampedCross = THREE.MathUtils.clamp(s.laneOffset + gustWave, -safeHalfGap, safeHalfGap);

      s.mesh.position.set(
        c.center.x + c.axisDir.x * along + c.crossDir.x * clampedCross,
        c.center.y + s.heightOffset + Math.sin(cycle * Math.PI * 2.0 + s.phase * 6.0) * 0.28,
        c.center.z + c.axisDir.z * along + c.crossDir.z * clampedCross
      );

      // Soft opacity fade at entry & exit of canyon + boost with wind intensity
      const edgeFade = Math.sin(cycle * Math.PI);
      s.baseMaterial.opacity = THREE.MathUtils.clamp(
        edgeFade * (0.18 + (c.venturiMultiplier - 1.0) * 0.16) * Math.min(1.4, windSpeedFactor),
        0.04,
        0.48
      );
    }

    // 2. Animate swirling drifting leaf particles inside Venturi corridors
    let leafCount = 0;
    for (let i = 0; i < maxVisibleLeaves; i++) {
      const leaf = this.leaves[i];
      const c = this.corridors[leaf.corridorIdx];
      if (!c) continue;
      if (cameraPos && cameraPos.distanceToSquared(c.center) > 150 * 150) continue;

      leaf.progress = (leaf.progress + dt * 0.16 * c.venturiMultiplier * windSpeedFactor) % 1.0;
      leaf.spinPhase += dt * leaf.spinSpeed * (0.8 + 0.3 * c.venturiMultiplier);

      const along = (leaf.progress - 0.5) * c.lengthM;
      const leafHalfGap = Math.max(0.16, c.gapWidthM * 0.5 - 0.35);
      const rawAcross = leaf.lateral * Math.min(2.8, leafHalfGap * 0.85) + Math.sin(leaf.spinPhase * 0.55) * Math.min(0.32, leafHalfGap * 0.35);
      const across = THREE.MathUtils.clamp(rawAcross, -leafHalfGap, leafHalfGap);
      const yBob = leaf.height + Math.sin(leaf.spinPhase * 0.72 + i) * 0.65;

      this._pos.set(
        c.center.x + c.axisDir.x * along + c.crossDir.x * across,
        c.center.y + Math.max(0.28, yBob),
        c.center.z + c.axisDir.z * along + c.crossDir.z * across
      );
      this._euler.set(
        Math.sin(leaf.spinPhase) * 0.95,
        leaf.spinPhase * 1.15,
        Math.cos(leaf.spinPhase * 0.8) * 0.85,
        'YXZ'
      );
      this._quat.setFromEuler(this._euler);
      const fadeScale = leaf.scale * (0.35 + 0.65 * Math.sin(leaf.progress * Math.PI));
      this._scale.setScalar(fadeScale);
      this._mat.compose(this._pos, this._quat, this._scale);
      this.leafMesh.setMatrixAt(leafCount++, this._mat);
    }

    this.leafMesh.count = leafCount;
    this.leafMesh.visible = leafCount > 0;
    if (leafCount > 0) {
      this.leafMesh.instanceMatrix.needsUpdate = true;
    }
  }

  public clear(): void {
    this.clearStreamlineMeshes();
    this.corridors = [];
    this.leaves = [];
    this.leafMesh.count = 0;
    this.rootGroup.visible = false;
  }

  public dispose(): void {
    this.clear();
    if (this.rootGroup.parent) this.rootGroup.parent.remove(this.rootGroup);
    this.leafGeo.dispose();
    this.leafMat.dispose();
  }
}
