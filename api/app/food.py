"""Saved meals, the weekly meal plan, and grocery lists by store."""
import re
from datetime import date, timedelta
from fractions import Fraction
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import Field, StringConstraints

from . import db, undo
from .common import Body, Text, Title, get_or_404, today, utcnow

router = APIRouter(prefix="/api", tags=["food"])

Section = Literal[
    "Produce", "Meat & seafood", "Dairy & eggs", "Bakery", "Pantry", "Frozen", "Drinks", "Household", "Other"
]
SECTIONS = list(Section.__args__)
Slot = Literal["breakfast", "lunch", "dinner", "snack"]
Quantity = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]

# A first guess only. Once she moves an item, her choice is remembered instead.
_WORDS = {
    "Produce": "apple avocado banana basil bean sprout berry blueberry strawberry raspberry broccoli cabbage carrot"
    " cauliflower celery cherry cilantro corn cucumber eggplant fruit garlic ginger grape herb kale lemon lettuce lime"
    " mango melon mushroom onion orange parsley peach pear pepper pineapple potato salad scallion shallot spinach"
    " squash tomato watermelon zucchini",
    "Meat & seafood": "bacon beef brisket chicken chop cod fish ham lamb meat pork prawn ribs salami salmon sausage"
    " shrimp steak tilapia tuna turkey",
    "Dairy & eggs": "butter cheddar cheese cream creamer egg feta milk mozzarella parmesan yogurt",
    "Bakery": "bagel bread bun croissant muffin pita roll tortilla",
    "Pantry": "bean broth can canned cereal chip chocolate cinnamon cookie cracker flour granola honey jam jelly"
    " ketchup lentil mayo mayonnaise mustard noodle nut oat oatmeal oil pasta powder quinoa rice salsa salt sauce"
    " seasoning soup spaghetti spice stock sugar syrup vinegar",
    "Frozen": "frozen icecream popsicle",
    "Drinks": "beer coffee juice kombucha lemonade seltzer soda tea water wine",
    "Household": "battery bleach cleaner conditioner deodorant detergent foil napkin shampoo soap sponge tissue"
    " toothpaste towel",
}
_PHRASES = {
    "black pepper": "Pantry", "peanut butter": "Pantry", "almond butter": "Pantry", "green bean": "Produce",
    "ice cream": "Frozen", "coconut milk": "Pantry", "sweet potato": "Produce", "toilet paper": "Household",
    "paper towel": "Household", "trash bag": "Household", "dish soap": "Household", "cream of": "Pantry",
}
_SECTION_OF = {word: section for section, words in _WORDS.items() for word in words.split()}


def _singular(word: str) -> str:
    if word.endswith("ies") and len(word) > 4:
        return word[:-3] + "y"
    if word.endswith(("toes", "shes", "ches")):
        return word[:-2]
    return word[:-1] if word.endswith("s") and not word.endswith("ss") else word


def guess_section(name: str) -> str:
    words = [w if w in _SECTION_OF else _singular(w) for w in re.findall(r"[a-z]+", name.lower())]
    text = " ".join(words)
    if "frozen" in words:
        return "Frozen"
    if "canned" in words:
        return "Pantry"
    for phrase, section in _PHRASES.items():
        if f" {phrase} " in f" {text} ":
            return section
    # The last word usually says what it is: "chicken broth" is broth, "apple juice" is juice.
    return next((_SECTION_OF[w] for w in reversed(words) if w in _SECTION_OF), "Other")


def _amount(text: str) -> tuple[Fraction, str] | None:
    match = re.fullmatch(r"(\d+ \d+/[1-9]\d*|\d+/[1-9]\d*|\d+(?:\.\d+)?)\s*([A-Za-z. ]*)", text)
    return (sum(Fraction(part) for part in match[1].split()), match[2].strip()) if match else None


def _show(number: Fraction) -> str:
    whole, rest = divmod(number, 1)
    if not rest:
        return str(whole)
    if rest.denominator in (2, 3, 4, 8):
        return f"{whole} {rest}" if whole else str(rest)
    return f"{float(number):.2f}".rstrip("0").rstrip(".")


