import * as THREE from 'three';
import { LotManager } from '../zones/LotManager';
import {
  BlockSizeMode,
  DistrictTopology,
  DistrictZoningOptions,
  LOT_DENSITY_SPECS,
  LotDensityMode,
  ParkingPolicyMode,
  ZoneDrawMode,
  ZoneType,
  ZONE_RULES,
} from '../zones/ZoneTypes';
import { RaycastManager } from '../core/engine/RaycastManager';
import { proceduralAudio } from '../audio/ProceduralAudio';
import { Engine } from '../core/engine/Engine';
import { AutoZoningService } from '../zones/AutoZoningService';
import { showSnackbar } from '../ui/state/useSnackbarStore';
import { Vec2D } from '../core/math/PolygonMath';
import { AddLotCommand, CompositeCommand } from '../core/commands/CityCommands';
import { useUIStore } from '../ui/state/useUIStore';

export class ZoneTool {
  public lotManager: LotManager;
  private raycastManager: RaycastManager;
  private scene: THREE.Scene;
  private engine?: Engine;

  public activeZoneType: ZoneType = 'residential';
  public lotWidth: number = 15;
  public lotLength: number = 20;
  public autoFillOnPaint: boolean = true;

  public districtOptions: DistrictZoningOptions = {
    topology: 'grid',
    lotDensity: 'roomy',
    parkingPolicy: 'standard',
    drawMode: 'rectangle',
    blockSize: 'auto',
  };

  // Multi-mode drawing state: Rectangle Outline, Corners Polygon, Freehand Curve
  public polygonVertices: Vec2D[] = [];
  private freehandPoints: Vec2D[] = [];
  private dragStartPoint: THREE.Vector3 | null = null;
  private isDraggingBox: boolean = false;
  private isFreehandDrawing: boolean = false;
  private suppressNextClick: boolean = false;
  public polygonPreviewGroup: THREE.Group;
  public liveSubdivisionSummary: { lotCount: number; unitCount: number; areaM2: number } | null = null;

  private ghostMesh: THREE.Mesh;
  private ghostMaterial: THREE.MeshBasicMaterial;

  constructor(
    lotManager: LotManager,
    raycastManager: RaycastManager,
    scene: THREE.Scene,
    engine?: Engine
  ) {
    this.lotManager = lotManager;
    this.raycastManager = raycastManager;
    this.scene = scene;
    this.engine = engine;

    const geom = new THREE.PlaneGeometry(this.lotWidth, this.lotLength);
    geom.rotateX(-Math.PI / 2);

    this.ghostMaterial = new THREE.MeshBasicMaterial({
      color: ZONE_RULES[this.activeZoneType].colorHexInt,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });

    this.ghostMesh = new THREE.Mesh(geom, this.ghostMaterial);
    this.ghostMesh.position.y = 0.05;
    this.ghostMesh.visible = false;
    scene.add(this.ghostMesh);

    this.polygonPreviewGroup = new THREE.Group();
    this.polygonPreviewGroup.name = 'DistrictZonePreviewGroup';
    this.polygonPreviewGroup.visible = false;
    scene.add(this.polygonPreviewGroup);
  }

  public setEngine(engine: Engine): void {
    this.engine = engine;
  }

  public setAutoFill(enabled: boolean): void {
    this.autoFillOnPaint = enabled;
  }

  public setDistrictOptions(partial: Partial<DistrictZoningOptions>): void {
    this.districtOptions = { ...this.districtOptions, ...partial };
    if (partial.drawMode) {
      this.cancelPolygon();
    }
    if (partial.lotDensity) {
      const spec = LOT_DENSITY_SPECS[partial.lotDensity];
      this.setLotSize(spec.defaultWidth, spec.defaultDepth);
    }
  }

  public getDistrictOptions(): DistrictZoningOptions {
    return { ...this.districtOptions };
  }

  public setTopology(topology: DistrictTopology): void {
    this.setDistrictOptions({ topology });
  }

  public setLotDensity(lotDensity: LotDensityMode): void {
    this.setDistrictOptions({ lotDensity });
  }

  public setParkingPolicy(parkingPolicy: ParkingPolicyMode): void {
    this.setDistrictOptions({ parkingPolicy });
  }

  public setDrawMode(drawMode: ZoneDrawMode): void {
    this.setDistrictOptions({ drawMode });
  }

