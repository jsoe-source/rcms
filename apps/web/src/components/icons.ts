import {
  BadgeCheck,
  Bell,
  BellRing,
  Building2,
  CalendarClock,
  ChartColumn,
  ClipboardCheck,
  FileBadge,
  Files,
  Fingerprint,
  GraduationCap,
  IdCard,
  Landmark,
  LayoutDashboard,
  type LucideIcon,
  MailOpen,
  Paperclip,
  RefreshCw,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Stamp,
  Timer,
  UserCheck,
  Users,
  Workflow,
} from 'lucide-react';
import type { NavKey } from '@/lib/navigation';

/** One icon per menu item, reused in the header of every page under that item. */
export const NAV_ICONS: Record<NavKey, LucideIcon> = {
  dashboard: LayoutDashboard,
  obligations: ClipboardCheck,
  deadlines: CalendarClock,
  documents: Files,
  licenses: FileBadge,
  people: IdCard,
  events: Landmark,
  reports: ChartColumn,
  audit: Fingerprint,
  settings: Settings,
};

/** Icons for the settings tabs and the heading of each settings page. */
export const SETTINGS_ICONS = {
  general: SlidersHorizontal,
  entities: Building2,
  departments: Workflow,
  issuers: Stamp,
  attachmentTypes: Paperclip,
  licenseTypes: BadgeCheck,
  certificationTypes: GraduationCap,
  licensedRoles: UserCheck,
  renewals: RefreshCw,
  eventResponses: Timer,
  reminders: BellRing,
  letterTemplates: MailOpen,
  ai: Sparkles,
  members: Users,
  roles: ShieldCheck,
} satisfies Record<string, LucideIcon>;

export type SettingsKey = keyof typeof SETTINGS_ICONS;

export const NotificationsIcon = Bell;
export const BrandIcon = Stamp;
