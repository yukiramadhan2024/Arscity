import * as THREE from 'three';
import { BuildingInstance } from '../PrefabTypes';
import type { BuildingCatalogItem } from '../BuildingCatalogRegistry';
import {
  addBox,
  addCylinder,
  buildHollowPerimeterShell,
  getPrefabMaterial
} from './PrefabShared';
import {
  buildModernGableRoof,
  buildModernHipRoof
} from './PrefabRoofHelpers';

// 15. TELECOM TOWER (High-rise Steel Lattice Mast, Multiple Antenna Galleries, Equipment Shelter)
export function buildTelecomTower(
  group: THREE.Group,
  bld: BuildingInstance,
  _item?: BuildingCatalogItem
): void {
  const w = bld.width;
  const l = bld.length;
  const totalH = Math.max(bld.floorHeight || 24, 20);

  const steelMat = getPrefabMaterial('frame');
  const redMat = getPrefabMaterial('plaster', '#dc2626');
  const whiteMat = getPrefabMaterial('plaster', '#f8fafc');
  const concreteMat = getPrefabMaterial('concrete');
  const plinthMat = getPrefabMaterial('stone_plinth');

  // 1. Concrete ground pad
  const plinthH = 0.5;
  addBox(group, w, plinthH, l, 0, plinthH * 0.5, 0, plinthMat);

  // 2. Equipment shelter cabin
  const shelterW = Math.min(w * 0.45, 4.5);
  const shelterL = Math.min(l * 0.45, 4.5);
  const shelterH = 3.2;
  addBox(group, shelterW, shelterH, shelterL, -w * 0.22, plinthH + shelterH * 0.5, -l * 0.22, concreteMat);

  // 3. Four corner lattice legs tapering from bottom to top
  const baseSpan = Math.min(w, l) * 0.35;
  const topSpan = baseSpan * 0.3;
  const legThick = 0.25;
  const tiers = 6;
  const tierH = totalH / tiers;

  for (let t = 0; t < tiers; t++) {
    const y0 = plinthH + t * tierH;
    const y1 = plinthH + (t + 1) * tierH;
    const r0 = baseSpan - (t / tiers) * (baseSpan - topSpan);
    const r1 = baseSpan - ((t + 1) / tiers) * (baseSpan - topSpan);
    const tierMat = t % 2 === 0 ? redMat : whiteMat;

    const corners = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1]
    ];
    for (const [cx, cz] of corners) {
      const xAvg = (cx * (r0 + r1)) * 0.5;
      const zAvg = (cz * (r0 + r1)) * 0.5;
      addBox(group, legThick, tierH, legThick, xAvg, (y0 + y1) * 0.5, zAvg, tierMat);
    }

    addBox(group, r1 * 2, 0.15, 0.15, 0, y1, -r1, steelMat);
    addBox(group, r1 * 2, 0.15, 0.15, 0, y1, r1, steelMat);
    addBox(group, 0.15, 0.15, r1 * 2, -r1, y1, 0, steelMat);
    addBox(group, 0.15, 0.15, r1 * 2, r1, y1, 0, steelMat);

    addBox(group, r1 * 2.2, 0.1, 0.1, 0, (y0 + y1) * 0.5, -r0, steelMat, 0, 0, 0.55);
    addBox(group, r1 * 2.2, 0.1, 0.1, 0, (y0 + y1) * 0.5, r0, steelMat, 0, 0, -0.55);
  }

  // 4. Upper platform & antenna gallery
  const platY = plinthH + totalH * 0.82;
  addBox(group, topSpan * 3.0, 0.2, topSpan * 3.0, 0, platY, 0, steelMat);
  addBox(group, topSpan * 3.0, 1.1, 0.08, 0, platY + 0.6, -topSpan * 1.5, steelMat);
  addBox(group, topSpan * 3.0, 1.1, 0.08, 0, platY + 0.6, topSpan * 1.5, steelMat);

  // 5. Directional sector panel antennas
  for (const [ax, az] of [[0, -topSpan * 1.55], [0, topSpan * 1.55], [-topSpan * 1.55, 0], [topSpan * 1.55, 0]]) {
    addBox(group, 0.4, 2.2, 0.2, ax, platY + 1.2, az, whiteMat);
  }

  // 6. Microwave dish antennas
  addCylinder(group, 0.7, 0.7, 0.35, -topSpan * 1.3, platY + 2.0, 0, whiteMat);
  addCylinder(group, 0.6, 0.6, 0.35, topSpan * 1.3, platY + 1.2, 0, whiteMat);

  // 7. Lightning arrestor mast at apex
  const mastH = 4.5;
  const mastY = plinthH + totalH;
  addCylinder(group, 0.08, 0.12, mastH, 0, mastY + mastH * 0.5, 0, steelMat);
  addBox(group, 0.35, 0.35, 0.35, 0, mastY + mastH - 0.2, 0, redMat);
}

