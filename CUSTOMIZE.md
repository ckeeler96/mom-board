# Make it hers

Everything personal goes in one file: `web/src/custom.tsx`. It has six slots. Change one, set it to `null` to leave it
out, then run `docker compose up -d --build`. The iPad app updates by itself after a push.

| Slot | Now | Where it shows |
| --- | --- | --- |
| `buddy` | The bluebird | On nearly every page and in reminders. Tapping him brings petals and one of his sayings. |
| `flyer` | His mate, with a sprig of berries | Crosses the sky on Home once, then rests there. |
| `centerpiece` | A birdhouse | Stands in the garden on Home and on the bookshelf. Tapping it shows its words. |
| `celebration` | The pair, flying up | When every habit is done, a goal is reached or a focus timer ends. |
| `homeCard` | Garden and birds | One card on Home: what to do this week, for her town and its weather. |
| `extraDays` | Empty | Special days on the calendar in their own style, with a button to hide them. |

- **His sayings** are in `custom.tsx`. A family joke fits well here.
- **The drawings** of the birds, nest and birdhouse are in `web/src/Bluebird.tsx`.
- **The garden** on Home changes with the seasons. The flowers are in `web/src/Garden.tsx`.
- **The garden and bird tips** are in `web/src/gardenTips.ts`. They follow the first town on the Weather tab: its usual frost
  dates, its forecast and the birds of its region. Without a town, there's a general tip for each month.

Special days look like this:

```tsx
extraDays: { label: "Family days", icon: Star, days: [{ id: "mothers-day", day: "2027-05-09", title: "Mother's Day", detail: "Brunch" }] },
```

## A different buddy

Replace `bluebird` with a drawing of your own:

```tsx
buddy: {
  name: "Robin",
  sayings: ["Tweet!", "Good to see you"],
  art: ({ pose, happy, wearing }) => (
    <svg viewBox={pose === "peeking" ? "14 0 72 62" : "0 0 112 112"}>
      <ellipse cx="50" cy="80" rx="26" ry="28" fill="#8a6a52" /><circle cx="50" cy="36" r="26" fill="#8a6a52" />
      {wearing}
    </svg>
  ),
},
```

- `pose` is `"sitting"`, `"asleep"` (at night, and when a list is finished) or `"peeking"` (over the top of a card).
- `happy` is true for a moment after a tap.
- `wearing` holds ready-made outfits and holiday hats, such as a chef's hat on Meals. They fit a drawing with
  `viewBox="0 0 112 112"` and a head about 54 wide centered at 50, 36. For another shape, wrap it in
  `<g transform="…">{wearing}</g>`, or leave it out.
- For a photo or a finished picture, put the file in `web/public` and return `<img src="/buddy.png" alt="" width="100%" />`. The
  page can only load pictures that are part of the board, not from other websites.
- The classes `buddy-tail`, `buddy-eyes` and `buddy-breath` on parts of a drawing make them swish, blink and breathe.

This repository is public, so anyone can see what goes into these files, pictures included. What is typed into the board
itself stays in the `data` folder, or on the iPad, and is never uploaded.
That includes health details such as allergies: add those on the board, under Meals → Foods to avoid, not here.
