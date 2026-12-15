import React, { useState, useEffect } from 'react';
import { useUIStore } from '../state/useUIStore';
import { useModalA11y } from '../hooks/useModalA11y';
import { Award, CloudRain, TrainFront, GitCompare, X, CheckCircle2, Layers } from 'lucide-react';
import type { CitySnapshotKPI } from '../../simulation/StudioChallengeManager';
import { cityScoreAnalyzer } from '../../analysis/CityScoreAnalyzer';
import { SimulationWorkerBridge } from '../../simulation/SimulationWorkerBridge';

interface StudioHubModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type StudioTabId = 'challenges' | 'flood' | 'transit' | 'compare';

export const StudioHubModal: React.FC<StudioHubModalProps> = ({ isOpen, onClose }) => {
  const modalRef = useModalA11y(isOpen, onClose);
  const { engine, setWeather } = useUIStore();
  const [activeTab, setActiveTab] = useState<StudioTabId>('challenges');
  const [, setTick] = useState<number>(0);

  const [beforeSnap, setBeforeSnap] = useState<CitySnapshotKPI | null>(null);
  const [afterSnap, setAfterSnap] = useState<CitySnapshotKPI | null>(null);

  useEffect(() => {
    if (!isOpen || !engine) return;
    setBeforeSnap(engine.studioChallengeManager.getBeforeSnapshot());
    setAfterSnap(engine.studioChallengeManager.getAfterSnapshot());
    if (engine.buildingManager.buildings.size > SimulationWorkerBridge.HEAVY_SIMULATION_THRESHOLD) {
      void cityScoreAnalyzer.evaluateCityAcousticsAsync(engine).catch(() => {});
    }
  }, [isOpen, engine]);

  if (!isOpen || !engine) return null;

  const evaluations = engine.studioChallengeManager.evaluateAllChallenges(engine);
  const flood = engine.floodSimulationSystem.getTelemetry();
  const transit = engine.transitWalkabilitySystem.getReport();
  const isXRay = engine.subsurfaceUtilityManager.getXRayVisible();
  const isTransitVisible = engine.transitWalkabilitySystem.getVisible();
  const signalsEnabled = engine.ambientTrafficSystem.signalsEnabled;

  const handleSimulateMonsoon = () => {
    setWeather('rain');
    engine.floodSimulationSystem.syncEnvironment(
      engine.terrain,
      engine.lotManager,
      engine.landscapeManager,
      engine.riverManager,
      engine.subsurfaceUtilityManager,
      engine.buildingManager
    );
    for (let i = 0; i < 12; i++) {
      engine.floodSimulationSystem.update(0.1, 'rain', 1.0, 110);
    }
    setTick((t) => t + 1);
  };

  const handleDrainFlood = () => {
    setWeather('clear');
    engine.floodSimulationSystem.clearWater();
    setTick((t) => t + 1);
  };

  const handleToggleXRay = () => {
    engine.setSubsurfaceXRay(!isXRay);
    engine.floodSimulationSystem.syncEnvironment(
      engine.terrain,
      engine.lotManager,
      engine.landscapeManager,
      engine.riverManager,
      engine.subsurfaceUtilityManager,
      engine.buildingManager
    );
    setTick((t) => t + 1);
  };

  const handleRebuildTransit = () => {
    engine.transitWalkabilitySystem.rebuildTransitNetwork(
      engine.roadManager,
      engine.buildingManager,
      engine.lotManager,
      engine.terrain
    );
    engine.transitWalkabilitySystem.setVisible(true);
    setTick((t) => t + 1);
  };

  const handleToggleSignals = () => {
    engine.ambientTrafficSystem.setSignalsEnabled(!signalsEnabled);
    setTick((t) => t + 1);
  };

  const handleCaptureSnapshot = (slot: 'before' | 'after') => {
    const snap = engine.studioChallengeManager.captureSnapshot(engine, slot);
    if (slot === 'before') setBeforeSnap(snap);
    else setAfterSnap(snap);
  };

  const deltas =
    beforeSnap && afterSnap
      ? engine.studioChallengeManager.compareSnapshots(beforeSnap, afterSnap)
      : [];

  const tabStyle = (id: StudioTabId): React.CSSProperties => ({
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    padding: '7px 12px',
    borderRadius: '10px',
    border: '1.5px solid #0A2E5B',
    background: activeTab === id ? '#0A2E5B' : '#FFFFFF',
    color: activeTab === id ? '#D3EFFA' : '#0A2E5B',
    fontSize: '12px',
    fontWeight: 700,
    cursor: 'pointer',
  });

  return (
    <div
      className="modal-overlay interactive"
      role="dialog"
      aria-modal="true"
      aria-labelledby="studio-hub-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={modalRef}
        style={{
          width: '660px',
          maxWidth: '94vw',
          maxHeight: '88vh',
          display: 'flex',
          flexDirection: 'column',
          background: '#D3EFFA',
          border: '2px solid #0A2E5B',
          borderRadius: '20px',
          overflow: 'hidden',
          color: '#0A2E5B',
          fontFamily: '"Plus Jakarta Sans", sans-serif',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '14px 18px',
            background: '#0A2E5B',
            color: '#D3EFFA',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Award size={18} strokeWidth={2} style={{ color: '#FC8296' }} />
            <div>
              <div id="studio-hub-title" style={{ fontSize: '15px', fontWeight: 700 }}>
                Studio Tantangan, Banjir 2D, &amp; Mobilitas Kota
              </div>
              <div style={{ fontSize: '11px', opacity: 0.85 }}>
                Simulasi C++20 SIMD128, Utilitas Bawah Tanah X-Ray, Transit BRT, &amp; Komparasi Before/After
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup Studio Simulasi"
            style={{
              width: '30px',
              height: '30px',
              borderRadius: '50%',
              background: '#D3EFFA',
              color: '#0A2E5B',
              border: 'none',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <X size={15} strokeWidth={2.2} />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '8px',
            padding: '12px 18px',
            borderBottom: '1.5px solid rgba(10,46,91,0.16)',
            background: '#DBF2FC',
          }}
        >
          <button type="button" style={tabStyle('challenges')} onClick={() => setActiveTab('challenges')}>
            <Award size={13} />
            <span>Tantangan Studio</span>
          </button>
          <button type="button" style={tabStyle('flood')} onClick={() => setActiveTab('flood')}>
            <CloudRain size={13} />
            <span>Banjir 2D &amp; X-Ray</span>
          </button>
          <button type="button" style={tabStyle('transit')} onClick={() => setActiveTab('transit')}>
            <TrainFront size={13} />
            <span>Transit &amp; Sinyal</span>
          </button>
          <button type="button" style={tabStyle('compare')} onClick={() => setActiveTab('compare')}>
            <GitCompare size={13} />
            <span>Before / After</span>
          </button>
        </div>

        <div style={{ padding: '16px 18px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {activeTab === 'challenges' && (
            <>
              {evaluations.map((ev) => (
                <div
                  key={ev.spec.id}
                  style={{
                    background: '#FFFFFF',
                    border: '1.5px solid #0A2E5B',
                    borderRadius: '14px',
                    padding: '12px 14px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <div style={{ fontSize: '13px', fontWeight: 700 }}>{ev.spec.title}</div>
                      <div style={{ fontSize: '11px', opacity: 0.78 }}>{ev.spec.description}</div>
                    </div>
                    <span
                      style={{
                        fontFamily: '"JetBrains Mono", monospace',
                        fontSize: '11px',
                        fontWeight: 700,
                        padding: '4px 9px',
                        borderRadius: '8px',
                        background: ev.isCompleted ? '#0A2E5B' : '#FC8296',
                        color: ev.isCompleted ? '#D3EFFA' : '#0A2E5B',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {ev.passedCount}/{ev.totalCount} ({ev.progressPct}%)
                    </span>
                  </div>
                  <div style={{ marginTop: '8px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '6px' }}>
                    {ev.criteria.map((c) => (
                      <div
                        key={c.id}
                        style={{
                          fontSize: '11px',
                          padding: '6px 8px',
                          borderRadius: '8px',
                          background: c.passed ? '#D3EFFA' : '#F8FAFC',
                          border: '1px solid rgba(10,46,91,0.2)',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                        }}
                      >
                        <span style={{ fontWeight: 600 }}>{c.label}</span>
                        <span style={{ fontFamily: '"JetBrains Mono", monospace', fontWeight: 700 }}>
                          {c.actualText} / {c.targetText}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </>
          )}

          {activeTab === 'flood' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px' }}>
                <div style={{ background: '#FFFFFF', border: '1.5px solid #0A2E5B', borderRadius: '10px', padding: '10px' }}>
                  <div style={{ fontSize: '10px', fontWeight: 700, textTransform: 'uppercase' }}>Luas Genangan</div>
                  <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '16px', fontWeight: 700 }}>
                    {flood.floodedAreaM2} m2
                  </div>
                </div>
                <div style={{ background: '#FFFFFF', border: '1.5px solid #0A2E5B', borderRadius: '10px', padding: '10px' }}>
                  <div style={{ fontSize: '10px', fontWeight: 700, textTransform: 'uppercase' }}>Tinggi Maks</div>
                  <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '16px', fontWeight: 700 }}>
                    {flood.maxFloodDepthM.toFixed(2)} m
                  </div>
                </div>
                <div style={{ background: '#FFFFFF', border: '1.5px solid #0A2E5B', borderRadius: '10px', padding: '10px' }}>
                  <div style={{ fontSize: '10px', fontWeight: 700, textTransform: 'uppercase' }}>Gedung Terkena</div>
                  <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '16px', fontWeight: 700 }}>
                    {flood.floodedBuildingCount}
                  </div>
                </div>
                <div style={{ background: '#FFFFFF', border: '1.5px solid #0A2E5B', borderRadius: '10px', padding: '10px' }}>
                  <div style={{ fontSize: '10px', fontWeight: 700, textTransform: 'uppercase' }}>Reduksi Pipa</div>
                  <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '16px', fontWeight: 700 }}>
                    {flood.drainagePipeReliefPct}%
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                <button
                  type="button"
                  onClick={handleSimulateMonsoon}
                  style={{
                    padding: '8px 14px',
                    borderRadius: '10px',
                    border: '2px solid #0A2E5B',
                    background: '#FC8296',
                    color: '#0A2E5B',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Simulasi Hujan Monsun Deras
                </button>
                <button
                  type="button"
                  onClick={handleDrainFlood}
                  style={{
                    padding: '8px 14px',
                    borderRadius: '10px',
                    border: '1.5px solid #0A2E5B',
                    background: '#FFFFFF',
                    color: '#0A2E5B',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Keringkan Kota
                </button>
                <button
                  type="button"
                  onClick={handleToggleXRay}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '8px 14px',
                    borderRadius: '10px',
                    border: '1.5px solid #0A2E5B',
                    background: isXRay ? '#0A2E5B' : '#FFFFFF',
                    color: isXRay ? '#D3EFFA' : '#0A2E5B',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  <Layers size={13} />
                  <span>{isXRay ? 'X-Ray Pipa Bawah Tanah: AKTIF' : 'Tampilkan Pipa Drainase X-Ray'}</span>
                </button>
              </div>
            </div>
          )}

          {activeTab === 'transit' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px' }}>
                <div style={{ background: '#FFFFFF', border: '1.5px solid #0A2E5B', borderRadius: '10px', padding: '10px' }}>
                  <div style={{ fontSize: '10px', fontWeight: 700, textTransform: 'uppercase' }}>Skor 15-Menit</div>
                  <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '16px', fontWeight: 700 }}>
                    {transit.walkabilityScore}/100
                  </div>
                </div>
                <div style={{ background: '#FFFFFF', border: '1.5px solid #0A2E5B', borderRadius: '10px', padding: '10px' }}>
                  <div style={{ fontSize: '10px', fontWeight: 700, textTransform: 'uppercase' }}>Cakupan Halte</div>
                  <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '16px', fontWeight: 700 }}>
                    {transit.transitCoveragePct}%
                  </div>
                </div>
                <div style={{ background: '#FFFFFF', border: '1.5px solid #0A2E5B', borderRadius: '10px', padding: '10px' }}>
                  <div style={{ fontSize: '10px', fontWeight: 700, textTransform: 'uppercase' }}>Halte BRT</div>
                  <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '16px', fontWeight: 700 }}>
                    {transit.stopCount}
                  </div>
                </div>
                <div style={{ background: '#FFFFFF', border: '1.5px solid #0A2E5B', borderRadius: '10px', padding: '10px' }}>
                  <div style={{ fontSize: '10px', fontWeight: 700, textTransform: 'uppercase' }}>Panjang Rute</div>
                  <div style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '16px', fontWeight: 700 }}>
                    {transit.routeLengthM} m
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                <button
                  type="button"
                  onClick={handleRebuildTransit}
                  style={{
                    padding: '8px 14px',
                    borderRadius: '10px',
                    border: '2px solid #0A2E5B',
                    background: '#FC8296',
                    color: '#0A2E5B',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Bangun Koridor BRT Nusantara
                </button>
                <button
                  type="button"
                  onClick={() => {
                    engine.transitWalkabilitySystem.setVisible(!isTransitVisible);
                    setTick((t) => t + 1);
                  }}
                  style={{
                    padding: '8px 14px',
                    borderRadius: '10px',
                    border: '1.5px solid #0A2E5B',
                    background: isTransitVisible ? '#0A2E5B' : '#FFFFFF',
                    color: isTransitVisible ? '#D3EFFA' : '#0A2E5B',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {isTransitVisible ? 'Sembunyikan Rute Halte' : 'Tampilkan Rute Halte'}
                </button>
                <button
                  type="button"
                  onClick={handleToggleSignals}
                  style={{
                    padding: '8px 14px',
                    borderRadius: '10px',
                    border: '1.5px solid #0A2E5B',
                    background: signalsEnabled ? '#0A2E5B' : '#FFFFFF',
                    color: signalsEnabled ? '#D3EFFA' : '#0A2E5B',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {signalsEnabled ? 'Lampu Persimpangan: AKTIF' : 'Lampu Persimpangan: NONAKTIF'}
                </button>
              </div>
            </div>
          )}

          {activeTab === 'compare' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => handleCaptureSnapshot('before')}
                  style={{
                    padding: '8px 14px',
                    borderRadius: '10px',
                    border: '1.5px solid #0A2E5B',
                    background: '#FFFFFF',
                    color: '#0A2E5B',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Rekam Snapshot Awal (Before)
                </button>
                <button
                  type="button"
                  onClick={() => handleCaptureSnapshot('after')}
                  style={{
                    padding: '8px 14px',
                    borderRadius: '10px',
                    border: '2px solid #0A2E5B',
                    background: '#FC8296',
                    color: '#0A2E5B',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Rekam Snapshot Akhir (After)
                </button>
              </div>

              {deltas.length > 0 ? (
                <div style={{ background: '#FFFFFF', border: '1.5px solid #0A2E5B', borderRadius: '12px', overflow: 'hidden' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                    <thead>
                      <tr style={{ background: '#0A2E5B', color: '#D3EFFA' }}>
                        <th style={{ padding: '7px 10px', textAlign: 'left' }}>Metrik</th>
                        <th style={{ padding: '7px 10px', textAlign: 'right' }}>Before</th>
                        <th style={{ padding: '7px 10px', textAlign: 'right' }}>After</th>
                        <th style={{ padding: '7px 10px', textAlign: 'right' }}>Delta</th>
                      </tr>
                    </thead>
                    <tbody>
                      {deltas.map((d) => {
                        const improved = d.higherIsBetter ? d.delta > 0 : d.delta < 0;
                        const degraded = d.higherIsBetter ? d.delta < 0 : d.delta > 0;
                        return (
                          <tr key={d.key} style={{ borderTop: '1px solid rgba(10,46,91,0.12)' }}>
                            <td style={{ padding: '6px 10px', fontWeight: 600 }}>{d.label}</td>
                            <td style={{ padding: '6px 10px', textAlign: 'right', fontFamily: '"JetBrains Mono", monospace' }}>
                              {d.beforeVal} {d.unit}
                            </td>
                            <td style={{ padding: '6px 10px', textAlign: 'right', fontFamily: '"JetBrains Mono", monospace' }}>
                              {d.afterVal} {d.unit}
                            </td>
                            <td
                              style={{
                                padding: '6px 10px',
                                textAlign: 'right',
                                fontFamily: '"JetBrains Mono", monospace',
                                fontWeight: 700,
                                color: improved ? '#0A2E5B' : degraded ? '#B91C1C' : '#475569',
                              }}
                            >
                              {d.delta > 0 ? `+${d.delta}` : d.delta} {d.unit}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div style={{ fontSize: '12px', background: '#FFFFFF', borderRadius: '10px', padding: '12px', border: '1px solid rgba(10,46,91,0.2)' }}>
                  <CheckCircle2 size={14} style={{ display: 'inline', marginRight: '6px', verticalAlign: 'text-bottom' }} />
                  Rekam Snapshot Awal lalu ubah desain kota (tambah taman, drainase, atau BRT), kemudian rekam Snapshot Akhir untuk melihat perbandingan metrik langsung.
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
