import { Bird, CloudSun, Plus, Shovel } from "lucide-react";
import { type Settings, useGet, useSave } from "./api";
import { format } from "./dates";
import { gardenTips } from "./gardenTips";
import { say } from "./toast";
import { ErrorText } from "./ui";
import { useWeather } from "./Weather";

const icons = { weather: { icon: CloudSun, label: "Weather" }, garden: { icon: Shovel, label: "Garden" }, birds: { icon: Bird, label: "Birds" } };

/** What to do outside this week, for the town that Weather shows first. */
export function GardenCard() {
  const settings = useGet<Settings>("/settings").data;
  const wanted = !!settings && !settings.hidden.includes("weather");
  const weather = useWeather(wanted).data;
  const save = useSave();
  if (!settings || (wanted && !weather)) return null;
  const place = (wanted && weather?.places[0]) || null;
  const canAdd = !settings.hidden.includes("daily") || !settings.hidden.includes("planner");
  return (
    <section className="card garden-card">
      <h2>{format(settings.today, { month: "long" })} in the garden</h2>
      {!place && wanted && weather?.enabled && <p className="muted"><a href="#weather">Choose your town</a> for tips that fit where you live.</p>}
      <ul className="list">
        {gardenTips(settings.today, place).map(({ kind, text, news }) => {
          const { icon: Icon, label } = icons[kind];
          return (
            <li key={kind}>
              <Icon size={22} role="img" aria-label={label} />
              <span>{text}</span>
              {canAdd && !news && (
                <button type="button" className="icon-button" aria-label={`Add to my to-dos: ${text}`} title="Add to my to-dos" disabled={save.isPending}
                  onClick={() => save.mutate({ method: "POST", path: "/todos", body: { title: text, due: settings.today } }, { onSuccess: () => say("Added to today's to-dos") })}><Plus size={18} /></button>
              )}
            </li>
          );
        })}
      </ul>
      {place && <small>For {place.name}</small>}
      <ErrorText error={save.error} />
    </section>
  );
}
