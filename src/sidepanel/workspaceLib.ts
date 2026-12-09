// Single seam between the panel and the pure workspace functions (src/workspace/index.ts, Sol 6.2).
import type { RequestDraft } from '../workspace/types.js';

export { draftFromDetail, validateDraft, compareResponses, toCurl, toPostmanCollection } from '../workspace/index.js';

const PLACEHOLDER = /\{\{redacted:([^}]+)\}\}/g;

/** Panel-only helper: placeholder names present in a draft, in first-seen order. */
export const placeholderNames = (draft: RequestDraft): string[] => {
  const texts = [draft.url, draft.body ?? '', ...draft.query.flatMap(r => [r.name, r.value]), ...draft.headers.flatMap(r => [r.name, r.value])];
  return [...new Set(texts.flatMap(text => [...text.matchAll(PLACEHOLDER)].map(m => m[1])))];
};
