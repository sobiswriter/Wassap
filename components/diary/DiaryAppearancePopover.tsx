import React, { useRef } from 'react';
import { FileAudio, Music, Pause, Play, Trash2, Upload, Volume2, X } from 'lucide-react';
import type { DiaryFontPreset, DiaryStationeryThemeId } from '../../types';
import { DIARY_FONTS, DIARY_FONT_ORDER, DIARY_THEMES, DIARY_THEME_ORDER, type DiaryTextSize } from '../../utils/diaryThemeTokens';
import {
  DIARY_AMBIENCE_TRACKS,
  LOCAL_AUDIO_ACCEPT,
  formatAudioFileSize,
  removeDiaryCustomAudio,
  setDiaryAmbienceTrack,
  setDiaryAmbienceVolume,
  setDiaryCustomAudioFile,
  toggleDiaryAmbiencePreview,
  useDiaryAmbience,
} from '../../utils/diaryAmbience';
import { useDiaryLayer } from './diaryLayers';

interface RadioOption<T extends string> {
  value: T;
  label: string;
  render?: (checked: boolean) => React.ReactNode;
}

interface DiaryRadioGroupProps<T extends string> {
  label: string;
  options: RadioOption<T>[];
  value: T | null;
  onChange: (value: T) => void;
  className?: string;
  optionClassName?: string;
}

/** WAI-ARIA radio group with roving focus (arrow keys move and select). */
export function DiaryRadioGroup<T extends string>({ label, options, value, onChange, className, optionClassName }: DiaryRadioGroupProps<T>) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const selected = Math.max(0, options.findIndex(option => option.value === value));
  const onKeyDown = (event: React.KeyboardEvent) => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const current = refs.current.findIndex(element => element === document.activeElement);
    const next = ((current === -1 ? selected : current) + step + options.length) % options.length;
    refs.current[next]?.focus();
    onChange(options[next].value);
  };
  return (
    <div role="radiogroup" aria-label={label} className={className} onKeyDown={onKeyDown}>
      {options.map((option, index) => {
        const checked = option.value === value;
        return (
          <button
            key={option.value}
            ref={element => { refs.current[index] = element; }}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={option.render ? option.label : undefined}
            tabIndex={index === selected ? 0 : -1}
            className={optionClassName || 'diary-chip'}
            onClick={() => onChange(option.value)}
          >
            {option.render ? option.render(checked) : option.label}
          </button>
        );
      })}
    </div>
  );
}

export const paperOptions = (): RadioOption<DiaryStationeryThemeId>[] => DIARY_THEME_ORDER.map(id => ({
  value: id,
  label: DIARY_THEMES[id].label,
  render: () => (
    <>
      <span className={`diary-swatch-paper diary-paper diary-theme-${id}`} />
      <span className="diary-swatch-ink" style={{ color: DIARY_THEMES[id].ink }} />
      <span className="diary-swatch-label" style={{ color: DIARY_THEMES[id].ink }}>{DIARY_THEMES[id].label}</span>
    </>
  ),
}));

export const fontOptions = (): RadioOption<DiaryFontPreset>[] => DIARY_FONT_ORDER.map(id => ({
  value: id,
  label: DIARY_FONTS[id].label,
  render: () => (
    <>
      <span className="diary-font-sample" style={{ fontFamily: DIARY_FONTS[id].stack }}>Aa</span>
      <span className="diary-font-name">{DIARY_FONTS[id].label}</span>
    </>
  ),
}));

interface DiaryAppearancePopoverProps {
  theme: DiaryStationeryThemeId;
  font: DiaryFontPreset;
  textSize: DiaryTextSize;
  /** The visible entry carries its own paper or font. */
  entryOverride: boolean;
  onTheme: (theme: DiaryStationeryThemeId) => void;
  onFont: (font: DiaryFontPreset) => void;
  onTextSize: (size: DiaryTextSize) => void;
  onUseNotebookPaper: () => void;
  /** Optional paper-turn rustle (saved with the notebook, off by default). */
  paperSound?: boolean;
  onPaperSound?: (on: boolean) => void;
  onClose: () => void;
}

