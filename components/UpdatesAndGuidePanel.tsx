import React, { useRef, useState } from 'react';
import { ArrowLeft, BookOpen, Rocket } from 'lucide-react';
import { UpdatesPanel } from './UpdatesPanel';
import { GuidePanel } from './GuidePanel';

type UpdatesGuideTab = 'updates' | 'guide';

interface UpdatesAndGuidePanelProps {
  onClose: () => void;
  initialTab?: UpdatesGuideTab;
}

const TABS: Array<{ id: UpdatesGuideTab; label: string; Icon: typeof Rocket }> = [
  { id: 'updates', label: 'Updates', Icon: Rocket },
  { id: 'guide', label: 'Guide', Icon: BookOpen },
];

/** One panel for the changelog and the guide, switched with accessible tabs. */
export const UpdatesAndGuidePanel: React.FC<UpdatesAndGuidePanelProps> = ({ onClose, initialTab = 'updates' }) => {
  const [tab, setTab] = useState<UpdatesGuideTab>(initialTab);
  const tabRefs = useRef<Record<UpdatesGuideTab, HTMLButtonElement | null>>({ updates: null, guide: null });

  const select = (next: UpdatesGuideTab, focus = false) => {
    setTab(next);
    if (focus) tabRefs.current[next]?.focus();
  };

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const index = TABS.findIndex(item => item.id === tab);
    let next = -1;
    if (event.key === 'ArrowRight') next = (index + 1) % TABS.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + TABS.length) % TABS.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = TABS.length - 1;
    if (next === -1) return;
    event.preventDefault();
    select(TABS[next].id, true);
  };

  return (
    <div data-app-panel="App updates" className="fixed inset-0 bg-[#f0f2f5] dark:bg-[#0b141a] z-[3500] flex flex-col animate-in fade-in slide-in-from-right duration-250 overflow-hidden">
      <div className="pt-[max(env(safe-area-inset-top),6px)] bg-white dark:bg-[#202c33] border-b app-border shrink-0">
        <div className="flex items-center gap-3 w-full max-w-4xl mx-auto px-3 sm:px-6 min-h-[56px]">
          <button
            type="button"
            data-panel-close
            aria-label="Close updates"
            onClick={onClose}
            className="w-11 h-11 flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 rounded-full transition-colors"
          >
            <ArrowLeft className="text-secondary" />
          </button>
          <h2 className="text-[calc(var(--msg-font-size)+3px)] font-bold text-primary tracking-tight">Updates &amp; Guide</h2>
        </div>
        <div role="tablist" aria-label="Updates and guide" onKeyDown={handleTabKeyDown} className="flex w-full max-w-4xl mx-auto px-2 sm:px-6">
          {TABS.map(({ id, label, Icon }) => {
            const selected = tab === id;
            return (
              <button
                key={id}
                ref={element => { tabRefs.current[id] = element; }}
                type="button"
                role="tab"
                id={`updates-guide-tab-${id}`}
                aria-selected={selected}
                aria-controls="updates-guide-tabpanel"
                tabIndex={selected ? 0 : -1}
                onClick={() => select(id)}
                className={`flex-1 min-h-[44px] flex items-center justify-center gap-2 border-b-[3px] text-[calc(var(--msg-font-size)-0.5px)] font-semibold transition-colors ${selected ? 'border-[#00a884] text-[#008069] dark:text-[#21c063]' : 'border-transparent text-secondary hover:text-primary'}`}
              >
                <Icon size={17} aria-hidden="true" />
                {label}
              </button>
            );
          })}
        </div>
      </div>
      <div role="tabpanel" id="updates-guide-tabpanel" aria-labelledby={`updates-guide-tab-${tab}`} className="flex-1 min-h-0 flex flex-col">
        {tab === 'updates' ? <UpdatesPanel embedded onClose={onClose} /> : <GuidePanel embedded onClose={onClose} />}
      </div>
    </div>
  );
};
