"use client";

import { useAction, useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { useCallback } from "react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

const MAX_SIDE = 1200;
const TARGET_BYTES = 900_000; // the server refuses anything over 1 MB

/**
 * Re-encodes a photo to JPEG through a canvas. A canvas has no EXIF, so GPS
 * position, camera serial and timestamps are dropped. The orientation tag
 * is applied to the pixels first (imageOrientation: "from-image"), so the
 * photo doesn't come out sideways once the tag is gone. The server checks
 * the result again (convex/lib/photo.ts).
 */
export async function toCleanJpeg(file: File): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new ConvexError("PHOTO_UNREADABLE");
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  for (const quality of [0.85, 0.7, 0.55]) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob && blob.size <= TARGET_BYTES) return blob;
  }
  throw new ConvexError("PHOTO_TOO_LARGE");
}

/** Clean → upload to Convex storage → server check and attach. */
export function usePhotoUpload() {
  const generateUploadUrl = useMutation(api.photos.generateUploadUrl);
  const setPhoto = useAction(api.photos.setPhoto);
  return useCallback(
    async (toolId: Id<"tools">, file: File) => {
      const jpeg = await toCleanJpeg(file);
      const url = await generateUploadUrl({});
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: jpeg });
      if (!res.ok) throw new Error(`upload failed (${res.status})`);
      const { storageId } = (await res.json()) as { storageId: Id<"_storage"> };
      await setPhoto({ toolId, storageId });
    },
    [generateUploadUrl, setPhoto],
  );
}
