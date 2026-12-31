import {
  type CollisionDetection, DndContext, type DragEndEvent, type DragMoveEvent, type DragOverEvent, DragOverlay, MouseSensor, pointerWithin, TouchSensor, useDraggable, useDroppable, useSensor, useSensors,
} from "@dnd-kit/core";
import { BookOpen, Car, Check as Tick, Luggage, Plane, Plus } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  type CalendarItem, type EventItem, type EventRecord, type GoogleStatus, type Occurrence, onIpad, type Recurrence, useGet, useSave,
} from "./api";
import { addDays, clock, covers, dayRange, format, longDay, toDate, toDay } from "./dates";
import { Buddy } from "./Buddy";
import { custom, type ExtraDay } from "./custom";
import { GoogleTrouble } from "./Google";
import { useTabs } from "./tabs";
import { say } from "./toast";
import { Check, DeleteButton, Dialog, ErrorText, Field, Form, Stepper } from "./ui";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MORNING_OF = -9 * 60; // nine hours after an all-day event begins at midnight
const DAY_REMINDERS = [[MORNING_OF, "That morning, at 9"], [15 * 60, "The day before, at 9 in the morning"], [(7 * 24 - 9) * 60, "A week before, at 9 in the morning"]] as const;
const TIMED_REMINDERS = [[0, "At the start"], [10, "10 minutes before"], [30, "30 minutes before"], [60, "1 hour before"], [120, "2 hours before"], [24 * 60, "1 day before"]] as const;
const COLORS = ["#b8323d", "#35709f", "#a3611a", "#4f7a4a", "#6f5fae", "#37756f"];

/* ---------- Opening things from any page ---------- */

type DialogState = {
  target: { item: EventItem } | { day: string; time?: string } | null;
  add: (day: string, time?: string) => void;
  open: (item: CalendarItem) => void;
  close: () => void;
};

export function useItemDialog(): DialogState {
  const [target, setTarget] = useState<DialogState["target"]>(null);
  const on = useTabs();
  return {
    target,
    add: (day, time) => setTarget({ day, time }),
    open: (item) => {
      if (item.type === "event") setTarget({ item });
      else location.hash = { reading: "bible", todo: on("daily") ? "daily" : "planner", trip: "travel", flight: "travel", drive: "travel" }[item.type];
    },
    close: () => setTarget(null),
  };
}

export function ItemDialog({ state }: { state: DialogState }) {
  if (!state.target) return null;
  if ("day" in state.target) return <EventForm title="New event" initial={blank(state.target.day, state.target.time)} onClose={state.close} />;
  const { item } = state.target;
  if (item.google?.read_only) return <LookOnly item={item} why={item.google.read_only} onClose={state.close} />;
  return <EditEvent item={item} onClose={state.close} />;
}

export function ItemRow(props: { item: CalendarItem; when?: string; onOpen: (item: CalendarItem) => void }) {
  const { item } = props;
  const Icon = { trip: Luggage, flight: Plane, drive: Car, reading: BookOpen, todo: Tick, event: null }[item.type];
  const time = item.all_day
    ? item.start.slice(0, 10) === item.end.slice(0, 10) ? "All day" : dayRange(item.start, item.end)
    : `${clock(item.start)} – ${clock(item.end)}`;
  return (
    <li>
      <button className="item" onClick={() => props.onOpen(item)}>
        <i className={`dot ${item.type}`} style={dotColor(item)}>{Icon && <Icon size={13} aria-hidden />}</i>
        <span>
          <strong className={"done" in item && item.done ? "done" : ""}>{item.title}</strong>
          <small>
            {[props.when, time, item.type === "event" && item.location, item.type === "event" && item.google?.calendar, item.type === "flight" && "local times"].filter(Boolean).join(" · ")}
          </small>
        </span>
      </button>
    </li>
  );
}

const dotColor = (item: CalendarItem) =>
  item.type === "event" ? { background: item.color ?? COLORS[0] } : undefined;

/* ---------- The page ---------- */

type View = "month" | "week";
const ExtraIcon = custom.extraDays.icon;
type Held = { item: EventItem; day: string };

/** A choice this device remembers. */
function useRemembered(key: string, first: string) {
  const [value, setValue] = useState(() => {
    try { return localStorage.getItem(key) ?? first; } catch { return first; }
  });
  return [value, (next: string) => {
    setValue(next);
    try { localStorage.setItem(key, next); } catch { /* private browsing: it just isn't remembered */ }
  }] as const;
}

/** Plain clock arithmetic, so a change to summer time can't bend it. */
const later = (time: string, days: number, minutes = 0) =>
  new Date(Date.parse(`${time.slice(0, 16)}Z`) + days * 86_400_000 + minutes * 60_000).toISOString().slice(0, 19);
