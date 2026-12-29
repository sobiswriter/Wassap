import type { PhotoEditorCropAspect, PhotoEditorState } from '../types';

export const DEFAULT_EDITOR_STATE: PhotoEditorState = {
  cropAspect: 'free',
  rotateDeg: 0,
  straightenDeg: 0,
  flipH: false,
  flipV: false,
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  warmth: 0,
  tint: 0,
  saturation: 0,
  fade: 0,
  grain: 0,
  vignette: 0,
  softness: 0,
  frame: 'none',
  showDateStamp: false,
  dateText: '',
  showLocationStamp: false,
  locationText: '',
  captionText: '',
  captionStyle: 'clean',
};

export interface EditorPresetDef {
  id: string;
  label: string;
  patch: Partial<PhotoEditorState>;
}

export const EDITOR_FILTER_PRESETS: EditorPresetDef[] = [
  {
    id: 'original',
    label: 'Original',
    patch: {
      exposure: 0,
      contrast: 0,
      highlights: 0,
      shadows: 0,
      warmth: 0,
      tint: 0,
      saturation: 0,
      fade: 0,
      grain: 0,
      vignette: 0,
      softness: 0,
    },
  },
  {
    id: 'match-real',
    label: 'Match Real',
    patch: { exposure: 2, contrast: -6, highlights: -10, shadows: 8, warmth: 6, saturation: -8, fade: 8, grain: 22, vignette: 10, softness: 12 },
  },
  {
    id: 'golden-hour',
    label: 'Golden',
    patch: { exposure: 8, contrast: 6, highlights: -6, shadows: 10, warmth: 28, tint: 6, saturation: 12, fade: 6, grain: 14, vignette: 16, softness: 6 },
  },
  {
    id: 'disposable',
    label: 'Disposable',
    patch: { exposure: 4, contrast: 12, shadows: -6, warmth: 14, tint: -8, saturation: 6, fade: 22, grain: 38, vignette: 24, softness: 8 },
  },
  {
    id: 'warm-film',
    label: 'Warm Film',
    patch: { exposure: 0, contrast: 8, highlights: -12, shadows: 12, warmth: 18, tint: 4, saturation: -6, fade: 18, grain: 26, vignette: 18, softness: 4 },
  },
  {
    id: 'cool-dusk',
    label: 'Cool Dusk',
    patch: { exposure: -4, contrast: 10, highlights: -8, shadows: 6, warmth: -22, tint: 10, saturation: -10, fade: 12, grain: 18, vignette: 22, softness: 6 },
  },
  {
    id: 'bw-soft',
    label: 'B&W Soft',
    patch: { exposure: 4, contrast: 16, highlights: -10, shadows: 12, warmth: 0, tint: 0, saturation: -100, fade: 14, grain: 28, vignette: 20, softness: 0 },
  },
];

export function isDefaultEditorState(state: PhotoEditorState): boolean {
  return (
    state.cropAspect === 'free' &&
    state.rotateDeg === 0 &&
    state.straightenDeg === 0 &&
    !state.flipH &&
    !state.flipV &&
    state.exposure === 0 &&
    state.contrast === 0 &&
    state.highlights === 0 &&
    state.shadows === 0 &&
    state.warmth === 0 &&
    state.tint === 0 &&
    state.saturation === 0 &&
    state.fade === 0 &&
    state.grain === 0 &&
    state.vignette === 0 &&
    state.softness === 0 &&
    state.frame === 'none' &&
    !state.showDateStamp &&
    !state.showLocationStamp &&
    !state.captionText.trim()
  );
}

export function resolveCropRatio(aspect: PhotoEditorCropAspect, naturalRatio: number): number {
  switch (aspect) {
    case '1:1':
      return 1;
    case '4:5':
      return 4 / 5;
    case '3:4':
      return 3 / 4;
    case '16:9':
      return 16 / 9;
    default:
      return naturalRatio || 1;
  }
}

export function computeCropRect(srcW: number, srcH: number, aspect: PhotoEditorCropAspect) {
  const naturalRatio = srcW / Math.max(1, srcH);
  const targetRatio = resolveCropRatio(aspect, naturalRatio);
  if (aspect === 'free' || Math.abs(targetRatio - naturalRatio) < 0.005) {
    return { sx: 0, sy: 0, sw: srcW, sh: srcH };
  }
  if (targetRatio > naturalRatio) {
    const sh = Math.round(srcW / targetRatio);
    return { sx: 0, sy: Math.round((srcH - sh) / 2), sw: srcW, sh };
  }
  const sw = Math.round(srcH * targetRatio);
  return { sx: Math.round((srcW - sw) / 2), sy: 0, sw, sh: srcH };
}

function clampByte(n: number): number {
  return n < 0 ? 0 : n > 255 ? 255 : n;
}

