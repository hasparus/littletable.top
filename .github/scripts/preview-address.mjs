import { fileURLToPath } from "node:url";

/**
 * The colors of the tldraw palette. Each is a hostname under PREVIEW_DOMAIN, so their number is how
 * many previews can be online at once.
 */
export const POOL = [
  "red",
  "orange",
  "yellow",
  "green",
  "blue",
  "violet",
  "grey",
  "black",
  "light-red",
  "light-green",
  "light-blue",
  "light-violet",
];

/** Keeps the address a preview already has, or takes the first free one. */
export function chooseAddress(attached, { domain, worker }) {
  const owners = new Map(attached.map(({ hostname, service }) => [hostname, service]));
  const ownerOf = (address) => owners.get(`${address}.${domain}`);
  const address =
    POOL.find((candidate) => ownerOf(candidate) === worker) ??
    POOL.find((candidate) => ownerOf(candidate) === undefined);
  if (address === undefined) {
    const users = POOL.map((taken) => `${taken}: ${ownerOf(taken)}`).join(", ");
    throw new Error(
      `All ${POOL.length} preview addresses are in use (${users}). Close a pull request, then run this again.`,
    );
  }
  return address;
}

async function main() {
  const {
    CLOUDFLARE_ACCOUNT_ID: account,
    CLOUDFLARE_API_TOKEN: token,
    PREVIEW_DOMAIN: domain,
    STAGE: stage,
  } = process.env;
  if (
    !/^[a-f0-9]{32}$/u.test(account ?? "") ||
    !token ||
    !domain ||
    !/^pr-[1-9]\d*$/u.test(stage ?? "")
  ) {
    throw new Error("Missing or invalid Cloudflare preview settings.");
  }
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${account}/workers/domains`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const data = await response.json();
  if (!response.ok || !data.success || !Array.isArray(data.result)) {
    throw new Error(`Could not list the Workers domains (HTTP ${response.status}).`);
  }
  process.stdout.write(chooseAddress(data.result, { domain, worker: `littletable-${stage}` }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
