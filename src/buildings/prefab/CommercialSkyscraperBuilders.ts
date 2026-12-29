import * as THREE from 'three';
import { BuildingInstance } from '../PrefabTypes';
import { MaterialLibrary } from '../../materials/MaterialLibrary';
import { TectonicComponents } from '../TectonicComponents';
import { RoofMeshBuilder } from '../builders/RoofMeshBuilder';
import { FacadeMeshBuilder } from '../builders/FacadeMeshBuilder';
import {
  addBox,
  addCylinder,
  addStoneReliefBox,
  buildHollowPerimeterShell,
  getPrefabMaterial,
  markSubPart
} from './PrefabShared';
import {
  buildModernFlatRoofWithOverhang,
  buildModernGableRoof,
  buildModernHipRoof
} from './PrefabRoofHelpers';

// ==========================================================================
// TROPICAL CAFE "KOPI & RASA" (Modern 1-Storey Cantilever Cafe)
// ==========================================================================
export function buildTropicalCafeKopiRasa(group: THREE.Group, bld: BuildingInstance): void {
  const w = bld.width;
  const l = bld.length;
  const h = bld.floorHeight || 4.8;

  const blackSteelMat = getPrefabMaterial('dark_aluminum');
  const teakMat = getPrefabMaterial('wood_slat');
  const plinthMat = getPrefabMaterial('stone_plinth');
  const floorWoodMat = getPrefabMaterial('wood', '#b45309');

  // Crystal Clear High-Transmission Glass (opacity 0.22, roughness 0.05, metalness 0.9) - Pooled
  const ultraGlassMat = MaterialLibrary.getInstance().getPooledStandardMaterial(
    'prefab_ultra_glass_022',
    () =>
      new THREE.MeshStandardMaterial({
        color: 0xe0f2fe,
        transparent: true,
        opacity: 0.22,
        roughness: 0.05,
        metalness: 0.9,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1
      })
  );

  const plinthH = 0.35;
  addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, plinthMat);
  // Polished Teak Interior Flooring (inset >= 0.18m per side -> >= 0.36m narrower)
  addBox(group, Math.max(0.5, w - 0.36), 0.04, Math.max(0.5, l - 0.36), 0, plinthH + 0.02, 0, floorWoodMat);

  // Rear Solid Wall with wood cladding
  addBox(group, w, h, 0.25, 0, plinthH + h * 0.5, -l * 0.5 + 0.125, teakMat);

  // Left & Right Side Walls wrapped in dense vertical teak timber louvers
  const sideLouverL = TectonicComponents.buildTimberLouverScreen(l - 0.6, h, 24, 0, true);
  sideLouverL.rotation.y = Math.PI * 0.5;
  sideLouverL.position.set(-w * 0.5 + 0.1, plinthH, 0);
  group.add(sideLouverL);

  const sideLouverR = TectonicComponents.buildTimberLouverScreen(l - 0.6, h, 24, 0, true);
  sideLouverR.rotation.y = -Math.PI * 0.5;
  sideLouverR.position.set(w * 0.5 - 0.1, plinthH, 0);
  group.add(sideLouverR);

  // Front Facade: High Crystal Clear Panoramic Glass flanking an unobstructed central entrance doorway
  const cafePortalW = Math.min(2.8, Math.max(2.0, w * 0.22));
  group.userData.entranceDoorSpec = {
    x: 0,
    y: plinthH,
    z: l * 0.5 - 0.125,
    width: cafePortalW,
    height: Math.min(h - 0.35, 2.55),
    wallThickness: 0.25,
  };
  const cafeSideW = Math.max(1.0, (w - 0.2 - cafePortalW) * 0.5);
  const cafeSideOff = cafePortalW * 0.5 + cafeSideW * 0.5 + 0.06;
  for (const side of [-1, 1] as const) {
    const fm = TectonicComponents.buildMullionCurtainWall(cafeSideW, h, 2, 2, 0.12, blackSteelMat, ultraGlassMat);
    fm.position.set(side * cafeSideOff, plinthH, l * 0.5);
    group.add(fm);
  }

  // Modern Cantilever Flat Roof with thin black steel fascia
  const roofOverhang = 2.0;
  const rw = w + 1.2;
  const rl = l + roofOverhang;
  const roofY = plinthH + h;
  const canopyMesh = new THREE.Mesh(new THREE.BoxGeometry(rw, 0.18, rl), blackSteelMat);
  canopyMesh.position.set(0, roofY + 0.09, roofOverhang * 0.4);
  canopyMesh.castShadow = true;
  group.add(canopyMesh);

  // Cantilever Canopy Underside Teak Soffit
  const soffit = new THREE.Mesh(new THREE.BoxGeometry(rw - 0.1, 0.03, rl - 0.1), teakMat);
  soffit.position.set(0, roofY - 0.015, roofOverhang * 0.4);
  group.add(soffit);

  // Illuminated 3D Signage on Front Canopy: "KOPI & RASA"
  const cafeSign = TectonicComponents.buildIlluminatedSign('KOPI & RASA', 'ARTISANAL TROPICAL ROASTERY', Math.min(rw * 0.5, 4.2), 0.75, 0.12);
  cafeSign.position.set(0, roofY + 0.42, l * 0.5 + roofOverhang * 0.85);
  group.add(cafeSign);

  // --- FULL INTERIOR VISIBLE FROM OUTSIDE ---
  const barW = Math.min(w * 0.45, 4.6);
  const barCounter = new THREE.Mesh(new THREE.BoxGeometry(barW, 1.05, 1.4), getPrefabMaterial('wood_slat', '#451a03'));
  barCounter.position.set(0, plinthH + 0.525, 0);
  barCounter.castShadow = true;
  group.add(barCounter);

  const espressoMat = getPrefabMaterial('metal', '#cbd5e1');
  const espresso = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.5, 0.5), espressoMat);
  espresso.position.set(-barW * 0.25, plinthH + 1.3, 0);
  group.add(espresso);

  const pastryCase = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.45, 0.55), ultraGlassMat);
  pastryCase.position.set(barW * 0.22, plinthH + 1.28, 0);
  group.add(pastryCase);

  for (let s = -barW * 0.35; s <= barW * 0.35; s += 0.7) {
    const stool = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 0.72, 12), blackSteelMat);
    stool.position.set(s, plinthH + 0.36, 1.1);
    group.add(stool);
  }

  const tablePositions = [
    [-w * 0.28, -l * 0.22],
    [-w * 0.28, l * 0.22],
    [w * 0.28, -l * 0.22],
    [w * 0.28, l * 0.22]
  ];
  for (const [tx, tz] of tablePositions) {
    const table = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.75, 16), teakMat);
    table.position.set(tx, plinthH + 0.375, tz);
    table.castShadow = false;
    group.add(table);

    for (let a = 0; a < 4; a++) {
      const ang = (a / 4) * Math.PI * 2;
      const chair = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.78, 0.42), blackSteelMat);
      chair.position.set(tx + Math.cos(ang) * 0.78, plinthH + 0.39, tz + Math.sin(ang) * 0.78);
      group.add(chair);
    }
  }

  const warmBulbMat = getPrefabMaterial('warm_light');
  for (let px = -w * 0.3; px <= w * 0.3; px += w * 0.3) {
    for (let pz = -l * 0.3; pz <= l * 0.3; pz += l * 0.3) {
      const shade = new THREE.Mesh(new THREE.ConeGeometry(0.25, 0.22, 12), blackSteelMat);
      shade.position.set(px, roofY - 0.4, pz);
      group.add(shade);

      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), warmBulbMat);
      bulb.position.set(px, roofY - 0.45, pz);
      group.add(bulb);
    }
  }
}

