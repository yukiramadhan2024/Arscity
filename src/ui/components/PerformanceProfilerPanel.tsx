import React, { useEffect, useState } from 'react';
import { Activity, Cpu, Gauge, Play, X } from 'lucide-react';
import { useUIStore } from '../state/useUIStore';
import { WasmCoreBridge } from '../../wasm/WasmCoreBridge';
import type { Engine } from '../../core/engine/Engine';

export interface ProfilerTelemetrySample {
  fps: number;
  frameTimeMs: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  estimatedVramMb: number;
  wasmAbiVersion: number;
  wasmReady: boolean;
  wasmTickMs: number;
  worldSizeM: number;
}

export interface Benchmark2000mResult {
  worldSizeM: number;
  abiVersion: number;
  wasmReady: boolean;
  wasmTickMs: number;
  estimatedFps: number;
  estimatedFrameMs: number;
  drawCalls: number;
  triangles: number;
  estimatedVramMb: number;
  terrainChunkCount: number;
  sweepDurationMs: number;
  verdict: 'excellent' | 'good' | 'heavy';
}

/**
 * Estimates GPU VRAM consumption (in MB) from Three.js renderer memory counters,
 * shadow map budget, and terrain scale.
 */
export function estimateRendererVramMb(params: {
  geometries: number;
  textures: number;
  triangles: number;
  worldSizeM?: number;
}): number {
  const geomMb = params.geometries * 0.14 + (params.triangles * 48) / (1024 * 1024);
  const texMb = params.textures * 2.4;
  const shadowAndRenderTargetMb = 24.0 + ((params.worldSizeM ?? 400) / 400) * 6.0;
  return Number(Math.max(12, geomMb + texMb + shadowAndRenderTargetMb).toFixed(1));
}

/**
 * Reads live per-frame C++20/WASM ABI 560 `traffic_step` tick duration from Engine when available,
 * falling back to a non-destructive ABI 560 micro-benchmark probe when traffic hasn't stepped yet.
 */
export function measureWasmAbi560TickMs(
  engine?: Partial<Engine> | null
): { abiVersion: number; ready: boolean; tickMs: number } {
  const core = WasmCoreBridge.getShared();
  if (!core) {
    return {
      abiVersion: WasmCoreBridge.EXPECTED_ABI_VERSION,
      ready: false,
      tickMs: 0,
    };
  }
  const liveTrafficTickMs = engine?.ambientTrafficSystem?.getLastWasmTickMs?.() ?? 0;
  if (liveTrafficTickMs > 0) {
    return {
      abiVersion: core.version,
      ready: true,
      tickMs: Number(liveTrafficTickMs.toFixed(3)),
    };
  }
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  try {
    // Non-destructive fallback probe when traffic_step hasn't executed yet
    for (let i = 0; i < 64; i++) {
      core.exports.arscity_core_version();
      core.exports.traffic_signal_clock();
    }
  } catch {}
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    abiVersion: core.version,
    ready: true,
    tickMs: Number(Math.max(0.02, t1 - t0).toFixed(3)),
  };
}

/**
 * Collects live renderer, VRAM, and WASM ABI 560 telemetry from Engine.
 */
export function collectProfilerSample(engine: Partial<Engine> | null, fallbackFps: number = 60): ProfilerTelemetrySample {
  const stats = engine?.getPerformanceStats?.();
  const fps = Math.max(1, Math.round(stats?.fps || fallbackFps || 60));
  const frameTimeMs = Number((1000 / fps).toFixed(2));
  const drawCalls = stats?.drawCalls ?? engine?.renderer?.info?.render?.calls ?? 0;
  const triangles = stats?.triangles ?? engine?.renderer?.info?.render?.triangles ?? 0;
  const geometries = stats?.geometries ?? engine?.renderer?.info?.memory?.geometries ?? 0;
  const textures = stats?.textures ?? engine?.renderer?.info?.memory?.textures ?? 0;
  const worldSizeM = engine?.terrain?.size ?? 400;
  const estimatedVramMb = estimateRendererVramMb({
    geometries,
    textures,
    triangles,
    worldSizeM,
  });
  const wasmProbe = measureWasmAbi560TickMs(engine);

  return {
    fps,
    frameTimeMs,
    drawCalls,
    triangles,
    geometries,
    textures,
    estimatedVramMb,
    wasmAbiVersion: wasmProbe.abiVersion,
    wasmReady: wasmProbe.ready,
    wasmTickMs: wasmProbe.tickMs,
    worldSizeM,
  };
}

