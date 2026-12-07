import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Workspace packages ship TypeScript source; Next compiles them.
  transpilePackages: ['@rcms/core', '@rcms/db', '@rcms/ui'],
};

export default nextConfig;
