import "server-only";
import { type SQL, sql } from "drizzle-orm";
import { db, type Db } from "@/db";

/**
 * Rows of a raw query (node-postgres and PGlite return them in different wrappers).
 * `exec`: run on a transaction instead of the pool.
 */
export async function rowsOf<T extends Record<string, unknown>>(query: SQL, exec: Db = db): Promise<T[]> {
  const result = (await exec.execute(query)) as unknown;
  return (Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])) as T[];
}

/** `(a, b, c)`-style list of uuid parameters, typed (for raw SQL). Never call with an empty list. */
export const uuidList = (ids: readonly string[]) => sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);

/**
 * Outer-row reference for correlated subqueries. ALWAYS use this (with an aliased
 * inner table) instead of interpolating a column like ${courses.id}: in single-table
 * selects Drizzle renders columns unqualified, so "id" would silently bind to the
 * INNER table's id and return wrong counts. (This exact bug was found by the E2E tests.)
 */
export const outer = (table: string, column: string) => sql.raw(`"${table}"."${column}"`);

/** Count of rows from a raw subquery, as a number. */
export const countOf = (query: ReturnType<typeof sql>) => sql<number>`(${query})`.mapWith(Number);

export const nullableNumber = (v: unknown) => (v == null ? null : Number(v));

/** WHERE condition: the outer `courses` row has this user on its course staff. */
export const staffOf = (userId: string) =>
  sql`exists (select 1 from course_staff cs where cs.course_id = ${outer("courses", "id")} and cs.user_id = ${userId})`;
