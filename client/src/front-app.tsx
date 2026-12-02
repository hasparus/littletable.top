import type { Language } from "../settings";
import type { FrontCopy } from "./front-copy";
import type { FrontPage } from "./front-page";

import { Front } from "./front";
import { Assistants } from "./front-assistants";
import { SupportContext, supportLabel } from "./support";

/** What the Worker renders and serializes for hydration on `/boards` and `/assistants`. */
export type FrontState = { locale: Language; name: string; page: FrontPage; support?: boolean };

export function FrontApp({ copy, locale, name, page, support }: FrontState & { copy: FrontCopy }) {
  return (
    <SupportContext.Provider value={support ? supportLabel(locale) : null}>
      {page.view === "boards" ? (
        <Front
          copy={copy}
          failed={page.failed}
          initialPage={page.initialPage}
          locale={locale}
          name={name}
        />
      ) : (
        <Assistants copy={copy} initialPage={page.initialPage} name={name} />
      )}
    </SupportContext.Provider>
  );
}
