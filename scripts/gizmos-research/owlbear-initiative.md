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
