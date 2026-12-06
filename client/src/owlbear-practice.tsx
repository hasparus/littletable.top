import type { getAssetUrlsByImport } from "@tldraw/assets/imports.vite";

import { useState } from "react";
import { type Editor, Tldraw, useValue } from "tldraw";

import { trackerOrigin } from "../../src/owlbear-practice-source";
import { practiceActors, practiceInitiative, startPracticeEncounter } from "./gizmo-playground";
import { readListing, type Listing } from "./owlbear-extension";
import { TrackerPanel } from "./owlbear-tracker";
import "./owlbear-practice.css";

function PracticePanel({ entry, editor }: { entry: Listing; editor: Editor }) {
  const items = useValue("Practice party", () => practiceActors(editor), [editor]);
  return (
    <TrackerPanel
      editor={editor}
      entry={entry}
      items={items}
      selected={items}
      owner
      labels={{ add: "Add party to initiative", remove: "Remove party from initiative" }}
      update={(updates) =>
        editor.run(() => {
          for (const { id, value } of updates) practiceInitiative(editor, id, value);
        })
      }
    />
  );
}

export function OwlbearPractice({
  assets,
  license,
}: {
  assets: ReturnType<typeof getAssetUrlsByImport>;
  license: string;
}) {
  const [editor, setEditor] = useState<Editor | null>(null);
  const [source, setSource] = useState(trackerOrigin + "/manifest.json");
  const [entry, setEntry] = useState<Listing | null>(null);
  const [installed, setInstalled] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  async function review() {
    if (loading) return;
    setLoading(true);
    setError("");
    await readListing(source)
      .then(setEntry)
      .catch((error_) =>
        setError(error_ instanceof Error ? error_.message : "Could not read manifest."),
      )
      .finally(() => setLoading(false));
  }
  return (
    <main data-obr-practice="" data-gizmo-practice="">
      <div data-practice-canvas="">
        <Tldraw
          hideUi
          assetUrls={assets}
          licenseKey={license || undefined}
          onMount={(mounted) => {
            startPracticeEncounter(mounted);
            setEditor(mounted);
          }}
        />
      </div>
      <aside>
        <header>
          <img src="/icon-192.png" alt="" />
          <div>
            Little Table<small>Practice table</small>
          </div>
        </header>
        <h1>{entry?.name ?? "Install an Owlbear extension"}</h1>
        {error && <p role="alert">{error}</p>}
        {entry === null ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void review();
            }}
          >
            <label htmlFor="obr-url">Owlbear manifest URL</label>
            <input
              id="obr-url"
              type="url"
              required
              value={source}
              onChange={(event) => setSource(event.target.value)}
            />
            <button type="submit" disabled={loading}>
              {loading ? "Reading manifest…" : "Review extension"}
            </button>
          </form>
        ) : installed && editor ? (
          <PracticePanel entry={entry} editor={editor} />
        ) : (
          <>
            <p>
              Runs code from <strong>{new URL(entry.origin).host}</strong> in this practice session.
              The publisher can update that code automatically.
            </p>
            <button type="button" onClick={() => setInstalled(true)}>
              Install and open
            </button>
            <button type="button" onClick={() => setEntry(null)}>
              Back
            </button>
          </>
        )}
      </aside>
    </main>
  );
}