// ==========================================================================
// INDUSTRIAL NOODLE RESTAURANT "MIE NUSANTARA" (Modern 2-Storey Industrial)
// ==========================================================================
export function buildMieNusantaraRestaurant(group: THREE.Group, bld: BuildingInstance): void {
  const w = bld.width;
  const l = bld.length;
  const flH = bld.floorHeight || 4.5;
  const totalH = flH * 2;

  const darkIBeamMat = getPrefabMaterial('dark_aluminum');
  const plinthMat = getPrefabMaterial('stone_plinth');
  const concreteMat = getPrefabMaterial('concrete', '#94a3b8');

  const ultraGlassMat = MaterialLibrary.getInstance().getPooledStandardMaterial(
    'prefab_ultra_glass_024',
    () =>
      new THREE.MeshStandardMaterial({
        color: 0xe0f2fe,
        transparent: true,
        opacity: 0.24,
        roughness: 0.08,
        metalness: 0.85,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1
      })
  );

  const plinthH = 0.35;
  addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, plinthMat);
  // Floor 1 structural subfloor slab (inset >= 0.36m from exterior perimeter to eliminate z-fighting)
  addBox(group, Math.max(0.5, w - 0.36), 0.05, Math.max(0.5, l - 0.36), 0, plinthH - 0.025, 0, concreteMat);
  // Floor 2 structural slab (inset >= 0.36m inside I-beam frame)
  addBox(group, Math.max(0.5, w - 0.36), 0.22, Math.max(0.5, l - 0.36), 0, plinthH + flH, 0, concreteMat);

  // 1. Structural Black Steel I-Beam Colonnade Frame (Floor 1 to Roof; keep front entrance center clear!)
  const colSize = 0.28;
  const colsX = [-w * 0.5 + colSize * 0.5, 0, w * 0.5 - colSize * 0.5];
  const colsZ = [-l * 0.5 + colSize * 0.5, 0, l * 0.5 - colSize * 0.5];
  for (const cx of colsX) {
    for (const cz of colsZ) {
      if (Math.abs(cx) < 0.01 && cz > 0) continue;
      const col = new THREE.Mesh(new THREE.BoxGeometry(colSize, totalH, colSize), darkIBeamMat);
      col.position.set(cx, plinthH + totalH * 0.5, cz);
      col.castShadow = true;
      group.add(col);
    }
  }

  // 2. Horizontal Perimeter I-Beams (Floor 1 eave, Floor 2 balcony, Roof)
  const beamY1 = plinthH + flH;
  const beamY2 = plinthH + totalH;
  addBox(group, w + 0.2, 0.25, 0.25, 0, beamY1, l * 0.5, darkIBeamMat);
  addBox(group, w + 0.2, 0.25, 0.25, 0, beamY2, l * 0.5, darkIBeamMat);
  addBox(group, 0.25, 0.25, l + 0.2, -w * 0.5, beamY1, 0, darkIBeamMat);
  addBox(group, 0.25, 0.25, l + 0.2, w * 0.5, beamY1, 0, darkIBeamMat);

  // 3. Two-Storey Full-Height Panoramic Glass on Front (Floor 1 splits cleanly around central entrance doorway!)
  const entPortalW = Math.min(3.0, Math.max(2.0, w * 0.22));
  group.userData.entranceDoorSpec = {
    x: 0,
    y: plinthH,
    z: l * 0.5 - 0.125,
    width: entPortalW,
    height: Math.min(flH - 0.35, 2.55),
    wallThickness: 0.25,
  };
  const flankW = Math.max(1.2, (w * 0.92 - entPortalW) * 0.5);
  const flankOffsetX = entPortalW * 0.5 + flankW * 0.5 + 0.08;
  const glassFl1L = TectonicComponents.buildMullionCurtainWall(flankW, flH * 0.9, 2, 2, 0.12, darkIBeamMat, ultraGlassMat);
  glassFl1L.position.set(-flankOffsetX, plinthH, l * 0.5 + 0.02);
  group.add(glassFl1L);

  const glassFl1R = TectonicComponents.buildMullionCurtainWall(flankW, flH * 0.9, 2, 2, 0.12, darkIBeamMat, ultraGlassMat);
  glassFl1R.position.set(flankOffsetX, plinthH, l * 0.5 + 0.02);
  group.add(glassFl1R);

  const glassFl2 = TectonicComponents.buildMullionCurtainWall(w * 0.75, flH * 0.9, 5, 2, 0.12, darkIBeamMat, ultraGlassMat);
  glassFl2.position.set(-w * 0.1, plinthH + flH, l * 0.5 + 0.02);
  group.add(glassFl2);

  // 4. Vertical Teak Louver Sun-Shading Screen on Side Facades (proud outside -w*0.5 face)
  const louverSide = TectonicComponents.buildTimberLouverScreen(l * 0.8, totalH * 0.9, 20, 0, true);
  louverSide.rotation.y = Math.PI * 0.5;
  louverSide.position.set(-w * 0.5 - 0.06, plinthH, 0);
  group.add(louverSide);

  // 5. Floor 2 Balcony with Glass Railing & Black Handrail
  const balcW = w * 0.85;
  const balcD = 1.8;
  const balcony = TectonicComponents.buildGlassBalconyWithPlanter(balcW, balcD);
  balcony.position.set(-w * 0.06, plinthH + flH, l * 0.5 + balcD * 0.5);
  group.add(balcony);

  // 6. External Semi-Open Black Steel Staircase (Rising from Ground to Floor 2 Balcony)
  const stairH = flH;
  const stairRun = 4.8;
  const stairs = TectonicComponents.buildExternalSteelStaircase(stairH, 1.3, stairRun);
  stairs.position.set(w * 0.5 + 0.7, plinthH, l * 0.5 - stairRun * 0.5);
  group.add(stairs);

  // 7. Rooftop & Balcony Edge Planter Boxes with Lush Cascading Greenery
  const roofPlanterFront = TectonicComponents.buildRooftopPlanterBox(w * 0.85, 0.52, 0.55);
  roofPlanterFront.position.set(0, plinthH + totalH + 0.08, l * 0.5 - 0.32);
  group.add(roofPlanterFront);

  const roofPlanterSide = TectonicComponents.buildRooftopPlanterBox(l * 0.7, 0.52, 0.55);
  roofPlanterSide.rotation.y = Math.PI * 0.5;
  roofPlanterSide.position.set(w * 0.5 - 0.32, plinthH + totalH + 0.08, 0);
  group.add(roofPlanterSide);

  // 8. Architectural Signage on Upper Right Facade: "MIE NUSANTARA" + "BOWLS • NOODLES • CULTURE"
  const noodleSign = TectonicComponents.buildIlluminatedSign(
    'MIE NUSANTARA',
    'BOWLS • NOODLES • CULTURE',
    Math.min(w * 0.55, 4.4),
    1.1,
    0.14
  );
  noodleSign.position.set(w * 0.22, plinthH + totalH - 0.75, l * 0.5 + 0.12);
  group.add(noodleSign);

  // 9. Dining Halls Floor 1 and 2 filled with communal teak tables and warm lighting
  const diningMat = getPrefabMaterial('wood');
  const benchMat = getPrefabMaterial('dark_aluminum');

  for (let r = 0; r < 2; r++) {
    const tz = -l * 0.2 + r * 2.8;
    const tbl = new THREE.Mesh(new THREE.BoxGeometry(w * 0.55, 0.75, 1.0), diningMat);
    tbl.position.set(-w * 0.1, plinthH + 0.375, tz);
    tbl.castShadow = false;
    group.add(tbl);

    const b1 = new THREE.Mesh(new THREE.BoxGeometry(w * 0.55, 0.45, 0.32), benchMat);
    b1.position.set(-w * 0.1, plinthH + 0.225, tz - 0.75);
    group.add(b1);
    const b2 = new THREE.Mesh(new THREE.BoxGeometry(w * 0.55, 0.45, 0.32), benchMat);
    b2.position.set(-w * 0.1, plinthH + 0.225, tz + 0.75);
    group.add(b2);
  }

  for (let r = 0; r < 2; r++) {
    const tz = -l * 0.2 + r * 2.8;
    const tbl = new THREE.Mesh(new THREE.BoxGeometry(w * 0.55, 0.75, 1.0), diningMat);
    tbl.position.set(-w * 0.1, plinthH + flH + 0.375, tz);
    tbl.castShadow = false;
    group.add(tbl);

    const b1 = new THREE.Mesh(new THREE.BoxGeometry(w * 0.55, 0.45, 0.32), benchMat);
    b1.position.set(-w * 0.1, plinthH + flH + 0.225, tz - 0.75);
    group.add(b1);
    const b2 = new THREE.Mesh(new THREE.BoxGeometry(w * 0.55, 0.45, 0.32), benchMat);
    b2.position.set(-w * 0.1, plinthH + flH + 0.225, tz + 0.75);
    group.add(b2);
  }

  // Warm 2700K Ceiling Illumination Grids on both floors (Pooled)
  const warmBulbMat = getPrefabMaterial('warm_light');
  for (let f = 0; f < 2; f++) {
    const ceilY = plinthH + (f + 1) * flH - 0.15;
    for (let px = -w * 0.3; px <= w * 0.2; px += w * 0.25) {
      for (let pz = -l * 0.3; pz <= l * 0.3; pz += l * 0.3) {
        const lightBar = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.04, 0.12), warmBulbMat);
        lightBar.position.set(px, ceilY, pz);
        group.add(lightBar);
      }
    }
  }

  // Modern Flat Roof with Parapet
  buildModernFlatRoofWithOverhang(group, w + 0.8, l + 0.8, plinthH + totalH, darkIBeamMat, concreteMat);
}

