import {
  type Dispatch,
  Fragment,
  type RefObject,
  type SetStateAction,
  useEffect,
  useId,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { type Editor, type TLShapeId, useValue } from "tldraw";

import type { ExtensionSession } from "./owlbear-session";

import { fieldOf, type Json } from "../../src/json";
import { type Installation, extensionUrl, sdkEvent } from "../../src/owlbear-installation";
import { Icon } from "./icons";
import {
  sdkPayload,
  type SdkPayload,
  type Listing,
  connectRelay,
  relayUrl,
} from "./owlbear-extension";
import { gridSettings, gridCommand } from "./owlbear-grid";
import { type TrackerItem, type InitiativeValue, changeItems, itemId } from "./owlbear-items";
import { navigateTracker, navigationFields } from "./owlbear-navigation";
import { sceneCommand, readFog } from "./owlbear-scene";
import { useExtensionTools } from "./owlbear-tools";
import { z } from "./zod";
const theme = {
  mode: "LIGHT",
  primary: { light: "#638971", main: "#304c3e", dark: "#23382e", contrastText: "#ffffff" },
  secondary: { light: "#c4b0cf", main: "#70517e", dark: "#543c60", contrastText: "#ffffff" },
  background: { default: "#fffefa", paper: "#fffefa" },
  text: { primary: "#242a24", secondary: "#545d52", disabled: "#777b74" },
};
const envelope = z.object({
  id: z.string().max(100),
  ref: z.string(),
  nonce: z.string().max(96).optional(),
  data: sdkPayload.default({}),
});
const keyFilter = z.object({
  key: z.union([z.string(), z.array(z.string()).max(8)]),
  value: z.unknown(),
  operator: z.enum(["==", "!="]).optional(),
  coordinator: z.enum(["&&", "||"]).optional(),
});
const iconFilter = z.object({
  min: z.number().optional(),
  max: z.number().optional(),
  roles: z.array(z.string()).optional(),
  every: z.array(keyFilter).max(32).optional(),
  some: z.array(keyFilter).max(32).optional(),
  permissions: z.array(z.string()).optional(),
});
const menuEntry = z.object({
  id: z.string().max(160),
  icons: z.array(z.object({ label: z.string().max(100), filter: iconFilter.optional() })).max(32),
  embed: z
    .object({
      url: z.string().min(1).max(2048),
      height: z.number().positive().max(10_000).optional(),
    })
    .optional(),
});

function matches(item: TrackerItem, filters: z.infer<typeof keyFilter>[]) {
  let result = true;
  let either = false;
  for (const { key, value, operator, coordinator } of filters) {
    let current: Json | undefined = item;
    for (const name of Array.isArray(key) ? key : [key])
      current = current === undefined ? undefined : fieldOf(current, name);
    const equal = operator === "!=" ? current !== value : current === value;
    result = either ? result || equal : result && equal;
    either = coordinator === "||";
  }
  return result;
}
function menuLabel(menu: z.infer<typeof menuEntry>, selected: TrackerItem[], owner: boolean) {
  return menu.icons.find(({ filter }) => {
    if (!filter) return true;
    if (filter.roles && !filter.roles.includes(owner ? "GM" : "PLAYER")) return false;
    if (!owner && filter.permissions?.length) return false;
    if (selected.length < (filter.min ?? 0) || selected.length > (filter.max ?? 128)) return false;
    const { every, some } = filter;
    return (
      (!every || selected.every((item) => matches(item, every))) &&
      (!some || selected.some((item) => matches(item, some)))
    );
  })?.label;
}
function selectionBounds(editor: Editor, selected: TrackerItem[], items: TrackerItem[]) {
  const result = navigateTracker(
    editor,
    "OBR_SCENE_ITEMS_GET_ITEM_BOUNDS",
    { ids: selected.map((item) => item.id) },
    items,
  );
  return result && "bounds" in result ? result.bounds : undefined;
}
const identity = z.object({ id: z.string().max(160) });
const widthRequest = z.object({ width: z.number().min(0).max(10_000) });
const heightRequest = z.object({ height: z.number().min(0).max(10_000) });
const requestPage = identity.extend({
  url: z.string(),
  width: widthRequest.shape.width.optional(),
  height: heightRequest.shape.height.optional(),
});
export type ExtensionPage = z.infer<typeof requestPage> & { modal: boolean };
type BoardPanel = {
  slot: HTMLDivElement | null;
  closeLabel: string;
  entry: Installation;
  session: ExtensionSession;
  open: boolean;
  toggle: (value: boolean) => void;
  pages: ExtensionPage[];
  setPages: Dispatch<SetStateAction<ExtensionPage[]>>;
};
function pageUrl(board: BoardPanel, path: string) {
  const source = new URL(board.entry.source);
  const url = extensionUrl(new URL(path, source).href, location.origin);
  return url?.origin === source.origin ? url.href : null;
}
function pageCommand(board: BoardPanel, op: string, data: SdkPayload) {
  const { id } = identity.parse(data);
  const { pages, setPages } = board;
  const page = pages.find((candidate) => candidate.id === id);
  switch (op) {
    case "OBR_MODAL_OPEN":
    case "OBR_POPOVER_OPEN": {
      const request = requestPage.parse(data);
      const url = pageUrl(board, request.url);
      if (!url || pages.length >= 4) return null;
      const next = { ...request, url, modal: op === "OBR_MODAL_OPEN" };
      setPages((prev) => [...prev.filter((p) => p.id !== id), next].slice(0, 4));
      break;
    }
    case "OBR_MODAL_CLOSE":
    case "OBR_POPOVER_CLOSE":
      setPages((prev) => prev.filter((p) => p.id !== id));
      break;
    case "OBR_POPOVER_GET_WIDTH":
      return page ? { width: page.width } : null;
    case "OBR_POPOVER_GET_HEIGHT":
      return page ? { height: page.height } : null;
    case "OBR_POPOVER_SET_WIDTH":
    case "OBR_POPOVER_SET_HEIGHT": {
      if (!page) return null;
      const size = (op.endsWith("WIDTH") ? widthRequest : heightRequest).parse(data);
      setPages((prev) => prev.map((p) => (p.id === id ? { ...p, ...size } : p)));
      break;
    }
    default:
      return null;
  }
  return {};
}
function useExtensionChannel(
  frame: RefObject<HTMLIFrameElement | null>,
  port: MessagePort | undefined,
  session: ExtensionSession | undefined,
  receive: (event: MessageEvent) => Promise<void>,
  post: (id: string, data: SdkPayload) => void,
) {
  const incoming = useEffectEvent((event: MessageEvent) => void receive(event));
  const publish = useEffectEvent(post);
  const events = session?.events;
  const sessionId = session?.id;
  const user = session?.player.id;
  useEffect(() => {
    function practiceMessage(event: MessageEvent) {
      if (event.source === frame.current?.contentWindow && event.origin === "null") incoming(event);
    }
    if (!sessionId) window.addEventListener("message", practiceMessage);

    function broadcast(event: Event) {
      if (!(event instanceof CustomEvent) || !sdkEvent.isValid(event.detail)) return;
      const { sender, message } = event.detail;
      if (message.kind === "broadcast" && (message.destination === "ALL" || sender !== user))
        publish("OBR_BROADCAST_MESSAGE_" + message.channel, {
          data: message.data,
          connectionId: sender,
        });
    }
    if (sessionId) events?.addEventListener(sessionId, broadcast);
    return () => {
      if (sessionId) events?.removeEventListener(sessionId, broadcast);
      window.removeEventListener("message", practiceMessage);
    };
  }, [events, sessionId, user, frame]);
  useEffect(() => {
    if (!port) return;
    function listener(event: MessageEvent) {
      incoming(event);
    }
    port.addEventListener("message", listener);
    port.start();
    return () => {
      port.removeEventListener("message", listener);
      port.close();
    };
  }, [port]);
}
function useSdkEvent<T>(port: MessagePort | undefined, id: string, key: string, value: T) {
  useEffect(() => {
    port?.postMessage({ id, data: { [key]: value } });
  }, [port, id, key, value]);
}
function useSessionEvents(
  editor: Editor,
  board: BoardPanel | undefined,
  selected: TrackerItem[],
  port: MessagePort | undefined,
) {
  const session = board?.session;
  const sessionId = session?.id;
  const fog = useValue(
    "Extension fog settings",
    () => (sessionId ? readFog(editor, sessionId) : null),
    [editor, sessionId],
  );
  const player = { ...session?.player, selection: selected.map((item) => itemId(item, sessionId)) };
  useSdkEvent(port, "OBR_SCENE_LOCAL_EVENT_CHANGE", "items", session?.localItems);
  const grid = useValue(
    "Extension grid settings",
    () => (sessionId ? gridSettings(editor, sessionId) : null),
    [editor, sessionId],
  );
  useSdkEvent(port, "OBR_SCENE_GRID_EVENT_CHANGE", "grid", grid);
  useSdkEvent(port, "OBR_SCENE_FOG_EVENT_CHANGE", "fog", fog);
  useSdkEvent(port, "OBR_ACTION_IS_OPEN_EVENT_CHANGE", "isOpen", board?.open);
  useSdkEvent(port, "OBR_PLAYER_EVENT_CHANGE", "player", player);
  useSdkEvent(port, "OBR_PARTY_EVENT_CHANGE", "players", session?.players);
  useSdkEvent(port, "OBR_ROOM_METADATA_EVENT_CHANGE", "metadata", session?.room);
  useSdkEvent(port, "OBR_SCENE_METADATA_EVENT_CHANGE", "metadata", session?.scene);
}
type PanelProps = {
  editor: Editor;
  entry: Listing;
  items: TrackerItem[];
  selected: TrackerItem[];
  update?: (updates: { id: TLShapeId; value?: InitiativeValue }[]) => void;
  owner: boolean;
  board?: BoardPanel;
  hidden?: boolean;
  embedded?: boolean;
  page?: ExtensionPage;
};
function usePanelBridge({
  editor,
  entry,
  items,
  selected,
  update,
  owner,
  board,
  embedded,
}: PanelProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [port, setPort] = useState<MessagePort>();
  const ref = useId();
  const [menus, setMenus] = useState<z.infer<typeof menuEntry>[]>([]);
  const [notice, setNotice] = useState<{ id: string; message: string }>();
  const [customHeight, setCustomHeight] = useState<number>();
  const height = board?.session.size.height ?? customHeight ?? board?.entry.height ?? 129;
  const [customWidth, setCustomWidth] = useState<number>();
  const width = board?.session.size.width ?? customWidth ?? entry.width;
  const dark = useValue("Owlbear theme", () => editor.user.getIsDarkMode(), [editor]);
  const palette = dark
    ? {
        ...theme,
        mode: "DARK",
        primary: { ...theme.primary, main: "#ff9278", contrastText: "#241410" },
        background: { default: "#171717", paper: "#222222" },
        text: { primary: "#fafafa", secondary: "#cccccc", disabled: "#999999" },
      }
    : theme;
  const session = board?.session;
  const target = new URL(entry.panel);
  target.searchParams.set("obrref", btoa(location.origin + " " + (session?.id ?? "tabletop")));
  function external(item: TrackerItem) {
    return { ...item, id: itemId(item, session?.id) };
  }
  function post<T>(id: string, data: T) {
    const message = { id, data };
    if (board) port?.postMessage(message);
    else frame.current?.contentWindow?.postMessage(message, "*");
  }
  const tools = useExtensionTools(editor, items, session?.id, owner, post);
  function ready() {
    post("OBR_READY", { ref, userId: session?.player.id ?? ref });
  }
  async function handle(op: string, data: SdkPayload) {
    switch (op) {
      case "OBR_SCENE_IS_READY":
        return { ready: true };
      case "OBR_THEME_GET_THEME":
        return { theme: palette };
      case "OBR_PLAYER_GET_ROLE":
        return { role: owner ? "GM" : "PLAYER" };
      case "OBR_PLAYER_GET_SELECTION":
        return { selection: selected.map((item) => itemId(item, session?.id)) };
      case "OBR_ACTION_GET_HEIGHT":
        return { height };
      case "OBR_ACTION_GET_WIDTH":
        return { width };
      case "OBR_ACTION_SET_HEIGHT":
        if (session) {
          const size = heightRequest.parse(data);
          session.setSize((current) => ({ ...current, ...size }));
        } else setCustomHeight(heightRequest.parse(data).height);
        return {};
      case "OBR_ACTION_SET_WIDTH":
        if (session) {
          const size = widthRequest.parse(data);
          session.setSize((current) => ({ ...current, ...size }));
        } else setCustomWidth(widthRequest.parse(data).width);
        return {};
      case "OBR_ACTION_GET_IS_OPEN":
        return { isOpen: board?.open ?? true };
      case "OBR_ACTION_OPEN":
      case "OBR_ACTION_CLOSE":
        board?.toggle(op === "OBR_ACTION_OPEN");
        return {};
      case "OBR_NOTIFICATION_SHOW": {
        const message = z.object({ message: z.string().max(500) }).parse(data);
        const id = crypto.randomUUID();
        setNotice({ id, ...message });
        return { id };
      }
      case "OBR_NOTIFICATION_CLOSE":
        if (identity.parse(data).id === notice?.id) setNotice(undefined);
        return {};
      case "OBR_CONTEXT_MENU_CREATE": {
        const menu = menuEntry.parse(data);
        if (menu.embed) {
          if (!board || embedded) return null;
          const url = pageUrl(board, menu.embed.url);
          if (!url) return null;
          menu.embed.url = url;
        }
        setMenus((prev) => [...prev.filter((m) => m.id !== menu.id), menu].slice(0, 16));
        return {};
      }
      case "OBR_CONTEXT_MENU_REMOVE": {
        const { id } = identity.parse(data);
        setMenus((prev) => prev.filter((m) => m.id !== id));
        return {};
      }
      case "OBR_SCENE_ITEMS_GET_ALL_ITEMS":
        return { items: items.map(external) };
      case "OBR_SCENE_ITEMS_GET_ITEMS": {
        const { ids } = z.object({ ids: z.array(z.string()).max(512) }).parse(data);
        const actors = new Map(items.map((item) => [itemId(item, session?.id), item]));
        return { items: ids.flatMap((id) => actors.get(id) ?? []).map(external) };
      }
      case "OBR_SCENE_ITEMS_ADD_ITEMS":
      case "OBR_SCENE_ITEMS_DELETE_ITEMS":
      case "OBR_SCENE_ITEMS_UPDATE_ITEMS":
        return changeItems(
          {
            editor,
            items,
            owner,
            entry: board?.entry,
            pageItem: session?.pageItem,
            practice: update,
          },
          op,
          data,
        );
      default: {
        if (board && op.startsWith("OBR_SCENE_GRID_"))
          return gridCommand(editor, board.entry, owner, op, data);
        if (board && (op.startsWith("OBR_POPOVER_") || op.startsWith("OBR_MODAL_")))
          return pageCommand(board, op, data);
        if (
          board &&
          (op.startsWith("OBR_SCENE_HISTORY_") ||
            op.startsWith("OBR_SCENE_FOG_") ||
            op === "OBR_ASSETS_UPLOAD_IMAGES")
        )
          return sceneCommand(editor, board.entry, owner, op, data);
        if (op.startsWith("OBR_TOOL_")) return tools.handle(op, data);
        const result = session?.handle(op, data);
        if (result) return result;
        const input = z.object(navigationFields).parse(data ?? {});
        const ids = new Map(items.map((item) => [itemId(item, session?.id), item.id]));
        const internal = (id: string) => ids.get(id) ?? "";
        return navigateTracker(
          editor,
          op,
          { ...input, items: input.items?.map(internal), ids: input.ids?.map(internal) },
          items,
        );
      }
    }
  }
  async function receive({ data: value }: MessageEvent) {
    if (value === "loaded") {
      ready();
      return;
    }
    const msg = envelope.safeParse(value).data;
    if (!msg || msg.ref !== ref) return;
    function denied() {
      if (msg?.nonce)
        post(msg.id + "_ERROR" + msg.nonce, "Unsupported or denied operation: " + msg.id);
    }
    await handle(msg.id, msg.data).then((reply) => {
      if (reply === null) denied();
      else if (msg.nonce) post(msg.id + "_RESPONSE" + msg.nonce, reply);
    }, denied);
  }
  useExtensionChannel(frame, port, session, receive, post);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(undefined), 5000);
    return () => clearTimeout(timer);
  }, [notice]);
  const changed = useEffectEvent(() =>
    post("OBR_SCENE_ITEMS_EVENT_CHANGE", { items: items.map(external) }),
  );
  useEffect(() => changed(), [items]);
  const themeChange = useEffectEvent(() => post("OBR_THEME_EVENT_CHANGE", { theme: palette }));
  useEffect(() => themeChange(), [dark]);
  useSessionEvents(editor, board, selected, port);
  return { tools, menus, post, external, frame, target, height, width, ready, setPort, notice };
}

