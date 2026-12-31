import { Bird, Plus, Shovel } from "lucide-react";
import { type Settings, useGet, useSave } from "./api";
import { format } from "./dates";
import { say } from "./toast";
import { ErrorText } from "./ui";

/** One thing for the garden and one for the birds, for each month. For places with four seasons; no zone is looked up. */
const MONTHS: [garden: string, birds: string][] = [
  ["Look through seed catalogs and sketch this year's beds", "Keep fresh water out. In a freeze it's as welcome as food"],
  ["Prune shrubs that bloom in summer, before they bud", "Clean out the birdhouses before the first visitors look around"],
  ["Start tomatoes and peppers indoors, 6 to 8 weeks before the last frost", "Clean the hummingbird feeders and get them ready"],
  ["Sow peas, lettuce and spinach while it's cool", "Fill the hummingbird feeders: 1 part sugar, 4 parts water, no dye"],
  ["Plant tomatoes and basil once nights stay above 50°", "Cardinals are nesting, so check shrubs for nests before trimming"],
  ["Mulch the beds, and water deeply in the early morning", "See a fledgling on the ground? A parent is usually close by"],
  ["Cut spent flowers to keep the zinnias and coneflowers blooming", "Change the birdbath water every couple of days"],
  ["Sow lettuce, kale and carrots for fall", "Leave some coneflower seed heads for the goldfinches"],
  ["Plant perennials and shrubs while the soil is still warm", "Leave hummingbird feeders up until two weeks after the last visit"],
  ["Plant tulip and daffodil bulbs", "Fill the feeder with black oil sunflower seeds, a cardinal's favorite"],
  ["Rake fallen leaves onto the beds as free mulch", "Scatter some seed on the ground for the juncos"],
  ["Water evergreens well before the ground freezes", "Look for cardinals at dawn and dusk. They're often first and last at the feeder"],
];

export function GardenCard() {
  const settings = useGet<Settings>("/settings").data;
  const save = useSave();
  if (!settings) return null;
  const jobs = MONTHS[Number(settings.today.slice(5, 7)) - 1];
  const canAdd = !settings.hidden.includes("daily") || !settings.hidden.includes("planner");
  return (
    <section className="card garden-card">
      <h2>{format(settings.today, { month: "long" })} in the garden</h2>
      <ul className="list">
        {jobs.map((job, i) => (
          <li key={job}>
            {i ? <Bird size={22} aria-label="Birds" /> : <Shovel size={22} aria-label="Garden" />}
            <span>{job}</span>
            {canAdd && (
              <button type="button" className="icon-button" aria-label={`Add to my to-dos: ${job}`} title="Add to my to-dos" disabled={save.isPending}
                onClick={() => save.mutate({ method: "POST", path: "/todos", body: { title: job, due: settings.today } }, { onSuccess: () => say("Added to today's to-dos") })}><Plus size={18} /></button>
            )}
          </li>
        ))}
      </ul>
      <ErrorText error={save.error} />
    </section>
  );
}