export const DiaryAppearancePopover: React.FC<DiaryAppearancePopoverProps> = ({ theme, font, textSize, entryOverride, onTheme, onFont, onTextSize, onUseNotebookPaper, paperSound = false, onPaperSound, onClose }) => {
  useDiaryLayer(true, onClose);
  const ambience = useDiaryAmbience();
  const localAudioInputRef = useRef<HTMLInputElement>(null);
  const handleLocalAudioPick = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) void setDiaryCustomAudioFile(file);
  };
  return (
    <>
      <div className="diary-popover-catcher" onPointerDown={onClose} aria-hidden="true" />
      <div className="diary-popover diary-paper diary-appearance" role="dialog" aria-label="Appearance">
        <div className="diary-popover-head">
          <h3>Appearance</h3>
          <button type="button" className="diary-icon-btn" aria-label="Close appearance" onClick={onClose}><X size={18} aria-hidden="true" /></button>
        </div>
        {entryOverride && (
          <div className="diary-banner diary-appearance-note">
            <span>This entry uses its own paper.</span>
            <button type="button" className="diary-btn" onClick={onUseNotebookPaper}>Use notebook paper</button>
          </div>
        )}
        <p className="diary-field-label">Paper</p>
        <DiaryRadioGroup label="Paper" options={paperOptions()} value={theme} onChange={onTheme} className="diary-swatches" optionClassName="diary-swatch" />
        <p className="diary-field-label diary-gap-top">Font</p>
        <DiaryRadioGroup label="Font" options={fontOptions()} value={font} onChange={onFont} className="diary-font-grid" optionClassName="diary-font-option" />
        <p className="diary-field-label diary-gap-top">Text size</p>
        <DiaryRadioGroup<DiaryTextSize>
          label="Text size"
          options={[{ value: 'S', label: 'S' }, { value: 'M', label: 'M' }, { value: 'L', label: 'L' }]}
          value={textSize}
          onChange={onTextSize}
          className="diary-segmented"
        />
        {onPaperSound && (
          <button type="button" role="switch" aria-checked={paperSound} aria-label="Paper sound" className="diary-switch diary-gap-top" onClick={() => onPaperSound(!paperSound)}>
            <span className="diary-switch-track" aria-hidden="true"><span className="diary-switch-knob" /></span>
            <span>Paper sound <span className="diary-switch-sub">A soft rustle when a page turns</span></span>
          </button>
        )}
        <div className="diary-ambience-box" role="region" aria-label="Background music">
          <div className="diary-ambience-head">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Music size={15} aria-hidden="true" />
              Background music
            </span>
            {ambience.track !== 'off' && (
              <button
                type="button"
                className="diary-chip"
                style={{ minHeight: 30, fontSize: 12, padding: '0 10px' }}
                disabled={ambience.customBusy}
                aria-label={ambience.previewing ? 'Stop background music preview' : 'Preview background music'}
                onClick={toggleDiaryAmbiencePreview}
              >
                {ambience.previewing ? <Pause size={12} aria-hidden="true" /> : <Play size={12} aria-hidden="true" />}
                {ambience.previewing ? 'Stop' : 'Preview'}
              </button>
            )}
          </div>
          <div className="diary-ambience-chips" role="radiogroup" aria-label="Background music track">
            {DIARY_AMBIENCE_TRACKS.map(item => (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={ambience.track === item.id}
                title={item.desc}
                className="diary-chip"
                style={{ minHeight: 32, fontSize: 12, padding: '0 10px' }}
                onClick={() => setDiaryAmbienceTrack(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="diary-ambience-local">
            <input
              ref={localAudioInputRef}
              type="file"
              accept={LOCAL_AUDIO_ACCEPT}
              aria-label="Choose local MP3 audio file"
              style={{ display: 'none' }}
              onChange={handleLocalAudioPick}
            />
            {ambience.customTrack ? (
              <div className="diary-ambience-local-card" data-selected={ambience.track === 'custom' ? 'true' : undefined}>
                <button
                  type="button"
                  aria-pressed={ambience.track === 'custom'}
                  className="diary-ambience-local-pick"
                  title={ambience.customTrack.name}
                  onClick={() => setDiaryAmbienceTrack('custom')}
                >
                  <FileAudio size={14} aria-hidden="true" />
                  <span className="diary-ambience-local-name">{ambience.customTrack.name}</span>
                  <span className="diary-ambience-local-meta">{formatAudioFileSize(ambience.customTrack.size)}</span>
                </button>
                <div className="diary-ambience-local-actions">
                  <button
                    type="button"
                    className="diary-icon-btn"
                    style={{ width: 28, height: 28 }}
                    aria-label="Replace local audio"
                    title="Replace local audio"
                    disabled={ambience.customBusy}
                    onClick={() => localAudioInputRef.current?.click()}
                  >
                    <Upload size={13} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="diary-icon-btn"
                    style={{ width: 28, height: 28 }}
                    aria-label="Remove local audio"
                    title="Remove local audio"
                    disabled={ambience.customBusy}
                    onClick={() => { void removeDiaryCustomAudio(); }}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="diary-ambience-local-add"
                disabled={ambience.customBusy}
                onClick={() => localAudioInputRef.current?.click()}
              >
                <Upload size={13} aria-hidden="true" />
                <span>{ambience.customBusy ? 'Saving local audio…' : 'Use your own MP3 (optional)'}</span>
              </button>
            )}
            {ambience.customError && (
              <p className="diary-ambience-error" role="alert">{ambience.customError}</p>
            )}
          </div>
          {ambience.track !== 'off' && (
            <label className="diary-ambience-vol">
              <Volume2 size={14} aria-hidden="true" />
              <input
                type="range"
                aria-label="Background music volume"
                min={0}
                max={0.6}
                step={0.02}
                value={ambience.volume}
                onChange={event => setDiaryAmbienceVolume(Number(event.target.value))}
              />
              <span style={{ minWidth: 32, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                {Math.round((ambience.volume / 0.6) * 100)}%
              </span>
            </label>
          )}
          <p className="diary-hint">Plays softly alongside Voice Book · off by default · local files stay privately on this device (never inside exported diaries).</p>
        </div>
        <p className="diary-hint diary-gap-top">Paper, font and sound are saved with this notebook. Text size and music are saved on this device.</p>
      </div>
    </>
  );
};