  public setBlockSize(blockSize: BlockSizeMode): void {
    this.setDistrictOptions({ blockSize });
  }

  public shouldSuppressOrbitDrag(): boolean {
    if (this.activeZoneType === 'parking_lot') return true;
    return this.districtOptions.drawMode === 'rectangle' || this.districtOptions.drawMode === 'freehand';
  }

  public setZoneType(zone: ZoneType): void {
    this.activeZoneType = zone;
    this.cancelPolygon();
    this.ghostMaterial.color.setHex(ZONE_RULES[zone].colorHexInt);
  }

  public cancelPolygon(): void {
    this.polygonVertices = [];
    this.freehandPoints = [];
    this.dragStartPoint = null;
    this.isDraggingBox = false;
    this.isFreehandDrawing = false;
    this.liveSubdivisionSummary = null;
    this.clearPolygonPreview();
    this.polygonPreviewGroup.visible = false;
    useUIStore.getState().setIsCanvasDragging(false);
  }

  private clearPolygonPreview(): void {
    this.liveSubdivisionSummary = null;
    while (this.polygonPreviewGroup.children.length > 0) {
      const child = this.polygonPreviewGroup.children[0];
      this.polygonPreviewGroup.remove(child);
      if ((child as THREE.Mesh).geometry) (child as THREE.Mesh).geometry.dispose();
      const mat = (child as THREE.Mesh).material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat?.dispose();
    }
  }

  private getTerrainY(x: number, z: number): number {
    if (this.engine?.terrain && typeof this.engine.terrain.getHeightAt === 'function') {
      return this.engine.terrain.getHeightAt(x, z);
    }
    return 0;
  }

