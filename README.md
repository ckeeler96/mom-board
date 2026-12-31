# Mom Board

A private life dashboard. It runs either on an iPad by itself, or on a Mac in Docker and is used from a web browser.

**Ready now:** Home, Daily, Calendar, Planner, Goals, Weather, Bible, Books, Skin & Hair, Meals (with groceries) and Travel.
**Still to come:** see [backlog.md](backlog.md).

## On an iPad, with no computer

The iPad app is the whole board, kept on the iPad itself. It isn't in the App Store: it's added from Safari, then opens full
screen from its own icon and works without internet.

**Once, on GitHub:** Settings → Pages → Source: **GitHub Actions**. Then Actions → **iPad app** → **Run workflow**. This puts
the empty app at `https://<account>.github.io/mom-board/`. The address is public, but nothing anyone adds on the board is there.

**On the iPad** (iPadOS 18.6 or later):

1. Open that address in Safari.
2. Tap Share → **Add to Home Screen** → **Add**.
3. Open the board from its bluebird icon. The first time takes a minute.

- **Save copies.** Everything is on that one iPad, and removing the app from the Home Screen erases it. Settings → Copies saves
  the board to a file, best kept in iCloud Drive, and brings it back. A backup from the Mac version works too.
- **Updates** come by themselves after each push. They download when the app opens and show the next time it's opened.
- **Google Calendar:** Settings → Google Calendar shows her Google events on the board, and adds, changes and deletes them.
  It needs a free registration at Google once; the steps are on that page. After that she signs in once. The sign-in stays on
  the iPad and is left out of copies. Only events on a Google calendar are ever sent to Google. Events with guests, birthdays
  and calendars shared to look at only are changed in Google Calendar itself.
- **Not in the iPad app:** Oura, live plane positions, and reminders while the board is closed.

How it works is in [ipad/README.md](ipad/README.md).

## On a Mac (Apple Silicon or Intel)

