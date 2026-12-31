import { keepPreviousData, type Query, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { say } from "./toast";

export type Settings = { display_name: string; timezone: string; today: string; hidden: string[]; avoid: string[]; welcome: boolean };

export type Recurrence = {
  freq: "daily" | "weekly" | "monthly" | "yearly";
  interval: number;
  weekdays: number[];
  until: string | null;
  count: number | null;
};
export type Occurrence = {
  title: string;
  notes: string;
  location: string;
  color: string | null;
  all_day: boolean;
  start: string;
  end: string;
  remind: number | null; // minutes before the start
};
export type EventRecord = Occurrence & { id: number; recurrence: Recurrence | null };
type ItemBase = { id: number; title: string; start: string; end: string; all_day: boolean };
export type EventItem = Occurrence & {
  type: "event"; id: number; occurrence: string; repeats: boolean;
  google?: { id: number; calendar: string; read_only: string | null }; // from Google Calendar, and why it can't be changed here
};
export type GoogleStatus = {
  app_saved: boolean; connected: boolean; last_success: string | null; problem: string | null; first: string; last: string;
  calendars: { id: string; name: string; color: string | null; editable: boolean; shown: boolean }[];
};
export type FlightItem = ItemBase & { type: "flight"; trip_id: number | null };
export type DriveItem = ItemBase & { type: "drive"; trip_id: number };
export type ReadingItem = ItemBase & { type: "reading"; plan: string; done: boolean };
export type TodoItem = ItemBase & { type: "todo"; done: boolean };
export type CalendarItem = EventItem | FlightItem | DriveItem | ReadingItem | TodoItem | (ItemBase & { type: "trip" });

export type Reading = { id: number; day: string | null; book: string; chapter: number; read_on: string | null };
export type Minutes = { typical: number; low: number; high: number };
export type PlanPreview = { chapters: number; end_date: string | null; daily_minutes: Minutes | null; total_minutes: number };
export type Plan = {
  id: number;
  name: string;
  kind: "year" | "book";
  reading_order: "canonical" | "mixed" | "custom" | null;
  picked: string[]; // the unfinished books she put in order herself
  started: string | null; // the book she is part-way through, when it comes next
  start_date: string;
  end_date: string | null;
  archived: boolean;
  chapters_total: number;
  chapters_read: number;
  percent: number;
  finished: boolean;
  current_streak: number;
  longest_streak: number;
  chapters_overdue: number;
  today: { label: string; readings: Reading[]; minutes: number | null };
  daily_minutes: Minutes | null;
  catch_up_minutes: number | null;
  next: Reading | null;
};
export type PlanDetail = Plan & { readings: Reading[] };
export type BibleBook = { name: string; chapters: number; testament: "old" | "new" };
export type Note = { id: number; book: string; chapter: number | null; body: string; updated_at: string };

export type Airport = {
  code: string; name: string; city: string; country: string; lat: number; lon: number; timezone: string;
};
export type Trip = {
  id: number; name: string; notes: string; start_date: string; end_date: string;
  status: "upcoming" | "current" | "past"; days_until: number;
};
export type Status = "been" | "planned";
export type Flight = {
  id: number; trip_id: number | null; flight_number: string | null; callsign: string | null;
  origin: Airport; destination: Airport; departs_local: string; arrives_local: string;
  departs_utc: string; arrives_utc: string; duration_minutes: number; distance_km: number;
  notes: string; status: Status;
};
export type Place = {
  id: number; trip_id: number | null; name: string; country: string; lat: number; lon: number; status: Status;
};
export type Town = { name: string; region: string; country: string; lat: number; lon: number };
export type Drive = {
  id: number; trip_id: number; first_day: string; last_day: string; stops: Town[]; miles: number | null;
  about_miles: number; notes: string; status: Status;
};
export type TravelMap = {
  routes: Flight[]; drives: Drive[]; places: Place[]; countries: Record<string, Status>; visited: Record<string, Status | "no">; from_trips: Record<string, Status>; next_trip: Trip | null;
  totals: { flights_taken: number; km_flown: number; miles_driven: number; countries_been: number };
};
export type Live = {
  flight_id: number; phase: "scheduled" | "en_route" | "landed"; tracking: "live" | "estimated" | "none";
  position: { lat: number; lon: number; altitude_ft?: number | null; speed_kt?: number | null } | null;
  progress: number; message: string | null; attribution?: string;
};

export type Store = { id: number; name: string };
export type GroceryItem = {
  id: number; name: string; quantity: string; section: string; store_id: number | null; checked_at: string | null;
};
export type Groceries = { sections: string[]; stores: Store[]; items: GroceryItem[] };
export type Meal = {
  id: number; name: string; serves: number; steps: string; notes: string;
  ingredients: { name: string; quantity: string }[];
};
export type Slot = "breakfast" | "lunch" | "dinner" | "snack";
export type PlannedMeal = {
  id: number; day: string; slot: Slot; meal_id: number | null; title: string;
  eating_out: boolean; people: number; guests: string; shopped: boolean; to_shop: boolean;
};

export type Habit = {
  id: number; name: string; kind: "habit" | "vitamin"; weekdays: number[]; dose: string; times: number;
  streak: number; that_day: HabitDay; week: (HabitDay & { day: string })[];
};
export type HabitDay = { scheduled: boolean; done: boolean; taken: number; times: number; dose: string };
export type Measures = { day: string; water: number; mood: number | null; energy: number | null };
export type Day = Measures & { note: string; water_goal: number; habits: Habit[]; recent: Measures[] };
export type Todo = { id: number; title: string; notes: string; due: string | null; done_on: string | null; remind_at: string | null; project_id: number | null };
export type Project = { id: number; name: string; notes: string; status: "active" | "paused" | "finished"; due: string | null; todos: Todo[]; done: number; total: number };
export type GoalArea = "faith" | "health" | "people" | "home" | "work" | "learning" | "fun";
export type Goal = {
  id: number; title: string; area: GoalArea; why: string; due: string | null; target: number | null; current: number; unit: string; done_on: string | null;
  photo: number | null; // changes with every new photo
  steps: { id: number; title: string; done: boolean }[];
  share: number | null; // how far along, 0 to 1; null while there is nothing to measure
};
export type VisionBoard = { id: number; name: string; pins: { id: number; text: string; has_image: boolean }[] };
export type Challenge = {
  id: number; name: string; start: string; days: number; tasks: { id: number; name: string }[];
  log: { day: string; ticked: number[]; done: boolean }[]; done: number; streak: number; missed: string[]; finished: boolean; over: boolean;
};
export type RecapYear = {
  year: number; so_far: boolean; events: number; todos: number; goals: string[]; focus_minutes: number; notes: number; great_days: number;
  books: { count: number; goal: number | null; favorites: { title: string; author: string; rating: number }[] };
  chapters: { count: number; most: string | null };
  habits: { done: number; best: { name: string; days: number } | null };
  water: { glasses: number; gallons: number };
  meals: { home: number; most: { title: string; times: number } | null };
  travel: { trips: string[]; flights: number; miles_flown: number; miles_driven: number; countries: string[] };
};

export type Forecast = {
  now: { temp: number; feels: number; humidity: number; wind: number; code: number; is_day: boolean };
  minutes_old: number;
  hours: { time: string; temp: number; rain: number | null; code: number; is_day: number }[];
  days: { day: string; code: number; high: number; low: number; rain: number | null; uv: number | null; wind: number; sunrise: string; sunset: string }[];
};
export type WeatherAlert = { event: string; severe: boolean; headline: string; details: string; advice: string; until: string | null };
/** Usual first and last frost, as "10-29". Null where it rarely freezes. */
export type Frost = { first: string | null; last: string | null };
export type WeatherPlace = Town & { id: number; frost: Frost | null; forecast: Forecast | null; failed: boolean; alerts: WeatherAlert[]; alerts_known: boolean | null };
export type Weather = { enabled: boolean; places: WeatherPlace[]; checking: boolean };

export type BookStatus = "want" | "reading" | "finished";
export type Book = {
  id: number; title: string; author: string; status: BookStatus; finished_on: string | null; rating: number | null; notes: string;
  work_key: string | null; cover_id: number | null; has_cover: boolean; lookup: "wanted" | "done" | "unsure";
};
export type FoundBook = { work_key: string; title: string; author: string; year: number | null; cover_id: number | null };
export type Books = {
  books: Book[]; goals: Record<number, number>;
  lookup: { enabled: boolean; waiting: number; checking: boolean; problem: "offline" | "service" | null };
};

export type Reminder = { key: string; kind: "event" | "todo"; id: number; title: string; place: string; start: string; all_day: boolean };
export type Focus = { minutes: number; sessions: { id: number; title: string; minutes: number }[] };

export type Area = "skin" | "hair";
export type CareStep = {
  id: number; name: string; area: Area; part: "morning" | "evening"; weekdays: number[]; product_id: number | null;
  scheduled: boolean; done: boolean;
};
export type CareProduct = {
  id: number; name: string; area: Area; status: "using" | "want" | "finished"; opened_on: string | null; notes: string;
};
export type Care = {
  steps: CareStep[]; products: CareProduct[];
  week: { day: string; special: string[]; total: number; done: number }[];
};


export type OuraStatus = {
  app_saved: boolean; connected: boolean; last_success: string | null; problem: string | null; days_saved: number;
};
export type OuraNumbers = {
  day: string; sleep: number | null; asleep_seconds: number | null; readiness: number | null;
  activity: number | null; steps: number | null;
};
export type OuraDay = { numbers: OuraNumbers | null; connected: boolean; problem: string | null; days_saved: number };

/** True in the iPad app, where the whole board runs on the iPad itself. See ipad/README.md. */
export const onIpad = import.meta.env.MODE === "ipad";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, onIpad ? "The board stopped. Close it and open it again." : "Can't reach the board. Check that Docker Desktop or OrbStack is running on the Mac.");
  }
  if (response.ok) return response.status === 204 ? (undefined as T) : response.json();
  const detail = await response.json().then((b) => b.detail, () => null);
  const message = typeof detail === "string" ? detail : detail?.[0]?.msg?.replace("Value error, ", "");
  throw new ApiError(response.status, message ?? "Something went wrong. Please try again.");
}

