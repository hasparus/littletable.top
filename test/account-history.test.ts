import { expect, it } from "vitest";

import { Browser, roomCall, standaloneEnv } from "./standalone-support";

type Bootstrap = { board: string; pass: string; person: { id: string; name: string } };

it("uses the current account handle for old chat and dice rolls", async () => {
  const member = new Browser();
  const guest = new Browser();
  await member.signIn("Ada Lovelace");
  const { shareCode } = await member.createBoard();
  const { board, pass, person } = await (await member.bootstrap(shareCode)).json<Bootstrap>();
  const chat = `/rooms/${board}/chat`;
  const rolls = `/rooms/${board}/rolls`;
  const message = await roomCall(chat, pass, { body: "/roll 1d6", method: "POST" });
  expect(message.status).toBe(200);
  expect(await message.json()).toMatchObject({ name: "Ada Lovelace", sub: person.id });

  const viewer = await (
    await guest.bootstrap(shareCode, { name: "Guest player" })
  ).json<Bootstrap>();
  const guestMessage = await roomCall(chat, viewer.pass, { body: "My turn?", method: "POST" });
  expect(guestMessage.status).toBe(200);
  const assertHistory = async (name: string) => {
    expect(await (await roomCall(chat, viewer.pass)).json()).toMatchObject([
      { name, sub: person.id, text: "1d6" },
      { name: "Guest player", sub: viewer.person.id, text: "My turn?" },
    ]);
    expect(await (await roomCall(rolls, viewer.pass)).json()).toMatchObject([
      { name, sub: person.id },
    ]);
  };

  expect((await member.post("/api/profile", { username: "Rune keeper" })).status).toBe(200);
  await assertHistory("Rune keeper");

  await standaloneEnv
    .DB!.prepare("UPDATE accounts SET username = NULL WHERE id = ?")
    .bind(person.id.slice(2))
    .run();
  const current = await (await member.bootstrap(shareCode)).json<Bootstrap>();
  expect(current.person.name).not.toBe("Ada Lovelace");
  await assertHistory(current.person.name);
});