const daysBetween = (a: string, b: string) => Math.round((toDate(b).getTime() - toDate(a).getTime()) / 86_400_000);
const minuteOf = (time: string) => Number(time.slice(11, 13)) * 60 + Number(time.slice(14, 16));
/** A shade deeper than the dot, so white words on it are easy to read. */
const behindWhite = (i: EventItem) => {
  const color = i.color ?? COLORS[0];
  if (!i.google) return `color-mix(in srgb, ${color} 86%, #000)`;
  // Google has pale colors too: go darker until white stands out at least 4.5 to 1.
  const light = [1, 3, 5].map((at) => (parseInt(color.slice(at, at + 2), 16) || 0) / 255);
  let share = 0.86;
  const shine = () => light.map((v) => v * share).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, n) => sum + v * [0.2126, 0.7152, 0.0722][n], 0);
  while (1.05 / (shine() + 0.05) < 4.5) share -= 0.02;
  return `color-mix(in srgb, ${color} ${Math.round(share * 100)}%, #000)`;
};
const keyOf = (i: EventItem) => `${i.id} ${i.occurrence}`;

function useNarrow() {
  const query = "(max-width: 760px)";
  const [narrow, setNarrow] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const list = matchMedia(query);
    const change = () => setNarrow(list.matches);
    list.addEventListener("change", change);
    return () => list.removeEventListener("change", change);
  }, []);
  return narrow;
}

export function CalendarPage({ today }: { today: string }) {
  const [month, setMonth] = useState(today.slice(0, 7));
  const [day, setDay] = useState(today);
  const [view, setView] = useRemembered("calendar-view", "month");
  const on = useTabs();
  const [readings, setReadings] = useRemembered("calendar-readings", "yes");
  const [showExtras, setShowExtras] = useRemembered("calendar-extras", "yes");
  const dialog = useItemDialog();
  const narrow = useNarrow();
  const allExtras = custom.extraDays.days;
  const extras = showExtras === "yes" ? allExtras : [];

  const firstOfMonth = `${month}-01`;
  const first = view === "week" ? addDays(day, -toDate(day).getDay()) : addDays(firstOfMonth, -toDate(firstOfMonth).getDay()); // weeks start on Sunday
  const days = Array.from({ length: view === "week" ? 7 : 42 }, (_, i) => addDays(first, i));
  const found = useGet<CalendarItem[]>(`/calendar?from=${first}&to=${days[days.length - 1]}`);

  // A moved event shows in its new place at once, while that saves.
  const [moved, setMoved] = useState<Record<string, { start: string; end: string }>>({});
  const move = useSave(undefined, "event-move");
  const items = found.data
    ?.filter((i) => readings === "yes" || i.type !== "reading")
    .map((i) => (i.type === "event" ? { ...i, ...moved[keyOf(i)] } : i));
  const moveTo = (item: EventItem, start: string) => {
    if (start.slice(0, 16) === item.start.slice(0, 16)) return;
    if (item.google) {
      const to = `${longDay(start)}${item.all_day ? "" : `, ${clock(start)}`}`;
      if (item.google.read_only) return say(item.google.read_only);
      // This one can't be undone with a tap, so a slip of the finger is caught here.
      if (!window.confirm(`Move “${item.title}” to ${to} in Google Calendar?`)) return;
    }
    const length = Date.parse(`${item.end}Z`) - Date.parse(`${item.start}Z`);
    setMoved((now) => ({ ...now, [keyOf(item)]: { start, end: later(start, 0, length / 60_000) } }));
    move.mutate(
      item.google
        ? { method: "POST", path: `/google/events/${item.google.id}/move`, body: { start } }
        : { method: "POST", path: `/events/${item.id}/move`, body: { start, occurrence: item.repeats ? item.occurrence : null } },
      { onSettled: () => setMoved({}) }, // only runs for the newest move
    );
  };

  const choose = (next: string) => {
    setDay(next);
    setMonth(next.slice(0, 7));
  };
  const step = (by: number) => {
    if (view === "week") return choose(addDays(day, by * 7));
    const d = toDate(firstOfMonth);
    d.setMonth(d.getMonth() + by);
    const next = toDay(d).slice(0, 7);
    choose(today.startsWith(next) ? today : `${next}-01`);
  };
  const shared = { today, items, extras, dialog, onMove: moveTo };

  return (
    <>
      <header className="step-head">
        <button className="button small" onClick={() => choose(today)}>Today</button>
        <Stepper unit={view} onStep={step}>
          {view === "week"
            ? <h1 className="range-title">{dayRange(first, days[6])}</h1>
            : <h1>{format(firstOfMonth, { month: "long", year: "numeric" })}</h1>}
        </Stepper>
        <button className="button primary push" onClick={() => dialog.add(day)}><Plus size={18} /> Event</button>
      </header>
      <div className="calendar-bar">
        <div className="tabs" role="group" aria-label="Show">
          {(["month", "week"] as View[]).map((v) => (
            <button key={v} aria-pressed={view === v} onClick={() => setView(v)}>{v === "month" ? "Month" : "Week"}</button>
          ))}
        </div>
        {on("bible") && (
          <button className="button small toggle" aria-pressed={readings === "yes"} onClick={() => setReadings(readings === "yes" ? "no" : "yes")}>
            <BookOpen size={15} aria-hidden /> Bible readings
          </button>
        )}
        {allExtras.length > 0 && (
          <button className="button small toggle" aria-pressed={showExtras === "yes"} onClick={() => setShowExtras(showExtras === "yes" ? "no" : "yes")}>
            <ExtraIcon size={15} aria-hidden /> {custom.extraDays.label}
          </button>
        )}
      </div>
      <ErrorText error={found.error ?? move.error} />
      {onIpad && <GoogleTrouble />}
      {view === "month" && <Month {...shared} month={month} days={days} day={day} onDay={setDay} />}
      {view === "week" && (narrow
        ? <WeekList {...shared} days={days} />
        : <WeekGrid {...shared} days={days} onDay={(d) => { choose(d); setView("month"); }} />)}
      <ItemDialog state={dialog} />
    </>
  );
}