export function TrackerPanel(props: PanelProps) {
  const { editor, entry, items, selected, owner, board, hidden, page } = props;
  const { tools, menus, post, external, frame, target, height, width, ready, setPort, notice } =
    usePanelBridge(props);
  const controls = (
    <PanelControls
      key={JSON.stringify(selected.map((item) => item.id))}
      board={board}
      tools={tools}
      menus={menus}
      selected={selected}
      items={items}
      editor={editor}
      owner={owner}
      post={post}
      external={external}
    />
  );
  return (
    <>
      <iframe
        title={entry.name}
        ref={frame}
        hidden={hidden}
        sandbox={board ? undefined : "allow-scripts"}
        referrerPolicy="no-referrer"
        src={board ? relayUrl(entry.panel) : target.href}
        style={{
          display: hidden ? "none" : "block",
          border: 0,
          height: page?.height ?? Math.max(80, Math.min(700, height)),
          maxWidth: "100%",
          width: page?.width ?? Math.max(180, Math.min(700, width)),
        }}
        onLoad={(event) => {
          if (!board) {
            ready();
            return;
          }
          setPort(connectRelay(event.currentTarget, target.href, board.entry.source));
        }}
      />
      {notice && <output data-extension-notice>{notice.message}</output>}
      {hidden ? board?.slot && createPortal(controls, board.slot) : controls}
      {tools.active &&
        board &&
        createPortal(
          <button type="button" data-extension-stop onClick={tools.stop}>
            {board.closeLabel} · {entry.name}
          </button>,
          editor.getContainer(),
        )}
    </>
  );
}

