import { describe, expect, it } from "vitest";

import { redactProperties, replayUrl } from "../client/src/posthog-privacy";

describe("PostHog privacy", () => {
  it("keeps route context without recording board keys, query parameters, or hashes", () => {
    expect(replayUrl("https://example.test/b/SecretBoard/?pass=Pass#selection")).toBe(
      "https://example.test/b/_/",
    );
  });

  it("redacts private paths in event properties after navigation to a public page", () => {
    expect(
      redactProperties(
        {
          $session_entry_url: "https://example.test/b/SecretBoard?pass=Pass",
          exceptions: [
            { message: "Failed to reach https://example.test/rooms/privateRoom?pass=Pass" },
          ],
        },
        false,
      ),
    ).toEqual({
      $session_entry_url: "https://example.test/b/_",
      exceptions: [{ message: "Failed to reach https://example.test/rooms/_" }],
    });
  });
});
