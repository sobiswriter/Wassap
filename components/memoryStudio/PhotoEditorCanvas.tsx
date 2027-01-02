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
  SplitSquareHorizontal,
  MoreHorizontal,
  ChevronDown,
  ChevronRight,
  Plus,
  Layers,
  History,
  MoveHorizontal,
  Film,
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
import { AiEditInspector } from './AiEditInspector';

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

type ToolTab = 'ai' | 'presets' | 'adjust' | 'crop' | 'frame' | 'stamp' | 'edits';
type DesktopTopMode = 'presets' | 'edit';
type DesktopRightTab = 'tools' | 'edits';
type AccordionId = 'ai' | 'light' | 'film' | 'crop' | 'frame' | 'stamp';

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

const LIGHT_SLIDERS: Array<{ key: keyof PhotoEditorState; label: string; min: number; max: number }> = [
  { key: 'exposure', label: 'Exposure', min: -100, max: 100 },
  { key: 'contrast', label: 'Contrast', min: -100, max: 100 },
  { key: 'highlights', label: 'Highlights', min: -100, max: 100 },
  { key: 'shadows', label: 'Shadows', min: -100, max: 100 },
  { key: 'warmth', label: 'Warmth', min: -100, max: 100 },
  { key: 'tint', label: 'Tint', min: -100, max: 100 },
  { key: 'saturation', label: 'Saturation', min: -100, max: 100 },
];

const FILM_SLIDERS: Array<{ key: keyof PhotoEditorState; label: string; min: number; max: number }> = [
  { key: 'fade', label: 'Fade', min: 0, max: 100 },
  { key: 'grain', label: 'Film Grain', min: 0, max: 100 },
  { key: 'vignette', label: 'Vignette', min: 0, max: 100 },
  { key: 'softness', label: 'Soft Blend', min: 0, max: 100 },
];