function PanelControls({
  board,
  tools,
  menus,
  selected,
  items,
  editor,
  owner,
  post,
  external,
}: {
  board?: BoardPanel;
  tools: ReturnType<typeof useExtensionTools>;
  menus: z.infer<typeof menuEntry>[];
  selected: TrackerItem[];
  items: TrackerItem[];
  editor: Editor;
  owner: boolean;
  post: (id: string, data: SdkPayload) => void;
  external: (item: TrackerItem) => Omit<TrackerItem, "id"> & { id: string };
}) {
  const [expanded, setExpanded] = useState<z.infer<typeof menuEntry>>();
  if (board?.session.pageItem && selected.length === 0) return null;
  if (expanded && (!menus.includes(expanded) || !menuLabel(expanded, selected, owner)))
    setExpanded(undefined);
  return (
    <>
      {tools.buttons.map(({ button, label, pressed }) => (
        <button
          type="button"
          data-gizmo-market-action
          key={button.kind + button.id}
          aria-pressed={pressed}
          onClick={() => tools.click(button)}
        >
          {label}
        </button>
      ))}
      {menus.map((menu) => {
        const label = menuLabel(menu, selected, owner);
        if (!label) return null;
        const { embed } = menu;
        return (
          <Fragment key={menu.id}>
            <button
              type="button"
              data-gizmo-market-action
              aria-expanded={embed && expanded === menu}
              disabled={selected.length === 0}
              onClick={() => {
                if (embed) setExpanded(expanded === menu ? undefined : menu);
                post("OBR_CONTEXT_MENU_EVENT_CLICK", {
                  id: menu.id,
                  elementId: "party",
                  context: {
                    items: selected.map(external),
                    selectionBounds: selectionBounds(editor, selected, items),
                  },
                });
              }}
            >
              {label}
              {embed && <Icon name="ChevronDown" className="size-4" />}
            </button>
            {board && embed && expanded === menu && (
              <TrackerPanel
                key={embed.url}
                embedded
                entry={{
                  name: label,
                  origin: new URL(embed.url).origin,
                  panel: embed.url,
                  width: 300,
                }}
                page={{
                  id: menu.id,
                  url: embed.url,
                  modal: false,
                  width: 300,
                  height: Math.min(700, embed.height ?? 320),
                }}
                board={board}
                editor={editor}
                owner={owner}
                items={items}
                selected={selected}
              />
            )}
          </Fragment>
        );
      })}
    </>
  );
}
