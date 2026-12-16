import { Chat, Message } from '../types';
import { compressImage } from './imageCompressor';

export type SharedMediaTab = 'media' | 'docs' | 'stickers' | 'links';

export interface SharedMediaItem {
  id: string;
  messageId: string;
  chatId: string;
  chatName: string;
  category: SharedMediaTab;
  isVideo?: boolean;
  isSticker?: boolean;
  isGif?: boolean;
  mediaId?: string;
  inlineSrc?: string;
  fileName?: string;
  fileSize?: number;
  url?: string;
  hostname?: string;
  textSnippet?: string;
  senderName: string;
  timestamp: string;
  date?: string;
  sortOrder: number;
}

export interface SharedMediaSummary {
  media: SharedMediaItem[];
  docs: SharedMediaItem[];
  stickers: SharedMediaItem[];
  links: SharedMediaItem[];
  stripItems: SharedMediaItem[];
  totalCount: number;
}

const URL_EXTRACT_REGEX = /\bhttps?:\/\/[^\s<>"'`)\]]+/gi;

export function isSafeMediaOrLinkUrl(value: string, allowDataImage = true): boolean {
  const trimmed = (value || '').trim();
  if (!trimmed) return false;
  if (allowDataImage && /^data:image\/(?:png|jpe?g|gif|webp|avif|svg\+xml);base64,/i.test(trimmed)) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function buildDefaultAvatarDataUrl(name?: string): string {
  const initial = ((name || '?').trim().charAt(0) || '?').toUpperCase();
  const safeInitial = initial.replace(/[<>&"']/g, '?');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect width="240" height="240" fill="#54656f"/><circle cx="120" cy="92" r="42" fill="#d1d7db"/><path d="M44 214c8-40 38-64 76-64s68 24 76 64" fill="#d1d7db"/><text x="120" y="106" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="36" font-weight="700" fill="#54656f">${safeInitial}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export async function readAndCompressAvatarFile(file: File): Promise<string> {
  try {
    return await compressImage(file, 768, 0.85);
  } catch {
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        if (typeof reader.result === 'string' && reader.result) {
          resolve(reader.result);
        } else {
          reject(new Error('Failed to read image file'));
        }
      };
      reader.onerror = () => reject(new Error('Failed to read image file'));
      reader.readAsDataURL(file);
    });
  }
}

function getInlineVisualSource(message: Message): string | undefined {
  if (message.attachment?.data && message.attachment.type !== 'audio') {
    return message.attachment.data;
  }
  if (message.image) {
    return message.image;
  }
  return undefined;
}

export function extractValidUrls(text?: string): Array<{ url: string; hostname: string }> {
  if (!text) return [];
  const matches = text.match(URL_EXTRACT_REGEX) || [];
  const seen = new Set<string>();
  const results: Array<{ url: string; hostname: string }> = [];

  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;:!?]+$/, '');
    if (seen.has(cleaned)) continue;
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        seen.add(cleaned);
        results.push({ url: parsed.href, hostname: parsed.hostname.replace(/^www\./, '') });
      }
    } catch {
      // Ignore malformed URL matches
    }
  }
  return results;
}

export function collectChatSharedMedia(input: Chat | Chat[] | undefined | null): SharedMediaSummary {
  const chatList = !input ? [] : Array.isArray(input) ? input : [input];
  const media: SharedMediaItem[] = [];
  const docs: SharedMediaItem[] = [];
  const stickers: SharedMediaItem[] = [];
  const links: SharedMediaItem[] = [];

  let fallbackSeq = 0;

  for (const chat of chatList) {
    const messages = chat?.messages || [];
    for (const message of messages) {
      fallbackSeq += 1;
      if (!message || message.isDeleted) continue;

      const sortOrder =
        typeof message.timestampEpoch === 'number' && Number.isFinite(message.timestampEpoch)
          ? message.timestampEpoch
          : fallbackSeq;
      const senderName = message.sender === 'me' ? 'You' : (message.senderName || chat.name);
      const inlineSrc = getInlineVisualSource(message);
      const mediaId = message.mediaId || message.attachment?.mediaId;

      const isStickerItem = Boolean(
        message.isSticker ||
        message.isGif ||
        message.attachment?.isGif ||
        (typeof message.image === 'string' && message.image.toLowerCase().includes('sticker'))
      );

      if (isStickerItem && (inlineSrc || mediaId)) {
        const isGif = Boolean(
          message.isGif ||
          message.attachment?.isGif ||
          inlineSrc?.toLowerCase().includes('.gif') ||
          inlineSrc?.startsWith('data:image/gif')
        );
        stickers.push({
          id: `${chat.id}:${message.id}:sticker`,
          messageId: message.id,
          chatId: chat.id,
          chatName: chat.name,
          category: 'stickers',
          isSticker: !isGif,
          isGif,
          isVideo: message.attachment?.type === 'video',
          mediaId,
          inlineSrc,
          fileName: message.attachment?.name || (isGif ? 'GIF' : 'Sticker'),
          textSnippet: message.text || undefined,
          senderName,
          timestamp: message.timestamp,
          date: message.date,
          sortOrder,
        });
      } else if (message.attachment?.type === 'document') {
        docs.push({
          id: `${chat.id}:${message.id}:doc`,
          messageId: message.id,
          chatId: chat.id,
          chatName: chat.name,
          category: 'docs',
          mediaId,
          inlineSrc: message.attachment.data || undefined,
          fileName: message.attachment.name || 'Document',
          fileSize: message.attachment.size,
          textSnippet: message.text || undefined,
          senderName,
          timestamp: message.timestamp,
          date: message.date,
          sortOrder,
        });
      } else if (
        message.attachment?.type === 'image' ||
        message.attachment?.type === 'video' ||
        Boolean(message.image) ||
        Boolean(message.mediaId)
      ) {
        media.push({
          id: `${chat.id}:${message.id}:media`,
          messageId: message.id,
          chatId: chat.id,
          chatName: chat.name,
          category: 'media',
          isVideo: message.attachment?.type === 'video',
          mediaId,
          inlineSrc,
          fileName: message.attachment?.name,
          fileSize: message.attachment?.size,
          textSnippet: message.text || undefined,
          senderName,
          timestamp: message.timestamp,
          date: message.date,
          sortOrder,
        });
      }

      const extractedUrls = extractValidUrls(message.text);
      extractedUrls.forEach((link, idx) => {
        links.push({
          id: `${chat.id}:${message.id}:link:${idx}`,
          messageId: message.id,
          chatId: chat.id,
          chatName: chat.name,
          category: 'links',
          url: link.url,
          hostname: link.hostname,
          textSnippet: message.text,
          senderName,
          timestamp: message.timestamp,
          date: message.date,
          sortOrder,
        });
      });
    }
  }

  const byNewest = (a: SharedMediaItem, b: SharedMediaItem) => b.sortOrder - a.sortOrder;
  media.sort(byNewest);
  docs.sort(byNewest);
  stickers.sort(byNewest);
  links.sort(byNewest);

  const stripItems = [...media, ...stickers, ...docs]
    .sort(byNewest)
    .slice(0, 14);

  return {
    media,
    docs,
    stickers,
    links,
    stripItems,
    totalCount: media.length + docs.length + stickers.length + links.length,
  };
}

export function formatFileSizeLabel(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return 'Document';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
