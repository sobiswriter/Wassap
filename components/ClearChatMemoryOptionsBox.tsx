import React from 'react';
import { AlertTriangle } from 'lucide-react';
import type { Chat, ClearChatMemoryOptions } from '../types';

interface ClearChatMemoryOptionsBoxProps {
  chat: Chat;
  options: ClearChatMemoryOptions;
  onChange: (next: ClearChatMemoryOptions) => void;
}

/**
 * Shared opt-in deletion guard displayed inside Persona Reset / Clear Chat confirmation modals.
 * All three memory tiers stay unchecked (preserved) by default and carry explicit disclaimers.
 */
export const ClearChatMemoryOptionsBox: React.FC<ClearChatMemoryOptionsBoxProps> = ({
  chat,
  options,
  onChange,
}) => {
  const hasActiveMemory = Boolean(
    chat.sessionMemory &&
    (chat.sessionMemory.currentLocation ||
      chat.sessionMemory.currentCompany ||
      (chat.sessionMemory.todayTimeline?.length || 0) > 0 ||
      chat.sessionMemory.activeMemoryDoc ||
      chat.sessionMemory.yesterdaySummary)
  );
  const passiveCount = chat.permaMemories?.length || 0;
  const diaryCount = chat.memoryBubbles?.length || 0;

  return (
    <div className="mt-2.5 space-y-2 text-left">
      <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] leading-snug text-amber-800 dark:text-amber-200">
        <AlertTriangle size={14} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
        <span>
          <strong>Memories preserved by default:</strong> Resetting messages will <strong>keep</strong> this persona&apos;s Active, Passive, and Diary memories unless you check any box below (irreversible).
        </span>
      </div>

      <div className="space-y-1.5">
        <label className="flex items-start gap-2.5 p-2 rounded-lg bg-black/5 dark:bg-white/5 border app-border cursor-pointer select-none">
          <input
            type="checkbox"
            checked={Boolean(options.clearActiveMemory)}
            onChange={(e) => onChange({ ...options, clearActiveMemory: e.target.checked })}
            className="mt-0.5 rounded border-gray-400 text-[#00a884] focus:ring-[#00a884] w-4 h-4 cursor-pointer shrink-0"
          />
          <div className="min-w-0">
            <div className="text-[12px] font-medium text-primary">
              Also delete Active 3-Day Memory {hasActiveMemory ? '(Active notes saved)' : '(Empty)'}
            </div>
            <div className="text-[11px] text-secondary leading-tight">
              Warning: Permanently wipes Today + Yesterday&apos;s scene, timeline notes &amp; Day-Before frozen recap.
            </div>
          </div>
        </label>

        {!chat.isGroup && (
          <label className="flex items-start gap-2.5 p-2 rounded-lg bg-black/5 dark:bg-white/5 border app-border cursor-pointer select-none">
            <input
              type="checkbox"
              checked={Boolean(options.clearPassiveMemory)}
              onChange={(e) => onChange({ ...options, clearPassiveMemory: e.target.checked })}
              className="mt-0.5 rounded border-gray-400 text-[#00a884] focus:ring-[#00a884] w-4 h-4 cursor-pointer shrink-0"
            />
            <div className="min-w-0">
              <div className="text-[12px] font-medium text-primary">
                Also delete Passive Relationship Memory ({passiveCount})
              </div>
              <div className="text-[11px] text-secondary leading-tight">
                Warning: Permanently erases saved habits, personal info, dates, preferences &amp; promises.
              </div>
            </div>
          </label>
        )}

        <label className="flex items-start gap-2.5 p-2 rounded-lg bg-black/5 dark:bg-white/5 border app-border cursor-pointer select-none">
          <input
            type="checkbox"
            checked={Boolean(options.clearDiaryMemories)}
            onChange={(e) => onChange({ ...options, clearDiaryMemories: e.target.checked })}
            className="mt-0.5 rounded border-gray-400 text-[#00a884] focus:ring-[#00a884] w-4 h-4 cursor-pointer shrink-0"
          />
          <div className="min-w-0">
            <div className="text-[12px] font-medium text-primary">
              Also delete Diary Memory Bubbles ({diaryCount})
            </div>
            <div className="text-[11px] text-secondary leading-tight">
              Warning: Permanently erases saved @rem diary chapters &amp; shared memories.
            </div>
          </div>
        </label>
      </div>
    </div>
  );
};
