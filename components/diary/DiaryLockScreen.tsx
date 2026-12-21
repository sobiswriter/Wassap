import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Delete, Lock } from 'lucide-react';
import type { Chat } from '../../types';
import { createDiaryLock, isValidDiaryPin, unlockNotebookSession, verifyDiaryPin, type DiaryNotebookLock } from '../../utils/diary';
import { triggerHaptic } from '../../utils/haptics';
import { DiaryText } from '../../utils/diaryMarkdown';
import { DiaryCoverArt } from './DiaryNotebookCoverCard';
import { DiarySheet } from './DiarySheet';
import { DiaryTopbar } from './DiaryTopbar';
import { DIARY_EASE, diaryFlyFrom, diaryFrom, diaryPop, diaryReveal, diaryShake, gsap, prefersReducedMotion, rememberDiaryOrigin, takeDiaryOrigin, useDiaryMotion } from './diaryMotion';

// D14: the PIN is a privacy curtain inside this app. The copy says so plainly; there is no reset flow.
const PRIVACY_NOTE = 'This PIN hides the notebook inside Wassap on this device. It is a privacy screen, not encryption.';
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

const digitsOnly = (value: string) => value.replace(/\D/g, '').slice(0, 8);

const PinDots: React.FC<{ length: number }> = ({ length }) => (
  <span className="diary-pin-dots" aria-hidden="true">
    {Array.from({ length: Math.max(4, length) }, (_, index) => <span key={index} data-filled={index < length ? 'true' : undefined} />)}
  </span>
);

const Keypad: React.FC<{ onDigit: (digit: string) => void; onBackspace: () => void; onSubmit: () => void; disabled?: boolean; submitLabel: string }> = ({ onDigit, onBackspace, onSubmit, disabled, submitLabel }) => (
  <div className="diary-keypad" role="group" aria-label="PIN keypad">
    {KEYS.map(key => <button key={key} type="button" className="diary-key" disabled={disabled} onClick={() => onDigit(key)}>{key}</button>)}
    <button type="button" className="diary-key diary-key-muted" aria-label="Delete last digit" disabled={disabled} onClick={onBackspace}><Delete size={20} aria-hidden="true" /></button>
    <button type="button" className="diary-key" disabled={disabled} onClick={() => onDigit('0')}>0</button>
    <button type="button" className="diary-key diary-key-go" disabled={disabled} onClick={onSubmit}>{submitLabel}</button>
  </div>
);

interface DiaryLockScreenProps {
  chat: Chat;
  todayKey: string;
  backLabel: string;
  backText?: string;
  onBack: () => void;
}

