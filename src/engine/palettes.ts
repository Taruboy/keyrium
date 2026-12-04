export type Biome = "forest_moss" | "desert_terrarium" | "twilight_biolume";

/** Hue-shifted 4-step ramp: darker steps lean cool, lighter steps lean warm. */
export interface Ramp {
  shadow: string;
  base: string;
  highlight: string;
  glow: string;
}

export interface BiomePalette {
  plant: Ramp;
  soil: { deep: string; surface: string; accent: string };
  gravel: [dark: string, light: string];
  /** Ground cover (moss / sand ripples / dark moss). */
  cover: [lower: string, top: string];
  /** Near-opaque glass interior, top to bottom: contents read the same on any wallpaper. */
  backdrop: [top: string, bottom: string];
}

export const GLASS = {
  outline: "#2B3340",
  /** Light ring outside the dark outline so the jar's silhouette survives dark wallpapers. */
  rim: "#E8EEF2",
  shine: "#FFFFFF",
  cork: "#B87D4B",
  corkDark: "#8C5630",
  corkLight: "#D49A66",
};

export const PALETTES: Record<Biome, BiomePalette> = {
  forest_moss: {
    plant: { shadow: "#1E3A2F", base: "#3B7A57", highlight: "#82C96E", glow: "#F4E285" },
    soil: { deep: "#3E2723", surface: "#5D4037", accent: "#795548" },
    gravel: ["#546E7A", "#78909C"],
    cover: ["#3B7A57", "#82C96E"],
    backdrop: ["#DCE9E6", "#B4CCC6"],
  },
  desert_terrarium: {
    plant: { shadow: "#3B5249", base: "#5F8D4E", highlight: "#A4BE7B", glow: "#FFD93D" },
    soil: { deep: "#8D5524", surface: "#C68642", accent: "#E0AC69" },
    gravel: ["#6B3F1C", "#A86B32"],
    cover: ["#C68642", "#E0AC69"],
    backdrop: ["#F4E9D6", "#DCC7A4"],
  },
  twilight_biolume: {
    plant: { shadow: "#1B1F3B", base: "#3A4F7A", highlight: "#5EEAD4", glow: "#C084FC" },
    soil: { deep: "#181825", surface: "#2A2A40", accent: "#45475A" },
    gravel: ["#181825", "#45475A"],
    cover: ["#1B1F3B", "#3A4F7A"],
    backdrop: ["#121428", "#20234A"],
  },
};

/** Palettes for point objects and critters, mapped through the same 1/2/3/G sprite codes. */
export const OBJECT_RAMPS = {
  mushroomRed: { shadow: "#5E1F1F", base: "#A8382E", highlight: "#E06A4F", glow: "#F4E285" },
  flowerWhite: { shadow: "#8C96A3", base: "#D5DCE4", highlight: "#FFFFFF", glow: "#F4E285" },
  cactusFlower: { shadow: "#B8860B", base: "#F2B705", highlight: "#FFE680", glow: "#FFD93D" },
  crystal: { shadow: "#1B1F3B", base: "#3A4F7A", highlight: "#5EEAD4", glow: "#C084FC" },
  sporeMushroom: { shadow: "#2B1F4A", base: "#5B3F8C", highlight: "#C084FC", glow: "#5EEAD4" },
  glowBulb: { shadow: "#3A4F7A", base: "#5EEAD4", highlight: "#C9FFF4", glow: "#C084FC" },
  snail: { shadow: "#4E342E", base: "#A1887F", highlight: "#D7CCC8", glow: "#F4E285" },
  beetle: { shadow: "#140F0C", base: "#3E2C23", highlight: "#7A5A48", glow: "#FFD93D" },
  pebble: { shadow: "#6B3F1C", base: "#A1887F", highlight: "#D7CCC8", glow: "#FFD93D" },
} satisfies Record<string, Ramp>;

export const PARTICLE_COLORS = {
  light: "#FFF3B0",
  water: "#7EC8E3",
  waterLight: "#C8ECF7",
  leaf: "#8D6E63",
  spore: "#E8E2C8",
  dust: "#9E9E9E",
};

export interface Tint {
  color: string;
  alpha: number;
  night: boolean;
}

/** Local-time tint: day none, dusk 18–20h warm, night 21–06h dark with glowing halos. */
export function timeTint(hour: number): Tint | null {
  if (hour >= 7 && hour <= 17) return null;
  if (hour >= 18 && hour <= 20) return { color: "#FFB07C", alpha: 0.15, night: false };
  return { color: "#1A2238", alpha: 0.35, night: true };
}
