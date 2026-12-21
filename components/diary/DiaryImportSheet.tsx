import React, { useMemo, useRef, useState } from 'react';
import { FileArchive, FileJson, Upload } from 'lucide-react';
import type { Chat } from '../../types';
import { DiaryImportError, pickDiaryImportTarget, planDiaryImport, type DiaryImportPlan } from '../../utils/diary';
import { DiaryText } from '../../utils/diaryMarkdown';
import { collectDiaryImportAssetWrites, readDiaryBundleZip, type DiaryBundleContents } from '../../utils/diaryExport';
import { deleteMedia, saveMedia } from '../../utils/storage';
import { forgetDiaryMedia } from './useDiaryMedia';
import { DiarySheet } from './DiarySheet';

const count = (value: number, one: string, many: string) => `${value} ${value === 1 ? one : many}`;

/** "22 new entries · 0 already present · 0 photos · 0 voice narrations" (+ skipped entries when any). */
export function formatDiaryImportSummary(plan: DiaryImportPlan): string {
  const parts = [
    count(plan.newCount, 'new entry', 'new entries'),
    `${plan.duplicateCount} already present`,
    count(plan.photoCount, 'photo', 'photos'),
    count(plan.narrationCount, 'voice narration', 'voice narrations'),
  ];
  if (plan.skippedCount) parts.push(count(plan.skippedCount, 'unreadable entry skipped', 'unreadable entries skipped'));
  return parts.join(' · ');
}

interface DiaryImportSheetProps {
  chats: Chat[];
  notebooks: Chat[];
  preferredChatId?: string;
  /** Applies the plan through the app's synchronous save; returns false if saving failed. */
  onImport: (chatId: string, plan: DiaryImportPlan) => boolean;
  onClose: () => void;
}