// ==========================================================================
// 5. RUKO MODERN 3 LANTAI (Contemporary Urban Shophouse Malioboro Arcade)
// ==========================================================================
export function buildModernShophouse(group: THREE.Group, bld: BuildingInstance): void {
  const w = bld.width;
  const l = bld.length;
  const flH = bld.floorHeight || 4.2;
  const flCount = bld.floorCount || 3;
  const totalH = flH * flCount;
  const arcadeSetback = 2.4; // 2.4m covered walkway arcade (kaki lima)

  const plasterMat = getPrefabMaterial(bld.wallMaterial || 'plaster', bld.wallColor || '#f1f5f9');
  const concreteMat = getPrefabMaterial('concrete_board');
  const woodMat = getPrefabMaterial('wood_slat');
  const plinthMat = getPrefabMaterial('stone_plinth');
  const frameMat = getPrefabMaterial('frame');

  // 1. Plinth & Ground Floor Arcade Slab with 3D Stone Relief
  const plinthH = 0.35;
  addStoneReliefBox(group, w + 0.4, plinthH, l + 0.4, 0, plinthH * 0.5, 0, plinthMat, 0.045);
  addBox(group, Math.max(0.5, w - 0.52), 0.05, arcadeSetback, 0, plinthH + 0.025, l * 0.5 - arcadeSetback * 0.5, concreteMat);

  // Pedestrian Sidewalk Apron
  const apronL = 4.0;
  const apronZ = l * 0.5 + apronL * 0.5 + 0.26;
  addBox(group, w + 0.4, 0.12, apronL, 0, 0.06, apronZ, concreteMat);
  addBox(group, 0.45, 0.06, apronL, 0, 0.135, apronZ, getPrefabMaterial('plaster', '#f59e0b'));

  // 2. Hollow Walkable Shell for the 3-story Shophouse with 3.6m wide Open Entrance Portal
  buildHollowPerimeterShell(group, w, totalH, l, plinthH, plasterMat, true, 3.6, 3.8, flCount, flH);

  // 3. Ground-Floor Arcade Colonnade
  const colD = 0.30;
  const colW = 0.42;
  const colZ = l * 0.5 + 0.05;
  const colH = Math.max(2.45, flH - 0.92);
  addStoneReliefBox(group, colW, colH, colD, -w * 0.42, plinthH + colH * 0.5, colZ, plinthMat, 0.036);
  addStoneReliefBox(group, colW, colH, colD, w * 0.42, plinthH + colH * 0.5, colZ, plinthMat, 0.036);
  if (w >= 11) {
    const flankColX = Math.min(w * 0.28, Math.max(2.25, w * 0.24));
    addStoneReliefBox(group, colW, colH, colD, -flankColX, plinthH + colH * 0.5, colZ, plinthMat, 0.036);
    addStoneReliefBox(group, colW, colH, colD, flankColX, plinthH + colH * 0.5, colZ, plinthMat, 0.036);
  }

  // 4. Commercial Mullion Glass Storefront flanking the central arcade entry aisle
  const entryAisleW = Math.min(3.6, Math.max(1.8, w * 0.42));
  const vitrineW = Math.max(0.6, (w * 0.88 - entryAisleW) * 0.5);
  if (vitrineW >= 0.8) {
    const vitrineX = entryAisleW * 0.5 + vitrineW * 0.5;
    const storefrontL = TectonicComponents.buildMullionCurtainWall(vitrineW, flH * 0.76, 2, 2, 0.1);
    storefrontL.position.set(-vitrineX, plinthH + flH * 0.08, l * 0.5 - arcadeSetback);
    group.add(storefrontL);
    const storefrontR = TectonicComponents.buildMullionCurtainWall(vitrineW, flH * 0.76, 2, 2, 0.1);
    storefrontR.position.set(vitrineX, plinthH + flH * 0.08, l * 0.5 - arcadeSetback);
    group.add(storefrontR);
  }

  // Commercial Signage Fascia Band above arcade entrance
  const signY = plinthH + flH - 0.48;
  const signW = Math.max(2.4, w * 0.84);
  const signH = 0.76;
  addBox(group, w + 0.16, 0.88, 0.46, 0, signY, l * 0.5 + 0.23, frameMat);
  const signMat = getPrefabMaterial('storefront_sign', String(bld.id || 0));
  const signGeom = new THREE.PlaneGeometry(signW, signH);
  const signMesh = new THREE.Mesh(signGeom, signMat);
  signMesh.position.set(0, signY, l * 0.5 + 0.495);
  signMesh.castShadow = false;
  signMesh.receiveShadow = true;
  group.add(signMesh);
  FacadeMeshBuilder.buildDownspoutPipe(group, -w * 0.5 - 0.05, plinthH, plinthH + totalH, l * 0.5, 1);
  FacadeMeshBuilder.buildSplitACOutdoor(group, w * 0.38, plinthH + flH + 1.2, l * 0.5 + 0.05, 1);
  FacadeMeshBuilder.buildElectricMeterPLN(group, -w * 0.42, plinthH + 1.5, l * 0.5 - arcadeSetback + 0.05, 1);
  FacadeMeshBuilder.buildExteriorWallSconce(group, -w * 0.42, plinthH + colH * 0.52, colZ + colD * 0.5 + 0.05, 1);
  FacadeMeshBuilder.buildExteriorWallSconce(group, w * 0.42, plinthH + colH * 0.52, colZ + colD * 0.5 + 0.05, 1);

  // 4b. Warm evening soffit ceiling light strip under ground-floor arcade walkway (plafon selasar ruko)
  const arcadeSoffitMat = getPrefabMaterial('warm_light', '#ffd28e');
  addBox(
    group,
    Math.max(1.2, w * 0.72),
    0.03,
    Math.min(1.1, arcadeSetback * 0.45),
    0,
    plinthH + flH - 0.04,
    l * 0.5 - arcadeSetback * 0.45,
    arcadeSoffitMat
  );

  // 5. Floor 2+: center pier timber louver accent
  if (flCount >= 2 && w >= 6.0) {
    const centerPierW = Math.min(0.85, Math.max(0.45, w * 0.11));
    const centerLouver = TectonicComponents.buildTimberLouverScreen(centerPierW, flH * 0.62, 5, 22);
    centerLouver.position.set(0, plinthH + flH + flH * 0.18, l * 0.5 + 0.24);
    group.add(centerLouver);
  }

  // 6. Top Upper Floor Balcony
  const topBalconyFloor = Math.max(1, flCount - 1);
  const balcDepth = topBalconyFloor <= 1 ? 0.38 : 1.15;
  const balcony = TectonicComponents.buildGlassBalconyWithPlanter(w * 0.84, balcDepth);
  balcony.position.set(0, plinthH + flH * topBalconyFloor + 0.02, l * 0.5);
  group.add(balcony);

  // Top Floor Overhead Sun-Shading Louver Pergola
  const pergolaY = plinthH + totalH - 0.15;
  for (let pz = 0.16; pz <= 0.86; pz += 0.32) {
    addBox(group, w * 0.8, 0.08, 0.12, 0, pergolaY, l * 0.5 + pz, woodMat);
  }

  // Roof respecting live Renovation roofType
  const shophouseRoofGroup = new THREE.Group();
  const shophouseRoofY = plinthH + totalH;
  const shophouseRoofMat = getPrefabMaterial(
    bld.roofMaterial === 'clay_tile' ? 'roof_tile' : bld.roofMaterial || 'roof_tile',
    bld.roofColor || bld.userData?.roofColor
  );
  if (bld.roofType === 'joglo') {
    RoofMeshBuilder.buildJogloRoof(shophouseRoofGroup, w + 1.4, l + 1.4, shophouseRoofY, shophouseRoofMat);
  } else if (bld.roofType === 'limasan' || bld.roofType === 'hip') {
    buildModernHipRoof(shophouseRoofGroup, w + 1.4, l + 1.4, shophouseRoofY, 1.8, shophouseRoofMat);
  } else if (bld.roofType === 'gable') {
    buildModernGableRoof(shophouseRoofGroup, w + 1.4, l + 1.4, shophouseRoofY, 1.8, shophouseRoofMat);
  } else {
    buildModernFlatRoofWithOverhang(shophouseRoofGroup, w + 0.4, l + 0.4, shophouseRoofY, frameMat, concreteMat);
  }
  markSubPart(shophouseRoofGroup, 'roof_crown');
  group.add(shophouseRoofGroup);

  // Rooftop AC Condenser unit and Solar PV frame (flat parapet roofs only)
  const roofY = plinthH + totalH;
  if (!bld.roofType || bld.roofType === 'flat' || bld.roofType === 'flat_parapet') {
    addBox(group, 1.2, 0.8, 0.6, -w * 0.25, roofY + 0.4, -l * 0.2, frameMat);
    addBox(group, 2.4, 0.08, 1.6, w * 0.15, roofY + 0.45, -l * 0.15, getPrefabMaterial('plaster', '#0284c7'));
  }
}

