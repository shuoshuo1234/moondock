export const VOICE_TAGS = [
  "男-儿童",
  "男-少年",
  "男-青年",
  "男-中年",
  "男-老年",
  "女-儿童",
  "女-少年",
  "女-青年",
  "女-中年",
  "女-老年",
  "中性-未定",
] as const;

export interface GalleryMediaItem {
  id: string;
  kind: "stand" | "album";
  url: string; // thumb or preview URL (data URL or HTTP)
  origRel?: string;
  cutoutRel?: string;
  cutoutUrl?: string;
  fullUrl?: string;
  active?: boolean;
}

export interface GalleryFolder {
  name: string;
  count: number;
  source: "bangumi" | "personal";
}

export interface GalleryCharacter {
  char_key: string;
  char_name: string;
  folder_name: string;
  source: "bangumi" | "personal";
  bangumi_id?: number | null;
  mtime?: number;
  cover_url: string;
  avatar_url?: string;
  promo_rel?: string;
  cover_source_rel?: string;
  active_stand?: string;
  media: GalleryMediaItem[];
  bound_cards: Record<string, string>;
  chassisTags: string[];
  album_stands?: Record<string, string>;
}

export interface LocalLibraryStand {
  stand_id: string;
  orig_rel: string;
  cutout_rel: string | null;
  thumb_data_url: string | null;
}

export interface LocalLibraryAlbum {
  album_id: string;
  rel: string;
  thumb_data_url: string | null;
}

export interface LocalLibraryItem {
  char_key: string;
  char_name: string;
  folder_name: string;
  source: "bangumi" | "personal";
  bangumi_id: number | null;
  mtime: number;
  active_stand: string;
  promo_rel: string | null;
  cover_source_rel?: string | null;
  cover_data_url: string | null;
  avatar_data_url?: string | null;
  stands: LocalLibraryStand[];
  albums: LocalLibraryAlbum[];
  album_stands: Record<string, string>;
  bound_cards: Record<string, string>;
}

export interface LocalGalleryResponse {
  data_dir: string;
  exists: boolean;
  folders: GalleryFolder[];
  items: LocalLibraryItem[];
  error: string | null;
}

export interface VoiceItem {
  filename: string;
  name: string;
  ref_text: string;
  default_instruction: string;
  guidance_scale: number;
  rms_dbfs: number;
  duration_s: number;
  sample_rate: number;
  tag: string;
  folder: string;
  ready: boolean;
  has_avatar: boolean;
  avatar_rel: string | null;
  avatar_data_url: string | null;
  avatar_http_url?: string;
}

export interface LocalVoicesResponse {
  data_dir: string;
  exists: boolean;
  tags: string[];
  tag_counts: Record<string, number>;
  voices: VoiceItem[];
  error: string | null;
}

export type SceneTrackId = "ambient" | "ambient1" | "event" | "event1";

export interface SceneAudioItem {
  track: SceneTrackId;
  name: string;
  rel: string;
  size_bytes: number;
  is_default: boolean;
}

export interface LocalSceneAudiosResponse {
  data_dir: string;
  exists: boolean;
  track_counts: Record<string, number>;
  items: SceneAudioItem[];
  ext_audio_present: boolean;
  ext_audio_enabled: boolean;
  error: string | null;
}

const CHASSIS_STORAGE_KEY = "moondock.gallery.chassis.v1";

export function loadChassisMap(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(CHASSIS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (Array.isArray(v)) out[k] = v.map(String).filter(Boolean);
    }
    return out;
  } catch {
    return {};
  }
}

