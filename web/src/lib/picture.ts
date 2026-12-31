import { KEY_REFUSED, SECRET } from "./refusals";

/** A picture that waits in the chat box for its question. */
export interface Picture {
  name: string;
  /** Made smaller here, and without the place and the camera that a photo can carry. */
  file: File;
  /** A small copy as a data: address: the page may show no other kind (vercel.json, img-src). */
  preview: string;
}

export const PICTURE_ACCEPT = ".png,.jpg,.jpeg,.webp";
const TYPES = ["image/png", "image/jpeg", "image/webp"];
const MOST_BYTES = 25 * 1024 * 1024;
const LONGEST = 1600; // px: small text on a screenshot can still be read
const PREVIEW = 160;

export const isPicture = (f: File) => TYPES.includes(f.type) || (!f.type && /\.(?:png|jpe?g|webp)$/i.test(f.name));

function draw(bitmap: ImageBitmap, longest: number): HTMLCanvasElement {
  const k = Math.min(1, longest / Math.max(bitmap.width, bitmap.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bitmap.width * k));
  c.height = Math.max(1, Math.round(bitmap.height * k));
  const g = c.getContext("2d");
  if (!g) throw new Error("no canvas");
  g.fillStyle = "#FFFFFF"; // a see-through picture would become black
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bitmap, 0, 0, c.width, c.height);
  return c;
}

/** Throws an Error with words for the person. */
export async function preparePicture(file: File): Promise<Picture> {
  if (file.size > MOST_BYTES) throw new Error("The picture must be 25 MB or smaller.");
  try {
    const bitmap = await createImageBitmap(file);
    const blob = await new Promise<Blob | null>((r) => draw(bitmap, LONGEST).toBlob(r, "image/jpeg", 0.88));
    const preview = draw(bitmap, PREVIEW).toDataURL("image/jpeg", 0.8);
    bitmap.close();
    if (!blob) throw new Error("empty");
    return { name: file.name, file: new File([blob], "picture.jpg", { type: "image/jpeg" }), preview };
  } catch {
    throw new Error("This picture could not be opened. Try a PNG or JPEG file.");
  }
}

/** Why there is no answer about the picture, in plain words. */
export function pictureTrouble(trouble: string | null, admin: boolean): string {
  switch (trouble) {
    case "secret":
      return SECRET;
    case "no_picture_model":
      return admin ? "No AI that can see pictures is connected. Set a Gemini or Claude key on the server." : "No AI that can see pictures is connected. Please tell an admin.";
    case "quota":
      return "The AI limit for today is used up. Try again tomorrow.";
    case "timeout":
      return "The AI took too long with this picture. Try again.";
    case "key_rejected":
      return admin ? "The AI key was refused by the provider. Put a new one on the server." : KEY_REFUSED;
    default:
      return trouble?.startsWith("guard_") ? "Atlas stopped this answer, because it did not pass the safety check. Ask in other words." : "The AI did not answer. Try again in a minute.";
  }
}
