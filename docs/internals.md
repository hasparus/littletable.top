# Internals

This file covers what the code does not say quickly: formats, invariants,
and why the security choices were made. Limits are in `src/limits.ts`.

## Secret layer

On a standalone account board, **Secret layer** switches the owner to an
editable overlay above the live shared canvas. The overlay opens at the
same page, zoom and position, and the selected tool follows the owner
between layers. Shared edits from other participants remain visible.
Both editors connect on load. On the shared canvas, the owner sees the
matching private page blurred behind shared shapes. The inactive editor
follows the active camera and stays hidden when the page has no match.
Only entering the secret layer can create a matching private page.

Search reads both layers wherever the owner is, and the layers stay in
separate rooms. Search uses each editor's live index. While the private
editor is loading, search can fetch `GET /rooms/<board>/secret/search`
with the secret pass. Both paths use `findableOf` in `src/search-list.ts`
and the same index (`client/src/layer-index.ts`). A result or place on
the secret layer says so. Choosing a shared result returns the owner to
the shared board. Each layer has one loader for the text stored for its images
(`client/src/stored-text.ts`), which the list, the live index and the reader
share, so text loaded while the layer was only listed is still there when it
opens. Only the layer in front reads new images
(`client/src/image-text.ts`). The search sheet's notice counts, over all
layers, the images whose stored text has not arrived or that someone is
reading, and for the layer in front also the images this browser will read.

The standalone bootstrap issues a separate signed `secretPass` only when
the account owns the board. The pass is tied to the issuing account session.
Signing out revokes its private access and closes its secret-layer sockets.
Private sync, rolls, uploaded images and text
readings use `/rooms/<board>/secret` with that pass. Its signed room ID and
Durable Object name are `<board>/secret`, and the images and readings live
under `boards/<board>/secret/`. Private image and reading responses use
`Cache-Control: no-store`. Shared passes, including the owner's ordinary
pass, open only the shared room. While the owner edits the overlay, the
shared editor receives document updates and suppresses outgoing presence.

Resetting the share link revokes previous passes for both rooms and keeps
both documents. Deleting the board closes both rooms and removes their
records and files. The public board and hosted boards have no secret layer.

## Sharing a page

**Share** copies the collaborative board link or exports the current shared
page as a PNG. Standalone owners can also publish that PNG at a read-only
link. Publishing again updates the image at the same URL. Unpublishing
revokes the link. Export and publication read only the shared editor.

## Images

A board's images live in one R2 bucket per deployment (`Files`) as
`boards/<board>/<sha256>`, behind the same pass that opens the board.

- The Worker reads the type from the bytes, never the name or declared
  type: PNG (and APNG), JPEG, WebP, GIF, AVIF and SVG. It hashes the bytes
  itself, so an image is stored once per board. The board's Durable Object
  keeps the ledger, so quota and rate hold across Workers.
- An `<img>` cannot send an Authorization header, so
  `POST /rooms/<board>/files/access` trades the pass for a cookie:
  `tabletop-files=<the pass>; Path=/rooms/<board>/files; Secure; HttpOnly;
SameSite=Strict`. It lasts as long as the pass and is read only on
  `GET`/`HEAD` of that path, so uploads still need the header and a page
  elsewhere cannot spend it. A signed URL would change every four minutes
  and defeat the browser's cache; the cookie keeps one address per image.
- Files are served with the sniffed type, `nosniff`,
  `private, max-age=31536000, immutable`, `Cross-Origin-Resource-Policy:
same-origin` and `Content-Security-Policy: default-src 'none'; style-src
'unsafe-inline'; sandbox`. An SVG also gets `Content-Disposition:
attachment`; tldraw sanitises SVGs before upload.
- Deleting a board removes every object under its prefix. Deleting a shape
  removes nothing: undo brings it back, and the image may sit in other
  shapes or an exported .tldr.
  TODO: a sweep that deletes an object once no asset record has pointed at
  its hash for 30 days.
- The client redraws a still JPEG, PNG or WebP over 4096 px or 10 MiB to
  fit. 4096 px keeps an A4 page at 300 dpi and a 12 MP photo untouched.

## Avatars

Pictures are never hot-linked. The Worker copies each into the bucket as
`avatars/<sha256>` and serves it itself, so images stay `'self'` and no
player's browser contacts the identity provider or the host.