export function saveChassisTags(folderName: string, charKey: string, tags: string[]): void {
  const map = loadChassisMap();
  const key = `${folderName}/${charKey}`;
  if (tags.length === 0) {
    delete map[key];
  } else {
    map[key] = tags;
  }
  try {
    localStorage.setItem(CHASSIS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

function encodeSegments(rel: string): string {
  return rel
    .split("/")
    .map((s) => encodeURIComponent(s))
    .join("/");
}

export function sidecarLibraryImgUrl(
  sidecarUrl: string,
  rel: string,
  width?: number,
  ver?: number
): string {
  const base = sidecarUrl.replace(/\/+$/, "");
  const params: string[] = [];
  if (width) params.push(`w=${width}`);
  if (ver) params.push(`v=${ver}`);
  const suffix = params.length > 0 ? `?${params.join("&")}` : "";
  return `${base}/library/image/${encodeSegments(rel)}${suffix}`;
}

export function sidecarVoiceAudioUrl(sidecarUrl: string, voiceId: string): string {
  return `${sidecarUrl.replace(/\/+$/, "")}/voices/${encodeSegments(voiceId)}/audio`;
}

export function sidecarVoiceAvatarUrl(sidecarUrl: string, voiceId: string): string {
  return `${sidecarUrl.replace(/\/+$/, "")}/voices/${encodeSegments(voiceId)}/avatar`;
}

export function sidecarSceneAudioUrl(sidecarUrl: string, rel: string): string {
  return `${sidecarUrl.replace(/\/+$/, "")}/pjy/${encodeSegments(rel)}`;
}

export function mapLocalGalleryToUi(
  res: LocalGalleryResponse,
  sidecarOnline: boolean,
  sidecarUrl: string
): GalleryCharacter[] {
  const chassisMap = loadChassisMap();
  return res.items.map((it) => {
    const ver = it.mtime || 1;
    const promotedMap = it.album_stands || {};
    const activeStandIds = new Set(it.stands.map((s) => s.stand_id));

    const stands: GalleryMediaItem[] = it.stands.map((s) => {
      const httpThumb = sidecarOnline
        ? sidecarLibraryImgUrl(sidecarUrl, s.orig_rel, 320, ver)
        : "";
      const httpFull = sidecarOnline
        ? sidecarLibraryImgUrl(sidecarUrl, s.orig_rel, undefined, ver)
        : "";
      const httpCut =
        sidecarOnline && s.cutout_rel
          ? sidecarLibraryImgUrl(sidecarUrl, s.cutout_rel, undefined, ver)
          : "";
      return {
        id: s.stand_id,
        kind: "stand" as const,
        url: s.thumb_data_url || httpThumb,
        origRel: s.orig_rel,
        cutoutRel: s.cutout_rel ?? undefined,
        cutoutUrl: httpCut || undefined,
        fullUrl: httpFull || undefined,
        active: s.stand_id === it.active_stand,
      };
    });

    // Deduplicate albums already promoted into stands (matches plugin studio-ui.js)
    const albums: GalleryMediaItem[] = it.albums
      .filter((a) => !(promotedMap[a.album_id] && activeStandIds.has(promotedMap[a.album_id])))
      .map((a) => {
        const httpThumb = sidecarOnline
          ? sidecarLibraryImgUrl(sidecarUrl, a.rel, 320, ver)
          : "";
        const httpFull = sidecarOnline
          ? sidecarLibraryImgUrl(sidecarUrl, a.rel, undefined, ver)
          : "";
        return {
          id: a.album_id,
          kind: "album" as const,
          url: a.thumb_data_url || httpThumb,
          origRel: a.rel,
          fullUrl: httpFull || undefined,
        };
      });

    // Ensure active stand appears first
    stands.sort((a, b) => (b.active ? 1 : 0) - (a.active ? 1 : 0));

    const coverHttp =
      sidecarOnline && it.promo_rel
        ? sidecarLibraryImgUrl(sidecarUrl, it.promo_rel, 320, ver)
        : "";

    const activeStand = stands[0];
    const avatarHttp = sidecarOnline
      ? activeStand?.cutoutRel
        ? sidecarLibraryImgUrl(sidecarUrl, activeStand.cutoutRel, 72, ver)
        : activeStand?.origRel
        ? sidecarLibraryImgUrl(sidecarUrl, activeStand.origRel, 72, ver)
        : it.promo_rel
        ? sidecarLibraryImgUrl(sidecarUrl, it.promo_rel, 72, ver)
        : ""
      : "";

    return {
      char_key: it.char_key,
      char_name: it.char_name,
      folder_name: it.folder_name,
      source: it.source,
      bangumi_id: it.bangumi_id,
      mtime: it.mtime,
      cover_url: it.cover_data_url || coverHttp || stands[0]?.url || albums[0]?.url || "",
      avatar_url: it.avatar_data_url || avatarHttp || activeStand?.url || it.cover_data_url || "",
      promo_rel: it.promo_rel ?? undefined,
      cover_source_rel: it.cover_source_rel ?? undefined,
      active_stand: it.active_stand,
      media: [...stands, ...albums],
      bound_cards: it.bound_cards || {},
      album_stands: promotedMap,
      chassisTags: chassisMap[`${it.folder_name}/${it.char_key}`] || [],
    };
  });
}

export async function resolveMediaUrl(
  rootDir: string,
  zone: "portrait_library" | "voices" | "pjy",
  rel: string,
  sidecarOnline: boolean,
  sidecarUrl: string
): Promise<string> {
  if (sidecarOnline) {
    if (zone === "portrait_library") return sidecarLibraryImgUrl(sidecarUrl, rel);
    if (zone === "voices") return sidecarVoiceAudioUrl(sidecarUrl, rel);
    return sidecarSceneAudioUrl(sidecarUrl, rel);
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string>("read_data_media_data_url", {
    rootDir,
    zone,
    relPath: rel,
  });
}
