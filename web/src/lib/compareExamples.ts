import type { CompareKind, CompareMet } from "../api";

type Proof = [CompareMet, string | null];
/** Invented texts, so that anybody can try Compare at once. `proof`: what a reader finds, for the demo without an AI. */
export const EXAMPLES: Record<CompareKind, { requirements: string; items: { name: string; text: string; proof: Proof[] }[] }> = {
  documents: {
    requirements: "Delivery within 10 days\nSupport on weekends\nThe price is fixed for one year",
    items: [
      {
        name: "Offer from Northwind (invented)",
        text: "We deliver in 7 days after the order. Support is open Monday to Friday, 9 to 17. Our prices stay the same for 12 months.",
        proof: [["yes", "We deliver in 7 days after the order."], ["no", "Support is open Monday to Friday, 9 to 17."], ["yes", "Our prices stay the same for 12 months."]],
      },
      {
        name: "Offer from Contoso (invented)",
        text: "Delivery takes about three weeks. Our support team answers every day, also on Saturday and Sunday. Prices can change each quarter.",
        proof: [["no", "Delivery takes about three weeks."], ["yes", "Our support team answers every day, also on Saturday and Sunday."], ["no", "Prices can change each quarter."]],
      },
    ],
  },
  people: {
    requirements: "3 years of work with React\nHas led a team\nSpeaks German",
    items: [
      {
        name: "Person A (invented)",
        text: "Front-end developer. Five years of React at two companies. Led a team of four in the last project. Languages: English, Hindi.",
        proof: [["yes", "Five years of React at two companies."], ["yes", "Led a team of four in the last project."], ["not_stated", null]],
      },
      {
        name: "Person B (invented)",
        text: "Developer with one year of React and four years of Angular. Languages: English and German (fluent).",
        proof: [["partly", "one year of React"], ["not_stated", null], ["yes", "English and German (fluent)"]],
      },
    ],
  },
};
