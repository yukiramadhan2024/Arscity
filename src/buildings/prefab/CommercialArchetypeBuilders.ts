import * as THREE from 'three';
import { BuildingInstance } from '../PrefabTypes';
import type { BuildingCatalogItem } from '../BuildingCatalogRegistry';
import { TectonicComponents } from '../TectonicComponents';
import { RoofMeshBuilder } from '../builders/RoofMeshBuilder';
import {
  addBox,
  addCylinder,
  buildHollowPerimeterShell,
  createPlanterBox,
  createWindowAssembly,
  getPrefabMaterial,
  markSubPart
} from './PrefabShared';
import {
  buildArchedVaultRoof,
  buildButterflyRoof,
  buildModernFlatRoofWithOverhang,
  buildModernGableRoof,
  buildModernHipRoof,
  buildSawtoothRoof,
  buildShedRoof
} from './PrefabRoofHelpers';

// 1. GACOAN INDUSTRIAL HALL (Double-Volume Exposed Steel Hall, Asymmetric Roof, Facade Fins)
export function buildGacoanIndustrialHall(
  group: THREE.Group,
  bld: BuildingInstance,
  _item?: BuildingCatalogItem
): void {
  const w = bld.width;
  const l = bld.length;
  const h = bld.floorHeight || 5.5;

  const frameMat = getPrefabMaterial('frame');
  const plinthMat = getPrefabMaterial('stone_plinth');
  const roofMat = getPrefabMaterial('zinc_roof');
  const yellowMat = getPrefabMaterial('plaster', '#eab308');
  const redMat = getPrefabMaterial('plaster', '#ef4444');
  const darkWallMat = getPrefabMaterial('plaster', '#1e293b');
  const woodMat = getPrefabMaterial('wood');

  // 1. Raised Stone Plinth Base
  const plinthH = 0.35;
  addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, plinthMat);

  // 2. Perimeter Structural Steel Columns (Double-height industrial frame)
  const colSize = 0.28;
  const colCountX = Math.max(4, Math.round(w / 4));
  const colCountZ = Math.max(4, Math.round(l / 4));
  const stepX = (w - colSize) / (colCountX - 1);
  const stepZ = (l - colSize) / (colCountZ - 1);

  for (let ix = 0; ix < colCountX; ix++) {
    const cx = -w * 0.5 + colSize * 0.5 + ix * stepX;
    addBox(group, colSize, h, colSize, cx, plinthH + h * 0.5, -l * 0.5 + colSize * 0.5, frameMat);
    addBox(group, colSize, h, colSize, cx, plinthH + h * 0.5, l * 0.5 - colSize * 0.5, frameMat);
  }
  for (let iz = 1; iz < colCountZ - 1; iz++) {
    const cz = -l * 0.5 + colSize * 0.5 + iz * stepZ;
    addBox(group, colSize, h, colSize, -w * 0.5 + colSize * 0.5, plinthH + h * 0.5, cz, frameMat);
    addBox(group, colSize, h, colSize, w * 0.5 - colSize * 0.5, plinthH + h * 0.5, cz, frameMat);
  }

  // 3. Lower 1.2m Masonry Half-Wall inset cleanly inside columns with wide open 4.5m portal in front
  const wallH = 1.2;
  const portalW = 4.5;
  const halfT = 0.2;
  const insetSpan = Math.max(0.5, w - colSize * 2);
  const sideWallW = Math.max(0.4, (insetSpan - portalW) * 0.5);
  addBox(group, sideWallW, wallH, halfT, -insetSpan * 0.5 + sideWallW * 0.5, plinthH + wallH * 0.5, l * 0.5 - halfT * 0.5 - 0.04, darkWallMat);
  addBox(group, sideWallW, wallH, halfT, insetSpan * 0.5 - sideWallW * 0.5, plinthH + wallH * 0.5, l * 0.5 - halfT * 0.5 - 0.04, darkWallMat);
  addBox(group, insetSpan, wallH, halfT, 0, plinthH + wallH * 0.5, -l * 0.5 + halfT * 0.5 + 0.04, darkWallMat);
  addBox(group, halfT, wallH, Math.max(0.5, l - colSize * 2), -w * 0.5 + halfT * 0.5 + 0.04, plinthH + wallH * 0.5, 0, darkWallMat);
  addBox(group, halfT, wallH, Math.max(0.5, l - colSize * 2), w * 0.5 - halfT * 0.5 - 0.04, plinthH + wallH * 0.5, 0, darkWallMat);

  // 4. Bold Yellow & Red Accent Fascia Ribbon
  const fasciaY = plinthH + h - 0.4;
  addBox(group, w + 0.6, 0.45, 0.2, 0, fasciaY, l * 0.5 + 0.14, yellowMat);
  addBox(group, w + 0.6, 0.45, 0.2, 0, fasciaY, -l * 0.5 - 0.14, yellowMat);
  addBox(group, 0.2, 0.45, l + 0.6, -w * 0.5 - 0.14, fasciaY, 0, yellowMat);
  addBox(group, 0.2, 0.45, l + 0.6, w * 0.5 + 0.14, fasciaY, 0, yellowMat);
  addBox(group, w + 0.62, 0.16, 0.22, 0, fasciaY - 0.26, l * 0.5 + 0.18, redMat);

  // 5. Dynamic Architectural Facade Fins
  const fin1 = TectonicComponents.buildFacadeFin(h * 0.85, 1.0, 0.08, 15, '#eab308');
  fin1.position.set(-w * 0.46, plinthH + 0.2, l * 0.5 + 0.1);
  group.add(fin1);
  const fin2 = TectonicComponents.buildFacadeFin(h * 0.85, 1.0, 0.08, -15, '#ef4444');
  fin2.position.set(w * 0.46, plinthH + 0.2, l * 0.5 + 0.1);
  group.add(fin2);

  // 6. Monolithic Architectural Signage Totem
  const totem = TectonicComponents.buildModernSignageTotem('MIE GACOAN', 5.5, 2.0, '#eab308');
  totem.position.set(-w * 0.5 - 2.8, 0, l * 0.5 + 2.0);
  group.add(totem);

  // 7. Courier / Driver Pickup Canopy with Wood Soffit on Side
  const pickupCanopy = TectonicComponents.buildCantileverCanopyWithSoffit(3.4, 4.5, 0.2);
  pickupCanopy.position.set(-w * 0.5 - 1.7, plinthH + 3.4, 0);
  group.add(pickupCanopy);

  // 8. Outdoor Umbrella Dining Area on Front Terrace
  const tableCount = Math.min(5, Math.max(3, Math.floor(w / 4)));
  const tableSpacing = (w - 2.0) / tableCount;
  for (let t = 0; t < tableCount; t++) {
    const tx = -w * 0.5 + 1.5 + t * tableSpacing;
    const tz = l * 0.5 + 2.2;
    addCylinder(group, 0.04, 0.04, 0.8, tx, plinthH + 0.4, tz, frameMat);
    addCylinder(group, 0.65, 0.65, 0.05, tx, plinthH + 0.8, tz, woodMat);
    addCylinder(group, 0.03, 0.03, 2.4, tx, plinthH + 1.2, tz, frameMat);
    const umbrellaColor = t % 2 === 0 ? yellowMat : redMat;
    addCylinder(group, 0.05, 1.35, 0.35, tx, plinthH + 2.3, tz, umbrellaColor);
  }

  // 9. Broad Asymmetric Shed Roof (Overhang 2.0m)
  const rw = w + 2.8;
  const rl = l + 2.8;
  buildShedRoof(group, rw, rl, plinthH + h, 2.0, roofMat);
}

