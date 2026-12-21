import { describe, it, expect, beforeEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { useUIStore } from '../src/ui/state/useUIStore';
import { searchArscityCommands } from '../src/ui/components/CommandPaletteModal';
import { getActiveToolHints } from '../src/ui/components/ActiveToolHintStrip';

describe('Arscity v7.1 — Dark Navy Archviz Glass HUD & Building UX', () => {
  beforeEach(() => {
    useUIStore.setState({
      isCommandPaletteOpen: false,
      recentBuildingKeys: [],
      favoriteBuildingKeys: [],
    });
  });

  it('defines unified Dark Navy Archviz Glass utilities in index.css & DESIGN.md v7.1', () => {
    const css = fs.readFileSync(path.resolve(__dirname, '../src/app/index.css'), 'utf-8');
    const design = fs.readFileSync(path.resolve(__dirname, '../DESIGN.md'), 'utf-8');

    expect(css).toContain('.arscity-hud-panel');
    expect(css).toContain('.arscity-hud-card');
    expect(css).toContain('.arscity-hud-kbd');
    expect(design).toContain('Dark Navy Archviz Glass HUD');
    expect(design).toContain('Visionary Intelligence Matte Pastel');
  });

  it('tracks favorite & recent buildings (capped at 12) and toggles Command Palette state', () => {
    const s = useUIStore.getState();
    s.toggleCommandPalette();
    expect(useUIStore.getState().isCommandPaletteOpen).toBe(true);
    s.setCommandPaletteOpen(false);
    expect(useUIStore.getState().isCommandPaletteOpen).toBe(false);

    s.toggleFavoriteBuilding('joglo');
    expect(useUIStore.getState().favoriteBuildingKeys).toContain('joglo');
    s.toggleFavoriteBuilding('joglo');
    expect(useUIStore.getState().favoriteBuildingKeys).not.toContain('joglo');

    for (let i = 0; i < 16; i++) {
      s.recordRecentBuilding(`b_${i}`);
    }
    const recent = useUIStore.getState().recentBuildingKeys;
    expect(recent.length).toBe(12);
    expect(recent[0]).toBe('b_15');
  });

  it('searches across buildings, flora, roads, weather, and quick actions accurately', () => {
    expect(searchArscityCommands('joglo').some((e) => e.category === 'gedung')).toBe(true);
    expect(searchArscityCommands('tabebuya').some((e) => e.category === 'lansekap')).toBe(true);
    expect(searchArscityCommands('arteri').some((e) => e.category === 'jalan')).toBe(true);
    expect(searchArscityCommands('hujan').length).toBeGreaterThan(0);
    expect(searchArscityCommands('foto').some((e) => e.id === 'action:photo')).toBe(true);
    expect(searchArscityCommands('').length).toBeGreaterThan(5);
  });

  it('returns null hints for select and concise keybinds for active tools', () => {
    expect(getActiveToolHints('select')).toBeNull();
    expect(getActiveToolHints('view')).toBeNull();
    for (const tool of ['build', 'road', 'zone', 'nature', 'terraform', 'demolish', 'analyze'] as const) {
      const hints = getActiveToolHints(tool);
      expect(hints).not.toBeNull();
      expect(hints!.length).toBeGreaterThan(0);
    }
  });

  it('upgrades Minimap to Dark Cartographic radar (#061428, #FD6E8E reticle, drag-to-pan, no #007AFF)', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../src/ui/components/Minimap.tsx'), 'utf-8');
    expect(src).toContain('#061428');
    expect(src).toContain('#FD6E8E');
    expect(src).not.toContain('#007AFF');
    expect(src).toContain('handleMinimapPointerDown');
    expect(src).toContain('handleMinimapPointerMove');
  });

  it('removes comic offset shadows (2px 3px 0px / 3px 4px 0px) from in-game HUD panels', () => {
    const hudFiles = [
      'src/ui/components/TopHeader.tsx',
      'src/ui/components/BottomToolbar.tsx',
      'src/ui/components/SideUtilityDock.tsx',
      'src/ui/components/TerraformSubToolbar.tsx',
      'src/ui/components/LandscapeSubToolbar.tsx',
      'src/ui/components/RoadSubToolbar.tsx',
      'src/ui/components/ZoneSubToolbar.tsx',
      'src/ui/components/Minimap.tsx',
      'src/ui/components/HudLayout.tsx',
    ];
    for (const rel of hudFiles) {
      const src = fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf-8');
      expect(src, `${rel} still contains 2px 3px 0px`).not.toContain('2px 3px 0px');
      expect(src, `${rel} still contains 3px 4px 0px`).not.toContain('3px 4px 0px');
      expect(src, `${rel} still contains 2px 2px 0px`).not.toContain('2px 2px 0px');
    }
  });
});
