import * as THREE from 'three';
import { BuildingInstance } from '../PrefabTypes';
import { TectonicComponents } from '../TectonicComponents';
import { RoofMeshBuilder } from '../builders/RoofMeshBuilder';
import { FacadeMeshBuilder } from '../builders/FacadeMeshBuilder';
import {
  addBox,
  addCylinder,
  addStoneReliefBox,
  buildHollowPerimeterShell,
  createPlanterBox,
  createWindowAssembly,
  getPrefabMaterial,
  markSubPart
} from './PrefabShared';
import {
  buildModernFlatRoofWithOverhang,
  buildModernGableRoof,
  buildModernHipRoof
} from './PrefabRoofHelpers';

// ==========================================================================
// 1. RUMAH TIPE 36 (Modern Minimalist Tropical House)
// Open front doorway centered under canopy, flanking windows/louvers, 4-sided windows
// ==========================================================================
export function buildModernHouse36(group: THREE.Group, bld: BuildingInstance): void {
  const w = bld.width;
  const l = bld.length;
  const h = bld.floorHeight;

  const wallMat = getPrefabMaterial(bld.wallMaterial || 'plaster', bld.wallColor || '#f8fafc');
  const plinthMat = getPrefabMaterial('stone_plinth');
  const frameMat = getPrefabMaterial('frame');
  const concreteMat = getPrefabMaterial('concrete_board');
  const resolvedRoofColor = bld.roofColor || bld.userData?.roofColor;
  const roofMat =
    bld.roofMaterial === 'clay_tile'
      ? getPrefabMaterial('roof_tile', resolvedRoofColor)
      : getPrefabMaterial(bld.roofMaterial || 'zinc_roof', resolvedRoofColor);

  const plinthH = 0.4;
  const portalW = Math.min(2.8, Math.max(2.0, w - 2.6));

  // 1. Andesite 3D Stone Relief Base (0.4m plinth) & Front Stone Accent Pillars (clear of doorway jamb & flank window frames)
  addStoneReliefBox(group, w + 0.4, plinthH, l + 0.4, 0, plinthH * 0.5, 0, plinthMat, 0.045);
  addStoneReliefBox(group, 0.34, h, 0.32, -portalW * 0.5 - 0.25, plinthH + h * 0.5, l * 0.5 + 0.06, plinthMat, 0.04);
  addStoneReliefBox(group, 0.34, h, 0.32, portalW * 0.5 + 0.25, plinthH + h * 0.5, l * 0.5 + 0.06, plinthMat, 0.04);

  // 2. Hollow Walkable Shell with 2.8m Open Entrance Portal
  buildHollowPerimeterShell(group, w, h, l, plinthH, wallMat, true, portalW, 3.4, 1, h);

  // 3. Cantilevered Entrance Porch Canopy centered cleanly over entrance portal
  const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(portalW + 0.6, 2.0, 0.18);
  canopy.position.set(0, plinthH + 3.05, l * 0.5 + 1.0);
  group.add(canopy);

  // Flanking geometry strictly outside [-portalW * 0.5, +portalW * 0.5]
  const flankSpan = Math.max(0.8, (w - portalW) * 0.5 - 0.3);
  const flankCenter = portalW * 0.5 + flankSpan * 0.5 + 0.15;

  if (flankSpan >= 1.0) {
    const winW = Math.min(2.2, flankSpan - 0.15);
    // Integrated Planter Box tucked under left front punched window
    createPlanterBox(group, Math.min(2.0, winW), 0.5, 0.55, -flankCenter, plinthH + 0.25, l * 0.5 + 0.45);
  }

  // 6. Real punched SubQuad see-through windows are constructed across all 4 walls by buildHollowPerimeterShell!

  // 7. Roof following bld.roofType (Joglo / Limasan / Pelana / Dak Tropis)
  const rw = w + 1.4;
  const rl = l + 1.4;
  const roofY = plinthH + h;
  const roofGroup = new THREE.Group();
  if (bld.roofType === 'joglo') {
    RoofMeshBuilder.buildJogloRoof(roofGroup, rw, rl, roofY, roofMat);
  } else if (bld.roofType === 'hip' || bld.roofType === 'limasan') {
    buildModernHipRoof(roofGroup, rw, rl, roofY, 1.6, roofMat);
  } else if (bld.roofType === 'flat' || bld.roofType === 'flat_parapet') {
    buildModernFlatRoofWithOverhang(roofGroup, rw, rl, roofY, frameMat, concreteMat);
  } else {
    buildModernGableRoof(roofGroup, rw, rl, roofY, 1.5, roofMat);
  }
  markSubPart(roofGroup, 'roof_crown');
  group.add(roofGroup);

  // 8. Facade Equipment & Indonesian Elements (placed safely on flanks)
  FacadeMeshBuilder.buildSplitACOutdoor(group, w * 0.5, plinthH + 1.1, 0, 1);
  FacadeMeshBuilder.buildDownspoutPipe(group, -w * 0.5 - 0.05, plinthH, plinthH + h, l * 0.5, 1);
  FacadeMeshBuilder.buildElectricMeterPLN(group, flankCenter, plinthH + 1.5, l * 0.5, 1);
  FacadeMeshBuilder.buildExteriorWallSconce(group, -portalW * 0.5 - 0.2, plinthH + 2.45, l * 0.5, 1);
  FacadeMeshBuilder.buildExteriorWallSconce(group, portalW * 0.5 + 0.2, plinthH + 2.45, l * 0.5, 1);
}

