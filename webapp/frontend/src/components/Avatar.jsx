// Round profile picture; falls back to the person's initials.
export function initials(user) {
  const src = (user?.name || user?.email || "?").trim();
  const parts = src.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return ((parts[0]?.[0] || "?") + (parts.length > 1 ? parts[1][0] : "")).toUpperCase();
}

export default function Avatar({ user, size = 40, ring = false }) {
  return (
    <span className={`avatar ${ring ? "ring" : ""}`} style={{ width: size, height: size, fontSize: size * 0.38 }}>
      {user?.photo ? <img src={user.photo} alt="" /> : <span>{initials(user)}</span>}
    </span>
  );
}

// Center-crop an image file to a square and shrink it, so the upload stays small
export async function fileToAvatar(file, px = 256) {
  if (!/^image\/(png|jpeg|webp|gif|bmp)$/.test(file.type)) throw new Error("Choose a PNG, JPEG or WebP picture");
  if (file.size > 15 * 1024 * 1024) throw new Error("That picture is larger than 15 MB");
  const bmp = await createImageBitmap(file);
  const side = Math.min(bmp.width, bmp.height);
  const c = document.createElement("canvas");
  c.width = c.height = px;
  c.getContext("2d").drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, px, px);
  bmp.close?.();
  return c.toDataURL("image/jpeg", 0.85);
}
