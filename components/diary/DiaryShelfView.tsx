import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Feather, Search, SlidersHorizontal, Sparkles, Upload, X } from 'lucide-react';
import type { Chat } from '../../types';
import {
  findOnThisDayMemories,
  formatDiaryEntryDate,
  getDiaryEntrySnippet,
  getDiaryNotebookTitle,
  isDiaryBodyHidden,
  isNotebookLocked,
  searchDiaryEntries,
  summarizeNotebook,
  type DiaryPrefs,
  type DiarySearchField,
  type DiarySearchResult,
} from '../../utils/diary';
import { DiaryText } from '../../utils/diaryMarkdown';
import { DIARY_DEFAULT_FONT, DIARY_DEFAULT_THEME } from '../../utils/diaryThemeTokens';
import { DiaryAvatar, DiaryNotebookCoverCard } from './DiaryNotebookCoverCard';
import { DiaryRadioGroup, fontOptions, paperOptions } from './DiaryAppearancePopover';
import { DiarySheet } from './DiarySheet';
import { DiaryTopbar } from './DiaryTopbar';
import { useDiaryLayer } from './diaryLayers';
import { DIARY_EASE, diaryFlyFrom, diaryFrom, diaryReveal, gsap, rememberDiaryOrigin, takeDiaryOrigin, useDiaryMotion } from './diaryMotion';