// ==========================================================================
// 2. RUMAH TIPE 54 (Modern Tropical Villa 1-Floor)
// Unobstructed center entrance, flanking glass bays & louvers, side/rear fenestration
// ==========================================================================
export function buildModernHouse54(group: THREE.Group, bld: BuildingInstance): void {
  const w = bld.width;
  const l = bld.length;
  const h = bld.floorHeight;

  const wallMat = getPrefabMaterial(bld.wallMaterial || 'plaster', bld.wallColor || '#ffffff');
  const plinthMat = getPrefabMaterial('stone_plinth');
  const frameMat = getPrefabMaterial('frame');
  const concreteMat = getPrefabMaterial('concrete_board');
  const resolvedRoofColor54 = bld.roofColor || bld.userData?.roofColor;
  const roofMat =
    bld.roofMaterial === 'clay_tile'
      ? getPrefabMaterial('roof_tile', resolvedRoofColor54)
      : getPrefabMaterial(bld.roofMaterial || 'zinc_roof', resolvedRoofColor54);

  const plinthH = 0.4;
  const portalW = Math.min(3.0, Math.max(2.2, w - 3.0));
  addStoneReliefBox(group, w + 0.5, plinthH, l + 0.5, 0, plinthH * 0.5, 0, plinthMat, 0.045);
  addStoneReliefBox(group, 0.44, h, 0.36, -portalW * 0.5 - 0.32, plinthH + h * 0.5, l * 0.5 + 0.06, plinthMat, 0.04);
  addStoneReliefBox(group, 0.44, h, 0.36, portalW * 0.5 + 0.32, plinthH + h * 0.5, l * 0.5 + 0.06, plinthMat, 0.04);

  // 1. Hollow Walkable Shell with 3.0m Open Entrance Portal
  buildHollowPerimeterShell(group, w, h, l, plinthH, wallMat, true, portalW, 3.6, 1, h);

  // 2. Centered Lanai Canopy over entrance doorway
  const lanaiCanopy = TectonicComponents.buildCantileverCanopyWithSoffit(Math.min(w * 0.55, portalW + 1.2), 2.3, 0.2);
  lanaiCanopy.position.set(0, plinthH + h * 0.85, l * 0.5 + 1.15);
  group.add(lanaiCanopy);

  // Flanking windows & louver strictly outside entrance portal
  const flankSpan = Math.max(0.9, (w - portalW) * 0.5 - 0.35);
  const flankCenter = portalW * 0.5 + flankSpan * 0.5 + 0.18;

  if (flankSpan >= 1.1) {
    const bayW = Math.min(2.4, flankSpan - 0.15);
    // Tropical planters tucked cleanly beneath front punched windows
    createPlanterBox(group, Math.min(2.1, bayW), 0.5, 0.55, -flankCenter, plinthH + 0.25, l * 0.5 + 0.48);
    createPlanterBox(group, Math.min(2.0, bayW), 0.5, 0.55, flankCenter, plinthH + 0.25, l * 0.5 + 0.48);
  }

  // 3. Real punched SubQuad see-through windows are already constructed on all 4 facades by buildHollowPerimeterShell!

  // 4. Respect configured roofType (default: Hip Roof with wide tropical eaves)
  const rw = w + 1.8;
  const rl = l + 1.8;
  const roofY = plinthH + h;
  const roofGroup = new THREE.Group();
  if (bld.roofType === 'gable') {
    buildModernGableRoof(roofGroup, rw, rl, roofY, 1.7, roofMat);
  } else if (bld.roofType === 'joglo') {
    RoofMeshBuilder.buildJogloRoof(roofGroup, rw, rl, roofY, roofMat);
  } else if (bld.roofType === 'flat' || bld.roofType === 'flat_parapet') {
    buildModernFlatRoofWithOverhang(roofGroup, rw, rl, roofY, frameMat, concreteMat);
  } else {
    buildModernHipRoof(roofGroup, rw, rl, roofY, 1.8, roofMat);
  }
  markSubPart(roofGroup, 'roof_crown');
  group.add(roofGroup);
}

