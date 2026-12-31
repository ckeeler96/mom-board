import { type ReactNode, useEffect, useState } from "react";
import { type Town, useGet } from "./api";
import { ErrorText, Field } from "./ui";

const regions = new Intl.DisplayNames("en", { type: "region" });
export const countryName = (code: string) => regions.of(code) ?? code;

/** Type to search, then pick from the matches. */
export function SearchField<T>(props: {
  label: string; path: string; placeholder: string; none: string; required?: boolean; autoFocus?: boolean;
  row: (found: T) => ReactNode; onPick: (found: T) => void;
}) {
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 200);
    return () => clearTimeout(timer);
  }, [text]);
  const results = useGet<T[]>(`${props.path}?q=${encodeURIComponent(query)}`, { enabled: query.length >= 2 });
  const pick = (found: T) => {
    props.onPick(found);
    setText("");
    setQuery("");
  };
  return (
    <div className="airport">
      <Field label={props.label}>
        <input
          required={props.required} autoFocus={props.autoFocus} autoComplete="off" maxLength={60} placeholder={props.placeholder}
          value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Enter picks the top match instead of sending the form.
            if (e.key !== "Enter" || !text) return;
            e.preventDefault();
            if (query === text.trim() && results.data?.length) pick(results.data[0]);
          }}
        />
      </Field>
      <ErrorText error={results.error} />
      {query.length >= 2 && results.data && (
        <ul className="results">
          {results.data.map((found, i) => <li key={i}><button type="button" onClick={() => pick(found)}>{props.row(found)}</button></li>)}
          {!results.data.length && <li className="muted">{props.none}</li>}
        </ul>
      )}
    </div>
  );
}

export const townArea = (t: Pick<Town, "region" | "country">) => [t.region, t.country !== "US" && countryName(t.country)].filter(Boolean).join(", ");

export function TownField(props: { label: string; autoFocus?: boolean; onPick: (town: Town) => void }) {
  return (
    <SearchField<Town>
      label={props.label} path="/travel/towns" placeholder="Town or national park, such as Asheville, NC" autoFocus={props.autoFocus}
      none="Not found. Try the nearest town; you can rename it after." onPick={props.onPick}
      row={(t) => <><b>{t.name}</b><small>{townArea(t)}</small></>}
    />
  );
}