// 2. BURGER DRIVE-THRU (Mid-Century Modern Diner, Sweeping Canopy, Glass Curtain Wall)
export function buildBurgerDriveThru(
  group: THREE.Group,
  bld: BuildingInstance,
  _item?: BuildingCatalogItem
): void {
  const w = bld.width;
  const l = bld.length;
  const h = bld.floorHeight || 5.0;

  const plasterMat = getPrefabMaterial('plaster', '#f8fafc');
  const frameMat = getPrefabMaterial('frame');
  const glassMat = getPrefabMaterial('glass');
  const asphaltMat = getPrefabMaterial('asphalt');
  const plinthMat = getPrefabMaterial('stone_plinth');

  const plinthH = 0.25;
  addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, plinthMat);

  // 1. Drive-Thru Asphalt Lane looping along right side (+X) and rear (-Z)
  const laneW = 3.8;
  addBox(group, laneW, 0.03, l + 5.0, w * 0.5 + laneW * 0.55, 0.015, 0, asphaltMat);
  addBox(group, w + laneW * 1.5, 0.03, laneW, 0, 0.015, -l * 0.5 - laneW * 0.5, asphaltMat);

  // 2. Hollow Walkable Shell with 3.6m Open Walk-Through Entrance Portal
  buildHollowPerimeterShell(group, w, h, l, plinthH, plasterMat, true, 3.6, 3.6, 1, h);

  // 3. Sweeping Cantilever Canopy with Warm Wood Soffit & LED Glow Strip
  const dinerCanopy = TectonicComponents.buildCantileverCanopyWithSoffit(w * 0.75, 3.2, 0.22);
  dinerCanopy.position.set(0, plinthH + h * 0.88, l * 0.5 + 1.6);
  group.add(dinerCanopy);

  // 4. Floor-to-Ceiling Panoramic Mullion Glass Curtain Walls flanking the 3.6m open entrance portal
  const burgerFlankW = Math.max(1.0, (w * 0.92 - 3.9) * 0.5);
  if (burgerFlankW >= 1.0) {
    for (const side of [-1, 1] as const) {
      const curtainWall = TectonicComponents.buildMullionCurtainWall(burgerFlankW, h * 0.65, 2, 2);
      curtainWall.position.set(side * (1.95 + burgerFlankW * 0.5), plinthH, l * 0.5 + 0.02);
      group.add(curtainWall);
    }
  }

  // 5. Drive-Thru Service Window (+X wall)
  const winY = plinthH + 1.3;
  createWindowAssembly(group, 2.0, 1.5, w * 0.5 + 0.02, winY, 0, frameMat, glassMat, false, false);

  // 6. Cantilevered Service Canopy over Drive-Thru Window
  const serviceCanopy = TectonicComponents.buildCantileverCanopyWithSoffit(3.6, 2.2, 0.18);
  serviceCanopy.position.set(w * 0.5 + 1.1, plinthH + 3.0, 0);
  group.add(serviceCanopy);

  // 7. Architectural Drive-Thru Signage Totem
  const driveThruTotem = TectonicComponents.buildModernSignageTotem('BURGER DRIVE THRU', 4.5, 1.8, '#f97316');
  driveThruTotem.position.set(w * 0.5 + laneW + 0.6, 0, -l * 0.2);
  group.add(driveThruTotem);

  // 8. Flanking Tropical Planter Boxes strictly outside the 3.6m open entrance portal
  const burgerPlanterW = Math.max(1.2, (w * 0.90 - 4.0) * 0.5);
  if (burgerPlanterW >= 1.2) {
    createPlanterBox(group, burgerPlanterW, 0.55, 0.65, -(2.05 + burgerPlanterW * 0.5), plinthH + 0.28, l * 0.5 + 0.6);
    createPlanterBox(group, burgerPlanterW, 0.55, 0.65, 2.05 + burgerPlanterW * 0.5, plinthH + 0.28, l * 0.5 + 0.6);
  }

  // 9. Modern Parapet Roof
  buildModernFlatRoofWithOverhang(group, w + 0.8, l + 0.8, plinthH + h, frameMat, getPrefabMaterial('concrete_board'));
}

// 3. CAFE GLASSHOUSE (Black Mullion Curtain Walls, Timber Screens, Hollow Shell)
export function buildCafeGlasshouse(
  group: THREE.Group,
  bld: BuildingInstance,
  _item?: BuildingCatalogItem
): void {
  const w = bld.width;
  const l = bld.length;
  const floors = Math.max(1, bld.floorCount || 1);
  const flH = bld.floorHeight || 4.8;
  const h = flH * floors;

  const frameMat = getPrefabMaterial('frame');
  const plinthMat = getPrefabMaterial('stone_plinth');
  const roofMat = getPrefabMaterial('metal');

  const plinthH = 0.35;
  addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, plinthMat);

  // 1. Hollow Perimeter Shell honoring full floorCount with 3.2m Open Entrance Portal & real Floor 2+ see-through windows
  buildHollowPerimeterShell(group, w, h, l, plinthH, frameMat, true, 3.2, Math.min(3.8, flH * 0.85), floors, flH);

  // 2. 3D Mullion Curtain Walls on Front & Side Facades
  const cafeFlankW = Math.max(1.0, (w * 0.92 - 3.5) * 0.5);
  if (cafeFlankW >= 1.0) {
    const frontCurtainL = TectonicComponents.buildMullionCurtainWall(cafeFlankW, Math.min(h, flH) * 0.85, 2, 2);
    frontCurtainL.position.set(-(1.75 + cafeFlankW * 0.5), plinthH, l * 0.5 + 0.05);
    group.add(frontCurtainL);
  }
  if (floors >= 2) {
    const upperCurtain = TectonicComponents.buildMullionCurtainWall(w * 0.72, (h - flH) * 0.85, 4, 2);
    upperCurtain.position.set(0, plinthH + flH, l * 0.5 + 0.05);
    group.add(upperCurtain);
  }

  const sideCurtain = TectonicComponents.buildMullionCurtainWall(l * 0.7, h * 0.85, 5, 3);
  sideCurtain.rotation.y = Math.PI * 0.5;
  sideCurtain.position.set(w * 0.5 + 0.05, plinthH, 0);
  group.add(sideCurtain);

  // 3. Timber Louver Screens for Sun Shading
  const louver = TectonicComponents.buildTimberLouverScreen(w * 0.35, h * 0.75, 8, 20);
  louver.position.set(w * 0.28, plinthH + h * 0.1, l * 0.5 + 0.1);
  group.add(louver);

  // 4. Cantilevered Entry Canopy with Warm Soffit
  const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(3.4, 2.0, 0.18);
  canopy.position.set(0, plinthH + 3.6, l * 0.5 + 1.0);
  group.add(canopy);

  // 5. Tropical Planters
  createPlanterBox(group, w * 0.35, 0.55, 0.65, -w * 0.28, plinthH + 0.28, l * 0.5 + 0.5);
  createPlanterBox(group, w * 0.35, 0.55, 0.65, w * 0.28, plinthH + 0.28, l * 0.5 + 0.5);

  // 6. High-Pitched Modern Gable Roof
  const rw = w + 1.4;
  const rl = l + 1.4;
  buildModernGableRoof(group, rw, rl, plinthH + h, 2.0, roofMat);
}