// ==========================================================================
// 3. RUMAH TROPIS 2 LANTAI (Luxury Modern Tropical Villa)
// Unobstructed ground entry, upper cantilevered glass balcony, 4-sided fenestration
// ==========================================================================
export function buildModernVilla2Story(group: THREE.Group, bld: BuildingInstance): void {
  const w = bld.width;
  const l = bld.length;
  const flH = bld.floorHeight;
  const floors = Math.max(2, bld.floorCount || 2);
  const totalH = flH * floors;

  const wallMat = getPrefabMaterial(bld.wallMaterial || 'plaster', bld.wallColor || '#f8fafc');
  const plinthMat = getPrefabMaterial('stone_plinth');
  const concreteMat = getPrefabMaterial('concrete_board');
  const resolvedRoofColor2fl = bld.roofColor || bld.userData?.roofColor;
  const roofMat =
    bld.roofMaterial === 'clay_tile'
      ? getPrefabMaterial('roof_tile', resolvedRoofColor2fl)
      : getPrefabMaterial(bld.roofMaterial || 'zinc_roof', resolvedRoofColor2fl);

  const plinthH = 0.4;
  const portalW = Math.min(3.2, Math.max(2.4, w - 3.6));
  addStoneReliefBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, plinthMat, 0.05);
  addStoneReliefBox(group, 0.46, flH, 0.38, -portalW * 0.5 - 0.34, plinthH + flH * 0.5, l * 0.5 + 0.06, plinthMat, 0.045);
  addStoneReliefBox(group, 0.46, flH, 0.38, portalW * 0.5 + 0.34, plinthH + flH * 0.5, l * 0.5 + 0.06, plinthMat, 0.045);

  // 1. Hollow Multi-Level Shell with 3.2m Open Entrance Portal
  buildHollowPerimeterShell(group, w, totalH, l, plinthH, wallMat, true, portalW, 3.6, floors, flH);

  // 2. Floor 1 Cantilever Canopy centered cleanly over doorway
  const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(portalW + 1.0, 2.2, 0.18);
  canopy.position.set(0, plinthH + 3.2, l * 0.5 + 1.1);
  group.add(canopy);

  // Floor 1 flanking living/study windows clear of [-portalW*0.5, +portalW*0.5]
  const flankSpan = Math.max(1.0, (w - portalW) * 0.5 - 0.35);
  const flankCenter = portalW * 0.5 + flankSpan * 0.5 + 0.18;
  if (flankSpan >= 1.2) {
    const f1WinW = Math.min(2.6, flankSpan - 0.15);
    createPlanterBox(group, Math.min(2.2, f1WinW), 0.45, 0.55, -flankCenter, plinthH + 0.225, l * 0.5 + 0.48);
  }

  // Upper Floors: Glass Balcony + Real punched SubQuad see-through windows constructed on ALL floors by buildHollowPerimeterShell!
  const balcony = TectonicComponents.buildGlassBalconyWithPlanter(w * 0.46, 1.7);
  balcony.position.set(w * 0.22, plinthH + flH, l * 0.5 + 0.85);
  group.add(balcony);

  // Roof honoring bld.roofType (Flat, Hip/Limasan, Gable, or Joglo)
  const roofY = plinthH + totalH;
  const rw = w + 1.8;
  const rl = l + 1.8;
  const roofGroup = new THREE.Group();
  if (bld.roofType === 'hip' || bld.roofType === 'limasan') {
    buildModernHipRoof(roofGroup, rw, rl, roofY, 2.0, roofMat);
  } else if (bld.roofType === 'gable') {
    buildModernGableRoof(roofGroup, rw, rl, roofY, 1.9, roofMat);
  } else if (bld.roofType === 'joglo') {
    RoofMeshBuilder.buildJogloRoof(roofGroup, rw, rl, roofY, roofMat);
  } else {
    buildModernFlatRoofWithOverhang(roofGroup, rw, rl, roofY, roofMat, concreteMat);
  }
  markSubPart(roofGroup, 'roof_crown');
  group.add(roofGroup);
}

