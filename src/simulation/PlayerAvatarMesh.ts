import * as THREE from 'three';
import {
  AVATAR_HAIR_COLORS,
  AVATAR_SKIN_TONES,
  DEFAULT_PLAYER_AVATAR_CONFIG,
  type PlayerAvatarConfig,
  type PlayerAvatarHairStyle,
} from './PlayerAvatarTypes';
import { getNpcFaceAtlasTexture } from './ProceduralPedestrianBuilder';

export type PlayerAvatarAnimMode = 'idle' | 'walk' | 'run' | 'sit' | 'drive';

/**
 * Articulated Stylized Archviz Modern Player Avatar (Arscity v8.7)
 *
 * Rendered cleanly during Third-Person View (`[V]`) across walking, running,
 * sitting on Halte/indoor benches, and driving scooters/cars, with live
 * appearance customization (Gender, 6 Hairstyles/Hijab, Skin Tone, Outfit Colors).
 */
export class PlayerAvatarMesh {
  public readonly root: THREE.Group;
  public readonly pelvisPivot: THREE.Group;
  public readonly torsoGroup: THREE.Group;
  public readonly headGroup: THREE.Group;
  public readonly leftArmPivot: THREE.Group;
  public readonly rightArmPivot: THREE.Group;
  public readonly leftThighPivot: THREE.Group;
  public readonly leftCalfPivot: THREE.Group;
  public readonly rightThighPivot: THREE.Group;
  public readonly rightCalfPivot: THREE.Group;

  private readonly skinMat: THREE.MeshStandardMaterial;
  private readonly hairMat: THREE.MeshStandardMaterial;
  private readonly topMat: THREE.MeshStandardMaterial;
  private readonly bottomMat: THREE.MeshStandardMaterial;
  private readonly accentMat: THREE.MeshStandardMaterial;
  private readonly shoeMat: THREE.MeshStandardMaterial;
  private readonly soleMat: THREE.MeshStandardMaterial;
  private readonly faceOverlayMat: THREE.MeshStandardMaterial;
  private readonly faceOverlayGeo: THREE.SphereGeometry;

  private readonly hairGroups: Record<PlayerAvatarHairStyle, THREE.Group>;
  private readonly femaleSkirtMesh: THREE.Mesh;

  private config: PlayerAvatarConfig;
  private animPhase: number = 0;
  private idleTime: number = 0;
  private currentHeadingYaw: number = 0;
  private hasHeadingInit: boolean = false;

  private readonly createdGeos: THREE.BufferGeometry[] = [];
  private readonly createdMats: THREE.Material[] = [];

