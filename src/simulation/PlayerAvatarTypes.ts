export type PlayerPerspectiveMode = 'first_person' | 'third_person';

export type PlayerAvatarGender = 'male' | 'female';

export type PlayerAvatarHairStyle =
  | 'comma'
  | 'side_part'
  | 'crop'
  | 'long_wave'
  | 'chin_bob'
  | 'hijab';

export interface PlayerAvatarConfig {
  gender: PlayerAvatarGender;
  hairStyle: PlayerAvatarHairStyle;
  skinToneIndex: number; // 0..3
  hairColorIndex: number; // 0..4
  topColorHex: string;
  bottomColorHex: string;
}

export const AVATAR_SKIN_TONES: ReadonlyArray<{ label: string; hex: string }> = [
  { label: 'Kuning Langsat', hex: '#F3D2B8' },
  { label: 'Cerah Hangat', hex: '#E8BEA0' },
  { label: 'Sawo Matang', hex: '#D49E78' },
  { label: 'Cokelat Nusantara', hex: '#B77D57' },
];

export const AVATAR_HAIR_COLORS: ReadonlyArray<{ label: string; hex: string }> = [
  { label: 'Hitam Pekat', hex: '#1B1D24' },
  { label: 'Cokelat Espresso', hex: '#3B2820' },
  { label: 'Cokelat Kastanye', hex: '#5D3E2E' },
  { label: 'Biru Navy Pastel', hex: '#284B78' },
  { label: 'Rose Sage Pastel', hex: '#D58B9A' },
];

export const AVATAR_TOP_COLORS: ReadonlyArray<{ label: string; hex: string }> = [
  { label: 'Putih Linen', hex: '#EEF4FA' },
  { label: 'Biru Laut', hex: '#2D5A88' },
  { label: 'Rose Coral', hex: '#E8839B' },
  { label: 'Hijau Sage', hex: '#4D8B73' },
  { label: 'Batik Sogan', hex: '#9A6342' },
  { label: 'Krem Pasir', hex: '#DFC9A8' },
];

export const AVATAR_BOTTOM_COLORS: ReadonlyArray<{ label: string; hex: string }> = [
  { label: 'Chino Navy', hex: '#1D3354' },
  { label: 'Slate Abu', hex: '#384659' },
  { label: 'Khaki Pasir', hex: '#9F8A70' },
  { label: 'Hitam Arang', hex: '#232830' },
];

export const DEFAULT_PLAYER_AVATAR_CONFIG: PlayerAvatarConfig = {
  gender: 'male',
  hairStyle: 'comma',
  skinToneIndex: 1,
  hairColorIndex: 0,
  topColorHex: '#2D5A88',
  bottomColorHex: '#1D3354',
};

const STORAGE_KEY_AVATAR = 'arscity_player_avatar_v87';

export function loadSavedPlayerAvatarConfig(): PlayerAvatarConfig {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_PLAYER_AVATAR_CONFIG };
    const raw = localStorage.getItem(STORAGE_KEY_AVATAR);
    if (!raw) return { ...DEFAULT_PLAYER_AVATAR_CONFIG };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_PLAYER_AVATAR_CONFIG };
    const gender: PlayerAvatarGender = parsed.gender === 'female' ? 'female' : 'male';
    const validStyles: PlayerAvatarHairStyle[] = ['comma', 'side_part', 'crop', 'long_wave', 'chin_bob', 'hijab'];
    const hairStyle: PlayerAvatarHairStyle = validStyles.includes(parsed.hairStyle)
      ? parsed.hairStyle
      : gender === 'female'
      ? 'long_wave'
      : 'comma';
    const skinToneIndex = Math.max(0, Math.min(AVATAR_SKIN_TONES.length - 1, Number(parsed.skinToneIndex ?? 1) || 0));
    const hairColorIndex = Math.max(0, Math.min(AVATAR_HAIR_COLORS.length - 1, Number(parsed.hairColorIndex ?? 0) || 0));
    const topColorHex = typeof parsed.topColorHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(parsed.topColorHex)
      ? parsed.topColorHex
      : DEFAULT_PLAYER_AVATAR_CONFIG.topColorHex;
    const bottomColorHex = typeof parsed.bottomColorHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(parsed.bottomColorHex)
      ? parsed.bottomColorHex
      : DEFAULT_PLAYER_AVATAR_CONFIG.bottomColorHex;
    return { gender, hairStyle, skinToneIndex, hairColorIndex, topColorHex, bottomColorHex };
  } catch {
    return { ...DEFAULT_PLAYER_AVATAR_CONFIG };
  }
}

export function savePlayerAvatarConfig(config: PlayerAvatarConfig): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY_AVATAR, JSON.stringify(config));
    }
  } catch {}
}
