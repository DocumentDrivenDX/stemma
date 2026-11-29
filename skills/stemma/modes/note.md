# Places and restricted sites

Read this before you record a place, or when a task touches a coordinate. Notes,
claims and relations are in SKILL.md.

## What you say when you record a place

**A location not marked restricted is public. Its position will be shown on maps
and written into exports.** Say this to the author whenever you record a
position. Where a site could be sensitive (an archaeological or burial site, a
protected species, a private home, a shelter, a sacred place), ask before you
write any position into the project, and restrict it if in doubt: you may
restrict a location, and only the author may make it public again. Marking a
site later does not recall what git history, earlier outputs or a model already
hold.

The mark covers one location. A place's name, a gazetteer identifier, a relation
such as `near`, another public location of the same place, prose and pictures can
still give the site away. Say so; Stemma cannot detect it.

## Records

Add them with `record add`; they take effect at once, unreviewed.

| Kind | Holds |
|---|---|
| `place` | `label`, optionally `feature_type`, `gazetteer` |
| `place_name` | `place`, `name`, optionally `period`, `evidence` |
| `place_location` | `place`, `certainty`, `method`, `evidence` (passages or sources), optionally `geometry`, `uncertainty_m`, `sensitivity` |
| `place_assertion` | `subject`, `relation`, `place`, `polarity`, `certainty`, `evidence` |

- One location for each source's statement of where a place is. Never merge or
  average two sources' positions.
- `uncertainty_m` is what the source states. Leave it out where none is stated;
  never read it from the number of digits.
- A location with no `evidence` is untraced. Do not make up a source, and do not
  look a name up to get a coordinate.
- Positions are decimal strings, longitude and latitude:
  `{"type": "Point", "positions": [{"lon": "…", "lat": "…"}]}`.

## Restricted sites

1. Record the location with
   `"sensitivity": {"class": "restricted", "release": "withhold"}` and **no
   geometry**. `record add` refuses an exact position there.
2. The exact position goes to the store outside the project. **Prefer that the
   author runs it themselves**, in their own terminal, so that the value never
   reaches you: `restricted set <location id> --input -`, then paste
   `{"geometry": {…}, "strings": ["other wordings to look for"]}`. If the author
   gives you the value, pass it on standard input only. Never write it to a file,
   a record, a note, the manuscript, a commit message or your reply.
3. A location already recorded with a position:
   `restricted mark <id> --class restricted --release withhold --actor model:<name>`
   moves the position into the store without printing it. Do not read the record
   file first. Then tell the author that git history and earlier outputs still
   hold it.
4. A broad area is shown only when the author chooses it:
   `restricted mark <id> --class restricted --release area --actor person:<name>`,
   then `record edit` with a broad `Polygon`, as the author's own words and
   choice. Never propose an area worked out from the exact position.
5. `--class public` is the author's decision only. Never run it with `person:`
   unless the author told you to make that location public.

**Do not run `restricted get`** unless the task needs the exact value and the
author has agreed: it sends the position to your model. Do not repeat what it
prints. Do not open files in the restricted store, and do not open a record or a
file that a `restricted.leak` or `coordinate.stray` finding names just to see
the value; tell the author the file and position.

The store is on the author's computer, in their user configuration folder unless
they name another with `--restricted-dir`. Stemma does not encrypt it or back it
up; say that once.

## Maps

`map argument [--chapter <id> | --branch <claim id>]` and `map places` print the
maps' data; `graph export` writes both for the whole project as
`stemma.maps.json`. Neither reads the restricted store.

The explorer, served by `browse` or exported with `graph export --page`, draws
both maps under "Argument map" and "Places", with the same items in a list. Send
the author there to see them. The argument map is of the whole project, a
chapter, or one claim's branch; a large drawing shows a part and says so, and the
list holds all of it. The places map has **no background**: no coastlines,
borders, or place names, only a grid of longitude and latitude. Do not describe
it as showing where a site lies on land, and do not add map data or ask a map
service about a position. In chat, give the list.

- **Argument map.** It shows only links that records state. Never add a link, or
  call two claims opposed, because their words suggest it. Pass on each
  `UNVERIFIED` mark with its reason. `no_support_judgment_for_this_stance` means
  only that support is not judged for opposing, qualifying or context evidence.
  A link with no mark is not shown to be right, and the map says nothing about
  whether the argument is sound.
- **Places map.** Give each location with its source and uncertainty, and keep
  two sources' locations apart. "Uncertainty unstated" is not "exact". Pass on
  what is not drawn and why, `Restricted: not shown` included; never fill it in.
  Pass on the warning where a public location stands beside a restricted one.

## Before something leaves the project

Run `scan release <output folder>`: it searches the project's files and what you
name for stored values and written coordinates, and gives positions only. It also
reads what picture files tell about themselves, and reports by kind, never by
value, a position or a person's name found there (`image.metadata`), comparing
positions with the stored ones. Pass on what it says it did not check, which
includes what pictures show, Word and EPUB files, git history and place names.
**A clean scan is not proof.** Never strip or rewrite a picture file yourself
unasked.
Where the store is not there, it says the stored values were not compared. No
finding stops a build or an export; say that the output can disclose the site and
let the author decide.
