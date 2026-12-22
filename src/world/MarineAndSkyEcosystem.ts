import * as THREE from 'three';
import type { Terrain } from './Terrain';
import type { RiverManager } from './RiverManager';

export type MarineVesselKind = 'wooden_boat' | 'tourist_ferry';
export type BirdFlockKind = 'coastal' | 'urban';

export interface MarineVesselAgent {
  id: number;
  kind: MarineVesselKind;
  routeIndex: number;
  t: number; // 0..1 along closed or ping-pong water route
  direction: 1 | -1;
  closedLoop: boolean;
  speedMps: number;
  lengthM: number;
  bobPhase: number;
  position: THREE.Vector3;
  headingYaw: number;
}

export interface SkyBirdAgent {
  id: number;
  kind: BirdFlockKind;
  flockCenter: THREE.Vector3;
  orbitRadiusX: number;
  orbitRadiusZ: number;
  altitudeY: number;
  angularSpeed: number;
  angle: number;
  flapFreq: number;
  flapPhase: number;
  scale: number;
  position: THREE.Vector3;
  headingYaw: number;
  currentWingAngleRad: number;
}

export interface SurfFoamStrip {
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
  yaw: number;
  lengthM: number;
  wavePhase: number;
}

export interface MarineAndSkySnapshot {
  worldSizeM: number;
  boatCount: number;
  woodenBoatCount: number;
  touristFerryCount: number;
  dockCount: number;
  birdCount: number;
  coastalBirdCount: number;
  urbanBirdCount: number;
  surfFoamStripCount: number;
  navigableRouteCount: number;
}

interface WaterRouteCurve {
  curve: THREE.CatmullRomCurve3;
  lengthM: number;
  closed: boolean;
  isRiver: boolean;
  widthM: number;
}

