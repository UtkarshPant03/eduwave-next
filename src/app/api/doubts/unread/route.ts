import { getActiveUser } from "@/lib/auth/dal";
import { unreadDoubtTotal } from "@/lib/data/doubts";

/** Unread doubts for the navigation badge (5.2): a count only, never any content. */
export async function GET() {
  const user = await getActiveUser();
  if (!user) return Response.json({ unread: 0 }, { status: 401 });
  return Response.json({ unread: await unreadDoubtTotal(user) }, { headers: { "Cache-Control": "no-store" } });
}
