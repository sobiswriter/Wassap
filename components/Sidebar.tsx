
import React from 'react';
import {
  BookMarked,
  Settings,
  MessageSquareText,
  Phone,
  CircleDashed,
  Radio,
  Archive,
  Images,
  CalendarDays
} from 'lucide-react';

interface SidebarProps {
  userAvatar: string;
  unreadCount?: number;
  onUserProfileClick: () => void;
  onSettingsClick: () => void;
  onCalendarClick: () => void;
  onShelfClick: () => void;
  onUpdatesClick: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({ userAvatar, unreadCount = 0, onUserProfileClick, onSettingsClick, onCalendarClick, onShelfClick, onUpdatesClick }) => {
  return (
    <div className="w-[64px] app-header border-r app-border flex flex-col justify-between py-3 items-center h-full transition-colors duration-300">
      {/* Top Section */}
      <div className="flex flex-col gap-2 items-center w-full">
        {/* Chats */}
        <div className="p-2 relative cursor-pointer group hover:bg-black/5 rounded-lg transition-colors">
          <div className="bg-black/5 dark:bg-white/10 p-2 rounded-full">
            <MessageSquareText className="text-primary w-6 h-6" />
          </div>
          {unreadCount > 0 && (
            <div className="absolute top-1 right-1 bg-[#21c063] text-white text-[10px] leading-none rounded-full min-w-[17px] h-[17px] px-1 flex items-center justify-center font-bold border-[1.5px] border-[#f0f2f5] dark:border-[#182229]">
              {unreadCount > 99 ? '99+' : unreadCount}
            </div>
          )}
        </div>

        {/* Calls */}
        <div className="p-2 relative cursor-pointer group hover:bg-black/5 rounded-lg transition-colors">
          <Phone className="text-secondary w-6 h-6" />
          <div className="absolute top-1 right-1 bg-[#ea0038] text-white text-[calc(var(--msg-font-size)-4.5px)] rounded-full w-[18px] h-[18px] flex items-center justify-center font-bold border-2 border-[#f0f2f5] dark:border-[#182229]">3</div>
        </div>

        {/* Updates & Guide (Changelog + Guide tabs) */}
        <button type="button" title="Updates & Guide" aria-label="App updates" className="p-2 relative cursor-pointer group hover:bg-black/5 rounded-lg transition-colors" onClick={onUpdatesClick}>
          <CircleDashed className="text-secondary w-6 h-6" />
          <span className="absolute top-2 right-2 bg-[#21c063] w-2.5 h-2.5 rounded-full border-2 border-[#f0f2f5] dark:border-[#182229] animate-pulse"></span>
        </button>

        {/* Channels */}
        <div className="p-2 relative cursor-pointer group hover:bg-black/5 rounded-lg transition-colors">
          <Radio className="text-secondary w-6 h-6" />
          <div className="absolute top-2 right-2 bg-[#21c063] w-2.5 h-2.5 rounded-full border-2 border-[#f0f2f5] dark:border-[#182229]"></div>
        </div>

        {/* Diary Shelf (replaces the old Guide slot; the Guide is a tab beside Updates) */}
        <button type="button" title="Diary Shelf" aria-label="Open Diary Shelf" className="p-2 cursor-pointer group hover:bg-black/5 rounded-lg transition-colors" onClick={onShelfClick}>
          <BookMarked className="text-secondary w-6 h-6" />
        </button>

        <div className="w-8 h-[1px] bg-gray-300 dark:bg-gray-700 my-1"></div>

        {/* Archive */}
        <div className="p-2 relative cursor-pointer group hover:bg-black/5 rounded-lg transition-colors">
          <Archive className="text-secondary w-6 h-6" />
          <div className="absolute top-1 right-1 bg-[#25d366] text-white text-[calc(var(--msg-font-size)-4.5px)] rounded-full w-[18px] h-[18px] flex items-center justify-center font-bold border-2 border-[#f0f2f5] dark:border-[#202c33]">12</div>
        </div>

        {/* Calendar & Notes */}
        <div className="p-2 cursor-pointer group hover:bg-black/5 rounded-lg transition-colors" onClick={onCalendarClick}>
          <CalendarDays className="text-secondary w-6 h-6" />
        </div>

        {/* Meta AI Ring */}
        <div className="p-2 cursor-pointer group hover:bg-black/5 rounded-lg transition-colors flex items-center justify-center">
          <div className="w-6 h-6 rounded-full border-[2.5px] p-[1px] bg-clip-border"
            style={{
              background: 'linear-gradient(45deg, #00d2ff 0%, #3a7bd5 50%, #8e2de2 100%)',
              borderColor: 'transparent'
            }}>
            <div className="w-full h-full rounded-full bg-[#f0f2f5] dark:bg-[#202c33]"></div>
          </div>
        </div>
      </div>

      {/* Bottom Section */}
      <div className="flex flex-col gap-2 items-center w-full pb-2">
        {/* Starred/Photos */}
        <div className="p-2 cursor-pointer group hover:bg-black/5 rounded-lg transition-colors mb-1">
          <Images className="text-secondary w-6 h-6" />
        </div>

        <div className="w-8 h-[1px] bg-gray-300 dark:bg-gray-700 my-1"></div>

        {/* Settings */}
        <div className="p-2 cursor-pointer group hover:bg-black/5 rounded-lg transition-colors" onClick={onSettingsClick}>
          <Settings className="text-secondary w-6 h-6" />
        </div>

        {/* Profile */}
        <div
          className="w-8 h-8 rounded-full overflow-hidden cursor-pointer border-2 border-transparent hover:border-[#00a884] transition-all active:scale-95 mt-2"
          onClick={onUserProfileClick}
        >
          <img
            src={userAvatar}
            alt="My Profile"
            className="w-full h-full object-cover"
          />
        </div>
      </div>
    </div>
  );
};
