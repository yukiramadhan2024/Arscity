import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import * as fs from 'fs';
import * as path from 'path';
import {
  DrivableVehiclePhysics,
  SkidmarkPool,
  TireSmokePool,
  createStandaloneVehicleVisual,
} from '../src/simulation/DrivableVehicleController';
import { ProceduralVehicleBuilder, VehicleArchetype } from '../src/simulation/ProceduralVehicleBuilder';
import { proceduralAudio } from '../src/audio/ProceduralAudio';
import { RoadManager } from '../src/roads/RoadManager';
import { Terrain } from '../src/world/Terrain';
import { TransitWalkabilitySystem, HALTE_SHELTER_HALF_DEPTH_M, HALTE_SHELTER_HALF_LENGTH_M } from '../src/simulation/TransitWalkabilitySystem';
import { TrafficSignalSystem } from '../src/simulation/TrafficSignalSystem';
import { BuildingCatalogRegistry } from '../src/buildings/BuildingCatalogRegistry';
import { PrefabMeshBuilder } from '../src/buildings/PrefabMeshBuilder';
import { InteriorMeshBuilder } from '../src/buildings/InteriorMeshBuilder';
import { InteriorInteractiveSystem } from '../src/buildings/InteriorInteractiveSystem';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { BuildingInstance } from '../src/buildings/PrefabTypes';
import { FirstPersonController } from '../src/core/engine/FirstPersonController';
import { PaintSurfaceCommand } from '../src/core/commands/CityCommands';
import { CitySerializer } from '../src/io/CitySerializer';
import { AestheticLandscapeBuilder } from '../src/world/AestheticLandscapeBuilder';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';
import { BlenderAssetManager } from '../src/assets/BlenderAssetManager';
import { LotManager } from '../src/zones/LotManager';
import { AmbientTrafficSystem } from '../src/simulation/AmbientTrafficSystem';
import { BrtTransitManager } from '../src/simulation/BrtTransitManager';
import { WasmCoreBridge } from '../src/wasm/WasmCoreBridge';

const OPEN_AIR_ARCHETYPES = new Set([
  'bridge_girder',
  'flyover_viaduct',
  'telecom_tower',
  'monument_obelisk',
  'substation_power',
  'water_clarifier',
  'stadium_arena',
  'transit_canopy',
  'sacred_temple',
  'pendopo_open',
]);