// 16. MONUMENT OBELISK (Stepped Terraced Base, Central Tapering Shaft, Golden Pinnacle)
export function buildMonumentObelisk(
  group: THREE.Group,
  bld: BuildingInstance,
  _item?: BuildingCatalogItem
): void {
  const w = bld.width;
  const l = bld.length;
  const totalH = Math.max(bld.floorHeight || 18, 14);

  const stoneMat = getPrefabMaterial('stone');
  const plinthMat = getPrefabMaterial('stone_plinth');
  const goldMat = getPrefabMaterial('plaster', '#eab308');
  const waterMat = getPrefabMaterial('concrete', '#0284c7');
  const accentMat = getPrefabMaterial('plaster', '#0f172a');

  const baseRadius = Math.min(w, l) * 0.45;
  addCylinder(group, baseRadius, baseRadius + 0.5, 0.4, 0, 0.2, 0, plinthMat);
  addCylinder(group, baseRadius - 0.4, baseRadius - 0.4, 0.25, 0, 0.35, 0, waterMat);

  addBox(group, w * 0.55, 0.6, l * 0.55, 0, 0.7, 0, stoneMat);
  addBox(group, w * 0.42, 0.8, l * 0.42, 0, 1.4, 0, accentMat);
  addBox(group, w * 0.32, 1.2, l * 0.32, 0, 2.4, 0, stoneMat);

  const shaftBaseY = 3.0;
  const shaftH = totalH - 5.5;
  const shaftW0 = Math.min(w, l) * 0.18;
  const shaftW1 = shaftW0 * 0.55;

  const segs = 5;
  const segH = shaftH / segs;
  for (let s = 0; s < segs; s++) {
    const sw = shaftW0 - (s / segs) * (shaftW0 - shaftW1);
    const sy = shaftBaseY + s * segH + segH * 0.5;
    addBox(group, sw, segH, sw, 0, sy, 0, stoneMat);
    if (s > 0) {
      addBox(group, sw + 0.1, 0.15, sw + 0.1, 0, shaftBaseY + s * segH, 0, accentMat);
    }
  }

  const apexBaseY = shaftBaseY + shaftH;
  addBox(group, shaftW1 * 1.2, 0.3, shaftW1 * 1.2, 0, apexBaseY + 0.15, 0, accentMat);
  addCylinder(group, 0.05, shaftW1 * 0.6, 2.5, 0, apexBaseY + 1.55, 0, goldMat);
  addBox(group, 0.5, 0.5, 0.5, 0, apexBaseY + 2.8, 0, goldMat);
}

