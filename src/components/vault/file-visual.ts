// What a Vault file looks like before it's opened: its icon, and (for an image) a picture
// fetched only when it nears the screen. Shared by the file cards and the phone's strip.
import { useEffect, useRef, useState } from "react";
import { File as FileIcon, FileText, FileArchive, Image as ImageIcon } from "lucide-react";
import { cachedPreviewUrl, getPreviewUrl, getExtension, isImage, isPdf, type VaultFile } from "@/lib/vault";

export function pickFileIcon(file: VaultFile) {
  if (isImage(file)) return ImageIcon;
  if (isPdf(file)) return FileText;
  if (["zip", "rar", "7z", "tar", "gz"].includes(getExtension(file.name))) return FileArchive;
  if (["txt", "md", "csv", "json", "log", "doc", "docx"].includes(getExtension(file.name))) return FileText;
  return FileIcon;
}

/**
 * An image's picture, fetched only when the card comes near the screen: its
 * signed URL is minted then (batched with its neighbours in lib/vault) and kept
 * for the session, so a repeat visit paints at once.
 */
export function useLazyImageUrl<T extends HTMLElement = HTMLDivElement>(file: VaultFile) {
  const ref = useRef<T>(null);
  const image = isImage(file);
  const [url, setUrl] = useState<string | null>(() => (image ? cachedPreviewUrl(file.storage_path) : null));

  useEffect(() => {
    if (!image || url) return;
    const el = ref.current;
    if (!el) return;
    let active = true;
    const load = () =>
      getPreviewUrl(file.storage_path)
        .then((u) => active && setUrl(u))
        .catch(() => {});
    if (typeof IntersectionObserver === "undefined") {
      load();
      return () => {
        active = false;
      };
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          load();
        }
      },
      { rootMargin: "300px 0px" },
    );
    io.observe(el);
    return () => {
      active = false;
      io.disconnect();
    };
  }, [file.storage_path, image, url]);

  return { ref, url };
}
