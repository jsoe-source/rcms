import { describe, expect, it } from 'vitest';
import {
  aiCallCostMicroUsd,
  aiFeatureOn,
  canDecideSuggestion,
  decidedStatus,
  formatUsd,
  isAllowedModel,
  jakartaMonthWindow,
  parseUsd,
  underSpendCap,
} from './ai';

describe('aiCallCostMicroUsd', () => {
  it('prices Anthropic tokens per million', () => {
    // 1,000 in at $4/M + 500 out at $20/M = $0.004 + $0.01
    expect(
      aiCallCostMicroUsd('anthropic', 'claude-opus-5-5', { inputTokens: 1000, outputTokens: 500 }),
    ).toBe(14_000);
  });
  it('rounds fractions of a micro-dollar up', () => {
    expect(
      aiCallCostMicroUsd('anthropic', 'claude-haiku-5-5', { inputTokens: 1, outputTokens: 0 }),
    ).toBe(1);
  });
  it('uses the highest known price for an unknown model', () => {
    expect(
      aiCallCostMicroUsd('anthropic', 'claude-new-model', { inputTokens: 1000, outputTokens: 0 }),
    ).toBe(5_000);
  });
  it('charges nothing for a self-hosted model', () => {
    expect(
      aiCallCostMicroUsd('openai_compatible', 'llama', { inputTokens: 9e6, outputTokens: 9e6 }),
    ).toBe(0);
  });
});

describe('isAllowedModel', () => {
  it('limits Anthropic to the listed models', () => {
    expect(isAllowedModel('anthropic', 'claude-opus-5-5')).toBe(true);
    expect(isAllowedModel('anthropic', 'claude-opus-5-5-20260401')).toBe(false);
  });
  it('accepts a plain self-hosted model name', () => {
    expect(isAllowedModel('openai_compatible', 'qwen3:32b')).toBe(true);
    expect(isAllowedModel('openai_compatible', 'bad name; drop')).toBe(false);
  });
});

describe('underSpendCap', () => {
  it('allows calls below the cap only', () => {
    expect(underSpendCap(0, 1)).toBe(true);
    expect(underSpendCap(1, 1)).toBe(false);
    expect(underSpendCap(0, 0)).toBe(false);
  });
});

describe('jakartaMonthWindow', () => {
  it('starts the month at midnight in Jakarta', () => {
    // 30 Nov 2026 18:00 UTC is already 1 Dec 01:00 in Jakarta.
    const w = jakartaMonthWindow(new Date('2026-11-30T18:00:00Z'));
    expect(w.start.toISOString()).toBe('2026-11-30T17:00:00.000Z');
    expect(w.end.toISOString()).toBe('2026-12-31T17:00:00.000Z');
  });
  it('rolls over the year', () => {
    const w = jakartaMonthWindow(new Date('2026-12-14T08:00:00Z'));
    expect(w.end.toISOString()).toBe('2026-12-31T17:00:00.000Z');
  });
});

describe('parseUsd and formatUsd', () => {
  it('parses typed amounts', () => {
    expect(parseUsd('25')).toBe(25_000_000);
    expect(parseUsd('25.5')).toBe(25_500_000);
    expect(parseUsd('1,000.05')).toBe(1_000_050_000);
    expect(parseUsd('0')).toBe(0);
  });
  it('rejects anything else', () => {
    for (const bad of ['', '-1', '1.234', 'abc', '1e3', '99999999']) {
      expect(parseUsd(bad)).toBeNull();
    }
  });
  it('formats with cents, rounding up', () => {
    expect(formatUsd(1_234_560_000)).toBe('US$ 1,234.56');
    expect(formatUsd(1)).toBe('US$ 0.01');
    expect(formatUsd(0)).toBe('US$ 0.00');
  });
});

describe('suggestion decisions', () => {
  it('decides pending suggestions only', () => {
    expect(canDecideSuggestion('pending')).toBe(true);
    expect(canDecideSuggestion('accepted')).toBe(false);
    expect(canDecideSuggestion('rejected')).toBe(false);
    expect(decidedStatus('accept')).toBe('accepted');
    expect(decidedStatus('reject')).toBe('rejected');
  });
});

describe('aiFeatureOn', () => {
  it('needs both the main switch and the feature switch', () => {
    expect(aiFeatureOn({ enabled: true, features: ['letter_summary'] }, 'letter_summary')).toBe(
      true,
    );
    expect(aiFeatureOn({ enabled: false, features: ['letter_summary'] }, 'letter_summary')).toBe(
      false,
    );
    expect(aiFeatureOn({ enabled: true, features: [] }, 'letter_summary')).toBe(false);
  });
});
