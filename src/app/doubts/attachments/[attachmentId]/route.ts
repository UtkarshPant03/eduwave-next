import { z } from "zod";
import { getActiveUser } from "@/lib/auth/dal";
import { getDoubtAttachmentForUser } from "@/lib/data/doubts";
import { isInlineSafe } from "@/lib/uploads";

/**
 * Serves a doubt chat attachment (5.2) to the conversation's participants only: its student and
 * the course's staff (never administrators). Same pattern as /files/[fileId]: one 404 for
 * "doesn't exist" and "not yours", images inline in a sandbox, a student's PDF always downloads.
 */
export async function GET(_: Request, ctx: RouteContext<"/doubts/attachments/[attachmentId]">) {
  const user = await getActiveUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const { attachmentId } = await ctx.params;
  const id = z.uuid().safeParse(attachmentId);
  const file = id.success ? await getDoubtAttachmentForUser(user, id.data) : null;
  if (!file) return new Response("Not found", { status: 404 });

  const inline = isInlineSafe(file.mimeType, file.uploaderRole);
  const headers = new Headers({
    "Content-Type": file.mimeType,
    "Content-Length": String(file.size),
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    "X-Content-Type-Options": "nosniff",
    // Private conversation: never stored by shared caches.
    "Cache-Control": "private, no-store",
  });
  if (file.mimeType.startsWith("image/")) headers.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  return new Response(new Uint8Array(file.data), { headers });
}
