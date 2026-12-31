import { BookOpen, CalendarDays, CalendarRange, CircleDot, CloudSun, House, LibraryBig, ListChecks, Plane, Settings as Gear, Sparkles, Target, Utensils } from "lucide-react";
import { type Settings, useGet } from "./api";

export const pages = [
  { id: "home", name: "Home", icon: House, about: "" },
  { id: "daily", name: "Daily", icon: ListChecks, about: "Habits, vitamins, water, mood, to-dos and a focus timer" },
  { id: "oura", name: "Oura", icon: CircleDot, about: "Sleep and readiness. Shows up once the ring is connected" },
  { id: "calendar", name: "Calendar", icon: CalendarDays, about: "Events by week and month" },
  { id: "planner", name: "Planner", icon: CalendarRange, about: "Plan the week, projects and the whole year" },
  { id: "goals", name: "Goals", icon: Target, about: "Goals, challenges and vision boards" },
  { id: "weather", name: "Weather", icon: CloudSun, about: "The forecast for your towns" },
  { id: "bible", name: "Bible", icon: BookOpen, about: "Reading plans, book studies and notes" },
  { id: "books", name: "Books", icon: LibraryBig, about: "What you've read and want to read" },
  { id: "care", name: "Skin & Hair", icon: Sparkles, about: "Morning and evening routines" },
  { id: "meals", name: "Meals", icon: Utensils, about: "Recipes, the week's meals and groceries" },
  { id: "travel", name: "Travel", icon: Plane, about: "Trips on a globe, and everywhere you've been" },
  { id: "settings", name: "Settings", icon: Gear, about: "" },
];

/** Tells whether a tab is switched on. It reads what the board already loaded, so asking is free. */
export function useTabs() {
  const hidden = useGet<Settings>("/settings", { enabled: false }).data?.hidden ?? [];
  return (id: string) => !hidden.includes(id);
}

export function TabSwitches(props: { hidden: string[]; without?: string; onChange: (hidden: string[]) => void }) {
  const { hidden } = props;
  return (
    <ul className="tab-switches">
      {pages.filter((p) => p.about && p.id !== props.without).map(({ id, name, icon: Icon, about }) => (
        <li key={id}>
          <label>
            <Icon size={20} aria-hidden />
            <span>{name}<small>{about}</small></span>
            <input
              type="checkbox" role="switch" className="switch" aria-label={name} checked={!hidden.includes(id)}
              onChange={(e) => props.onChange(e.target.checked ? hidden.filter((h) => h !== id) : [...hidden, id])}
            />
          </label>
        </li>
      ))}
    </ul>
  );
}
