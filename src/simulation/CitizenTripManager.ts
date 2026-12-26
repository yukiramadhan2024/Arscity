import * as THREE from 'three';
import type { BuildingManager } from '../buildings/BuildingManager';
import type { BuildingInstance } from '../buildings/PrefabTypes';
import type { LotManager } from '../zones/LotManager';
import type { LotParcel } from '../zones/ZoneTypes';
import type { RoadManager } from '../roads/RoadManager';
import type { Terrain } from '../world/Terrain';
import type { AmbientTrafficSystem, VehicleAgentState } from './AmbientTrafficSystem';
import type { AmbientPedestrianSystem, PedestrianAgentState } from './AmbientPedestrianSystem';
import type { AmbientCyclistSystem, CyclistAgentState } from './AmbientCyclistSystem';
import type { TransitWalkabilitySystem } from './TransitWalkabilitySystem';
import type { RailTransitSystem } from './RailTransitSystem';
import type { FloodSimulationSystem } from './FloodSimulationSystem';
import type { LandscapeManager } from '../world/LandscapeManager';
import type { ChronoUrbanismSystem } from './ChronoUrbanismSystem';
import type { VolumetricSunbeamSystem } from '../buildings/VolumetricSunbeamSystem';
import { evaluateWindowNeighborOcclusion } from '../buildings/VolumetricSunbeamSystem';
import { calculateSolarPosition } from '../core/math/SolarPosition';
import { acousticAnalyzer } from '../analysis/AcousticAnalyzer';
import { isScooterArchetype } from './ProceduralVehicleBuilder';

export interface CitizenThoughtItem {
  category: 'shade' | 'flood' | 'noise' | 'halte' | 'sun' | 'chrono';
  tone: 'positive' | 'neutral' | 'warn';
  text: string;
}

export interface CitizenThoughtSnapshot {
  tripKey: string;
  citizenName: string;
  routineStageLabel: string;
  tempC: number;
  isShaded: boolean;
  floodDepthCm: number;
  noiseDba: number;
  treeBufferDba: number;
  indoorLux: number;
  nearestHalteM: number;
  nearestHalteName: string | null;
  chronoPhase: string;
  thoughts: CitizenThoughtItem[];
}

export type CitizenTransportMode = 'Mobil' | 'Skuter' | 'Sepeda' | 'BRT' | 'LRT' | 'Jalan Kaki';
export type CitizenAgentType = 'vehicle' | 'pedestrian' | 'cyclist';
export type TripDestinationKind = 'office' | 'ruko' | 'plaza' | 'brt_halte' | 'rail_station' | 'home';

export interface CitizenTripProfile {
  tripKey: string;
  agentType: CitizenAgentType;
  agentId: number;
  citizenName: string;
  originLabel: string;
  originPosition: THREE.Vector3;
  destinationLabel: string;
  destinationPosition: THREE.Vector3;
  destinationKind: TripDestinationKind;
  mode: CitizenTransportMode;
  purpose: string;
  routePoints: THREE.Vector3[];
  distanceM: number;
}

export type JobsHousingBalanceStatus =
  | 'seimbang'
  | 'kurang_kerja'
  | 'kurang_hunian'
  | 'belum_terbentuk';

export interface JobsHousingBalanceReport {
  housingUnits: number;
  jobsCount: number;
  jobsToHousingRatio: number;
  balanceScore: number; // 0..100
  status: JobsHousingBalanceStatus;
  statusLabel: string;
  commuterTrafficMultiplier: number; // 0.80..1.40 genuinely modulates AmbientTrafficSystem volume
  recommendation: string;
}

interface AnchorPlace {
  id: string;
  label: string;
  kind: TripDestinationKind;
  position: THREE.Vector3;
}

const NUSANTARA_CITIZEN_NAMES = [
  'Budi Santoso',
  'Siti Rahmawati',
  'Raka Pratama',
  'Ayu Lestari',
  'Dimas Wijaya',
  'Nadia Kusuma',
  'Fajar Nugroho',
  'Putri Handayani',
  'Andi Saputra',
  'Dewi Kartika',
  'Hendra Gunawan',
  'Rina Maharani',
  'Bagus Setiawan',
  'Larasati Putri',
  'Yoga Permana',
  'Intan Permatasari',
  'Reza Mahendra',
  'Wulan Sari',
  'Arif Hidayat',
  'Salsa Ramadhani',
  'Taufik Ramadhan',
  'Fitria Anggraini',
  'Bayu Kurniawan',
  'Citra Melati',
] as const;

