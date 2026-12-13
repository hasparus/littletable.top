# Owlbear Initiative Tracker practice session

Open `/dev/gizmos/?owlbear`. Review the v1 manifest, confirm the publisher and open the popover. Choose **Add party to initiative** to invoke the tracker’s registered context-menu action on the three practice tokens. Edit a score in the tracker and advance the turn. The popover writes initiative metadata to tldraw shapes through its own bundled SDK. The active token fills in on the board. Reloading resets this single-owner practice session.

The default manifest belongs to [Owlbear Rodeo’s Initiative Tracker](https://extensions.owlbear.rodeo/initiative-tracker). The recording uses the upstream [9cb103f source](https://github.com/owlbear-rodeo/initiative-tracker/tree/9cb103fd7874d808501251f9aee5c0349ff65c9e), built unchanged with its original lockfile and served from a separate origin. The publisher’s hosted endpoint returned a browser challenge from the recording environment.

To reproduce the recording locally with Yarn Classic and the Little Table dev server bound to 127.0.0.1, serve the extension in a second terminal:

```sh
git clone https://github.com/owlbear-rodeo/initiative-tracker.git
cd initiative-tracker
git checkout --detach 9cb103fd7874d808501251f9aee5c0349ff65c9e
yarn install --frozen-lockfile --ignore-scripts
yarn vite build
yarn vite preview --host 127.0.0.1 --port 4329 --strictPort
```

Enter `http://127.0.0.1:4329/manifest.json` in the practice form. Only the loopback practice page accepts the loopback publisher. The frame has a sandboxed origin and can send the parent a small set of SDK requests about the practice scene. Its scripts execute inside that frame. This experiment covers session installation, reading and updating the three tokens, popover sizing and turn advancement. Persistence, multiple participants and other SDK methods remain outside this fixture.

## Shared boards

In the Gizmo marketplace, paste `https://initiative-tracker.owlbear.rodeo/manifest.json` into **Install from a link**. The owner reviews the publisher and installs it for the board. A participant opens it explicitly. The owner selects named shapes or images and adds them to the encounter. Each participant can edit an enrolled piece’s score or advance the turn. The tracker reads the selected or enrolled pieces' IDs, names and initiative metadata. The drawing synchronizes those fields across clients and retains them on reconnect. The owner can uninstall the extension while the room is in use.

For a self-hosted build, paste its own manifest link. The Worker setting `OWLBEAR_TRACKER_ORIGIN` identifies legacy installations. Host `manifest.json` and the built popover at their original paths. Serve the manifest and module assets with anonymous CORS and permit the board to embed the popover. Changing publishers requires a fresh owner installation. Each publisher may update its own code at that origin.

The two-browser acceptance test serves the pinned upstream build at the publisher origin through Playwright. `e2e/fixtures/owlbear-initiative.tar.gz` contains the unmodified source, original Yarn lockfile, production build, GPL license and dependency notices at revision `9cb103fd7874d808501251f9aee5c0349ff65c9e`. Build with Yarn Classic 1.22.22 using the commands above and run `yarn licenses generate-disclaimer` for the notices. The test reads this fixture offline.