// ==========================================================================
// 6. MINIMARKET LINGKUNGAN (Modern Architectural Retail Store)
// ==========================================================================
export function buildModernRetail(group: THREE.Group, bld: BuildingInstance): void {
  const w = bld.width;
  const l = bld.length;
  const h = bld.floorHeight || 4.8;
  const plinthH = 0.35;

  const plasterMat = getPrefabMaterial(bld.wallMaterial || 'plaster', bld.wallColor || '#e2e8f0');
  const frameMat = getPrefabMaterial('frame');
  const woodMat = getPrefabMaterial('wood_slat');
  const concreteMat = getPrefabMaterial('concrete_board');

  addBox(group, w + 0.5, plinthH, l + 0.5, 0, plinthH * 0.5, 0, concreteMat);

  buildHollowPerimeterShell(group, w, h, l, plinthH, plasterMat, true, 4.0, 4.0, 1, h);

  const retailFlankW = Math.max(0.8, (w * 0.92 - 4.2) * 0.5);
  if (retailFlankW >= 0.85) {
    for (const side of [-1, 1] as const) {
      const cw = TectonicComponents.buildMullionCurtainWall(retailFlankW, h * 0.75, 2, 2, 0.1);
      cw.position.set(side * (2.1 + retailFlankW * 0.5), plinthH + h * 0.12, l * 0.5 + 0.02);
      group.add(cw);
    }
  }

  addBox(group, w + 0.8, 1.1, 0.4, 0, plinthH + h + 0.2, l * 0.5 + 0.2, frameMat);
  addBox(group, w + 0.85, 0.22, 0.42, 0, plinthH + h - 0.25, l * 0.5 + 0.21, woodMat);

  const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(4.8, 2.5, 0.2);
  canopy.position.set(0, plinthH + 3.4, l * 0.5 + 1.25);
  group.add(canopy);

  const totem = TectonicComponents.buildModernSignageTotem('MINIMARKET', Math.min(2.0, w * 0.4), 4.5);
  totem.position.set(w * 0.42, 0, l * 0.5 + 3.2);
  group.add(totem);

  const retailRoofGroup = new THREE.Group();
  const retailRoofY = plinthH + h + 0.6;
  const retailRoofMat = getPrefabMaterial(
    bld.roofMaterial === 'clay_tile' ? 'roof_tile' : bld.roofMaterial || 'roof_tile',
    bld.roofColor || bld.userData?.roofColor
  );
  if (bld.roofType === 'joglo') {
    RoofMeshBuilder.buildJogloRoof(retailRoofGroup, w + 1.4, l + 1.4, retailRoofY, retailRoofMat);
  } else if (bld.roofType === 'limasan' || bld.roofType === 'hip') {
    buildModernHipRoof(retailRoofGroup, w + 1.4, l + 1.4, retailRoofY, 1.7, retailRoofMat);
  } else if (bld.roofType === 'gable') {
    buildModernGableRoof(retailRoofGroup, w + 1.4, l + 1.4, retailRoofY, 1.6, retailRoofMat);
  } else {
    buildModernFlatRoofWithOverhang(retailRoofGroup, w + 0.4, l + 0.4, retailRoofY, frameMat, concreteMat);
  }
  markSubPart(retailRoofGroup, 'roof_crown');
  group.add(retailRoofGroup);
}