/** The brass clasp over a locked notebook's cover, with a numeric keypad. */
export const DiaryLockScreen: React.FC<DiaryLockScreenProps> = ({ chat, todayKey, backLabel, backText, onBack }) => {
  const lock = chat.diaryNotebookMeta?.lock;
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const [hintShown, setHintShown] = useState(false);
  const viewRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  // Arrival: the notebook comes down (out of its Shelf slot when it was tapped there), the brass clasp snaps
  // shut over it, light crosses the cloth and the keypad settles in from its centre.
  useDiaryMotion(viewRef, (reduced, root) => {
    const q = gsap.utils.selector(root);
    const cover = q('.diary-lock-cover .diary-cover')[0];
    const origin = takeDiaryOrigin(chat.id);
    if (reduced) { diaryReveal(q('.diary-lock-cover, .diary-lock-panel')); return; }
    diaryReveal(q('.diary-topbar-title > *'), { y: 6, duration: 0.4 });
    if (!diaryFlyFrom(cover, origin, { duration: 0.68 })) diaryFrom(cover, { opacity: 0, y: 28, scale: 0.96, duration: 0.62 });
    diaryFrom(q('.diary-clasp'), { opacity: 0, x: 36, duration: 0.5, delay: 0.38, ease: 'back.out(2.2)' });
    diaryFrom(q('.diary-clasp-plate'), { rotation: -28, duration: 0.6, delay: 0.46, ease: 'back.out(3)' });
    const band = q('.diary-lock-cover .diary-cover-sheen > span')[0];
    if (band) gsap.fromTo(band, { xPercent: 0, skewX: -16, opacity: 1 }, { xPercent: 340, duration: 1.1, delay: 0.62, ease: 'power2.inOut', clearProps: 'opacity,transform' });
    diaryFrom(q('.diary-lock-panel'), { opacity: 0, y: 30, duration: 0.6, delay: 0.1 });
    diaryReveal(q('.diary-lock-panel > h2, .diary-lock-panel > .diary-hint, .diary-lock-panel > .diary-field-label, .diary-pin-input, .diary-pin-dots'), { y: 10, delay: 0.22, stagger: 0.05 });
    diaryFrom(q('.diary-key'), { opacity: 0, scale: 0.84, duration: 0.42, delay: 0.3, ease: DIARY_EASE.settle, stagger: { grid: [4, 3], from: 'center', amount: 0.24 } });
    diaryReveal(q('.diary-lock-actions > *'), { y: 8, delay: 0.5 });
  }, [chat.id]);

  // Each new digit's dot pops as it fills.
  const shownLength = useRef(0);
  useLayoutEffect(() => {
    const grew = pin.length > shownLength.current;
    shownLength.current = pin.length;
    if (grew) diaryPop(viewRef.current?.querySelectorAll('.diary-pin-dots span')[pin.length - 1]);
  }, [pin.length]);

  /** The clasp unlatches and the panel steps back; resolves at once under reduced motion. */
  const playUnlock = () => new Promise<void>(resolve => {
    const root = viewRef.current;
    if (!root || prefersReducedMotion()) { resolve(); return; }
    const q = gsap.utils.selector(root);
    gsap.timeline({ defaults: { ease: DIARY_EASE.in }, onComplete: resolve })
      .to(q('.diary-clasp-plate'), { rotation: 90, duration: 0.22 })
      .to(q('.diary-clasp'), { x: 44, opacity: 0, duration: 0.3 }, 0.12)
      .to(q('.diary-lock-panel'), { opacity: 0, y: -12, duration: 0.28 }, 0.08)
      .to(q('.diary-lock-cover .diary-cover'), { scale: 1.03, duration: 0.32, ease: DIARY_EASE.soft }, 0.1);
  });

  const submit = async (value = pin) => {
    if (checking) return;
    if (!isValidDiaryPin(value)) { setError('Enter the 4 to 8 digit PIN.'); return; }
    setChecking(true);
    setError('');
    let ok = false;
    try { ok = await verifyDiaryPin(value, lock); } catch { ok = false; }
    if (!mounted.current) return;
    if (ok) {
      await playUnlock();
      if (!mounted.current) return;
      // The cover then glides on to the cover page from exactly here.
      rememberDiaryOrigin(chat.id, viewRef.current?.querySelector('.diary-lock-cover .diary-cover'));
      unlockNotebookSession(chat.id);
      return;
    }
    setChecking(false);
    triggerHaptic('delete');
    diaryShake(panelRef.current);
    setPin('');
    setError("That PIN doesn't open this notebook.");
    inputRef.current?.focus({ preventScroll: true });
  };

  return (
    <div ref={viewRef} className="diary-lock-view" data-diary-lock="">
      <DiaryTopbar backLabel={backLabel} backText={backText} onBack={onBack} title={chat.diaryNotebookMeta?.coverTitle?.trim() || `${chat.name}'s Journal`} subtitle="Locked" />
      <div className="diary-lock-scroll">
        <div className="diary-lock-layout">
          <div className="diary-lock-cover">
            <DiaryCoverArt chat={chat} todayKey={todayKey} size="lg" locked />
            <span className="diary-clasp" aria-hidden="true"><span className="diary-clasp-plate"><Lock size={18} /></span></span>
          </div>
          <form
            ref={panelRef}
            className="diary-lock-panel diary-paper"
            onSubmit={event => { event.preventDefault(); void submit(); }}
          >
            <h2>This notebook is locked</h2>
            <p className="diary-hint">{PRIVACY_NOTE}</p>
            <label className="diary-field-label" htmlFor="diary-lock-pin">Notebook PIN</label>
            <input
              id="diary-lock-pin"
              ref={inputRef}
              className="diary-input diary-pin-input"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              pattern="[0-9]*"
              maxLength={8}
              value={pin}
              aria-describedby={error ? 'diary-lock-error' : undefined}
              onChange={event => { setPin(digitsOnly(event.target.value)); setError(''); }}
            />
            <PinDots length={pin.length} />
            {error && <p id="diary-lock-error" className="diary-error" role="alert">{error}</p>}
            <Keypad
              disabled={checking}
              submitLabel="OK"
              onDigit={digit => { setPin(current => digitsOnly(current + digit)); setError(''); }}
              onBackspace={() => setPin(current => current.slice(0, -1))}
              onSubmit={() => void submit()}
            />
            <div className="diary-lock-actions">
              <button type="button" className="diary-btn" onClick={() => setHintShown(shown => !shown)} aria-expanded={hintShown}>Show hint</button>
              <button type="submit" className="diary-btn diary-btn-primary" disabled={checking}>{checking ? 'Checking…' : 'Unlock'}</button>
            </div>
            {hintShown && (
              <p className="diary-lock-hint" role="status">
                {lock?.hint?.trim() ? <>Hint: <DiaryText text={lock.hint.trim()} /></> : 'No hint was saved for this notebook.'}
              </p>
            )}
          </form>
        </div>
      </div>
    </div>
  );
};