// 4. CAFE ROOFTOP (Multi-Level Mezzanine, Pergola Terrace, Glass Balcony with Planters)
export function buildCafeRooftop(
  group: THREE.Group,
  bld: BuildingInstance,
  _item?: BuildingCatalogItem
): void {
  const w = bld.width;
  const l = bld.length;
  const h = bld.floorHeight || 5.0;
  const totalH = h * 2;

  const plasterMat = getPrefabMaterial('plaster', '#f1f5f9');
  const woodMat = getPrefabMaterial('wood_slat');
  const frameMat = getPrefabMaterial('frame');
  const plinthMat = getPrefabMaterial('stone_plinth');

  const plinthH = 0.35;
  addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, plinthMat);

  // 1. Hollow Multi-Level Shell with 3.4m Open Entrance Portal
  buildHollowPerimeterShell(group, w, totalH, l, plinthH, plasterMat, true, 3.4, 3.8, 2, h);

  // 2. Flanking Front Curtain Walls strictly outside the 3.4m open entrance portal
  const rooftopFlankW = Math.max(0.9, (w * 0.90 - 3.7) * 0.5);
  if (rooftopFlankW >= 0.95) {
    for (const side of [-1, 1] as const) {
      const curtain = TectonicComponents.buildMullionCurtainWall(rooftopFlankW, h * 0.75, 2, 2);
      curtain.position.set(side * (1.85 + rooftopFlankW * 0.5), plinthH, l * 0.5 + 0.02);
      group.add(curtain);
    }
  }

  // 3. Rooftop Glass Balcony with Hanging Planter
  const balcony = TectonicComponents.buildGlassBalconyWithPlanter(w * 0.85, 2.0);
  balcony.position.set(0, plinthH + h, l * 0.5 + 1.0);
  group.add(balcony);

  // 4. Teak Timber Rooftop Pergola
  const pergW = w * 0.75;
  const pergL = l * 0.45;
  const pergH = 3.0;
  const pergY = plinthH + h;
  const pergZ = l * 0.2;
  addBox(group, 0.15, pergH, 0.15, -pergW * 0.5, pergY + pergH * 0.5, pergZ - pergL * 0.5, woodMat);
  addBox(group, 0.15, pergH, 0.15, pergW * 0.5, pergY + pergH * 0.5, pergZ - pergL * 0.5, woodMat);
  addBox(group, 0.15, pergH, 0.15, -pergW * 0.5, pergY + pergH * 0.5, pergZ + pergL * 0.5, woodMat);
  addBox(group, 0.15, pergH, 0.15, pergW * 0.5, pergY + pergH * 0.5, pergZ + pergL * 0.5, woodMat);
  for (let r = 0; r < 6; r++) {
    const rz = pergZ - pergL * 0.5 + (r / 5) * pergL;
    addBox(group, pergW + 0.5, 0.18, 0.08, 0, pergY + pergH + 0.09, rz, woodMat);
  }

  buildModernFlatRoofWithOverhang(group, w + 0.8, l * 0.55 + 0.8, plinthH + totalH, frameMat, getPrefabMaterial('concrete_board'));
}

// 5. CAFE CONTAINER (Articulated Industrial Steel Modules, Open Portals, Louvers)
export function buildCafeContainer(
  group: THREE.Group,
  bld: BuildingInstance,
  _item?: BuildingCatalogItem
): void {
  const w = bld.width;
  const l = bld.length;
  const flH = bld.floorHeight || 4.5;

  const cyanMat = getPrefabMaterial('plaster', '#0284c7');
  const darkMat = getPrefabMaterial('frame');
  const plinthMat = getPrefabMaterial('stone_plinth');

  const padSize = 0.8;
  addBox(group, padSize, 0.35, padSize, -w * 0.35, 0.175, -l * 0.35, plinthMat);
  addBox(group, padSize, 0.35, padSize, w * 0.35, 0.175, -l * 0.35, plinthMat);
  addBox(group, padSize, 0.35, padSize, -w * 0.35, 0.175, l * 0.35, plinthMat);
  addBox(group, padSize, 0.35, padSize, w * 0.35, 0.175, l * 0.35, plinthMat);

  // Ground Container (Hollow shell with open portal)
  const cW = Math.max(3.2, w * 0.55);
  const cL = l * 0.85;
  buildHollowPerimeterShell(group, cW, flH, cL, 0.35, cyanMat, true, 2.8, 3.2, 1, flH);

  // Upper Container (Shifted left -X, cantilevered forward)
  const c2X = -w * 0.15;
  const c2Y = 0.35 + flH;
  const c2Z = l * 0.08;
  const upperContainerGroup = new THREE.Group();
  buildHollowPerimeterShell(upperContainerGroup, cW, flH, cL, c2Y, darkMat, true, 2.8, 3.2, 1, flH);
  upperContainerGroup.position.set(c2X, 0, c2Z);
  group.add(upperContainerGroup);

  // Timber Louver Screen on Upper Container
  const louver = TectonicComponents.buildTimberLouverScreen(cW * 0.7, flH * 0.7, 8, 20);
  louver.position.set(c2X, c2Y + flH * 0.15, c2Z + cL * 0.5 + 0.05);
  group.add(louver);

  // Exterior Industrial Steel Stairway
  const stairX = -w * 0.45;
  const stairSteps = 12;
  for (let s = 0; s < stairSteps; s++) {
    const sy = 0.35 + (s / stairSteps) * flH;
    const sz = -cL * 0.4 + (s / stairSteps) * cL * 0.8;
    addBox(group, 0.9, 0.06, 0.32, stairX, sy, sz, darkMat);
  }
}

