import type { CallToolRequestParams } from "@modelcontextprotocol/server";

import type { ToolResult } from "./upstream/boardTools";

export type ToolArguments = CallToolRequestParams["arguments"];
export type ToolHandler = (input: ToolArguments) => Promise<{ board?: string; result: ToolResult }>;
