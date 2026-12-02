import { maskAttribute, redactProperties, replayUrl } from "./posthog-privacy";

const token = document.querySelector<HTMLMetaElement>(
  'meta[name="posthog-project-token"]',
)?.content;

async function startPostHog(projectToken: string) {
  try {
    const [{ default: posthog }, { default: manifest }] = await Promise.all([
      import("posthog-js"),
      import("posthog-js/dist/integrity.json"),
    ]);
    const assets = `https://us-assets.i.posthog.com/static/${manifest.version}/`;
    const integrity: Record<string, string> = manifest.files;
    const publicPage = ["/", "/index.html", "/docs", "/docs/", "/docs/index.html"].includes(
      location.pathname,
    );
    posthog.init(projectToken, {
      advanced_disable_feature_flags: true,
      before_send(event) {
        if (event && event.event !== "$snapshot") {
          event.properties = redactProperties(event.properties ?? {}, !publicPage);
        }
        return event;
      },
      api_host: "https://us.i.posthog.com",
      autocapture: false,
      capture_exceptions: true,
      capture_pageleave: true,
      capture_pageview: true,
      capture_performance: false,
      disable_capture_url_hashes: true,
      disable_conversations: !publicPage,
      disable_surveys: true,
      enable_recording_console_log: false,
      person_profiles: "never",
      prepare_external_dependency_script(script) {
        if (!script.src.startsWith(assets)) return null;
        const file = script.src.slice(assets.length);
        if (!Object.hasOwn(integrity, file)) return null;
        script.crossOrigin = "anonymous";
        script.integrity = integrity[file]!;
        return script;
      },
      strict_script_versioning: true,
      session_recording: {
        blockSelector:
          ".tl-canvas, [data-board-sharing], [data-chat-size], img, canvas, svg image, #front-state, #ph-conversations-widget-container",
        maskAttributeFn: publicPage ? undefined : maskAttribute,
        maskTextSelector: publicPage ? undefined : "*",
        captureCanvas: { recordCanvas: false },
        maskAllInputs: true,
        maskCapturedNetworkRequestFn: (request) => ({
          ...request,
          name: replayUrl(request.name),
        }),
        recordBody: false,
        recordHeaders: false,
      },
    });
    if (publicPage && new URLSearchParams(location.search).has("support"))
      posthog.conversations.open();
    return posthog;
  } catch (error) {
    console.warn("PostHog could not start", error);
  }
}

let telemetry: ReturnType<typeof startPostHog> | undefined;

function startTelemetry() {
  if (token) telemetry ??= startPostHog(token);
}

queueMicrotask(startTelemetry);

export async function reportBootstrapFailure(status: number | null, requestId: string | null) {
  startTelemetry();
  const posthog = await telemetry;
  posthog?.captureException(new Error("Board bootstrap failed"), {
    operation: "board-bootstrap",
    status_code: status,
    worker_request_id: requestId,
  });
}
