import React, { useRef } from 'react';
import { X } from 'lucide-react';
import type { DiaryFontPreset, DiaryStationeryThemeId } from '../../types';
import { DIARY_FONTS, DIARY_FONT_ORDER, DIARY_THEMES, DIARY_THEME_ORDER, type DiaryTextSize } from '../../utils/diaryThemeTokens';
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
        <p className="diary-hint diary-gap-top">Paper, font and sound are saved with this notebook. Text size is saved on this device.</p>
      </div>
    </>
  );
};
