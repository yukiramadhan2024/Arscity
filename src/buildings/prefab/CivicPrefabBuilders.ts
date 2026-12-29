import * as THREE from 'three';
import { BuildingInstance } from '../PrefabTypes';
import { MaterialLibrary } from '../../materials/MaterialLibrary';
import { TectonicComponents } from '../TectonicComponents';
import {
  addBox,
  addCylinder,
  buildHollowPerimeterShell,
  getPrefabMaterial
} from './PrefabShared';
import {
  buildModernFlatRoofWithOverhang,
  buildModernGableRoof,
  buildModernHipRoof
} from './PrefabRoofHelpers';

// ==========================================================================
// 9. MASJID TROPIS (Contemporary Tropical Mosque)
// Perforated breeze-block screens, colonnade, ribbed emerald & brass dome
// ==========================================================================
export function buildModernMosque(group: THREE.Group, bld: BuildingInstance): void {
  const w = bld.width;
  const l = bld.length;
  const h = bld.floorHeight || 5.5;
  const plinthH = 0.4;

  const plasterMat = getPrefabMaterial('plaster', '#ffffff');
  const plinthMat = getPrefabMaterial('stone_plinth');

  addBox(group, w + 1.4, plinthH, l + 1.4, 0, plinthH * 0.5, 0, plinthMat);

  // Main Prayer Hall: Hollow Walkable Shell with 4.5m Grand Open Entrance Portal
  const hallW = w * 0.82;
  const hallL = l * 0.82;
  buildHollowPerimeterShell(group, hallW, h, hallL, plinthH, plasterMat, true, 4.5, 4.2, 1, h);

  // Perimeter Shade Colonnade (slender square columns with architrave)
  const colSpacing = 3.5;
  const halfW = w * 0.48;
  const halfL = l * 0.48;
  for (let x = -halfW; x <= halfW; x += colSpacing) {
    addCylinder(group, 0.16, 0.16, h, x, plinthH + h * 0.5, halfL, plasterMat);
    addCylinder(group, 0.16, 0.16, h, x, plinthH + h * 0.5, -halfL, plasterMat);
  }

  // Deep shade roof overhang above colonnade with warm wood soffit
  addBox(group, w + 0.8, 0.3, l + 0.8, 0, plinthH + h + 0.15, 0, plasterMat);

  // Perforated breeze-block / roster walls on sides for sacred daylight filtration (proud of +/-hallW * 0.5)
  const rosterLeft = TectonicComponents.buildPerforatedRosterWall(hallL * 0.6, h * 0.65);
  rosterLeft.rotation.y = Math.PI * 0.5;
  rosterLeft.position.set(-hallW * 0.5 - 0.18, plinthH + h * 0.18, 0);
  group.add(rosterLeft);

  const rosterRight = TectonicComponents.buildPerforatedRosterWall(hallL * 0.6, h * 0.65);
  rosterRight.rotation.y = -Math.PI * 0.5;
  rosterRight.position.set(hallW * 0.5 + 0.18, plinthH + h * 0.18, 0);
  group.add(rosterRight);

  // Grand Entrance Canopy
  const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(5.2, 2.8, 0.25);
  canopy.position.set(0, plinthH + 4.2, hallL * 0.5 + 1.4);
  group.add(canopy);

  // Soaring Modern Emerald & Brass Ribbed Dome (Pooled)
  const domeR = Math.min(w, l) * 0.35;
  const domeMat = MaterialLibrary.getInstance().getPooledStandardMaterial(
    'prefab_mosque_emerald_dome',
    () =>
      new THREE.MeshStandardMaterial({
        color: 0x059669, // Emerald green
        roughness: 0.25,
        metalness: 0.55
      })
  );
  const domeGeom = new THREE.SphereGeometry(domeR, 32, 24, 0, Math.PI * 2, 0, Math.PI * 0.5);
  domeGeom.translate(0, plinthH + h + 0.3, 0);
  const domeMesh = new THREE.Mesh(domeGeom, domeMat);
  domeMesh.castShadow = true;
  group.add(domeMesh);

  // Crescent Brass Finial
  addCylinder(group, 0.06, 0.06, 1.8, 0, plinthH + h + 0.3 + domeR + 0.9, 0, getPrefabMaterial('plaster', '#fbbf24'));
}

