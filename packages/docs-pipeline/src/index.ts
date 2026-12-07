/**
 * @rcms/docs-pipeline: file checks and fingerprints for source documents
 * (S2.1). PDF and DOCX text extraction and clause splitting follow in S7.2.
 */
export {
  contentMatchesType,
  extensionMatchesType,
  isSourceMimeType,
  MAX_SOURCE_FILE_BYTES,
  sha256Hex,
  SOURCE_FILE_TYPES,
  type SourceMimeType,
} from './file-type';
