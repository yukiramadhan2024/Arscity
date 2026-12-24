import * as THREE from 'three';
import {
  RailTransitSystem,
  type RailElevationMode,
  KRL_SURFACE_ELEVATION_M,
  LRT_ELEVATED_ELEVATION_M,
} from '../simulation/RailTransitSystem';
import { RaycastManager } from '../core/engine/RaycastManager';
import { proceduralAudio } from '../audio/ProceduralAudio';
import { showSnackbar } from '../ui/state/useSnackbarStore';
import { useUIStore } from '../ui/state/useUIStore';

export type RailToolSubMode = 'track' | 'station';

export class RailTool {
  public railSystem: RailTransitSystem;
  private raycastManager: RaycastManager;
  private scene: THREE.Scene;

  public railMode: RailElevationMode = 'krl_surface';
  public subMode: RailToolSubMode = 'track';
  public drawMode: 'straight' | 'bezier' = 'straight';

  public isDrawing: boolean = false;
  public startPoint: THREE.Vector3 | null = null;
  public startTangent: THREE.Vector3 | null = null;
  private midControlPoint: THREE.Vector3 | null = null;

  private ghostGroup: THREE.Group;
  private ghostRibbonMesh: THREE.Mesh;
  private ghostPiersGroup: THREE.Group;
  private stationGhostMesh: THREE.Mesh;
  private validMat: THREE.MeshBasicMaterial;
  private invalidMat: THREE.MeshBasicMaterial;
  private pierGhostMat: THREE.MeshBasicMaterial;

  public isActive: boolean = false;
  public currentLength: number = 0;
  public isValidPlacement: boolean = false;

