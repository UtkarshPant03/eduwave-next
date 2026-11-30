import { z } from "zod";
import { getActiveUser } from "@/lib/auth/dal";
import { doubtForUser, doubtVersion } from "@/lib/data/doubts";

/**
 * Polling endpoint of an open conversation (5.2): a fingerprint that changes when a message is
 * added or deleted, or the status or lock changes. The page refreshes itself when it changes.
 * Participants only (404 for everyone else, as for an unknown id).
 */
export async function GET(_: Request, ctx: RouteContext<"/api/doubts/[conversationId]">) {
  const user = await getActiveUser();
  if (!user) return Response.json({ version: null }, { status: 401 });
  const id = z.uuid().safeParse((await ctx.params).conversationId);
  if (!id.success || !(await doubtForUser(user, id.data))) return Response.json({ version: null }, { status: 404 });
  return Response.json({ version: await doubtVersion(id.data) }, { headers: { "Cache-Control": "no-store" } });
}
