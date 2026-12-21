import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FileArchive, FileJson, Upload } from 'lucide-react';
import type { Chat } from '../../types';
import { DiaryImportError, pickDiaryImportTarget, planDiaryImport, type DiaryImportPlan } from '../../utils/diary';
import { DiaryText } from '../../utils/diaryMarkdown';
import {
  bytesToBase64Url,
  collectDiaryImportAssetSources,
  countBundleAssetSources,
  readDiaryBundleZip,
  type DiaryBundleAssetSource,
  type DiaryBundleContents,
} from '../../utils/diaryExport';
import { deleteMedia, getMedia, saveMedia } from '../../utils/storage';
import { forgetDiaryMedia } from './useDiaryMedia';
import { DiarySheet } from './DiarySheet';

const count = (value: number, one: string, many: string) => `${value} ${value === 1 ? one : many}`;

export interface DiaryImportMediaCounts {
  photos: number;
  clips: number;
  narrations: number;
  covers: number;
}

/** "22 new entries · 0 already present · 0 photos · 0 voice narrations" (+ clips / cover / skipped entries when any). */
export function formatDiaryImportSummary(plan: DiaryImportPlan, bundleMedia?: DiaryImportMediaCounts | null): string {
  const parts = [
    count(plan.newCount, 'new entry', 'new entries'),
    `${plan.duplicateCount} already present`,
  ];
  if (bundleMedia) {
    if (plan.newCount === 0 && !bundleMedia.photos && !bundleMedia.clips && !bundleMedia.narrations && !bundleMedia.covers) {
      parts.push('all media already on this device');
    } else {
      const prefix = plan.newCount === 0 ? 'restores ' : '';
      if (bundleMedia.photos) parts.push(`${prefix}${count(bundleMedia.photos, 'photo', 'photos')}`);
      if (bundleMedia.clips) parts.push(`${bundleMedia.photos || !prefix ? '' : prefix}${count(bundleMedia.clips, 'voice clip', 'voice clips')}`);
      if (bundleMedia.narrations) parts.push(`${bundleMedia.photos || bundleMedia.clips || !prefix ? '' : prefix}${count(bundleMedia.narrations, 'voice narration', 'voice narrations')}`);
      if (bundleMedia.covers) parts.push(`${bundleMedia.photos || bundleMedia.clips || bundleMedia.narrations || !prefix ? '' : prefix}cover photo`);
      if (!bundleMedia.photos && !bundleMedia.clips && !bundleMedia.narrations && !bundleMedia.covers) {
        parts.push('0 photos', '0 voice narrations');
      }
    }
  } else {
    parts.push(count(plan.photoCount, 'photo', 'photos'));
    if (plan.audioPinCount) parts.push(count(plan.audioPinCount, 'voice clip', 'voice clips'));
    parts.push(count(plan.narrationCount, 'voice narration', 'voice narrations'));
  }
  if (plan.skippedCount) parts.push(count(plan.skippedCount, 'unreadable entry skipped', 'unreadable entries skipped'));
  return parts.join(' · ');
}

export interface DiaryImportCommitOptions {
  availableAssetKeys?: Set<string>;
  restoredMediaCount?: number;
}

interface DiaryImportSheetProps {
  chats: Chat[];
  notebooks: Chat[];
  preferredChatId?: string;
  /** Applies the plan through the app's synchronous save; returns false if saving failed. */
  onImport: (chatId: string, plan: DiaryImportPlan, options?: DiaryImportCommitOptions) => boolean;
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
  const [mediaCheck, setMediaCheck] = useState<{
    key: string;
    sources: DiaryBundleAssetSource[];
    availableKeys: Set<string>;
    counts: DiaryImportMediaCounts;
    checking: boolean;
  } | null>(null);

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

  const plan = result.plan;
  const checkKey = bundle && plan && result.target ? `${fileName}|${result.target.id}|${plan.newCount}|${plan.duplicateCount}` : '';

  useEffect(() => {
    if (!bundle || !plan || !result.target || !checkKey) {
      setMediaCheck(null);
      return;
    }
    const allSources = collectDiaryImportAssetSources(plan, bundle, result.target, { includeExisting: true });
    const availableKeys = new Set(allSources.map(source => source.key));
    const existingSources = allSources.filter(source => source.forExisting);
    if (!existingSources.length) {
      setMediaCheck({
        key: checkKey,
        sources: allSources,
        availableKeys,
        counts: countBundleAssetSources(allSources),
        checking: false,
      });
      return;
    }
    let cancelled = false;
    setMediaCheck({
      key: checkKey,
      sources: allSources.filter(source => !source.forExisting),
      availableKeys,
      counts: countBundleAssetSources(allSources.filter(source => !source.forExisting)),
      checking: true,
    });
    void (async () => {
      const missingKeys = new Set<string>();
      for (let i = 0; i < existingSources.length; i += 6) {
        const batch = existingSources.slice(i, i + 6);
        const found = await Promise.all(batch.map(async source => {
          const existing = await getMedia(source.key).catch(() => null);
          return typeof existing === 'string' && existing ? null : source.key;
        }));
        if (cancelled) return;
        for (const id of found) if (id) missingKeys.add(id);
      }
      const queued = allSources.filter(source => !source.forExisting || missingKeys.has(source.key));
      setMediaCheck({
        key: checkKey,
        sources: queued,
        availableKeys,
        counts: countBundleAssetSources(queued),
        checking: false,
      });
    })();
    return () => { cancelled = true; };
  }, [bundle, plan, result.target, checkKey]);

