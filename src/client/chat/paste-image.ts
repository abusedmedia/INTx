export const PASTE_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;

export const MAX_PASTE_IMAGE_BYTES = 8 * 1024 * 1024;

type ClipboardFileItem = {
  kind: string;
  type: string;
  getAsFile?: () => File | null;
};

export type ClipboardImageSource = {
  files?: ArrayLike<File | null> | null;
  items?: ArrayLike<ClipboardFileItem | null> | null;
};

function listedFiles(source: ClipboardImageSource): File[] {
  const found: File[] = [];
  const files = source.files;
  if (files && files.length > 0) {
    for (let index = 0; index < files.length; index += 1) {
      const file = files[index];
      if (file) found.push(file);
    }
    return found;
  }
  const items = source.items;
  if (!items) return found;
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (!item || item.kind !== "file" || !item.getAsFile) continue;
    const file = item.getAsFile();
    if (file) found.push(file);
  }
  return found;
}

/** Every image on a paste, from the file list or from clipboard items. */
export function clipboardImages(source: ClipboardImageSource | null): File[] {
  if (!source) return [];
  return listedFiles(source).filter((file) => file.type.startsWith("image/"));
}

/** The first image on a paste, from the file list or from clipboard items. */
export function clipboardImage(source: ClipboardImageSource | null): File | null {
  return clipboardImages(source)[0] ?? null;
}

export function pasteImageError(file: { type: string; size: number }): string | null {
  if (!(PASTE_IMAGE_TYPES as readonly string[]).includes(file.type)) {
    return "Paste a PNG, JPEG, GIF, or WebP image.";
  }
  if (file.size < 1) return "The image was empty.";
  if (file.size > MAX_PASTE_IMAGE_BYTES) return "Keep a pasted image under 8 MB.";
  return null;
}
