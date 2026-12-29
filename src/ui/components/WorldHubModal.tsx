import React, { useState, useEffect, useRef } from 'react';
import { useUIStore } from '../state/useUIStore';
import { ArscityLogo } from './ArscityLogo';
import {
  Upload,
  HardDrive,
  X,
  Plus,
  Play,
  MoreVertical,
  Edit2,
  Copy,
  Download,
  Trash2,
  FolderOpen,
  Compass,
  Clock,
} from 'lucide-react';
import { IndexedDBStorage, SavedMapMeta } from '../../io/IndexedDBStorage';
import { GeoJSONImporter } from '../../io/GeoJSONImporter';
import { JsonExporter } from '../../io/JsonExporter';
import { useModalA11y } from '../hooks/useModalA11y';
import { showSnackbar } from '../state/useSnackbarStore';
import { getDesktopBridge } from '../../core/desktop/DesktopBridge';
import { proceduralAudio } from '../../audio/ProceduralAudio';

export interface WorldHubMutationEvent {
  action: 'rename' | 'duplicate' | 'delete';
  mapId: string;
  newName?: string;
}

export interface WorldHubModalProps {
  isOpen?: boolean;
  onClose?: () => void;
  /** 'modal' for in-game SideUtilityDock gallery; 'drawer' for Title Screen right-side slide-over */
  mode?: 'modal' | 'drawer';
  /** Optional callback fired when a city is selected/loaded from drawer mode */
  onCityLoaded?: () => void;
  /** Optional callback fired when saved maps change (rename/duplicate/delete) */
  onSavedMapsMutated?: (updatedList: SavedMapMeta[], event?: WorldHubMutationEvent) => void;
}

