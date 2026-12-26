import * as THREE from 'three';

interface SplashParticle {
  active: boolean;
  age: number;
  life: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  baseScale: number;
  stretchY: number;
}

/**
 * SplashParticlePool (Arscity v9.0 Gate 1)
 *
 * Pooled GPU-Instanced 3D water splash burst system (0 per-frame heap allocations)
 * shared across player vehicles, AI traffic, and walking 1:1 footsteps crossing
 * flooded shallow-water cells.
 */
export class SplashParticlePool {
  public readonly mesh: THREE.InstancedMesh;
  private readonly geometry: THREE.IcosahedronGeometry;
  private readonly material: THREE.MeshBasicMaterial;
  private readonly particles: SplashParticle[];
  private cursor: number = 0;
  private activeCount: number = 0;
  private totalBurstsEmitted: number = 0;

  private readonly _mat = new THREE.Matrix4();
  private readonly _pos = new THREE.Vector3();
  private readonly _quat = new THREE.Quaternion();
  private readonly _scale = new THREE.Vector3();
  private readonly _up = new THREE.Vector3(0, 1, 0);
  private readonly _dir = new THREE.Vector3();
  private readonly _color = new THREE.Color();

  constructor(scene: THREE.Scene, capacity: number = 220) {
    // Sleek fine droplet geometry (0.055m base) stretched along velocity vector -> realistic spray fan, never snowballs
    this.geometry = new THREE.IcosahedronGeometry(0.055, 0);
    this.material = new THREE.MeshBasicMaterial({
      color: 0xe6f7ff,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });

    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, capacity);
    this.mesh.name = 'SplashParticlePool';
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.renderOrder = 6;
    this.mesh.count = 0;
    this.mesh.userData.isNoCollision = true;
    this.mesh.userData.excludeFromGTAO = true;
    scene.add(this.mesh);

