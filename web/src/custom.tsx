import { Star, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Birdhouse, cardinal, Mate, Pair } from "./Cardinal";
import { GardenCard } from "./GardenCard";

/* This is the one file to edit to make the board personal. The cardinals and the garden fill
 * most of the slots, and special days are still empty. A slot set to null leaves no gap. CUSTOMIZE.md explains each one. */

export type Outfit = "glasses" | "shades" | "scarf" | "chef" | "spa" | "cross";

export type BuddyArt = (look: {
  /** Sitting is the usual one, asleep is for night and finished lists, peeking looks over the top of a card. */
  pose: "sitting" | "asleep" | "peeking";
  /** True for a moment after a tap. */
  happy: boolean;
  /** What suits the page, such as "chef" on Meals. */
  outfit?: Outfit;
  /** Ready-made drawings of that outfit and any holiday hat. Put this inside the svg, last. */
  wearing: ReactNode;
}) => ReactNode;

export type ExtraDay = { id: string; day: string; title: string; detail?: string };

type Custom = {
  /** A character who shows up on nearly every page and likes being tapped. */
  buddy: { name: string; sayings: string[]; art: BuddyArt } | null;
  /** Crosses the sky on Home once, then rests there. */
  flyer: (() => ReactNode) | null;
  /** Stands in the flowers on Home and on the bookshelf. Tapping it shows the words and some petals. */
  centerpiece: { label: string; words: string; art: () => ReactNode } | null;
  /** Rises up the screen when everything is checked off. While empty, only petals rise. */
  celebration: (() => ReactNode) | null;
  /** One more card on Home, with anything in it. */
  homeCard: (() => ReactNode) | null;
  /** Special days shown on the calendar in their own style, with a button to hide them. Days are "2027-05-09". */
  extraDays: { label: string; icon: LucideIcon; days: ExtraDay[] };
};

export const custom: Custom = {
  buddy: { name: "the cardinal", sayings: ["Cheer, cheer, cheer!", "Good to see you", "Birdie, birdie, birdie!", "What a pretty day"], art: cardinal },
  flyer: Mate,
  centerpiece: { label: "Birdhouse", words: "Somebody's home", art: Birdhouse },
  celebration: Pair,
  homeCard: () => <GardenCard />,
  extraDays: { label: "Special days", icon: Star, days: [] },
};
