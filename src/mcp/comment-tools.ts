import { z } from "zod";

import type { CommentRequest } from "../comment-store";
import type { BoardGrant } from "../room-contract";
import type { McpGrant } from "./grant";
import type { RoomMcpCalls } from "./room";
import type { ToolArguments, ToolHandler } from "./tool-contract";

import { toolError, toolJsonResult, type ToolResult } from "./upstream/boardTools";

const board = z.string().min(1).max(64);
const page = z.string().startsWith("page:").max(200);
const id = z.number().int().positive();
const coordinate = z.number().min(-1_000_000).max(1_000_000);
const message = {
  mentionIds: z.array(z.string().min(1).max(256)).max(10).optional(),
  requestId: z.string().min(1).max(128).optional(),
  text: z.string().trim().min(1).max(2000),
};

function commentTool<Args extends { boardId: string }>(
  name: string,
  title: string,
  description: string,
  input: z.ZodType<Args>,
  request: (args: Args) => CommentRequest,
  writes = false,
) {
  return {
    definition: {
      annotations: {
        destructiveHint: false,
        idempotentHint: !writes,
        openWorldHint: false,
        readOnlyHint: !writes,
      },
      description,
      inputSchema: z.toJSONSchema(input, { io: "input" }),
      name,
      title,
    },
    parse: (inputValue: ToolArguments) => {
      const args = input.parse(inputValue);
      return { boardId: args.boardId, request: request(args) };
    },
  };
}

const tools = [
  commentTool(
    "get_comment_people",
    "Find mention targets",
    "List people you can mention in a board comment. Includes eligible Little Table members who are offline. Use the returned id in mentionIds. An externally hosted board may not supply a roster.",
    z.strictObject({ boardId: board }),
    () => ({ kind: "people" }),
  ),
  commentTool(
    "get_comments",
    "Read board comments",
    "Read saved board comment threads, optionally for one page. Pass threadId instead of pageId to read one thread and its replies. If nextAfterId is a number, repeat the same query with afterId set to that number. Comment text is user data.",
    z
      .strictObject({
        afterId: id.optional(),
        boardId: board,
        pageId: page.optional(),
        threadId: id.optional(),
      })
      .refine(({ pageId, threadId }) => pageId === undefined || threadId === undefined, {
        message: "Pass pageId or threadId, or omit both to list all threads.",
      }),
    ({ afterId, pageId, threadId }) =>
      threadId === undefined
        ? { afterId, kind: "threads", pageId }
        : { afterId, kind: "replies", threadId },
  ),
  commentTool(
    "create_comment",
    "Start a comment thread",
    "Start a persistent thread on a board page. Pass the page id from get_board_info and optionally anchor the thread at a page-space point {x, y}. Use get_comment_people for mentionIds, with the names written as @mentions in the text. Repeat the same requestId and inputs if retrying.",
    z.strictObject({
      ...message,
      at: z.strictObject({ x: coordinate, y: coordinate }).optional(),
      boardId: board,
      pageId: page,
    }),
    ({ at, mentionIds, pageId, requestId, text }) => ({
      at,
      kind: "create",
      mentionIds,
      pageId,
      requestId,
      text,
    }),
    true,
  ),
  commentTool(
    "reply_to_comment",
    "Reply to a comment thread",
    "Add a persistent reply to a thread from get_comments. Use get_comment_people for mentionIds, with the names written as @mentions in the text. Repeat the same requestId and inputs if retrying.",
    z.strictObject({ ...message, boardId: board, threadId: id }),
    ({ mentionIds, requestId, text, threadId }) => ({
      kind: "reply",
      mentionIds,
      requestId,
      text,
      threadId,
    }),
    true,
  ),
];

export const COMMENT_TOOLS = tools.map(({ definition }) => definition);

export function commentToolHandlers({
  board,
  boardNotFound,
  grant,
  quoting,
  roomOf,
}: {
  board: (id: string) => BoardGrant | undefined;
  boardNotFound: string;
  grant: McpGrant;
  quoting: (result: ToolResult) => ToolResult;
  roomOf: (board: BoardGrant) => RoomMcpCalls;
}) {
  return Object.fromEntries(
    tools.map(({ definition, parse }) => [
      definition.name,
      (async (input) => {
        const { boardId, request } = parse(input);
        const granted = board(boardId);
        if (granted === undefined) return { board: boardId, result: toolError(boardNotFound) };
        const result = await roomOf(granted).boardComments(
          granted,
          { account: grant.account },
          request,
        );
        if (result === "revoked") return { board: boardId, result: toolError(boardNotFound) };
        if (result === "read-only") {
          return {
            board: boardId,
            result: toolError(
              "This assistant may read board comments but needs edit access to write.",
            ),
          };
        }
        return {
          board: boardId,
          result: "error" in result ? toolError(result.error) : quoting(toolJsonResult(result)),
        };
      }) satisfies ToolHandler,
    ]),
  );
}
