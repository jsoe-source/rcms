'use server';

import { getTranslations } from 'next-intl/server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { RenewalError } from '@/lib/documents/renewal';
import { UploadError } from '@/lib/documents/service';
import { createSupabaseStorage } from '@/lib/documents/supabase-storage';
import {
  addStaffLicense,
  archivePerson,
  archiveStaffLicense,
  createPerson,
  PeopleError,
  updatePerson,
} from '@/lib/people/service';
import { saveStaffRenewal, type StaffRenewalText } from '@/lib/people/renewal';
import { assignRole, endRoleAssignment, RoleError } from '@/lib/people/roles';
import { jakartaToday } from '@rcms/core';

export interface PeopleFormState {
  problems: string[];
  /** Problems with the renewal section, shown there (documents.renewal.problems). */
  renewalProblems?: string[];
  /** For a licensed-role assignment: the certification types the person lacks. */
  missing?: string[];
  done?: boolean;
}

const RENEWAL_FIELDS = [
  'plan',
  'picUserId',
  'backupPicUserId',
  'departmentId',
  'leadDays',
  'businessDayRule',
  'riskRating',
  'reason',
] as const;

const renewalFields = (get: (k: string) => string) =>
  Object.fromEntries(RENEWAL_FIELDS.map((k) => [k, get(k)]));

async function staffRenewalText(): Promise<StaffRenewalText> {
  const t = await getTranslations('people.renewal');
  return {
    title: (person, type) => t('obligationTitle', { person, type }),
    evidence: t('evidence'),
  };
}

const str = (f: FormData, k: string) => String(f.get(k) ?? '');

/** Runs one change with write rights; known problems come back to the form. */
async function run(
  paths: string[],
  fn: (actor: { tenantId: string; userId: string }) => Promise<unknown>,
): Promise<PeopleFormState> {
  const session = await requirePermission('obligation.write');
  try {
    await fn({ tenantId: session.tenantId, userId: session.user.id });
  } catch (error) {
    if (error instanceof PeopleError) return { problems: [error.problem] };
    if (error instanceof RenewalError) return { problems: [], renewalProblems: error.problems };
    if (error instanceof RoleError) return { problems: [error.problem], missing: error.missing };
    // "type" from an upload means the file type, not the certification type.
    if (error instanceof UploadError) {
      return { problems: [error.problem === 'type' ? 'type_file' : error.problem] };
    }
    throw error;
  }
  for (const p of paths) revalidatePath(p);
  return { problems: [], done: true };
}

const personFields = (f: FormData) => ({
  fullName: str(f, 'fullName'),
  employeeNo: str(f, 'employeeNo'),
  position: str(f, 'position'),
  legalEntityId: str(f, 'legalEntityId'),
  departmentId: str(f, 'departmentId'),
  userId: str(f, 'userId'),
});

export async function createPersonAction(_: PeopleFormState, f: FormData) {
  let id = '';
  const state = await run(['/people'], async (a) => {
    id = (await createPerson(getDb(), a, personFields(f))).id;
  });
  if (state.problems.length) return state;
  redirect(`/people/${id}`);
}

export async function updatePersonAction(_: PeopleFormState, f: FormData) {
  const id = str(f, 'id');
  return run(['/people', `/people/${id}`], (a) => updatePerson(getDb(), a, id, personFields(f)));
}

export async function archivePersonAction(f: FormData) {
  const session = await requirePermission('obligation.write');
  await archivePerson(
    getDb(),
    { tenantId: session.tenantId, userId: session.user.id },
    str(f, 'id'),
  );
  revalidatePath('/people');
  redirect('/people');
}

/** A staff license, with the copy (if any) already uploaded by the browser. */
export async function addStaffLicenseAction(
  personId: string,
  input: Record<string, string>,
): Promise<PeopleFormState> {
  const text = await staffRenewalText();
  return run(['/people', `/people/${personId}`, '/obligations'], (a) =>
    addStaffLicense(
      getDb(),
      createSupabaseStorage(),
      a,
      personId,
      {
        certificationTypeId: input.certificationTypeId,
        licenseNumber: input.licenseNumber,
        issuedOn: input.issuedOn,
        expiresOn: input.expiresOn,
        replacesLicenseId: input.replacesLicenseId,
        file: input.key
          ? { key: input.key, fileName: input.fileName, mimeType: input.mimeType }
          : null,
        renewal: input.expiresOn ? renewalFields((k) => input[`renewal.${k}`] ?? '') : null,
      },
      text,
    ),
  );
}

export async function archiveStaffLicenseAction(f: FormData) {
  const personId = str(f, 'personId');
  await run(['/people', `/people/${personId}`], (a) =>
    archiveStaffLicense(getDb(), a, str(f, 'licenseId')),
  );
}

/** Changes the renewal decision of one staff license (S4.2). */
export async function saveStaffRenewalAction(_: PeopleFormState, f: FormData) {
  const personId = str(f, 'personId');
  const text = await staffRenewalText();
  return run(['/people', `/people/${personId}`, '/obligations'], (a) =>
    saveStaffRenewal(
      getDb(),
      a,
      str(f, 'licenseId'),
      renewalFields((k) => str(f, k)),
      text,
    ),
  );
}

/** Assigns a licensed role (S4.3); a missing license comes back as a warning to confirm. */
export async function assignRoleAction(_: PeopleFormState, f: FormData) {
  const personId = str(f, 'personId');
  return run(['/people', `/people/${personId}`, '/people/at-risk'], (a) =>
    assignRole(
      getDb(),
      a,
      personId,
      {
        roleId: str(f, 'roleId'),
        startsOn: str(f, 'startsOn'),
        confirmUnlicensed: str(f, 'confirmUnlicensed'),
        reason: str(f, 'reason'),
      },
      jakartaToday(new Date()),
    ),
  );
}

export async function endRoleAssignmentAction(_: PeopleFormState, f: FormData) {
  const personId = str(f, 'personId');
  return run(['/people', `/people/${personId}`, '/people/at-risk'], (a) =>
    endRoleAssignment(getDb(), a, str(f, 'assignmentId'), str(f, 'endsOn')),
  );
}