// 17. STADIUM ARENA (Tiered Seating Bowl, Green Pitch, Aerodynamic Roofs, Floodlight Pylons)
export function buildStadiumArena(
  group: THREE.Group,
  bld: BuildingInstance,
  _item?: BuildingCatalogItem
): void {
  const w = bld.width;
  const l = bld.length;
  const totalH = Math.max((bld.floorCount || 3) * (bld.floorHeight || 4.5), 14);

  const concreteMat = getPrefabMaterial('concrete');
  const plinthMat = getPrefabMaterial('stone_plinth');
  const frameMat = getPrefabMaterial('frame');
  const roofMat = getPrefabMaterial('zinc_roof');
  const grassMat = getPrefabMaterial('concrete', '#15803d');
  const trackMat = getPrefabMaterial('plaster', '#b91c1c');

  const plinthH = 0.5;
  addBox(group, w + 1.0, plinthH, l + 1.0, 0, plinthH * 0.5, 0, plinthMat);

  const fieldW = w * 0.65;
  const fieldL = l * 0.70;
  addBox(group, fieldW + 3.0, 0.08, fieldL + 3.0, 0, plinthH + 0.04, 0, trackMat);
  addBox(group, fieldW, 0.1, fieldL, 0, plinthH + 0.06, 0, grassMat);

  const tiers = 4;
  const stepH = (totalH * 0.5) / tiers;
  for (let t = 0; t < tiers; t++) {
    const stepY = plinthH + (t + 1) * stepH;
    const ringW = fieldW + 3.0 + (t + 1) * 2.2;
    const ringL = fieldL + 3.0 + (t + 1) * 2.2;
    addBox(group, ringW, stepH, 2.0, 0, stepY - stepH * 0.5, -ringL * 0.5, concreteMat);
    addBox(group, ringW, stepH, 2.0, 0, stepY - stepH * 0.5, ringL * 0.5, concreteMat);
    addBox(group, 2.0, stepH, ringL, -ringW * 0.5, stepY - stepH * 0.5, 0, concreteMat);
    addBox(group, 2.0, stepH, ringL, ringW * 0.5, stepY - stepH * 0.5, 0, concreteMat);
  }

  const extW = w * 0.98;
  const extL = l * 0.98;
  addBox(group, extW, totalH * 0.65, 1.2, 0, plinthH + totalH * 0.325, -extL * 0.5, concreteMat);
  addBox(group, extW, totalH * 0.65, 1.2, 0, plinthH + totalH * 0.325, extL * 0.5, concreteMat);
  addBox(group, 1.2, totalH * 0.65, extL, -extW * 0.5, plinthH + totalH * 0.325, 0, concreteMat);
  addBox(group, 1.2, totalH * 0.65, extL, extW * 0.5, plinthH + totalH * 0.325, 0, concreteMat);

  const canopyW = w * 0.28;
  const canopyL = l * 0.92;
  const canopyY = plinthH + totalH * 0.85;
  addBox(group, canopyW, 0.3, canopyL, -w * 0.32, canopyY, 0, roofMat, 0, 0, -0.15);
  addBox(group, canopyW, 0.3, canopyL, w * 0.32, canopyY, 0, roofMat, 0, 0, 0.15);

  const lightH = totalH * 1.35;
  for (const [lx, lz] of [[-w * 0.46, -l * 0.46], [w * 0.46, -l * 0.46], [-w * 0.46, l * 0.46], [w * 0.46, l * 0.46]]) {
    addCylinder(group, 0.3, 0.55, lightH, lx, lightH * 0.5, lz, frameMat);
    addBox(group, 2.4, 1.6, 0.6, lx, lightH, lz, frameMat);
    addBox(group, 2.2, 1.4, 0.1, lx, lightH, lz + 0.3, getPrefabMaterial('warm_light'));
  }
}

