import { describe, expect, it } from 'vitest';
import { contentMatchesType, extensionMatchesType, isSourceMimeType, sha256Hex } from './file-type';

const bytes = (...b: number[]) => new Uint8Array(b);
const text = (s: string) => new TextEncoder().encode(s);

describe('source file types', () => {
  it('accepts only listed types', () => {
    expect(isSourceMimeType('application/pdf')).toBe(true);
    expect(isSourceMimeType('application/x-msdownload')).toBe(false);
    expect(isSourceMimeType('toString')).toBe(false);
  });

  it('checks the first bytes against the claimed type', () => {
    expect(contentMatchesType(text('%PDF-1.7\n...'), 'application/pdf')).toBe(true);
    expect(contentMatchesType(text('MZ\x90\x00 not a pdf'), 'application/pdf')).toBe(false);
    const zip = bytes(0x50, 0x4b, 0x03, 0x04, 0x14);
    expect(
      contentMatchesType(
        zip,
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ),
    ).toBe(true);
    expect(contentMatchesType(zip, 'application/pdf')).toBe(false);
    expect(contentMatchesType(bytes(0xff, 0xd8, 0xff, 0xe0), 'image/jpeg')).toBe(true);
    expect(contentMatchesType(text('Pasal 1\nKetentuan umum'), 'text/plain')).toBe(true);
    expect(contentMatchesType(bytes(0x41, 0x00, 0x42), 'text/plain')).toBe(false);
    expect(contentMatchesType(new Uint8Array(), 'text/plain')).toBe(false);
    // Saved emails (S5.3): .eml is text, Outlook .msg is an OLE file.
    expect(contentMatchesType(text('From: a@example.test\r\nSubject: x'), 'message/rfc822')).toBe(
      true,
    );
    expect(
      contentMatchesType(
        bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1),
        'application/vnd.ms-outlook',
      ),
    ).toBe(true);
  });

  it('checks the extension against the claimed type', () => {
    expect(extensionMatchesType('POJK placeholder.PDF', 'application/pdf')).toBe(true);
    expect(extensionMatchesType('scan.jpeg', 'image/jpeg')).toBe(true);
    expect(extensionMatchesType('report.pdf.exe', 'application/pdf')).toBe(false);
  });

  it('fingerprints exact bytes', () => {
    expect(sha256Hex(text('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(sha256Hex(text('abc '))).not.toBe(sha256Hex(text('abc')));
  });
});