describe('Arscity v7.5 — Complete Visual Audit, Bugfix, & Architectural Overhaul (Items 1–17)', () => {
  // =========================================================================
  // 17a: Scooter Turn/Lean Sign, Continuous Holdable Horn, & Handbrake Drift
  // =========================================================================
  describe('17a. Scooter Turn/Lean Sign, Holdable Horn [G], & Handbrake Drift [Space]', () => {
    const flatEnv = {
      sampleGroundY: () => 0,
      canMoveTo: () => true,
    };

    it('turns scooter LEFT (+yaw) & leans LEFT (-rotation.z) on [A], RIGHT (-yaw) & leans RIGHT (+rotation.z) on [D], and reverses logically on [S+A]/[S+D]', () => {
      const physics = new DrivableVehiclePhysics();
      const visual = createStandaloneVehicleVisual('maxi_scooter', 0x2563eb);

      // Forward + LEFT ([W] + [A] => throttle=1, steer=+1)
      physics.mount({
        kind: 'maxi_scooter',
        colorHex: 0x2563eb,
        position: new THREE.Vector3(0, 0, 0),
        headingYaw: 0,
      });
      for (let i = 0; i < 45; i++) {
        physics.step(0.03, { throttle: 1, brakeReverse: 0, steer: 1, boost: false, handbrake: false }, flatEnv);
      }
      physics.applyToVisual(visual, false);
      expect(physics.headingYaw).toBeGreaterThan(0.25); // Turns LEFT (+Y in right-handed Three.js)
      expect(visual.chassisPivot.rotation.z).toBeLessThan(-0.04); // Leans LEFT into left corner (+X is left, so negative rotation.z tilts +Y toward +X!)

      // Forward + RIGHT ([W] + [D] => throttle=1, steer=-1)
      physics.mount({
        kind: 'maxi_scooter',
        colorHex: 0x2563eb,
        position: new THREE.Vector3(0, 0, 0),
        headingYaw: 0,
      });
      for (let i = 0; i < 45; i++) {
        physics.step(0.03, { throttle: 1, brakeReverse: 0, steer: -1, boost: false, handbrake: false }, flatEnv);
      }
      physics.applyToVisual(visual, false);
      expect(physics.headingYaw).toBeLessThan(-0.25); // Turns RIGHT (-Y)
      expect(visual.chassisPivot.rotation.z).toBeGreaterThan(0.04); // Leans RIGHT into right corner

      // Reverse + LEFT ([S] + [A] => brakeReverse=1, steer=+1): tail swings left -> nose yaws RIGHT (-Y)
      physics.mount({
        kind: 'maxi_scooter',
        colorHex: 0x2563eb,
        position: new THREE.Vector3(0, 0, 0),
        headingYaw: 0,
      });
      for (let i = 0; i < 40; i++) {
        physics.step(0.03, { throttle: 0, brakeReverse: 1, steer: 1, boost: false, handbrake: false }, flatEnv);
      }
      expect(physics.forwardSpeed).toBeLessThan(-1.0);
      expect(physics.headingYaw).toBeLessThan(-0.08);
    });

    it('supports continuous holdable horn startVehicleHorn / stopVehicleHorn with distinct car (400+500Hz) & scooter (440+554Hz) harmonics', () => {
      expect(proceduralAudio.getVehicleHornFrequencies(false)).toEqual([400, 500]);
      expect(proceduralAudio.getVehicleHornFrequencies(true)).toEqual([440, 554]);

      // Without AudioContext in jsdom/node, ensure start/stop are safe, idempotent, and cleanly reset state
      proceduralAudio.stopVehicleHorn();
      expect(proceduralAudio.isVehicleHornActive()).toBe(false);
      proceduralAudio.startVehicleHorn(false);
      proceduralAudio.stopVehicleHorn();
      expect(proceduralAudio.isVehicleHornActive()).toBe(false);
      proceduralAudio.startVehicleHorn(true);
      proceduralAudio.stopVehicleHorn();
      expect(proceduralAudio.isVehicleHornActive()).toBe(false);
    });

    it('activates handbrake drift [Space] > 18 km/h for cars & scooters, generating slip angle, SkidmarkPool marks, TireSmokePool puffs, and tire screech', () => {
      const scene = new THREE.Scene();
      const skidmarks = new SkidmarkPool(scene, 128);
      const smoke = new TireSmokePool(scene, 64);

      for (const kind of ['sedan', 'maxi_scooter'] as const) {
        const physics = new DrivableVehiclePhysics();
        physics.mount({
          kind,
          colorHex: 0xdc2626,
          position: new THREE.Vector3(0, 0, 0),
          headingYaw: 0,
        });

        // Accelerate comfortably above 18 km/h (5.0 m/s)
        for (let i = 0; i < 50; i++) {
          physics.step(0.04, { throttle: 1, brakeReverse: 0, steer: 0, boost: true, handbrake: false }, flatEnv);
        }
        expect(physics.getSpeedKmh()).toBeGreaterThan(22);

        // Engage handbrake [Space] while turning left [A]
        let maxSlipDeg = 0;
        for (let i = 0; i < 30; i++) {
          physics.step(0.03, { throttle: 1, brakeReverse: 0, steer: 1, boost: false, handbrake: true }, flatEnv);
          skidmarks.emitForVehicle(physics, () => 0, 0.03);
          smoke.update(physics, 0.03);
          maxSlipDeg = Math.max(maxSlipDeg, Math.abs(THREE.MathUtils.radToDeg(physics.driftSlipAngle)));
        }

        expect(physics.isDrifting).toBe(true);
        expect(maxSlipDeg).toBeGreaterThan(kind === 'sedan' ? 10 : 6);
        expect(maxSlipDeg).toBeLessThanOrEqual(kind === 'sedan' ? 30 : 20);
        expect(skidmarks.getActiveCount()).toBeGreaterThan(0);
        expect(smoke.getActiveCount()).toBeGreaterThan(0);

        const screech = proceduralAudio.updateTireScreech(physics.driftIntensity, kind === 'maxi_scooter');
        expect(screech).toBeGreaterThan(0.1);
        proceduralAudio.stopTireScreech();
      }

      skidmarks.dispose();
      smoke.dispose();
    });
  });

  // =========================================================================
  // 17b: Halte on Sidewalk, APILL Outside Zebra Cross (1 Lit/Axis), & Zero Floating
  // =========================================================================
  describe('17b. Halte Sidewalk Placement, APILL Corner Signals (1 Lit/Axis), & Exact Ground Support', () => {
    it('places 0 BRT Halte shelters overlapping asphalt even on wide arterial boulevards with medians', () => {
      const scene = new THREE.Scene();
      const terrain = new Terrain(scene, 400);
      const roadManager = new RoadManager(scene);
      roadManager.terrain = terrain;

      // Build an arterial boulevard (with median) + intersecting collector street
      roadManager.addRoad(new THREE.Vector3(-90, 0, 0), new THREE.Vector3(0, 0, 0), 'arterial', undefined, { skipAnimation: true });
      roadManager.addRoad(new THREE.Vector3(0, 0, 0), new THREE.Vector3(90, 0, 0), 'arterial', undefined, { skipAnimation: true });
      roadManager.addRoad(new THREE.Vector3(0, 0, -70), new THREE.Vector3(0, 0, 0), 'collector', undefined, { skipAnimation: true });
      roadManager.addRoad(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 70), 'collector', undefined, { skipAnimation: true });

      const transit = new TransitWalkabilitySystem(scene);
      const report = transit.rebuildTransitNetwork(roadManager, new BuildingManager(scene), null, terrain);
      expect(report.stops.length).toBeGreaterThan(0);

      for (const stop of report.stops) {
        const fwdX = Math.sin(stop.yaw);
        const fwdZ = Math.cos(stop.yaw);
        const sideX = Math.cos(stop.yaw);
        const sideZ = -Math.sin(stop.yaw);

        // Verify ALL 4 corners + center of shelter bounding box stay 100% off road asphalt
        for (const [lx, lz] of [
          [0, 0],
          [HALTE_SHELTER_HALF_LENGTH_M, HALTE_SHELTER_HALF_DEPTH_M],
          [-HALTE_SHELTER_HALF_LENGTH_M, HALTE_SHELTER_HALF_DEPTH_M],
          [HALTE_SHELTER_HALF_LENGTH_M, -HALTE_SHELTER_HALF_DEPTH_M],
          [-HALTE_SHELTER_HALF_LENGTH_M, -HALTE_SHELTER_HALF_DEPTH_M],
        ] as Array<[number, number]>) {
          const wx = stop.position.x + sideX * lx + fwdX * lz;
          const wz = stop.position.z + sideZ * lx + fwdZ * lz;
          expect(roadManager.isPointOnRoadAsphalt(wx, wz, 0.1)).toBe(false);
        }

        // Verify Halte base sits flush on sidewalk elevation (<= 0.02m)
        const exactSidewalkY = terrain.getExactGroundSupportY(stop.position.x, stop.position.z, 'sidewalk');
        expect(Math.abs(stop.position.y - exactSidewalkY)).toBeLessThanOrEqual(0.02);
      }

      // Verify APILL traffic signals at 4-way intersection:
      // 0 poles on asphalt/zebra crosswalk, single housing per pole, strictly 1 lit bulb per axis across all phases
      const apill = new TrafficSignalSystem(scene);
      apill.rebuildFromGraph(roadManager.graph, terrain, roadManager.masterGroup);
      expect(apill.junctions.size).toBeGreaterThan(0);

      for (const j of apill.junctions.values()) {
        for (const child of apill.rootGroup.children) {
          if (!child.name.startsWith('ApillPole_')) continue;
          expect(roadManager.isPointOnRoadAsphalt(child.position.x, child.position.z, 0.05)).toBe(false);
          let housingCount = 0;
          child.traverse((o) => {
            if (o.name.startsWith('ApillHousing_')) housingCount++;
          });
          expect(housingCount).toBe(1);
        }

        // Step across entire signal cycle (Red -> Green -> Yellow -> Red) and assert strictly 1 color lit per axis
        for (let t = 0; t < 44; t += 2.5) {
          apill.update(2.5);
          for (const b of j.bulbSets) {
            const ewLit =
              (b.ewRed.emissiveIntensity > 0.5 ? 1 : 0) +
              (b.ewYellow.emissiveIntensity > 0.5 ? 1 : 0) +
              (b.ewGreen.emissiveIntensity > 0.5 ? 1 : 0);
            const nsLit =
              (b.nsRed.emissiveIntensity > 0.5 ? 1 : 0) +
              (b.nsYellow.emissiveIntensity > 0.5 ? 1 : 0) +
              (b.nsGreen.emissiveIntensity > 0.5 ? 1 : 0);
            expect(ewLit).toBe(1);
            expect(nsLit).toBe(1);
          }
        }
      }

      // Verify unified getExactGroundSupportY separates asphalt, sidewalk, and terrain cleanly without floating
      const asphaltY = terrain.getExactGroundSupportY(25, 0, 'asphalt');
      const sidewalkY = terrain.getExactGroundSupportY(25, 9, 'sidewalk');
      const terrainY = terrain.getExactGroundSupportY(25, 45, 'terrain');
      expect(Number.isFinite(asphaltY)).toBe(true);
      expect(Number.isFinite(sidewalkY)).toBe(true);
      expect(Number.isFinite(terrainY)).toBe(true);
      expect(sidewalkY).toBeGreaterThanOrEqual(asphaltY);

      apill.dispose();
      transit.dispose();
      roadManager.dispose();
    });
  });

  // =========================================================================
  // 17c: 2-Way Furniture Rotation ([Q]/[E], [R]/[Shift+R]), Gate 2 PBR Vehicles, Bamboo, & Dark Navy UI
  // =========================================================================
  describe('17c. 2-Way Furniture Rotation, Multi-Material PBR Vehicles, Non-Black Bamboo, & Uniform Dark Navy HUD', () => {
    it('rotates placement left ([Q] / [Shift+R]) and right ([E] / [R]) bidirectionally in FirstPersonController', () => {
      const scene = new THREE.Scene();
      const bldMgr = new BuildingManager(scene);
      const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 1000);
      const mockDom = {
        addEventListener: () => {},
        removeEventListener: () => {},
        requestPointerLock: () => {},
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
      } as unknown as HTMLElement;

      const fp = new FirstPersonController(camera, mockDom, bldMgr);
      fp.enter(new THREE.Vector3(0, 1.65, 0));
      fp.setHandsFreeMode(false);
      fp.placementRotation = 0;

      // Rotate right (+15 deg) via rotatePlacement / [E]
      fp.rotatePlacement(Math.PI / 12);
      expect(fp.placementRotation).toBeCloseTo(Math.PI / 12, 4);

      // Rotate left (-15 deg) via rotatePlacement / [Q]
      fp.rotatePlacement(-Math.PI / 12);
      expect(fp.placementRotation).toBeCloseTo(0, 4);

      // Rotate left again (-45 deg) via Shift+R style negative step (wrapped cleanly into [0, 2*PI))
      fp.rotatePlacement(-Math.PI / 4);
      const normalizedRot = ((fp.placementRotation % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      expect(normalizedRot).toBeCloseTo(Math.PI * 2 - Math.PI / 4, 4);

      fp.dispose();
      bldMgr.dispose();
    });

    it('builds crisp Multi-Material PBR geometry for all 6 vehicle archetypes and disables single-atlas default GLB override in manifest', () => {
      const manifestPath = path.resolve(process.cwd(), 'public/models/manifest.json');
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
      const archetypes: VehicleArchetype[] = [
        'hatchback',
        'mpv',
        'sedan',
        'shuttle',
        'compact_scooter',
        'maxi_scooter',
      ];
      for (const kind of archetypes) {
        expect(manifest.categories.vehicles[kind].defaultDisabled).toBe(true);
        const bundle = ProceduralVehicleBuilder.getArchetype(kind);
        expect(bundle.bodyGeo.attributes.position.count).toBeGreaterThan(20);
        expect(bundle.glassGeo.attributes.position.count).toBeGreaterThan(10);
        expect(bundle.rimGeo.attributes.position.count).toBeGreaterThan(20);
        expect(bundle.wheelMounts?.length).toBe(kind.includes('scooter') ? 2 : 4);

        const visual = createStandaloneVehicleVisual(kind, 0x1d4ed8);
        expect(typeof visual.updateDynamicParts).toBe('function');
        visual.updateDynamicParts!(1.25, 0.2);
        let foundSpinningWheel = false;
        visual.chassisPivot.traverse((o) => {
          if (Math.abs(o.rotation.x - 1.25) < 0.01) {
            foundSpinningWheel = true;
          }
        });
        expect(foundSpinningWheel).toBe(true);
        visual.dispose();
      }

      // Ensure BlenderAssetManager still preserves user custom upload override path
      expect(typeof BlenderAssetManager.getInstance().uploadSlotGlb).toBe('function');
    });

    it('renders flora_yellow_bamboo / tree_bamboo with lush green non-black vertex colors and verifies unified Dark Navy HUD tokens with 0 pure-white buttons', () => {
      const bamboo = AestheticLandscapeBuilder.buildMesh(
        {
          id: 'v75_bamboo_test',
          type: 'flora_yellow_bamboo',
          position: new THREE.Vector3(0, 0, 0),
          rotationY: 0,
          scale: 1.0,
          radius: 1.8,
        },
        MaterialLibrary.getInstance()
      );
      let checkedFoliage = 0;
      let maxGreen = 0;
      bamboo.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        const mat = mesh.material as THREE.MeshStandardMaterial;
        if (mat?.vertexColors) {
          const colAttr = mesh.geometry.getAttribute('color');
          expect(colAttr, 'Every vertexColors foliage mesh MUST have a valid color attribute (never black!)').toBeDefined();
          checkedFoliage++;
          for (let i = 0; i < colAttr.count; i++) {
            maxGreen = Math.max(maxGreen, colAttr.getY(i));
          }
        }
      });
      expect(checkedFoliage).toBeGreaterThan(0);
      expect(maxGreen).toBeGreaterThan(0.35);

      // Verify CSS unified token exists and FirstPersonHUD has 0 duplicate top bar & 2-way rotate buttons
      const css = fs.readFileSync(path.resolve(process.cwd(), 'src/app/index.css'), 'utf-8');
      expect(css).toContain('.arscity-hud-btn');
      const fpHud = fs.readFileSync(path.resolve(process.cwd(), 'src/ui/components/FirstPersonHUD.tsx'), 'utf-8');
      expect(fpHud).toContain('fp-rotate-left-btn');
      expect(fpHud).toContain('fp-rotate-right-btn');
      expect(fpHud).not.toContain("background: '#FFFFFF'");
      expect(fpHud).not.toContain('background: "#FFFFFF"');
    });
  });

  // =========================================================================
  // 17d: 100% Catalog Audit — Stairs Headroom >= 2.15m, 0 Rail Clipping,
  //      Real Floor 2+ Windows, Live Interactive Doors, & Working Wall Paint + Serializer
  // =========================================================================
  describe('17d. 100% BuildingCatalog Audit (Stairs, Floor 2+ Windows, Interactive Doors, & Wall Paint)', () => {
    beforeEach(() => {
      InteriorInteractiveSystem.getInstance().clearAll();
    });

    it('audits 100% of all 101 buildings in BuildingCatalogRegistry for stairwell headroom >= 2.15m, 0 slab-clipping rails, Floor 2+ see-through windows, and live interactive opening doors', () => {
      const allBuildings = BuildingCatalogRegistry.getAllBuildings();
      expect(allBuildings.length).toBe(101);

      const interactive = InteriorInteractiveSystem.getInstance();
      let auditedEnclosedCount = 0;
      let auditedMultiStoryCount = 0;
      const headroomFailures: string[] = [];
      const doorwayFailures: string[] = [];

      for (const item of allBuildings) {
        const isOpenAir = OPEN_AIR_ARCHETYPES.has(item.archetype || '');
        const bld: BuildingInstance = {
          id: `v75_audit_${item.id}`,
          presetKey: item.id,
          name: item.name,
          category: item.category,
          archetype: item.archetype,
          position: new THREE.Vector3(0, 0, 0),
          rotationY: 0,
          width: item.defaultWidth,
          length: item.defaultDepth,
          floorCount: item.defaultFloors,
          floorHeight: item.floorHeight,
          roofType: item.roofStyle,
          roofOverhang: item.defaultOverhang,
          wallMaterial: 'plaster',
          wallColor: '#f1f5f9',
          roofMaterial: 'clay_tile',
        };

        const group = PrefabMeshBuilder.buildBuildingGroup(bld);

        if (isOpenAir) continue;
        auditedEnclosedCount++;

        // 1. Minimal 1 live interactive door (DoorPivotGroup) with real cutout and smooth swing + collider bypass
        const bldDoors = Array.from(interactive.doors.values()).filter((d) => d.buildingId === bld.id);
        expect(bldDoors.length, `Building ${item.id} must have >= 1 interactive door`).toBeGreaterThanOrEqual(1);

        let doorPivotFound = false;
        group.traverse((o) => {
          if (o.userData?.isInteractiveDoor && o.name.startsWith('DoorPivotGroup_')) {
            doorPivotFound = true;
          }
        });
        expect(doorPivotFound, `Building ${item.id} must mount live unmerged DoorPivotGroup`).toBe(true);

        // 2. Multi-story buildings (defaultFloors >= 2): StairwellSpec + headroom + 0 rail slab penetration + Floor 2+ windows
        if (item.defaultFloors >= 2) {
          auditedMultiStoryCount++;
          const spec = bld.stairwellSpec || group.userData.stairwellSpec;
          expect(spec, `Multi-story building ${item.id} must expose StairwellSpec`).toBeDefined();
          expect(spec.headroomM, `Building ${item.id} stairwell headroom must be >= 2.15m`).toBeGreaterThanOrEqual(2.15);
          expect(spec.holeMaxX).toBeGreaterThan(spec.holeMinX + 0.5);
          expect(spec.holeMaxZ).toBeGreaterThan(spec.holeMinZ + 0.8);

          // Verify 0 stair handrails/balusters clip into solid slab outside StairwellSpec hole
          const { stairGroup } = InteriorMeshBuilder.buildBuildingStairwell(bld, spec.plinthH);
          stairGroup.updateMatrixWorld(true);
          const box = new THREE.Box3();
          let guardrailCount = 0;
          stairGroup.traverse((o) => {
            if (o.userData?.isStairGuardrail) guardrailCount++;
            if (o.userData?.isStairRailing && (o as THREE.Mesh).isMesh) {
              box.setFromObject(o);
              // Handrail & balusters stay cleanly within the stairwell X/Z envelope (0 slab penetration!)
              expect(box.min.x, `${item.id} stair railing min.x inside hole`).toBeGreaterThanOrEqual(spec.holeMinX - 0.12);
              expect(box.max.x, `${item.id} stair railing max.x inside hole`).toBeLessThanOrEqual(spec.holeMaxX + 0.12);
              expect(box.max.z, `${item.id} stair railing stops cleanly at upper lip`).toBeLessThanOrEqual(spec.holeMaxZ + 0.12);
            }
          });
          expect(guardrailCount, `Building ${item.id} must mount 0.95m upper-floor safety guardrails`).toBeGreaterThan(0);

          // Verify real see-through punched windows on Floor 2+ (not covered by solid interior wall boxes)
          const upperWindows: unknown[] = group.userData.upperFloorWindowCutouts ?? [];
          expect(
            upperWindows.length,
            `Multi-story building ${item.id} must have real Floor 2+ see-through window cutouts`
          ).toBeGreaterThan(0);

          // 3. Real 3D Raycast Headroom Verification (>= 2.15m unobstructed vertical clearance along EVERY flight!)
          group.updateMatrixWorld(true);
          const headroomRay = new THREE.Raycaster();
          headroomRay.near = 0.05;
          headroomRay.far = spec.floorHeight + 2.0;
          const upDir = new THREE.Vector3(0, 1, 0);
          const zEnd = spec.holeMaxZ - 0.02;
          const zStart = zEnd - spec.runLength;
          for (let fl = 0; fl < item.defaultFloors - 1; fl++) {
            for (const tFrac of [0.25, 0.5, 0.75, 0.92]) {
              const stepTopY = spec.plinthH + fl * spec.floorHeight + tFrac * spec.floorHeight;
              const zSample = zStart + tFrac * spec.runLength;
              headroomRay.set(new THREE.Vector3(spec.x, stepTopY + 0.15, zSample), upDir);
              const hits = headroomRay.intersectObject(group, true).filter((h) => {
                const obj = h.object;
                if (!obj.visible) return false;
                let cur: THREE.Object3D | null = obj;
                while (cur) {
                  if (cur.visible === false) return false;
                  if (cur.name === 'LOD2MassingGroup' || cur.name === 'SubsurfaceFoundation') return false;
                  cur = cur.parent;
                }
                const ud = obj.userData || {};
                if (
                  ud.isStairStep ||
                  ud.isStairStringer ||
                  ud.isStairRailing ||
                  ud.isStairGuardrail ||
                  ud.isWindowGlass ||
                  ud.isNoCollision ||
                  ud.isInteractiveDoor ||
                  ud.isDetailProp ||
                  ud.xrayRole === 'stair' ||
                  ud.xrayRole === 'stair_guardrail'
                ) {
                  return false;
                }
                return true;
              });
              if (hits.length > 0) {
                const clearanceM = hits[0].point.y - stepTopY;
                if (clearanceM < 2.15) {
                  headroomFailures.push(
                    `${item.id} (${item.archetype || 'default'}) fl=${fl} t=${tFrac} clear=${clearanceM.toFixed(2)}m hit=${hits[0].object.name || hits[0].object.userData?.layerType || 'mesh'}`
                  );
                }
              }
            }
          }
        }

        // 4. Real 3D Multi-Ray Doorway Opening Verification (interior threshold straight outward across shoulder width & knee/waist/head height!)
        group.updateMatrixWorld(true);
        const entHolder = group.getObjectByName('MainEntranceDoorHolder');
        expect(entHolder, `Building ${item.id} must mount MainEntranceDoorHolder`).toBeTruthy();
        if (entHolder) {
          // Open entrance doors via InteriorInteractiveSystem so swung leaves clear the threshold
          for (const d of bldDoors) {
            if (d.id.includes('Entrance')) {
              interactive.toggleDoor(d.id, new THREE.Vector3(entHolder.position.x, entHolder.position.y + 1.1, entHolder.position.z - 0.8));
            }
          }
          for (let step = 0; step < 25; step++) {
            interactive.update(0.05, new THREE.Vector3(entHolder.position.x, entHolder.position.y + 1.1, entHolder.position.z - 0.8), true, undefined, undefined, false);
          }
          group.updateMatrixWorld(true);

          const doorRay = new THREE.Raycaster();
          const entPos = new THREE.Vector3();
          entHolder.getWorldPosition(entPos);
          doorRay.near = 0.05;
          doorRay.far = 1.70;
          let doorwayBlocked = false;
          for (const dx of [-0.22, 0, 0.22]) {
            for (const dy of [0.55, 1.10, 1.65]) {
              if (doorwayBlocked) break;
              doorRay.set(
                new THREE.Vector3(entPos.x + dx, entPos.y + dy, entPos.z - 0.85),
                new THREE.Vector3(0, 0, 1)
              );
              const doorBlockingHits = doorRay.intersectObject(group, true).filter((h) => {
                let cur: THREE.Object3D | null = h.object;
                while (cur) {
                  if (cur.visible === false) return false;
                  if (
                    cur.name === 'LOD2MassingGroup' ||
                    cur.name === 'SubsurfaceFoundation' ||
                    cur.name === 'DetailPropsGroup' ||
                    cur.name === 'InteractiveDoorsGroup'
                  ) {
                    return false;
                  }
                  cur = cur.parent;
                }
                const ud = h.object.userData || {};
                if (ud.isWindowGlass || ud.isNoCollision || ud.isInteractiveDoor || ud.isDoor || ud.isDetailProp) {
                  return false;
                }
                return true;
              });
              if (doorBlockingHits.length > 0) {
                const firstHit = doorBlockingHits[0];
                doorwayFailures.push(
                  `${item.id} (${item.archetype || 'default'}) dx=${dx} dy=${dy} entZ=${entPos.z.toFixed(2)} blocked dist=${firstHit.distance.toFixed(2)} hit=${firstHit.object.name || firstHit.object.userData?.layerType || 'mesh'} role=${firstHit.object.userData?.xrayRole || 'none'}`
                );
                doorwayBlocked = true;
              }
            }
          }
        }

        // Cleanup interactive registry entries between iterations
        interactive.clearBuilding(bld.id);
      }

      expect(headroomFailures, '100% of multi-story catalog buildings must pass 3D raycast headroom >= 2.15m').toEqual([]);
      expect(doorwayFailures, '100% of enclosed catalog buildings must have unobstructed 3D doorway openings').toEqual([]);
      expect(auditedEnclosedCount).toBeGreaterThanOrEqual(75);
      expect(auditedMultiStoryCount).toBeGreaterThanOrEqual(40);
    });

    it('opens interactive door smoothly (0 -> ~88 deg), disables door collider when open, and scopes wall paint per-surface vs global with Undo/Redo & CitySerializer persistence', () => {
      const scene = new THREE.Scene();
      const bldMgr = new BuildingManager(scene);
      const interactive = InteriorInteractiveSystem.getInstance();

      const ruko: BuildingInstance = {
        id: 'v75_ruko_interactive',
        presetKey: 'ruko_3fl',
        name: 'Ruko Uji Interaktif',
        category: 'mall_ritel',
        position: new THREE.Vector3(0, 0, 0),
        rotationY: 0,
        width: 8,
        length: 14,
        floorCount: 3,
        floorHeight: 3.6,
        roofType: 'flat',
        roofOverhang: 0.4,
        wallMaterial: 'plaster',
        wallColor: '#f1f5f9',
        roofMaterial: 'concrete',
      };
      bldMgr.addBuilding(ruko);
      const group = bldMgr.getBuildingGroup(ruko.id)!;
      expect(group).toBeDefined();

      // 1. Verify interactive door swings open (~88 deg) and sets isNoCollision = true so player walks straight through!
      const entDoor = Array.from(interactive.doors.values()).find(
        (d) => d.buildingId === ruko.id && d.id.includes('Entrance')
      );
      expect(entDoor).toBeDefined();
      expect(entDoor!.isOpen).toBe(false);

      const playerNear = new THREE.Vector3(0, 2.0, 5.5);
      interactive.toggleDoor(entDoor!.id, playerNear);
      for (let i = 0; i < 25; i++) {
        interactive.update(0.05, playerNear, true, undefined, undefined, false);
      }
      expect(entDoor!.isOpen).toBe(true);
      expect(Math.abs(THREE.MathUtils.radToDeg(entDoor!.leftLeafMesh.rotation.y))).toBeGreaterThan(75);
      expect(entDoor!.leftLeafMesh.userData.isNoCollision).toBe(true);

      // 2. Surface-scoped Wall Paint Tool (PaintSurfaceCommand WITH wallSurfaceId):
      //    Must paint ONLY that surface & preserve global ruko.wallColor / ruko.wallMaterial and untouched sibling surfaces!
      const paintableBySurface = new Map<string, THREE.Mesh>();
      group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && m.userData?.paintableWall && m.userData?.wallSurfaceId) {
          const sid = String(m.userData.wallSurfaceId);
          if (!paintableBySurface.has(sid)) {
            paintableBySurface.set(sid, m);
          }
        }
      });
      expect(paintableBySurface.size).toBeGreaterThanOrEqual(2);
      const [surfaceId, untouchedSurfaceId] = Array.from(paintableBySurface.keys());
      const origHex = (paintableBySurface.get(surfaceId)!.material as THREE.MeshStandardMaterial).color.getHex();
      const untouchedOrigHex = (paintableBySurface.get(untouchedSurfaceId)!.material as THREE.MeshStandardMaterial).color.getHex();

      const mockEngine = { buildingManager: bldMgr } as any;
      const surfaceCmd = new PaintSurfaceCommand(mockEngine, ruko.id, 'wall', 'paint_blue', surfaceId);
      surfaceCmd.execute();

      // Global building wallColor & wallMaterial MUST NOT be clobbered by single-surface paint!
      expect(ruko.wallColor).toBe('#f1f5f9');
      expect(ruko.wallMaterial).toBe('plaster');
      expect(ruko.userData?.paintedWallSurfaces?.[surfaceId]).toBe('#0284c7');
      expect(ruko.userData?.paintedWallMaterials?.[surfaceId]).toBe('paint_blue');
      expect(ruko.userData?.paintedWallSurfaces?.['__all_walls__']).toBeUndefined();

      const updatedGroup = bldMgr.getBuildingGroup(ruko.id)!;
      let paintedMeshAfter: THREE.Mesh | null = null;
      let untouchedMeshAfter: THREE.Mesh | null = null;
      updatedGroup.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || !m.userData?.paintableWall) return;
        if (m.userData?.wallSurfaceId === surfaceId) paintedMeshAfter = m;
        if (m.userData?.wallSurfaceId === untouchedSurfaceId) untouchedMeshAfter = m;
      });
      expect(paintedMeshAfter).not.toBeNull();
      expect(untouchedMeshAfter).not.toBeNull();
      const paintedMat = paintedMeshAfter!.material as THREE.MeshStandardMaterial;
      const untouchedMat = untouchedMeshAfter!.material as THREE.MeshStandardMaterial;
      expect(paintedMat.userData?.isPaintedWallClone).toBe(true);
      expect(paintedMat.userData?.paintedMaterialId).toBe('paint_blue');
      expect(paintedMat.color.getHex()).not.toBe(origHex);
      expect(paintedMat.color.getHexString()).toBe('0284c7'); // paint_blue (#0284c7)
      expect(paintedMat.roughness).toBeCloseTo(0.35, 2);
      // Sibling wall surface remains completely uncloned & untouched!
      expect(untouchedMat.userData?.isPaintedWallClone).toBeUndefined();
      expect(untouchedMat.color.getHex()).toBe(untouchedOrigHex);

      // 3. Serialize & Deserialize round-trip preserves BOTH paintedWallSurfaces & paintedWallMaterials
      const makeMockEngine = (bm: BuildingManager) => ({
        roadManager: {
          graph: { nodes: new Map(), edges: new Map(), clear: () => {} },
          removeRoad: () => {},
          clearAll: () => {},
          restoreFromSerialized: () => {},
        },
        buildingManager: bm,
        lotManager: { lots: new Map(), clearAll: () => {}, removeLot: () => {}, addLot: () => {}, evaluateAllLots: () => {} },
        landscapeManager: { items: new Map(), clearAll: () => {}, removeItem: () => {}, addItem: () => {} },
        lightingSystem: { currentHour: 12, currentDayOfYear: 180, setTimeOfDay: () => {}, setDayOfYear: () => {} },
        weatherSystem: { currentWeather: 'clear', setWeather: () => {} },
        setTimeOfDay: () => {},
        setDayOfYear: () => {},
        setWeather: () => {},
      });

      const serialized = CitySerializer.serialize(makeMockEngine(bldMgr) as any, 'Test Paint Save');
      expect(serialized.buildings[0].paintedWallSurfaces?.[surfaceId]).toBe('#0284c7');
      expect(serialized.buildings[0].paintedWallMaterials?.[surfaceId]).toBe('paint_blue');

      const restoredScene = new THREE.Scene();
      const restoredBldMgr = new BuildingManager(restoredScene);
      const restoreRes = CitySerializer.deserialize(makeMockEngine(restoredBldMgr) as any, serialized);
      expect(restoreRes.success).toBe(true);
      const restoredRuko = restoredBldMgr.buildings.get(ruko.id)!;
      expect(restoredRuko.wallColor).toBe('#f1f5f9');
      expect(restoredRuko.wallMaterial).toBe('plaster');
      expect(restoredRuko.userData?.paintedWallSurfaces?.[surfaceId]).toBe('#0284c7');
      expect(restoredRuko.userData?.paintedWallMaterials?.[surfaceId]).toBe('paint_blue');

      // 4. Undo & Redo for surface-scoped paint
      surfaceCmd.undo();
      expect(ruko.userData?.paintedWallSurfaces?.[surfaceId]).toBeUndefined();
      expect(ruko.userData?.paintedWallMaterials?.[surfaceId]).toBeUndefined();
      expect(ruko.wallColor).toBe('#f1f5f9');
      expect(ruko.wallMaterial).toBe('plaster');

      surfaceCmd.redo();
      expect(ruko.userData?.paintedWallSurfaces?.[surfaceId]).toBe('#0284c7');
      expect(ruko.userData?.paintedWallMaterials?.[surfaceId]).toBe('paint_blue');
      expect(ruko.wallColor).toBe('#f1f5f9');

      // 5. Global repaint when wallSurfaceId is OMITTED + clean Undo/Redo restoring prior state
      const globalCmd = new PaintSurfaceCommand(mockEngine, ruko.id, 'wall', 'wood_teak');
      globalCmd.execute();
      expect(ruko.wallMaterial).toBe('wood_teak');
      expect(ruko.wallColor).toBe('#854d0e');
      expect(ruko.userData?.paintedWallSurfaces?.['__all_walls__']).toBe('#854d0e');
      expect(ruko.userData?.paintedWallMaterials?.['__all_walls__']).toBe('wood_teak');

      globalCmd.undo();
      expect(ruko.wallMaterial).toBe('plaster');
      expect(ruko.wallColor).toBe('#f1f5f9');
      expect(ruko.userData?.paintedWallSurfaces?.[surfaceId]).toBe('#0284c7');
      expect(ruko.userData?.paintedWallSurfaces?.['__all_walls__']).toBeUndefined();

      globalCmd.redo();
      expect(ruko.wallMaterial).toBe('wood_teak');
      expect(ruko.wallColor).toBe('#854d0e');

      bldMgr.dispose();
      restoredBldMgr.dispose();
    });

    it('climbs and descends 4-floor stairs accurately by exactly 1 floor per flight without premature floor jumps or under-stair ceiling teleports', () => {
      const scene = new THREE.Scene();
      const bldMgr = new BuildingManager(scene);
      const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 1000);
      const mockDom = {
        addEventListener: () => {},
        removeEventListener: () => {},
        requestPointerLock: () => {},
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
      } as unknown as HTMLElement;

      const tower: BuildingInstance = {
        id: 'v75_4fl_stairs',
        presetKey: 'ruko_3fl',
        name: 'Gedung 4 Lantai',
        category: 'perkantoran',
        position: new THREE.Vector3(0, 0, 0),
        rotationY: 0,
        width: 10,
        length: 14,
        floorCount: 4,
        floorHeight: 3.5,
        roofType: 'flat',
        roofOverhang: 0.4,
        wallMaterial: 'plaster',
        wallColor: '#f1f5f9',
        roofMaterial: 'concrete',
      };
      bldMgr.addBuilding(tower);
      const spec = tower.stairwellSpec!;
      expect(spec).toBeDefined();
      const zEnd = spec.holeMaxZ - 0.02;
      const zStart = zEnd - spec.runLength;
      const plinth = tower.plinthHeight ?? 0.35;

      const fp = new FirstPersonController(camera, mockDom, bldMgr);
      const evalGround = (x: number, z: number) =>
        (fp as unknown as { calculateGroundHeight(x: number, z: number): number }).calculateGroundHeight(x, z);

      // Start on Floor 1 away from stairs
      fp.enter(new THREE.Vector3(2.0, plinth + 1.65, -3.5));
      expect(fp.currentFloor).toBe(1);

      // Walk smoothly UP Flight 0 (Floor 1 -> Floor 2) and linger 12 frames at top lip (t >= 0.98)
      for (let i = 0; i <= 20; i++) {
        const z = zStart + (i / 20) * (zEnd - zStart);
        evalGround(spec.x, z);
      }
      for (let linger = 0; linger < 12; linger++) {
        const topY = evalGround(spec.x, zEnd + 0.05);
        expect(topY).toBeCloseTo(plinth + tower.floorHeight, 2);
        // MUST stay on Floor 2 — zero premature jump to Floor 3 or 4!
        expect(fp.currentFloor).toBe(2);
      }

      // Step completely out of stair footprint onto Floor 2 landing
      const fl2LandingY = evalGround(2.0, zEnd + 1.2);
      expect(fl2LandingY).toBeCloseTo(plinth + tower.floorHeight, 2);
      expect(fp.currentFloor).toBe(2);

      // Edge case: stepping back into the top of the stairwell from Floor 2 landing mounts descending Flight 0 (exact tread height, NEVER jumping to Floor 3!)
      const fl2TopEntryY = evalGround(spec.x, zEnd - 0.05);
      expect(fl2TopEntryY).toBeCloseTo(plinth + tower.floorHeight * (1 - 0.05 / spec.runLength), 3);
      expect(fp.currentFloor).toBe(2);
      // Step back off onto Floor 2 landing
      evalGround(2.0, zEnd + 1.2);

      // Enter bottom of Flight 1 (Floor 2 -> Floor 3) and linger 10 frames at top lip
      for (let i = 0; i <= 20; i++) {
        const z = zStart + (i / 20) * (zEnd - zStart);
        evalGround(spec.x, z);
      }
      for (let linger = 0; linger < 10; linger++) {
        const topY = evalGround(spec.x, zEnd + 0.05);
        expect(topY).toBeCloseTo(plinth + 2 * tower.floorHeight, 2);
        expect(fp.currentFloor).toBe(3); // Strictly Floor 3, never jumping to Floor 4!
      }

      // Step onto Floor 3 landing, climb Flight 2 (Floor 3 -> Floor 4)
      evalGround(2.0, zEnd + 1.2);
      expect(fp.currentFloor).toBe(3);
      for (let i = 0; i <= 20; i++) {
        const z = zStart + (i / 20) * (zEnd - zStart);
        evalGround(spec.x, z);
      }
      expect(fp.currentFloor).toBe(4);
      evalGround(2.0, zEnd + 1.2);

      // Edge case: on top Floor 4, stepping near zStart (no flight above) stays safely on Floor 4
      const fl4NoDropY = evalGround(spec.x, zStart + 0.05);
      expect(fl4NoDropY).toBeCloseTo(plinth + 3 * tower.floorHeight, 2);
      expect(fp.currentFloor).toBe(4);
      evalGround(2.0, zEnd + 1.2);

      // Walk back DOWN Flight 2 (Floor 4 -> Floor 3) and Flight 1 (Floor 3 -> Floor 2)
      for (let i = 20; i >= 0; i--) {
        const z = zStart + (i / 20) * (zEnd - zStart);
        evalGround(spec.x, z);
      }
      expect(fp.currentFloor).toBe(3);
      evalGround(2.0, zStart - 1.2);
      for (let i = 20; i >= 0; i--) {
        const z = zStart + (i / 20) * (zEnd - zStart);
        evalGround(spec.x, z);
      }
      expect(fp.currentFloor).toBe(2);
      const backOnFl2Y = evalGround(2.0, zStart - 1.2);
      expect(backOnFl2Y).toBeCloseTo(plinth + tower.floorHeight, 2);

      fp.dispose();
      bldMgr.dispose();
    });

    it('guarantees 0 parked lot vehicles intersect any building footprint (including rotated Malioboro Rukos) and keeps boulevard traffic/BRT clear of green medians', () => {
      const scene = new THREE.Scene();
      const terrain = new Terrain(scene, 400);
      const roadManager = new RoadManager(scene);
      roadManager.terrain = terrain;
      const bldMgr = new BuildingManager(scene);
      const lotMgr = new LotManager(scene, bldMgr, roadManager);
      lotMgr.terrain = terrain;

      // 1. Reproduce Malioboro unrotated commercial lots (24x12) containing 90°-rotated Ruko buildings (8x14)
      for (let i = 0; i < 6; i++) {
        const z = -60 + i * 16;
        const lot = lotMgr.createLot(new THREE.Vector3(-35, 0, z), 24, 12, 'commercial');
        lot.userData = { ...(lot.userData || {}), parkingPolicy: 'generous' };
        bldMgr.addBuilding({
          id: `v75_malioboro_ruko_${i}`,
          presetKey: 'ruko_3fl',
          name: `Ruko Uji ${i}`,
          category: 'commercial',
          position: new THREE.Vector3(-35, 0, z),
          rotationY: Math.PI / 2,
          width: 8,
          length: 14,
          floorCount: 2,
          floorHeight: 4.5,
          roofType: 'flat',
          roofOverhang: 0.6,
          wallMaterial: 'plaster',
          wallColor: '#fef3c7',
          roofMaterial: 'concrete',
        });
      }

      // 2. Public parking lot with an intruding building dropped right on top of one edge
      lotMgr.createPolygonLot(
        [
          { x: 24, y: -20 },
          { x: 52, y: -20 },
          { x: 52, y: 12 },
          { x: 24, y: 12 },
        ],
        'parking_lot'
      );
      bldMgr.addBuilding({
        id: 'v75_intruding_kiosk',
        presetKey: 'ruko_3fl',
        name: 'Kios Uji Parkir',
        category: 'commercial',
        position: new THREE.Vector3(34, 0, -6),
        rotationY: 0.3,
        width: 8,
        length: 10,
        floorCount: 2,
        floorHeight: 3.6,
        roofType: 'flat',
        roofOverhang: 0.4,
        wallMaterial: 'plaster',
        wallColor: '#ffffff',
        roofMaterial: 'concrete',
      });

      const allBlds = Array.from(bldMgr.buildings.values());
      const slots = lotMgr.collectParkedVehicleSlots(10.5, allBlds);
      expect(slots.length).toBeGreaterThan(0);

      for (const s of slots) {
        for (const b of allBlds) {
          expect(
            LotManager.doesVehicleOverlapBuilding(s.position, s.headingYaw, s.kind, b, 0.55),
            `Parked slot ${s.slotKey} (${s.kind} at ${s.position.x.toFixed(2)}, ${s.position.z.toFixed(2)}) must NEVER intersect building ${b.id}`
          ).toBe(false);
        }
      }

      // 3. Boulevard median clearance for AmbientTrafficSystem & BrtTransitManager
      const arterial = roadManager.addRoad(
        new THREE.Vector3(0, 0, -90),
        new THREE.Vector3(0, 0, 90),
        'arterial',
        undefined,
        { skipAnimation: true }
      )!;
      expect(arterial).toBeTruthy();

      const traffic = new AmbientTrafficSystem(scene, roadManager.graph, terrain, 24);
      const carLane = traffic.computeLaneOffsetForEdge(arterial, 'sedan');
      const busLane = traffic.computeLaneOffsetForEdge(arterial, 'shuttle');
      const scooterLane = traffic.computeLaneOffsetForEdge(arterial, 'compact_scooter');

      // Arterial has 2.5m median (half = 1.25m); cars & shuttles must stay strictly outside median curb!
      expect(carLane - 0.90).toBeGreaterThan(1.25 + 0.5);
      expect(busLane - 1.06).toBeGreaterThan(1.25 + 0.5);
      expect(scooterLane - carLane).toBeCloseTo(1.65, 2);

      const transit = new TransitWalkabilitySystem(scene);
      transit.rebuildTransitNetwork(roadManager, bldMgr, null, terrain);
      const brt = new BrtTransitManager(scene);
      brt.rebuildFromTransitSystem(transit, roadManager, terrain, traffic);
      brt.update(0.1);
      expect(brt.buses.length).toBeGreaterThan(0);
      for (const bus of brt.buses) {
        expect(Math.abs(bus.position.x) - 1.06).toBeGreaterThan(1.25 + 0.5);
      }

      brt.dispose();
      transit.dispose();
      traffic.dispose();
      roadManager.dispose();
      bldMgr.dispose();
    });

    it('supports real WASD multi-floor stair climbing/descent, upstairs wall-edge stability, mid-stair jumps, interleaved paint stacks, rotated/podium parking, and custom median WASM fallback', async () => {
      const scene = new THREE.Scene();
      const terrain = new Terrain(scene, 400);
      const roadManager = new RoadManager(scene);
      roadManager.terrain = terrain;
      const bldMgr = new BuildingManager(scene);
      const lotMgr = new LotManager(scene, bldMgr, roadManager);
      lotMgr.terrain = terrain;
      const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 1000);
      const mockDom = {
        addEventListener: () => {},
        removeEventListener: () => {},
        requestPointerLock: () => {},
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
      } as unknown as HTMLElement;

      // 1. Real WASD (fp.update(dt) + KeyW) climbing & descending on a 3-floor 4.5m Malioboro Ruko + upstairs wall-edge stability + mid-stair jump!
      const ruko: BuildingInstance = {
        id: 'v75_wasd_ruko',
        presetKey: 'ruko_3fl',
        name: 'Ruko 3 Lantai WASD',
        category: 'commercial',
        position: new THREE.Vector3(0, 0, 0),
        rotationY: 0,
        width: 10,
        length: 14,
        floorCount: 3,
        floorHeight: 4.5,
        roofType: 'flat',
        roofOverhang: 0.4,
        wallMaterial: 'plaster',
        wallColor: '#f1f5f9',
        roofMaterial: 'concrete',
      };
      bldMgr.addBuilding(ruko);
      const spec = ruko.stairwellSpec!;
      const plinth = ruko.plinthHeight ?? 0.35;
      const zEnd = spec.holeMaxZ - 0.02;
      const zStart = zEnd - spec.runLength;

      const fp = new FirstPersonController(camera, mockDom, bldMgr);
      const keys = (fp as unknown as { keysDown: Set<string> }).keysDown;

      // Climb Flight 0 (Floor 1 -> Floor 2) via real KeyW
      fp.enter(new THREE.Vector3(spec.x, plinth + fp.eyeHeight, zStart - 0.8));
      fp.yaw = 0;
      fp.isPointerLocked = true;
      keys.add('KeyW');
      for (let i = 0; i < 65; i++) fp.update(0.03);
      keys.clear();
      expect(fp.currentFloor).toBe(2);
      expect(fp.position.z).toBeGreaterThan(spec.holeMaxZ);

      // Climb Flight 1 (Floor 2 -> Floor 3) via real KeyW
      fp.position.set(spec.x, plinth + ruko.floorHeight + fp.eyeHeight, zStart - 0.8);
      fp.currentVelocityX = 0;
      fp.currentVelocityZ = 0;
      fp.update(0.016);
      keys.add('KeyW');
      for (let i = 0; i < 65; i++) fp.update(0.03);
      keys.clear();
      expect(fp.currentFloor).toBe(3);
      expect(fp.position.z).toBeGreaterThan(spec.holeMaxZ);

      // Walk right up to the exterior right wall on Floor 3 (probeX crosses outer wall!) -> MUST stay on Floor 3!
      fp.position.set(4.65, plinth + 2 * ruko.floorHeight + fp.eyeHeight, 0);
      fp.yaw = Math.PI * 0.5;
      keys.add('KeyW');
      for (let i = 0; i < 12; i++) fp.update(0.03);
      keys.clear();
      expect(fp.currentFloor).toBe(3);
      expect(fp.position.y).toBeGreaterThan(plinth + 2 * ruko.floorHeight);

      // Descend Flight 1 (Floor 3 -> Floor 2) via real KeyW facing -Z (yaw = PI)
      fp.position.set(spec.x, plinth + 2 * ruko.floorHeight + fp.eyeHeight, zEnd + 0.6);
      fp.yaw = Math.PI;
      fp.currentVelocityX = 0;
      fp.currentVelocityZ = 0;
      fp.update(0.016);
      keys.add('KeyW');
      for (let i = 0; i < 65; i++) fp.update(0.03);
      keys.clear();
      expect(fp.currentFloor).toBe(2);
      expect(fp.position.z).toBeLessThan(spec.holeMinZ);

      // Mid-stair turnaround: walk halfway up Flight 0, reverse back down -> must exit cleanly on Floor 1
      fp.targetFloor = 1;
      fp.currentFloor = 1;
      fp.position.set(spec.x, plinth + fp.eyeHeight, zStart - 0.6);
      fp.yaw = 0;
      fp.currentVelocityX = 0;
      fp.currentVelocityZ = 0;
      fp.update(0.016);
      keys.add('KeyW');
      for (let i = 0; i < 20; i++) fp.update(0.03);
      keys.clear();
      // Jump mid-stair near upper half of Flight 0 -> ceiling must allow clearance into Floor 2 cutout (not crush eye below Floor 1 ceiling!)
      (fp as unknown as { velocityY: number }).velocityY = 4.6;
      fp.isGrounded = false;
      fp.update(0.03);
      expect(fp.position.y).toBeGreaterThan(plinth + 1.5);
      // Land and reverse back down to Floor 1
      fp.yaw = Math.PI;
      keys.add('KeyW');
      for (let i = 0; i < 45; i++) fp.update(0.03);
      keys.clear();
      expect(fp.currentFloor).toBe(1);

      // 2. Interleaved PaintSurfaceCommand stack: Surface A -> Global -> Surface B -> Serialize mid-stack -> Undo all -> Deserialize -> Redo all + zero material leak!
      const grp = bldMgr.getBuildingGroup(ruko.id)!;
      const surfaceIds: string[] = [];
      grp.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && m.userData?.paintableWall && m.userData?.wallSurfaceId && !surfaceIds.includes(m.userData.wallSurfaceId)) {
          surfaceIds.push(m.userData.wallSurfaceId);
        }
      });
      expect(surfaceIds.length).toBeGreaterThanOrEqual(2);
      const [surfA, surfB] = surfaceIds;

      const mockEng = {
        roadManager: { graph: { nodes: new Map(), edges: new Map(), clear: () => {} }, removeRoad: () => {}, clearAll: () => {} },
        buildingManager: bldMgr,
        lotManager: { lots: new Map(), removeLot: () => {}, evaluateAllLots: () => {} },
        landscapeManager: { items: new Map(), removeItem: () => {}, addItem: () => {} },
        lightingSystem: { currentHour: 12, currentDayOfYear: 180 },
        weatherSystem: { currentWeather: 'sunny' },
        setTimeOfDay: () => {},
        setWeather: () => {},
      } as any;

      const cmdA = new PaintSurfaceCommand(mockEng, ruko.id, 'wall', 'paint_blue', surfA);
      cmdA.execute();
      const cmdGlobal = new PaintSurfaceCommand(mockEng, ruko.id, 'wall', 'wood_teak');
      cmdGlobal.execute();
      const cmdB = new PaintSurfaceCommand(mockEng, ruko.id, 'wall', 'brick_red', surfB);
      cmdB.execute();

      // Verify cloned painted wall material clears isSharedMaterial so disposeGroup frees GPU memory
      let clonedSharedFlag: boolean | undefined;
      bldMgr.getBuildingGroup(ruko.id)!.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && m.userData?.wallSurfaceId === surfB) {
          clonedSharedFlag = (m.material as THREE.MeshStandardMaterial).userData?.isSharedMaterial;
        }
      });
      expect(clonedSharedFlag).toBe(false);

      // Snapshot mid-stack, then unwind entire undo stack
      const midSnapshot = CitySerializer.serialize(mockEng, 'MidStackPaint');
      cmdB.undo();
      expect(ruko.userData?.paintedWallSurfaces?.[surfB]).toBeUndefined();
      expect(ruko.userData?.paintedWallSurfaces?.['__all_walls__']).toBe('#854d0e');
      cmdGlobal.undo();
      expect(ruko.wallMaterial).toBe('plaster');
      expect(ruko.wallColor).toBe('#f1f5f9');
      expect(ruko.userData?.paintedWallSurfaces?.[surfA]).toBe('#0284c7');
      cmdA.undo();
      expect(ruko.userData?.paintedWallSurfaces).toBeUndefined();
      expect(ruko.userData?.paintedWallMaterials).toBeUndefined();

      // Verify midSnapshot was NOT mutated/aliased by subsequent undos & restores Surface B + Global accurately
      const restoredScene = new THREE.Scene();
      const restoredBldMgr = new BuildingManager(restoredScene);
      const restoreMockEng = { ...mockEng, buildingManager: restoredBldMgr };
      expect(CitySerializer.deserialize(restoreMockEng, midSnapshot).success).toBe(true);
      const restoredRuko = restoredBldMgr.buildings.get(ruko.id)!;
      expect(restoredRuko.wallMaterial).toBe('wood_teak');
      expect(restoredRuko.userData?.paintedWallSurfaces?.['__all_walls__']).toBe('#854d0e');
      expect(restoredRuko.userData?.paintedWallSurfaces?.[surfB]).toBe('#b91c1c');
      expect(restoredRuko.userData?.paintedWallMaterials?.[surfB]).toBe('brick_red');

      // Redo entire stack cleanly
      cmdA.redo();
      cmdGlobal.redo();
      cmdB.redo();
      expect(ruko.userData?.paintedWallSurfaces?.[surfB]).toBe('#b91c1c');
      expect(ruko.userData?.paintedWallSurfaces?.['__all_walls__']).toBe('#854d0e');

      // 3. Rotated rectangular parking_lot (rotationY = 0.7) + podium_base & side_wing subParts + L-shaped footprintPolygon
      const rotLot = lotMgr.createLot(new THREE.Vector3(60, 0, 60), 26, 16, 'parking_lot');
      rotLot.rotationY = 0.7;
      const podiumTower: BuildingInstance = {
        id: 'v75_podium_wing_bld',
        presetKey: 'ruko_3fl',
        name: 'Menara Podium Sayap',
        category: 'commercial',
        position: new THREE.Vector3(60, 0, 60),
        rotationY: 0.7,
        width: 8,
        length: 8,
        floorCount: 4,
        floorHeight: 3.6,
        roofType: 'flat',
        roofOverhang: 0.4,
        wallMaterial: 'plaster',
        wallColor: '#ffffff',
        roofMaterial: 'concrete',
        subParts: {
          podium_base: { partWidth: 16, partDepth: 10, partFloors: 1 },
          side_wing: { partWidth: 5, partDepth: 8, partFloors: 2 },
        },
      };
      expect(
        LotManager.doesVehicleOverlapBuilding({ x: 60 + 6.8 * Math.cos(0.7), z: 60 - 6.8 * Math.sin(0.7) }, 0.7, 'sedan', podiumTower, 0.55)
      ).toBe(true);

      const rotSlots = lotMgr.collectParkedVehicleSlots(12, [podiumTower]);
      const cosR = Math.cos(0.7);
      const sinR = Math.sin(0.7);
      for (const s of rotSlots) {
        const dx = s.position.x - 60;
        const dz = s.position.z - 60;
        const lx = dx * cosR - dz * sinR;
        const lz = dx * sinR + dz * cosR;
        expect(Math.abs(lx)).toBeLessThanOrEqual(13.0);
        expect(Math.abs(lz)).toBeLessThanOrEqual(8.0);
        expect(LotManager.doesVehicleOverlapBuilding(s.position, s.headingYaw, s.kind, podiumTower, 0.55)).toBe(false);
      }

      // 4. Custom collector road with wide 3.2m median under WASM-attached AmbientTrafficSystem -> routes safely to TS physics & stays strictly outside median!
      const customMedianRoad = roadManager.addRoad(
        new THREE.Vector3(-120, 0, -80),
        new THREE.Vector3(-120, 0, 80),
        'collector',
        undefined,
        { skipAnimation: true }
      )!;
      customMedianRoad.customProfile = { hasMedian: true, medianWidth: 3.2, width: 18 };
      const customTraffic = new AmbientTrafficSystem(scene, roadManager.graph, terrain, 16);
      await WasmCoreBridge.init();
      const wasmCore = WasmCoreBridge.getShared();
      if (wasmCore) {
        customTraffic.attachWasmCore(wasmCore);
      }
      customTraffic.rebuildAgents();
      for (let i = 0; i < 10; i++) customTraffic.update(0.05);
      expect(customTraffic.agents.length).toBeGreaterThan(0);
      for (const a of customTraffic.agents) {
        // Median half-width = 1.6m + vehicle half-width up to 1.06m => |dx| MUST exceed 2.66m!
        expect(Math.abs(a.position.x - -120)).toBeGreaterThan(2.66);
      }

      customTraffic.dispose();
      fp.dispose();
      restoredBldMgr.dispose();
      roadManager.dispose();
      bldMgr.dispose();
    });
  });
});
