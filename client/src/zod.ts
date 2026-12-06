import { z } from "zod";

// WARNING: The board's Content Security Policy also reports Zod's feature probe for new Function.
z.config({ jitless: true });

export { z } from "zod";
