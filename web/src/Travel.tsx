import { useQueries } from "@tanstack/react-query";
import { ArrowUp, Car, Luggage, MapPin, Pencil, Plane, Play, Plus, X } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  api, type Airport, ApiError, type Drive, type Flight, type Live, type Place, type Status, type Town, type TravelMap, type Trip, useGet, useSave,
} from "./api";
import { addDays, clock, dayRange, shortDay, toDate } from "./dates";
import { Globe } from "./Globe";
import { VisitedGlobe } from "./VisitedGlobe";
import { countryName, SearchField, TownField, townArea } from "./Towns";
import { Buddy } from "./Buddy";
import { Choice, DeleteButton, Dialog, ErrorText, Field, Form } from "./ui";

const HOUR = 3_600_000;
const miles = (km: number) => Math.round(km * 0.621371).toLocaleString();

type Editing =
  | { kind: "trip"; trip?: Trip }
  | { kind: "flight"; flight?: Flight; trip?: Trip; day?: string }
  | { kind: "drive"; drive?: Drive; trip?: Trip }
  | { kind: "place"; place?: Place; trip?: Trip }
  | { kind: "choose" };

/** Flights close enough to now that the server will look for the plane. */
function useLive(routes: Flight[]): Live[] {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const near = routes.filter(
    (f) => now > Date.parse(f.departs_utc) - HOUR && now < Date.parse(f.arrives_utc) + 6 * HOUR,
  );
  const results = useQueries({
    queries: near.map((f) => ({
      queryKey: [`/travel/flights/${f.id}/live`],
      queryFn: () => api<Live>("GET", `/travel/flights/${f.id}/live`),
      refetchInterval: 30_000,
    })),
  });
  return results.flatMap((r) => r.data ?? []);
}