// ==========================================================================
// 7. GEDUNG KANTOR MODERN (High-End Architectural Glass & Steel Tower)
// ==========================================================================
export function buildModernOfficeTower(group: THREE.Group, bld: BuildingInstance): void {
  const w = bld.width;
  const l = bld.length;
  const flH = bld.floorHeight || 4.8;
  const flCount = bld.floorCount || 5;
  const totalH = flH * flCount;
  const plinthH = 0.4;

  const concreteMat = getPrefabMaterial('concrete_board');
  const frameMat = getPrefabMaterial('frame');
  const glassRailMat = getPrefabMaterial('glass_balustrade');

  addBox(group, w + 0.8, plinthH, l + 0.8, 0, plinthH * 0.5, 0, concreteMat);

  buildHollowPerimeterShell(group, w, totalH, l, plinthH, concreteMat, true, 4.5, 4.5, flCount, flH);

  addBox(group, w * 0.35, totalH, l * 0.25, 0, plinthH + totalH * 0.5, -l * 0.32, concreteMat);

  for (let f = 0; f < flCount; f++) {
    const flY = plinthH + f * flH;
    const winH = flH * 0.72;

    if (f === 0) {
      const lobbyFlankW = Math.max(0.9, (w * 0.92 - 4.7) * 0.5);
      if (lobbyFlankW >= 0.95) {
        for (const side of [-1, 1] as const) {
          const fw = TectonicComponents.buildMullionCurtainWall(lobbyFlankW, winH, 2, 2, 0.08, undefined, undefined, f * 17 + (side > 0 ? 3 : 1));
          fw.position.set(side * (2.35 + lobbyFlankW * 0.5), flY + flH * 0.15, l * 0.5 + 0.02);
          group.add(fw);
        }
      }
    } else {
      const frontWall = TectonicComponents.buildMullionCurtainWall(w * 0.88, winH, 4, 2, 0.08, undefined, undefined, f * 17 + 1);
      frontWall.position.set(0, flY + flH * 0.15, l * 0.5 + 0.02);
      group.add(frontWall);
    }

    const backWall = TectonicComponents.buildMullionCurtainWall(w * 0.88, winH, 4, 2, 0.08, undefined, undefined, f * 17 + 7);
    backWall.position.set(0, flY + flH * 0.15, -l * 0.5 - 0.02);
    backWall.rotation.y = Math.PI;
    group.add(backWall);

    const fin = TectonicComponents.buildFacadeFin(0.12, flH * 0.9, 0.6);
    fin.position.set(-w * 0.45, flY + flH * 0.5, l * 0.5 + 0.3);
    group.add(fin);
  }

  const canopyW = w * 0.6;
  const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(canopyW, 3.4, 0.25);
  canopy.position.set(0, plinthH + 4.2, l * 0.5 + 1.7);
  group.add(canopy);

  const roofBaseY = plinthH + totalH;
  addBox(group, w + 0.12, 0.35, l + 0.12, 0, roofBaseY + 0.175, 0, concreteMat);
  addBox(group, w, 1.1, 0.04, 0, roofBaseY + 0.9, l * 0.5 - 0.05, glassRailMat);
  addBox(group, w, 1.1, 0.04, 0, roofBaseY + 0.9, -l * 0.5 + 0.05, glassRailMat);

  for (let p = -w * 0.3; p <= w * 0.3; p += 1.4) {
    addBox(group, 0.12, 0.18, l * 0.55, p, roofBaseY + 2.6, 0, frameMat);
  }
}