/** Deterministic PRNG for flicker-free procedural film grain while scrubbing sliders. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function renderPhotoEditorCanvas(
  target: HTMLCanvasElement,
  img: HTMLImageElement,
  state: PhotoEditorState,
  maxEdge = 1280
): void {
  const ctx = target.getContext('2d');
  if (!ctx) return;

  const rawW = img.naturalWidth || img.width || 1;
  const rawH = img.naturalHeight || img.height || 1;
  const rotated90 = state.rotateDeg === 90 || state.rotateDeg === 270;
  const orientW = rotated90 ? rawH : rawW;
  const orientH = rotated90 ? rawW : rawH;
  const crop = computeCropRect(orientW, orientH, state.cropAspect);

  const scale = Math.min(1, maxEdge / Math.max(crop.sw, crop.sh));
  const photoW = Math.max(64, Math.round(crop.sw * scale));
  const photoH = Math.max(64, Math.round(crop.sh * scale));

  // Frame padding math
  let padTop = 0;
  let padSide = 0;
  let padBottom = 0;
  let bgFill = '#111111';
  if (state.frame === 'polaroid') {
    padSide = Math.round(photoW * 0.065);
    padTop = padSide;
    padBottom = Math.round(photoW * 0.22);
    bgFill = '#f7f3ea';
  } else if (state.frame === 'film') {
    padSide = Math.round(photoW * 0.075);
    padTop = Math.round(photoW * 0.04);
    padBottom = Math.round(photoW * 0.075);
    bgFill = '#161616';
  } else if (state.frame === 'postcard') {
    padSide = Math.round(photoW * 0.045);
    padTop = padSide;
    padBottom = Math.round(photoW * 0.14);
    bgFill = '#f4eee2';
  } else if (state.frame === 'minimal') {
    padSide = Math.round(photoW * 0.04);
    padTop = padSide;
    padBottom = padSide;
    bgFill = '#fafafa';
  }

  target.width = photoW + padSide * 2;
  target.height = photoH + padTop + padBottom;

  ctx.save();
  ctx.fillStyle = bgFill;
  ctx.fillRect(0, 0, target.width, target.height);

  // Inner photo offscreen canvas for pixel adjustments
  const off = document.createElement('canvas');
  off.width = photoW;
  off.height = photoH;
  const octx = off.getContext('2d');
  if (!octx) {
    ctx.restore();
    return;
  }

  // Draw oriented + straightened + flipped + cropped photo
  octx.save();
  if (state.softness > 0) {
    octx.filter = `blur(${(state.softness / 100) * 1.6}px)`;
  }
  const zoomRad = Math.abs(state.straightenDeg) * (Math.PI / 180);
  const zoomBoost = state.straightenDeg !== 0 ? 1 + Math.sin(zoomRad) * 0.85 : 1;
  octx.translate(photoW / 2, photoH / 2);
  octx.rotate(((state.rotateDeg + state.straightenDeg) * Math.PI) / 180);
  octx.scale((state.flipH ? -1 : 1) * zoomBoost, (state.flipV ? -1 : 1) * zoomBoost);
  const drawScale = Math.max(photoW / orientW, photoH / orientH);
  // Compute image draw dimensions relative to unrotated source size
  const drawnW = rawW * drawScale;
  const drawnH = rawH * drawScale;
  octx.drawImage(img, -drawnW / 2, -drawnH / 2, drawnW, drawnH);
  octx.restore();

  // Pixel color / lighting / fade / grain adjustments
  const needsPixels =
    state.exposure !== 0 ||
    state.contrast !== 0 ||
    state.highlights !== 0 ||
    state.shadows !== 0 ||
    state.warmth !== 0 ||
    state.tint !== 0 ||
    state.saturation !== 0 ||
    state.fade !== 0 ||
    state.grain !== 0;

  if (needsPixels) {
    const imgData = octx.getImageData(0, 0, photoW, photoH);
    const d = imgData.data;
    const expMul = Math.pow(2, state.exposure / 65);
    const cFactor = (259 * (state.contrast * 1.4 + 255)) / (255 * (259 - state.contrast * 1.4));
    const satMul = 1 + state.saturation / 100;
    const warmR = state.warmth * 0.42;
    const warmB = -state.warmth * 0.42;
    const tintG = -state.tint * 0.3;
    const fadeLift = (state.fade / 100) * 34;
    const hiShift = state.highlights * 0.35;
    const shShift = state.shadows * 0.38;
    const grainAmt = (state.grain / 100) * 28;
    const rand = grainAmt > 0 ? mulberry32(4219) : null;

    for (let i = 0; i < d.length; i += 4) {
      let r = d[i] * expMul;
      let g = d[i + 1] * expMul;
      let b = d[i + 2] * expMul;

      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      if (shShift !== 0 && luma < 140) {
        const w = (140 - luma) / 140;
        r += shShift * w;
        g += shShift * w;
        b += shShift * w;
      }
      if (hiShift !== 0 && luma > 130) {
        const w = (luma - 130) / 125;
        r += hiShift * w;
        g += hiShift * w;
        b += hiShift * w;
      }

      r = cFactor * (r - 128) + 128 + warmR;
      g = cFactor * (g - 128) + 128 + tintG;
      b = cFactor * (b - 128) + 128 + warmB;

      const lum2 = 0.299 * r + 0.587 * g + 0.114 * b;
      r = lum2 + (r - lum2) * satMul;
      g = lum2 + (g - lum2) * satMul;
      b = lum2 + (b - lum2) * satMul;

      if (fadeLift > 0) {
        r = fadeLift + r * (1 - fadeLift / 255);
        g = fadeLift + g * (1 - fadeLift / 255);
        b = fadeLift + b * (1 - fadeLift / 255);
      }

      if (rand) {
        const n = (rand() - 0.5) * grainAmt * 2;
        r += n;
        g += n;
        b += n;
      }

      d[i] = clampByte(r);
      d[i + 1] = clampByte(g);
      d[i + 2] = clampByte(b);
    }
    octx.putImageData(imgData, 0, 0);
  }

  // Vignette
  if (state.vignette > 0) {
    const grad = octx.createRadialGradient(
      photoW / 2,
      photoH / 2,
      Math.min(photoW, photoH) * 0.28,
      photoW / 2,
      photoH / 2,
      Math.hypot(photoW, photoH) * 0.56
    );
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, `rgba(0,0,0,${(state.vignette / 100) * 0.65})`);
    octx.fillStyle = grad;
    octx.fillRect(0, 0, photoW, photoH);
  }

  // Composite photo into frame
  if (state.frame === 'polaroid' || state.frame === 'postcard') {
    ctx.strokeStyle = 'rgba(0,0,0,0.08)';
    ctx.lineWidth = Math.max(1, Math.round(photoW * 0.002));
    ctx.strokeRect(padSide - 0.5, padTop - 0.5, photoW + 1, photoH + 1);
  }
  ctx.drawImage(off, padSide, padTop);

  // Sprocket holes for film strip frame
  if (state.frame === 'film') {
    const holeW = Math.max(4, Math.round(padSide * 0.42));
    const holeH = Math.round(holeW * 1.35);
    const step = Math.round(holeH * 1.85);
    ctx.fillStyle = '#2d2d2d';
    for (let y = padTop + 8; y + holeH < padTop + photoH; y += step) {
      ctx.fillRect(Math.round((padSide - holeW) / 2), y, holeW, holeH);
      ctx.fillRect(padSide + photoW + Math.round((padSide - holeW) / 2), y, holeW, holeH);
    }
  }

  // Stamps (date / location) on photo corner or film frame
  const stampParts: string[] = [];
  if (state.showDateStamp && state.dateText.trim()) stampParts.push(state.dateText.trim());
  if (state.showLocationStamp && state.locationText.trim()) stampParts.push(state.locationText.trim());
  if (stampParts.length > 0) {
    const stampText = stampParts.join(' · ');
    const fontSize = Math.max(11, Math.round(photoW * 0.032));
    ctx.font = `600 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    const sx = padSide + photoW - Math.round(fontSize * 0.7);
    const sy = padTop + photoH - Math.round(fontSize * 0.6);
    ctx.shadowColor = 'rgba(0,0,0,0.65)';
    ctx.shadowBlur = Math.max(2, Math.round(fontSize * 0.25));
    ctx.fillStyle = state.frame === 'film' ? '#ff9d42' : '#ffd285';
    ctx.fillText(stampText, sx, sy);
    ctx.shadowBlur = 0;
  }

  // Caption line
  if (state.captionText.trim()) {
    const caption = state.captionText.trim().slice(0, 90);
    const isLightFrame = state.frame === 'polaroid' || state.frame === 'postcard' || state.frame === 'minimal';
    const baseSize = Math.max(12, Math.round(photoW * (isLightFrame ? 0.044 : 0.036)));
    ctx.font =
      state.captionStyle === 'handwritten'
        ? `italic 500 ${Math.round(baseSize * 1.15)}px Georgia, "Times New Roman", serif`
        : `600 ${baseSize}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (state.frame === 'polaroid' || state.frame === 'postcard') {
      ctx.fillStyle = '#2d2620';
      ctx.fillText(caption, target.width / 2, padTop + photoH + padBottom * 0.52, photoW - 12);
    } else if (state.frame === 'film') {
      ctx.fillStyle = '#d9b589';
      ctx.fillText(caption, target.width / 2, padTop + photoH + padBottom * 0.52, photoW - 12);
    } else {
      const barH = Math.round(baseSize * 2.1);
      const grad = ctx.createLinearGradient(0, padTop + photoH - barH * 1.2, 0, padTop + photoH);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, 'rgba(0,0,0,0.68)');
      ctx.fillStyle = grad;
      ctx.fillRect(padSide, padTop + photoH - barH * 1.2, photoW, barH * 1.2);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(caption, target.width / 2, padTop + photoH - baseSize * 0.85, photoW - 24);
    }
  }

  ctx.restore();
}

export function renderEditorToDataUrl(
  img: HTMLImageElement,
  state: PhotoEditorState,
  format: 'image/jpeg' | 'image/png' = 'image/jpeg',
  quality = 0.9,
  maxEdge = 1280
): string {
  const canvas = document.createElement('canvas');
  renderPhotoEditorCanvas(canvas, img, state, maxEdge);
  return canvas.toDataURL(format, quality);
}
