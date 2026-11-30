import type { Metadata } from "next";
import { DoubtPage } from "@/components/pages/doubt-page";
import { requireInstructor } from "@/lib/auth/dal";
import { routeIds } from "@/lib/route-ids";

export const metadata: Metadata = { title: "Doubt" };

export default async function Page({ params }: PageProps<"/instructor/courses/[courseId]/doubts/[conversationId]">) {
  const { courseId, conversationId } = routeIds(await params);
  // Course staff with chat.reply only (admins are redirected by requireInstructor; others get a 404).
  await requireInstructor();
  return <DoubtPage side="staff" courseId={courseId} conversationId={conversationId} />;
}