def combine(a: str, b: str) -> str:
    """"1 lb" and "2 lbs" make "3 lbs". Amounts that can't be added are listed side by side."""
    if not a or not b:
        return a or b
    x, y = _amount(a), _amount(b)
    if x and y and _singular(x[1].lower().rstrip(".")) == _singular(y[1].lower().rstrip(".")):
        return f"{_show(x[0] + y[0])} {max(x[1], y[1], key=len)}".strip()
    return f"{a} + {b}"


def scale(quantity: str, times: Fraction) -> str:
    """"1 lb" for twice as many people is "2 lb". Amounts without a plain number stay as written."""
    amount = _amount(quantity)
    return f"{_show(amount[0] * times)} {amount[1]}".strip() if amount and times != 1 else quantity


class ItemIn(Body):
    name: Title
    quantity: Quantity = ""
    section: Section | None = Field(None, description="Left out: what she chose last time, or a guess")
    store_id: int | None = Field(None, description="Left out: where she got it last time. null: any store")


class ItemCheck(Body):
    checked: bool


class StoreIn(Body):
    name: Title


class Ingredient(Body):
    name: Title
    quantity: Quantity = ""


class MealIn(Body):
    name: Title
    serves: int = Field(1, ge=1, le=50, description="How many people the ingredient amounts feed")
    steps: Text = ""
    notes: Text = ""
    ingredients: list[Ingredient] = Field([], max_length=100)


class PlanIn(Body):
    day: date
    slot: Slot
    meal_id: int | None = None
    title: Title | None = Field(None, description="For something that isn't a saved meal, such as leftovers or a restaurant")
    eating_out: bool = False
    people: int | None = Field(None, ge=1, le=50, description="Left out: as many as the saved meal feeds")
    guests: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] = ""


class Shop(Body):
    first: date
    last: date


# ---------- Groceries ----------


def _known(conn, name: str):
    return conn.execute("SELECT * FROM grocery_known WHERE name = ?", [name]).fetchone()


def _remember(conn, name: str, section: str, store_id: int | None) -> None:
    conn.execute(
        "INSERT INTO grocery_known VALUES (?, ?, ?)"
        " ON CONFLICT (name) DO UPDATE SET section = excluded.section, store_id = excluded.store_id",
        [name, section, store_id],
    )


def _add_item(conn, item: ItemIn) -> int:
    """Put something on the list, adding to the amount if it's already there and not yet bought."""
    known = _known(conn, item.name)
    chose_store = "store_id" in item.model_fields_set
    store_id = item.store_id if chose_store else known and known["store_id"]
    section = item.section or (known["section"] if known else guess_section(item.name))
    if chose_store or item.section:
        _remember(conn, item.name, section, store_id)
    same = conn.execute(
        "SELECT * FROM grocery_items WHERE name = ? AND checked_at IS NULL AND (NOT ? OR store_id IS ?)",
        [item.name, chose_store, store_id],
    ).fetchone()
    if same:
        db.update(conn, "grocery_items", same["id"], {"quantity": combine(same["quantity"], item.quantity)})
        return same["id"]
    return db.insert(conn, "grocery_items", {
        "name": item.name, "quantity": item.quantity, "section": section, "store_id": store_id,
    })


def _check_store(conn, store_id: int | None) -> None:
    if store_id is not None:
        get_or_404(conn, "stores", store_id)


@router.get("/groceries")
def groceries():
    with db.tx(write=False) as conn:
        items = [dict(r) for r in conn.execute("SELECT * FROM grocery_items ORDER BY name COLLATE NOCASE, id")]
        stores = [dict(r) for r in conn.execute("SELECT * FROM stores ORDER BY id")]
    items.sort(key=lambda i: SECTIONS.index(i["section"]))
    return {"sections": SECTIONS, "stores": stores, "items": items}


@router.post("/groceries/items", status_code=201)
def add_item(body: ItemIn):
    with db.tx() as conn:
        _check_store(conn, body.store_id)
        return dict(get_or_404(conn, "grocery_items", _add_item(conn, body)))


