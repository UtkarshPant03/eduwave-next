import { PenTool, Plus, Presentation, Users } from "lucide-react";
import Link from "next/link";
import { createBoard, createCourseBoard } from "@/app/actions/boards";
import { ActionForm } from "@/components/action-form";
import { Badge, Button, Card, Empty, Field, Input, PageHeader, Select } from "@/components/ui";
import { requireUser } from "@/lib/auth/dal";
import { boardCourseChoices, listBoards, listCourseBoards } from "@/lib/data/shared";
import { formatRelative, requestTime } from "@/lib/format";

export async function BoardsPage({ role }: { role: "instructor" | "student" }) {
  const user = await requireUser();
  const [boards, courseBoards, manageable] = await Promise.all([
    listBoards(user),
    listCourseBoards(user),
    role === "instructor" ? boardCourseChoices(user.id) : Promise.resolve([]),
  ]);
  const mine = boards.filter((b) => b.ownerId === user.id);
  const shared = boards.filter((b) => b.ownerId !== user.id);
  const now = requestTime();

  const grid = (items: typeof boards) => (
    <ul className="stagger grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((b) => (
        <li key={b.id}>
          <Link href={`/${role}/boards/${b.id}`} className="card-hover group block rounded-2xl border border-border bg-surface p-4 shadow-card">
            <div className="bg-dots mb-3 grid h-28 place-items-center rounded-xl bg-surface-2 text-muted transition group-hover:text-accent">
              <PenTool className="size-8 transition group-hover:-rotate-12" />
            </div>
            <p className="truncate font-medium">{b.title}</p>
            <p className="mt-0.5 flex items-center gap-2 text-xs text-muted">
              {b.ownerId === user.id ? `Edited ${formatRelative(b.updatedAt, now)}` : `By ${b.ownerName}`}
              {b.sharedCourseId && b.ownerId === user.id && <Badge tone="accent"><Users /> Shared</Badge>}
            </p>
          </Link>
        </li>
      ))}
    </ul>
  );

  // 5.1: boards that belong to a course (staff of the course and its enrolled students).
  const courseGrid = (
    <ul className="stagger grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {courseBoards.map((b) => (
        <li key={b.id}>
          <Link href={`/${role}/boards/${b.id}`} className="card-hover group block rounded-2xl border border-border bg-surface p-4 shadow-card">
            <div className="bg-dots mb-3 grid h-28 place-items-center rounded-xl bg-surface-2 text-muted transition group-hover:text-accent">
              <Presentation className="size-8 transition group-hover:-rotate-6" />
            </div>
            <p className="truncate font-medium">{b.title}</p>
            <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted">
              {b.courseCode} · Edited {formatRelative(b.updatedAt, now)}
              <Badge tone={b.studentAccess === "edit" ? "success" : "neutral"}>{b.studentAccess === "edit" ? "Students can draw" : "View only for students"}</Badge>
            </p>
          </Link>
        </li>
      ))}
    </ul>
  );

  return (
    <>
      <PageHeader eyebrow="Tools" title="Whiteboards" subtitle="Sketch diagrams, work through problems and plan lessons. Everything saves automatically." />
      <Card className="mb-6">
        <form action={createBoard} className="flex flex-wrap gap-2">
          <Input name="title" placeholder="New board title, e.g. Binary search trees" maxLength={80} className="max-w-md flex-1" />
          <Button disabled={mine.length >= 50}><Plus className="size-4" /> New board</Button>
        </form>
        {mine.length >= 50 && <p className="mt-2 text-sm text-muted">You have 50 boards, the maximum. Delete one to create another.</p>}
      </Card>
      <h2 className="mb-3 text-sm font-semibold text-muted">My boards</h2>
      {mine.length ? grid(mine) : <Empty icon={<PenTool />}>No boards yet. Create one above.</Empty>}
      {role === "student" && (
        <>
          <h2 className="mb-3 mt-8 text-sm font-semibold text-muted">Shared by your instructors</h2>
          {shared.length ? grid(shared) : <Empty>No shared boards yet.</Empty>}
        </>
      )}
      <h2 className="mb-3 mt-8 text-sm font-semibold text-muted">Course boards</h2>
      {role === "instructor" && manageable.length > 0 && (
        <Card className="mb-4" title="New course board" description="A course board belongs to the course: its staff and enrolled students can open it. Choose whether students may draw on it or only watch; you can change this later.">
          <ActionForm action={createCourseBoard} submitLabel="Create course board" className="grid gap-3 sm:grid-cols-3 sm:items-end">
            <Field label="Title"><Input name="title" required maxLength={80} placeholder="e.g. Week 5 lecture board" /></Field>
            <Field label="Course">
              <Select name="courseId" required defaultValue={manageable[0].id}>
                {manageable.map((c) => (
                  <option key={c.id} value={c.id}>{c.code} · {c.title}</option>
                ))}
              </Select>
            </Field>
            <Field label="Students">
              <Select name="studentAccess" defaultValue="view">
                <option value="view">View only</option>
                <option value="edit">Can draw (collaborative)</option>
              </Select>
            </Field>
          </ActionForm>
        </Card>
      )}
      {courseBoards.length ? courseGrid : <Empty icon={<Presentation />}>{role === "instructor" ? "No course boards yet." : "Your courses have no boards yet."}</Empty>}
    </>
  );
}