export default function TravelPage({ today }: { today: string }) {
  const map = useGet<TravelMap>("/travel/map");
  const trips = useGet<Trip[]>("/travel/trips");
  const live = useLive(map.data?.routes ?? []);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [shown, setShown] = useState<string>(); // what the globe is playing
  const [view, setView] = useState<"trips" | "map">("trips");
  const [playing, setPlaying] = useState<number | null>(null); // a trip the globe is playing by itself
  const world = useRef<HTMLElement>(null);
  const only = useMemo(() => {
    const legs = playing === null || !map.data ? [] : [
      ...map.data.routes.filter((f) => f.trip_id === playing).map((f) => `f${f.id}`),
      ...map.data.drives.filter((d) => d.trip_id === playing).map((d) => `d${d.id}`),
    ];
    return legs.length ? legs : undefined;
  }, [playing, map.data]);
  const play = (trip: Trip) => {
    setPlaying(trip.id);
    world.current?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  if (!map.data || !trips.data) return <ErrorText error={map.error ?? trips.error} />;

  const { routes, drives, places, next_trip: next, totals, countries } = map.data;
  const card = (trip: Trip) => (
    <TripCard
      key={trip.id} trip={trip} onEdit={setEditing} onPlay={play} playing={!!only && playing === trip.id}
      flights={routes.filter((f) => f.trip_id === trip.id)} places={places.filter((p) => p.trip_id === trip.id)}
      drives={drives.filter((d) => d.trip_id === trip.id)}
    />
  );
  const ahead = trips.data.filter((t) => t.status !== "past");
  const past = trips.data.filter((t) => t.status === "past").reverse();
  const loose = { flights: routes.filter((f) => !f.trip_id), places: places.filter((p) => !p.trip_id) };
  const outings = outingsOf(map.data, trips.data);
  const showing = outings.find((o) => o.key === shown);
  // Trips count too, even before any flight or drive has been added to them.
  const soonest = [
    ...(next ? [{ key: "", title: next.name, first: next.start_date, last: next.end_date, status: "planned" as Status }] : []),
    ...outings.filter((o) => o.status === "planned" && o.first >= today),
  ].sort((a, b) => a.first.localeCompare(b.first))[0] as Outing | undefined;
  const been = Object.keys(countries).filter((c) => countries[c] === "been").map(countryName).sort();

  return (
    <>
      <header className="page-head">
        <h1>Travel</h1>
        <div className="tabs">
          <button aria-pressed={view === "trips"} onClick={() => setView("trips")}>Trips</button>
          <button aria-pressed={view === "map"} onClick={() => setView("map")}>My map</button>
        </div>
        <button className="button primary push" aria-haspopup="dialog" onClick={() => setEditing({ kind: "choose" })}><Plus size={18} /> Add travel</button>
      </header>
      {view === "map" && <VisitedGlobe map={map.data} onPin={() => setEditing({ kind: "place" })} />}
      {view === "trips" && <><section className="world" ref={world}>
        <Globe map={map.data} live={live} onShow={setShown} only={only} onAll={() => setPlaying(null)} />
        <div className="world-side">
          {live.map((l) => <LiveCard key={l.flight_id} live={l} flight={routes.find((f) => f.id === l.flight_id)} />)}
          {showing ? <Showing outing={showing} today={today} /> : !soonest && (
            <div>
              <h2>Where to next?</h2>
              <p>Add a flight or a road trip to see it on the globe.</p>
            </div>
          )}
          <div className="crew">
            {soonest && (
              <div className="next-up">
                <small>Next up</small>
                <p><strong>{soonest.trip ?? soonest.title}</strong> · {inDays(daysFrom(today, soonest.first))}</p>
                <small>{dayRange(soonest.first, soonest.last)}</small>
              </div>
            )}
            <Buddy outfit="shades" />
          </div>
          <dl className="totals">
            <div><dd>{totals.countries_been}</dd><dt>{totals.countries_been === 1 ? "country" : "countries"}</dt></div>
            {totals.miles_driven > 0 && <div><dd>{totals.miles_driven.toLocaleString()}</dd><dt>miles driven</dt></div>}
            <div><dd>{totals.flights_taken}</dd><dt>{totals.flights_taken === 1 ? "flight" : "flights"}</dt></div>
            <div><dd>{miles(totals.km_flown)}</dd><dt>miles flown</dt></div>
          </dl>
          {been.length > 0 && <p className="been-list">{been.join(", ")}</p>}
        </div>
      </section>
      <div className="trips">{ahead.map(card)}</div>
      {(loose.flights.length > 0 || loose.places.length > 0) && (
        <section className="card">
          <h2>Other flights and places</h2>
          <Stops {...loose} drives={[]} onEdit={setEditing} />
        </section>
      )}
      {past.length > 0 && <h2>Past trips</h2>}
      <div className="trips">{past.map(card)}</div></>}

      {editing?.kind === "choose" && (
        <Dialog title="Add travel" onClose={() => setEditing(null)}>
          <div className="more-links">
            <button onClick={() => setEditing({ kind: "trip" })}><Luggage size={22} aria-hidden /><span>Trip<small>Dates and notes, with flights, drives and places inside</small></span></button>
            <button onClick={() => setEditing({ kind: "flight" })}><Plane size={22} aria-hidden /><span>Flight<small>Shows on the globe, and live on the day</small></span></button>
            <button onClick={() => setEditing({ kind: "drive" })}><Car size={22} aria-hidden /><span>Road trip<small>With all its stops</small></span></button>
            <button onClick={() => setEditing({ kind: "place" })}><MapPin size={22} aria-hidden /><span>Place<small>Somewhere you've been or want to go</small></span></button>
          </div>
        </Dialog>
      )}
      {editing?.kind === "trip" && <TripForm trip={editing.trip} today={today} onClose={() => setEditing(null)} />}
      {editing?.kind === "flight" && (
        <FlightForm flight={editing.flight} trip={editing.trip} day={editing.day} trips={trips.data} today={today} onClose={() => setEditing(null)} />
      )}
      {editing?.kind === "drive" && (
        <DriveForm drive={editing.drive} trip={editing.trip} trips={trips.data} today={today} onClose={() => setEditing(null)} />
      )}
      {editing?.kind === "place" && (
        <PlaceForm place={editing.place} trip={editing.trip} trips={trips.data} onClose={() => setEditing(null)} />
      )}
    </>
  );
}

type Outing = { key: string; title: string; trip?: string; first: string; last: string; status: Status; departs?: string; flight?: Flight };

/** Each flight and drive the globe plays, under the same keys the globe uses. */
function outingsOf(map: TravelMap, trips: Trip[]): Outing[] {
  const tripName = (id: number | null) => trips.find((t) => t.id === id)?.name;
  return [
    ...map.routes.map((f) => ({
      key: `f${f.id}`, title: `${f.origin.city} to ${f.destination.city}`, trip: tripName(f.trip_id),
      first: f.departs_local.slice(0, 10), last: f.arrives_local.slice(0, 10), status: f.status, departs: f.departs_utc, flight: f,
    })),
    ...map.drives.map((d) => ({
      key: `d${d.id}`, title: d.stops.map((s) => s.name).join(" to "), trip: tripName(d.trip_id),
      first: d.first_day, last: d.last_day, status: d.status,
    })),
  ];
}

const daysFrom = (today: string, day: string) => Math.round((toDate(day).getTime() - toDate(today).getTime()) / (24 * HOUR));
const inDays = (n: number) => (n <= 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`);

function Showing({ outing, today }: { outing: Outing; today: string }) {
  const days = daysFrom(today, outing.first);
  return (
    <div className="showing">
      <h2>{outing.trip ?? outing.title}</h2>
      {outing.trip && <p>{outing.title}</p>}
      {outing.status === "been"
        ? <p className="countdown"><span><b>Been</b></span></p>
        : days < 0 || (days === 0 && !outing.departs)
          ? <p className="countdown"><span><b>Now</b></span></p>
          : <Countdown days={days} departs={outing.departs} />}
      <p>{dayRange(outing.first, outing.last)}{outing.status === "been" && `, ${outing.last.slice(0, 4)}`}</p>
    </div>
  );
}

function Countdown({ days, departs }: { days: number; departs?: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(timer);
  }, []);
  const left = departs ? Date.parse(departs) - now : 0;
  const parts: [number, string][] =
    left > 0
      ? [[Math.floor(left / (24 * HOUR)), "days"], [Math.floor(left / HOUR) % 24, "hours"], [Math.floor(left / 60_000) % 60, "min"]]
      : [[Math.max(0, days), days === 1 ? "day" : "days"]];
  return (
    <p className="countdown">{parts.map(([n, unit]) => <span key={unit}><b>{n}</b>{unit}</span>)}</p>
  );
}

function LiveCard({ live, flight }: { live: Live; flight?: Flight }) {
  if (!flight) return null;
  const state = { scheduled: "Not departed yet", en_route: "In the air", landed: "Landed" }[live.phase];
  const p = live.position;
  return (
    <div className="live">
      <p>
        <strong>{flight.flight_number ?? "Flight"} to {flight.destination.city}</strong>
        <span className={`tag ${live.tracking}`}>
          {live.tracking === "live" ? "Live" : live.tracking === "estimated" ? "Estimated" : state}
        </span>
      </p>
      <progress max={1} value={live.progress} aria-label="Distance covered" />
      <p className="ends"><span>{flight.origin.code}</span><span>{live.tracking !== "none" && state}</span><span>{flight.destination.code}</span></p>
      {live.tracking === "live" && p && (
        <p>
          {[p.altitude_ft ? `${p.altitude_ft.toLocaleString()} ft` : null, p.speed_kt ? `${Math.round(p.speed_kt * 1.15078)} mph` : null]
            .filter(Boolean).join(" · ")}
        </p>
      )}
      {live.message && <small>{live.message}{live.tracking === "estimated" && ". Position is worked out from the schedule."}</small>}
      {live.attribution && <small>{live.attribution}</small>}
    </div>
  );
}

function TripCard(props: {
  trip: Trip; flights: Flight[]; drives: Drive[]; places: Place[]; playing: boolean;
  onEdit: (e: Editing) => void; onPlay: (trip: Trip) => void;
}) {
  const { trip } = props;
  return (
    <section className={props.playing ? "card playing" : "card"}>
      <header className="card-head">
        <div className="grow">
          <h2>{trip.name}</h2>
          <p className="muted">
            {dayRange(trip.start_date, trip.end_date)}
            {trip.status === "current" ? " · Happening now" : trip.status === "upcoming" ? ` · In ${trip.days_until} day${trip.days_until === 1 ? "" : "s"}` : ""}
          </p>
        </div>
        <button className="icon-button" aria-label={`Edit ${trip.name}`} onClick={() => props.onEdit({ kind: "trip", trip })}>
          <Pencil size={17} />
        </button>
      </header>
      {trip.notes && <p className="notes-text">{trip.notes}</p>}
      <Stops flights={props.flights} drives={props.drives} places={props.places} onEdit={props.onEdit} />
      {props.flights.length + props.drives.length > 0 && (
        <button className="button" aria-label={`Play ${trip.name} on the globe`} aria-pressed={props.playing} onClick={() => props.onPlay(trip)}>
          <Play size={16} aria-hidden /> {props.playing ? "Playing on the globe" : "Play on the globe"}
        </button>
      )}
      <div className="row wrap">
        <button className="button small" onClick={() => props.onEdit({ kind: "flight", trip, day: props.flights.length ? trip.end_date : trip.start_date })}><Plus size={15} /> Flight</button>
        <button className="button small" onClick={() => props.onEdit({ kind: "drive", trip })}><Plus size={15} /> Drive</button>
        <button className="button small" onClick={() => props.onEdit({ kind: "place", trip })}><Plus size={15} /> Place</button>
      </div>
    </section>
  );
}

function Stops(props: { flights: Flight[]; drives: Drive[]; places: Place[]; onEdit: (e: Editing) => void }) {
  return (
    <ul className="list">
      {props.flights.map((flight) => (
        <li key={`f${flight.id}`}>
          <button className="item" onClick={() => props.onEdit({ kind: "flight", flight })}>
            <i className="dot flight"><Plane size={13} aria-hidden /></i>
            <span>
              <strong>{flight.origin.city} to {flight.destination.city}</strong>
              <small>
                {[flight.flight_number, shortDay(flight.departs_local),
                  `${clock(flight.departs_local)} ${flight.origin.code} – ${clock(flight.arrives_local)} ${flight.destination.code}`,
                ].filter(Boolean).join(" · ")}
              </small>
            </span>
          </button>
        </li>
      ))}
      {props.drives.map((drive) => (
        <li key={`d${drive.id}`}>
          <button className="item" onClick={() => props.onEdit({ kind: "drive", drive })}>
            <i className="dot drive"><Car size={13} aria-hidden /></i>
            <span>
              <strong>{drive.stops.map((s) => s.name).join(" → ")}</strong>
              <small>{dayRange(drive.first_day, drive.last_day)} · {drive.miles ? "" : "about "}{drive.about_miles.toLocaleString()} miles</small>
              {drive.notes && <small>{drive.notes}</small>}
            </span>
          </button>
        </li>
      ))}
      {props.places.map((place) => (
        <li key={`p${place.id}`}>
          <button className="item" onClick={() => props.onEdit({ kind: "place", place })}>
            <i className="dot trip"><MapPin size={13} aria-hidden /></i>
            <span>
              <strong>{place.name}</strong>
              <small>{countryName(place.country)} · {place.status === "been" ? "Been" : "Planned"}</small>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/* ---------- Forms ---------- */

export function TripForm({ trip, today, onClose, onSaved }: { trip?: Trip; today: string; onClose: () => void; onSaved?: () => void }) {
  const [form, setForm] = useState({
    name: trip?.name ?? "", notes: trip?.notes ?? "",
    start_date: trip?.start_date ?? addDays(today, 30), end_date: trip?.end_date ?? addDays(today, 37),
  });
  const save = useSave(() => { onSaved?.(); onClose(); });
  const path = trip ? `/travel/trips/${trip.id}` : "/travel/trips";
  return (
    <Dialog title={trip ? "Edit trip" : "New trip"} onClose={onClose}>
      <Form
        submit="Save" busy={save.isPending} error={save.error}
        onSubmit={() => save.mutate({ method: trip ? "PUT" : "POST", path, body: form })}
        extra={trip && (
          <DeleteButton busy={save.isPending} onDelete={() => save.mutate({ method: "DELETE", path })} />
        )}
      >
        <Field label="Name">
          <input required autoFocus maxLength={200} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <div className="pair">
          <Field label="First day">
            <input
              type="date" required value={form.start_date}
              onChange={(e) => {
                const start = e.target.value;
                setForm({ ...form, start_date: start, end_date: form.end_date < start ? start : form.end_date });
              }}
            />
          </Field>
          <Field label="Last day">
            <input type="date" required min={form.start_date} value={form.end_date} onChange={(e) => setForm({ ...form, end_date: e.target.value })} />
          </Field>
        </div>
        <Field label="Notes"><textarea rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
      </Form>
    </Dialog>
  );
}

function TripSelect(props: { trips: Trip[]; value: number | null; onChange: (id: number | null) => void }) {
  return (
    <Field label="Part of trip">
      <select value={props.value ?? ""} onChange={(e) => props.onChange(e.target.value ? Number(e.target.value) : null)}>
        <option value="">None</option>
        {props.trips.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
    </Field>
  );
}

function AirportField(props: { label: string; value: Airport | null; autoFocus?: boolean; onChange: (a: Airport | null) => void }) {
  if (props.value)
    return (
      <div className="field">
        <span>{props.label}</span>
        <button type="button" className="button picked" onClick={() => props.onChange(null)}>
          <b>{props.value.code}</b> {props.value.city} <small>Change</small>
        </button>
      </div>
    );
  return (
    <SearchField<Airport>
      label={props.label} path="/travel/airports" placeholder="City or airport code" required autoFocus={props.autoFocus}
      none="No airport found. Try a nearby city." onPick={props.onChange}
      row={(a) => <><b>{a.code}</b> {a.city}<small>{a.name}, {countryName(a.country)}</small></>}
    />
  );
}

function DriveForm(props: { drive?: Drive; trip?: Trip; trips: Trip[]; today: string; onClose: () => void }) {
  const { drive, trip } = props;
  const [stops, setStops] = useState<Town[]>(drive?.stops ?? []);
  const [tripId, setTripId] = useState(drive?.trip_id ?? trip?.id ?? null);
  const [form, setForm] = useState({
    new_trip: "", miles: drive?.miles?.toString() ?? "", notes: drive?.notes ?? "",
    first_day: drive?.first_day ?? trip?.start_date ?? props.today,
    last_day: drive?.last_day ?? trip?.end_date ?? props.today,
  });
  const save = useSave(props.onClose);
  const path = drive ? `/travel/drives/${drive.id}` : "/travel/drives";
  const [start, end] = [stops[0], stops[stops.length - 1]];
  const roundTrip = stops.length > 1 && (start.lat !== end.lat || start.lon !== end.lon);
  const moveUp = (i: number) => setStops(stops.map((s, n) => (n === i - 1 ? stops[i] : n === i ? stops[i - 1] : s)));
  return (
    <Dialog title={drive ? "Edit drive" : trip ? "New drive" : "New road trip"} onClose={props.onClose}>
      <Form
        submit="Save" busy={save.isPending || stops.length < 2} error={save.error}
        onSubmit={() =>
          save.mutate({
            method: drive ? "PUT" : "POST", path,
            body: {
              first_day: form.first_day, last_day: form.last_day, notes: form.notes, stops,
              miles: form.miles ? Number(form.miles) : null,
              ...(tripId === null ? { new_trip: form.new_trip } : { trip_id: tripId }),
            },
          })
        }
        extra={drive && (
          <DeleteButton busy={save.isPending} onDelete={() => save.mutate({ method: "DELETE", path })} />
        )}
      >
        {!trip && !drive && props.trips.length > 0 && (
          <Field label="Part of trip">
            <select value={tripId ?? ""} onChange={(e) => setTripId(e.target.value ? Number(e.target.value) : null)}>
              <option value="">A new trip</option>
              {props.trips.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </Field>
        )}
        {tripId === null && (
          <Field label="Name">
            <input required autoFocus maxLength={200} placeholder="Smoky Mountains" value={form.new_trip} onChange={(e) => setForm({ ...form, new_trip: e.target.value })} />
          </Field>
        )}
        {stops.length > 0 && (
          <ol className="stops" aria-label="Stops">
            {stops.map((s, i) => (
              <li key={i}>
                <b>{i + 1}</b>
                <span>{s.name} <small>{townArea(s)}</small></span>
                {i > 0 && <button type="button" className="icon-button" aria-label={`Move ${s.name} up`} onClick={() => moveUp(i)}><ArrowUp size={16} /></button>}
                <button type="button" className="icon-button" aria-label={`Remove ${s.name}`} onClick={() => setStops(stops.filter((_, n) => n !== i))}><X size={16} /></button>
              </li>
            ))}
          </ol>
        )}
        {stops.length < 40 && (
          <TownField
            label={["Starting from", "First stop"][stops.length] ?? "Next stop"} autoFocus={tripId !== null && !drive}
            onPick={(town) => setStops([...stops, town])}
          />
        )}
        {roundTrip && stops.length < 40 && (
          <div><button type="button" className="button small" onClick={() => setStops([...stops, start])}>Drive back to {start.name}</button></div>
        )}
        <div className="pair">
          <Field label="First day">
            <input
              type="date" required value={form.first_day}
              onChange={(e) => {
                const first = e.target.value;
                setForm({ ...form, first_day: first, last_day: form.last_day < first ? first : form.last_day });
              }}
            />
          </Field>
          <Field label="Last day">
            <input type="date" required min={form.first_day} value={form.last_day} onChange={(e) => setForm({ ...form, last_day: e.target.value })} />
          </Field>
        </div>
        <Field label="Miles (optional)" hint="Left blank, the board estimates it.">
          <input type="number" min={1} max={100000} step={1} value={form.miles} onChange={(e) => setForm({ ...form, miles: e.target.value })} />
        </Field>
        <Field label="Notes"><input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
      </Form>
    </Dialog>
  );
}

function FlightForm(props: { flight?: Flight; trip?: Trip; day?: string; trips: Trip[]; today: string; onClose: () => void }) {
  const { flight, trip } = props;
  const day = props.day ?? trip?.start_date ?? props.today;
  const [origin, setOrigin] = useState(flight?.origin ?? null);
  const [destination, setDestination] = useState(flight?.destination ?? null);
  const [form, setForm] = useState({
    trip_id: flight?.trip_id ?? trip?.id ?? null,
    flight_number: flight?.flight_number ?? "",
    departs_local: flight?.departs_local.slice(0, 16) ?? `${day}T09:00`,
    arrives_local: flight?.arrives_local.slice(0, 16) ?? `${day}T12:00`,
    notes: flight?.notes ?? "",
  });
  const save = useSave(props.onClose);
  const path = flight ? `/travel/flights/${flight.id}` : "/travel/flights";
  const missing = !origin || !destination;
  return (
    <Dialog title={flight ? "Edit flight" : "New flight"} onClose={props.onClose}>
      <Form
        submit="Save" busy={save.isPending} error={save.error}
        onSubmit={() =>
          missing ||
          save.mutate({
            method: flight ? "PUT" : "POST", path,
            body: { ...form, flight_number: form.flight_number.trim() || null, origin: origin.code, destination: destination.code },
          })
        }
        extra={flight && (
          <DeleteButton busy={save.isPending} onDelete={() => save.mutate({ method: "DELETE", path })} />
        )}
      >
        <AirportField label="From" value={origin} autoFocus={!flight} onChange={setOrigin} />
        <AirportField label="To" value={destination} onChange={setDestination} />
        <Field label={`Departs${origin ? `, ${origin.city} time` : ""}`}>
          <input
            type="datetime-local" required value={form.departs_local}
            onChange={(e) => {
              const departs = e.target.value;
              // Moving the flight to another day moves its arrival too.
              const moved = departs.slice(0, 10) !== form.departs_local.slice(0, 10) && departs;
              const nights = Math.round((Date.parse(form.arrives_local.slice(0, 10)) - Date.parse(form.departs_local.slice(0, 10))) / (24 * HOUR));
              const arrives = moved && Number.isFinite(nights)
                ? `${addDays(departs, nights)}${form.arrives_local.slice(10)}` : form.arrives_local;
              setForm({ ...form, departs_local: departs, arrives_local: arrives });
            }}
          />
        </Field>
        <Field label={`Arrives${destination ? `, ${destination.city} time` : ""}`} hint="Use the times on the ticket.">
          <input type="datetime-local" required value={form.arrives_local} onChange={(e) => setForm({ ...form, arrives_local: e.target.value })} />
        </Field>
        <div className="pair">
          <Field label="Flight number" hint="Needed to follow it live">
            <input
              placeholder="UA 123" pattern="\s*[A-Za-z0-9]{2}[\s\-]*[0-9]{1,4}\s*" title="Two characters and a number, like UA 123"
              value={form.flight_number} onChange={(e) => setForm({ ...form, flight_number: e.target.value })}
            />
          </Field>
          <TripSelect trips={props.trips} value={form.trip_id} onChange={(trip_id) => setForm({ ...form, trip_id })} />
        </div>
        <Field label="Notes"><input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
      </Form>
    </Dialog>
  );
}

function PlaceForm(props: { place?: Place; trip?: Trip; trips: Trip[]; onClose: () => void }) {
  const { place } = props;
  const [spot, setSpot] = useState(place ? { country: place.country, lat: place.lat, lon: place.lon } : null);
  const [name, setName] = useState(place?.name ?? "");
  const [tripId, setTripId] = useState(place?.trip_id ?? props.trip?.id ?? null);
  const [status, setStatus] = useState<Status>(place?.status ?? "been");
  const save = useSave(props.onClose);
  const path = place ? `/travel/places/${place.id}` : "/travel/places";
  const choose = (t: Town) => {
    setSpot({ country: t.country, lat: t.lat, lon: t.lon });
    if (!name) setName(t.name);
  };
  const body: ReactNode = spot && (
    <>
      <Field label="Name" hint={`Pinned in ${countryName(spot.country)}`}>
        <input required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <TripSelect trips={props.trips} value={tripId} onChange={setTripId} />
      {tripId === null && (
        <Choice<Status>
          legend="Have you been?" value={status} onChange={setStatus}
          options={[{ value: "been", label: "Been there" }, { value: "planned", label: "Want to go" }]}
        />
      )}
    </>
  );
  return (
    <Dialog title={place ? "Edit place" : "New place"} onClose={props.onClose}>
      <Form
        submit="Save" busy={save.isPending || !spot} error={save.error as ApiError | null}
        onSubmit={() =>
          spot && save.mutate({
            method: place ? "PUT" : "POST", path,
            body: { ...spot, name, trip_id: tripId, status: tripId === null ? status : null },
          })
        }
        extra={place && (
          <DeleteButton busy={save.isPending} onDelete={() => save.mutate({ method: "DELETE", path })} />
        )}
      >
        {!spot && (
          <>
            <TownField label="Town" autoFocus onPick={choose} />
            <p className="muted">This sets the pin. You can name the place anything on the next step.</p>
          </>
        )}
        {body}
      </Form>
    </Dialog>
  );
}