// 18. BRIDGE GIRDER (Massive Abutments, Concrete Piers, Steel Girders, Asphalt Deck, Railings)
export function buildBridgeGirder(
  group: THREE.Group,
  bld: BuildingInstance,
  _item?: BuildingCatalogItem
): void {
  const w = bld.width;
  const l = bld.length;
  const h = Math.max(bld.floorHeight || 5.2, 4.5);

  const concreteMat = getPrefabMaterial('concrete');
  const steelMat = getPrefabMaterial('dark_ibeam');
  const roadMat = getPrefabMaterial('concrete', '#1e293b');
  const lineMat = getPrefabMaterial('plaster', '#f8fafc');

  const abutmentW = w * 0.95;
  const abutmentL = 3.5;
  addBox(group, abutmentW, h, abutmentL, 0, h * 0.5, -l * 0.5 + abutmentL * 0.5, concreteMat);
  addBox(group, abutmentW, h, abutmentL, 0, h * 0.5, l * 0.5 - abutmentL * 0.5, concreteMat);

  const pierH = h * 0.75;
  addCylinder(group, 0.8, 1.1, pierH, -w * 0.25, pierH * 0.5, 0, concreteMat);
  addCylinder(group, 0.8, 1.1, pierH, w * 0.25, pierH * 0.5, 0, concreteMat);
  addBox(group, w * 0.75, 0.6, 2.0, 0, pierH + 0.3, 0, concreteMat);

  const girderSpan = l - 1.0;
  const girderY = h - 0.5;
  for (const gx of [-w * 0.35, -w * 0.12, w * 0.12, w * 0.35]) {
    addBox(group, 0.35, 0.7, girderSpan, gx, girderY, 0, steelMat);
  }

  addBox(group, w, 0.35, l, 0, h + 0.175, 0, concreteMat);
  addBox(group, w * 0.75, 0.04, l, 0, h + 0.37, 0, roadMat);
  addBox(group, 0.18, 0.05, l * 0.9, 0, h + 0.38, 0, lineMat);

  const walkW = (w - w * 0.75) * 0.5;
  addBox(group, walkW, 0.15, l, -w * 0.5 + walkW * 0.5, h + 0.42, 0, concreteMat);
  addBox(group, walkW, 0.15, l, w * 0.5 - walkW * 0.5, h + 0.42, 0, concreteMat);

  addBox(group, 0.12, 1.0, l, -w * 0.5 + 0.06, h + 0.9, 0, steelMat);
  addBox(group, 0.12, 1.0, l, w * 0.5 - 0.06, h + 0.9, 0, steelMat);
}

// 19. FLYOVER VIADUCT (Hammerhead Piers, Box Girder Superstructure, Asphalt Roadway)
export function buildFlyoverViaduct(
  group: THREE.Group,
  bld: BuildingInstance,
  _item?: BuildingCatalogItem
): void {
  const w = bld.width;
  const l = bld.length;
  const h = Math.max((bld.floorCount || 2) * (bld.floorHeight || 4.5), 8.0);

  const concreteMat = getPrefabMaterial('concrete');
  const roadMat = getPrefabMaterial('concrete', '#1e293b');
  const barrierMat = getPrefabMaterial('concrete', '#64748b');
  const lineMat = getPrefabMaterial('plaster', '#eab308');

  const pierH = h - 1.2;
  const pierZOffsets = [-l * 0.32, 0, l * 0.32];
  for (const pz of pierZOffsets) {
    addCylinder(group, 0.9, 1.1, pierH, 0, pierH * 0.5, pz, concreteMat);
    addBox(group, w * 0.75, 1.2, 2.4, 0, pierH + 0.6, pz, concreteMat);
  }

  const girderH = 1.6;
  const girderY = h + girderH * 0.5;
  addBox(group, w * 0.72, girderH, l, 0, girderY, 0, concreteMat);

  addBox(group, w, 0.35, l, 0, h + girderH + 0.175, 0, concreteMat);
  addBox(group, w * 0.92, 0.05, l, 0, h + girderH + 0.375, 0, roadMat);

  addBox(group, 0.45, 0.75, l, 0, h + girderH + 0.75, 0, barrierMat);
  addBox(group, 0.15, 0.06, l * 0.9, -w * 0.22, h + girderH + 0.38, 0, lineMat);
  addBox(group, 0.15, 0.06, l * 0.9, w * 0.22, h + girderH + 0.38, 0, lineMat);

  addBox(group, 0.25, 0.9, l, -w * 0.5 + 0.125, h + girderH + 0.8, 0, barrierMat);
  addBox(group, 0.25, 0.9, l, w * 0.5 - 0.125, h + girderH + 0.8, 0, barrierMat);
}

