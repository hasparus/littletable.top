import { Host, Runtime } from "psychoscript";
import * as z from "zod/mini";

const output = z.object({ round: z.int().check(z.minimum(1), z.maximum(9999)) });
export default {
  async fetch(request: Request) {
    const { source, round } = await request.json<{ source: string; round: number }>();
    const runtime = Runtime.make({
      globals: () => ({ read: Host.fn(() => ({ round })) }),
      limits: { maxOutputBytes: 1024, timeoutMs: 100 },
    });
    const result = await runtime.execute(source);
    const value = result.ok && !result.truncated ? result.value : null;
    const parsed = output.safeParse(value);
    return parsed.success ? Response.json(parsed.data.round) : new Response(null, { status: 422 });
  },
};
