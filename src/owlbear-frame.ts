import { extensionUrl } from "./owlbear-installation";

// WARNING: Only this fixed relay runs on the board origin. Never interpolate publisher data into HTML.
const relay = `<!doctype html><meta charset="utf-8"><style>body{margin:0}iframe{display:block;width:100vw;height:100vh;border:0}</style><body><script>
addEventListener("message", async function connect(event) {
  if (parent === self || event.source !== parent || event.origin !== location.origin || !event.ports[0]) return;
  removeEventListener("message", connect);
  const port = event.ports[0];
  const {url, manifest} = event.data;
  if (new URL(url).origin !== new URL(location.href).searchParams.get("origin")) return;
  if (manifest) {
    try {
      const response = await fetch(url, {credentials:"omit", redirect:"error", signal:AbortSignal.timeout(9000)});
      if (!response.ok) throw Error();
      const reader = response.body.getReader();
      let text = "";
      const decoder = new TextDecoder();
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        text += decoder.decode(value, {stream:true});
        if (text.length > 65536) { await reader.cancel(); throw Error(); }
      }
      port.postMessage(JSON.parse(text + decoder.decode()));
    } catch { port.postMessage(null); }
    return;
  }
  const frame = document.createElement("iframe");
  const origin = new URL(url).origin;
  const publisher = event.data.publisher === true && origin !== location.origin && "credentialless" in frame;
  if (publisher) frame.credentialless = true;
  frame.sandbox = publisher ? "allow-scripts allow-same-origin" : "allow-scripts";
  frame.referrerPolicy = "no-referrer";
  frame.title = "Owlbear";
  frame.onload = () => port.postMessage("loaded");
  port.onmessage = ({data}) => frame.contentWindow.postMessage(data, publisher ? origin : "*");
  addEventListener("message", e => {
    if (e.source === frame.contentWindow && e.origin === (publisher ? origin : "null") && e.data?.id) port.postMessage(e.data);
  });
  frame.src = url;
  document.body.append(frame);
});
</script>`;

export function owlbearFrame(request: Request) {
  const page = new URL(request.url);
  const origin = page.searchParams.get("origin");
  if (!origin || extensionUrl(origin, page.origin)?.origin !== origin)
    return new Response(null, { status: 400 });
  return new Response(relay, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src ${origin}; frame-src ${origin}; base-uri 'none'; form-action 'none'`,
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
