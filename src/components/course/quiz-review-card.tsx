import { Eye } from "lucide-react";
import Link from "next/link";
import { saveQuizReview } from "@/app/actions/overrides";
import { ActionForm } from "@/components/action-form";
import { Card } from "@/components/ui";
import { isDefaultReview, REVIEW_ITEMS, REVIEW_LABEL, type ReviewItem } from "@/lib/quiz-review";

/**
 * Quiz review options (4.10): what students see of a finished attempt, right after it and
 * after the quiz closes. Editable with `course.manage`; others see the current choice.
 */
export function QuizReviewCard({
  quiz,
  courseId,
  canManage,
}: {
  quiz: { id: string; reviewImmediate: ReviewItem[]; reviewAfterClose: ReviewItem[]; gradesReleased: boolean };
  courseId: string;
  canManage: boolean;
}) {
  const columns = [
    { name: "immediate", legend: "Right after the attempt", chosen: new Set(quiz.reviewImmediate) },
    { name: "afterClose", legend: "After the quiz closes", chosen: new Set(quiz.reviewAfterClose) },
  ] as const;
  const description = (
    <>
      “Closes” means after the latest deadline of anyone, including <Link href={`/instructor/courses/${courseId}/overrides`} className="text-accent hover:underline">overrides</Link>, so nobody can pass the answers to a student who is still working.
      {!quiz.gradesReleased && " Grades of this quiz are not released: students see no score, marks, answers or explanations until you release them."}
      {isDefaultReview(quiz.reviewImmediate, quiz.reviewAfterClose) && " These are the defaults."}
    </>
  );
  const boxes = (disabled: boolean) => (
    <div className="grid gap-4 sm:grid-cols-2">
      {columns.map((c) => (
        <fieldset key={c.name} className="space-y-1.5">
          <legend className="mb-1 text-sm font-medium">{c.legend}</legend>
          {REVIEW_ITEMS.map((item) => (
            <label key={item} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name={c.name} value={item} defaultChecked={c.chosen.has(item)} disabled={disabled} className="size-4 accent-[var(--accent)]" />
              {REVIEW_LABEL[item]}
            </label>
          ))}
        </fieldset>
      ))}
    </div>
  );
  return (
    <Card title="Review options" icon={<Eye />} description={description} className="mb-6">
      {canManage ? (
        <ActionForm action={saveQuizReview} submitLabel="Save review options">
          <input type="hidden" name="quizId" value={quiz.id} />
          {boxes(false)}
        </ActionForm>
      ) : (
        boxes(true)
      )}
    </Card>
  );
}