// 6. CAFE COURTYARD (Reflecting Pool, Breeze Blocks, Open Colonnade Verandah)
export function buildCafeCourtyard(
  group: THREE.Group,
  bld: BuildingInstance,
  _item?: BuildingCatalogItem
): void {
  const w = bld.width;
  const l = bld.length;
  const h = bld.floorHeight || 5.0;

  const woodMat = getPrefabMaterial('wood');
  const plinthMat = getPrefabMaterial('stone_plinth');
  const waterMat = getPrefabMaterial('water');
  const roofMat = getPrefabMaterial('clay_tile');

  const plinthH = 0.35;
  addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, plinthMat);

  // 1. Hollow Pavilion Shell in rear half of courtyard with 3.2m Open Entrance Portal
  const pavilionZ = -l * 0.18;
  const pavilionGroup = new THREE.Group();
  buildHollowPerimeterShell(pavilionGroup, w, h, l * 0.5, plinthH, woodMat, true, 3.2, 3.6, 1, h);
  buildModernHipRoof(pavilionGroup, w + 1.8, l * 0.5 + 1.8, plinthH + h, 2.0, roofMat);
  pavilionGroup.position.set(0, 0, pavilionZ);
  group.add(pavilionGroup);

  // 2. Perforated Roster Breeze-Block Screen along courtyard edge
  const roster = TectonicComponents.buildPerforatedRosterWall(w * 0.5, h * 0.8);
  roster.position.set(-w * 0.22, plinthH + 0.2, l * 0.12);
  group.add(roster);

  // 3. Central Reflecting Water Pond in Front Courtyard
  const pondW = w * 0.4;
  const pondL = l * 0.32;
  const pondZ = l * 0.28;
  addBox(group, pondW, 0.08, pondL, w * 0.2, plinthH + 0.06, pondZ, waterMat);
  addBox(group, pondW + 0.3, 0.10, pondL + 0.3, w * 0.2, plinthH + 0.04, pondZ, plinthMat);
}

// 7. MALL ATRIUM (Multi-Level Central Void Atrium, Space-Frame Skylight Vault, Escalators, Grand 6m Portal)
export function buildMallAtrium(
  group: THREE.Group,
  bld: BuildingInstance,
  _item?: BuildingCatalogItem
): void {
  const w = bld.width;
  const l = bld.length;
  const flH = bld.floorHeight || 5.8;
  const floors = Math.max(3, bld.floorCount || 4);
  const totalH = flH * floors;

  const concreteMat = getPrefabMaterial('concrete_board');
  const frameMat = getPrefabMaterial('frame');
  const glassMat = getPrefabMaterial('glass');
  const plinthMat = getPrefabMaterial('stone_plinth');

  const plinthH = 0.4;
  addBox(group, w + 0.8, plinthH, l + 0.8, 0, plinthH * 0.5, 0, plinthMat);

  // 1. Grand Hollow Multi-Floor Shell with 6.0m Wide Open Portal (4.5m High)
  buildHollowPerimeterShell(group, w, totalH, l, plinthH, concreteMat, true, 6.0, 4.5, floors, flH);

  // 2. Grand Entrance Drop-Off Vehicular Canopy with Warm Wood Soffit
  const dropW = w * 0.45;
  const dropL = 5.5;
  const dropCanopy = TectonicComponents.buildCantileverCanopyWithSoffit(dropW, dropL, 0.32);
  dropCanopy.position.set(0, plinthH + 4.8, l * 0.5 + dropL * 0.5);
  group.add(dropCanopy);

  // Drop-off portico structural columns
  addCylinder(group, 0.22, 0.22, 4.8, -dropW * 0.42, plinthH + 2.4, l * 0.5 + dropL * 0.85, frameMat);
  addCylinder(group, 0.22, 0.22, 4.8, dropW * 0.42, plinthH + 2.4, l * 0.5 + dropL * 0.85, frameMat);

  // 3. Multi-Storey 3D Mullion Glass Curtain Walls on Facade
  for (let f = 0; f < floors; f++) {
    const fy = plinthH + f * flH;
    if (f === 0) {
      const mallFlankW = Math.max(1.2, (w * 0.88 - 6.4) * 0.5);
      if (mallFlankW >= 1.2) {
        for (const side of [-1, 1] as const) {
          const flankCurtain = TectonicComponents.buildMullionCurtainWall(mallFlankW, flH * 0.75, 3, 2, 0.14, undefined, undefined, f * 17 + (side > 0 ? 5 : 1));
          flankCurtain.position.set(side * (3.2 + mallFlankW * 0.5), fy, l * 0.5 + 0.05);
          group.add(flankCurtain);
        }
      }
    } else {
      const curtain = TectonicComponents.buildMullionCurtainWall(w * 0.8, flH * 0.75, 8, 3, 0.14, undefined, undefined, f * 17 + 1);
      curtain.position.set(0, fy, l * 0.5 + 0.05);
      group.add(curtain);
    }
  }

  // 4. Central Multi-Level Void Atrium with Space-Frame Skylight Vault & Crossed Escalators
  const skyW = w * 0.42;
  const skyL = l * 0.42;
  const skylight = TectonicComponents.buildAtriumSkylightVault(skyW, skyL, 3.6);
  skylight.position.set(0, plinthH + totalH, 0);
  group.add(skylight);

  // Atrium skybridges & crossed escalators on intermediate floors
  for (let f = 1; f < floors; f++) {
    const by = plinthH + f * flH;
    addBox(group, skyW, 0.28, 2.6, 0, by + 0.14, 0, frameMat);
    addBox(group, skyW, 0.9, 0.04, 0, by + 0.72, 1.3, glassMat);
    addBox(group, skyW, 0.9, 0.04, 0, by + 0.72, -1.3, glassMat);

    const dir = f % 2 === 0 ? 1 : -1;
    const escGeom = new THREE.BoxGeometry(1.4, 0.25, skyL * 0.75);
    escGeom.rotateX(dir * 0.45);
    escGeom.translate(dir * 2.2, by - flH * 0.5, 0);
    const escMesh = new THREE.Mesh(escGeom, frameMat);
    group.add(escMesh);
  }

  // 5. Modern Flat Roof with Parapet & Coping
  buildModernFlatRoofWithOverhang(group, w + 1.2, l + 1.2, plinthH + totalH, frameMat, concreteMat);
}