// ==========================================================================
// SKYSCRAPERS (Up to 18 Floors High-Rise Architecture)
// ==========================================================================

/**
 * 1. Menara Perkantoran Kaca Nusantara (18 Lantai)
 */
export function buildSkyscraperOfficeTower(group: THREE.Group, bld: BuildingInstance): void {
  const w = bld.width;
  const l = bld.length;
  const flH = bld.floorHeight || 3.8;
  const floors = Math.max(3, bld.floorCount || 18);

  const darkMat = getPrefabMaterial('concrete', '#0f172a');
  const concreteMat = getPrefabMaterial('concrete', '#334155');
  const frameMat = getPrefabMaterial('frame');
  const plinthMat = getPrefabMaterial('stone_plinth');
  const goldMat = getPrefabMaterial('brand_gold');
  const whiteMat = getPrefabMaterial('plaster', '#f8fafc');

  const plinthH = 0.4;
  addBox(group, w + 0.8, plinthH, l + 0.8, 0, plinthH * 0.5, 0, plinthMat);

  const podiumFloors = Math.min(3, Math.max(1, Math.floor(floors * 0.2)));
  const podiumH = flH * podiumFloors;
  buildHollowPerimeterShell(group, w, podiumH, l, plinthH, darkMat, true, 5.0, 4.5, podiumFloors, flH);

  const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(w * 0.6, 3.8, 0.3);
  canopy.position.set(0, plinthH + 4.2, l * 0.5 + 1.9);
  group.add(canopy);

  const towerFloors = floors - podiumFloors;
  if (towerFloors > 0) {
    const setback = 0.8;
    const towerW = Math.max(8, w - setback * 2);
    const towerL = Math.max(8, l - setback * 2);
    const towerH = flH * towerFloors;
    const towerBaseY = plinthH + podiumH;

    buildHollowPerimeterShell(group, towerW, towerH, towerL, towerBaseY, concreteMat, false, 3.0, 3.0, towerFloors, flH);

    for (let tf = 0; tf < towerFloors; tf++) {
      const tfY = towerBaseY + tf * flH;
      const curtainFront = TectonicComponents.buildMullionCurtainWall(towerW * 0.85, flH * 0.75, 6, 2, 0.14, undefined, undefined, tf * 17 + 1);
      curtainFront.position.set(0, tfY, towerL * 0.5 + 0.04);
      group.add(curtainFront);

      const curtainRear = TectonicComponents.buildMullionCurtainWall(towerW * 0.85, flH * 0.75, 6, 2, 0.14, undefined, undefined, tf * 17 + 7);
      curtainRear.position.set(0, tfY, -towerL * 0.5 - 0.04);
      curtainRear.rotation.y = Math.PI;
      group.add(curtainRear);

      if (tf % 2 === 0) {
        const finCount = 5;
        const finSpacing = towerW / (finCount + 1);
        for (let f = 1; f <= finCount; f++) {
          const fx = -towerW * 0.5 + f * finSpacing;
          addBox(group, 0.08, flH * 0.85, 0.45, fx, tfY + flH * 0.425, towerL * 0.5 + 0.27, goldMat);
          addBox(group, 0.08, flH * 0.85, 0.45, fx, tfY + flH * 0.425, -towerL * 0.5 - 0.27, goldMat);
        }
      }
    }

    const roofY = towerBaseY + towerH;
    buildModernFlatRoofWithOverhang(group, towerW + 0.6, towerL + 0.6, roofY, frameMat, darkMat);

    const pentW = towerW * 0.35;
    const pentL = towerL * 0.35;
    const pentH = 3.6;
    addBox(group, pentW, pentH, pentL, 0, roofY + pentH * 0.5, 0, darkMat);

    const heliSize = Math.min(towerW * 0.6, 14.0);
    const heliBase = new THREE.Mesh(new THREE.CylinderGeometry(heliSize * 0.5, heliSize * 0.5, 0.25, 32), concreteMat);
    heliBase.position.set(0, roofY + 0.15, 0);
    group.add(heliBase);

    const heliRing = new THREE.Mesh(new THREE.RingGeometry(heliSize * 0.42, heliSize * 0.46, 32), whiteMat);
    heliRing.rotation.x = -Math.PI * 0.5;
    heliRing.position.set(0, roofY + 0.29, 0);
    group.add(heliRing);

    addBox(group, 0.4, 0.02, 3.2, -1.2, roofY + 0.29, 0, whiteMat);
    addBox(group, 0.4, 0.02, 3.2, 1.2, roofY + 0.29, 0, whiteMat);
    addBox(group, 2.0, 0.02, 0.4, 0, roofY + 0.29, 0, whiteMat);

    const beaconMat = getPrefabMaterial('warm_light');
    for (let b = 0; b < 8; b++) {
      const ang = (b / 8) * Math.PI * 2;
      const bx = Math.cos(ang) * (heliSize * 0.46);
      const bz = Math.sin(ang) * (heliSize * 0.46);
      addBox(group, 0.15, 0.25, 0.15, bx, roofY + 0.35, bz, beaconMat);
    }
  }
}