  constructor(initialConfig?: Partial<PlayerAvatarConfig>) {
    this.config = { ...DEFAULT_PLAYER_AVATAR_CONFIG, ...(initialConfig || {}) };

    this.root = new THREE.Group();
    this.root.name = 'PlayerAvatarRoot';

    this.skinMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xe8bea0, roughness: 0.72, metalness: 0.02 }));
    this.hairMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x1b1d24, roughness: 0.65, metalness: 0.05 }));
    this.topMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x2d5a88, roughness: 0.78, metalness: 0.03 }));
    this.bottomMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x1d3354, roughness: 0.82, metalness: 0.02 }));
    this.accentMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xf4f6f9, roughness: 0.72, metalness: 0.04 }));
    this.shoeMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x2a323f, roughness: 0.68, metalness: 0.08 }));
    this.soleMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xf0f4f8, roughness: 0.75, metalness: 0.02 }));

    const faceTex = getNpcFaceAtlasTexture();
    this.faceOverlayMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: faceTex,
        transparent: true,
        alphaTest: 0.04,
        roughness: 0.62,
        metalness: 0.0,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      })
    );

    // 1. Pelvis Pivot (at hip height 0.88m)
    this.pelvisPivot = new THREE.Group();
    this.pelvisPivot.position.set(0, 0.88, 0);
    this.root.add(this.pelvisPivot);

    const pelvisGeo = this.trackGeo(new THREE.CylinderGeometry(0.112, 0.120, 0.095, 14));
    pelvisGeo.scale(1.10, 1.0, 0.74);
    const pelvisMesh = new THREE.Mesh(pelvisGeo, this.bottomMat);
    pelvisMesh.position.y = 0.015;
    pelvisMesh.castShadow = true;
    this.pelvisPivot.add(pelvisMesh);

    const skirtGeo = this.trackGeo(new THREE.CylinderGeometry(0.144, 0.188, 0.24, 16));
    skirtGeo.scale(1.12, 1.0, 0.80);
    this.femaleSkirtMesh = new THREE.Mesh(skirtGeo, this.topMat);
    this.femaleSkirtMesh.position.y = -0.032;
    this.femaleSkirtMesh.castShadow = true;
    this.pelvisPivot.add(this.femaleSkirtMesh);

    // 2. Torso Group
    this.torsoGroup = new THREE.Group();
    this.pelvisPivot.add(this.torsoGroup);

    const torsoLowerGeo = this.trackGeo(new THREE.CylinderGeometry(0.130, 0.116, 0.25, 14));
    torsoLowerGeo.scale(1.16, 1.0, 0.72);
    const torsoLower = new THREE.Mesh(torsoLowerGeo, this.topMat);
    torsoLower.position.y = 0.165;
    torsoLower.castShadow = true;
    this.torsoGroup.add(torsoLower);

    const torsoChestGeo = this.trackGeo(new THREE.CylinderGeometry(0.136, 0.128, 0.20, 12));
    torsoChestGeo.scale(1.17, 1.0, 0.73);
    const torsoChest = new THREE.Mesh(torsoChestGeo, this.topMat);
    torsoChest.position.y = 0.378;
    torsoChest.castShadow = true;
    this.torsoGroup.add(torsoChest);

    // Smooth organic shoulder yoke (eliminates blocky shelf transition!)
    const yokeGeo = this.trackGeo(new THREE.CylinderGeometry(0.068, 0.134, 0.088, 12));
    yokeGeo.scale(1.16, 1.0, 0.74);
    const yoke = new THREE.Mesh(yokeGeo, this.topMat);
    yoke.position.y = 0.514;
    yoke.castShadow = true;
    this.torsoGroup.add(yoke);

    const shouldersGeo = this.trackGeo(new THREE.CapsuleGeometry(0.056, 0.20, 5, 10));
    shouldersGeo.rotateZ(Math.PI / 2);
    shouldersGeo.scale(1.0, 0.82, 0.86);
    const shoulders = new THREE.Mesh(shouldersGeo, this.topMat);
    shoulders.position.y = 0.472;
    shoulders.castShadow = true;
    this.torsoGroup.add(shoulders);

    const collarGeo = this.trackGeo(new THREE.TorusGeometry(0.052, 0.012, 6, 12));
    collarGeo.rotateX(Math.PI * 0.52);
    collarGeo.scale(1.12, 1.0, 0.92);
    const collar = new THREE.Mesh(collarGeo, this.topMat);
    collar.position.set(0, 0.548, 0.005);
    this.torsoGroup.add(collar);

    const neckGeo = this.trackGeo(new THREE.CylinderGeometry(0.041, 0.047, 0.095, 10));
    const neck = new THREE.Mesh(neckGeo, this.skinMat);
    neck.position.set(0, 0.592, 0.003);
    this.torsoGroup.add(neck);

    // 3. Head Group (pivot at base of head Y = 0.62m)
    this.headGroup = new THREE.Group();
    this.headGroup.position.set(0, 0.62, 0.006);
    this.torsoGroup.add(this.headGroup);

    const headGeo = this.trackGeo(new THREE.SphereGeometry(0.098, 20, 16));
    headGeo.scale(0.92, 1.08, 0.98);
    const headMesh = new THREE.Mesh(headGeo, this.skinMat);
    headMesh.position.set(0, 0.092, 0);
    headMesh.castShadow = true;
    this.headGroup.add(headMesh);

    // Crisp frontal face overlay curved slightly outside front skull (ZERO z-fighting, exact atlas UV!)
    this.faceOverlayGeo = this.trackGeo(
      new THREE.SphereGeometry(0.100, 16, 12, Math.PI * 0.18, Math.PI * 0.64, Math.PI * 0.22, Math.PI * 0.56)
    );
    this.faceOverlayGeo.scale(0.92, 1.08, 0.99);
    const faceMesh = new THREE.Mesh(this.faceOverlayGeo, this.faceOverlayMat);
    faceMesh.position.set(0, 0.092, 0.001);
    this.headGroup.add(faceMesh);

    // Subtle sculpted ears
    for (const side of [-1, 1]) {
      const earGeo = this.trackGeo(new THREE.SphereGeometry(0.017, 8, 6));
      earGeo.scale(0.55, 1.25, 0.85);
      const ear = new THREE.Mesh(earGeo, this.skinMat);
      ear.position.set(side * 0.088, 0.084, -0.002);
      this.headGroup.add(ear);
    }

    // Build all 6 Hairstyles / Hijab cleanly with >= 0.014m temple clearance (ZERO clipping!)
    this.hairGroups = {
      comma: this.buildCommaHair(),
      side_part: this.buildSidePartHair(),
      crop: this.buildCropHair(),
      long_wave: this.buildLongWaveHair(),
      chin_bob: this.buildChinBobHair(),
      hijab: this.buildHijabStyle(),
    };
    for (const grp of Object.values(this.hairGroups)) {
      this.headGroup.add(grp);
    }

    // 4. Arms (Left +X, Right -X — tucked sleekly into tailored shoulders)
    this.leftArmPivot = this.buildArmPivot();
    this.leftArmPivot.position.set(0.160, 0.474, 0);
    this.torsoGroup.add(this.leftArmPivot);

    this.rightArmPivot = this.buildArmPivot();
    this.rightArmPivot.position.set(-0.160, 0.474, 0);
    this.torsoGroup.add(this.rightArmPivot);

    // 5. Legs (Left +X, Right -X)
    const leftLeg = this.buildLegPivots();
    this.leftThighPivot = leftLeg.thigh;
    this.leftCalfPivot = leftLeg.calf;
    this.leftThighPivot.position.set(0.092, 0, 0);
    this.pelvisPivot.add(this.leftThighPivot);

    const rightLeg = this.buildLegPivots();
    this.rightThighPivot = rightLeg.thigh;
    this.rightCalfPivot = rightLeg.calf;
    this.rightThighPivot.position.set(-0.092, 0, 0);
    this.pelvisPivot.add(this.rightThighPivot);

    this.applyConfig(this.config);
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.createdGeos.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.createdMats.push(m);
    return m;
  }

  private addFullHairBaseToGroup(g: THREE.Group, radius: number, napeLowTheta: number): void {
    const crown = this.trackGeo(new THREE.SphereGeometry(radius, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.44));
    crown.scale(0.97, 1.05, 1.02);
    crown.rotateX(-0.14);
    const m1 = new THREE.Mesh(crown, this.hairMat);
    m1.position.set(0, 0.101, -0.002);
    m1.castShadow = true;
    g.add(m1);

    // Full rear & side-temple hair shell (phi covers +X -> -Z back -> -X, leaving ONLY front face open -> 0 back/side skin clipping!)
    const rearWrap = this.trackGeo(
      new THREE.SphereGeometry(radius * 1.01, 14, 10, Math.PI * 0.88, Math.PI * 1.24, Math.PI * 0.12, napeLowTheta)
    );
    rearWrap.scale(0.98, 1.07, 1.04);
    const m2 = new THREE.Mesh(rearWrap, this.hairMat);
    m2.position.set(0, 0.092, -0.002);
    m2.castShadow = true;
    g.add(m2);
  }

  private buildCommaHair(): THREE.Group {
    const g = new THREE.Group();
    this.addFullHairBaseToGroup(g, 0.105, Math.PI * 0.68);

    const commaSweep = this.trackGeo(new THREE.SphereGeometry(0.088, 10, 8));
    commaSweep.scale(1.04, 0.42, 0.64);
    commaSweep.rotateX(0.16);
    commaSweep.rotateZ(-0.07);
    const ms = new THREE.Mesh(commaSweep, this.hairMat);
    ms.position.set(-0.004, 0.160, 0.030);
    g.add(ms);

    const commaSide = this.trackGeo(new THREE.SphereGeometry(0.062, 8, 6));
    commaSide.scale(0.95, 0.46, 0.54);
    commaSide.rotateZ(0.22);
    const m2 = new THREE.Mesh(commaSide, this.hairMat);
    m2.position.set(0.044, 0.152, 0.032);
    g.add(m2);
    return g;
  }

  private buildSidePartHair(): THREE.Group {
    const g = new THREE.Group();
    this.addFullHairBaseToGroup(g, 0.104, Math.PI * 0.66);

    const wave = this.trackGeo(new THREE.SphereGeometry(0.064, 10, 8));
    wave.scale(1.28, 0.44, 0.58);
    wave.rotateZ(-0.16);
    const m2 = new THREE.Mesh(wave, this.hairMat);
    m2.position.set(-0.012, 0.176, 0.050);
    g.add(m2);
    return g;
  }

  private buildCropHair(): THREE.Group {
    const g = new THREE.Group();
    this.addFullHairBaseToGroup(g, 0.103, Math.PI * 0.64);

    const fringe = this.trackGeo(new THREE.SphereGeometry(0.056, 10, 8));
    fringe.scale(1.22, 0.36, 0.52);
    const m2 = new THREE.Mesh(fringe, this.hairMat);
    m2.position.set(0, 0.172, 0.052);
    g.add(m2);
    return g;
  }

  private buildLongWaveHair(): THREE.Group {
    const g = new THREE.Group();
    this.addFullHairBaseToGroup(g, 0.107, Math.PI * 0.72);

    const frontSweep = this.trackGeo(new THREE.SphereGeometry(0.090, 10, 8));
    frontSweep.scale(1.06, 0.44, 0.62);
    frontSweep.rotateX(0.14);
    const mfs = new THREE.Mesh(frontSweep, this.hairMat);
    mfs.position.set(0, 0.160, 0.026);
    g.add(mfs);

    for (const side of [-1, 1]) {
      const sideWave = this.trackGeo(new THREE.CapsuleGeometry(0.033, 0.22, 5, 8));
      sideWave.scale(0.88, 1.0, 0.96);
      sideWave.rotateZ(side * 0.08);
      sideWave.rotateX(0.04);
      const msw = new THREE.Mesh(sideWave, this.hairMat);
      msw.position.set(side * 0.088, -0.028, -0.022);
      g.add(msw);
    }

    const backDrape = this.trackGeo(new THREE.CapsuleGeometry(0.094, 0.26, 5, 10));
    backDrape.scale(1.08, 1.0, 0.58);
    const mbd = new THREE.Mesh(backDrape, this.hairMat);
    mbd.position.set(0, -0.052, -0.076);
    mbd.castShadow = true;
    g.add(mbd);
    return g;
  }

  private buildChinBobHair(): THREE.Group {
    const g = new THREE.Group();
    this.addFullHairBaseToGroup(g, 0.107, Math.PI * 0.74);

    const bobBang = this.trackGeo(new THREE.SphereGeometry(0.056, 10, 8));
    bobBang.scale(1.20, 0.40, 0.52);
    bobBang.rotateZ(-0.20);
    const mbg = new THREE.Mesh(bobBang, this.hairMat);
    mbg.position.set(-0.014, 0.168, 0.052);
    g.add(mbg);

    const bobWrap = this.trackGeo(
      new THREE.CylinderGeometry(0.106, 0.098, 0.145, 12, 1, false, Math.PI * 0.38, Math.PI * 1.24)
    );
    bobWrap.scale(1.02, 1.0, 0.96);
    const mb = new THREE.Mesh(bobWrap, this.hairMat);
    mb.position.set(0, 0.021, -0.008);
    g.add(mb);
    return g;
  }

  private buildHijabStyle(): THREE.Group {
    const g = new THREE.Group();
    const ciput = this.trackGeo(new THREE.TorusGeometry(0.090, 0.011, 8, 14, Math.PI * 0.96));
    ciput.rotateZ(Math.PI * 0.02);
    ciput.rotateX(-0.16);
    const mc = new THREE.Mesh(ciput, this.accentMat);
    mc.position.set(0, 0.114, 0.036);
    g.add(mc);

    this.addFullHairBaseToGroup(g, 0.112, Math.PI * 0.78);

    for (const side of [-1, 1]) {
      const cheek = this.trackGeo(new THREE.CapsuleGeometry(0.025, 0.105, 5, 8));
      cheek.rotateZ(-side * 0.16);
      const mf = new THREE.Mesh(cheek, this.hairMat);
      mf.position.set(side * 0.086, 0.042, 0.006);
      g.add(mf);
    }

    const neckWrap = this.trackGeo(new THREE.CylinderGeometry(0.084, 0.132, 0.12, 14));
    neckWrap.scale(1.12, 1.0, 0.90);
    const mn = new THREE.Mesh(neckWrap, this.hairMat);
    mn.position.set(0, -0.052, -0.004);
    g.add(mn);

    const shawl = this.trackGeo(new THREE.SphereGeometry(0.168, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.54));
    shawl.scale(1.12, 0.86, 0.74);
    const md = new THREE.Mesh(shawl, this.hairMat);
    md.position.set(0, -0.182, -0.004);
    md.castShadow = true;
    g.add(md);
    return g;
  }

  private buildArmPivot(): THREE.Group {
    const pivot = new THREE.Group();
    const cap = this.trackGeo(new THREE.SphereGeometry(0.044, 10, 8));
    cap.scale(0.88, 0.92, 0.92);
    const mCap = new THREE.Mesh(cap, this.topMat);
    mCap.position.y = -0.012;
    pivot.add(mCap);

    const sleeve = this.trackGeo(new THREE.CylinderGeometry(0.044, 0.039, 0.22, 10));
    const mSleeve = new THREE.Mesh(sleeve, this.topMat);
    mSleeve.position.y = -0.115;
    mSleeve.castShadow = true;
    pivot.add(mSleeve);

    const lower = this.trackGeo(new THREE.CylinderGeometry(0.037, 0.028, 0.27, 10));
    lower.rotateX(-0.22);
    const mLower = new THREE.Mesh(lower, this.skinMat);
    mLower.position.set(0, -0.345, 0.032);
    pivot.add(mLower);

    const hand = this.trackGeo(new THREE.CapsuleGeometry(0.025, 0.042, 4, 8));
    hand.scale(0.84, 1.0, 1.15);
    const mHand = new THREE.Mesh(hand, this.skinMat);
    mHand.position.set(0, -0.495, 0.064);
    pivot.add(mHand);
    return pivot;
  }

  private buildLegPivots(): { thigh: THREE.Group; calf: THREE.Group } {
    const thigh = new THREE.Group();
    const hipBall = this.trackGeo(new THREE.SphereGeometry(0.066, 10, 8));
    thigh.add(new THREE.Mesh(hipBall, this.bottomMat));

    const thighGeo = this.trackGeo(new THREE.CylinderGeometry(0.066, 0.052, 0.42, 10));
    thighGeo.scale(0.94, 1.0, 1.04);
    const mThigh = new THREE.Mesh(thighGeo, this.bottomMat);
    mThigh.position.y = -0.21;
    mThigh.castShadow = true;
    thigh.add(mThigh);

    const calf = new THREE.Group();
    calf.position.set(0, -0.42, 0);
    thigh.add(calf);

    const kneeGeo = this.trackGeo(new THREE.SphereGeometry(0.050, 8, 6));
    calf.add(new THREE.Mesh(kneeGeo, this.bottomMat));

    const calfGeo = this.trackGeo(new THREE.CylinderGeometry(0.051, 0.039, 0.37, 10));
    const mCalf = new THREE.Mesh(calfGeo, this.bottomMat);
    mCalf.position.y = -0.185;
    mCalf.castShadow = true;
    calf.add(mCalf);

    const shoeUpperGeo = this.trackGeo(new THREE.CapsuleGeometry(0.042, 0.118, 5, 8));
    shoeUpperGeo.rotateX(Math.PI / 2);
    shoeUpperGeo.scale(1.0, 0.76, 1.0);
    const mShoe = new THREE.Mesh(shoeUpperGeo, this.shoeMat);
    mShoe.position.set(0, -0.405, 0.040);
    calf.add(mShoe);

    const soleGeo = this.trackGeo(new THREE.CapsuleGeometry(0.043, 0.118, 4, 8));
    soleGeo.rotateX(Math.PI / 2);
    soleGeo.scale(1.03, 0.32, 1.02);
    const mSole = new THREE.Mesh(soleGeo, this.soleMat);
    mSole.position.set(0, -0.432, 0.040);
    calf.add(mSole);

    return { thigh, calf };
  }

  private remapFaceOverlayUVs(isFemale: boolean): void {
    const uvAttr = this.faceOverlayGeo.getAttribute('uv') as THREE.BufferAttribute;
    if (!uvAttr) return;
    // SphereGeometry default u in [0..1] across phiStart..phiStart+phiLength, v in [0..1]
    // Regenerate cleanly from vertex positions for exact 2x2 atlas tile mapping!
    const posAttr = this.faceOverlayGeo.getAttribute('position') as THREE.BufferAttribute;
    const row = isFemale ? 1 : 0; // row 0 = Male (top half of canvas -> v in [0.5..1.0]), row 1 = Female (v in [0..0.5])
    const col = 0; // warm confident smile
    for (let i = 0; i < posAttr.count; i++) {
      const px = posAttr.getX(i);
      const py = posAttr.getY(i);
      const fx = THREE.MathUtils.clamp(0.5 - (px / 0.088) * 0.48, 0.02, 0.98);
      const fy = THREE.MathUtils.clamp(0.5 + (py / 0.098) * 0.48, 0.02, 0.98);
      const u = (col + fx) * 0.5;
      const v = ((1 - row) + fy) * 0.5;
      uvAttr.setXY(i, u, v);
    }
    uvAttr.needsUpdate = true;
  }

  public getConfig(): PlayerAvatarConfig {
    return { ...this.config };
  }

  public applyConfig(partial: Partial<PlayerAvatarConfig>): void {
    this.config = { ...this.config, ...partial };
    const skinHex = AVATAR_SKIN_TONES[this.config.skinToneIndex % AVATAR_SKIN_TONES.length]?.hex ?? '#E8BEA0';
    const hairHex = AVATAR_HAIR_COLORS[this.config.hairColorIndex % AVATAR_HAIR_COLORS.length]?.hex ?? '#1B1D24';

    this.skinMat.color.set(skinHex);
    this.hairMat.color.set(hairHex);
    this.topMat.color.set(this.config.topColorHex);
    this.bottomMat.color.set(this.config.bottomColorHex);

    const isFemale = this.config.gender === 'female';
    this.femaleSkirtMesh.visible = isFemale;
    this.remapFaceOverlayUVs(isFemale);

    for (const [styleKey, grp] of Object.entries(this.hairGroups)) {
      grp.visible = styleKey === this.config.hairStyle;
    }
  }

  public setVisible(visible: boolean): void {
    this.root.visible = visible;
  }

  public updateAnimation(
    mode: PlayerAvatarAnimMode,
    speedMps: number,
    dt: number,
    worldPos: THREE.Vector3,
    headingYaw: number,
    lookYaw: number,
    lookPitch: number
  ): void {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    this.idleTime += safeDt;

    if (!this.hasHeadingInit) {
      this.currentHeadingYaw = headingYaw;
      this.hasHeadingInit = true;
    } else {
      let diff = headingYaw - this.currentHeadingYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.currentHeadingYaw += diff * Math.min(1, safeDt * 12.0);
    }

    this.root.position.copy(worldPos);
    this.root.rotation.set(0, this.currentHeadingYaw, 0);

    // Subtle head look toward camera view direction (gently clamped while seated for composed posture!)
    let headYawDelta = lookYaw - this.currentHeadingYaw;
    while (headYawDelta > Math.PI) headYawDelta -= Math.PI * 2;
    while (headYawDelta < -Math.PI) headYawDelta += Math.PI * 2;
    const maxHeadYaw = mode === 'sit' ? 0.36 : 0.68;
    this.headGroup.rotation.y = THREE.MathUtils.clamp(headYawDelta, -maxHeadYaw, maxHeadYaw);
    this.headGroup.rotation.x = THREE.MathUtils.clamp(-lookPitch * 0.40, -0.32, 0.32);

    if (mode === 'sit' || mode === 'drive') {
      const isDrive = mode === 'drive';
      this.pelvisPivot.position.y = isDrive ? 0.56 : 0.49;
      this.torsoGroup.rotation.set(isDrive ? 0.14 : -0.04, 0, 0);

      // 90-degree seated thighs & vertical calves
      this.leftThighPivot.rotation.set(-1.48, 0, 0.03);
      this.rightThighPivot.rotation.set(-1.48, 0, -0.03);
      this.leftCalfPivot.rotation.set(1.42, 0, 0);
      this.rightCalfPivot.rotation.set(1.42, 0, 0);

      if (isDrive) {
        this.leftArmPivot.rotation.set(-0.98, 0, 0.14);
        this.rightArmPivot.rotation.set(-0.98, 0, -0.14);
      } else {
        // Relaxed forearms resting naturally ON TOP of lap/thighs & cleanly INSIDE Halte bench armrests!
        const breathe = Math.sin(this.idleTime * 1.6) * 0.02;
        this.leftArmPivot.rotation.set(-0.74 + breathe, -0.10, -0.11);
        this.rightArmPivot.rotation.set(-0.74 - breathe, 0.10, 0.11);
      }
      return;
    }

    if (mode === 'walk' || mode === 'run') {
      const isRun = mode === 'run';
      const freq = isRun ? 10.5 : 6.8;
      const amp = isRun ? 0.72 : 0.48;
      this.animPhase += safeDt * freq * THREE.MathUtils.clamp(speedMps / (isRun ? 7.5 : 4.2), 0.45, 1.35);
      const p = this.animPhase;

      this.pelvisPivot.position.y = 0.88 + Math.abs(Math.sin(p)) * (isRun ? 0.055 : 0.032);
      this.torsoGroup.rotation.set(isRun ? 0.14 : 0.05, Math.sin(p) * 0.08, 0);

      const lHip = Math.sin(p) * amp;
      const rHip = Math.sin(p + Math.PI) * amp;
      const lKnee = Math.max(0, -Math.cos(p)) * (isRun ? 0.92 : 0.62);
      const rKnee = Math.max(0, -Math.cos(p + Math.PI)) * (isRun ? 0.92 : 0.62);

      this.leftThighPivot.rotation.set(lHip, 0, 0);
      this.rightThighPivot.rotation.set(rHip, 0, 0);
      this.leftCalfPivot.rotation.set(lKnee, 0, 0);
      this.rightCalfPivot.rotation.set(rKnee, 0, 0);

      const armAmp = isRun ? 0.68 : 0.42;
      this.leftArmPivot.rotation.set(-Math.sin(p) * armAmp, 0, 0.06);
      this.rightArmPivot.rotation.set(-Math.sin(p + Math.PI) * armAmp, 0, -0.06);
      return;
    }

    // Idle standing pose
    const breathe = Math.sin(this.idleTime * 1.9) * 0.008;
    this.pelvisPivot.position.y = 0.88 + breathe;
    this.torsoGroup.rotation.set(0.015, 0, 0);
    this.leftThighPivot.rotation.set(0.03, 0, 0.03);
    this.rightThighPivot.rotation.set(-0.03, 0, -0.03);
    this.leftCalfPivot.rotation.set(0.02, 0, 0);
    this.rightCalfPivot.rotation.set(0.02, 0, 0);
    this.leftArmPivot.rotation.set(Math.sin(this.idleTime * 1.8) * 0.03, 0, 0.06);
    this.rightArmPivot.rotation.set(-Math.sin(this.idleTime * 1.8) * 0.03, 0, -0.06);
  }

  public dispose(): void {
    for (const g of this.createdGeos) g.dispose();
    for (const m of this.createdMats) m.dispose();
    if (this.root.parent) this.root.parent.remove(this.root);
  }
}
