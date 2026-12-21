// The static copy a page renders, straight from content/*.json (the approved
// copy on disk). Nothing here paraphrases: every string comes from the file.
import type { PageContent } from "@/lib/content";

type Section = NonNullable<PageContent["sections"]>[number];

export function sectionsOf(content: PageContent): Section[] {
  return (content.sections ?? []) as Section[];
}

export function sectionById(content: PageContent, id: string): Section | undefined {
  return sectionsOf(content).find((section) => section.id === id);
}

export function listItems(section: Section | undefined): { title: string; body?: string }[] {
  if (!section) return [];
  const items = (section as { items?: { title: string; body?: string }[] }).items;
  return Array.isArray(items) ? items : [];
}

export function faqOf(content: PageContent): { question: string; answer: string }[] {
  const faq = (content as { faq?: { question: string; answer: string }[] }).faq;
  return Array.isArray(faq) ? faq : [];
}
