import { animals, colors, uniqueNamesGenerator } from "unique-names-generator";

import { MAX_NAME_LENGTH } from "../limits";

const ACCOUNT_PREFIX = "a:";
const NICKNAME_COLORS = colors.filter((word) => word.length <= 12);
const NICKNAME_ANIMALS = animals.filter((word) => word.length < MAX_NAME_LENGTH - 12);

export const accountSubject = (id: string) => `${ACCOUNT_PREFIX}${id}`;
export const accountId = (subject: string) =>
  subject.startsWith(ACCOUNT_PREFIX) ? subject.slice(ACCOUNT_PREFIX.length) : null;

export function nickname(seed: string) {
  return uniqueNamesGenerator({
    dictionaries: [NICKNAME_COLORS, NICKNAME_ANIMALS],
    length: 2,
    seed,
    separator: " ",
    style: "capital",
  });
}

export function accountName({ id, username }: { id: string; username: string | null }) {
  return username ?? nickname(id);
}
