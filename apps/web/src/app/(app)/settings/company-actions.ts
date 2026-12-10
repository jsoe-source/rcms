'use server';

import type { Permission } from '@rcms/core';
import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/authorize';
import {
  archiveDepartment,
  archiveIssuer,
  archiveLicenseType,
  archiveCertificationType,
  createCertificationType,
  updateCertificationType,
  createLicenseType,
  renameLicenseType,
  createIssuer,
  updateIssuer,
  archiveLegalEntity,
  createLegalEntity,
  renameCompany,
  updateLegalEntity,
  CompanyError,
  type CompanyProblem,
  createDepartment,
  inviteMember,
  removeMember,
  renameDepartment,
  setDepartmentHead,
  updateMember,
} from '@/lib/company/service';
import { getDb } from '@/lib/db';
import {
  addStarterAttachmentTypes,
  archiveAttachmentType,
  AttachmentError,
  createAttachmentType,
  updateAttachmentType,
} from '@/lib/documents/attachments';
import { RenewalError, setRenewalDefault } from '@/lib/documents/renewal';
import { setResponseDefault } from '@/lib/events/response';
import {
  ReminderError,
  setEscalationPolicy,
  setEmailNotifications,
  setReminderPolicy,
} from '@/lib/reminders/service';
import {
  archiveLicensedRole,
  createLicensedRole,
  RoleError,
  updateLicensedRole,
} from '@/lib/people/roles';
import { getTranslations } from 'next-intl/server';

export interface CompanyFormState {
  problems: CompanyProblem[];
  done?: boolean;
}

const str = (f: FormData, k: string) => String(f.get(k) ?? '');

async function run(
  permission: Permission,
  path: string,
  fn: (actor: { tenantId: string; userId: string }) => Promise<unknown>,
): Promise<CompanyFormState> {
  const session = await requirePermission(permission);
  try {
    await fn({ tenantId: session.tenantId, userId: session.user.id });
  } catch (error) {
    if (error instanceof CompanyError) return { problems: error.problems };
    if (error instanceof RoleError) {
      const known: CompanyProblem[] = ['not_found', 'duplicate', 'in_use'];
      return {
        problems: [
          known.includes(error.problem as CompanyProblem)
            ? (error.problem as CompanyProblem)
            : 'invalid',
        ],
      };
    }
    throw error;
  }
  revalidatePath(path);
  return { problems: [], done: true };
}

export async function createDepartmentAction(_: CompanyFormState, f: FormData) {
  return run('tenant.manage', '/settings/departments', (a) =>
    createDepartment(getDb(), a, { name: str(f, 'name'), legalEntityId: str(f, 'legalEntityId') }),
  );
}

export async function renameDepartmentAction(_: CompanyFormState, f: FormData) {
  return run('tenant.manage', '/settings/departments', (a) =>
    renameDepartment(getDb(), a, str(f, 'id'), str(f, 'name')),
  );
}

export async function setDepartmentHeadAction(_: CompanyFormState, f: FormData) {
  return run('tenant.manage', '/settings/departments', (a) =>
    setDepartmentHead(getDb(), a, str(f, 'id'), str(f, 'headUserId')),
  );
}

export async function archiveDepartmentAction(_: CompanyFormState, f: FormData) {
  return run('tenant.manage', '/settings/departments', (a) =>
    archiveDepartment(getDb(), a, str(f, 'id')),
  );
}

export async function inviteMemberAction(_: CompanyFormState, f: FormData) {
  return run('members.manage', '/settings/members', (a) =>
    inviteMember(getDb(), a, {
      email: str(f, 'email'),
      fullName: str(f, 'fullName'),
      role: str(f, 'role'),
      departmentId: str(f, 'departmentId'),
    }),
  );
}

export async function updateMemberAction(_: CompanyFormState, f: FormData) {
  return run('members.manage', '/settings/members', (a) =>
    updateMember(getDb(), a, str(f, 'id'), {
      role: str(f, 'role'),
      departmentId: str(f, 'departmentId'),
    }),
  );
}

export async function removeMemberAction(_: CompanyFormState, f: FormData) {
  return run('members.manage', '/settings/members', (a) => removeMember(getDb(), a, str(f, 'id')));
}

export async function renameCompanyAction(_: CompanyFormState, f: FormData) {
  return run('tenant.manage', '/settings', (a) => renameCompany(getDb(), a, str(f, 'name')));
}