  const activeCheck = mediaCheck && mediaCheck.key === checkKey ? mediaCheck : null;
  const queuedSources = activeCheck ? activeCheck.sources : [];
  const availableAssetKeys = bundle ? activeCheck?.availableKeys : undefined;
  const canImportMerges = Boolean(
    bundle && availableAssetKeys && (plan?.mediaMerges || []).some(merge =>
      (merge.photoMoments || []).some(m => availableAssetKeys.has(m.mediaId))
      || (merge.audioPins || []).some(p => availableAssetKeys.has(p.mediaId))
      || Boolean(merge.narration && availableAssetKeys.has(merge.narration.mediaId)),
    ),
  );
  const canConfirm = Boolean(
    plan && result.target && !busy && !activeCheck?.checking && (plan.newCount > 0 || queuedSources.length > 0 || canImportMerges),
  );

  const readFile = async (file?: File) => {
    if (!file) return;
    setReadError('');
    setSaveError('');
    setRaw(undefined);
    setBundle(null);
    setMediaCheck(null);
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
    if (!canConfirm || !result.plan || !result.target) return;
    const { plan: activePlan, target } = result;
    setSaveError('');
    // Stream bundle media into IndexedDB one file at a time so 30+ narrated entries never spike RAM.
    const written: string[] = [];
    if (bundle && queuedSources.length) {
      try {
        for (let i = 0; i < queuedSources.length; i += 1) {
          const source = queuedSources[i];
          setBusy(`Restoring keepsake ${i + 1}/${queuedSources.length}…`);
          const dataUrl = bytesToBase64Url(source.data, source.mimeType);
          await saveMedia(source.key, dataUrl);
          forgetDiaryMedia(source.key);
          written.push(source.key);
        }
      } catch {
        for (const key of written) void deleteMedia(key).catch(() => {});
        setBusy('');
        setSaveError("Couldn't store the bundle's photos and recordings. Your device storage may be full.");
        return;
      }
    }
    setBusy('');
    if (!onImport(target.id, activePlan, { availableAssetKeys, restoredMediaCount: written.length })) {
      for (const key of written) { forgetDiaryMedia(key); void deleteMedia(key).catch(() => {}); }
      setSaveError("Couldn't save the imported entries. Your device storage may be full.");
    }
  };

  const error = readError || result.error || saveError;
  const confirmLabel = plan && plan.newCount === 0 && (queuedSources.length > 0 || canImportMerges)
    ? 'Restore missing media'
    : 'Import entries';
  return (
    <DiarySheet
      label="Import diary"
      closeLabel="Close import"
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="diary-btn" onClick={onClose}>Cancel</button>
          <button type="button" className="diary-btn diary-btn-primary" onClick={() => { void confirm(); }} disabled={!canConfirm}>{confirmLabel}</button>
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
          <p className="diary-import-summary" data-diary-import-summary="" role="status">
            {activeCheck?.checking ? 'Checking existing media on this device…' : formatDiaryImportSummary(plan, bundle ? activeCheck?.counts || null : null)}
          </p>
          <div className="diary-field">
            <label htmlFor="diary-import-target">Import into</label>
            <select id="diary-import-target" className="diary-select" value={result.target.id} onChange={event => { setSaveError(''); setTargetId(event.target.value); }}>
              {notebooks.map(chat => <option key={chat.id} value={chat.id}>{chat.name}</option>)}
            </select>
          </div>
          <p className="diary-hint">
            {plan.newCount
              ? `New entries join ${result.target.name}'s journal in date order. Existing entries keep their words and gain any missing photos, clips, or recordings.`
              : (queuedSources.length > 0 || canImportMerges)
                ? `All entries are already in ${result.target.name}'s journal. Restoring adds only the missing photos, voice clips, cover, and recordings from this bundle.`
                : `Everything in this file is already in ${result.target.name}'s journal.`}
          </p>
        </div>
      )}
    </DiarySheet>
  );
};
