import React, { useState } from 'react';
import { ChevronDown, RotateCcw, SlidersHorizontal } from 'lucide-react';
import type { StoryGenerationOptions } from '../../types';
import {
  STORY_CADENCE_PRESETS,
  STORY_CUSTOM_VALUE,
  STORY_ENDING_PRESETS,
  STORY_GENRE_MOOD_PRESETS,
  STORY_LANGUAGE_PRESETS,
  STORY_LENGTH_PRESETS,
  STORY_OPENING_PRESETS,
  STORY_PACING_PRESETS,
  STORY_POV_PRESETS,
  STORY_TENSE_PRESETS,
  STORY_WRITING_STYLE_PRESETS,
  isPresetOption,
  type StoryPresetOption,
} from '../../utils/storyOptions';

interface StoryComboFieldProps {
  id: string;
  label: string;
  defaultLabel: string;
  value: string;
  presets: StoryPresetOption[];
  customPlaceholder: string;
  hint?: string;
  onChange: (value: string) => void;
}

const StoryComboField: React.FC<StoryComboFieldProps> = ({
  id,
  label,
  defaultLabel,
  value,
  presets,
  customPlaceholder,
  hint,
  onChange,
}) => {
  const matchesPreset = value ? isPresetOption(value, presets) : true;
  const [customOpen, setCustomOpen] = useState(Boolean(value && !matchesPreset));
  const selectValue = customOpen || (value && !matchesPreset) ? STORY_CUSTOM_VALUE : value;

  return (
    <div className="diary-story-field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        className="diary-select diary-story-select"
        value={selectValue}
        onChange={event => {
          const next = event.target.value;
          if (next === STORY_CUSTOM_VALUE) {
            setCustomOpen(true);
            if (matchesPreset) onChange('');
          } else {
            setCustomOpen(false);
            onChange(next);
          }
        }}
      >
        <option value="">{defaultLabel}</option>
        {presets.map(item => (
          <option key={item.value} value={item.value}>{item.label}</option>
        ))}
        <option value={STORY_CUSTOM_VALUE}>Custom…</option>
      </select>
      {selectValue === STORY_CUSTOM_VALUE && (
        <input
          type="text"
          id={`${id}-custom`}
          aria-label={`${label} (custom)`}
          className="diary-input diary-story-custom-input"
          value={value}
          maxLength={280}
          placeholder={customPlaceholder}
          onChange={event => onChange(event.target.value)}
        />
      )}
      {hint && <p className="diary-hint diary-story-field-hint">{hint}</p>}
    </div>
  );
};

interface DiaryStoryOptionsPanelProps {
  personaName: string;
  mode?: 'story' | 'diary';
  value: StoryGenerationOptions;
  onChange: (next: StoryGenerationOptions) => void;
}

type SectionKey = 'basics' | 'style' | 'craft' | 'background';