- The copy (`src/avatars.ts`) is `https` only, refuses address literals and
  local names, and checks every redirect hop again. It takes PNG, JPEG,
  GIF, WebP or AVIF, not SVG. If the copy fails, the person keeps an
  initial and the request still succeeds.
- Hosted mode: the board's Durable Object copies the pass's `avatar` claim
  from `HOST_ORIGIN` only, and again only when the claim changes.
- `GET /rooms/<board>/files/avatars/<sha256>` answers only for someone who
  has been on that board; any other hash is a 404.
- The room overwrites the user id, name and `meta.avatar` of every presence
  push with what the pass says (`src/presence.ts`), so a client cannot
  appear as someone else.
- Avatars are shared across boards and accounts, so deleting a board leaves
  them.
  TODO: deleting an account (not built yet) must delete its picture once no
  account and no board's `people` row names its hash.

## Documents

A document is a board record of type `doc`: a fixed card with rich text
that scrolls while someone writes in it. `src/board-schema.ts` adds it to
tldraw's schema, and the room, the MCP ops, .tldr import and the browser
all use that one schema. Its text may take up to 200,000 bytes of JSON.
Documents use tldraw's font style: Draw, Sans, Serif or Mono. Select a
card to use the board's font picker. The choice applies to the whole
document, including its pinned window, syncs with the board and is
included in exports. A schema migration keeps older documents in Sans.
Documents also use tldraw's color style, painted as frosted glass: the
pencil color, mixed into the card's own color and then with 60% of the
board's background, covers 80% of a 20px blur of whatever lies behind.
Neutral is the default: it adds no pencil color and only 30% of the
board's. Black and White are a solid soft black and off-white, the same in
both themes. Exports
cannot blur, so there the color is mixed into the board's background and
hides what it covers.
Two people writing in the same paragraph at once keep only the later
edit, as with any tldraw text.

## Pins

A person can pin a document or an embed to their screen from the
board's context menu. The pin lives in that browser (`localStorage`,
per board layer); a pinned window can be moved and resized and on a
phone shows above the toolbar. Writing in a pinned document updates the
board's record. **Show to everyone** (owners and managers, shared layer
only) posts `/rooms/<board>/pin`; the room checks the drawing is a
document or an embed and asks every other connected screen to pin it.
Nothing about a pin is kept in the board.

## Search

Search runs in the person's own browser (`client/src/search-*.ts`, on
MiniSearch). Neither the query nor the result's flash is synced or sent.

## Text in images

Text in a board's images is read in people's browsers and joins the search.
Nothing is read on a server or by an outside service, and the text is only
ever shown as text.

- The uploader's browser reads an image right away. Others fill in unread
  images by claiming one from the board's Durable Object under a 30 s
  lease, so two browsers never read the same image. After three failures
  of an image with one engine version the board stops handing it out.
- Two engines run in a worker of this origin: Tesseract (tesseract.js,
  `tessdata_fast` `pol+eng`) and PP-OCRv6 tiny on onnxruntime-web
  (`client/src/ppocr.ts`). A device without WebAssembly SIMD, with under
  4 GB of memory or saving data runs Tesseract alone. A failed WebAssembly
  start can hang, so each engine has a time limit.
- `client/src/text-filter.ts` drops what engines read off a map's
  mountains and trees. On the 14 evaluation fixtures it keeps 93% of the
  names people search for and cuts junk words from 379 to 81.

### The stored result

One JSON object per image and engine version, in R2 as
`boards/<board>/<sha256>.ocr.<engine>-<version>.json`, format `ocr/1`:

```json
{
  "format": "ocr/1",
  "image": { "sha256": "…", "width": 2048, "height": 1536 },
  "engine": { "name": "ppocr", "version": "v6tiny.1", "model": "…", "params": { "detMaxSide": 960 } },
  "source": "uploader",
  "createdAt": "2026-11-23T10:00:00.000Z",
  "lines": [{ "box": [x0, y0, x1, y1], "quad": [8 numbers], "words": [{ "t": "Zatoka", "c": 0.92, "b": [x0, y0, x1, y1], "q": [8 numbers] }] }]
}
```

