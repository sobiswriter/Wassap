import type { TripRecord } from '../types';

export const TRIP_WRAPUP_MAX_PHOTOS_PER_CALL = 10;
export const TRIP_WRAPUP_THUMB_MAX_DIM = 640;
export const TRIP_WRAPUP_THUMB_QUALITY = 0.72;
export const TRIP_WRAPUP_MAX_POLAROIDS = 8;

export interface TripPhotoInput {
  id: string;
  dataUrl: string;
  caption?: string;
}

export function chunkTripPhotos<T>(items: T[], chunkSize = TRIP_WRAPUP_MAX_PHOTOS_PER_CALL): T[][] {
  const safeSize = Math.max(1, Math.min(12, Math.floor(chunkSize)));
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += safeSize) {
    out.push(items.slice(i, i + safeSize));
  }
  return out;
}

export function buildTripDiaryPrompt(input: {
  personaName: string;
  companionName?: string;
  trip: Pick<TripRecord, 'title' | 'location' | 'startDate' | 'endDate' | 'notes'>;
  userNotes?: string;
  photoCaptions: Array<string | undefined>;
  segmentIndex?: number;
  totalSegments?: number;
  priorSummary?: string;
}): string {
  const total = input.totalSegments || 1;
  const idx = (input.segmentIndex || 0) + 1;
  const where = input.trip.location ? ` at ${input.trip.location}` : '';
  const dateRange =
    input.trip.endDate && input.trip.endDate !== input.trip.startDate
      ? `${input.trip.startDate} to ${input.trip.endDate}`
      : input.trip.startDate;

  const captionLines = input.photoCaptions
    .map((cap, i) => `Photo ${i + 1}: ${cap?.trim() ? cap.trim() : '(no caption — look closely at the image)'}`)
    .join('\n');

  const lines: string[] = [
    `You are ${input.personaName}, writing a heartfelt, vivid, first-person Trip Diary entry about "${input.trip.title}"${where} (${dateRange}) spent together with ${input.companionName || 'the user'}.`,
    total > 1
      ? `This is part ${idx} of ${total} of the trip photo album. Weave it seamlessly as a continuing journal narrative${idx === total ? ' with a warm closing reflection.' : ' without a premature goodbye.'}`
      : `Write it as one cohesive keepsake journal entry that feels lived-in, warm, sensory, and genuinely personal — never robotic or listicle-like.`,
    input.priorSummary ? `Notes from earlier photos in this trip:\n${input.priorSummary.slice(0, 1200)}` : '',
    input.trip.notes ? `Saved trip note: ${input.trip.notes}` : '',
    input.userNotes?.trim() ? `User highlights/context: ${input.userNotes.trim()}` : '',
    input.photoCaptions.length > 0 ? `Attached photos (inspect every image carefully and weave specific real visual details you notice — light, outfits, food, scenery, mood):\n${captionLines}` : '',
    `Formatting rules: Use natural paragraphs, gentle imagery, and crisp emotional honesty. Never mention "AI", "attached images", "Photo 1", or "prompt". Write straight in ${input.personaName}'s authentic voice.`,
  ];

  return lines.filter(Boolean).join('\n\n');
}

export function buildTripSavedMemoryTile(trip: Pick<TripRecord, 'title' | 'location'>, photoCount: number): string {
  const where = trip.location ? ` at ${trip.location}` : '';
  const photos = photoCount > 0 ? ` (${photoCount} photos)` : '';
  return `[Today] Saved Trip Diary: ${trip.title}${where}${photos}`.slice(0, 180);
}