// ==========================================================================
// 10. SEKOLAH DASAR (Modern Tropical Campus)
// Single-loaded open breezeway corridors, sun louvers, cheerful architectural accents
// ==========================================================================
export function buildModernSchool(group: THREE.Group, bld: BuildingInstance): void {
  const w = bld.width;
  const l = bld.length;
  const flH = bld.floorHeight || 4.2;
  const totalH = flH * 2;
  const plinthH = 0.35;

  const plasterMat = getPrefabMaterial('plaster', '#ffffff');
  const concreteMat = getPrefabMaterial('concrete_board');
  const zincRoofMat = getPrefabMaterial('zinc_roof');
  const frameMat = getPrefabMaterial('frame');

  addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, concreteMat);

  // Classroom Wings: Hollow Walkable Shell with Open Portal
  buildHollowPerimeterShell(group, w * 0.75, totalH, l, plinthH, plasterMat, true, 3.6, 3.6, 2, flH);

  // Open Breezeway Corridors with Slender Pillars
  const colSpacing = 4.0;
  for (let z = -l * 0.45; z <= l * 0.45; z += colSpacing) {
    addCylinder(group, 0.14, 0.14, totalH, w * 0.42, plinthH + totalH * 0.5, z, frameMat);
  }
  // Floor 2 open corridor slab (inset in length so it doesn't sit coplanar at +/-l/2)
  addBox(group, w * 0.35, 0.25, Math.max(0.5, l - 0.36), w * 0.32, plinthH + flH + 0.125, 0, concreteMat);
  addBox(group, 0.05, 1.1, l, w * 0.45, plinthH + flH + 0.75, 0, frameMat);

  // Sun Louvers on Classrooms (projected outward on -X facade)
  const louverScreen = TectonicComponents.buildTimberLouverScreen(l * 0.7, flH * 0.6, 12, 30);
  louverScreen.rotation.y = -Math.PI * 0.5;
  louverScreen.position.set(-w * 0.375 - 0.02, plinthH + flH + flH * 0.2, 0);
  group.add(louverScreen);

  // Wide Overhanging Eaves Roof
  const rw = w + 1.8;
  const rl = l + 1.8;
  buildModernGableRoof(group, rw, rl, plinthH + totalH, 1.8, zincRoofMat);
}

// ==========================================================================
// 11. PUSKESMAS (Modern Healthcare Center)
// Emergency drop-off portico, clean hygienic white & sage massing, ribbon windows
// ==========================================================================
export function buildModernPuskesmas(group: THREE.Group, bld: BuildingInstance): void {
  const w = bld.width;
  const l = bld.length;
  const flH = bld.floorHeight || 4.5;
  const totalH = flH * 2;
  const plinthH = 0.35;

  const whiteMat = getPrefabMaterial('plaster', '#ffffff');
  const sageMat = getPrefabMaterial('plaster', '#d1fae5'); // Calm hygienic sage green
  const concreteMat = getPrefabMaterial('concrete_board');
  const frameMat = getPrefabMaterial('frame');

  addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, concreteMat);

  // Main Medical Clinic: Hollow Walkable Shell with 4.0m Open Entrance Portal
  buildHollowPerimeterShell(group, w, totalH, l, plinthH, whiteMat, true, 4.0, 4.0, 2, flH);

  // Sage Green Accent Block
  addBox(group, w * 0.45, totalH * 0.95, 0.25, -w * 0.25, plinthH + totalH * 0.475, l * 0.5 + 0.1, sageMat);

  // Covered Ambulance / Drop-Off Portico with Warm Wood Soffit & LED Lighting
  const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(5.5, 3.8, 0.25);
  canopy.position.set(w * 0.15, plinthH + 3.8, l * 0.5 + 1.9);
  group.add(canopy);

  // Column support for portico
  addCylinder(group, 0.14, 0.14, 3.8, w * 0.15 + 2.4, plinthH + 1.9, l * 0.5 + 3.6, frameMat);
  addCylinder(group, 0.14, 0.14, 3.8, w * 0.15 - 2.4, plinthH + 1.9, l * 0.5 + 3.6, frameMat);

  // Ribbon Curtain Wall
  const ribbonWall = TectonicComponents.buildMullionCurtainWall(w * 0.75, flH * 0.6, 4, 1, 0.08);
  ribbonWall.position.set(0, plinthH + flH + flH * 0.2, l * 0.5 + 0.02);
  group.add(ribbonWall);

  buildModernFlatRoofWithOverhang(group, w + 0.6, l + 0.6, plinthH + totalH, frameMat, concreteMat);
}

// ==========================================================================
// 12. BALAI WARGA (Modern Open Pavilion / Pendopo)
// Lofty open-air design, timber structural trusses, stone plinth
// ==========================================================================
export function buildModernCommunityHall(group: THREE.Group, bld: BuildingInstance): void {
  const w = bld.width;
  const l = bld.length;
  const h = bld.floorHeight;

  const teakMat = getPrefabMaterial('wood_slat');
  const plinthMat = getPrefabMaterial('stone_plinth');
  const roofMat = getPrefabMaterial('zinc_roof');

  // Raised Stone Plinth with perimeter steps
  addBox(group, w + 1.4, 0.4, l + 1.4, 0, 0.2, 0, plinthMat);

  // Open Perimeter Columns
  const spacingW = w * 0.45;
  const spacingL = l * 0.45;
  const colCoords = [
    [-spacingW, -spacingL], [0, -spacingL], [spacingW, -spacingL],
    [-spacingW, spacingL], [0, spacingL], [spacingW, spacingL],
    [-spacingW, 0], [spacingW, 0]
  ];
  for (const [cx, cz] of colCoords) {
    addCylinder(group, 0.16, 0.16, h, cx, 0.4 + h * 0.5, cz, teakMat);
  }

  // Exposed Wooden Structural Trusses under roof
  for (let z = -l * 0.35; z <= l * 0.35; z += 3.0) {
    addBox(group, w * 0.85, 0.18, 0.12, 0, 0.4 + h - 0.1, z, teakMat);
  }

  // Lofty Modern Tropical Hip Roof
  const rw = w + 2.2;
  const rl = l + 2.2;
  buildModernHipRoof(group, rw, rl, 0.4 + h, 2.2, roofMat);
}