// 8. MALL OPEN PLAZA (Split Retail Wings, Central Promenade, Double Skybridges, Green Planters)
export function buildMallOpenPlaza(
  group: THREE.Group,
  bld: BuildingInstance,
  _item?: BuildingCatalogItem
): void {
  const w = bld.width;
  const l = bld.length;
  const flH = bld.floorHeight || 5.4;
  const floors = Math.max(2, bld.floorCount || 3);
  const totalH = flH * floors;

  const concreteMat = getPrefabMaterial('concrete_board');
  const frameMat = getPrefabMaterial('frame');
  const glassMat = getPrefabMaterial('glass');
  const plinthMat = getPrefabMaterial('stone_plinth');

  const plinthH = 0.35;
  addBox(group, w + 0.8, plinthH, l + 0.8, 0, plinthH * 0.5, 0, plinthMat);

  const promW = 6.0;
  const wingW = (w - promW) * 0.5;

  const westWingGroup = new THREE.Group();
  buildHollowPerimeterShell(westWingGroup, wingW, totalH, l, plinthH, concreteMat, true, 3.6, 4.0, floors, flH);
  westWingGroup.position.set(-w * 0.5 + wingW * 0.5, 0, 0);
  group.add(westWingGroup);

  const eastWingGroup = new THREE.Group();
  buildHollowPerimeterShell(eastWingGroup, wingW, totalH, l, plinthH, concreteMat, true, 3.6, 4.0, floors, flH);
  eastWingGroup.position.set(w * 0.5 - wingW * 0.5, 0, 0);
  group.add(eastWingGroup);

  addBox(group, promW, 0.05, l, 0, plinthH + 0.025, 0, getPrefabMaterial('paving'));

  for (let f = 1; f < floors; f++) {
    const bridgeY = plinthH + f * flH;
    addBox(group, promW + 0.4, 0.3, 3.6, 0, bridgeY + 0.15, 0, frameMat);
    addBox(group, promW + 0.4, 0.9, 0.04, 0, bridgeY + 0.75, 1.8, glassMat);
    addBox(group, promW + 0.4, 0.9, 0.04, 0, bridgeY + 0.75, -1.8, glassMat);
  }

  for (let f = 1; f < floors; f++) {
    const balcY = plinthH + f * flH;
    const balc1 = TectonicComponents.buildGlassBalconyWithPlanter(wingW * 0.6, 1.8);
    balc1.position.set(-w * 0.5 + wingW * 0.5, balcY, l * 0.5 + 0.9);
    group.add(balc1);

    const balc2 = TectonicComponents.buildGlassBalconyWithPlanter(wingW * 0.6, 1.8);
    balc2.position.set(w * 0.5 - wingW * 0.5, balcY, l * 0.5 + 0.9);
    group.add(balc2);
  }

  buildModernFlatRoofWithOverhang(group, w + 0.8, l + 0.8, plinthH + totalH, frameMat, concreteMat);
}

// 9. COURTYARD BLOCK (Residential/Kos Courtyard, Hollow Perimeter, Planter Balconies)
export function buildCourtyardBlock(
  group: THREE.Group,
  bld: BuildingInstance,
  _item?: BuildingCatalogItem
): void {
  const w = bld.width;
  const l = bld.length;
  const flH = bld.floorHeight || 4.2;
  const floors = Math.max(2, bld.floorCount || 3);
  const totalH = flH * floors;

  const plasterMat = getPrefabMaterial(bld.wallMaterial, bld.wallColor);
  const plinthMat = getPrefabMaterial('stone_plinth');
  const resolvedRoofColorCb = bld.roofColor || bld.userData?.roofColor;
  const roofMat = getPrefabMaterial('clay_tile', resolvedRoofColorCb);

  const plinthH = 0.35;
  addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, plinthMat);

  buildHollowPerimeterShell(group, w, totalH, l, plinthH, plasterMat, true, 3.4, 3.8, floors, flH);

  for (let f = 1; f < floors; f++) {
    const fy = plinthH + f * flH;
    const balc = TectonicComponents.buildGlassBalconyWithPlanter(w * 0.45, 1.8);
    balc.position.set(0, fy, l * 0.5 + 0.9);
    group.add(balc);
  }

  const louver = TectonicComponents.buildTimberLouverScreen(w * 0.4, totalH * 0.8, 12, 25);
  louver.position.set(-w * 0.25, plinthH + totalH * 0.1, l * 0.5 + 0.05);
  group.add(louver);

  buildModernHipRoof(group, w + 1.4, l + 1.4, plinthH + totalH, 2.2, roofMat);
}

// 10. PODIUM TOWER (Grand Canopy, Articulated Glass Tower, Hollow Podiums)
export function buildPodiumTower(
  group: THREE.Group,
  bld: BuildingInstance,
  _item?: BuildingCatalogItem
): void {
  const w = bld.width;
  const l = bld.length;
  const flH = bld.floorHeight || 4.8;
  const floors = Math.max(3, bld.floorCount || 4);

  const concreteMat = getPrefabMaterial('concrete');
  const frameMat = getPrefabMaterial('frame');
  const plinthMat = getPrefabMaterial('stone_plinth');

  const plinthH = 0.4;
  addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, plinthMat);

  const podiumFloors = Math.min(2, Math.max(1, Math.floor(floors / 2)));
  const podiumH = flH * podiumFloors;

  buildHollowPerimeterShell(group, w, podiumH, l, plinthH, concreteMat, true, 4.5, 4.2, podiumFloors, flH);

  const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(w * 0.55, 3.2, 0.25);
  canopy.position.set(0, plinthH + 4.0, l * 0.5 + 1.6);
  group.add(canopy);

  const towerFloors = floors - podiumFloors;
  if (towerFloors > 0) {
    const towerW = w * 0.75;
    const towerL = l * 0.75;
    const towerH = flH * towerFloors;
    const towerBaseY = plinthH + podiumH;

    buildHollowPerimeterShell(group, towerW, towerH, towerL, towerBaseY, concreteMat, false, 3.0, 3.0, towerFloors, flH);

    for (let tf = 0; tf < towerFloors; tf++) {
      const tfY = towerBaseY + tf * flH;
      const curtain = TectonicComponents.buildMullionCurtainWall(towerW * 0.8, flH * 0.7, 6, 2, 0.14, undefined, undefined, tf * 17 + 1);
      curtain.position.set(0, tfY, towerL * 0.5 + 0.05);
      group.add(curtain);
    }

    buildModernFlatRoofWithOverhang(group, towerW + 0.8, towerL + 0.8, towerBaseY + towerH, frameMat, concreteMat);
  } else {
    buildModernFlatRoofWithOverhang(group, w + 0.8, l + 0.8, plinthH + podiumH, frameMat, concreteMat);
  }
}