/**
 * 2. Apartemen Menara Hijau Tropis (18 Lantai)
 */
export function buildSkyscraperGreenApartment(group: THREE.Group, bld: BuildingInstance): void {
  const w = bld.width;
  const l = bld.length;
  const flH = bld.floorHeight || 3.4;
  const floors = Math.max(3, bld.floorCount || 16);

  const whiteMat = getPrefabMaterial('plaster', '#f8fafc');
  const woodMat = getPrefabMaterial('wood_slat', '#78350f');
  const frameMat = getPrefabMaterial('frame');
  const plinthMat = getPrefabMaterial('stone_plinth');
  const foliageMat = getPrefabMaterial('foliage');

  const plinthH = 0.4;
  addBox(group, w + 0.8, plinthH, l + 0.8, 0, plinthH * 0.5, 0, plinthMat);

  const podiumFloors = 2;
  const podiumH = flH * podiumFloors;
  buildHollowPerimeterShell(group, w, podiumH, l, plinthH, whiteMat, true, 4.2, 4.0, podiumFloors, flH);

  const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(w * 0.5, 3.0, 0.25);
  canopy.position.set(0, plinthH + 3.8, l * 0.5 + 1.5);
  group.add(canopy);

  const towerFloors = floors - podiumFloors;
  if (towerFloors > 0) {
    const setback = 0.8;
    const towerW = Math.max(8, w - setback * 2);
    const towerL = Math.max(8, l - setback * 2);
    const towerH = flH * towerFloors;
    const towerBaseY = plinthH + podiumH;

    buildHollowPerimeterShell(group, towerW, towerH, towerL, towerBaseY, whiteMat, false, 3.0, 3.0, towerFloors, flH);

    for (let tf = 0; tf < towerFloors; tf++) {
      const tfY = towerBaseY + tf * flH;
      const isSkyTerrace = (tf + 1) % 3 === 0;
      const balcDepth = isSkyTerrace ? 2.4 : 1.4;
      const balcW = towerW * 0.75;

      const balc = TectonicComponents.buildGlassBalconyWithPlanter(balcW, balcDepth);
      balc.position.set(0, tfY, towerL * 0.5 + balcDepth * 0.5);
      group.add(balc);

      if (isSkyTerrace) {
        const planterBox = new THREE.Mesh(new THREE.BoxGeometry(balcW * 0.9, 0.6, 0.6), woodMat);
        planterBox.position.set(0, tfY + 0.3, towerL * 0.5 + balcDepth * 0.8);
        group.add(planterBox);

        const shrub = new THREE.Mesh(new THREE.BoxGeometry(balcW * 0.85, 0.7, 0.5), foliageMat);
        shrub.position.set(0, tfY + 0.8, towerL * 0.5 + balcDepth * 0.8);
        group.add(shrub);
      }
    }

    const roofY = towerBaseY + towerH;
    buildModernFlatRoofWithOverhang(group, towerW + 0.6, towerL + 0.6, roofY, frameMat, whiteMat);

    const coreW = towerW * 0.35;
    const coreL = towerL * 0.35;
    addBox(group, coreW, 3.2, coreL, 0, roofY + 1.6, 0, whiteMat);

    const pergola = TectonicComponents.buildTimberLouverScreen(towerW * 0.4, 2.8, 6, 0.15);
    pergola.position.set(towerW * 0.25, roofY, 0);
    group.add(pergola);
  }
}

/**
 * 3. Menara Hotel & Konvensi Bintang 5 (18 Lantai)
 */
