import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  EyeOff,
  Sliders,
  Crop,
  Frame,
  Type,
  Sparkles,
  Upload,
  Camera,
  Image as ImageIcon,
  Brush,
  Circle,
  Square,
  Lasso,
  MapPin,
  Eraser,
  Trash2,
  Wand2,
  UserCheck,
  Loader2,
  X,
} from 'lucide-react';
import { CameraCaptureModal } from '../CameraCaptureModal';
import { dataUrlToFile } from '../../utils/curatedCamera';
import { useBackHandler } from '../../utils/backStack';
import { generateCuratedMomentImage } from '../../services/geminiService';
import { pickClosestCuratorAspectRatio, type CuratorRefSlot } from '../../utils/photoCurator';
import type { AppSettings, Chat, PhotoEditorCropAspect, PhotoEditorFrame, PhotoEditorState } from '../../types';
import {
  DEFAULT_EDITOR_STATE,
  EDITOR_FILTER_PRESETS,
  isDefaultEditorState,
  renderEditorToDataUrl,
  renderPhotoEditorCanvas,
} from '../../utils/photoEditor';
import {
  AI_EDIT_COLORS,
  AI_EDIT_MAX_EXTRA_REFS,
  AI_EDIT_QUICK_CHIPS,
  AI_EDIT_REF_ROLES,
  buildAiEditPrompt,
  clamp01,
  drawAiAnnotationsOnContext,
  hitTestAnnotation,
  nextPinNumber,
  renderAnnotatedGuideDataUrl,
  type AiEditAnnotation,
  type AiEditMarkerColor,
  type AiEditPoint,
  type AiEditRefRole,
  type AiEditReference,
  type AiEditTool,
} from '../../utils/aiPhotoEditor';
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
  settings?: AppSettings;
  chats?: Chat[];
  activeChatId?: string;
  galleryItems?: UnifiedMomentItem[];
  galleryUrls?: Record<string, string>;
  onSelectGalleryItem?: (item: UnifiedMomentItem, dataUrl: string) => void;
  onSaveCopy?: (dataUrl: string, caption?: string) => void;
  onReplace?: (dataUrl: string, caption?: string) => void;
  onSendToChat?: (dataUrl: string, caption?: string) => void;
  onPickLocalFile?: (dataUrl: string) => void;
  onOpenStudioPicker?: () => void;
}

type ToolTab = 'ai' | 'presets' | 'adjust' | 'crop' | 'frame' | 'stamp';

const AI_TOOL_DEFS: Array<{ id: AiEditTool; label: string; icon: any }> = [
  { id: 'brush', label: 'Brush', icon: Brush },
  { id: 'circle', label: 'Circle', icon: Circle },
  { id: 'box', label: 'Box', icon: Square },
  { id: 'lasso', label: 'Lasso', icon: Lasso },
  { id: 'pin', label: 'Pin', icon: MapPin },
  { id: 'erase', label: 'Erase', icon: Eraser },
];