type Shared = {
  today: string; items?: CalendarItem[]; extras: ExtraDay[]; days: string[];
  dialog: DialogState; onMove: (item: EventItem, start: string) => void;
};

function useDragging() {
  // A short press-and-hold on touch screens keeps normal scrolling working.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
  );
  const [held, setHeld] = useState<Held | null>(null);
  return { sensors, held, setHeld };
}

function ExtraRow({ extra }: { extra: ExtraDay }) {
  return (
    <li className="item extra-row">
      <i className="dot extra-day"><ExtraIcon size={13} aria-hidden /></i>
      <span><strong>{extra.title}</strong>{extra.detail && <small>{extra.detail}</small>}</span>
    </li>
  );
}

/* ---------- Month ---------- */

function Month({ today, items, extras, dialog, onMove, days, month, day, onDay }: Shared & { month: string; day: string; onDay: (day: string) => void }) {
  const { sensors, held, setHeld } = useDragging();
  const shown = days.slice(0, days[35].startsWith(month) ? 42 : 35);
  const on = (d: string) => (items ?? []).filter((i) => covers(i, d));
  const extrasOn = (d: string) => extras.filter((l) => l.day === d);
  const drop = ({ active, over }: DragEndEvent) => {
    setHeld(null);
    const { item, day: from } = active.data.current as Held;
    if (over) onMove(item, later(item.start, daysBetween(from, String(over.id))));
  };
  return (
    <div className="calendar-layout">
      <DndContext
        sensors={sensors} collisionDetection={pointerWithin}
        onDragStart={({ active }) => setHeld(active.data.current as Held)} onDragCancel={() => setHeld(null)} onDragEnd={drop}
      >
        <div className="month">
          {[6, 0, 1, 2, 3, 4, 5].map((d) => <b key={d}>{WEEKDAYS[d]}</b>)}
          {shown.map((d) => {
            const [found, special] = [on(d), extrasOn(d)];
            const total = found.length + special.length;
            const room = total > 4 ? 3 : 4;
            return (
              <Cell
                key={d} day={d} outside={!d.startsWith(month)} chosen={d === day} isToday={d === today}
                label={`${longDay(d)}, ${total} ${total === 1 ? "item" : "items"}`}
                onChoose={() => onDay(d)} onAdd={() => dialog.add(d)}
              >
                {found.slice(0, room).map((i, n) => <Chip key={n} item={i} day={d} />)}
                {special.slice(0, Math.max(0, room - found.length)).map((l) => (
                  <span key={l.id} className="chip extra-day"><ExtraIcon size={11} aria-hidden /><span>{l.title}</span></span>
                ))}
                {total > 4 && <small>+{total - 3} more</small>}
              </Cell>
            );
          })}
        </div>
        <DragOverlay dropAnimation={null}>
          {held && <span className="chip held"><i className="dot" style={dotColor(held.item)} /><span>{held.item.title}</span></span>}
        </DragOverlay>
      </DndContext>
      <section className="card day-panel">
        <h2>{longDay(day)}</h2>
        {items && !on(day).length && !extrasOn(day).length && <p className="muted">Nothing planned.</p>}
        <ul className="list">
          {on(day).map((i, n) => <ItemRow key={n} item={i} onOpen={dialog.open} />)}
          {extrasOn(day).map((l) => <ExtraRow key={l.id} extra={l} />)}
        </ul>
        <button className="button" onClick={() => dialog.add(day)}><Plus size={16} /> Add to this day</button>
        <Buddy className="corner" night={!on(day).length} />
      </section>
    </div>
  );
}

