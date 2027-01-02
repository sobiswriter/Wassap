// Precision AI Photo Editor engine: vector annotation types, normalized region descriptions,
// Canvas renderer (live overlay + baked marked guide for Nano Banana 3), and multi-reference prompt builder.

export type AiEditTool = 'brush' | 'circle' | 'box' | 'lasso' | 'pin' | 'erase';
export type AiEditMarkerColor = 'coral' | 'amber' | 'cyan';
export type AiEditRefRole = 'identity' | 'outfit' | 'output' | 'object' | 'background';

export interface AiEditPoint {
  /** Normalized 0..1 relative to image width. */
  x: number;
  /** Normalized 0..1 relative to image height. */
  y: number;
}

export interface AiEditAnnotation {
  id: string;
  kind: 'brush' | 'circle' | 'box' | 'lasso' | 'pin';
  color: AiEditMarkerColor;
  /** Normalized points: brush/lasso use polyline, circle/box use [start, end], pin uses [point]. */
  points: AiEditPoint[];
  /** Relative brush stroke width (fraction of image min edge, e.g. 0.035). */
  size?: number;
  /** 1-based badge number for pin annotations. */
  pinNumber?: number;
  /** Optional short label for a pin (e.g. "fix hand"). */
  label?: string;
}

export interface AiEditReference {
  id: string;
  dataUrl: string;
  role: AiEditRefRole;
  label?: string;
  note?: string;
}

export const AI_EDIT_MAX_EXTRA_REFS = 4; // + [Image 1] base + optional [Image 2] marked guide = 6 max refs

export const AI_EDIT_COLORS: Array<{
  id: AiEditMarkerColor;
  label: string;
  stroke: string;
  fill: string;
}> = [
  { id: 'coral', label: 'Coral', stroke: '#ff4d6d', fill: 'rgba(255, 77, 109, 0.24)' },
  { id: 'amber', label: 'Amber', stroke: '#f59e0b', fill: 'rgba(245, 158, 11, 0.24)' },
  { id: 'cyan', label: 'Cyan', stroke: '#06b6d4', fill: 'rgba(6, 182, 212, 0.24)' },
];

export const AI_EDIT_REF_ROLES: Array<{
  id: AiEditRefRole;
  label: string;
  short: string;
  guidance: string;
}> = [
  {
    id: 'identity',
    label: 'Face / Identity',
    short: 'Face',
    guidance: 'IDENTITY ANCHOR ONLY — lock exact face geometry, eyes, eyebrows, nose, lips, hairline, and complexion from this image. Do NOT copy its outfit, lighting, or background.',
  },
  {
    id: 'outfit',
    label: 'Outfit / Clothing',
    short: 'Outfit',
    guidance: 'GARMENT REFERENCE — match the exact clothing style, color, fabric texture, and neckline onto the subject while keeping face and pose natural.',
  },
  {
    id: 'output',
    label: 'Output / Style Ref',
    short: 'Output',
    guidance: 'PRIOR OUTPUT / CONTINUITY REFERENCE — match the natural realism, likeness, clothing consistency, lighting warmth, or placement quality from this shot.',
  },
  {
    id: 'object',
    label: 'Object / Prop',
    short: 'Object',
    guidance: 'OBJECT / PROP REFERENCE — insert, replace, or correct the marked item using this object’s exact shape, material, and colors matched to scene perspective and shadows.',
  },
  {
    id: 'background',
    label: 'Background / Place',
    short: 'Scene',
    guidance: 'ENVIRONMENT REFERENCE — match the room/location details, colors, depth, and ambient lighting inside the edited area.',
  },
];

export const AI_EDIT_QUICK_CHIPS: Array<{ id: string; label: string; prompt: string }> = [
  { id: 'fix-face', label: 'Fix likeness', prompt: 'Fix the marked face so it matches the persona identity naturally with realistic eyes, proportions, and matching lighting.' },
  { id: 'fix-hands', label: 'Fix hands', prompt: 'Correct the marked hands and fingers to look anatomically natural with 5 proper fingers and natural grip.' },
  { id: 'remove-obj', label: 'Remove marked', prompt: 'Completely remove the marked object/artifact and seamlessly fill the area with matching background texture and lighting.' },
  { id: 'fix-placement', label: 'Fix placement', prompt: 'Reposition and rescale the marked person/object so perspective, shadows, contact points, and depth match the real photo.' },
  { id: 'match-light', label: 'Match lighting', prompt: 'Re-light and blend the marked person/area to match the exact ambient light direction, shadows, white balance, and smartphone grain of the rest of the photo.' },
  { id: 'swap-outfit', label: 'Change outfit', prompt: 'Replace the clothing in the marked area naturally with matching folds, shadows, and realistic fabric texture.' },
  { id: 'natural-skin', label: 'Remove AI look', prompt: 'Remove any glossy/airbrushed AI texture inside the marked area and replace with authentic unretouched smartphone camera skin, hair strands, and noise.' },
  { id: 'blend-edges', label: 'Blend edges', prompt: 'Fix cutout halos, hard edges, and mismatched shadows around the marked region so it blends seamlessly into the original photo.' },
];