export const DiaryImportSheet: React.FC<DiaryImportSheetProps> = ({ chats, notebooks, preferredChatId, onImport, onClose }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [raw, setRaw] = useState<unknown>(undefined);
  const [readError, setReadError] = useState('');
  const [targetId, setTargetId] = useState<string | undefined>(undefined);
  const [saveError, setSaveError] = useState('');
  const [bundle, setBundle] = useState<DiaryBundleContents | null>(null);
  const [busy, setBusy] = useState('');

  const result = useMemo((): { plan?: DiaryImportPlan; target?: Chat; error?: string } => {
    if (raw === undefined || !notebooks.length) return {};
    try {
      const planOptions = bundle ? { sourceKind: 'zip-bundle' as const } : {};
      const preliminary = planDiaryImport(raw, notebooks[0], chats, planOptions);
      const target = notebooks.find(chat => chat.id === targetId) || pickDiaryImportTarget(notebooks, preliminary, preferredChatId);
      if (!target) return {};
      const plan = planDiaryImport(raw, target, chats, planOptions);
      if (!plan.newCount && !plan.duplicateCount && !plan.skippedCount) return { error: 'This file has no diary entries in it.' };
      return { plan, target };
    } catch (error) {
      return { error: error instanceof DiaryImportError ? error.message : "This file couldn't be read as a diary export." };
    }
  }, [raw, bundle, notebooks, chats, targetId, preferredChatId]);

  const readFile = async (file?: File) => {
    if (!file) return;
    setReadError('');
    setSaveError('');
    setRaw(undefined);
    setBundle(null);
    setTargetId(undefined);
    setFileName(file.name);
    const head = new Uint8Array(await file.slice(0, 4).arrayBuffer().catch(() => new ArrayBuffer(0)));
    const isZip = /\.zip$/i.test(file.name) || (head[0] === 0x50 && head[1] === 0x4B);
    if (isZip) {
      setBusy('Opening the bundle…');
      try {
        const contents = await readDiaryBundleZip(new Uint8Array(await file.arrayBuffer()));
        setBundle(contents);
        setRaw(contents.raw);
      } catch (error) {
        setReadError(error instanceof DiaryImportError ? error.message : "This zip couldn't be read. Choose a diary bundle exported from Wassap.");
      } finally {
        setBusy('');
      }
      return;
    }
    try {
      const text = await file.text();
      setRaw(JSON.parse(text.replace(/^\uFEFF/, '')));
    } catch {
      setReadError("This file isn't valid JSON. Choose a memories .json or a diary .zip exported from Wassap.");
    }
  };

  const confirm = async () => {
    if (busy || !result.plan || !result.target || !result.plan.newCount) return;
    const { plan, target } = result;
    setSaveError('');
    // Bundle media goes into IndexedDB first, under the new keys, so the entries open with their photos.
    const writes = bundle ? collectDiaryImportAssetWrites(plan, bundle, target) : [];
    const written: string[] = [];
    if (writes.length) {
      setBusy(`Restoring ${writes.length} ${writes.length === 1 ? 'keepsake' : 'keepsakes'}…`);
      try {
        for (const write of writes) {
          await saveMedia(write.key, write.dataUrl);
          forgetDiaryMedia(write.key);
          written.push(write.key);
        }
      } catch {
        for (const key of written) void deleteMedia(key).catch(() => {});
        setBusy('');
        setSaveError("Couldn't store the bundle's photos and recordings. Your device storage may be full.");
        return;
      }
    }
    setBusy('');
    if (!onImport(target.id, plan)) {
      for (const key of written) { forgetDiaryMedia(key); void deleteMedia(key).catch(() => {}); }
      setSaveError("Couldn't save the imported entries. Your device storage may be full.");
    }
  };

  const error = readError || result.error || saveError;
  const plan = result.plan;
  return (
    <DiarySheet
      label="Import diary"
      closeLabel="Close import"
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="diary-btn" onClick={onClose}>Cancel</button>
          <button type="button" className="diary-btn diary-btn-primary" onClick={() => { void confirm(); }} disabled={!plan || !plan.newCount || Boolean(busy)}>Import entries</button>
        </>
      )}
    >
      <p className="diary-hint diary-import-intro">
        Bring older memories home. Wassap reads the classic memories <strong>.json</strong>, the newer diary bundle and the full <strong>.zip</strong> keepsake exactly as they are: titles, dates and every word stay untouched. The file never leaves this device.
      </p>
      <input
        ref={inputRef}
        type="file"
        accept=".json,.zip,application/json,application/zip"
        data-testid="diary-import-input"
        hidden
        onChange={event => { void readFile(event.target.files?.[0]); event.target.value = ''; }}
      />
      <button type="button" className="diary-btn diary-import-choose" onClick={() => inputRef.current?.click()}>
        {fileName ? (bundle ? <FileArchive size={18} aria-hidden="true" /> : <FileJson size={18} aria-hidden="true" />) : <Upload size={18} aria-hidden="true" />}
        {fileName ? <DiaryText text={fileName} /> : 'Choose a .json or .zip file'}
      </button>
      {busy && <p className="diary-hint diary-export-progress" role="status">{busy}</p>}
      {error && <p className="diary-error" role="alert">{error}</p>}
      {plan && result.target && (
        <div className="diary-import-preview">
          <p className="diary-import-summary" data-diary-import-summary="" role="status">{formatDiaryImportSummary(plan)}</p>
          <div className="diary-field">
            <label htmlFor="diary-import-target">Import into</label>
            <select id="diary-import-target" className="diary-select" value={result.target.id} onChange={event => { setSaveError(''); setTargetId(event.target.value); }}>
              {notebooks.map(chat => <option key={chat.id} value={chat.id}>{chat.name}</option>)}
            </select>
          </div>
          <p className="diary-hint">
            {plan.newCount
              ? `New entries join ${result.target.name}'s journal in date order. Entries already in this journal are left exactly as they are.`
              : `Everything in this file is already in ${result.target.name}'s journal.`}
          </p>
        </div>
      )}
    </DiarySheet>
  );
};
