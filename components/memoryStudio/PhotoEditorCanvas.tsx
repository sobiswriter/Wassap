import React, { useEffect, useRef, useState } from 'react';
import {
  Undo2,
  Redo2,
  RotateCcw,
  RotateCw,
  FlipHorizontal2,
  FlipVertical2,
  Download,
  Save,
  Send,
  Eye,
  Sliders,
  Crop,
  Frame,
  Type,
  Sparkles,
  Upload,
  Camera,
  Image as ImageIcon,
} from 'lucide-react';
import { CameraCaptureModal } from '../CameraCaptureModal';
import { dataUrlToFile } from '../../utils/curatedCamera';
import type { PhotoEditorCropAspect, PhotoEditorFrame, PhotoEditorState } from '../../types';
import {
  DEFAULT_EDITOR_STATE,
  EDITOR_FILTER_PRESETS,
  isDefaultEditorState,
  renderEditorToDataUrl,
  renderPhotoEditorCanvas,
} from '../../utils/photoEditor';
import {
  MOMENT_KIND_LABELS,
  type MomentKindFilter,
  type UnifiedMomentItem,
} from '../../utils/momentsGallery';

interface PhotoEditorCanvasProps {
  sourceDataUrl?: string | null;
  sourceLabel?: string;
  initialLocation?: string;
  initialDate?: string;
  initialCaption?: string;
  canReplace?: boolean;
  galleryItems?: UnifiedMomentItem[];
  galleryUrls?: Record<string, string>;
  onSelectGalleryItem?: (item: UnifiedMomentItem, dataUrl: string) => void;
  onSaveCopy?: (dataUrl: string, caption?: string) => void;
  onReplace?: (dataUrl: string, caption?: string) => void;
  onSendToChat?: (dataUrl: string, caption?: string) => void;
  onPickLocalFile?: (dataUrl: string) => void;
  onOpenStudioPicker?: () => void;
}

type ToolTab = 'presets' | 'adjust' | 'crop' | 'frame' | 'stamp';

const ADJUST_SLIDERS: Array<{ key: keyof PhotoEditorState; label: string; min: number; max: number }> = [
  { key: 'exposure', label: 'Exposure', min: -100, max: 100 },
  { key: 'contrast', label: 'Contrast', min: -100, max: 100 },
  { key: 'highlights', label: 'Highlights', min: -100, max: 100 },
  { key: 'shadows', label: 'Shadows', min: -100, max: 100 },
  { key: 'warmth', label: 'Warmth', min: -100, max: 100 },
  { key: 'tint', label: 'Tint', min: -100, max: 100 },
  { key: 'saturation', label: 'Saturation', min: -100, max: 100 },
  { key: 'fade', label: 'Fade', min: 0, max: 100 },
  { key: 'grain', label: 'Film Grain', min: 0, max: 100 },
  { key: 'vignette', label: 'Vignette', min: 0, max: 100 },
  { key: 'softness', label: 'Soft Blend', min: 0, max: 100 },
];

const CROP_OPTIONS: Array<{ id: PhotoEditorCropAspect; label: string }> = [
  { id: 'free', label: 'Free' },
  { id: '1:1', label: '1:1' },
  { id: '4:5', label: '4:5' },
  { id: '3:4', label: '3:4' },
  { id: '16:9', label: '16:9' },
];

const FRAME_OPTIONS: Array<{ id: PhotoEditorFrame; label: string }> = [
  { id: 'none', label: 'None' },
  { id: 'polaroid', label: 'Polaroid' },
  { id: 'film', label: 'Film Strip' },
  { id: 'postcard', label: 'Postcard' },
  { id: 'minimal', label: 'Minimal' },
];

