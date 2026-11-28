import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useSession } from '../../session/SessionContext';
import { useSelectedBatch } from '../../session/selectedBatch';
import type { DirectSourceCsvResult } from '../../data/directSourceCsv';
import type { BronzeSourceRef } from '../../data/bronzeSource';
import { canMarkDevE2eTarget, canEnterDevE2eMapping, canMarkAllDevE2eTargets, canEnterAllDevE2eMapping } from './devE2eTargetGate';

type Preview = DirectSourceCsvResult | undefined;
export type TargetDraftFields = Record<string, { candidateId: string; name: string; type: string }>;
// 2026-11-23(Mon) [a Target draft can come from a Fabric Bronze source instead of an uploaded CSV] made the CSV file optional and added the Bronze source reference
export type DirectCsvWorkspace = {
  source?: File;
  bronze?: BronzeSourceRef;
  suppliedTarget?: File;
  context: string;
  logicalName: string;
  physicalName: string;
  fields: TargetDraftFields;
  /** Session-only selection bound to the server preview column identity. */
  primaryKeyColumnId?: string;
  /** Reviewed physical type and label, keyed by the exact server draft column ID. */
  physicalColumns?: Record<string, { dataType: string; logicalLabel: string; dictionaryAdditionOrigin?: 'manual' | 'ai_new' }>;
};
export type ReviewDraft = { preview: DirectSourceCsvResult; workspace: DirectCsvWorkspace; reviewedAll?: boolean; e2eConfirmed?: boolean; persistedRevision?: string };
const Context = createContext<{ drafts: ReviewDraft[]; rememberDraft: (next?: ReviewDraft) => void; markPersisted: (previewIds: readonly string[], revision: string) => void; openDraft: (draft: ReviewDraft) => void; removeTargetDraft: (tableId: string) => void; markE2eTarget: (previewId: string) => boolean; markAllDevE2eTargets: () => boolean; invalidateE2eTargets: () => void; invalidateDraftReview: (previewId: string) => void; e2eTargetReady: boolean; e2eAllTargetsReady: boolean; preview: Preview; workspace?: DirectCsvWorkspace; setPreview: (result: Preview, workspace?: DirectCsvWorkspace) => void }>({
  preview: undefined, setPreview: () => {}, drafts: [], rememberDraft: () => {}, markPersisted: () => {}, openDraft: () => {}, removeTargetDraft: () => {}, markE2eTarget: () => false, markAllDevE2eTargets: () => false, invalidateE2eTargets: () => {}, invalidateDraftReview: () => {}, e2eTargetReady: false, e2eAllTargetsReady: false,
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
  const selectedDraft = drafts.find(draft => draft.preview.previewId === scoped?.preview?.previewId);
  const e2eTargetReady = canEnterDevE2eMapping(selectedDraft, scoped?.preview, batchId);
  const e2eAllTargetsReady = canEnterAllDevE2eMapping(drafts, scoped?.preview, batchId);
  return <Context.Provider value={{
    preview: scoped?.preview,
    e2eTargetReady,
    e2eAllTargetsReady,
    markAllDevE2eTargets: () => {
      if (session?.role !== 'admin' || !canMarkAllDevE2eTargets(drafts, scoped?.preview, batchId)) return false;
      setArchive(previous => previous && previous.session === session && previous.batchId === batchId
        ? { ...previous, drafts: previous.drafts.map(draft => ({ ...draft, e2eConfirmed: true })) } : previous);
      return true;
    },
    markE2eTarget: previewId => {
      if (session?.role !== 'admin' || !batchId || !scoped?.preview) return false;
      const selected = drafts.find(draft => draft.preview.previewId === previewId);
      if (!canMarkDevE2eTarget(selected, batchId) ||
          selected?.preview.previewId !== scoped.preview.previewId ||
          selected.preview.revision !== scoped.preview.revision) return false;
      setArchive(previous => previous && previous.session === session && previous.batchId === batchId
        ? { ...previous, drafts: previous.drafts.map(draft => draft.preview.previewId === previewId
          ? { ...draft, e2eConfirmed: true } : draft) } : previous);
      return true;
    },
    drafts,
    invalidateE2eTargets: () => {
      if (session?.role !== 'admin' || !batchId) return;
      setArchive(previous => previous && previous.session === session && previous.batchId === batchId
        ? { ...previous, drafts: previous.drafts.map(draft => ({ ...draft, e2eConfirmed: false })) } : previous);
    },
    invalidateDraftReview: previewId => {
      if (session?.role !== 'admin' || !batchId || !previewId) return;
      setArchive(previous => previous && previous.session === session && previous.batchId === batchId
        ? { ...previous, drafts: previous.drafts.map(draft => draft.preview.previewId === previewId
            ? { ...draft, reviewedAll: false, e2eConfirmed: false } : { ...draft, e2eConfirmed: false }) } : previous);
    },
    rememberDraft: next => {
      if (session?.role !== 'admin') return;
      const draft = next ?? (scoped?.preview && scoped.workspace && { preview: scoped.preview, workspace: scoped.workspace });
      if (!draft?.preview.mapping) return;
      setArchive({ session, batchId, drafts: [...drafts.filter(item =>
        item.preview.previewId !== draft.preview.previewId), draft].slice(-8) });
    },
    removeTargetDraft: tableId => {
      if (session?.role !== 'admin' || !batchId) return;
      setArchive(previous => previous && previous.session === session && previous.batchId === batchId
        ? { ...previous, drafts: previous.drafts.filter(draft => draft.workspace.physicalName.trim() !== tableId) }
        : previous);
      setEntry(previous => previous && previous.session === session && previous.batchId === batchId &&
        previous.workspace?.physicalName.trim() === tableId ? undefined : previous);
    },
    markPersisted: (previewIds, revision) => {
      if (session?.role !== 'admin' || !batchId) return;
      setArchive(previous => previous && previous.session === session && previous.batchId === batchId
        ? { ...previous, drafts: previous.drafts.map(draft => previewIds.includes(draft.preview.previewId)
          ? { ...draft, persistedRevision: revision } : draft) } : previous);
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
