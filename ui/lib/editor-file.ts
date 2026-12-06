const MEDIA_EXT: Record<string, "image" | "video" | "audio" | "pdf"> = {
  png: "image", jpg: "image", jpeg: "image", gif: "image", webp: "image", svg: "image", ico: "image", avif: "image",
  // non-native containers (mkv, avi, ...) play via the HLS transcoder
  mp4: "video", webm: "video", mov: "video", m4v: "video", mkv: "video", avi: "video",
  flv: "video", wmv: "video", mpg: "video", mpeg: "video", mts: "video", m2ts: "video",
  mp3: "audio", wav: "audio", m4a: "audio", flac: "audio", ogg: "audio", aiff: "audio", opus: "audio",
  pdf: "pdf",
};

export function editorMedia(path: string) {
  const name = path.split("/").pop() || "";
  const extension = name.toLowerCase().split(".").pop() || "";
  return Object.hasOwn(MEDIA_EXT, extension) ? MEDIA_EXT[extension] : undefined;
}