// 11. ARCADE SHOPHOUSE (Pedestrian Arcade Colonnade, Open Storefront, Upper Balconies)
export function buildArcadeShophouse(
  group: THREE.Group,
  bld: BuildingInstance,
  _item?: BuildingCatalogItem
): void {
  const w = bld.width;
  const l = bld.length;
  const flH = bld.floorHeight || 4.5;
  const floors = Math.max(2, bld.floorCount || 2);
  const totalH = flH * floors;

  const plasterMat = getPrefabMaterial(bld.wallMaterial, bld.wallColor);
  const frameMat = getPrefabMaterial('frame');
  const plinthMat = getPrefabMaterial('stone_plinth');

  const plinthH = 0.35;
  addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, plinthMat);

  buildHollowPerimeterShell(group, w, totalH, l, plinthH, plasterMat, true, 3.8, 3.8, floors, flH);

  const colSize = 0.28;
  const colCount = Math.max(2, Math.round(w / 3.5));
  const stepX = (w - colSize) / (colCount - 1);
  for (let c = 0; c < colCount; c++) {
    const cx = -w * 0.5 + colSize * 0.5 + c * stepX;
    addBox(group, colSize, flH, colSize, cx, plinthH + flH * 0.5, l * 0.5 + 1.2, frameMat);
  }

  const arcadeCanopy = TectonicComponents.buildCantileverCanopyWithSoffit(w, 1.8, 0.22);
  arcadeCanopy.position.set(0, plinthH + flH, l * 0.5 + 0.9);
  group.add(arcadeCanopy);

  const upperGlassMat = getPrefabMaterial('glass');
  const upperWinH = Math.min(2.1, flH * 0.50);
  const frontWinW = Math.min(2.0, Math.max(1.0, w * 0.28));
  const sideWinW = Math.min(1.6, Math.max(0.9, l * 0.22));
  const backWinW = Math.min(1.8, Math.max(0.9, w * 0.26));

  for (let f = 1; f < floors; f++) {
    const fy = plinthH + f * flH;
    const winY = fy + flH * 0.48;
    if (w >= 5.2) {
      createWindowAssembly(group, frontWinW, upperWinH, -w * 0.23, winY, l * 0.5 + 0.02, frameMat, upperGlassMat, false);
      createWindowAssembly(group, frontWinW, upperWinH, w * 0.23, winY, l * 0.5 + 0.02, frameMat, upperGlassMat, false);
    } else {
      createWindowAssembly(group, frontWinW, upperWinH, 0, winY, l * 0.5 + 0.02, frameMat, upperGlassMat, false);
    }
    createWindowAssembly(group, sideWinW, upperWinH, -w * 0.5 - 0.01, winY, -l * 0.22, frameMat, upperGlassMat, false, false, 'x');
    createWindowAssembly(group, sideWinW, upperWinH, -w * 0.5 - 0.01, winY, l * 0.22, frameMat, upperGlassMat, false, false, 'x');
    createWindowAssembly(group, sideWinW, upperWinH, w * 0.5 + 0.01, winY, -l * 0.22, frameMat, upperGlassMat, false, false, 'x');
    createWindowAssembly(group, sideWinW, upperWinH, w * 0.5 + 0.01, winY, l * 0.22, frameMat, upperGlassMat, false, false, 'x');
    createWindowAssembly(group, backWinW, upperWinH, -w * 0.24, winY, -l * 0.5 - 0.01, frameMat, upperGlassMat, false, false, 'z');
    createWindowAssembly(group, backWinW, upperWinH, w * 0.24, winY, -l * 0.5 - 0.01, frameMat, upperGlassMat, false, false, 'z');

    const balc = TectonicComponents.buildGlassBalconyWithPlanter(w * 0.7, 1.6);
    balc.position.set(0, fy, l * 0.5 + 0.8);
    group.add(balc);
  }

  buildModernFlatRoofWithOverhang(group, w + 0.6, l + 0.6, plinthH + totalH, frameMat, plasterMat);
}

// 12. PENDOPO OPEN (Saka Guru Pillars, Stepped Umpak Stones, Open Verandah)
export function buildPendopoOpen(
  group: THREE.Group,
  bld: BuildingInstance,
  item?: BuildingCatalogItem
): void {
  const w = bld.width;
  const l = bld.length;
  const h = bld.floorHeight || 5.5;

  const woodMat = getPrefabMaterial('wood');
  const plinthMat = getPrefabMaterial('stone_plinth');
  const roofMat = getPrefabMaterial('clay_tile', bld.roofColor || bld.userData?.roofColor);

  const plinthH = 0.5;
  addBox(group, w + 0.8, plinthH, l + 0.8, 0, plinthH * 0.5, 0, plinthMat);

  const sgW = w * 0.38;
  const sgL = l * 0.38;
  const sgColSize = 0.32;
  const umpakSize = 0.52;
  const umpakH = 0.35;

  const corners = [
    [-sgW * 0.5, -sgL * 0.5],
    [sgW * 0.5, -sgL * 0.5],
    [-sgW * 0.5, sgL * 0.5],
    [sgW * 0.5, sgL * 0.5]
  ];

  for (const [cx, cz] of corners) {
    addBox(group, umpakSize, umpakH, umpakSize, cx, plinthH + umpakH * 0.5, cz, plinthMat);
    addBox(group, sgColSize, h - umpakH, sgColSize, cx, plinthH + umpakH + (h - umpakH) * 0.5, cz, woodMat);
  }

  const perimSize = 0.2;
  const colsX = Math.max(3, Math.round(w / 3.5));
  const colsZ = Math.max(3, Math.round(l / 3.5));
  const colBoundW = w * 0.92;
  const colBoundL = l * 0.92;
  const stepX = (colBoundW - perimSize) / (colsX - 1);
  const stepZ = (colBoundL - perimSize) / (colsZ - 1);

  for (let ix = 0; ix < colsX; ix++) {
    const px = -colBoundW * 0.5 + perimSize * 0.5 + ix * stepX;
    addBox(group, perimSize, h * 0.85, perimSize, px, plinthH + (h * 0.85) * 0.5, -colBoundL * 0.5 + perimSize * 0.5, woodMat);
    addBox(group, perimSize, h * 0.85, perimSize, px, plinthH + (h * 0.85) * 0.5, colBoundL * 0.5 - perimSize * 0.5, woodMat);
  }
  for (let iz = 1; iz < colsZ - 1; iz++) {
    const pz = -colBoundL * 0.5 + perimSize * 0.5 + iz * stepZ;
    addBox(group, perimSize, h * 0.85, perimSize, -colBoundW * 0.5 + perimSize * 0.5, plinthH + (h * 0.85) * 0.5, pz, woodMat);
    addBox(group, perimSize, h * 0.85, perimSize, colBoundW * 0.5 - perimSize * 0.5, plinthH + (h * 0.85) * 0.5, pz, woodMat);
  }

  const rw = w + 2.4;
  const rl = l + 2.4;
  const roofY = plinthH + h * 0.85;
  const roofStyle = bld.roofType || item?.roofStyle || 'hip';
  const pendopoRoofGroup = new THREE.Group();
  if (roofStyle === 'joglo') {
    RoofMeshBuilder.buildJogloRoof(pendopoRoofGroup, rw, rl, roofY, roofMat);
  } else if (roofStyle === 'gable') {
    buildModernGableRoof(pendopoRoofGroup, rw, rl, roofY, 2.2, roofMat);
  } else if (roofStyle === 'arched_vault') {
    buildArchedVaultRoof(pendopoRoofGroup, rw, rl, roofY, 2.4, roofMat);
  } else {
    buildModernHipRoof(pendopoRoofGroup, rw, rl, roofY, 2.4, roofMat);
  }
  markSubPart(pendopoRoofGroup, 'roof_crown');
  group.add(pendopoRoofGroup);
}