Pixels are the image's as the board shows it (EXIF orientation applied),
lines in reading order, `q` a word's corners clockwise from its top left
(PP-OCR only); `source` is `uploader` or `peer`. The engine keys are in
`src/text-result.ts`; a new model or new parameters get a new key, read
beside the old.

| Route                                          | Does                                                                 |
| ---------------------------------------------- | -------------------------------------------------------------------- |
| `GET /rooms/<board>/files/text`                | `{"stored", "reading", "failed"}`: `{hash, engine}` pairs            |
| `POST /rooms/<board>/files/text/claim`         | `{"candidates", "engines", "prefer"}` → a lease on one image, or 204 |
| `POST /rooms/<board>/files/text/renew`         | `{"lease"}` → 204, or 409 once it ran out                            |
| `POST /rooms/<board>/files/text/release`       | `{"lease", "failed"}` → 204                                          |
| `PUT /rooms/<board>/files/<sha256>/text/<key>` | Stores a reading: 201, or 200 with the one already stored            |
| `GET /rooms/<board>/files/<sha256>/text/<key>` | A stored reading, cached for good as an image is                     |

The Worker treats a reading as untrusted. The image must be one of the
board's and not an SVG; the stated size must match the stored image's
header (`src/image-size.ts`; a JPEG's EXIF orientation applied, other
formats accepted either way up); boxes lie inside it; confidences are in
[0, 1]; words are NFC-normalised with control, format and space characters
removed; at most one word per 64 pixels of image. It stores its own rebuilt
copy with its own timestamp. The first valid reading per image and engine
wins. Readings count against the board's 256 MiB and go with the board.

### Self-hosted files

Under `/assets/ocr/`, each with its content's hash in its name (Tesseract's
language data in a hashed folder, as it fixes the names), fetched only when
a browser reads an image. The page's policy adds only `'wasm-unsafe-eval'`
and `worker-src 'self'`: tesseract.js starts its worker from its file here,
never a blob: URL, and runs single-threaded without cross-origin isolation.
The first reading downloads about 15 MB.

| File                                       | From                                                        | Licence    |
| ------------------------------------------ | ----------------------------------------------------------- | ---------- |
| tesseract.js 6.0.1 worker                  | npm `tesseract.js`                                          | Apache-2.0 |
| Tesseract core, SIMD and plain (LSTM only) | npm `tesseract.js-core` 6.1.2                               | Apache-2.0 |
| `pol`, `eng` traineddata (`client/ocr/`)   | tesseract-ocr/tessdata_fast 4.1.0, gzipped                  | Apache-2.0 |
| onnxruntime-web 1.31.1 WebAssembly         | npm `onnxruntime-web`                                       | MIT        |
| PP-OCRv6 tiny detector and recogniser      | PaddleOCR's `PP-OCRv6_tiny_{det,rec}` ONNX inference models | Apache-2.0 |
| The recogniser's dictionary                | that model's `inference.yml`, as JSON                       | Apache-2.0 |

SHA-256 of the vendored files:

| File                     | SHA-256 (traineddata before gzip)                                  |
| ------------------------ | ------------------------------------------------------------------ |
| `pol.traineddata`        | `c4476cdbc0e33d898d32345122b7be1cbf85ace15f920f06c7714756e1ef79b2` |
| `eng.traineddata`        | `7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2` |
| `ppocr-v6-tiny-det.onnx` | `193bab7a04fca699a6c82e6abb5b81bdb28177f0abd4062552b04908dafb19f8` |
| `ppocr-v6-tiny-rec.onnx` | `9ef676d6ed3c88256a2d92c640c44f25b0c40947e111b14b8be8f594091563e6` |

## .tldr files

The board's menu downloads the whole board as a tldraw file, images
embedded as `data:` URLs, so it opens in any tldraw app. Importing one:

- A board holds at most 40 pages. A file that would pass that is refused
  whole, before any image is uploaded.
- The file's pages are added after the board's own. On an untouched board
  they replace the empty page. The public board keeps its Landing Page.
- An id the board already uses gets a new one, with parents, bindings and
  image references following, so opening a file twice gives two copies.
- The board reports file reading, validation and image upload progress.
  Embedded images are uploaded before the pages are added. If an upload fails,
  the board shows its reason and adds no pages.
- The importer migrates older schemas and refuses newer ones. The editor fits the
  first imported page to the viewport and keeps its own document and session records.

