import React, { useMemo, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import type { Chat, MemoryBubble } from '../../types';
import { getMedia } from '../../utils/storage';
import { formatDiaryMonthSpan, getDiaryNotebookTitle, resolveCapsuleState, resolveEntryFont, resolveEntryTheme, type DiaryPrefs } from '../../utils/diary';
import {
  DEFAULT_DIARY_EXPORT_OPTIONS,
  buildDiaryBundleEnvelope,
  buildDiaryBundleZipParts,
  buildDiaryDocx,
  buildDiaryFileName,
  buildLegacyDiaryJson,
  buildStandaloneDiaryHtml,
  downloadDiaryBlob,
  estimateDiaryAudioBytes,
  formatDiaryBytes,
  resolveDiaryExportInput,
  sanitizeDiaryFileName,
  selectDiaryExportEntries,
  type DiaryExportInput,
  type DiaryExportOptions,
  type DiaryExportScope,
} from '../../utils/diaryExport';
import { DiaryText } from '../../utils/diaryMarkdown';
import { DIARY_THEMES } from '../../utils/diaryThemeTokens';
import { DiaryRadioGroup } from './DiaryAppearancePopover';
import { DiarySheet } from './DiarySheet';
import { DiaryPrintPortal } from './DiaryPrintAlbum';

type JsonStyle = 'legacy' | 'v2';
type ExportFormat = 'pdf' | 'docx' | 'html' | 'json' | 'zip' | 'wav';
type ScopeKind = DiaryExportScope['kind'];
type OptionKey = keyof DiaryExportOptions;

interface DiaryExportModalProps {
  chat: Chat;
  /** The entry open in the reader, offered as the "This entry" scope. */
  entry?: MemoryBubble;
  prefs: DiaryPrefs;
  todayKey: string;
  userName: string;
  onExported: (fileName: string) => void;
  onClose: () => void;
}

const FORMATS: Array<{ value: ExportFormat; label: string; hint: string }> = [
  { value: 'pdf', label: 'PDF Print', hint: 'An A4 album through your browser’s print dialog. Choose “Save as PDF” to keep it as a file.' },
  { value: 'docx', label: 'Word .docx', hint: 'An A4 Word album with the photos inside. Opens in Word, Pages, Google Docs or LibreOffice.' },
  { value: 'html', label: 'Offline HTML', hint: 'One file that opens in any browser without internet, years from now. Turn pages, search and print.' },
  { value: 'json', label: 'JSON', hint: 'A plain memories file you can keep, back up, or import into Wassap again.' },
  { value: 'zip', label: '.zip Bundle', hint: 'Everything: entries, photos, voice clips and recordings. Imports back into Wassap on any device.' },
  { value: 'wav', label: 'Download .wav', hint: 'This entry’s Voice Book recording as a WAV file.' },
];

const OPTION_LABELS: Record<OptionKey, string> = {
  inkSaver: 'Ink-Saver Light Paper',
  cover: 'Cover page',
  dedication: 'Dedication',
  toc: 'Table of contents',
  photos: 'Polaroid photo moments',
  highlights: 'Highlights',
  skipSealed: 'Skip sealed time capsules',
  includeAudio: 'Include Voice Book audio',
  keepsake: 'Offline HTML keepsake inside',
};

const OPTIONS_FOR: Record<ExportFormat, OptionKey[]> = {
  pdf: ['inkSaver', 'cover', 'dedication', 'toc', 'photos', 'highlights', 'skipSealed'],
  docx: ['cover', 'dedication', 'toc', 'photos', 'highlights', 'skipSealed'],
  html: ['inkSaver', 'cover', 'dedication', 'toc', 'photos', 'highlights', 'skipSealed', 'includeAudio'],
  zip: ['includeAudio', 'keepsake', 'skipSealed'],
  json: [],
  wav: [],
};

const dataUrlToBlob = (dataUrl: string) => {
  const comma = dataUrl.indexOf(',');
  const mime = /^data:([^;,]+)/.exec(dataUrl.slice(0, comma))?.[1] || 'application/octet-stream';
  const binary = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes as BlobPart], { type: mime });
};