// 20. SUBSTATION POWER (Transformer Bays, Radiator Fins, Bushings, Control House, Solar/Bio Unit)
export function buildSubstationPower(
  group: THREE.Group,
  bld: BuildingInstance,
  _item?: BuildingCatalogItem
): void {
  const w = bld.width;
  const l = bld.length;
  const h = Math.max(bld.floorHeight || 4.5, 4.0);

  const concreteMat = getPrefabMaterial('concrete');
  const steelMat = getPrefabMaterial('frame');
  const metalMat = getPrefabMaterial('metal_panel');
  const ceramicMat = getPrefabMaterial('plaster', '#9a3412');
  const plinthMat = getPrefabMaterial('stone_plinth');
  const solarMat = getPrefabMaterial('glass', '#0f172a');

  const plinthH = 0.4;
  addBox(group, w, plinthH, l, 0, plinthH * 0.5, 0, plinthMat);

  const ctrlW = w * 0.38;
  const ctrlL = l * 0.42;
  const ctrlH = h;
  addBox(group, ctrlW, ctrlH, ctrlL, -w * 0.26, plinthH + ctrlH * 0.5, -l * 0.24, concreteMat);
  addBox(group, ctrlW * 0.5, 2.2, 0.1, -w * 0.26, plinthH + 1.1, -l * 0.24 + ctrlL * 0.5 + 0.05, steelMat);

  const transW = 3.6;
  const transL = 3.2;
  const transH = 2.8;
  for (const tx of [w * 0.12, w * 0.35]) {
    const ty = plinthH + transH * 0.5;
    addBox(group, transW, transH, transL, tx, ty, -l * 0.15, metalMat);
    addBox(group, transW + 0.4, transH * 0.75, 0.3, tx, ty, -l * 0.15 + transL * 0.5 + 0.15, steelMat);
    addBox(group, transW + 0.4, transH * 0.75, 0.3, tx, ty, -l * 0.15 - transL * 0.5 - 0.15, steelMat);
    for (const bx of [-1.0, 0, 1.0]) {
      addCylinder(group, 0.12, 0.18, 1.4, tx + bx, plinthH + transH + 0.7, -l * 0.15, ceramicMat);
    }
  }

  const gantryH = h * 1.5;
  addCylinder(group, 0.15, 0.2, gantryH, w * 0.05, gantryH * 0.5, l * 0.25, steelMat);
  addCylinder(group, 0.15, 0.2, gantryH, w * 0.42, gantryH * 0.5, l * 0.25, steelMat);
  addBox(group, w * 0.45, 0.3, 0.3, w * 0.235, gantryH, l * 0.25, steelMat);

  const pvW = w * 0.45;
  const pvL = l * 0.35;
  addBox(group, pvW, 0.15, pvL, -w * 0.22, plinthH + 1.2, l * 0.25, solarMat, -0.25, 0, 0);
}

// 21. WATER CLARIFIER (Circular Clarifier Tanks, Scraper Bridges, Filtration House)
export function buildWaterClarifier(
  group: THREE.Group,
  bld: BuildingInstance,
  _item?: BuildingCatalogItem
): void {
  const w = bld.width;
  const l = bld.length;
  const h = Math.max(bld.floorHeight || 4.8, 4.0);

  const concreteMat = getPrefabMaterial('concrete');
  const plinthMat = getPrefabMaterial('stone_plinth');
  const waterMat = getPrefabMaterial('concrete', '#0284c7');
  const steelMat = getPrefabMaterial('frame');

  const plinthH = 0.4;
  addBox(group, w, plinthH, l, 0, plinthH * 0.5, 0, plinthMat);

  const tankRadius = Math.min(w * 0.32, l * 0.36);
  const tankWallH = 2.4;
  const tankY = plinthH + tankWallH * 0.5;
  const tankOffsets = [-w * 0.22, w * 0.22];

  for (const tx of tankOffsets) {
    addCylinder(group, tankRadius, tankRadius, tankWallH, tx, tankY, -l * 0.08, concreteMat);
    addCylinder(group, tankRadius - 0.35, tankRadius - 0.35, 0.1, tx, tankY + tankWallH * 0.35, -l * 0.08, waterMat);
    addCylinder(group, 0.6, 0.6, tankWallH + 0.6, tx, tankY + 0.3, -l * 0.08, steelMat);
    addBox(group, tankRadius * 2.1, 0.3, 0.45, tx, plinthH + tankWallH + 0.2, -l * 0.08, steelMat);
  }

  const houseW = w * 0.65;
  const houseL = l * 0.28;
  const houseH = h;
  const houseZ = l * 0.32;
  addBox(group, houseW, houseH, houseL, 0, plinthH + houseH * 0.5, houseZ, concreteMat);

  addBox(group, w * 0.5, 0.25, 0.6, 0, plinthH + tankWallH, -l * 0.08, steelMat);
}