const entityFields = (f: FormData) => ({
  name: str(f, 'name'),
  sector: str(f, 'sector'),
  regulators: str(f, 'regulators'),
});

export async function createLegalEntityAction(_: CompanyFormState, f: FormData) {
  return run('tenant.manage', '/settings/entities', (a) =>
    createLegalEntity(getDb(), a, entityFields(f)),
  );
}

export async function updateLegalEntityAction(_: CompanyFormState, f: FormData) {
  return run('tenant.manage', '/settings/entities', (a) =>
    updateLegalEntity(getDb(), a, str(f, 'id'), entityFields(f)),
  );
}

export async function archiveLegalEntityAction(_: CompanyFormState, f: FormData) {
  return run('tenant.manage', '/settings/entities', (a) =>
    archiveLegalEntity(getDb(), a, str(f, 'id')),
  );
}

const issuerFields = (f: FormData) => ({
  name: str(f, 'name'),
  shortName: str(f, 'shortName'),
  kind: str(f, 'kind'),
});

export async function createIssuerAction(_: CompanyFormState, f: FormData) {
  return run('tenant.manage', '/settings/issuers', (a) =>
    createIssuer(getDb(), a, issuerFields(f)),
  );
}

export async function updateIssuerAction(_: CompanyFormState, f: FormData) {
  return run('tenant.manage', '/settings/issuers', (a) =>
    updateIssuer(getDb(), a, str(f, 'id'), issuerFields(f)),
  );
}

export async function archiveIssuerAction(_: CompanyFormState, f: FormData) {
  return run('tenant.manage', '/settings/issuers', (a) => archiveIssuer(getDb(), a, str(f, 'id')));
}

/** Sets the renewal lead time and weekend rule for one document type (R8.2). */
export async function setRenewalDefaultAction(_: CompanyFormState, f: FormData) {
  return run('tenant.manage', '/settings/renewals', async (a) => {
    try {
      await setRenewalDefault(getDb(), a, {
        documentKind: str(f, 'documentKind') as 'contract',
        leadDays: str(f, 'leadDays'),
        businessDayRule: str(f, 'businessDayRule') as 'keep',
      });
    } catch (error) {
      if (error instanceof RenewalError) throw new CompanyError(['invalid']);
      throw error;
    }
  });
}

/** Sets the default response days for one regulatory event type (S5.2). */
export async function setEventResponseDefaultAction(_: CompanyFormState, f: FormData) {
  return run('tenant.manage', '/settings/event-responses', async (a) => {
    const r = await setResponseDefault(getDb(), a, { kind: str(f, 'kind'), days: str(f, 'days') });
    if (!r.ok) throw new CompanyError(['invalid']);
  });
}

/** Attachment types (R8.3); the service's problems map onto the company form's. */
async function attachmentTypeAction(
  fn: (a: { tenantId: string; userId: string }) => Promise<unknown>,
) {
  return run('tenant.manage', '/settings/attachment-types', async (a) => {
    try {
      await fn(a);
    } catch (error) {
      if (!(error instanceof AttachmentError)) throw error;
      throw new CompanyError([
        error.problem === 'duplicate'
          ? 'duplicate'
          : error.problem === 'not_found'
            ? 'not_found'
            : 'invalid',
      ]);
    }
  });
}

const typeFields = (f: FormData) => ({
  name: str(f, 'name'),
  expectedFor: f.getAll('expectedFor').map(String),
});

export async function createAttachmentTypeAction(_: CompanyFormState, f: FormData) {
  return attachmentTypeAction((a) => createAttachmentType(getDb(), a, typeFields(f)));
}

export async function updateAttachmentTypeAction(_: CompanyFormState, f: FormData) {
  return attachmentTypeAction((a) => updateAttachmentType(getDb(), a, str(f, 'id'), typeFields(f)));
}

export async function archiveAttachmentTypeAction(_: CompanyFormState, f: FormData) {
  return attachmentTypeAction((a) => archiveAttachmentType(getDb(), a, str(f, 'id')));
}

/** One click: Lampiran / annex, Report template, and Legalization (AHU) expected for deeds. */
export async function addStarterAttachmentTypesAction(_: CompanyFormState) {
  const t = await getTranslations('company.attachmentTypes.starterNames');
  return attachmentTypeAction((a) =>
    addStarterAttachmentTypes(getDb(), a, [
      { name: t('annex'), expectedFor: [] },
      { name: t('template'), expectedFor: [] },
      { name: t('legalization'), expectedFor: ['deed'] },
    ]),
  );
}

