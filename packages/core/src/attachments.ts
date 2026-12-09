/**
 * Expected attachments (R8.3, docs/modules/document-repository.md). A company
 * marks attachment types as expected for some document types, for example
 * "Legalization (AHU)" for deeds; a document without one is flagged.
 */
export interface ExpectableAttachmentType {
  id: string;
  expectedFor: readonly string[];
}

/** The attachment types a document of `kind` should have but does not, in the given order. */
export function missingAttachmentTypes<T extends ExpectableAttachmentType>(
  kind: string,
  types: readonly T[],
  presentTypeIds: readonly string[],
): T[] {
  const present = new Set(presentTypeIds);
  return types.filter((t) => t.expectedFor.includes(kind) && !present.has(t.id));
}