## Dice

The room gives each new physical roll a random 32-bit seed. The room and
clients simulate the same bodies in one tray. The room records the faces
when the dice stop. Later collisions can move those dice without changing
the recorded result.

Each die leaves the tray one minute after its throw. Later throws do not
extend that minute for other dice. Holding a resting die reveals a trash
zone in the upper right of the tray. Dragging at least 4 CSS pixels and
releasing in the zone hides that die for the viewer until reload or expiry.
The die still participates in shared collisions. Releasing a drag elsewhere
throws the die, even after crossing the zone. Tapping leaves the die in
place. Keyboard activation still rerolls it.

A d2 is a coin. Its seed picks one of two historical designs, so everyone sees
the same one. Heads are 1: the bird of the Princes Polonie denar and the head of
Roma on the Sulla denarius. Tails are 2: the cross and the chariot. `scripts/coin/bake.sh`
sculpts both with [Baku](https://github.com/anomalyco/baku) and writes a map of
each coin's slopes and polish. The renderer lights it as worn silver, with the
player's color as a light tint and a colored sheen. A landing coin rings, and
other dice click. The coin is thrown upward and flips end over end. Its rim is almost fully rounded, so it topples instead of coming to
rest standing up. Polish notation calls it `k2`.

A flick starts locally on release. The die's prior seed and index determine
its next spin, so another player's throw cannot consume it. This makes
flicks predictable. Only the room can confirm a pickup and publish a result.

`client/src/dice-playback.ts` orders pending flicks alongside room events.
If a matching flick started on a resting tray, confirmation keeps the bodies
in place and updates their timing. When order or timing changes a collision,
the client replays the affected events from a checkpoint. Only the displayed
position and rotation ease into a correction. The simulation always uses the
room's event order.

Enter an expression in the dice tray. Join groups with `+` and put an optional
integer bonus or penalty at the end, as in `2d6 + d20 + 3`. A die uses `d` or
Polish `k`, so `3d6kh2` and `3k6kh2` mean the same thing. The letters can be
uppercase or lowercase, and spaces are allowed around the operators.

| Expression          | Rule                                    |
| ------------------- | --------------------------------------- |
| `3d6kh2` or `3d6k2` | Keep the two highest                    |
| `2d20kl1`           | Keep the lowest                         |
| `4d6dl1`            | Drop the lowest, equivalent to `4d6kh3` |
| `4d6dh1`            | Drop the highest                        |

A roll has 1–20 dice and up to 256 characters, with a modifier from −1,000 to
+1,000. Each rule applies to one group and may keep or drop between one die
and the entire group. When a rule splits tied results, it keeps the earlier
dice in the group. `adv`, `dis`, exploding dice, rerolls and success counting
are outside the grammar. The chat commands `/roll` and `/r` use the same
parser.

Both layers use the shared board chat. Switching layers preserves the open
window and draft. The room accepts 20 messages a minute from each person.
On the public board, where a guest costs nothing to make, the Worker also
accepts 20 a minute from each address.

The Worker validates the expression and stores it alongside the raw dice.
`src/dice-notation.ts` derives the kept dice and total from those two inputs.
Dropped dice are dimmed as they settle, using the d100 result mark's timing.
Rolls without an expression count every die.

The tray takes the shape of the thrower's dice area. The client sends the
area's width-to-height ratio with the roll, between 0.4 and 2.5, and every
client builds the same tray from it (`trayOf` in `client/src/dice-physics.ts`).
The tray grows the 10 × 14 base tray along one side, so the thrower sees the
dice at the base size, filling the screen. Other screens fit the whole tray and
leave empty bands where their shape differs. A reroll stays on the tray of the
roll it came from. Like a flick's launch, the ratio travels only with the live
roll, and rolls without it use the base tray.

The simulation keeps one rule from the seed to the last frame: it uses only
`+ - * /`, `Math.sqrt`, `Math.abs`, `Math.min`, `Math.max`, `Math.floor`
and `Math.imul`, with a fixed step (1/240 s), solver iteration count and
body order. Those are exact in every JavaScript engine; `sin`, `cos`,
`atan2`, `pow` and the rest are not. A physics engine in WebAssembly would
also need a wider Content-Security-Policy.

- `test/dice-exact.test.ts` runs a throw with every other `Math` function
  stubbed to throw.
- `e2e/tests/dice-determinism.spec.ts` compares 200 seeded throws and
  subsequent flicks in Chromium, Firefox, WebKit and Node.
- `test/dice-playback.test.ts` covers confirmations, competing pickups,
  missing events and reconnects. Players on an older physics build may need
  to reload after a deployment.

The rule does not bind the renderer: nothing it computes feeds the frames.
Numerals are centred by their ink, from `client/src/dice-numeral-centres.ts`;
after changing the font, `node e2e/numeral-centres.ts` rewrites it.

A list in braces after the sides names the results in order from 1, as in
`d2{heads,tails}`. Each side needs one name. The room stores the name on the
landed die. The toast, the log and chat show the names in place of the total
unless the expression changes the sum, as in `2d2{0,1} + 1`. Picking it up for a new throw drops the names.

## Pings

"Ping here" in the board's context menu sends `POST /rooms/<board>/ping`
with the page and point. The room keeps the ping as a chat line with an empty
text and a `ping` column (JSON: `page`, `x`, `y`) and sends that line to
everyone, so the chat is the record and the drawing is untouched. Each screen
names the page and the smallest place holding the point when it shows the
line, so later renames carry through.

The room accepts one ping every 3 seconds from each person. On the public
board the Worker also accepts 20 a minute from each address. The secret
layer has no chat, so it has no pings.

## Standalone mode

The Worker answers the host contract itself: `POST /api/b/<share
code>/bootstrap` on its own origin, with passes signed by its own key
(`iss` `tabletop`, `aud` `tabletop-standalone`).

### Data

Live board state stays in the board's Durable Object. D1 (`migrations/`)
keeps what is listed or looked up across boards: `accounts`, `sessions`,
`boards` and `visits`. A link names a board by its share code, and
looking up a code needs an index across all accounts. D1 has that index.
The public board uses a fixed room ID outside the account board ID space.
It has no owner or D1 row. Its first bootstrap schedules a Durable Object
alarm that runs every six hours on UTC boundaries. The server timestamps
new shapes, caps their opacity at 50% once they are 24 hours old and
removes them once they are 48 hours old. Each sweep syncs to connected
visitors. Surviving arrows keep a saved endpoint when their target expires.
After an additional sweep interval, the room reclaims unused uploads, their
OCR results and their asset records. Existing shapes without timestamps
start aging when this feature is enabled. The client renders the landing
note outside the shared document.

### Sessions and CSRF

- Sign-in is a redirect with `state` and a PKCE verifier in a short-lived
  sealed cookie. A `return` that is not a path on this origin becomes `/`.
- The session cookie is `__Host-tabletop-session`: Secure, HttpOnly,
  SameSite=Lax, 30 days. Only a SHA-256 of its token is stored.
- Every state-changing route needs `Origin` equal to the tabletop's own and
  a JSON body, which no other origin sends without a preflight. Owner
  actions and sign-out also need `X-CSRF-Token`, from `GET /api/boards` or `GET /api/me`.
- A guest's id and name live in `__Host-tabletop-guest`, signed under its
  own audience. The public board assigns guests a name immediately and keeps
  it in `__Host-tabletop-public-guest`. Share links still ask new guests for
  their names.
- Board actions name the account in their queries, so someone else's board
  answers 404 and nothing changes.
- The limits' client IP comes from `CF-Connecting-IP` only; the limiter
  stores a hash of it.

### Routes

| Route                                     | Does                                                                                           |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `GET /`                                   | Opens the shared public whiteboard                                                             |
| `GET /boards`                             | Sign-in and the account's boards                                                               |
| `GET /auth/sign-in`, `GET /auth/callback` | The redirect sign-in                                                                           |
| `POST /auth/sign-out`                     | Ends the session; answers `{"redirect"}`, the provider's sign-out                              |
| `GET /api/me`                             | `{"account": {"id", "name", "avatar"}, "csrf"}`; both null when signed out                     |
| `GET /api/avatars/<sha256>`               | The signed-in account's own picture; 404 for anyone else's                                     |
| `GET /api/boards`                         | `{"account", "csrf", "owned", "visited"}`; a visited board's `shareCode` is null after a reset |
| `POST /api/boards`                        | `{"title"}`: makes a board (201)                                                               |
| `POST /api/boards/<id>/rename`            | `{"title"}`, owner only                                                                        |
| `POST /api/boards/<id>/reset`             | New share code and link version; puts out everyone on the old link. Owner only                 |
| `POST /api/boards/<id>/delete`            | Forgets the board and wipes its room (204). Owner only                                         |
| `GET /b/<share code>/preview.png`         | Branded link image with the shared board thumbnail when available                              |
| `POST /api/b/<share code>/bootstrap`      | The pass request of the host contract                                                          |
| `POST /api/public-board/bootstrap`        | Issues a member or guest pass for the public board                                             |

Board creation also accepts `"language": "pl"` to start with a Polish page name.

### The page before the editor loads

The editor is a large script, so the page carries the board's interface as
plain HTML and shows it at first paint.

- `client/src/board-prerender.tsx` draws tldraw's menu, toolbar, style button
  and zoom panel, and the board's own top-right controls, with tldraw's class
  names. tldraw's stylesheet then places them exactly where the live ones go.
  The build (`vite.config.ts`) renders this to HTML for the phone, tablet and
  desktop arrangements; `client/src/prerender.css` shows the one that fits.
- The built page keeps this HTML and its resource hints in
  `<template data-for="...">` elements. The Worker (`src/site.ts`) unwraps the
  ones for the page asked for and drops the rest. In hosted mode the page is
  served as built, so the client decides (`client/src/prerender.ts`).
- The Worker reads cookies without checking them, only to choose what to show:
  "My boards" for a member, and no interface for a guest who has not given a
  name. Nothing private is in this HTML.
- The prerendered controls are inert. The live interface removes them in the
  same frame it mounts, so nothing moves.
- Until then the prerender must paint over the live board, which shows its
  loading screen. `[data-board-root]` is therefore always a stacking context:
  through `position: fixed`, and on iOS through `isolation: isolate`.
- React cannot hydrate this HTML. tldraw renders an empty container on the
  server, and its interface only after the store connects in the browser.
  `e2e/tests/prerender.spec.ts` compares the places of the two.
- When tldraw changes its layout, the prerender must follow. That test fails
  when the two differ.

### Link previews

The current share link automatically includes the shared thumbnail when one
exists. The image route looks up the current share code on every request.
Old links and deleted boards get the generic image. Apps that fetch previews
can keep their own copies of earlier cards.

The Worker uses the same Photon library as thumbnail validation to composite
the branding and transparent drawing onto the light version of the board's
saved background. The color comes from the board room's drawing settings.
The Worker reuses the rendered card while the artwork, thumbnail, and color match.
Missing thumbnails or a failed render get the generic card.

### Frames

A board can show other sites, and other sites can show a board.

- **Embeds on a board.** A pasted YouTube or Figma link becomes tldraw's embed
  shape. Any other link stays a bookmark. The page's policy allows frames only
  from those sites (`EMBED_FRAMES` in `src/site.ts`), and the editor offers only
  the matching embeds (`EMBEDS` in `client/src/board-editors.tsx`). tldraw's
  frame sends the board's origin as referrer, never the path with the share
  code.
- **A board inside another site.** Only a standalone board page (`/b/<code>`)
  leaves with `frame-ancestors *` and without `X-Frame-Options`. Every other
  page, and every hosted page, refuses to be framed.
- A browser sends no `SameSite=Lax` cookie from a frame inside another site. The
  person in the frame is therefore always a guest, also when they are signed in
  here, and gives a name on each visit. A site that frames a board can trick
  that guest's taps, but it holds the share link and can already do all a guest
  can.
- Images are read with the files cookie, which is `SameSite=Strict`. A framed
  client asks for `files/access?framed` and gets a `SameSite=None; Partitioned`
  cookie, which the browser keeps apart for each embedding site.
- Links followed in a frame open a new tab (`client/src/framed.ts`), because the
  page they lead to refuses to be framed.

### The sign-in provider

`src/standalone/provider.ts` is the one seam; `src/standalone/workos.ts`
implements it for WorkOS AuthKit with plain `fetch`. The Worker drops
WorkOS's access and refresh tokens after sign-in; its own session decides
who is signed in. Tests never call WorkOS: `e2e/fake-workos.ts` answers
instead.
