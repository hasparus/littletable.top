const LOADER = `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" src="/gizmo-render" title="Gizmo" style="width:100vw;height:100vh;border:0;display:block"></iframe>
<script>
addEventListener("message", function connect(event) {
  if (event.source !== parent || event.data?.type !== "initialize" || !event.ports[0]) return;
  removeEventListener("message", connect);
  document.querySelector("iframe").contentWindow.postMessage(event.data, "*", [event.ports[0]]);
});
</script>`;

const RENDERER = `<script>
addEventListener("message", function start(event) {
  if (event.source !== parent || event.data?.type !== "initialize" || !event.ports[0]) return;
  removeEventListener("message", start);
  for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "mozRTCPeerConnection"]) {
    Object.defineProperty(window, name, {value: undefined, writable: false, configurable: false});
  }
  const port = event.ports[0];
  let snapshot = event.data.snapshot;
  let waiting;
  const updates = new EventTarget();
  window.gizmo = Object.freeze({
    get state() { return JSON.parse(snapshot.value); },
    get readonly() { return snapshot.readonly; },
    subscribe(listener) {
      updates.addEventListener("change", listener);
      return () => updates.removeEventListener("change", listener);
    },
    save(value) {
      if (snapshot.readonly || waiting) return Promise.reject(new Error("Piece is busy or locked"));
      return new Promise((resolve, reject) => {
        const text = JSON.stringify(value);
        if (typeof text !== "string" || text.length > 4096) throw new Error("Invalid piece state");
        waiting = {resolve, reject};
        port.postMessage({revision: snapshot.revision, value: text});
      });
    }
  });
  port.onmessage = ({data}) => {
    if (data.snapshot && data.snapshot.revision >= snapshot.revision) {
      snapshot = data.snapshot;
      updates.dispatchEvent(new Event("change"));
    }
    if (data.saved !== undefined && waiting) {
      const pending = waiting;
      waiting = undefined;
      if (data.saved) pending.resolve();
      else pending.reject(new Error("Piece changed or save failed"));
    }
  };
  const range = document.createRange();
  range.selectNodeContents(document.body);
  document.body.replaceChildren(range.createContextualFragment(event.data.html));
});
</script>`;

export function gizmoFrame(request: Request, renderer: boolean) {
  if (!["GET", "HEAD"].includes(request.method)) return new Response(null, { status: 405 });
  const url = new URL(request.url);
  const content = renderer ? RENDERER : LOADER;
  const frame = renderer ? "'none'" : url.origin + "/gizmo-render";
  return new Response(
    request.method === "HEAD"
      ? null
      : '<!doctype html><meta charset="utf-8"><body style="margin:0">' + content,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy":
          "sandbox allow-scripts; default-src 'none'; base-uri 'none'; form-action 'none'; connect-src 'none'; worker-src 'none'; webrtc 'block'; img-src data:; font-src data:; frame-src " +
          frame +
          "; script-src 'unsafe-inline'; style-src 'unsafe-inline'",
        "Referrer-Policy": "no-referrer",
        "X-DNS-Prefetch-Control": "off",
        "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff",
        "Permissions-Policy":
          "camera=(), microphone=(), geolocation=(), payment=(), usb=(), display-capture=(), clipboard-read=(), clipboard-write=()",
      },
    },
  );
}