const BRUSH_SIZES: Array<{ id: string; label: string; value: number }> = [
  { id: 's', label: 'S', value: 0.025 },
  { id: 'm', label: 'M', value: 0.045 },
  { id: 'l', label: 'L', value: 0.075 },
];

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
  settings,
  chats = [],
  activeChatId,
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
  const [activeTab, setActiveTab] = useState<ToolTab>('ai');
  const [showCamera, setShowCamera] = useState(false);
  const [showRefCamera, setShowRefCamera] = useState(false);
  const [showRefPicker, setShowRefPicker] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [loadedImg, setLoadedImg] = useState<HTMLImageElement | null>(null);
  const [originalImg, setOriginalImg] = useState<HTMLImageElement | null>(null);
  const [activeAdjustKey, setActiveAdjustKey] = useState<keyof PhotoEditorState>('warmth');
  const [pickerFilter, setPickerFilter] = useState<MomentKindFilter>('all');
  const [statusNote, setStatusNote] = useState('');

  // AI Photo Editor state (non-destructive version stack + vector marks + multi-image references)
  const [aiStack, setAiStack] = useState<string[]>(() => (sourceDataUrl ? [sourceDataUrl] : []));
  const [aiIdx, setAiIdx] = useState(0);
  const [aiTool, setAiTool] = useState<AiEditTool>('brush');
  const [aiColor, setAiColor] = useState<AiEditMarkerColor>('coral');
  const [aiBrushSize, setAiBrushSize] = useState<number>(0.045);
  const [annotations, setAnnotations] = useState<AiEditAnnotation[]>([]);
  const [annotRedoStack, setAnnotRedoStack] = useState<AiEditAnnotation[][]>([]);
  const [annotUndoStack, setAnnotUndoStack] = useState<AiEditAnnotation[][]>([]);
  const [draftAnnotation, setDraftAnnotation] = useState<AiEditAnnotation | null>(null);
  const [showMarks, setShowMarks] = useState(true);
  const [aiInstruction, setAiInstruction] = useState('');
  const [aiRefs, setAiRefs] = useState<AiEditReference[]>([]);
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiError, setAiError] = useState('');

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const annotCanvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const refFileInputRef = useRef<HTMLInputElement>(null);
  const drawingRef = useRef<AiEditAnnotation | null>(null);
  const [canvasDims, setCanvasDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  useBackHandler(showRefPicker, () => setShowRefPicker(false));
  useBackHandler(showRefCamera, () => setShowRefCamera(false));

  const state = history[historyIdx] || DEFAULT_EDITOR_STATE;
  const activeImageUrl = aiStack[aiIdx] || sourceDataUrl || null;
  const activePersona = useMemo(
    () => chats.find((c) => c.id === activeChatId) || chats.find((c) => !c.isGroup) || null,
    [chats, activeChatId]
  );

  const commitState = (next: PhotoEditorState) => {
    setHistory((prev) => [...prev.slice(0, historyIdx + 1), next].slice(-30));
    setHistoryIdx((prev) => Math.min(29, prev + 1));
  };

  const patchState = (patch: Partial<PhotoEditorState>) => {
    commitState({ ...state, ...patch });
  };

  const pushAnnotations = useCallback((next: AiEditAnnotation[]) => {
    setAnnotUndoStack((prev) => [...prev.slice(-24), annotations]);
    setAnnotRedoStack([]);
    setAnnotations(next);
  }, [annotations]);

  useEffect(() => {
    if (!sourceDataUrl) {
      setAiStack([]);
      setAiIdx(0);
      setLoadedImg(null);
      setOriginalImg(null);
      setAnnotations([]);
      setAnnotUndoStack([]);
      setAnnotRedoStack([]);
      setAiRefs([]);
      setAiInstruction('');
      setAiError('');
      return;
    }
    setAiStack([sourceDataUrl]);
    setAiIdx(0);
    setAnnotations([]);
    setAnnotUndoStack([]);
    setAnnotRedoStack([]);
    setDraftAnnotation(null);
    setAiError('');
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

    const og = new Image();
    og.crossOrigin = 'anonymous';
    og.onload = () => setOriginalImg(og);
    og.src = sourceDataUrl;
  }, [sourceDataUrl]);

  useEffect(() => {
    if (!activeImageUrl) {
      setLoadedImg(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => setLoadedImg(img);
    img.src = activeImageUrl;
  }, [activeImageUrl]);

  const redrawAnnotations = useCallback(() => {
    const baseCanvas = canvasRef.current;
    const overlay = annotCanvasRef.current;
    if (!baseCanvas || !overlay) return;
    if (overlay.width !== baseCanvas.width || overlay.height !== baseCanvas.height) {
      overlay.width = baseCanvas.width;
      overlay.height = baseCanvas.height;
    }
    const ctx = overlay.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    if (!showMarks || comparing || activeTab !== 'ai') return;
    const list = draftAnnotation ? [...annotations, draftAnnotation] : annotations;
    if (list.length > 0) {
      drawAiAnnotationsOnContext(ctx, overlay.width, overlay.height, list);
    }
  }, [annotations, draftAnnotation, showMarks, comparing, activeTab]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const displayImg = comparing && originalImg ? originalImg : loadedImg;
    if (!canvas || !displayImg) return;
    renderPhotoEditorCanvas(
      canvas,
      displayImg,
      comparing ? DEFAULT_EDITOR_STATE : state,
      1080
    );
    setCanvasDims((prev) => (prev.w === canvas.width && prev.h === canvas.height ? prev : { w: canvas.width, h: canvas.height }));
    redrawAnnotations();
  }, [loadedImg, originalImg, state, comparing, redrawAnnotations]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const r = el.getBoundingClientRect();
      setStageSize((prev) => (Math.abs(prev.w - r.width) < 1 && Math.abs(prev.h - r.height) < 1 ? prev : { w: r.width, h: r.height }));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeImageUrl]);

  const fittedCanvasStyle = useMemo<React.CSSProperties>(() => {
    if (!canvasDims.w || !canvasDims.h || !stageSize.w || !stageSize.h) {
      return { maxWidth: '100%', maxHeight: '100%' };
    }
    const scale = Math.min(stageSize.w / canvasDims.w, stageSize.h / canvasDims.h);
    return {
      width: `${Math.max(40, Math.floor(canvasDims.w * scale))}px`,
      height: `${Math.max(40, Math.floor(canvasDims.h * scale))}px`,
    };
  }, [canvasDims, stageSize]);

  useEffect(() => {
    redrawAnnotations();
  }, [redrawAnnotations]);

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

  const getNormalizedPoint = (e: React.PointerEvent<HTMLCanvasElement>): AiEditPoint | null => {
    const overlay = annotCanvasRef.current;
    if (!overlay) return null;
    const rect = overlay.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: clamp01((e.clientX - rect.left) / rect.width),
      y: clamp01((e.clientY - rect.top) / rect.height),
    };
  };

  const handleAnnotPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activeTab !== 'ai' || comparing || !showMarks || aiGenerating) return;
    const pt = getNormalizedPoint(e);
    if (!pt) return;
    e.preventDefault();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}

    if (aiTool === 'erase') {
      const idx = [...annotations].reverse().findIndex((ann) => hitTestAnnotation(ann, pt));
      if (idx >= 0) {
        const realIdx = annotations.length - 1 - idx;
        pushAnnotations(annotations.filter((_, i) => i !== realIdx));
      }
      return;
    }

    if (aiTool === 'pin') {
      const num = nextPinNumber(annotations);
      pushAnnotations([
        ...annotations,
        {
          id: `pin_${Date.now().toString(36)}_${num}`,
          kind: 'pin',
          color: aiColor,
          points: [pt],
          pinNumber: num,
        },
      ]);
      return;
    }

    const ann: AiEditAnnotation = {
      id: `mark_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      kind: aiTool,
      color: aiColor,
      points: aiTool === 'circle' || aiTool === 'box' ? [pt, pt] : [pt],
      ...(aiTool === 'brush' ? { size: aiBrushSize } : {}),
    };
    drawingRef.current = ann;
    setDraftAnnotation(ann);
  };

  const handleAnnotPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const active = drawingRef.current;
    if (!active) return;
    const pt = getNormalizedPoint(e);
    if (!pt) return;
    e.preventDefault();
    let updated: AiEditAnnotation;
    if (active.kind === 'circle' || active.kind === 'box') {
      updated = { ...active, points: [active.points[0], pt] };
    } else {
      const last = active.points[active.points.length - 1];
      if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 0.008) return;
      updated = { ...active, points: [...active.points.slice(-140), pt] };
    }
    drawingRef.current = updated;
    setDraftAnnotation(updated);
  };

  const finishAnnotStroke = (e?: React.PointerEvent<HTMLCanvasElement>) => {
    const active = drawingRef.current;
    if (!active) return;
    if (e) {
      try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
    }
    drawingRef.current = null;
    setDraftAnnotation(null);
    if ((active.kind === 'circle' || active.kind === 'box') && active.points.length >= 2) {
      const [a, b] = active.points;
      if (Math.hypot(b.x - a.x, b.y - a.y) < 0.015) return;
    }
    pushAnnotations([...annotations, active]);
  };

  const handleUndoAnnot = () => {
    if (!annotUndoStack.length) return;
    const prev = annotUndoStack[annotUndoStack.length - 1];
    setAnnotUndoStack((s) => s.slice(0, -1));
    setAnnotRedoStack((s) => [...s.slice(-24), annotations]);
    setAnnotations(prev);
  };

  const handleRedoAnnot = () => {
    if (!annotRedoStack.length) return;
    const next = annotRedoStack[annotRedoStack.length - 1];
    setAnnotRedoStack((s) => s.slice(0, -1));
    setAnnotUndoStack((s) => [...s.slice(-24), annotations]);
    setAnnotations(next);
  };

  const addAiReference = (dataUrl: string, role: AiEditRefRole, label?: string) => {
    if (!dataUrl?.trim()) return;
    if (aiRefs.length >= AI_EDIT_MAX_EXTRA_REFS) {
      setAiError(`Up to ${AI_EDIT_MAX_EXTRA_REFS} extra references can be attached at once.`);
      return;
    }
    setAiError('');
    setAiRefs((prev) => [
      ...prev,
      {
        id: `ref_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        dataUrl,
        role,
        label,
      },
    ]);
  };

  const handleRefFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        addAiReference(reader.result, 'object', file.name.slice(0, 28));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleApplyAiEdit = async () => {
    if (aiGenerating || !loadedImg || !activeImageUrl) return;
    const hasPinLabels = annotations.some((a) => a.kind === 'pin' && a.label?.trim());
    if (!aiInstruction.trim() && !hasPinLabels) {
      setAiError('Tell the AI what to edit (or tap a quick-fix chip above).');
      return;
    }

    setAiError('');
    setAiGenerating(true);
    try {
      // Bake any local crop/rotate/adjustments into [Image 1] so pixel positions match drawn marks 1:1,
      // while skipping text/date/location stamp overlays so the AI never burns garbled caption bars into the photo.
      const baseStateForAi: PhotoEditorState = {
        ...state,
        showDateStamp: false,
        showLocationStamp: false,
        captionText: '',
      };
      const baseDataUrl = isDefaultEditorState(baseStateForAi)
        ? activeImageUrl
        : renderEditorToDataUrl(loadedImg, baseStateForAi, 'image/jpeg', 0.9, 1080);

      const baseImgForGuide = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Could not prepare base photo for AI Edit.'));
        img.src = baseDataUrl;
      });

      const aspectRatio = pickClosestCuratorAspectRatio(
        baseImgForGuide.naturalWidth || baseImgForGuide.width,
        baseImgForGuide.naturalHeight || baseImgForGuide.height
      );

      const refSlots: CuratorRefSlot[] = [
        { role: 'scene', dataUrl: baseDataUrl, label: 'Base photo to edit' },
      ];
      if (annotations.length > 0) {
        const guideDataUrl = renderAnnotatedGuideDataUrl(baseImgForGuide, annotations, 1024);
        if (guideDataUrl) {
          refSlots.push({ role: 'extra', dataUrl: guideDataUrl, label: 'Marked edit guide' });
        }
      }
      for (const r of aiRefs.slice(0, AI_EDIT_MAX_EXTRA_REFS)) {
        refSlots.push({
          role: r.role === 'identity' ? 'persona' : r.role === 'outfit' ? 'outfit' : 'extra',
          dataUrl: r.dataUrl,
          label: r.label,
        });
      }

      const prompt = buildAiEditPrompt({
        instruction: aiInstruction,
        annotations,
        references: aiRefs,
        personaName: activePersona?.name,
      });

      const result = await generateCuratedMomentImage({
        refs: refSlots,
        prompt,
        aspectRatio,
        imageModel: settings?.selectedImageModel,
        personaName: activePersona?.name,
        settings,
        maxRefs: 6,
        primaryMaxEdge: 1024,
      });

      if (!result.ok || !result.imageData) {
        setAiError(result.error || 'AI Edit did not return an image. Your marks are kept — try again.');
        return;
      }

      const nextStack = [...aiStack.slice(0, aiIdx + 1), result.imageData].slice(-12);
      setAiStack(nextStack);
      setAiIdx(nextStack.length - 1);
      // Reset local sliders so edited image displays cleanly without double-applying prior crop/filters.
      setHistory([{ ...initialState }]);
      setHistoryIdx(0);
      setAnnotations([]);
      setAnnotUndoStack([]);
      setAnnotRedoStack([]);
      flashNote(`AI Edit ${nextStack.length - 1} applied!`);
    } catch (err: any) {
      setAiError(err?.message || 'Could not apply AI Edit. Please try again.');
    } finally {
      setAiGenerating(false);
    }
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
                  {galleryItems.length} moments ready · AI Edit &amp; local tools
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

        {/* Canvas + Live Pixel-Aligned AI Annotation Overlay */}
        <div className="flex-1 min-h-0 flex flex-col items-center justify-center p-2 sm:p-4 overflow-hidden gap-2">
          <div ref={stageRef} className="relative flex-1 min-h-0 w-full flex items-center justify-center overflow-hidden">
            <div className="relative shrink-0" style={fittedCanvasStyle}>
              <canvas
                ref={canvasRef}
                className="w-full h-full rounded-sm shadow-2xl block"
              />
              <canvas
                ref={annotCanvasRef}
                aria-label="AI Edit marking canvas"
                onPointerDown={handleAnnotPointerDown}
                onPointerMove={handleAnnotPointerMove}
                onPointerUp={finishAnnotStroke}
                onPointerCancel={finishAnnotStroke}
                className={`absolute inset-0 w-full h-full rounded-sm ${
                  activeTab === 'ai' && showMarks && !comparing
                    ? 'pointer-events-auto touch-none cursor-crosshair'
                    : 'pointer-events-none'
                }`}
              />
            </div>
          </div>

          {/* Floating AI Marking Toolbar (only visible inside AI Edit tab) */}
          {activeTab === 'ai' && (
            <div
              data-ai-edit-toolbar="true"
              className="w-full max-w-[680px] flex items-center gap-1.5 px-2 py-1.5 rounded-2xl bg-black/75 backdrop-blur-md border border-white/15 overflow-x-auto no-scrollbar shrink-0"
            >
              {AI_TOOL_DEFS.map((t) => {
                const Icon = t.icon;
                const active = aiTool === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    aria-label={t.label}
                    aria-pressed={active}
                    onClick={() => setAiTool(t.id)}
                    className={`px-2 py-1.5 rounded-xl text-[10.5px] font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors ${
                      active ? 'bg-[#00a884] text-white' : 'text-white/80 hover:bg-white/10'
                    }`}
                  >
                    <Icon size={13} />
                    <span>{t.label}</span>
                  </button>
                );
              })}

              <span className="w-[1px] h-5 bg-white/15 shrink-0 mx-0.5" />

              {AI_EDIT_COLORS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  aria-label={`${c.label} marker`}
                  aria-pressed={aiColor === c.id}
                  onClick={() => setAiColor(c.id)}
                  style={{ backgroundColor: c.stroke }}
                  className={`w-5 h-5 rounded-full shrink-0 cursor-pointer transition-transform ${
                    aiColor === c.id ? 'ring-2 ring-white scale-110' : 'opacity-70 hover:opacity-100'
                  }`}
                />
              ))}

              {aiTool === 'brush' && (
                <>
                  <span className="w-[1px] h-5 bg-white/15 shrink-0 mx-0.5" />
                  {BRUSH_SIZES.map((sz) => (
                    <button
                      key={sz.id}
                      type="button"
                      aria-label={`Brush size ${sz.label}`}
                      onClick={() => setAiBrushSize(sz.value)}
                      className={`w-6 h-6 rounded-lg text-[10px] font-bold shrink-0 cursor-pointer ${
                        aiBrushSize === sz.value ? 'bg-white text-black' : 'bg-white/10 text-white/80'
                      }`}
                    >
                      {sz.label}
                    </button>
                  ))}
                </>
              )}

              <span className="w-[1px] h-5 bg-white/15 shrink-0 mx-0.5" />

              <button
                type="button"
                disabled={annotUndoStack.length === 0}
                onClick={handleUndoAnnot}
                aria-label="Undo mark"
                title="Undo mark"
                className="w-7 h-7 rounded-lg text-white/85 hover:bg-white/10 disabled:opacity-30 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <Undo2 size={13} />
              </button>
              <button
                type="button"
                disabled={annotRedoStack.length === 0}
                onClick={handleRedoAnnot}
                aria-label="Redo mark"
                title="Redo mark"
                className="w-7 h-7 rounded-lg text-white/85 hover:bg-white/10 disabled:opacity-30 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <Redo2 size={13} />
              </button>
              <button
                type="button"
                onClick={() => setShowMarks((v) => !v)}
                aria-label={showMarks ? 'Hide marks' : 'Show marks'}
                title={showMarks ? 'Hide marks' : 'Show marks'}
                className="w-7 h-7 rounded-lg text-white/85 hover:bg-white/10 flex items-center justify-center shrink-0 cursor-pointer"
              >
                {showMarks ? <Eye size={13} /> : <EyeOff size={13} />}
              </button>
              <button
                type="button"
                disabled={annotations.length === 0}
                onClick={() => pushAnnotations([])}
                aria-label="Clear marks"
                title="Clear all marks"
                className="w-7 h-7 rounded-lg text-rose-300 hover:bg-rose-500/20 disabled:opacity-30 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <Trash2 size={13} />
              </button>
            </div>
          )}

          {comparing && (
            <span className="absolute top-14 left-1/2 -translate-x-1/2 px-2.5 py-0.5 rounded-full bg-black/75 text-white text-[11px] font-medium pointer-events-none">
              Original
            </span>
          )}
          {statusNote && (
            <span className="absolute top-14 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-[#00a884] text-white text-[12px] font-medium shadow-lg pointer-events-none">
              {statusNote}
            </span>
          )}
        </div>
      </div>

      {/* Tool Inspector (Mobile bottom sheet / Desktop right sidebar) */}
      <div className="md:w-[350px] shrink-0 app-panel border-t md:border-t-0 md:border-l app-border flex flex-col max-h-[48dvh] md:max-h-none">
        {/* Category Tabs */}
        <div className="flex items-center border-b app-border overflow-x-auto no-scrollbar shrink-0">
          {([
            { id: 'ai', label: 'AI Edit', icon: Wand2 },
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
                className={`flex-1 min-w-[56px] py-2 px-1 flex flex-col items-center gap-0.5 text-[10px] font-medium border-b-2 transition-colors cursor-pointer shrink-0 ${
                  active
                    ? 'border-[#00a884] text-[#00a884] dark:text-[#21c063]'
                    : 'border-transparent text-secondary hover:text-primary'
                }`}
              >
                <Icon size={15} />
                <span className="whitespace-nowrap">{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Active Tool Controls */}
        <div className="flex-1 overflow-y-auto px-3 py-2.5 space-y-3">
          {activeTab === 'ai' && (
            <div data-ai-edit-panel="true" className="space-y-2.5">
              {/* Non-destructive version strip (OG + Edit 1, Edit 2...) */}
              {aiStack.length > 1 && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                  {aiStack.map((url, idx) => (
                    <button
                      key={`${idx}-${url.slice(-16)}`}
                      type="button"
                      onClick={() => {
                        setAiIdx(idx);
                        setAnnotations([]);
                        setAnnotUndoStack([]);
                        setAnnotRedoStack([]);
                      }}
                      className={`relative w-11 h-11 rounded-lg overflow-hidden shrink-0 border-2 cursor-pointer ${
                        idx === aiIdx ? 'border-[#00a884]' : 'border-transparent opacity-70 hover:opacity-100'
                      }`}
                    >
                      <img src={url} alt={idx === 0 ? 'Original' : `AI Edit ${idx}`} className="w-full h-full object-cover" />
                      <span className="absolute bottom-0 inset-x-0 bg-black/70 text-white text-[8.5px] font-semibold text-center leading-tight py-[1px]">
                        {idx === 0 ? 'OG' : `E${idx}`}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {/* Quick fix chips */}
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                {AI_EDIT_QUICK_CHIPS.map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => {
                      setAiError('');
                      setAiInstruction((prev) =>
                        prev.trim()
                          ? `${prev.trim()} ${chip.prompt}`
                          : chip.prompt
                      );
                    }}
                    className="px-2.5 py-1 rounded-full border app-border bg-black/[0.03] dark:bg-white/[0.04] hover:border-[#00a884] text-[10.5px] font-medium text-primary whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    + {chip.label}
                  </button>
                ))}
              </div>

              {/* Instruction prompt */}
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="ai-edit-prompt" className="text-[11px] font-semibold text-primary">
                    What should AI edit?
                  </label>
                  <span className="text-[10px] text-secondary tabular-nums">
                    {annotations.length > 0 ? `${annotations.length} mark${annotations.length === 1 ? '' : 's'} active` : 'Whole photo'}
                  </span>
                </div>
                <textarea
                  id="ai-edit-prompt"
                  rows={3}
                  maxLength={1000}
                  value={aiInstruction}
                  onChange={(e) => {
                    setAiError('');
                    setAiInstruction(e.target.value);
                  }}
                  placeholder="Draw on the photo or describe edits… e.g. Fix fingers in the coral circle, remove extra cup, match likeness to Ref 3."
                  className="w-full min-h-[60px] rounded-xl border app-border bg-black/[0.02] dark:bg-white/[0.04] px-2.5 py-2 text-[12px] text-primary placeholder:text-secondary/70 outline-none focus:border-[#00a884] resize-none"
                />
              </div>

              {/* Pin notes when pins exist */}
              {annotations.some((a) => a.kind === 'pin') && (
                <div className="space-y-1.5">
                  {annotations.filter((a) => a.kind === 'pin').map((pin) => (
                    <div key={pin.id} className="flex items-center gap-1.5">
                      <span
                        className="w-5 h-5 rounded-full text-white text-[10px] font-bold flex items-center justify-center shrink-0"
                        style={{ backgroundColor: AI_EDIT_COLORS.find((c) => c.id === pin.color)?.stroke || '#ff4d6d' }}
                      >
                        {pin.pinNumber || 1}
                      </span>
                      <input
                        type="text"
                        maxLength={80}
                        value={pin.label || ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          setAnnotations((prev) => prev.map((a) => (a.id === pin.id ? { ...a, label: val } : a)));
                        }}
                        placeholder={`Pin #${pin.pinNumber || 1} note (e.g. fix sleeve)`}
                        className="flex-1 min-w-0 px-2 py-1 rounded-lg border app-border bg-transparent text-[11px] text-primary outline-none focus:border-[#00a884]"
                      />
                    </div>
                  ))}
                </div>
              )}

              {/* Reference attachments (Identity / Outfit / Prior Output / Object / Scene) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-primary">
                    Reference images ({aiRefs.length}/{AI_EDIT_MAX_EXTRA_REFS})
                  </span>
                  <span className="text-[10px] text-secondary">
                    [1] Base{annotations.length > 0 ? ' · [2] Marks' : ''}
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {activePersona?.avatar && aiRefs.length < AI_EDIT_MAX_EXTRA_REFS && (
                    <button
                      type="button"
                      onClick={() => addAiReference(activePersona.avatar, 'identity', `${activePersona.name} face`)}
                      className="px-2 py-1.5 rounded-lg border app-border text-[10.5px] font-medium text-primary hover:border-[#00a884] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <UserCheck size={12} className="text-[#00a884]" />
                      {activePersona.name} Face
                    </button>
                  )}
                  {galleryItems.length > 0 && aiRefs.length < AI_EDIT_MAX_EXTRA_REFS && (
                    <button
                      type="button"
                      onClick={() => setShowRefPicker(true)}
                      className="px-2 py-1.5 rounded-lg border app-border text-[10.5px] font-medium text-primary hover:border-[#00a884] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <ImageIcon size={12} className="text-[#00a884]" />
                      Output / Studio
                    </button>
                  )}
                  {aiRefs.length < AI_EDIT_MAX_EXTRA_REFS && (
                    <>
                      <button
                        type="button"
                        onClick={() => refFileInputRef.current?.click()}
                        className="px-2 py-1.5 rounded-lg border app-border text-[10.5px] font-medium text-primary hover:border-[#00a884] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Upload size={12} />
                        Attach
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowRefCamera(true)}
                        aria-label="Capture reference photo"
                        className="px-2 py-1.5 rounded-lg border app-border text-[10.5px] font-medium text-primary hover:border-[#00a884] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Camera size={12} />
                        Cam
                      </button>
                    </>
                  )}
                </div>

                <input
                  ref={refFileInputRef}
                  type="file"
                  accept="image/*"
                  aria-label="Attach AI edit reference image"
                  className="hidden"
                  onChange={handleRefFileUpload}
                />

                {aiRefs.length > 0 && (
                  <div className="space-y-1.5 pt-0.5">
                    {aiRefs.map((ref, idx) => {
                      const imgNum = (annotations.length > 0 ? 3 : 2) + idx;
                      return (
                        <div
                          key={ref.id}
                          className="flex items-start gap-2 p-1.5 rounded-xl border app-border bg-black/[0.02] dark:bg-white/[0.03]"
                        >
                          <div className="relative w-11 h-11 rounded-lg overflow-hidden shrink-0 bg-black/20">
                            <img src={ref.dataUrl} alt={ref.label || `Reference ${imgNum}`} className="w-full h-full object-cover" />
                            <span className="absolute top-0.5 left-0.5 px-1 rounded bg-black/75 text-white text-[8.5px] font-bold">
                              #{imgNum}
                            </span>
                          </div>
                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="flex items-center gap-1">
                              <select
                                aria-label={`Role for reference ${imgNum}`}
                                value={ref.role}
                                onChange={(e) => {
                                  const nextRole = e.target.value as AiEditRefRole;
                                  setAiRefs((prev) => prev.map((r) => (r.id === ref.id ? { ...r, role: nextRole } : r)));
                                }}
                                className="flex-1 min-w-0 rounded-md border app-border bg-white dark:bg-[#111b21] px-1.5 py-0.5 text-[10.5px] font-medium text-primary outline-none focus:border-[#00a884]"
                              >
                                {AI_EDIT_REF_ROLES.map((r) => (
                                  <option key={r.id} value={r.id}>{r.label}</option>
                                ))}
                              </select>
                              <button
                                type="button"
                                aria-label={`Remove reference ${imgNum}`}
                                onClick={() => setAiRefs((prev) => prev.filter((r) => r.id !== ref.id))}
                                className="w-6 h-6 rounded-md text-secondary hover:text-rose-500 hover:bg-rose-500/10 flex items-center justify-center shrink-0 cursor-pointer"
                              >
                                <X size={13} />
                              </button>
                            </div>
                            <input
                              type="text"
                              maxLength={80}
                              value={ref.note || ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                setAiRefs((prev) => prev.map((r) => (r.id === ref.id ? { ...r, note: val } : r)));
                              }}
                              placeholder="Optional note (e.g. copy this jacket)"
                              className="w-full rounded-md border app-border bg-transparent px-1.5 py-0.5 text-[10.5px] text-primary placeholder:text-secondary/70 outline-none focus:border-[#00a884]"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {aiError && (
                <p role="alert" className="text-[11px] text-rose-600 dark:text-rose-400 leading-snug">
                  {aiError}
                </p>
              )}

              <div className="sticky bottom-0 -mx-3 px-3 pt-2 pb-1 bg-gradient-to-t from-white via-white/95 to-transparent dark:from-[#111b21] dark:via-[#111b21]/95">
                <button
                  type="button"
                  disabled={aiGenerating}
                  onClick={() => void handleApplyAiEdit()}
                  className="w-full py-2.5 px-3 rounded-xl bg-[#00a884] hover:bg-[#009475] disabled:opacity-60 text-white text-[12.5px] font-semibold flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
                >
                  {aiGenerating ? (
                    <>
                      <Loader2 size={14} className="animate-spin" />
                      Editing photo…
                    </>
                  ) : (
                    <>
                      <Wand2 size={14} />
                      Apply AI Edit{annotations.length > 0 ? ` (${annotations.length} mark${annotations.length === 1 ? '' : 's'})` : ''}
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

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

      {/* Reference Picker Modal (attach prior curated outputs, raw photos, or chat media) */}
      {showRefPicker && (
        <div
          data-modal="ai-edit-ref-picker"
          role="dialog"
          aria-modal="true"
          aria-label="Attach reference photo"
          className="fixed inset-0 z-[4600] bg-black/75 backdrop-blur-[2px] flex items-end md:items-center justify-center p-0 md:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowRefPicker(false);
          }}
        >
          <div className="w-full max-w-[560px] max-h-[82dvh] app-panel rounded-t-2xl md:rounded-2xl border app-border shadow-2xl flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b app-border flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-[14px] font-semibold text-primary">Attach Reference / Output</h3>
                <p className="text-[11px] text-secondary">Pick a prior curated shot, outfit, object, or background</p>
              </div>
              <button
                type="button"
                aria-label="Close reference picker"
                onClick={() => setShowRefPicker(false)}
                className="w-8 h-8 rounded-full flex items-center justify-center text-secondary hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 grid grid-cols-3 sm:grid-cols-4 gap-2">
              {galleryItems.slice(0, 60).map((it) => {
                const src = it.inlineUrl || (it.mediaId ? galleryUrls[it.mediaId] : undefined);
                return (
                  <button
                    key={it.id}
                    type="button"
                    disabled={!src}
                    onClick={() => {
                      if (!src) return;
                      const defaultRole: AiEditRefRole = it.kind === 'curated' || it.kind === 'generated' ? 'output' : 'object';
                      addAiReference(src, defaultRole, it.caption?.slice(0, 28) || MOMENT_KIND_LABELS[it.kind]);
                      setShowRefPicker(false);
                    }}
                    className="relative aspect-[3/4] rounded-xl overflow-hidden bg-black/10 ring-1 ring-white/10 hover:ring-2 hover:ring-[#00a884] disabled:opacity-40 cursor-pointer"
                  >
                    {src && <img src={src} alt={it.caption || it.kind} className="w-full h-full object-cover" loading="lazy" />}
                    <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-black/65 text-white text-[8.5px] font-semibold uppercase">
                      {MOMENT_KIND_LABELS[it.kind]}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {showRefCamera && (
        <CameraCaptureModal
          title="Snap reference image"
          primaryActionLabel="Attach reference"
          onCapture={(dataUrl) => {
            addAiReference(dataUrl, 'object', 'Camera ref');
            setShowRefCamera(false);
          }}
          onClose={() => setShowRefCamera(false)}
        />
      )}
    </div>
  );
};
