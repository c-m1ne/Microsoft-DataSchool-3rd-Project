import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useSession } from '../../session/SessionContext';
import { useSelectedBatch } from '../../session/selectedBatch';
import type { DirectSourceCsvResult } from '../../data/directSourceCsv';

type Preview = DirectSourceCsvResult | undefined;
export type TargetDraftFields = Record<string, { candidateId: string; name: string; type: string }>;
export type DirectCsvWorkspace = {
  source: File;
  suppliedTarget?: File;
  context: string;
  logicalName: string;
  physicalName: string;
  fields: TargetDraftFields;
};
export type ReviewDraft = { preview: DirectSourceCsvResult; workspace: DirectCsvWorkspace };
const Context = createContext<{ drafts: ReviewDraft[]; rememberDraft: (next?: ReviewDraft) => void; openDraft: (draft: ReviewDraft) => void; preview: Preview; workspace?: DirectCsvWorkspace; setPreview: (result: Preview, workspace?: DirectCsvWorkspace) => void }>({
  preview: undefined, setPreview: () => {}, drafts: [], rememberDraft: () => {}, openDraft: () => {},
});

export function DirectCsvSessionProvider({ children }: { children: ReactNode }) {
  const { session } = useSession();
  const batchId = useSelectedBatch()?.id;
  const [entry, setEntry] = useState<{ session: typeof session; batchId: typeof batchId; preview: Preview; workspace?: DirectCsvWorkspace }>();
  const [archive, setArchive] = useState<{ session: typeof session; batchId: typeof batchId; drafts: ReviewDraft[] }>();
  useEffect(() => { setEntry(undefined); setArchive(undefined); }, [session, batchId]);
  const drafts = session?.role === 'admin' && archive?.session === session && archive?.batchId === batchId
    ? archive?.drafts ?? [] : [];
  const scoped = session?.role === 'admin' && entry && entry.session === session && entry.batchId === batchId
    ? entry : undefined;
  return <Context.Provider value={{
    preview: scoped?.preview,
    drafts,
    rememberDraft: next => {
      if (session?.role !== 'admin') return;
      const draft = next ?? (scoped?.preview && scoped.workspace && { preview: scoped.preview, workspace: scoped.workspace });
      if (!draft?.preview.mapping) return;
      setArchive({ session, batchId, drafts: [...drafts.filter(item =>
        item.preview.previewId !== draft.preview.previewId), draft].slice(-8) });
    },
    openDraft: draft => {
      if (!drafts.includes(draft)) return;
      setEntry({ session, batchId, ...draft });
    },
    workspace: scoped?.workspace,
    setPreview: (next, workspace) => {
      if (session?.role === 'admin') setEntry({ session, batchId, preview: next, workspace });
    },
  }}>{children}</Context.Provider>;
}

export const useDirectCsvSession = () => useContext(Context);