export const DiaryStoryOptionsPanel: React.FC<DiaryStoryOptionsPanelProps> = ({
  personaName,
  mode = 'story',
  value,
  onChange,
}) => {
  const isDiary = mode === 'diary';
  const [expanded, setExpanded] = useState(false);
  const [resetVersion, setResetVersion] = useState(0);
  const [openSections, setOpenSections] = useState<Record<SectionKey, boolean>>({
    basics: true,
    style: false,
    craft: false,
    background: false,
  });

  const activeKeys: Array<keyof StoryGenerationOptions> = isDiary
    ? ['language', 'length', 'writingStyle', 'genreMood', 'tense', 'openingHook', 'voiceCadence', 'background', 'focusNote']
    : ['language', 'length', 'pov', 'writingStyle', 'genreMood', 'tense', 'openingHook', 'pacing', 'endingTone', 'voiceCadence', 'background', 'focusNote'];
  const activeCount = activeKeys.filter(key => Boolean(value[key]?.trim())).length;

  const patch = (key: keyof StoryGenerationOptions, raw: string) => {
    const next = { ...value };
    if (raw) next[key] = raw;
    else delete next[key];
    onChange(next);
  };

  const toggleSection = (key: SectionKey) => {
    setOpenSections(current => ({ ...current, [key]: !current[key] }));
  };

  const countGroup = (keys: Array<keyof StoryGenerationOptions>) =>
    keys.filter(key => Boolean(value[key]?.trim())).length;

  const basicsCount = countGroup(isDiary ? ['language', 'length'] : ['language', 'length', 'pov']);
  const styleCount = countGroup(['writingStyle', 'genreMood', 'tense']);
  const craftCount = countGroup(isDiary ? ['openingHook', 'voiceCadence'] : ['openingHook', 'pacing', 'endingTone', 'voiceCadence']);
  const bgCount = countGroup(['background', 'focusNote']);
  const panelLabel = isDiary ? 'Entry options' : 'Story options';

  return (
    <div className="diary-story-options" data-expanded={expanded ? 'true' : 'false'}>
      <div className="diary-story-options-bar">
        <button
          type="button"
          className="diary-story-options-toggle"
          aria-expanded={expanded}
          aria-controls="diary-story-options-drawer"
          onClick={() => setExpanded(prev => !prev)}
        >
          <span className="diary-story-options-toggle-main">
            <SlidersHorizontal size={15} aria-hidden="true" />
            <span>{panelLabel}</span>
            <span className="diary-story-options-pill" data-active={activeCount > 0 ? 'true' : undefined}>
              {activeCount > 0 ? `${activeCount} active` : 'Optional'}
            </span>
          </span>
          <ChevronDown
            size={16}
            aria-hidden="true"
            className={`diary-story-chevron${expanded ? ' is-open' : ''}`}
          />
        </button>
        {activeCount > 0 && (
          <button
            type="button"
            className="diary-story-reset-btn"
            aria-label={isDiary ? 'Reset entry options' : 'Reset story options'}
            title={`Clear all ${panelLabel.toLowerCase()}`}
            onClick={() => {
              onChange({});
              setResetVersion(v => v + 1);
            }}
          >
            <RotateCcw size={13} aria-hidden="true" />
            <span>Reset</span>
          </button>
        )}
      </div>

      {!expanded && activeCount === 0 && (
        <p className="diary-hint diary-story-summary-hint">
          All off by default — uses {personaName}&apos;s natural {isDiary ? 'diary ' : ''}voice, language &amp; length.
        </p>
      )}

      {expanded && (
        <div id="diary-story-options-drawer" key={resetVersion} className="diary-story-drawer">
          {/* 1. Basics */}
          <div className="diary-story-group">
            <button
              type="button"
              className="diary-story-group-head"
              aria-expanded={openSections.basics}
              onClick={() => toggleSection('basics')}
            >
              <span>{isDiary ? 'Basics · Language & Length' : 'Basics · Language, Length & POV'}</span>
              <span className="diary-story-group-meta">
                {basicsCount > 0 && <span className="diary-story-group-count">{basicsCount}</span>}
                <ChevronDown size={15} aria-hidden="true" className={`diary-story-chevron${openSections.basics ? ' is-open' : ''}`} />
              </span>
            </button>
            {openSections.basics && (
              <div className="diary-story-group-body">
                <StoryComboField
                  id="diary-story-language"
                  label="Language"
                  defaultLabel={`Default (${personaName}'s language)`}
                  value={value.language || ''}
                  presets={STORY_LANGUAGE_PRESETS}
                  customPlaceholder="e.g. British English, Roman Urdu, casual Hinglish…"
                  onChange={next => patch('language', next)}
                />
                <StoryComboField
                  id="diary-story-length"
                  label="Length"
                  defaultLabel="Default (natural length)"
                  value={value.length || ''}
                  presets={STORY_LENGTH_PRESETS}
                  customPlaceholder="e.g. Exactly ~600 words, or 5 short scenes…"
                  onChange={next => patch('length', next)}
                />
                {!isDiary && (
                  <StoryComboField
                    id="diary-story-pov"
                    label="Perspective (POV)"
                    defaultLabel="Default (first-person persona)"
                    value={value.pov || ''}
                    presets={STORY_POV_PRESETS}
                    customPlaceholder="e.g. Dual perspective alternating between us…"
                    onChange={next => patch('pov', next)}
                  />
                )}
              </div>
            )}
          </div>

          {/* 2. Author Style & Literary Craft */}
          <div className="diary-story-group">
            <button
              type="button"
              className="diary-story-group-head"
              aria-expanded={openSections.style}
              onClick={() => toggleSection('style')}
            >
              <span>Writing Style &amp; Genre</span>
              <span className="diary-story-group-meta">
                {styleCount > 0 && <span className="diary-story-group-count">{styleCount}</span>}
                <ChevronDown size={15} aria-hidden="true" className={`diary-story-chevron${openSections.style ? ' is-open' : ''}`} />
              </span>
            </button>
            {openSections.style && (
              <div className="diary-story-group-body">
                <StoryComboField
                  id="diary-story-style"
                  label="Author / Writing style"
                  defaultLabel={`Default (${personaName}'s own style)`}
                  value={value.writingStyle || ''}
                  presets={STORY_WRITING_STYLE_PRESETS}
                  customPlaceholder="e.g. Gulzar, Oscar Wilde, Studio Ghibli warmth…"
                  hint={`${personaName} still remains the author — style only shapes prose craft & rhythm.`}
                  onChange={next => patch('writingStyle', next)}
                />
                <StoryComboField
                  id="diary-story-genre"
                  label="Genre / Mood"
                  defaultLabel="Default (matches source)"
                  value={value.genreMood || ''}
                  presets={STORY_GENRE_MOOD_PRESETS}
                  customPlaceholder="e.g. Rainy detective romance with dry humor…"
                  onChange={next => patch('genreMood', next)}
                />
                <StoryComboField
                  id="diary-story-tense"
                  label="Tense"
                  defaultLabel="Default (natural)"
                  value={value.tense || ''}
                  presets={STORY_TENSE_PRESETS}
                  customPlaceholder="e.g. Present tense for memories, past for frame…"
                  onChange={next => patch('tense', next)}
                />
              </div>
            )}
          </div>

          {/* 3. Niche Storycraft & Voice Book */}
          <div className="diary-story-group">
            <button
              type="button"
              className="diary-story-group-head"
              aria-expanded={openSections.craft}
              onClick={() => toggleSection('craft')}
            >
              <span>{isDiary ? 'Opening & Read-Aloud' : 'Storycraft & Read-Aloud'}</span>
              <span className="diary-story-group-meta">
                {craftCount > 0 && <span className="diary-story-group-count">{craftCount}</span>}
                <ChevronDown size={15} aria-hidden="true" className={`diary-story-chevron${openSections.craft ? ' is-open' : ''}`} />
              </span>
            </button>
            {openSections.craft && (
              <div className="diary-story-group-body">
                <StoryComboField
                  id="diary-story-opening"
                  label="Opening hook"
                  defaultLabel="Default (jump right in)"
                  value={value.openingHook || ''}
                  presets={STORY_OPENING_PRESETS}
                  customPlaceholder="e.g. Start with the clink of two teacups…"
                  onChange={next => patch('openingHook', next)}
                />
                {!isDiary && (
                  <StoryComboField
                    id="diary-story-pacing"
                    label="Pacing & dialogue"
                    defaultLabel="Default (balanced)"
                    value={value.pacing || ''}
                    presets={STORY_PACING_PRESETS}
                    customPlaceholder="e.g. Quiet slow start, lively banter in middle…"
                    onChange={next => patch('pacing', next)}
                  />
                )}
                {!isDiary && (
                  <StoryComboField
                    id="diary-story-ending"
                    label="Ending feel"
                    defaultLabel="Default (natural)"
                    value={value.endingTone || ''}
                    presets={STORY_ENDING_PRESETS}
                    customPlaceholder="e.g. End on the unopened letter on the desk…"
                    onChange={next => patch('endingTone', next)}
                  />
                )}
                <StoryComboField
                  id="diary-story-cadence"
                  label="Voice Book cadence"
                  defaultLabel="Default (natural narration)"
                  value={value.voiceCadence || ''}
                  presets={STORY_CADENCE_PRESETS}
                  customPlaceholder="e.g. Soft pauses like reading under a lamp…"
                  onChange={next => patch('voiceCadence', next)}
                />
              </div>
            )}
          </div>

          {/* 4. Background & Past Details */}
          <div className="diary-story-group">
            <button
              type="button"
              className="diary-story-group-head"
              aria-expanded={openSections.background}
              onClick={() => toggleSection('background')}
            >
              <span>Background &amp; Past Details</span>
              <span className="diary-story-group-meta">
                {bgCount > 0 && <span className="diary-story-group-count">{bgCount}</span>}
                <ChevronDown size={15} aria-hidden="true" className={`diary-story-chevron${openSections.background ? ' is-open' : ''}`} />
              </span>
            </button>
            {openSections.background && (
              <div className="diary-story-group-body diary-story-group-body-single">
                <div className="diary-story-field">
                  <label htmlFor="diary-story-background">Optional background, lore, or past memories</label>
                  <textarea
                    id="diary-story-background"
                    className="diary-textarea"
                    rows={3}
                    maxLength={4000}
                    value={value.background || ''}
                    placeholder="Add earlier context, inside jokes, setting details, or history you want woven in naturally…"
                    onChange={event => patch('background', event.target.value)}
                  />
                </div>
                <div className="diary-story-field">
                  <label htmlFor="diary-story-focus">Focus on / avoid (optional)</label>
                  <input
                    id="diary-story-focus"
                    type="text"
                    className="diary-input"
                    maxLength={600}
                    value={value.focusNote || ''}
                    placeholder="e.g. Focus on the walk home; skip spoilers about next week…"
                    onChange={event => patch('focusNote', event.target.value)}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
