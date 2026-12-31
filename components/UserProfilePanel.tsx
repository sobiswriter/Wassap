import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  ArrowLeft,
  Camera,
  Link as LinkIcon,
  Save,
  Globe,
  Check,
  Cloud,
  Lock,
  Unlock,
  Trash2,
  RefreshCw,
  Loader2,
  Plus,
  Calendar,
  AlertCircle,
  LogIn,
  LogOut,
  UserPlus,
  UploadCloud,
  DownloadCloud,
  ShieldAlert,
} from 'lucide-react';
import { UserProfile, Chat, AppSettings } from '../types';
import {
  checkCloudAccountSession,
  createGoogleCloudAccount,
  deleteNamedSlotFromFirestore,
  lockCloudAccount,
  restoreNamedSlotFromFirestore,
  restorePrimaryAccountBackup,
  saveNamedSlotToFirestore,
  savePrimaryAccountBackup,
  signInExistingGoogleCloudAccount,
  signOutGoogleCloudAccount,
  summarizeBackupPayload,
  unlockCloudAccountWithPasskey,
  type CloudAccountOverview,
  type FirestoreCloudSlotMeta,
} from '../services/firebaseAccount';
import { triggerHaptic } from '../utils/haptics';
import { ProfilePictureModal } from './ProfilePictureModal';
import { SharedMediaGalleryModal, SharedMediaStripCard } from './SharedMediaGalleryModal';
import { collectChatSharedMedia, isSafeMediaOrLinkUrl, readAndCompressAvatarFile, type SharedMediaTab } from '../utils/chatMedia';
import type { MomentDraftPhoto } from '../utils/momentArticles';

interface UserProfilePanelProps {
  user: UserProfile;
  chats?: Chat[];
  settings?: AppSettings;
  onClose: () => void;
  onUpdate: (user: UserProfile) => void;
  onRestoreState?: (restoredChats: Chat[], restoredSettings?: AppSettings, restoredUser?: UserProfile) => void;
  onCreateMomentFromGallery?: (photos: MomentDraftPhoto[], defaultChatId?: string) => void;
}

type ConfirmAction =
  | { type: 'overwrite-primary' }
  | { type: 'restore-primary' }
  | { type: 'restore-slot'; slot: FirestoreCloudSlotMeta }
  | { type: 'delete-slot'; slot: FirestoreCloudSlotMeta }
  | null;

function formatDateLabel(raw?: string): string {
  if (!raw) return 'Recently';
  try {
    const d = new Date(raw);
    if (isNaN(d.getTime())) return 'Recently';
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'Recently';
  }
}

