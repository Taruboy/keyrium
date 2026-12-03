// Sprite matrices: '.' transparent, '1' shadow, '2' base, '3' highlight, 'G' glow.
export type Sprite = readonly string[];

export const SPRITES = {
  MUSHROOM_SMALL: ["..1221.", ".12G321", "1222321", ".11211.", "...12..", "...12.."],
  FLOWER_WILD: ["..3..", ".3G3.", "..3..", "..2..", "..1.."],
  CRYSTAL_GLOW: ["..G..", ".3G2.", ".322.", "13221", "12211", "11211"],
  SNAIL_RIGHT: [".121.", "12321", "22223"],
  BEETLE_RIGHT: [".1G.", "2312", "1.1."],
  CACTUS_FLOWER: [".3.", "3G3", ".2."],
  GLOW_BULB: [".G.", "G3G", ".G."],
  PEBBLE: [".23.", "1221"],
  LEAF_RIGHT: ["..333", ".2233", "122.."],
} satisfies Record<string, Sprite>;

export function mirror(s: Sprite): Sprite {
  return s.map((row) => [...row].reverse().join(""));
}
