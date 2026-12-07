import type { Metadata } from "next";
import { CheckCircle2, GraduationCap, KeyRound, Lock, Users } from "lucide-react";
import Link from "next/link";
import { EnrolDialog } from "@/components/client/enrol-dialog";
import { CatalogFilter } from "@/components/client/catalog-filter";
import { plainText } from "@/components/markdown";
import { Badge, buttonClass, CourseChip, PageHeader } from "@/components/ui";
import { courseKey } from "@/lib/course-colors";
import { requireStudent } from "@/lib/auth/dal";
import { courseCatalog } from "@/lib/data/courses";

export const metadata: Metadata = { title: "Course catalogue" };

export default async function CatalogPage() {
  const user = await requireStudent();
  const courses = await courseCatalog(user.id);
  const departments = [...new Set(courses.map((c) => c.department))].sort();

  return (
    <>
      <PageHeader eyebrow="Learning" title="Course catalogue" subtitle="Browse courses offered this term. Enrol with the key your instructor shares in class." />
      <CatalogFilter
        departments={departments}
        items={courses.map((c) => ({
          key: c.id,
          department: c.department,
          text: `${c.code} ${c.title} ${c.instructor} ${c.department}`,
          node: (
            // Catalogue cover (§7 Phase 4): the course tint with its code chip, credits and
            // pattern, like the course cards (min-height, no clipping: the header rounds its
            // own corners, so the Enrol button's focus ring is never cut).
            <article data-course={courseKey(c.color)} className="card-hover flex h-full flex-col rounded-card border border-border bg-surface shadow-e1">
              <div className="ew-course-head relative min-h-[4.75rem] rounded-t-[13px] bg-course-tint px-4 py-3.5">
                <span className="ew-pattern w-[34%] rounded-tr-[13px]" aria-hidden />
                <div className="relative flex flex-wrap items-center gap-2">
                  <CourseChip code={c.code} color={c.color} />
                </div>
                <p className="relative mt-2 text-xs font-semibold text-course-ink">{c.credits} credits</p>
              </div>
              <div className="flex flex-1 flex-col gap-2 p-4">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                  {/* Separate items with a gap, not "·" characters, so nothing dangles when the row wraps. */}
                  <Badge icon={false}>{c.department}</Badge>
                  <span>{c.term}</span>
                </div>
                <h3 className="text-title font-semibold">{c.title}</h3>
                {/* Descriptions are Markdown; a card shows them as plain text (no raw ** or #). */}
                {c.description && <p className="line-clamp-3 text-sm text-muted">{plainText(c.description)}</p>}
                <p className="mt-auto flex items-center gap-3 pt-2 text-xs text-muted">
                  <span className="flex items-center gap-1"><GraduationCap className="size-3.5" aria-hidden /> {c.instructor}</span>
                  <span className="flex items-center gap-1"><Users className="size-3.5" aria-hidden /> {c.students} enrolled</span>
                </p>
                <div className="pt-2">
                  {c.enrolled ? (
                    <Link href={`/student/courses/${c.id}`} className={`${buttonClass("secondary", "sm")} w-full`}><CheckCircle2 className="size-3.5 text-success" /> Enrolled · Open</Link>
                  ) : c.selfEnrol ? (
                    <EnrolDialog courseId={c.id} label={`${c.code} · ${c.title}`} trigger={<><KeyRound className="size-3.5" /> Enrol with key</>} />
                  ) : (
                    <p className="flex items-center justify-center gap-1.5 rounded-control bg-surface-2 py-1.5 text-xs text-muted"><Lock className="size-3.5" /> Enrolment by instructor only</p>
                  )}
                </div>
              </div>
            </article>
          ),
        }))}
      />
    </>
  );
}