@router.put("/groceries/items/{item_id}")
def replace_item(item_id: int, body: ItemIn):
    """Change an item. Its section and store are remembered for next time."""
    with db.tx() as conn:
        get_or_404(conn, "grocery_items", item_id)
        _check_store(conn, body.store_id)
        values = body.model_dump() | {"section": body.section or guess_section(body.name)}
        db.update(conn, "grocery_items", item_id, values)
        _remember(conn, body.name, values["section"], body.store_id)
        return dict(get_or_404(conn, "grocery_items", item_id))


@router.post("/groceries/items/{item_id}/check")
def check_item(item_id: int, body: ItemCheck):
    with db.tx() as conn:
        get_or_404(conn, "grocery_items", item_id)
        db.update(conn, "grocery_items", item_id, {"checked_at": utcnow().isoformat() if body.checked else None})
        return dict(get_or_404(conn, "grocery_items", item_id))


@router.delete("/groceries/items/{item_id}")
def delete_item(item_id: int):
    with db.tx() as conn:
        get_or_404(conn, "grocery_items", item_id)
        return undo.remove(conn, "grocery_items", "id = ?", [item_id])


@router.post("/groceries/clear-checked")
def clear_checked():
    with db.tx() as conn:
        return undo.remove(conn, "grocery_items", "checked_at IS NOT NULL", [], "Cart cleared")


def _free_name(conn, table: str, name: str, row_id: int | None = None) -> None:
    row = conn.execute(f"SELECT id FROM {table} WHERE name = ?", [name]).fetchone()
    if row and row["id"] != row_id:
        raise HTTPException(409, f"You already have {name}")


@router.post("/stores", status_code=201)
def create_store(body: StoreIn):
    with db.tx() as conn:
        _free_name(conn, "stores", body.name)
        return dict(get_or_404(conn, "stores", db.insert(conn, "stores", body.model_dump())))


@router.put("/stores/{store_id}")
def rename_store(store_id: int, body: StoreIn):
    with db.tx() as conn:
        get_or_404(conn, "stores", store_id)
        _free_name(conn, "stores", body.name, store_id)
        db.update(conn, "stores", store_id, body.model_dump())
        return dict(get_or_404(conn, "stores", store_id))


@router.delete("/stores/{store_id}")
def delete_store(store_id: int):
    """Its items stay on the list, for any store."""
    with db.tx() as conn:
        get_or_404(conn, "stores", store_id)
        return undo.remove(conn, "stores", "id = ?", [store_id])


# ---------- Saved meals ----------


def _meals(conn) -> list[dict]:
    ingredients: dict[int, list[dict]] = {}
    for r in conn.execute("SELECT meal_id, name, quantity FROM meal_ingredients ORDER BY meal_id, seq"):
        ingredients.setdefault(r["meal_id"], []).append({"name": r["name"], "quantity": r["quantity"]})
    return [
        {**dict(m), "ingredients": ingredients.get(m["id"], [])}
        for m in conn.execute("SELECT * FROM meals ORDER BY name")
    ]


def _save_ingredients(conn, meal_id: int, body: MealIn) -> dict:
    conn.execute("DELETE FROM meal_ingredients WHERE meal_id = ?", [meal_id])
    conn.executemany(
        "INSERT INTO meal_ingredients (meal_id, seq, name, quantity) VALUES (?, ?, ?, ?)",
        [(meal_id, n, i.name, i.quantity) for n, i in enumerate(body.ingredients)],
    )
    return next(m for m in _meals(conn) if m["id"] == meal_id)


@router.get("/meals")
def list_meals():
    with db.tx(write=False) as conn:
        return _meals(conn)


@router.post("/meals", status_code=201)
def create_meal(body: MealIn):
    with db.tx() as conn:
        _free_name(conn, "meals", body.name)
        meal_id = db.insert(conn, "meals", body.model_dump(exclude={"ingredients"}))
        return _save_ingredients(conn, meal_id, body)


