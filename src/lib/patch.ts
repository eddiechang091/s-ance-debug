/** Clipboard and file-download helpers for the consensus diff (REQ-5). */

export const COPY_SUCCESS_MESSAGE = 'Diff copied — go banish it.';
export const COPY_FAILURE_MESSAGE = 'The clipboard is sealed. Select the diff and copy it by hand.';
export const PATCH_FILENAME = 'seance-fix.patch';
const REVOKE_DELAY_MS = 1000;

/** Legacy fallback for browsers/contexts without the async Clipboard API. */
function copyWithSelection(text: string): boolean {
  if (typeof document === 'undefined' || typeof document.execCommand !== 'function') return false;
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  try {
    area.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    document.body.removeChild(area);
  }
}

/**
 * Write the exact text to the clipboard. Resolves true on success, false when the
 * clipboard is unavailable or rejects the write. Never throws.
 */
export async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Permission denied or insecure context: try the legacy path below.
    }
  }
  return copyWithSelection(text);
}

/**
 * Trigger a browser download of the diff as a `.patch` file. A trailing newline is
 * added when missing so the file applies cleanly with `git apply` / `patch`.
 */
export function downloadPatch(diff: string, filename: string = PATCH_FILENAME): void {
  const name = filename.endsWith('.patch') ? filename : `${filename}.patch`;
  const content = diff.endsWith('\n') ? diff : `${diff}\n`;
  const url = URL.createObjectURL(new Blob([content], { type: 'text/x-patch;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.style.display = 'none';
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    document.body.removeChild(link);
    // Revoke after the browser has started the download (some engines need a tick).
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
  }
}