const ALL_ADJUST_SLIDERS = [...LIGHT_SLIDERS, ...FILM_SLIDERS];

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
  // Keep moment caption as metadata only until the user explicitly adds a Stamp caption overlay.
  const baseInitialState = useMemo<PhotoEditorState>(() => ({
    ...DEFAULT_EDITOR_STATE,
    dateText: initialDate || new Date().toISOString().slice(0, 10),
    locationText: initialLocation,
    captionText: '',
  }), [initialDate, initialLocation]);

  const [history, setHistory] = useState<PhotoEditorState[]>([baseInitialState]);
  const [historyIdx, setHistoryIdx] = useState(0);
  const [activeTab, setActiveTab] = useState<ToolTab>('ai');
  const [desktopMode, setDesktopMode] = useState<DesktopTopMode>('edit');
  const [desktopRightTab, setDesktopRightTab] = useState<DesktopRightTab>('tools');
  const [openAccordion, setOpenAccordion] = useState<AccordionId | null>('ai');
  const [showCamera, setShowCamera] = useState(false);
  const [showRefCamera, setShowRefCamera] = useState(false);
  const [showRefPicker, setShowRefPicker] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [splitActive, setSplitActive] = useState(false);
  const [splitPos, setSplitPos] = useState(0.5);
  const [loadedImg, setLoadedImg] = useState<HTMLImageElement | null>(null);
  const [originalImg, setOriginalImg] = useState<HTMLImageElement | null>(null);
  const [activeAdjustKey, setActiveAdjustKey] = useState<keyof PhotoEditorState>('warmth');
  const [pickerFilter, setPickerFilter] = useState<MomentKindFilter>('all');
  const [statusNote, setStatusNote] = useState('');
  const [isDesktop, setIsDesktop] = useState(() => (typeof window !== 'undefined' ? window.innerWidth >= 1024 : false));

  // Non-destructive AI version stack + vector marks + multi-image references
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
  const beforeCanvasRef = useRef<HTMLCanvasElement>(null);
  const annotCanvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const refFileInputRef = useRef<HTMLInputElement>(null);
  const drawingRef = useRef<AiEditAnnotation | null>(null);
  const draggingSplitRef = useRef(false);
  const [canvasDims, setCanvasDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  useBackHandler(showMoreMenu, () => setShowMoreMenu(false));
  useBackHandler(showRefPicker, () => setShowRefPicker(false));
  useBackHandler(showRefCamera, () => setShowRefCamera(false));

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const sync = () => setIsDesktop(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);

  const state = history[historyIdx] || DEFAULT_EDITOR_STATE;
  const activeImageUrl = aiStack[aiIdx] || sourceDataUrl || null;
  const hasEdits = aiStack.length > 1 || !isDefaultEditorState(state);
  const activePersona = useMemo(
    () => chats.find((c) => c.id === activeChatId) || chats.find((c) => !c.isGroup) || null,
    [chats, activeChatId]
  );

  const aspectLabel = useMemo(() => {
    if (!loadedImg) return 'Auto';
    return pickClosestCuratorAspectRatio(
      loadedImg.naturalWidth || loadedImg.width,
      loadedImg.naturalHeight || loadedImg.height
    );
  }, [loadedImg]);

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
      setSplitActive(false);
      return;
    }
    setAiStack([sourceDataUrl]);
    setAiIdx(0);
    setAnnotations([]);
    setAnnotUndoStack([]);
    setAnnotRedoStack([]);
    setDraftAnnotation(null);
    setAiError('');
    setSplitActive(false);
    setSplitPos(0.5);
    setHistory([baseInitialState]);
    setHistoryIdx(0);
    setStatusNote('');

    const og = new Image();
    og.crossOrigin = 'anonymous';
    og.onload = () => setOriginalImg(og);
    og.src = sourceDataUrl;
  }, [sourceDataUrl, baseInitialState]);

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
    const inAiMarkingMode = isDesktop ? desktopMode === 'edit' && openAccordion === 'ai' : activeTab === 'ai';
    if (!showMarks || comparing || splitActive || !inAiMarkingMode) return;
    const list = draftAnnotation ? [...annotations, draftAnnotation] : annotations;
    if (list.length > 0) {
      drawAiAnnotationsOnContext(ctx, overlay.width, overlay.height, list);
    }
  }, [annotations, draftAnnotation, showMarks, comparing, splitActive, activeTab, isDesktop, desktopMode, openAccordion]);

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

  // Keep GPU-clipped Before layer synced whenever Split mode is active or layout switches mobile <-> desktop
  useEffect(() => {
    const beforeCanvas = beforeCanvasRef.current;
    if (!splitActive || !beforeCanvas || !originalImg) return;
    renderPhotoEditorCanvas(beforeCanvas, originalImg, DEFAULT_EDITOR_STATE, 1080);
  }, [splitActive, originalImg, canvasDims, isDesktop, comparing]);

  useEffect(() => {
    redrawAnnotations();
  }, [redrawAnnotations]);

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
  }, [activeImageUrl, isDesktop]);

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

  const flashNote = (msg: string) => {
    setStatusNote(msg);
    window.setTimeout(() => setStatusNote((c) => (c === msg ? '' : c)), 2400);
  };

  const handleUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') onPickLocalFile?.(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const exportImage = (format: 'image/jpeg' | 'image/png' = 'image/jpeg') => {
    if (!loadedImg) return null;
    return renderEditorToDataUrl(loadedImg, state, format, 0.92, 1440);
  };

  const resolvedSaveCaption = () => state.captionText.trim() || initialCaption.trim() || undefined;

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
    flashNote('Saved to device');
  };

  const getNormalizedPoint = (clientX: number, clientY: number): AiEditPoint | null => {
    const overlay = annotCanvasRef.current;
    if (!overlay) return null;
    const rect = overlay.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: clamp01((clientX - rect.left) / rect.width),
      y: clamp01((clientY - rect.top) / rect.height),
    };
  };

  const inAiMarkingMode = isDesktop
    ? desktopMode === 'edit' && openAccordion === 'ai'
    : activeTab === 'ai';

  const handleAnnotPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!inAiMarkingMode || comparing || splitActive || !showMarks || aiGenerating) return;
    const pt = getNormalizedPoint(e.clientX, e.clientY);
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
        { id: `pin_${Date.now().toString(36)}_${num}`, kind: 'pin', color: aiColor, points: [pt], pinNumber: num },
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
    const pt = getNormalizedPoint(e.clientX, e.clientY);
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
    if (e) { try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {} }
    drawingRef.current = null;
    setDraftAnnotation(null);
    if ((active.kind === 'circle' || active.kind === 'box') && active.points.length >= 2) {
      const [a, b] = active.points;
      if (Math.hypot(b.x - a.x, b.y - a.y) < 0.015) return;
    }
    pushAnnotations([...annotations, active]);
  };

  const updateSplitFromClientX = (clientX: number) => {
    const box = canvasRef.current?.getBoundingClientRect();
    if (!box || !box.width) return;
    const ratio = (clientX - box.left) / box.width;
    setSplitPos(Math.max(0.04, Math.min(0.96, ratio)));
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
      { id: `ref_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`, dataUrl, role, label },
    ]);
  };

  const handleRefFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') addAiReference(reader.result, 'object', file.name.slice(0, 28));
    };
    reader.readAsDataURL(file);
  };

  const handleApplyAiEdit = async () => {
    if (aiGenerating || !loadedImg || !activeImageUrl) return;
    const hasPinLabels = annotations.some((a) => a.kind === 'pin' && a.label?.trim());
    if (!aiInstruction.trim() && !hasPinLabels) {
      setAiError('Describe what to edit (or tap a Quick Fix preset).');
      return;
    }
    setAiError('');
    setAiGenerating(true);
    try {
      // Skip text/date/location stamp overlays when baking [Image 1] so AI never burns garbled caption bars.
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

      const refSlots: CuratorRefSlot[] = [{ role: 'scene', dataUrl: baseDataUrl, label: 'Base photo to edit' }];
      if (annotations.length > 0) {
        const guideDataUrl = renderAnnotatedGuideDataUrl(baseImgForGuide, annotations, 1024);
        if (guideDataUrl) refSlots.push({ role: 'extra', dataUrl: guideDataUrl, label: 'Marked edit guide' });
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
      setHistory([baseInitialState]);
      setHistoryIdx(0);
      setAnnotations([]);
      setAnnotUndoStack([]);
      setAnnotRedoStack([]);
      setSplitPos(0.5);
      setSplitActive(true);
      flashNote(`AI Edit ${nextStack.length - 1} ready — drag Split to compare`);
    } catch (err: any) {
      setAiError(err?.message || 'Could not apply AI Edit. Please try again.');
    } finally {
      setAiGenerating(false);
    }
  };

  // Shared active adjustment summary chips for Edits tab
  const localEditChips = useMemo(() => {
    const chips: string[] = [];
    for (const s of ALL_ADJUST_SLIDERS) {
      const val = Number(state[s.key] ?? 0);
      if (val !== 0) chips.push(`${s.label} ${val > 0 ? `+${val}` : val}`);
    }
    if (state.cropAspect !== 'free') chips.push(`Crop ${state.cropAspect}`);
    if (state.rotateDeg !== 0) chips.push(`Rotate ${state.rotateDeg}°`);
    if (state.straightenDeg !== 0) chips.push(`Tilt ${state.straightenDeg}°`);
    if (state.flipH) chips.push('Flip H');
    if (state.flipV) chips.push('Flip V');
    if (state.frame !== 'none') chips.push(`Frame: ${state.frame}`);
    if (state.showDateStamp) chips.push('Date stamp');
    if (state.showLocationStamp) chips.push('Place stamp');
    if (state.captionText.trim()) chips.push('Caption overlay');
    return chips;
  }, [state]);

  const activeSliderDef = ALL_ADJUST_SLIDERS.find((s) => s.key === activeAdjustKey) || LIGHT_SLIDERS[4];
  const activeSliderVal = Number(state[activeSliderDef.key] ?? 0);

  // ---------------------------------------------------------------------------
  // Empty / Gallery Picker State (Sleek Obsidian Darkroom theme)
  // ---------------------------------------------------------------------------
  if (!sourceDataUrl) {
    if (galleryItems.length > 0 && onSelectGalleryItem) {
      const visible = pickerFilter === 'all' ? galleryItems : galleryItems.filter((it) => it.kind === pickerFilter);
      return (
        <div data-editor-gallery="true" className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[#0e1214] text-[#e8edf0]">
          <div className="px-3 sm:px-4 py-3 border-b border-white/[0.08] space-y-2.5 shrink-0 bg-[#14191c]">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-[14px] font-semibold text-white truncate">Pick a photo to edit</h3>
                <p className="text-[11px] text-[#849096] truncate">
                  {galleryItems.length} moments ready · AI Edit &amp; darkroom tools
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowCamera(true)}
                  aria-label="Open Camera"
                  className="px-2.5 py-1.5 rounded-lg border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.08] text-[11px] font-medium text-[#e8edf0] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Camera size={13} />
                  <span className="hidden sm:inline">Camera</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-2.5 py-1.5 rounded-lg bg-[#00a884] hover:bg-[#00b890] text-[#041410] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Upload size={13} /> Upload
                </button>
              </div>
            </div>
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {([['all', 'All'], ['curated', 'Curated'], ['generated', 'AI'], ['edited', 'Edited'], ['raw', 'Raw']] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setPickerFilter(id)}
                  className={`px-3 py-1 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer border transition-colors ${
                    pickerFilter === id
                      ? 'bg-[#00a884] border-[#00a884] text-[#041410] font-semibold'
                      : 'border-white/[0.1] bg-white/[0.03] text-[#b4bec4] hover:bg-white/[0.08]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto overscroll-contain p-2.5 sm:p-4 pb-[max(env(safe-area-inset-bottom),24px)]">
            {visible.length === 0 ? (
              <div className="py-16 text-center space-y-1.5">
                <p className="text-[13px] font-medium text-white">No photos in this filter</p>
                <p className="text-[11.5px] text-[#7f8b91]">Switch filter or upload one from your device.</p>
              </div>
            ) : (
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-2 sm:gap-2.5">
                {visible.map((it) => {
                  const src = it.inlineUrl || (it.mediaId ? galleryUrls[it.mediaId] : undefined);
                  return (
                    <button
                      key={it.id}
                      type="button"
                      disabled={!src}
                      onClick={() => src && onSelectGalleryItem(it, src)}
                      className="relative aspect-[3/4] rounded-xl overflow-hidden bg-white/[0.04] ring-1 ring-white/[0.08] hover:ring-2 hover:ring-[#00a884] active:scale-[0.97] transition-all cursor-pointer disabled:opacity-40 group"
                      title={it.caption || it.chatName || it.kind}
                    >
                      {src ? (
                        <img src={src} alt={it.caption || it.kind} className="w-full h-full object-cover group-hover:scale-[1.04] transition-transform duration-300" loading="lazy" />
                      ) : (
                        <div className="w-full h-full animate-pulse bg-white/[0.06]" />
                      )}
                      <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/65 backdrop-blur-xs text-white text-[8.5px] font-semibold uppercase tracking-wider">
                        {MOMENT_KIND_LABELS[it.kind]}
                      </span>
                      {(it.caption || it.chatName) && (
                        <span className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent px-1.5 pt-3 pb-1 text-[9.5px] text-white/95 truncate text-left">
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
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-3 bg-[#0e1214] text-[#e8edf0]">
        <div className="w-14 h-14 rounded-2xl bg-[#00a884]/15 text-[#21c063] flex items-center justify-center ring-1 ring-[#00a884]/30">
          <Wand2 size={26} />
        </div>
        <h3 className="text-[15px] font-semibold text-white">Open a photo to edit</h3>
        <p className="text-[12px] text-[#849096] max-w-[260px]">
          Pro darkroom &amp; AI editor — circle fixes, attach references, split Before/After, crop &amp; color grade.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-4 py-2.5 rounded-xl bg-[#00a884] hover:bg-[#00b890] text-[#041410] text-[13px] font-bold cursor-pointer"
          >
            Choose photo
          </button>
          {onOpenStudioPicker && (
            <button
              type="button"
              onClick={onOpenStudioPicker}
              className="px-4 py-2.5 rounded-xl border border-white/[0.14] bg-white/[0.04] text-white text-[13px] font-medium inline-flex items-center gap-1.5 hover:bg-white/[0.08] cursor-pointer"
            >
              <ImageIcon size={15} /> From Studio
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowCamera(true)}
            className="px-4 py-2.5 rounded-xl border border-white/[0.14] bg-white/[0.04] text-white text-[13px] font-medium inline-flex items-center gap-1.5 hover:bg-white/[0.08] cursor-pointer"
          >
            <Camera size={15} /> Camera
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

  // ---------------------------------------------------------------------------
  // Shared reusable tool panels
  // ---------------------------------------------------------------------------
  const renderPresetsPanel = (colsClass: string) => (
    <div className={`grid ${colsClass} gap-1.5`}>
      {EDITOR_FILTER_PRESETS.map((p) => (
        <button
          key={p.id}
          type="button"
          onClick={() => patchState(p.patch)}
          className="px-2.5 py-2.5 rounded-xl border border-white/[0.08] bg-white/[0.04] hover:border-[#00a884]/60 hover:bg-[#00a884]/12 text-[11.5px] font-medium text-[#e4e9ec] cursor-pointer truncate text-left transition-colors"
        >
          {p.label}
        </button>
      ))}
    </div>
  );

  const renderSliderGroup = (sliders: typeof LIGHT_SLIDERS) => (
    <div className="space-y-3">
      {sliders.map((s) => {
        const val = Number(state[s.key] ?? 0);
        return (
          <div key={s.key} className="space-y-1">
            <div className="flex items-center justify-between text-[11.5px]">
              <span className="font-medium text-[#d4dce0]">{s.label}</span>
              <span className={`tabular-nums text-[11px] ${val !== 0 ? 'text-[#21c063] font-semibold' : 'text-[#7c878d]'}`}>
                {val > 0 ? `+${val}` : val}
              </span>
            </div>
            <input
              type="range"
              aria-label={s.label}
              min={s.min}
              max={s.max}
              value={val}
              onChange={(e) => patchState({ [s.key]: Number(e.target.value) } as Partial<PhotoEditorState>)}
              className="w-full accent-[#00a884] h-1.5 cursor-pointer"
            />
          </div>
        );
      })}
    </div>
  );

  const renderCropPanel = () => (
    <div className="space-y-2.5">
      <div className="flex flex-wrap gap-1.5">
        {CROP_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => patchState({ cropAspect: opt.id })}
            className={`px-3 py-1.5 rounded-lg text-[11.5px] font-medium border cursor-pointer ${
              state.cropAspect === opt.id
                ? 'bg-[#00a884] border-[#00a884] text-[#041410] font-semibold'
                : 'border-white/[0.08] bg-white/[0.04] text-[#dce2e6] hover:bg-white/[0.08]'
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
          className="py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] hover:bg-white/[0.08] text-[11.5px] text-[#dce2e6] flex items-center justify-center gap-1 cursor-pointer"
        >
          <RotateCw size={13} /> 90°
        </button>
        <button
          type="button"
          onClick={() => patchState({ flipH: !state.flipH })}
          className={`py-2 rounded-lg border text-[11.5px] flex items-center justify-center gap-1 cursor-pointer ${
            state.flipH ? 'border-[#00a884] bg-[#00a884]/15 text-[#34d399]' : 'border-white/[0.08] bg-white/[0.04] text-[#dce2e6]'
          }`}
        >
          <FlipHorizontal2 size={13} /> Flip H
        </button>
        <button
          type="button"
          onClick={() => patchState({ flipV: !state.flipV })}
          className={`py-2 rounded-lg border text-[11.5px] flex items-center justify-center gap-1 cursor-pointer ${
            state.flipV ? 'border-[#00a884] bg-[#00a884]/15 text-[#34d399]' : 'border-white/[0.08] bg-white/[0.04] text-[#dce2e6]'
          }`}
        >
          <FlipVertical2 size={13} /> Flip V
        </button>
      </div>
      <div className="space-y-1">
        <div className="flex justify-between text-[11.5px]">
          <span className="text-[#d4dce0] font-medium">Straighten</span>
          <span className="text-[#859096] tabular-nums">{state.straightenDeg}°</span>
        </div>
        <input
          type="range"
          aria-label="Straighten"
          min={-15}
          max={15}
          value={state.straightenDeg}
          onChange={(e) => patchState({ straightenDeg: Number(e.target.value) })}
          className="w-full accent-[#00a884] h-1.5 cursor-pointer"
        />
      </div>
    </div>
  );

  const renderFramePanel = () => (
    <div className="grid grid-cols-3 lg:grid-cols-2 gap-1.5">
      {FRAME_OPTIONS.map((f) => (
        <button
          key={f.id}
          type="button"
          onClick={() => patchState({ frame: f.id })}
          className={`py-2 px-2 rounded-lg border text-[11.5px] font-medium cursor-pointer ${
            state.frame === f.id
              ? 'bg-[#00a884] border-[#00a884] text-[#041410] font-semibold'
              : 'border-white/[0.08] bg-white/[0.04] text-[#dce2e6] hover:bg-white/[0.08]'
          }`}
        >
          {f.label}
        </button>
      ))}
    </div>
  );

  const renderStampPanel = () => (
    <div className="space-y-2.5 text-[11.5px]">
      <p className="text-[10.5px] text-[#7f8b91] leading-snug">
        Stamp overlays apply on Save/Download only — never sent into AI Edit.
      </p>
      <div className="flex items-center gap-2">
        <label className="flex items-center gap-1.5 text-[#dce2e6] shrink-0 cursor-pointer">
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
          placeholder="2027-01-02"
          className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-white/[0.1] bg-[#0e1214] text-[#eef2f5] outline-none focus:border-[#00a884]"
        />
      </div>
      <div className="flex items-center gap-2">
        <label className="flex items-center gap-1.5 text-[#dce2e6] shrink-0 cursor-pointer">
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
          className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-white/[0.1] bg-[#0e1214] text-[#eef2f5] outline-none focus:border-[#00a884]"
        />
      </div>
      <input
        type="text"
        maxLength={90}
        value={state.captionText}
        onChange={(e) => patchState({ captionText: e.target.value })}
        placeholder="Optional overlay caption on photo…"
        className="w-full px-2.5 py-1.5 rounded-lg border border-white/[0.1] bg-[#0e1214] text-[#eef2f5] placeholder:text-[#667178] outline-none focus:border-[#00a884]"
      />
      <div className="flex gap-1.5">
        {(['clean', 'handwritten'] as const).map((style) => (
          <button
            key={style}
            type="button"
            onClick={() => patchState({ captionStyle: style })}
            className={`flex-1 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer ${
              state.captionStyle === style
                ? 'border-[#00a884] bg-[#00a884]/15 text-[#34d399]'
                : 'border-white/[0.08] bg-white/[0.04] text-[#9aa5ac]'
            }`}
          >
            {style === 'clean' ? 'Clean' : 'Handwritten'}
          </button>
        ))}
      </div>
    </div>
  );

  const renderEditsHistoryPanel = () => (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium text-[#b8c1c7] uppercase tracking-wider">Version layers</span>
          <span className="text-[10px] text-[#7c878d] tabular-nums">{aiStack.length} layer{aiStack.length === 1 ? '' : 's'}</span>
        </div>
        <div className="space-y-1">
          {aiStack.map((url, idx) => (
            <button
              key={`${idx}-${url.slice(-14)}`}
              type="button"
              onClick={() => {
                setAiIdx(idx);
                setAnnotations([]);
                setAnnotUndoStack([]);
                setAnnotRedoStack([]);
              }}
              className={`w-full flex items-center gap-2.5 p-1.5 rounded-xl border transition-colors cursor-pointer text-left ${
                idx === aiIdx
                  ? 'border-[#00a884]/70 bg-[#00a884]/12'
                  : 'border-white/[0.07] bg-white/[0.02] hover:bg-white/[0.06]'
              }`}
            >
              <img src={url} alt={idx === 0 ? 'Original' : `AI Edit ${idx}`} className="w-10 h-10 rounded-lg object-cover ring-1 ring-white/10 shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-[12px] font-semibold text-white truncate">
                  {idx === 0 ? 'Original Photo (OG)' : `AI Edit ${idx}`}
                </p>
                <p className="text-[10px] text-[#849096]">
                  {idx === aiIdx ? 'Active layer' : 'Tap to restore'}
                </p>
              </div>
              {idx === aiIdx && <span className="w-2 h-2 rounded-full bg-[#21c063] shrink-0 mr-1" />}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-1.5">
        <span className="text-[11px] font-medium text-[#b8c1c7] uppercase tracking-wider">Active adjustments</span>
        {localEditChips.length === 0 ? (
          <p className="text-[11px] text-[#6d787f]">No local adjustments applied yet.</p>
        ) : (
          <>
            <div className="flex flex-wrap gap-1.5">
              {localEditChips.map((label) => (
                <span key={label} className="px-2 py-1 rounded-md bg-white/[0.06] text-[#dce2e6] text-[10.5px]">
                  {label}
                </span>
              ))}
            </div>
            <button
              type="button"
              onClick={() => commitState({ ...baseInitialState })}
              className="text-[11px] font-medium text-amber-400 hover:underline cursor-pointer"
            >
              Reset local adjustments
            </button>
          </>
        )}
      </div>

      {hasEdits && (
        <button
          type="button"
          onClick={() => {
            setSplitActive((v) => !v);
            setComparing(false);
          }}
          className="w-full py-2 px-3 rounded-xl border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.08] text-[11.5px] font-medium text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <SplitSquareHorizontal size={14} className="text-[#21c063]" />
          {splitActive ? 'Hide Before / After split' : 'Compare Before / After split'}
        </button>
      )}
    </div>
  );

  const aiInspectorProps = {
    instruction: aiInstruction,
    onInstructionChange: setAiInstruction,
    annotations,
    onPinLabelChange: (id: string, label: string) =>
      setAnnotations((prev) => prev.map((a) => (a.id === id ? { ...a, label } : a))),
    references: aiRefs,
    onAddPersonaRef: activePersona?.avatar
      ? () => addAiReference(activePersona.avatar, 'identity', `${activePersona.name} face`)
      : undefined,
    personaName: activePersona?.name,
    hasGallery: galleryItems.length > 0,
    onOpenRefPicker: () => setShowRefPicker(true),
    onTriggerRefUpload: () => refFileInputRef.current?.click(),
    onOpenRefCamera: () => setShowRefCamera(true),
    onChangeRefRole: (id: string, role: AiEditRefRole) =>
      setAiRefs((prev) => prev.map((r) => (r.id === id ? { ...r, role } : r))),
    onChangeRefNote: (id: string, note: string) =>
      setAiRefs((prev) => prev.map((r) => (r.id === id ? { ...r, note } : r))),
    onRemoveRef: (id: string) => setAiRefs((prev) => prev.filter((r) => r.id !== id)),
    generating: aiGenerating,
    error: aiError,
    aspectLabel,
    onApply: () => void handleApplyAiEdit(),
    onClearError: () => setAiError(''),
  };

  // Floating mark dock (shared by both PC and Android while in AI Edit)
  const markDock = inAiMarkingMode ? (
    <div
      data-ai-edit-toolbar="true"
      className="w-full max-w-[660px] flex items-center gap-1 px-2 py-1.5 rounded-2xl bg-[#181f23]/92 backdrop-blur-md border border-white/[0.1] shadow-[0_8px_28px_-8px_rgba(0,0,0,0.75)] overflow-x-auto no-scrollbar shrink-0"
    >
      {AI_TOOL_DEFS.map((t) => {
        const Icon = t.icon;
        const active = aiTool === t.id && !splitActive;
        return (
          <button
            key={t.id}
            type="button"
            aria-label={t.label}
            aria-pressed={active}
            onClick={() => {
              setSplitActive(false);
              setAiTool(t.id);
            }}
            className={`px-2.5 py-1.5 rounded-xl text-[10.5px] font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors ${
              active ? 'bg-[#00a884] text-[#041410] font-semibold' : 'text-[#c9d2d7] hover:bg-white/[0.08]'
            }`}
          >
            <Icon size={13} />
            <span>{t.label}</span>
          </button>
        );
      })}
      <span className="w-[1px] h-5 bg-white/[0.12] shrink-0 mx-0.5" />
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
          <span className="w-[1px] h-5 bg-white/[0.12] shrink-0 mx-0.5" />
          {BRUSH_SIZES.map((sz) => (
            <button
              key={sz.id}
              type="button"
              aria-label={`Brush size ${sz.label}`}
              onClick={() => setAiBrushSize(sz.value)}
              className={`w-6 h-6 rounded-lg text-[10px] font-bold shrink-0 cursor-pointer ${
                aiBrushSize === sz.value ? 'bg-white text-[#0d1113]' : 'bg-white/[0.08] text-[#dce2e6]'
              }`}
            >
              {sz.label}
            </button>
          ))}
        </>
      )}
      <span className="w-[1px] h-5 bg-white/[0.12] shrink-0 mx-0.5" />
      <button
        type="button"
        disabled={annotUndoStack.length === 0}
        onClick={handleUndoAnnot}
        aria-label="Undo mark"
        className="w-7 h-7 rounded-lg text-[#d4dce0] hover:bg-white/[0.08] disabled:opacity-30 flex items-center justify-center shrink-0 cursor-pointer"
      >
        <Undo2 size={13} />
      </button>
      <button
        type="button"
        disabled={annotRedoStack.length === 0}
        onClick={handleRedoAnnot}
        aria-label="Redo mark"
        className="w-7 h-7 rounded-lg text-[#d4dce0] hover:bg-white/[0.08] disabled:opacity-30 flex items-center justify-center shrink-0 cursor-pointer"
      >
        <Redo2 size={13} />
      </button>
      <button
        type="button"
        onClick={() => setShowMarks((v) => !v)}
        aria-label={showMarks ? 'Hide marks' : 'Show marks'}
        className="w-7 h-7 rounded-lg text-[#d4dce0] hover:bg-white/[0.08] flex items-center justify-center shrink-0 cursor-pointer"
      >
        {showMarks ? <Eye size={13} /> : <EyeOff size={13} />}
      </button>
      <button
        type="button"
        disabled={annotations.length === 0}
        onClick={() => pushAnnotations([])}
        aria-label="Clear marks"
        className="w-7 h-7 rounded-lg text-rose-300 hover:bg-rose-500/15 disabled:opacity-30 flex items-center justify-center shrink-0 cursor-pointer"
      >
        <Trash2 size={13} />
      </button>
    </div>
  ) : null;

  // Luminar-style collapsible Accordion section for PC sidebar
  const renderAccordion = (
    id: AccordionId,
    title: string,
    icon: any,
    body: React.ReactNode,
    opts?: { aiBadge?: boolean; hasDot?: boolean; onReset?: () => void }
  ) => {
    const Icon = icon;
    const isOpen = openAccordion === id;
    return (
      <div
        className={`rounded-xl border transition-colors overflow-hidden ${
          isOpen
            ? 'border-white/[0.12] bg-[#1e2529]'
            : 'border-transparent bg-transparent hover:bg-white/[0.04]'
        }`}
      >
        <button
          type="button"
          onClick={() => setOpenAccordion(isOpen ? null : id)}
          aria-expanded={isOpen}
          className="w-full px-3 py-2.5 flex items-center gap-2.5 cursor-pointer text-left"
        >
          <Icon size={15} className={isOpen || opts?.aiBadge ? 'text-[#21c063] shrink-0' : 'text-[#8ea0a8] shrink-0'} />
          <span className="flex-1 min-w-0 flex items-center gap-1.5 text-[12.5px] font-medium text-[#eef2f5] truncate">
            {title}
            {opts?.aiBadge && (
              <span className="px-1 py-[1px] rounded bg-[#00a884]/18 text-[#34d399] text-[8.5px] font-bold uppercase tracking-wider leading-none">
                AI
              </span>
            )}
          </span>
          {opts?.hasDot && !isOpen && <span className="w-1.5 h-1.5 rounded-full bg-[#21c063] shrink-0" />}
          {isOpen && opts?.onReset && (
            <span
              role="button"
              tabIndex={0}
              aria-label={`Reset ${title}`}
              onClick={(e) => {
                e.stopPropagation();
                opts.onReset?.();
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.stopPropagation();
                  opts.onReset?.();
                }
              }}
              className="w-6 h-6 rounded-md text-[#859096] hover:text-white hover:bg-white/10 flex items-center justify-center"
            >
              <RotateCcw size={12} />
            </span>
          )}
          {isOpen ? <ChevronDown size={14} className="text-[#859096] shrink-0" /> : <ChevronRight size={14} className="text-[#69747a] shrink-0" />}
        </button>
        {isOpen && <div className="px-3 pb-3 pt-1">{body}</div>}
      </div>
    );
  };

  // GPU-clipped Before/After split stage
  const canvasStage = (
    <div ref={stageRef} className="relative flex-1 min-h-0 w-full flex items-center justify-center overflow-hidden select-none">
      <div className="relative shrink-0 shadow-[0_24px_64px_-16px_rgba(0,0,0,0.85)]" style={fittedCanvasStyle}>
        <canvas ref={canvasRef} className="w-full h-full rounded-[4px] block" />

        {/* GPU-clipped Original ("Before") canvas for buttery 60 FPS split compare */}
        {splitActive && originalImg && (
          <canvas
            ref={beforeCanvasRef}
            style={{ clipPath: `inset(0 ${100 - splitPos * 100}% 0 0)` }}
            className="absolute inset-0 w-full h-full rounded-[4px] pointer-events-none"
          />
        )}

        {/* Live vector annotation overlay */}
        <canvas
          ref={annotCanvasRef}
          aria-label="AI Edit marking canvas"
          onPointerDown={handleAnnotPointerDown}
          onPointerMove={handleAnnotPointerMove}
          onPointerUp={finishAnnotStroke}
          onPointerCancel={finishAnnotStroke}
          className={`absolute inset-0 w-full h-full rounded-[4px] ${
            inAiMarkingMode && showMarks && !comparing && !splitActive
              ? 'pointer-events-auto touch-none cursor-crosshair'
              : 'pointer-events-none'
          }`}
        />

        {/* Draggable Before/After split curtain */}
        {splitActive && originalImg && (
          <div
            data-split-curtain="true"
            role="slider"
            tabIndex={0}
            aria-label="Before and after split slider"
            aria-valuemin={4}
            aria-valuemax={96}
            aria-valuenow={Math.round(splitPos * 100)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') setSplitPos((p) => Math.max(0.04, p - 0.04));
              if (e.key === 'ArrowRight') setSplitPos((p) => Math.min(0.96, p + 0.04));
            }}
            onPointerDown={(e) => {
              e.preventDefault();
              draggingSplitRef.current = true;
              try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
              updateSplitFromClientX(e.clientX);
            }}
            onPointerMove={(e) => {
              if (!draggingSplitRef.current) return;
              e.preventDefault();
              updateSplitFromClientX(e.clientX);
            }}
            onPointerUp={(e) => {
              draggingSplitRef.current = false;
              try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
            }}
            onPointerCancel={() => { draggingSplitRef.current = false; }}
            className="absolute inset-0 touch-none cursor-ew-resize z-20"
          >
            <div
              className="absolute top-0 bottom-0 w-[2px] -translate-x-1/2 bg-white/95 shadow-[0_0_8px_rgba(0,0,0,0.85)]"
              style={{ left: `${splitPos * 100}%` }}
            >
              <span className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white text-[#0d1113] shadow-[0_4px_16px_rgba(0,0,0,0.65)] flex items-center justify-center">
                <MoveHorizontal size={15} />
              </span>
            </div>
            <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-black/65 backdrop-blur-xs text-white text-[10px] font-semibold tracking-wide pointer-events-none">
              Before
            </span>
            <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded bg-black/65 backdrop-blur-xs text-[#34d399] text-[10px] font-semibold tracking-wide pointer-events-none">
              After
            </span>
          </div>
        )}

        {/* Mobile corner layer chips (keeps bottom drawer super clean!) */}
        {!isDesktop && aiStack.length > 1 && !splitActive && (
          <div className="absolute top-2 left-2 flex items-center gap-1 z-10">
            {aiStack.map((_u, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  setAiIdx(idx);
                  setAnnotations([]);
                  setAnnotUndoStack([]);
                  setAnnotRedoStack([]);
                }}
                className={`px-2 py-0.5 rounded-full text-[9.5px] font-bold backdrop-blur-md cursor-pointer transition-colors ${
                  idx === aiIdx
                    ? 'bg-[#00a884] text-[#041410] shadow-sm'
                    : 'bg-black/60 text-white/85 border border-white/15'
                }`}
              >
                {idx === 0 ? 'OG' : `E${idx}`}
              </button>
            ))}
          </div>
        )}
      </div>

      {comparing && (
        <span className="absolute bottom-3 left-1/2 -translate-x-1/2 px-2.5 py-0.5 rounded-full bg-black/80 text-white text-[11px] font-semibold pointer-events-none z-30">
          Original
        </span>
      )}
      {statusNote && (
        <span className="absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-[#00a884] text-[#041410] text-[11px] font-bold shadow-lg pointer-events-none z-30 max-w-[92%] truncate">
          {statusNote}
        </span>
      )}
    </div>
  );

  // Save/Send action helpers
  const triggerSave = () => {
    const url = exportImage('image/jpeg');
    if (url && onSaveCopy) {
      onSaveCopy(url, resolvedSaveCaption());
      flashNote('Saved copy');
    }
  };
  const triggerReplace = () => {
    const url = exportImage('image/jpeg');
    if (url && onReplace) {
      onReplace(url, resolvedSaveCaption());
      flashNote('Updated');
    }
  };
  const triggerSend = () => {
    const url = exportImage('image/jpeg');
    if (url && onSendToChat) {
      onSendToChat(url, resolvedSaveCaption());
      flashNote('Sent to chat');
    }
  };

  // Shared modals
  const sharedHiddenInputsAndModals = (
    <>
      <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleUpload} />
      <input ref={refFileInputRef} type="file" accept="image/*" aria-label="Attach AI edit reference image" className="hidden" onChange={handleRefFileUpload} />

      {showCamera && (
        <CameraCaptureModal
          title="Capture photo to edit"
          primaryActionLabel="Open in editor"
          onCapture={(dataUrl) => onPickLocalFile?.(dataUrl)}
          onClose={() => setShowCamera(false)}
        />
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

      {showRefPicker && (
        <div
          data-modal="ai-edit-ref-picker"
          role="dialog"
          aria-modal="true"
          aria-label="Attach reference photo"
          className="fixed inset-0 z-[4600] bg-black/80 backdrop-blur-[2px] flex items-end md:items-center justify-center p-0 md:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowRefPicker(false);
          }}
        >
          <div className="w-full max-w-[560px] max-h-[82dvh] bg-[#14191c] text-[#eef2f5] rounded-t-2xl md:rounded-2xl border border-white/[0.1] shadow-2xl flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-[14px] font-semibold text-white">Attach Reference / Output</h3>
                <p className="text-[11px] text-[#849096]">Pick a prior curated shot, outfit, object, or scene</p>
              </div>
              <button
                type="button"
                aria-label="Close reference picker"
                onClick={() => setShowRefPicker(false)}
                className="w-8 h-8 rounded-full flex items-center justify-center text-[#9aa5ac] hover:bg-white/10 cursor-pointer"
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
                    className="relative aspect-[3/4] rounded-xl overflow-hidden bg-white/[0.04] ring-1 ring-white/10 hover:ring-2 hover:ring-[#00a884] disabled:opacity-40 cursor-pointer"
                  >
                    {src && <img src={src} alt={it.caption || it.kind} className="w-full h-full object-cover" loading="lazy" />}
                    <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-black/70 text-white text-[8.5px] font-semibold uppercase">
                      {MOMENT_KIND_LABELS[it.kind]}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );

  // ---------------------------------------------------------------------------
  // DESKTOP: Luminar Neo-inspired 3-zone Studio Shell (1024px+)
  // ---------------------------------------------------------------------------
  if (isDesktop) {
    return (
      <div data-editor-canvas="true" className="flex-1 min-h-0 flex flex-col bg-[#0d1113] text-[#e8edf0] overflow-hidden">
        {/* Top Studio Chrome */}
        <div className="h-12 px-3 bg-[#14191c] border-b border-white/[0.07] grid grid-cols-[1fr_auto_1fr] items-center gap-3 shrink-0">
          <div className="flex items-center gap-1 min-w-0">
            <button
              type="button"
              disabled={historyIdx <= 0}
              onClick={() => setHistoryIdx((i) => Math.max(0, i - 1))}
              aria-label="Undo edit"
              className="w-8 h-8 rounded-lg text-[#c9d2d7] hover:bg-white/[0.08] disabled:opacity-30 flex items-center justify-center cursor-pointer"
            >
              <Undo2 size={15} />
            </button>
            <button
              type="button"
              disabled={historyIdx >= history.length - 1}
              onClick={() => setHistoryIdx((i) => Math.min(history.length - 1, i + 1))}
              aria-label="Redo edit"
              className="w-8 h-8 rounded-lg text-[#c9d2d7] hover:bg-white/[0.08] disabled:opacity-30 flex items-center justify-center cursor-pointer"
            >
              <Redo2 size={15} />
            </button>
            <button
              type="button"
              disabled={isDefaultEditorState(state)}
              onClick={() => commitState({ ...baseInitialState })}
              aria-label="Reset edits"
              title="Reset local adjustments"
              className="w-8 h-8 rounded-lg text-[#c9d2d7] hover:bg-white/[0.08] disabled:opacity-30 flex items-center justify-center cursor-pointer"
            >
              <RotateCcw size={14} />
            </button>
            {sourceLabel && (
              <span className="text-[11px] text-[#7c878d] truncate ml-2">{sourceLabel}</span>
            )}
          </div>

          {/* Centered Presets | Edit Switch */}
          <div className="flex items-center p-0.5 rounded-xl bg-[#0b0e10] border border-white/[0.08]">
            {([
              { id: 'presets', label: 'Presets', icon: Sparkles },
              { id: 'edit', label: 'Edit', icon: Sliders },
            ] as const).map((m) => {
              const Icon = m.icon;
              const active = desktopMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setDesktopMode(m.id)}
                  className={`px-3.5 py-1 rounded-[9px] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    active ? 'bg-[#232b30] text-white shadow-sm' : 'text-[#849096] hover:text-white'
                  }`}
                >
                  <Icon size={13} className={active ? 'text-[#21c063]' : ''} />
                  {m.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-end gap-1.5 shrink-0">
            <button
              type="button"
              aria-pressed={splitActive}
              aria-label="Toggle split Before/After"
              title="Before / After split curtain"
              onClick={() => {
                setSplitActive((v) => !v);
                setComparing(false);
              }}
              className={`w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer transition-colors ${
                splitActive ? 'bg-[#00a884]/20 text-[#34d399] ring-1 ring-[#00a884]/50' : 'text-[#c9d2d7] hover:bg-white/[0.08]'
              }`}
            >
              <SplitSquareHorizontal size={15} />
            </button>
            <button
              type="button"
              onPointerDown={() => setComparing(true)}
              onPointerUp={() => setComparing(false)}
              onPointerLeave={() => setComparing(false)}
              onPointerCancel={() => setComparing(false)}
              title="Hold to view original"
              aria-label="Hold Before"
              className={`w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer ${
                comparing ? 'bg-[#00a884] text-[#041410]' : 'text-[#c9d2d7] hover:bg-white/[0.08]'
              }`}
            >
              <Eye size={15} />
            </button>
            <button
              type="button"
              onClick={() => handleDownload('image/jpeg')}
              aria-label="Download edited JPEG"
              title="Download JPEG"
              className="w-8 h-8 rounded-lg text-[#c9d2d7] hover:bg-white/[0.08] flex items-center justify-center cursor-pointer"
            >
              <Download size={15} />
            </button>
            {onSendToChat && (
              <button
                type="button"
                onClick={triggerSend}
                aria-label="Send edited photo to chat"
                title="Send to chat"
                className="w-8 h-8 rounded-lg text-[#c9d2d7] hover:bg-white/[0.08] flex items-center justify-center cursor-pointer"
              >
                <Send size={14} />
              </button>
            )}
            {canReplace && onReplace && (
              <button
                type="button"
                onClick={triggerReplace}
                className="px-3 py-1.5 rounded-lg border border-white/[0.12] bg-white/[0.05] hover:bg-white/[0.1] text-[12px] font-medium text-white cursor-pointer"
              >
                Replace
              </button>
            )}
            {onSaveCopy && (
              <button
                type="button"
                onClick={triggerSave}
                className="px-3.5 py-1.5 rounded-lg bg-[#00a884] hover:bg-[#00b890] text-[#041410] text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Save size={13} /> Save
              </button>
            )}
          </div>
        </div>

        {/* 3-Zone Workspace */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Left Layers Rail */}
          <aside className="w-[74px] bg-[#14191c] border-r border-white/[0.07] py-3 px-2 flex flex-col items-center gap-2.5 overflow-y-auto shrink-0">
            <span className="text-[10px] font-semibold text-[#859096] uppercase tracking-wider">Layers</span>
            <button
              type="button"
              onClick={() => (onOpenStudioPicker ? onOpenStudioPicker() : fileInputRef.current?.click())}
              aria-label="Open another photo"
              title="Open another photo"
              className="w-12 h-12 rounded-xl border border-dashed border-white/[0.2] hover:border-[#00a884] text-[#9aa5ac] hover:text-white flex items-center justify-center cursor-pointer transition-colors shrink-0"
            >
              <Plus size={18} />
            </button>
            {aiStack.map((url, idx) => (
              <button
                key={`${idx}-${url.slice(-14)}`}
                type="button"
                onClick={() => {
                  setAiIdx(idx);
                  setAnnotations([]);
                  setAnnotUndoStack([]);
                  setAnnotRedoStack([]);
                }}
                title={idx === 0 ? 'Original (OG)' : `AI Edit ${idx}`}
                className={`relative w-12 h-12 rounded-xl overflow-hidden shrink-0 cursor-pointer transition-all ${
                  idx === aiIdx
                    ? 'ring-2 ring-[#00a884] ring-offset-2 ring-offset-[#14191c]'
                    : 'ring-1 ring-white/[0.12] opacity-65 hover:opacity-100'
                }`}
              >
                <img src={url} alt={idx === 0 ? 'Original' : `AI Edit ${idx}`} className="w-full h-full object-cover" />
                <span className="absolute bottom-0 inset-x-0 bg-black/75 text-white text-[8.5px] font-bold text-center py-[1px]">
                  {idx === 0 ? 'OG' : `E${idx}`}
                </span>
              </button>
            ))}
            <div className="mt-auto flex flex-col gap-1.5 pt-2">
              <button
                type="button"
                onClick={() => setShowCamera(true)}
                aria-label="Take another photo with camera"
                title="Camera"
                className="w-9 h-9 rounded-lg text-[#8ea0a8] hover:text-white hover:bg-white/[0.08] flex items-center justify-center cursor-pointer"
              >
                <Camera size={15} />
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Upload photo from device"
                title="Upload"
                className="w-9 h-9 rounded-lg text-[#8ea0a8] hover:text-white hover:bg-white/[0.08] flex items-center justify-center cursor-pointer"
              >
                <Upload size={15} />
              </button>
            </div>
          </aside>

          {/* Center Canvas Stage */}
          <main className="flex-1 min-w-0 min-h-0 flex flex-col items-center justify-center p-4 gap-3 relative overflow-hidden">
            {canvasStage}
            {markDock}
          </main>

          {/* Right Inspector Sidebar */}
          <aside className="w-[332px] bg-[#14191c] border-l border-white/[0.07] flex flex-col min-h-0 shrink-0">
            <div className="px-3 pt-2.5 pb-2 border-b border-white/[0.07] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => setDesktopRightTab('tools')}
                  className={`text-[12.5px] font-semibold pb-1 border-b-2 cursor-pointer transition-colors ${
                    desktopRightTab === 'tools' ? 'text-white border-[#00a884]' : 'text-[#7f8b91] border-transparent hover:text-[#cfd7dc]'
                  }`}
                >
                  Tools
                </button>
                <button
                  type="button"
                  onClick={() => setDesktopRightTab('edits')}
                  className={`text-[12.5px] font-semibold pb-1 border-b-2 inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    desktopRightTab === 'edits' ? 'text-white border-[#00a884]' : 'text-[#7f8b91] border-transparent hover:text-[#cfd7dc]'
                  }`}
                >
                  Edits
                  {hasEdits && <span className="w-1.5 h-1.5 rounded-full bg-[#21c063]" />}
                </button>
              </div>
              <span className="text-[10.5px] text-[#737f86] tabular-nums">{aspectLabel}</span>
            </div>

            <div className="flex-1 overflow-y-auto px-2.5 py-2.5 space-y-2">
              {desktopRightTab === 'edits' ? (
                renderEditsHistoryPanel()
              ) : desktopMode === 'presets' ? (
                <div className="space-y-3 px-1">
                  <p className="text-[11px] font-medium text-[#8a949b] uppercase tracking-wider">Instant Film Looks</p>
                  {renderPresetsPanel('grid-cols-2')}
                </div>
              ) : (
                <>
                  <p className="px-2 pt-0.5 text-[10px] font-semibold text-[#6e7a82] uppercase tracking-wider">AI Studio</p>
                  {renderAccordion('ai', 'AI Edit', Wand2, <AiEditInspector variant="desktop" {...aiInspectorProps} />, {
                    aiBadge: true,
                    hasDot: annotations.length > 0 || aiRefs.length > 0,
                  })}

                  <p className="px-2 pt-2 text-[10px] font-semibold text-[#6e7a82] uppercase tracking-wider">Essentials</p>
                  {renderAccordion('light', 'Light & Color', Sliders, renderSliderGroup(LIGHT_SLIDERS), {
                    hasDot: LIGHT_SLIDERS.some((s) => Number(state[s.key] ?? 0) !== 0),
                    onReset: () => patchState({ exposure: 0, contrast: 0, highlights: 0, shadows: 0, warmth: 0, tint: 0, saturation: 0 }),
                  })}
                  {renderAccordion('film', 'Film & Tone', Film, renderSliderGroup(FILM_SLIDERS), {
                    hasDot: FILM_SLIDERS.some((s) => Number(state[s.key] ?? 0) !== 0),
                    onReset: () => patchState({ fade: 0, grain: 0, vignette: 0, softness: 0 }),
                  })}
                  {renderAccordion('crop', 'Crop & Transform', Crop, renderCropPanel(), {
                    hasDot: state.cropAspect !== 'free' || state.rotateDeg !== 0 || state.straightenDeg !== 0 || state.flipH || state.flipV,
                    onReset: () => patchState({ cropAspect: 'free', rotateDeg: 0, straightenDeg: 0, flipH: false, flipV: false }),
                  })}

                  <p className="px-2 pt-2 text-[10px] font-semibold text-[#6e7a82] uppercase tracking-wider">Finishing</p>
                  {renderAccordion('frame', 'Frames', Frame, renderFramePanel(), {
                    hasDot: state.frame !== 'none',
                    onReset: () => patchState({ frame: 'none' }),
                  })}
                  {renderAccordion('stamp', 'Stamps & Caption', Type, renderStampPanel(), {
                    hasDot: state.showDateStamp || state.showLocationStamp || Boolean(state.captionText.trim()),
                    onReset: () => patchState({ showDateStamp: false, showLocationStamp: false, captionText: '' }),
                  })}
                </>
              )}
            </div>
          </aside>
        </div>

        {sharedHiddenInputsAndModals}
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // MOBILE: Seamless Gesture-First Darkroom (< 1024px, tuned for 320px–412px)
  // ---------------------------------------------------------------------------
  return (
    <div data-editor-canvas="true" className="flex-1 min-h-0 flex flex-col bg-[#0d1113] text-[#e8edf0] overflow-hidden">
      {/* Clean Single Top Bar */}
      <div className="h-11 px-2 flex items-center justify-between gap-1 bg-[#14191c] border-b border-white/[0.07] shrink-0 relative">
        <div className="flex items-center gap-0.5 min-w-0">
          <button
            type="button"
            disabled={historyIdx <= 0}
            onClick={() => setHistoryIdx((i) => Math.max(0, i - 1))}
            aria-label="Undo edit"
            className="w-8 h-8 rounded-lg text-[#c9d2d7] hover:bg-white/[0.08] disabled:opacity-30 flex items-center justify-center cursor-pointer"
          >
            <Undo2 size={15} />
          </button>
          <button
            type="button"
            disabled={historyIdx >= history.length - 1}
            onClick={() => setHistoryIdx((i) => Math.min(history.length - 1, i + 1))}
            aria-label="Redo edit"
            className="w-8 h-8 rounded-lg text-[#c9d2d7] hover:bg-white/[0.08] disabled:opacity-30 flex items-center justify-center cursor-pointer"
          >
            <Redo2 size={15} />
          </button>
          <button
            type="button"
            aria-pressed={splitActive}
            aria-label="Toggle split Before/After"
            onClick={() => {
              setSplitActive((v) => !v);
              setComparing(false);
            }}
            className={`px-2 h-7 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${
              splitActive ? 'bg-[#00a884]/20 text-[#34d399] ring-1 ring-[#00a884]/50' : 'text-[#c9d2d7] hover:bg-white/[0.08]'
            }`}
          >
            <SplitSquareHorizontal size={13} />
            <span className="hidden min-[360px]:inline">Split</span>
          </button>
          <button
            type="button"
            onPointerDown={() => setComparing(true)}
            onPointerUp={() => setComparing(false)}
            onPointerLeave={() => setComparing(false)}
            onPointerCancel={() => setComparing(false)}
            aria-label="Hold Before"
            className={`w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer ${
              comparing ? 'bg-[#00a884] text-[#041410]' : 'text-[#c9d2d7] hover:bg-white/[0.08]'
            }`}
          >
            <Eye size={14} />
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <div className="relative">
            <button
              type="button"
              aria-label="More editor actions"
              aria-expanded={showMoreMenu}
              onClick={() => setShowMoreMenu((v) => !v)}
              className="w-8 h-8 rounded-lg text-[#c9d2d7] hover:bg-white/[0.08] flex items-center justify-center cursor-pointer"
            >
              <MoreHorizontal size={17} />
            </button>
            {showMoreMenu && (
              <>
                <div className="fixed inset-0 z-[4500]" onClick={() => setShowMoreMenu(false)} />
                <div className="absolute right-0 top-9 z-[4510] w-48 py-1.5 rounded-xl bg-[#1c2327] border border-white/[0.12] shadow-2xl text-[12.5px] text-[#e8edf0]">
                  {canReplace && onReplace && (
                    <button
                      type="button"
                      onClick={() => { setShowMoreMenu(false); triggerReplace(); }}
                      className="w-full px-3 py-2 flex items-center gap-2.5 hover:bg-white/[0.08] text-left cursor-pointer"
                    >
                      <Layers size={14} className="text-[#21c063]" /> Replace original
                    </button>
                  )}
                  {onSendToChat && (
                    <button
                      type="button"
                      onClick={() => { setShowMoreMenu(false); triggerSend(); }}
                      className="w-full px-3 py-2 flex items-center gap-2.5 hover:bg-white/[0.08] text-left cursor-pointer"
                    >
                      <Send size={14} /> Send to chat
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => { setShowMoreMenu(false); handleDownload('image/jpeg'); }}
                    className="w-full px-3 py-2 flex items-center gap-2.5 hover:bg-white/[0.08] text-left cursor-pointer"
                  >
                    <Download size={14} /> Download JPEG
                  </button>
                  <div className="my-1 h-[1px] bg-white/[0.08]" />
                  {onOpenStudioPicker && (
                    <button
                      type="button"
                      onClick={() => { setShowMoreMenu(false); onOpenStudioPicker(); }}
                      className="w-full px-3 py-2 flex items-center gap-2.5 hover:bg-white/[0.08] text-left cursor-pointer"
                    >
                      <ImageIcon size={14} /> From Studio
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => { setShowMoreMenu(false); setShowCamera(true); }}
                    className="w-full px-3 py-2 flex items-center gap-2.5 hover:bg-white/[0.08] text-left cursor-pointer"
                  >
                    <Camera size={14} /> Take new photo
                  </button>
                  <button
                    type="button"
                    onClick={() => { setShowMoreMenu(false); fileInputRef.current?.click(); }}
                    className="w-full px-3 py-2 flex items-center gap-2.5 hover:bg-white/[0.08] text-left cursor-pointer"
                  >
                    <Upload size={14} /> Upload photo
                  </button>
                  <div className="my-1 h-[1px] bg-white/[0.08]" />
                  <button
                    type="button"
                    disabled={isDefaultEditorState(state)}
                    onClick={() => { setShowMoreMenu(false); commitState({ ...baseInitialState }); }}
                    className="w-full px-3 py-2 flex items-center gap-2.5 hover:bg-white/[0.08] text-left disabled:opacity-40 text-amber-300 cursor-pointer"
                  >
                    <RotateCcw size={14} /> Reset local edits
                  </button>
                </div>
              </>
            )}
          </div>

          {onSaveCopy && (
            <button
              type="button"
              onClick={triggerSave}
              className="px-3 h-8 rounded-lg bg-[#00a884] hover:bg-[#00b890] text-[#041410] text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <Save size={13} /> Save
            </button>
          )}
        </div>
      </div>

      {/* Spacious Breathing Canvas Stage */}
      <div className="flex-1 min-h-0 flex flex-col items-center justify-center px-2 pt-2 pb-1.5 gap-1.5 overflow-hidden">
        {canvasStage}
        {markDock}
      </div>

      {/* Sleek Bottom Darkroom Drawer */}
      <div className="shrink-0 bg-[#14191c] border-t border-white/[0.08] rounded-t-2xl flex flex-col h-[43dvh] min-h-[268px] max-h-[385px] pb-[max(env(safe-area-inset-bottom),8px)]">
        {/* Primary Icon Tool Rail */}
        <div className="flex items-center border-b border-white/[0.07] overflow-x-auto no-scrollbar shrink-0 px-0.5">
          {([
            { id: 'ai', label: 'AI Edit', icon: Wand2 },
            { id: 'presets', label: 'Presets', icon: Sparkles },
            { id: 'adjust', label: 'Adjust', icon: Sliders },
            { id: 'crop', label: 'Crop', icon: Crop },
            { id: 'frame', label: 'Frame', icon: Frame },
            { id: 'stamp', label: 'Stamp', icon: Type },
            { id: 'edits', label: 'Edits', icon: History, dot: hasEdits },
          ] as Array<{ id: ToolTab; label: string; icon: any; dot?: boolean }>).map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`relative flex-1 min-w-[49px] py-2 px-0.5 flex flex-col items-center gap-0.5 text-[9.5px] font-medium border-b-2 transition-colors cursor-pointer shrink-0 ${
                  active
                    ? 'border-[#00a884] text-[#21c063]'
                    : 'border-transparent text-[#859096] hover:text-white'
                }`}
              >
                <Icon size={15} />
                <span className="whitespace-nowrap">{t.label}</span>
                {t.dot && !active && <span className="absolute top-1.5 right-2 w-1.5 h-1.5 rounded-full bg-[#21c063]" />}
              </button>
            );
          })}
        </div>

        {/* Active Mobile Drawer Body */}
        <div className="flex-1 min-h-0 px-3 pt-2.5 pb-1 overflow-y-auto flex flex-col">
          {activeTab === 'ai' && <AiEditInspector variant="mobile" {...aiInspectorProps} />}
          {activeTab === 'presets' && renderPresetsPanel('grid-cols-3')}
          {activeTab === 'adjust' && (
            <div className="space-y-3">
              <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                {ALL_ADJUST_SLIDERS.map((s) => {
                  const val = Number(state[s.key] ?? 0);
                  const active = activeAdjustKey === s.key;
                  return (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => setActiveAdjustKey(s.key)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0 border cursor-pointer ${
                        active
                          ? 'bg-[#00a884] border-[#00a884] text-[#041410] font-semibold'
                          : val !== 0
                            ? 'border-[#00a884]/60 text-[#34d399]'
                            : 'border-white/[0.08] bg-white/[0.03] text-[#dce2e6]'
                      }`}
                    >
                      {s.label}{val !== 0 ? ` (${val > 0 ? `+${val}` : val})` : ''}
                    </button>
                  );
                })}
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-medium text-white">{activeSliderDef.label}</span>
                  <span className="text-[#21c063] font-semibold tabular-nums">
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
          {activeTab === 'crop' && renderCropPanel()}
          {activeTab === 'frame' && renderFramePanel()}
          {activeTab === 'stamp' && renderStampPanel()}
          {activeTab === 'edits' && renderEditsHistoryPanel()}
        </div>
      </div>

      {sharedHiddenInputsAndModals}
    </div>
  );
};
