import React from 'react';

interface MemorySyncDotProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<MemorySyncDotProps['size']>, string> = {
  sm: 'w-3 h-3 ring-[2px] -bottom-0.5 -right-0.5',
  md: 'w-3.5 h-3.5 ring-[2.5px] bottom-0 right-0',
  lg: 'w-5 h-5 ring-[3px] bottom-2 left-2 sm:bottom-3 sm:left-3',
};

/**
 * Discord-style green presence badge shown on a persona avatar strictly while
 * background Active/Passive memory syncing is running.
 */
export const MemorySyncDot: React.FC<MemorySyncDotProps> = ({ size = 'sm', className = '' }) => (
  <span
    role="status"
    data-testid="memory-sync-dot"
    aria-label="Syncing memory"
    title="Syncing memory..."
    className={`memory-sync-dot pointer-events-none absolute rounded-full bg-[#23a55a] ring-[var(--panel-bg)] shadow-sm ${SIZE_CLASSES[size]} ${className}`}
  >
    <span className="memory-sync-dot-pulse absolute inset-0 rounded-full bg-[#23a55a]" />
  </span>
);
