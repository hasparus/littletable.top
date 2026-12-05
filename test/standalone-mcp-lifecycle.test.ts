import { env } from "cloudflare:workers";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { expect, it, vi } from "vitest";

import { handle } from "../src/mcp/worker";
import { AssistantGrants } from "../src/standalone/assistant-grants";
import { Browser, ORIGIN } from "./standalone-support";

it("creates, reads and renames a closed board for just the creating MCP client", async () => {
  const { BoardRoom, DB } = env as unknown as { BoardRoom: DurableObjectNamespace; DB: D1Database };
  const owner = new Browser();
  await owner.signIn("Ada");
  const { account } = await (await owner.fetch("/api/me")).json<{ account: { id: string } }>();
  const issuer = "https://authkit-lifecycle.test";
  const resource = "https://mcp.test/mcp";
  const { privateKey, publicKey } = await generateKeyPair("RS256", { extractable: true });
  const jwk = { ...(await exportJWK(publicKey)), kid: "lifecycle-key" };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (request: string | URL | Request) => {
      expect(String(request)).toBe(`${issuer}/oauth2/jwks`);
      return Response.json({ keys: [jwk] });
    }),
  );

  const mint = (clientId: string) =>
    new SignJWT({ client_id: clientId, sid: "consent-1" })
      .setProtectedHeader({ alg: "RS256", kid: jwk.kid })
      .setAudience(resource)
      .setIssuer(issuer)
      .setSubject(account.id)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
  try {
    const [first, second] = await Promise.all([mint("board-maker"), mint("other-assistant")]);
    const call = async (
      token: string,
      name: string,
      args: Record<string, unknown> = {},
    ): Promise<unknown> => {
      const response = await handle(
        new Request(resource, {
          body: JSON.stringify({
            id: 1,
            jsonrpc: "2.0",
            method: "tools/call",
            params: { name, arguments: args },
          }),
          headers: {
            Accept: "application/json, text/event-stream",
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          method: "POST",
        }),
        {
          BoardRoom,
          DB,
          MCP_AUTHORIZATION_SERVER: issuer,
          MCP_BOARD_ORIGIN: ORIGIN,
          MCP_RESOURCE: resource,
        },
      );
      expect(response.status).toBe(200);
      const wire = await response.text();
      const payload = response.headers.get("Content-Type")?.includes("text/event-stream")
        ? wire
            .split("\n")
            .find((line) => line.startsWith("data: "))
            ?.slice(6)
        : wire;
      const body = JSON.parse(payload!) as {
        result: { content: { text: string }[]; isError?: boolean };
      };
      const text = body.result.content.at(-1)!.text;
      return body.result.isError === true ? { error: text } : JSON.parse(text);
    };

    const existing = await owner.createBoard("Existing board");
    expect(await call(first, "list_workspaces")).toEqual({
      workspaces: [{ id: "personal", name: "Personal", boardCount: 0 }],
    });
    const created = await call(first, "create_board", { name: "  Dungeon   Map  " });
    expect(created).toMatchObject({
      boardId: expect.any(String),
      name: "Dungeon Map",
      url: expect.stringMatching(`^${ORIGIN}/b/[A-Za-z0-9]+$`),
    });
    const { boardId } = created as { boardId: string };
    expect(await call(first, "get_board_info", { boardId })).toMatchObject({
      name: "Dungeon Map",
      pageCount: 1,
    });
    expect(await call(first, "search_boards")).toMatchObject({
      boards: [{ access: "write", boardId, name: "Dungeon Map" }],
    });
    expect(await call(second, "search_boards")).toMatchObject({ boards: [] });
    expect(await call(second, "rename_board", { boardId, name: "No access" })).toHaveProperty(
      "error",
    );
    expect(
      await call(first, "rename_board", { boardId: existing.id, name: "No access" }),
    ).toHaveProperty("error");
    expect(await call(first, "rename_board", { boardId, name: "Dungeon Map 2" })).toMatchObject({
      name: "Dungeon Map 2",
      previousName: "Dungeon Map",
    });
    expect(await owner.list()).toMatchObject({
      owned: expect.arrayContaining([
        {
          id: boardId,
          title: "Dungeon Map 2",
          shareCode: expect.any(String),
          createdAt: expect.any(Number),
        },
      ]),
    });

    const grants = new AssistantGrants(DB);
    const [stale] = await grants.grants(account.id, "board-maker");
    await grants.set(account.id, "board-maker", boardId, "read");
    expect(await grants.renameOwned(stale!, "Stale write")).toBeNull();
    expect(await call(first, "rename_board", { boardId, name: "Read only" })).toHaveProperty(
      "error",
    );
  } finally {
    vi.unstubAllGlobals();
  }
});