export function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return n < 0 ? 0 : n > 1 ? 1 : n;
}

export function getColorMeta(color: AiEditMarkerColor) {
  return AI_EDIT_COLORS.find((c) => c.id === color) || AI_EDIT_COLORS[0];
}

export function getRoleMeta(role: AiEditRefRole) {
  return AI_EDIT_REF_ROLES.find((r) => r.id === role) || AI_EDIT_REF_ROLES[2];
}

export function computeAnnotationBounds(ann: AiEditAnnotation): { minX: number; minY: number; maxX: number; maxY: number } {
  if (!ann.points.length) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  for (const p of ann.points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  if (ann.kind === 'brush' && ann.size) {
    const pad = ann.size / 2;
    minX = clamp01(minX - pad);
    minY = clamp01(minY - pad);
    maxX = clamp01(maxX + pad);
    maxY = clamp01(maxY + pad);
  }
  return { minX: clamp01(minX), minY: clamp01(minY), maxX: clamp01(maxX), maxY: clamp01(maxY) };
}

export function describeRegionPosition(cx: number, cy: number): string {
  const horiz = cx < 0.36 ? 'left' : cx > 0.64 ? 'right' : 'center';
  const vert = cy < 0.36 ? 'upper' : cy > 0.64 ? 'lower' : 'middle';
  if (vert === 'middle' && horiz === 'center') return 'center';
  if (vert === 'middle') return `middle-${horiz}`;
  if (horiz === 'center') return `${vert}-center`;
  return `${vert}-${horiz}`;
}

export function nextPinNumber(annotations: AiEditAnnotation[]): number {
  let max = 0;
  for (const ann of annotations) {
    if (ann.kind === 'pin' && (ann.pinNumber || 0) > max) {
      max = ann.pinNumber || 0;
    }
  }
  return max + 1;
}

export function describeAnnotationsForPrompt(annotations: AiEditAnnotation[]): string[] {
  const lines: string[] = [];
  for (const ann of annotations) {
    const c = getColorMeta(ann.color).label.toLowerCase();
    if (ann.kind === 'pin') {
      const p = ann.points[0] || { x: 0.5, y: 0.5 };
      const pos = describeRegionPosition(p.x, p.y);
      const pctX = Math.round(p.x * 100);
      const pctY = Math.round(p.y * 100);
      const note = ann.label?.trim() ? ` — "${ann.label.trim()}"` : '';
      lines.push(`- Pin #${ann.pinNumber || 1} (${c} marker) at ${pos} (${pctX}%, ${pctY}%)${note}`);
      continue;
    }
    const b = computeAnnotationBounds(ann);
    const cx = (b.minX + b.maxX) / 2;
    const cy = (b.minY + b.maxY) / 2;
    const pos = describeRegionPosition(cx, cy);
    const x1 = Math.round(b.minX * 100);
    const x2 = Math.round(b.maxX * 100);
    const y1 = Math.round(b.minY * 100);
    const y2 = Math.round(b.maxY * 100);
    const kindLabel =
      ann.kind === 'circle'
        ? 'circled area'
        : ann.kind === 'box'
          ? 'boxed area'
          : ann.kind === 'lasso'
            ? 'lasso-outlined area'
            : 'brush-highlighted area';
    lines.push(`- ${c} ${kindLabel} in ${pos} (x: ${x1}%–${x2}%, y: ${y1}%–${y2}%)`);
  }
  return lines;
}

/** Hit-test an annotation in normalized coords (used by the Erase tool). */
export function hitTestAnnotation(ann: AiEditAnnotation, point: AiEditPoint, tolerance = 0.045): boolean {
  if (!ann.points.length) return false;
  if (ann.kind === 'pin') {
    const p = ann.points[0];
    return Math.hypot(p.x - point.x, p.y - point.y) <= Math.max(tolerance, 0.06);
  }
  if (ann.kind === 'brush') {
    const r = Math.max(tolerance, (ann.size || 0.03) * 0.75);
    return ann.points.some((p) => Math.hypot(p.x - point.x, p.y - point.y) <= r);
  }
  const b = computeAnnotationBounds(ann);
  return (
    point.x >= b.minX - tolerance * 0.4 &&
    point.x <= b.maxX + tolerance * 0.4 &&
    point.y >= b.minY - tolerance * 0.4 &&
    point.y <= b.maxY + tolerance * 0.4
  );
}

/** Renders all vector annotations onto a 2D context sized `(width, height)`. */
export function drawAiAnnotationsOnContext(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  annotations: AiEditAnnotation[]
): void {
  const minEdge = Math.max(1, Math.min(width, height));
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const ann of annotations) {
    if (!ann.points.length) continue;
    const color = getColorMeta(ann.color);
    const strokeW = Math.max(2, Math.round(minEdge * 0.006));

    if (ann.kind === 'brush') {
      const brushPx = Math.max(8, Math.round(minEdge * (ann.size || 0.04)));
      ctx.save();
      ctx.strokeStyle = color.stroke;
      ctx.globalAlpha = 0.48;
      ctx.lineWidth = brushPx;
      ctx.beginPath();
      if (ann.points.length === 1) {
        ctx.arc(ann.points[0].x * width, ann.points[0].y * height, brushPx / 2, 0, Math.PI * 2);
        ctx.fillStyle = color.stroke;
        ctx.fill();
      } else {
        ctx.moveTo(ann.points[0].x * width, ann.points[0].y * height);
        for (let i = 1; i < ann.points.length; i += 1) {
          ctx.lineTo(ann.points[i].x * width, ann.points[i].y * height);
        }
        ctx.stroke();
      }
      ctx.restore();
      continue;
    }

    if (ann.kind === 'circle' && ann.points.length >= 2) {
      const [a, b] = ann.points;
      const x1 = Math.min(a.x, b.x) * width;
      const y1 = Math.min(a.y, b.y) * height;
      const w = Math.abs(b.x - a.x) * width;
      const h = Math.abs(b.y - a.y) * height;
      const rx = Math.max(4, w / 2);
      const ry = Math.max(4, h / 2);
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(x1 + rx, y1 + ry, rx, ry, 0, 0, Math.PI * 2);
      ctx.fillStyle = color.fill;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = strokeW + 2;
      ctx.stroke();
      ctx.strokeStyle = color.stroke;
      ctx.lineWidth = strokeW;
      ctx.stroke();
      ctx.restore();
      continue;
    }

    if (ann.kind === 'box' && ann.points.length >= 2) {
      const [a, b] = ann.points;
      const x = Math.min(a.x, b.x) * width;
      const y = Math.min(a.y, b.y) * height;
      const w = Math.max(6, Math.abs(b.x - a.x) * width);
      const h = Math.max(6, Math.abs(b.y - a.y) * height);
      ctx.save();
      ctx.fillStyle = color.fill;
      ctx.fillRect(x, y, w, h);
      ctx.setLineDash([strokeW * 2.4, strokeW * 1.6]);
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = strokeW + 2;
      ctx.strokeRect(x, y, w, h);
      ctx.strokeStyle = color.stroke;
      ctx.lineWidth = strokeW;
      ctx.strokeRect(x, y, w, h);
      ctx.restore();
      continue;
    }

    if (ann.kind === 'lasso' && ann.points.length >= 2) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(ann.points[0].x * width, ann.points[0].y * height);
      for (let i = 1; i < ann.points.length; i += 1) {
        ctx.lineTo(ann.points[i].x * width, ann.points[i].y * height);
      }
      if (ann.points.length >= 3) ctx.closePath();
      ctx.fillStyle = color.fill;
      ctx.fill();
      ctx.setLineDash([strokeW * 2, strokeW * 1.4]);
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = strokeW + 2;
      ctx.stroke();
      ctx.strokeStyle = color.stroke;
      ctx.lineWidth = strokeW;
      ctx.stroke();
      ctx.restore();
      continue;
    }

    if (ann.kind === 'pin') {
      const p = ann.points[0];
      const cx = p.x * width;
      const cy = p.y * height;
      const r = Math.max(12, Math.round(minEdge * 0.032));
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.5)';
      ctx.shadowBlur = Math.max(4, Math.round(r * 0.35));
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = color.stroke;
      ctx.fill();
      ctx.lineWidth = Math.max(2, Math.round(r * 0.16));
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 ${Math.round(r * 1.05)}px system-ui, -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(ann.pinNumber || 1), cx, cy + 0.5);
      ctx.restore();
    }
  }

  ctx.restore();
}

