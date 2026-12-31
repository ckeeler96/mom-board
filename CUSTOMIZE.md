# Make it hers

Everything personal goes in one file: `web/src/custom.tsx`. Each slot starts as `null` and shows nothing. Fill in the
ones you want, then run `docker compose up -d --build`.

| Slot | Where it shows |
| --- | --- |
| `buddy` | A character on nearly every page and in reminders. Tapping it brings hearts and one of its sayings. |
| `flyer` | Crosses the sky on Home once, then rests there. |
| `centerpiece` | Stands in the flowers on Home and on the bookshelf. Tapping it shows your words. |
| `celebration` | Rises up the screen when every habit is done, a goal is reached or a focus timer ends. While empty, only hearts rise. |
| `homeCard` | One more card on Home, with anything in it. |
| `extraDays` | Special days on the calendar in their own style, with a button to hide them. |

## Example

Replace `export const custom` at the end of the file with this, then swap the drawings for your own.

```tsx
export const custom: Custom = {
  buddy: {
    name: "Robin",
    sayings: ["Tweet!", "Good to see you"],
    art: ({ pose, happy, wearing }) => (
      <svg viewBox={pose === "peeking" ? "14 0 72 62" : "0 0 112 112"}>
        <ellipse cx="50" cy="80" rx="26" ry="28" fill="#8a6a52" /><ellipse cx="50" cy="86" rx="17" ry="19" fill="#e2703a" />
        <circle cx="50" cy="36" r="26" fill="#8a6a52" />
        {pose === "asleep" || happy
          ? <path d="M34 36q5 5 10 0M56 36q5 5 10 0" fill="none" stroke="#2a1f28" strokeWidth="2.5" strokeLinecap="round" />
          : <><circle cx="39" cy="34" r="4" fill="#2a1f28" /><circle cx="61" cy="34" r="4" fill="#2a1f28" /></>}
        <path d="M44 42h12l-6 9Z" fill="#f0b23d" />
        {wearing}
      </svg>
    ),
  },
  flyer: () => (
    <svg viewBox="0 0 150 46"><path d="M5 30Q40 0 75 28 110 0 145 30 108 18 75 38 42 18 5 30Z" fill="#fff" stroke="#7a3553" /></svg>
  ),
  centerpiece: {
    label: "Birdhouse",
    words: "Somebody's home",
    art: () => (
      <svg viewBox="0 0 48 140">
        <path d="M21 62h6v76h-6Z" fill="#8a5a3a" /><path d="M8 28h32v36H8Z" fill="#f3d9b1" stroke="#8a5a3a" /><path d="M2 30 24 8l22 22Z" fill="#c8506e" />
        <circle cx="24" cy="44" r="6" fill="#4a2f1f" />
      </svg>
    ),
  },
  celebration: () => (
    <svg viewBox="0 0 80 300"><path d="M40 96v190" stroke="#fff" strokeWidth="2" /><ellipse cx="40" cy="50" rx="36" ry="46" fill="#e8628c" /></svg>
  ),
  homeCard: () => <section className="card"><h2>Family</h2><p>Dinner at our place on Sunday.</p></section>,
  extraDays: { label: "Family days", icon: Star, days: [{ id: "mothers-day", day: "2027-05-09", title: "Mother's Day", detail: "Brunch" }] },
};
```

## Drawing the buddy

- `pose` is `"sitting"`, `"asleep"` (at night, and when a list is finished) or `"peeking"` (over the top of a card).
- `happy` is true for a moment after a tap.
- `wearing` holds ready-made outfits and holiday hats, such as a chef's hat on Meals. They fit a drawing with
  `viewBox="0 0 112 112"` and a head about 54 wide centered at 50, 36. For another shape, wrap it in
  `<g transform="…">{wearing}</g>`, or leave it out.
- For a photo or a finished picture, put the file in `web/public` and return `<img src="/buddy.png" alt="" width="100%" />`. The
  page can only load pictures that are part of the board, not from other websites.
- The classes `buddy-tail`, `buddy-eyes` and `buddy-breath` on parts of a drawing make them swish, blink and breathe.

This repository is public, so anyone can see what goes into these files, pictures included. What is typed into the board
itself stays in the `data` folder and is never uploaded.
