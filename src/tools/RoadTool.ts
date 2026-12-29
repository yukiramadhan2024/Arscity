import * as THREE from 'three';
import { RoadManager } from '../roads/RoadManager';
import {
  RoadType,
  ROAD_PROFILES,
  ROAD_ELEVATION_LEVELS,
  normalizeRoadElevationLevel,
  type RoadElevationLevel,
} from '../roads/RoadTypes';
import { RaycastManager } from '../core/engine/RaycastManager';
import { proceduralAudio } from '../audio/ProceduralAudio';
import { RoadMaterialHelper } from '../roads/RoadMaterialHelper';
import { showSnackbar } from '../ui/state/useSnackbarStore';
import { constructionAnimator } from '../core/ConstructionAnimator';
import { useUIStore } from '../ui/state/useUIStore';

export class RoadTool {
  public static readonly SNAP_RADIUS = 8.0;

  public roadManager: RoadManager;
  private raycastManager: RaycastManager;
  private scene: THREE.Scene;

  public activeRoadType: RoadType = 'collector';
  public drawMode: 'straight' | 'bezier' = 'straight';
  public elevationOffset: RoadElevationLevel = 0;
  public startElevationOffset: RoadElevationLevel = 0;

  public isDrawing: boolean = false;
  public startPoint: THREE.Vector3 | null = null;
  public startSnapTangent: THREE.Vector3 | null = null;
  private midControlPoint: THREE.Vector3 | null = null;

  // Preview viaduct piers for elevated flyover / ramp ghost preview
  private ghostPiersGroup: THREE.Group;
  private ghostPierValidMat: THREE.MeshBasicMaterial;
  private ghostPierInvalidMat: THREE.MeshBasicMaterial;

  // Magnetic continuation & junction snap markers (Crimson Pink #FD6E8E & Seal Blue #DBF2FC)
  public snapMarkersGroup: THREE.Group;
  private lastSnapGraphKey: string = '';

  // Ghost preview mesh & measurement guide lines
  private ghostMesh: THREE.Mesh;
  private guideGroup: THREE.Group;
  private centerGuideLine: THREE.Line;
  private leftGuideLine: THREE.Line;
  private rightGuideLine: THREE.Line;
  private lineMatCenter: THREE.LineDashedMaterial;
  private lineMatEdges: THREE.LineBasicMaterial;

  public currentRoadLength: number = 0;
  public isValidPlacement: boolean = false;
  public onLengthUpdate?: (length: number, isValid: boolean) => void;