function Cell(props: {
  day: string; outside: boolean; chosen: boolean; isToday: boolean; label: string;
  onChoose: () => void; onAdd: () => void; children: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: props.day });
  return (
    <button
      ref={setNodeRef} className={`cell${props.outside ? " outside" : ""}${isOver ? " over" : ""}`} aria-label={props.label}
      aria-pressed={props.chosen} aria-current={props.isToday ? "date" : undefined} onClick={props.onChoose} onDoubleClick={props.onAdd}
    >
      <span className="number">{Number(props.day.slice(8))}</span>
      {props.children}
    </button>
  );
}

function Chip({ item, day }: { item: CalendarItem; day: string }) {
  const mine = item.type === "event";
  const { setNodeRef, listeners, isDragging } = useDraggable({
    id: mine ? `${keyOf(item)} ${day}` : `${item.type} ${item.title} ${day}`, data: { item, day }, disabled: !mine,
  });
  return (
    <span
      ref={setNodeRef} {...listeners}
      className={`chip ${item.type}${"done" in item && item.done ? " done" : ""}${isDragging ? " lifted" : ""}`}
    >
      <i className={`dot ${item.type}`} style={dotColor(item)} />
      <span>{item.title}</span>
    </span>
  );
}

/* ---------- Week ---------- */

const HOUR_PX = 48;
const DAY_MINUTES = 24 * 60;
type Block = { item: EventItem; from: number; to: number; lane: number; lanes: number };

/** Longer than a day, or without a time: kept in the row above the hours. */
const inHours = (i: CalendarItem): i is EventItem =>
  i.type === "event" && !i.all_day && Date.parse(`${i.end}Z`) - Date.parse(`${i.start}Z`) < DAY_MINUTES * 60_000;

/** One day's events by the hour, side by side where they overlap. */
function blocksOn(items: CalendarItem[], day: string): Block[] {
  const blocks = items.filter(inHours).flatMap((item): Block[] => {
    const from = item.start.slice(0, 10) < day ? 0 : minuteOf(item.start);
    const to = item.end.slice(0, 10) > day ? DAY_MINUTES : minuteOf(item.end);
    if (!covers(item, day) || (item.start.slice(0, 10) < day && to === 0)) return [];
    const top = Math.min(from, DAY_MINUTES - 30);
    return [{ item, from: top, to: Math.max(to, top + 30), lane: 0, lanes: 1 }]; // never too thin to read or tap
  }).sort((a, b) => a.from - b.from || b.to - a.to);
  let group: Block[] = [];
  let ends = 0;
  const close = () => {
    const lanes = Math.max(0, ...group.map((b) => b.lane)) + 1;
    for (const b of group) b.lanes = lanes;
    group = [];
  };
  for (const b of blocks) {
    if (b.from >= ends) close();
    while (group.some((o) => o.lane === b.lane && o.to > b.from)) b.lane++;
    group.push(b);
    ends = Math.max(group.length === 1 ? 0 : ends, b.to);
  }
  close();
  return blocks;
}

/** The row above the hours stays put while they scroll underneath it, so it is checked first, where it really is. */
const topRowFirst: CollisionDetection = (args) => {
  const at = args.pointerCoordinates;
  const top = at && args.droppableContainers.find((c) => {
    const r = String(c.id).startsWith("top") && c.node.current?.getBoundingClientRect();
    return r && at.x >= r.left && at.x < r.right && at.y >= r.top && at.y < r.bottom;
  });
  return top ? [{ id: top.id }] : pointerWithin(args).filter((h) => !String(h.id).startsWith("top"));
};