// 22. SACRED TEMPLE (Candi Bentar Gateway, Multi-Tiered Meru Roofs, Padmasana Shrines)
export function buildSacredTemple(
  group: THREE.Group,
  bld: BuildingInstance,
  _item?: BuildingCatalogItem
): void {
  const w = bld.width;
  const l = bld.length;
  const totalH = Math.max(bld.floorHeight || 6.8, 5.0);

  const brickMat = getPrefabMaterial('brick', '#b45309');
  const stoneMat = getPrefabMaterial('stone_plinth');
  const teakMat = getPrefabMaterial('carved_teak');
  const roofMat = getPrefabMaterial('wood_shingle');
  const goldMat = getPrefabMaterial('plaster', '#eab308');

  const plinthH = 0.6;
  addBox(group, w, plinthH, l, 0, plinthH * 0.5, 0, stoneMat);

  const gateW = 2.0;
  const gateH = totalH * 0.85;
  const gateZ = l * 0.5 - 1.2;
  const gap = 2.2;
  addBox(group, gateW, gateH * 0.6, 1.4, -gap * 0.5 - gateW * 0.5, plinthH + gateH * 0.3, gateZ, brickMat);
  addBox(group, gateW * 0.75, gateH * 0.4, 1.2, -gap * 0.5 - gateW * 0.5, plinthH + gateH * 0.8, gateZ, brickMat);
  addBox(group, gateW, gateH * 0.6, 1.4, gap * 0.5 + gateW * 0.5, plinthH + gateH * 0.3, gateZ, brickMat);
  addBox(group, gateW * 0.75, gateH * 0.4, 1.2, gap * 0.5 + gateW * 0.5, plinthH + gateH * 0.8, gateZ, brickMat);

  const meruBaseW = Math.min(w * 0.35, 5.0);
  const meruBaseL = Math.min(l * 0.35, 5.0);
  const meruBaseZ = -l * 0.22;
  addBox(group, meruBaseW, 2.0, meruBaseL, 0, plinthH + 1.0, meruBaseZ, teakMat);

  const tiers = 5;
  const meruRoofH = totalH - 2.0;
  const stepH = meruRoofH / tiers;
  for (let t = 0; t < tiers; t++) {
    const tw = meruBaseW * (1.3 - (t / tiers) * 0.8);
    const tl = meruBaseL * (1.3 - (t / tiers) * 0.8);
    const ty = plinthH + 2.0 + t * stepH;
    addBox(group, tw, stepH * 0.75, tl, 0, ty + stepH * 0.375, meruBaseZ, roofMat);
  }
  addCylinder(group, 0.05, 0.2, 0.8, 0, plinthH + 2.0 + meruRoofH + 0.4, meruBaseZ, goldMat);

  for (const sx of [-w * 0.28, w * 0.28]) {
    addBox(group, 1.4, 2.5, 1.4, sx, plinthH + 1.25, -l * 0.15, stoneMat);
    addBox(group, 1.1, 0.8, 1.1, sx, plinthH + 2.9, -l * 0.15, goldMat);
  }
}

