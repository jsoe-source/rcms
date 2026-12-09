import { describe, expect, it } from 'vitest';
import { missingAttachmentTypes } from './attachments';

describe('missingAttachmentTypes', () => {
  const ahu = { id: 'ahu', expectedFor: ['deed'] };
  const template = { id: 'tpl', expectedFor: [] };
  const annex = { id: 'annex', expectedFor: ['deed', 'contract'] };
  const types = [ahu, template, annex];

  it('lists the expected types a document is missing', () => {
    expect(missingAttachmentTypes('deed', types, [])).toEqual([ahu, annex]);
    expect(missingAttachmentTypes('deed', types, ['ahu'])).toEqual([annex]);
    expect(missingAttachmentTypes('contract', types, ['tpl'])).toEqual([annex]);
  });

  it('expects nothing of other document types', () => {
    expect(missingAttachmentTypes('regulation', types, [])).toEqual([]);
  });
});