export const PhotoEditorCanvas: React.FC<PhotoEditorCanvasProps> = ({
  sourceDataUrl,
  sourceLabel,
  initialLocation = '',
  initialDate = '',
  initialCaption = '',
  canReplace = false,
  galleryItems = [],
  galleryUrls = {},
  onSelectGalleryItem,
  onSaveCopy,
  onReplace,
  onSendToChat,
  onPickLocalFile,
  onOpenStudioPicker,
}) => {
  const initialState: PhotoEditorState = {
    ...DEFAULT_EDITOR_STATE,
    dateText: initialDate || new Date().toISOString().slice(0, 10),
    locationText: initialLocation,
    captionText: initialCaption,
  };

  const [history, setHistory] = useState<PhotoEditorState[]>([initialState]);
  const [historyIdx, setHistoryIdx] = useState(0);
  const [activeTab, setActiveTab] = useState<ToolTab>('presets');
  const [showCamera, setShowCamera] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [loadedImg, setLoadedImg] = useState<HTMLImageElement | null>(null);
  const [activeAdjustKey, setActiveAdjustKey] = useState<keyof PhotoEditorState>('warmth');
  const [pickerFilter, setPickerFilter] = useState<MomentKindFilter>('all');
  const [statusNote, setStatusNote] = useState('');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const state = history[historyIdx] || DEFAULT_EDITOR_STATE;

  const commitState = (next: PhotoEditorState) => {
    setHistory((prev) => [...prev.slice(0, historyIdx + 1), next].slice(-30));
    setHistoryIdx((prev) => Math.min(29, prev + 1));
  };

  const patchState = (patch: Partial<PhotoEditorState>) => {
    commitState({ ...state, ...patch });
  };

  useEffect(() => {
    if (!sourceDataUrl) {
      setLoadedImg(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => setLoadedImg(img);
    img.src = sourceDataUrl;
    setHistory([
      {
        ...DEFAULT_EDITOR_STATE,
        dateText: initialDate || new Date().toISOString().slice(0, 10),
        locationText: initialLocation,
        captionText: initialCaption,
      },
    ]);
    setHistoryIdx(0);
    setStatusNote('');
  }, [sourceDataUrl]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !loadedImg) return;
    renderPhotoEditorCanvas(
      canvas,
      loadedImg,
      comparing ? DEFAULT_EDITOR_STATE : state,
      1080
    );
  }, [loadedImg, state, comparing]);

  const handleUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onPickLocalFile?.(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const exportImage = (format: 'image/jpeg' | 'image/png' = 'image/jpeg') => {
    if (!loadedImg) return null;
    return renderEditorToDataUrl(loadedImg, state, format, 0.92, 1440);
  };

  const flashNote = (msg: string) => {
    setStatusNote(msg);
    window.setTimeout(() => setStatusNote((c) => (c === msg ? '' : c)), 2500);
  };

  const handleDownload = (format: 'image/jpeg' | 'image/png') => {
    const url = exportImage(format);
    if (!url) return;
    const ext = format === 'image/png' ? 'png' : 'jpg';
    const filename = `wassap-moment-${Date.now()}.${ext}`;
    try {
      const file = dataUrlToFile(url, filename);
      const blobUrl = URL.createObjectURL(file);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);
    } catch {
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
    flashNote('Saved to device!');
  };

  if (!sourceDataUrl) {
    if (galleryItems.length > 0 && onSelectGalleryItem) {
      const visible = pickerFilter === 'all'
        ? galleryItems
        : galleryItems.filter((it) => it.kind === pickerFilter);
      return (
        <div data-editor-gallery="true" className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="px-3 py-2.5 border-b app-border space-y-2 shrink-0 bg-white/60 dark:bg-[#0b141a]/80 backdrop-blur-sm">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-[13.5px] font-semibold text-primary truncate">
                  Tap any photo to edit
                </h3>
                <p className="text-[10.5px] text-secondary truncate">
                  {galleryItems.length} moments ready · 100% local &amp; free
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowCamera(true)}
                  aria-label="Open Camera"
                  className="px-2.5 py-1.5 rounded-lg border app-border text-[11px] font-semibold text-primary inline-flex items-center gap-1 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                >
                  <Camera size={13} />
                  <span className="hidden sm:inline">Camera</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-2.5 py-1.5 rounded-lg bg-[#00a884] hover:bg-[#009475] text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Upload size={13} /> Upload
                </button>
              </div>
            </div>
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {([
                ['all', 'All'],
                ['curated', 'Curated'],
                ['generated', 'AI'],
                ['edited', 'Edited'],
                ['raw', 'Raw'],
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setPickerFilter(id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer border ${
                    pickerFilter === id
                      ? 'bg-[#00a884] border-[#00a884] text-white'
                      : 'app-border text-primary hover:bg-black/5 dark:hover:bg-white/5'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto overscroll-contain p-2.5 sm:p-4 pb-[max(env(safe-area-inset-bottom),24px)]">
            {visible.length === 0 ? (
              <div className="py-14 text-center space-y-1.5">
                <p className="text-[13px] font-medium text-primary">No photos in this filter</p>
                <p className="text-[11.5px] text-secondary">Switch filter or upload one from your device.</p>
              </div>
            ) : (
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-1.5 sm:gap-2.5">
                {visible.map((it) => {
                  const src = it.inlineUrl || (it.mediaId ? galleryUrls[it.mediaId] : undefined);
                  return (
                    <button
                      key={it.id}
                      type="button"
                      disabled={!src}
                      onClick={() => src && onSelectGalleryItem(it, src)}
                      className="relative aspect-[3/4] rounded-xl overflow-hidden bg-black/10 dark:bg-white/[0.04] ring-1 ring-black/[0.06] dark:ring-white/[0.08] hover:ring-2 hover:ring-[#00a884] active:scale-[0.97] transition-all cursor-pointer disabled:opacity-40 group"
                      title={it.caption || it.chatName || it.kind}
                    >
                      {src ? (
                        <img
                          src={src}
                          alt={it.caption || it.kind}
                          className="w-full h-full object-cover group-hover:scale-[1.04] transition-transform duration-300"
                          loading="lazy"
                        />
                      ) : (
                        <div className="w-full h-full animate-pulse bg-black/10 dark:bg-white/[0.06]" />
                      )}
                      <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-black/55 backdrop-blur-xs text-white text-[8.5px] font-semibold uppercase tracking-wider">
                        {MOMENT_KIND_LABELS[it.kind]}
                      </span>
                      {(it.caption || it.chatName) && (
                        <span className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent px-1.5 pt-3 pb-1 text-[9.5px] text-white/95 truncate text-left">
                          {it.caption || it.chatName}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleUpload} />
          {showCamera && (
            <CameraCaptureModal
              title="Capture photo to edit"
              primaryActionLabel="Open in editor"
              onCapture={(dataUrl) => onPickLocalFile?.(dataUrl)}
              onClose={() => setShowCamera(false)}
            />
          )}
        </div>
      );
    }

    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-3">
        <div className="w-14 h-14 rounded-2xl bg-[#00a884]/12 text-[#00a884] dark:text-[#21c063] flex items-center justify-center">
          <Upload size={26} />
        </div>
        <h3 className="text-[15px] font-semibold text-primary">Open a photo to edit</h3>
        <p className="text-[12px] text-secondary max-w-[260px]">
          100% local editor — crop, match lighting & grain, Polaroid frames, and date stamps with zero AI cost.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-4 py-2.5 rounded-xl bg-[#00a884] hover:bg-[#009475] text-white text-[13px] font-semibold cursor-pointer"
          >
            Choose photo from device
          </button>
          {onOpenStudioPicker && (
            <button
              type="button"
              onClick={onOpenStudioPicker}
              className="px-4 py-2.5 rounded-xl border border-[#00a884]/50 bg-[#00a884]/10 text-[#008069] dark:text-[#21c063] text-[13px] font-semibold inline-flex items-center gap-1.5 hover:bg-[#00a884]/20 cursor-pointer"
            >
              <ImageIcon size={15} /> From Studio
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowCamera(true)}
            className="px-4 py-2.5 rounded-xl border app-border text-primary text-[13px] font-semibold inline-flex items-center gap-1.5 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >
            <Camera size={15} /> Open Camera
          </button>
        </div>
        <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleUpload} />
        {showCamera && (
          <CameraCaptureModal
            title="Capture photo to edit"
            primaryActionLabel="Open in editor"
            onCapture={(dataUrl) => onPickLocalFile?.(dataUrl)}
            onClose={() => setShowCamera(false)}
          />
        )}
      </div>
    );
  }

  const activeSliderDef =
    ADJUST_SLIDERS.find((s) => s.key === activeAdjustKey) || ADJUST_SLIDERS[4];
  const activeSliderVal = Number(state[activeSliderDef.key] ?? 0);

  return (
    <div data-editor-canvas="true" className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
      {/* Preview Stage */}
      <div className="flex-1 min-h-0 flex flex-col bg-[#0b1014] relative overflow-hidden">
        {/* Top Editor Action Bar */}
        <div className="px-2.5 py-2 flex items-center justify-between gap-2 bg-black/40 border-b border-white/10 shrink-0">
          <div className="flex items-center gap-1 min-w-0">
            <button
              type="button"
              disabled={historyIdx <= 0}
              onClick={() => setHistoryIdx((i) => Math.max(0, i - 1))}
              aria-label="Undo edit"
              className="w-8 h-8 rounded-lg text-white/90 hover:bg-white/10 disabled:opacity-30 flex items-center justify-center cursor-pointer"
            >
              <Undo2 size={16} />
            </button>
            <button
              type="button"
              disabled={historyIdx >= history.length - 1}
              onClick={() => setHistoryIdx((i) => Math.min(history.length - 1, i + 1))}
              aria-label="Redo edit"
              className="w-8 h-8 rounded-lg text-white/90 hover:bg-white/10 disabled:opacity-30 flex items-center justify-center cursor-pointer"
            >
              <Redo2 size={16} />
            </button>
            <button
              type="button"
              disabled={isDefaultEditorState(state)}
              onClick={() => commitState({ ...initialState })}
              aria-label="Reset edits"
              title="Reset"
              className="w-8 h-8 rounded-lg text-white/90 hover:bg-white/10 disabled:opacity-30 flex items-center justify-center cursor-pointer"
            >
              <RotateCcw size={15} />
            </button>
            {sourceLabel && (
              <span className="hidden sm:inline text-[11px] text-white/60 truncate ml-1">{sourceLabel}</span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onPointerDown={() => setComparing(true)}
              onPointerUp={() => setComparing(false)}
              onPointerLeave={() => setComparing(false)}
              onPointerCancel={() => setComparing(false)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium flex items-center gap-1 cursor-pointer select-none ${
                comparing ? 'bg-[#00a884] text-white' : 'bg-white/10 text-white/90 hover:bg-white/20'
              }`}
            >
              <Eye size={13} />
              <span className="hidden sm:inline">Hold </span>Before
            </button>
            {onOpenStudioPicker && (
              <button
                type="button"
                onClick={onOpenStudioPicker}
                aria-label="Pick photo from Studio"
                title="From Studio"
                className="w-8 h-8 rounded-lg bg-white/10 text-white/90 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                <ImageIcon size={14} />
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowCamera(true)}
              aria-label="Take another photo with camera"
              title="Open Camera Studio"
              className="w-8 h-8 rounded-lg bg-white/10 text-white/90 hover:bg-white/20 flex items-center justify-center cursor-pointer"
            >
              <Camera size={14} />
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Open another photo"
              className="w-8 h-8 rounded-lg bg-white/10 text-white/90 hover:bg-white/20 flex items-center justify-center cursor-pointer"
            >
              <Upload size={14} />
            </button>
            <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleUpload} />
            {showCamera && (
              <CameraCaptureModal
                title="Capture photo to edit"
                primaryActionLabel="Open in editor"
                onCapture={(dataUrl) => onPickLocalFile?.(dataUrl)}
                onClose={() => setShowCamera(false)}
              />
            )}
          </div>
        </div>

        {/* Canvas */}
        <div className="flex-1 min-h-0 flex items-center justify-center p-2.5 sm:p-4 overflow-hidden">
          <canvas
            ref={canvasRef}
            className="max-w-full max-h-full w-auto h-auto rounded-sm shadow-2xl object-contain"
          />
          {comparing && (
            <span className="absolute top-14 left-1/2 -translate-x-1/2 px-2.5 py-0.5 rounded-full bg-black/75 text-white text-[11px] font-medium pointer-events-none">
              Original
            </span>
          )}
          {statusNote && (
            <span className="absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-[#00a884] text-white text-[12px] font-medium shadow-lg pointer-events-none">
              {statusNote}
            </span>
          )}
        </div>
      </div>

      {/* Tool Inspector (Mobile bottom sheet / Desktop right sidebar) */}
      <div className="md:w-[320px] shrink-0 app-panel border-t md:border-t-0 md:border-l app-border flex flex-col max-h-[46dvh] md:max-h-none">
        {/* Category Tabs */}
        <div className="flex items-center border-b app-border overflow-x-auto no-scrollbar shrink-0">
          {([
            { id: 'presets', label: 'Presets', icon: Sparkles },
            { id: 'adjust', label: 'Adjust', icon: Sliders },
            { id: 'crop', label: 'Crop', icon: Crop },
            { id: 'frame', label: 'Frame', icon: Frame },
            { id: 'stamp', label: 'Stamp', icon: Type },
          ] as Array<{ id: ToolTab; label: string; icon: any }>).map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`flex-1 min-w-[60px] py-2 px-1 flex flex-col items-center gap-0.5 text-[10px] font-medium border-b-2 transition-colors cursor-pointer ${
                  active
                    ? 'border-[#00a884] text-[#00a884] dark:text-[#21c063]'
                    : 'border-transparent text-secondary hover:text-primary'
                }`}
              >
                <Icon size={15} />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Active Tool Controls */}
        <div className="flex-1 overflow-y-auto px-3 py-2.5 space-y-3">
          {activeTab === 'presets' && (
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-2 gap-1.5">
              {EDITOR_FILTER_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => patchState(p.patch)}
                  className="px-2 py-2 rounded-xl border app-border text-[12px] font-medium text-primary hover:border-[#00a884] hover:bg-[#00a884]/10 cursor-pointer truncate"
                >
                  {p.label}
                </button>
              ))}
            </div>
          )}

          {activeTab === 'adjust' && (
            <div className="space-y-3">
              {/* Mobile-friendly single active slider + chip selector */}
              <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                {ADJUST_SLIDERS.map((s) => {
                  const val = Number(state[s.key] ?? 0);
                  const active = activeAdjustKey === s.key;
                  return (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => setActiveAdjustKey(s.key)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0 border cursor-pointer ${
                        active
                          ? 'bg-[#00a884] border-[#00a884] text-white'
                          : val !== 0
                            ? 'border-[#00a884]/50 text-[#008069] dark:text-[#21c063]'
                            : 'app-border text-primary'
                      }`}
                    >
                      {s.label}{val !== 0 ? ` (${val > 0 ? `+${val}` : val})` : ''}
                    </button>
                  );
                })}
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-medium text-primary">{activeSliderDef.label}</span>
                  <span className="text-secondary tabular-nums">
                    {activeSliderVal > 0 ? `+${activeSliderVal}` : activeSliderVal}
                  </span>
                </div>
                <input
                  type="range"
                  aria-label={activeSliderDef.label}
                  min={activeSliderDef.min}
                  max={activeSliderDef.max}
                  value={activeSliderVal}
                  onChange={(e) => patchState({ [activeSliderDef.key]: Number(e.target.value) } as Partial<PhotoEditorState>)}
                  className="w-full accent-[#00a884] h-2 cursor-pointer"
                />
              </div>
            </div>
          )}

          {activeTab === 'crop' && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-1.5">
                {CROP_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => patchState({ cropAspect: opt.id })}
                    className={`px-3 py-1.5 rounded-xl text-[12px] font-medium border cursor-pointer ${
                      state.cropAspect === opt.id
                        ? 'bg-[#00a884] border-[#00a884] text-white'
                        : 'app-border text-primary hover:bg-black/5 dark:hover:bg-white/5'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => patchState({ rotateDeg: (((state.rotateDeg + 90) % 360) as 0 | 90 | 180 | 270) })}
                  className="py-2 rounded-xl border app-border text-[12px] text-primary flex items-center justify-center gap-1 cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
                >
                  <RotateCw size={14} /> 90°
                </button>
                <button
                  type="button"
                  onClick={() => patchState({ flipH: !state.flipH })}
                  className={`py-2 rounded-xl border text-[12px] flex items-center justify-center gap-1 cursor-pointer ${
                    state.flipH ? 'border-[#00a884] bg-[#00a884]/12 text-[#00a884]' : 'app-border text-primary'
                  }`}
                >
                  <FlipHorizontal2 size={14} /> Flip H
                </button>
                <button
                  type="button"
                  onClick={() => patchState({ flipV: !state.flipV })}
                  className={`py-2 rounded-xl border text-[12px] flex items-center justify-center gap-1 cursor-pointer ${
                    state.flipV ? 'border-[#00a884] bg-[#00a884]/12 text-[#00a884]' : 'app-border text-primary'
                  }`}
                >
                  <FlipVertical2 size={14} /> Flip V
                </button>
              </div>
              <div className="space-y-1">
                <div className="flex justify-between text-[12px]">
                  <span className="text-primary font-medium">Straighten</span>
                  <span className="text-secondary tabular-nums">{state.straightenDeg}°</span>
                </div>
                <input
                  type="range"
                  aria-label="Straighten"
                  min={-15}
                  max={15}
                  value={state.straightenDeg}
                  onChange={(e) => patchState({ straightenDeg: Number(e.target.value) })}
                  className="w-full accent-[#00a884] cursor-pointer"
                />
              </div>
            </div>
          )}

          {activeTab === 'frame' && (
            <div className="grid grid-cols-3 md:grid-cols-2 gap-1.5">
              {FRAME_OPTIONS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => patchState({ frame: f.id })}
                  className={`py-2 px-2 rounded-xl border text-[12px] font-medium cursor-pointer ${
                    state.frame === f.id
                      ? 'bg-[#00a884] border-[#00a884] text-white'
                      : 'app-border text-primary hover:bg-black/5 dark:hover:bg-white/5'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}

          {activeTab === 'stamp' && (
            <div className="space-y-2.5 text-[12px]">
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-1.5 text-primary shrink-0 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={state.showDateStamp}
                    onChange={(e) => patchState({ showDateStamp: e.target.checked })}
                    className="accent-[#00a884]"
                  />
                  Date
                </label>
                <input
                  type="text"
                  maxLength={24}
                  value={state.dateText}
                  onChange={(e) => patchState({ dateText: e.target.value, showDateStamp: true })}
                  placeholder="2026-12-30"
                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border app-border bg-transparent text-primary outline-none focus:border-[#00a884]"
                />
              </div>
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-1.5 text-primary shrink-0 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={state.showLocationStamp}
                    onChange={(e) => patchState({ showLocationStamp: e.target.checked })}
                    className="accent-[#00a884]"
                  />
                  Place
                </label>
                <input
                  type="text"
                  maxLength={40}
                  value={state.locationText}
                  onChange={(e) => patchState({ locationText: e.target.value, showLocationStamp: true })}
                  placeholder="Marine Drive"
                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border app-border bg-transparent text-primary outline-none focus:border-[#00a884]"
                />
              </div>
              <div className="space-y-1">
                <input
                  type="text"
                  maxLength={90}
                  value={state.captionText}
                  onChange={(e) => patchState({ captionText: e.target.value })}
                  placeholder="Write a keepsake caption..."
                  className="w-full px-2.5 py-1.5 rounded-lg border app-border bg-transparent text-primary outline-none focus:border-[#00a884]"
                />
                <div className="flex gap-1.5">
                  {(['clean', 'handwritten'] as const).map((style) => (
                    <button
                      key={style}
                      type="button"
                      onClick={() => patchState({ captionStyle: style })}
                      className={`flex-1 py-1 rounded-lg border text-[11px] font-medium cursor-pointer ${
                        state.captionStyle === style
                          ? 'border-[#00a884] bg-[#00a884]/12 text-[#00a884]'
                          : 'app-border text-secondary'
                      }`}
                    >
                      {style === 'clean' ? 'Clean' : 'Handwritten'}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Save / Export Row */}
        <div className="px-2.5 py-2 border-t app-border flex items-center gap-1.5 shrink-0 pb-[max(env(safe-area-inset-bottom),8px)]">
          {onSaveCopy && (
            <button
              type="button"
              onClick={() => {
                const url = exportImage('image/jpeg');
                if (url) {
                  onSaveCopy(url, state.captionText.trim() || undefined);
                  flashNote('Saved copy!');
                }
              }}
              className="flex-1 py-2 px-2 rounded-xl bg-[#00a884] hover:bg-[#009475] text-white text-[12px] font-semibold flex items-center justify-center gap-1 cursor-pointer min-w-0"
            >
              <Save size={13} className="shrink-0" />
              <span className="truncate">Save</span>
            </button>
          )}
          {canReplace && onReplace && (
            <button
              type="button"
              onClick={() => {
                const url = exportImage('image/jpeg');
                if (url) {
                  onReplace(url, state.captionText.trim() || undefined);
                  flashNote('Updated!');
                }
              }}
              className="py-2 px-2.5 rounded-xl border app-border text-primary text-[12px] font-medium cursor-pointer shrink-0"
            >
              Replace
            </button>
          )}
          {onSendToChat && (
            <button
              type="button"
              onClick={() => {
                const url = exportImage('image/jpeg');
                if (url) {
                  onSendToChat(url, state.captionText.trim() || undefined);
                  flashNote('Sent!');
                }
              }}
              aria-label="Send edited photo to chat"
              title="Send to chat"
              className="w-9 h-9 rounded-xl border app-border text-primary hover:bg-black/5 dark:hover:bg-white/5 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Send size={14} />
            </button>
          )}
          <button
            type="button"
            onClick={() => handleDownload('image/jpeg')}
            aria-label="Download edited JPEG"
            title="Download JPEG"
            className="w-9 h-9 rounded-xl border app-border text-primary hover:bg-black/5 dark:hover:bg-white/5 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <Download size={14} />
          </button>
        </div>
      </div>
    </div>
  );
};