// 23. CATHEDRAL CHURCH (High Gothic Nave, Tall Bell Tower, Lancet Windows, Cross Apex)
export function buildCathedralChurch(
  group: THREE.Group,
  bld: BuildingInstance,
  _item?: BuildingCatalogItem
): void {
  const w = bld.width;
  const l = bld.length;
  const naveH = Math.max(bld.floorHeight || 7.5, 6.0);

  const stoneMat = getPrefabMaterial('stone');
  const plinthMat = getPrefabMaterial('stone_plinth');
  const slateMat = getPrefabMaterial('slate_tile');
  const glassMat = getPrefabMaterial('glass', '#0284c7');
  const frameMat = getPrefabMaterial('frame');

  const plinthH = 0.5;
  addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, plinthMat);

  const naveW = w * 0.62;
  const naveL = l * 0.72;
  const naveZ = -l * 0.08;
  const naveGroup = new THREE.Group();
  const naveFloors = Math.max(2, bld.floorCount || 2);
  buildHollowPerimeterShell(naveGroup, naveW, naveH, naveL, plinthH, stoneMat, true, 3.0, 3.2, naveFloors, naveH / naveFloors);
  buildModernGableRoof(naveGroup, naveW + 1.2, naveL + 1.0, plinthH + naveH, 3.2, slateMat, true);
  naveGroup.position.set(0, 0, naveZ);
  group.add(naveGroup);

  const bays = 4;
  const bayStep = naveL / bays;
  for (let b = 0; b <= bays; b++) {
    const bz = naveZ - naveL * 0.5 + b * bayStep;
    addBox(group, 0.6, naveH * 0.9, 0.6, -naveW * 0.5 - 0.3, plinthH + naveH * 0.45, bz, stoneMat);
    addBox(group, 0.6, naveH * 0.9, 0.6, naveW * 0.5 + 0.3, plinthH + naveH * 0.45, bz, stoneMat);
    if (b < bays) {
      const winZ = bz + bayStep * 0.5;
      addBox(group, 0.08, naveH * 0.5, 1.2, -naveW * 0.5 - 0.05, plinthH + naveH * 0.5, winZ, glassMat);
      addBox(group, 0.08, naveH * 0.5, 1.2, naveW * 0.5 + 0.05, plinthH + naveH * 0.5, winZ, glassMat);
    }
  }

  const towerW = Math.min(w * 0.32, 6.0);
  const towerL = Math.min(l * 0.25, 6.0);
  const towerH = naveH * 1.85;
  const towerZ = l * 0.5 - towerL * 0.5;
  addBox(group, towerW, towerH, towerL, 0, plinthH + towerH * 0.5, towerZ, stoneMat);

  const spireH = 5.5;
  const spireBaseY = plinthH + towerH;
  addCylinder(group, 0.1, towerW * 0.55, spireH, 0, spireBaseY + spireH * 0.5, towerZ, slateMat);

  const crossY = spireBaseY + spireH + 0.6;
  addBox(group, 0.12, 1.4, 0.12, 0, crossY, towerZ, frameMat);
  addBox(group, 0.8, 0.12, 0.12, 0, crossY + 0.2, towerZ, frameMat);
}

// 24. VIHARA PAGODA (Multi-tier Pagoda, Sweeping Flared Roofs, Crimson Columns, Stupa)
export function buildViharaPagoda(
  group: THREE.Group,
  bld: BuildingInstance,
  _item?: BuildingCatalogItem
): void {
  const w = bld.width;
  const l = bld.length;
  const totalH = Math.max((bld.floorCount || 2) * (bld.floorHeight || 5.5), 9.0);

  const stoneMat = getPrefabMaterial('stone_plinth');
  const yellowMat = getPrefabMaterial('plaster', '#fef08a');
  const redMat = getPrefabMaterial('plaster', '#b91c1c');
  const roofMat = getPrefabMaterial('clay_tile');
  const goldMat = getPrefabMaterial('plaster', '#eab308');

  const plinthH = 0.6;
  addBox(group, w, plinthH, l, 0, plinthH * 0.5, 0, stoneMat);

  const tiers = 3;
  const tierH = totalH / tiers;
  for (let t = 0; t < tiers; t++) {
    const scale = 1.0 - t * 0.22;
    const tw = w * 0.75 * scale;
    const tl = l * 0.75 * scale;
    const ty = plinthH + t * tierH;

    const tierGroup = new THREE.Group();
    buildHollowPerimeterShell(tierGroup, tw, tierH * 0.65, tl, ty, yellowMat, t === 0, Math.min(2.6, tw * 0.35), Math.min(2.5, tierH * 0.58), 1, tierH * 0.65);
    group.add(tierGroup);

    for (const [cx, cz] of [[-tw * 0.5, -tl * 0.5], [tw * 0.5, -tl * 0.5], [-tw * 0.5, tl * 0.5], [tw * 0.5, tl * 0.5]]) {
      addCylinder(group, 0.18, 0.22, tierH * 0.7, cx, ty + tierH * 0.35, cz, redMat);
    }

    const rw = tw + 1.8;
    const rl = tl + 1.8;
    buildModernHipRoof(group, rw, rl, ty + tierH * 0.65, 1.4, roofMat, t < tiers - 1);
  }

  const apexY = plinthH + totalH + 0.8;
  addCylinder(group, 0.08, 0.45, 2.0, 0, apexY + 1.0, 0, goldMat);
  addBox(group, 0.4, 0.4, 0.4, 0, apexY + 2.2, 0, goldMat);
}

