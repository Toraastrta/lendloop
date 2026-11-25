/**
 * Server-side check of an uploaded listing photo.
 *
 * The browser re-encodes photos to JPEG through a canvas, which drops EXIF
 * (GPS position, camera serial, timestamps). This check does not trust that:
 * it reads the stored bytes and refuses anything that is not a small JPEG
 * or that still carries metadata segments. Only segment headers before the
 * image data are read, so this is cheap and does not decode the image.
 */
export const MAX_PHOTO_BYTES = 1_000_000;

export type PhotoProblem = "PHOTO_TOO_LARGE" | "PHOTO_NOT_JPEG" | "PHOTO_HAS_METADATA";

// APP1 = EXIF and XMP, APP13 = IPTC / Photoshop. These are where location,
// device and author data live. APP0 (JFIF) and APP2 (ICC colour profile) are fine.
const METADATA_MARKERS = new Set([0xe1, 0xed]);

export function inspectJpeg(bytes: Uint8Array): PhotoProblem | null {
  if (bytes.length > MAX_PHOTO_BYTES) return "PHOTO_TOO_LARGE";
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return "PHOTO_NOT_JPEG";

  let i = 2;
  while (i + 1 < bytes.length) {
    if (bytes[i] !== 0xff) return "PHOTO_NOT_JPEG";
    const marker = bytes[i + 1];
    if (marker === 0xff) {
      i += 1; // fill byte
      continue;
    }
    if (marker === 0xda) return null; // start of scan: image data follows, headers were clean
    if (marker === 0xd9) return "PHOTO_NOT_JPEG"; // end of image before any image data
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      i += 2; // markers without a length
      continue;
    }
    if (i + 3 >= bytes.length) return "PHOTO_NOT_JPEG";
    const length = (bytes[i + 2] << 8) | bytes[i + 3];
    if (length < 2) return "PHOTO_NOT_JPEG";
    if (METADATA_MARKERS.has(marker)) return "PHOTO_HAS_METADATA";
    i += 2 + length;
  }
  return "PHOTO_NOT_JPEG"; // ran out of bytes before the image data
}
