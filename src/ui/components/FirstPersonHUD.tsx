import React from 'react';
import { useUIStore } from '../state/useUIStore';
import {
  Camera,
  X,
  Footprints,
  Building2,
  ChevronUp,
  ChevronDown,
  Sun,
  Thermometer,
  Paintbrush,
  Ruler,
  Lightbulb,
  Sofa,
  Bed,
  Utensils,
  Laptop,
  Coffee,
  TreePine,
  Landmark,
  Bath,
  Layers,
  Wand2,
  Check,
  PackageOpen,
  HelpCircle,
  Eye,
  Hand,
  Car,
  TrainFront
} from 'lucide-react';
import {
  FIRST_PERSON_FURNITURE_CATALOG,
  FIRST_PERSON_EXTERIOR_CATALOG,
  FIRST_PERSON_MATERIAL_PALETTE,
  FurnitureCatalogItem,
  ExteriorCatalogItem,
  getIndoorHotbarItems,
  getOutdoorHotbarItems
} from '../../buildings/FirstPersonFurnitureCatalog';

const FONT_SANS = "var(--font-sans, 'Plus Jakarta Sans', sans-serif)";
const FONT_MONO = "var(--font-mono, 'JetBrains Mono', monospace)";

export const FirstPersonHUD: React.FC = () => {
  const {
    cameraMode,
    setCameraMode,
    isPhotoMode,
    setIsPhotoMode,
    isRecordingVideo,
    recordingSeconds,
    stopVideoRecording,
    fpHandsFreeMode,
    fpGhostWalkXRay,
    engine
  } = useUIStore();

  const isFirstPerson = cameraMode === 'first_person';

  const [, setRefreshTrigger] = React.useState(0);
  const triggerRefresh = React.useCallback(() => setRefreshTrigger((p) => p + 1), []);

  const [furnitureCategory, setFurnitureCategory] = React.useState<string>('all');
  const [exteriorCategory, setExteriorCategory] = React.useState<string>('all');
  const [showGuide, setShowGuide] = React.useState<boolean>(false);
  const [activeMetricExplanation, setActiveMetricExplanation] = React.useState<'lux' | 'temp' | null>(null);

  const filteredFurniture = React.useMemo(() => {
    if (furnitureCategory === 'all') return FIRST_PERSON_FURNITURE_CATALOG;
    return FIRST_PERSON_FURNITURE_CATALOG.filter((f) => f.category === furnitureCategory);
  }, [furnitureCategory]);

  const filteredExterior = React.useMemo(() => {
    if (exteriorCategory === 'all') return FIRST_PERSON_EXTERIOR_CATALOG;
    return FIRST_PERSON_EXTERIOR_CATALOG.filter((e) => e.category === exteriorCategory);
  }, [exteriorCategory]);

  // Synchronize controller callbacks
  React.useEffect(() => {
    if (!engine) return;
    const fp = engine.firstPersonController;
    const prevFp = fp?.onStateChanged;
    const prevPhotoToggle = fp?.onTogglePhotoMode;

    if (fp) {
      fp.onStateChanged = (state) => {
        const st = useUIStore.getState();
        if (st.fpHandsFreeMode !== state.fpHandsFreeMode || st.fpGhostWalkXRay !== state.fpGhostWalkXRay) {
          useUIStore.setState({
            fpHandsFreeMode: state.fpHandsFreeMode,
            fpGhostWalkXRay: state.fpGhostWalkXRay
          });
        }
        triggerRefresh();
      };
      fp.onTogglePhotoMode = (forceOpen?: boolean) => {
        const current = useUIStore.getState().isPhotoMode;
        const next = forceOpen !== undefined ? forceOpen : !current;
        setIsPhotoMode(next);
      };
    }

    return () => {
      if (fp) {
        fp.onStateChanged = prevFp;
        fp.onTogglePhotoMode = prevPhotoToggle;
      }
    };
  }, [engine, cameraMode, setIsPhotoMode, triggerRefresh]);

  // Synchronize Pointer Lock with FirstPersonController when Studio PhotoModeOverlay toggles
  React.useEffect(() => {
    if (!engine || !isFirstPerson) return;
    const fp = engine.firstPersonController;
    if (fp) {
      fp.setPhotoModeActive(isPhotoMode);
    }
  }, [engine, isFirstPerson, isPhotoMode]);

  if (!isFirstPerson && !isRecordingVideo) {
    return null;
  }

  const formatRecTime = (sec: number): string => {
    const mins = Math.floor(sec / 60);
    const s = sec % 60;
    return `${mins.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const fp = engine?.firstPersonController;
  const isLocked = fp?.isPointerLocked ?? false;
  const isDrawerOpen = fp?.isDrawerOpen ?? false;
  const isInsideBuilding = Boolean(fp?.insideBuildingId || fp?.insideBuildingName);
  const currentFloor = fp?.currentFloor ?? 1;
  const totalFloors = fp?.totalFloors ?? 1;
  const insideBuildingName = fp?.insideBuildingName ?? '';
  const roomMetrics = isInsideBuilding ? fp?.getCurrentRoomMetrics() : null;
  const isSeated = fp?.isSeated ?? false;
  const isFloorFading = fp?.isFloorFading ?? false;
  const isHandsFree = fp?.fpHandsFreeMode ?? fpHandsFreeMode ?? true;
  const isXRay = fp?.fpGhostWalkXRay ?? fpGhostWalkXRay ?? false;
  const isXRayGhost = isXRay;

  const activeDockTab = fp?.activeDockTab ?? (isInsideBuilding ? 'furniture' : 'exterior');
  const selectedFurnitureId = fp?.selectedFurnitureId ?? 'sofa_l';
  const selectedExteriorId = fp?.selectedExteriorId ?? 'tree_tabebuya_pink';
  const selectedMaterialId = fp?.selectedMaterialId ?? 'wood_teak';
  const activeTool = fp?.activeTool ?? 'pointer';
  const isPlacementValid = fp?.isPlacementValid ?? false;
  const reticleActionLabel = fp?.reticleActionLabel ?? null;
  const hasHoveredFurniture = Boolean(fp?.hoveredFurniture);
  const isDrivingMode = fp?.isDrivingMode ?? false;
  const nearbyVehicle = fp?.nearbyVehicle ?? null;
  const isRidingTrain = fp?.isRidingTrain ?? false;
  const nearbyTrainLabel = fp?.nearbyTrainLabel ?? null;
  const activeTrainLabel = fp?.activeTrainLabel ?? null;
  const trainSpeedKmh = fp?.trainSpeedKmh ?? 0;
  const trainActiveStationName = fp?.trainActiveStationName ?? null;
  const vehicleSpeedKmh = isDrivingMode ? (fp?.activeVehiclePhysics?.getSpeedKmh() ?? 0) : 0;
  const vehicleGear = isDrivingMode ? (fp?.activeVehiclePhysics?.gear ?? 'P') : 'P';
  const vehicleLabel = isDrivingMode ? (fp?.activeVehiclePhysics?.label ?? 'Kendaraan') : '';
  const vehicleColorHex = isDrivingMode ? (fp?.activeVehiclePhysics?.colorHex ?? 0xe8ecef) : 0xe8ecef;
  const vehicleCameraMode = fp?.vehicleCameraMode ?? 'chase';
  const isVehicleHeadlightOn = fp?.isVehicleHeadlightOn ?? false;
  const vehicleFloodDepth = isDrivingMode ? (fp?.activeVehiclePhysics?.currentFloodDepthM ?? 0) : 0;
  const outdoorComfort = !isDrivingMode && !isInsideBuilding && fp ? fp.getOutdoorComfortTelemetry() : null;
  const vehicleColorCss = `#${vehicleColorHex.toString(16).padStart(6, '0')}`;

  const hotbarItems: (FurnitureCatalogItem | ExteriorCatalogItem)[] = isInsideBuilding
    ? getIndoorHotbarItems()
    : getOutdoorHotbarItems();

  const getFurnitureIcon = (cat: string) => {
    switch (cat) {
      case 'living':
        return <Sofa size={14} strokeWidth={2} />;
      case 'bedroom':
        return <Bed size={14} strokeWidth={2} />;
      case 'dining':
        return <Utensils size={14} strokeWidth={2} />;
      case 'office':
        return <Laptop size={14} strokeWidth={2} />;
      case 'commercial':
        return <Coffee size={14} strokeWidth={2} />;
      case 'bathroom':
        return <Bath size={14} strokeWidth={2} />;
      default:
        return <Layers size={14} strokeWidth={2} />;
    }
  };

  const getExteriorIcon = (cat: string) => {
    switch (cat) {
      case 'building':
        return <Building2 size={14} strokeWidth={2} />;
      case 'flora':
        return <TreePine size={14} strokeWidth={2} />;
      default:
        return <Landmark size={14} strokeWidth={2} />;
    }
  };

  const closePhotoModeAndRelock = () => {
    setIsPhotoMode(false);
    if (fp) {
      fp.setPhotoModeActive(false);
    }
  };

  const keycapPillStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    padding: '2px 7px',
    borderRadius: '9999px',
    background: 'var(--fill-control)',
    color: 'var(--label-secondary)',
    fontSize: '10px',
    fontWeight: 600,
    fontFamily: FONT_SANS
  };

  const keycapCodeStyle: React.CSSProperties = {
    fontFamily: FONT_MONO,
    fontWeight: 700,
    fontSize: '10px',
    color: 'var(--accent)'
  };

  const hasInteractiveHover = Boolean(
    fp?.hoveredDoor ||
      fp?.hoveredLightTarget ||
      nearbyVehicle ||
      (isHandsFree && (fp?.nearbySeat || isSeated))
  );
  const reticleHighlighted =
    isPlacementValid || activeTool !== 'pointer' || hasHoveredFurniture || hasInteractiveHover;

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        zIndex: 60,
        overflow: 'hidden',
        fontFamily: FONT_SANS
      }}
    >
      {/* T3.4: 150ms screen fade overlay during floor teleportation */}
      {isFloorFading && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.40)',
            backdropFilter: 'blur(8px)',
            pointerEvents: 'none',
            zIndex: 999,
            transition: 'opacity 150ms ease-out'
          }}
        />
      )}

      {/* 1. Matte Pastel Keybinds Capsule (Top Center — Hidden in Hands-Free Mode so only 1 bottom HUD renders) */}
      {isFirstPerson && !isPhotoMode && !isHandsFree && (
        <div
          style={{
            position: 'absolute',
            top: '18px',
            left: '50%',
            transform: 'translateX(-50%)',
            padding: '5px 10px',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            background: '#072D59',
            border: '1.5px solid #DBF2FC',
            boxShadow: '0 4px 0 #051E3D',
            fontSize: '11px',
            color: '#DBF2FC',
            fontWeight: 600,
            pointerEvents: 'auto',
            borderRadius: '9999px',
            whiteSpace: 'nowrap',
            fontFamily: FONT_SANS
          }}
        >
          <button
            type="button"
            onClick={() => {
              if (fp) {
                fp.toggleHandsFreeMode();
              } else {
                useUIStore.getState().toggleFpHandsFreeMode();
              }
              triggerRefresh();
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              background: isHandsFree ? '#FD6E8E' : '#DBF2FC',
              border: '1px solid #072D59',
              borderRadius: '9999px',
              cursor: 'pointer',
              color: '#072D59',
              fontWeight: 700,
              fontSize: '10px',
              padding: '3px 10px',
              fontFamily: FONT_SANS
            }}
            title="Alihkan Hands-Free / Mode Tata Perabot [H]"
          >
            <Hand size={12} strokeWidth={2.2} />
            <span style={{ fontFamily: FONT_MONO }}>[H]</span>
            <span>{isHandsFree ? 'Hands-Free Aktif' : 'Hands-Free'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (fp) {
                if (fp.fpHandsFreeMode) {
                  fp.setHandsFreeMode(false);
                } else {
                  fp.toggleDrawer();
                }
              } else {
                useUIStore.getState().setFpHandsFreeMode(false);
              }
              triggerRefresh();
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              background: !isHandsFree ? '#FD6E8E' : '#0A3B73',
              border: '1px solid rgba(219, 242, 252, 0.35)',
              borderRadius: '9999px',
              cursor: 'pointer',
              color: !isHandsFree ? '#072D59' : '#DBF2FC',
              fontWeight: 700,
              fontSize: '10px',
              padding: '3px 10px',
              fontFamily: FONT_SANS
            }}
            title="Buka Mode Tata Perabot & Katalog [Tab]"
          >
            <PackageOpen size={12} strokeWidth={2.2} />
            <span style={{ fontFamily: FONT_MONO }}>[Tab]</span>
            <span>{isHandsFree ? 'Buka Mode Tata Perabot' : 'Katalog'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (fp) {
                fp.toggleGhostWalkXRay();
              } else {
                useUIStore.getState().toggleFpGhostWalkXRay();
              }
              triggerRefresh();
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              background: isXRayGhost ? '#FD6E8E' : '#0A3B73',
              border: '1px solid rgba(219, 242, 252, 0.35)',
              borderRadius: '9999px',
              cursor: 'pointer',
              color: isXRayGhost ? '#072D59' : '#DBF2FC',
              fontWeight: 700,
              fontSize: '10px',
              padding: '3px 10px',
              fontFamily: FONT_SANS
            }}
            title="Mode Tembus Gedung & Tembus Pandang (X-Ray) [N]"
          >
            <Eye size={12} strokeWidth={2.2} />
            <span style={{ fontFamily: FONT_MONO }}>[N]</span>
            <span>{isXRayGhost ? 'X-Ray Aktif' : 'Tembus Gedung'}</span>
          </button>

          {!isHandsFree && (
            <>
              <span style={keycapPillStyle}>
                <span style={keycapCodeStyle}>[1-9]</span>
                <span>Slot</span>
              </span>
              <span style={keycapPillStyle}>
                <span style={keycapCodeStyle}>[G]</span>
                <span>Geser</span>
              </span>
              <span style={keycapPillStyle}>
                <span style={keycapCodeStyle}>[V]</span>
                <span>Salin</span>
              </span>
              <span style={keycapPillStyle}>
                <span style={keycapCodeStyle}>[R]</span>
                <span>Putar</span>
              </span>
              <span style={keycapPillStyle}>
                <span style={keycapCodeStyle}>[X]</span>
                <span>Hapus</span>
              </span>
            </>
          )}

          <span style={keycapPillStyle}>
            <span style={keycapCodeStyle}>[F]</span>
            <span>Duduk</span>
          </span>
          <span style={keycapPillStyle}>
            <span style={keycapCodeStyle}>[P]</span>
            <span>Kamera</span>
          </span>

          <button
            type="button"
            onClick={() => {
              fp?.releasePointerLock();
              setShowGuide(true);
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: '22px',
              height: '22px',
              borderRadius: '50%',
              background: 'var(--fill-control)',
              border: 'none',
              color: 'var(--accent)',
              cursor: 'pointer'
            }}
            title="Panduan Kontrol Pejalan Kaki"
          >
            <HelpCircle size={12} strokeWidth={2.2} />
          </button>
        </div>
      )}

      {/* 2. Precision Interactive Aiming Reticle (Center Screen — hidden in 3rd-person Chase Driving Cam) */}
      {isFirstPerson && !isPhotoMode && !isDrawerOpen && !(isDrivingMode && vehicleCameraMode === 'chase') && (
        <div
          style={{
            position: 'absolute',
            top: '50%',
            left: '50%',
            transform: 'translate(-50%, -50%)',
            pointerEvents: 'none',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px'
          }}
        >
          <div
            style={{
              position: 'relative',
              width: '18px',
              height: '18px',
              borderRadius: '50%',
              border: reticleHighlighted
                ? '2px solid #FD6E8E'
                : '1.5px solid #DBF2FC',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              transition: 'all 0.15s ease'
            }}
          >
            <div
              style={{
                width: '4px',
                height: '4px',
                borderRadius: '50%',
                backgroundColor: reticleHighlighted ? '#FD6E8E' : '#DBF2FC'
              }}
            />
          </div>

          {reticleActionLabel && (
            <div
              style={{
                padding: '5px 12px',
                background: '#072D59',
                border: `1.5px solid ${reticleHighlighted ? '#FD6E8E' : '#DBF2FC'}`,
                boxShadow: '0 3px 0 rgba(7, 45, 89, 0.35)',
                borderRadius: '9999px',
                fontSize: '11px',
                fontWeight: 600,
                fontFamily: FONT_SANS,
                color: isPlacementValid || hasHoveredFurniture || hasInteractiveHover || activeTool !== 'pointer'
                  ? '#DBF2FC'
                  : '#FD6E8E',
                whiteSpace: 'nowrap',
                display: 'flex',
                alignItems: 'center',
                gap: '6px'
              }}
            >
              {(isPlacementValid || hasInteractiveHover) && <Check size={12} strokeWidth={2.5} color="#FD6E8E" />}
              <span>{reticleActionLabel}</span>
            </div>
          )}
        </div>
      )}

      {/* 3. Recording Status Badge */}
      {isRecordingVideo && (
        <div
          className="glass-surface glass-capsule"
          style={{
            position: 'absolute',
            top: '76px',
            right: '24px',
            padding: '6px 14px',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            background: 'var(--surface)',
            pointerEvents: 'auto'
          }}
        >
          <div
            style={{
              width: '9px',
              height: '9px',
              borderRadius: '50%',
              backgroundColor: 'var(--bad, #FF3B30)',
              animation: 'pulse 1s infinite'
            }}
          />
          <span
            style={{
              fontFamily: FONT_MONO,
              fontVariantNumeric: 'tabular-nums',
              fontSize: '12px',
              fontWeight: 700,
              color: 'var(--bad, #FF3B30)',
              letterSpacing: '0.04em'
            }}
          >
            REC {formatRecTime(recordingSeconds)}
          </span>
          <button
            type="button"
            onClick={stopVideoRecording}
            style={{
              padding: '3px 9px',
              fontSize: '11px',
              fontFamily: FONT_SANS,
              fontWeight: 600,
              background: 'var(--bad, #FF3B30)',
              color: '#FFFFFF',
              border: 'none',
              borderRadius: '9999px',
              cursor: 'pointer'
            }}
          >
            Selesai
          </button>
        </div>
      )}

      {/* 4. Compact Futuristic Room & Pedestrian Telemetry Card (Top Left — Zero Divider Lines) */}
      {isFirstPerson && !isPhotoMode && (
        <div
          className="glass-surface interactive"
          style={{
            position: 'absolute',
            top: '68px',
            left: '24px',
            width: isInsideBuilding ? '292px' : '248px',
            borderRadius: '18px',
            padding: '12px 14px',
            pointerEvents: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            boxShadow: 'var(--shadow-elevation-medium, 0 10px 30px rgba(0, 0, 0, 0.22))',
            background: 'var(--surface)',
            backdropFilter: 'blur(26px) saturate(185%)',
            fontFamily: FONT_SANS
          }}
        >
          {isInsideBuilding && roomMetrics ? (
            <>
              {/* Header: Room Name & Floor Badge */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                  <div
                    style={{
                      width: '30px',
                      height: '30px',
                      borderRadius: '10px',
                      background: 'var(--fill-control)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: 'var(--accent)',
                      flexShrink: 0
                    }}
                  >
                    <Building2 size={15} strokeWidth={2} />
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: '13px',
                        fontWeight: 700,
                        color: 'var(--label)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis'
                      }}
                    >
                      {roomMetrics.roomName}
                    </div>
                    <div
                      style={{
                        fontSize: '10px',
                        color: 'var(--label-secondary)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis'
                      }}
                    >
                      {insideBuildingName || 'Bangunan'}
                    </div>
                  </div>
                </div>

                <span
                  style={{
                    fontFamily: FONT_MONO,
                    fontVariantNumeric: 'tabular-nums',
                    fontSize: '10px',
                    fontWeight: 700,
                    color: 'var(--accent)',
                    background: 'var(--fill-control)',
                    padding: '4px 8px',
                    borderRadius: '9999px',
                    flexShrink: 0
                  }}
                >
                  Lt.{currentFloor}/{totalFloors}
                </span>
              </div>

              {/* Streamlined 2-Pill Telemetry: Temperature °C & Lighting Status */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => {
                    fp?.releasePointerLock();
                    setActiveMetricExplanation('temp');
                  }}
                  style={{
                    background: 'var(--surface-raised)',
                    border: 'none',
                    padding: '8px 10px',
                    borderRadius: '12px',
                    cursor: 'pointer',
                    textAlign: 'left',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '3px',
                    fontFamily: FONT_SANS
                  }}
                  title="Klik untuk info standar termal SNI"
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                      fontSize: '10px',
                      color: 'var(--label-secondary)'
                    }}
                  >
                    <Thermometer size={11} strokeWidth={2} style={{ color: 'var(--accent)' }} />
                    <span>Suhu</span>
                  </div>
                  <div
                    style={{
                      fontFamily: FONT_MONO,
                      fontVariantNumeric: 'tabular-nums',
                      fontSize: '13px',
                      fontWeight: 700,
                      color: 'var(--label)'
                    }}
                  >
                    {roomMetrics.temperatureC.toFixed(1)}°C
                  </div>
                  <div
                    style={{
                      fontSize: '10px',
                      fontWeight: 600,
                      color:
                        roomMetrics.temperatureC <= 27.6
                          ? 'var(--good, #10B981)'
                          : 'var(--warn, #F59E0B)'
                    }}
                  >
                    {roomMetrics.temperatureC <= 27.6 ? 'Termal Nyaman' : 'Hangat'}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    fp?.releasePointerLock();
                    setActiveMetricExplanation('lux');
                  }}
                  style={{
                    background: 'var(--surface-raised)',
                    border: 'none',
                    padding: '8px 10px',
                    borderRadius: '12px',
                    cursor: 'pointer',
                    textAlign: 'left',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '3px',
                    fontFamily: FONT_SANS
                  }}
                  title="Klik untuk info standar pencahayaan SNI"
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                      fontSize: '10px',
                      color: 'var(--label-secondary)'
                    }}
                  >
                    <Sun size={11} strokeWidth={2} style={{ color: 'var(--warn, #F59E0B)' }} />
                    <span>Cahaya</span>
                  </div>
                  <div
                    style={{
                      fontFamily: FONT_MONO,
                      fontVariantNumeric: 'tabular-nums',
                      fontSize: '13px',
                      fontWeight: 700,
                      color: 'var(--label)'
                    }}
                  >
                    {roomMetrics.lux} lx
                  </div>
                  <div
                    style={{
                      fontSize: '10px',
                      fontWeight: 600,
                      color:
                        roomMetrics.sniLuxStatus === 'Optimum (SNI)' || roomMetrics.sniLuxStatus === 'Cukup'
                          ? 'var(--good, #10B981)'
                          : 'var(--warn, #F59E0B)',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis'
                    }}
                  >
                    {roomMetrics.sniLuxStatus}
                  </div>
                </button>
              </div>
            </>
          ) : (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <div
                  style={{
                    width: '30px',
                    height: '30px',
                    borderRadius: '10px',
                    background: 'var(--fill-control)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: 'var(--accent)',
                    flexShrink: 0
                  }}
                >
                  {isDrivingMode ? <Car size={15} strokeWidth={2} /> : <Footprints size={15} strokeWidth={2} />}
                </div>
                <div>
                  <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--label)' }}>
                    {isDrivingMode ? 'Mode Berkendara' : 'Mode Pejalan Kaki'}
                  </div>
                  <div
                    style={{
                      fontSize: '10px',
                      color: 'var(--label-secondary)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '5px'
                    }}
                  >
                    {isDrivingMode ? (
                      <>
                        <span
                          style={{
                            width: '7px',
                            height: '7px',
                            borderRadius: '50%',
                            background: vehicleColorCss,
                            border: '1px solid rgba(7, 45, 89, 0.45)',
                            display: 'inline-block'
                          }}
                        />
                        <span>{vehicleLabel}</span>
                      </>
                    ) : (
                      <span>{isSeated ? 'Duduk Ergonomis' : 'Skala Manusia 1:1'}</span>
                    )}
                  </div>
                  {outdoorComfort && (
                    <div
                      style={{
                        marginTop: '3px',
                        fontFamily: FONT_MONO,
                        fontSize: '9.5px',
                        fontWeight: 700,
                        color: outdoorComfort.isShaded ? '#10B981' : 'var(--label-secondary)',
                      }}
                    >
                      {`${outdoorComfort.isShaded ? 'Teduh' : 'Terik'} · ${outdoorComfort.tempC.toFixed(1)}°C · ${outdoorComfort.noiseDba} dBA`}
                    </div>
                  )}
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
                <div
                  style={{
                    background: 'var(--surface-raised)',
                    borderRadius: '10px',
                    padding: '6px 8px'
                  }}
                >
                  <div style={{ fontSize: '9px', color: 'var(--label-secondary)' }}>Koordinat</div>
                  <div
                    style={{
                      fontFamily: FONT_MONO,
                      fontVariantNumeric: 'tabular-nums',
                      fontSize: '11px',
                      fontWeight: 700,
                      color: 'var(--label)',
                      marginTop: '1px'
                    }}
                  >
                    {fp?.position.x.toFixed(1)}, {fp?.position.z.toFixed(1)}
                  </div>
                </div>

                <div
                  style={{
                    background: 'var(--surface-raised)',
                    borderRadius: '10px',
                    padding: '6px 8px'
                  }}
                >
                  <div style={{ fontSize: '9px', color: 'var(--label-secondary)' }}>Elevasi</div>
                  <div
                    style={{
                      fontFamily: FONT_MONO,
                      fontVariantNumeric: 'tabular-nums',
                      fontSize: '11px',
                      fontWeight: 700,
                      color: 'var(--label)',
                      marginTop: '1px'
                    }}
                  >
                    {fp?.position.y.toFixed(2)} m
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* 5. The Arscity Architect Studio Drawer (Frosted Glass Full Drawer on [Tab] or [B]) */}
      {isFirstPerson && !isPhotoMode && isDrawerOpen && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: 'var(--scrim)',
            backdropFilter: 'blur(8px)',
            pointerEvents: 'auto',
            display: 'flex',
            alignItems: 'flex-end',
            justifyContent: 'center',
            zIndex: 80,
            fontFamily: FONT_SANS
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              fp?.toggleDrawer(false);
              triggerRefresh();
            }
          }}
        >
          <div
            style={{
              width: '92%',
              maxWidth: '960px',
              height: '520px',
              background: 'var(--surface)',
              backdropFilter: 'blur(30px) saturate(190%)',
              boxShadow: '0 -16px 48px rgba(0, 0, 0, 0.35)',
              borderTopLeftRadius: '24px',
              borderTopRightRadius: '24px',
              padding: '20px 24px',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px',
              animation: 'slideUp 0.22s cubic-bezier(0.16, 1, 0.3, 1)'
            }}
          >
            {/* Drawer Header */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div
                  style={{
                    width: '36px',
                    height: '36px',
                    borderRadius: '10px',
                    background: 'var(--fill-control)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: 'var(--accent)'
                  }}
                >
                  <PackageOpen size={20} strokeWidth={2.2} />
                </div>
                <div>
                  <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--label)' }}>
                    Katalog Studio Arsitek & Desain Interior
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--label-secondary)' }}>
                    Pilih item untuk langsung mengunci bidikan dan memasang di ruangan
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  fp?.toggleDrawer(false);
                  triggerRefresh();
                }}
                style={{
                  padding: '6px 12px',
                  borderRadius: '9999px',
                  fontSize: '11px',
                  fontWeight: 600,
                  fontFamily: FONT_SANS,
                  background: 'var(--surface-raised)',
                  border: 'none',
                  color: 'var(--label)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '5px',
                  cursor: 'pointer'
                }}
                title="Tutup Katalog dan Kunci Kursor (ESC)"
              >
                <X size={14} strokeWidth={2.2} />
                <span>Tutup</span>
                <span style={{ fontFamily: FONT_MONO, color: 'var(--accent)' }}>[ESC]</span>
              </button>
            </div>

            {/* Segmented Mode Tabs */}
            <div
              style={{
                display: 'flex',
                background: 'var(--fill-control)',
                borderRadius: '12px',
                padding: '3px',
                gap: '4px'
              }}
            >
              <button
                type="button"
                onClick={() => {
                  if (fp) {
                    fp.activeDockTab = 'furniture';
                    fp.activeTool = 'pointer';
                    triggerRefresh();
                  }
                }}
                style={{
                  flex: 1,
                  padding: '8px 14px',
                  fontSize: '12px',
                  fontFamily: FONT_SANS,
                  fontWeight: activeDockTab === 'furniture' ? 700 : 500,
                  borderRadius: '10px',
                  background: activeDockTab === 'furniture' ? 'var(--surface-raised)' : 'transparent',
                  border: 'none',
                  boxShadow: activeDockTab === 'furniture' ? '0 2px 8px rgba(0, 0, 0, 0.14)' : 'none',
                  color: activeDockTab === 'furniture' ? 'var(--accent)' : 'var(--label-secondary)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px'
                }}
              >
                <Sofa size={15} strokeWidth={2} />
                <span>Furnitur Interior ({isInsideBuilding ? 'Aktif' : 'Masuk Gedung'})</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (fp) {
                    fp.activeDockTab = 'exterior';
                    fp.activeTool = 'pointer';
                    triggerRefresh();
                  }
                }}
                style={{
                  flex: 1,
                  padding: '8px 14px',
                  fontSize: '12px',
                  fontFamily: FONT_SANS,
                  fontWeight: activeDockTab === 'exterior' ? 700 : 500,
                  borderRadius: '10px',
                  background: activeDockTab === 'exterior' ? 'var(--surface-raised)' : 'transparent',
                  border: 'none',
                  boxShadow: activeDockTab === 'exterior' ? '0 2px 8px rgba(0, 0, 0, 0.14)' : 'none',
                  color: activeDockTab === 'exterior' ? 'var(--accent)' : 'var(--label-secondary)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px'
                }}
              >
                <TreePine size={15} strokeWidth={2} />
                <span>Konstruksi & Lansekap</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (fp) {
                    fp.activeDockTab = 'tools';
                    triggerRefresh();
                  }
                }}
                style={{
                  flex: 1,
                  padding: '8px 14px',
                  fontSize: '12px',
                  fontFamily: FONT_SANS,
                  fontWeight: activeDockTab === 'tools' ? 700 : 500,
                  borderRadius: '10px',
                  background: activeDockTab === 'tools' ? 'var(--surface-raised)' : 'transparent',
                  border: 'none',
                  boxShadow: activeDockTab === 'tools' ? '0 2px 8px rgba(0, 0, 0, 0.14)' : 'none',
                  color: activeDockTab === 'tools' ? 'var(--accent)' : 'var(--label-secondary)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px'
                }}
              >
                <Paintbrush size={15} strokeWidth={2} />
                <span>Alat Arsitek & Material</span>
              </button>
            </div>

            {/* TAB 1 CONTENT: FURNITURE CATALOG */}
            {activeDockTab === 'furniture' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', flex: 1, overflow: 'hidden' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', overflowX: 'auto', paddingBottom: '2px' }}>
                  {[
                    { id: 'all', label: 'Semua' },
                    { id: 'living', label: 'Ruang Tamu' },
                    { id: 'bedroom', label: 'Kamar Tidur' },
                    { id: 'dining', label: 'Dapur & Makan' },
                    { id: 'office', label: 'Kantor' },
                    { id: 'commercial', label: 'Komersial' },
                    { id: 'bathroom', label: 'Kamar Mandi' },
                    { id: 'decor', label: 'Dekorasi & Lampu' }
                  ].map((chip) => (
                    <button
                      type="button"
                      key={chip.id}
                      onClick={() => setFurnitureCategory(chip.id)}
                      style={{
                        padding: '5px 12px',
                        fontSize: '11px',
                        fontFamily: FONT_SANS,
                        borderRadius: '9999px',
                        background: furnitureCategory === chip.id ? 'var(--accent)' : 'var(--surface-raised)',
                        border: 'none',
                        color: furnitureCategory === chip.id ? 'var(--on-accent, #072D59)' : 'var(--label-secondary)',
                        fontWeight: furnitureCategory === chip.id ? 700 : 500,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))',
                    gap: '10px',
                    overflowY: 'auto',
                    paddingRight: '4px'
                  }}
                >
                  {filteredFurniture.map((item) => {
                    const isSelected = selectedFurnitureId === item.id;
                    return (
                      <div
                        key={item.id}
                        onClick={() => {
                          if (fp) {
                            fp.selectedFurnitureId = item.id;
                            fp.activeDockTab = 'furniture';
                            fp.activeTool = 'pointer';
                            fp.toggleDrawer(false);
                            triggerRefresh();
                          }
                        }}
                        style={{
                          background: isSelected ? 'var(--fill-control)' : 'var(--surface-raised)',
                          boxShadow: isSelected ? 'inset 0 0 0 2px var(--accent)' : 'none',
                          borderRadius: '14px',
                          padding: '12px',
                          cursor: 'pointer',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '6px',
                          transition: 'all 0.12s ease'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--accent)' }}>
                            {getFurnitureIcon(item.category)}
                            <span style={{ fontSize: '10px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--label-secondary)' }}>
                              {item.category}
                            </span>
                          </div>
                          {item.isSeat && (
                            <span
                              style={{
                                fontFamily: FONT_MONO,
                                fontSize: '9px',
                                fontWeight: 700,
                                color: 'var(--good, #10B981)',
                                background: 'rgba(16, 185, 129, 0.14)',
                                padding: '2px 6px',
                                borderRadius: '9999px'
                              }}
                            >
                              DUDUK [F]
                            </span>
                          )}
                        </div>

                        <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--label)' }}>
                          {item.name}
                        </div>

                        <div style={{ fontSize: '10px', color: 'var(--label-secondary)', lineHeight: '1.35' }}>
                          {item.description}
                        </div>

                        <div
                          style={{
                            fontFamily: FONT_MONO,
                            fontVariantNumeric: 'tabular-nums',
                            fontSize: '9px',
                            color: 'var(--label-secondary)',
                            background: 'var(--fill-control)',
                            padding: '3px 7px',
                            borderRadius: '6px',
                            marginTop: 'auto',
                            alignSelf: 'flex-start'
                          }}
                        >
                          {item.width}m × {item.depth}m × {item.height}m
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* TAB 2 CONTENT: EXTERIOR CONSTRUCTION */}
            {activeDockTab === 'exterior' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', flex: 1, overflow: 'hidden' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', overflowX: 'auto', paddingBottom: '2px' }}>
                  {[
                    { id: 'all', label: 'Semua' },
                    { id: 'building', label: 'Bangunan Tropis' },
                    { id: 'flora', label: 'Pohon & Flora' },
                    { id: 'street_furniture', label: 'Fasilitas Publik' }
                  ].map((chip) => (
                    <button
                      type="button"
                      key={chip.id}
                      onClick={() => setExteriorCategory(chip.id)}
                      style={{
                        padding: '5px 12px',
                        fontSize: '11px',
                        fontFamily: FONT_SANS,
                        borderRadius: '9999px',
                        background: exteriorCategory === chip.id ? 'var(--accent)' : 'var(--surface-raised)',
                        border: 'none',
                        color: exteriorCategory === chip.id ? 'var(--on-accent, #072D59)' : 'var(--label-secondary)',
                        fontWeight: exteriorCategory === chip.id ? 700 : 500,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))',
                    gap: '10px',
                    overflowY: 'auto',
                    paddingRight: '4px'
                  }}
                >
                  {filteredExterior.map((item) => {
                    const isSelected = selectedExteriorId === item.id;
                    return (
                      <div
                        key={item.id}
                        onClick={() => {
                          if (fp) {
                            fp.selectedExteriorId = item.id;
                            fp.activeDockTab = 'exterior';
                            fp.activeTool = 'pointer';
                            fp.toggleDrawer(false);
                            triggerRefresh();
                          }
                        }}
                        style={{
                          background: isSelected ? 'var(--fill-control)' : 'var(--surface-raised)',
                          boxShadow: isSelected ? 'inset 0 0 0 2px var(--accent)' : 'none',
                          borderRadius: '14px',
                          padding: '12px',
                          cursor: 'pointer',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '6px',
                          transition: 'all 0.12s ease'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--accent)' }}>
                          {getExteriorIcon(item.category)}
                          <span style={{ fontSize: '10px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--label-secondary)' }}>
                            {item.category === 'building' ? 'Gedung' : item.category === 'flora' ? 'Pohon' : 'Fasilitas'}
                          </span>
                        </div>

                        <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--label)' }}>
                          {item.name}
                        </div>

                        <div style={{ fontSize: '10px', color: 'var(--label-secondary)', lineHeight: '1.35' }}>
                          {item.description}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* TAB 3 CONTENT: TOOLS & MATERIAL SURFACE PAINTER */}
            {activeDockTab === 'tools' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', flex: 1, overflowY: 'auto' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, color: 'var(--label)' }}>
                      <Paintbrush size={15} strokeWidth={2} style={{ color: 'var(--accent)' }} />
                      <span>Pengecat Material Dinding & Lantai</span>
                      <span style={{ fontFamily: FONT_MONO, color: 'var(--accent)' }}>[C]</span>
                    </div>
                    <span style={{ fontSize: '10px', color: 'var(--label-secondary)' }}>
                      Klik material untuk langsung mengaktifkan kuas
                    </span>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '8px' }}>
                    {FIRST_PERSON_MATERIAL_PALETTE.map((mat) => {
                      const isSelected = selectedMaterialId === mat.id && activeTool === 'material_painter';
                      return (
                        <div
                          key={mat.id}
                          onClick={() => {
                            if (fp) {
                              fp.selectedMaterialId = mat.id;
                              fp.activeTool = 'material_painter';
                              fp.clearLaserMeasure();
                              fp.toggleDrawer(false);
                              triggerRefresh();
                            }
                          }}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            background: isSelected ? 'var(--fill-control)' : 'var(--surface-raised)',
                            boxShadow: isSelected ? 'inset 0 0 0 2px var(--accent)' : 'none',
                            borderRadius: '12px',
                            padding: '9px 11px',
                            cursor: 'pointer'
                          }}
                        >
                          <div
                            style={{
                              width: '20px',
                              height: '20px',
                              borderRadius: '50%',
                              backgroundColor: mat.previewColor,
                              boxShadow: '0 2px 4px rgba(0,0,0,0.18)',
                              flexShrink: 0
                            }}
                          />
                          <div style={{ display: 'flex', flexDirection: 'column' }}>
                            <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--label)' }}>{mat.name}</span>
                            <span style={{ fontFamily: FONT_MONO, fontSize: '9px', color: 'var(--label-secondary)' }}>
                              R:{mat.roughness} M:{mat.metalness}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Laser Measure & Auto-Furnish Quick Cards (Zero Separator Lines) */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <div
                    onClick={() => {
                      if (fp) {
                        fp.activeTool = 'laser_measure';
                        fp.toggleDrawer(false);
                        triggerRefresh();
                      }
                    }}
                    style={{
                      background: activeTool === 'laser_measure' ? 'var(--fill-control)' : 'var(--surface-raised)',
                      boxShadow: activeTool === 'laser_measure' ? 'inset 0 0 0 2px var(--accent)' : 'none',
                      borderRadius: '14px',
                      padding: '12px 14px',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px'
                    }}
                  >
                    <div
                      style={{
                        width: '34px',
                        height: '34px',
                        borderRadius: '10px',
                        background: 'var(--fill-control)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: 'var(--accent)',
                        flexShrink: 0
                      }}
                    >
                      <Ruler size={18} strokeWidth={2} />
                    </div>
                    <div>
                      <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--label)' }}>
                        Pita Laser Pengukur Jarak <span style={{ fontFamily: FONT_MONO, color: 'var(--accent)' }}>[M]</span>
                      </div>
                      <div style={{ fontSize: '10px', color: 'var(--label-secondary)' }}>
                        Klik 2 titik di dunia untuk mengukur jarak presisi 3D
                      </div>
                    </div>
                  </div>

                  <div
                    onClick={() => {
                      if (fp && isInsideBuilding) {
                        fp.autoFurnishCurrentRoom();
                        fp.toggleDrawer(false);
                        triggerRefresh();
                      }
                    }}
                    style={{
                      background: 'var(--surface-raised)',
                      borderRadius: '14px',
                      padding: '12px 14px',
                      cursor: isInsideBuilding ? 'pointer' : 'not-allowed',
                      opacity: isInsideBuilding ? 1 : 0.55,
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px'
                    }}
                  >
                    <div
                      style={{
                        width: '34px',
                        height: '34px',
                        borderRadius: '10px',
                        background: 'rgba(16, 185, 129, 0.14)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: 'var(--good, #10B981)',
                        flexShrink: 0
                      }}
                    >
                      <Wand2 size={18} strokeWidth={2} />
                    </div>
                    <div>
                      <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--label)' }}>
                        Tata Otomatis Ruangan
                      </div>
                      <div style={{ fontSize: '10px', color: 'var(--label-secondary)' }}>
                        Isi ruangan dengan paket perabot standar SNI
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 6. Matte Pastel GTA Driving Bar / Boarding Pill / Hands-Free & Builder Hotbar */}
      {isFirstPerson && !isPhotoMode && !isDrawerOpen && !isDrivingMode && !isRidingTrain && nearbyTrainLabel && (
        <button
          type="button"
          onClick={() => {
            if (fp) {
              fp.boardNearestTrain(22.0);
              fp.lockPointer();
              triggerRefresh();
            }
          }}
          className="arscity-hud-panel interactive"
          style={{
            position: 'absolute',
            bottom: nearbyVehicle ? '138px' : '94px',
            left: '50%',
            transform: 'translateX(-50%)',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            padding: '7px 14px',
            borderRadius: '9999px',
            border: '1.5px solid #FC8296',
            color: '#D3EFFA',
            fontSize: '12px',
            fontWeight: 700,
            fontFamily: FONT_SANS,
            cursor: 'pointer',
            zIndex: 60,
          }}
        >
          <TrainFront size={14} strokeWidth={2.2} color="#FC8296" />
          <span style={{ fontFamily: FONT_MONO, color: '#FC8296' }}>[F]</span>
          <span>Naik / Ikuti Kereta — {nearbyTrainLabel}</span>
        </button>
      )}

      {isFirstPerson && !isPhotoMode && !isDrawerOpen && isRidingTrain && (
        <div
          data-testid="train-rider-hud"
          className="arscity-hud-panel interactive"
          style={{
            position: 'absolute',
            bottom: '22px',
            left: '50%',
            transform: 'translateX(-50%)',
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
            padding: '8px 16px',
            borderRadius: '9999px',
            color: '#D3EFFA',
            fontFamily: FONT_SANS,
            fontSize: '12px',
            fontWeight: 700,
            zIndex: 62,
          }}
        >
          <TrainFront size={15} strokeWidth={2.2} color="#FC8296" />
          <span>{activeTrainLabel || 'Kereta Nusantara'}</span>
          <span style={{ fontFamily: FONT_MONO, color: '#D3EFFA', opacity: 0.9 }}>
            {trainSpeedKmh} km/j
          </span>
          {trainActiveStationName && (
            <span style={{ color: '#FC8296', fontSize: '11px' }}>
              Berhenti: {trainActiveStationName}
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              fp?.exitTrain();
              triggerRefresh();
            }}
            style={{
              padding: '4px 10px',
              borderRadius: '9999px',
              border: '1px solid rgba(7, 26, 56, 0.25)',
              background: '#FC8296',
              color: '#072D59',
              fontSize: '11px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            [F / Esc] Turun di Stasiun
          </button>
        </div>
      )}

      {isFirstPerson && !isPhotoMode && !isDrawerOpen && !isDrivingMode && nearbyVehicle && (
        <button
          type="button"
          onClick={() => {
            if (fp) {
              fp.enterNearestVehicle(7.5);
              fp.lockPointer();
              triggerRefresh();
            }
          }}
          style={{
            position: 'absolute',
            bottom: '76px',
            left: '50%',
            transform: 'translateX(-50%)',
            background: '#072D59',
            border: '1.5px solid #FD6E8E',
            color: '#DBF2FC',
            borderRadius: '9999px',
            padding: '6px 14px',
            fontSize: '11px',
            fontWeight: 700,
            fontFamily: FONT_SANS,
            boxShadow: '0 3px 0 rgba(7, 45, 89, 0.35)',
            cursor: 'pointer',
            zIndex: 55,
            pointerEvents: 'auto',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px'
          }}
        >
          <Car size={13} strokeWidth={2.2} color="#FD6E8E" />
          <span style={{ fontFamily: FONT_MONO, color: '#FD6E8E' }}>[F]</span>
          <span>Kendarai {nearbyVehicle.label}</span>
        </button>
      )}

      {isFirstPerson && !isPhotoMode && !isDrawerOpen && isDrivingMode && (
        <div
          data-testid="driving-telemetry-bar"
          style={{
            position: 'absolute',
            bottom: '20px',
            left: '50%',
            transform: 'translateX(-50%)',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '7px 14px',
            borderRadius: '9999px',
            background: '#072D59',
            border: '1.5px solid #DBF2FC',
            boxShadow: '0 4px 0 rgba(7, 45, 89, 0.35)',
            color: '#DBF2FC',
            fontSize: '11px',
            fontWeight: 600,
            fontFamily: FONT_SANS,
            zIndex: 55,
            pointerEvents: 'auto',
            whiteSpace: 'nowrap'
          }}
        >
          <span
            style={{
              padding: '3px 8px',
              borderRadius: '9999px',
              background: vehicleGear === 'R' ? '#FD6E8E' : '#DBF2FC',
              color: '#072D59',
              fontFamily: FONT_MONO,
              fontWeight: 800,
              fontSize: '11px'
            }}
          >
            {vehicleGear}
          </span>

          <div
            style={{
              display: 'inline-flex',
              alignItems: 'baseline',
              gap: '4px',
              paddingRight: '4px'
            }}
          >
            <span
              style={{
                fontFamily: FONT_MONO,
                fontVariantNumeric: 'tabular-nums',
                fontSize: '15px',
                fontWeight: 800,
                color: '#DBF2FC'
              }}
            >
              {vehicleSpeedKmh}
            </span>
            <span style={{ fontFamily: FONT_MONO, fontSize: '10px', color: 'rgba(219, 242, 252, 0.78)' }}>
              KM/H
            </span>
          </div>

          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              padding: '3px 9px',
              borderRadius: '9999px',
              background: 'rgba(219, 242, 252, 0.12)',
              color: '#DBF2FC',
              fontSize: '10.5px',
              fontWeight: 700
            }}
          >
            <span
              style={{
                width: '8px',
                height: '8px',
                borderRadius: '50%',
                background: vehicleColorCss,
                border: '1px solid rgba(255, 255, 255, 0.45)'
              }}
            />
            <span>{vehicleLabel}</span>
          </span>

          {vehicleFloodDepth > 0.05 && (
            <span
              style={{
                padding: '3px 8px',
                borderRadius: '9999px',
                background: '#FC8296',
                color: '#072D59',
                fontFamily: FONT_MONO,
                fontSize: '9.5px',
                fontWeight: 800,
              }}
            >
              {`GENANGAN ${Math.round(vehicleFloodDepth * 100)}cm`}
            </span>
          )}

          <button
            type="button"
            onClick={() => {
              fp?.toggleVehicleCameraMode();
              fp?.lockPointer();
              triggerRefresh();
            }}
            style={{
              background: 'rgba(219, 242, 252, 0.14)',
              color: '#DBF2FC',
              border: '1px solid rgba(219, 242, 252, 0.35)',
              borderRadius: '9999px',
              padding: '4px 10px',
              fontSize: '10.5px',
              fontWeight: 700,
              fontFamily: FONT_SANS,
              cursor: 'pointer'
            }}
          >
            <span style={{ fontFamily: FONT_MONO, color: '#FD6E8E', marginRight: '4px' }}>[C]</span>
            {vehicleCameraMode === 'chase' ? 'Kamera Kejar' : 'Kamera Kokpit'}
          </button>

          <button
            type="button"
            onClick={() => {
              fp?.toggleVehicleHeadlightManual();
              fp?.lockPointer();
              triggerRefresh();
            }}
            style={{
              background: isVehicleHeadlightOn ? '#DBF2FC' : 'rgba(219, 242, 252, 0.14)',
              color: isVehicleHeadlightOn ? '#072D59' : '#DBF2FC',
              border: '1px solid rgba(219, 242, 252, 0.35)',
              borderRadius: '9999px',
              padding: '4px 10px',
              fontSize: '10.5px',
              fontWeight: 700,
              fontFamily: FONT_SANS,
              cursor: 'pointer'
            }}
          >
            <span style={{ fontFamily: FONT_MONO, marginRight: '4px' }}>[L]</span>
            Lampu
          </button>

          <button
            type="button"
            onClick={() => {
              fp?.honkVehicleHorn();
              fp?.lockPointer();
            }}
            style={{
              background: 'rgba(219, 242, 252, 0.14)',
              color: '#DBF2FC',
              border: '1px solid rgba(219, 242, 252, 0.35)',
              borderRadius: '9999px',
              padding: '4px 10px',
              fontSize: '10.5px',
              fontWeight: 700,
              fontFamily: FONT_SANS,
              cursor: 'pointer'
            }}
          >
            <span style={{ fontFamily: FONT_MONO, marginRight: '4px' }}>[G]</span>
            Klakson
          </button>

          <button
            type="button"
            onClick={() => {
              fp?.exitVehicle(true);
              fp?.lockPointer();
              triggerRefresh();
            }}
            style={{
              background: '#FD6E8E',
              color: '#072D59',
              border: 'none',
              borderRadius: '9999px',
              padding: '4px 11px',
              fontSize: '10.5px',
              fontWeight: 800,
              fontFamily: FONT_SANS,
              cursor: 'pointer'
            }}
          >
            <span style={{ fontFamily: FONT_MONO, marginRight: '4px' }}>[F]</span>
            Keluar Mobil
          </button>
        </div>
      )}

      {isFirstPerson && !isPhotoMode && !isDrawerOpen && !isDrivingMode && isSeated && (
        <button
          type="button"
          onClick={() => {
            if (fp) {
              fp.standUp();
              fp.lockPointer();
              triggerRefresh();
            }
          }}
          style={{
            position: 'absolute',
            bottom: '76px',
            left: '50%',
            transform: 'translateX(-50%)',
            background: '#072D59',
            border: '1.5px solid #FD6E8E',
            color: '#DBF2FC',
            borderRadius: '9999px',
            padding: '6px 14px',
            fontSize: '11px',
            fontWeight: 700,
            fontFamily: FONT_SANS,
            boxShadow: '0 3px 0 rgba(7, 45, 89, 0.35)',
            cursor: 'pointer',
            zIndex: 55,
            pointerEvents: 'auto'
          }}
        >
          <span style={{ fontFamily: FONT_MONO, color: '#FD6E8E', marginRight: '6px' }}>[Spasi / F]</span>
          Berdiri Kembali
        </button>
      )}

      {isFirstPerson && !isPhotoMode && !isDrawerOpen && !isDrivingMode && isHandsFree && (
        <div
          style={{
            position: 'absolute',
            bottom: '20px',
            left: '50%',
            transform: 'translateX(-50%)',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '7px 14px',
            borderRadius: '9999px',
            background: '#072D59',
            border: '1.5px solid #DBF2FC',
            boxShadow: '0 4px 0 rgba(7, 45, 89, 0.35)',
            color: '#DBF2FC',
            fontSize: '11px',
            fontWeight: 600,
            fontFamily: FONT_SANS,
            zIndex: 55,
            pointerEvents: 'auto',
            whiteSpace: 'nowrap'
          }}
        >
          <button
            type="button"
            onClick={() => {
              if (fp) {
                fp.toggleHandsFreeMode();
                fp.lockPointer();
              } else {
                useUIStore.getState().toggleFpHandsFreeMode();
              }
              triggerRefresh();
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              background: 'transparent',
              border: 'none',
              padding: '2px 4px',
              color: '#DBF2FC',
              fontSize: '11px',
              fontWeight: 700,
              fontFamily: FONT_SANS,
              cursor: 'pointer'
            }}
            title="Alihkan Hands-Free / Mode Tata Perabot [H]"
          >
            <span style={{ width: '7px', height: '7px', borderRadius: '50%', background: '#FD6E8E' }} />
            <span style={{ fontFamily: FONT_MONO, color: '#FD6E8E' }}>[H]</span>
            <span>Hands-Free Aktif</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (fp) {
                fp.setHandsFreeMode(false);
                fp.lockPointer();
                triggerRefresh();
              }
            }}
            style={{
              background: '#DBF2FC',
              color: '#072D59',
              border: 'none',
              borderRadius: '9999px',
              padding: '4px 10px',
              fontSize: '10.5px',
              fontWeight: 700,
              fontFamily: FONT_SANS,
              cursor: 'pointer'
            }}
          >
            <span style={{ fontFamily: FONT_MONO }}>[Tab]</span> Buka Mode Tata Perabot
          </button>
          <button
            type="button"
            onClick={() => {
              if (fp) {
                fp.toggleGhostWalkXRay();
                fp.lockPointer();
                triggerRefresh();
              }
            }}
            style={{
              background: isXRay ? '#FD6E8E' : 'rgba(219, 242, 252, 0.14)',
              color: isXRay ? '#072D59' : '#DBF2FC',
              border: '1px solid rgba(219, 242, 252, 0.35)',
              borderRadius: '9999px',
              padding: '4px 10px',
              fontSize: '10.5px',
              fontWeight: 700,
              fontFamily: FONT_SANS,
              cursor: 'pointer'
            }}
          >
            <span style={{ fontFamily: FONT_MONO }}>[N]</span> Tembus Gedung (X-Ray)
          </button>
          {isInsideBuilding && totalFloors > 1 && (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', marginLeft: '2px' }}>
              {Array.from({ length: totalFloors }, (_, i) => i + 1).map((fl) => (
                <button
                  key={fl}
                  type="button"
                  onClick={() => {
                    fp?.goToFloor(fl);
                    fp?.lockPointer();
                    triggerRefresh();
                  }}
                  style={{
                    background: fl === currentFloor ? '#FD6E8E' : 'rgba(219, 242, 252, 0.14)',
                    color: fl === currentFloor ? '#072D59' : '#DBF2FC',
                    border: 'none',
                    borderRadius: '9999px',
                    padding: '3px 7px',
                    fontSize: '10px',
                    fontWeight: 700,
                    fontFamily: FONT_MONO,
                    cursor: 'pointer'
                  }}
                >
                  Lt.{fl}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              fp?.releasePointerLock();
              setCameraMode('orbit');
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              background: 'rgba(219, 242, 252, 0.12)',
              color: '#DBF2FC',
              border: '1px solid rgba(219, 242, 252, 0.3)',
              borderRadius: '9999px',
              padding: '4px 10px',
              fontSize: '10.5px',
              fontWeight: 700,
              fontFamily: FONT_SANS,
              cursor: 'pointer'
            }}
            title="Keluar ke Mode Orbit (ESC)"
          >
            <X size={12} strokeWidth={2.2} />
            <span>Orbit</span>
          </button>
        </div>
      )}

      {isFirstPerson && !isPhotoMode && !isDrawerOpen && !isDrivingMode && !isHandsFree && (
        <div
          style={{
            position: 'absolute',
            bottom: '22px',
            left: '50%',
            transform: 'translateX(-50%)',
            height: '64px',
            background: '#072D59',
            border: '1.5px solid #DBF2FC',
            boxShadow: '0 4px 0 rgba(7, 45, 89, 0.35)',
            borderRadius: '20px',
            padding: '7px 12px',
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            zIndex: 55,
            pointerEvents: 'auto',
            fontFamily: FONT_SANS
          }}
        >
          {/* Left: Catalog Drawer Button */}
          <button
            type="button"
            onClick={() => {
              if (fp) fp.toggleDrawer(true);
              triggerRefresh();
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '8px 12px',
              background: '#DBF2FC',
              border: 'none',
              borderRadius: '12px',
              color: '#072D59',
              fontSize: '11px',
              fontWeight: 700,
              fontFamily: FONT_SANS,
              cursor: 'pointer'
            }}
            title="Buka Katalog Lengkap [Tab]"
          >
            <PackageOpen size={15} strokeWidth={2.2} />
            <span style={{ fontFamily: FONT_MONO }}>[Tab]</span>
            <span>Katalog</span>
          </button>

          {/* Center: 9 Curated Fast-Access Hotbar Slots */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            {hotbarItems.map((item, idx) => {
              const isSelected = isInsideBuilding
                ? selectedFurnitureId === item.id && activeTool === 'pointer'
                : selectedExteriorId === item.id && activeTool === 'pointer';

              return (
                <button
                  type="button"
                  key={item.id}
                  onClick={() => {
                    if (fp) {
                      fp.selectHotbarIndex(idx);
                      fp.lockPointer();
                      triggerRefresh();
                    }
                  }}
                  style={{
                    position: 'relative',
                    width: '68px',
                    height: '50px',
                    borderRadius: '12px',
                    background: isSelected ? 'var(--fill-control)' : 'var(--surface-raised)',
                    border: 'none',
                    boxShadow: isSelected ? 'inset 0 0 0 2px var(--accent)' : 'none',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: '3px 4px',
                    cursor: 'pointer',
                    color: isSelected ? 'var(--accent)' : 'var(--label)',
                    transition: 'all 0.12s ease',
                    fontFamily: FONT_SANS
                  }}
                  title={`[${idx + 1}] ${item.name}`}
                >
                  <span
                    style={{
                      position: 'absolute',
                      top: '3px',
                      left: '5px',
                      fontFamily: FONT_MONO,
                      fontVariantNumeric: 'tabular-nums',
                      fontSize: '9px',
                      fontWeight: 700,
                      color: isSelected ? 'var(--accent)' : 'var(--label-secondary)'
                    }}
                  >
                    {idx + 1}
                  </span>

                  <div style={{ marginTop: '5px' }}>
                    {isInsideBuilding
                      ? getFurnitureIcon((item as FurnitureCatalogItem).category)
                      : getExteriorIcon((item as ExteriorCatalogItem).category)}
                  </div>

                  <span
                    style={{
                      fontSize: '8.5px',
                      fontWeight: 600,
                      maxWidth: '62px',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      marginTop: '2px',
                      fontFamily: FONT_SANS
                    }}
                  >
                    {item.shortLabel}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Right: Quick Tools (Painter [C], Laser [M], Light [L], Photo [P], Floor, Exit) */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <button
              type="button"
              onClick={() => {
                if (fp) {
                  fp.cancelGrabFurniture();
                  fp.activeTool = activeTool === 'material_painter' ? 'pointer' : 'material_painter';
                  fp.clearLaserMeasure();
                  fp.lockPointer();
                  triggerRefresh();
                }
              }}
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '10px',
                background: activeTool === 'material_painter' ? 'var(--accent)' : 'var(--surface-raised)',
                color: activeTool === 'material_painter' ? 'var(--on-accent, #072D59)' : 'var(--label)',
                border: 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer'
              }}
              title="Kuas Material Permukaan [C]"
            >
              <Paintbrush size={15} strokeWidth={2} />
            </button>

            <button
              type="button"
              onClick={() => {
                if (fp) {
                  fp.cancelGrabFurniture();
                  fp.activeTool = activeTool === 'laser_measure' ? 'pointer' : 'laser_measure';
                  if (fp.activeTool === 'pointer') fp.clearLaserMeasure();
                  fp.lockPointer();
                  triggerRefresh();
                }
              }}
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '10px',
                background: activeTool === 'laser_measure' ? 'var(--accent)' : 'var(--surface-raised)',
                color: activeTool === 'laser_measure' ? 'var(--on-accent, #072D59)' : 'var(--label)',
                border: 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer'
              }}
              title="Pita Laser Pengukur Jarak [M]"
            >
              <Ruler size={15} strokeWidth={2} />
            </button>

            <button
              type="button"
              onClick={() => {
                if (fp) {
                  fp.toggleCeilingLight();
                  fp.lockPointer();
                  triggerRefresh();
                }
              }}
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '10px',
                background: fp?.isCeilingLightOn ? 'rgba(245, 158, 11, 0.2)' : 'var(--surface-raised)',
                color: fp?.isCeilingLightOn ? 'var(--warn, #F59E0B)' : 'var(--label)',
                border: 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer'
              }}
              title="Lampu Plafon 2 Ruangan Terdekat [L]"
            >
              <Lightbulb size={15} strokeWidth={2} />
            </button>

            <button
              type="button"
              onClick={() => {
                if (fp) {
                  fp.setPhotoModeActive(true);
                }
                setIsPhotoMode(true);
              }}
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '10px',
                background: 'var(--surface-raised)',
                color: 'var(--label)',
                border: 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer'
              }}
              title="Mode Kamera DSLR [P]"
            >
              <Camera size={15} strokeWidth={2} />
            </button>

            {isInsideBuilding && totalFloors > 1 && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  background: 'var(--surface-raised)',
                  borderRadius: '10px',
                  padding: '4px 7px'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '3px' }}>
                  {Array.from({ length: totalFloors }, (_, i) => i + 1).map((fl) => (
                    <button
                      key={fl}
                      type="button"
                      onClick={() => {
                        fp?.goToFloor(fl);
                        fp?.lockPointer();
                        triggerRefresh();
                      }}
                      style={{
                        background: fl === currentFloor ? 'var(--accent)' : 'transparent',
                        color: fl === currentFloor ? 'var(--on-accent, #072D59)' : 'var(--label)',
                        border: 'none',
                        borderRadius: '6px',
                        padding: '2px 5px',
                        cursor: 'pointer',
                        fontSize: '10px',
                        fontWeight: fl === currentFloor ? 700 : 500,
                        fontFamily: FONT_MONO
                      }}
                      title={`Pindah ke Lantai ${fl}`}
                    >
                      Lt. {fl}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    fp?.traverseFloor('up');
                    fp?.lockPointer();
                    triggerRefresh();
                  }}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    padding: '2px',
                    cursor: 'pointer',
                    color: 'var(--accent)',
                    display: 'flex',
                    alignItems: 'center'
                  }}
                  title="Naik Lantai"
                >
                  <ChevronUp size={13} strokeWidth={2.5} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    fp?.traverseFloor('down');
                    fp?.lockPointer();
                    triggerRefresh();
                  }}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    padding: '2px',
                    cursor: 'pointer',
                    color: 'var(--accent)',
                    display: 'flex',
                    alignItems: 'center'
                  }}
                  title="Turun Lantai"
                >
                  <ChevronDown size={13} strokeWidth={2.5} />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                if (fp) {
                  fp.toggleHandsFreeMode();
                } else {
                  useUIStore.getState().toggleFpHandsFreeMode();
                }
                triggerRefresh();
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '5px',
                padding: '8px 11px',
                background: '#0A3B73',
                border: '1px solid rgba(219, 242, 252, 0.35)',
                borderRadius: '10px',
                color: '#DBF2FC',
                fontSize: '11px',
                fontWeight: 700,
                fontFamily: FONT_SANS,
                cursor: 'pointer'
              }}
              title="Kembali ke Hands-Free Mode (Jelajah Murni) [H]"
            >
              <Hand size={13} strokeWidth={2} />
              <span style={{ fontFamily: FONT_MONO }}>[H]</span>
              <span>Hands-Free</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (fp) {
                  fp.toggleGhostWalkXRay();
                } else {
                  useUIStore.getState().toggleFpGhostWalkXRay();
                }
                triggerRefresh();
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '5px',
                padding: '8px 11px',
                background: isXRayGhost ? '#FD6E8E' : '#0A3B73',
                border: '1px solid rgba(219, 242, 252, 0.35)',
                borderRadius: '10px',
                color: isXRayGhost ? '#072D59' : '#DBF2FC',
                fontSize: '11px',
                fontWeight: 700,
                fontFamily: FONT_SANS,
                cursor: 'pointer'
              }}
              title="Toggle Mode Tembus Gedung & X-Ray [N]"
            >
              <Eye size={13} strokeWidth={2} />
              <span style={{ fontFamily: FONT_MONO }}>[N]</span>
              <span>X-Ray</span>
            </button>

            <button
              type="button"
              onClick={() => {
                fp?.releasePointerLock();
                setCameraMode('orbit');
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                padding: '8px 12px',
                background: '#DBF2FC',
                border: '1px solid #072D59',
                borderRadius: '10px',
                color: '#072D59',
                fontSize: '11px',
                fontWeight: 700,
                fontFamily: FONT_SANS,
                cursor: 'pointer'
              }}
              title="Keluar ke Mode Orbit (ESC)"
            >
              <X size={13} strokeWidth={2} />
              <span>Orbit</span>
            </button>
          </div>
        </div>
      )}

      {/* 7. Unified Architectural Photo Mode is rendered exclusively by PhotoModeOverlay across Orbit, Drone, & First-Person */}

      {/* 8. Pointer Lock Released Overlay */}
      {isFirstPerson && !isLocked && !isPhotoMode && !isDrawerOpen && !showGuide && !activeMetricExplanation && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: 'var(--scrim)',
            backdropFilter: 'blur(6px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 40,
            pointerEvents: 'auto',
            fontFamily: FONT_SANS
          }}
          onClick={() => {
            if (fp) {
              fp.lockPointer();
            } else if (engine?.renderer?.domElement) {
              engine.renderer.domElement.requestPointerLock?.();
            }
          }}
        >
          <div
            style={{
              background: '#072D59',
              border: '2px solid #DBF2FC',
              borderRadius: '20px',
              padding: '24px 32px',
              boxShadow: '0 6px 0 #051E3D',
              textAlign: 'center',
              maxWidth: '390px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '12px',
              cursor: 'pointer'
            }}
            onClick={(e) => {
              e.stopPropagation();
              if (fp) {
                fp.lockPointer();
              } else if (engine?.renderer?.domElement) {
                engine.renderer.domElement.requestPointerLock?.();
              }
            }}
          >
            <div
              style={{
                width: '44px',
                height: '44px',
                borderRadius: '50%',
                background: '#DBF2FC',
                color: '#072D59',
                border: '1.5px solid #FD6E8E',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <Footprints size={22} strokeWidth={1.9} />
            </div>
            <div>
              <h3 style={{ fontSize: '15px', fontWeight: 700, color: '#DBF2FC', margin: '0 0 4px' }}>
                Navigasi Dijeda
              </h3>
              <p style={{ fontSize: '12px', color: 'rgba(219, 242, 252, 0.84)', lineHeight: 1.45, margin: 0 }}>
                Kursor dilepas. Klik untuk mengunci kursor dan melanjutkan eksplorasi.
              </p>
            </div>
            <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
              <button
                type="button"
                onClick={() => {
                  if (fp) {
                    fp.lockPointer();
                  } else if (engine?.renderer?.domElement) {
                    engine.renderer.domElement.requestPointerLock?.();
                  }
                }}
                style={{
                  padding: '8px 18px',
                  borderRadius: '10px',
                  background: '#FD6E8E',
                  color: '#072D59',
                  border: '1.5px solid #072D59',
                  fontSize: '12px',
                  fontWeight: 700,
                  fontFamily: FONT_SANS,
                  cursor: 'pointer'
                }}
              >
                Lanjut Eksplorasi
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setCameraMode('orbit');
                }}
                style={{
                  padding: '8px 14px',
                  borderRadius: '10px',
                  background: '#DBF2FC',
                  color: '#072D59',
                  border: '1.5px solid #072D59',
                  fontSize: '12px',
                  fontWeight: 600,
                  fontFamily: FONT_SANS,
                  cursor: 'pointer'
                }}
              >
                Orbit <span style={{ fontFamily: FONT_MONO }}>[ESC]</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 9. Controls Guide Modal */}
      {showGuide && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'var(--scrim)',
            backdropFilter: 'blur(12px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 100000,
            pointerEvents: 'auto',
            fontFamily: FONT_SANS
          }}
          onClick={() => {
            setShowGuide(false);
            fp?.lockPointer();
          }}
        >
          <div
            style={{
              background: 'var(--surface)',
              borderRadius: '20px',
              padding: '24px',
              maxWidth: '480px',
              width: '92%',
              boxShadow: '0 24px 48px rgba(0, 0, 0, 0.28)',
              display: 'flex',
              flexDirection: 'column',
              gap: '16px'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <div
                  style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: '8px',
                    background: 'var(--fill-control)',
                    color: 'var(--accent)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}
                >
                  <Footprints size={18} strokeWidth={1.75} />
                </div>
                <div>
                  <h3 style={{ fontSize: '15px', fontWeight: 700, color: 'var(--label)', margin: 0 }}>
                    Panduan Pejalan Kaki
                  </h3>
                  <p style={{ fontSize: '11px', color: 'var(--label-secondary)', margin: 0 }}>
                    Navigasi fisik • Interaksi ruang • Studio arsitek
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowGuide(false);
                  fp?.lockPointer();
                }}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--label-secondary)',
                  cursor: 'pointer',
                  padding: '4px'
                }}
              >
                <X size={18} />
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '10px' }}>
              <div style={{ background: 'var(--surface-raised)', padding: '10px 12px', borderRadius: '12px' }}>
                <div style={{ fontFamily: FONT_MONO, fontSize: '11px', fontWeight: 700, color: 'var(--accent)', marginBottom: '2px' }}>
                  W A S D / Shift
                </div>
                <div style={{ fontSize: '11px', color: 'var(--label-secondary)' }}>
                  Berjalan mulus dan sprint di jalan maupun tangga
                </div>
              </div>
              <div style={{ background: 'var(--surface-raised)', padding: '10px 12px', borderRadius: '12px' }}>
                <div style={{ fontFamily: FONT_MONO, fontSize: '11px', fontWeight: 700, color: 'var(--accent)', marginBottom: '2px' }}>
                  Tab / B
                </div>
                <div style={{ fontSize: '11px', color: 'var(--label-secondary)' }}>
                  Buka katalog perabot, bangunan, dan material
                </div>
              </div>
              <div style={{ background: 'var(--surface-raised)', padding: '10px 12px', borderRadius: '12px' }}>
                <div style={{ fontFamily: FONT_MONO, fontSize: '11px', fontWeight: 700, color: 'var(--accent)', marginBottom: '2px' }}>
                  G / V / X
                </div>
                <div style={{ fontSize: '11px', color: 'var(--label-secondary)' }}>
                  Geser posisi, salin cepat, atau hapus perabot
                </div>
              </div>
              <div style={{ background: 'var(--surface-raised)', padding: '10px 12px', borderRadius: '12px' }}>
                <div style={{ fontFamily: FONT_MONO, fontSize: '11px', fontWeight: 700, color: 'var(--accent)', marginBottom: '2px' }}>
                  C / M / L / P
                </div>
                <div style={{ fontSize: '11px', color: 'var(--label-secondary)' }}>
                  Kuas material, pita laser, lampu plafon, kamera DSLR
                </div>
              </div>
              <div style={{ background: 'var(--surface-raised)', padding: '10px 12px', borderRadius: '12px' }}>
                <div style={{ fontFamily: FONT_MONO, fontSize: '11px', fontWeight: 700, color: 'var(--accent)', marginBottom: '2px' }}>
                  F / C / Spasi
                </div>
                <div style={{ fontSize: '11px', color: 'var(--label-secondary)' }}>
                  Ambil/keluar mobil mana saja ala GTA, pindah kamera, rem tangan
                </div>
              </div>
              <div style={{ background: 'var(--surface-raised)', padding: '10px 12px', borderRadius: '12px' }}>
                <div style={{ fontFamily: FONT_MONO, fontSize: '11px', fontWeight: 700, color: 'var(--accent)', marginBottom: '2px' }}>
                  G / L (Di Mobil)
                </div>
                <div style={{ fontSize: '11px', color: 'var(--label-secondary)' }}>
                  Bunyikan klakson dan nyalakan/matikan lampu utama
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setShowGuide(false);
                fp?.lockPointer();
              }}
              style={{
                width: '100%',
                padding: '10px',
                borderRadius: '12px',
                background: 'var(--accent)',
                color: 'var(--on-accent, #072D59)',
                border: 'none',
                fontSize: '13px',
                fontWeight: 700,
                fontFamily: FONT_SANS,
                cursor: 'pointer'
              }}
            >
              Lanjut Eksplorasi
            </button>
          </div>
        </div>
      )}

      {/* 10. SNI Microclimate Explanation Modal */}
      {activeMetricExplanation && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'var(--scrim)',
            backdropFilter: 'blur(8px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 100000,
            pointerEvents: 'auto',
            fontFamily: FONT_SANS
          }}
          onClick={() => {
            setActiveMetricExplanation(null);
            fp?.lockPointer();
          }}
        >
          <div
            style={{
              background: 'var(--surface)',
              borderRadius: '18px',
              padding: '20px 24px',
              maxWidth: '400px',
              width: '90%',
              boxShadow: '0 20px 40px rgba(0, 0, 0, 0.25)',
              textAlign: 'left'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
              <h4 style={{ fontSize: '14px', fontWeight: 700, color: 'var(--label)', margin: 0 }}>
                {activeMetricExplanation === 'lux' && 'Standar Pencahayaan Ruangan (SNI)'}
                {activeMetricExplanation === 'temp' && 'Standar Kenyamanan Termal (°C)'}
              </h4>
              <button
                type="button"
                onClick={() => {
                  setActiveMetricExplanation(null);
                  fp?.lockPointer();
                }}
                style={{ background: 'transparent', border: 'none', color: 'var(--label-secondary)', cursor: 'pointer' }}
              >
                <X size={16} />
              </button>
            </div>
            <p style={{ fontSize: '12px', color: 'var(--label-secondary)', lineHeight: 1.55, margin: 0 }}>
              {activeMetricExplanation === 'lux' &&
                'Standar SNI 03-6197 menetapkan iluminasi 150–350 Lux untuk ruang hunian dan kerja. Bukaan jendela tropis dan lampu plafon 2700K menjaga kenyamanan visual tanpa silau.'}
              {activeMetricExplanation === 'temp' &&
                'Rentang kenyamanan termal operatif tropis berada di kisaran 24°C–27.6°C. Plafon tinggi dan ventilasi silang membantu melepas panas bangunan secara pasif.'}
            </p>
            <div style={{ marginTop: '14px', display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                onClick={() => {
                  setActiveMetricExplanation(null);
                  fp?.lockPointer();
                }}
                style={{
                  padding: '6px 14px',
                  borderRadius: '9999px',
                  background: 'var(--accent)',
                  color: 'var(--on-accent, #072D59)',
                  border: 'none',
                  fontSize: '11px',
                  fontWeight: 700,
                  fontFamily: FONT_SANS,
                  cursor: 'pointer'
                }}
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
