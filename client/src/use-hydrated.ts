import { useSyncExternalStore } from "react";

const subscribeToNothing = () => () => null;
export const useHydrated = () =>
  useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );
