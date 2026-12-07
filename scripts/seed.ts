/**
 * Sample university data for development, demos and classroom use.
 * Run with: npm run db:seed   (after npm run db:migrate)
 *
 * Sign-in (all sample accounts use the password  eduwave2026 ):
 *   Admin       admin@eduwave.edu
 *   Instructor  meera.iyer@eduwave.edu  (CS201, CS204)
 *               rahul.verma@eduwave.edu (MA202)
 *               sara.thomas@eduwave.edu (HS101)
 *   TA          karan.mehra@eduwave.edu (teaching assistant on CS201)
 *   (Meera Iyer is also HOD of Computer Science & Engineering; Sara Thomas coordinates HS101.)
 *   Doubts (5.2): 24CS1001 and 24CS1002 each have a private CS201 doubt.
 *   Student     24CS1001 … 24CS1012   (or their emails)
 *
 * Sample passwords are deliberately simple; real accounts must pass the password policy.
 */
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { deflateSync } from "node:zlib";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "../src/db";
import { deploymentMode } from "../src/lib/env";
import { scaledGrade } from "../src/lib/marking";
import { SAMPLE_PASSWORD } from "../src/lib/sample-data";

const DAY = 86_400_000;
const now = Date.now();
const at = (days: number, hour = 23, minute = 59) => {
  const d = new Date(now + days * DAY);
  d.setHours(hour, minute, 0, 0);
  return d;
};
const room = () => `eduwave-${randomBytes(12).toString("hex")}`;
const sized = (data: Buffer) => ({ data, size: data.length });

/** A minimal one-page PDF showing one line of text (sample data only). */
function tinyPdf(line: string) {
  const NL = "\n";
  const text = line.replace(/[()\\]/g, "");
  const stream = `BT /F1 14 Tf 72 720 Td (${text}) Tj ET`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${stream.length} >>${NL}stream${NL}${stream}${NL}endstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = `%PDF-1.4${NL}`;
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj${NL}${o}${NL}endobj${NL}`;
  });
  const xref = pdf.length;
  pdf += `xref${NL}0 ${objs.length + 1}${NL}0000000000 65535 f ${NL}`;
  pdf += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n ${NL}`).join("");
  pdf += `trailer${NL}<< /Size ${objs.length + 1} /Root 1 0 R >>${NL}startxref${NL}${xref}${NL}%%EOF${NL}`;
  return Buffer.from(pdf, "latin1");
}
/** CRC-32 (PNG chunk checksums). */
function crc32(buf: Buffer) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}
/**
 * A small PNG "screenshot" of a terminal with an error (sample data only): a light background,
 * a dark terminal panel and red and grey "text" bars. No metadata chunks.
 */
function samplePng(width = 240, height = 140) {
  const px = (x: number, y: number): [number, number, number] => {
    const inPanel = x >= 12 && x < width - 12 && y >= 14 && y < height - 14;
    if (!inPanel) return [241, 245, 249];
    const line = Math.floor((y - 24) / 14);
    const inLine = y >= 24 && (y - 24) % 14 < 6 && line < 6;
    const lineEnd = [150, 110, 180, 90, 200, 130][line] ?? 0;
    if (inLine && x >= 24 && x < 24 + lineEnd) return line === 3 ? [239, 68, 68] : [148, 163, 184];
    return [30, 41, 59];
  };
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) raw.set(px(x, y), row + 1 + x * 3);
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const none2 = { selectedIndex: null, selectedIndexes: null, textAnswer: null, numberAnswer: null };

const STUDENTS = [
  ["Ananya Rao", "24CS1001"], ["Arjun Mehta", "24CS1002"], ["Diya Negi", "24CS1003"], ["Kabir Rawat", "24CS1004"],
  ["Ishita Bhatt", "24CS1005"], ["Rohan Joshi", "24CS1006"], ["Sneha Pillai", "24CS1007"], ["Vikram Singh", "24CS1008"],
  ["Aisha Khan", "24CS1009"], ["Nikhil Sharma", "24CS1010"], ["Priya Nair", "24CS1011"], ["Aditya Kapoor", "24CS1012"],
] as const;

async function main() {
  // Sample accounts share a password that is printed in the README: never in production.
  if (deploymentMode() === "production") {
    console.error("Refusing to load sample data: this is a production configuration (EDUWAVE_ENV/NODE_ENV).");
    console.error("Sample accounts use a published password. Use `npm run create-admin` for a real installation.");
    process.exit(1);
  }
  if (await db.query.users.findFirst({ where: (u, { eq }) => eq(u.email, "admin@eduwave.edu") })) {
    console.log("Seed data already present, skipping.");
    return;
  }
  const hash = await bcrypt.hash(SAMPLE_PASSWORD, 12);

  await db.transaction(async (tx) => {
    const u = schema.users;
    const [admin] = await tx
      .insert(u)
      .values({ role: "admin", name: "Office of Academic IT", email: "admin@eduwave.edu", passwordHash: hash, department: "IT Services" })
      .returning({ id: u.id });
    const [meera, rahul, sara] = await tx
      .insert(u)
      .values([
        { role: "instructor" as const, name: "Dr. Meera Iyer", email: "meera.iyer@eduwave.edu", passwordHash: hash, department: "Computer Science & Engineering", program: "Associate Professor" },
        { role: "instructor" as const, name: "Dr. Rahul Verma", email: "rahul.verma@eduwave.edu", passwordHash: hash, department: "Mathematics", program: "Assistant Professor" },
        { role: "instructor" as const, name: "Prof. Sara Thomas", email: "sara.thomas@eduwave.edu", passwordHash: hash, department: "Humanities & Social Sciences", program: "Professor" },
        { role: "instructor" as const, name: "Karan Mehra", email: "karan.mehra@eduwave.edu", passwordHash: hash, department: "Computer Science & Engineering", program: "Teaching assistant" },
      ])
      .returning();
    const karan = (await tx.query.users.findFirst({ where: (x, { eq }) => eq(x.email, "karan.mehra@eduwave.edu") }))!;
    const students = await tx
      .insert(u)
      .values(
        STUDENTS.map(([name, sid]) => ({
          role: "student" as const,
          name,
          studentId: sid,
          email: `${name.toLowerCase().replace(/\s+/g, ".")}@student.eduwave.edu`,
          passwordHash: hash,
          department: "Computer Science & Engineering",
          program: "B.Tech CSE, Year 2",
          lastLoginAt: new Date(now - Math.floor(Math.random() * 5) * DAY),
        })),
      )
      .returning();

    // Academic structure (sample data, not Graphic Era's official structure).
    const [cse, maths, hss] = await tx
      .insert(schema.departments)
      .values([{ name: "Computer Science & Engineering" }, { name: "Mathematics" }, { name: "Humanities & Social Sciences" }])
      .returning();
    const [btech] = await tx.insert(schema.programmes).values({ departmentId: cse.id, name: "B.Tech Computer Science and Engineering", semesters: 8 }).returning();
    const [session] = await tx.insert(schema.academicSessions).values({ name: "2026–27", startsOn: "2026-07-01", endsOn: "2027-06-30" }).returning();
    const [oddSem] = await tx.insert(schema.terms).values({ sessionId: session.id, name: "Odd semester", startsOn: "2026-07-15", endsOn: "2026-12-20" }).returning();
    await tx.insert(schema.terms).values({ sessionId: session.id, name: "Even semester", startsOn: "2027-01-05", endsOn: "2027-05-31" });
    const [batch] = await tx.insert(schema.batches).values({ programmeId: btech.id, intakeYear: 2024, name: "B.Tech CSE 2024" }).returning();
    const [secA, secB] = await tx.insert(schema.classSections).values([{ batchId: batch.id, name: "A" }, { batchId: batch.id, name: "B" }]).returning();
    await tx.insert(schema.studentSections).values(students.map((s, i) => ({ studentId: s.id, termId: oddSem.id, sectionId: i < 6 ? secA.id : secB.id })));

    const term = "2026–27 · Odd semester";
    const linked = { termId: oddSem.id };
    const [ds, dbms, prob, comm] = await tx
      .insert(schema.courses)
      .values([
        { ...linked, departmentId: cse.id, code: "CS201", title: "Data Structures and Algorithms", department: "Computer Science & Engineering", term, credits: 4, color: "indigo", instructorId: meera.id, enrollmentKey: "dsa-autumn26", description: "Arrays, linked lists, stacks, queues, trees, heaps, hashing and graphs, with **asymptotic analysis** and hands-on C++ labs." },
        { ...linked, departmentId: cse.id, code: "CS204", title: "Database Management Systems", department: "Computer Science & Engineering", term, credits: 4, color: "violet", instructorId: meera.id, enrollmentKey: "dbms-autumn26", description: "Relational model, SQL, normalisation, transactions and indexing. Labs use PostgreSQL." },
        { ...linked, departmentId: maths.id, code: "MA202", title: "Probability and Statistics", department: "Mathematics", term, credits: 3, color: "teal", instructorId: rahul.id, enrollmentKey: null, description: "Probability spaces, random variables, common distributions, estimation and hypothesis testing." },
        { ...linked, departmentId: hss.id, code: "HS101", title: "Technical Communication", department: "Humanities & Social Sciences", term, credits: 2, color: "amber", instructorId: sara.id, enrollmentKey: "comm2026", description: "Writing reports, documentation and presentations for technical audiences." },
      ])
      .returning();

    // Sections taking each course; a teaching assistant on CS201.
    await tx.insert(schema.courseSections).values([
      { courseId: ds.id, sectionId: secA.id },
      { courseId: ds.id, sectionId: secB.id },
      { courseId: prob.id, sectionId: secA.id },
      { courseId: prob.id, sectionId: secB.id },
    ]);
    await tx.insert(schema.courseStaff).values({ courseId: ds.id, userId: karan.id, role: "teaching_assistant" });
    // Department role and a course coordinator (sample data).
    await tx.insert(schema.roleAssignments).values({ userId: meera.id, role: "hod", departmentId: cse.id });
    await tx
      .update(schema.courseStaff)
      .set({ role: "coordinator" })
      .where(and(eq(schema.courseStaff.courseId, comm.id), eq(schema.courseStaff.userId, sara.id)));

    // Enrolments: everyone in CS201/MA202/HS101, the first 9 in CS204.
    await tx.insert(schema.enrollments).values([
      ...students.map((s) => ({ courseId: ds.id, userId: s.id, enrolledAt: new Date(now - 40 * DAY) })),
      ...students.map((s) => ({ courseId: prob.id, userId: s.id, enrolledAt: new Date(now - 40 * DAY) })),
      ...students.map((s) => ({ courseId: comm.id, userId: s.id, enrolledAt: new Date(now - 38 * DAY) })),
      ...students.slice(0, 9).map((s) => ({ courseId: dbms.id, userId: s.id, enrolledAt: new Date(now - 39 * DAY) })),
    ]);

    // Attendance: three past CS201 classes (no minimum configured: that's the university's policy to set).
    const classes = await tx
      .insert(schema.attendanceSessions)
      .values([
        { courseId: ds.id, heldAt: at(-9, 10, 0), topic: "Arrays and linked lists", createdBy: meera.id },
        { courseId: ds.id, heldAt: at(-7, 10, 0), topic: "Stacks and queues", createdBy: meera.id },
        { courseId: ds.id, heldAt: at(-2, 10, 0), topic: "Binary search trees", createdBy: meera.id },
      ])
      .returning();
    await tx.insert(schema.attendanceRecords).values(
      classes.flatMap((c, k) =>
        students.map((s, i) => ({
          sessionId: c.id,
          studentId: s.id,
          markedBy: meera.id,
          note: "marked",
          status: (i === 3 && k < 2 ? "absent" : i === 5 && k === 1 ? "late" : i === 7 && k === 2 ? "excused" : "present") as "present" | "absent" | "late" | "excused",
        })),
      ),
    );

    // Sections (weeks) for every course.
    const weekTitles: Record<string, string[]> = {
      [ds.id]: ["Week 1 · Complexity analysis", "Week 2 · Arrays and linked lists", "Week 3 · Stacks and queues", "Week 4 · Trees and BSTs", "Week 5 · Heaps and hashing", "Week 6 · Graphs"],
      [dbms.id]: ["Week 1 · Relational model", "Week 2 · SQL fundamentals", "Week 3 · Joins and subqueries", "Week 4 · Normalisation", "Week 5 · Transactions"],
      [prob.id]: ["Week 1 · Probability axioms", "Week 2 · Random variables", "Week 3 · Distributions", "Week 4 · Estimation"],
      [comm.id]: ["Unit 1 · Writing for engineers", "Unit 2 · Reports and documentation", "Unit 3 · Presentations"],
    };
    const sec: Record<string, { id: string }[]> = {};
    for (const [courseId, titles] of Object.entries(weekTitles)) {
      sec[courseId] = await tx
        .insert(schema.sections)
        .values(titles.map((title, position) => ({ courseId, position, title, summary: position === 0 ? "Start here: course overview, policies and the first readings." : null })))
        .returning({ id: schema.sections.id });
    }

    // Materials (real, public learning resources).
    await tx.insert(schema.resources).values([
      { courseId: ds.id, sectionId: sec[ds.id][0].id, title: "Big-O notation (Khan Academy)", url: "https://www.khanacademy.org/computing/computer-science/algorithms/asymptotic-notation/a/big-o-notation" },
      { courseId: ds.id, sectionId: sec[ds.id][1].id, title: "Linked list (Wikipedia)", url: "https://en.wikipedia.org/wiki/Linked_list" },
      { courseId: ds.id, sectionId: sec[ds.id][2].id, title: "Stack data structure (Wikipedia)", url: "https://en.wikipedia.org/wiki/Stack_(abstract_data_type)" },
      { courseId: ds.id, sectionId: sec[ds.id][3].id, title: "Binary search tree visualisation (VisuAlgo)", url: "https://visualgo.net/en/bst" },
      { courseId: dbms.id, sectionId: sec[dbms.id][1].id, title: "PostgreSQL tutorial (official docs)", url: "https://www.postgresql.org/docs/current/tutorial.html" },
      { courseId: dbms.id, sectionId: sec[dbms.id][3].id, title: "Database normalisation (Wikipedia)", url: "https://en.wikipedia.org/wiki/Database_normalization" },
      { courseId: prob.id, sectionId: sec[prob.id][0].id, title: "Probability (Khan Academy)", url: "https://www.khanacademy.org/math/statistics-probability/probability-library" },
      { courseId: comm.id, sectionId: sec[comm.id][1].id, title: "Technical writing courses (Google)", url: "https://developers.google.com/tech-writing" },
    ]);

    // Assignments: one graded, one submitted & awaiting grading, one upcoming.
    const [a1, a2, a3, a4] = await tx
      .insert(schema.assignments)
      .values([
        { courseId: ds.id, sectionId: sec[ds.id][1].id, title: "Lab 2: Singly linked list", instructions: "### Objective\nImplement a singly linked list in C++ with `insert`, `remove` and `reverse`.\n\n### Deliverables\n- Source code (.zip or .cpp)\n- A short note on the time complexity of each operation", dueAt: at(-10), maxPoints: 20, lateDays: 2, maxFiles: 3 },
        { courseId: ds.id, sectionId: sec[ds.id][3].id, title: "Lab 4: Binary search trees", instructions: "### Objective\nImplement BST insert, search and in-order traversal.\n\n**Bonus:** implement deletion with all three cases.", dueAt: at(-1), maxPoints: 20, lateDays: 3 },
        { courseId: ds.id, sectionId: sec[ds.id][4].id, title: "Lab 5: Hash table with chaining", instructions: "Implement a hash table with separate chaining and report the load factor after 10,000 random inserts.", dueAt: at(5), maxPoints: 25, lateDays: 2 },
        { courseId: dbms.id, sectionId: sec[dbms.id][2].id, title: "SQL worksheet 3: joins", instructions: "Answer the 10 join questions in the attached worksheet. Submit your SQL queries as text.", dueAt: at(3), maxPoints: 30, lateDays: 1 },
      ])
      .returning();
    const lab2Grades = [18, 20, 15, 12, 17, 19, 16, 14, 20, 11, 17, 13];
    // Lab 2 accepts up to 3 files (4.5). Submissions are written ungraded first: a graded
    // submission accepts no new version (database rule), so versions come before grades.
    const lab2Text = "Implementation attached. insert O(1) at head, remove O(n), reverse O(n).";
    const lab2 = await tx
      .insert(schema.submissions)
      .values(
        students.map((s, i) => ({
          assignmentId: a1.id,
          studentId: s.id,
          text: lab2Text,
          submittedAt: new Date(a1.dueAt.getTime() - (i % 4) * 3_600_000 + (i === 9 ? DAY : 0)),
        })),
      )
      .returning();
    const lab4 = await tx
      .insert(schema.submissions)
      .values(students.slice(1, 8).map((s, i) => ({ assignmentId: a2.id, studentId: s.id, text: "BST implementation with recursive insert and in-order traversal. Bonus deletion included.", submittedAt: new Date(a2.dueAt.getTime() - (i + 1) * 3_600_000) })))
      .returning();
    // Every submission is version 1 ...
    const v1s = await tx
      .insert(schema.submissionVersions)
      .values([...lab2, ...lab4].map((x) => ({ submissionId: x.id, versionNumber: 1, text: x.text, submittedAt: x.submittedAt })))
      .returning();
    // ... except Ananya's Lab 2, which she resubmitted: version 1 was a draft with one file,
    // version 2 (the graded one) keeps the code and adds a PDF note.
    const ananya = lab2[0];
    const v1 = v1s.find((v) => v.submissionId === ananya.id)!;
    const [code, note] = await tx
      .insert(schema.files)
      .values([
        { courseId: ds.id, uploaderId: students[0].id, name: "linked_list.txt", mimeType: "text/plain", ...sized(Buffer.from(["// Singly linked list (C++), submitted as text", "struct Node { int value; Node* next; };", "// insert, remove and reverse follow.", ""].join("\n"))) },
        { courseId: ds.id, uploaderId: students[0].id, name: "complexity-note.pdf", mimeType: "application/pdf", ...sized(tinyPdf("Lab 2: complexity of insert, remove and reverse")) },
      ])
      .returning({ id: schema.files.id });
    await tx.insert(schema.submissionFiles).values({ versionId: v1.id, fileId: code.id, position: 0 });
    const v2At = new Date(ananya.submittedAt.getTime() + 3_600_000);
    const [v2] = await tx
      .insert(schema.submissionVersions)
      .values({ submissionId: ananya.id, versionNumber: 2, text: `${lab2Text} Added a note on complexity.`, submittedAt: v2At })
      .returning();
    await tx.insert(schema.submissionFiles).values([
      { versionId: v2.id, fileId: code.id, position: 0 },
      { versionId: v2.id, fileId: note.id, position: 1 },
    ]);
    await tx.update(schema.submissions).set({ text: v2.text, fileId: code.id, submittedAt: v2At }).where(eq(schema.submissions.id, ananya.id));
    // Now grade Lab 2.
    for (const [i, x] of lab2.entries()) {
      await tx
        .update(schema.submissions)
        .set({
          grade: lab2Grades[i],
          feedback: lab2Grades[i] >= 17 ? "Clean code and correct complexity analysis. Well done." : "Works, but reverse() leaks the old head pointer. Review pointer updates.",
          gradedAt: new Date(now - 6 * DAY),
          gradedBy: meera.id,
        })
        .where(eq(schema.submissions.id, x.id));
    }
    // A feedback file on Ananya's graded Lab 2 (only she and course staff can download it).
    const [fb] = await tx
      .insert(schema.files)
      .values({ courseId: ds.id, uploaderId: meera.id, name: "lab2-feedback.pdf", mimeType: "application/pdf", ...sized(tinyPdf("Lab 2 feedback: good use of a sentinel node.")) })
      .returning({ id: schema.files.id });
    await tx.insert(schema.feedbackFiles).values({ submissionId: ananya.id, fileId: fb.id, uploadedBy: meera.id });
    // a3 (upcoming, CS201) and a4 (upcoming, CS204) have no submissions yet.
    void [a3, a4];

    // Quizzes: one closed with results, one open.
    const [q1] = await tx
      .insert(schema.quizzes)
      .values({ courseId: ds.id, sectionId: sec[ds.id][0].id, title: "Quiz 1: Complexity analysis", timeLimitMinutes: 15, deadline: at(-14), description: "Closed book." })
      .returning();
    const q1qs = await tx
      .insert(schema.questions)
      .values([
        { quizId: q1.id, position: 0, prompt: "What is the time complexity of binary search on a sorted array of n elements?", options: ["O(n)", "O(log n)", "O(n log n)", "O(1)"], correctIndex: 1, explanation: "Each comparison halves the search range." },
        { quizId: q1.id, position: 1, prompt: "Which grows fastest as n → ∞?", options: ["n²", "2ⁿ", "n log n", "n³"], correctIndex: 1, explanation: "Exponential growth eventually dominates any polynomial." },
        { quizId: q1.id, position: 2, prompt: "Accessing the i-th element of a linked list takes…", options: ["O(1)", "O(log n)", "O(n)", "O(n²)"], correctIndex: 2, explanation: "You must follow i pointers from the head." },
        { quizId: q1.id, position: 3, prompt: "Two nested loops, each running n times, take…", options: ["O(n)", "O(2n)", "O(n²)", "O(log n)"], correctIndex: 2 },
        { quizId: q1.id, position: 4, prompt: "Big-O describes…", options: ["An exact running time", "An asymptotic upper bound", "The best case only", "Memory usage only"], correctIndex: 1 },
      ])
      .returning();
    for (const [i, s] of students.entries()) {
      const picks = q1qs.map((q, k) => ((i + k) % 5 === 0 ? (q.correctIndex! + 1) % q.options.length : q.correctIndex!));
      const score = picks.filter((p, k) => p === q1qs[k].correctIndex).length;
      const started = new Date(q1.deadline.getTime() - 3 * DAY);
      // Same order as a real attempt: start, answer, then finish (answers are frozen after that).
      const [att] = await tx.insert(schema.attempts).values({ quizId: q1.id, studentId: s.id, startedAt: started, total: q1qs.length }).returning();
      await tx.insert(schema.answers).values(q1qs.map((q, k) => ({ attemptId: att.id, quizId: q1.id, questionId: q.id, selectedIndex: picks[k] })));
      await tx
        .update(schema.attempts)
        .set({ submittedAt: new Date(started.getTime() + (6 + i) * 60_000), score })
        .where(eq(schema.attempts.id, att.id));
    }
    const [q2] = await tx
      .insert(schema.quizzes)
      .values({ courseId: prob.id, sectionId: sec[prob.id][1].id, title: "Quiz 2: Random variables", timeLimitMinutes: 10, deadline: at(4) })
      .returning();
    await tx.insert(schema.questions).values([
      { quizId: q2.id, position: 0, prompt: "A fair die is rolled. What is P(even)?", options: ["1/6", "1/3", "1/2", "2/3"], correctIndex: 2, explanation: "Three of six outcomes are even." },
      { quizId: q2.id, position: 1, prompt: "E[X] for X ~ Bernoulli(p) is…", options: ["p", "1 − p", "p(1 − p)", "1"], correctIndex: 0 },
      { quizId: q2.id, position: 2, prompt: "Var(aX) equals…", options: ["a·Var(X)", "a²·Var(X)", "Var(X)", "|a|·Var(X)"], correctIndex: 1, explanation: "Variance scales with the square of the constant." },
    ]);

    // Question bank for CS201: two categories and every question type (sample questions).
    const [complexity, linear] = await tx
      .insert(schema.questionCategories)
      .values([{ courseId: ds.id, name: "Complexity" }, { courseId: ds.id, name: "Linear structures" }])
      .returning();
    const none = { correctIndex: null, correctIndexes: null, acceptedAnswers: null, numericAnswer: null, tolerance: null };
    const bankRows = await tx
      .insert(schema.bankQuestions)
      .values([
        { ...none, categoryId: complexity.id, type: "single" as const, prompt: "What is the worst-case time of linear search on n items?", options: ["O(1)", "O(log n)", "O(n)", "O(n log n)"], correctIndex: 2, tags: ["big-o", "searching"] },
        { ...none, categoryId: complexity.id, type: "true_false" as const, prompt: "Merge sort runs in O(n log n) time in the worst case.", options: ["True", "False"], correctIndex: 0, tags: ["sorting"], explanation: "It always splits in half and merges in linear time." },
        { ...none, categoryId: complexity.id, type: "multiple" as const, prompt: "Which of these comparison sorts are O(n log n) in the worst case?", options: ["Merge sort", "Heap sort", "Quick sort", "Insertion sort"], correctIndexes: [0, 1], tags: ["sorting", "big-o"], explanation: "Quick sort is O(n²) in the worst case; insertion sort is O(n²)." },
        { ...none, categoryId: complexity.id, type: "numerical" as const, prompt: "What is log₂(1024)?", options: [], numericAnswer: 10, tolerance: 0, tags: ["big-o"] },
        { ...none, categoryId: linear.id, type: "short_answer" as const, prompt: "Which data structure follows last-in, first-out (LIFO) order?", options: [], acceptedAnswers: ["stack", "a stack"], tags: ["stacks"] },
        { ...none, categoryId: linear.id, type: "single" as const, prompt: "Which structure gives O(1) access to the i-th element?", options: ["Array", "Singly linked list", "Stack", "Queue"], correctIndex: 0, tags: ["arrays"] },
        { ...none, categoryId: linear.id, type: "true_false" as const, prompt: "A queue removes elements in first-in, first-out (FIFO) order.", options: ["True", "False"], correctIndex: 0, tags: ["queues"] },
        { ...none, categoryId: linear.id, type: "multiple" as const, prompt: "Which operations take O(1) time on a singly linked list that only has a head pointer?", options: ["Insert at the head", "Delete the head", "Access the last element", "Search for a value"], correctIndexes: [0, 1], tags: ["linked lists"] },
        { ...none, categoryId: linear.id, type: "numerical" as const, prompt: "A hash table holds 75 entries in 100 buckets. What is its load factor?", options: [], numericAnswer: 0.75, tolerance: 0.01, tags: ["hashing"], explanation: "Load factor = entries / buckets." },
      ].map((b) => ({ ...b, courseId: ds.id, createdBy: meera.id })))
      .returning();

    // A practice quiz using the bank: one fixed question (a copy) + 2 random picks from
    // "Linear structures" worth 2 points each; 2 attempts allowed, the highest counts.
    const copyOf = (b: (typeof bankRows)[number]) => ({
      type: b.type, prompt: b.prompt, options: b.options, correctIndex: b.correctIndex, correctIndexes: b.correctIndexes,
      acceptedAnswers: b.acceptedAnswers, numericAnswer: b.numericAnswer, tolerance: b.tolerance, explanation: b.explanation, bankQuestionId: b.id,
    });
    const [q3] = await tx
      .insert(schema.quizzes)
      .values({ courseId: ds.id, sectionId: sec[ds.id][2].id, title: "Quiz 3: Practice (random questions)", description: "Practice quiz: two attempts, your best one counts.", timeLimitMinutes: 15, opensAt: new Date(now - 2 * DAY), deadline: at(6), maxAttempts: 2, gradingMethod: "highest" })
      .returning();
    const [fixed] = await tx.insert(schema.questions).values({ ...copyOf(bankRows[1]), quizId: q3.id, position: 0, points: 1 }).returning();
    const [slot] = await tx
      .insert(schema.quizSlots)
      .values({ quizId: q3.id, position: 1, categoryId: linear.id, categoryName: linear.name, pickCount: 2, points: 2 })
      .returning();
    const pool = await tx
      .insert(schema.questions)
      .values(bankRows.filter((b) => b.categoryId === linear.id).map((b) => ({ ...copyOf(b), quizId: q3.id, position: 1, slotId: slot.id, points: 2 })))
      .returning();
    // Two students have practised: Ananya twice (1 then 5 of 5), Arjun once.
    const correctResponse = (q: (typeof pool)[number]) => ({
      selectedIndex: q.type === "single" || q.type === "true_false" ? q.correctIndex : null,
      selectedIndexes: q.type === "multiple" ? q.correctIndexes : null,
      textAnswer: q.type === "short_answer" ? q.acceptedAnswers![0] : null,
      numberAnswer: q.type === "numerical" ? q.numericAnswer : null,
    });
    const practice = [
      { student: students[0], n: 1, picks: [pool[0], pool[1]], right: [true, false, false] },
      { student: students[0], n: 2, picks: [pool[2], pool[3]], right: [true, true, true] },
      { student: students[1], n: 1, picks: [pool[1], pool[4]], right: [true, true, false] },
    ];
    for (const [k, p] of practice.entries()) {
      const given = [fixed, ...p.picks];
      const startedAt = new Date(now - (30 - k) * 3_600_000);
      const [att] = await tx
        .insert(schema.attempts)
        .values({
          quizId: q3.id,
          studentId: p.student.id,
          attemptNumber: p.n,
          startedAt,
          total: given.reduce((s, q) => s + q.points, 0),
          layout: { questionOrder: given.map((q) => q.id), optionOrders: Object.fromEntries(given.map((q) => [q.id, q.options.map((_, i) => i)])) },
        })
        .returning();
      // A wrong answer: for choice questions the first option that isn't correct; else a wrong value.
      const wrongResponse = (q: (typeof pool)[number]) =>
        q.type === "short_answer" ? { ...none2, textAnswer: "queue" }
        : q.type === "numerical" ? { ...none2, numberAnswer: (q.numericAnswer ?? 0) + 1 }
        : q.type === "multiple" ? { ...none2, selectedIndexes: [3] }
        : { ...none2, selectedIndex: q.correctIndex === 0 ? 1 : 0 };
      await tx.insert(schema.answers).values(given.map((q, j) => ({ attemptId: att.id, quizId: q3.id, questionId: q.id, ...(p.right[j] ? correctResponse(q) : wrongResponse(q)) })));
      const score = given.reduce((s, q, j) => s + (p.right[j] ? q.points : 0), 0);
      await tx.update(schema.attempts).set({ submittedAt: new Date(startedAt.getTime() + 9 * 60_000), score }).where(eq(schema.attempts.id, att.id));
    }

    // A quiz that opens later (students see when it opens).
    const [q4] = await tx
      .insert(schema.quizzes)
      .values({ courseId: ds.id, sectionId: sec[ds.id][3].id, title: "Quiz 4: Stacks and queues", timeLimitMinutes: 10, opensAt: at(2, 9, 0), deadline: at(9) })
      .returning();
    await tx.insert(schema.questions).values([
      { ...copyOf(bankRows[4]), quizId: q4.id, position: 0 },
      { ...copyOf(bankRows[6]), quizId: q4.id, position: 1 },
    ]);

    // Gradebook (4.6): CS201 uses weighted categories. The names and weights are SAMPLE
    // DATA to show the feature, not a university grading scheme (decision D4 is open).
    const [labsCat, quizzesCat] = await tx
      .insert(schema.gradeCategories)
      .values([
        { courseId: ds.id, name: "Labs (sample)", weight: 60, position: 0 },
        { courseId: ds.id, name: "Quizzes (sample)", weight: 40, position: 1 },
      ])
      .returning();
    await tx.update(schema.assignments).set({ gradeCategoryId: labsCat.id }).where(inArray(schema.assignments.id, [a1.id, a2.id, a3.id]));
    await tx.update(schema.quizzes).set({ gradeCategoryId: quizzesCat.id }).where(inArray(schema.quizzes.id, [q1.id, q3.id, q4.id]));
    await tx.update(schema.courses).set({ gradeTotalMethod: "weighted" }).where(eq(schema.courses.id, ds.id));
    // Lab 4 is being marked: its grades aren't released to students yet.
    await tx.update(schema.assignments).set({ gradesReleased: false }).where(eq(schema.assignments.id, a2.id));
    // One overridden grade, with its reason (the history row is written by a trigger).
    await tx.insert(schema.gradeOverrides).values({
      courseId: ds.id,
      studentId: students[2].id,
      quizId: q1.id,
      points: 5,
      reason: "Sample data: question 4 was worded ambiguously, so both readings were accepted on review.",
      setBy: meera.id,
    });

    // Live classes.
    await tx.insert(schema.liveSessions).values([
      { courseId: ds.id, sectionId: sec[ds.id][4].id, title: "Doubt-clearing: hashing", startsAt: at(2, 16, 0), durationMinutes: 60, room: room() },
      { courseId: dbms.id, sectionId: sec[dbms.id][2].id, title: "SQL joins walkthrough", startsAt: at(1, 11, 0), durationMinutes: 45, room: room() },
      { courseId: prob.id, title: "Problem-solving session", startsAt: at(6, 15, 0), durationMinutes: 60, room: room() },
    ]);

    // 5.1: two CS201 course boards (SAMPLE content): a view-only lecture board and a collaborative
    // board linked to the "Doubt-clearing: hashing" live class as its class whiteboard.
    const shape = (id: string, type: "rectangle" | "ellipse" | "text", x: number, y: number, extra: Record<string, unknown> = {}) => ({
      id, type, x, y, width: 160, height: 70, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid",
      strokeWidth: 2, strokeStyle: "solid", roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 1,
      version: 1, versionNonce: 1, isDeleted: false, boundElements: null, updated: now, link: null, locked: false, ...extra,
    });
    const label = (id: string, x: number, y: number, text: string) =>
      shape(id, "text", x, y, { width: 10 * text.length, height: 25, text, originalText: text, fontSize: 20, fontFamily: 5, textAlign: "left", verticalAlign: "top", containerId: null, autoResize: true, lineHeight: 1.25 });
    const [, hashingBoard] = await tx
      .insert(schema.boards)
      .values([
        {
          ownerId: meera.id, courseId: ds.id, studentAccess: "view" as const, title: "Lecture board: binary search trees",
          scene: { elements: [shape("seed-bst-root", "ellipse", 200, 40), label("seed-bst-root-label", 255, 62, "50"), shape("seed-bst-left", "ellipse", 60, 180), label("seed-bst-left-label", 115, 202, "30"), shape("seed-bst-right", "ellipse", 340, 180), label("seed-bst-right-label", 395, 202, "70")] },
        },
        {
          ownerId: meera.id, courseId: ds.id, studentAccess: "edit" as const, title: "Class whiteboard: hashing",
          scene: { elements: [label("seed-hash-title", 40, 20, "h(k) = k mod 7: insert 15, 22, 8"), shape("seed-hash-table", "rectangle", 40, 70, { width: 420, height: 60 })] },
        },
      ])
      .returning({ id: schema.boards.id });
    await tx
      .update(schema.liveSessions)
      .set({ boardId: hashingBoard.id })
      .where(and(eq(schema.liveSessions.courseId, ds.id), eq(schema.liveSessions.title, "Doubt-clearing: hashing")));

    // 5.0: a past CS201 live class with participation as a university Jitsi server would report
    // it (SAMPLE data: no Jitsi server was involved). Shows the session history and the
    // attendance proposal; no attendance has been taken from it yet.
    const recapStart = at(-1, 16, 0);
    const [recap] = await tx
      .insert(schema.liveSessions)
      .values({ courseId: ds.id, sectionId: sec[ds.id][3].id, title: "Recap: deleting from a BST", startsAt: recapStart, durationMinutes: 60, room: room() })
      .returning();
    const min = (m: number) => new Date(recapStart.getTime() + m * 60_000);
    const sampleJid = (k: number, r = 0) => `sample-${k}-${r}@conference.sample.invalid/res${r}`;
    // [student index, joined minute, left minute (null = "left" event lost, filled when the room closed)]
    const stays: [number, number, number | null][] = [
      [0, -3, 61], [1, 0, 58], [2, 2, 60], [3, 25, 50], [4, 1, 20], [4, 22, 59], // [4]: dropped and reconnected
      [5, 5, 30], [6, 0, null], [7, 10, 55], [8, 40, 60],
    ];
    const destroyedAt = min(62);
    await tx.insert(schema.liveParticipation).values([
      { liveSessionId: recap.id, userId: meera.id, meetingId: "sample-meeting", occupantJid: sampleJid(99), joinedAt: min(-5), leftAt: min(62), leftSource: "event" as const },
      ...stays.map(([i, from, to], k) => ({
        liveSessionId: recap.id,
        userId: students[i].id,
        meetingId: "sample-meeting",
        occupantJid: sampleJid(i, k),
        joinedAt: min(from),
        leftAt: to == null ? destroyedAt : min(to),
        leftSource: to == null ? ("room_destroyed" as const) : ("event" as const),
      })),
    ]);
    await tx.insert(schema.liveEvents).values([
      { liveSessionId: recap.id, dedupKey: `sample-${recap.id}-created`, kind: "room_created" as const, meetingId: "sample-meeting", occurredAt: min(-5), payload: { sample: true } },
      { liveSessionId: recap.id, dedupKey: `sample-${recap.id}-destroyed`, kind: "room_destroyed" as const, meetingId: "sample-meeting", occurredAt: destroyedAt, payload: { sample: true } },
    ]);

    // Completion and restrict access (4.7): SAMPLE settings to show the feature, not a
    // university rule. Two new CS201 materials, so no existing activity changes access.
    const [bfs, hashRevision] = await tx
      .insert(schema.resources)
      .values([
        { courseId: ds.id, sectionId: sec[ds.id][5].id, title: "Graph traversal: BFS and DFS (Wikipedia)", url: "https://en.wikipedia.org/wiki/Breadth-first_search" },
        { courseId: ds.id, sectionId: sec[ds.id][4].id, title: "Hash tables revision notes (Wikipedia)", url: "https://en.wikipedia.org/wiki/Hash_table" },
      ])
      .returning();
    // Shown greyed, with its reason, until the student has submitted Lab 4; opening it completes it.
    const [greyed] = await tx
      .insert(schema.accessRestrictions)
      .values({ courseId: ds.id, targetKind: "resource", targetId: bfs.id, combine: "all", display: "greyed", updatedBy: meera.id })
      .returning();
    await tx.insert(schema.accessConditions).values({ restrictionId: greyed.id, courseId: ds.id, kind: "completion", itemId: a2.id });
    await tx.insert(schema.activityCompletionRules).values({ itemId: bfs.id, courseId: ds.id, itemKind: "resource", condition: "viewed", updatedBy: meera.id });
    // Hidden completely (no title anywhere) until three days from now.
    const [hidden] = await tx
      .insert(schema.accessRestrictions)
      .values({ courseId: ds.id, targetKind: "resource", targetId: hashRevision.id, combine: "all", display: "hidden", updatedBy: meera.id })
      .returning();
    await tx.insert(schema.accessConditions).values({ restrictionId: hidden.id, courseId: ds.id, kind: "from_date", at: at(3, 9, 0) });
    // Quiz 1 counts as complete with a released grade of at least 60%.
    await tx.insert(schema.activityCompletionRules).values({ itemId: q1.id, courseId: ds.id, itemKind: "quiz", condition: "min_grade", minPercent: 60, updatedBy: meera.id });
    // Course completion: the Big-O reading, Lab 2 and Quiz 1, and a course total of at least 50%.
    const bigO = await tx.query.resources.findFirst({ where: (r, { and, eq, like }) => and(eq(r.courseId, ds.id), like(r.title, "Big-O%")) });
    await tx.insert(schema.courseCompletionSettings).values({ courseId: ds.id, minTotalPercent: 50, updatedBy: meera.id });
    await tx.insert(schema.courseCompletionItems).values([
      ...(bigO ? [{ courseId: ds.id, itemId: bigO.id, itemKind: "resource" as const }] : []),
      { courseId: ds.id, itemId: a1.id, itemKind: "assignment" as const },
      { courseId: ds.id, itemId: q1.id, itemKind: "quiz" as const },
    ]);

    // Groups (4.8): SAMPLE data. CS201 "Lab teams" made from the course's students (4 teams of
    // 3 in roll-number order), and one group assignment: Lab team 1 handed in two versions (by
    // two members) and was graded, with one member's grade set individually with a reason;
    // Lab team 2 has handed in and awaits grading. Due in 6 days, so teams that haven't
    // submitted don't count as missing yet. Order matters: versions before grades (database rule).
    const [labTeams] = await tx.insert(schema.groupSets).values({ courseId: ds.id, name: "Lab teams" }).returning();
    const teamRows = await tx
      .insert(schema.courseGroups)
      .values([1, 2, 3, 4].map((n) => ({ courseId: ds.id, groupSetId: labTeams.id, name: `Lab team ${n}` })))
      .returning();
    const team = (n: number) => teamRows.find((t) => t.name === `Lab team ${n}`)!;
    await tx.insert(schema.groupMembers).values(students.map((s, i) => ({ groupId: team(Math.floor(i / 3) + 1).id, groupSetId: labTeams.id, courseId: ds.id, userId: s.id })));
    const [lab3] = await tx
      .insert(schema.assignments)
      .values({
        courseId: ds.id,
        sectionId: sec[ds.id][2].id,
        title: "Lab 3 (group): Stack-based expression evaluator",
        instructions: "### Objective\nAs a lab team, evaluate postfix expressions with a stack and convert infix to postfix (shunting-yard).\n\n### Deliverables\n- Source code\n- A short note saying who did what\n\nOne submission per team: any member can hand in or update it.",
        dueAt: at(6),
        maxPoints: 20,
        lateDays: 1,
        maxFiles: 2,
        gradeCategoryId: labsCat.id,
        groupSetId: labTeams.id,
      })
      .returning();
    const lab3Versions = async (n: number, versions: { by: number; text: string; at: Date; file?: string }[]) => {
      const [gs] = await tx.insert(schema.groupSubmissions).values({ assignmentId: lab3.id, groupId: team(n).id }).returning();
      let last: { text: string; at: Date; fileId: string | null } = { text: "", at: new Date(), fileId: null };
      for (const [i, v] of versions.entries()) {
        const [row] = await tx
          .insert(schema.submissionVersions)
          .values({ groupSubmissionId: gs.id, versionNumber: i + 1, text: v.text, submittedAt: v.at, submittedBy: students[v.by].id })
          .returning();
        let fileId: string | null = null;
        if (v.file) {
          const [f] = await tx
            .insert(schema.files)
            .values({ courseId: ds.id, uploaderId: students[v.by].id, name: v.file, mimeType: "text/plain", ...sized(Buffer.from("// Postfix evaluator (C++), sample team code\n#include <stack>\n")) })
            .returning({ id: schema.files.id });
          await tx.insert(schema.submissionFiles).values({ versionId: row.id, fileId: f.id, position: 0 });
          fileId = f.id;
        }
        last = { text: v.text, at: v.at, fileId };
      }
      // Each member's own row mirrors the latest version and will carry their grade.
      const members = students.slice((n - 1) * 3, n * 3);
      const rows = await tx
        .insert(schema.submissions)
        .values(members.map((s) => ({ assignmentId: lab3.id, studentId: s.id, groupSubmissionId: gs.id, text: last.text, fileId: last.fileId, submittedAt: last.at })))
        .returning();
      return { gs, rows };
    };
    const team1 = await lab3Versions(1, [
      { by: 1, text: "Draft: postfix evaluation works; infix conversion still to do.", at: at(-3, 18, 0) },
      { by: 0, text: "Final: postfix evaluation and shunting-yard conversion. Ananya wrote the parser, Arjun the evaluator, Diya the tests.", at: at(-2, 20, 0), file: "evaluator.txt" },
    ]);
    await lab3Versions(2, [{ by: 3, text: "Postfix evaluator with error handling for malformed input.", at: at(-1, 17, 30) }]);
    // Grade Lab team 1: the group's grade for every member, each change in the grade history ...
    const groupFeedback = "Correct evaluator and clean conversion. Add tests for unary minus.";
    const gradedAt = new Date(now - DAY);
    await tx.update(schema.groupSubmissions).set({ grade: 16, feedback: groupFeedback, gradedAt, gradedBy: meera.id }).where(eq(schema.groupSubmissions.id, team1.gs.id));
    for (const r of team1.rows) {
      await tx.update(schema.submissions).set({ grade: 16, feedback: groupFeedback, gradedAt, gradedBy: meera.id }).where(eq(schema.submissions.id, r.id));
      await tx.insert(schema.gradeEvents).values({ submissionId: r.id, graderId: meera.id, oldGrade: null, newGrade: 16, feedbackChanged: true, createdAt: gradedAt });
    }
    // ... and one member's grade set individually, with the reason kept in the history.
    const diya = team1.rows.find((r) => r.studentId === students[2].id)!;
    await tx
      .update(schema.submissions)
      .set({ grade: 12, feedback: "Sample data: individual grade.", individualGrade: true, gradedAt: new Date(now - DAY + 3_600_000), gradedBy: meera.id })
      .where(eq(schema.submissions.id, diya.id));
    await tx.insert(schema.gradeEvents).values({
      submissionId: diya.id,
      graderId: meera.id,
      oldGrade: 16,
      newGrade: 12,
      feedbackChanged: true,
      reason: "Sample data: the team's note says this member joined the work late and wrote only the tests.",
      createdAt: new Date(now - DAY + 3_600_000),
    });

    // Rubrics and the marking workflow (4.9): SAMPLE data, not a university marking scheme.
    // Lab 1 has a 3-criterion rubric worth 12 points on a 20-point assignment (so grades are
    // scaled), and 8 of its 12 submissions are marked with it. Order matters: versions before
    // grades, the submission's scheme before its results (database rules).
    const [lab1] = await tx
      .insert(schema.assignments)
      .values({
        courseId: ds.id,
        sectionId: sec[ds.id][0].id,
        title: "Lab 1: Complexity report (rubric)",
        instructions: "### Objective\nAnalyse the running time of the three given functions and explain each step.\n\nYour report is marked with the rubric shown on this page.",
        dueAt: at(-12),
        maxPoints: 20,
        lateDays: 0,
        gradeCategoryId: labsCat.id,
      })
      .returning();
    const [rubric] = await tx.insert(schema.markingSchemes).values({ courseId: ds.id, assignmentId: lab1.id, kind: "rubric", version: 1, createdBy: meera.id }).returning();
    const rubricSpec = [
      { title: "Correctness of the analysis", description: "Are the Big-O bounds right for all three functions?", levels: [["Mostly incorrect", 0], ["Partly correct", 2], ["Correct with minor slips", 4], ["Fully correct", 6]] },
      { title: "Explanation and reasoning", description: "Is every step of the analysis justified?", levels: [["Missing", 0], ["Some steps shown", 2], ["Every step justified", 4]] },
      { title: "Presentation", description: null, levels: [["Hard to follow", 0], ["Readable", 1], ["Clear and well organised", 2]] },
    ] as const;
    const rubricCriteria: { id: string; levels: { id: string; points: number }[] }[] = [];
    for (const [position, c] of rubricSpec.entries()) {
      const [row] = await tx.insert(schema.markingCriteria).values({ schemeId: rubric.id, position, title: c.title, description: c.description }).returning();
      const levels = await tx
        .insert(schema.markingLevels)
        .values(c.levels.map(([description, points], i) => ({ criterionId: row.id, position: i, description, points })))
        .returning({ id: schema.markingLevels.id, points: schema.markingLevels.points });
      rubricCriteria.push({ id: row.id, levels });
    }
    const rubricMax = rubricCriteria.reduce((s, c) => s + Math.max(...c.levels.map((l) => l.points)), 0);
    const lab1Subs = await tx
      .insert(schema.submissions)
      .values(students.map((s, i) => ({ assignmentId: lab1.id, studentId: s.id, text: "Report: f1 is O(n), f2 is O(n log n), f3 is O(n²). Steps for each are below.", submittedAt: new Date(lab1.dueAt.getTime() - (i + 2) * 3_600_000) })))
      .returning();
    await tx.insert(schema.submissionVersions).values(lab1Subs.map((x) => ({ submissionId: x.id, versionNumber: 1, text: x.text, submittedAt: x.submittedAt })));
    // Chosen level index per criterion for the first 8 students (the other 4 are still to mark).
    const picks = [[3, 2, 2], [3, 1, 1], [2, 2, 1], [1, 1, 1], [3, 2, 1], [2, 1, 2], [0, 1, 1], [3, 2, 2]];
    const lab1GradedAt = new Date(now - 9 * DAY);
    for (const [i, levelIdx] of picks.entries()) {
      const sub = lab1Subs[i];
      const chosen = rubricCriteria.map((c, k) => c.levels[levelIdx[k]]);
      const grade = scaledGrade(chosen.reduce((s, l) => s + l.points, 0), rubricMax, lab1.maxPoints);
      await tx
        .update(schema.submissions)
        .set({ grade, feedback: grade >= 15 ? "Solid analysis. Sample feedback." : "Revisit the nested loop in f3. Sample feedback.", gradedAt: lab1GradedAt, gradedBy: i % 2 ? karan.id : meera.id, markingSchemeId: rubric.id })
        .where(eq(schema.submissions.id, sub.id));
      await tx.insert(schema.markingResults).values(
        rubricCriteria.map((c, k) => ({
          submissionId: sub.id,
          schemeId: rubric.id,
          criterionId: c.id,
          levelId: chosen[k].id,
          comment: k === 0 && levelIdx[0] < 3 ? "Check the bound for f2: the inner loop halves each time." : null,
        })),
      );
      await tx.insert(schema.gradeEvents).values({ submissionId: sub.id, graderId: i % 2 ? karan.id : meera.id, oldGrade: null, newGrade: grade, feedbackChanged: true, createdAt: lab1GradedAt });
    }

    // Lab 6 uses the marking workflow: six submissions, in every state from "not marked" to
    // "released" (the TA marks and moves them; the instructor releases). Late window open,
    // so students who haven't submitted don't count as missing yet.
    const [lab6] = await tx
      .insert(schema.assignments)
      .values({
        courseId: ds.id,
        sectionId: sec[ds.id][5].id,
        title: "Lab 6: Graph traversal (marking workflow)",
        instructions: "### Objective\nImplement BFS and DFS on an adjacency list and print the visit order from a given source.\n\nMarks are released per submission after review.",
        dueAt: at(-2),
        maxPoints: 20,
        lateDays: 3,
        gradeCategoryId: labsCat.id,
        markingWorkflow: true,
      })
      .returning();
    const lab6Subs = await tx
      .insert(schema.submissions)
      .values(students.slice(0, 6).map((s, i) => ({ assignmentId: lab6.id, studentId: s.id, text: "BFS with a queue and DFS with recursion; visit orders printed for source 0.", submittedAt: new Date(lab6.dueAt.getTime() - (i + 1) * 3_600_000) })))
      .returning();
    await tx.insert(schema.submissionVersions).values(lab6Subs.map((x) => ({ submissionId: x.id, versionNumber: 1, text: x.text, submittedAt: x.submittedAt })));
    const flow = ["in_marking", "in_review", "ready_for_release", "released"] as const;
    // Target state per student (by index) and the grade given while marking (null = not marked yet).
    const lab6Plan: { reach: number; grade: number | null }[] = [
      { reach: 4, grade: 17 }, // released
      { reach: 3, grade: 15 }, // ready for release
      { reach: 2, grade: 12 }, // in review
      { reach: 1, grade: 10 }, // in marking (a first mark, not reviewed yet)
      { reach: 0, grade: null }, // not marked
      { reach: 0, grade: null }, // not marked
    ];
    for (const [i, plan] of lab6Plan.entries()) {
      const sub = lab6Subs[i];
      if (plan.grade != null) {
        await tx
          .update(schema.submissions)
          .set({ grade: plan.grade, feedback: "Correct traversal orders. Sample feedback.", gradedAt: new Date(now - DAY), gradedBy: karan.id })
          .where(eq(schema.submissions.id, sub.id));
        await tx.insert(schema.gradeEvents).values({ submissionId: sub.id, graderId: karan.id, oldGrade: null, newGrade: plan.grade, feedbackChanged: true, createdAt: new Date(now - DAY) });
      }
      // One step at a time, as in the app: the database logs each change in marking_events.
      for (const state of flow.slice(0, plan.reach)) {
        await tx.update(schema.submissions).set({ markingState: state, markingStateBy: state === "released" ? meera.id : karan.id }).where(eq(schema.submissions.id, sub.id));
      }
    }

    // Discussions.
    const [ann] = await tx
      .insert(schema.threads)
      .values([
        { courseId: ds.id, authorId: meera.id, title: "Mid-semester exam schedule", body: "The mid-semester exam covers **Weeks 1–4**.\n\n- Date: announced on the department notice board\n- Format: 2 hours, closed book\n- Bring your university ID", isAnnouncement: true, pinned: true, createdAt: new Date(now - 2 * DAY), lastActivityAt: new Date(now - 2 * DAY) },
        { courseId: ds.id, authorId: students[2].id, title: "Lab 4: recursion vs iteration for insert?", body: "Is it fine to implement BST insert iteratively, or does it have to be recursive?", createdAt: new Date(now - 3 * DAY), lastActivityAt: new Date(now - DAY) },
        { courseId: prob.id, authorId: rahul.id, title: "Welcome to MA202", body: "Welcome! Please go through the Week 1 readings before our first tutorial.", isAnnouncement: true, pinned: true, createdAt: new Date(now - 30 * DAY), lastActivityAt: new Date(now - 30 * DAY) },
      ])
      .returning();
    const question = await tx.query.threads.findFirst({ where: (t, { like }) => like(t.title, "Lab 4:%") });
    if (question) {
      await tx.insert(schema.posts).values([
        { threadId: question.id, authorId: students[5].id, body: "I did it iteratively with a parent pointer; works fine.", createdAt: new Date(now - 2 * DAY) },
        { threadId: question.id, authorId: meera.id, body: "Either is fine. Just mention the trade-off (stack depth vs. code clarity) in your note.", createdAt: new Date(now - DAY) },
      ]);
    }

    // 4.10: a page, a folder with two files and a label in CS201.
    const [howTo] = await tx
      .insert(schema.resources)
      .values({
        courseId: ds.id,
        sectionId: sec[ds.id][0].id,
        kind: "page",
        title: "How to submit lab work",
        description: "Read this before your first lab.",
        body: [
          "## Submitting a lab",
          "",
          "1. Open the lab from the course page.",
          "2. Attach your source files (or paste short answers as text).",
          "3. Press **Submit**. You can resubmit until the work is graded: every version is kept.",
          "",
          "### Late work",
          "Each lab shows its due date and late window. Ask your instructor *before* the due date if you need an extension.",
          "",
          "> Sample page content for the demo course.",
        ].join("\n"),
      })
      .returning();
    const [starter] = await tx
      .insert(schema.resources)
      .values({ courseId: ds.id, sectionId: sec[ds.id][4].id, kind: "folder", title: "Lab 5 starter files", description: "Header file and the assignment brief." })
      .returning();
    const starterFiles = await tx
      .insert(schema.files)
      .values([
        { courseId: ds.id, uploaderId: meera.id, name: "hash_table.h", mimeType: "text/plain", ...sized(Buffer.from("// Lab 5 starter (sample)\nstruct Entry { int key; int value; Entry* next; };\n")) },
        { courseId: ds.id, uploaderId: meera.id, name: "lab5-brief.pdf", mimeType: "application/pdf", ...sized(tinyPdf("Lab 5 brief: separate chaining, report the load factor.")) },
      ])
      .returning({ id: schema.files.id });
    await tx.insert(schema.resourceFiles).values(starterFiles.map((f, position) => ({ resourceId: starter.id, courseId: ds.id, fileId: f.id, position })));
    await tx.insert(schema.resources).values({ courseId: ds.id, sectionId: sec[ds.id][3].id, kind: "label", title: "Revision: Weeks 1–4 are on the mid-semester exam", description: "Sample label: a heading in the outline, with no completion." });

    // 4.10: Quiz 4 shows right/wrong marks and explanations right after an attempt (non-default
    // review options); correct answers still wait until the quiz has closed for everyone.
    await tx
      .update(schema.quizzes)
      .set({ reviewImmediate: ["score", "responses", "marks", "explanations"], reviewAfterClose: ["score", "responses", "marks", "answers", "explanations"] })
      .where(eq(schema.quizzes.id, q4.id));
    // One quiz override and one assignment extension (sample reasons; the database writes the history).
    await tx.insert(schema.quizOverrides).values({
      courseId: ds.id,
      quizId: q3.id,
      userId: students[3].id,
      timeLimitMinutes: 25,
      maxAttempts: 3,
      deadline: at(8),
      reason: "Accessibility arrangement (sample)",
      setBy: meera.id,
    });
    await tx.insert(schema.assignmentExtensions).values({
      courseId: ds.id,
      assignmentId: a3.id,
      userId: students[4].id,
      dueAt: at(9),
      reason: "Medical certificate (sample)",
      setBy: meera.id,
    });
    // 4.10 (SPEC-7 7a): one student with university-wide quiz extra time, set by the
    // administrator (sample note and reason; the database writes the history). 24CS1012 isn't
    // used by the suites' timer checks (stability: 24CS1001/2; qbank: 24CS1006).
    await tx.insert(schema.studentAccommodations).values({
      userId: students[11].id,
      timeMultiplier: 1.25,
      note: "Seat near the door if possible (sample)",
      reason: "Disability office letter (sample)",
      setBy: admin.id,
    });

    // 4.10: course activity for the participation reports (students only; the last two never opened the course).
    const hoursAgo = (h: number) => new Date(now - h * 3_600_000);
    await tx.insert(schema.activityEvents).values([
      ...students.slice(0, 10).map((s, i) => ({ courseId: ds.id, userId: s.id, kind: "course_viewed" as const, createdAt: hoursAgo(2 + i * 5) })),
      ...students.slice(0, 10).map((s, i) => ({ courseId: ds.id, userId: s.id, kind: "course_viewed" as const, createdAt: hoursAgo(50 + i * 7) })),
      ...students.slice(0, 7).map((s, i) => ({ courseId: ds.id, userId: s.id, itemId: howTo.id, kind: "resource_viewed" as const, createdAt: hoursAgo(3 + i * 5) })),
      ...students.slice(0, 4).map((s, i) => ({ courseId: ds.id, userId: s.id, itemId: starter.id, kind: "resource_viewed" as const, createdAt: hoursAgo(4 + i * 5) })),
      ...students.slice(0, 3).map((s, i) => ({ courseId: ds.id, userId: s.id, itemId: starter.id, kind: "file_downloaded" as const, createdAt: hoursAgo(4 + i * 5) })),
      ...practice.flatMap((p, k) => [
        { courseId: ds.id, userId: p.student.id, itemId: q3.id, kind: "quiz_started" as const, createdAt: hoursAgo(30 - k) },
        { courseId: ds.id, userId: p.student.id, itemId: q3.id, kind: "quiz_submitted" as const, createdAt: new Date(now - (30 - k) * 3_600_000 + 9 * 60_000) },
      ]),
      { courseId: ds.id, userId: students[2].id, kind: "post_created" as const, createdAt: new Date(now - 3 * DAY) },
      { courseId: ds.id, userId: students[5].id, kind: "post_created" as const, createdAt: new Date(now - 2 * DAY) },
    ]);

    // 5.2: two private CS201 doubts (SAMPLE content). One answered by the instructor with a code
    // block and a linked assignment; one waiting for staff, with a screenshot and a TA reply. The
    // database derives each status from who wrote last.
    const t = (hours: number) => new Date(now - hours * 3_600_000);
    const [loadDoubt, segfaultDoubt] = await tx
      .insert(schema.doubtConversations)
      .values([
        { courseId: ds.id, studentId: students[0].id, subject: "Lab 5: do we have to resize the table?", createdAt: t(50), lastMessageAt: t(50) },
        { courseId: ds.id, studentId: students[1].id, subject: "reverse() crashes on an empty list", createdAt: t(30), lastMessageAt: t(30) },
      ])
      .returning({ id: schema.doubtConversations.id });
    const doubtMsg = (conversationId: string, authorId: string, body: string, createdAt: Date, item?: { id: string; kind: "assignment" }) =>
      tx
        .insert(schema.doubtMessages)
        .values({ conversationId, courseId: ds.id, authorId, body, createdAt, itemId: item?.id ?? null, itemKind: item?.kind ?? null })
        .returning({ id: schema.doubtMessages.id })
        .then((r) => r[0]);
    await doubtMsg(loadDoubt.id, students[0].id, "In Lab 5, do we have to resize the table when the load factor goes above 0.75, or is that optional? The brief only asks us to report it.", t(50), { id: a3.id, kind: "assignment" });
    await doubtMsg(
      loadDoubt.id,
      meera.id,
      [
        "Resizing is optional for Lab 5, but report the load factor either way. If you do resize, a typical check after each insert looks like this:",
        "",
        "```cpp",
        "if (static_cast<double>(size) / buckets > 0.75) {",
        "  rehash(buckets * 2);  // move every entry into the bigger table",
        "}",
        "```",
        "",
        "Mention in your note whether you resized and why. (Sample reply.)",
      ].join("\n"),
      t(47),
      { id: a3.id, kind: "assignment" },
    );
    const crash = await doubtMsg(segfaultDoubt.id, students[1].id, "My `reverse()` crashes when the list is empty. Screenshot of the terminal attached.", t(30));
    const screenshot = samplePng();
    await tx.insert(schema.doubtAttachments).values({ messageId: crash.id, conversationId: segfaultDoubt.id, uploaderId: students[1].id, name: "segfault.png", mimeType: "image/png", size: screenshot.length, data: screenshot, position: 0 });
    await doubtMsg(segfaultDoubt.id, karan.id, "Check for `head == nullptr` before the loop: with an empty list, `head->next` is the crash. What does your loop condition look like?", t(26));
    await doubtMsg(segfaultDoubt.id, students[1].id, "Thanks, the check fixed it. Should `reverse()` return the new head, or update `head` in place?", t(3));
    // Read state: each author has read up to their own last message; nobody else has opened them.
    await tx.insert(schema.doubtReads).values([
      { conversationId: loadDoubt.id, userId: students[0].id, readAt: t(50) },
      { conversationId: loadDoubt.id, userId: meera.id, readAt: t(47) },
      { conversationId: segfaultDoubt.id, userId: students[1].id, readAt: t(3) },
      { conversationId: segfaultDoubt.id, userId: karan.id, readAt: t(26) },
    ]);
    await tx.insert(schema.notifications).values([
      { userId: students[0].id, title: "New reply in your CS201 doubt", link: `/student/courses/${ds.id}/doubts/${loadDoubt.id}`, createdAt: t(47) },
      ...[meera.id, karan.id].map((userId) => ({ userId, title: "New message in a CS201 doubt", link: `/instructor/courses/${ds.id}/doubts/${segfaultDoubt.id}`, createdAt: t(3) })),
    ]);

    // Some notifications for students.
    await tx.insert(schema.notifications).values(
      students.flatMap((s) => [
        { userId: s.id, title: "CS201 announcement: Mid-semester exam schedule", body: "The mid-semester exam covers Weeks 1–4.", link: `/student/courses/${ds.id}/discussions/${ann.id}`, createdAt: new Date(now - 2 * DAY) },
        { userId: s.id, title: "CS201: \"Lab 2: Singly linked list\" graded", link: `/student/assignments/${a1.id}`, createdAt: new Date(now - 6 * DAY), readAt: new Date(now - 5 * DAY) },
      ]),
    );
  });

  console.log("Seeded: 1 admin, 3 instructors + 1 teaching assistant, 12 students in sections A/B, 4 courses with sections, materials, assignments, quizzes (CS201: question bank, a random-question quiz with 2 attempts, a quiz that opens later; Lab 2 takes 3 files, with a resubmitted version and a feedback file; sample weighted gradebook categories, one override, Lab 4 grades not released; a material greyed until Lab 4 is submitted, one hidden until a date, Quiz 1 complete at 60%, course completion criteria; \"Lab teams\" group set with a group assignment, one graded group submission and one individual grade; Lab 1 with a 3-criterion rubric and 8 rubric-marked submissions; Lab 6 with the marking workflow and submissions in every state; a page, a folder with two files and a label; Quiz 4 with non-default review options; a quiz override and an assignment extension; course activity for the participation reports), live classes (one past CS201 class with sample participation for the session history), two CS201 course boards (one view-only, one collaborative linked to a live class), two private CS201 doubts (one answered by the instructor, one waiting for staff with a screenshot and a TA reply) and discussions.");
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => process.exit(0));
