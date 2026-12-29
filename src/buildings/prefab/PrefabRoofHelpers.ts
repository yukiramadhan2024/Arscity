import * as THREE from 'three';
import { RoofMeshBuilder } from '../builders/RoofMeshBuilder';

/**
 * Modern Clean Flat Roof with Deep Cantilevered Overhang & Fascia Band
 */
export function buildModernFlatRoofWithOverhang(
  group: THREE.Group,
  rw: number,
  rl: number,
  baseY: number,
  fasciaMat: THREE.Material,
  slabMat: THREE.Material
): void {
  RoofMeshBuilder.buildFlatRoofWithOverhang(group, rw, rl, baseY, fasciaMat, slabMat);
}

/**
 * Modern Crisp Gable Roof (Pelana) with 3D Ridge Caps, Fascia Boards & World-Scale UVs
 */
export function buildModernGableRoof(
  group: THREE.Group,
  rw: number,
  rl: number,
  baseY: number,
  roofH: number,
  roofMat: THREE.Material,
  skipCeilingSoffit: boolean = false
): void {
  RoofMeshBuilder.buildGableRoof(group, rw, rl, baseY, roofH, roofMat, undefined, skipCeilingSoffit);
}

/**
 * Modern Tropical Hip Roof (Limasan) with 3D Ridge Caps, Hip Caps, Fascia Boards & World-Scale UVs
 */
export function buildModernHipRoof(
  group: THREE.Group,
  rw: number,
  rl: number,
  baseY: number,
  roofH: number,
  roofMat: THREE.Material,
  skipCeilingSoffit: boolean = false
): void {
  RoofMeshBuilder.buildLimasanRoof(group, rw, rl, baseY, roofH, roofMat, undefined, skipCeilingSoffit);
}

export function buildShedRoof(
  group: THREE.Group,
  rw: number,
  rl: number,
  baseY: number,
  roofH: number,
  roofMat: THREE.Material
): void {
  RoofMeshBuilder.buildShedRoof(group, rw, rl, baseY, roofH, roofMat);
}

export function buildSawtoothRoof(
  group: THREE.Group,
  rw: number,
  rl: number,
  baseY: number,
  roofH: number,
  teethCount: number = 3,
  roofMat: THREE.Material,
  glassMat: THREE.Material
): void {
  RoofMeshBuilder.buildSawtoothRoof(group, rw, rl, baseY, roofH, teethCount, roofMat, glassMat);
}

export function buildArchedVaultRoof(
  group: THREE.Group,
  rw: number,
  rl: number,
  baseY: number,
  vaultH: number,
  roofMat: THREE.Material
): void {
  RoofMeshBuilder.buildArchedVaultRoof(group, rw, rl, baseY, vaultH, roofMat);
}

export function buildButterflyRoof(
  group: THREE.Group,
  rw: number,
  rl: number,
  baseY: number,
  roofH: number,
  roofMat: THREE.Material
): void {
  RoofMeshBuilder.buildButterflyRoof(group, rw, rl, baseY, roofH, roofMat);
}