// ==========================================================================
// 4. JOGLO (Masterpiece Contemporary Neo-Vernacular Joglo Yogyakarta)
// Stepped Andesite plinth, Soko Guru & Soko Rowo inside true Emper eave,
// walkable Omah Jero with framed teak entry & timber-framed side/rear windows.
// ==========================================================================
export function buildNeoVernacularJoglo(group: THREE.Group, bld: BuildingInstance): void {
  const w = bld.width;
  const l = bld.length;
  const h = bld.floorHeight || 4.8;
  const floors = Math.max(1, bld.floorCount || 1);

  const teakMat = getPrefabMaterial('wood_slat', '#DEC09A');
  const useJapandiLimestoneWall = !bld.wallColor || bld.wallColor.toLowerCase() === '#78350f';
  const wallMat = getPrefabMaterial(
    useJapandiLimestoneWall ? 'plaster' : (bld.wallMaterial || 'plaster'),
    useJapandiLimestoneWall ? '#EFECE4' : bld.wallColor
  );
  const plinthMat = getPrefabMaterial('stone_plinth');
  const resolvedRoofColorJoglo = bld.roofColor || bld.userData?.roofColor;
  const roofTileMat = getPrefabMaterial(bld.roofMaterial || 'roof_tile', resolvedRoofColorJoglo);
  const frameMat = getPrefabMaterial('frame');
  const glassMat = getPrefabMaterial('glass_dark');

  // Polished Natural Stone Plinth (Multi-tier Stepped Elevation with 3D Stone Relief)
  addStoneReliefBox(group, w + 1.2, 0.2, l + 1.2, 0, 0.1, 0, plinthMat, 0.045);
  addStoneReliefBox(group, w + 0.6, 0.2, l + 0.6, 0, 0.3, 0, plinthMat, 0.045);
  const plinthH = 0.4;

  // Wide 4-Step Polished Stone Stairs leading from ground to front veranda
  const stairsW = Math.min(w * 0.45, 5.6);
  const stairs = TectonicComponents.buildStoneStairs(stairsW, 4, 0.10, 0.35);
  stairs.position.set(0, 0, l * 0.5 + 0.6 + 0.65);
  group.add(stairs);

  // Front Yard Monument ONLY for standalone public/heritage Joglos (keeps residential streets uncluttered)
  const isPublicJoglo =
    bld.category === 'public' ||
    bld.category === 'ibadah_budaya' ||
    bld.id.includes('kepatihan') ||
    bld.id.includes('landmark') ||
    (bld.name || '').toLowerCase().includes('pendopo');
  if (isPublicJoglo && w >= 12) {
    const monument = TectonicComponents.buildJogloMonument();
    monument.scale.setScalar(0.72);
    monument.position.set(-w * 0.36, 0, l * 0.5 + 2.6);
    monument.rotation.y = Math.PI * 0.06;
    group.add(monument);
  }

  // Proportional pavilion eave height (handles 1-3 story variants coherently without floating slab mismatch)
  const pavilionFloors = Math.min(3, floors);
  const eaveH = pavilionFloors === 1 ? h * 0.85 : Math.min(h * pavilionFloors * 0.80, h * 2.1);

  // Walkable Omah Jero (Inner Dalem Sanctuary in rear portion, leaving breezy open Pendopo veranda in front)
  const innerW = Math.max(4.2, w * 0.62);
  const innerL = Math.max(4.0, l * 0.48);
  const omahH = Math.min(eaveH - 0.15, h * 0.92);
  const omahCenterZ = -l * 0.16;

  const omahGroup = new THREE.Group();
  const doorW = Math.min(2.6, Math.max(1.8, innerW * 0.32));
  buildHollowPerimeterShell(omahGroup, innerW, omahH, innerL, plinthH, wallMat, true, doorW, Math.min(2.9, omahH - 0.25), 1, omahH);

  // Carved teak flanking windows on Omah Jero front, sides & back
  const omahFlank = Math.max(0.8, (innerW - doorW) * 0.5 - 0.25);
  if (omahFlank >= 1.0) {
    const fWinW = Math.min(1.6, omahFlank - 0.15);
    const fCenter = doorW * 0.5 + omahFlank * 0.5 + 0.12;
    createWindowAssembly(omahGroup, fWinW, 1.5, -fCenter, plinthH + 1.65, innerL * 0.5 + 0.02, frameMat, glassMat, false);
    createWindowAssembly(omahGroup, fWinW, 1.5, fCenter, plinthH + 1.65, innerL * 0.5 + 0.02, frameMat, glassMat, false);
  }
  const sideOmahWinW = Math.min(1.6, innerL * 0.36);
  createWindowAssembly(omahGroup, sideOmahWinW, 1.5, -innerW * 0.5 - 0.01, plinthH + 1.65, 0, frameMat, glassMat, false, false, 'x');
  createWindowAssembly(omahGroup, sideOmahWinW, 1.5, innerW * 0.5 + 0.01, plinthH + 1.65, 0, frameMat, glassMat, false, false, 'x');
  createWindowAssembly(omahGroup, Math.min(1.8, innerW * 0.3), 1.5, -innerW * 0.24, plinthH + 1.65, -innerL * 0.5 - 0.01, frameMat, glassMat, false, false, 'z');
  createWindowAssembly(omahGroup, Math.min(1.8, innerW * 0.3), 1.5, innerW * 0.24, plinthH + 1.65, -innerL * 0.5 - 0.01, frameMat, glassMat, false, false, 'z');

  omahGroup.position.set(0, 0, omahCenterZ);
  group.add(omahGroup);

  // Soko Guru Central Master Columns with Authentic Stepped Umpak (reaching inside Brunjung roof well)
  const sgOffsetW = w * 0.20;
  const sgOffsetL = l * 0.20;
  const sgCoords = [
    [-sgOffsetW, -sgOffsetL],
    [sgOffsetW, -sgOffsetL],
    [-sgOffsetW, sgOffsetL],
    [sgOffsetW, sgOffsetL]
  ];
  const sgColH = Math.max(2.0, eaveH - 0.30 + 0.75);
  for (const [cx, cz] of sgCoords) {
    addStoneReliefBox(group, 0.64, 0.16, 0.64, cx, plinthH + 0.08, cz, plinthMat, 0.04);
    addStoneReliefBox(group, 0.46, 0.14, 0.46, cx, plinthH + 0.23, cz, plinthMat, 0.035);
    addCylinder(group, 0.16, 0.16, sgColH, cx, plinthH + 0.30 + sgColH * 0.5, cz, teakMat);
    const uplight = TectonicComponents.buildColumnUplightGlow(0.24);
    uplight.position.set(cx, plinthH + 0.31, cz);
    group.add(uplight);
  }

  // Perimeter Colonnade (Soko Rowo) safely inset at +-0.43w, +-0.43l inside roof eave perimeter
  const periColH = Math.max(1.8, eaveH - 0.12);
  const pw = w * 0.43;
  const pl = l * 0.43;
  const periCoords = [
    [-pw, -pl], [0, -pl], [pw, -pl],
    [-pw, pl], [0, pl], [pw, pl],
    [-pw, 0], [pw, 0]
  ];
  for (const [cx, cz] of periCoords) {
    addStoneReliefBox(group, 0.38, 0.16, 0.38, cx, plinthH + 0.08, cz, plinthMat, 0.035);
    addCylinder(group, 0.12, 0.12, periColH, cx, plinthH + 0.16 + periColH * 0.5, cz, teakMat);
    const periUplight = TectonicComponents.buildColumnUplightGlow(0.18);
    periUplight.position.set(cx, plinthH + 0.17, cz);
    group.add(periUplight);
  }

  // Perimeter tie-beams (blandar) linking Soko Rowo tops right under the roof eave
  const beamY = plinthH + eaveH - 0.08;
  addBox(group, pw * 2 + 0.24, 0.18, 0.18, 0, beamY, pl, teakMat);
  addBox(group, pw * 2 + 0.24, 0.18, 0.18, 0, beamY, -pl, teakMat);
  addBox(group, 0.18, 0.18, pl * 2 + 0.24, -pw, beamY, 0, teakMat);
  addBox(group, 0.18, 0.18, pl * 2 + 0.24, pw, beamY, 0, teakMat);

  // True Tiered Rectangular Joglo Roof seated directly on perimeter colonnade tie-beams
  const roofBaseY = plinthH + eaveH;
  const rw = w + 2.4;
  const rl = l + 2.4;
  const jogloRoofGroup = new THREE.Group();
  RoofMeshBuilder.buildJogloRoof(jogloRoofGroup, rw, rl, roofBaseY, roofTileMat);
  markSubPart(jogloRoofGroup, 'roof_crown');
  group.add(jogloRoofGroup);

  // Nusantara Podium-Tower: When floors > 3, add multi-story rear wing clearly above & behind Joglo
  if (floors > 3) {
    const towerFloors = floors - 2;
    const towerW = w * 0.72;
    const towerL = l * 0.68;
    const towerH = h * towerFloors;
    const towerBaseY = roofBaseY + 1.8;
    const concreteMat = getPrefabMaterial('concrete');

    buildHollowPerimeterShell(group, towerW, towerH, towerL, towerBaseY, concreteMat, false, 3.0, 3.0, towerFloors, h);

    for (let tf = 0; tf < towerFloors; tf++) {
      const tfY = towerBaseY + tf * h;
      const curtain = TectonicComponents.buildMullionCurtainWall(towerW * 0.8, h * 0.7, 4, 2, 0.14, undefined, undefined, tf * 17 + 1);
      curtain.position.set(0, tfY, towerL * 0.5 + 0.04);
      group.add(curtain);
    }

    const crownY = towerBaseY + towerH;
    const crownGroup = new THREE.Group();
    RoofMeshBuilder.buildJogloRoof(crownGroup, towerW + 1.2, towerL + 1.2, crownY, roofTileMat);
    markSubPart(crownGroup, 'roof_crown');
    group.add(crownGroup);
  }
}

