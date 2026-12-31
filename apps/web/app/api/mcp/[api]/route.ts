import { mcpRoute } from "@/lib/routes";

/** The same tools, limited to one API whatever else the token can reach. */
export const POST = mcpRoute<{ api: string }>();
export const GET = mcpRoute<{ api: string }>();
export const DELETE = mcpRoute<{ api: string }>();
