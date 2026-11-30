import type { CustomerContextKind, CustomerContextUpload } from './customerContext';

export type MappingColumnContext = {
  fileId: string; schemaRevision: string; columnName: string;
  customerMetadata?: string; businessDefinition?: string;
};
type Source = { batchId: string; fileId: string; revision: string | null };
type Uploads = Partial<Record<CustomerContextKind, CustomerContextUpload>>;
type Entry = { revision: string; columns: string[]; uploads: Uploads };
const normalize = (name: string) => name.normalize('NFKC').trim().toUpperCase();
const note = (value: string | undefined) => value && value.length <= 240 && !/[\u0000-\u001f\u007f-\u009f]/u.test(value) ? value : undefined;

/** Volatile, session/batch-scoped storage; never stores raw files or customer rows. */
export class MappingCustomerContextCache {
  private owner: unknown;
  private batchId: string | undefined;
  private entries = new Map<string, Entry>();

  clear() { this.owner = undefined; this.batchId = undefined; this.entries.clear(); }

  remember(owner: unknown, source: Source, columns: string[], kind: CustomerContextKind, upload: CustomerContextUpload) {
    if (!owner || !source.revision || !source.batchId || !source.fileId) return;
    if (owner !== this.owner || source.batchId !== this.batchId) {
      this.clear(); this.owner = owner; this.batchId = source.batchId;
    }
    const previous = this.entries.get(source.fileId);
    const uploads = previous?.revision === source.revision ? previous.uploads : {};
    this.entries.set(source.fileId, { revision: source.revision, columns: [...columns], uploads: { ...uploads, [kind]: upload } });
  }

  observe(owner: unknown, source: Source) {
    if (!owner || owner !== this.owner || source.batchId !== this.batchId) return;
    const entry = this.entries.get(source.fileId);
    if (entry && entry.revision !== source.revision) this.entries.delete(source.fileId);
  }

  getUploads(owner: unknown, source: Source): Uploads {
    if (!owner || owner !== this.owner || source.batchId !== this.batchId) return {};
    const entry = this.entries.get(source.fileId);
    return entry && entry.revision === source.revision ? entry.uploads : {};
  }

  getContexts(owner: unknown, batchId: string, fileIds: readonly string[]): MappingColumnContext[] {
    if (!owner || owner !== this.owner || batchId !== this.batchId) return [];
    const rows: MappingColumnContext[] = [];
    for (const fileId of new Set(fileIds)) {
      const entry = this.entries.get(fileId);
      if (!entry) continue;
      const counts = new Map<string, number>();
      for (const name of entry.columns) counts.set(normalize(name), (counts.get(normalize(name)) ?? 0) + 1);
      for (const columnName of entry.columns) {
        const key = normalize(columnName);
        if (counts.get(key) !== 1) continue;
        const customerMetadata = note(entry.uploads.customer_metadata?.notes[key]);
        const businessDefinition = note(entry.uploads.business_concept?.notes[key]);
        if (customerMetadata || businessDefinition) rows.push({ fileId, schemaRevision: entry.revision, columnName, customerMetadata, businessDefinition });
      }
    }
    return rows;
  }
}
