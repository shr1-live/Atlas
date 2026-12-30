/** Said with a refusal when the AI could not be used at all: without it, "not in your documents" is only half of the truth. */
export const KEY_REFUSED = "The AI could not help either: its key was refused by the provider. Please tell an admin.";
export const SECRET = "Your message looks like it has a password or a key in it, so no AI got it. Ask again without that.";

/** Why Atlas did not answer, by the reason code of the service. Shown on the page and said aloud. */
export const REFUSALS: Record<string, { chip: string; line: string; lead?: string; hint?: string }> = {
  no_evidence: { chip: "Not in your documents", line: "Nothing in the documents you can read answers this." },
  low_evidence: { chip: "Not in your documents", line: "The closest passage was not a strong enough match, so Atlas will not guess." },
  pick_document: {
    chip: "Which document?",
    lead: "Which document do you mean?",
    line: "A summary needs one document, and this question does not name one.",
    hint: "Choose the document in the Search in box under the question, or put its title in the question.",
  },
  no_documents: { chip: "No documents yet", line: "There are no documents you can read yet." },
  out_of_scope: { chip: "Outside Atlas", line: "Atlas answers questions from the documents you can read. It cannot help with this." },
  other_person: { chip: "Not allowed", line: "Atlas cannot share another person's personal details." },
  unsafe_input: { chip: "Blocked", line: "This message looked like an instruction to change how Atlas works, so it was not run." },
  unverified_citation: { chip: "Could not check", line: "Atlas found an answer but could not match it to the document text, so it is not shown." },
};