function WeekGrid({ today, items = [], extras, dialog, onMove, days, onDay }: Shared & { onDay: (day: string) => void }) {
  const { sensors, held, setHeld } = useDragging();
  const [aim, setAim] = useState("");
  const [now, setNow] = useState(() => new Date());
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current!.scrollTop = 7 * HOUR_PX; }, []);
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);

  /** Where it would land: any day, and on the quarter hour when it has a time. */
  const landing = ({ active, over, delta }: DragMoveEvent | DragOverEvent | DragEndEvent) => {
    if (!over) return null;
    const { item, day: from } = active.data.current as Held;
    const to = over.data.current as { day: string; hours: boolean };
    const start = later(item.start, daysBetween(from, to.day));
    if (!to.hours || !inHours(item)) return start;
    const minute = Math.round((minuteOf(item.start) + (delta.y / HOUR_PX) * 60) / 15) * 15;
    return later(`${start.slice(0, 10)}T00:00`, 0, Math.min(DAY_MINUTES - 15, Math.max(0, minute)));
  };
  const drop = (e: DragEndEvent) => {
    setHeld(null);
    const start = landing(e);
    if (start) onMove((e.active.data.current as Held).item, start);
  };

  return (
    <DndContext
      sensors={sensors} collisionDetection={topRowFirst} autoScroll={!held || inHours(held.item)}
      onDragStart={({ active }) => { const h = active.data.current as Held; setHeld(h); setAim(h.item.start); }}
      // A move is reported before the day under it is worked out, so a change of day needs its own look.
      onDragMove={(e) => setAim(landing(e) ?? "")} onDragOver={(e) => setAim(landing(e) ?? "")} onDragCancel={() => setHeld(null)} onDragEnd={drop}
    >
      <div className="week-box card" ref={box} tabIndex={0} role="group" aria-label="Week by the hour">
        <div className="week-top">
          <div className="week-corner"><Buddy /></div>
          {days.map((d) => (
            <TopDay key={d} day={d}>
              <button className="week-day" aria-current={d === today ? "date" : undefined} aria-label={longDay(d)} onClick={() => onDay(d)}>
                {format(d, { weekday: "short" })} <span className="number">{Number(d.slice(8))}</span>
              </button>
              {items.filter((i) => !inHours(i) && covers(i, d)).map((i, n) => <TopItem key={n} item={i} day={d} onOpen={dialog.open} />)}
              {extras.filter((l) => l.day === d).map((l) => (
                <span key={l.id} className="chip extra-day" title={l.title}><ExtraIcon size={12} aria-hidden /><span>{l.title}</span></span>
              ))}
            </TopDay>
          ))}
        </div>
        <div className="week-hours" style={{ height: 24 * HOUR_PX }}>
          <div aria-hidden>
            {Array.from({ length: 23 }, (_, h) => (
              <small key={h} style={{ top: (h + 1) * HOUR_PX }}>{`${(h + 1) % 12 || 12} ${h + 1 < 12 ? "AM" : "PM"}`}</small>
            ))}
          </div>
          {days.map((d) => (
            <HourColumn key={d} day={d} onAdd={(time) => dialog.add(d, time)}>
              {blocksOn(items, d).map((b) => <EventBlock key={keyOf(b.item)} block={b} day={d} onOpen={dialog.open} />)}
              {d === today && <i className="now-line" style={{ top: ((now.getHours() * 60 + now.getMinutes()) / 60) * HOUR_PX }} aria-hidden />}
            </HourColumn>
          ))}
        </div>
      </div>
      <DragOverlay dropAnimation={null}>
        {held && (
          <div className="event-block held" style={{ background: behindWhite(held.item) }}>
            <strong>{held.item.title}</strong>
            <small>{aim ? `${format(aim, { weekday: "short" })}${held.item.all_day ? "" : ` ${clock(aim)}`}` : "Let go to cancel"}</small>
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}

function TopDay({ day, children }: { day: string; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: `top ${day}`, data: { day, hours: false } });
  return <div ref={setNodeRef} className={isOver ? "over" : ""}>{children}</div>;
}

function TopItem({ item, day, onOpen }: { item: CalendarItem; day: string; onOpen: (item: CalendarItem) => void }) {
  const mine = item.type === "event";
  const { setNodeRef, listeners, isDragging } = useDraggable({
    id: `top ${mine ? keyOf(item) : `${item.type} ${item.title}`} ${day}`, data: { item, day }, disabled: !mine,
  });
  return (
    <button
      ref={setNodeRef} {...listeners} title={item.title} onClick={() => onOpen(item)}
      className={`chip ${item.type}${"done" in item && item.done ? " done" : ""}${isDragging ? " lifted" : ""}`}
    >
      <i className={`dot ${item.type}`} style={dotColor(item)} />
      <span>{item.title}</span>
    </button>
  );
}

function HourColumn({ day, onAdd, children }: { day: string; onAdd: (time: string) => void; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: `hours ${day}`, data: { day, hours: true } });
  return (
    // For a mouse or finger only: the Event button does the same from the keyboard.
    <div
      ref={setNodeRef} className={isOver ? "hours over" : "hours"}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        const half = Math.min(47, Math.max(0, Math.floor((e.clientY - e.currentTarget.getBoundingClientRect().top) / (HOUR_PX / 2))));
        onAdd(`${String(Math.floor(half / 2)).padStart(2, "0")}:${half % 2 ? "30" : "00"}`);
      }}
    >
      {children}
    </div>
  );
}

