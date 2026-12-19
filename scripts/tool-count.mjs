/**
 * @zettly-code DWF-RELEASE-TOOLCOUNT-001
 * @purpose Print the canonical full MCP tool count for release gates without relying on the active profile.
 */
import { getAllToolDefinitions } from "../tools/definitions.js";

console.log(getAllToolDefinitions().length);
