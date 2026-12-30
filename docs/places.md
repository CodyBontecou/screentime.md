# Places from Whereday

Places labels each hour of screen time with where it happened: Home, Office, Moving or Unknown.
screentime.md never asks for location. [Whereday](https://apps.apple.com/app/id6761960794) records
visits and exports them to a folder each day; screentime.md reads those files, read-only, from a
folder the user picks. Nothing leaves the phone except inside notes the user exports.

## Setup

1. In Whereday, turn on Auto Export: format JSON, data Visits (All works too, but files are larger),
   saved to a folder in Files. Auto Export is part of Whereday's paid plan.
2. In screentime.md, Export › Settings › Places from Whereday › Choose Whereday folder.
3. The folder is checked (`scanFolder` in `client/places.js`, `folderReport` in `core/places.js`):

| State          | Meaning                                                          | Fix shown                  |
| -------------- | ---------------------------------------------------------------- | -------------------------- |
| `ready`        | At least one JSON file with visits                               | Settings appear            |
| `empty`        | No Whereday files                                                | Turn on Auto Export        |
| `wrong-format` | Whereday CSV, Markdown, GPX, KML or GeoJSON files, no JSON       | Switch Auto Export to JSON |
| `no-visits`    | JSON with points or outings only                                 | Set Data to Visits or All  |
| `pending`      | Files are still iCloud placeholders; their download is asked for | Check again                |

A day exported twice is listed as skipped (the newer file wins), as are files that aren't Whereday
JSON. Sample builds (`EXPO_PUBLIC_SAMPLE_DATA=1`) write fictional Whereday files to
`Documents/Sample Whereday` and connect to that folder instead of opening the picker; Change then
opens the real picker, so a sample build can be pointed at a folder of test files.

Android's picked folders are `content://` document trees: files are read through the URIs the
folder listing returns, never built from the folder's URI and a name (`listFiles` in
`client/places.js`, `readText` in `client/devices.js`).

QA: `.argent/e2e/places-whereday-sample.yaml` (iOS and Android) covers the sample folder;
`places-whereday-picker.yaml` (iOS) and `places-whereday-picker-android.yaml` pick a folder of
fictional exports made by `scripts/whereday-qa-files.mjs` through the system picker. Their headers
say how to put that folder on a phone.

## Input

Whereday's JSON exports (`ExportService.swift` in Whereday): `{ exportDate, visits: [...] }` for
Visits, plus `points` for All data. Per visit only `arrivedAt`, `departedAt` and `locationName` are
used (`address` stands in for a missing name). Coordinates, notes and the rest are dropped by
`parseWhereday`. The date in the file name (`Whereday - Wednesday 2026-12-02 - visits.json` by
default) decides which files are read; files up to two folders deep are found.

## Rules (`core/places.js`)

- A visit belongs to the file of the day it began, so a day reads its own file and one either side.
  Visits found twice are merged, preferring the copy that knows its departure.
- A visit with no departure (still there at export time) runs to the next arrival, else to now,
  and never more than 12 hours.
- Gaps between visits up to 2 hours are **Moving**; longer gaps, and time before the first or after
  the last visit, are **Unknown**.
- Each local clock hour (`localHourSlots`) gets the place that covers most of it, if that covers at
  least 20 minutes; else Moving if that covers 20 minutes; else Unknown. Ties go to the place reached
  first. Hours are never split, like hourly screen time.
- Screen time per place adds each hour's minutes to its label. Hours without screen-time records
  count nowhere (unknown, not zero).
- Both thresholds can be changed in Places › Advanced (5–55 minutes, 0–6 hours).

## Where it shows

- **Today**: a place strip under the hourly trend, lined up with its hours; the picked hour lists
  its parts; a By place card with top apps per place. Today's hours after the newest export show as
  waiting, not unknown, until Whereday's next export.
- **Trends**: Time by place for the week, each day split by place.
- **Place detail** (`/place`): one place over 7 days, its hours and top apps.
- **Notes**: Markdown gets a Place column, a `places:` frontmatter list and a Places table; JSON
  gets `place` and `placeKind` per hour and a `places` block; CSV gets a `place` column, last, so
  older readers keep working. Each format has its own toggle. Combined (all devices) notes don't
  have places yet.
- **Warnings**: a folder that can't be opened, no files yet, and no new files for 2+ days (Auto
  Export stopped or the folder moved).

Before Whereday is connected, Today and Trends show a dismissible card with Whereday's icon and a
Get button (the App Store page, or Google Play on Android), plus small "Add places" links.

## Whereday links

Whereday registers `whereday://` but has no links to single screens yet, so "Open Auto Export in
Whereday" and similar open the app where it was (`openWhereday`), or its store page when it isn't
installed. iOS needs `whereday` in `LSApplicationQueriesSchemes` (app.json) for that check. Links to
Export settings, a day's visits, Export now and renaming places need routes in Whereday.

## Not yet

- Places on the desktop app and in combined notes.
- Home and Work categories instead of place names.
- Whereday deep links (above), and closing the open visit in Whereday's export itself.
