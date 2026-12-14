'use client';

import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import type { ConnectionTestResult } from '@/lib/ai/settings';
import { secondary } from '../styles';
import { testAiConnectionAction } from './actions';

export function TestConnection() {
  const t = useTranslations('company.ai.test');
  const [result, setResult] = useState<ConnectionTestResult | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <button
        type="button"
        className={secondary}
        disabled={pending}
        onClick={() => startTransition(async () => setResult(await testAiConnectionAction()))}
      >
        {pending ? t('running') : t('button')}
      </button>
      {result ? (
        <span role="status" className={result.ok ? 'text-green-700' : 'text-red-800'}>
          {result.ok ? t('ok', { model: result.model }) : t('failed', { reason: result.reason })}
        </span>
      ) : null}
    </div>
  );
}
