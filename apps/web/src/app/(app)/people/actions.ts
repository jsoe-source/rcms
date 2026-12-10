'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { UploadError } from '@/lib/documents/service';
import { createSupabaseStorage } from '@/lib/documents/supabase-storage';
import {
  addStaffLicense,
  addTraining,
  archivePerson,
  archiveStaffLicense,
  archiveTraining,
  createPerson,
  PeopleError,
  updatePerson,
} from '@/lib/people/service';

export interface PeopleFormState {
  problems: string[];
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
    // "type" from an upload means the file type, not the certification type.
    if (error instanceof UploadError) {
      return { problems: [error.problem === 'type' ? 'type_file' : error.problem] };
    }
    throw error;
  }
  for (const p of paths) revalidatePath(p);
  return { problems: [] };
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
  return run(['/people', `/people/${personId}`], (a) =>
    addStaffLicense(getDb(), createSupabaseStorage(), a, personId, {
      certificationTypeId: input.certificationTypeId,
      licenseNumber: input.licenseNumber,
      issuedOn: input.issuedOn,
      expiresOn: input.expiresOn,
      file: input.key
        ? { key: input.key, fileName: input.fileName, mimeType: input.mimeType }
        : null,
    }),
  );
}

export async function archiveStaffLicenseAction(f: FormData) {
  const personId = str(f, 'personId');
  await run(['/people', `/people/${personId}`], (a) =>
    archiveStaffLicense(getDb(), a, str(f, 'licenseId')),
  );
}

export async function addTrainingAction(_: PeopleFormState, f: FormData) {
  const personId = str(f, 'personId');
  return run(['/people', `/people/${personId}`], (a) =>
    addTraining(getDb(), a, personId, {
      title: str(f, 'title'),
      provider: str(f, 'provider'),
      completedOn: str(f, 'completedOn'),
      hours: str(f, 'hours'),
      certificationTypeId: str(f, 'certificationTypeId'),
    }),
  );
}

export async function archiveTrainingAction(f: FormData) {
  const personId = str(f, 'personId');
  await run(['/people', `/people/${personId}`], (a) =>
    archiveTraining(getDb(), a, str(f, 'trainingId')),
  );
}