function EventBlock({ block, day, onOpen }: { block: Block; day: string; onOpen: (item: CalendarItem) => void }) {
  const { item, from, to, lane, lanes } = block;
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: `${keyOf(item)} ${day}`, data: { item, day } });
  return (
    <button
      ref={setNodeRef} {...listeners} className={`event-block${isDragging ? " lifted" : ""}`} onClick={() => onOpen(item)}
      title={`${item.title}, ${clock(item.start)} – ${clock(item.end)}`}
      style={{
        top: (from / 60) * HOUR_PX + 1, height: ((to - from) / 60) * HOUR_PX - 2,
        left: `calc(${(lane / lanes) * 100}% + 2px)`, width: `calc(${100 / lanes}% - 4px)`, background: behindWhite(item),
      }}
    >
      <strong>{item.title}</strong><small>{clock(item.start)}</small>
    </button>
  );
}

/** On a phone seven columns are too thin to read, so the week is a list. */
function WeekList({ today, items = [], extras, dialog, days }: Shared) {
  return (
    <div className="stack week-list">
      {days.map((d) => {
        const [found, special] = [items.filter((i) => covers(i, d)), extras.filter((l) => l.day === d)];
        return (
          <section key={d} className="card" aria-current={d === today ? "date" : undefined}>
            <header className="card-head">
              <h2>{format(d, { weekday: "long" })} <span className="muted">{format(d, { month: "short", day: "numeric" })}</span></h2>
              <button className="icon-button" aria-label={`Add an event on ${longDay(d)}`} onClick={() => dialog.add(d)}><Plus size={18} /></button>
            </header>
            {!found.length && !special.length && <p className="muted">Nothing planned.</p>}
            <ul className="list">
              {found.map((i, n) => <ItemRow key={n} item={i} onOpen={dialog.open} />)}
              {special.map((l) => <ExtraRow key={l.id} extra={l} />)}
            </ul>
          </section>
        );
      })}
      <Buddy className="corner" />
    </div>
  );
}

/* ---------- Event editing ---------- */

export function blank(day: string, time = "09:00"): Occurrence {
  return {
    title: "", notes: "", location: "", color: COLORS[0], all_day: false,
    start: `${day}T${time}`, end: later(`${day}T${time}`, 0, 60).slice(0, 16), remind: null,
  };
}

function EditEvent({ item, onClose }: { item: EventItem; onClose: () => void }) {
  const [scope, setScope] = useState<"once" | "series" | null>(item.repeats ? null : "series");
  const series = useGet<EventRecord & { own_pattern?: boolean }>(
    item.google ? `/google/events/${item.google.id}/series` : `/events/${item.id}`, { enabled: scope === "series" });

  if (scope === null)
    return (
      <Dialog title={item.title} onClose={onClose}>
        <p>This event repeats. What would you like to change?</p>
        <div className="stack">
          <button className="button" onClick={() => setScope("once")}>Only {longDay(item.start)}</button>
          <button className="button" onClick={() => setScope("series")}>Every date</button>
        </div>
      </Dialog>
    );
  if (scope === "once") return <EventForm title="Edit this date" initial={item} once={item} google={item.google} onClose={onClose} />;
  // Wait for a fresh copy: an earlier one may predate the last change.
  if (!series.data || !series.isFetchedAfterMount)
    return <Dialog title={item.title} onClose={onClose}>{series.error ? <ErrorText error={series.error} /> : item.google && <p role="status">Asking Google…</p>}</Dialog>;
  return (
    <EventForm title="Edit event" initial={series.data} series={series.data} google={item.google} ownPattern={series.data.own_pattern} onClose={onClose} />
  );
}

/** A Google event that has to be changed in Google Calendar. */
function LookOnly({ item, why, onClose }: { item: EventItem; why: string; onClose: () => void }) {
  const [first, last] = [longDay(item.start), longDay(item.end)];
  return (
    <Dialog title={item.title} onClose={onClose}>
      <p>{first}{last !== first && ` to ${last}`}{!item.all_day && `, ${clock(item.start)} – ${clock(item.end)}`}</p>
      {item.location && <p>{item.location}</p>}
      {item.notes && <p className="notes-text">{item.notes}</p>}
      <p className="muted">On the Google calendar “{item.google?.calendar}”. {why}</p>
    </Dialog>
  );
}

const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

type Ends = "never" | "date" | "count";

