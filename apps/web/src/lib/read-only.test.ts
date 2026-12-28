/**
 * An auditor can export an evidence pack and change nothing (S6.4, ADR 0045).
 * First the code: every server action asks for a permission auditors lack.
 * Then the database: even a write that skipped that check is undone.
 */
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { can, OCCURRENCE_ACTIONS, PERMISSIONS, ReadOnlyRoleError } from '@rcms/core';
import { schema, withSystem, withTenant } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listRecentExports } from './audit/viewer';
import { updateMember } from './company/service';
import { createObligation, updateObligation } from './obligations/service';
import { getPackContents, recordPackExport } from './evidence-pack/service';

const appDir = join(import.meta.dirname, '../app/(app)');
const sources = globSync('**/*.{ts,tsx}', { cwd: appDir }).map((file) => ({
  file,
  code: readFileSync(join(appDir, file), 'utf8'),
}));

/** Splits a module into its top-level functions: name, whether exported, and code. */
function functionsOf(code: string) {
  const starts = [
    ...code.matchAll(/^(export )?(?:async )?function (\w+)|^(export )?const (\w+)/gm),
  ];
  return starts.map((m, i) => ({
    exported: Boolean(m[1] ?? m[3]),
    name: (m[2] ?? m[4])!,
    code: code.slice(m.index, starts[i + 1]?.index),
  }));
}

describe('server actions and routes', () => {
  /** Reading your own notifications is the one action open to auditors. */
  const OPEN = ['markAllReadAction'];
  const denied = PERMISSIONS.filter((p) => !can('auditor', p));
  const actionFiles = sources.filter((s) => /^'use server'/m.test(s.code));

  it('covers the action files', () => {
    expect(actionFiles.length).toBeGreaterThan(15);
  });

  it.each(actionFiles)('$file asks for a permission auditors lack', ({ code }) => {
    const fns = functionsOf(code);
    // A function is guarded when it names a denied permission, or calls a guarded local helper.
    const guarded = new Set(
      fns
        .filter(
          (f) =>
            denied.some((p) => new RegExp(`(requirePermission|run)\\(\\s*'${p}'`).test(f.code)) ||
            f.code.includes('requirePermission(OCCURRENCE_ACTIONS[action].permission)'),
        )
        .map((f) => f.name),
    );
    for (let grew = true; grew;) {
      const before = guarded.size;
      for (const f of fns) {
        if ([...guarded].some((g) => new RegExp(`\\b${g}\\(`).test(f.code))) guarded.add(f.name);
      }
      grew = guarded.size > before;
    }
    const open = fns.filter((f) => f.exported && !guarded.has(f.name)).map((f) => f.name);
    expect(open.filter((name) => !OPEN.includes(name))).toEqual([]);
  });

  it('denies auditors every deadline step', () => {
    for (const a of Object.values(OCCURRENCE_ACTIONS))
      expect(can('auditor', a.permission)).toBe(false);
  });

  it('has only GET routes among the signed-in pages', () => {
    const routes = sources.filter((s) => s.file.endsWith('route.ts'));
    expect(routes.length).toBeGreaterThan(5);
    for (const r of routes) {
      expect(r.code).toMatch(/requirePermission\(/);
      expect(r.code).not.toMatch(/export async function (POST|PUT|PATCH|DELETE)/);
    }
  });
});

describe.skipIf(!testDatabaseUrl)('an auditor in the database', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const ids = {
    tenant: '01970000-0000-7000-8000-00000000e40a',
    admin: '01970000-0000-7000-8000-00000000e4a1',
    admin2: '01970000-0000-7000-8000-00000000e4a2',
    auditor: '01970000-0000-7000-8000-00000000e4a3',
    entity: '01970000-0000-7000-8000-00000000e4e1',
    member2: '01970000-0000-7000-8000-00000000e4b2',
  };
  const admin = { tenantId: ids.tenant, userId: ids.admin };
  const auditor = { tenantId: ids.tenant, userId: ids.auditor };
  const input = {
    title: 'Monthly report',
    frequency: 'once',
    riskRating: 'low',
    legalEntityId: ids.entity,
  } as const;
  let obligationId = '';

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx
        .insert(schema.tenant)
        .values({ id: ids.tenant, name: 'Read-only', slug: 'read-only' });
      await tx.insert(schema.legalEntity).values({
        id: ids.entity,
        tenantId: ids.tenant,
        name: 'Entity',
        sector: 'multifinance',
      });
      await tx.insert(schema.appUser).values([
        { id: ids.admin, email: 'ro1@example.test', fullName: 'Admin' },
        { id: ids.admin2, email: 'ro2@example.test', fullName: 'Second admin' },
        { id: ids.auditor, email: 'ro3@example.test', fullName: 'Auditor' },
      ]);
      await tx.insert(schema.membership).values([
        { tenantId: ids.tenant, userId: ids.admin, role: 'admin' },
        { id: ids.member2, tenantId: ids.tenant, userId: ids.admin2, role: 'admin' },
        { tenantId: ids.tenant, userId: ids.auditor, role: 'auditor' },
      ]);
    });
    obligationId = (await createObligation(db, admin, input)).id;
  });

  afterAll(async () => {
    await client?.end();
  });

  const obligations = () =>
    withTenant(db, ids.tenant, (tx) =>
      tx
        .select({ id: schema.obligation.id, title: schema.obligation.title })
        .from(schema.obligation),
    );

  it('has a write undone even when no permission was checked', async () => {
    const before = await obligations();
    await expect(createObligation(db, auditor, { ...input, title: 'Sneaky' })).rejects.toThrow(
      ReadOnlyRoleError,
    );
    await expect(
      updateObligation(db, auditor, obligationId, { ...input, title: 'Changed' }),
    ).rejects.toThrow(ReadOnlyRoleError);
    expect(await obligations()).toEqual(before);
  });

  it('can export an evidence pack, which is recorded and listed', async () => {
    const range = { from: '2026-01-01', to: '2026-12-31' };
    const c = await getPackContents(db, ids.tenant, range);
    await recordPackExport(db, auditor, range, { ...c.totals, missing: 0 });
    expect(await listRecentExports(db, auditor)).toMatchObject([{ pack: range }]);
    expect(await listRecentExports(db, admin)).toEqual([]);
  });

  it('still lets an admin give up their own role', async () => {
    const second = { tenantId: ids.tenant, userId: ids.admin2 };
    await updateMember(db, second, ids.member2, { role: 'auditor', departmentId: null });
    await expect(createObligation(db, second, input)).rejects.toThrow(ReadOnlyRoleError);
  });
});
