/**
 * @rcms/docs-pipeline: file checks and fingerprints for source documents
 * (S2.1), and text extraction from PDF, Word and text files (S7.2).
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
export {
  EXTRACTABLE_MIME_TYPES,
  ExtractionError,
  extractDocumentText,
  isExtractable,
  type ExtractableMimeType,
  type ExtractedText,
  type ExtractionMethod,
  type ExtractionStatus,
} from './extract';
