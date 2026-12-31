import { useSyncExternalStore } from "react";

export const themes = [
  { id: "bluebird", name: "Bluebird", swatch: "#a9d2ec" },
  { id: "cardinal", name: "Cardinal", swatch: "linear-gradient(135deg, #26434f 50%, #c8202f 50%)" },
  { id: "dogwood", name: "Dogwood", swatch: "#eebac1" },
  { id: "hydrangea", name: "Hydrangea", swatch: "#8fa3df" },
  { id: "wisteria", name: "Wisteria", swatch: "#6f559f" },
  { id: "evergreen", name: "Evergreen", swatch: "#1f4a3a" },
  { id: "goldfinch", name: "Goldfinch", swatch: "#f2cf5b" },
  { id: "maple", name: "Maple", swatch: "#a04018" },
];
export const backgrounds = [
  { id: "", name: "Matches the color", swatch: "" },
  { id: "gray", name: "Gray", swatch: "#cbcdca" },
  { id: "blush", name: "Blush", swatch: "#ffc4d4" },
  { id: "lavender", name: "Lavender", swatch: "#cfc0f2" },
  { id: "sky", name: "Sky", swatch: "#b3d8f6" },
  { id: "mint", name: "Mint", swatch: "#b4dfc1" },
  { id: "butter", name: "Butter", swatch: "#f7de8c" },
];
export const modes = [
  { id: "auto", name: "Automatic" },
  { id: "light", name: "Light" },
  { id: "dark", name: "Dark" },
];

export const holidays = {
  newyear: "New Year's", valentine: "Valentine's Day", holyweek: "Holy Week", easter: "Easter",
  july4: "Independence Day", thanksgiving: "Thanksgiving", christmas: "Christmas",
};
export type Holiday = keyof typeof holidays;
declare global { interface Window { holidayOn: (when: Date) => Holiday | null } } // from public/look.js

/** Each device remembers its own. public/look.js reads the same four before the page is drawn, so keep the two in step. */
const KEYS = { theme: "look", background: "look-background", mode: "look-mode", holidays: "look-holidays" };
const pick = (key: string, from: { id: string }[]) => {
  const saved = localStorage.getItem(key);
  return from.some((t) => t.id === saved) ? saved! : from[0].id;
};
export type Look = { theme: string; background: string; mode: string; holidays: boolean };
export const currentLook = (): Look => ({
  theme: pick(KEYS.theme, themes), background: pick(KEYS.background, backgrounds), mode: pick(KEYS.mode, modes),
  holidays: localStorage.getItem(KEYS.holidays) !== "off",
});

export const macIsDark = matchMedia("(prefers-color-scheme: dark)");

/** Today's holiday, if the board dresses up for them. */
const holidayNow = () => (currentLook().holidays ? window.holidayOn(new Date()) : null);
let dressed: Holiday | null = null;
let undressed = false; // while she tries on her own colors
let day = "";
const listeners = new Set<() => void>();
const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => void listeners.delete(tell);
};
/** The holiday the board is dressed for right now. */
export const useHoliday = () => useSyncExternalStore(subscribe, () => dressed);

export function applyLook() {
  const { theme, background, mode } = currentLook();
  const page = document.documentElement;
  day = new Date().toDateString();
  dressed = undressed ? null : holidayNow();
  page.dataset.theme = dressed ?? theme;
  page.dataset.bg = dressed ? "" : background;
  page.dataset.mode = mode !== "auto" ? mode : macIsDark.matches ? "dark" : "light";
  // The bar around the page on phones matches the sidebar, in light and dark.
  const side = getComputedStyle(page).getPropertyValue("--side").trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", side);
  listeners.forEach((tell) => tell());
}
/** A board left open changes its clothes at midnight. */
export const checkDay = () => { if (day !== new Date().toDateString()) applyLook(); };

/** A color or background shows at once, even on a holiday, until `dressAgain`. */
export function changeLook(change: Partial<Look>): Look {
  const next = { ...currentLook(), ...change };
  localStorage.setItem(KEYS.theme, next.theme);
  localStorage.setItem(KEYS.background, next.background);
  localStorage.setItem(KEYS.mode, next.mode);
  localStorage.setItem(KEYS.holidays, next.holidays ? "on" : "off");
  if (change.theme !== undefined || change.background !== undefined) undressed = true;
  if (change.holidays) undressed = false;
  applyLook();
  return next;
}
export function dressAgain() {
  if (!undressed) return;
  undressed = false;
  applyLook();
}
/** Which holiday comes back once she's done choosing. */
export const waitingHoliday = () => (undressed ? holidayNow() : null);
