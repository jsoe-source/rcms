import type { Locale, Messages } from '@rcms/ui';

declare module 'next-intl' {
  interface AppConfig {
    Locale: Locale;
    Messages: Messages;
  }
}
