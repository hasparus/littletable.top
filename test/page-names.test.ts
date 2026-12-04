import { expect, test } from "vitest";

import { withPageName } from "../client/src/prerender";

test("a board's new page name replaces its old one and moves it to the end", () => {
  const names = withPageName(
    [
      { board: "/b/one", name: "Map" },
      { board: "/b/two", name: "Notes" },
    ],
    "/b/one",
    "Dungeon",
  );

  expect(names).toEqual([
    { board: "/b/two", name: "Notes" },
    { board: "/b/one", name: "Dungeon" },
  ]);
});

test("the list drops the boards opened longest ago, counting a reopened board as recent", () => {
  let names: { board: string; name: string }[] = [];
  for (let board = 0; board < 20; board += 1) names = withPageName(names, `/b/${board}`, "Page 1");
  names = withPageName(names, "/b/0", "Kept");
  names = withPageName(names, "/b/new", "Page 1");

  const boards = names.map((kept) => kept.board);
  expect(names).toHaveLength(20);
  expect(boards).not.toContain("/b/1");
  expect(boards).toContain("/b/0");
});

test("a page name with a line break or a tab is kept on one line", () => {
  expect(withPageName([], "/b/one", "Act\t1\nscene")).toEqual([
    { board: "/b/one", name: "Act 1 scene" },
  ]);
});