  constructor(railSystem: RailTransitSystem, raycastManager: RaycastManager, scene: THREE.Scene) {
    this.railSystem = railSystem;
    this.raycastManager = raycastManager;
    this.scene = scene;

    this.ghostGroup = new THREE.Group();
    this.ghostGroup.name = 'RailToolGhostGroup';
    this.ghostGroup.visible = false;

    this.validMat = new THREE.MeshBasicMaterial({
      color: 0xd3effa,
      transparent: true,
      opacity: 0.62,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.invalidMat = new THREE.MeshBasicMaterial({
      color: 0xfc8296,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.pierGhostMat = new THREE.MeshBasicMaterial({
      color: 0x0a2e5b,
      transparent: true,
      opacity: 0.45,
    });

    this.ghostRibbonMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.validMat);
    this.ghostRibbonMesh.name = 'RailTrackGhostPreview';
    this.ghostRibbonMesh.visible = false;

    this.ghostPiersGroup = new THREE.Group();
    this.ghostPiersGroup.name = 'RailGhostViaductPiers';
    this.ghostPiersGroup.visible = false;

    this.stationGhostMesh = new THREE.Mesh(
      new THREE.BoxGeometry(7.6, 5.0, 26.0),
      this.validMat
    );
    this.stationGhostMesh.name = 'RailStationGhostPreview';
    this.stationGhostMesh.visible = false;

    this.ghostGroup.add(this.ghostRibbonMesh, this.ghostPiersGroup, this.stationGhostMesh);
    this.scene.add(this.ghostGroup);
  }

  public getElevationM(): number {
    return this.railMode === 'lrt_elevated' ? LRT_ELEVATED_ELEVATION_M : KRL_SURFACE_ELEVATION_M;
  }

  public setRailMode(mode: RailElevationMode): void {
    this.railMode = mode;
    proceduralAudio.playSnapTick();
    try {
      useUIStore.setState({ railElevationMode: mode });
    } catch {}
  }

  public stepElevation(delta: 1 | -1): RailElevationMode {
    const next: RailElevationMode = delta > 0 ? 'lrt_elevated' : 'krl_surface';
    this.setRailMode(next);
    return next;
  }

  public setSubMode(subMode: RailToolSubMode): void {
    this.subMode = subMode;
    this.cancelDrawing();
    try {
      useUIStore.setState({ railSubMode: subMode });
    } catch {}
  }

  public setDrawMode(mode: 'straight' | 'bezier'): void {
    this.drawMode = mode;
    this.cancelDrawing();
  }

  public setVisible(visible: boolean): void {
    this.isActive = visible;
    this.ghostGroup.visible = visible;
    if (!visible) {
      this.cancelDrawing();
    }
  }

  public resolveSnappedPoint(rawPos: THREE.Vector3): {
    point: THREE.Vector3;
    tangent: THREE.Vector3 | null;
  } {
    const pos = new THREE.Vector3(rawPos.x, 0, rawPos.z);
    const snap = this.railSystem.findNearestTrackEndpoint(pos, this.railMode, 9.0);
    if (snap) {
      return { point: new THREE.Vector3(snap.point.x, 0, snap.point.z), tangent: snap.tangent };
    }
    return { point: pos, tangent: null };
  }

  public handleClick(snappedPos: THREE.Vector3): void {
    if (this.subMode === 'station') {
      const station = this.railSystem.addStationAtPosition(snappedPos);
      if (station) {
        proceduralAudio.playPlacementChord();
        const modeLabel = station.mode === 'lrt_elevated' ? 'LRT Layang +7m' : 'KRL Permukaan 0m';
        showSnackbar({
          variant: 'success',
          title: `${station.name} Dibangun`,
          detail: `Tersambung otomatis ke koridor ${modeLabel} • Berhenti 5 detik`,
          groupKey: 'rail_station_placed',
        });
      } else {
        proceduralAudio.playTaptic('boundary');
        showSnackbar({
          variant: 'warning',
          title: 'Dekatkan ke Jalur Rel',
          detail: 'Klik di atas atau dekat jalur KRL/LRT (maks. 18m) untuk memasang Stasiun Nusantara.',
          groupKey: 'rail_station_invalid',
        });
      }
      return;
    }

    const resolved = this.resolveSnappedPoint(snappedPos);
    const target = resolved.point;

    if (!this.isDrawing) {
      this.isDrawing = true;
      this.startPoint = target;
      this.startTangent = resolved.tangent ? resolved.tangent.clone() : null;
      this.ghostRibbonMesh.visible = true;
      proceduralAudio.playSnapTick();
      return;
    }

    if (this.drawMode === 'bezier' && !this.midControlPoint) {
      this.midControlPoint = target;
      proceduralAudio.playSnapTick();
      return;
    }

    const p0 = this.startPoint!;
    const p3 = target;
    const dist = Math.hypot(p3.x - p0.x, p3.z - p0.z);
    if (dist < 6.0) {
      proceduralAudio.playTaptic('boundary');
      showSnackbar({
        variant: 'warning',
        title: 'Segmen Rel Terlalu Pendek',
        detail: 'Panjang minimum jalur rel adalah 6 meter.',
        groupKey: 'rail_too_short',
      });
      return;
    }

    let cps: THREE.Vector3[];
    if (this.midControlPoint) {
      const p1 = new THREE.Vector3().lerpVectors(p0, this.midControlPoint, 0.65);
      const p2 = new THREE.Vector3().lerpVectors(this.midControlPoint, p3, 0.35);
      cps = [p0.clone(), p1, p2, p3.clone()];
    } else if (this.startTangent) {
      const dir = new THREE.Vector3(p3.x - p0.x, 0, p3.z - p0.z).normalize();
      const dot = dir.dot(this.startTangent);
      const p1 =
        dot > 0.15 && dot < 0.999
          ? p0.clone().addScaledVector(this.startTangent, dist * 0.36)
          : new THREE.Vector3().lerpVectors(p0, p3, 0.33);
      const p2 = new THREE.Vector3().lerpVectors(p0, p3, 0.67);
      cps = [p0.clone(), p1, p2, p3.clone()];
    } else {
      cps = [
        p0.clone(),
        new THREE.Vector3().lerpVectors(p0, p3, 0.33),
        new THREE.Vector3().lerpVectors(p0, p3, 0.67),
        p3.clone(),
      ];
    }

    const created = this.railSystem.addTrack(p0, p3, this.railMode, cps);
    if (created) {
      proceduralAudio.playPlaceRoad();
      proceduralAudio.playPlacementChord();
      const isLrt = created.mode === 'lrt_elevated';
      const crossingCount = this.railSystem.levelCrossings.size;
      showSnackbar({
        variant: 'success',
        title: isLrt ? 'Jalur LRT Layang (+7m) Dibangun' : 'Jalur KRL Permukaan (0m) Dibangun',
        detail: isLrt
          ? `Panjang ${Math.round(created.length)} m • Viaduk Beton +7m & Kereta 3 Gerbong Aktif`
          : `Panjang ${Math.round(created.length)} m • Palang Perlintasan Otomatis: ${crossingCount}`,
        groupKey: 'rail_track_built',
      });
    }

    this.cancelDrawing();
  }

  public update(): void {
    if (!this.isActive) return;
    this.ghostGroup.visible = true;

    const cursorRaw = this.raycastManager.snappedPoint.clone();
    cursorRaw.y = 0;

    if (this.subMode === 'station') {
      this.ghostRibbonMesh.visible = false;
      this.ghostPiersGroup.visible = false;
      const snap = this.railSystem.findNearestTrackPoint(cursorRaw, 18.0);
      if (snap) {
        this.stationGhostMesh.visible = true;
        this.stationGhostMesh.material = this.validMat;
        this.stationGhostMesh.position.set(snap.point.x, snap.point.y + 2.5, snap.point.z);
        this.stationGhostMesh.rotation.set(0, Math.atan2(snap.tangent.x, snap.tangent.z), 0);
        this.isValidPlacement = true;
      } else {
        this.stationGhostMesh.visible = true;
        this.stationGhostMesh.material = this.invalidMat;
        this.stationGhostMesh.position.set(cursorRaw.x, 2.5, cursorRaw.z);
        this.stationGhostMesh.rotation.set(0, 0, 0);
        this.isValidPlacement = false;
      }
      return;
    }

    this.stationGhostMesh.visible = false;
    if (!this.isDrawing || !this.startPoint) {
      this.ghostRibbonMesh.visible = false;
      this.ghostPiersGroup.visible = false;
      return;
    }

    const resolved = this.resolveSnappedPoint(cursorRaw);
    const p0 = this.startPoint;
    const p3 = resolved.point;
    const dist = Math.hypot(p3.x - p0.x, p3.z - p0.z);
    this.currentLength = dist;
    this.isValidPlacement = dist >= 6.0;

    const p1 = this.midControlPoint
      ? new THREE.Vector3().lerpVectors(p0, this.midControlPoint, 0.65)
      : new THREE.Vector3().lerpVectors(p0, p3, 0.33);
    const p2 = this.midControlPoint
      ? new THREE.Vector3().lerpVectors(this.midControlPoint, p3, 0.35)
      : new THREE.Vector3().lerpVectors(p0, p3, 0.67);

    const elevM = this.getElevationM();
    const halfW = elevM >= 3.5 ? 2.15 : 1.85;
    const segs = 20;
    const pos = new Float32Array((segs + 1) * 2 * 3);
    const idx: number[] = [];

    while (this.ghostPiersGroup.children.length > 0) {
      const ch = this.ghostPiersGroup.children[0] as THREE.Mesh;
      this.ghostPiersGroup.remove(ch);
      ch.geometry?.dispose();
    }

    const samplePt = (t: number) => {
      const u = 1 - t;
      return new THREE.Vector3(
        u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
        0,
        u * u * u * p0.z + 3 * u * u * t * p1.z + 3 * u * t * t * p2.z + t * t * t * p3.z
      );
    };

    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const pt = samplePt(t);
      const ptA = samplePt(Math.max(0, t - 0.02));
      const ptB = samplePt(Math.min(1, t + 0.02));
      const tan = new THREE.Vector3(ptB.x - ptA.x, 0, ptB.z - ptA.z);
      if (tan.lengthSq() < 1e-6) tan.set(0, 0, 1);
      else tan.normalize();
      const norm = new THREE.Vector3(-tan.z, 0, tan.x).normalize();

      const y = elevM + 0.25;
      const l = pt.clone().addScaledVector(norm, -halfW);
      const r = pt.clone().addScaledVector(norm, halfW);
      const b = i * 2;
      pos[b * 3] = l.x;
      pos[b * 3 + 1] = y;
      pos[b * 3 + 2] = l.z;
      pos[(b + 1) * 3] = r.x;
      pos[(b + 1) * 3 + 1] = y;
      pos[(b + 1) * 3 + 2] = r.z;

      if (i < segs) {
        idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
      }

      if (elevM >= 3.5 && i > 0 && i < segs && i % 5 === 0) {
        const pier = new THREE.Mesh(
          new THREE.CylinderGeometry(0.52, 0.65, elevM, 8),
          this.pierGhostMat
        );
        pier.position.set(pt.x, elevM * 0.5, pt.z);
        this.ghostPiersGroup.add(pier);
      }
    }

    this.ghostRibbonMesh.geometry.dispose();
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geom.setIndex(idx);
    geom.computeVertexNormals();
    this.ghostRibbonMesh.geometry = geom;
    this.ghostRibbonMesh.material = this.isValidPlacement ? this.validMat : this.invalidMat;
    this.ghostRibbonMesh.visible = true;
    this.ghostPiersGroup.visible = elevM >= 3.5 && this.ghostPiersGroup.children.length > 0;
  }

  public cancelDrawing(): void {
    this.isDrawing = false;
    this.startPoint = null;
    this.startTangent = null;
    this.midControlPoint = null;
    this.ghostRibbonMesh.visible = false;
    this.ghostPiersGroup.visible = false;
    this.stationGhostMesh.visible = false;
    this.currentLength = 0;
    this.isValidPlacement = false;
  }

  public dispose(): void {
    this.cancelDrawing();
    while (this.ghostPiersGroup.children.length > 0) {
      const ch = this.ghostPiersGroup.children[0] as THREE.Mesh;
      this.ghostPiersGroup.remove(ch);
      ch.geometry?.dispose();
    }
    this.ghostRibbonMesh.geometry.dispose();
    this.stationGhostMesh.geometry.dispose();
    this.validMat.dispose();
    this.invalidMat.dispose();
    this.pierGhostMat.dispose();
    if (this.ghostGroup.parent) {
      this.ghostGroup.parent.remove(this.ghostGroup);
    }
  }
}
