/**
 * @rcms/ai: the AI gateway (S7.1, ADR 0014 and ADR 0032): personal-data
 * masking, prompt templates, provider adapter, Zod-validated answers, call log
 * and monthly spending cap. The only package allowed to import a model SDK.
 */
export {
  AiUnavailableError,
  completeTemplate,
  getAiSettings,
  isAiFeatureOn,
  monthSpendMicroUsd,
  runAi,
  type AiResult,
  type AiSettings,
  type AiUnavailableReason,
  type CallUsage,
  type CompleteResult,
  type RunAiOptions,
} from './gateway';
export { mask, unmask, unmaskDeep, type Masked, type MaskKind, type MaskOptions } from './mask';
export {
  CLAUSE_SPLITTING_MAX_CHARS,
  clauseSplitting,
  clauseSplittingSchema,
  connectionTest,
  documentBlock,
  LETTER_MAX_CHARS,
  letterSummary,
  letterBody,
  requiredItems,
  requiredItemsSchema,
  type RequiredItemsInput,
  type RequiredItemsOutput,
  letterBodySchema,
  LETTER_BODY_MAX_CHARS,
  type LetterBodyInput,
  type LetterBodyOutput,
  type LetterBodySource,
  letterSummarySchema,
  OBLIGATION_BATCH_MAX_CHARS,
  obligationExtraction,
  obligationExtractionSchema,
  renderUserMessage,
  UNTRUSTED_DOCUMENTS_RULE,
  type BuiltPrompt,
  type ClauseSplittingInput,
  type ClauseSplittingOutput,
  type Effort,
  type LetterSummaryInput,
  type LetterSummaryOutput,
  type ObligationExtractionInput,
  type ObligationExtractionOutput,
  type PromptDocument,
  type PromptTemplate,
} from './prompts';
export {
  createModelClient,
  providerConfigured,
  ProviderError,
  ProviderNotConfiguredError,
  type ModelClient,
  type ModelRequest,
  type ModelResponse,
} from './providers';
