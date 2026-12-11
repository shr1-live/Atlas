import type { DocumentRecord, Me } from "../api";

/**
 * Whether this person can ask about a document: the same rule as the AI service (`visible_to`): company-wide, or in one of
 * their own departments. Admins see every document on the Documents page, but asking still follows this rule.
 */
export function canAsk(me: Pick<Me, "departments">, d: Pick<DocumentRecord, "visibility" | "department">): boolean {
  return d.visibility === "org" || me.departments.some((x) => x.slug === d.department);
}
