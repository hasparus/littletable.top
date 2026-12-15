import type { Installation, ExtensionCommand } from "./owlbear-installation";
import type { TrackerPresentation } from "./owlbear-practice-source";

import { defaultAccess } from "./owlbear-installation";
const key = "owlbear-extensions";
export function updateExtensions(
  kv: DurableObjectStorage["kv"],
  publisher: string,
  command: ExtensionCommand,
) {
  let list = kv.get<Installation[]>(key);
  list ??=
    kv.get("owlbear-initiative-installed") === publisher
      ? [
          {
            approved: false,
            id: "initiative",
            source: publisher + "/manifest.json",
            name: "Initiative Tracker",
            panel: publisher + "/",
            width: 250,
            height: 129,
            access: defaultAccess,
            presentation:
              kv.get<TrackerPresentation>("owlbear-initiative-presentation") ?? "drawer",
          },
        ]
      : [];
  if (command.kind === "read") return list;
  if (command.kind === "install") {
    if (list.length >= 16 || list.some((item) => item.source === command.extension.source))
      return "uninstalled" as const;
    list.push({
      ...command.extension,
      approved: true,
      id: crypto.randomUUID(),
      presentation: "drawer",
    });
  } else {
    const current = list.find((entry) => entry.source === command.source);
    if (!current) return "uninstalled" as const;
    if (command.kind === "remove") {
      kv.delete("obr:" + current.id);
      list = list.filter((entry) => entry !== current);
    } else if (command.kind === "enableMaps") {
      if (!current.approved || current.id !== command.id) return "uninstalled" as const;
      current.access = { ...current.access, scene: true, edit: true };
    } else if (command.kind === "approve") {
      current.approved = true;
    } else {
      if (!current.approved) return "uninstalled" as const;
      if (
        command.presentation === "board" &&
        list.some((entry) => entry !== current && entry.presentation === "board")
      )
        return "uninstalled" as const;
      current.presentation = command.presentation;
    }
  }
  kv.put(key, list);
  return list;
}