// ==========================================================================
// 8. APARTEMEN MENENGAH (Modern Urban Vertical Residence)
// Articulated modular facade, individual recessed balconies, timber accents
// ==========================================================================
export function buildModernApartment(group: THREE.Group, bld: BuildingInstance): void {
  const w = bld.width;
  const l = bld.length;
  const flH = bld.floorHeight || 4.2;
  const flCount = bld.floorCount || 4;
  const totalH = flH * flCount;
  const plinthH = 0.35;

  const plasterMat = getPrefabMaterial('plaster', '#f8fafc');
  const concreteMat = getPrefabMaterial('concrete_board');
  const frameMat = getPrefabMaterial('frame');

  addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, concreteMat);

  // Hollow Walkable Shell with 4.0m Open Entrance Portal
  buildHollowPerimeterShell(group, w, totalH, l, plinthH, plasterMat, true, 4.0, 3.8, flCount, flH);

  // Balconies with Planters on every upper floor for multiple residential units
  const bays = 3;
  const baySpacing = w / bays;

  for (let f = 1; f < flCount; f++) {
    const flY = plinthH + f * flH;

    for (let b = 0; b < bays; b++) {
      const bayX = -w * 0.5 + baySpacing * (b + 0.5);
      const balcony = TectonicComponents.buildGlassBalconyWithPlanter(baySpacing * 0.8, 1.5);
      balcony.position.set(bayX, flY, l * 0.5 + 0.75);
      group.add(balcony);
    }
  }

  // Ground Floor Entrance Portico Canopy
  const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(4.5, 2.5, 0.2);
  canopy.position.set(0, plinthH + 3.4, l * 0.5 + 1.25);
  group.add(canopy);

  buildModernFlatRoofWithOverhang(group, w + 0.6, l + 0.6, plinthH + totalH, frameMat, concreteMat);
}

