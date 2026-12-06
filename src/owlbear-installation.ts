import type { TrackerPresentation } from "./owlbear-practice-source";

export function trackerCommand(method: string, presentation?: TrackerPresentation) {
  switch (method) {
    case "GET":
      return { kind: "read" } as const;
    case "PUT":
      return { kind: "install" } as const;
    case "DELETE":
      return { kind: "remove" } as const;
    case "PATCH":
      return presentation && ({ kind: "present", presentation } as const);
  }
}

export type TrackerCommand = NonNullable<ReturnType<typeof trackerCommand>>;

export function updateTracker(
  kv: DurableObjectStorage["kv"],
  publisher: string,
  command: TrackerCommand,
) {
  const installation = "owlbear-initiative-installed";
  const preference = "owlbear-initiative-presentation";
  switch (command.kind) {
    case "install":
      if (kv.get(installation) !== publisher) kv.delete(preference);
      kv.put(installation, publisher);
      break;
    case "present":
      if (kv.get(installation) !== publisher) return "uninstalled" as const;
      kv.put(preference, command.presentation);
      break;
    case "remove":
      kv.delete(installation);
      kv.delete(preference);
      break;
  }
  return {
    installed: kv.get(installation) === publisher,
    presentation: kv.get<TrackerPresentation>(preference) ?? "drawer",
  };
}
