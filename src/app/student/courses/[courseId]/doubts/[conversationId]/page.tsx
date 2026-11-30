import type { Metadata } from "next";
import { DoubtPage } from "@/components/pages/doubt-page";
import { requireStudent } from "@/lib/auth/dal";
import { routeIds } from "@/lib/route-ids";

export const metadata: Metadata = { title: "Doubt" };

export default async function Page({ params }: PageProps<"/student/courses/[courseId]/doubts/[conversationId]">) {
  const { courseId, conversationId } = routeIds(await params);
  await requireStudent();
  return <DoubtPage side="student" courseId={courseId} conversationId={conversationId} />;
}