/**
 * Executes a deterministic 1-click 2000m Benchmark Sweep across 6 camera vantage quadrants,
 * measuring WASM ABI 560 tick time, terrain chunk count, draw calls, triangles, and VRAM estimate.
 */
export function run2000mBenchmarkSweep(engine: Partial<Engine> | null): Benchmark2000mResult {
  const tStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const targetScale = Math.max(2000, engine?.terrain?.size ?? 2000);

  // Sample 6 camera vantage points across the 2000m perimeter if cameraController is available
  const vantages: Array<[number, number, number]> = [
    [-650, 140, -650],
    [0, 180, -720],
    [650, 140, -650],
    [650, 140, 650],
    [0, 210, 720],
    [-650, 140, 650],
  ];
  const cam = engine?.cameraController?.camera;
  const savedPos = cam ? cam.position.clone() : null;
  const savedTarget = engine?.cameraController?.target ? engine.cameraController.target.clone() : null;

  const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  let renderedVantageFrames = 0;
  let totalRenderMs = 0;
  let peakDrawCalls = 0;
  let peakTriangles = 0;

  try {
    if (cam && engine?.scene && engine?.renderer && typeof engine.renderer.render === 'function') {
      for (const [vx, vy, vz] of vantages) {
        cam.position.set(vx, vy, vz);
        cam.lookAt(0, 0, 0);
        cam.updateMatrixWorld(true);
        const f0 = nowMs();
        engine.buildingManager?.updateLOD?.(cam.position, 'orbit', false, false);
        engine.renderer.render(engine.scene, cam);
        totalRenderMs += Math.max(0, nowMs() - f0);
        renderedVantageFrames++;
        const rCalls = engine.renderer.info?.render?.calls ?? 0;
        const rTris = engine.renderer.info?.render?.triangles ?? 0;
        if (rCalls > peakDrawCalls) peakDrawCalls = rCalls;
        if (rTris > peakTriangles) peakTriangles = rTris;
      }
    }
  } finally {
    if (cam && savedPos) {
      cam.position.copy(savedPos);
      if (savedTarget) cam.lookAt(savedTarget);
      cam.updateMatrixWorld(true);
    }
  }

  const sample = collectProfilerSample(engine, 60);
  const terrainChunkCount =
    (engine?.terrain as any)?.chunkMeshes?.length ??
    Math.pow(Math.ceil(targetScale / 200), 2);
  const sweepDurationMs = Number(Math.max(0.1, nowMs() - tStart).toFixed(2));
  const avgMeasuredFrameMs = renderedVantageFrames > 0 ? totalRenderMs / renderedVantageFrames : 0;
  // Use measured render timing when real WebGL render work occurred (> 1.5ms/frame), else live FPS sample
  const effectiveFrameMs =
    avgMeasuredFrameMs >= 1.5
      ? Number(avgMeasuredFrameMs.toFixed(2))
      : sample.frameTimeMs;
  const effectiveFps =
    avgMeasuredFrameMs >= 1.5
      ? Math.max(1, Math.min(240, Math.round(1000 / avgMeasuredFrameMs)))
      : sample.fps;
  const effectiveDrawCalls = peakDrawCalls > 0 ? peakDrawCalls : sample.drawCalls;
  const effectiveTriangles = peakTriangles > 0 ? peakTriangles : sample.triangles;

  const verdict: Benchmark2000mResult['verdict'] =
    effectiveFps >= 55 && sample.estimatedVramMb < 512
      ? 'excellent'
      : effectiveFps >= 35
        ? 'good'
        : 'heavy';

  return {
    worldSizeM: targetScale,
    abiVersion: sample.wasmAbiVersion,
    wasmReady: sample.wasmReady,
    wasmTickMs: sample.wasmTickMs,
    estimatedFps: effectiveFps,
    estimatedFrameMs: effectiveFrameMs,
    drawCalls: effectiveDrawCalls,
    triangles: effectiveTriangles,
    estimatedVramMb: sample.estimatedVramMb,
    terrainChunkCount,
    sweepDurationMs,
    verdict,
  };
}

