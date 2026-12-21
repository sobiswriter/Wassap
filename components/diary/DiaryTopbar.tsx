import React from 'react';
import { ChevronLeft, X } from 'lucide-react';
import { DiaryText } from '../../utils/diaryMarkdown';

interface DiaryTopbarProps {
  /** Accessible name of the close/back control, e.g. "Back to Shelf". */
  backLabel: string;
  /** Visible destination next to the arrow ("Shelf", "Contact info", "Chat"); omitted when closing. */
  backText?: string;
  onBack: () => void;
  title: string;
  subtitle?: string;
  children?: React.ReactNode;
}

/** Studio header. Its back control is the panel's only `data-panel-close`, so App's Escape and focus rules find it. */
export const DiaryTopbar: React.FC<DiaryTopbarProps> = ({ backLabel, backText, onBack, title, subtitle, children }) => (
  <header className="diary-topbar">
    <button type="button" data-panel-close="" aria-label={backLabel} title={backLabel} onClick={onBack} className={backText ? 'diary-back-btn' : 'diary-icon-btn'}>
      {backText ? <ChevronLeft size={22} aria-hidden="true" /> : <X size={22} aria-hidden="true" />}
      {backText && <span className="diary-back-text" aria-hidden="true">{backText}</span>}
    </button>
    <div className="diary-topbar-title">
      <h1><DiaryText text={title} /></h1>
      {subtitle && <p><DiaryText text={subtitle} /></p>}
    </div>
    {children && <div className="diary-topbar-actions">{children}</div>}
  </header>
);