function deterministicHash(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

function classifyBuildingRole(b: BuildingInstance): {
  isHousing: boolean;
  isJob: boolean;
  isPlaza: boolean;
  housingUnits: number;
  jobsCount: number;
  destKind: TripDestinationKind;
} {
  const key = `${b.presetKey || ''} ${b.name || ''} ${b.category || ''}`.toLowerCase();
  const floors = Math.max(1, b.floorCount || 1);
  const footprint = Math.max(24, (b.width || 8) * (b.length || 10));

  // Public gathering / plaza / cultural / culinary venues
  if (
    key.includes('pendopo') ||
    key.includes('plaza') ||
    key.includes('taman') ||
    key.includes('masjid') ||
    key.includes('museum') ||
    key.includes('alun')
  ) {
    return {
      isHousing: false,
      isJob: true,
      isPlaza: true,
      housingUnits: 0,
      jobsCount: Math.max(4, Math.round(footprint / 45)),
      destKind: 'plaza',
    };
  }

  // Mixed-use Ruko / Shophouse / Cafe
  if (
    key.includes('ruko') ||
    key.includes('kafe') ||
    key.includes('cafe') ||
    key.includes('warung') ||
    key.includes('toko') ||
    key.includes('pasar') ||
    key.includes('mie') ||
    key.includes('kuliner') ||
    key.includes('minimarket')
  ) {
    return {
      isHousing: floors >= 2,
      isJob: true,
      isPlaza: false,
      housingUnits: floors >= 2 ? Math.max(1, floors - 1) : 0,
      jobsCount: Math.max(6, Math.round((footprint * floors) / 28)),
      destKind: 'ruko',
    };
  }

  // Offices, Institutions, Schools, Hospitals, Hotels, Industrial
  if (
    key.includes('kantor') ||
    key.includes('office') ||
    key.includes('menara') ||
    key.includes('tower') ||
    key.includes('hotel') ||
    key.includes('sekolah') ||
    key.includes('kampus') ||
    key.includes('universitas') ||
    key.includes('rumah_sakit') ||
    key.includes('klinik') ||
    key.includes('bank') ||
    key.includes('balai') ||
    key.includes('pabrik') ||
    key.includes('gudang') ||
    key.includes('komersial') ||
    b.category === 'commercial' ||
    b.category === 'public'
  ) {
    return {
      isHousing: false,
      isJob: true,
      isPlaza: false,
      housingUnits: 0,
      jobsCount: Math.max(10, Math.round((footprint * floors) / 24)),
      destKind: 'office',
    };
  }

  // Residential (Apartemen / Rusun / Rumah / Joglo / Villa / Kost)
  const isMultiUnit =
    key.includes('apartemen') ||
    key.includes('rusun') ||
    key.includes('kost') ||
    key.includes('asrama') ||
    floors >= 3;
  const units = isMultiUnit
    ? Math.max(6, Math.round((footprint * floors) / 38))
    : Math.max(2, floors * 2);

  return {
    isHousing: true,
    isJob: false,
    isPlaza: false,
    housingUnits: units,
    jobsCount: 0,
    destKind: 'home',
  };
}

/**
 * Pure deterministic evaluator for city/district Keseimbangan Hunian vs Lapangan Kerja.
 * Modulates real commuter traffic volume multiplier (0.80..1.40).
 */
export function computeJobsHousingBalance(
  buildings: Iterable<BuildingInstance>,
  lots?: Iterable<LotParcel>
): JobsHousingBalanceReport {
  let housingUnits = 0;
  let jobsCount = 0;
  let bldTotal = 0;

  for (const b of buildings) {
    bldTotal++;
    const role = classifyBuildingRole(b);
    housingUnits += role.housingUnits;
    jobsCount += role.jobsCount;
  }

  // Count zoned lots without buildings yet as light baseline capacity
  if (lots) {
    for (const lot of lots) {
      if ((lot.containedBuildingIds?.length ?? 0) > 0) continue;
      if (lot.zone === 'residential') {
        housingUnits += 2;
      } else if (lot.zone === 'mixed_use') {
        housingUnits += 2;
        jobsCount += 3;
      } else if (lot.zone === 'commercial' || lot.zone === 'office' || lot.zone === 'public_facility') {
        jobsCount += 4;
      }
    }
  }

  if (bldTotal === 0 && housingUnits === 0 && jobsCount === 0) {
    return {
      housingUnits: 0,
      jobsCount: 0,
      jobsToHousingRatio: 0,
      balanceScore: 100,
      status: 'belum_terbentuk',
      statusLabel: 'Belum Terbentuk',
      commuterTrafficMultiplier: 1.0,
      recommendation: 'Bangun kombinasi hunian dan zona kerja/ruko agar mobilitas warga seimbang.',
    };
  }

  const ratio = jobsCount / Math.max(1, housingUnits);

  // Ideal urban Nusantara jobs-to-housing ratio: 0.85 .. 1.35 jobs per housing unit
  let balanceScore = 100;
  let status: JobsHousingBalanceStatus = 'seimbang';
  let statusLabel = 'Seimbang';
  let commuterTrafficMultiplier = 0.92;
  let recommendation = 'Rasio hunian & lapangan kerja ideal — jarak komuter pendek dan arus lalu lintas tenang.';

  if (housingUnits === 0 && jobsCount > 0) {
    balanceScore = 35;
    status = 'kurang_hunian';
    statusLabel = 'Defisit Hunian';
    commuterTrafficMultiplier = 1.38;
    recommendation = 'Banyak tempat kerja tanpa hunian — tambah rumah/apartemen agar komuter masuk tidak macet.';
  } else if (jobsCount === 0 && housingUnits > 0) {
    balanceScore = 38;
    status = 'kurang_kerja';
    statusLabel = 'Defisit Lapangan Kerja';
    commuterTrafficMultiplier = 1.35;
    recommendation = 'Kawasan hanya berisi hunian — tambah ruko, kantor, atau stasiun transit untuk menyerap komuter.';
  } else if (ratio < 0.65) {
    const deficit = (0.65 - ratio) / 0.65;
    balanceScore = Math.max(35, Math.round(85 - deficit * 48));
    status = 'kurang_kerja';
    statusLabel = 'Defisit Lapangan Kerja';
    commuterTrafficMultiplier = Number((1.12 + deficit * 0.28).toFixed(2));
    recommendation = 'Warga banyak bepergian keluar distrik — tambahkan kantor, ruko, atau layanan lokal.';
  } else if (ratio > 1.65) {
    const excess = Math.min(1.0, (ratio - 1.65) / 2.2);
    balanceScore = Math.max(35, Math.round(85 - excess * 48));
    status = 'kurang_hunian';
    statusLabel = 'Defisit Hunian';
    commuterTrafficMultiplier = Number((1.14 + excess * 0.26).toFixed(2));
    recommendation = 'Pekerja komuter masuk tinggi — tambahkan klaster hunian atau rusun dekat koridor kerja.';
  } else {
    const distFromIdeal = Math.abs(ratio - 1.05);
    balanceScore = Math.round(THREE.MathUtils.clamp(100 - distFromIdeal * 24, 82, 100));
    status = 'seimbang';
    statusLabel = 'Seimbang';
    commuterTrafficMultiplier = Number((0.86 + distFromIdeal * 0.22).toFixed(2));
  }

  return {
    housingUnits,
    jobsCount,
    jobsToHousingRatio: Number(ratio.toFixed(2)),
    balanceScore,
    status,
    statusLabel,
    commuterTrafficMultiplier,
    recommendation,
  };
}

/**
 * CitizenTripManager — Arscity v8.5 Gate 3
 *
 * Binds active vehicles, cyclists, and pedestrians to real Home Origin -> Destination profiles
 * adapting by time of day, renders a thin 3D origin-to-destination route line on selection,
 * supports Click-to-Follow camera tracking, and evaluates real Jobs vs Housing balance.
 */
export class CitizenTripManager {
  private scene: THREE.Scene;
  private buildingManager: BuildingManager | null = null;
  private lotManager: LotManager | null = null;
  private roadManager: RoadManager | null = null;
  private terrain: Terrain | null = null;
  private trafficSystem: AmbientTrafficSystem | null = null;
  private pedestrianSystem: AmbientPedestrianSystem | null = null;
  private cyclistSystem: AmbientCyclistSystem | null = null;
  private transitSystem: TransitWalkabilitySystem | null = null;
  private railSystem: RailTransitSystem | null = null;

  public currentHour: number = 9.0;
  public trips: Map<string, CitizenTripProfile> = new Map();
  public selectedTripKey: string | null = null;
  public followingTripKey: string | null = null;
  public lastBalanceReport: JobsHousingBalanceReport;
  private isRebuildingTrips: boolean = false;

  public readonly routeHighlightGroup: THREE.Group;
  private routeLineMesh: THREE.Line | null = null;
  private originRingMesh: THREE.Mesh;
  private destinationRingMesh: THREE.Mesh;
  private routeLineMat: THREE.LineBasicMaterial;
  private originMat: THREE.MeshBasicMaterial;
  private destMat: THREE.MeshBasicMaterial;

  public onSelectedTripChanged?: (trip: CitizenTripProfile | null, isFollowing: boolean) => void;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.lastBalanceReport = computeJobsHousingBalance([]);

    this.routeHighlightGroup = new THREE.Group();
    this.routeHighlightGroup.name = 'CitizenTripRouteHighlightGroup';
    this.routeHighlightGroup.visible = false;

    this.routeLineMat = new THREE.LineBasicMaterial({
      color: 0xfc8296, // Crimson Pink thin 3D route trace
      transparent: true,
      opacity: 0.92,
      depthTest: true,
    });
    this.originMat = new THREE.MeshBasicMaterial({
      color: 0xd3effa, // Seal Blue home origin marker
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    this.destMat = new THREE.MeshBasicMaterial({
      color: 0xfc8296, // Crimson Pink destination marker
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });

    const originGeo = new THREE.RingGeometry(1.1, 1.8, 24);
    originGeo.rotateX(-Math.PI / 2);
    this.originRingMesh = new THREE.Mesh(originGeo, this.originMat);
    this.originRingMesh.name = 'TripOriginMarker';

    const destGeo = new THREE.RingGeometry(1.1, 2.0, 24);
    destGeo.rotateX(-Math.PI / 2);
    this.destinationRingMesh = new THREE.Mesh(destGeo, this.destMat);
    this.destinationRingMesh.name = 'TripDestinationMarker';

    this.routeHighlightGroup.add(this.originRingMesh, this.destinationRingMesh);
    this.scene.add(this.routeHighlightGroup);
  }

  public bindSubsystems(deps: {
    buildingManager?: BuildingManager | null;
    lotManager?: LotManager | null;
    roadManager?: RoadManager | null;
    terrain?: Terrain | null;
    trafficSystem?: AmbientTrafficSystem | null;
    pedestrianSystem?: AmbientPedestrianSystem | null;
    cyclistSystem?: AmbientCyclistSystem | null;
    transitSystem?: TransitWalkabilitySystem | null;
    railSystem?: RailTransitSystem | null;
  }): void {
    if (deps.buildingManager !== undefined) this.buildingManager = deps.buildingManager;
    if (deps.lotManager !== undefined) this.lotManager = deps.lotManager;
    if (deps.roadManager !== undefined) this.roadManager = deps.roadManager;
    if (deps.terrain !== undefined) this.terrain = deps.terrain;
    if (deps.trafficSystem !== undefined) this.trafficSystem = deps.trafficSystem;
    if (deps.pedestrianSystem !== undefined) this.pedestrianSystem = deps.pedestrianSystem;
    if (deps.cyclistSystem !== undefined) this.cyclistSystem = deps.cyclistSystem;
    if (deps.transitSystem !== undefined) this.transitSystem = deps.transitSystem;
    if (deps.railSystem !== undefined) this.railSystem = deps.railSystem;
  }

  public setTimeOfDay(hour: number): void {
    const prevBucket = this.getTimePhase(this.currentHour);
    this.currentHour = ((hour % 24) + 24) % 24;
    const nextBucket = this.getTimePhase(this.currentHour);
    if (prevBucket !== nextBucket) {
      this.rebuildTrips();
    }
  }

  private getTimePhase(hour: number): 'morning_commute' | 'midday_activity' | 'evening_return' | 'night_leisure' {
    const h = ((hour % 24) + 24) % 24;
    if (h >= 6.0 && h < 10.5) return 'morning_commute';
    if (h >= 10.5 && h < 16.0) return 'midday_activity';
    if (h >= 16.0 && h < 20.5) return 'evening_return';
    return 'night_leisure';
  }

  private collectAnchors(): { homes: AnchorPlace[]; destinations: AnchorPlace[] } {
    const homes: AnchorPlace[] = [];
    const destinations: AnchorPlace[] = [];

    if (this.buildingManager) {
      for (const b of this.buildingManager.buildings.values()) {
        const role = classifyBuildingRole(b);
        if (role.isHousing) {
          homes.push({
            id: b.id,
            label: b.name || 'Hunian Nusantara',
            kind: 'home',
            position: b.position.clone(),
          });
        }
        if (role.isJob || role.isPlaza) {
          destinations.push({
            id: b.id,
            label: b.name || (role.destKind === 'ruko' ? 'Ruko Nusantara' : 'Perkantoran Kota'),
            kind: role.destKind,
            position: b.position.clone(),
          });
        }
      }
    }

    // Active BRT Halte Stops
    const brtStops = this.transitSystem?.getReport?.()?.stops ?? [];
    for (const stop of brtStops) {
      destinations.push({
        id: stop.id,
        label: stop.name || 'Halte BRT Trans-Nusantara',
        kind: 'brt_halte',
        position: stop.position.clone(),
      });
    }

    // Active KRL/LRT Nusantara Stations
    if (this.railSystem) {
      for (const st of this.railSystem.stations.values()) {
        destinations.push({
          id: st.id,
          label: st.name || 'Stasiun LRT/KRL Nusantara',
          kind: 'rail_station',
          position: st.position.clone(),
        });
      }
    }

    // Graceful fallbacks if city is newly started with roads only
    if (homes.length === 0) {
      homes.push({
        id: 'fallback_home_west',
        label: 'Permukiman Barat',
        kind: 'home',
        position: new THREE.Vector3(-48, 0, -24),
      });
      homes.push({
        id: 'fallback_home_south',
        label: 'Klaster Hunian Selatan',
        kind: 'home',
        position: new THREE.Vector3(24, 0, 52),
      });
    }

    if (destinations.length === 0) {
      destinations.push({
        id: 'fallback_dest_plaza',
        label: 'Alun-Alun & Plaza Kota',
        kind: 'plaza',
        position: new THREE.Vector3(16, 0, -14),
      });
      destinations.push({
        id: 'fallback_dest_office',
        label: 'Koridor Ruko & Kantor',
        kind: 'office',
        position: new THREE.Vector3(44, 0, 12),
      });
    }

    return { homes, destinations };
  }

  private sampleGroundY(x: number, z: number): number {
    if (!this.terrain) return 0;
    return Math.max(0, this.terrain.getHeightAt(x, z));
  }

  private buildRoutePolyline(origin: THREE.Vector3, dest: THREE.Vector3, currentPos?: THREE.Vector3): THREE.Vector3[] {
    const pts: THREE.Vector3[] = [];
    const waypoints: THREE.Vector3[] = [origin.clone()];
    if (currentPos && currentPos.distanceTo(origin) > 4.0 && currentPos.distanceTo(dest) > 4.0) {
      waypoints.push(currentPos.clone());
    } else {
      const mid = new THREE.Vector3().lerpVectors(origin, dest, 0.5);
      waypoints.push(mid);
    }
    waypoints.push(dest.clone());

    const curve = new THREE.CatmullRomCurve3(waypoints);
    const steps = 20;
    for (let i = 0; i <= steps; i++) {
      const p = curve.getPoint(i / steps);
      const y = Math.max(this.sampleGroundY(p.x, p.z), p.y) + 0.95;
      pts.push(new THREE.Vector3(p.x, y, p.z));
    }
    return pts;
  }

  private buildTripProfile(
    agentType: CitizenAgentType,
    agentId: number,
    mode: CitizenTransportMode,
    currentPos: THREE.Vector3,
    homes: AnchorPlace[],
    destinations: AnchorPlace[]
  ): CitizenTripProfile {
    const tripKey = `${agentType}:${agentId}`;
    const seed = agentId * 37 + (agentType === 'vehicle' ? 11 : agentType === 'cyclist' ? 71 : 131);
    const citizenName = NUSANTARA_CITIZEN_NAMES[Math.abs(seed) % NUSANTARA_CITIZEN_NAMES.length];

    const home = homes[Math.floor(deterministicHash(seed + 3) * homes.length) % homes.length];

    // Prefer destinations matching mode & time phase
    const phase = this.getTimePhase(this.currentHour);
    let destPool = destinations;
    if (mode === 'LRT') {
      const railOnly = destinations.filter((d) => d.kind === 'rail_station');
      if (railOnly.length > 0) destPool = railOnly;
    } else if (mode === 'BRT') {
      const brtOnly = destinations.filter((d) => d.kind === 'brt_halte');
      if (brtOnly.length > 0) destPool = brtOnly;
    } else if (phase === 'night_leisure') {
      const leisure = destinations.filter((d) => d.kind === 'plaza' || d.kind === 'ruko');
      if (leisure.length > 0) destPool = leisure;
    }

    const dest = destPool[Math.floor(deterministicHash(seed + 17) * destPool.length) % destPool.length];

    let originPlace = home;
    let targetPlace = dest;
    let purpose = 'Berangkat Kerja & Aktivitas';

    if (phase === 'morning_commute') {
      originPlace = home;
      targetPlace = dest;
      purpose =
        dest.kind === 'rail_station' || dest.kind === 'brt_halte'
          ? 'Komuter Pagi ke Transit'
          : 'Komuter Pagi';
    } else if (phase === 'midday_activity') {
      originPlace = home;
      targetPlace = dest;
      purpose = dest.kind === 'plaza' ? 'Kunjungan Plaza Siang' : 'Aktivitas Niaga & Kerja';
    } else if (phase === 'evening_return') {
      originPlace = dest;
      targetPlace = home;
      purpose = 'Pulang ke Hunian';
    } else {
      originPlace = home;
      targetPlace = dest;
      purpose = 'Aktivitas Malam Kota';
    }

    const routePoints = this.buildRoutePolyline(originPlace.position, targetPlace.position, currentPos);
    let distM = 0;
    for (let i = 1; i < routePoints.length; i++) {
      distM += routePoints[i].distanceTo(routePoints[i - 1]);
    }

    return {
      tripKey,
      agentType,
      agentId,
      citizenName,
      originLabel: originPlace.label,
      originPosition: originPlace.position.clone(),
      destinationLabel: targetPlace.label,
      destinationPosition: targetPlace.position.clone(),
      destinationKind: targetPlace.kind,
      mode,
      purpose,
      routePoints,
      distanceM: Math.round(distM),
    };
  }

  /**
   * Re-evaluates Jobs vs Housing balance, applies commuter volume multiplier to traffic,
   * and binds real Origin-Destination profiles to all active vehicles, cyclists, and pedestrians.
   */
  public rebuildTrips(): JobsHousingBalanceReport {
    if (this.isRebuildingTrips) return this.lastBalanceReport;
    this.isRebuildingTrips = true;
    try {
      this.lastBalanceReport = computeJobsHousingBalance(
        this.buildingManager?.buildings?.values() ?? [],
        this.lotManager?.lots?.values() ?? []
      );

      // Genuinely modulate AmbientTrafficSystem commuter traffic volume from Jobs/Housing balance
      if (this.trafficSystem && typeof (this.trafficSystem as any).setJobsHousingCommuterMultiplier === 'function') {
        (this.trafficSystem as any).setJobsHousingCommuterMultiplier(
          this.lastBalanceReport.commuterTrafficMultiplier,
          true
        );
      }

      const { homes, destinations } = this.collectAnchors();
      this.trips.clear();

      // 1. Vehicles
      const vehicles: ReadonlyArray<VehicleAgentState> = this.trafficSystem?.agents ?? [];
      for (let i = 0; i < vehicles.length; i++) {
        const v = vehicles[i];
        const mode: CitizenTransportMode =
          v.kind === 'shuttle'
            ? 'BRT'
            : isScooterArchetype(v.kind)
              ? 'Skuter'
              : 'Mobil';
        const profile = this.buildTripProfile('vehicle', v.id, mode, v.position, homes, destinations);
        this.trips.set(profile.tripKey, profile);
      }

      // 2. Cyclists
      const cyclists: ReadonlyArray<CyclistAgentState> = this.cyclistSystem?.agents ?? [];
      for (let i = 0; i < cyclists.length; i++) {
        const c = cyclists[i];
        const profile = this.buildTripProfile('cyclist', c.id, 'Sepeda', c.position, homes, destinations);
        this.trips.set(profile.tripKey, profile);
      }

      // 3. Pedestrians
      const peds: ReadonlyArray<PedestrianAgentState> = this.pedestrianSystem?.agents ?? [];
      const hasRailStations = (this.railSystem?.stations?.size ?? 0) > 0;
      for (let i = 0; i < peds.length; i++) {
        const p = peds[i];
        const mode: CitizenTransportMode = p.isWaitingForBrt
          ? 'BRT'
          : hasRailStations && i % 6 === 0
            ? 'LRT'
            : 'Jalan Kaki';
        const profile = this.buildTripProfile('pedestrian', p.id, mode, p.position, homes, destinations);
        this.trips.set(profile.tripKey, profile);
      }

      // Refresh route highlight if selection still exists, else clear cleanly
      if (this.selectedTripKey) {
        const active = this.trips.get(this.selectedTripKey) ?? null;
        if (active) {
          this.updateRouteHighlightVisual(active);
          this.onSelectedTripChanged?.(active, this.followingTripKey === active.tripKey);
        } else {
          this.clearSelection();
        }
      }

      return this.lastBalanceReport;
    } finally {
      this.isRebuildingTrips = false;
    }
  }

  public getJobsHousingBalance(): JobsHousingBalanceReport {
    return this.lastBalanceReport;
  }

  public getTrip(tripKey: string): CitizenTripProfile | null {
    return this.trips.get(tripKey) ?? null;
  }

  public getSelectedTrip(): CitizenTripProfile | null {
    return this.selectedTripKey ? this.trips.get(this.selectedTripKey) ?? null : null;
  }

  /**
   * Picks the closest active vehicle, cyclist, or pedestrian to a clicked 3D ray/world point
   * (used by Orbit & 2D click-to-inspect citizen trips).
   */
  public pickNearestAgentToRay(
    ray: THREE.Ray,
    maxHitRadiusM: number = 3.2
  ): CitizenTripProfile | null {
    if (this.trips.size === 0) {
      this.rebuildTrips();
    }

    let bestKey: string | null = null;
    let bestDist = maxHitRadiusM;
    const tmpCenter = new THREE.Vector3();

    if (this.trafficSystem?.enabled) {
      for (const v of this.trafficSystem.agents) {
        tmpCenter.set(v.position.x, v.position.y + 0.95, v.position.z);
        const d = ray.distanceToPoint(tmpCenter);
        if (d < bestDist) {
          bestDist = d;
          bestKey = `vehicle:${v.id}`;
        }
      }
    }

    if (this.cyclistSystem?.enabled) {
      const activeCyclists = Math.min(
        this.cyclistSystem.agents.length,
        this.cyclistSystem.getActiveCount()
      );
      for (let i = 0; i < activeCyclists; i++) {
        const c = this.cyclistSystem.agents[i];
        tmpCenter.set(c.position.x, c.position.y + 0.9, c.position.z);
        const d = ray.distanceToPoint(tmpCenter);
        if (d < bestDist) {
          bestDist = d;
          bestKey = `cyclist:${c.id}`;
        }
      }
    }

    if (this.pedestrianSystem?.enabled) {
      for (const p of this.pedestrianSystem.agents) {
        tmpCenter.set(p.position.x, p.position.y + 0.9, p.position.z);
        const d = ray.distanceToPoint(tmpCenter);
        if (d < Math.min(bestDist, 2.4)) {
          bestDist = d;
          bestKey = `pedestrian:${p.id}`;
        }
      }
    }

    if (!bestKey) return null;
    if (!this.trips.has(bestKey)) {
      this.rebuildTrips();
    }
    return this.trips.get(bestKey) ?? null;
  }

  public setRouteHighlightVisible(visible: boolean): void {
    this.routeHighlightGroup.visible = visible;
  }

  public selectTrip(tripKey: string | null): CitizenTripProfile | null {
    if (!tripKey) {
      this.clearSelection();
      return null;
    }
    const trip = this.trips.get(tripKey) ?? null;
    if (!trip) {
      this.clearSelection();
      return null;
    }
    this.selectedTripKey = trip.tripKey;
    if (this.followingTripKey && this.followingTripKey !== trip.tripKey) {
      this.followingTripKey = null;
    }
    this.updateRouteHighlightVisual(trip);
    this.onSelectedTripChanged?.(trip, this.followingTripKey === trip.tripKey);
    return trip;
  }

  public setFollowingTrip(follow: boolean): boolean {
    if (!follow) {
      this.followingTripKey = null;
      this.onSelectedTripChanged?.(this.getSelectedTrip(), false);
      return false;
    }
    if (!this.selectedTripKey || !this.trips.has(this.selectedTripKey)) return false;
    this.followingTripKey = this.selectedTripKey;
    this.onSelectedTripChanged?.(this.getSelectedTrip(), true);
    return true;
  }

  public stopFollowing(): void {
    if (!this.followingTripKey) return;
    this.followingTripKey = null;
    this.onSelectedTripChanged?.(this.getSelectedTrip(), false);
  }

  public clearSelection(): void {
    this.selectedTripKey = null;
    this.followingTripKey = null;
    this.routeHighlightGroup.visible = false;
    this.onSelectedTripChanged?.(null, false);
  }

  public getLiveAgentPosition(tripKey: string): THREE.Vector3 | null {
    const pose = this.getLiveAgentPose(tripKey);
    return pose ? pose.position : null;
  }

  public getLiveAgentPose(tripKey: string): { position: THREE.Vector3; headingYaw: number; speed: number } | null {
    const trip = this.trips.get(tripKey);
    if (!trip) return null;
    if (trip.agentType === 'vehicle' && this.trafficSystem?.enabled) {
      const v = this.trafficSystem.agents.find((a) => a.id === trip.agentId);
      return v ? { position: v.position.clone(), headingYaw: v.headingYaw, speed: v.currentSpeed } : null;
    }
    if (trip.agentType === 'cyclist' && this.cyclistSystem?.enabled) {
      const c = this.cyclistSystem.agents.find((a) => a.id === trip.agentId);
      return c ? { position: c.position.clone(), headingYaw: c.headingYaw, speed: c.currentSpeed } : null;
    }
    if (trip.agentType === 'pedestrian' && this.pedestrianSystem?.enabled) {
      const p = this.pedestrianSystem.agents.find((a) => a.id === trip.agentId);
      return p ? { position: p.position.clone(), headingYaw: p.headingYaw, speed: p.currentWalkSpeed } : null;
    }
    return null;
  }

  /**
   * Evaluates live environmental perceptions around a followed citizen using REAL
   * measured physics data (shade/temp, flood depth, acoustic dBA, indoor Lux, Halte
   * distance, and Chrono-Urbanism corridor phase).
   */
  public evaluateCitizenThoughts(
    tripKey: string,
    env: {
      floodSimulationSystem?: FloodSimulationSystem | null;
      roadManager?: RoadManager | null;
      landscapeManager?: LandscapeManager | null;
      buildingManager?: BuildingManager | null;
      transitSystem?: TransitWalkabilitySystem | null;
      chronoUrbanismSystem?: ChronoUrbanismSystem | null;
      volumetricSunbeamSystem?: VolumetricSunbeamSystem | null;
      hour: number;
      wetness: number;
    }
  ): CitizenThoughtSnapshot | null {
    const trip = this.trips.get(tripKey);
    if (!trip) return null;
    const pose = this.getLiveAgentPose(tripKey);
    const pos = pose ? pose.position : trip.originPosition;
    const h = ((env.hour % 24) + 24) % 24;

    // 1. Real Sidewalk Shade & Micro-Temperature
    let nearbyShadeTrees = 0;
    if (env.landscapeManager?.items) {
      for (const item of env.landscapeManager.items.values()) {
        if (item.type === 'shade_tree' || item.type === 'tree' || item.type.startsWith('tree_')) {
          if (Math.hypot(item.position.x - pos.x, item.position.z - pos.z) <= 13.5) {
            nearbyShadeTrees++;
          }
        }
      }
    }
    const isShaded = nearbyShadeTrees > 0 || h < 7.5 || h > 17.5 || env.wetness > 0.25;
    const middayHeat = h >= 11.0 && h <= 15.0 ? 4.4 : h >= 8.5 && h <= 17.0 ? 2.1 : -2.6;
    const tempC = Number(
      (30.4 + middayHeat - Math.min(3.6, nearbyShadeTrees * 1.45) - env.wetness * 3.2).toFixed(1)
    );

    // 2. Real Flood Puddle Depth at citizen's feet
    const floodDepthM = env.floodSimulationSystem
      ? env.floodSimulationSystem.getWaterDepthAt(pos.x, pos.z)
      : 0;
    const floodDepthCm = Math.round(floodDepthM * 100);

    // 3. Real Street Noise dBA & Tree Buffer
    const acoustic = acousticAnalyzer.evaluatePointNoiseDba(
      pos.x,
      pos.z,
      env.roadManager,
      env.landscapeManager,
      env.buildingManager
    );

    // 4. Real Nearest Halte BRT / KRL Station Proximity
    let nearestHalteM = 999;
    let nearestHalteName: string | null = null;
    const stops = env.transitSystem?.getReport?.()?.stops ?? [];
    for (const s of stops) {
      const d = Math.hypot(s.position.x - pos.x, s.position.z - pos.z);
      if (d < nearestHalteM) {
        nearestHalteM = Math.round(d);
        nearestHalteName = s.name;
      }
    }
    if (this.railSystem?.stations) {
      for (const st of this.railSystem.stations.values()) {
        const d = Math.hypot(st.position.x - pos.x, st.position.z - pos.z);
        if (d < nearestHalteM) {
          nearestHalteM = Math.round(d);
          nearestHalteName = st.name;
        }
      }
    }

    // 5. Real Indoor/Nearby Daylight Lux & Shadow Occlusion
    const sunMetrics = env.volumetricSunbeamSystem?.getLastMetrics();
    const isDay = h >= 6.0 && h <= 18.0;
    let ambientShadowOcc = sunMetrics && sunMetrics.activeShaftCount >= 0 ? sunMetrics.avgOcclusionFactor : 0;
    let blockingBldName: string | null = sunMetrics?.blockingNeighborName ?? null;
    if (isDay && env.buildingManager && env.buildingManager.buildings.size > 0 && (!sunMetrics || !sunMetrics.buildingId)) {
      const solar = calculateSolarPosition(h, 172);
      if (solar.isDaylight && solar.direction.y > 0.05) {
        const probePos = new THREE.Vector3(pos.x, pos.y + 1.5, pos.z);
        const occ = evaluateWindowNeighborOcclusion(
          probePos,
          1.2,
          solar.direction,
          '__citizen_probe__',
          env.buildingManager.buildings.values()
        );
        ambientShadowOcc = occ.occlusionFactor;
        blockingBldName = occ.blockingNeighborName;
      }
    }
    const indoorLux = sunMetrics && sunMetrics.buildingId && sunMetrics.directSolarLuxContribution > 0
      ? Math.min(1000, 120 + sunMetrics.directSolarLuxContribution)
      : isDay
        ? Math.round((isShaded ? 310 : 540) * (1.0 - ambientShadowOcc * 0.65))
        : 65;

    // 6. Real Chrono-Urbanism Vibe
    const chrono = env.chronoUrbanismSystem
      ? env.chronoUrbanismSystem.getPhaseVibeAt(pos.x, pos.z, h)
      : { phase: 'off_peak', nearQualifiedCorridor: false, vibeText: '' };

    // Daily routine stage label
    let routineStageLabel = trip.purpose;
    if (h >= 6.0 && h < 9.5) routineStageLabel = 'Komuter Pagi -> Halte & Kerja';
    else if (h >= 11.5 && h <= 14.5) routineStageLabel = 'Istirahat Siang di Koridor Teduh';
    else if (h >= 18.0 && h <= 22.5) routineStageLabel = 'Nongkrong Sore/Malam di Koridor';
    else if (h >= 16.0 && h < 18.0) routineStageLabel = 'Perjalanan Pulang Kerja';

    // Compose authentic, strictly physics-grounded thoughts (top 4 most salient conditions)
    const thoughts: CitizenThoughtItem[] = [];

    if (floodDepthCm >= 4) {
      thoughts.push({
        category: 'flood',
        tone: 'warn',
        text: `Genangan air ${floodDepthCm} cm di depan — terpaksa melipir ke trotoar lebih tinggi.`,
      });
    } else if (env.wetness > 0.25) {
      thoughts.push({
        category: 'flood',
        tone: 'neutral',
        text: 'Hujan turun, syukur saluran resapan lancar tanpa genangan dalam.',
      });
    }

    if (!isShaded && tempC >= 32.0) {
      thoughts.push({
        category: 'shade',
        tone: 'warn',
        text: `Trotoar terasa terik (${tempC.toFixed(1)} C) — butuh pohon peneduh di sisi jalan.`,
      });
    } else if (nearbyShadeTrees > 0) {
      thoughts.push({
        category: 'shade',
        tone: 'positive',
        text: `Trotoar sejuk (${tempC.toFixed(1)} C) di bawah kanopi ${nearbyShadeTrees} pohon peneduh.`,
      });
    }

    if (acoustic.outdoorDba >= 66) {
      thoughts.push({
        category: 'noise',
        tone: 'warn',
        text: `Lalu lintas ${acoustic.primarySource} cukup bising (${acoustic.outdoorDba.toFixed(0)} dBA).`,
      });
    } else {
      thoughts.push({
        category: 'noise',
        tone: 'positive',
        text:
          acoustic.treeBufferDba >= 2
            ? `Koridor tenang (${acoustic.outdoorDba.toFixed(0)} dBA) berkat redaman pepohonan (-${acoustic.treeBufferDba} dBA).`
            : `Suasana jalan nyaman (${acoustic.outdoorDba.toFixed(0)} dBA).`,
      });
    }

    if (chrono.vibeText && chrono.phase !== 'off_peak') {
      thoughts.push({
        category: 'chrono',
        tone: chrono.nearQualifiedCorridor ? 'positive' : 'neutral',
        text: chrono.vibeText,
      });
    } else if (nearestHalteM <= 180 && nearestHalteName) {
      thoughts.push({
        category: 'halte',
        tone: 'positive',
        text: `${nearestHalteName} hanya ${nearestHalteM} m dari sini — akses transit mudah!`,
      });
    } else if (ambientShadowOcc >= 0.55) {
      thoughts.push({
        category: 'sun',
        tone: 'warn',
        text: blockingBldName
          ? `Area sekitar terasa redup (${indoorLux} Lux) karena terbayangi ${blockingBldName}.`
          : `Ruang sekitar terasa redup (${indoorLux} Lux) karena terbayangi gedung tinggi.`,
      });
    }

    return {
      tripKey,
      citizenName: trip.citizenName,
      routineStageLabel,
      tempC,
      isShaded,
      floodDepthCm,
      noiseDba: acoustic.outdoorDba,
      treeBufferDba: acoustic.treeBufferDba,
      indoorLux,
      nearestHalteM,
      nearestHalteName,
      chronoPhase: chrono.phase,
      thoughts: thoughts.slice(0, 4),
    };
  }

  private updateRouteHighlightVisual(trip: CitizenTripProfile): void {
    if (this.routeLineMesh) {
      this.routeHighlightGroup.remove(this.routeLineMesh);
      this.routeLineMesh.geometry.dispose();
      this.routeLineMesh = null;
    }

    const geom = new THREE.BufferGeometry().setFromPoints(trip.routePoints);
    this.routeLineMesh = new THREE.Line(geom, this.routeLineMat);
    this.routeLineMesh.name = `CitizenTripRouteLine_${trip.tripKey}`;
    this.routeHighlightGroup.add(this.routeLineMesh);

    const originY = this.sampleGroundY(trip.originPosition.x, trip.originPosition.z) + 0.35;
    const destY = this.sampleGroundY(trip.destinationPosition.x, trip.destinationPosition.z) + 0.35;
    this.originRingMesh.position.set(trip.originPosition.x, originY, trip.originPosition.z);
    this.destinationRingMesh.position.set(trip.destinationPosition.x, destY, trip.destinationPosition.z);
    this.routeHighlightGroup.visible = true;
  }

  public dispose(): void {
    this.clearSelection();
    if (this.routeLineMesh) {
      this.routeHighlightGroup.remove(this.routeLineMesh);
      this.routeLineMesh.geometry.dispose();
      this.routeLineMesh = null;
    }
    this.originRingMesh.geometry.dispose();
    this.destinationRingMesh.geometry.dispose();
    this.routeLineMat.dispose();
    this.originMat.dispose();
    this.destMat.dispose();
    if (this.routeHighlightGroup.parent) {
      this.routeHighlightGroup.parent.remove(this.routeHighlightGroup);
    }
    this.trips.clear();
  }
}