  constructor(roadManager: RoadManager, raycastManager: RaycastManager, scene: THREE.Scene) {
    this.roadManager = roadManager;
    this.raycastManager = raycastManager;
    this.scene = scene;

    this.snapMarkersGroup = new THREE.Group();
    this.snapMarkersGroup.name = 'RoadSnapMarkersGroup';
    this.snapMarkersGroup.visible = false;
    scene.add(this.snapMarkersGroup);

    const initialMat = RoadMaterialHelper.getPreviewMaterial(this.activeRoadType, true);
    const geom = new THREE.BufferGeometry();
    this.ghostMesh = new THREE.Mesh(geom, initialMat);
    this.ghostMesh.visible = false;
    this.ghostMesh.name = 'RoadGhostPreview';
    scene.add(this.ghostMesh);

    // Measurement guides: dashed centerline and edge guides
    this.guideGroup = new THREE.Group();
    this.guideGroup.name = 'RoadGhostGuides';
    this.guideGroup.visible = false;

    this.lineMatCenter = new THREE.LineDashedMaterial({
      color: 0xf59e0b,
      dashSize: 1.5,
      gapSize: 1.0,
      linewidth: 1,
      transparent: true,
      opacity: 0.95
    });

    this.lineMatEdges = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      linewidth: 1,
      transparent: true,
      opacity: 0.8
    });

    this.centerGuideLine = new THREE.Line(new THREE.BufferGeometry(), this.lineMatCenter);
    this.leftGuideLine = new THREE.Line(new THREE.BufferGeometry(), this.lineMatEdges);
    this.rightGuideLine = new THREE.Line(new THREE.BufferGeometry(), this.lineMatEdges);

    this.guideGroup.add(this.centerGuideLine);
    this.guideGroup.add(this.leftGuideLine);
    this.guideGroup.add(this.rightGuideLine);
    scene.add(this.guideGroup);

    this.ghostPiersGroup = new THREE.Group();
    this.ghostPiersGroup.name = 'RoadGhostFlyoverPiers';
    this.ghostPiersGroup.visible = false;
    scene.add(this.ghostPiersGroup);

    this.ghostPierValidMat = new THREE.MeshBasicMaterial({
      color: 0xd3effa,
      transparent: true,
      opacity: 0.45,
    });
    this.ghostPierInvalidMat = new THREE.MeshBasicMaterial({
      color: 0xfc8296,
      transparent: true,
      opacity: 0.45,
    });

    this.updateGuideStyles();
  }

  public setRoadType(type: RoadType): void {
    this.activeRoadType = type;
    this.updateGuideStyles();
  }

  public setElevationOffset(level: RoadElevationLevel | number): void {
    const normalized = normalizeRoadElevationLevel(level);
    if (this.elevationOffset === normalized) return;
    this.elevationOffset = normalized;
    proceduralAudio.playSnapTick();
    try {
      const st = useUIStore.getState();
      if ((st.roadElevationOffset as number) !== normalized) {
        useUIStore.setState({ roadElevationOffset: normalized as any });
      }
    } catch {}
  }

  public stepElevation(delta: 1 | -1): RoadElevationLevel {
    const currentNormalized = normalizeRoadElevationLevel(this.elevationOffset);
    const idx = ROAD_ELEVATION_LEVELS.indexOf(currentNormalized);
    const nextIdx = Math.max(0, Math.min(ROAD_ELEVATION_LEVELS.length - 1, idx + delta));
    const next = ROAD_ELEVATION_LEVELS[nextIdx];
    this.setElevationOffset(next);
    return next;
  }

  public calculatePreviewLength(
    p0: THREE.Vector3,
    p1: THREE.Vector3,
    p2: THREE.Vector3,
    p3: THREE.Vector3,
    samples: number = 24
  ): number {
    let totalLen = 0;
    let prevX = p0.x;
    let prevZ = p0.z;
    for (let i = 1; i <= samples; i++) {
      const t = i / samples;
      const u = 1 - t;
      const uu = u * u;
      const tt = t * t;
      const uuu = uu * u;
      const ttt = tt * t;
      const x = uuu * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + ttt * p3.x;
      const z = uuu * p0.z + 3 * uu * t * p1.z + 3 * u * tt * p2.z + ttt * p3.z;
      totalLen += Math.hypot(x - prevX, z - prevZ);
      prevX = x;
      prevZ = z;
    }
    return totalLen;
  }

  public getPreviewRampTelemetry(): {
    isRamp: boolean;
    startElevM: number;
    endElevM: number;
    deltaElevM: number;
    lengthM: number;
    slopePct: number;
    isSteepRampWarning: boolean;
  } | null {
    if (!this.isDrawing || !this.startPoint) return null;

    const hoverRaw = this.raycastManager.snappedPoint.clone();
    hoverRaw.y = 0;
    const resolved = this.resolveSnappedEndpoint(hoverRaw);
    const p0 = this.startPoint;
    const p3 = resolved.point;
    const aligned = this.buildAlignedControlPoints(p0, p3, resolved.outgoingTangent);
    const p1 = aligned ? aligned[1] : new THREE.Vector3().lerpVectors(p0, p3, 0.33);
    const p2 = aligned ? aligned[2] : new THREE.Vector3().lerpVectors(p0, p3, 0.67);

    const lengthM = this.calculatePreviewLength(p0, p1, p2, p3);
    const startElevM = this.startElevationOffset;
    const endElevM = resolved.snappedNodeElevation ?? this.elevationOffset;
    const deltaElevM = Math.abs(endElevM - startElevM);
    const horizLenM = Math.max(0.1, lengthM);
    const slopePct = (deltaElevM / horizLenM) * 100;
    const isRamp = deltaElevM > 0.5;
    const isSteepRampWarning = isRamp && horizLenM < 36.0;

    return {
      isRamp,
      startElevM,
      endElevM,
      deltaElevM,
      lengthM,
      slopePct,
      isSteepRampWarning,
    };
  }

  private updateGuideStyles(): void {
    if (this.activeRoadType === 'pedestrian') {
      this.centerGuideLine.visible = false;
      this.lineMatEdges.color.setHex(0x94a3b8);
    } else if (this.activeRoadType === 'alley') {
      this.centerGuideLine.visible = false;
      this.lineMatEdges.color.setHex(0xe2e8f0);
    } else if (this.activeRoadType === 'cycle') {
      this.centerGuideLine.visible = true;
      this.lineMatCenter.color.setHex(0xffffff);
      this.lineMatEdges.color.setHex(0x22c55e);
    } else if (this.activeRoadType === 'collector' || this.activeRoadType === 'arterial') {
      this.centerGuideLine.visible = true;
      this.lineMatCenter.color.setHex(0xf59e0b);
      this.lineMatEdges.color.setHex(0x38bdf8);
    } else {
      // local
      this.centerGuideLine.visible = true;
      this.lineMatCenter.color.setHex(0xffffff);
      this.lineMatEdges.color.setHex(0x38bdf8);
    }
  }

  public setVisible(visible: boolean): void {
    this.snapMarkersGroup.visible = visible;
    if (visible) {
      this.rebuildSnapMarkers(true);
    } else {
      this.cancelDrawing();
    }
  }

  private disposeSnapMarkers(): void {
    while (this.snapMarkersGroup.children.length > 0) {
      const child = this.snapMarkersGroup.children[0];
      this.snapMarkersGroup.remove(child);
      child.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh || (obj as THREE.Line).isLine) {
          (obj as THREE.Mesh).geometry?.dispose();
          const mat = (obj as THREE.Mesh).material;
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
          else mat?.dispose();
        }
      });
    }
  }

  /**
   * Builds Crimson Pink (#FD6E8E) and Seal Blue (#DBF2FC) magnetic continuation rings/boxes
   * at every dead-end node and intersection across the city, plus dashed continuation direction guides.
   */
  public rebuildSnapMarkers(force = false): void {
    const key = `${this.roadManager.graph.nodes.size}:${this.roadManager.graph.edges.size}`;
    if (!force && key === this.lastSnapGraphKey) return;
    this.lastSnapGraphKey = key;

    this.disposeSnapMarkers();

    for (const node of this.roadManager.graph.nodes.values()) {
      if (node.connectedEdgeIds.length === 0) continue;
      const isDeadEnd = node.connectedEdgeIds.length === 1;
      const nodeElev = node.elevationOffset ?? 0;
      const groundY = Math.max(-0.1, this.getTerrainYAt(node.position.x, node.position.z));

      const markerHolder = new THREE.Group();
      markerHolder.name = isDeadEnd ? `DeadEndSnap_${node.id}` : `JunctionSnap_${node.id}`;
      markerHolder.position.set(node.position.x, groundY + nodeElev + 0.16, node.position.z);
      markerHolder.userData = { nodeId: node.id, isDeadEnd, elevationOffset: nodeElev };

      if (isDeadEnd) {
        // Dead-end magnetic box (Crimson Pink #FD6E8E) + Seal Blue (#DBF2FC) outer ring
        const boxGeom = new THREE.PlaneGeometry(2.6, 2.6);
        boxGeom.rotateX(-Math.PI / 2);
        const boxMat = new THREE.MeshBasicMaterial({
          color: 0xfd6e8e,
          transparent: true,
          opacity: 0.88,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -3,
          polygonOffsetUnits: -3
        });
        const boxMesh = new THREE.Mesh(boxGeom, boxMat);
        boxMesh.name = 'SnapDeadEndPad';

        const outerRingGeom = new THREE.RingGeometry(2.1, 2.75, 28);
        outerRingGeom.rotateX(-Math.PI / 2);
        const outerRingMat = new THREE.MeshBasicMaterial({
          color: 0xdbf2fc,
          transparent: true,
          opacity: 0.94,
          side: THREE.DoubleSide,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -3,
          polygonOffsetUnits: -3
        });
        const outerRing = new THREE.Mesh(outerRingGeom, outerRingMat);
        outerRing.name = 'SnapOuterRing';

        const outgoingTan = this.roadManager.getNodeOutgoingTangent(node.id);
        if (outgoingTan) {
          boxMesh.rotation.y = Math.atan2(outgoingTan.x, outgoingTan.z);

          // Dashed continuation preview line extending 14m along outgoing road direction
          const dashPts: THREE.Vector3[] = [];
          const guideSteps = 7;
          for (let g = 0; g <= guideSteps; g++) {
            const distAlong = (g / guideSteps) * 14.0;
            const wx = node.position.x + outgoingTan.x * distAlong;
            const wz = node.position.z + outgoingTan.z * distAlong;
            const wy = Math.max(-0.1, this.getTerrainYAt(wx, wz));
            dashPts.push(
              new THREE.Vector3(
                outgoingTan.x * distAlong,
                wy - groundY + 0.08,
                outgoingTan.z * distAlong
              )
            );
          }
          const dashGeom = new THREE.BufferGeometry().setFromPoints(dashPts);
          const dashMat = new THREE.LineDashedMaterial({
            color: 0xfd6e8e,
            dashSize: 1.4,
            gapSize: 0.9,
            transparent: true,
            opacity: 0.92
          });
          const dashLine = new THREE.Line(dashGeom, dashMat);
          dashLine.name = 'ContinuationGuideLine';
          dashLine.computeLineDistances();
          markerHolder.add(dashLine);
        }

        markerHolder.add(boxMesh);
        markerHolder.add(outerRing);
      } else {
        // Intersection magnetic ring (Seal Blue #DBF2FC outer + Crimson Pink #FD6E8E inner)
        const jOuterGeom = new THREE.RingGeometry(2.7, 3.4, 32);
        jOuterGeom.rotateX(-Math.PI / 2);
        const jOuterMat = new THREE.MeshBasicMaterial({
          color: 0xdbf2fc,
          transparent: true,
          opacity: 0.92,
          side: THREE.DoubleSide,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -3,
          polygonOffsetUnits: -3
        });
        const jOuter = new THREE.Mesh(jOuterGeom, jOuterMat);
        jOuter.name = 'SnapJunctionOuterRing';

        const jInnerGeom = new THREE.RingGeometry(1.1, 1.65, 24);
        jInnerGeom.rotateX(-Math.PI / 2);
        const jInnerMat = new THREE.MeshBasicMaterial({
          color: 0xfd6e8e,
          transparent: true,
          opacity: 0.9,
          side: THREE.DoubleSide,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -3,
          polygonOffsetUnits: -3
        });
        const jInner = new THREE.Mesh(jInnerGeom, jInnerMat);
        jInner.name = 'SnapJunctionInnerRing';

        markerHolder.add(jOuter);
        markerHolder.add(jInner);
      }

      this.snapMarkersGroup.add(markerHolder);
    }
  }

  /**
   * Resolves magnetic continuation / junction / edge snap within 8.0m cursor radius
   * and applies collinear tangent alignment when extending a dead-end road straight ahead.
   */
  public resolveSnappedEndpoint(rawPos: THREE.Vector3): {
    point: THREE.Vector3;
    snappedNodeId: string | null;
    snappedNodeElevation: RoadElevationLevel | null;
    outgoingTangent: THREE.Vector3 | null;
  } {
    const pos = rawPos.clone();
    pos.y = 0;

    // Prefer snapping to nodes matching current elevation level so +6m flyovers don't drop onto 0m roads
    let bestSameElevNode: ReturnType<RoadManager['findContinuationSnapNode']> = null;
    let bestSameElevDist = RoadTool.SNAP_RADIUS;
    for (const node of this.roadManager.graph.nodes.values()) {
      const nodeElev = node.elevationOffset ?? 0;
      if (Math.abs(nodeElev - this.elevationOffset) > 1.5) continue;
      const d = Math.hypot(pos.x - node.position.x, pos.z - node.position.z);
      if (d <= bestSameElevDist) {
        bestSameElevDist = d;
        const isDeadEnd = node.connectedEdgeIds.length === 1;
        bestSameElevNode = {
          node,
          position: node.position.clone(),
          outgoingTangent: isDeadEnd ? this.roadManager.getNodeOutgoingTangent(node.id) : null,
          isDeadEnd,
          distance: d,
        };
      }
    }

    if (bestSameElevNode) {
      const locked = bestSameElevNode.position.clone();
      locked.y = 0;
      const nElev = normalizeRoadElevationLevel(bestSameElevNode.node.elevationOffset ?? 0);
      return {
        point: locked,
        snappedNodeId: bestSameElevNode.node.id,
        snappedNodeElevation: nElev,
        outgoingTangent: bestSameElevNode.outgoingTangent
      };
    }

    const nearEdge = this.roadManager.graph.findNearestEdgePoint(pos, 5.0, this.elevationOffset);
    if (nearEdge) {
      const locked = nearEdge.point.clone();
      locked.y = 0;
      return {
        point: locked,
        snappedNodeId: null,
        snappedNodeElevation: this.elevationOffset,
        outgoingTangent: null
      };
    }

    // Collinear tangent alignment when continuing from a dead-end node in straight mode
    if (this.isDrawing && this.startPoint && this.startSnapTangent && !this.midControlPoint) {
      const delta = pos.clone().sub(this.startPoint);
      delta.y = 0;
      const dist = delta.length();
      if (dist >= 3.5) {
        const dirNorm = delta.clone().divideScalar(dist);
        const cosAngle = dirNorm.dot(this.startSnapTangent);
        if (cosAngle >= 0.94) {
          const aligned = this.startPoint.clone().addScaledVector(this.startSnapTangent, dist);
          aligned.y = 0;
          return {
            point: aligned,
            snappedNodeId: null,
            snappedNodeElevation: null,
            outgoingTangent: null
          };
        }
      }
    }

    return {
      point: pos,
      snappedNodeId: null,
      snappedNodeElevation: null,
      outgoingTangent: null
    };
  }

  private buildAlignedControlPoints(
    p0: THREE.Vector3,
    p3: THREE.Vector3,
    endOutgoingTangent: THREE.Vector3 | null
  ): THREE.Vector3[] | undefined {
    if (this.midControlPoint) {
      const p1 = new THREE.Vector3().lerpVectors(p0, this.midControlPoint, 0.65);
      const p2 = new THREE.Vector3().lerpVectors(this.midControlPoint, p3, 0.35);
      return [p0.clone(), p1, p2, p3.clone()];
    }

    const delta = new THREE.Vector3().subVectors(p3, p0);
    delta.y = 0;
    const dist = delta.length();
    if (dist < 3.5) return undefined;
    const dirNorm = delta.clone().divideScalar(dist);

    let hasCustomTangent = false;
    let p1 = new THREE.Vector3().lerpVectors(p0, p3, 0.33);
    let p2 = new THREE.Vector3().lerpVectors(p0, p3, 0.67);

    if (this.startSnapTangent) {
      const dotStart = dirNorm.dot(this.startSnapTangent);
      if (dotStart > 0.08 && dotStart < 0.9995) {
        p1 = p0.clone().addScaledVector(this.startSnapTangent, dist * 0.36);
        hasCustomTangent = true;
      }
    }

    if (endOutgoingTangent) {
      // Road arrives into end node opposite its outgoing continuation tangent
      const negDir = dirNorm.clone().negate();
      const dotEnd = negDir.dot(endOutgoingTangent);
      if (dotEnd > 0.08 && dotEnd < 0.9995) {
        p2 = p3.clone().addScaledVector(endOutgoingTangent, dist * 0.36);
        hasCustomTangent = true;
      }
    }

    return hasCustomTangent ? [p0.clone(), p1, p2, p3.clone()] : undefined;
  }

  public setDrawMode(mode: 'straight' | 'bezier'): void {
    this.drawMode = mode;
    this.cancelDrawing();
  }

  public handlePointerDown(_snappedPos?: THREE.Vector3): void {
    useUIStore.getState().setIsCanvasDragging(true);
  }

  public handlePointerUp(_snappedPos?: THREE.Vector3): void {
    useUIStore.getState().setIsCanvasDragging(false);
  }

  public handleClick(snappedPos: THREE.Vector3): void {
    const resolved = this.resolveSnappedEndpoint(snappedPos);
    const targetPos = resolved.point;

    if (!this.isDrawing) {
      // Step 1: Start point (capture outgoing continuation tangent and starting elevation level)
      this.isDrawing = true;
      this.startPoint = targetPos;
      this.startElevationOffset = resolved.snappedNodeElevation ?? this.elevationOffset;
      this.startSnapTangent = resolved.outgoingTangent ? resolved.outgoingTangent.clone() : null;
      this.ghostMesh.visible = true;
      proceduralAudio.playSnapTick();
    } else {
      if (this.drawMode === 'straight') {
        // Step 2 (straight): Finish road (with automatic tangent-aligned curve & flyover/ramp elevation)
        const distNow = this.startPoint ? this.startPoint.distanceTo(targetPos) : 0;
        if (this.startPoint && (this.isValidPlacement || distNow >= 3.5)) {
          const alignedControlPts = this.buildAlignedControlPoints(
            this.startPoint,
            targetPos,
            resolved.outgoingTangent
          );
          const endElev = resolved.snappedNodeElevation ?? this.elevationOffset;
          const edge = this.roadManager.addRoad(
            this.startPoint,
            targetPos,
            this.activeRoadType,
            alignedControlPts,
            {
              startElevationOffset: this.startElevationOffset,
              endElevationOffset: endElev,
            }
          );
          if (edge && typeof this.roadManager.getEdgeGroup === 'function') {
            const edgeGroup = this.roadManager.getEdgeGroup(edge.id);
            if (edgeGroup && !constructionAnimator.isAnimating(edgeGroup)) {
              constructionAnimator.animateRoadConstruction(edgeGroup, { duration: 0.60 });
            }
          }
          proceduralAudio.playPlaceRoad();
          proceduralAudio.playPlacementChord();

          const dist = Math.round(this.startPoint.distanceTo(targetPos));
          const prof = ROAD_PROFILES[this.activeRoadType];
          const width = prof?.width || 8;
          const roadName = prof?.name || `Jalan ${this.activeRoadType}`;
          const isBridge = Boolean(edge?.isBridge) || this.startPoint.y < -0.20 || targetPos.y < -0.20;
          const isRamp = Math.abs(this.startElevationOffset - endElev) > 0.5;
          const isFlyover = !isRamp && endElev >= 3;
          const fmtElev = (v: number) => (v > 0 ? `+${v}m` : '0m');
          const detail = isRamp
            ? `Panjang ${dist} m • Lebar ${width} m • Ramp Transisi ${fmtElev(this.startElevationOffset)} ke ${fmtElev(endElev)}`
            : isFlyover
              ? `Panjang ${dist} m • Lebar ${width} m • Jalan Layang Flyover +${endElev}m`
              : isBridge
                ? `Panjang ${dist} m • Lebar ${width} m • Jembatan Otomatis Aktif`
                : `Panjang ${dist} m • Lebar ${width} m`;

          showSnackbar({
            variant: 'success',
            title: isFlyover ? `Flyover ${roadName} Dibangun` : isRamp ? `Ramp ${roadName} Dibangun` : `${roadName} Dibangun`,
            detail,
            undoable: true,
            groupKey: `place_road_${this.activeRoadType}`,
          });

          this.isDrawing = false;
          this.startPoint = null;
          this.startSnapTangent = null;
          this.midControlPoint = null;
          this.ghostMesh.visible = false;
          this.ghostPiersGroup.visible = false;
          if (this.guideGroup) this.guideGroup.visible = false;
          if (this.onLengthUpdate) this.onLengthUpdate(0, false);
          this.rebuildSnapMarkers(true);
        } else if (this.startPoint) {
          proceduralAudio.playTaptic('boundary');
          showSnackbar({
            variant: 'warning',
            title: 'Ruas Jalan Terlalu Pendek',
            detail: 'Panjang minimum 3,5 meter',
            groupKey: 'road_too_short',
          });
        }
      } else {
        // Bezier mode
        if (!this.midControlPoint) {
          // Step 2 (bezier): Set curve mid point
          this.midControlPoint = targetPos;
        } else {
          // Step 3 (bezier): Finish curved road
          const distNow = this.startPoint ? this.startPoint.distanceTo(targetPos) : 0;
          if (this.startPoint && (this.isValidPlacement || distNow >= 3.5)) {
            const p0 = this.startPoint;
            const p3 = targetPos;
            const p1 = new THREE.Vector3().lerpVectors(p0, this.midControlPoint, 0.65);
            const p2 = new THREE.Vector3().lerpVectors(this.midControlPoint, p3, 0.35);
            const endElev = resolved.snappedNodeElevation ?? this.elevationOffset;

            const edge = this.roadManager.addRoad(p0, p3, this.activeRoadType, [p0, p1, p2, p3], {
              startElevationOffset: this.startElevationOffset,
              endElevationOffset: endElev,
            });
            if (edge && typeof this.roadManager.getEdgeGroup === 'function') {
              const edgeGroup = this.roadManager.getEdgeGroup(edge.id);
              if (edgeGroup && !constructionAnimator.isAnimating(edgeGroup)) {
                constructionAnimator.animateRoadConstruction(edgeGroup, { duration: 0.60 });
              }
            }
            proceduralAudio.playPlaceRoad();
            proceduralAudio.playPlacementChord();

            const dist = Math.round(p0.distanceTo(p3));
            const prof = ROAD_PROFILES[this.activeRoadType];
            const width = prof?.width || 8;
            const roadName = prof?.name || `Jalan Lengkung ${this.activeRoadType}`;
            const isBridge = Boolean(edge?.isBridge) || p0.y < -0.20 || p3.y < -0.20;
            const isRamp = Math.abs(this.startElevationOffset - endElev) > 0.5;
            const isFlyover = !isRamp && endElev >= 3;
            const fmtElev = (v: number) => (v > 0 ? `+${v}m` : '0m');
            const detail = isRamp
              ? `Panjang ${dist} m • Lebar ${width} m • Ramp Transisi ${fmtElev(this.startElevationOffset)} ke ${fmtElev(endElev)}`
              : isFlyover
                ? `Panjang ${dist} m • Lebar ${width} m • Jalan Layang Flyover +${endElev}m`
                : isBridge
                  ? `Panjang ${dist} m • Lebar ${width} m • Jembatan Otomatis Aktif`
                  : `Panjang ${dist} m • Lebar ${width} m`;

            showSnackbar({
              variant: 'success',
              title: isFlyover ? `Flyover ${roadName} Dibangun` : isRamp ? `Ramp ${roadName} Dibangun` : `${roadName} Dibangun`,
              detail,
              undoable: true,
              groupKey: `place_road_${this.activeRoadType}`,
            });

            this.isDrawing = false;
            this.startPoint = null;
            this.startSnapTangent = null;
            this.midControlPoint = null;
            this.ghostMesh.visible = false;
            this.ghostPiersGroup.visible = false;
            if (this.guideGroup) this.guideGroup.visible = false;
            if (this.onLengthUpdate) this.onLengthUpdate(0, false);
            this.rebuildSnapMarkers(true);
          } else if (this.startPoint) {
            proceduralAudio.playTaptic('boundary');
            showSnackbar({
              variant: 'warning',
              title: 'Ruas Jalan Terlalu Pendek',
              detail: 'Panjang minimum 3,5 meter',
              groupKey: 'road_too_short',
            });
          }
        }
      }
    }
  }

  public update(): void {
    this.snapMarkersGroup.visible = true;
    this.rebuildSnapMarkers(false);

    const hoverRaw = this.raycastManager.snappedPoint.clone();
    hoverRaw.y = 0;
    const resolved = this.resolveSnappedEndpoint(hoverRaw);

    // Highlight active hovered snap marker within 8m radius
    for (const marker of this.snapMarkersGroup.children) {
      const isHovered = marker.userData?.nodeId && marker.userData.nodeId === resolved.snappedNodeId;
      marker.scale.setScalar(isHovered ? 1.28 : 1.0);
    }

    if (!this.isDrawing || !this.startPoint) {
      this.ghostMesh.visible = false;
      this.ghostPiersGroup.visible = false;
      if (this.guideGroup) this.guideGroup.visible = false;
      return;
    }

    const currentEnd = resolved.point;
    const p0 = this.startPoint;
    const p3 = currentEnd;
    const aligned = this.buildAlignedControlPoints(p0, p3, resolved.outgoingTangent);
    const p1 = aligned ? aligned[1] : new THREE.Vector3().lerpVectors(p0, p3, 0.33);
    const p2 = aligned ? aligned[2] : new THREE.Vector3().lerpVectors(p0, p3, 0.67);
    const dist = this.calculatePreviewLength(p0, p1, p2, p3);
    this.currentRoadLength = dist;

    // Minimum road length is 3.5m (steep ramp warning never blocks placement)
    this.isValidPlacement = dist >= 3.5;

    if (this.onLengthUpdate) {
      this.onLengthUpdate(this.currentRoadLength, this.isValidPlacement);
    }

    this.ghostMesh.material = RoadMaterialHelper.getPreviewMaterial(this.activeRoadType, this.isValidPlacement);
    this.ghostMesh.visible = true;

    // Rebuild ribbon geometry for ghost
    const profile = ROAD_PROFILES[this.activeRoadType];
    const width = profile.width;

    const segments = 24;
    const positions = new Float32Array((segments + 1) * 2 * 3);
    const uvs = new Float32Array((segments + 1) * 2 * 2);
    const indices: number[] = [];

    const centerPts: THREE.Vector3[] = [];
    const leftPts: THREE.Vector3[] = [];
    const rightPts: THREE.Vector3[] = [];

    const previewStartElev = this.startElevationOffset;
    const previewEndElev = resolved.snappedNodeElevation ?? this.elevationOffset;
    const isElevatedPreview = previewStartElev > 0.1 || previewEndElev > 0.1;

    while (this.ghostPiersGroup.children.length > 0) {
      const ch = this.ghostPiersGroup.children[0] as THREE.Mesh;
      this.ghostPiersGroup.remove(ch);
      ch.geometry?.dispose();
    }
    const pierPreviewMat = isElevatedPreview
      ? (this.isValidPlacement ? this.ghostPierValidMat : this.ghostPierInvalidMat)
      : null;

    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const pt = this.sampleCubic(p0, p1, p2, p3, t);

      // Horizontal tangent (clamp away from t = 1 so final station keeps a valid direction)
      const tA = t >= 0.99 ? Math.max(0, t - 0.01) : t;
      const tB = t >= 0.99 ? t : Math.min(1, t + 0.01);
      const ptA = this.sampleCubic(p0, p1, p2, p3, tA);
      const ptB = this.sampleCubic(p0, p1, p2, p3, tB);
      const tan = new THREE.Vector3(ptB.x - ptA.x, 0, ptB.z - ptA.z);
      if (tan.lengthSq() < 1e-6) {
        tan.set(p3.x - p0.x, 0, p3.z - p0.z);
      }
      if (tan.lengthSq() < 1e-6) {
        tan.set(0, 0, 1);
      } else {
        tan.normalize();
      }
      const norm = new THREE.Vector3(-tan.z, 0, tan.x).normalize();

      const left = pt.clone().addScaledVector(norm, -width * 0.5);
      const right = pt.clone().addScaledVector(norm, width * 0.5);

      const yL = this.getTerrainYAt(left.x, left.z);
      const yR = this.getTerrainYAt(right.x, right.z);
      const smoothU = t * t * (3 - 2 * t);
      const elevAt = previewStartElev + (previewEndElev - previewStartElev) * smoothU;
      const groundBase = Math.max(yL, pt.y, yR, -0.15);
      const topY = groundBase + elevAt + 0.16;
      const guideY = topY + 0.04;

      if (isElevatedPreview && pierPreviewMat && elevAt >= 1.6 && i > 0 && i < segments && i % 6 === 0) {
        const pH = Math.max(1.0, topY - groundBase);
        const pMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.55, pH, 8), pierPreviewMat);
        pMesh.position.set(pt.x, groundBase + pH * 0.5, pt.z);
        this.ghostPiersGroup.add(pMesh);
      }

      centerPts.push(new THREE.Vector3(pt.x, guideY, pt.z));
      leftPts.push(new THREE.Vector3(left.x, guideY, left.z));
      rightPts.push(new THREE.Vector3(right.x, guideY, right.z));

      const baseIdx = i * 2;
      positions[baseIdx * 3] = left.x;
      positions[baseIdx * 3 + 1] = topY;
      positions[baseIdx * 3 + 2] = left.z;
      uvs[baseIdx * 2] = 0;
      uvs[baseIdx * 2 + 1] = t * (dist * 0.4);

      positions[(baseIdx + 1) * 3] = right.x;
      positions[(baseIdx + 1) * 3 + 1] = topY;
      positions[(baseIdx + 1) * 3 + 2] = right.z;
      uvs[(baseIdx + 1) * 2] = 1;
      uvs[(baseIdx + 1) * 2 + 1] = t * (dist * 0.4);

      if (i < segments) {
        // Segitiga menghadap ke atas (+Y)
        indices.push(baseIdx, baseIdx + 1, baseIdx + 2);
        indices.push(baseIdx + 1, baseIdx + 3, baseIdx + 2);
      }
    }

    this.ghostMesh.geometry.dispose();
    const newGeom = new THREE.BufferGeometry();
    newGeom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    newGeom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    newGeom.setIndex(indices);
    newGeom.computeVertexNormals();
    this.ghostMesh.geometry = newGeom;

    // Update measurement guide lines
    this.centerGuideLine.geometry.dispose();
    this.centerGuideLine.geometry = new THREE.BufferGeometry().setFromPoints(centerPts);
    this.centerGuideLine.computeLineDistances();

    this.leftGuideLine.geometry.dispose();
    this.leftGuideLine.geometry = new THREE.BufferGeometry().setFromPoints(leftPts);

    this.rightGuideLine.geometry.dispose();
    this.rightGuideLine.geometry = new THREE.BufferGeometry().setFromPoints(rightPts);

    this.guideGroup.visible = this.isValidPlacement;
    this.ghostPiersGroup.visible = isElevatedPreview && this.ghostPiersGroup.children.length > 0;
  }

  private getTerrainYAt(x: number, z: number): number {
    return this.roadManager.terrain ? this.roadManager.terrain.getHeightAt(x, z) : 0;
  }

  private sampleCubic(p0: THREE.Vector3, p1: THREE.Vector3, p2: THREE.Vector3, p3: THREE.Vector3, t: number): THREE.Vector3 {
    const u = 1 - t;
    const x = u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x;
    const z = u * u * u * p0.z + 3 * u * u * t * p1.z + 3 * u * t * t * p2.z + t * t * t * p3.z;
    return new THREE.Vector3(x, this.getTerrainYAt(x, z), z);
  }

  public cancelDrawing(): void {
    this.isDrawing = false;
    this.startPoint = null;
    this.startSnapTangent = null;
    this.midControlPoint = null;
    this.ghostMesh.visible = false;
    this.ghostPiersGroup.visible = false;
    if (this.guideGroup) this.guideGroup.visible = false;
    if (this.onLengthUpdate) this.onLengthUpdate(0, false);
    useUIStore.getState().setIsCanvasDragging(false);
  }

  public dispose(): void {
    this.cancelDrawing();
    this.disposeSnapMarkers();
    this.scene.remove(this.snapMarkersGroup);
    this.scene.remove(this.ghostMesh);
    while (this.ghostPiersGroup.children.length > 0) {
      const ch = this.ghostPiersGroup.children[0] as THREE.Mesh;
      this.ghostPiersGroup.remove(ch);
      ch.geometry?.dispose();
    }
    this.scene.remove(this.ghostPiersGroup);
    this.ghostPierValidMat.dispose();
    this.ghostPierInvalidMat.dispose();
    if (this.guideGroup) {
      this.scene.remove(this.guideGroup);
      this.centerGuideLine.geometry.dispose();
      this.leftGuideLine.geometry.dispose();
      this.rightGuideLine.geometry.dispose();
      this.lineMatCenter.dispose();
      this.lineMatEdges.dispose();
    }
    this.ghostMesh.geometry.dispose();
  }
}