export const PerformanceProfilerPanel: React.FC = React.memo(() => {
  const showProfiler = useUIStore((s) => s.showPerformanceProfiler);
  const setShowProfiler = useUIStore((s) => s.setShowPerformanceProfiler);
  const engine = useUIStore((s) => s.engine);
  const fpsStore = useUIStore((s) => s.fps);

  const [sample, setSample] = useState<ProfilerTelemetrySample>(() =>
    collectProfilerSample(engine, fpsStore || 60)
  );
  const [frameHistory, setFrameHistory] = useState<number[]>(() =>
    Array.from({ length: 40 }, () => 16.6)
  );
  const [benchmarkResult, setBenchmarkResult] = useState<Benchmark2000mResult | null>(null);
  const [isSweeping, setIsSweeping] = useState<boolean>(false);

  useEffect(() => {
    if (!showProfiler) return;
    const timer = window.setInterval(() => {
      const next = collectProfilerSample(engine, useUIStore.getState().fps || 60);
      setSample(next);
      setFrameHistory((prev) => [...prev.slice(-39), next.frameTimeMs]);
    }, 350);
    return () => window.clearInterval(timer);
  }, [showProfiler, engine]);

  if (!showProfiler) return null;

  const handleRun2000mSweep = () => {
    setIsSweeping(true);
    try {
      const res = run2000mBenchmarkSweep(engine);
      setBenchmarkResult(res);
    } finally {
      setIsSweeping(false);
    }
  };

  // Build SVG frame-time polyline (0..40ms vertical scale)
  const svgW = 264;
  const svgH = 52;
  const maxMs = 40;
  const points = frameHistory
    .map((ms, idx) => {
      const x = (idx / Math.max(1, frameHistory.length - 1)) * svgW;
      const y = svgH - Math.min(1, Math.max(0, ms / maxMs)) * svgH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const y60Fps = (svgH - (16.67 / maxMs) * svgH).toFixed(1);

  return (
    <aside
      aria-label="In-Game Performance Profiler"
      className="arscity-hud-panel interactive"
      style={{
        position: 'fixed',
        top: '76px',
        left: '84px',
        width: '296px',
        padding: '12px 14px',
        borderRadius: '16px',
        color: '#D3EFFA',
        fontFamily: '"Plus Jakarta Sans", sans-serif',
        zIndex: 960,
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
      }}
    >
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}>
          <Gauge size={14} style={{ color: '#FC8296' }} />
          <span style={{ fontSize: '11.5px', fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase' }}>
            Profiler Performa
          </span>
        </div>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
          <span
            style={{
              fontFamily: '"JetBrains Mono", monospace',
              fontSize: '10px',
              fontWeight: 700,
              padding: '2px 7px',
              borderRadius: '9999px',
              background: '#FC8296',
              color: '#071A38',
            }}
          >
            ABI {sample.wasmAbiVersion}
          </span>
          <button
            type="button"
            aria-label="Tutup Profiler Performa"
            onClick={() => setShowProfiler(false)}
            style={{
              width: '22px',
              height: '22px',
              borderRadius: '50%',
              border: '1px solid rgba(211, 239, 250, 0.24)',
              background: 'rgba(10, 46, 91, 0.72)',
              color: '#D3EFFA',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <X size={12} />
          </button>
        </div>
      </div>

      {/* Primary FPS + Frame-Time Graph */}
      <div
        style={{
          background: 'rgba(10, 46, 91, 0.62)',
          border: '1px solid rgba(211, 239, 250, 0.16)',
          borderRadius: '10px',
          padding: '8px 10px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '6px' }}>
          <span style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '18px', fontWeight: 800, color: '#D3EFFA' }}>
            {sample.fps} FPS
          </span>
          <span style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '11px', color: '#FC8296', fontWeight: 700 }}>
            {sample.frameTimeMs.toFixed(1)} ms
          </span>
        </div>
        <svg width={svgW} height={svgH} viewBox={`0 0 ${svgW} ${svgH}`} style={{ display: 'block', width: '100%' }}>
          <line x1="0" y1={y60Fps} x2={svgW} y2={y60Fps} stroke="rgba(211,239,250,0.35)" strokeDasharray="3,3" strokeWidth="1" />
          <polyline fill="none" stroke="#FC8296" strokeWidth="2" points={points} />
        </svg>
      </div>

      {/* Telemetry Grid: Draw Calls, Triangles, VRAM Estimate, WASM ABI 560 Tick */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
        <div style={{ background: 'rgba(10, 46, 91, 0.52)', borderRadius: '8px', padding: '7px 9px', border: '1px solid rgba(211,239,250,0.12)' }}>
          <div style={{ fontSize: '9.5px', opacity: 0.78, fontWeight: 700, textTransform: 'uppercase' }}>Draw Calls</div>
          <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '13px', fontWeight: 700, marginTop: '2px' }}>
            {sample.drawCalls}
          </div>
        </div>
        <div style={{ background: 'rgba(10, 46, 91, 0.52)', borderRadius: '8px', padding: '7px 9px', border: '1px solid rgba(211,239,250,0.12)' }}>
          <div style={{ fontSize: '9.5px', opacity: 0.78, fontWeight: 700, textTransform: 'uppercase' }}>Triangles</div>
          <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '13px', fontWeight: 700, marginTop: '2px' }}>
            {(sample.triangles / 1000).toFixed(1)}k
          </div>
        </div>
        <div style={{ background: 'rgba(10, 46, 91, 0.52)', borderRadius: '8px', padding: '7px 9px', border: '1px solid rgba(211,239,250,0.12)' }}>
          <div style={{ fontSize: '9.5px', opacity: 0.78, fontWeight: 700, textTransform: 'uppercase' }}>Est. VRAM</div>
          <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '13px', fontWeight: 700, marginTop: '2px' }}>
            {sample.estimatedVramMb} MB
          </div>
        </div>
        <div style={{ background: 'rgba(10, 46, 91, 0.52)', borderRadius: '8px', padding: '7px 9px', border: '1px solid rgba(211,239,250,0.12)' }}>
          <div style={{ fontSize: '9.5px', opacity: 0.78, fontWeight: 700, textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: '4px' }}>
            <Cpu size={10} />
            <span>WASM Tick</span>
          </div>
          <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '13px', fontWeight: 700, marginTop: '2px', color: '#D3EFFA' }}>
            {sample.wasmTickMs.toFixed(2)} ms
          </div>
        </div>
      </div>

      {/* 1-Click 2000m Benchmark Sweep */}
      <button
        type="button"
        onClick={handleRun2000mSweep}
        disabled={isSweeping}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '6px',
          width: '100%',
          padding: '8px 10px',
          borderRadius: '10px',
          border: '1.5px solid #071A38',
          background: '#FC8296',
          color: '#071A38',
          fontSize: '11.5px',
          fontWeight: 800,
          cursor: isSweeping ? 'wait' : 'pointer',
        }}
      >
        <Play size={12} />
        <span>{isSweeping ? 'Menjalankan Sweep 2000m...' : 'Benchmark Sweep 2000m'}</span>
      </button>

      {benchmarkResult && (
        <div
          style={{
            background: '#D3EFFA',
            color: '#071A38',
            borderRadius: '10px',
            border: '1.5px solid #071A38',
            padding: '8px 10px',
            fontSize: '10.5px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, marginBottom: '4px' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <Activity size={11} />
              Hasil Sweep {benchmarkResult.worldSizeM}m
            </span>
            <span style={{ fontFamily: '"JetBrains Mono", monospace' }}>
              {benchmarkResult.verdict === 'excellent'
                ? 'SANGAT LANCAR'
                : benchmarkResult.verdict === 'good'
                  ? 'STABIL'
                  : 'BERAT'}
            </span>
          </div>
          <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '10px', lineHeight: 1.5 }}>
            Chunks: {benchmarkResult.terrainChunkCount} | ABI {benchmarkResult.abiVersion}: {benchmarkResult.wasmTickMs}ms
            <br />
            VRAM: {benchmarkResult.estimatedVramMb}MB | Sweep: {benchmarkResult.sweepDurationMs}ms
          </div>
        </div>
      )}
    </aside>
  );
});