export function buildSkyscraperGrandHotel(group: THREE.Group, bld: BuildingInstance): void {
  const w = bld.width;
  const l = bld.length;
  const flH = bld.floorHeight || 3.6;
  const floors = Math.max(3, bld.floorCount || 15);

  const ivoryMat = getPrefabMaterial('plaster', '#ffffff');
  const darkWoodMat = getPrefabMaterial('wood_slat', '#451a03');
  const frameMat = getPrefabMaterial('frame');
  const plinthMat = getPrefabMaterial('stone_plinth');
  const waterMat = getPrefabMaterial('water');
  const goldMat = getPrefabMaterial('brand_gold');

  const plinthH = 0.4;
  addBox(group, w + 0.8, plinthH, l + 0.8, 0, plinthH * 0.5, 0, plinthMat);

  const podiumFloors = 2;
  const podiumH = flH * podiumFloors;
  buildHollowPerimeterShell(group, w, podiumH, l, plinthH, ivoryMat, true, 5.5, 4.5, podiumFloors, flH);

  const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(w * 0.65, 4.5, 0.35);
  canopy.position.set(0, plinthH + 4.5, l * 0.5 + 2.2);
  group.add(canopy);

  for (let c = -1; c <= 1; c += 2) {
    addBox(group, 0.5, 0.2, 0.5, c * (w * 0.25), plinthH + 0.1, l * 0.5 + 4.0, plinthMat);
    addCylinder(group, 0.2, 0.2, 4.2, c * (w * 0.25), plinthH + 2.3, l * 0.5 + 4.0, darkWoodMat);
  }

  const towerFloors = floors - podiumFloors;
  if (towerFloors > 0) {
    const setback = 0.8;
    const towerW = Math.max(8, w - setback * 2);
    const towerL = Math.max(8, l - setback * 2);
    const towerH = flH * towerFloors;
    const towerBaseY = plinthH + podiumH;

    buildHollowPerimeterShell(group, towerW, towerH, towerL, towerBaseY, ivoryMat, false, 3.0, 3.0, towerFloors, flH);

    for (let tf = 0; tf < towerFloors; tf++) {
      const tfY = towerBaseY + tf * flH;
      const balcFront = TectonicComponents.buildGlassBalconyWithPlanter(towerW * 0.8, 1.2);
      balcFront.position.set(0, tfY, towerL * 0.5 + 0.6);
      group.add(balcFront);

      const balcRear = TectonicComponents.buildGlassBalconyWithPlanter(towerW * 0.8, 1.2);
      balcRear.position.set(0, tfY, -towerL * 0.5 - 0.6);
      balcRear.rotation.y = Math.PI;
      group.add(balcRear);
    }

    const roofY = towerBaseY + towerH;
    buildModernFlatRoofWithOverhang(group, towerW + 0.8, towerL + 0.8, roofY, frameMat, ivoryMat);

    const poolW = towerW * 0.45;
    const poolL = towerL * 0.35;
    addBox(group, poolW, 0.5, poolL, -towerW * 0.2, roofY + 0.25, 0, plinthMat);
    const poolWater = new THREE.Mesh(new THREE.BoxGeometry(poolW - 0.2, 0.05, poolL - 0.2), waterMat);
    poolWater.position.set(-towerW * 0.2, roofY + 0.48, 0);
    group.add(poolWater);

    const pentW = towerW * 0.3;
    const pentL = towerL * 0.3;
    addBox(group, pentW, 3.4, pentL, towerW * 0.25, roofY + 1.7, 0, ivoryMat);
    addBox(group, towerW * 0.85, 0.15, towerL * 0.85, 0, roofY + 3.4, 0, goldMat);
  }
}

/**
 * 4. Menara Terpadu Ritel & Kantor (18 Lantai)
 */
export function buildSkyscraperMixedUse(group: THREE.Group, bld: BuildingInstance): void {
  const w = bld.width;
  const l = bld.length;
  const flH = bld.floorHeight || 4.0;
  const floors = Math.max(4, bld.floorCount || 18);

  const darkMat = getPrefabMaterial('concrete', '#0f172a');
  const lightMat = getPrefabMaterial('concrete', '#e2e8f0');
  const frameMat = getPrefabMaterial('frame');
  const plinthMat = getPrefabMaterial('stone_plinth');

  const plinthH = 0.4;
  addBox(group, w + 0.8, plinthH, l + 0.8, 0, plinthH * 0.5, 0, plinthMat);

  const podiumFloors = Math.min(4, Math.max(2, Math.floor(floors * 0.25)));
  const podiumH = flH * podiumFloors;
  buildHollowPerimeterShell(group, w, podiumH, l, plinthH, darkMat, true, 6.0, 4.8, podiumFloors, flH);

  const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(w * 0.65, 4.0, 0.35);
  canopy.position.set(0, plinthH + 4.8, l * 0.5 + 2.0);
  group.add(canopy);

  for (let pf = 1; pf < podiumFloors; pf++) {
    const pfY = plinthH + pf * flH;
    const vitrine = TectonicComponents.buildMullionCurtainWall(w * 0.8, flH * 0.8, 8, 2, 0.14, undefined, undefined, pf * 17 + 3);
    vitrine.position.set(0, pfY, l * 0.5 + 0.05);
    group.add(vitrine);
  }

  const towerFloors = floors - podiumFloors;
  if (towerFloors > 0) {
    const setback = 1.0;
    const towerW = Math.max(8, w - setback * 2);
    const towerL = Math.max(8, l - setback * 2);
    const towerH = flH * towerFloors;
    const towerBaseY = plinthH + podiumH;

    buildHollowPerimeterShell(group, towerW, towerH, towerL, towerBaseY, lightMat, false, 3.0, 3.0, towerFloors, flH);

    for (let tf = 0; tf < towerFloors; tf++) {
      const tfY = towerBaseY + tf * flH;
      const curtain = TectonicComponents.buildMullionCurtainWall(towerW * 0.85, flH * 0.72, 6, 2, 0.14, undefined, undefined, tf * 17 + 1);
      curtain.position.set(0, tfY, towerL * 0.5 + 0.05);
      group.add(curtain);

      const curtainRear = TectonicComponents.buildMullionCurtainWall(towerW * 0.85, flH * 0.72, 6, 2, 0.14, undefined, undefined, tf * 17 + 7);
      curtainRear.position.set(0, tfY, -towerL * 0.5 - 0.05);
      curtainRear.rotation.y = Math.PI;
      group.add(curtainRear);
    }

    const roofY = towerBaseY + towerH;
    buildModernFlatRoofWithOverhang(group, towerW + 0.8, towerL + 0.8, roofY, frameMat, darkMat);

    const coreW = towerW * 0.35;
    const coreL = towerL * 0.35;
    addBox(group, coreW, 3.8, coreL, 0, roofY + 1.9, 0, darkMat);
    addBox(group, towerW * 0.9, 0.2, towerL * 0.9, 0, roofY + 3.8, 0, frameMat);
  }
}
