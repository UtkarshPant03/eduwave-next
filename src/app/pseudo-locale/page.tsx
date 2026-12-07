import type { Metadata } from "next";
import { CheckCircle2, Clock, EyeOff, Lock, XCircle } from "lucide-react";
import { Logo } from "@/components/brand";
import { Badge, Button, Card, CourseChip, Empty, Field, IconChip, Input, Progress } from "@/components/ui";
import { COURSE_COLORS } from "@/lib/course-colors";

export const metadata: Metadata = { title: "Pseudo-localisation", robots: { index: false, follow: false } };

/**
 * Pseudo-localisation page (DESIGN_PLAN.md §7 Phase 5; IN I-6, I-7): every badge, chip,
 * button and heading style with Hindi strings, so layout checks (tests/a11y-extra.mjs reflow
 * at 320 px with text spacing, axe) see Devanagari at the sizes the app uses. Static, no
 * request data and nothing about any user; not linked from the app. The strings are
 * placeholders for layout testing, not reviewed translations; no Devanagari web font is
 * loaded (owner decision), so this shows the platform's own face.
 */
export default function PseudoLocalePage() {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-5xl items-center gap-4 px-4 py-3 sm:px-6">
          <Logo />
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 space-y-8 px-4 py-10 sm:px-6">
        <div>
          <h1 className="text-h1 font-bold">Pseudo-localisation</h1>
          <p className="mt-2 max-w-prose text-sm text-muted">
            Every badge, chip, button and heading style with Hindi strings, for layout testing. The strings are placeholders,
            not reviewed translations.
          </p>
        </div>

        <div lang="hi" className="space-y-8">
          <section aria-labelledby="pl-head" className="space-y-3">
            <h2 id="pl-head" className="text-h2 font-bold">शीर्षक और पाठ</h2>
            <p className="text-display font-bold">आपके पाठ्यक्रम, समय सीमाएँ और ग्रेड एक ही जगह</p>
            <p className="text-h1 font-bold">डेटा संरचनाएँ और एल्गोरिदम</p>
            <p className="text-h2 font-bold">आगे क्या है</p>
            <p className="text-title font-semibold">सप्ताह 4: बाइनरी सर्च ट्री</p>
            <p className="text-read">निर्देश: अपनी रिपोर्ट पीडीएफ़ के रूप में जमा करें। देर से जमा करने पर अंक कम हो सकते हैं।</p>
            <p className="text-sm">पिछला उत्तर सहेजा गया · रात 9:41</p>
            <p className="text-xs text-muted">11 में से 3 गतिविधियाँ पूरी</p>
          </section>

          <section aria-labelledby="pl-badges" className="space-y-3">
            <h2 id="pl-badges" className="text-h2 font-bold">स्थिति बैज</h2>
            <div className="flex flex-wrap gap-2">
              <Badge>शुरू नहीं किया</Badge>
              <Badge tone="accent">इस सप्ताह</Badge>
              <Badge tone="success">जमा किया गया</Badge>
              <Badge tone="success">अंक दिए गए 18 / 20</Badge>
              <Badge tone="warning">देर से जमा करने की अवधि खुली है</Badge>
              <Badge tone="danger">समय सीमा बीत गई</Badge>
              <Badge icon={<Lock aria-hidden />}>2 दिन में खुलेगा</Badge>
              <Badge icon={<EyeOff aria-hidden />}>जारी नहीं किया गया</Badge>
              <Badge tone="success" icon={<CheckCircle2 aria-hidden />}>सही</Badge>
              <Badge tone="danger" icon={<XCircle aria-hidden />}>गलत</Badge>
              <Badge icon={false}>अस्थायी</Badge>
            </div>
          </section>

          <section aria-labelledby="pl-chips" className="space-y-3">
            <h2 id="pl-chips" className="text-h2 font-bold">पाठ्यक्रम कोड और प्रगति</h2>
            <div className="flex flex-wrap gap-2">
              {COURSE_COLORS.map((c) => <CourseChip key={c} code="CS201" color={c} />)}
            </div>
            <div className="max-w-sm space-y-1.5">
              <Progress value={27} label="पाठ्यक्रम प्रगति" course="indigo" showValue={false} />
              <p className="text-xs">11 में से 3 गतिविधियाँ पूरी</p>
            </div>
            <ul className="flex flex-wrap gap-3 text-sm">
              <li className="flex items-center gap-2"><IconChip size="sm"><Clock /></IconChip> शेष समय 11:42</li>
              <li className="flex items-center gap-2"><IconChip size="sm" tone="success"><CheckCircle2 /></IconChip> सप्ताह पूरा</li>
            </ul>
          </section>

          <section aria-labelledby="pl-buttons" className="space-y-3">
            <h2 id="pl-buttons" className="text-h2 font-bold">बटन</h2>
            <div className="flex flex-wrap gap-2">
              <Button size="lg">असाइनमेंट जमा करें</Button>
              <Button>जारी रखें · सप्ताह 4</Button>
              <Button variant="secondary">पिछला</Button>
              <Button variant="secondary">अगला प्रश्न</Button>
              <Button variant="ghost">रद्द करें</Button>
              <Button variant="danger">हटाएँ</Button>
              <Button size="sm" variant="secondary">फ़ाइलें चुनें</Button>
            </div>
          </section>

          <section aria-labelledby="pl-tabs" className="space-y-3">
            <h2 id="pl-tabs" className="text-h2 font-bold">टैब और नेविगेशन</h2>
            <ul className="flex flex-wrap gap-2 text-sm font-semibold">
              {["पाठ्यक्रम सामग्री", "चर्चाएँ", "उपस्थिति", "ग्रेड", "डैशबोर्ड", "कैलेंडर", "और"].map((t) => (
                <li key={t} className="rounded-control border border-border-input bg-surface px-3 py-2">{t}</li>
              ))}
            </ul>
          </section>

          <div className="grid gap-6 md:grid-cols-2">
            <Card title="हाल की प्रतिक्रिया" description="आपके प्रशिक्षकों की लिखित टिप्पणियाँ">
              <p className="text-read">&ldquo;अच्छा काम। जटिलता का विश्लेषण और स्पष्ट करें।&rdquo;</p>
            </Card>
            <Card title="साइन इन करें">
              <div className="grid gap-3">
                <Field label="ईमेल या छात्र आईडी"><Input name="pl-identifier" autoComplete="off" /></Field>
                <Button className="w-full">साइन इन करें</Button>
              </div>
            </Card>
          </div>

          <Empty>अगले दो सप्ताह में कुछ भी देय नहीं है।</Empty>
        </div>
      </main>
    </div>
  );
}
