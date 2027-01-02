import React, { useState } from 'react';
import {
  Wand2,
  UserCheck,
  Image as ImageIcon,
  Upload,
  Camera,
  X,
  Loader2,
  Sparkles,
  Check,
  Paperclip,
  MessageSquareText,
} from 'lucide-react';
import {
  AI_EDIT_COLORS,
  AI_EDIT_MAX_EXTRA_REFS,
  AI_EDIT_QUICK_CHIPS,
  AI_EDIT_REF_ROLES,
  type AiEditAnnotation,
  type AiEditRefRole,
  type AiEditReference,
} from '../../utils/aiPhotoEditor';

export type AiSubTab = 'prompt' | 'fixes' | 'refs';

interface AiEditInspectorProps {
  /** 'mobile' uses crisp Prompt | Fixes | Refs sub-tabs to avoid vertical scroll clutter; 'desktop' renders a sleek stacked Luminar card. */
  variant: 'mobile' | 'desktop';
  instruction: string;
  onInstructionChange: (val: string) => void;
  annotations: AiEditAnnotation[];
  onPinLabelChange: (id: string, label: string) => void;
  references: AiEditReference[];
  onAddPersonaRef?: () => void;
  personaName?: string;
  hasGallery: boolean;
  onOpenRefPicker: () => void;
  onTriggerRefUpload: () => void;
  onOpenRefCamera: () => void;
  onChangeRefRole: (id: string, role: AiEditRefRole) => void;
  onChangeRefNote: (id: string, note: string) => void;
  onRemoveRef: (id: string) => void;
  generating: boolean;
  error: string;
  aspectLabel: string;
  onApply: () => void;
  onClearError: () => void;
}

