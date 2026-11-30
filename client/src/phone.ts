import { useSyncExternalStore } from "react";

// WARNING: Keep this aligned with Tailwind's sm breakpoint, so the layout the code picks matches the styles.
const PHONE_QUERY = "(width < 40rem)";

/** Whether the screen is narrower than Tailwind's `sm` breakpoint. */
export const isPhone = () => matchMedia(PHONE_QUERY).matches;

function subscribe(listener: () => void) {
  const query = matchMedia(PHONE_QUERY);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

/** {@link isPhone}, kept current as the screen changes size. */
export const usePhone = () => useSyncExternalStore(subscribe, isPhone, () => false);