/** Books animated on arrival; the rest of a very large shelf (below the fold anyway) simply appears. */
const ANIMATED_BOOKS = 15;

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString()} ${count === 1 ? one : many}`;

const FIELD_LABELS: Partial<Record<DiarySearchField, string>> = {
  envelope: 'Envelope',
  tag: 'Tag',
  chapter: 'Chapter',
  location: 'Place',
  weather: 'Weather',
  date: 'Date',
};

/** Text with the matched range wrapped in <mark>. */
const Marked: React.FC<{ text: string; start: number; length: number }> = ({ text, start, length }) => {
  if (start < 0 || length <= 0 || start >= text.length) return <DiaryText text={text} />;
  return (
    <>
      <DiaryText text={text.slice(0, start)} />
      <mark><DiaryText text={text.slice(start, start + length)} /></mark>
      <DiaryText text={text.slice(start + length)} />
    </>
  );
};

interface DiaryShelfViewProps {
  notebooks: Chat[];
  todayKey: string;
  prefs: DiaryPrefs;
  /** Changes when a notebook is locked or unlocked, or a capsule is opened early. */
  sessionVersion?: number;
  onClose: () => void;
  onOpenNotebook: (chatId: string) => void;
  onContinue: (chatId: string) => void;
  onOpenEntry: (chatId: string, entryId: string) => void;
  onNewEntry: () => void;
  onGenerateAi: () => void;
  onImport: () => void;
  onUpdatePrefs: (patch: Partial<DiaryPrefs>) => void;
}

const PostmarkArt = () => (
  <svg className="diary-postmark" width="64" height="40" viewBox="0 0 64 40" fill="none" stroke="currentColor" strokeWidth="1.1" aria-hidden="true">
    <circle cx="20" cy="20" r="15" />
    <circle cx="20" cy="20" r="11" strokeDasharray="2 2.4" />
    <path d="M36 12c4-3 8 3 12 0s8 3 12 0M36 20c4-3 8 3 12 0s8 3 12 0M36 28c4-3 8 3 12 0s8 3 12 0" strokeLinecap="round" />
  </svg>
);

export const DiaryShelfView: React.FC<DiaryShelfViewProps> = ({ notebooks, todayKey, prefs, sessionVersion = 0, onClose, onOpenNotebook, onContinue, onOpenEntry, onNewEntry, onGenerateAi, onImport, onUpdatePrefs }) => {
  const [query, setQuery] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const chatById = useMemo(() => new Map(notebooks.map(chat => [chat.id, chat])), [notebooks]);
  const totals = useMemo(() => notebooks.reduce((sum, chat) => sum + (chat.memoryBubbles?.length || 0), 0), [notebooks]);
  // Locked notebooks and still-sealed letters never appear in search or On This Day (D14, D15, D16).
  const results = useMemo<DiarySearchResult[]>(() => {
    if (!query.trim()) return [];
    return searchDiaryEntries(notebooks.filter(chat => !isNotebookLocked(chat)), query, todayKey, 80, { isBodyHidden: entry => isDiaryBodyHidden(entry, todayKey, prefs) })
      .sort((a, b) => (a.entry.startDate < b.entry.startDate ? 1 : a.entry.startDate > b.entry.startDate ? -1 : 0));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notebooks, query, todayKey, prefs.brokenSeals, sessionVersion]);
  const onThisDay = useMemo(
    () => findOnThisDayMemories(notebooks, todayKey, isNotebookLocked, { isBodyHidden: entry => isDiaryBodyHidden(entry, todayKey, prefs) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [notebooks, todayKey, prefs.brokenSeals, sessionVersion],
  );
  const searching = query.trim().length > 0;
  // Empty slots complete the last row so its plank spans the whole shelf. The grid has 2-5 columns by width;
  // each filler lists the column counts at which it is needed and CSS shows it only there.
  const fillers = useMemo(() => {
    const count = notebooks.length;
    const needed = (columns: number) => (columns - (count % columns)) % columns;
    const most = Math.max(...[2, 3, 4, 5].map(needed));
    return Array.from({ length: most }, (_, index) => [2, 3, 4, 5].filter(columns => index < needed(columns)).join(' '));
  }, [notebooks.length]);

  // ---- Motion (diaryMotion.ts) ------------------------------------------------------------------------
  const rootRef = useRef<HTMLDivElement>(null);
  const resultsRef = useRef<HTMLUListElement>(null);
  const seenResults = useRef(new Set<string>());
  const shelfShown = useRef(false);

  const openBook = (chatId: string) => {
    // The cover page (or the lock screen) grows this notebook out of its slot on the shelf.
    const items = [...(rootRef.current?.querySelectorAll<HTMLElement>('.diary-shelf-item[data-chat-id]') || [])];
    const item = items.find(element => element.dataset.chatId === chatId);
    rememberDiaryOrigin(chatId, item?.querySelector('.diary-shelf-book .diary-cover'));
    onOpenNotebook(chatId);
  };

  // Arrival: the heading, search and actions rise into place.
  useDiaryMotion(rootRef, (_reduced, root) => {
    const q = gsap.utils.selector(root);
    diaryReveal(q('.diary-topbar-title > *'), { y: 6, duration: 0.4 });
    diaryReveal(q('.diary-shelf-hero > *'), { y: 18, duration: 0.6, stagger: 0.08 });
    diaryReveal(q('.diary-search, .diary-shelf-settings-btn, .diary-shelf-actions > *'), { y: 12, delay: 0.12, stagger: 0.04, duration: 0.45 });
  });

  // The notebooks settle onto their planks, ribbons unfurl and today's postcards are dealt out. It replays,
  // quicker, when a search is cleared. A notebook that was just closed flies home into its own slot instead.
  useDiaryMotion(rootRef, (reduced, root) => {
    if (searching) return;
    const q = gsap.utils.selector(root);
    const delay = shelfShown.current ? 0 : 0.16;
    shelfShown.current = true;
    let returning: Element | null = null;
    for (const item of q('.diary-shelf-item[data-chat-id]') as HTMLElement[]) {
      const origin = takeDiaryOrigin(`shelf:${item.dataset.chatId}`);
      if (!origin) continue;
      returning = item.querySelector('.diary-shelf-book');
      diaryFlyFrom(item.querySelector('.diary-shelf-book .diary-cover'), origin, { duration: 0.6 });
      break;
    }
    const books = (q('.diary-shelf-book') as Element[]).filter(book => book !== returning).slice(0, ANIMATED_BOOKS);
    if (reduced) { diaryReveal([...q('.diary-onthisday'), ...books]); return; }
    diaryReveal(q('.diary-onthisday-title'), { y: 8, delay });
    diaryFrom(q('.diary-postcard'), { opacity: 0, y: 30, rotation: '-=3', duration: 0.65, delay: delay + 0.04, stagger: 0.09 });
    diaryFrom(q('.diary-postmark'), { opacity: 0, scale: 1.7, duration: 0.45, delay: delay + 0.42, stagger: 0.09, ease: 'back.out(2)' });
    diaryFrom(books, { opacity: 0, y: -18, rotation: -2.5, duration: 0.62, delay: delay + 0.06, stagger: Math.min(0.07, 0.42 / Math.max(1, books.length - 1)) });
    diaryFrom(q('.diary-shelf-ribbon span'), { scaleY: 0, duration: 0.5, delay: delay + 0.42, stagger: 0.06, ease: DIARY_EASE.settle });
  }, [searching]);

  // Search: pages that newly match flow in, while rows already on screen stay still as you type.
  useLayoutEffect(() => {
    const rows = resultsRef.current ? (Array.from(resultsRef.current.children) as HTMLElement[]) : [];
    const fresh = rows.filter(row => !seenResults.current.has(row.dataset.key || ''));
    seenResults.current = new Set(rows.map(row => row.dataset.key || ''));
    const tween = diaryReveal(fresh.slice(0, 10), { y: 10, duration: 0.28, stagger: 0.03, ease: DIARY_EASE.soft });
    return () => { tween?.revert(); };
  }, [results]);

  return (
    <div ref={rootRef} className="diary-shelf" data-diary-section="shelf">
      <DiaryTopbar
        backLabel="Close Diary Studio"
        onBack={onClose}
        title="Diary Shelf"
        subtitle={notebooks.length ? `${plural(notebooks.length, 'journal')} · ${plural(totals, 'entry', 'entries')}` : undefined}
      />
      <div className="diary-main">
        <div className="diary-shelf-scroll">
          <div className="diary-shelf-inner">
            <div className="diary-shelf-hero">
              <h2>Every conversation keeps a journal.</h2>
              <p>Take a notebook down to read it slowly, write a new page, or bring older memories home.</p>
            </div>
            <div className="diary-shelf-controls">
              <div className="diary-shelf-search-row">
                <label className="diary-search">
                  <Search size={18} aria-hidden="true" />
                  <input
                    type="search"
                    aria-label="Search all notebooks"
                    placeholder="Search pages, tags..."
                    value={query}
                    data-diary-escape="local"
                    onChange={event => setQuery(event.target.value)}
                    onKeyDown={event => { if (event.key === 'Escape' && query) { event.preventDefault(); setQuery(''); } }}
                  />
                  {query && (
                    <button type="button" className="diary-icon-btn" aria-label="Clear search" onClick={() => setQuery('')}>
                      <X size={18} aria-hidden="true" />
                    </button>
                  )}
                </label>
                <button type="button" className="diary-icon-btn diary-shelf-settings-btn" aria-label="Shelf settings" aria-expanded={settingsOpen} title="Shelf settings" onClick={() => setSettingsOpen(open => !open)}>
                  <SlidersHorizontal size={20} aria-hidden="true" />
                </button>
              </div>
              {/* Phones show these as three tiles; the Import tile keeps its file types as a caption at every width. */}
              <div className="diary-shelf-actions">
                <button type="button" className="diary-btn diary-btn-primary" onClick={onNewEntry} disabled={!notebooks.length}><Feather size={17} aria-hidden="true" />New Entry</button>
                <button type="button" className="diary-btn" onClick={onGenerateAi} disabled={!notebooks.length}><Sparkles size={17} aria-hidden="true" />Generate AI Diary</button>
                <button type="button" className="diary-btn" onClick={onImport} disabled={!notebooks.length} title="Import a .json or .zip diary file">
                  <Upload size={17} aria-hidden="true" />Import
                  <span className="diary-btn-sub" aria-hidden="true"><span className="diary-btn-paren">(</span>.json / .zip<span className="diary-btn-paren">)</span></span>
                </button>
              </div>
            </div>

            {searching ? (
              <section aria-label="Search results">
                <p className="diary-results-count" role="status">{results.length ? `${plural(results.length, 'page')} found` : ''}</p>
                {results.length ? (
                  <ul ref={resultsRef} className="diary-shelf-results">
                    {results.map(result => {
                      const chat = chatById.get(result.chatId);
                      if (!chat) return null;
                      const fieldLabel = FIELD_LABELS[result.field];
                      return (
                        <li key={`${result.chatId}-${result.entry.id}`} data-key={`${result.chatId}-${result.entry.id}`}>
                          <button type="button" className="diary-result diary-paper" onClick={() => onOpenEntry(result.chatId, result.entry.id)}>
                            <DiaryAvatar src={chat.avatar} name={chat.name} />
                            <span className="diary-result-text">
                              <span className="diary-result-title">
                                {result.field === 'title' ? <Marked text={result.entry.title} start={result.matchStart} length={result.matchLength} /> : <DiaryText text={result.entry.title} />}
                              </span>
                              <span className="diary-result-meta"><DiaryText text={`${chat.name} · ${formatDiaryEntryDate(result.entry, 'row')}${fieldLabel ? ` · ${fieldLabel}` : ''}`} /></span>
                              {result.field !== 'title' && <span className="diary-result-snippet"><Marked text={result.snippet} start={result.matchStart} length={result.matchLength} /></span>}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="diary-empty-state">No pages mention “<DiaryText text={query.trim()} />”. Try a name, a place or a month.</p>
                )}
              </section>
            ) : notebooks.length ? (
              <>
              {onThisDay.length > 0 && (
                <section className="diary-onthisday" aria-label="On This Day">
                  <h2 className="diary-onthisday-title">On This Day</h2>
                  <div className="diary-postcards">
                    {onThisDay.map(memory => {
                      const chat = chatById.get(memory.chatId);
                      if (!chat) return null;
                      const titleId = `diary-otd-${memory.chatId}-${memory.entry.id}`.replace(/[^a-zA-Z0-9_-]/g, '');
                      return (
                        <article key={`${memory.chatId}-${memory.entry.id}`} className="diary-postcard" aria-labelledby={titleId}>
                          <span className="diary-postcard-stamp" aria-hidden="true"><DiaryAvatar src={chat.avatar} name={chat.name} /></span>
                          <PostmarkArt />
                          <p className="diary-postcard-when">{memory.label}</p>
                          <h3 id={titleId}><DiaryText text={memory.entry.title} /></h3>
                          <p className="diary-postcard-snippet"><DiaryText text={getDiaryEntrySnippet(memory.entry, todayKey, 120, false)} /></p>
                          <p className="diary-postcard-from"><DiaryText text={`${chat.name} · ${formatDiaryEntryDate(memory.entry, 'row')}`} /></p>
                          <button type="button" className="diary-btn diary-btn-primary" aria-describedby={titleId} onClick={() => onOpenEntry(memory.chatId, memory.entry.id)}>Revisit Memory</button>
                        </article>
                      );
                    })}
                  </div>
                </section>
              )}
              <div className="diary-shelf-grid" role="list" aria-label="Notebooks">
                {notebooks.map(chat => (
                  <div key={chat.id} role="listitem" className="diary-shelf-item" data-chat-id={chat.id}>
                    <DiaryNotebookCoverCard
                      chat={chat}
                      variant="shelf"
                      todayKey={todayKey}
                      locked={isNotebookLocked(chat)}
                      onOpen={() => openBook(chat.id)}
                      onContinue={() => onContinue(chat.id)}
                    />
                  </div>
                ))}
                {fillers.map((columns, index) => (
                  <div key={`filler-${index}`} className="diary-shelf-item diary-shelf-filler" data-cols={columns} aria-hidden="true">
                    <div className="diary-shelf-slot" />
                  </div>
                ))}
              </div>
              </>
            ) : (
              <p className="diary-empty-state">No personas yet. Create one in Chats and their journal will be waiting here.</p>
            )}
          </div>
        </div>
        {settingsOpen && <DiaryShelfSettings prefs={prefs} onUpdatePrefs={onUpdatePrefs} onClose={() => setSettingsOpen(false)} />}
      </div>
    </div>
  );
};

const DiaryShelfSettings: React.FC<{ prefs: DiaryPrefs; onUpdatePrefs: (patch: Partial<DiaryPrefs>) => void; onClose: () => void }> = ({ prefs, onUpdatePrefs, onClose }) => {
  useDiaryLayer(true, onClose);
  return (
    <>
      <div className="diary-popover-catcher" onPointerDown={onClose} aria-hidden="true" />
      <div className="diary-popover diary-paper diary-shelf-settings" role="dialog" aria-label="Shelf settings" data-diary-modal="">
        <div className="diary-popover-head">
          <h3>Shelf settings</h3>
          <button type="button" className="diary-icon-btn" aria-label="Close shelf settings" onClick={onClose}><X size={18} aria-hidden="true" /></button>
        </div>
        <p className="diary-field-label">Default paper</p>
        <DiaryRadioGroup label="Default paper" options={paperOptions()} value={prefs.defaultTheme || DIARY_DEFAULT_THEME} onChange={theme => onUpdatePrefs({ defaultTheme: theme })} className="diary-swatches" optionClassName="diary-swatch" />
        <p className="diary-field-label diary-gap-top">Default font</p>
        <DiaryRadioGroup label="Default font" options={fontOptions()} value={prefs.defaultFont || DIARY_DEFAULT_FONT} onChange={font => onUpdatePrefs({ defaultFont: font })} className="diary-font-grid" optionClassName="diary-font-option" />
        <p className="diary-hint diary-gap-top">Notebooks open in this paper and font unless you choose another inside a notebook. Saved on this device.</p>
      </div>
    </>
  );
};

interface DiaryPersonaPickerProps {
  notebooks: Chat[];
  todayKey: string;
  ai: boolean;
  onPick: (chatId: string) => void;
  onClose: () => void;
}

/** "Which journal?" before writing from the Shelf. */
export const DiaryPersonaPicker: React.FC<DiaryPersonaPickerProps> = ({ notebooks, todayKey, ai, onPick, onClose }) => (
  <DiarySheet label="Choose a journal" heading={ai ? 'Whose day should AI write about?' : 'Which journal is this page for?'} onClose={onClose} closeLabel="Close journal picker">
    <ul className="diary-picker-list">
      {notebooks.map(chat => {
        const summary = summarizeNotebook(chat, todayKey);
        return (
          <li key={chat.id}>
            <button type="button" className="diary-picker-row" onClick={() => onPick(chat.id)}>
              <DiaryAvatar src={chat.avatar} name={chat.name} />
              <span>
                <strong><DiaryText text={getDiaryNotebookTitle(chat)} /></strong>
                <span className="diary-hint">{summary.entryCount ? `${plural(summary.entryCount, 'entry', 'entries')}${summary.spanLabel ? ` · ${summary.spanLabel}` : ''}` : 'No pages yet'}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  </DiarySheet>
);
