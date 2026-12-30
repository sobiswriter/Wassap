import type { PersonaBackupData } from '../types';
import { createZipArchive, dataUrlToUint8Array, parseZipArchive, type ZipEntry } from './zip';
import { parsePersonaBackup } from './personaBackup';

export interface PersonaRoomPhotoAsset {
  roomId: string;
  mimeType: string;
  dataUrl: string;
}

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const EXT_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function buildPersonaBackupZip(
  backup: PersonaBackupData,
  roomPhotos: PersonaRoomPhotoAsset[]
): Uint8Array {
  const manifestRoomPaths: Record<string, string> = {};
  const entries: ZipEntry[] = [];

  for (const asset of roomPhotos) {
    const ext = MIME_TO_EXT[asset.mimeType.toLowerCase()] || 'jpg';
    const safeRoomId = asset.roomId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const zipPath = `home-rooms/${safeRoomId}.${ext}`;
    manifestRoomPaths[asset.roomId] = zipPath;
    entries.push({
      name: zipPath,
      data: dataUrlToUint8Array(asset.dataUrl),
    });
  }

  const envelope = {
    ...backup,
    homeRoomAssets: manifestRoomPaths,
  };
  entries.unshift({
    name: 'persona.json',
    data: JSON.stringify(envelope, null, 2),
  });

  return createZipArchive(entries);
}

export async function parsePersonaBackupZip(bytes: Uint8Array): Promise<{
  persona: PersonaBackupData['persona'];
  roomPhotos: Record<string, string>;
}> {
  const entries = await parseZipArchive(bytes);
  const byName = new Map(entries.map((entry) => [entry.name.replace(/\\/g, '/'), entry]));
  const jsonEntry = byName.get('persona.json');
  if (!jsonEntry) {
    throw new Error('Invalid persona backup ZIP: missing persona.json.');
  }

  const rawText = new TextDecoder('utf-8').decode(jsonEntry.data);
  const raw = JSON.parse(rawText);
  const persona = parsePersonaBackup(raw);
  const roomPhotos: Record<string, string> = {};

  const manifest = raw?.homeRoomAssets;
  if (manifest && typeof manifest === 'object' && !Array.isArray(manifest)) {
    for (const [roomId, pathVal] of Object.entries(manifest)) {
      if (typeof pathVal !== 'string') continue;
      const asset = byName.get(pathVal.replace(/\\/g, '/'));
      if (!asset) continue;
      const ext = pathVal.split('.').pop()?.toLowerCase() || 'jpg';
      const mimeType = EXT_TO_MIME[ext] || 'image/jpeg';
      roomPhotos[roomId] = `data:${mimeType};base64,${uint8ToBase64(asset.data)}`;
    }
  }

  return { persona, roomPhotos };
}