export const AiEditInspector: React.FC<AiEditInspectorProps> = ({
  variant,
  instruction,
  onInstructionChange,
  annotations,
  onPinLabelChange,
  references,
  onAddPersonaRef,
  personaName,
  hasGallery,
  onOpenRefPicker,
  onTriggerRefUpload,
  onOpenRefCamera,
  onChangeRefRole,
  onChangeRefNote,
  onRemoveRef,
  generating,
  error,
  aspectLabel,
  onApply,
  onClearError,
}) => {
  const [subTab, setSubTab] = useState<AiSubTab>('prompt');
  const pins = annotations.filter((a) => a.kind === 'pin');
  const markCount = annotations.length;
  const hasRoom = references.length < AI_EDIT_MAX_EXTRA_REFS;

  const appendChip = (prompt: string) => {
    onClearError();
    onInstructionChange(instruction.trim() ? `${instruction.trim()} ${prompt}` : prompt);
  };

  const renderQuickChips = (grid = false) => (
    <div className={grid ? 'grid grid-cols-2 gap-1.5' : 'flex flex-wrap gap-1.5'}>
      {AI_EDIT_QUICK_CHIPS.map((chip) => {
        const applied = instruction.includes(chip.prompt);
        return (
          <button
            key={chip.id}
            type="button"
            onClick={() => appendChip(chip.prompt)}
            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer inline-flex items-center gap-1 min-w-0 ${
              applied
                ? 'border-[#00a884]/60 bg-[#00a884]/15 text-[#34d399]'
                : 'border-white/[0.08] bg-white/[0.04] text-[#dce2e6] hover:border-white/20 hover:bg-white/[0.07]'
            }`}
          >
            {applied ? <Check size={11} className="shrink-0" /> : <Sparkles size={10} className="shrink-0 text-[#21c063]" />}
            <span className="truncate">{chip.label}</span>
          </button>
        );
      })}
    </div>
  );

  const renderPromptArea = (rows: number) => (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={`ai-edit-prompt-${variant}`} className="text-[11px] font-medium text-[#b8c1c7] uppercase tracking-wider">
          Instruction
        </label>
        <div className="flex items-center gap-1.5">
          {markCount > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-[#00a884]/18 text-[#34d399] text-[10px] font-semibold tabular-nums">
              {markCount} mark{markCount === 1 ? '' : 's'}
            </span>
          )}
          <span className="px-1.5 py-0.5 rounded bg-white/[0.07] text-[#9aa5ac] text-[10px] font-medium tabular-nums">
            {aspectLabel}
          </span>
        </div>
      </div>

      <textarea
        id={`ai-edit-prompt-${variant}`}
        rows={rows}
        maxLength={1000}
        value={instruction}
        onChange={(e) => {
          onClearError();
          onInstructionChange(e.target.value);
        }}
        placeholder="Describe what to change… e.g. Fix fingers in the coral circle, remove extra cup, match likeness to #3."
        className="w-full rounded-xl border border-white/[0.1] bg-[#0e1214] px-3 py-2 text-[12.5px] leading-relaxed text-[#eef2f5] placeholder:text-[#667178] outline-none focus:border-[#00a884] focus:ring-1 focus:ring-[#00a884]/40 resize-none"
      />

      {pins.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[10px] font-medium text-[#8a949b] uppercase tracking-wider">Pin labels</p>
          {pins.map((pin) => {
            const hex = AI_EDIT_COLORS.find((c) => c.id === pin.color)?.stroke || '#ff4d6d';
            return (
              <div key={pin.id} className="flex items-center gap-2">
                <span
                  className="w-5 h-5 rounded-full text-white text-[10px] font-bold flex items-center justify-center shrink-0 ring-1 ring-white/40"
                  style={{ backgroundColor: hex }}
                >
                  {pin.pinNumber || 1}
                </span>
                <input
                  type="text"
                  maxLength={80}
                  value={pin.label || ''}
                  onChange={(e) => onPinLabelChange(pin.id, e.target.value)}
                  placeholder={`Pin #${pin.pinNumber || 1} note (e.g. fix sleeve)`}
                  className="flex-1 min-w-0 rounded-lg border border-white/[0.1] bg-[#0e1214] px-2.5 py-1.5 text-[11.5px] text-[#eef2f5] placeholder:text-[#667178] outline-none focus:border-[#00a884]"
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  const renderReferences = () => (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-[#b8c1c7] uppercase tracking-wider">
          References ({references.length}/{AI_EDIT_MAX_EXTRA_REFS})
        </span>
        <span className="text-[10px] text-[#78838a] tabular-nums">
          [1] Base{markCount > 0 ? ' · [2] Guide' : ''}
        </span>
      </div>

      {hasRoom && (
        <div className="grid grid-cols-2 gap-1.5">
          {onAddPersonaRef && (
            <button
              type="button"
              onClick={onAddPersonaRef}
              className="px-2.5 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] hover:bg-white/[0.08] hover:border-[#00a884]/50 text-[11px] font-medium text-[#e4e9ec] inline-flex items-center justify-center gap-1.5 cursor-pointer min-w-0"
            >
              <UserCheck size={13} className="text-[#21c063] shrink-0" />
              <span className="truncate">{personaName || 'Persona'} Face</span>
            </button>
          )}
          {hasGallery && (
            <button
              type="button"
              onClick={onOpenRefPicker}
              className="px-2.5 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] hover:bg-white/[0.08] hover:border-[#00a884]/50 text-[11px] font-medium text-[#e4e9ec] inline-flex items-center justify-center gap-1.5 cursor-pointer min-w-0"
            >
              <ImageIcon size={13} className="text-[#21c063] shrink-0" />
              <span className="truncate">Output / Studio</span>
            </button>
          )}
          <button
            type="button"
            onClick={onTriggerRefUpload}
            className="px-2.5 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] hover:bg-white/[0.08] hover:border-white/20 text-[11px] font-medium text-[#e4e9ec] inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Upload size={13} className="shrink-0" />
            Attach
          </button>
          <button
            type="button"
            onClick={onOpenRefCamera}
            aria-label="Capture reference photo"
            className="px-2.5 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] hover:bg-white/[0.08] hover:border-white/20 text-[11px] font-medium text-[#e4e9ec] inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Camera size={13} className="shrink-0" />
            Camera
          </button>
        </div>
      )}

      {references.length === 0 ? (
        <p className="text-[11px] text-[#6d787f] leading-snug">
          Optional: attach a face lock, outfit photo, prior curated output, or object reference.
        </p>
      ) : (
        <div className="space-y-1.5">
          {references.map((ref, idx) => {
            const imgNum = (markCount > 0 ? 3 : 2) + idx;
            return (
              <div
                key={ref.id}
                className="flex items-start gap-2 p-2 rounded-xl border border-white/[0.08] bg-[#0e1214]"
              >
                <div className="relative w-11 h-11 rounded-lg overflow-hidden shrink-0 bg-black/40 ring-1 ring-white/10">
                  <img src={ref.dataUrl} alt={ref.label || `Reference ${imgNum}`} className="w-full h-full object-cover" />
                  <span className="absolute top-0.5 left-0.5 px-1 rounded bg-black/80 text-white text-[8.5px] font-bold tabular-nums">
                    #{imgNum}
                  </span>
                </div>
                <div className="flex-1 min-w-0 space-y-1.5">
                  <div className="flex items-center gap-1">
                    <select
                      aria-label={`Role for reference ${imgNum}`}
                      value={ref.role}
                      onChange={(e) => onChangeRefRole(ref.id, e.target.value as AiEditRefRole)}
                      className="flex-1 min-w-0 rounded-md border border-white/[0.1] bg-[#192024] px-2 py-1 text-[11px] font-medium text-[#eef2f5] outline-none focus:border-[#00a884]"
                      style={{ colorScheme: 'dark' }}
                    >
                      {AI_EDIT_REF_ROLES.map((r) => (
                        <option key={r.id} value={r.id}>{r.label}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      aria-label={`Remove reference ${imgNum}`}
                      onClick={() => onRemoveRef(ref.id)}
                      className="w-7 h-7 rounded-md text-[#859096] hover:text-rose-400 hover:bg-rose-500/10 flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <X size={13} />
                    </button>
                  </div>
                  <input
                    type="text"
                    maxLength={80}
                    value={ref.note || ''}
                    onChange={(e) => onChangeRefNote(ref.id, e.target.value)}
                    placeholder="Note (e.g. copy this jacket)"
                    className="w-full rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-1 text-[11px] text-[#e4e9ec] placeholder:text-[#667178] outline-none focus:border-[#00a884]"
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  const renderApplyButton = () => (
    <div className="space-y-1.5">
      {error && (
        <p role="alert" className="text-[11px] text-rose-400 leading-snug">
          {error}
        </p>
      )}
      <button
        type="button"
        disabled={generating}
        onClick={onApply}
        className="w-full py-2.5 px-3 rounded-xl bg-[#00a884] hover:bg-[#00b890] active:scale-[0.99] disabled:opacity-60 text-[#041410] text-[12.5px] font-bold tracking-tight flex items-center justify-center gap-1.5 shadow-[0_6px_20px_-6px_rgba(0,168,132,0.75)] transition-all cursor-pointer"
      >
        {generating ? (
          <>
            <Loader2 size={14} className="animate-spin" />
            Editing photo…
          </>
        ) : (
          <>
            <Wand2 size={14} />
            <span>
              Apply AI Edit{markCount > 0 ? ` · ${markCount} mark${markCount === 1 ? '' : 's'}` : ''}
            </span>
          </>
        )}
      </button>
    </div>
  );

  if (variant === 'desktop') {
    return (
      <div data-ai-edit-panel="true" className="space-y-3.5">
        {renderPromptArea(3)}
        <div className="space-y-1.5">
          <span className="text-[11px] font-medium text-[#b8c1c7] uppercase tracking-wider">Quick fixes</span>
          {renderQuickChips(false)}
        </div>
        <div className="h-[1px] bg-white/[0.07]" />
        {renderReferences()}
        <div className="pt-1">{renderApplyButton()}</div>
      </div>
    );
  }

  // Mobile sleek sub-tabbed layout: keeps drawer compact so the photo stage stays HUGE and never cramped!
  return (
    <div data-ai-edit-panel="true" className="flex flex-col h-full min-h-0">
      <div className="flex items-center gap-1 p-1 mb-2 rounded-xl bg-[#0c1012] border border-white/[0.07] shrink-0">
        {([
          { id: 'prompt', label: 'Prompt', icon: MessageSquareText },
          { id: 'fixes', label: 'Quick Fix', icon: Sparkles },
          { id: 'refs', label: `Refs${references.length ? ` (${references.length})` : ''}`, icon: Paperclip },
        ] as Array<{ id: AiSubTab; label: string; icon: any }>).map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-semibold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                active ? 'bg-[#20272b] text-white shadow-sm' : 'text-[#849096] hover:text-[#cbd3d8]'
              }`}
            >
              <Icon size={12} className={active ? 'text-[#21c063]' : ''} />
              {t.label}
            </button>
          );
        })}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto pr-0.5 pb-1.5 space-y-2">
        {subTab === 'prompt' && renderPromptArea(2)}
        {subTab === 'fixes' && (
          <div className="space-y-2">
            <p className="text-[11px] text-[#8a949b]">Tap any preset instruction to add it to your edit:</p>
            {renderQuickChips(true)}
          </div>
        )}
        {subTab === 'refs' && renderReferences()}
      </div>

      <div className="pt-2 border-t border-white/[0.07] shrink-0">
        {renderApplyButton()}
      </div>
    </div>
  );
};
