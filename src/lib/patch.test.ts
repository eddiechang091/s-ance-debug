import { afterEach, describe, expect, it, vi } from 'vitest';
import { PATCH_FILENAME, copyText, downloadPatch } from './patch';

const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;

function readBlob(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

/** Run downloadPatch with the browser download plumbing stubbed; return what it produced. */
async function captureDownload(diff: string, filename?: string) {
  let blob: Blob | undefined;
  let name = '';
  Object.assign(URL, {
    createObjectURL: (b: Blob) => {
      blob = b;
      return 'blob:fake';
    },
    revokeObjectURL: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    name = this.download;
  });
  if (filename === undefined) downloadPatch(diff);
  else downloadPatch(diff, filename);
  if (!blob) throw new Error('downloadPatch did not create a blob');
  return { name, text: await readBlob(blob), type: blob.type };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  Object.assign(URL, { createObjectURL: originalCreate, revokeObjectURL: originalRevoke });
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  Reflect.deleteProperty(document, 'execCommand');
});

describe('downloadPatch', () => {
  it('uses the default filename ending in .patch', async () => {
    const { name } = await captureDownload('--- a\n+++ b');
    expect(name).toBe(PATCH_FILENAME);
    expect(name.endsWith('.patch')).toBe(true);
  });

  it('appends a trailing newline when the diff has none', async () => {
    const { text } = await captureDownload('--- a\n+++ b');
    expect(text).toBe('--- a\n+++ b\n');
  });

  it('does not add a second newline when the diff already ends with one', async () => {
    const { text } = await captureDownload('--- a\n+++ b\n');
    expect(text).toBe('--- a\n+++ b\n');
  });

  it('adds .patch to a custom filename that lacks it and keeps one that has it', async () => {
    expect((await captureDownload('d', 'fix')).name).toBe('fix.patch');
    expect((await captureDownload('d', 'fix.patch')).name).toBe('fix.patch');
  });

  it('sets a patch MIME type and removes its temporary link from the page', async () => {
    const { type } = await captureDownload('d');
    expect(type).toContain('text/x-patch');
    expect(document.querySelector('a[download]')).toBeNull();
  });
});

describe('copyText', () => {
  it('resolves true when the async clipboard accepts the text', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await expect(copyText('hello')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('hello');
  });

  it('falls back to execCommand when the async clipboard rejects', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const execCommand = vi.fn(() => true);
    Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true });
    await expect(copyText('hello')).resolves.toBe(true);
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(document.querySelector('textarea')).toBeNull();
  });

  it('resolves false, without throwing, when every route fails', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    Object.defineProperty(document, 'execCommand', { value: () => false, configurable: true });
    await expect(copyText('hello')).resolves.toBe(false);
  });
});