/** Read data. The path doubles as its cache key. */
export const useGet = <T,>(path: string, options: { refetchInterval?: number | ((query: Query<T, ApiError>) => number | false); enabled?: boolean; staleTime?: number; refetchIntervalInBackground?: boolean } = {}) =>
  useQuery<T, ApiError>({ queryKey: [path], queryFn: () => api<T>("GET", path), ...options });

/** What something would be like before it is saved. The last answer stays up while the next one loads. */
export const usePreview = <T,>(path: string, body: unknown, enabled: boolean) =>
  useQuery<T, ApiError>({
    queryKey: [path, body], queryFn: () => api<T>("POST", path, body), enabled, placeholderData: keepPreviousData, retry: false,
  });

type Change = { method: "POST" | "PUT" | "PATCH" | "DELETE"; path: string; body?: unknown };

/**
 * Save a change, then refresh everything on screen, since pages share data.
 * Changes given the same `queue` name are sent one at a time, in order.
 */
export function useSave<T = unknown>(onSaved?: (result: T) => void, queue?: string) {
  const client = useQueryClient();
  return useMutation<T, ApiError, Change>({
    scope: queue ? { id: queue } : undefined,
    mutationFn: ({ method, path, body }) => api<T>(method, path, body),
    onSuccess: async (result) => {
      await client.invalidateQueries();
      onSaved?.(result);
      const gone = result as { undo?: string; label?: string } | undefined;
      if (gone?.undo && gone.label) say(gone.label, gone.undo); // everything deleted can be taken back
    },
  });
}
