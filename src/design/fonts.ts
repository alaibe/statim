// One folder per weight: the packages' index bundles every weight and italic.
import { Inter_400Regular } from "@expo-google-fonts/inter/400Regular";
import { Inter_600SemiBold } from "@expo-google-fonts/inter/600SemiBold";
import { JetBrainsMono_400Regular } from "@expo-google-fonts/jetbrains-mono/400Regular";
import { JetBrainsMono_500Medium } from "@expo-google-fonts/jetbrains-mono/500Medium";
import { JetBrainsMono_600SemiBold } from "@expo-google-fonts/jetbrains-mono/600SemiBold";

/** Inter for content and JetBrains Mono for the interface, bundled: 400 and 600 each, and mono's 500 for controls. */
export const FONTS = {
  "Inter-400": Inter_400Regular,
  "Inter-600": Inter_600SemiBold,
  "JetBrainsMono-400": JetBrainsMono_400Regular,
  "JetBrainsMono-500": JetBrainsMono_500Medium,
  "JetBrainsMono-600": JetBrainsMono_600SemiBold,
};

export type FontFamily = "mono" | "sans";
export type FontWeight = 400 | 500 | 600;

/** The loaded file for a family and weight; Inter has no 500, so it takes 400. */
export function fontFile(family: FontFamily, weight: FontWeight): keyof typeof FONTS {
  if (family === "sans") return weight === 600 ? "Inter-600" : "Inter-400";
  return `JetBrainsMono-${weight}`;
}