@router.put("/meals/{meal_id}")
def replace_meal(meal_id: int, body: MealIn):
    with db.tx() as conn:
        get_or_404(conn, "meals", meal_id)
        _free_name(conn, "meals", body.name, meal_id)
        db.update(conn, "meals", meal_id, body.model_dump(exclude={"ingredients"}))
        conn.execute("UPDATE meal_plan SET title = ? WHERE meal_id = ?", [body.name, meal_id])
        return _save_ingredients(conn, meal_id, body)


@router.delete("/meals/{meal_id}")
def delete_meal(meal_id: int):
    """Days it was planned for keep its name."""
    with db.tx() as conn:
        get_or_404(conn, "meals", meal_id)
        return undo.remove(conn, "meals", "id = ?", [meal_id])


# ---------- The week ----------

_PLAN = (
    "SELECT p.*, p.meal_id IS NOT NULL AND NOT p.shopped"
    " AND EXISTS (SELECT 1 FROM meal_ingredients i WHERE i.meal_id = p.meal_id) AS to_shop FROM meal_plan p"
)


def _entry(row) -> dict:
    return {**dict(row), "eating_out": bool(row["eating_out"]), "shopped": bool(row["shopped"]), "to_shop": bool(row["to_shop"])}


def _plan_values(conn, body: PlanIn) -> dict:
    if (body.meal_id is None) == (body.title is None):
        raise HTTPException(422, "Choose a saved meal or type a name")
    if body.eating_out and body.meal_id:
        raise HTTPException(422, "Eating out doesn't use a saved meal")
    meal = body.meal_id and get_or_404(conn, "meals", body.meal_id)
    return body.model_dump(mode="json") | {
        "title": meal["name"] if meal else body.title,
        "people": body.people or (meal["serves"] if meal else 1),
    }


@router.get("/meal-plan")
def meal_plan(first: Annotated[date, Query(alias="from")], last: Annotated[date, Query(alias="to")]):
    with db.tx(write=False) as conn:
        rows = conn.execute(f"{_PLAN} WHERE p.day BETWEEN ? AND ? ORDER BY p.day, p.id",
                            [first.isoformat(), last.isoformat()])
        return [_entry(r) for r in rows]


@router.post("/meal-plan", status_code=201)
def plan_meal(body: PlanIn):
    with db.tx() as conn:
        entry_id = db.insert(conn, "meal_plan", _plan_values(conn, body))
        return _entry(conn.execute(f"{_PLAN} WHERE p.id = ?", [entry_id]).fetchone())


@router.put("/meal-plan/{entry_id}")
def change_planned_meal(entry_id: int, body: PlanIn):
    with db.tx() as conn:
        old = get_or_404(conn, "meal_plan", entry_id)
        values = _plan_values(conn, body)
        if old["meal_id"] != body.meal_id:
            values["shopped"] = 0
        db.update(conn, "meal_plan", entry_id, values)
        return _entry(conn.execute(f"{_PLAN} WHERE p.id = ?", [entry_id]).fetchone())


@router.delete("/meal-plan/{entry_id}")
def remove_planned_meal(entry_id: int):
    with db.tx() as conn:
        get_or_404(conn, "meal_plan", entry_id)
        return undo.remove(conn, "meal_plan", "id = ?", [entry_id])


@router.post("/meal-plan/shop")
def shop(body: Shop):
    """Add the ingredients of planned meals to the grocery list, once each, scaled to the
    number of people. Days gone by are skipped."""
    if not timedelta(0) <= body.last - body.first <= timedelta(days=62):
        raise HTTPException(422, "Choose a range of up to two months")
    with db.tx() as conn:
        first = max(body.first, today(conn))
        entries = [
            r for r in conn.execute(f"{_PLAN} WHERE p.day BETWEEN ? AND ?", [first.isoformat(), body.last.isoformat()])
            if r["to_shop"]
        ]
        meals = {m["id"]: m for m in _meals(conn)}
        for entry in entries:
            meal = meals[entry["meal_id"]]
            times = Fraction(entry["people"], meal["serves"])
            for i in meal["ingredients"]:
                _add_item(conn, ItemIn(name=i["name"], quantity=scale(i["quantity"], times)))
            db.update(conn, "meal_plan", entry["id"], {"shopped": 1})
        return {"meals": len(entries)}
