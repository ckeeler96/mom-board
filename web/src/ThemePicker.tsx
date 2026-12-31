import { PartyPopper } from "lucide-react";
import { useEffect, useState } from "react";
import { backgrounds, changeLook, currentLook, dressAgain, holidays, modes, themes, useHoliday, waitingHoliday } from "./theme";

type Option = { id: string; name: string; swatch?: string };

/** The color, and with `all` also the background and light or dark. */
export function ThemePicker({ all }: { all?: boolean }) {
  const [look, setLook] = useState(currentLook);
  const holiday = useHoliday();
  const waiting = waitingHoliday();
  useEffect(() => dressAgain, []);
  const row = (key: "theme" | "background" | "mode", label: string, options: Option[]) => (
    <div className="look-row" role="group" aria-label={label}>
      {all && <h3>{label}</h3>}
      <div className="row wrap">
        {options.map((o) => (
          <button key={o.id} type="button" className="button swatch" aria-pressed={look[key] === o.id} onClick={() => setLook(changeLook({ [key]: o.id }))}>
            {o.swatch && <i style={{ background: o.swatch }} />} {o.name}
          </button>
        ))}
      </div>
    </div>
  );
  return (
    <>
      {row("theme", "Color", themes)}
      {all && row("background", "Background", backgrounds)}
      {all && row("mode", "Light or dark", modes)}
      {all && look.mode === "auto" && (
        <small>Automatic follows this device: light by day and dark by night, if that's how it's set.</small>
      )}
      {waiting && <p className="muted" role="status">Saved. This is how it looks the rest of the year. {holidays[waiting]} is back when you leave this page.</p>}
      {all && (
        <ul className="tab-switches">
          <li>
            <label>
              <PartyPopper size={20} aria-hidden />
              <span>Dress up for holidays<small>{holiday ? `Dressed for ${holidays[holiday]} right now.` : "New colors and a new scene on Home, then back to yours."}</small></span>
              <input type="checkbox" role="switch" className="switch" aria-label="Dress up for holidays" checked={look.holidays}
                onChange={(e) => setLook(changeLook({ holidays: e.target.checked }))} />
            </label>
          </li>
        </ul>
      )}
    </>
  );
}
