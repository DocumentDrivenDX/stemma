// `mcp`.
import { mcp } from "../mcp.ts";
import { type CommandGroup, STRING } from "./command.ts";

export const group: CommandGroup = {
  name: "mcp",
  options: { "idle-minutes": STRING, opener: STRING },
  usage: [
    "  mcp [--idle-minutes <n>] [--opener <program>]",
    "             read-only tools for an agent over standard input and output (MCP);",
    "             the plugin declares it, and the host starts it",
  ],
  commands: {
    mcp: { options: ["idle-minutes", "opener"], args: 0, run: (options) => mcp(options) },
  },
};
