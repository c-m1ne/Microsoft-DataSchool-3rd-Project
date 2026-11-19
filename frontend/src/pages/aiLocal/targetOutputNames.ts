/**
 * Preserve an administrator-provided Target physical name across local previews.
 * The accepted identifier is used verbatim, without case folding or trimming.
 * Actual Gold export naming must be enforced by the backend contract.
 */
export interface TargetOutputNames {
  tableName: string;
  jsonFileName: string;
  ddlFileName: string;
  goldBaseName: string;
}

export function targetOutputNames(rawName: string): TargetOutputNames | null {
  if (!/^[A-Z][A-Z0-9_]{0,59}$/.test(rawName)) return null;
  return {
    tableName: rawName,
    jsonFileName: `${rawName}.json`,
    ddlFileName: `${rawName}.sql`,
    goldBaseName: rawName,
  };
}

/** Save a synthetic preview to the user's device; never send it to an API. */
export function downloadPreviewText(fileName: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.style.display = 'none';
    document.body.appendChild(link);
    try { link.click(); } finally { link.remove(); }
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
