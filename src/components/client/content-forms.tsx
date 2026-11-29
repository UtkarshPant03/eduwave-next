"use client";

import { Folder, ScrollText, Tag } from "lucide-react";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { addFolder, addLabel, addPage } from "@/app/actions/resources";
import { ActionForm } from "@/components/action-form";
import { Field, Input, Select, Textarea } from "@/components/ui";
import { LocalDateTimeInput } from "./local-datetime-input";

type Section = { id: string; title: string };

function SectionSelect({ sections }: { sections: Section[] }) {
  return (
    <Field label="Section">
      <Select name="sectionId" defaultValue={sections[0]?.id ?? ""}>
        <option value="">General</option>
        {sections.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
      </Select>
    </Field>
  );
}

const KINDS = [
  { id: "page", label: "Page", icon: ScrollText },
  { id: "folder", label: "Folder", icon: Folder },
  { id: "label", label: "Label", icon: Tag },
] as const;

/** Add a page (Markdown), a folder (several files) or a label (a heading in the outline). 4.10. */
export function ContentItemForm({ courseId, sections, accept }: { courseId: string; sections: Section[]; accept: string }) {
  const [kind, setKind] = useState<(typeof KINDS)[number]["id"]>("page");
  const action = kind === "page" ? addPage : kind === "folder" ? addFolder : addLabel;
  return (
    <div className="grid gap-3">
      <div role="radiogroup" aria-label="Item type" className="inline-flex w-fit rounded-xl border border-border bg-surface-2 p-1 text-sm">
        {KINDS.map((k) => (
          <button
            key={k.id}
            type="button"
            role="radio"
            aria-checked={kind === k.id}
            onClick={() => setKind(k.id)}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1 transition ${kind === k.id ? "bg-surface font-medium shadow-sm" : "text-muted"}`}
          >
            <k.icon className="size-3.5" aria-hidden /> {k.label}
          </button>
        ))}
      </div>
      {/* key: a fresh form per kind, so fields of another kind are never submitted. */}
      <ActionForm key={kind} action={action} submitLabel={kind === "page" ? "Add page" : kind === "folder" ? "Add folder" : "Add label"}>
        <input type="hidden" name="courseId" value={courseId} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={kind === "label" ? "Label text" : "Title"}>
            <Input name="title" required maxLength={160} placeholder={kind === "label" ? "Week 3: revision" : kind === "folder" ? "Lab 2 starter files" : "Reading guide"} />
          </Field>
          <SectionSelect sections={sections} />
        </div>
        <Field label={kind === "label" ? "Second line (optional)" : "Description (optional)"}><Input name="description" maxLength={1000} /></Field>
        {kind === "page" && (
          <Field label="Content" hint="Markdown: headings (#), lists, **bold**, links and code. Shown inside the course; raw HTML is not rendered.">
            <Textarea name="body" required rows={8} maxLength={100_000} />
          </Field>
        )}
        {kind === "folder" && (
          <Field label="Files" hint="Up to 20 files and 8 MB per upload; add more later. PDF, images, Word, PowerPoint, Excel, TXT, CSV.">
            <Input type="file" name="files" multiple required accept={accept} />
          </Field>
        )}
        {kind === "label" && <p className="text-xs text-muted">Labels are headings or short notes in the outline. They have no completion and don&apos;t count towards progress.</p>}
      </ActionForm>
    </div>
  );
}

/**
 * A date and time typed in the user's zone and submitted as ISO (UTC) under `name`, for
 * forms that post FormData. The visible field has no name; the hidden one carries the value.
 */
export function IsoDateTimeInput({ name, iso, ...props }: { name: string; iso?: string } & Omit<ComponentProps<"input">, "type" | "defaultValue" | "name">) {
  const hidden = useRef<HTMLInputElement>(null);
  const holder = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (hidden.current && iso) hidden.current.value = iso;
    // The form's reset (after a successful save) also clears the hidden value.
    const form = holder.current?.closest("form");
    const clear = () => {
      if (hidden.current) hidden.current.value = "";
    };
    form?.addEventListener("reset", clear);
    return () => form?.removeEventListener("reset", clear);
  }, [iso]);
  return (
    <span ref={holder} className="contents">
      <LocalDateTimeInput
        iso={iso}
        {...props}
        onChange={(e) => {
          if (hidden.current) hidden.current.value = e.currentTarget.value ? new Date(e.currentTarget.value).toISOString() : "";
        }}
      />
      <input ref={hidden} type="hidden" name={name} />
    </span>
  );
}
