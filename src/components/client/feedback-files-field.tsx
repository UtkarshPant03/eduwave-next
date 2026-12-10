"use client";

import { useState } from "react";
import { Field, Input } from "@/components/ui";
import { formatBytes } from "@/lib/format";

/**
 * File picker for a grader's feedback files. Checks the count and the total size in the
 * browser, like the student's SubmissionForm: a request larger than
 * serverActions.bodySizeLimit is rejected by Next.js before the Server Action (and its own
 * checkUploads) can answer, which would replace the grading page with the error view.
 * The server still enforces both limits; this only keeps the grader's page and input.
 */
export function FeedbackFilesField({ accept, maxBytes, remaining, maxFiles }: { accept: string; maxBytes: number; remaining: number; maxFiles: number }) {
  const [problem, setProblem] = useState<string>();
  const full = remaining <= 0;
  // Whole megabytes, worded like the server's own message ("8 MB in total").
  const limit = `${+(maxBytes / 1024 / 1024).toFixed(1)} MB`;

  return (
    <>
      <Field
        label="Add files for the student"
        hint={full ? `This submission already has ${maxFiles} files for the student: remove one to add another.` : `Up to ${maxFiles} per submission (${remaining} more allowed) · ${limit} in total per upload`}
      >
        <Input
          name="files"
          type="file"
          multiple
          accept={accept}
          required
          disabled={full}
          onChange={(e) => {
            const list = [...(e.target.files ?? [])];
            const total = list.reduce((s, f) => s + f.size, 0);
            const empty = list.find((f) => f.size === 0);
            const issue = empty
              ? `"${empty.name}" is empty. Choose a file with content.`
              : list.length > remaining
                ? `You can add ${remaining} more file${remaining === 1 ? "" : "s"} (the limit is ${maxFiles} per submission).`
                : total > maxBytes
                  ? `Files sent together must be ${limit} or smaller in total (these are ${formatBytes(total)}).`
                  : undefined;
            setProblem(issue);
            if (issue) e.target.value = "";
          }}
        />
      </Field>
      {problem && <p role="alert" className="text-sm text-danger">{problem}</p>}
    </>
  );
}