function detHash(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

/**
 * MarineAndSkyEcosystem — Arscity v8.0 Gate 9 (Living Water & Sky Ecosystem for 2000m Scale)
 *
 * Delivers high-performance GPU-instanced living water and sky ambiance scaling from 400m to 2000m:
 * - GPU-instanced wooden Nusantara riverboats & tourist ferries cruising rivers, coasts, and straits
 *   with animated soft V-wakes
 * - Automatic timber waterfront docks/piers along riverbanks & coastal shorelines
 * - GPU-instanced coastal & urban bird flocks with real animated wing-flap articulation
 * - Animated shoreline surf foam surging gently along sandy coasts
 */
export class MarineAndSkyEcosystem {
  private scene: THREE.Scene;
  public readonly rootGroup: THREE.Group;
  public readonly docksGroup: THREE.Group;

  public enabled: boolean = true;
  public worldSizeM: number = 400;
  public vessels: MarineVesselAgent[] = [];
  public birds: SkyBirdAgent[] = [];
  public surfStrips: SurfFoamStrip[] = [];
  public dockPositions: THREE.Vector3[] = [];
  private waterRoutes: WaterRouteCurve[] = [];

  private simClockS: number = 0;

  // Shared GPU geometries & materials (zero per-frame allocations)
  private readonly boatHullGeo: THREE.BufferGeometry;
  private readonly boatCabinGeo: THREE.BufferGeometry;
  private readonly boatWakeGeo: THREE.BufferGeometry;
  private readonly birdBodyGeo: THREE.BufferGeometry;
  private readonly birdLeftWingGeo: THREE.BufferGeometry;
  private readonly birdRightWingGeo: THREE.BufferGeometry;
  private readonly surfFoamGeo: THREE.BufferGeometry;

  private readonly boatHullMat: THREE.MeshStandardMaterial;
  private readonly boatCabinMat: THREE.MeshStandardMaterial;
  private readonly boatWakeMat: THREE.MeshBasicMaterial;
  private readonly birdBodyMat: THREE.MeshStandardMaterial;
  private readonly birdWingMat: THREE.MeshStandardMaterial;
  private readonly surfFoamMat: THREE.MeshBasicMaterial;
  private readonly dockWoodMat: THREE.MeshStandardMaterial;
  private readonly dockPilingMat: THREE.MeshStandardMaterial;
  private readonly dockLanternMat: THREE.MeshStandardMaterial;

  public boatHullMesh: THREE.InstancedMesh | null = null;
  public boatCabinMesh: THREE.InstancedMesh | null = null;
  public boatWakeMesh: THREE.InstancedMesh | null = null;
  public birdBodyMesh: THREE.InstancedMesh | null = null;
  public birdLeftWingMesh: THREE.InstancedMesh | null = null;
  public birdRightWingMesh: THREE.InstancedMesh | null = null;
  public surfFoamMesh: THREE.InstancedMesh | null = null;

  private readonly _pos = new THREE.Vector3();
  private readonly _posAhead = new THREE.Vector3();
  private readonly _scale = new THREE.Vector3();
  private readonly _euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly _quat = new THREE.Quaternion();
  private readonly _wingQuat = new THREE.Quaternion();
  private readonly _localQuat = new THREE.Quaternion();
  private readonly _mat = new THREE.Matrix4();
  private readonly _color = new THREE.Color();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'MarineAndSkyEcosystemGroup';

    this.docksGroup = new THREE.Group();
    this.docksGroup.name = 'WaterfrontDocksGroup';
    this.rootGroup.add(this.docksGroup);
    this.scene.add(this.rootGroup);

    // Tapered boat hull + cabin + V-wake plane
    const hull = new THREE.BoxGeometry(1.0, 0.42, 3.2);
    hull.translate(0, 0.14, 0);
    this.boatHullGeo = hull;

    const cabin = new THREE.BoxGeometry(0.76, 0.46, 1.65);
    cabin.translate(0, 0.56, -0.15);
    this.boatCabinGeo = cabin;

    const wake = new THREE.PlaneGeometry(1.6, 4.4);
    wake.rotateX(-Math.PI * 0.5);
    wake.translate(0, 0.03, -3.1);
    this.boatWakeGeo = wake;

    // Articulated bird torso + separate left/right wings pivoted at wing root (X = 0)
    const body = new THREE.ConeGeometry(0.11, 0.52, 5);
    body.rotateX(Math.PI * 0.5);
    this.birdBodyGeo = body;

    const leftWing = new THREE.BoxGeometry(0.62, 0.03, 0.22);
    leftWing.translate(-0.31, 0, 0);
    this.birdLeftWingGeo = leftWing;

    const rightWing = new THREE.BoxGeometry(0.62, 0.03, 0.22);
    rightWing.translate(0.31, 0, 0);
    this.birdRightWingGeo = rightWing;

    const surf = new THREE.PlaneGeometry(1.0, 1.0);
    surf.rotateX(-Math.PI * 0.5);
    this.surfFoamGeo = surf;

    this.boatHullMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.72, metalness: 0.06 });
    this.boatCabinMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.04 });
    this.boatWakeMat = new THREE.MeshBasicMaterial({
      color: 0xe6f6ff,
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.birdBodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0.0 });
    this.birdWingMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0.0 });
    this.surfFoamMat = new THREE.MeshBasicMaterial({
      color: 0xf0f9ff,
      transparent: true,
      opacity: 0.54,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.dockWoodMat = new THREE.MeshStandardMaterial({ color: 0x8b6239, roughness: 0.88, metalness: 0.0 });
    this.dockPilingMat = new THREE.MeshStandardMaterial({ color: 0x0a2e5b, roughness: 0.78, metalness: 0.1 });
    this.dockLanternMat = new THREE.MeshStandardMaterial({
      color: 0xffd599,
      emissive: new THREE.Color(0xffca7a),
      emissiveIntensity: 0.9,
      roughness: 0.35,
    });
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.rootGroup.visible = enabled;
  }

  private clearInstancedAndDocks(): void {
    const meshes = [
      this.boatHullMesh,
      this.boatCabinMesh,
      this.boatWakeMesh,
      this.birdBodyMesh,
      this.birdLeftWingMesh,
      this.birdRightWingMesh,
      this.surfFoamMesh,
    ];
    for (const m of meshes) {
      if (m) {
        this.rootGroup.remove(m);
        m.dispose();
      }
    }
    this.boatHullMesh = null;
    this.boatCabinMesh = null;
    this.boatWakeMesh = null;
    this.birdBodyMesh = null;
    this.birdLeftWingMesh = null;
    this.birdRightWingMesh = null;
    this.surfFoamMesh = null;

    while (this.docksGroup.children.length > 0) {
      const child = this.docksGroup.children[0];
      this.docksGroup.remove(child);
      child.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          (obj as THREE.Mesh).geometry?.dispose();
        }
      });
    }
    this.vessels = [];
    this.birds = [];
    this.surfStrips = [];
    this.dockPositions = [];
    this.waterRoutes = [];
  }

  private buildWaterfrontDockMesh(
    idx: number,
    pos: THREE.Vector3,
    outwardYaw: number
  ): THREE.Group {
    const dock = new THREE.Group();
    dock.name = `WaterfrontDock_${idx + 1}`;
    dock.position.set(pos.x, -0.15, pos.z);
    dock.rotation.y = outwardYaw;

    // Main timber pier walkway extending 6.5m over water
    const deck = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.20, 6.8), this.dockWoodMat);
    deck.position.set(0, 0.28, 3.0);
    dock.castShadow = true;
    deck.receiveShadow = true;
    dock.matrixAutoUpdate = false;
    deck.updateMatrix();
    dock.updateMatrixWorld(true);
    dock.add(deck);

    // T-head mooring platform
    const head = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.22, 2.2), this.dockWoodMat);
    head.position.set(0, 0.28, 6.2);
    head.castShadow = true;
    head.receiveShadow = true;
    head.matrixAutoUpdate = false;
    head.updateMatrix();
    head.updateMatrixWorld(true);
    dock.add(head);

    // Submerged timber/navy pilings + bollard posts
    const pilingGeo = new THREE.CylinderGeometry(0.14, 0.16, 2.2, 8);
    const pilingOffsets: Array<[number, number]> = [
      [-1.1, 1.2], [1.1, 1.2],
      [-1.1, 4.2], [1.1, 4.2],
      [-2.4, 6.2], [2.4, 6.2],
    ];
    for (const [px, pz] of pilingOffsets) {
      const piling = new THREE.Mesh(pilingGeo, this.dockPilingMat);
      piling.position.set(px, -0.35, pz);
      piling.matrixAutoUpdate = false;
      piling.updateMatrix();
      piling.updateMatrixWorld(true);
      dock.add(piling);
    }

    // Warm pier navigation lantern at tip
    const lanternPost = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 1.8, 6), this.dockPilingMat);
    lanternPost.position.set(2.35, 1.2, 6.8);
    lanternPost.matrixAutoUpdate = false;
    lanternPost.updateMatrix();
    lanternPost.updateMatrixWorld(true);
    dock.add(lanternPost);

    const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), this.dockLanternMat);
    lantern.position.set(2.35, 2.15, 6.8);
    lantern.matrixAutoUpdate = false;
    lantern.updateMatrix();
    lantern.updateMatrixWorld(true);
    dock.add(lantern);

    dock.matrixAutoUpdate = false;
    dock.updateMatrix();
    dock.updateMatrixWorld(true);
    return dock;
  }

  /**
   * Rebuilds vessels, waterfront docks, coastal surf foam, and soaring bird flocks
   * automatically adapting to any world size from 400m to 2000m.
   */
  public rebuildFromWorld(
    terrain?: Terrain | null,
    riverManager?: RiverManager | null
  ): MarineAndSkySnapshot {
    this.clearInstancedAndDocks();
    this.worldSizeM = terrain?.size ?? 400;
    const scaleFactor = THREE.MathUtils.clamp(this.worldSizeM / 400, 1.0, 5.0);

    // 1. Collect navigable river routes from RiverManager
    const riverRoutes = riverManager?.getNavigableWaterRoutes?.() ?? [];
    for (const r of riverRoutes) {
      if (r.points.length >= 2) {
        const curve = new THREE.CatmullRomCurve3(r.points, false);
        this.waterRoutes.push({
          curve,
          lengthM: Math.max(20, r.length),
          closed: false,
          isRiver: true,
          widthM: r.width,
        });
      }
    }

    // 2. Collect coastal shoreline points & open-water strait routes from Terrain
    const waterScan = terrain?.sampleWaterAndShorelineZones?.() ?? {
      shorelinePoints: [],
      openWaterPaths: [],
      hasCoastOrStrait: false,
      waterCellRatio: 0,
    };

    for (const loopPts of waterScan.openWaterPaths) {
      if (loopPts.length >= 3) {
        // Only close the shipping loop if the closing chord (last -> first) stays strictly over water
        let canCloseLoop = false;
        if (terrain) {
          const first = loopPts[0];
          const last = loopPts[loopPts.length - 1];
          const closeDist = first.distanceTo(last);
          if (closeDist <= Math.max(180, this.worldSizeM * 0.30)) {
            canCloseLoop = true;
            for (let c = 1; c < 6; c++) {
              const u = c / 6;
              const mx = last.x + (first.x - last.x) * u;
              const mz = last.z + (first.z - last.z) * u;
              if (terrain.getHeightAt(mx, mz) >= -0.45) {
                canCloseLoop = false;
                break;
              }
            }
          }
        }
        const curve = new THREE.CatmullRomCurve3(loopPts, canCloseLoop);
        this.waterRoutes.push({
          curve,
          lengthM: Math.max(40, curve.getLength()),
          closed: canCloseLoop,
          isRiver: false,
          widthM: 40,
        });
      }
    }

    // 3. Build automatic waterfront docks/piers along riverbanks & sandy shorelines
    const dockCandidates: Array<{ pos: THREE.Vector3; yaw: number }> = [];
    for (const r of riverRoutes) {
      if (r.points.length >= 3) {
        const midIdx = Math.floor(r.points.length * 0.5);
        const pMid = r.points[midIdx];
        const pNext = r.points[Math.min(r.points.length - 1, midIdx + 1)];
        const tx = pNext.x - pMid.x;
        const tz = pNext.z - pMid.z;
        const tLen = Math.hypot(tx, tz) || 1;
        const nx = -tz / tLen;
        const nz = tx / tLen;
        const bankDist = r.width * 0.5 + 0.8;
        dockCandidates.push({
          pos: new THREE.Vector3(pMid.x + nx * bankDist, -0.2, pMid.z + nz * bankDist),
          yaw: Math.atan2(-nx, -nz),
        });
      }
    }
    const maxCoastalDocks = Math.min(8, Math.max(2, Math.round(scaleFactor * 2)));
    if (waterScan.shorelinePoints.length > 0) {
      const stride = Math.max(1, Math.floor(waterScan.shorelinePoints.length / maxCoastalDocks));
      for (let i = 0; i < waterScan.shorelinePoints.length && dockCandidates.length < maxCoastalDocks + 4; i += stride) {
        const sp = waterScan.shorelinePoints[i];
        const candPos = new THREE.Vector3(sp.x, -0.2, sp.z);
        const tooClose = dockCandidates.some((d) => d.pos.distanceToSquared(candPos) < 55 * 55);
        if (!tooClose) {
          dockCandidates.push({
            pos: candPos,
            yaw: Math.atan2(sp.nx, sp.nz),
          });
        }
      }
    }
    for (let i = 0; i < dockCandidates.length; i++) {
      const dc = dockCandidates[i];
      this.dockPositions.push(dc.pos.clone());
      this.docksGroup.add(this.buildWaterfrontDockMesh(i, dc.pos, dc.yaw));
    }

    // 4. Spawn GPU-instanced Wooden Boats & Tourist Ferries along navigable routes
    let vesselId = 1;
    for (let rIdx = 0; rIdx < this.waterRoutes.length; rIdx++) {
      const route = this.waterRoutes[rIdx];
      const vesselsOnRoute = route.isRiver
        ? Math.max(1, Math.min(5, Math.ceil(route.lengthM / 110)))
        : Math.max(3, Math.min(14, Math.ceil((route.lengthM / 140) * Math.sqrt(scaleFactor))));

      for (let v = 0; v < vesselsOnRoute && this.vessels.length < 36; v++) {
        const isFerry = !route.isRiver || (route.widthM >= 18 && v % 2 === 1);
        const kind: MarineVesselKind = isFerry ? 'tourist_ferry' : 'wooden_boat';
        this.vessels.push({
          id: vesselId++,
          kind,
          routeIndex: rIdx,
          t: (v + 0.3) / vesselsOnRoute,
          direction: v % 2 === 0 ? 1 : -1,
          closedLoop: route.closed,
          speedMps: isFerry ? 5.6 + (v % 3) * 0.7 : 3.4 + (v % 3) * 0.5,
          lengthM: isFerry ? 8.8 : 4.8,
          bobPhase: v * 1.37 + rIdx * 2.1,
          position: new THREE.Vector3(),
          headingYaw: 0,
        });
      }
    }

    if (this.vessels.length > 0) {
      const count = this.vessels.length;
      this.boatHullMesh = new THREE.InstancedMesh(this.boatHullGeo, this.boatHullMat, count);
      this.boatCabinMesh = new THREE.InstancedMesh(this.boatCabinGeo, this.boatCabinMat, count);
      this.boatWakeMesh = new THREE.InstancedMesh(this.boatWakeGeo, this.boatWakeMat, count);
      this.boatHullMesh.name = 'MarineBoatsHullInstanced';
      this.boatCabinMesh.name = 'MarineBoatsCabinInstanced';
      this.boatWakeMesh.name = 'MarineBoatsWakeInstanced';
      this.boatHullMesh.frustumCulled = false;
      this.boatCabinMesh.frustumCulled = false;
      this.boatWakeMesh.frustumCulled = false;
      this.boatWakeMesh.renderOrder = 2;

      for (let i = 0; i < count; i++) {
        const v = this.vessels[i];
        if (v.kind === 'tourist_ferry') {
          this._color.setHex(0x0a2e5b); // Navy Ferry Hull
          this.boatHullMesh.setColorAt(i, this._color);
          this._color.setHex(i % 2 === 0 ? 0xd3effa : 0xfc8296); // Matte Pastel Seal Blue / Crimson Pink Ferry Cabin
          this.boatCabinMesh.setColorAt(i, this._color);
        } else {
          this._color.setHex(0x8b5a2b); // Traditional Nusantara Wooden Boat Hull
          this.boatHullMesh.setColorAt(i, this._color);
          this._color.setHex(0xf8fafc); // Cream timber canopy
          this.boatCabinMesh.setColorAt(i, this._color);
        }
      }
      if (this.boatHullMesh.instanceColor) this.boatHullMesh.instanceColor.needsUpdate = true;
      if (this.boatCabinMesh.instanceColor) this.boatCabinMesh.instanceColor.needsUpdate = true;
      this.rootGroup.add(this.boatHullMesh, this.boatCabinMesh, this.boatWakeMesh);
    }

    // 5. Build GPU-instanced Animated Shoreline Surf Foam along sandy coasts
    const maxSurf = Math.min(180, waterScan.shorelinePoints.length);
    for (let i = 0; i < maxSurf; i++) {
      const sp = waterScan.shorelinePoints[i];
      this.surfStrips.push({
        x: sp.x + sp.nx * 1.4,
        y: -0.39,
        z: sp.z + sp.nz * 1.4,
        nx: sp.nx,
        nz: sp.nz,
        yaw: Math.atan2(sp.nx, sp.nz),
        lengthM: 10.5 + detHash(i * 13 + 5) * 8.0,
        wavePhase: detHash(i * 19 + 3) * Math.PI * 2,
      });
    }
    if (this.surfStrips.length > 0) {
      this.surfFoamMesh = new THREE.InstancedMesh(this.surfFoamGeo, this.surfFoamMat, this.surfStrips.length);
      this.surfFoamMesh.name = 'ShorelineSurfFoamInstanced';
      this.surfFoamMesh.frustumCulled = false;
      this.surfFoamMesh.renderOrder = 2;
      this.rootGroup.add(this.surfFoamMesh);
    }

    // 6. Spawn GPU-instanced Coastal & Urban Bird Flocks scaled cleanly to 400m..2000m world bounds
    const totalBirds = Math.min(72, Math.max(18, Math.round(14 + scaleFactor * 11)));
    const halfSpan = this.worldSizeM * 0.36;
    const flockCount = Math.max(3, Math.min(7, Math.round(2 + scaleFactor)));
    let birdId = 1;

    for (let f = 0; f < flockCount; f++) {
      const isCoastalFlock = (waterScan.hasCoastOrStrait || this.waterRoutes.length > 0) && f % 2 === 0;
      let cx = (detHash(f * 31 + 7) - 0.5) * 2 * halfSpan;
      let cz = (detHash(f * 47 + 11) - 0.5) * 2 * halfSpan;
      if (isCoastalFlock && waterScan.shorelinePoints.length > 0) {
        const sp = waterScan.shorelinePoints[(f * 7) % waterScan.shorelinePoints.length];
        cx = sp.x + sp.nx * 25;
        cz = sp.z + sp.nz * 25;
      }
      const center = new THREE.Vector3(cx, 0, cz);
      const birdsInFlock = Math.max(4, Math.floor(totalBirds / flockCount));
      const baseAlt = isCoastalFlock ? 22 + f * 3.5 : 32 + f * 4.0;

      for (let b = 0; b < birdsInFlock && this.birds.length < totalBirds; b++) {
        this.birds.push({
          id: birdId++,
          kind: isCoastalFlock ? 'coastal' : 'urban',
          flockCenter: center.clone(),
          orbitRadiusX: (isCoastalFlock ? 42 : 34) * Math.sqrt(scaleFactor) + detHash(birdId * 13) * 24,
          orbitRadiusZ: (isCoastalFlock ? 30 : 28) * Math.sqrt(scaleFactor) + detHash(birdId * 17) * 22,
          altitudeY: baseAlt + (detHash(birdId * 23) - 0.5) * 8.0,
          angularSpeed: (0.14 + detHash(birdId * 29) * 0.08) * (f % 2 === 0 ? 1 : -1),
          angle: (b / birdsInFlock) * Math.PI * 2 + detHash(birdId * 7) * 0.6,
          flapFreq: isCoastalFlock ? 5.2 + detHash(birdId * 37) * 1.6 : 7.4 + detHash(birdId * 41) * 2.0,
          flapPhase: detHash(birdId * 53) * Math.PI * 2,
          scale: isCoastalFlock ? 1.25 : 0.92,
          position: new THREE.Vector3(),
          headingYaw: 0,
          currentWingAngleRad: 0,
        });
      }
    }

    if (this.birds.length > 0) {
      const bCount = this.birds.length;
      this.birdBodyMesh = new THREE.InstancedMesh(this.birdBodyGeo, this.birdBodyMat, bCount);
      this.birdLeftWingMesh = new THREE.InstancedMesh(this.birdLeftWingGeo, this.birdWingMat, bCount);
      this.birdRightWingMesh = new THREE.InstancedMesh(this.birdRightWingGeo, this.birdWingMat, bCount);
      this.birdBodyMesh.name = 'SkyBirdsBodyInstanced';
      this.birdLeftWingMesh.name = 'SkyBirdsLeftWingInstanced';
      this.birdRightWingMesh.name = 'SkyBirdsRightWingInstanced';
      this.birdBodyMesh.frustumCulled = false;
      this.birdLeftWingMesh.frustumCulled = false;
      this.birdRightWingMesh.frustumCulled = false;

      for (let i = 0; i < bCount; i++) {
        const bird = this.birds[i];
        const bodyHex = bird.kind === 'coastal' ? 0xf8fafc : 0x475569;
        const wingHex = bird.kind === 'coastal' ? 0xd3effa : 0x64748b;
        this._color.setHex(bodyHex);
        this.birdBodyMesh.setColorAt(i, this._color);
        this._color.setHex(wingHex);
        this.birdLeftWingMesh.setColorAt(i, this._color);
        this.birdRightWingMesh.setColorAt(i, this._color);
      }
      if (this.birdBodyMesh.instanceColor) this.birdBodyMesh.instanceColor.needsUpdate = true;
      if (this.birdLeftWingMesh.instanceColor) this.birdLeftWingMesh.instanceColor.needsUpdate = true;
      if (this.birdRightWingMesh.instanceColor) this.birdRightWingMesh.instanceColor.needsUpdate = true;
      this.rootGroup.add(this.birdBodyMesh, this.birdLeftWingMesh, this.birdRightWingMesh);
    }

    this.update(0.016);
    return this.getSnapshot();
  }

  public update(deltaTime: number): void {
    if (!this.enabled) return;
    const dt = Math.min(Math.max(deltaTime, 0), 0.1);
    this.simClockS += dt;

    // 1. Update GPU-instanced boats, ferries & soft wakes
    if (this.boatHullMesh && this.boatCabinMesh && this.boatWakeMesh && this.vessels.length > 0) {
      for (let i = 0; i < this.vessels.length; i++) {
        const v = this.vessels[i];
        const route = this.waterRoutes[v.routeIndex];
        if (!route) continue;

        const dT = (v.speedMps * dt) / Math.max(15, route.lengthM);
        v.t += dT * v.direction;
        if (v.closedLoop) {
          v.t = ((v.t % 1) + 1) % 1;
        } else {
          if (v.t >= 0.96) {
            v.t = 0.96;
            v.direction = -1;
          } else if (v.t <= 0.04) {
            v.t = 0.04;
            v.direction = 1;
          }
        }

        const tAhead = v.closedLoop
          ? (((v.t + 0.015 * v.direction) % 1) + 1) % 1
          : THREE.MathUtils.clamp(v.t + 0.015 * v.direction, 0, 1);
        route.curve.getPoint(v.t, this._pos);
        route.curve.getPoint(tAhead, this._posAhead);

        const dx = this._posAhead.x - this._pos.x;
        const dz = this._posAhead.z - this._pos.z;
        v.headingYaw = Math.atan2(dx, dz);

        const bobY = -0.42 + Math.sin(this.simClockS * 2.1 + v.bobPhase) * 0.06;
        const roll = Math.sin(this.simClockS * 1.7 + v.bobPhase) * 0.045;
        const pitch = Math.cos(this.simClockS * 2.3 + v.bobPhase) * 0.03;
        v.position.set(this._pos.x, bobY, this._pos.z);

        const sLen = v.lengthM / 3.2;
        const sWid = v.kind === 'tourist_ferry' ? 2.4 : 1.35;
        const sH = v.kind === 'tourist_ferry' ? 2.1 : 1.15;

        this._euler.set(pitch, v.headingYaw, roll, 'YXZ');
        this._quat.setFromEuler(this._euler);
        this._scale.set(sWid, sH, sLen);
        this._mat.compose(v.position, this._quat, this._scale);
        this.boatHullMesh.setMatrixAt(i, this._mat);
        this.boatCabinMesh.setMatrixAt(i, this._mat);

        // Animated trailing soft wake scaled by vessel speed & wave pulse
        const wakePulse = 0.88 + 0.16 * Math.sin(this.simClockS * 3.8 + v.bobPhase);
        this._euler.set(0, v.headingYaw, 0, 'YXZ');
        this._quat.setFromEuler(this._euler);
        this._scale.set(sWid * 1.25 * wakePulse, 1, sLen * 1.25 * wakePulse);
        this._pos.set(v.position.x, -0.40, v.position.z);
        this._mat.compose(this._pos, this._quat, this._scale);
        this.boatWakeMesh.setMatrixAt(i, this._mat);
      }
      this.boatHullMesh.instanceMatrix.needsUpdate = true;
      this.boatCabinMesh.instanceMatrix.needsUpdate = true;
      this.boatWakeMesh.instanceMatrix.needsUpdate = true;
    }

    // 2. Update GPU-instanced shoreline surf foam surge animation
    if (this.surfFoamMesh && this.surfStrips.length > 0) {
      for (let i = 0; i < this.surfStrips.length; i++) {
        const s = this.surfStrips[i];
        const surge = Math.sin(this.simClockS * 1.45 + s.wavePhase);
        const shiftM = surge * 1.35;
        const foamDepthM = 1.65 + (surge * 0.5 + 0.5) * 1.6;
        this._pos.set(s.x - s.nx * shiftM, s.y, s.z - s.nz * shiftM);
        this._euler.set(0, s.yaw, 0, 'YXZ');
        this._quat.setFromEuler(this._euler);
        this._scale.set(s.lengthM, 1, foamDepthM);
        this._mat.compose(this._pos, this._quat, this._scale);
        this.surfFoamMesh.setMatrixAt(i, this._mat);
      }
      this.surfFoamMesh.instanceMatrix.needsUpdate = true;
    }

    // 3. Update GPU-instanced flocks of coastal & urban birds with animated wing-flap
    if (this.birdBodyMesh && this.birdLeftWingMesh && this.birdRightWingMesh && this.birds.length > 0) {
      for (let i = 0; i < this.birds.length; i++) {
        const b = this.birds[i];
        b.angle += b.angularSpeed * dt;
        const x = b.flockCenter.x + Math.cos(b.angle) * b.orbitRadiusX;
        const z = b.flockCenter.z + Math.sin(b.angle) * b.orbitRadiusZ;
        const y = b.altitudeY + Math.sin(this.simClockS * 0.9 + b.flapPhase) * 2.2;

        const vx = -Math.sin(b.angle) * b.orbitRadiusX * b.angularSpeed;
        const vz = Math.cos(b.angle) * b.orbitRadiusZ * b.angularSpeed;
        b.headingYaw = Math.atan2(vx, vz);
        b.position.set(x, y, z);

        // Glide intermittently between active wing-flapping bursts
        const glideEnv = Math.sin(this.simClockS * 0.65 + b.flapPhase) > -0.35 ? 1.0 : 0.12;
        const wingFlapRad = Math.sin(this.simClockS * b.flapFreq + b.flapPhase) * 0.62 * glideEnv;
        b.currentWingAngleRad = wingFlapRad;

        this._euler.set(0, b.headingYaw, b.angularSpeed > 0 ? -0.14 : 0.14, 'YXZ');
        this._quat.setFromEuler(this._euler);
        this._scale.set(b.scale, b.scale, b.scale);

        // Body
        this._mat.compose(b.position, this._quat, this._scale);
        this.birdBodyMesh.setMatrixAt(i, this._mat);

        // Left Wing (roll +wingFlapRad around local Z)
        this._euler.set(0, 0, wingFlapRad);
        this._localQuat.setFromEuler(this._euler);
        this._wingQuat.copy(this._quat).multiply(this._localQuat);
        this._mat.compose(b.position, this._wingQuat, this._scale);
        this.birdLeftWingMesh.setMatrixAt(i, this._mat);

        // Right Wing (roll -wingFlapRad around local Z)
        this._euler.set(0, 0, -wingFlapRad);
        this._localQuat.setFromEuler(this._euler);
        this._wingQuat.copy(this._quat).multiply(this._localQuat);
        this._mat.compose(b.position, this._wingQuat, this._scale);
        this.birdRightWingMesh.setMatrixAt(i, this._mat);
      }
      this.birdBodyMesh.instanceMatrix.needsUpdate = true;
      this.birdLeftWingMesh.instanceMatrix.needsUpdate = true;
      this.birdRightWingMesh.instanceMatrix.needsUpdate = true;
    }
  }

  public getSnapshot(): MarineAndSkySnapshot {
    let woodenBoatCount = 0;
    let touristFerryCount = 0;
    for (const v of this.vessels) {
      if (v.kind === 'wooden_boat') woodenBoatCount++;
      else touristFerryCount++;
    }
    let coastalBirdCount = 0;
    let urbanBirdCount = 0;
    for (const b of this.birds) {
      if (b.kind === 'coastal') coastalBirdCount++;
      else urbanBirdCount++;
    }
    return {
      worldSizeM: this.worldSizeM,
      boatCount: this.vessels.length,
      woodenBoatCount,
      touristFerryCount,
      dockCount: this.dockPositions.length,
      birdCount: this.birds.length,
      coastalBirdCount,
      urbanBirdCount,
      surfFoamStripCount: this.surfStrips.length,
      navigableRouteCount: this.waterRoutes.length,
    };
  }

  public dispose(): void {
    this.clearInstancedAndDocks();
    this.boatHullGeo.dispose();
    this.boatCabinGeo.dispose();
    this.boatWakeGeo.dispose();
    this.birdBodyGeo.dispose();
    this.birdLeftWingGeo.dispose();
    this.birdRightWingGeo.dispose();
    this.surfFoamGeo.dispose();
    this.boatHullMat.dispose();
    this.boatCabinMat.dispose();
    this.boatWakeMat.dispose();
    this.birdBodyMat.dispose();
    this.birdWingMat.dispose();
    this.surfFoamMat.dispose();
    this.dockWoodMat.dispose();
    this.dockPilingMat.dispose();
    this.dockLanternMat.dispose();
    if (this.rootGroup.parent) {
      this.rootGroup.parent.remove(this.rootGroup);
    }
  }
}
