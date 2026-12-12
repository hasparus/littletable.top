import { BoardRoom as Room } from "../src/board-room.ts";
// oxlint-disable-next-line import/no-default-export -- Wrangler resolves the fetch handler through the module default.
export { default, Limiter } from "../src/index.ts";

export class BoardRoom extends Room {
  async fetchGizmoFile(url, init) {
    if (url === "https://api.github.com/repos/example/gizmos/commits/main") {
      return new Response("a".repeat(40));
    }
    const file =
      /^https:\/\/raw\.githubusercontent\.com\/(?:example\/gizmos|hasparus\/littletable\.top)\/[a-f\d]{40}\/(gizmos\/.+)$/u.exec(
        url,
      );
    if (!file) return new Response(null, { status: 404 });
    const response = await this.env.ASSETS.fetch(
      new URL("/" + file[1], "https://fixtures.test"),
      init,
    );
    if (
      response.ok &&
      url.includes("/example/gizmos/" + "b".repeat(40) + "/") &&
      file[1] === "gizmos/camp-watch/gizmo.json"
    )
      return Response.json({ ...(await response.json()), presentation: "drawer" });
    if (
      response.ok &&
      url.includes("/example/gizmos/") &&
      file[1] === "gizmos/round-counter/gizmo.json"
    ) {
      const manifest = await response.json();
      return Response.json({
        ...manifest,
        effect: "shake",
        pressWhilePanning: true,
        rule: {
          ...manifest.rule,
          source: "const { round } = await read(); return { round: round + 2 };",
        },
      });
    }
    return response;
  }
}
