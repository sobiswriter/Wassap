import React, { useState } from 'react';
import { useBackHandler } from '../utils/backStack';
import { Gamepad2, X, Play, Square } from 'lucide-react';
import type { ActiveGameState, GameType } from '../types';
import { createGameState, GAME_DEFINITIONS, getGameDefinition } from '../utils/activityMode';

interface GamesPickerModalProps {
  personaName: string;
  activeGame?: ActiveGameState;
  onClose: () => void;
  onStartGame: (game: ActiveGameState) => void;
  onEndGame: (game: ActiveGameState) => void;
}

export const GamesPickerModal: React.FC<GamesPickerModalProps> = ({
  personaName,
  activeGame,
  onClose,
  onStartGame,
  onEndGame,
}) => {
  useBackHandler(true, onClose);
  const [selectedType, setSelectedType] = useState<GameType>(activeGame?.gameType || '20-questions');
  const [topic, setTopic] = useState<string>('');
  const [starterRole, setStarterRole] = useState<'persona' | 'user'>('persona');

  const selectedDef = getGameDefinition(selectedType);

  const handleLaunch = () => {
    onStartGame(
      createGameState({
        gameType: selectedType,
        topic: topic.trim() || undefined,
        starterRole,
      })
    );
    onClose();
  };

  return (
    <div
      data-modal="games-picker"
      className="fixed inset-0 z-[4500] flex items-end md:items-center justify-center bg-black/60 backdrop-blur-[2px] p-0 md:p-4 animate-in fade-in duration-150"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[460px] max-h-[90dvh] app-panel rounded-t-2xl md:rounded-2xl border app-border shadow-2xl flex flex-col overflow-hidden">
        <div className="px-4 py-3.5 border-b app-border flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-full bg-[#00a884]/15 text-[#00a884] dark:text-[#21c063] flex items-center justify-center shrink-0">
              <Gamepad2 size={19} />
            </div>
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold text-primary truncate">Games</h2>
              <p className="text-[12px] text-secondary truncate">Play right inside your chat with {personaName}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close games picker"
            className="icon-button w-9 h-9 rounded-full flex items-center justify-center text-secondary hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
          >
            <X size={20} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-4">
          {activeGame && (
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-[#00a884]/30 bg-[#00a884]/10 text-[12px]">
              <span className="text-primary font-medium truncate">
                Playing {getGameDefinition(activeGame.gameType).emoji}{' '}
                {getGameDefinition(activeGame.gameType).label} (Rd {activeGame.round})
              </span>
              <button
                type="button"
                onClick={() => {
                  onEndGame(activeGame);
                  onClose();
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-red-500/40 text-red-500 text-[11px] font-medium shrink-0 cursor-pointer hover:bg-red-500/10"
              >
                <Square size={10} fill="currentColor" /> End
              </button>
            </div>
          )}

          <div className="space-y-2">
            {GAME_DEFINITIONS.map((def) => {
              const active = def.id === selectedType;
              return (
                <button
                  key={def.id}
                  type="button"
                  onClick={() => setSelectedType(def.id)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                    active
                      ? 'border-[#00a884] bg-[#00a884]/12 ring-1 ring-[#00a884]/40'
                      : 'app-border hover:bg-black/5 dark:hover:bg-white/5'
                  }`}
                >
                  <span className="text-xl leading-none shrink-0">{def.emoji}</span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-semibold text-primary leading-tight">{def.label}</div>
                    <div className="text-[11px] text-secondary truncate mt-0.5">{def.tagline}</div>
                  </div>
                </button>
              );
            })}
          </div>

          <div>
            <label htmlFor="game-topic-input" className="block text-[12px] font-medium text-secondary mb-1">
              Theme or topic <span className="opacity-70">(optional)</span>
            </label>
            <input
              id="game-topic-input"
              type="text"
              maxLength={80}
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder={selectedDef.topicPlaceholder}
              className="w-full px-3 py-2 rounded-xl border app-border bg-transparent text-[13px] text-primary placeholder-secondary outline-none focus:border-[#00a884]"
            />
          </div>

          <div>
            <label className="block text-[12px] font-medium text-secondary mb-1.5">Who goes first?</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setStarterRole('persona')}
                className={`py-2 px-3 rounded-xl border text-[12px] font-medium cursor-pointer transition-colors ${
                  starterRole === 'persona'
                    ? 'border-[#00a884] bg-[#00a884] text-white'
                    : 'app-border text-primary hover:bg-black/5 dark:hover:bg-white/5'
                }`}
              >
                {personaName} starts
              </button>
              <button
                type="button"
                onClick={() => setStarterRole('user')}
                className={`py-2 px-3 rounded-xl border text-[12px] font-medium cursor-pointer transition-colors ${
                  starterRole === 'user'
                    ? 'border-[#00a884] bg-[#00a884] text-white'
                    : 'app-border text-primary hover:bg-black/5 dark:hover:bg-white/5'
                }`}
              >
                I start
              </button>
            </div>
          </div>
        </div>

        <div className="px-4 py-3 border-t app-border flex items-center justify-end gap-2 shrink-0 pb-[max(env(safe-area-inset-bottom),12px)] bg-black/[0.02] dark:bg-white/[0.02]">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2.5 rounded-xl border app-border text-primary text-[13px] font-medium cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleLaunch}
            className="flex-1 sm:flex-initial sm:px-5 py-2.5 rounded-xl bg-[#00a884] hover:bg-[#009475] text-white text-[13px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Play size={14} fill="currentColor" />
            Start {selectedDef.label}
          </button>
        </div>
      </div>
    </div>
  );
};