export const WorldHubModal: React.FC<WorldHubModalProps> = ({
  isOpen = true,
  onClose,
  mode = 'modal',
  onCityLoaded,
  onSavedMapsMutated,
}) => {
  const uiStore = useUIStore();
  const state = typeof useUIStore.getState === 'function' ? useUIStore.getState() : uiStore;
  const isMapHubOpen = uiStore.isMapHubOpen ?? state.isMapHubOpen;
  const closeMapHub = uiStore.closeMapHub ?? state.closeMapHub;
  const logout = uiStore.logout ?? state.logout;

  const isDrawer = mode === 'drawer';
  const effectiveOpen = isDrawer ? Boolean(isOpen) : Boolean(isOpen && isMapHubOpen !== false);

  const handleDismiss = () => {
    if (onClose) onClose();
    else if (closeMapHub) closeMapHub();
  };

  const modalRef = useModalA11y(effectiveOpen, handleDismiss);
  const loadMap = uiStore.loadMap ?? state.loadMap;
  const continueFromTitleBackdrop =
    uiStore.continueFromTitleBackdrop ?? state.continueFromTitleBackdrop;
  const savedMapsList = uiStore.savedMapsList?.length
    ? uiStore.savedMapsList
    : state.savedMapsList || [];
  const refreshSavedMaps = uiStore.refreshSavedMaps ?? state.refreshSavedMaps;
  const engine = uiStore.engine ?? state.engine;
  const activeMapId = uiStore.activeMapId ?? state.activeMapId;
  const activeMapName = uiStore.activeMapName ?? state.activeMapName;
  const openNewMapCustomizer = uiStore.openNewMapCustomizer ?? state.openNewMapCustomizer;

  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [activeMenuMapId, setActiveMenuMapId] = useState<string | null>(null);
  const [menuFlipUp, setMenuFlipUp] = useState<boolean>(false);
  const [renamingMapId, setRenamingMapId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState<string>('');
  const [deletingMapId, setDeletingMapId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const desktopBridge = getDesktopBridge();

  const handleOpenSavesFolder = async () => {
    if (!desktopBridge) return;
    proceduralAudio.playTaptic('light');
    const fn = desktopBridge.openSavesFolder || desktopBridge.openProjectFolder;
    const res = await fn();
    if (res.ok) {
      showSnackbar({
        variant: 'info',
        title: 'Folder Save Dibuka',
        detail: res.path,
      });
    } else {
      showSnackbar({
        variant: 'warning',
        title: 'Gagal Membuka Folder Save',
        detail: res.error || res.path,
      });
    }
  };

  useEffect(() => {
    if (!activeMenuMapId) return;
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('.wh-menu-popover') && !target.closest('.wh-menu-trigger')) {
        setActiveMenuMapId(null);
      }
    };
    window.addEventListener('mousedown', handleOutsideClick);
    return () => window.removeEventListener('mousedown', handleOutsideClick);
  }, [activeMenuMapId]);

  const handleToggleMenu = (e: React.MouseEvent<HTMLButtonElement>, mapId: string) => {
    e.stopPropagation();
    if (activeMenuMapId === mapId) {
      setActiveMenuMapId(null);
      return;
    }

    const buttonRect = e.currentTarget.getBoundingClientRect();
    const modalBody =
      e.currentTarget.closest('.wh-body') || e.currentTarget.closest('.wh-modal-content');
    const containerBottom = modalBody
      ? modalBody.getBoundingClientRect().bottom
      : window.innerHeight;
    const spaceBelow = containerBottom - buttonRect.bottom;

    // Auto-flip upwards if remaining bottom space in modal is less than menu height (~160px)
    setMenuFlipUp(spaceBelow < 160);
    setActiveMenuMapId(mapId);
  };

  useEffect(() => {
    if (effectiveOpen) {
      refreshSavedMaps();
    } else {
      setActiveMenuMapId(null);
      setRenamingMapId(null);
      setRenameDraft('');
      setDeletingMapId(null);
    }
  }, [effectiveOpen, refreshSavedMaps]);

  if (!effectiveOpen) return null;

  const handleClose = () => {
    if (onClose) onClose();
    else closeMapHub();
  };

  const ensureAuthenticatedForPlay = () => {
    if (isDrawer) {
      const cur = useUIStore.getState();
      if (!cur.isLoggedIn) {
        try {
          localStorage.removeItem('arscity_auth_session');
          sessionStorage.setItem(
            'arscity_auth_session',
            JSON.stringify({ isLoggedIn: true, userEmail: 'Tamu Demo Arscity' })
          );
        } catch {}
        useUIStore.setState({
          isLoggedIn: true,
          userEmail: cur.userEmail || 'Tamu Demo Arscity',
          isMapHubOpen: false,
        });
      }
    }
  };

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    ensureAuthenticatedForPlay();

    const currentEngine = engine || useUIStore.getState().engine;
    if (!currentEngine) {
      setImportStatus('Kanvas 3D belum siap. Memulai kanvas standar...');
      await loadMap('empty', 'empty_map', 'Kanvas Impor');
    }

    try {
      setImportStatus('Menganalisis berkas peta...');
      const targetEngine = engine || useUIStore.getState().engine;
      if (!targetEngine) throw new Error('Engine tidak tersedia.');

      const wasTitleAttract = Boolean(targetEngine.cameraController?.isTitleAttractMode);
      if (targetEngine.cameraController) {
        targetEngine.cameraController.isTitleAttractMode = false;
      }
      targetEngine.titleBackdropLoaded = false;
      targetEngine.titleBackdropCityId = null;
      targetEngine.titleBackdropMapType = null;

      const res = await GeoJSONImporter.importFromFile(file, targetEngine);
      targetEngine.gridSystem?.setVisible(Boolean(useUIStore.getState().gridVisible));
      targetEngine.lotManager?.updateVisibility('select', Boolean(useUIStore.getState().showLotOverlays), null);
      if (wasTitleAttract && targetEngine.cameraController?.transitionFromTitleToGameplay) {
        targetEngine.cameraController.transitionFromTitleToGameplay(undefined, 118, (48 * Math.PI) / 180);
      }

      if (res.type === 'arscity') {
        const importedTitle =
          file.name.replace(/\.(arscity|json|geojson)$/i, '').replace(/[_-]+/g, ' ').trim() ||
          'Proyek Impor';
        const importedId = targetEngine.activeCityId || `imported_${Date.now()}`;
        useUIStore.setState({
          activeMapId: importedId,
          activeCityId: importedId,
          activeMapName: importedTitle,
          hasUnsavedChanges: false,
        });
        setImportStatus(
          `Peta Proyek .arscity berhasil dimuat (${res.roadsCount} jalan, ${res.buildingsCount} gedung).`
        );
        showSnackbar({
          variant: 'success',
          title: 'Peta Berhasil Dimuat',
          detail: `${res.roadsCount} Jalan · ${res.buildingsCount} Gedung`,
        });
      } else {
        setImportStatus(
          `Fitur GeoJSON berhasil diimpor: +${res.roadsCount} ruas jalan, +${res.buildingsCount} gedung.`
        );
        showSnackbar({
          variant: 'success',
          title: 'Fitur GeoJSON Diimpor',
          detail: `+${res.roadsCount} Jalan · +${res.buildingsCount} Gedung`,
        });
      }
      useUIStore.setState({ isLoggedIn: true, currentScreen: 'game', isMapHubOpen: false });
      onCityLoaded?.();
      setTimeout(() => {
        setImportStatus(null);
        handleClose();
      }, 900);
    } catch (err: any) {
      setImportStatus(`Gagal mengimpor: ${err?.message || 'Format berkas tidak valid'}`);
      showSnackbar({
        variant: 'warning',
        title: 'Gagal Mengimpor Peta',
        detail: err?.message || 'Format tidak valid',
      });
      setTimeout(() => setImportStatus(null), 3500);
    } finally {
      if (e.target) e.target.value = '';
    }
  };

  const handleLoadMalioboro = async () => {
    proceduralAudio.playTaptic('medium');
    ensureAuthenticatedForPlay();
    if (isDrawer) handleClose();
    await loadMap('malioboro', 'malioboro_preset', 'Koridor Malioboro Yogyakarta');
    onCityLoaded?.();
    showSnackbar({
      variant: 'success',
      title: 'Peta Malioboro Dimuat',
      detail: 'Koridor Cagar Budaya Yogyakarta',
    });
  };

  const handleLoadSimpangLayang = async () => {
    proceduralAudio.playTaptic('medium');
    const curEngine = engine || useUIStore.getState().engine;
    if (
      isDrawer &&
      curEngine &&
      curEngine.titleBackdropLoaded &&
      curEngine.titleBackdropCityId === 'simpang_layang_preset' &&
      curEngine.titleBackdropMapType === 'simpang_layang' &&
      continueFromTitleBackdrop
    ) {
      handleClose();
      await continueFromTitleBackdrop({
        mapType: 'simpang_layang',
        mapId: 'simpang_layang_preset',
        mapName: 'Koridor Simpang Layang Nusantara',
        timeOfDay: useUIStore.getState().timeOfDay,
      });
      onCityLoaded?.();
      return;
    }

    ensureAuthenticatedForPlay();
    if (isDrawer) handleClose();
    await loadMap('simpang_layang', 'simpang_layang_preset', 'Koridor Simpang Layang Nusantara');
    onCityLoaded?.();
    showSnackbar({
      variant: 'success',
      title: 'Simpang Layang Nusantara Dimuat',
      detail: 'Simpang Susun 3-Lapis 0m / +6,5m / +12,5m',
    });
  };

  const handleLoadEmptyDirect = async () => {
    proceduralAudio.playTaptic('medium');
    ensureAuthenticatedForPlay();
    if (isDrawer) handleClose();
    await loadMap('empty', 'empty_map', 'Lahan Kosong Standar');
    onCityLoaded?.();
    showSnackbar({
      variant: 'info',
      title: 'Lahan Kosong Siap',
      detail: 'Kanvas Baru Dimulai',
    });
  };

  const handleLoadSavedCity = async (map: SavedMapMeta) => {
    proceduralAudio.playTaptic('medium');
    const curEngine = engine || useUIStore.getState().engine;
    if (
      isDrawer &&
      curEngine &&
      curEngine.titleBackdropLoaded &&
      curEngine.titleBackdropCityId === map.id &&
      continueFromTitleBackdrop
    ) {
      handleClose();
      await continueFromTitleBackdrop({
        mapType: 'saved',
        mapId: map.id,
        mapName: map.name,
        timeOfDay: useUIStore.getState().timeOfDay,
      });
      onCityLoaded?.();
      return;
    }

    ensureAuthenticatedForPlay();
    if (isDrawer) handleClose();
    await loadMap('saved', map.id, map.name);
    onCityLoaded?.();
  };

  const handleCreateNewCitySlot = async () => {
    if (openNewMapCustomizer) {
      if (isDrawer) handleClose();
      openNewMapCustomizer();
      return;
    }
    const count = savedMapsList.length + 1;
    const defaultName = `Kota Tropis Baru ${count}`;
    const res = await IndexedDBStorage.createNewEmptyMap(defaultName);
    await refreshSavedMaps();
    await loadMap('saved', res.id, defaultName);
    showSnackbar({
      variant: 'success',
      title: 'Slot Kota Baru Dibuat',
      detail: defaultName,
    });
  };

  const handleResumeLastCity = async () => {
    if (savedMapsList.length > 0) {
      await handleLoadSavedCity(savedMapsList[0]);
    } else {
      await handleLoadSimpangLayang();
    }
  };

  const notifyAfterMutation = async (event?: WorldHubMutationEvent) => {
    await refreshSavedMaps();
    const updated = useUIStore.getState().savedMapsList;
    onSavedMapsMutated?.(updated, event);
  };

  const handleStartRenameCity = (map: SavedMapMeta) => {
    setDeletingMapId(null);
    setRenamingMapId(map.id);
    setRenameDraft(map.name);
    setActiveMenuMapId(null);
  };

  const handleCommitRenameCity = async (map: SavedMapMeta) => {
    const trimmed = renameDraft.trim();
    if (!trimmed || trimmed === map.name) {
      setRenamingMapId(null);
      setRenameDraft('');
      return;
    }
    const data = await IndexedDBStorage.loadMapById(map.id);
    if (data) {
      data.cityTitle = trimmed;
      data.timestamp = Date.now();
      await IndexedDBStorage.saveMapById(map.id, trimmed, data);

      const curUi = useUIStore.getState();
      if (curUi.activeMapId === map.id) {
        useUIStore.setState({ activeMapName: trimmed });
      }
      if (curUi.titleBackdropSummary?.id === map.id) {
        curUi.setTitleBackdropSummary({
          ...curUi.titleBackdropSummary,
          name: trimmed,
        });
      }

      await notifyAfterMutation({ action: 'rename', mapId: map.id, newName: trimmed });
      showSnackbar({
        variant: 'success',
        title: 'Nama Kota Diperbarui',
        detail: trimmed,
      });
    }
    setRenamingMapId(null);
    setRenameDraft('');
  };

  const handleDuplicateCity = async (map: SavedMapMeta) => {
    const data = await IndexedDBStorage.loadMapById(map.id);
    if (data) {
      const newId = `map_${Date.now()}`;
      const copyName = `${map.name} (Salinan)`;
      data.cityTitle = copyName;
      data.timestamp = Date.now();
      await IndexedDBStorage.saveMapById(newId, copyName, data);
      await notifyAfterMutation({ action: 'duplicate', mapId: newId, newName: copyName });
      showSnackbar({
        variant: 'success',
        title: 'Kota Berhasil Diduplikasi',
        detail: copyName,
      });
    }
    setActiveMenuMapId(null);
  };

  const handleExportCity = async (map: SavedMapMeta) => {
    const data = await IndexedDBStorage.loadMapById(map.id);
    if (data) {
      const jsonStr = JSON.stringify(data, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const fileName = `${(data.cityTitle || map.name || 'arscity_proyek')
        .toLowerCase()
        .replace(/\s+/g, '_')}.arscity`;
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showSnackbar({
        variant: 'info',
        title: 'Kota Berhasil Diekspor',
        detail: fileName,
      });
    }
    setActiveMenuMapId(null);
  };

  const handleRequestDeleteCity = (map: SavedMapMeta) => {
    setRenamingMapId(null);
    setDeletingMapId(map.id);
    setActiveMenuMapId(null);
  };

  const handleConfirmDeleteCity = async (map: SavedMapMeta) => {
    await IndexedDBStorage.deleteMapById(map.id);
    const curEngine = engine || useUIStore.getState().engine;
    if (curEngine && curEngine.titleBackdropCityId === map.id) {
      curEngine.titleBackdropLoaded = false;
      curEngine.titleBackdropCityId = null;
      curEngine.titleBackdropMapType = null;
    }
    setDeletingMapId(null);
    await notifyAfterMutation({ action: 'delete', mapId: map.id });
    showSnackbar({
      variant: 'warning',
      title: 'Kota Dihapus',
      detail: map.name,
    });
  };

  const handleExportActiveCity = async () => {
    const curEngine = engine || useUIStore.getState().engine;
    if (curEngine && curEngine.roadManager) {
      const fileName = `${(activeMapName || 'arscity_proyek')
        .toLowerCase()
        .replace(/\s+/g, '_')}.arscity`;
      JsonExporter.exportCityToJson(curEngine, fileName);
      setImportStatus(`Berkas ${fileName} berhasil diunduh.`);
      showSnackbar({
        variant: 'info',
        title: 'Kota Berhasil Diekspor',
        detail: fileName,
      });
      setTimeout(() => setImportStatus(null), 2500);
      return;
    }

    if (activeMapId) {
      const data = await IndexedDBStorage.loadMapById(activeMapId);
      if (data) {
        const jsonStr = JSON.stringify(data, null, 2);
        const blob = new Blob([jsonStr], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const fileName = `${(data.cityTitle || 'arscity_proyek')
          .toLowerCase()
          .replace(/\s+/g, '_')}.arscity`;
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        setImportStatus(`Berkas ${fileName} berhasil diunduh.`);
        showSnackbar({
          variant: 'info',
          title: 'Kota Berhasil Diekspor',
          detail: fileName,
        });
        setTimeout(() => setImportStatus(null), 2500);
        return;
      }
    }

    setImportStatus('Belum ada kota aktif yang siap diekspor.');
    setTimeout(() => setImportStatus(null), 2500);
  };

  const handleReturnToTitleScreen = () => {
    proceduralAudio.playTaptic('light');
    const curEngine = engine || useUIStore.getState().engine;
    if (curEngine && typeof curEngine.enterTitleAttractFromCurrentWorld === 'function') {
      curEngine.enterTitleAttractFromCurrentWorld();
    }
    logout();
  };

  const formatDateShort = (ts: number): string => {
    if (!ts) return 'BARU DIBUAT';
    const d = new Date(ts);
    const dateStr = d.toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    const timeStr = d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    return `${dateStr} · ${timeStr}`;
  };

  return (
    <div
      className={isDrawer ? 'wh-drawer-overlay interactive' : 'wh-overlay interactive'}
      role="dialog"
      aria-modal="true"
      aria-label={isDrawer ? 'Muat Kota Arscity' : 'Perpustakaan Kota Arscity'}
      data-testid={isDrawer ? 'title-load-drawer' : 'worldhub-modal'}
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: isDrawer ? 88 : 90,
        display: 'flex',
        alignItems: isDrawer ? 'stretch' : 'center',
        justifyContent: isDrawer ? 'flex-end' : 'center',
        padding: isDrawer ? '16px' : '24px',
        background: isDrawer ? 'rgba(4, 12, 26, 0.34)' : 'rgba(4, 12, 26, 0.62)',
        backdropFilter: isDrawer ? 'blur(4px)' : 'blur(16px)',
        WebkitBackdropFilter: isDrawer ? 'blur(4px)' : 'blur(16px)',
        boxSizing: 'border-box',
        fontFamily: "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif",
        userSelect: 'none',
      }}
    >
      <div
        ref={modalRef}
        className={`wh-modal-content arscity-hud-panel ${isDrawer ? 'arscity-drawer-sheet' : ''}`}
        style={{
          position: 'relative',
          width: isDrawer ? 'min(488px, calc(100vw - 32px))' : '100%',
          maxWidth: isDrawer ? '488px' : '1040px',
          height: isDrawer ? '100%' : 'auto',
          maxHeight: isDrawer ? 'calc(100vh - 32px)' : '88vh',
          borderRadius: isDrawer ? '20px' : '22px',
          overflow: 'hidden',
          background: 'rgba(7, 22, 46, 0.92)',
          border: '1px solid rgba(211, 239, 250, 0.16)',
          boxShadow: '0 24px 64px rgba(3, 10, 24, 0.56)',
          display: 'flex',
          flexDirection: 'column',
          boxSizing: 'border-box',
          color: '#DBF2FC',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: isDrawer ? '18px 20px' : '18px 24px',
            borderBottom: '1px solid rgba(211, 239, 250, 0.12)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            flexWrap: 'wrap',
            background: 'rgba(7, 22, 46, 0.65)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
            <ArscityLogo size={32} iconOnly variant="dark" />
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <span
                  style={{
                    fontSize: '16px',
                    fontWeight: 800,
                    letterSpacing: '-0.02em',
                    color: '#EFF8FD',
                  }}
                >
                  {isDrawer ? 'Muat Kota' : 'Perpustakaan Kota'}
                </span>
                <span
                  style={{
                    fontSize: '10.5px',
                    fontWeight: 600,
                    fontFamily: "'JetBrains Mono', monospace",
                    fontVariantNumeric: 'tabular-nums',
                    padding: '2px 8px',
                    borderRadius: '9999px',
                    background: 'rgba(211, 239, 250, 0.10)',
                    border: '1px solid rgba(211, 239, 250, 0.16)',
                    color: '#D3EFFA',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {savedMapsList.length} Tersimpan
                </span>
              </div>
              <p
                style={{
                  fontSize: '12px',
                  color: 'rgba(211, 239, 250, 0.68)',
                  margin: '2px 0 0 0',
                }}
              >
                ARSCITY · Penyimpanan Lokal &amp; Preset Nusantara
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            {!isDrawer && (
              <button
                type="button"
                onClick={handleReturnToTitleScreen}
                className="arscity-hud-btn"
                style={{
                  padding: '6px 12px',
                  borderRadius: '9999px',
                  fontSize: '11.5px',
                }}
                title="Kembali ke Layar Judul 3D"
              >
                <Compass size={13} strokeWidth={2} style={{ color: '#FC8296' }} />
                <span>Layar Judul</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleClose}
              className="arscity-hud-btn"
              style={{
                width: '32px',
                height: '32px',
                borderRadius: '50%',
                padding: 0,
              }}
              title="Tutup Perpustakaan Kota"
              aria-label="Tutup Perpustakaan Kota"
            >
              <X size={15} strokeWidth={2.2} />
            </button>
          </div>
        </div>

        {/* Utility Action Strip (Desktop Folder + Import + Export + New City) */}
        <div
          style={{
            padding: isDrawer ? '12px 20px' : '12px 24px',
            borderBottom: '1px solid rgba(211, 239, 250, 0.10)',
            background: 'rgba(10, 46, 91, 0.24)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            {desktopBridge && (
              <button
                type="button"
                data-testid="worldhub-open-saves-folder"
                onClick={handleOpenSavesFolder}
                className="arscity-hud-btn"
                style={{
                  padding: '6px 12px',
                  borderRadius: '10px',
                  fontSize: '11.5px',
                }}
                title="Buka folder penyimpanan disk lokal Documents/Arscity/Saves"
              >
                <FolderOpen size={13} strokeWidth={2} style={{ color: '#FC8296' }} />
                <span>Buka Folder Save</span>
              </button>
            )}

            <button
              type="button"
              data-testid="worldhub-import-file"
              onClick={() => fileInputRef.current?.click()}
              className="arscity-hud-btn"
              style={{
                padding: '6px 12px',
                borderRadius: '10px',
                fontSize: '11.5px',
              }}
              title="Impor peta dari berkas .arscity atau .geojson"
            >
              <Upload size={13} strokeWidth={2} style={{ color: '#FC8296' }} />
              <span>Impor .arscity / GeoJSON</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".geojson,.json,.arscity"
              style={{ display: 'none' }}
              onChange={handleFileImport}
            />

            {!isDrawer && (
              <button
                type="button"
                onClick={handleExportActiveCity}
                className="arscity-hud-btn"
                style={{
                  padding: '6px 12px',
                  borderRadius: '10px',
                  fontSize: '11.5px',
                }}
                title="Ekspor kota aktif ke berkas .arscity"
              >
                <Download size={13} strokeWidth={2} />
                <span>Ekspor Aktif</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={handleCreateNewCitySlot}
            className="arscity-hud-btn arscity-hud-btn-accent"
            style={{
              padding: '6px 14px',
              borderRadius: '10px',
              fontSize: '11.5px',
              fontWeight: 800,
            }}
          >
            <Plus size={13} strokeWidth={2.5} />
            <span>Kota Baru</span>
          </button>
        </div>

        {/* Import Status Alert Banner */}
        {importStatus && (
          <div
            style={{
              padding: '9px 20px',
              background: 'rgba(253, 110, 142, 0.14)',
              borderBottom: '1px solid rgba(253, 110, 142, 0.28)',
              color: '#EFF8FD',
              fontSize: '12px',
              fontWeight: 600,
              textAlign: 'center',
            }}
          >
            {importStatus}
          </div>
        )}

        {/* Scrollable Architectural Gallery Body */}
        <div
          className="wh-body custom-scrollbar"
          style={{
            flex: 1,
            padding: isDrawer ? '18px 20px 24px' : '20px 24px 26px',
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: '22px',
          }}
        >
          {/* Section 1: Featured Nusantara Presets */}
          <section aria-label="Preset Unggulan Nusantara">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: '10px',
              }}
            >
              <span
                style={{
                  fontSize: '10.5px',
                  fontWeight: 700,
                  letterSpacing: '0.10em',
                  textTransform: 'uppercase',
                  color: 'rgba(211, 239, 250, 0.66)',
                }}
              >
                Preset Nusantara Unggulan
              </span>
              <span
                style={{
                  fontFamily: "'JetBrains Mono', monospace",
                  fontSize: '10.5px',
                  color: 'rgba(211, 239, 250, 0.50)',
                }}
              >
                3 LOKASI SIAP PAKAI
              </span>
            </div>

            <div
              data-testid="worldhub-preset-cards"
              style={{
                display: 'grid',
                gridTemplateColumns: isDrawer
                  ? '1fr'
                  : 'repeat(auto-fit, minmax(280px, 1fr))',
                gap: '10px',
              }}
            >
              {/* Preset 1: Koridor Simpang Layang Nusantara */}
              <div
                data-testid="worldhub-preset-simpang-layang"
                className="arscity-hud-card"
                style={{
                  padding: '15px 16px',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'stretch',
                  justifyContent: 'space-between',
                  gap: '12px',
                  background: 'rgba(10, 46, 91, 0.48)',
                  border: '1px solid rgba(253, 110, 142, 0.28)',
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '7px',
                      flexWrap: 'wrap',
                      marginBottom: '6px',
                    }}
                  >
                    <span
                      style={{
                        fontSize: '9.5px',
                        fontWeight: 700,
                        fontFamily: "'JetBrains Mono', monospace",
                        padding: '2px 8px',
                        borderRadius: '9999px',
                        background: 'rgba(253, 110, 142, 0.16)',
                        border: '1px solid rgba(253, 110, 142, 0.36)',
                        color: '#FC8296',
                        letterSpacing: '0.04em',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      SIMPANG SUSUN 3D
                    </span>
                    <span
                      style={{
                        fontSize: '10px',
                        fontFamily: "'JetBrains Mono', monospace",
                        fontVariantNumeric: 'tabular-nums',
                        color: 'rgba(211, 239, 250, 0.68)',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      0m / +6,5m / +12,5m
                    </span>
                  </div>
                  <div
                    style={{
                      fontSize: '14.5px',
                      fontWeight: 700,
                      letterSpacing: '-0.015em',
                      color: '#EFF8FD',
                      lineHeight: 1.3,
                    }}
                  >
                    Koridor Simpang Layang Nusantara
                  </div>
                  <div
                    style={{
                      fontSize: '11.5px',
                      color: 'rgba(211, 239, 250, 0.72)',
                      marginTop: '4px',
                      lineHeight: 1.45,
                    }}
                  >
                    Bundaran Nusantara, Flyover Lv.1 Portal &amp; Cable-Stayed Lv.2
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleLoadSimpangLayang}
                  className="arscity-hud-btn arscity-hud-btn-accent"
                  style={{
                    padding: '8px 14px',
                    borderRadius: '10px',
                    fontSize: '11.5px',
                    fontWeight: 800,
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                    alignSelf: 'flex-start',
                  }}
                >
                  <Play size={11} fill="#072D59" stroke="#072D59" />
                  <span>Buka Simpang Layang</span>
                </button>
              </div>

              {/* Preset 2: Koridor Malioboro Yogyakarta */}
              <div
                data-testid="worldhub-preset-malioboro"
                className="arscity-hud-card"
                style={{
                  padding: '15px 16px',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'stretch',
                  justifyContent: 'space-between',
                  gap: '12px',
                  background: 'rgba(10, 46, 91, 0.44)',
                  border: '1px solid rgba(211, 239, 250, 0.14)',
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '7px',
                      flexWrap: 'wrap',
                      marginBottom: '6px',
                    }}
                  >
                    <span
                      style={{
                        fontSize: '9.5px',
                        fontWeight: 700,
                        fontFamily: "'JetBrains Mono', monospace",
                        padding: '2px 8px',
                        borderRadius: '9999px',
                        background: 'rgba(211, 239, 250, 0.12)',
                        border: '1px solid rgba(211, 239, 250, 0.22)',
                        color: '#DBF2FC',
                        letterSpacing: '0.04em',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      PRESET UNGGULAN
                    </span>
                    <span
                      style={{
                        fontSize: '10px',
                        fontWeight: 600,
                        color: 'rgba(211, 239, 250, 0.68)',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      4 Hero Landmark Blender 4.2
                    </span>
                  </div>
                  <div
                    style={{
                      fontSize: '14.5px',
                      fontWeight: 700,
                      letterSpacing: '-0.015em',
                      color: '#EFF8FD',
                      lineHeight: 1.3,
                    }}
                  >
                    Koridor Malioboro Yogyakarta
                  </div>
                  <div
                    style={{
                      fontSize: '11.5px',
                      color: 'rgba(211, 239, 250, 0.72)',
                      marginTop: '4px',
                      lineHeight: 1.45,
                    }}
                  >
                    Tugu Nusantara, Gapura, Angkringan, Pendopo Joglo &amp; Ruko Heritage
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleLoadMalioboro}
                  className="arscity-hud-btn arscity-hud-btn-accent"
                  style={{
                    padding: '8px 14px',
                    borderRadius: '10px',
                    fontSize: '11.5px',
                    fontWeight: 800,
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                    alignSelf: 'flex-start',
                  }}
                >
                  <Play size={11} fill="#072D59" stroke="#072D59" />
                  <span>Buka Malioboro</span>
                </button>
              </div>

              {/* Preset 3: Lahan Kosong Standar */}
              <div
                data-testid="worldhub-preset-empty"
                className="arscity-hud-card"
                style={{
                  padding: '15px 16px',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'stretch',
                  justifyContent: 'space-between',
                  gap: '12px',
                  background: 'rgba(10, 46, 91, 0.36)',
                  border: '1px solid rgba(211, 239, 250, 0.12)',
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '7px',
                      flexWrap: 'wrap',
                      marginBottom: '6px',
                    }}
                  >
                    <span
                      style={{
                        fontSize: '9.5px',
                        fontWeight: 700,
                        fontFamily: "'JetBrains Mono', monospace",
                        padding: '2px 8px',
                        borderRadius: '9999px',
                        background: 'rgba(211, 239, 250, 0.08)',
                        border: '1px solid rgba(211, 239, 250, 0.16)',
                        color: 'rgba(211, 239, 250, 0.85)',
                        letterSpacing: '0.04em',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      SANDBOX 1600M
                    </span>
                    <span
                      style={{
                        fontSize: '10px',
                        fontWeight: 600,
                        color: 'rgba(211, 239, 250, 0.64)',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      Pahat Terain &amp; Sungai Bebas
                    </span>
                  </div>
                  <div
                    style={{
                      fontSize: '14.5px',
                      fontWeight: 700,
                      letterSpacing: '-0.015em',
                      color: '#EFF8FD',
                      lineHeight: 1.3,
                    }}
                  >
                    Lahan Kosong Standar
                  </div>
                  <div
                    style={{
                      fontSize: '11.5px',
                      color: 'rgba(211, 239, 250, 0.70)',
                      marginTop: '4px',
                      lineHeight: 1.45,
                    }}
                  >
                    Kanvas masterplan tropis bersih untuk merancang dari nol
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleLoadEmptyDirect}
                  className="arscity-hud-btn"
                  style={{
                    padding: '8px 14px',
                    borderRadius: '10px',
                    fontSize: '11.5px',
                    fontWeight: 700,
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                    alignSelf: 'flex-start',
                  }}
                >
                  <Plus size={12} strokeWidth={2.4} style={{ color: '#FC8296' }} />
                  <span>Mulai Kosong</span>
                </button>
              </div>
            </div>
          </section>

          {/* Section 2: Saved .arscity Cities */}
          <section aria-label="Daftar Kota Tersimpan">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
                marginBottom: '10px',
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <HardDrive size={13} style={{ color: '#FC8296' }} />
                <span
                  style={{
                    fontSize: '10.5px',
                    fontWeight: 700,
                    letterSpacing: '0.10em',
                    textTransform: 'uppercase',
                    color: '#DBF2FC',
                  }}
                >
                  Daftar Kota Tersimpan
                </span>
              </div>

              {savedMapsList.length > 0 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span
                    style={{
                      fontSize: '11.5px',
                      fontWeight: 700,
                      color: '#DBF2FC',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                    }}
                  >
                    <Clock size={12} style={{ color: '#FC8296' }} />
                    Terakhir disunting: {savedMapsList[0].name}
                  </span>
                  {!isDrawer && (
                    <button
                      type="button"
                      onClick={handleResumeLastCity}
                      className="arscity-hud-btn arscity-hud-btn-accent"
                      style={{
                        padding: '4px 11px',
                        borderRadius: '9999px',
                        fontSize: '11px',
                        fontWeight: 800,
                      }}
                    >
                      <Play size={10} fill="#072D59" stroke="#072D59" />
                      <span>Lanjutkan</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {savedMapsList.length === 0 ? (
              <div
                style={{
                  padding: '22px 18px',
                  borderRadius: '14px',
                  background: 'rgba(10, 46, 91, 0.28)',
                  border: '1px dashed rgba(211, 239, 250, 0.18)',
                  textAlign: 'center',
                  color: 'rgba(211, 239, 250, 0.72)',
                  fontSize: '12.5px',
                  lineHeight: 1.5,
                }}
              >
                Belum ada proyek kota .arscity tersimpan di perangkat ini. Pilih preset Nusantara di atas, buat kota baru, atau impor berkas proyek.
              </div>
            ) : (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: isDrawer
                    ? '1fr'
                    : 'repeat(auto-fill, minmax(310px, 1fr))',
                  gap: '10px',
                }}
              >
                {savedMapsList.map((m) => (
                  <div
                    key={m.id}
                    data-testid={`worldhub-saved-item-${m.id}`}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px',
                      padding: '13px 15px',
                      background: 'rgba(10, 46, 91, 0.44)',
                      border: '1px solid rgba(211, 239, 250, 0.15)',
                      borderRadius: '14px',
                      boxShadow: 'none',
                      transition: 'border-color 150ms ease, background-color 150ms ease',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        width: '100%',
                      }}
                    >
                      <div
                        style={{ cursor: 'pointer', flex: 1, minWidth: 0, marginRight: '10px' }}
                        onClick={() => {
                          if (renamingMapId !== m.id && deletingMapId !== m.id) {
                            void handleLoadSavedCity(m);
                          }
                        }}
                      >
                        <div
                          style={{
                            fontSize: '13.5px',
                            letterSpacing: '-0.015em',
                            fontWeight: 700,
                            color: '#DBF2FC',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {m.name}
                        </div>
                        <div
                          style={{
                            fontSize: '11px',
                            fontFamily: "'JetBrains Mono', monospace",
                            fontVariantNumeric: 'tabular-nums',
                            color: 'rgba(211, 239, 250, 0.70)',
                            fontWeight: 500,
                            marginTop: '3px',
                          }}
                        >
                          {m.buildingCount} Gedung · {m.roadCount} Jalan · {formatDateShort(m.updatedAt)}
                        </div>
                      </div>

                      <div
                        style={{
                          position: 'relative',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => handleLoadSavedCity(m)}
                          className="arscity-hud-btn arscity-hud-btn-accent"
                          style={{
                            padding: '5px 13px',
                            borderRadius: '9999px',
                            fontSize: '11.5px',
                            fontWeight: 800,
                          }}
                        >
                          Buka
                        </button>

                        <button
                          type="button"
                          className="wh-menu-trigger arscity-hud-btn"
                          data-testid={`worldhub-menu-btn-${m.id}`}
                          onClick={(e) => handleToggleMenu(e, m.id)}
                          style={{
                            width: '28px',
                            height: '28px',
                            borderRadius: '8px',
                            padding: 0,
                          }}
                          title="Opsi Kota"
                          aria-label={`Opsi kota ${m.name}`}
                        >
                          <MoreVertical size={14} />
                        </button>

                        {activeMenuMapId === m.id && (
                          <div
                            className="wh-menu-popover arscity-hud-panel"
                            data-flipped={menuFlipUp ? 'up' : 'down'}
                            style={{
                              position: 'absolute',
                              right: 0,
                              top: menuFlipUp ? 'auto' : '34px',
                              bottom: menuFlipUp ? '34px' : 'auto',
                              background: 'rgba(7, 22, 46, 0.96)',
                              border: '1px solid rgba(211, 239, 250, 0.22)',
                              borderRadius: '12px',
                              boxShadow: '0 16px 36px rgba(3, 10, 24, 0.54)',
                              padding: '5px',
                              zIndex: 40,
                              minWidth: '148px',
                              maxHeight: 'min(180px, calc(100vh - 100px))',
                              overflowY: 'auto',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '2px',
                            }}
                          >
                            <button
                              type="button"
                              data-testid={`worldhub-rename-btn-${m.id}`}
                              onClick={() => handleStartRenameCity(m)}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '8px',
                                padding: '7px 10px',
                                borderRadius: '7px',
                                background: 'transparent',
                                border: 'none',
                                fontSize: '12px',
                                fontWeight: 600,
                                color: '#DBF2FC',
                                cursor: 'pointer',
                                textAlign: 'left',
                              }}
                            >
                              <Edit2 size={12} />
                              <span>Ganti Nama</span>
                            </button>

                            <button
                              type="button"
                              data-testid={`worldhub-duplicate-btn-${m.id}`}
                              onClick={() => handleDuplicateCity(m)}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '8px',
                                padding: '7px 10px',
                                borderRadius: '7px',
                                background: 'transparent',
                                border: 'none',
                                fontSize: '12px',
                                fontWeight: 600,
                                color: '#DBF2FC',
                                cursor: 'pointer',
                                textAlign: 'left',
                              }}
                            >
                              <Copy size={12} />
                              <span>Duplikat</span>
                            </button>

                            <button
                              type="button"
                              data-testid={`worldhub-export-btn-${m.id}`}
                              onClick={() => handleExportCity(m)}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '8px',
                                padding: '7px 10px',
                                borderRadius: '7px',
                                background: 'transparent',
                                border: 'none',
                                fontSize: '12px',
                                fontWeight: 600,
                                color: '#DBF2FC',
                                cursor: 'pointer',
                                textAlign: 'left',
                              }}
                            >
                              <Download size={12} />
                              <span>Ekspor (.arscity)</span>
                            </button>

                            <div
                              style={{
                                height: '1px',
                                background: 'rgba(211, 239, 250, 0.14)',
                                margin: '3px 4px',
                              }}
                            />

                            <button
                              type="button"
                              data-testid={`worldhub-delete-btn-${m.id}`}
                              onClick={() => handleRequestDeleteCity(m)}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '8px',
                                padding: '7px 10px',
                                borderRadius: '7px',
                                background: 'transparent',
                                border: 'none',
                                fontSize: '12px',
                                fontWeight: 600,
                                color: '#FCA5A5',
                                cursor: 'pointer',
                                textAlign: 'left',
                              }}
                            >
                              <Trash2 size={12} />
                              <span>Hapus</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Inline Dark Navy Archviz Glass Rename Form (Electron-safe, zero window.prompt) */}
                    {renamingMapId === m.id && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleCommitRenameCity(m);
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          paddingTop: '8px',
                          borderTop: '1px solid rgba(211, 239, 250, 0.12)',
                        }}
                      >
                        <input
                          type="text"
                          autoFocus
                          data-testid={`worldhub-rename-input-${m.id}`}
                          aria-label={`Nama baru untuk ${m.name}`}
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.stopPropagation();
                              setRenamingMapId(null);
                              setRenameDraft('');
                            }
                          }}
                          style={{
                            flex: 1,
                            minWidth: 0,
                            padding: '6px 10px',
                            borderRadius: '8px',
                            background: 'rgba(7, 22, 46, 0.88)',
                            border: '1px solid rgba(253, 110, 142, 0.55)',
                            color: '#EFF8FD',
                            fontSize: '12px',
                            fontWeight: 600,
                            outline: 'none',
                          }}
                        />
                        <button
                          type="submit"
                          data-testid={`worldhub-rename-confirm-${m.id}`}
                          className="arscity-hud-btn arscity-hud-btn-accent"
                          style={{
                            padding: '6px 11px',
                            borderRadius: '8px',
                            fontSize: '11px',
                            fontWeight: 800,
                          }}
                        >
                          Simpan
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingMapId(null);
                            setRenameDraft('');
                          }}
                          className="arscity-hud-btn"
                          style={{
                            padding: '6px 10px',
                            borderRadius: '8px',
                            fontSize: '11px',
                          }}
                        >
                          Batal
                        </button>
                      </form>
                    )}

                    {/* Inline Dark Navy Archviz Glass Delete Confirmation (zero native OS window.confirm) */}
                    {deletingMapId === m.id && (
                      <div
                        data-testid={`worldhub-delete-confirm-bar-${m.id}`}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                          paddingTop: '8px',
                          borderTop: '1px solid rgba(252, 165, 165, 0.22)',
                          flexWrap: 'wrap',
                        }}
                      >
                        <span
                          style={{
                            fontSize: '11.5px',
                            fontWeight: 600,
                            color: '#FCA5A5',
                          }}
                        >
                          Hapus proyek kota ini secara permanen?
                        </span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <button
                            type="button"
                            onClick={() => setDeletingMapId(null)}
                            className="arscity-hud-btn"
                            style={{
                              padding: '5px 10px',
                              borderRadius: '8px',
                              fontSize: '11px',
                            }}
                          >
                            Batal
                          </button>
                          <button
                            type="button"
                            data-testid={`worldhub-delete-confirm-${m.id}`}
                            onClick={() => void handleConfirmDeleteCity(m)}
                            style={{
                              padding: '5px 11px',
                              borderRadius: '8px',
                              border: '1px solid rgba(252, 165, 165, 0.45)',
                              background: 'rgba(220, 38, 38, 0.28)',
                              color: '#FEE2E2',
                              fontSize: '11px',
                              fontWeight: 700,
                              cursor: 'pointer',
                            }}
                          >
                            Hapus Permanen
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};

export default WorldHubModal;
