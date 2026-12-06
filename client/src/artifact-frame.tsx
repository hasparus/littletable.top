import { T } from "@tldraw/validate";
import { useEffect, useLayoutEffect, useRef } from "react";

import { type ArtifactSnapshot, artifactValue } from "../../src/gizmo-packages";

const request = T.object({ revision: T.integer, value: artifactValue });
type Save = (update: ArtifactSnapshot) => Promise<boolean>;

function listenForEdits(port: MessagePort, save: Save) {
  let pending = false,
    nextSave = 0;
  port.addEventListener("message", async ({ data }) => {
    if (pending || performance.now() < nextSave || !request.isValid(data)) {
      port.postMessage({ saved: false });
      return;
    }
    pending = true;
    nextSave = performance.now() + 100;
    try {
      const ok = await save(data);
      port.postMessage(
        ok
          ? {
              saved: true,
              snapshot: { value: data.value, revision: data.revision + 1, readonly: false },
            }
          : { saved: false },
      );
    } catch {
      port.postMessage({ saved: false });
    } finally {
      pending = false;
    }
  });
  port.start();
}

export function ArtifactFrame({
  html,
  title,
  state,
  readonly,
  save,
}: {
  html: string;
  title: string;
  state: ArtifactSnapshot;
  readonly: boolean;
  save: Save;
}) {
  const channel = useRef<MessagePort | null>(null);
  const writer = useRef(save);
  useLayoutEffect(() => {
    writer.current = readonly ? async () => false : save;
  }, [save, readonly]);
  useEffect(() => {
    channel.current?.postMessage({
      snapshot: { value: state.value, revision: state.revision, readonly },
    });
  }, [state.value, state.revision, readonly]);
  useEffect(
    () => () => {
      channel.current?.close();
    },
    [],
  );
  function connect(frame: HTMLIFrameElement) {
    // WARNING: A document which navigates itself must never receive a fresh capability.
    if (channel.current) {
      channel.current.close();
      return;
    }
    if (!frame.contentWindow) return;
    const { port1, port2 } = new MessageChannel();
    channel.current = port1;
    listenForEdits(port1, (update) => writer.current(update));
    frame.contentWindow.postMessage(
      {
        type: "initialize",
        html,
        snapshot: { value: state.value, revision: state.revision, readonly },
      },
      "*",
      [port2],
    );
  }
  return (
    <iframe
      loading="lazy"
      src="/gizmo-frame"
      title={title}
      referrerPolicy="no-referrer"
      sandbox="allow-scripts"
      onLoad={(e) => connect(e.currentTarget)}
    />
  );
}
