/**
 * tests/challenger_m4_street_corridor_stress.test.ts
 *
 * Empirical Adversarial & Boundary Stress Test Suite — Challenger M4-2
 * Focus:
 * 1. Street Corridor Boundary Conditions (0 width, 0 length, no buildings, extreme H/W, no NaN/Infinity, exception safety)
 * 2. Spatial Classification & Extreme Ratios (H/W 0.5, 1.5, 0.1 without trees, 0.1 with trees)
 * 3. City-Level Data Lens 'street_aesthetic' Stability (0 buildings, 0 roads, isolated/far buildings, degenerate edges)
 * 4. Latency & Performance (<= 5 ms per evaluation)
 */

import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  analyzeStreetCorridor,
  classifyStreetHWRatio,
  calculateHeightVariationScore,
  calculateSetbackConsistencyScore,
  StreetCorridorSegmentInput,
  StreetCorridorAnalysisResult
} from '../src/aesthetics/StreetAnalyzer';
import { Engine, MaquetteDataLensType } from '../src/core/engine/Engine';
import { ROAD_PROFILES, RoadType, RoadEdge, RoadNode } from '../src/roads/RoadTypes';
import { BuildingInstance } from '../src/buildings/PrefabTypes';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';

describe('Challenger M4-2: Empirical Adversarial & Boundary Stress Harness', () => {

  // =========================================================================
  // 1. STREET CORRIDOR BOUNDARY CONDITIONS & INVARIANTS
  // =========================================================================
  describe('1. Street Corridor Boundary Conditions & Invariants', () => {
    it('1.1: Handles zero street width (clamped to >= 2.0m) without NaN or Infinity', () => {
      const input: StreetCorridorSegmentInput = {
        averageBuildingHeightMeters: 8.0,
        streetWidthMeters: 0,
        hasTrees: false
      };
      const res = analyzeStreetCorridor(input);

      expect(Number.isFinite(res.heightToWidthRatio)).toBe(true);
      expect(res.heightToWidthRatio).toBe(4.0); // 8.0 / 2.0
      expect(res.spatialStatus).toBe('terlalu sempit');
      expect(Number.isFinite(res.overallStreetAestheticScore)).toBe(true);
      expect(res.overallStreetAestheticScore).toBeGreaterThanOrEqual(0);
      expect(res.overallStreetAestheticScore).toBeLessThanOrEqual(100);
      expect(Number.isNaN(res.overallStreetAestheticScore)).toBe(false);
    });

    it('1.2: Handles negative street width and negative building height safely', () => {
      const input: StreetCorridorSegmentInput = {
        averageBuildingHeightMeters: -50.0,
        streetWidthMeters: -20.0,
        hasTrees: false
      };
      const res = analyzeStreetCorridor(input);

      // Both clamped to Math.max(2.0, x) -> 2.0 / 2.0 = 1.0
      expect(res.heightToWidthRatio).toBe(1.0);
      expect(Number.isFinite(res.heightToWidthRatio)).toBe(true);
      expect(Number.isFinite(res.overallStreetAestheticScore)).toBe(true);
      expect(res.overallStreetAestheticScore).toBeGreaterThanOrEqual(0);
      expect(res.overallStreetAestheticScore).toBeLessThanOrEqual(100);
    });

    it('1.3: Handles zero road length / zero lot frontage without division by zero', () => {
      const input: StreetCorridorSegmentInput = {
        averageBuildingHeightMeters: 6.0,
        streetWidthMeters: 12.0,
        hasTrees: false,
        buildingFrontageMeters: 0,
        lotFrontageMeters: 0 // Zero length corridor
      };
      const res = analyzeStreetCorridor(input);

      // Lot frontage <= 0 prevents division by zero, wallContinuity falls back to 80
      expect(res.wallContinuityPercentage).toBe(80);
      expect(Number.isFinite(res.wallContinuityPercentage)).toBe(true);
      expect(Number.isFinite(res.overallStreetAestheticScore)).toBe(true);
      expect(res.overallStreetAestheticScore).toBeGreaterThanOrEqual(0);
      expect(res.overallStreetAestheticScore).toBeLessThanOrEqual(100);
    });

    it('1.4: Handles empty corridor without neighboring buildings (empty arrays)', () => {
      const input: StreetCorridorSegmentInput = {
        averageBuildingHeightMeters: 0,
        streetWidthMeters: 10.0,
        hasTrees: false,
        buildingHeightsInRowFloors: [],
        setbackDistancesMeters: []
      };
      const res = analyzeStreetCorridor(input);

      // Clamped building height 2.0 / 10.0 = 0.20 (terlalu terbuka)
      expect(res.heightToWidthRatio).toBe(0.2);
      expect(res.spatialStatus).toBe('terlalu terbuka');
      expect(res.heightVariationScore).toBe(85);
      expect(res.setbackConsistencyScore).toBe(90);
      expect(Number.isFinite(res.overallStreetAestheticScore)).toBe(true);
      expect(res.overallStreetAestheticScore).toBeGreaterThanOrEqual(0);
      expect(res.overallStreetAestheticScore).toBeLessThanOrEqual(100);
    });

    it('1.5: Handles extreme frontage ratios: building frontage exceeding lot frontage (capped at 100%)', () => {
      const input: StreetCorridorSegmentInput = {
        averageBuildingHeightMeters: 7.0,
        streetWidthMeters: 14.0,
        hasTrees: true,
        buildingFrontageMeters: 500,
        lotFrontageMeters: 100
      };
      const res = analyzeStreetCorridor(input);

      expect(res.wallContinuityPercentage).toBe(100);
      expect(res.overallStreetAestheticScore).toBeLessThanOrEqual(100);
    });

    it('1.6: Handles single building neighbor row gracefully', () => {
      const input: StreetCorridorSegmentInput = {
        averageBuildingHeightMeters: 6.4,
        streetWidthMeters: 12.0,
        hasTrees: true,
        buildingHeightsInRowFloors: [2],
        setbackDistancesMeters: [3.5]
      };
      const res = analyzeStreetCorridor(input);

      expect(res.heightVariationScore).toBe(85);
      expect(res.setbackConsistencyScore).toBe(90);
      expect(res.overallStreetAestheticScore).toBeGreaterThanOrEqual(75);
    });

    it('1.7: Handles massive row of 500 identical buildings without stack overflow or performance degradation', () => {
      const row500 = Array(500).fill(3);
      const start = performance.now();
      const res = analyzeStreetCorridor({
        averageBuildingHeightMeters: 9.6,
        streetWidthMeters: 16.0,
        hasTrees: false,
        buildingHeightsInRowFloors: row500,
        identicalBuildingCount: 500,
        areBuildingsIdenticalInRow: true
      });
      const elapsed = performance.now() - start;

      expect(elapsed).toBeLessThan(10.0);
      expect(res.heightVariationScore).toBe(35);
      expect(res.warnings.some(w => w.includes('identik'))).toBe(true);
      expect(Number.isFinite(res.overallStreetAestheticScore)).toBe(true);
    });

    it('1.8: Handles severe skyline height disparities ([1, 50, 1, 50, 1]) with appropriate penalties', () => {
      const res = calculateHeightVariationScore([1, 50, 1, 50, 1], 0, false);
      expect(res.score).toBe(60);
      expect(res.warning).toContain('Lompatan tinggi');
    });

    it('1.9: Adversarial Fuzzing: 100 randomized boundary inputs never throw or produce NaN/Infinity', () => {
      const testCases: StreetCorridorSegmentInput[] = [];

      for (let i = 0; i < 100; i++) {
        testCases.push({
          averageBuildingHeightMeters: (i % 5 === 0) ? 0 : (i % 7 === 0) ? -10 : (i % 3 === 0) ? 1000 : i * 0.7,
          streetWidthMeters: (i % 4 === 0) ? 0 : (i % 6 === 0) ? -5 : (i % 11 === 0) ? 50000 : 2 + i * 0.5,
          hasTrees: i % 2 === 0,
          zoneType: i % 3 === 0 ? 'commercial' : i % 3 === 1 ? 'residential' : 'mixed',
          buildingFrontageMeters: (i % 8 === 0) ? undefined : i * 5,
          lotFrontageMeters: (i % 9 === 0) ? 0 : (i % 5 === 0) ? undefined : Math.max(1, i * 4),
          buildingHeightsInRowFloors: (i % 4 === 0) ? undefined : (i % 4 === 1) ? [] : Array.from({ length: (i % 20) + 1 }, (_, k) => (k * 3) % 15 + 1),
          setbackDistancesMeters: (i % 5 === 0) ? undefined : (i % 5 === 1) ? [] : Array.from({ length: (i % 10) + 1 }, (_, k) => (k * 1.5) % 10),
          areBuildingsIdenticalInRow: i % 6 === 0,
          identicalBuildingCount: i % 6 === 0 ? (i % 15) + 1 : 0
        });
      }

      for (const tc of testCases) {
        expect(() => {
          const res = analyzeStreetCorridor(tc);
          expect(Number.isFinite(res.heightToWidthRatio)).toBe(true);
          expect(Number.isFinite(res.wallContinuityPercentage)).toBe(true);
          expect(Number.isFinite(res.heightVariationScore)).toBe(true);
          expect(Number.isFinite(res.setbackConsistencyScore)).toBe(true);
          expect(Number.isFinite(res.overallStreetAestheticScore)).toBe(true);
          expect(res.overallStreetAestheticScore).toBeGreaterThanOrEqual(0);
          expect(res.overallStreetAestheticScore).toBeLessThanOrEqual(100);
          expect(['baik', 'terlalu sempit', 'terlalu terbuka']).toContain(res.spatialStatus);
        }).not.toThrow();
      }
    });
  });

  // =========================================================================
  // 2. SPATIAL CLASSIFICATION & EXTREME RATIOS
  // =========================================================================
  describe('2. Spatial Classification & Extreme Ratios (H/W 0.5, 1.5, 0.1)', () => {
    it('2.1: H/W = 0.5 is classified as "baik" (Ideal)', () => {
      const res = classifyStreetHWRatio(0.5, false, 'residential');
      expect(res.status).toBe('baik');
      expect(res.label).toContain('Ideal');
      expect(res.explanation).toContain('0.50');

      const fullAnalysis = analyzeStreetCorridor({
        averageBuildingHeightMeters: 6.0,
        streetWidthMeters: 12.0, // 6/12 = 0.5
        hasTrees: false
      });
      expect(fullAnalysis.heightToWidthRatio).toBe(0.5);
      expect(fullAnalysis.spatialStatus).toBe('baik');
    });

    it('2.2: H/W = 1.5 is classified as "terlalu sempit" (Urban Canyon)', () => {
      const res = classifyStreetHWRatio(1.5, false, 'residential');
      expect(res.status).toBe('terlalu sempit');
      expect(res.label).toContain('Terlalu Sempit');
      expect(res.explanation).toContain('lorong angin');

      const fullAnalysis = analyzeStreetCorridor({
        averageBuildingHeightMeters: 15.0,
        streetWidthMeters: 10.0, // 15/10 = 1.5
        hasTrees: false
      });
      expect(fullAnalysis.heightToWidthRatio).toBe(1.5);
      expect(fullAnalysis.spatialStatus).toBe('terlalu sempit');
      expect(fullAnalysis.warnings.length).toBeGreaterThan(0);
      expect(fullAnalysis.recommendations.some(r => r.includes('Perlebar') || r.includes('podium'))).toBe(true);
    });

    it('2.3: H/W = 0.1 without trees is classified as "terlalu terbuka"', () => {
      const res = classifyStreetHWRatio(0.1, false, 'residential');
      expect(res.status).toBe('terlalu terbuka');
      expect(res.label).toContain('Terlalu Terbuka');
      expect(res.explanation).toContain('sense of enclosure');

      const fullAnalysis = analyzeStreetCorridor({
        averageBuildingHeightMeters: 2.0,
        streetWidthMeters: 20.0, // 2/20 = 0.1
        hasTrees: false
      });
      expect(fullAnalysis.heightToWidthRatio).toBe(0.1);
      expect(fullAnalysis.spatialStatus).toBe('terlalu terbuka');
      expect(fullAnalysis.recommendations.some(r => r.includes('pohon') || r.includes('kanopi'))).toBe(true);
    });

    it('2.4: H/W = 0.1 with shade trees is rescued to "baik" (Terbuka Hijau)', () => {
      const res = classifyStreetHWRatio(0.1, true, 'residential');
      expect(res.status).toBe('baik');
      expect(res.label).toContain('Terbuka Hijau');
      expect(res.explanation).toContain('tajuk pepohonan');

      const fullAnalysis = analyzeStreetCorridor({
        averageBuildingHeightMeters: 2.0,
        streetWidthMeters: 20.0, // 2/20 = 0.1
        hasTrees: true
      });
      expect(fullAnalysis.heightToWidthRatio).toBe(0.1);
      expect(fullAnalysis.spatialStatus).toBe('baik');
      expect(fullAnalysis.statusLabel).toContain('Terbuka Hijau');
    });

    it('2.5: Boundary value H/W = 0.25 behaves correctly with and without trees', () => {
      const noTrees = classifyStreetHWRatio(0.25, false);
      expect(noTrees.status).toBe('terlalu terbuka');

      const withTrees = classifyStreetHWRatio(0.25, true);
      expect(withTrees.status).toBe('baik');
    });

    it('2.6: Boundary value H/W = 1.40 transitions to "terlalu sempit"', () => {
      const atBoundary = classifyStreetHWRatio(1.40, false);
      expect(atBoundary.status).toBe('terlalu sempit');

      const justBelow = classifyStreetHWRatio(1.39, false, 'commercial');
      expect(justBelow.status).toBe('baik'); // Commercial allows up to 1.20 ideal, but below 1.40 is acceptable
    });

    it('2.7: Commercial zone allows wider H/W range (up to 1.20) than residential (up to 0.80)', () => {
      const ratio = 1.0;
      const resComm = classifyStreetHWRatio(ratio, false, 'commercial');
      expect(resComm.status).toBe('baik');
      expect(resComm.label).toContain('Ideal');

      const resRes = classifyStreetHWRatio(ratio, false, 'residential');
      expect(resRes.status).toBe('baik');
      expect(resRes.label).toContain('Berimbang'); // Non-ideal residential is 'Berimbang' rather than 'Ideal'
    });
  });

  // =========================================================================
  // 3. CITY-LEVEL DATA LENS 'street_aesthetic' STABILITY
  // =========================================================================
  describe('3. City-Level Data Lens "street_aesthetic" Stability', () => {
    // Mock Materials and Engine context for testing setMaquetteDataLens
    function createMockEngineContext(options: {
      buildings?: BuildingInstance[];
      edges?: RoadEdge[];
      nodes?: RoadNode[];
      trees?: { x: number; z: number; type: string }[];
    }) {
      const mqMaterials = {
        neutral: new THREE.MeshBasicMaterial({ color: 0xcccccc }),
        good: new THREE.MeshBasicMaterial({ color: 0x10b981 }),
        warn: new THREE.MeshBasicMaterial({ color: 0xf59e0b }),
        bad: new THREE.MeshBasicMaterial({ color: 0xef4444 }),
        road: new THREE.MeshBasicMaterial({ color: 0x666666 }),
        grass: new THREE.MeshBasicMaterial({ color: 0x88cc88 })
      };

      const buildingMap = new Map<string, BuildingInstance>();
      const buildingGroups = new Map<string, THREE.Group>();

      for (const bld of options.buildings || []) {
        buildingMap.set(bld.id, bld);
        const grp = new THREE.Group();
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10), new THREE.MeshBasicMaterial({ color: 0xffffff }));
        grp.add(mesh);
        buildingGroups.set(bld.id, grp);
      }

      const edgeMap = new Map<string, RoadEdge>();
      for (const edge of options.edges || []) {
        edgeMap.set(edge.id, edge);
      }

      const nodeMap = new Map<string, RoadNode>();
      for (const node of options.nodes || []) {
        nodeMap.set(node.id, node);
      }

      const landscapeItems = new Map<string, any>();
      (options.trees || []).forEach((t, idx) => {
        landscapeItems.set(`tree_${idx}`, {
          position: new THREE.Vector3(t.x, 0, t.z),
          type: t.type
        });
      });

      const mockContext: any = {
        currentMaquetteLens: 'none' as MaquetteDataLensType,
        isMaquetteMode: true,
        maquetteOriginalMaterials: new Map<THREE.Mesh, any>(),
        buildingManager: {
          buildings: buildingMap,
          getBuildingGroup: (id: string) => buildingGroups.get(id)
        },
        roadManager: {
          graph: {
            edges: edgeMap,
            nodes: nodeMap
          }
        },
        landscapeManager: {
          items: landscapeItems
        },
        lotManager: {
          lots: new Map()
        },
        terrain: null
      };

      return { mockContext, buildingGroups };
    }

    it('3.1: Empty city (0 buildings, 0 roads) executes cleanly without throwing or crashing', () => {
      const { mockContext } = createMockEngineContext({ buildings: [], edges: [], nodes: [] });

      expect(() => {
        Engine.prototype.setMaquetteDataLens.call(mockContext, 'street_aesthetic');
      }).not.toThrow();

      expect(mockContext.currentMaquetteLens).toBe('street_aesthetic');
    });

    it('3.2: City with buildings but 0 roads: all buildings cleanly assigned mq.warn', () => {
      const buildings: BuildingInstance[] = [
        {
          id: 'isolated_bld_1',
          name: 'Gedung Terisolasi 1',
          presetKey: 'ruko_2fl',
          category: 'commercial',
          position: new THREE.Vector3(100, 0, 100),
          rotationY: 0,
          width: 10,
          length: 12,
          floorCount: 2,
          floorHeight: 3.2,
          roofType: 'flat',
          roofOverhang: 0.5,
          wallMaterial: 'concrete',
          wallColor: '#ffffff',
          roofMaterial: 'concrete'
        },
        {
          id: 'isolated_bld_2',
          name: 'Gedung Terisolasi 2',
          presetKey: 'rumah_1fl',
          category: 'residential',
          position: new THREE.Vector3(-200, 0, -200),
          rotationY: 0,
          width: 8,
          length: 10,
          floorCount: 1,
          floorHeight: 3.0,
          roofType: 'gable',
          roofOverhang: 0.8,
          wallMaterial: 'brick',
          wallColor: '#ffffff',
          roofMaterial: 'clay_tile'
        }
      ];

      const { mockContext, buildingGroups } = createMockEngineContext({
        buildings,
        edges: [],
        nodes: []
      });

      const mq = MaterialLibrary.getInstance().maquetteMaterials;
      Engine.prototype.setMaquetteDataLens.call(mockContext, 'street_aesthetic');

      for (const bld of buildings) {
        const grp = buildingGroups.get(bld.id)!;
        const mesh = grp.children[0] as THREE.Mesh;
        expect(mesh.material).toBe(mq.warn);
      }
    });

    it('3.3: City with buildings far from any road (e.g. 50,000m away) resolves safely without NaN', () => {
      const buildings: BuildingInstance[] = [
        {
          id: 'far_bld',
          name: 'Gedung Antah Berantah',
          presetKey: 'ruko_2fl',
          category: 'commercial',
          position: new THREE.Vector3(50000, 0, 50000),
          rotationY: 0,
          width: 10,
          length: 12,
          floorCount: 2,
          floorHeight: 3.2,
          roofType: 'flat',
          roofOverhang: 0.5,
          wallMaterial: 'concrete',
          wallColor: '#ffffff',
          roofMaterial: 'concrete'
        }
      ];

      const nodes: RoadNode[] = [
        { id: 'n1', position: new THREE.Vector3(0, 0, 0), connectedEdgeIds: ['e1'] },
        { id: 'n2', position: new THREE.Vector3(100, 0, 0), connectedEdgeIds: ['e1'] }
      ];

      const edges: RoadEdge[] = [
        {
          id: 'e1',
          startNodeId: 'n1',
          endNodeId: 'n2',
          type: 'arterial',
          controlPoints: [new THREE.Vector3(0, 0, 0), new THREE.Vector3(33, 0, 0), new THREE.Vector3(66, 0, 0), new THREE.Vector3(100, 0, 0)],
          length: 100
        }
      ];

      const { mockContext, buildingGroups } = createMockEngineContext({ buildings, edges, nodes });

      expect(() => {
        Engine.prototype.setMaquetteDataLens.call(mockContext, 'street_aesthetic');
      }).not.toThrow();

      const grp = buildingGroups.get('far_bld')!;
      const mesh = grp.children[0] as THREE.Mesh;
      expect(mesh.material).toBeDefined();
    });

    it('3.4: Zero-length road edge (p1 === p2) does not trigger division by zero in projection', () => {
      const buildings: BuildingInstance[] = [
        {
          id: 'bld_zero_road',
          name: 'Gedung Dekat Simpang Nol',
          presetKey: 'ruko_2fl',
          category: 'commercial',
          position: new THREE.Vector3(5, 0, 5),
          rotationY: 0,
          width: 10,
          length: 12,
          floorCount: 2,
          floorHeight: 3.2,
          roofType: 'flat',
          roofOverhang: 0.5,
          wallMaterial: 'concrete',
          wallColor: '#ffffff',
          roofMaterial: 'concrete'
        }
      ];

      const nodes: RoadNode[] = [
        { id: 'n1', position: new THREE.Vector3(0, 0, 0), connectedEdgeIds: ['e_zero'] },
        { id: 'n2', position: new THREE.Vector3(0, 0, 0), connectedEdgeIds: ['e_zero'] } // Exact same coordinate!
      ];

      const edges: RoadEdge[] = [
        {
          id: 'e_zero',
          startNodeId: 'n1',
          endNodeId: 'n2',
          type: 'local',
          controlPoints: [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 0)],
          length: 0
        }
      ];

      const { mockContext, buildingGroups } = createMockEngineContext({ buildings, edges, nodes });

      expect(() => {
        Engine.prototype.setMaquetteDataLens.call(mockContext, 'street_aesthetic');
      }).not.toThrow();

      const grp = buildingGroups.get('bld_zero_road')!;
      const mesh = grp.children[0] as THREE.Mesh;
      expect(mesh.material).toBeDefined();
    });

    it('3.5: Broken road graph (edge referencing non-existent nodes) is skipped safely', () => {
      const buildings: BuildingInstance[] = [
        {
          id: 'bld_broken',
          name: 'Gedung Jalan Rusak',
          presetKey: 'ruko_2fl',
          category: 'commercial',
          position: new THREE.Vector3(10, 0, 10),
          rotationY: 0,
          width: 10,
          length: 12,
          floorCount: 2,
          floorHeight: 3.2,
          roofType: 'flat',
          roofOverhang: 0.5,
          wallMaterial: 'concrete',
          wallColor: '#ffffff',
          roofMaterial: 'concrete'
        }
      ];

      const edges: RoadEdge[] = [
        {
          id: 'e_dangling',
          startNodeId: 'missing_n1',
          endNodeId: 'missing_n2',
          type: 'local',
          controlPoints: [],
          length: 50
        }
      ];

      const { mockContext, buildingGroups } = createMockEngineContext({
        buildings,
        edges,
        nodes: [] // Nodes map is empty
      });

      const mq = MaterialLibrary.getInstance().maquetteMaterials;
      expect(() => {
        Engine.prototype.setMaquetteDataLens.call(mockContext, 'street_aesthetic');
      }).not.toThrow();

      const grp = buildingGroups.get('bld_broken')!;
      const mesh = grp.children[0] as THREE.Mesh;
      expect(mesh.material).toBe(mq.warn);
    });

    it('3.6: Evaluates buildings based on street aesthetic score thresholds (good >= 75 gets mq.good, canyon gets mq.warn)', () => {
      // 1. Good building: 2-story building on 14m boulevard (H/W ~ 0.46, ideal), with trees
      const goodBld: BuildingInstance = {
        id: 'good_bld',
        name: 'Gedung Ideal Tropis',
        presetKey: 'ruko_2fl',
        category: 'commercial',
        position: new THREE.Vector3(10, 0, 10),
        rotationY: 0,
        width: 10,
        length: 12,
        floorCount: 2,
        floorHeight: 3.2,
        roofType: 'flat',
        roofOverhang: 0.5,
        wallMaterial: 'concrete',
        wallColor: '#ffffff',
        roofMaterial: 'concrete'
      };

      // 2. Severe canyon building: 16-story tower on narrow 4m alley (H/W ~ 12.8, severe urban canyon)
      const canyonBld: BuildingInstance = {
        id: 'canyon_bld',
        name: 'Menara Terlalu Tinggi',
        presetKey: 'tower_16fl',
        category: 'commercial',
        position: new THREE.Vector3(10, 0, 500),
        rotationY: 0,
        width: 10,
        length: 12,
        floorCount: 16,
        floorHeight: 3.2,
        roofType: 'flat',
        roofOverhang: 0.5,
        wallMaterial: 'concrete',
        wallColor: '#ffffff',
        roofMaterial: 'concrete'
      };

      const nodes: RoadNode[] = [
        { id: 'n1', position: new THREE.Vector3(0, 0, 0), connectedEdgeIds: ['e_wide'] },
        { id: 'n2', position: new THREE.Vector3(100, 0, 0), connectedEdgeIds: ['e_wide'] },
        { id: 'n3', position: new THREE.Vector3(0, 0, 490), connectedEdgeIds: ['e_narrow'] },
        { id: 'n4', position: new THREE.Vector3(100, 0, 490), connectedEdgeIds: ['e_narrow'] }
      ];

      const edges: RoadEdge[] = [
        {
          id: 'e_wide',
          startNodeId: 'n1',
          endNodeId: 'n2',
          type: 'arterial',
          customProfile: { width: 14.0 },
          controlPoints: [new THREE.Vector3(0, 0, 0), new THREE.Vector3(100, 0, 0)],
          length: 100
        },
        {
          id: 'e_narrow',
          startNodeId: 'n3',
          endNodeId: 'n4',
          type: 'alley',
          customProfile: { width: 4.0 },
          controlPoints: [new THREE.Vector3(0, 0, 490), new THREE.Vector3(100, 0, 490)],
          length: 100
        }
      ];

      const trees = [{ x: 12, z: 12, type: 'tree_ketapang' }];

      const { mockContext, buildingGroups } = createMockEngineContext({
        buildings: [goodBld, canyonBld],
        edges,
        nodes,
        trees
      });

      const mq = MaterialLibrary.getInstance().maquetteMaterials;
      Engine.prototype.setMaquetteDataLens.call(mockContext, 'street_aesthetic');

      const goodMesh = buildingGroups.get('good_bld')!.children[0] as THREE.Mesh;
      const canyonMesh = buildingGroups.get('canyon_bld')!.children[0] as THREE.Mesh;

      // Good building scores >= 75 (88 points) -> mq.good
      expect(goodMesh.material).toBe(mq.good);
      // Canyon building with H/W 12.8 scores 69 (range 50-74) -> mq.warn
      expect(canyonMesh.material).toBe(mq.warn);
    });

    it('3.7: Switching from "street_aesthetic" back to "none" cleanly restores original materials', () => {
      const bld: BuildingInstance = {
        id: 'restore_bld',
        name: 'Gedung Pemulihan',
        presetKey: 'ruko_2fl',
        category: 'commercial',
        position: new THREE.Vector3(10, 0, 10),
        rotationY: 0,
        width: 10,
        length: 12,
        floorCount: 2,
        floorHeight: 3.2,
        roofType: 'flat',
        roofOverhang: 0.5,
        wallMaterial: 'concrete',
        wallColor: '#ffffff',
        roofMaterial: 'concrete'
      };

      const originalMat = new THREE.MeshStandardMaterial({ color: 0x123456 });
      const { mockContext, buildingGroups } = createMockEngineContext({
        buildings: [bld],
        edges: [],
        nodes: []
      });

      const mesh = buildingGroups.get('restore_bld')!.children[0] as THREE.Mesh;
      mesh.material = originalMat;

      // Activate lens
      Engine.prototype.setMaquetteDataLens.call(mockContext, 'street_aesthetic');
      expect(mesh.material).not.toBe(originalMat);

      // Deactivate lens back to 'none'
      Engine.prototype.setMaquetteDataLens.call(mockContext, 'none');
      expect(mesh.material).toBe(originalMat);
    });
  });

  // =========================================================================
  // 4. LATENCY & PERFORMANCE HARNESS (<= 5 ms per evaluation)
  // =========================================================================
  describe('4. Latency & Performance Harness (Strict <= 5ms Constraint)', () => {
    it('4.1: Evaluates 1,000 distinct street corridor scenarios with average latency <= 5.0ms', () => {
      const scenarios: StreetCorridorSegmentInput[] = [];

      for (let i = 0; i < 1000; i++) {
        scenarios.push({
          averageBuildingHeightMeters: 3.2 + (i % 15) * 1.5,
          streetWidthMeters: 6.0 + (i % 8) * 2.0,
          hasTrees: i % 2 === 0,
          zoneType: i % 3 === 0 ? 'residential' : i % 3 === 1 ? 'commercial' : 'mixed',
          buildingFrontageMeters: (i % 10) * 8 + 10,
          lotFrontageMeters: 100,
          buildingHeightsInRowFloors: Array.from({ length: (i % 8) + 2 }, (_, k) => 1 + (k % 4)),
          setbackDistancesMeters: Array.from({ length: (i % 8) + 2 }, (_, k) => 3.0 + (k % 3) * 0.5)
        });
      }

      // Warm-up JIT before latency measurement
      for (let i = 0; i < 20; i++) {
        analyzeStreetCorridor(scenarios[i]);
      }

      const times: number[] = [];
      for (const scenario of scenarios) {
        const t0 = performance.now();
        const res = analyzeStreetCorridor(scenario);
        const t1 = performance.now();
        times.push(t1 - t0);
        expect(res.overallStreetAestheticScore).toBeDefined();
      }

      const totalTime = times.reduce((a, b) => a + b, 0);
      const avgLatency = totalTime / times.length;
      times.sort((a, b) => a - b);
      const p95Latency = times[Math.floor(times.length * 0.95)];

      // Average latency must be well below 5.0ms (empirically < 0.05ms)
      expect(avgLatency, `Average latency ${avgLatency.toFixed(3)}ms exceeded 5.0ms!`).toBeLessThan(5.0);

      // 95th percentile latency must be strictly <= 5.0ms
      expect(p95Latency, `P95 latency ${p95Latency.toFixed(3)}ms exceeded 5.0ms!`).toBeLessThan(5.0);
    });

    it('4.2: Evaluates high-burst complex corridor with 100-building row under tight timing', () => {
      const complexRow = Array.from({ length: 100 }, (_, i) => 1 + (i % 6));
      const complexSetbacks = Array.from({ length: 100 }, (_, i) => 2.0 + (i % 5) * 0.4);

      const complexInput: StreetCorridorSegmentInput = {
        averageBuildingHeightMeters: 12.0,
        streetWidthMeters: 20.0,
        hasTrees: true,
        zoneType: 'commercial',
        buildingFrontageMeters: 800,
        lotFrontageMeters: 1000,
        buildingHeightsInRowFloors: complexRow,
        setbackDistancesMeters: complexSetbacks,
        identicalBuildingCount: 0,
        areBuildingsIdenticalInRow: false
      };

      const start = performance.now();
      for (let i = 0; i < 50; i++) {
        analyzeStreetCorridor(complexInput);
      }
      const elapsedTotal = performance.now() - start;
      const avgPerCall = elapsedTotal / 50;

      expect(avgPerCall).toBeLessThan(1.0); // Sub-millisecond even with 100 buildings and setbacks
    });
  });

});