1. Install and open [OrbStack](https://orbstack.dev) (lighter on the Mac, free for personal use) or
   [Docker Desktop](https://www.docker.com/products/docker-desktop/). Either one works; only one is needed.
2. In Terminal, in this folder, run `cp .env.example .env`, then `open -e .env` and fill in the
   password.
3. Run `docker compose up -d --build`.
4. Open <http://localhost:8081> and log in. A new board starts empty and asks for a name, a color, which tabs to
   show and whether to start a Bible plan.

**On an older Intel Mac,** the version of macOS decides whether Docker can run at all. Check it under Apple menu → About
This Mac. As of January 2027:

| macOS | MacBook Air models that stop here | What to install |
| --- | --- | --- |
| 15 or later | 2020 (Intel) | OrbStack or Docker Desktop, as above |
| 14 | 2018 and 2019 | [OrbStack 2.2.5](https://docs.orbstack.dev/downgrade), the last version for macOS 14 |
| 12 or earlier | 2017 and older | Neither one's current version runs. Run the board on a newer Mac and open it from this one's browser, as below |

The board itself is small: about 100 MB of memory while running, and under 1.5 GB for the web page's build during an update.

## Reach it from other devices (Tailscale)

The board only listens on the Mac itself, so nobody on the same Wi-Fi can open it. Your own devices
reach it over a private Tailscale network, at an address that stays the same at home or away.

1. Install [Tailscale](https://tailscale.com/download) on the Mac and on each phone, iPad or
   computer. Sign in to the **same account** on all of them.
2. On the Mac, run this once:

   ```sh
   tailscale serve --bg --tcp 80 tcp://localhost:8081
   ```

   If `tailscale` is not found, use `/Applications/Tailscale.app/Contents/MacOS/Tailscale` instead.
3. Run `tailscale ip -4` to see the Mac's address, such as `100.101.102.103`.
4. On the other devices, open `http://` followed by that address. On an iPhone or iPad, use
   Share → **Add to Home Screen** to open it like an app.

Tailscale encrypts the traffic between devices. The address belongs to this Mac: moving the board to
another Mac means a new one. Do not use `tailscale funnel`, which would put the board on the public
internet.

**Start by itself:** turn on starting at login in the settings of OrbStack or Docker Desktop, and
"Launch at login" in Tailscale's. The board and its address then come back after a restart. The Mac
must be awake for other devices to reach it.

## Connect an Oura ring (optional)

On the Mac, open Settings → **Oura ring** → **Set it up** and follow the steps. It needs an Oura account
with an active membership. Oura has each person register their own free "application", which gives the
Client ID and Client Secret to paste in. The board then shows sleep, readiness, activity and steps on
Daily and Home, and adds an Oura tab to the sidebar, starting with the last 30 days.

The Client Secret and sign-in are kept in the `data` folder and left out of downloaded backups, so
connect again after restoring one. If `PORT` changes, the Redirect URI at Oura has to change too.

## Data comes in, not out

Everything is stored in the `data` folder on the Mac. The app itself makes these outside requests, and
no others:

- **Flights:** near the time of a flight, it sends that flight's callsign to adsb.lol to look up the
  plane's position.
- **Oura, only once connected:** about once an hour it asks Oura for new numbers. It sends the sign-in
  details Oura issued and the dates it wants, nothing from the board.
- **Weather, once a town is chosen:** the rough position of each town on the Weather tab, to Open-Meteo and the
  US National Weather Service. Once a year it also asks Open-Meteo for past nightly lows in the main town, to work out
  the usual frost dates for the garden tips.
- **Books:** the title and author of a book, to Open Library, for its details and cover.

Flights, weather and books can each be turned off in `.env`; more about them is under "What it does".

There is no analytics or tracking, and the page is blocked from contacting any other server. ESV links open
esv.org only when clicked.

## Day to day

- **Update:** `git pull && docker compose up -d --build`
- **Stop:** `docker compose down`
- **Change the look:** Settings → Look has the colors, the background, and light, dark or automatic. Each device remembers its own.
- **The garden:** the scene on Home follows the seasons, and an egg appears in the nest for each quarter of the day's habits.
  They hatch when everything is done. To change the birds, their sayings or the garden tips, see [CUSTOMIZE.md](CUSTOMIZE.md).
- **Garden tips:** the card on Home follows the first town on the Weather tab: when frost usually comes and goes there, this
  week's forecast, and the birds of that region. Frost dates are typical ones, so check the forecast before planting.
- **Holidays:** the board dresses up for New Year's, Valentine's Day, Holy Week, Easter, Independence Day, Thanksgiving and
  Christmas, then goes back to her colors. The switch is under Settings → Look. The dates are worked out on the board.
- **Hide a tab:** Settings → Tabs. What's in it is kept, and it stops loading and updating until it's back on.
  Reminders already set still pop up.
- **Change the password:** edit `.env`, then `docker compose up -d`. Every device is signed out.
- **Time zone:** starts as Eastern, then follows the laptop whenever the board is open on it.
  Phones and iPads never change it.

## Where the data lives

Everything entered is in the `data` folder here, outside the containers. Updating, rebuilding or
removing the containers doesn't touch it, and Git ignores it, so `git pull` doesn't either. When an
update needs to change the database, a copy goes into `data/before-updates` first. The five newest copies are kept.

**Don't delete or move the `data` folder**, and don't run `git clean -x`, which deletes it.

Settings → **Download backup** saves everything as one file. To restore one, replacing all current data:

```sh
docker compose down
docker compose run --rm -T api python -m app.backup < ~/Downloads/mom-board-2027-01-01.db
docker compose up -d
```

## What it does

- **Daily** – habits and vitamins with streaks, on any days of the week; vitamin doses, up to six a day,
  where past days keep the dose taken then; Oura numbers once connected; water, mood and energy; a note
  for each day; and to-dos, which also show on the calendar when they have a due date.
- **Reminders** – for events and to-dos, with snooze. They pop up on the board, and as Mac notifications once allowed
  in Settings. The board has to be open in a tab or window; nothing is sent through an outside service.
- **Focus timer** – on Daily, keeps running on every page, and adds up the day's focus time.
- **Planner** – a week of to-dos to drag between days, the whole year on one page, and projects that group to-dos.
  "Wrapped" plays the year back as a short film, counted from what is on the board.
- **Goals** – goals with steps or a number to reach and a photo, challenges with a streak (30 days of walking, 30 days of
  reading, or your own), and vision boards. Photos are made smaller and kept in the board's own data.
- **Skin & Hair** – morning and evening routines for each day of the week, and a product list.
- **Calendar** – month and week views; one-time, all-day and repeating events; drag an event to move it, or
  change or cancel a single date of a series. Bible readings can be hidden.
  `GET /api/calendar` also includes trips, flights, drives and Bible readings.
- **Bible** – one-year plans (tap books in the order to read them and change it any time, Genesis to Revelation, or Old and
  New Testament together) and studies of individual books, paced or not. Progress, streaks, catch-up
  rescheduling and notes. Days are made equal by reading time, not by chapter count, since chapters run
  from two verses to 176: a year is about 10 minutes a day, never far from it. Lengths are word counts from
  the World English Bible (public domain), read at 200 words a minute. A study keeps the chapters a day you pick. Uses the 66-book Protestant canon. The ESV is copyrighted, so each chapter
  links to esv.org instead of including the text.
- **Meals** – saved recipes with ingredients and steps, and a week plan that can include guests and
  eating out. One tap adds the week's ingredients to the grocery list, scaled to the number of people.
  **Foods to avoid** marks recipes, planned meals and groceries that may have something on her list. It only compares
  words, so it can miss things: always read the label. The list is kept in the board's own data and sent nowhere.
  There is one grocery list, split by store and section, and it remembers where each thing goes.
- **Travel** – trips, flights, road trips, places, and `GET /api/travel/map` for the globe. A road trip is a
  list of stops in driving order. Lines run straight from stop to stop, and miles are an estimate
  (straight line plus a fifth) unless you type the real number, because looking up roads would send
  the route to an outside service.
  The globe plays each trip once and then rests, so it doesn't keep the Mac busy.
  "My map" is a globe to spin and tap: mark US states and countries as been or want to go. Trips fill it in by
  themselves, and a place can be taken off again.
  `GET /api/travel/flights/{id}/live` gives the plane's position.

**Towns and parks** come from [GeoNames](https://www.geonames.org) (CC BY 4.0), built into the app, so searching
them never goes online.

**Live tracking** uses [adsb.lol](https://adsb.lol), a free volunteer-run service. When it has no
signal (common over oceans) the position is estimated from the schedule and labelled `estimated`.
Only the flight's callsign is sent, and only around the time of the flight. Set
`LIVE_FLIGHTS=false` to turn it off.

**Weather** comes from [Open-Meteo](https://open-meteo.com) (CC BY 4.0) and US warnings from the
[National Weather Service](https://www.weather.gov). Only the rough position of the towns chosen on the Weather tab is
sent. Open-Meteo's free service is for non-commercial use, up to 10,000 requests a day; selling the board as a product
needs one of its paid plans. Set `WEATHER=false` to turn it off.

**Book details and covers** come from [Open Library](https://openlibrary.org), run by the nonprofit Internet Archive.
Only a title and author are sent. Covers are saved with the board's own data. A book added without internet is looked
up once the connection is back. Set `BOOK_LOOKUP=false` to turn it off.

## Make it hers

`web/src/custom.tsx` has an empty slot for each personal touch: a character on every page, something that flies across
Home, something standing in the flowers, a celebration, a card and special days. [CUSTOMIZE.md](CUSTOMIZE.md) shows how.

## How much of the Mac it uses

Under 100 MB of memory for both containers, limited to 640 MB in `compose.yaml`, and next to no processor time while
idle. The app that runs the containers uses more than the board does. In Docker Desktop, Settings → Resources can
limit it to 2 GB of memory; OrbStack gives memory back by itself.

## Development

One `compose.yaml` builds and runs both containers:

| Folder | Container | What it is |
| --- | --- | --- |
| `web/` | `web` | React interface, served by Caddy, which also passes `/api` to the other container |
| `api/` | `api` | FastAPI and SQLite; reachable only from `web` |

```sh
cd api && python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
.venv/bin/python -m pytest

cd web && npm ci && npm run dev   # live reload; needs the board running on port 8081
```
