import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useBackHandler } from '../utils/backStack';
import {
  ArrowLeft,
  Camera,
  Check,
  Download,
  Edit3,
  Globe,
  Link as LinkIcon,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import {
  buildDefaultAvatarDataUrl,
  isSafeMediaOrLinkUrl,
  readAndCompressAvatarFile,
} from '../utils/chatMedia';
import { CameraCaptureModal } from './CameraCaptureModal';

interface ProfilePictureModalProps {
  imageSrc: string;
  subjectName: string;
  subtitle?: string;
  onClose: () => void;
  onUpdateAvatar?: (newAvatar: string) => void;
}

export const ProfilePictureModal: React.FC<ProfilePictureModalProps> = ({
  imageSrc,
  subjectName,
  subtitle,
  onClose,
  onUpdateAvatar,
}) => {
  const [showEditMenu, setShowEditMenu] = useState(false);
  const [showUrlForm, setShowUrlForm] = useState(false);
  const [urlInput, setUrlInput] = useState(imageSrc.startsWith('http') ? imageSrc : '');
  const [urlError, setUrlError] = useState<string | null>(null);
  const [isProcessingFile, setIsProcessingFile] = useState(false);
  const [showCamera, setShowCamera] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useBackHandler(true, () => {
    if (showCamera) return false;
    if (showUrlForm || showEditMenu) {
      setShowUrlForm(false);
      setShowEditMenu(false);
      return false;
    }
    onClose();
  });

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showCamera) return;
        if (showUrlForm || showEditMenu) {
          setShowUrlForm(false);
          setShowEditMenu(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, showEditMenu, showUrlForm, showCamera]);

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !onUpdateAvatar) return;
    setIsProcessingFile(true);
    setUrlError(null);
    try {
      const compressed = await readAndCompressAvatarFile(file);
      onUpdateAvatar(compressed);
      setShowEditMenu(false);
      setShowUrlForm(false);
    } catch {
      setUrlError('Could not read the selected image file.');
    } finally {
      setIsProcessingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleApplyUrl = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!onUpdateAvatar) return;
    const trimmed = urlInput.trim();
    if (!isSafeMediaOrLinkUrl(trimmed, true)) {
      setUrlError('Enter a valid http(s) image link or data:image URL.');
      return;
    }
    setUrlError(null);
    onUpdateAvatar(trimmed);
    setShowUrlForm(false);
    setShowEditMenu(false);
  };

  const handleRemovePhoto = () => {
    if (!onUpdateAvatar) return;
    onUpdateAvatar(buildDefaultAvatarDataUrl(subjectName));
    setShowEditMenu(false);
    setShowUrlForm(false);
  };

  const handleDownloadOrShare = async () => {
    if (!imageSrc) return;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && imageSrc.startsWith('http')) {
        await navigator.share({ title: `${subjectName} - Profile picture`, url: imageSrc });
        return;
      }
    } catch {
      // Fall through cleanly to local download if share is dismissed or unavailable
    }

    const link = document.createElement('a');
    link.href = imageSrc;
    link.download = `${(subjectName || 'profile').replace(/[^a-z0-9_-]+/gi, '_')}_avatar.jpg`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const modal = (
    <div
      data-profile-picture-viewer="true"
      className="fixed inset-0 h-[100dvh] z-[5000] bg-black text-white flex flex-col overscroll-contain select-none animate-in fade-in duration-150"
      onClick={() => {
        if (showEditMenu || showUrlForm) {
          setShowEditMenu(false);
          setShowUrlForm(false);
        } else {
          onClose();
        }
      }}
    >
      {/* Top Action Bar */}
      <div
        className="flex items-center justify-between px-2 sm:px-5 py-2.5 pt-[max(env(safe-area-inset-top),10px)] bg-black/90 shrink-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 sm:gap-4 min-w-0">
          <button
            type="button"
            aria-label="Close profile picture"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full hover:bg-white/10 active:scale-90 transition-all text-white cursor-pointer shrink-0"
          >
            <ArrowLeft size={22} />
          </button>
          <div className="min-w-0">
            <h2 className="text-[17px] sm:text-[18px] font-normal leading-tight truncate">Profile picture</h2>
            {subtitle && (
              <p className="text-[12px] text-white/60 truncate">{subtitle}</p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
          {onUpdateAvatar && (
            <button
              type="button"
              aria-label="Edit profile picture"
              title="Change profile picture"
              onClick={() => {
                setShowEditMenu(prev => !prev);
                setUrlError(null);
              }}
              className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full transition-colors cursor-pointer ${
                showEditMenu ? 'bg-white/20 text-[#21c063]' : 'hover:bg-white/10 text-white'
              }`}
            >
              <Edit3 size={20} />
            </button>
          )}
          <button
            type="button"
            aria-label="Share or download profile picture"
            title="Share or save profile picture"
            onClick={handleDownloadOrShare}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full hover:bg-white/10 text-white transition-colors cursor-pointer"
          >
            {typeof navigator !== 'undefined' && typeof navigator.share === 'function' ? (
              <Share2 size={20} />
            ) : (
              <Download size={20} />
            )}
          </button>
        </div>
      </div>

      {/* Main Close-up Photo Canvas */}
      <div className="flex-1 w-full flex items-center justify-center px-0 sm:p-6 min-h-0 overflow-hidden">
        <img
          src={imageSrc || buildDefaultAvatarDataUrl(subjectName)}
          alt={`${subjectName} profile picture`}
          onClick={(e) => {
            e.stopPropagation();
            if (showEditMenu || showUrlForm) {
              setShowEditMenu(false);
              setShowUrlForm(false);
            }
          }}
          className="w-full max-w-[min(100%,560px)] max-h-full h-auto object-contain cursor-default sm:rounded-sm"
        />
      </div>

      {/* WhatsApp-style Edit Action Drawer */}
      {showEditMenu && onUpdateAvatar && (
        <div
          className="bg-[#111b21] border-t border-white/10 px-3.5 sm:px-4 py-3.5 pb-[max(env(safe-area-inset-bottom),18px)] space-y-3 shrink-0 animate-in slide-in-from-bottom-4 duration-150"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-white/60 truncate">
              Update Profile Photo · {subjectName}
            </span>
            <button
              type="button"
              onClick={() => {
                setShowEditMenu(false);
                setShowUrlForm(false);
              }}
              className="min-w-[36px] min-h-[36px] flex items-center justify-center text-white/60 hover:text-white rounded-full shrink-0"
            >
              <X size={16} />
            </button>
          </div>

          <input
            type="file"
            ref={fileInputRef}
            accept="image/*"
            onChange={handleFileSelect}
            className="hidden"
          />

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <button
              type="button"
              disabled={isProcessingFile}
              onClick={() => setShowCamera(true)}
              className="flex flex-col items-center justify-center gap-1.5 min-h-[60px] py-2 px-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-white transition-colors border border-white/10 cursor-pointer disabled:opacity-50 text-center"
            >
              <Camera size={19} className="text-[#21c063] shrink-0" />
              <span className="text-[11px] font-medium leading-tight">Camera</span>
            </button>

            <button
              type="button"
              disabled={isProcessingFile}
              onClick={() => fileInputRef.current?.click()}
              className="flex flex-col items-center justify-center gap-1.5 min-h-[60px] py-2 px-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-white transition-colors border border-white/10 cursor-pointer disabled:opacity-50 text-center"
            >
              <Download size={19} className="text-[#21c063] rotate-180 shrink-0" />
              <span className="text-[11px] font-medium leading-tight">{isProcessingFile ? 'Loading...' : 'Upload'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowUrlForm(prev => !prev);
                setUrlError(null);
              }}
              className={`flex flex-col items-center justify-center gap-1.5 min-h-[60px] py-2 px-1.5 rounded-xl transition-colors border cursor-pointer text-center ${
                showUrlForm
                  ? 'bg-[#21c063]/20 border-[#21c063]/50 text-[#21c063]'
                  : 'bg-white/5 hover:bg-white/10 border-white/10 text-white'
              }`}
            >
              <LinkIcon size={19} className="text-[#21c063] shrink-0" />
              <span className="text-[11px] font-medium leading-tight">Paste Link</span>
            </button>

            <button
              type="button"
              onClick={handleRemovePhoto}
              className="flex flex-col items-center justify-center gap-1.5 min-h-[60px] py-2 px-1.5 rounded-xl bg-white/5 hover:bg-red-500/15 text-white hover:text-red-300 transition-colors border border-white/10 cursor-pointer text-center"
            >
              <Trash2 size={19} className="text-red-400 shrink-0" />
              <span className="text-[11px] font-medium leading-tight">Remove</span>
            </button>
          </div>

          {showUrlForm && (
            <form onSubmit={handleApplyUrl} className="space-y-1.5 pt-1">
              <div className="flex items-center gap-2 bg-black/40 border border-white/15 focus-within:border-[#21c063] rounded-lg px-3 py-2">
                <Globe size={15} className="text-[#21c063] shrink-0" />
                <input
                  type="url"
                  value={urlInput}
                  onChange={(e) => {
                    setUrlInput(e.target.value);
                    if (urlError) setUrlError(null);
                  }}
                  placeholder="https://example.com/photo.jpg"
                  className="flex-1 min-w-0 bg-transparent text-base sm:text-xs text-white placeholder:text-white/40 outline-none focus-visible:outline-none"
                  autoFocus
                />
                <button
                  type="submit"
                  className="min-h-[38px] px-3 py-1 rounded-md bg-[#21c063] hover:bg-[#00a884] text-white text-xs font-semibold flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Check size={14} />
                  Apply
                </button>
              </div>
              {urlError && (
                <p className="text-[11px] text-red-400 px-1">{urlError}</p>
              )}
            </form>
          )}
        </div>
      )}
      {showCamera && onUpdateAvatar && (
        <CameraCaptureModal
          title={`Profile photo · ${subjectName}`}
          defaultAspect="1:1"
          primaryActionLabel="Use profile photo"
          onCapture={async (_dataUrl, file) => {
            setIsProcessingFile(true);
            setUrlError(null);
            try {
              const compressed = await readAndCompressAvatarFile(file);
              onUpdateAvatar(compressed);
              setShowEditMenu(false);
              setShowUrlForm(false);
            } catch {
              setUrlError('Could not process captured photo.');
            } finally {
              setIsProcessingFile(false);
            }
          }}
          onClose={() => setShowCamera(false)}
        />
      )}
    </div>
  );

  if (typeof document === 'undefined') return modal;
  return createPortal(modal, document.body);
};
