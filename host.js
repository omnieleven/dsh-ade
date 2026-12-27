import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { providers } from "./providers.js";
export { name, inject, apply } from "./index.js";

// Use the schema implementation of this DSH installation.
const { default: z } = await import(
  pathToFileURL(
    createRequire(process.argv[1]).resolve("@deepseek-ai/schemastery"),
  ).href
);
export const Config = z.object({
  historyAccess: z
    .union(["mentions", "workspace", "all"])
    .default("mentions")
    .volatile()
    .description(
      "Access to other conversations through the read-only history tool.",
    ),
  autoDiscover: z
    .boolean()
    .default(false)
    .volatile()
    .description(
      "Automatically link sessions from enabled agents across local projects.",
    ),
  searchLinked: z
    .boolean()
    .default(false)
    .volatile()
    .description(
      "Search user messages and replies in supported local agent histories linked to this profile.",
    ),
  forkContext: z
    .boolean()
    .default(true)
    .volatile()
    .description(
      "Share the inherited conversation on forks. Prefer native branches when available.",
    ),
  showToolDetails: z
    .boolean()
    .default(false)
    .volatile()
    .description(
      "Include short tool output and diff previews in the process transcript. May contain sensitive text.",
    ),
  providers: z
    .object(
      Object.fromEntries(
        Object.entries(providers).map(([id, p]) => [
          id,
          z.boolean().default(true).volatile().description(p.name),
        ]),
      ),
    )
    .description(
      "Enable installed agents. Configure local ACP commands in providers.json.",
    ),
});
