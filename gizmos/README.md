# Gizmos

Open `/dev/gizmos` to play with the packages in this checkout. The practice table starts with a tarot deck, an explosion button, and a spotlight rail. The drawer holds the full lineup. Reload to reset. To try one on its own, open `/dev/gizmos?gizmo=spotlight-rail`, `?gizmo=spotlight-sliders`, or `?gizmo=initiative`. Open `/dev/gizmos?empty` to try a first installation.

| Package                                           | At the table                                                                                                                                                                                                                          |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Tarot deck](tarot/gizmo.json)                    | Tap to deal a spread. Lift from the deck and place face down, or toss to reveal. Loose cards coast when tossed and keep their side up. Tap one to turn it over. [Artwork credits](tarot/ARTWORK.md)                                   |
| [Spotlight rail](spotlight-rail/gizmo.json)       | Edit the name strips. Drag the brass marker to another strip or click the peg beside a name. With the marker focused, use the up and down arrow keys.                                                                                 |
| [Spotlight sliders](spotlight-sliders/gizmo.json) | Give each player a fader. Slide it from 0 to 100 to track as much or as little spotlight as your table likes. Click the label to rename it.                                                                                           |
| [Initiative tracker](initiative/gizmo.json)       | Press the arrow to advance a turn or click a portrait to go straight to that character. Drag portraits to reorder, or focus a portrait and press left or right. Add a character with **+**. [Portrait credits](initiative/ARTWORK.md) |
| [Explosion button](explosion/gizmo.json)          | Press the red cap for a spring recoil and a short screenshake. Reduced motion keeps the board steady.                                                                                                                                 |
| [Round counter](round-counter/gizmo.json)         | Press the dial to advance the round. The package supplies the PsychoScript rule.                                                                                                                                                      |
| [Camp watch](camp-watch/gizmo.json)               | Choose the next watch on the shared clock. The package supplies the HTML, controls and state.                                                                                                                                         |

The explosion button uses “Explosion FX” by DRAGON-STUDIO under the Pixabay Content License. [Sound source](https://pixabay.com/sound-effects/film-special-effects-explosion-fx-425453/) · [License](https://pixabay.com/service/license-summary/)

## Install on a shared board

Open **Gizmos** from the board menu. A new board opens the marketplace. Once a piece is installed, the menu opens the drawer and **Browse marketplace** takes you back to the catalog.

Owners can install an [official listing](registry.json) or paste a public GitHub folder or `gizmo.json` link. Browsing loads only listing metadata and thumbnails. Install resolves the link to a commit and fetches the manifest. The drawer opens with the installed piece in view. Anyone at the table can drag the piece onto the board, or tap it or press Enter to place it at the center.

The owner can remove a package from the drawer. Removing it stops its code on connected boards. Placed pieces retain their data and can resume when the same revision is installed again.

Participants can request a listing or paste their own link. The owner sees the package source and who requested it, and can install or decline it. Requests survive the owner being away. Repeated requests for the same source share one decision.

To propose a listing for other boards, choose **Public marketplace** in the link form. Each GitHub revision gets a [registry review PR](registry/README.md).

An assistant connected to the board MCP can call `validate_gizmo` with the JSON text before publishing. After committing the package to a public repository, call `propose_gizmo` with its commit permalink and a writable board ID. The owner receives the normal installation request.

A fork is a separate package. For example, copy the explosion directory to a public repository, replace the cap artwork or change `effect` to `"none"`, commit, and install that permalink. Each installation stays on the selected commit.

## What a package can do

Version 1 reads a commit-pinned JSON manifest with package-relative raster images. For custom interactions, use an HTML artifact or a PsychoScript button. Decks, trackers and buttons also have built-in renderers. The host handles pointer and keyboard input, multiplayer state, reduced motion, and sound preferences. A button can supply a package-relative MP3 in `sound`, opt into Hand-mode taps with `pressWhilePanning`, and supply a `burst` image. Its `effect` can specify a shake duration (1–720 ms) and up to 16 pixel offsets (±24 per axis). The host returns the canvas to rest and respects reduced motion. The original `"shake"` preset remains available. The image is a square five-by-five sprite sheet played across each row in order. Reduced motion shows one frame fading out. A deck supplies its card identities, names, dimensions, faces, and back. The room owns the shuffle and draw order.

A tracker declares its `layout` in `gizmo.json`. Choose `rail` for a brass marker and reorderable name strips, `sliders` for a vertical stack of independent horizontal sliders with stops every ten points, or `initiative` for an ordered party. Supply a package-relative `token` image to skin the marker or fader knob. For initiative, supply a `portraits` array of up to 24 raster files. Portraits are assigned in roster order and stay with the character through a reorder. The tracker starts with the names at the table. Anyone with board editing access can edit the roster. A tracker without a layout keeps the original spotlight counter behavior.

A shared board stores the installed manifest. Its images resolve on demand from the pinned public repository. Keep the source and its images available while a board uses it.

### HTML and JavaScript

Fork [Camp watch](camp-watch/gizmo.json) to supply an original interface. Set `kind` to `artifact`, put the self-contained markup, inline styles and scripts in `html`, and supply the starting JSON as a string in `initial`. The board creates a separate instance when a player places the piece. A player with edit access can change its state. The room checks the instance, page, lock and expected revision before saving.

Inside the sandbox, `window.gizmo.state` reads the current JSON value. Subscribe to updates with `window.gizmo.subscribe(render)`, and call `render()` once on startup. Disable editing when `window.gizmo.readonly` is true. Await `window.gizmo.save(nextValue)` and handle rejection when a competing edit wins or the board disconnects. State is limited to 4 KiB of UTF-8 JSON. Bundle dependencies into the artifact. The renderer's content security policy blocks external scripts, styles, images and fetch requests. Only place information intended for participants in shared state.

Set `presentation` to `"drawer"` on an artifact to open it inside the gallery. Everyone on the board opens the same installation state, and closing the drawer or reconnecting retains it. Removing the installation clears its drawer state. The default `"board"` presentation gives each placed copy independent state.

HTML is limited to 48 KiB. Embed images and fonts as data URLs.

### PsychoScript

Fork the [round counter](round-counter/gizmo.json) and edit `rule.source`. The `read()` host function returns the current round. The rule returns an object such as `{ round: round + 2 }`. The room accepts integer rounds from 1 through 9999, serializes simultaneous presses and persists the outcome. Invalid output leaves the round untouched. Shared boards run the evaluator in a Dynamic Worker with no board bindings or outbound fetch. The practice page uses a browser worker. The board Worker needs its `GizmoRules` Worker Loader binding for shared rule actions.

### Owlbear Rodeo Initiative Tracker

Open the tracker entry in the shared board’s Gizmo marketplace. The owner reviews the publisher and installs it for the board. Select encounter pieces on the board, open the tracker, then add the selection. The owner can show the tracker in the drawer, as a shared board piece, or in a floating window. Participants can open the installed tracker and advance turns. The owner can uninstall it. This adapter implements the Initiative Tracker’s SDK calls. Its hosted code can change at the publisher’s origin. To use a separately hosted build, configure `OWLBEAR_TRACKER_ORIGIN` with its HTTPS origin and serve the upstream manifest, popover and assets there.

After installation, the owner can choose **Gizmo gallery**, **Board piece** or **Floating window** under **Show tracker in**. The board piece has a shared position and size. A floating window stays on each participant’s screen when the board moves. Both use the same encounter and can remain open while the gallery is closed.

The [research notebook](../client/public/research/gizmos/index.html) compares options for scripting, distribution, and agent authoring beyond this format.