// ==========================================================================
// 13. GENERIC FALLBACK (High-End Modern Articulated Building)
// ==========================================================================
export function buildGenericModernBuilding(group: THREE.Group, bld: BuildingInstance): void {
  const w = bld.width;
  const l = bld.length;
  const flH = bld.floorHeight || 4.2;
  const flCount = Math.max(1, bld.floorCount || 1);
  const totalH = flH * flCount;
  const plinthH = 0.35;

  const wallMat = getPrefabMaterial(bld.wallMaterial || 'plaster', bld.wallColor || '#f8fafc');
  const concreteMat = getPrefabMaterial('concrete_board');
  const plinthMat = getPrefabMaterial('stone_plinth');
  const frameMat = getPrefabMaterial('frame');
  const glassMat = getPrefabMaterial('glass');
  const resolvedRoofColorGeneric = bld.roofColor || bld.userData?.roofColor;
  const roofMat = getPrefabMaterial(
    bld.roofMaterial === 'clay_tile' ? 'roof_tile' : bld.roofMaterial || 'clay_tile',
    resolvedRoofColorGeneric
  );

  addBox(group, w + 0.4, plinthH, l + 0.4, 0, plinthH * 0.5, 0, plinthMat);

  // Hollow Walkable Shell with Open Entrance Portal
  const portalW = Math.min(3.2, Math.max(2.2, w - 2.8));
  buildHollowPerimeterShell(group, w, totalH, l, plinthH, wallMat, true, portalW, 3.6, flCount, flH);

  // Modern Entrance Canopy
  const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(portalW + 0.8, 2.2, 0.18);
  canopy.position.set(0, plinthH + 3.2, l * 0.5 + 1.1);
  group.add(canopy);

  // Multi-face fenestration (flanking doorway on floor 0, full front/side/rear on upper floors)
  const flankSpan = Math.max(0.8, (w - portalW) * 0.5 - 0.3);
  const flankCenter = portalW * 0.5 + flankSpan * 0.5 + 0.15;
  const sideWinW = Math.min(2.0, Math.max(1.1, l * 0.18));
  const backWinW = Math.min(2.2, Math.max(1.2, w * 0.24));

  for (let f = 0; f < flCount; f++) {
    const fy = plinthH + f * flH + flH * 0.52;
    if (f === 0 && flankSpan >= 1.1) {
      const winW = Math.min(2.0, flankSpan - 0.15);
      createWindowAssembly(group, winW, flH * 0.48, -flankCenter, fy, l * 0.5 + 0.02, frameMat, glassMat, false);
      createWindowAssembly(group, winW, flH * 0.48, flankCenter, fy, l * 0.5 + 0.02, frameMat, glassMat, false);
    } else if (f > 0) {
      createWindowAssembly(group, w * 0.65, flH * 0.5, 0, fy, l * 0.5 + 0.02, frameMat, glassMat, false);
    }
    createWindowAssembly(group, sideWinW, flH * 0.48, -w * 0.5 - 0.01, fy, -l * 0.22, frameMat, glassMat, false, false, 'x');
    createWindowAssembly(group, sideWinW, flH * 0.48, -w * 0.5 - 0.01, fy, l * 0.22, frameMat, glassMat, false, false, 'x');
    createWindowAssembly(group, sideWinW, flH * 0.48, w * 0.5 + 0.01, fy, -l * 0.22, frameMat, glassMat, false, false, 'x');
    createWindowAssembly(group, sideWinW, flH * 0.48, w * 0.5 + 0.01, fy, l * 0.22, frameMat, glassMat, false, false, 'x');
    createWindowAssembly(group, backWinW, flH * 0.48, -w * 0.25, fy, -l * 0.5 - 0.01, frameMat, glassMat, false, false, 'z');
    createWindowAssembly(group, backWinW, flH * 0.48, w * 0.25, fy, -l * 0.5 - 0.01, frameMat, glassMat, false, false, 'z');
  }

  const roofGroup = new THREE.Group();
  const rw = w + 1.4;
  const rl = l + 1.4;
  const roofY = plinthH + totalH;
  if (bld.roofType === 'joglo') {
    RoofMeshBuilder.buildJogloRoof(roofGroup, rw, rl, roofY, roofMat);
  } else if (bld.roofType === 'hip' || bld.roofType === 'limasan') {
    buildModernHipRoof(roofGroup, rw, rl, roofY, 1.8, roofMat);
  } else if (bld.roofType === 'gable') {
    buildModernGableRoof(roofGroup, rw, rl, roofY, 1.8, roofMat);
  } else {
    buildModernFlatRoofWithOverhang(roofGroup, w + 0.6, l + 0.6, roofY, frameMat, concreteMat);
  }
  markSubPart(roofGroup, 'roof_crown');
  group.add(roofGroup);
}