export const UserProfilePanel: React.FC<UserProfilePanelProps> = ({
  user,
  chats = [],
  settings,
  onClose,
  onUpdate,
  onRestoreState,
  onCreateMomentFromGallery,
}) => {
  const [formData, setFormData] = useState<UserProfile>({ ...user });
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [urlValue, setUrlValue] = useState(user.avatar);
  const [avatarUrlError, setAvatarUrlError] = useState<string | null>(null);
  const [showAvatarViewer, setShowAvatarViewer] = useState(false);
  const [sharedGalleryTab, setSharedGalleryTab] = useState<SharedMediaTab | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const sharedMediaSummary = useMemo(() => collectChatSharedMedia(chats), [chats]);

  // Google Account & Firestore Sync state
  const [overview, setOverview] = useState<CloudAccountOverview>({
    accountUnlocked: false,
    account: null,
    primaryBackup: null,
    slots: [],
  });
  const [isCheckingSession, setIsCheckingSession] = useState(true);
  const [passcode, setPasscode] = useState('');
  const [passcodeError, setPasscodeError] = useState<string | null>(null);
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [isAuthenticating, setIsAuthenticating] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);
  const [showNewSlotInput, setShowNewSlotInput] = useState(false);
  const [newSlotTitle, setNewSlotTitle] = useState('');

  const deviceSummary = useMemo(() => summarizeBackupPayload({ chats }), [chats]);

  const handleAvatarUpdate = (newAvatar: string) => {
    setFormData(prev => {
      const next = { ...prev, avatar: newAvatar };
      onUpdate(next);
      return next;
    });
    setUrlValue(newAvatar.startsWith('http') ? newAvatar : '');
    setAvatarUrlError(null);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await readAndCompressAvatarFile(file);
      handleAvatarUpdate(compressed);
    } catch {
      alert('Failed to read the selected image.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleApplyUrl = () => {
    const trimmed = urlValue.trim();
    if (!isSafeMediaOrLinkUrl(trimmed, true)) {
      setAvatarUrlError('Enter a valid http(s) or data:image URL.');
      return;
    }
    handleAvatarUpdate(trimmed);
    setShowUrlInput(false);
  };

  const handleSave = () => {
    onUpdate(formData);
    onClose();
  };

  const refreshCloudSession = async () => {
    setIsCheckingSession(true);
    setAuthError(null);
    try {
      const res = await checkCloudAccountSession();
      setOverview(res.overview);
      if (!res.ok && res.error) {
        setAuthError(res.error);
      }
    } catch (err: any) {
      setAuthError(err?.message || 'Could not inspect cloud account session.');
    } finally {
      setIsCheckingSession(false);
    }
  };

  useEffect(() => {
    void refreshCloudSession();
  }, []);

  const handleUnlockAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcode.trim()) {
      setPasscodeError('Please enter your account passkey.');
      return;
    }
    setPasscodeError(null);
    setAuthError(null);
    setActionMessage(null);
    setIsUnlocking(true);
    try {
      const res = await unlockCloudAccountWithPasskey(passcode.trim());
      if (!res.ok || !res.overview) {
        setPasscodeError(res.error || 'Incorrect account passkey. Please try again.');
        triggerHaptic('tap');
      } else {
        setPasscode('');
        setOverview(res.overview);
        triggerHaptic('send');
      }
    } catch (err: any) {
      setPasscodeError(err?.message || 'Unlock failed.');
    } finally {
      setIsUnlocking(false);
    }
  };

  const handleLockAccount = async () => {
    setConfirmAction(null);
    setActionMessage(null);
    setAuthError(null);
    await lockCloudAccount();
    setOverview({ accountUnlocked: false, account: null, primaryBackup: null, slots: [] });
    triggerHaptic('tap');
  };

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setActionMessage(null);
    setConfirmAction(null);
    setIsAuthenticating(true);
    try {
      const res = await signInExistingGoogleCloudAccount();
      if (res.ok && res.overview) {
        setOverview(res.overview);
        setActionMessage('Signed in with Google. Review device vs. cloud totals below before overwriting or restoring.');
        triggerHaptic('send');
      } else {
        setAuthError(res.error || 'Google sign-in failed.');
        triggerHaptic('tap');
      }
    } finally {
      setIsAuthenticating(false);
    }
  };

  const handleGoogleCreateAccount = async () => {
    setAuthError(null);
    setActionMessage(null);
    setConfirmAction(null);
    setIsAuthenticating(true);
    try {
      const res = await createGoogleCloudAccount();
      if (res.ok && res.overview) {
        setOverview(res.overview);
        setActionMessage(
          res.alreadyExists
            ? 'This Google account is already registered. Your existing cloud data was left intact — choose Save or Restore below.'
            : 'Google Cloud Account created! Nothing was overwritten automatically — click "Save Device to Cloud" when ready.'
        );
        triggerHaptic('send');
      } else {
        setAuthError(res.error || 'Could not create Google Cloud Account.');
        triggerHaptic('tap');
      }
    } finally {
      setIsAuthenticating(false);
    }
  };

  const handleGoogleSignOut = async () => {
    setConfirmAction(null);
    setAuthError(null);
    await signOutGoogleCloudAccount();
    setOverview(prev => ({
      ...prev,
      account: null,
      primaryBackup: null,
      slots: [],
    }));
    setActionMessage('Signed out of Google. All local device chats and personas remain intact.');
    triggerHaptic('tap');
  };

  const executeOverwriteCloud = async () => {
    setConfirmAction(null);
    setIsSyncing(true);
    setAuthError(null);
    setActionMessage(null);
    try {
      const res = await savePrimaryAccountBackup({
        chats,
        settings,
        userProfile: formData,
      });
      if (res.ok && res.meta) {
        setOverview(prev => ({ ...prev, primaryBackup: res.meta! }));
        setActionMessage(`Saved ${res.meta.chatCount} chats & ${res.meta.messageCount} messages to your Google Firestore backup!`);
        triggerHaptic('send');
      } else {
        setAuthError(res.error || 'Failed to save cloud backup.');
      }
    } finally {
      setIsSyncing(false);
    }
  };

  const handleClickOverwriteCloud = () => {
    if (overview.primaryBackup) {
      setConfirmAction({ type: 'overwrite-primary' });
    } else {
      void executeOverwriteCloud();
    }
  };

  const executeRestorePrimary = async () => {
    setConfirmAction(null);
    setIsSyncing(true);
    setAuthError(null);
    setActionMessage(null);
    try {
      const res = await restorePrimaryAccountBackup();
      if (res.ok && res.payload) {
        onRestoreState?.(res.payload.chats, res.payload.settings, res.payload.userProfile);
        triggerHaptic('send');
      } else {
        setAuthError(res.error || 'Failed to restore cloud backup.');
      }
    } finally {
      setIsSyncing(false);
    }
  };

  const handleCreateNamedSlot = async () => {
    const defaultTitle = `Progress Save · ${new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`;
    const title = newSlotTitle.trim() || defaultTitle;
    setIsSyncing(true);
    setAuthError(null);
    setActionMessage(null);
    try {
      const res = await saveNamedSlotToFirestore(title, {
        chats,
        settings,
        userProfile: formData,
      });
      if (res.ok && res.slot) {
        setOverview(prev => ({
          ...prev,
          slots: [res.slot!, ...prev.slots.filter(s => s.id !== res.slot!.id)],
        }));
        setNewSlotTitle('');
        setShowNewSlotInput(false);
        setActionMessage(`Named slot "${title}" saved to Firestore!`);
        triggerHaptic('send');
      } else {
        setAuthError(res.error || 'Failed to save named slot.');
      }
    } finally {
      setIsSyncing(false);
    }
  };

  const executeRestoreSlot = async (slot: FirestoreCloudSlotMeta) => {
    setConfirmAction(null);
    setIsSyncing(true);
    setAuthError(null);
    setActionMessage(null);
    try {
      const res = await restoreNamedSlotFromFirestore(slot.id);
      if (res.ok && res.payload) {
        onRestoreState?.(res.payload.chats, res.payload.settings, res.payload.userProfile);
        triggerHaptic('send');
      } else {
        setAuthError(res.error || 'Failed to restore named slot.');
      }
    } finally {
      setIsSyncing(false);
    }
  };

  const executeDeleteSlot = async (slot: FirestoreCloudSlotMeta) => {
    setConfirmAction(null);
    setIsSyncing(true);
    setAuthError(null);
    try {
      const res = await deleteNamedSlotFromFirestore(slot.id);
      if (res.ok) {
        setOverview(prev => ({
          ...prev,
          slots: prev.slots.filter(s => s.id !== slot.id),
        }));
        setActionMessage(`Deleted slot "${slot.title}".`);
        triggerHaptic('tap');
      } else {
        setAuthError(res.error || 'Failed to delete slot.');
      }
    } finally {
      setIsSyncing(false);
    }
  };

  const labelClass = 'text-[calc(var(--msg-font-size)-0.5px)] text-[#008069] font-medium block mb-1 uppercase tracking-tight';
  const inputClass = 'w-full outline-none text-[calc(var(--msg-font-size)+1.5px)] border-b app-border focus:border-[#00a884] pb-1.5 transition-all bg-transparent text-primary py-1 font-normal';

  return (
    <div data-app-panel="Your profile" className="fixed inset-0 h-[100dvh] md:h-full z-[3500] md:absolute md:inset-auto md:w-[440px] md:left-[64px] md:top-0 md:bottom-0 md:z-50 app-header border-r app-border flex flex-col overscroll-contain animate-in slide-in-from-left duration-300 shadow-xl overflow-hidden">
      <div className="h-[88px] sm:h-[108px] pt-[max(env(safe-area-inset-top),14px)] bg-[#008069] flex items-end px-3 sm:px-5 pb-3.5 sm:pb-5 text-white shrink-0">
        <div className="flex items-center gap-3 sm:gap-6">
          <button data-panel-close onClick={onClose} className="min-w-[44px] min-h-[44px] flex items-center justify-center -ml-1 rounded-full hover:bg-[#005c4b] active:scale-90 transition-all text-white" title="Back">
            <ArrowLeft size={22} />
          </button>
          <h2 className="text-[calc(var(--msg-font-size)+4px)] sm:text-[calc(var(--msg-font-size)+4.5px)] font-medium">Profile &amp; Google Sync</h2>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto overscroll-contain pb-[max(env(safe-area-inset-bottom),24px)]">
        {/* Avatar Section */}
        <div className="app-panel flex flex-col items-center py-5 sm:py-7 shadow-sm border-b app-border relative overflow-hidden">
          <div className="relative group mb-3.5 sm:mb-4">
            <img
              src={formData.avatar}
              alt="My Profile"
              onClick={() => setShowAvatarViewer(true)}
              title="View profile picture"
              className="w-32 h-32 sm:w-40 sm:h-40 rounded-full object-cover shadow-md border-4 border-white dark:border-[#222d34] bg-gray-50 cursor-pointer hover:brightness-95 transition-all"
            />
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                fileInputRef.current?.click();
              }}
              aria-label="Upload your profile picture"
              title="Upload new photo"
              className="absolute bottom-1 right-1 sm:bottom-1.5 sm:right-1.5 w-10 h-10 rounded-full bg-[#00a884] hover:bg-[#008069] text-white flex items-center justify-center shadow-lg border-2 border-white dark:border-[#111b21] active:scale-90 transition-transform cursor-pointer"
            >
              <Camera size={18} />
            </button>
            <input type="file" ref={fileInputRef} className="hidden" accept="image/*" onChange={handleFileChange} />
          </div>

          <h3 className="text-[calc(var(--msg-font-size)+4px)] text-primary font-medium text-center px-4">
            {formData.name || 'You'}
          </h3>
          {formData.status && (
            <p className="text-secondary text-xs mt-0.5 truncate max-w-[280px]">{formData.status}</p>
          )}

          {/* Compact 1-tap photo actions for mobile & desktop */}
          <div className="flex flex-wrap items-center justify-center gap-2 mt-3.5 px-4">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 text-xs font-medium min-h-[40px] px-3.5 py-2 rounded-full border app-border hover:bg-black/5 dark:hover:bg-white/5 text-primary transition-colors cursor-pointer"
            >
              <Camera size={14} className="text-[#00a884] shrink-0" />
              <span>Upload Photo</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setShowUrlInput(prev => !prev);
                setAvatarUrlError(null);
              }}
              className={`inline-flex items-center gap-1.5 text-xs font-medium min-h-[40px] px-3.5 py-2 rounded-full border transition-colors cursor-pointer ${
                showUrlInput
                  ? 'border-[#00a884] bg-[#00a884]/10 text-[#00a884]'
                  : 'app-border hover:bg-black/5 dark:hover:bg-white/5 text-primary'
              }`}
            >
              <LinkIcon size={14} className="text-[#00a884] shrink-0" />
              <span>Link URL</span>
            </button>
          </div>

          {showUrlInput && (
            <div className="w-full px-4 sm:px-8 mt-4">
              <div className="flex items-center gap-2 border-b border-[#00a884] pb-1">
                <Globe size={16} className="text-[#00a884] shrink-0" />
                <input
                  type="url"
                  className="flex-1 min-w-0 outline-none text-base sm:text-[calc(var(--msg-font-size)-0.5px)] bg-transparent text-primary px-1"
                  placeholder="Paste image URL (https://...)..."
                  value={urlValue}
                  onChange={(e) => {
                    setUrlValue(e.target.value);
                    if (avatarUrlError) setAvatarUrlError(null);
                  }}
                  onKeyDown={(e) => e.key === 'Enter' && handleApplyUrl()}
                />
                <button type="button" onClick={handleApplyUrl} className="min-w-[40px] min-h-[40px] flex items-center justify-center text-[#00a884] cursor-pointer shrink-0" title="Apply image URL"><Check size={18} /></button>
              </div>
              {avatarUrlError && (
                <p className="text-[11px] text-red-500 mt-1">{avatarUrlError}</p>
              )}
            </div>
          )}
        </div>

        {/* Media, Docs & Stickers Across Chats */}
        <SharedMediaStripCard
          summary={sharedMediaSummary}
          onOpenGallery={(tab) => setSharedGalleryTab(tab || 'media')}
          title="Media, docs & stickers"
        />

        {/* Profile Details Form */}
        <div className="mt-2 app-panel px-6 py-6 shadow-sm space-y-6 border-b app-border">
          <div>
            <label className={labelClass}>Your Name</label>
            <input
              type="text"
              value={formData.name}
              onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
              className={inputClass}
            />
          </div>

          <div>
            <label className={labelClass}>About</label>
            <input
              type="text"
              value={formData.about}
              onChange={(e) => setFormData(prev => ({ ...prev, about: e.target.value }))}
              className={inputClass}
            />
          </div>

          <div>
            <label className={labelClass}>Status</label>
            <input
              type="text"
              placeholder="e.g. Busy, At the gym, Available"
              value={formData.status}
              onChange={(e) => setFormData(prev => ({ ...prev, status: e.target.value }))}
              className={inputClass}
            />
          </div>

          <button
            onClick={handleSave}
            className="w-full py-2.5 rounded-lg flex items-center justify-center gap-2 font-medium bg-[#00a884] text-white hover:bg-[#005c4b] active:scale-95 shadow-sm transition-all text-[calc(var(--msg-font-size)-0.5px)]"
          >
            <Save size={16} />
            Save Profile Info
          </button>
        </div>

        {/* Google Account & Persistent Firestore Sync Section */}
        <div className="mt-2 app-panel px-6 py-6 shadow-sm border-b app-border space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-full bg-[#00a884]/10 text-[#00a884] flex items-center justify-center shrink-0">
                <Cloud size={18} />
              </div>
              <div className="min-w-0">
                <h3 className="font-semibold text-sm text-primary truncate">Google Account &amp; Cloud Sync</h3>
                <p className="text-xs text-secondary truncate">Optional persistent Firestore backups</p>
              </div>
            </div>

            {overview.accountUnlocked ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#00a884] bg-[#00a884]/10 px-2 py-0.5 rounded-full shrink-0">
                <Unlock size={11} /> Unlocked
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-secondary bg-black/5 dark:bg-white/5 px-2 py-0.5 rounded-full shrink-0">
                <Lock size={11} /> Locked
              </span>
            )}
          </div>

          {isCheckingSession ? (
            <div className="py-5 text-center text-xs text-secondary flex items-center justify-center gap-2">
              <Loader2 size={15} className="animate-spin text-[#00a884]" /> Checking cloud account status...
            </div>
          ) : !overview.accountUnlocked ? (
            <form onSubmit={handleUnlockAccount} className="space-y-3 pt-1">
              <p className="text-xs text-secondary leading-relaxed">
                Google Account sync is optional and passkey-protected. Your chats remain saved locally on this device. Enter your Cloud Account passkey to create a Google-linked account or sign in to save &amp; restore across devices.
              </p>
              <div className="flex items-center gap-2">
                <input
                  type="password"
                  aria-label="Account Passkey"
                  placeholder="Enter account passkey..."
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  className="flex-1 bg-[#f0f2f5] dark:bg-[#202c33] border app-border rounded-lg px-3 py-2 text-xs outline-none focus:border-[#00a884] text-primary"
                />
                <button
                  type="submit"
                  disabled={isUnlocking}
                  className="px-4 py-2 bg-[#00a884] hover:bg-[#005c4b] text-white text-xs font-semibold rounded-lg transition-colors flex items-center gap-1.5 disabled:opacity-50"
                >
                  {isUnlocking ? <Loader2 size={13} className="animate-spin" /> : <Unlock size={13} />}
                  Unlock
                </button>
              </div>
              {passcodeError && (
                <p className="text-xs text-red-500 flex items-center gap-1">
                  <AlertCircle size={13} className="shrink-0" /> {passcodeError}
                </p>
              )}
            </form>
          ) : !overview.account ? (
            <div className="space-y-3 pt-1">
              <div className="flex items-center justify-between gap-2 text-xs text-secondary">
                <span>Passkey verified. Sign in to an existing Google Cloud Account or create a new one.</span>
                <button
                  type="button"
                  onClick={handleLockAccount}
                  className="inline-flex items-center gap-1 text-secondary hover:text-primary px-2 py-1 rounded hover:bg-black/5 dark:hover:bg-white/5 shrink-0"
                  title="Lock Cloud Account section"
                >
                  <Lock size={12} /> Lock
                </button>
              </div>

              {authError && (
                <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/20 text-xs text-red-500 flex items-start gap-2">
                  <AlertCircle size={14} className="shrink-0 mt-0.5" />
                  <span>{authError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={isAuthenticating}
                  onClick={handleGoogleSignIn}
                  className="py-2.5 px-3 rounded-lg bg-[#00a884] hover:bg-[#005c4b] text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-50 shadow-sm"
                >
                  {isAuthenticating ? <Loader2 size={14} className="animate-spin" /> : <LogIn size={14} />}
                  Sign in with Google
                </button>

                <button
                  type="button"
                  disabled={isAuthenticating}
                  onClick={handleGoogleCreateAccount}
                  className="py-2.5 px-3 rounded-lg border border-[#00a884] text-[#00a884] hover:bg-[#00a884]/10 text-xs font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                >
                  {isAuthenticating ? <Loader2 size={14} className="animate-spin" /> : <UserPlus size={14} />}
                  Create Account
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4 pt-1">
              {/* Signed-in Google User Card */}
              <div className="p-3 rounded-lg bg-[#f0f2f5]/80 dark:bg-[#202c33]/80 border app-border flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  {overview.account.photoURL ? (
                    <img
                      src={overview.account.photoURL}
                      alt={overview.account.displayName}
                      className="w-9 h-9 rounded-full object-cover border app-border shrink-0"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <div className="w-9 h-9 rounded-full bg-[#00a884]/15 text-[#00a884] flex items-center justify-center text-xs font-bold shrink-0">
                      {(overview.account.displayName || 'G').slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-primary truncate">{overview.account.displayName}</p>
                    <p className="text-[11px] text-secondary truncate">{overview.account.email}</p>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => void refreshCloudSession()}
                    disabled={isSyncing}
                    className="p-1.5 text-secondary hover:text-primary rounded-full hover:bg-black/5 dark:hover:bg-white/5"
                    title="Refresh cloud state"
                  >
                    <RefreshCw size={13} className={isSyncing ? 'animate-spin' : ''} />
                  </button>
                  <button
                    type="button"
                    onClick={handleGoogleSignOut}
                    disabled={isSyncing}
                    className="px-2 py-1 text-[11px] font-medium text-secondary hover:text-primary rounded hover:bg-black/5 dark:hover:bg-white/5 flex items-center gap-1"
                    title="Sign out of Google (keeps local data)"
                  >
                    <LogOut size={12} /> Sign Out
                  </button>
                  <button
                    type="button"
                    onClick={handleLockAccount}
                    disabled={isSyncing}
                    className="p-1.5 text-secondary hover:text-primary rounded-full hover:bg-black/5 dark:hover:bg-white/5"
                    title="Sign out & lock passkey"
                  >
                    <Lock size={12} />
                  </button>
                </div>
              </div>

              {actionMessage && (
                <div className="p-2.5 rounded-lg bg-[#00a884]/10 text-xs text-[#00a884] font-medium flex items-start gap-1.5">
                  <Check size={14} className="shrink-0 mt-0.5" /> <span>{actionMessage}</span>
                </div>
              )}

              {authError && (
                <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/20 text-xs text-red-500 flex items-start gap-1.5">
                  <AlertCircle size={14} className="shrink-0 mt-0.5" /> <span>{authError}</span>
                </div>
              )}

              {/* Device vs Cloud Snapshot Comparison */}
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="p-2.5 rounded-lg border app-border bg-black/[0.02] dark:bg-white/[0.02]">
                  <span className="uppercase font-bold text-secondary tracking-wider block mb-0.5">This Device</span>
                  <span className="font-semibold text-primary block">
                    {deviceSummary.chatCount} chats · {deviceSummary.messageCount} msgs
                  </span>
                  <span className="text-secondary">{deviceSummary.personaCount} personas</span>
                </div>
                <div className="p-2.5 rounded-lg border app-border bg-black/[0.02] dark:bg-white/[0.02]">
                  <span className="uppercase font-bold text-secondary tracking-wider block mb-0.5">Cloud Account</span>
                  {overview.primaryBackup ? (
                    <>
                      <span className="font-semibold text-[#00a884] block">
                        {overview.primaryBackup.chatCount} chats · {overview.primaryBackup.messageCount} msgs
                      </span>
                      <span className="text-secondary block truncate">
                        {formatDateLabel(overview.primaryBackup.updatedAt)}
                      </span>
                    </>
                  ) : (
                    <span className="text-secondary block">Empty — not saved yet</span>
                  )}
                </div>
              </div>

              {/* Explicit Confirmation Banner before Overwriting or Restoring */}
              {confirmAction && (
                <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 space-y-2.5 animate-in fade-in duration-150">
                  <div className="flex items-start gap-2 text-xs text-primary">
                    <ShieldAlert size={16} className="text-amber-500 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      {confirmAction.type === 'overwrite-primary' && (
                        <>
                          <p className="font-semibold">Overwrite your Google Cloud backup?</p>
                          <p className="text-[11px] text-secondary">
                            Replaces saved cloud data ({overview.primaryBackup?.chatCount || 0} chats · {overview.primaryBackup?.messageCount || 0} msgs) with this device&apos;s current data ({deviceSummary.chatCount} chats · {deviceSummary.messageCount} msgs). Your device chats stay untouched.
                          </p>
                        </>
                      )}
                      {confirmAction.type === 'restore-primary' && (
                        <>
                          <p className="font-semibold">Load Cloud backup onto this device?</p>
                          <p className="text-[11px] text-secondary">
                            Replaces current device data ({deviceSummary.chatCount} chats · {deviceSummary.messageCount} msgs) with your Google Cloud backup ({overview.primaryBackup?.chatCount || 0} chats · {overview.primaryBackup?.messageCount || 0} msgs). Save a named slot first if you want to keep both.
                          </p>
                        </>
                      )}
                      {confirmAction.type === 'restore-slot' && (
                        <>
                          <p className="font-semibold">Restore slot &ldquo;{confirmAction.slot.title}&rdquo;?</p>
                          <p className="text-[11px] text-secondary">
                            Replaces current device data ({deviceSummary.chatCount} chats) with this slot ({confirmAction.slot.chatCount} chats · {confirmAction.slot.messageCount} msgs).
                          </p>
                        </>
                      )}
                      {confirmAction.type === 'delete-slot' && (
                        <>
                          <p className="font-semibold">Delete slot &ldquo;{confirmAction.slot.title}&rdquo;?</p>
                          <p className="text-[11px] text-secondary">
                            Permanently removes this saved snapshot from your Google Firestore storage.
                          </p>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmAction(null)}
                      className="px-2.5 py-1 text-xs text-secondary hover:text-primary"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={isSyncing}
                      onClick={() => {
                        if (confirmAction.type === 'overwrite-primary') void executeOverwriteCloud();
                        else if (confirmAction.type === 'restore-primary') void executeRestorePrimary();
                        else if (confirmAction.type === 'restore-slot') void executeRestoreSlot(confirmAction.slot);
                        else if (confirmAction.type === 'delete-slot') void executeDeleteSlot(confirmAction.slot);
                      }}
                      className={`px-3 py-1 rounded text-xs font-semibold text-white flex items-center gap-1 disabled:opacity-50 ${
                        confirmAction.type === 'delete-slot' ? 'bg-red-500 hover:bg-red-600' : 'bg-[#00a884] hover:bg-[#005c4b]'
                      }`}
                    >
                      {isSyncing && <Loader2 size={12} className="animate-spin" />}
                      {confirmAction.type === 'overwrite-primary' && 'Confirm Overwrite Cloud'}
                      {confirmAction.type === 'restore-primary' && 'Confirm Restore to Device'}
                      {confirmAction.type === 'restore-slot' && 'Confirm Restore Slot'}
                      {confirmAction.type === 'delete-slot' && 'Delete Slot'}
                    </button>
                  </div>
                </div>
              )}

              {/* Primary Overwrite & Restore Actions */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={handleClickOverwriteCloud}
                  className="py-2 px-3 rounded-lg bg-[#00a884] hover:bg-[#005c4b] text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  {isSyncing ? <Loader2 size={13} className="animate-spin" /> : <UploadCloud size={14} />}
                  {overview.primaryBackup ? 'Overwrite Cloud Save' : 'Save Device to Cloud'}
                </button>

                <button
                  type="button"
                  disabled={isSyncing || !overview.primaryBackup}
                  onClick={() => setConfirmAction({ type: 'restore-primary' })}
                  className="py-2 px-3 rounded-lg border app-border text-primary hover:bg-black/5 dark:hover:bg-white/5 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-40"
                >
                  <DownloadCloud size={14} />
                  Load Cloud to Device
                </button>
              </div>

              {/* Optional Named Save Slots inside Firestore */}
              <div className="pt-2 border-t app-border space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-secondary">
                    Named Save Slots (Firestore)
                  </span>
                </div>

                {showNewSlotInput ? (
                  <div className="p-3 bg-[#f0f2f5] dark:bg-[#202c33] rounded-lg border app-border space-y-2 animate-in fade-in duration-150">
                    <label className="text-[11px] uppercase font-bold text-secondary block">Slot Title / Note</label>
                    <input
                      type="text"
                      placeholder="e.g. Chapter 3, Before Reset, Kyoto Trip"
                      value={newSlotTitle}
                      onChange={(e) => setNewSlotTitle(e.target.value)}
                      className="w-full bg-white dark:bg-[#111b21] border app-border rounded px-2.5 py-1.5 text-xs text-primary outline-none focus:border-[#00a884]"
                      autoFocus
                    />
                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setShowNewSlotInput(false)}
                        className="px-2.5 py-1 text-xs text-secondary hover:text-primary transition-colors"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isSyncing}
                        onClick={handleCreateNamedSlot}
                        className="px-3 py-1 bg-[#00a884] text-white text-xs font-semibold rounded hover:bg-[#005c4b] transition-colors flex items-center gap-1 disabled:opacity-50"
                      >
                        {isSyncing ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
                        Save Slot
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={isSyncing}
                    onClick={() => setShowNewSlotInput(true)}
                    className="w-full py-2 border border-dashed border-[#00a884] text-[#00a884] hover:bg-[#00a884]/5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                  >
                    <Plus size={14} /> Save Current State as Named Slot
                  </button>
                )}

                <div className="space-y-2">
                  {overview.slots.length === 0 ? (
                    <div className="py-4 text-center text-xs text-secondary border app-border rounded-lg bg-black/[0.02] dark:bg-white/[0.02]">
                      No named slots saved yet.
                    </div>
                  ) : (
                    overview.slots.map((slot) => (
                      <div
                        key={slot.id}
                        className="p-3 bg-[#f0f2f5]/80 dark:bg-[#202c33]/80 rounded-lg border app-border space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <span className="font-semibold text-xs text-primary block truncate max-w-[230px]">
                              {slot.title}
                            </span>
                            <span className="text-[10px] text-secondary flex items-center gap-1 mt-0.5">
                              <Calendar size={10} /> {formatDateLabel(slot.updatedAt || slot.createdAt)}
                            </span>
                          </div>
                          <span className="text-[10px] font-medium text-secondary bg-black/5 dark:bg-white/5 px-2 py-0.5 rounded-full shrink-0">
                            {slot.chatCount} chats · {slot.messageCount} msgs
                          </span>
                        </div>

                        <div className="flex items-center justify-end gap-2 pt-1 border-t border-black/5 dark:border-white/5">
                          <button
                            type="button"
                            disabled={isSyncing}
                            onClick={() => setConfirmAction({ type: 'restore-slot', slot })}
                            className="px-2.5 py-1 bg-[#00a884]/10 hover:bg-[#00a884]/20 text-[#00a884] text-[11px] font-semibold rounded transition-colors flex items-center gap-1"
                          >
                            <RefreshCw size={11} /> Restore
                          </button>
                          <button
                            type="button"
                            disabled={isSyncing}
                            onClick={() => setConfirmAction({ type: 'delete-slot', slot })}
                            className="p-1 text-secondary hover:text-red-500 rounded transition-colors"
                            title="Delete slot"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {showAvatarViewer && (
        <ProfilePictureModal
          imageSrc={formData.avatar}
          subjectName={formData.name || 'You'}
          subtitle="Your profile photo"
          onClose={() => setShowAvatarViewer(false)}
          onUpdateAvatar={handleAvatarUpdate}
        />
      )}

      {sharedGalleryTab && (
        <SharedMediaGalleryModal
          title="Media, docs & stickers"
          subtitle="Across all chats"
          summary={sharedMediaSummary}
          initialTab={sharedGalleryTab}
          showChatBadge
          onCreateMomentFromMedia={
            onCreateMomentFromGallery
              ? (photos) => {
                  setSharedGalleryTab(null);
                  onCreateMomentFromGallery(photos);
                }
              : undefined
          }
          onClose={() => setSharedGalleryTab(null)}
        />
      )}
    </div>
  );
};
