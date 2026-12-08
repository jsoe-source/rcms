import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const nextConfig: NextConfig = {
  // Workspace packages ship TypeScript source; Next compiles them.
  transpilePackages: ['@rcms/audit', '@rcms/core', '@rcms/db', '@rcms/docs-pipeline', '@rcms/ui'],
  experimental: {
    // The obligation import sends a CSV of up to 1 MB as text (IMPORT_MAX_BYTES).
    serverActions: { bodySizeLimit: '2mb' },
  },
};

// Reads src/i18n/request.ts for the locale and messages of each request.
export default createNextIntlPlugin()(nextConfig);