// 13. STILTED HOUSE (Tropical Timber Stilt House with Elevated Porch)
export function buildStiltedHouse(
  group: THREE.Group,
  bld: BuildingInstance,
  _item?: BuildingCatalogItem
): void {
  const w = bld.width;
  const l = bld.length;
  const h = bld.floorHeight || 4.2;

  const woodMat = getPrefabMaterial('wood');
  const darkWoodMat = getPrefabMaterial('wood_slat');
  const roofMat = getPrefabMaterial('clay_tile', bld.roofColor || bld.userData?.roofColor);
  const plinthMat = getPrefabMaterial('stone_plinth');

  const stiltH = 1.8;
  const stiltSize = 0.25;
  const colsX = Math.max(3, Math.round(w / 3));
  const colsZ = Math.max(3, Math.round(l / 3));
  const stepX = (w - stiltSize) / (colsX - 1);
  const stepZ = (l - stiltSize) / (colsZ - 1);

  for (let ix = 0; ix < colsX; ix++) {
    for (let iz = 0; iz < colsZ; iz++) {
      const sx = -w * 0.5 + stiltSize * 0.5 + ix * stepX;
      const sz = -l * 0.5 + stiltSize * 0.5 + iz * stepZ;
      addBox(group, 0.45, 0.25, 0.45, sx, 0.125, sz, plinthMat);
      addBox(group, stiltSize, stiltH - 0.25, stiltSize, sx, 0.25 + (stiltH - 0.25) * 0.5, sz, woodMat);
    }
  }

  const floorY = stiltH;
  addBox(group, w + 0.3, 0.25, l + 0.3, 0, floorY + 0.125, 0, woodMat);

  buildHollowPerimeterShell(group, w, h, l, floorY + 0.25, darkWoodMat, true, 2.8, 3.2, 1, h);

  const stairSteps = 10;
  for (let s = 0; s < stairSteps; s++) {
    const sy = (s / stairSteps) * stiltH;
    const sz = l * 0.5 + 0.2 + (s / stairSteps) * 2.0;
    addBox(group, 1.2, 0.12, 0.35, w * 0.3, sy + 0.06, sz, woodMat);
  }

  const rw = w + 1.8;
  const rl = l + 1.8;
  buildModernGableRoof(group, rw, rl, floorY + 0.25 + h, 2.2, roofMat);
}

// 14. TRANSIT CANOPY (Glass Vaulted Sheltered Transit Platform)
export function buildTransitCanopy(
  group: THREE.Group,
  bld: BuildingInstance,
  _item?: BuildingCatalogItem
): void {
  const w = bld.width;
  const l = bld.length;
  const h = bld.floorHeight || 4.5;

  const frameMat = getPrefabMaterial('frame');
  const glassMat = getPrefabMaterial('glass');
  const plinthMat = getPrefabMaterial('stone_plinth');
  const yellowMat = getPrefabMaterial('plaster', '#eab308');
  const woodMat = getPrefabMaterial('wood');

  const platH = 0.45;
  addBox(group, w, platH, l, 0, platH * 0.5, 0, plinthMat);
  addBox(group, 0.5, 0.03, l, w * 0.5 - 0.25, platH + 0.015, 0, yellowMat);

  const pylonCount = Math.max(2, Math.round(l / 4.5));
  const stepZ = (l - 2.5) / (pylonCount - 1);
  for (let p = 0; p < pylonCount; p++) {
    const pz = -l * 0.5 + 1.25 + p * stepZ;
    addBox(group, 0.25, h, 0.25, -w * 0.2, platH + h * 0.5, pz, frameMat);
    addBox(group, w * 0.95, 0.18, 0.25, 0, platH + h, pz, frameMat);
  }

  const rw = w + 1.2;
  const rl = l + 0.8;
  addBox(group, rw, 0.1, rl, 0, platH + h + 0.05, 0, glassMat);
  addBox(group, rw + 0.1, 0.14, 0.12, 0, platH + h + 0.05, rl * 0.5, frameMat);
  addBox(group, rw + 0.1, 0.14, 0.12, 0, platH + h + 0.05, -rl * 0.5, frameMat);

  addBox(group, 0.6, 0.48, l * 0.4, -w * 0.2, platH + 0.24, 0, woodMat);
  addBox(group, 0.12, 2.0, 1.0, -w * 0.35, platH + 1.0, -l * 0.35, frameMat);
}