// 25. KLENTENG TRADITIONAL (Swallowtail Yanwei Roofs, Dragon Ridges, Red Colonnade, Lanterns)
export function buildKlentengTraditional(
  group: THREE.Group,
  bld: BuildingInstance,
  _item?: BuildingCatalogItem
): void {
  const w = bld.width;
  const l = bld.length;
  const h = Math.max(bld.floorHeight || 5.8, 5.0);

  const plinthMat = getPrefabMaterial('stone_plinth');
  const redMat = getPrefabMaterial('plaster', '#b91c1c');
  const goldMat = getPrefabMaterial('plaster', '#eab308');
  const roofMat = getPrefabMaterial('clay_tile');

  const plinthH = 0.55;
  addBox(group, w, plinthH, l, 0, plinthH * 0.5, 0, plinthMat);

  const hallW = w * 0.78;
  const hallL = l * 0.72;
  const hallZ = -l * 0.06;
  const hallGroup = new THREE.Group();
  const hallFloors = Math.max(1, bld.floorCount || 1);
  buildHollowPerimeterShell(hallGroup, hallW, h, hallL, plinthH, redMat, true, 2.8, 3.2, hallFloors, h / hallFloors);
  const rw = hallW + 2.4;
  const rl = hallL + 2.2;
  buildModernHipRoof(hallGroup, rw, rl, plinthH + h, 2.2, roofMat);
  hallGroup.position.set(0, 0, hallZ);
  group.add(hallGroup);

  const porchZ = l * 0.5 - 1.2;
  for (const px of [-hallW * 0.4, -hallW * 0.14, hallW * 0.14, hallW * 0.4]) {
    addCylinder(group, 0.35, 0.42, 0.4, px, plinthH + 0.2, porchZ, plinthMat);
    addCylinder(group, 0.22, 0.25, h - 0.4, px, plinthH + 0.4 + (h - 0.4) * 0.5, porchZ, redMat);
    addBox(group, 0.6, 0.25, 0.6, px, plinthH + h - 0.12, porchZ, goldMat);
  }

  const ridgeY = plinthH + h + 2.2;
  addBox(group, rw * 0.7, 0.35, 0.3, 0, ridgeY, hallZ, goldMat);
  addBox(group, 0.35, 0.8, 0.3, -rw * 0.35, ridgeY + 0.35, hallZ, goldMat, 0, 0, 0.4);
  addBox(group, 0.35, 0.8, 0.3, rw * 0.35, ridgeY + 0.35, hallZ, goldMat, 0, 0, -0.4);
  addCylinder(group, 0.25, 0.25, 0.5, 0, ridgeY + 0.45, hallZ, redMat);

  for (const lx of [-hallW * 0.27, hallW * 0.27]) {
    addCylinder(group, 0.3, 0.25, 0.6, lx, plinthH + h - 0.8, porchZ, redMat);
    addBox(group, 0.1, 0.2, 0.1, lx, plinthH + h - 1.2, porchZ, goldMat);
  }
}