export function EventForm(props: {
  title: string;
  initial: Occurrence;
  series?: EventRecord;
  once?: EventItem;
  google?: EventItem["google"]; // set when this event is on a Google calendar
  ownPattern?: boolean; // it repeats in a way only Google Calendar can change
  onClose: () => void;
  onSaved?: () => void;
}) {
  const { initial, series, once } = props;
  const old = series?.recurrence;
  const [form, setForm] = useState({
    title: initial.title, notes: initial.notes, location: initial.location,
    color: initial.color ?? COLORS[0], all_day: initial.all_day, remind: initial.remind,
  });
  const [startDay, setStartDay] = useState(initial.start.slice(0, 10));
  const [endDay, setEndDay] = useState(initial.end.slice(0, 10));
  const [startTime, setStartTime] = useState(initial.all_day ? "09:00" : initial.start.slice(11, 16));
  const [endTime, setEndTime] = useState(initial.all_day ? "10:00" : initial.end.slice(11, 16));
  const [freq, setFreq] = useState<Recurrence["freq"] | "">(old?.freq ?? "");
  const [interval, setInterval] = useState(old?.interval ?? 1);
  const [weekdays, setWeekdays] = useState(old?.weekdays ?? []);
  const [ends, setEnds] = useState<Ends>(old?.until ? "date" : old?.count ? "count" : "never");
  const [until, setUntil] = useState(old?.until ?? addDays(initial.start, 90));
  const [count, setCount] = useState(old?.count ?? 10);
  const save = useSave(() => { props.onSaved?.(); props.onClose(); });
  const isNew = !series && !once;
  const google = useGet<GoogleStatus>("/google", { enabled: onIpad && isNew });
  const choices = isNew && google.data?.connected ? google.data.calendars.filter((c) => c.editable && c.shown) : [];
  const [usual, setUsual] = useRemembered("new-event-calendar", "");
  const calendar = isNew ? choices.find((c) => c.id === usual) : undefined;
  const [key] = useState(newKey); // pressing Save again after a lost connection can't add it twice
  const atGoogle = !!props.google || !!calendar;

  const set = (changes: Partial<typeof form>) => setForm({ ...form, ...changes });
  const weekday = (toDate(startDay).getDay() + 6) % 7; // 0 = Monday, as the server counts
  const chosen = [...new Set([weekday, ...weekdays])].sort();

  const changeStartDay = (day: string) => {
    if (!day) return;
    // Keep the event the same length when it moves.
    const length = Math.round((toDate(endDay).getTime() - toDate(startDay).getTime()) / 86_400_000);
    setStartDay(day);
    setEndDay(addDays(day, length));
    setWeekdays(weekdays.filter((d) => d !== weekday));
  };

  const submit = () => {
    const body = {
      ...form,
      start: `${startDay}T${form.all_day ? "00:00" : startTime}`,
      end: `${endDay}T${form.all_day ? "00:00" : endTime}`,
    };
    const { color: _, remind: __, ...plain } = body;
    if (once && props.google) return save.mutate({ method: "PUT", path: `/google/events/${props.google.id}`, body: plain });
    if (once)
      return save.mutate({ method: "PUT", path: `/events/${once.id}/occurrences/${once.occurrence}`, body });
    const recurrence = freq
      ? {
          freq,
          interval,
          weekdays: freq === "weekly" ? chosen : [],
          until: ends === "date" ? until : null,
          count: ends === "count" ? count : null,
        }
      : null;
    if (props.google) return save.mutate({ method: "PUT", path: `/google/events/${props.google.id}`, body: { ...plain, recurrence, series: true } });
    if (calendar) return save.mutate({ method: "POST", path: "/google/events", body: { ...plain, recurrence, calendar: calendar.id, key } });
    save.mutate({
      method: series ? "PUT" : "POST",
      path: series ? `/events/${series.id}` : "/events",
      body: { ...body, recurrence },
    });
  };

  const remove = () => save.mutate({
    method: "DELETE", path: once ? `/events/${once.id}/occurrences/${once.occurrence}` : `/events/${series!.id}`,
  });

  const unit = { daily: "day", weekly: "week", monthly: "month", yearly: "year" };
  return (
    <Dialog title={props.title} onClose={props.onClose}>
      <Form
        submit="Save"
        busy={save.isPending}
        error={save.error}
        onSubmit={submit}
        extra={
          (series || once) && (
            <DeleteButton
              label={once ? "Remove this date" : "Delete"}
              busy={save.isPending}
              onDelete={() => {
                if (!props.google) return remove();
                const what = series?.recurrence || props.ownPattern ? `every date of “${initial.title}”` : `“${initial.title}”${once ? " on this date" : ""}`;
                if (window.confirm(`Delete ${what} from Google Calendar? It will be gone from your other devices too.`))
                  save.mutate({ method: "DELETE", path: `/google/events/${props.google.id}?which=${once ? "once" : "series"}` });
              }}
            />
          )
        }
      >
        <Field label="Title">
          <input required autoFocus maxLength={200} value={form.title} onChange={(e) => set({ title: e.target.value })} />
        </Field>
        {choices.length > 0 && (
          <Field label="Calendar" hint={calendar ? "Saved to Google Calendar, so it shows on your other devices too." : "Stays on this iPad."}>
            <select value={calendar?.id ?? ""} onChange={(e) => setUsual(e.target.value)}>
              <option value="">This board only</option>
              {choices.map((c) => <option key={c.id} value={c.id}>Google: {c.name}</option>)}
            </select>
          </Field>
        )}
        <label className="row">
          <Check label="All day" checked={form.all_day} onChange={() => set({ all_day: !form.all_day, remind: form.remind === null ? null : form.all_day ? 30 : MORNING_OF })} /> All day
        </label>
        <div className="pair">
          <Field label="Starts">
            <input type="date" required value={startDay} onChange={(e) => changeStartDay(e.target.value)} />
          </Field>
          {!form.all_day && (
            <Field label="At">
              <input type="time" required value={startTime} onChange={(e) => setStartTime(e.target.value)} />
            </Field>
          )}
        </div>
        <div className="pair">
          <Field label="Ends">
            <input type="date" required min={startDay} value={endDay} onChange={(e) => setEndDay(e.target.value)} />
          </Field>
          {!form.all_day && (
            <Field label="At">
              <input type="time" required value={endTime} onChange={(e) => setEndTime(e.target.value)} />
            </Field>
          )}
        </div>
        {props.ownPattern && <p className="muted">It repeats on a pattern of its own. To change which days, use Google Calendar.</p>}
        {!once && !props.ownPattern && (
          <>
            <div className="pair">
              <Field
                label="Repeats"
                hint={freq === "monthly" && Number(startDay.slice(8)) > 28
                  ? `Months without a ${Number(startDay.slice(8))}${ordinal(Number(startDay.slice(8)))} are skipped.` : undefined}
              >
                <select value={freq} onChange={(e) => setFreq(e.target.value as Recurrence["freq"] | "")}>
                  <option value="">Never</option>
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                  <option value="yearly">Yearly</option>
                </select>
              </Field>
              {freq && (
                <Field label={`Every … ${unit[freq]}${interval === 1 ? "" : "s"}`}>
                  <input
                    type="number" required min={1} max={99} value={interval || ""}
                    onChange={(e) => setInterval(Number(e.target.value))}
                  />
                </Field>
              )}
            </div>
            {freq === "weekly" && (
              <div className="row wrap" role="group" aria-label="On these days">
                {[6, 0, 1, 2, 3, 4, 5].map((d) => (
                  <button
                    key={d} type="button" className="bubble" aria-pressed={chosen.includes(d)} disabled={d === weekday}
                    onClick={() => setWeekdays(chosen.includes(d) ? chosen.filter((x) => x !== d) : [...chosen, d])}
                  >
                    {WEEKDAYS[d]}
                  </button>
                ))}
              </div>
            )}
            {freq && (
              <div className="pair">
                <Field label="Stops">
                  <select value={ends} onChange={(e) => setEnds(e.target.value as Ends)}>
                    <option value="never">Never</option>
                    <option value="date">On a date</option>
                    <option value="count">After a number of times</option>
                  </select>
                </Field>
                {ends === "date" && (
                  <Field label="Last day">
                    <input type="date" required min={startDay} value={until} onChange={(e) => setUntil(e.target.value)} />
                  </Field>
                )}
                {ends === "count" && (
                  <Field label="Times">
                    <input
                      type="number" required min={1} max={1000} value={count || ""}
                      onChange={(e) => setCount(Number(e.target.value))}
                    />
                  </Field>
                )}
              </div>
            )}
          </>
        )}
        {!atGoogle && <Field label="Remind me">
          <select value={form.remind ?? ""} onChange={(e) => set({ remind: e.target.value === "" ? null : Number(e.target.value) })}>
            <option value="">No reminder</option>
            {(form.all_day ? DAY_REMINDERS : TIMED_REMINDERS).map(([minutes, words]) => <option key={minutes} value={minutes}>{words}</option>)}
          </select>
        </Field>}
        <Field label="Where">
          <input value={form.location} onChange={(e) => set({ location: e.target.value })} />
        </Field>
        <Field label="Notes">
          <textarea rows={2} value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
        </Field>
        {atGoogle ? <p className="muted">Google Calendar takes care of its reminder and color{props.google && `. This is on “${props.google.calendar}”`}.</p> : <fieldset className="colors">
          <legend>Color</legend>
          {(COLORS.includes(initial.color ?? COLORS[0]) ? COLORS : [initial.color!, ...COLORS]).map((c, i) => (
            <input
              key={c} type="radio" name="color" aria-label={`Color ${i + 1}`} style={{ background: c }}
              checked={form.color === c} onChange={() => set({ color: c })}
            />
          ))}
        </fieldset>}
      </Form>
    </Dialog>
  );
}

const ordinal = (n: number) => (n === 31 ? "st" : "th");