// 15. PARAMETRIC STANDARD BUILDING (Enterable Hollow Shell, Modern Cantilever Canopy, Balconies)
export function buildParametricStandardBuilding(
  group: THREE.Group,
  bld: BuildingInstance,
  item?: BuildingCatalogItem
): void {
  const w = bld.width;
  const l = bld.length;
  const flH = bld.floorHeight || 4.2;
  const floors = Math.max(1, bld.floorCount || 1);
  const totalH = flH * floors;

  const plasterMat = getPrefabMaterial(bld.wallMaterial || item?.defaultWallMaterial || 'plaster', bld.wallColor || item?.defaultWallColor);
  const concreteMat = getPrefabMaterial('concrete_board');
  const plinthMat = getPrefabMaterial('stone_plinth');
  const frameMat = getPrefabMaterial('frame');
  const glassMat = getPrefabMaterial('glass');
  const resolvedRoofMatKey =
    bld.roofMaterial === 'clay_tile'
      ? 'roof_tile'
      : bld.roofMaterial || item?.defaultRoofMaterial || 'metal';
  const roofMat = getPrefabMaterial(resolvedRoofMatKey, bld.roofColor || bld.userData?.roofColor);

  const plinthH = 0.35;
  addBox(group, w + 0.5, plinthH, l + 0.5, 0, plinthH * 0.5, 0, plinthMat);

  if (floors >= 6) {
    const podiumFloors = 2;
    const podiumH = flH * podiumFloors;
    buildHollowPerimeterShell(group, w, podiumH, l, plinthH, plasterMat, true, 4.5, 4.0, podiumFloors, flH);

    const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(Math.min(w * 0.6, 5.0), 2.8, 0.22);
    canopy.position.set(0, plinthH + 3.8, l * 0.5 + 1.4);
    group.add(canopy);

    const towerFloors = floors - podiumFloors;
    const setback = 0.8;
    const towerW = Math.max(6, w - setback * 2);
    const towerL = Math.max(6, l - setback * 2);
    const towerH = flH * towerFloors;
    const towerBaseY = plinthH + podiumH;

    buildHollowPerimeterShell(group, towerW, towerH, towerL, towerBaseY, plasterMat, false, 3.0, 3.0, towerFloors, flH);

    for (let tf = 0; tf < towerFloors; tf++) {
      const tfY = towerBaseY + tf * flH;
      const curtain = TectonicComponents.buildMullionCurtainWall(towerW * 0.8, flH * 0.65, 4, 2, 0.14, undefined, undefined, tf * 17 + 1);
      curtain.position.set(0, tfY, towerL * 0.5 + 0.04);
      group.add(curtain);

      const balc = TectonicComponents.buildGlassBalconyWithPlanter(towerW * 0.6, 1.2);
      balc.position.set(0, tfY, towerL * 0.5 + 0.6);
      group.add(balc);
    }

    const roofY = towerBaseY + towerH;
    buildModernFlatRoofWithOverhang(group, towerW + 0.6, towerL + 0.6, roofY, frameMat, concreteMat);

    const pentW = Math.min(towerW * 0.4, 5.0);
    const pentL = Math.min(towerL * 0.4, 5.0);
    addBox(group, pentW, 3.2, pentL, 0, roofY + 1.6, 0, concreteMat);
    addBox(group, towerW * 0.85, 0.2, towerL * 0.85, 0, roofY + 3.2, 0, frameMat);
    return;
  }

  const portalW = Math.min(3.4, Math.max(2.4, w - 3.0));
  buildHollowPerimeterShell(group, w, totalH, l, plinthH, plasterMat, true, portalW, 3.6, floors, flH);

  const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(Math.min(w * 0.6, portalW + 1.0), 2.2, 0.18);
  canopy.position.set(0, plinthH + 3.4, l * 0.5 + 1.1);
  group.add(canopy);

  const flankSpan = Math.max(0.8, (w - portalW) * 0.5 - 0.3);
  const flankCenter = portalW * 0.5 + flankSpan * 0.5 + 0.15;
  const sideWinW = Math.min(2.2, Math.max(1.2, l * 0.18));
  const backWinW = Math.min(2.4, Math.max(1.3, w * 0.24));

  for (let f = 0; f < floors; f++) {
    const fy = plinthH + f * flH + flH * 0.52;
    if (f === 0) {
      if (flankSpan >= 1.1) {
        const fw = Math.min(2.4, flankSpan - 0.15);
        createWindowAssembly(group, fw, flH * 0.48, -flankCenter, fy, l * 0.5 + 0.02, frameMat, glassMat, false);
        createWindowAssembly(group, fw, flH * 0.48, flankCenter, fy, l * 0.5 + 0.02, frameMat, glassMat, false);
      }
    } else {
      createWindowAssembly(group, w * 0.65, flH * 0.52, 0, fy, l * 0.5 + 0.02, frameMat, glassMat, false);
    }

    createWindowAssembly(group, sideWinW, flH * 0.48, -w * 0.5 - 0.01, fy, -l * 0.24, frameMat, glassMat, false, false, 'x');
    createWindowAssembly(group, sideWinW, flH * 0.48, -w * 0.5 - 0.01, fy, l * 0.24, frameMat, glassMat, false, false, 'x');
    createWindowAssembly(group, sideWinW, flH * 0.48, w * 0.5 + 0.01, fy, -l * 0.24, frameMat, glassMat, false, false, 'x');
    createWindowAssembly(group, sideWinW, flH * 0.48, w * 0.5 + 0.01, fy, l * 0.24, frameMat, glassMat, false, false, 'x');
    createWindowAssembly(group, backWinW, flH * 0.48, -w * 0.25, fy, -l * 0.5 - 0.01, frameMat, glassMat, false, false, 'z');
    createWindowAssembly(group, backWinW, flH * 0.48, w * 0.25, fy, -l * 0.5 - 0.01, frameMat, glassMat, false, false, 'z');
  }

  for (let f = 1; f < floors; f++) {
    const fy = plinthH + f * flH;
    const balcony = TectonicComponents.buildGlassBalconyWithPlanter(Math.min(w * 0.5, 4.0), 1.6);
    balcony.position.set(0, fy, l * 0.5 + 0.8);
    group.add(balcony);
  }

  const roofStyle = bld.roofType || item?.roofStyle || item?.defaultRoofType || 'flat_parapet';
  const overhang = bld.roofOverhang || item?.defaultOverhang || 1.2;
  const rw = w + overhang * 2;
  const rl = l + overhang * 2;
  const roofBaseY = plinthH + totalH;
  const roofGroup = new THREE.Group();

  switch (roofStyle) {
    case 'sawtooth':
      buildSawtoothRoof(roofGroup, rw, rl, roofBaseY, 1.8, 3, roofMat, glassMat);
      break;
    case 'arched_vault':
      buildArchedVaultRoof(roofGroup, rw, rl, roofBaseY, 2.2, roofMat);
      break;
    case 'shed_industrial':
      buildShedRoof(roofGroup, rw, rl, roofBaseY, 1.6, roofMat);
      break;
    case 'butterfly':
      buildButterflyRoof(roofGroup, rw, rl, roofBaseY, 1.4, roofMat);
      break;
    case 'gable':
      buildModernGableRoof(roofGroup, rw, rl, roofBaseY, 1.8, roofMat);
      break;
    case 'joglo':
      RoofMeshBuilder.buildJogloRoof(roofGroup, rw, rl, roofBaseY, roofMat);
      break;
    case 'hip':
    case 'limasan':
      buildModernHipRoof(roofGroup, rw, rl, roofBaseY, 2.0, roofMat);
      break;
    case 'flat':
    case 'flat_parapet':
    default:
      buildModernFlatRoofWithOverhang(roofGroup, rw, rl, roofBaseY, frameMat, concreteMat);
      break;
  }
  markSubPart(roofGroup, 'roof_crown');
  group.add(roofGroup);
}
