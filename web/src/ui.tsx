import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { type ApiError, useSave } from "./api";
import { addDays, toDay } from "./dates";
import { hearts } from "./hearts";
import { say, Toast } from "./toast";

/** The message bar. An open dialog shows its own copy, as it covers and blocks the page's. */
export function Notice() {
  const { mutate } = useSave();
  return (
    <Toast
      onUndo={(token) => mutate({ method: "POST", path: `/undo/${token}` }, {
        onSuccess: () => say("It's back"), onError: (error) => say(error.message),
      })}
    />
  );
}

export function Dialog(props: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(e) => {
        if (e.target === ref.current) {
          e.preventDefault();
          props.onClose();
        }
      }}
    >
      <header className="dialog-head">
        <h2 id={id}>{props.title}</h2>
        <button type="button" className="icon-button" aria-label="Close" onClick={props.onClose}>
          <X size={18} />
        </button>
      </header>
      {props.children}
      <Notice />
    </dialog>
  );
}

export function Form(props: {
  onSubmit: () => void;
  submit: string;
  busy: boolean;
  error?: ApiError | null;
  extra?: ReactNode;
  children: ReactNode;
}) {
  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        props.onSubmit();
      }}
    >
      {props.children}
      <ErrorText error={props.error} />
      <div className="form-actions">
        {props.extra}
        <button className="button primary" disabled={props.busy}>{props.submit}</button>
      </div>
    </form>
  );
}

export function Field(props: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{props.label}</span>
      {props.children}
      {props.hint && <small>{props.hint}</small>}
    </label>
  );
}

export const ErrorText = ({ error }: { error?: ApiError | null }) =>
  error ? <p className="error" role="alert">{error.message}</p> : null;

export function Check(props: { checked: boolean; label: string; disabled?: boolean; onChange: () => void }) {
  return (
    <input
      type="checkbox"
      className="check"
      aria-label={props.label}
      checked={props.checked}
      disabled={props.disabled}
      onChange={(e) => {
        if (e.target.checked && e.target.closest("li")) hearts(e.target);
        props.onChange();
      }}
    />
  );
}

export function Choice<T extends string>(props: {
  legend: string;
  value: T;
  options: { value: T; label: string; hint?: string }[];
  onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="choice">
      <legend>{props.legend}</legend>
      {props.options.map((o) => (
        <label key={o.value}>
          <input type="radio" name={name} checked={props.value === o.value} onChange={() => props.onChange(o.value)} />
          <span>{o.label}{o.hint && <small>{o.hint}</small>}</span>
        </label>
      ))}
    </fieldset>
  );
}

/** Deletes right away; the message that follows offers Undo. */
export function DeleteButton(props: { label?: string; busy?: boolean; onDelete: () => void }) {
  return (
    <button
      type="button"
      className="button danger"
      disabled={props.busy}
      onClick={props.onDelete}
    >
      {props.label ?? "Delete"}
    </button>
  );
}

/** Back and forward arrows around a title. The arrows never move, however long the title is. */
export function Stepper(props: { unit: string; lastReached?: boolean; onStep: (by: 1 | -1) => void; children: ReactNode }) {
  return (
    <div className="stepper">
      <button className="icon-button" aria-label={`Previous ${props.unit}`} onClick={() => props.onStep(-1)}><ChevronLeft /></button>
      {props.children}
      <button className="icon-button" aria-label={`Next ${props.unit}`} disabled={props.lastReached} onClick={() => props.onStep(1)}><ChevronRight /></button>
    </div>
  );
}

/** How far along something is, from 0 to 1. A finished ring gets a heart in the middle. */
export function Ring(props: { share: number; text: string; label: string; heart?: boolean; color?: string }) {
  const length = 2 * Math.PI * 42;
  const share = Math.min(1, Math.max(0, props.share));
  return (
    <svg className="ring" viewBox="0 0 100 100" role="img" aria-label={props.label}>
      <circle cx="50" cy="50" r="42" />
      {share > 0 && <circle className="fill" cx="50" cy="50" r="42" style={props.color ? { stroke: props.color } : undefined} strokeDasharray={`${length * share} ${length}`} />}
      {props.heart && share === 1
        ? <path className="full" d="M50 70C34 58 28 51 28 42.5 28 36 33 31.5 39 31.5c4.5 0 8.5 2.3 11 6 2.5-3.7 6.5-6 11-6 6 0 11 4.5 11 11C72 51 66 58 50 70Z" />
        : <text x="50" y="51">{props.text}</text>}
    </svg>
  );
}

/** The first few of a list, with the rest one tap away. Never hides just one. */
export function Few<T>(props: { items: T[]; show?: number; row: (item: T) => ReactNode }) {
  const [all, setAll] = useState(false);
  const show = props.show ?? 4;
  const hidden = props.items.length > show + 1 ? props.items.length - show : 0;
  return (
    <>
      <ul className="list">{(hidden && !all ? props.items.slice(0, show) : props.items).map(props.row)}</ul>
      {hidden > 0 && (
        <button className="button small more-rows" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `${hidden} more`}</button>
      )}
    </>
  );
}

/** An optional time to be reminded. The box only appears once it holds a time, for the same reason as below. */
export function RemindPicker({ value, day, onChange }: { value: string; day: string; onChange: (value: string) => void }) {
  return (
    <div className="due" role="group" aria-label="Reminder (optional)">
      <button type="button" className="bubble" aria-pressed={!value} onClick={() => onChange("")}>No reminder</button>
      <button type="button" className="bubble" aria-pressed={!!value} onClick={() => onChange(value || nextTime(day))}>At a time</button>
      {value && <input type="datetime-local" required className="when" aria-label="Remind me at" value={value} onChange={(e) => onChange(e.target.value)} />}
    </div>
  );
}

/** Nine in the morning on a coming day; for today, the next full hour. */
function nextTime(day: string) {
  const now = new Date();
  if (day > toDay(now)) return `${day}T09:00`;
  now.setHours(now.getHours() + 1, 0);
  return `${toDay(now)}T${String(now.getHours()).padStart(2, "0")}:00`;
}

/**
 * An optional due date. The date box only appears once there is a date in it: Safari shows today's
 * date in an empty one, which looks as if it were already filled in.
 */
export function DuePicker({ value, today, onChange }: { value: string; today: string; onChange: (value: string) => void }) {
  const tomorrow = addDays(today, 1);
  const [picking, setPicking] = useState(!!value && value !== today && value !== tomorrow);
  const other = picking || (!!value && value !== today && value !== tomorrow);
  const choices = [["No date", ""], ["Today", today], ["Tomorrow", tomorrow]];
  return (
    <div className="due" role="group" aria-label="Due (optional)">
      {choices.map(([name, day]) => (
        <button key={name} type="button" className="bubble" aria-pressed={!other && value === day}
          onClick={() => { setPicking(false); onChange(day); }}>{name}</button>
      ))}
      <button type="button" className="bubble" aria-pressed={other}
        onClick={() => { setPicking(true); if (!other) onChange(value || tomorrow); }}>Pick a date</button>
      {other && <input type="date" aria-label="Due date" value={value} onChange={(e) => onChange(e.target.value)} />}
    </div>
  );
}
