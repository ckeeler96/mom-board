import { Plus, TriangleAlert, X } from "lucide-react";
import { useState } from "react";
import { type Meal, type PlannedMeal, type Settings, useGet, useSave } from "./api";
import { Dialog, ErrorText } from "./ui";

/* Foods to avoid. What's on the list is typed into the board and stays in its data folder; nothing personal is in here.
 * This compares words, so it can miss things. When unsure it speaks up, and the page says to read the label. */

const NUTS = "nut almond cashew walnut pecan pistachio hazelnut macadamia praline marzipan nutella gianduja amaretto pesto frangipane nougat";
const WHEAT = "wheat flour bread breadcrumb crumb panko pasta spaghetti macaroni lasagna noodle ramen udon orzo penne fettuccine linguine rigatoni ravioli tortellini gnocchi couscous bulgur farro spelt semolina durum seitan cracker crouton tortilla pita bagel bun roll baguette croissant muffin biscuit cookie cake pie pastry pretzel waffle pancake pizza dumpling wonton stuffing naan ciabatta sourdough brioche filo phyllo graham matzo farina soy_sauce teriyaki";
const FISH = "fish salmon tuna cod tilapia halibut trout anchovy sardine haddock mackerel catfish bass snapper flounder sole swordfish mahi pollock herring grouper caviar worcestershire surimi";
/** Common foods and the words that give them away. Words are singular; _ joins a phrase. */
const KNOWN: Record<string, string> = {
  Milk: "milk dairy butter buttermilk cheese cheddar mozzarella parmesan feta ricotta brie gouda provolone gruyere mascarpone cream creamer yogurt kefir ghee whey casein custard half_and_half ice_cream queso alfredo ranch pudding gelato paneer chocolate",
  Eggs: "egg yolk mayonnaise mayo aioli meringue quiche frittata omelet omelette custard hollandaise eggnog albumen",
  Peanuts: "peanut groundnut satay nutella mixed_nut nut",
  "Tree nuts": NUTS,
  Wheat: WHEAT,
  Gluten: `${WHEAT} barley rye malt beer gluten oat`,
  Soy: "soy soya tofu edamame tempeh miso tamari teriyaki hoisin soybean lecithin",
  Fish: FISH,
  Shellfish: "shellfish shrimp prawn crab lobster crayfish crawfish scampi clam mussel oyster scallop squid calamari octopus surimi cioppino gumbo",
  Sesame: "sesame tahini hummus halva everything_bagel zaatar",
};
/** Names that only sound like the food. */
const NOT_IT: Record<string, string> = {
  Milk: "coconut_milk almond_milk oat_milk soy_milk rice_milk cashew_milk coconut_cream peanut_butter almond_butter cashew_butter sunflower_butter apple_butter butter_lettuce butter_bean cream_of_tartar",
  "Tree nuts": "peanut_butter", Wheat: "rice_noodle rice_flour almond_flour coconut_flour corn_tortilla", Gluten: "rice_noodle rice_flour almond_flour coconut_flour corn_tortilla gluten_free_flour",
};

const one = (w: string) =>
  w.endsWith("ies") && w.length > 4 ? w.slice(0, -3) + "y" : /(toes|shes|ches|xes)$/.test(w) ? w.slice(0, -2) : w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w;
const single = (w: string) => one(w).replace(/ie$/, "y"); // so "cookies" and "cookie" meet
const plain = (text: string) => ` ${(text.normalize("NFD").replace(/[\u0300-\u036f'’]/g, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(single).join(" ")} `;
const phrases = (list: string) => list.split(" ").map((p) => plain(p.replaceAll("_", " ")));

/** The foods from the list that these words may contain. */
export function mayHave(text: string, avoid: string[]): string[] {
  const words = plain(text);
  return avoid.filter((food) => {
    const left = phrases(NOT_IT[food] ?? "").reduce((t, not) => (not.trim() ? t.replaceAll(not, " ") : t), words);
    return [...(KNOWN[food] ? phrases(KNOWN[food]) : []), plain(food)].some((p) => p.trim() && left.includes(p));
  });
}

export const useAvoid = () => useGet<Settings>("/settings").data?.avoid ?? [];
export const inMeal = (meal: Meal, avoid: string[]) => mayHave([meal.name, ...meal.ingredients.map((i) => i.name)].join(" , "), avoid);
/** For planned meals: looks inside the recipe when there is one, or else only at the name. */
export function usePlannedCheck() {
  const avoid = useAvoid();
  const meals = useGet<Meal[]>("/meals", { enabled: avoid.length > 0 }).data;
  return (m: PlannedMeal) => {
    const recipe = meals?.find((r) => r.id === m.meal_id);
    return [...new Set([...mayHave(m.title, avoid), ...(recipe ? inMeal(recipe, avoid) : [])])];
  };
}

export const MayHave = ({ foods }: { foods: string[] }) =>
  foods.length > 0 && <span className="may-have"><TriangleAlert size={15} aria-hidden /> May have {foods.map((f) => f.toLowerCase()).join(", ")}</span>;

export function AvoidForm({ onClose }: { onClose: () => void }) {
  const avoid = useAvoid();
  const [name, setName] = useState("");
  const save = useSave(() => setName(""));
  const change = (next: string[]) => save.mutate({ method: "PATCH", path: "/settings", body: { avoid: next } });
  const typed = name.trim();
  return (
    <Dialog title="Foods to avoid" onClose={onClose}>
      <div className="stack">
        <p>Recipes, planned meals and groceries that may have one of these get a warning.</p>
        <div className="bubbles" role="group" aria-label="Common foods">
          {Object.keys(KNOWN).map((food) => (
            <button key={food} type="button" className="bubble" aria-pressed={avoid.includes(food)} disabled={save.isPending}
              onClick={() => change(avoid.includes(food) ? avoid.filter((f) => f !== food) : [...avoid, food])}>{food}</button>
          ))}
          {avoid.filter((food) => !(food in KNOWN)).map((food) => (
            <button key={food} type="button" className="bubble" aria-pressed aria-label={`Remove ${food}`} disabled={save.isPending} onClick={() => change(avoid.filter((f) => f !== food))}>{food} <X size={14} /></button>
          ))}
        </div>
        <form className="row" onSubmit={(e) => {
          e.preventDefault();
          const known = Object.keys(KNOWN).find((f) => f.toLowerCase() === typed.toLowerCase());
          if (typed && !avoid.some((f) => f.toLowerCase() === typed.toLowerCase())) change([...avoid, known ?? typed]);
          else setName("");
        }}>
          <input className="grow" required maxLength={60} aria-label="Another food" placeholder="Another food, like strawberries" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="button primary" aria-label="Add food" disabled={save.isPending}><Plus size={18} /></button>
        </form>
        <ErrorText error={save.error} />
        <p className="weather-alert note"><strong>This only looks for words, and it can miss some.</strong> No warning doesn't mean a food is safe. Always read the label.</p>
      </div>
    </Dialog>
  );
}
