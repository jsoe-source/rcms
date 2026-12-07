/**
 * Fictional demo company for development and demos (S1.4). Everything here is
 * made up: the company, the people and the example.test addresses (a reserved
 * domain, so no email can ever be delivered). No real regulation numbers.
 */
import { type Db, withSystem } from '@rcms/db';
import {
  ensureDepartment,
  ensureLegalEntity,
  ensureMembership,
  ensureTenant,
  ensureUser,
  type MemberRole,
} from './tenancy';

export const DEMO_TENANT = { name: 'PT Contoh Multifinance (Demo)', slug: 'demo-multifinance' };
export const DEMO_ENTITY = {
  name: 'PT Contoh Multifinance',
  sector: 'multifinance' as const,
  regulators: ['OJK'],
};
export const DEMO_DEPARTMENTS = [
  'Compliance',
  'Legal',
  'Finance',
  'Operations',
  'Human Resources',
  'Information Technology',
] as const;

type Department = (typeof DEMO_DEPARTMENTS)[number];

/** One fictional user per role, so each role's view can be tried. */
export const DEMO_USERS: {
  email: string;
  fullName: string;
  role: MemberRole;
  department: Department | null;
}[] = [
  { email: 'admin@example.test', fullName: 'Demo Administrator', role: 'admin', department: null },
  {
    email: 'compliance@example.test',
    fullName: 'Demo Compliance Officer',
    role: 'compliance',
    department: 'Compliance',
  },
  {
    email: 'pic.finance@example.test',
    fullName: 'Demo Finance PIC',
    role: 'pic',
    department: 'Finance',
  },
  {
    email: 'pic.operations@example.test',
    fullName: 'Demo Operations PIC',
    role: 'pic',
    department: 'Operations',
  },
  { email: 'viewer@example.test', fullName: 'Demo Viewer', role: 'viewer', department: 'Legal' },
  {
    email: 'auditor@example.test',
    fullName: 'Demo Internal Auditor',
    role: 'auditor',
    department: null,
  },
];

export interface SeedOptions {
  /** A real person to add as admin of the demo company, so they can sign in to it. */
  admin?: { email: string; fullName: string };
}

/** Creates or completes the demo company. Safe to run repeatedly. */
export async function seedDemo(db: Db, options: SeedOptions = {}) {
  // withSystem: seeding creates a tenant and its users, which no tenant may do for itself.
  return withSystem(db, async (tx) => {
    const t = await ensureTenant(tx, DEMO_TENANT);
    const entity = await ensureLegalEntity(tx, t.id, DEMO_ENTITY);
    const departments = new Map<string, string>();
    for (const name of DEMO_DEPARTMENTS) {
      departments.set(name, (await ensureDepartment(tx, t.id, entity.id, name)).id);
    }
    const people = options.admin
      ? [...DEMO_USERS, { ...options.admin, role: 'admin' as const, department: null }]
      : DEMO_USERS;
    for (const person of people) {
      const user = await ensureUser(tx, t.id, person);
      await ensureMembership(tx, t.id, {
        userId: user.id,
        role: person.role,
        departmentId: person.department ? departments.get(person.department) : null,
      });
    }
    return { tenantId: t.id, slug: t.slug, users: people.length };
  });
}