    this.particles = Array.from({ length: capacity }, () => ({
      active: false,
      age: 0,
      life: 0.45,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      baseScale: 1.0,
      stretchY: 1.0,
    }));
  }

  /**
   * Emits a radial splash burst (used for walking footsteps or puddle impacts).
   */
  public emitFootstepSplash(
    x: number,
    y: number,
    z: number,
    depthM: number,
    moveSpeedMps: number = 2.5
  ): number {
    const count = Math.min(10, Math.max(4, Math.round(4 + depthM * 18)));
    const speedFactor = THREE.MathUtils.clamp(moveSpeedMps / 4.0, 0.45, 1.45);
    const depthFactor = THREE.MathUtils.clamp(depthM / 0.25, 0.35, 1.45);

    for (let i = 0; i < count; i++) {
      const p = this.particles[this.cursor];
      this.cursor = (this.cursor + 1) % this.particles.length;
      const angle = (i / count) * Math.PI * 2 + (this.totalBurstsEmitted * 0.73 + i * 0.41);
      const radialSpeed = (0.75 + (i % 3) * 0.32) * speedFactor * depthFactor;
      p.active = true;
      p.age = 0;
      p.life = 0.32 + (i % 4) * 0.06;
      p.pos.set(x + Math.cos(angle) * 0.14, y + Math.min(0.18, depthM * 0.65) + 0.04, z + Math.sin(angle) * 0.14);
      p.vel.set(
        Math.cos(angle) * radialSpeed,
        (1.35 + (i % 3) * 0.45) * depthFactor,
        Math.sin(angle) * radialSpeed
      );
      p.baseScale = 0.52 + depthFactor * 0.38;
      p.stretchY = 1.45;
    }

    this.totalBurstsEmitted++;
    return count;
  }

  /**
   * Emits twin V-shaped rooster-tail tire splash fans for vehicles crossing flood puddles.
   */
  public emitVehicleSplash(
    x: number,
    y: number,
    z: number,
    headingYaw: number,
    speedMps: number,
    depthM: number,
    halfWidthM: number = 0.85,
    halfLengthM: number = 1.65
  ): number {
    const absSpeed = Math.abs(speedMps);
    if (absSpeed < 1.2 || depthM < 0.025) return 0;

    const fwdX = Math.sin(headingYaw);
    const fwdZ = Math.cos(headingYaw);
    const rightX = Math.cos(headingYaw);
    const rightZ = -Math.sin(headingYaw);
    const depthGain = THREE.MathUtils.clamp(depthM / 0.28, 0.4, 1.65);
    const speedGain = THREE.MathUtils.clamp(absSpeed / 12.0, 0.35, 1.75);
    const perWheel = Math.min(4, Math.max(2, Math.round(2 + depthGain * 1.4)));
    const axles = [halfLengthM * 0.56, -halfLengthM * 0.56];

    let emitted = 0;
    for (let ai = 0; ai < axles.length; ai++) {
      const wheelZ = axles[ai];
      const isRear = ai === 1;
      for (const side of [-1, 1]) {
        const wx = x + fwdX * wheelZ + rightX * side * halfWidthM;
        const wz = z + fwdZ * wheelZ + rightZ * side * halfWidthM;

        for (let i = 0; i < perWheel; i++) {
          const p = this.particles[this.cursor];
          this.cursor = (this.cursor + 1) % this.particles.length;
          const jitter = ((this.totalBurstsEmitted * 17 + i * 31 + ai * 19 + (side > 0 ? 7 : 0)) % 100) / 100;
          const spreadOut = (1.35 + jitter * 2.0) * speedGain * depthGain;
          const backPush = (isRear ? 1.35 : 0.85) * (0.85 + jitter * 1.1) * speedGain;
          p.active = true;
          p.age = 0;
          p.life = 0.28 + jitter * 0.18;
          p.pos.set(
            wx + rightX * side * 0.06,
            y + Math.min(0.18, depthM * 0.55) + 0.04,
            wz + rightZ * side * 0.06
          );
          p.vel.set(
            rightX * side * spreadOut - fwdX * backPush,
            (1.65 + jitter * 1.85) * speedGain * depthGain,
            rightZ * side * spreadOut - fwdZ * backPush
          );
          p.baseScale = (0.65 + jitter * 0.55) * Math.min(1.25, 0.72 + depthGain * 0.35);
          p.stretchY = 2.15;
          emitted++;
        }
      }
    }

    this.totalBurstsEmitted++;
    return emitted;
  }

  public update(dtSec: number, nightFactor: number = 0): void {
    const dt = Math.max(0, Math.min(0.08, dtSec));
    if (dt <= 0) return;

    // Tint splash droplets slightly warmer under night streetlights, crisp foam-white in daylight
    this._color.setRGB(
      THREE.MathUtils.lerp(0.91, 0.86, nightFactor),
      THREE.MathUtils.lerp(0.97, 0.89, nightFactor),
      THREE.MathUtils.lerp(1.00, 0.84, nightFactor)
    );
    this.material.color.copy(this._color);

    let visible = 0;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        continue;
      }

      p.vel.y -= 9.4 * dt;
      p.vel.x *= Math.max(0.75, 1.0 - 1.4 * dt);
      p.vel.z *= Math.max(0.75, 1.0 - 1.4 * dt);
      p.pos.addScaledVector(p.vel, dt);

      const t = p.age / p.life;
      const archScale = p.baseScale * (0.65 + 0.85 * Math.sin(t * Math.PI)) * (1.0 - t * 0.35);
      const speedLen = p.vel.length();
      if (speedLen > 0.25) {
        this._dir.copy(p.vel).multiplyScalar(1 / speedLen);
        this._quat.setFromUnitVectors(this._up, this._dir);
      } else {
        this._quat.identity();
      }
      this._pos.copy(p.pos);
      this._scale.set(
        archScale * 0.82,
        archScale * (1.0 + Math.min(1.3, speedLen * 0.16) * p.stretchY),
        archScale * 0.82
      );
      this._mat.compose(this._pos, this._quat, this._scale);
      this.mesh.setMatrixAt(visible++, this._mat);
    }

    this.activeCount = visible;
    this.mesh.count = visible;
    this.mesh.visible = visible > 0;
    if (visible > 0) {
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  public setVisible(visible: boolean): void {
    this.mesh.visible = visible && this.activeCount > 0;
  }

  public getActiveCount(): number {
    return this.activeCount;
  }

  public getTotalBurstsEmitted(): number {
    return this.totalBurstsEmitted;
  }

  public clear(): void {
    for (let i = 0; i < this.particles.length; i++) {
      this.particles[i].active = false;
    }
    this.activeCount = 0;
    this.mesh.count = 0;
    this.mesh.visible = false;
  }

  public dispose(): void {
    this.clear();
    if (this.mesh.parent) this.mesh.parent.remove(this.mesh);
    this.geometry.dispose();
    this.material.dispose();
  }
}