export const DiaryExportModal: React.FC<DiaryExportModalProps> = ({ chat, entry, prefs, todayKey, userName, onExported, onClose }) => {
  const all = chat.memoryBubbles || [];
  const meta = chat.diaryNotebookMeta;
  const theme = resolveEntryTheme(null, meta, prefs);
  const font = resolveEntryFont(null, meta, prefs);
  const chapters = useMemo(() => Array.from(new Set<string>(all.map(item => item.chapter?.trim() || '').filter(Boolean))).sort((a, b) => a.localeCompare(b)), [all]);
  const dateBounds = useMemo(() => {
    const starts = all.map(item => item.startDate).filter(Boolean).sort();
    const ends = all.map(item => item.endDate || item.startDate).filter(Boolean).sort();
    return { from: starts[0] || todayKey, to: ends[ends.length - 1] || todayKey };
  }, [all, todayKey]);

  const [format, setFormat] = useState<ExportFormat>('pdf');
  const [style, setStyle] = useState<JsonStyle>('legacy');
  const [scopeKind, setScopeKind] = useState<ScopeKind>(entry ? 'entry' : 'notebook');
  const [chapter, setChapter] = useState(() => (entry?.chapter?.trim() && chapters.includes(entry.chapter.trim()) ? entry.chapter.trim() : chapters[0] || ''));
  const [from, setFrom] = useState(dateBounds.from);
  const [to, setTo] = useState(dateBounds.to);
  const [options, setOptions] = useState<DiaryExportOptions>(() => ({ ...DEFAULT_DIARY_EXPORT_OPTIONS, inkSaver: DIARY_THEMES[theme].dark }));
  const [zipDefaultsApplied, setZipDefaultsApplied] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [printInput, setPrintInput] = useState<DiaryExportInput | null>(null);

  const formats = FORMATS.filter(item => item.value !== 'wav' || entry?.narration);
  const activeFormat = formats.some(item => item.value === format) ? format : 'pdf';
  const scope: DiaryExportScope = scopeKind === 'entry' && entry
    ? { kind: 'entry', entryId: entry.id }
    : scopeKind === 'chapter' && chapter
      ? { kind: 'chapter', chapter }
      : scopeKind === 'range'
        ? { kind: 'range', from, to }
        : { kind: 'notebook' };
  // Stored order is kept for JSON and bundles, so they re-import exactly as they were.
  const entries = useMemo(() => selectDiaryExportEntries(all, scope), [all, scope.kind, entry?.id, chapter, from, to]); // eslint-disable-line react-hooks/exhaustive-deps
  const sealedIds = useMemo(() => entries.filter(item => resolveCapsuleState(item, todayKey, prefs).bodyHidden).map(item => item.id), [entries, todayKey, prefs]);

  const fileName = activeFormat === 'json'
    ? buildDiaryFileName(style === 'legacy' ? 'legacy-json' : 'bundle-json', chat.name)
    : activeFormat === 'wav'
      ? `${sanitizeDiaryFileName(chat.name)}_${entry?.startDate || todayKey}_Voice_Book.wav`
      : activeFormat === 'pdf'
        ? `${buildDiaryFileName('pdf', chat.name)}.pdf`
        : buildDiaryFileName(activeFormat, chat.name);
  const audioBytes = (activeFormat === 'html' || activeFormat === 'zip') && options.includeAudio ? estimateDiaryAudioBytes(entries) : 0;
  const optionKeys = OPTIONS_FOR[activeFormat];
  const readingCopy = activeFormat === 'pdf' || activeFormat === 'docx' || activeFormat === 'html';

  const toggle = (key: OptionKey) => setOptions(current => ({ ...current, [key]: !current[key] }));

  const runExport = async () => {
    if (busy) return;
    setError('');
    try {
      if (activeFormat === 'json') {
        const json = style === 'legacy' ? buildLegacyDiaryJson(entries) : JSON.stringify(buildDiaryBundleEnvelope(chat, entries), null, 2);
        downloadDiaryBlob(new Blob([json], { type: 'application/json' }), fileName);
        onExported(fileName);
        return;
      }
      if (activeFormat === 'wav') {
        const data = entry?.narration ? await getMedia(entry.narration.mediaId) : null;
        if (typeof data !== 'string' || !data.startsWith('data:')) { setError("This entry's Voice Book audio isn't on this device."); return; }
        downloadDiaryBlob(dataUrlToBlob(data), fileName);
        onExported(fileName);
        return;
      }
      if (readingCopy && options.skipSealed && entries.every(item => sealedIds.includes(item.id))) {
        setError('Every entry here is a sealed time capsule. Turn off “Skip sealed time capsules” to include their envelopes.');
        return;
      }
      setBusy('Preparing…');
      const input = await resolveDiaryExportInput(chat, entries, options, {
        theme,
        font,
        sealedIds,
        title: getDiaryNotebookTitle(chat),
        subtitle: meta?.coverSubtitle?.trim() || formatDiaryMonthSpan(entries) || undefined,
        dedication: `For ${userName}.`,
        keptByLine: `Kept by ${chat.name} · with ${userName}`,
        needPhotos: activeFormat === 'zip' || options.photos || options.cover,
        needAudio: (activeFormat === 'html' || activeFormat === 'zip') && options.includeAudio,
        onProgress: setBusy,
      });
      if (activeFormat === 'pdf') {
        setBusy('Opening the print dialog…');
        setPrintInput(input);
        return;
      }
      setBusy(activeFormat === 'zip' ? 'Packing the bundle…' : 'Binding the album…');
      // Let the progress line paint before the synchronous build.
      await new Promise(resolve => window.setTimeout(resolve, 30));
      const blob = activeFormat === 'docx'
        ? new Blob([buildDiaryDocx(input) as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })
        : activeFormat === 'html'
          ? new Blob([buildStandaloneDiaryHtml(input)], { type: 'text/html;charset=utf-8' })
          : new Blob(buildDiaryBundleZipParts(input), { type: 'application/zip' });
      downloadDiaryBlob(blob, fileName);
      setBusy('');
      onExported(fileName);
    } catch {
      setBusy('');
      setError("Couldn't prepare the file. Try again, or export fewer entries at once.");
    }
  };

  const scopeOptions = [
    ...(entry ? [{ value: 'entry' as const, label: 'This entry' }] : []),
    { value: 'notebook' as const, label: 'Entire notebook' },
    ...(chapters.length ? [{ value: 'chapter' as const, label: 'Chapter' }] : []),
    ...(all.length > 1 ? [{ value: 'range' as const, label: 'Date range' }] : []),
  ];
  const showScope = activeFormat !== 'wav';
  const countLabel = scopeKind === 'entry' && entry
    ? null
    : `${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}`;

  return (
    <DiarySheet
      label="Export diary"
      closeLabel="Close export"
      onClose={onClose}
      animated
      wide
      footer={(
        <>
          <button type="button" className="diary-btn" onClick={onClose}>Cancel</button>
          <button type="button" className="diary-btn diary-btn-primary" onClick={() => { void runExport(); }} disabled={Boolean(busy) || (activeFormat !== 'wav' && !entries.length)}>
            {activeFormat === 'pdf' ? <Printer size={17} aria-hidden="true" /> : <Download size={17} aria-hidden="true" />}Export
          </button>
        </>
      )}
    >
      <p className="diary-field-label">Format</p>
      <DiaryRadioGroup<ExportFormat>
        label="Format"
        className="diary-option-list diary-export-formats"
        optionClassName="diary-option"
        value={activeFormat}
        onChange={value => {
          setError('');
          setFormat(value);
          if (value === 'zip' && !zipDefaultsApplied) {
            setZipDefaultsApplied(true);
            setOptions(current => ({ ...current, includeAudio: true, keepsake: false }));
          }
        }}
        options={formats.map(item => ({ value: item.value, label: item.label, render: () => <><strong>{item.label}</strong><span>{item.hint}</span></> }))}
      />
      {activeFormat === 'json' && (
        <>
          <p className="diary-field-label diary-gap-top">JSON style</p>
          <DiaryRadioGroup<JsonStyle>
            label="JSON style"
            className="diary-option-list"
            optionClassName="diary-option"
            value={style}
            onChange={setStyle}
            options={[
              { value: 'legacy', label: 'Legacy array (works with older Wassap imports)', render: () => <><strong>Legacy array</strong><span>Works with older Wassap imports. Keeps titles, dates and words.</span></> },
              { value: 'v2', label: 'Enriched V2 envelope (keeps cover, moods, tags and settings)', render: () => <><strong>Enriched V2 envelope</strong><span>Also keeps the cover, dedication, moods, tags, chapters and paper choices.</span></> },
            ]}
          />
        </>
      )}
      {showScope && (
        <>
          <p className="diary-field-label diary-gap-top">What to export</p>
          <DiaryRadioGroup<ScopeKind> label="Export scope" className="diary-segmented" value={scopeKind} onChange={setScopeKind} options={scopeOptions} />
          {scopeKind === 'chapter' && chapters.length > 0 && (
            <div className="diary-field diary-gap-top">
              <label htmlFor="diary-export-chapter">Chapter</label>
              <select id="diary-export-chapter" className="diary-select" value={chapter} onChange={event => setChapter(event.target.value)}>
                {chapters.map(name => <option key={name} value={name}>{name}</option>)}
              </select>
            </div>
          )}
          {scopeKind === 'range' && (
            <div className="diary-row diary-gap-top">
              <div className="diary-field">
                <label htmlFor="diary-export-from">From</label>
                <input id="diary-export-from" type="date" className="diary-input" value={from} onChange={event => setFrom(event.target.value || dateBounds.from)} />
              </div>
              <div className="diary-field">
                <label htmlFor="diary-export-to">To</label>
                <input id="diary-export-to" type="date" className="diary-input" value={to} onChange={event => setTo(event.target.value || dateBounds.to)} />
              </div>
            </div>
          )}
        </>
      )}
      {optionKeys.length > 0 && (
        <>
          <p className="diary-field-label diary-gap-top">Include</p>
          <div className="diary-export-toggles">
            {optionKeys.map(key => (
              <button key={key} type="button" role="switch" aria-checked={options[key]} className="diary-switch" onClick={() => toggle(key)}>
                <span className="diary-switch-track" aria-hidden="true"><span className="diary-switch-knob" /></span>
                <span>{activeFormat === 'zip' && key === 'keepsake' && options.includeAudio ? 'Offline HTML keepsake inside (text & photos)' : OPTION_LABELS[key]}</span>
              </button>
            ))}
          </div>
          {audioBytes > 0 && <p className="diary-hint">Voice Book audio adds about {formatDiaryBytes(audioBytes)}.</p>}
          {activeFormat === 'zip' && <p className="diary-hint">Packages every entry (including sealed letters), photos, voice clips, cover photo, and Voice Book recordings into one portable .zip for Drive or another device. The optional HTML keepsake stores text &amp; photos only so audio isn&apos;t duplicated inside the zip.</p>}
          {activeFormat === 'pdf' && DIARY_THEMES[theme].dark && !options.inkSaver && <p className="diary-hint">Dark paper prints a lot of ink. Ink-Saver prints a cream page with gold accents instead.</p>}
        </>
      )}
      <p className="diary-hint diary-gap-top">
        {scopeKind === 'entry' && entry && showScope ? <>“<DiaryText text={entry.title} />”</> : activeFormat === 'wav' && entry ? <>“<DiaryText text={entry.title} />”</> : countLabel}
        {readingCopy && sealedIds.length > 0 && options.skipSealed ? ` · ${sealedIds.length} sealed ${sealedIds.length === 1 ? 'capsule' : 'capsules'} left out` : ''}
        {' · '}{activeFormat === 'pdf' ? 'saves as ' : 'downloads as '}<span className="diary-filename"><DiaryText text={fileName} /></span>
      </p>
      <p className="diary-hint">Everything is prepared on this device. Nothing is uploaded.</p>
      {busy && <p className="diary-hint diary-export-progress" role="status">{busy}</p>}
      {error && <p className="diary-error" role="alert">{error}</p>}
      {printInput && <DiaryPrintPortal input={printInput} onDone={() => { setPrintInput(null); setBusy(''); onClose(); }} />}
    </DiarySheet>
  );
};
