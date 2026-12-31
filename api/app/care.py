"""Skin and hair: a routine for each day of the week, and the products it uses."""
import json
from datetime import date, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException
from pydantic import Field

from . import db, undo
from .common import Body, Text, Title, get_or_404, today

router = APIRouter(prefix="/api/care", tags=["care"])
Area = Literal["skin", "hair"]
Weekday = Annotated[int, Field(ge=0, le=6, description="0 = Monday … 6 = Sunday")]


class StepIn(Body):
    name: Title
    area: Area = "skin"
    part: Literal["morning", "evening"] = "morning"
    weekdays: list[Weekday] = Field([], description="Empty means every day")
    product_id: int | None = None


class ProductIn(Body):
    name: Title
    area: Area = "skin"
    status: Literal["using", "want", "finished"] = "using"
    opened_on: date | None = None
    notes: Text = ""


class Order(Body):
    step_ids: list[int] = Field(min_length=1, max_length=200)


class Done(Body):
    done: bool


def _step(row) -> dict:
    return {**dict(row), "weekdays": json.loads(row["weekdays"])}


def _steps(conn) -> list[dict]:
    return [_step(r) for r in conn.execute("SELECT * FROM care_steps ORDER BY position, id")]


def _on(step: dict, day: date) -> bool:
    return not step["weekdays"] or day.weekday() in step["weekdays"]


@router.get("/{day}")
def get_day(day: date):
    """The day's steps, the whole week it falls in, and every product."""
    with db.tx(write=False) as conn:
        steps = _steps(conn)
        first = day - timedelta(days=(day.weekday() + 1) % 7)  # weeks start on Sunday
        week = [first + timedelta(days=n) for n in range(7)]
        log = {(r["step_id"], r["day"]) for r in conn.execute(
            "SELECT * FROM care_log WHERE day BETWEEN ? AND ?", [week[0].isoformat(), week[-1].isoformat()])}
        return {
            "steps": [{**s, "scheduled": _on(s, day), "done": (s["id"], day.isoformat()) in log} for s in steps],
            "week": [{
                "day": d,
                "special": [s["name"] for s in steps if s["weekdays"] and _on(s, d)],
                "total": sum(_on(s, d) for s in steps),
                "done": sum((s["id"], d.isoformat()) in log for s in steps if _on(s, d)),
            } for d in week],
            "products": [dict(r) for r in conn.execute("SELECT * FROM care_products ORDER BY name COLLATE NOCASE, id")],
        }


def _values(conn, body: StepIn) -> dict:
    if body.product_id is not None:
        get_or_404(conn, "care_products", body.product_id)
    weekdays = sorted(set(body.weekdays))
    return body.model_dump() | {"weekdays": json.dumps([] if len(weekdays) == 7 else weekdays)}


@router.post("/steps", status_code=201)
def create_step(body: StepIn):
    with db.tx() as conn:
        last = conn.execute("SELECT COALESCE(MAX(position), 0) FROM care_steps").fetchone()[0]
        step_id = db.insert(conn, "care_steps", _values(conn, body) | {"position": last + 1})
        return _step(get_or_404(conn, "care_steps", step_id))


@router.put("/steps/order", status_code=204)
def order_steps(body: Order):
    """Put these steps in this order. They trade places among themselves; every other step stays where it is."""
    with db.tx() as conn:
        spots = {s["id"]: s["position"] for s in _steps(conn)}
        if len(set(body.step_ids)) != len(body.step_ids) or not set(body.step_ids) <= set(spots):
            raise HTTPException(422, "These aren't the steps of this routine")
        for step_id, spot in zip(body.step_ids, sorted(spots[i] for i in body.step_ids)):
            db.update(conn, "care_steps", step_id, {"position": spot})


@router.put("/steps/{step_id}")
def replace_step(step_id: int, body: StepIn):
    with db.tx() as conn:
        get_or_404(conn, "care_steps", step_id)
        db.update(conn, "care_steps", step_id, _values(conn, body))
        return _step(get_or_404(conn, "care_steps", step_id))


@router.delete("/steps/{step_id}")
def delete_step(step_id: int):
    with db.tx() as conn:
        get_or_404(conn, "care_steps", step_id)
        return undo.remove(conn, "care_steps", "id = ?", [step_id])


@router.put("/steps/{step_id}/days/{day}", status_code=204)
def log_step(step_id: int, day: date, body: Done):
    with db.tx() as conn:
        get_or_404(conn, "care_steps", step_id)
        if day > today(conn):
            raise HTTPException(422, "That day hasn't happened yet")
        if body.done:
            conn.execute("INSERT OR IGNORE INTO care_log VALUES (?, ?)", [step_id, day.isoformat()])
        else:
            conn.execute("DELETE FROM care_log WHERE step_id = ? AND day = ?", [step_id, day.isoformat()])


@router.post("/products", status_code=201)
def create_product(body: ProductIn):
    with db.tx() as conn:
        return dict(get_or_404(conn, "care_products", db.insert(conn, "care_products", body.model_dump(mode="json"))))


@router.put("/products/{product_id}")
def replace_product(product_id: int, body: ProductIn):
    with db.tx() as conn:
        get_or_404(conn, "care_products", product_id)
        db.update(conn, "care_products", product_id, body.model_dump(mode="json"))
        return dict(get_or_404(conn, "care_products", product_id))


@router.delete("/products/{product_id}")
def delete_product(product_id: int):
    """Steps that used it stay, without a product."""
    with db.tx() as conn:
        get_or_404(conn, "care_products", product_id)
        return undo.remove(conn, "care_products", "id = ?", [product_id])
