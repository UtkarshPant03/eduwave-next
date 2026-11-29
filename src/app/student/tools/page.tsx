import type { Metadata } from "next";
import { Timer } from "lucide-react";
import { StudyTimer } from "@/components/client/study-timer";
import { TaskList } from "@/components/task-list";
import { Card, PageHeader } from "@/components/ui";
import { requireStudent } from "@/lib/auth/dal";

export const metadata: Metadata = { title: "Focus timer and tasks" };

/**
 * The focus timer and personal task list, moved off the dashboard by the redesign
 * (DESIGN_PLAN.md §5.1: the dashboard keeps to what's due and what to do next). Same
 * components and data as before.
 */
export default async function StudentTools() {
  const user = await requireStudent();
  return (
    <>
      <PageHeader eyebrow="Tools" title="Focus timer and tasks" subtitle="A study timer and a private to-do list. Only you can see your tasks." />
      <div className="grid items-start gap-6 lg:grid-cols-2 [&>*]:min-w-0">
        <Card title="Study timer" icon={<Timer />}>
          <StudyTimer />
        </Card>
        <TaskList userId={user.id} />
      </div>
    </>
  );
}