/** Bakes the base image + high-contrast annotations into a JPEG Marked Guide for the AI image editor. */
export function renderAnnotatedGuideDataUrl(
  img: HTMLImageElement,
  annotations: AiEditAnnotation[],
  maxEdge = 1024
): string {
  const rawW = img.naturalWidth || img.width || 1;
  const rawH = img.naturalHeight || img.height || 1;
  const scale = Math.min(1, maxEdge / Math.max(rawW, rawH));
  const w = Math.max(64, Math.round(rawW * scale));
  const h = Math.max(64, Math.round(rawH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.drawImage(img, 0, 0, w, h);
  drawAiAnnotationsOnContext(ctx, w, h, annotations);
  return canvas.toDataURL('image/jpeg', 0.84);
}

/**
 * Builds the strict multi-image prompt for Nano Banana 3 precision in-place photo editing.
 * Numbering matches: [Image 1] clean base photo, optional [Image 2] annotated guide, then extra refs.
 */
export function buildAiEditPrompt(input: {
  instruction: string;
  annotations: AiEditAnnotation[];
  references: AiEditReference[];
  personaName?: string;
}): string {
  const hasGuide = input.annotations.length > 0;
  const regionLines = describeAnnotationsForPrompt(input.annotations);
  const refs = input.references.slice(0, AI_EDIT_MAX_EXTRA_REFS);
  const startRefNum = hasGuide ? 3 : 2;
  const lines: string[] = [
    'PRECISION IN-PLACE PHOTO EDITING TASK (CRITICAL):',
    'You are editing [Image 1] (the CLEAN ORIGINAL PHOTOGRAPH). Produce ONE seamless, photorealistic edited photograph matching [Image 1]’s exact crop, framing, aspect ratio, camera viewpoint, ambient lighting, grain, and lens depth of field.',
    '',
    'Multi-image roles (strictly isolate each numbered image):',
    '- [Image 1] CLEAN BASE PHOTO (MASTER CANVAS): Keep every unmarked person, face, clothing detail, background object, color tone, shadow, and camera noise from [Image 1] IDENTICAL and untouched.',
  ];

  if (hasGuide) {
    lines.push(
      '- [Image 2] MARKED REGION GUIDE (INSTRUCTION MAP ONLY): Colored brush highlights, circles, boxes, lasso outlines, and numbered pins on [Image 2] show EXACTLY WHERE to apply the requested edits on [Image 1]. Restrict edits tightly to these marked regions and blend edges seamlessly into [Image 1]. DO NOT draw, trace, or leave ANY colored marker strokes, circles, boxes, dashed lines, translucent fills, or numbered pin badges in the final output image.'
    );
  }

  refs.forEach((ref, idx) => {
    const num = startRefNum + idx;
    const role = getRoleMeta(ref.role);
    const labelPart = ref.label?.trim() ? ` (${ref.label.trim()})` : '';
    const notePart = ref.note?.trim() ? ` User note: "${ref.note.trim()}".` : '';
    lines.push(`- [Image ${num}] ${role.label}${labelPart}: ${role.guidance}${notePart}`);
  });

  if (regionLines.length > 0) {
    lines.push('', 'Marked areas / pins on [Image 2]:', ...regionLines);
  }

  const trimmedInstruction = input.instruction.trim();
  lines.push(
    '',
    `Requested edit instruction: ${JSON.stringify(trimmedInstruction || 'Fix and seamlessly blend the marked areas cleanly.')}`,
    '',
    'Final quality & realism rules:',
    '- Output MUST look like a real, unedited candid smartphone photo taken on the same camera as [Image 1].',
    '- Match exact lighting direction, shadow softness, color temperature, skin pores, hair detail, fabric folds, and subtle sensor noise.',
    '- NEVER add watermarks, borders, text overlays, or any leftover guide drawings/pins.',
  );

  if (input.personaName?.trim()) {
    lines.push(`- When editing ${input.personaName.trim()}, prioritize believable natural proportions, eye gaze, and exact facial likeness.`);
  }

  return lines.join('\n');
}
