export type BrandColorKey = "default" | "moss" | "sage" | "terracotta" | "sand" | "olive";

export interface BrandColorMeta {
  key: BrandColorKey;
  label: string;
  swatchHex: string;
  borderClass: string;
  badgeClass: string;
  cardTintClass: string;
  avatarRingClass: string;
  calendarEventClass: string;
}

/**
 * Student/class identification palette. The keys are what teachers already saved in
 * students.color_key / classes.color_key, so they never change; only names and tones do:
 * default → Verde Floresta, olive → Verde Oliva, terracotta → Terracota, sand → Mostarda,
 * sage → Azul Petróleo, moss → Malva. Object order = picker order.
 */
export const BRAND_COLOR_PALETTE: Record<BrandColorKey, BrandColorMeta> = {
  default: {
    key: "default",
    label: "Verde Floresta",
    swatchHex: "#193D2B", // Verde Floresta (padrão Bloom)
    borderClass: "border-border",
    badgeClass: "bg-primary/10 text-primary border-primary/20",
    cardTintClass: "bg-card",
    avatarRingClass: "ring-2 ring-primary/20",
    calendarEventClass: "bg-primary/15 text-primary border-primary/30 dark:bg-primary/25 dark:text-emerald-300",
  },
  olive: {
    key: "olive",
    label: "Verde Oliva",
    swatchHex: "#829447",
    borderClass: "border-[#829447]/60",
    badgeClass: "bg-[#829447]/15 text-[#414a24] dark:text-[#c7cfac] border-[#829447]/30",
    cardTintClass: "bg-[#829447]/[0.05] dark:bg-[#829447]/[0.10]",
    avatarRingClass: "ring-2 ring-[#829447]/45",
    calendarEventClass: "bg-[#829447]/20 text-[#414a24] dark:text-[#c7cfac] border-[#829447]/45 font-semibold",
  },
  terracotta: {
    key: "terracotta",
    label: "Terracota",
    swatchHex: "#C46845",
    borderClass: "border-[#C46845]/60",
    badgeClass: "bg-[#C46845]/15 text-[#623422] dark:text-[#e4bbab] border-[#C46845]/30",
    cardTintClass: "bg-[#C46845]/[0.05] dark:bg-[#C46845]/[0.10]",
    avatarRingClass: "ring-2 ring-[#C46845]/45",
    calendarEventClass: "bg-[#C46845]/20 text-[#623422] dark:text-[#e4bbab] border-[#C46845]/45 font-semibold",
  },
  sand: {
    key: "sand",
    label: "Mostarda",
    swatchHex: "#D5AD50",
    borderClass: "border-[#D5AD50]/60",
    badgeClass: "bg-[#D5AD50]/15 text-[#6a5628] dark:text-[#ecdab0] border-[#D5AD50]/30",
    cardTintClass: "bg-[#D5AD50]/[0.05] dark:bg-[#D5AD50]/[0.10]",
    avatarRingClass: "ring-2 ring-[#D5AD50]/45",
    calendarEventClass: "bg-[#D5AD50]/20 text-[#6a5628] dark:text-[#ecdab0] border-[#D5AD50]/45 font-semibold",
  },
  sage: {
    key: "sage",
    label: "Azul Petróleo",
    swatchHex: "#38768A",
    borderClass: "border-[#38768A]/60",
    badgeClass: "bg-[#38768A]/15 text-[#1c3b45] dark:text-[#a5c1ca] border-[#38768A]/30",
    cardTintClass: "bg-[#38768A]/[0.05] dark:bg-[#38768A]/[0.10]",
    avatarRingClass: "ring-2 ring-[#38768A]/45",
    calendarEventClass: "bg-[#38768A]/20 text-[#1c3b45] dark:text-[#a5c1ca] border-[#38768A]/45 font-semibold",
  },
  moss: {
    key: "moss",
    label: "Malva",
    swatchHex: "#94718E",
    borderClass: "border-[#94718E]/60",
    badgeClass: "bg-[#94718E]/15 text-[#4a3847] dark:text-[#cfbfcc] border-[#94718E]/30",
    cardTintClass: "bg-[#94718E]/[0.05] dark:bg-[#94718E]/[0.10]",
    avatarRingClass: "ring-2 ring-[#94718E]/45",
    calendarEventClass: "bg-[#94718E]/20 text-[#4a3847] dark:text-[#cfbfcc] border-[#94718E]/45 font-semibold",
  },
};

/**
 * Safely resolves color metadata for student or class
 */
export function getBrandColorMeta(colorKey?: string): BrandColorMeta {
  if (colorKey && colorKey in BRAND_COLOR_PALETTE) {
    return BRAND_COLOR_PALETTE[colorKey as BrandColorKey];
  }
  return BRAND_COLOR_PALETTE.default;
}

/**
 * Resolves color for a Calendar event dynamically from linked student or class
 */
export function resolveEventColorMeta(
  studentColorKey?: string,
  classColorKey?: string
): BrandColorMeta {
  // Class color takes priority for group events if customized
  if (classColorKey && classColorKey !== "default" && classColorKey in BRAND_COLOR_PALETTE) {
    return BRAND_COLOR_PALETTE[classColorKey as BrandColorKey];
  }
  // Otherwise student color takes priority for individual lessons if customized
  if (studentColorKey && studentColorKey !== "default" && studentColorKey in BRAND_COLOR_PALETTE) {
    return BRAND_COLOR_PALETTE[studentColorKey as BrandColorKey];
  }
  return BRAND_COLOR_PALETTE.default;
}