  private rebuildPolygonPreview(hoverPt?: THREE.Vector3, sourcePts?: Vec2D[]): void {
    this.clearPolygonPreview();
    const pts = sourcePts ? [...sourcePts] : [...this.polygonVertices];
    if (hoverPt) {
      pts.push({ x: hoverPt.x, y: hoverPt.z });
    }
    if (pts.length === 0) {
      this.polygonPreviewGroup.visible = false;
      return;
    }
    this.polygonPreviewGroup.visible = true;

    const accentColor = ZONE_RULES[this.activeZoneType].colorHexInt;
    const isParking = this.activeZoneType === 'parking_lot';

    // Vertex handle rings on Corners mode (kept lightweight for freehand)
    if (!this.isFreehandDrawing) {
      pts.forEach((p, idx) => {
        const isStart = idx === 0 && pts.length >= 3;
        const ringGeom = new THREE.RingGeometry(isStart ? 0.65 : 0.35, isStart ? 1.15 : 0.68, 20);
        ringGeom.rotateX(-Math.PI / 2);
        const ringMat = new THREE.MeshBasicMaterial({
          color: isStart ? 0xdbf2fc : 0xfd6e8e,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const marker = new THREE.Mesh(ringGeom, ringMat);
        marker.position.set(p.x, this.getTerrainY(p.x, p.y) + 0.16, p.y);
        this.polygonPreviewGroup.add(marker);
      });
    }

    if (pts.length >= 2 && pts.length < 3) {
      const linePts = pts.map((p) => new THREE.Vector3(p.x, this.getTerrainY(p.x, p.y) + 0.14, p.y));
      const lineGeom = new THREE.BufferGeometry().setFromPoints(linePts);
      const lineMat = new THREE.LineBasicMaterial({ color: isParking ? 0xdbf2fc : 0xfd6e8e });
      const outline = new THREE.Line(lineGeom, lineMat);
      this.polygonPreviewGroup.add(outline);
    }

    if (pts.length >= 3) {
      const shape = new THREE.Shape();
      pts.forEach((p, i) => {
        if (i === 0) shape.moveTo(p.x, -p.y);
        else shape.lineTo(p.x, -p.y);
      });
      shape.closePath();
      const fillGeom = new THREE.ShapeGeometry(shape);
      fillGeom.rotateX(-Math.PI / 2);
      const fillMat = new THREE.MeshBasicMaterial({
        color: isParking ? 0x334155 : accentColor,
        transparent: true,
        opacity: isParking ? 0.48 : 0.22,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const fillMesh = new THREE.Mesh(fillGeom, fillMat);
      const midPt = pts[Math.floor(pts.length / 2)];
      fillMesh.position.y = this.getTerrainY(midPt.x, midPt.y) + 0.06;
      this.polygonPreviewGroup.add(fillMesh);

      // Pure 2D Live Lot & Subdivision Preview (< 1.5 ms) using THREE.LineSegments
      const existingRoads: Array<{ start: Vec2D; end: Vec2D; width?: number }> = [];
      if (this.engine?.roadManager?.graph?.edges) {
        for (const edge of this.engine.roadManager.graph.edges.values()) {
          const sN = this.engine.roadManager.graph.nodes.get(edge.startNodeId);
          const eN = this.engine.roadManager.graph.nodes.get(edge.endNodeId);
          if (sN && eN) {
            existingRoads.push({
              start: { x: sN.position.x, y: sN.position.z },
              end: { x: eN.position.x, y: eN.position.z },
            });
          }
        }
      }

      const layout = AutoZoningService.computeSubdivisionLayout(pts, {
        ...this.districtOptions,
        zoneType: this.activeZoneType,
        existingRoads,
      });

      this.liveSubdivisionSummary = {
        lotCount: layout.parcelLots.length,
        unitCount: layout.unitCount,
        areaM2: layout.areaM2,
      };

      const hasTerrainHeight = Boolean(this.engine?.terrain && typeof this.engine.terrain.getHeightAt === 'function');
      const baseGroundY = hasTerrainHeight ? this.getTerrainY(midPt.x, midPt.y) : 0;
      const sampleLineY = (x: number, z: number, lift: number): number =>
        (hasTerrainHeight ? this.getTerrainY(x, z) : baseGroundY) + lift;

      // 1) Outer zone boundary + internal road corridors in Crimson Pink (#FD6E8E)
      const boundaryRoadSegs: number[] = [];
      const pushSeg = (buf: number[], ax: number, ay: number, az: number, bx: number, by: number, bz: number) => {
        buf.push(ax, ay, az, bx, by, bz);
      };

      for (let i = 0; i < pts.length; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        pushSeg(
          boundaryRoadSegs,
          a.x,
          sampleLineY(a.x, a.y, 0.16),
          a.y,
          b.x,
          sampleLineY(b.x, b.y, 0.16),
          b.y
        );
      }

      for (const sc of layout.streetCorridors) {
        if (sc.controlPoints && sc.controlPoints.length >= 4) {
          const [p0, p1, p2, p3] = sc.controlPoints;
          const steps = 10;
          let prev = p0;
          for (let s = 1; s <= steps; s++) {
            const t = s / steps;
            const u = 1 - t;
            const curX = u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x;
            const curY = u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y;
            pushSeg(
              boundaryRoadSegs,
              prev.x,
              sampleLineY(prev.x, prev.y, 0.17),
              prev.y,
              curX,
              sampleLineY(curX, curY, 0.17),
              curY
            );
            prev = { x: curX, y: curY };
          }
        } else {
          pushSeg(
            boundaryRoadSegs,
            sc.start.x,
            sampleLineY(sc.start.x, sc.start.y, 0.17),
            sc.start.y,
            sc.end.x,
            sampleLineY(sc.end.x, sc.end.y, 0.17),
            sc.end.y
          );
        }

        if (sc.isCulDeSacBulb && sc.culDeSacCenter) {
          const r = sc.culDeSacOuterRadius ?? 7.5;
          const ringSteps = 16;
          for (let k = 0; k < ringSteps; k++) {
            const a0 = (k / ringSteps) * Math.PI * 2;
            const a1 = ((k + 1) / ringSteps) * Math.PI * 2;
            const x0 = sc.culDeSacCenter.x + Math.cos(a0) * r;
            const z0 = sc.culDeSacCenter.y + Math.sin(a0) * r;
            const x1 = sc.culDeSacCenter.x + Math.cos(a1) * r;
            const z1 = sc.culDeSacCenter.y + Math.sin(a1) * r;
            pushSeg(boundaryRoadSegs, x0, sampleLineY(x0, z0, 0.17), z0, x1, sampleLineY(x1, z1, 0.17), z1);
          }
        }
      }

      if (boundaryRoadSegs.length > 0) {
        const pinkGeom = new THREE.BufferGeometry();
        pinkGeom.setAttribute('position', new THREE.Float32BufferAttribute(boundaryRoadSegs, 3));
        const pinkMat = new THREE.LineBasicMaterial({ color: isParking ? 0xdbf2fc : 0xfd6e8e });
        const pinkLines = new THREE.LineSegments(pinkGeom, pinkMat);
        pinkLines.name = 'LiveZoneBoundaryAndRoadsPreview';
        this.polygonPreviewGroup.add(pinkLines);
      }

      // 2) Parcel dividers in bright Seal Blue (#DBF2FC) & 3) House footprints in crisp White/Yellow
      const lotDividerSegs: number[] = [];
      const footprintSegs: number[] = [];

      for (const lot of layout.parcelLots) {
        const yLot = sampleLineY(lot.center.x, lot.center.y, 0.18);
        for (let i = 0; i < lot.corners.length; i++) {
          const a = lot.corners[i];
          const b = lot.corners[(i + 1) % lot.corners.length];
          pushSeg(lotDividerSegs, a.x, yLot, a.y, b.x, yLot, b.y);
        }
        if (!lot.isParkingPocket && this.activeZoneType !== 'green_space') {
          const yFp = yLot + 0.03;
          for (let i = 0; i < lot.houseFootprint.length; i++) {
            const a = lot.houseFootprint[i];
            const b = lot.houseFootprint[(i + 1) % lot.houseFootprint.length];
            pushSeg(footprintSegs, a.x, yFp, a.y, b.x, yFp, b.y);
          }
        }
      }

      if (lotDividerSegs.length > 0) {
        const lotGeom = new THREE.BufferGeometry();
        lotGeom.setAttribute('position', new THREE.Float32BufferAttribute(lotDividerSegs, 3));
        const lotMat = new THREE.LineBasicMaterial({ color: 0xdbf2fc });
        const lotLines = new THREE.LineSegments(lotGeom, lotMat);
        lotLines.name = 'LiveLotDividersPreview';
        this.polygonPreviewGroup.add(lotLines);
      }

      if (footprintSegs.length > 0) {
        const fpGeom = new THREE.BufferGeometry();
        fpGeom.setAttribute('position', new THREE.Float32BufferAttribute(footprintSegs, 3));
        const fpMat = new THREE.LineBasicMaterial({ color: 0xfde047 });
        const fpLines = new THREE.LineSegments(fpGeom, fpMat);
        fpLines.name = 'LiveHouseFootprintsPreview';
        this.polygonPreviewGroup.add(fpLines);
      }
    }
  }

  private commitDistrictPolygon(verts: Vec2D[]): boolean {
    if (verts.length < 3) return false;

    if (this.activeZoneType === 'parking_lot') {
      const newLot = this.lotManager.createPolygonLot(verts, 'parking_lot');
      this.lotManager.selectLot(newLot.id);
      proceduralAudio.playPlacementChord();
      const cap = newLot.parkingCapacity ?? 0;
      const badgeText = LotManager.formatParkingBadgeText(newLot.areaM2, cap);
      showSnackbar({
        variant: 'success',
        title: 'Zona Parkir Terpadu Dibangun',
        detail: badgeText,
        undoable: false,
        groupKey: `parking_lot_${newLot.id}`,
      });
      return true;
    }

    if (this.engine) {
      const result = AutoZoningService.subdivideAndDevelopDistrict(
        this.engine,
        verts,
        this.activeZoneType,
        this.districtOptions,
        { autoDevelop: this.autoFillOnPaint }
      );
      if (result.createdLots.length > 0) {
        this.lotManager.selectLot(result.createdLots[0].id);
        proceduralAudio.playPlacementChord();
        const zoneName = ZONE_RULES[this.activeZoneType].name.split(' (')[0];
        showSnackbar({
          variant: 'success',
          title: `Distrik ${zoneName} Dibentuk`,
          detail: `${result.createdLots.length} kavling • ${result.createdRoads.length} ruas jalan (${this.districtOptions.topology})`,
          undoable: Boolean(result.command),
          groupKey: `district_${this.activeZoneType}`,
        });
        return true;
      }
    }

    const fallbackLot = this.lotManager.createPolygonLot(verts, this.activeZoneType);
    this.lotManager.selectLot(fallbackLot.id);
    return true;
  }

  public finishPolygon(): boolean {
    if (this.polygonVertices.length < 3) return false;
    const verts = [...this.polygonVertices];
    this.cancelPolygon();
    return this.commitDistrictPolygon(verts);
  }

  private simplifyFreehandLoop(rawPts: Vec2D[]): Vec2D[] {
    if (rawPts.length <= 4) return rawPts;
    const cleaned: Vec2D[] = [rawPts[0]];
    for (let i = 1; i < rawPts.length; i++) {
      const prev = cleaned[cleaned.length - 1];
      if (Math.hypot(rawPts[i].x - prev.x, rawPts[i].y - prev.y) >= 4.0) {
        cleaned.push(rawPts[i]);
      }
    }
    // Remove closing duplicate if near start
    if (cleaned.length >= 4) {
      const first = cleaned[0];
      const last = cleaned[cleaned.length - 1];
      if (Math.hypot(last.x - first.x, last.y - first.y) < 4.5) {
        cleaned.pop();
      }
    }
    return cleaned.slice(0, 32);
  }

  public handlePointerDown(snappedPos: THREE.Vector3): void {
    this.suppressNextClick = false;
    useUIStore.getState().setIsCanvasDragging(true);
    const mode = this.activeZoneType === 'parking_lot' ? 'rectangle' : this.districtOptions.drawMode;
    if (this.activeZoneType === 'parking_lot' && this.polygonVertices.length > 0) {
      return;
    }

    if (mode === 'freehand') {
      this.isFreehandDrawing = true;
      this.isDraggingBox = false;
      this.freehandPoints = [{ x: snappedPos.x, y: snappedPos.z }];
      this.rebuildPolygonPreview(undefined, this.freehandPoints);
      return;
    }

    if (mode === 'rectangle' && this.polygonVertices.length === 0) {
      this.dragStartPoint = snappedPos.clone();
      this.isDraggingBox = true;
    }
  }

  public handlePointerUp(snappedPos: THREE.Vector3): void {
    useUIStore.getState().setIsCanvasDragging(false);
    if (this.isFreehandDrawing) {
      this.isFreehandDrawing = false;
      const last = this.freehandPoints[this.freehandPoints.length - 1];
      if (!last || Math.hypot(snappedPos.x - last.x, snappedPos.z - last.y) >= 1.5) {
        this.freehandPoints.push({ x: snappedPos.x, y: snappedPos.z });
      }
      const simplified = this.simplifyFreehandLoop(this.freehandPoints);
      this.freehandPoints = [];
      this.clearPolygonPreview();
      this.polygonPreviewGroup.visible = false;

      if (simplified.length >= 3) {
        this.suppressNextClick = true;
        this.commitDistrictPolygon(simplified);
      }
      return;
    }

    if (!this.isDraggingBox || !this.dragStartPoint) {
      this.isDraggingBox = false;
      this.dragStartPoint = null;
      return;
    }

    const start = this.dragStartPoint.clone();
    this.isDraggingBox = false;
    this.dragStartPoint = null;

    const dx = Math.abs(snappedPos.x - start.x);
    const dz = Math.abs(snappedPos.z - start.z);
    const minSpan = this.activeZoneType === 'parking_lot' ? 6.0 : 12.0;

    this.clearPolygonPreview();
    this.polygonPreviewGroup.visible = false;

    if (dx >= minSpan && dz >= minSpan) {
      this.suppressNextClick = true;
      const minX = Math.min(start.x, snappedPos.x);
      const maxX = Math.max(start.x, snappedPos.x);
      const minZ = Math.min(start.z, snappedPos.z);
      const maxZ = Math.max(start.z, snappedPos.z);
      const boxVerts: Vec2D[] = [
        { x: minX, y: minZ },
        { x: maxX, y: minZ },
        { x: maxX, y: maxZ },
        { x: minX, y: maxZ },
      ];
      this.commitDistrictPolygon(boxVerts);
    }
  }

  public setLotSize(width: number, length: number): void {
    this.lotWidth = width;
    this.lotLength = length;
    this.ghostMesh.geometry.dispose();
    const geom = new THREE.PlaneGeometry(width, length);
    geom.rotateX(-Math.PI / 2);
    this.ghostMesh.geometry = geom;
  }

  private getAdjustedLotCenter(pos: THREE.Vector3, width: number, length: number): THREE.Vector3 {
    if (!this.engine?.roadManager) return pos.clone();

    const roadMgr = this.engine.roadManager;
    const adjusted = pos.clone();
    const hw = width / 2;
    const hl = length / 2;

    for (let iter = 0; iter < 4; iter++) {
      const corners = [
        new THREE.Vector2(adjusted.x - hw, adjusted.z - hl),
        new THREE.Vector2(adjusted.x + hw, adjusted.z - hl),
        new THREE.Vector2(adjusted.x + hw, adjusted.z + hl),
        new THREE.Vector2(adjusted.x - hw, adjusted.z + hl),
        new THREE.Vector2(adjusted.x, adjusted.z),
      ];

      let maxPenetration = 0;
      const pushNormal = new THREE.Vector2();

      for (const pt of corners) {
        const sample = roadMgr.getNearestRoadSample(pt);
        if (sample) {
          const reqDist = sample.corridorHalfWidth + 0.5;
          if (sample.distance < reqDist) {
            const pen = reqDist - sample.distance;
            if (pen > maxPenetration) {
              maxPenetration = pen;
              pushNormal.copy(sample.normal);
            }
          }
        }
      }

      if (maxPenetration > 0.01) {
        adjusted.x += pushNormal.x * maxPenetration;
        adjusted.z += pushNormal.y * maxPenetration;
      } else {
        break;
      }
    }

    return adjusted;
  }

  public handleClick(snappedPos: THREE.Vector3): void {
    if (this.suppressNextClick) {
      this.suppressNextClick = false;
      return;
    }

    const isCornersMode =
      this.activeZoneType === 'parking_lot' || this.districtOptions.drawMode === 'corners';

    // Multi-vertex corner polygon mode
    if (isCornersMode) {
      if (this.polygonVertices.length >= 3) {
        const startV = this.polygonVertices[0];
        const distToStart = Math.hypot(snappedPos.x - startV.x, snappedPos.z - startV.y);
        if (distToStart <= 4.0) {
          this.finishPolygon();
          return;
        }
      }

      if (this.polygonVertices.length === 0) {
        const hits = this.raycastManager.raycastObjects([this.lotManager.masterGroup]);
        if (hits.length > 0) {
          let curr: THREE.Object3D | null = hits[0].object;
          let lotId: string | null = null;
          while (curr && curr !== this.lotManager.masterGroup) {
            if (curr.userData && curr.userData.lotId) {
              lotId = curr.userData.lotId;
              break;
            }
            curr = curr.parent;
          }
          if (lotId) {
            this.lotManager.setLotZone(lotId, this.activeZoneType);
            this.lotManager.selectLot(lotId);
            const lot = this.lotManager.lots.get(lotId);
            if (this.activeZoneType === 'parking_lot') {
              showSnackbar({
                variant: 'success',
                title: 'Zona Parkir Terpadu Diaktifkan',
                detail: lot
                  ? LotManager.formatParkingBadgeText(lot.areaM2, lot.parkingCapacity ?? 0)
                  : 'Zona Parkir Terpadu',
                groupKey: `repaint_lot_${lotId}`,
              });
            } else {
              showSnackbar({
                variant: 'info',
                title: 'Zona Kavling Diperbarui',
                detail: `Zona: ${this.activeZoneType.toUpperCase()}`,
                groupKey: `repaint_lot_${lotId}`,
              });
            }
            return;
          }
        }
      }

      this.polygonVertices.push({ x: snappedPos.x, y: snappedPos.z });
      proceduralAudio.playScaleStepSound(this.polygonVertices.length - 1);
      this.rebuildPolygonPreview();
      return;
    }

    // Check if clicked an existing lot to paint/change its zone
    const hits = this.raycastManager.raycastObjects([this.lotManager.masterGroup]);
    if (hits.length > 0) {
      let curr: THREE.Object3D | null = hits[0].object;
      let lotId: string | null = null;
      while (curr && curr !== this.lotManager.masterGroup) {
        if (curr.userData && curr.userData.lotId) {
          lotId = curr.userData.lotId;
          break;
        }
        curr = curr.parent;
      }

      if (lotId) {
        this.lotManager.setLotZone(lotId, this.activeZoneType);
        this.lotManager.selectLot(lotId);

        showSnackbar({
          variant: 'info',
          title: 'Zona Kavling Diperbarui',
          detail: `Zona: ${this.activeZoneType.toUpperCase()}`,
          groupKey: `repaint_lot_${lotId}`,
        });

        if (this.autoFillOnPaint && this.engine) {
          const autoCmd = AutoZoningService.createAutoDevelopLotCommand(this.engine, lotId);
          if (autoCmd) {
            this.engine.commandManager.execute(autoCmd);
          }
        }
        return;
      }
    }

    // Quick single-lot placement when user clicks without dragging
    const adjustedPos = this.getAdjustedLotCenter(snappedPos, this.lotWidth, this.lotLength);
    const newLot = this.lotManager.createLot(adjustedPos, this.lotWidth, this.lotLength, this.activeZoneType);
    newLot.userData = {
      ...(newLot.userData || {}),
      subdividedParcel: true,
      hasPerimeterFence: true,
      lotDensity: this.districtOptions.lotDensity,
      parkingPolicy: this.districtOptions.parkingPolicy,
      districtTopology: this.districtOptions.topology,
    };
    this.lotManager.rebuildLotMesh(newLot);
    this.lotManager.selectLot(newLot.id);

    if (this.engine?.commandManager) {
      const composite = new CompositeCommand(`Kavling ${newLot.name}`);
      composite.add(new AddLotCommand(this.engine, newLot));
      if (this.autoFillOnPaint) {
        const autoCmd = AutoZoningService.createAutoDevelopLotCommand(this.engine, newLot.id);
        if (autoCmd) {
          composite.add(autoCmd);
        }
      }
      this.engine.commandManager.execute(composite);
    } else {
      const area = Math.round(this.lotWidth * this.lotLength);
      showSnackbar({
        variant: 'success',
        title: `Kavling ${newLot.name} Dibuat`,
        detail: `Luas ${area} m2`,
        undoable: false,
        groupKey: `zone_${this.activeZoneType}`,
      });
    }
  }

  public update(): void {
    if (!this.raycastManager.isHoveringGround) {
      this.ghostMesh.visible = false;
      return;
    }

    const snapped = this.raycastManager.snappedPoint;

    if (this.isFreehandDrawing) {
      this.ghostMesh.visible = false;
      const last = this.freehandPoints[this.freehandPoints.length - 1];
      if (!last || Math.hypot(snapped.x - last.x, snapped.z - last.y) >= 2.5) {
        this.freehandPoints.push({ x: snapped.x, y: snapped.z });
      }
      this.rebuildPolygonPreview(snapped, this.freehandPoints);
      return;
    }

    if (this.isDraggingBox && this.dragStartPoint) {
      this.ghostMesh.visible = false;
      const minX = Math.min(this.dragStartPoint.x, snapped.x);
      const maxX = Math.max(this.dragStartPoint.x, snapped.x);
      const minZ = Math.min(this.dragStartPoint.z, snapped.z);
      const maxZ = Math.max(this.dragStartPoint.z, snapped.z);
      if (maxX - minX >= 2.0 || maxZ - minZ >= 2.0) {
        const rectPts: Vec2D[] = [
          { x: minX, y: minZ },
          { x: maxX, y: minZ },
          { x: maxX, y: maxZ },
          { x: minX, y: maxZ },
        ];
        this.rebuildPolygonPreview(undefined, rectPts);
      }
      return;
    }

    if (this.polygonVertices.length > 0) {
      this.ghostMesh.visible = false;
      this.rebuildPolygonPreview(snapped);
      return;
    }

    if (this.activeZoneType === 'parking_lot') {
      this.ghostMesh.position.set(snapped.x, this.getTerrainY(snapped.x, snapped.z) + 0.05, snapped.z);
      this.ghostMesh.visible = true;
      return;
    }

    const adjusted = this.getAdjustedLotCenter(snapped, this.lotWidth, this.lotLength);
    this.ghostMesh.position.set(adjusted.x, this.getTerrainY(adjusted.x, adjusted.z) + 0.05, adjusted.z);
    this.ghostMesh.visible = true;
  }

  public setVisible(visible: boolean): void {
    this.ghostMesh.visible = visible;
    if (!visible) {
      this.cancelPolygon();
    }
  }

  public dispose(): void {
    this.cancelPolygon();
    this.scene.remove(this.polygonPreviewGroup);
    this.scene.remove(this.ghostMesh);
    this.ghostMesh.geometry.dispose();
    this.ghostMaterial.dispose();
  }
}