/** Company reminder schedule per risk rating (S3.1). */
export async function setReminderPolicyAction(_: CompanyFormState, f: FormData) {
  return run('tenant.manage', '/settings/reminders', async (a) => {
    try {
      await setReminderPolicy(getDb(), a, {
        riskRating: str(f, 'riskRating') as 'high',
        days: str(f, 'days'),
      });
    } catch (error) {
      if (error instanceof ReminderError) throw new CompanyError(['invalid']);
      throw error;
    }
  });
}

/** Overdue escalation days (S3.2). */
export async function setEscalationPolicyAction(_: CompanyFormState, f: FormData) {
  return run('tenant.manage', '/settings/reminders', async (a) => {
    try {
      await setEscalationPolicy(getDb(), a, {
        headAfterDays: str(f, 'headAfterDays'),
        complianceAfterDays: str(f, 'complianceAfterDays'),
      });
    } catch (error) {
      if (error instanceof ReminderError) throw new CompanyError(['invalid']);
      throw error;
    }
  });
}

/** Email notifications on or off (S3.3). */
export async function setEmailNotificationsAction(_: CompanyFormState, f: FormData) {
  return run('tenant.manage', '/settings/reminders', async (a) => {
    await setEmailNotifications(getDb(), a, f.get('emailNotifications') === 'on');
  });
}

/** License types (S4.1). */
export async function createLicenseTypeAction(_: CompanyFormState, f: FormData) {
  return run('tenant.manage', '/settings/license-types', (a) =>
    createLicenseType(getDb(), a, { name: str(f, 'name') }),
  );
}

export async function renameLicenseTypeAction(_: CompanyFormState, f: FormData) {
  return run('tenant.manage', '/settings/license-types', (a) =>
    renameLicenseType(getDb(), a, str(f, 'id'), { name: str(f, 'name') }),
  );
}

export async function archiveLicenseTypeAction(_: CompanyFormState, f: FormData) {
  return run('tenant.manage', '/settings/license-types', (a) =>
    archiveLicenseType(getDb(), a, str(f, 'id')),
  );
}

/** Certification types for licensed people (S4.2). */
const certFields = (f: FormData) => ({
  name: str(f, 'name'),
  issuerId: str(f, 'issuerId'),
  renewalLeadDays: str(f, 'renewalLeadDays'),
  renewalBusinessDayRule: str(f, 'renewalBusinessDayRule'),
});

export async function createCertificationTypeAction(_: CompanyFormState, f: FormData) {
  return run('tenant.manage', '/settings/certification-types', (a) =>
    createCertificationType(getDb(), a, certFields(f)),
  );
}

export async function updateCertificationTypeAction(_: CompanyFormState, f: FormData) {
  return run('tenant.manage', '/settings/certification-types', (a) =>
    updateCertificationType(getDb(), a, str(f, 'id'), certFields(f)),
  );
}

export async function archiveCertificationTypeAction(_: CompanyFormState, f: FormData) {
  return run('tenant.manage', '/settings/certification-types', (a) =>
    archiveCertificationType(getDb(), a, str(f, 'id')),
  );
}

/** Licensed roles (S4.3): name, optional legal entity, required certification types. */
const roleFields = (f: FormData) => ({
  name: str(f, 'name'),
  legalEntityId: str(f, 'legalEntityId'),
  requiredTypeIds: f.getAll('requiredTypeIds').map(String),
});

export async function createLicensedRoleAction(_: CompanyFormState, f: FormData) {
  return run('tenant.manage', '/settings/licensed-roles', (a) =>
    createLicensedRole(getDb(), a, roleFields(f)),
  );
}

export async function updateLicensedRoleAction(_: CompanyFormState, f: FormData) {
  return run('tenant.manage', '/settings/licensed-roles', (a) =>
    updateLicensedRole(getDb(), a, str(f, 'id'), roleFields(f)),
  );
}

export async function archiveLicensedRoleAction(_: CompanyFormState, f: FormData) {
  return run('tenant.manage', '/settings/licensed-roles', (a) =>
    archiveLicensedRole(getDb(), a, str(f, 'id')),
  );
}
