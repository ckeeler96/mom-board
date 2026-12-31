# The iPad app

The same pages (`web/`) and the same server code (`api/app/`) as the Mac version, with no server. Python itself runs in the
browser ([Pyodide](https://pyodide.org)), so there is only one board to maintain.

| File | What it does |
| --- | --- |
| `build.mjs` | Builds the app into `dist/`: the pages, Python, the libraries in `api/requirements.txt` and the towns list |
| `bridge.py` | Hands requests to the server code. Queues its background work and its internet lookups |
| `engine.js` | Runs Python off the page, keeps the database in the iPad's storage and does the lookups |
| `sw.js` | Keeps the app's files on the iPad, so it opens without internet |
| `../web/src/ipad.tsx` | The page side: adding it to the Home Screen, starting up, copies |

Google Calendar (`api/app/google.py`) is the only thing here that signs in anywhere or sends changes out. The request is worked
through again each time Google answers, so the same change is only ever sent once.

Every change is stored before the page says it's saved, in one step, so a change is either all there or not there at all.

Build and try it: `npm ci && node build.mjs`, then `python3 -m http.server -d dist 8090` and open <http://localhost:8090>.