interface DiaryLockSheetProps {
  chat: Chat;
  mode: 'setup' | 'remove';
  /** A new lock, or null to remove it. Returns false when saving failed. */
  onSave: (lock: DiaryNotebookLock | null) => boolean;
  onClose: () => void;
}

/** Set a PIN (with an optional hint), or remove the lock with the current PIN. */
export const DiaryLockSheet: React.FC<DiaryLockSheetProps> = ({ chat, mode, onSave, onClose }) => {
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [hint, setHint] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (busy) return;
    setError('');
    if (!isValidDiaryPin(pin)) { setError('A notebook PIN is 4 to 8 digits.'); return; }
    setBusy(true);
    try {
      if (mode === 'remove') {
        if (!(await verifyDiaryPin(pin, chat.diaryNotebookMeta?.lock))) {
          triggerHaptic('delete');
          setError("That PIN doesn't open this notebook.");
          setPin('');
          return;
        }
        if (!onSave(null)) setError("Couldn't remove the lock. Your device storage may be full.");
        return;
      }
      if (confirm !== pin) { setError("The two PINs don't match."); return; }
      if (hint.trim() && hint.replace(/\D/g, '').includes(pin)) { setError("Keep the PIN itself out of the hint."); return; }
      const lock = await createDiaryLock(pin, hint);
      if (!onSave(lock)) setError("Couldn't save the lock. Your device storage may be full.");
    } catch {
      setError('This browser cannot lock notebooks (secure hashing is unavailable).');
    } finally {
      setBusy(false);
    }
  };

  const pinField = (id: string, label: string, value: string, set: (value: string) => void) => (
    <div className="diary-field">
      <label htmlFor={id}>{label}</label>
      <input id={id} className="diary-input diary-pin-input" type="password" inputMode="numeric" autoComplete="new-password" pattern="[0-9]*" maxLength={8} value={value} onChange={event => { set(digitsOnly(event.target.value)); setError(''); }} />
    </div>
  );

  return (
    <DiarySheet
      label={mode === 'setup' ? 'Lock notebook' : 'Remove lock'}
      closeLabel="Close lock settings"
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="diary-btn" onClick={onClose}>Cancel</button>
          <button type="button" className="diary-btn diary-btn-primary" onClick={() => void save()} disabled={busy}>{mode === 'setup' ? 'Lock notebook' : 'Remove lock'}</button>
        </>
      )}
    >
      <form onSubmit={event => { event.preventDefault(); void save(); }}>
        <p className="diary-hint diary-lock-copy">{PRIVACY_NOTE} Anyone with your device's browser storage or a persona backup can still read the pages. There is no reset, so choose a hint you will understand.</p>
        {mode === 'setup' ? (
          <>
            {pinField('diary-lock-set', 'Set PIN', pin, setPin)}
            {pinField('diary-lock-confirm', 'Confirm PIN', confirm, setConfirm)}
            <div className="diary-field">
              <label htmlFor="diary-lock-hint">PIN hint</label>
              <input id="diary-lock-hint" className="diary-input" value={hint} maxLength={80} placeholder="Optional, for example: the night of the rooftop" onChange={event => setHint(event.target.value)} />
            </div>
          </>
        ) : (
          pinField('diary-lock-current', 'Notebook PIN', pin, setPin)
        )}
        {error && <p className="diary-error" role="alert">{error}</p>}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </DiarySheet>
  );
};
