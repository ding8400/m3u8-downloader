export type AppView = "downloads" | "presets" | "settings";

export interface HeaderEntry {
  key: string;
  value: string;
  enabled: boolean;
}

export interface HeaderProfile {
  id: string;
  name: string;
  headers: HeaderEntry[];
  keyHeaders: HeaderEntry[];
  updatedAt: number;
}

export interface AppSettings {
  defaultOutputDir: string;
  workers: number;
  retries: number;
  timeoutSecs: number;
  proxy: string;
  useFfmpeg: boolean;
  resume: boolean;
  downloadAudioTrack: boolean;
  includeDefaultUa: boolean;
  insecure: boolean;
}

export interface ToastMessage {
  id: string;
  text: string;
  tone: "info" | "success" | "error";
}

export interface CurlParseResult {
  url: string;
  headers: HeaderEntry[];
}

export interface AudioTrack {
  group_id: string;
  name: string;
  uri: string | null;
  language: string | null;
  is_default: boolean;
  autoselect: boolean;
}

export interface Variant {
  index: number;
  uri: string;
  bandwidth: number;
  resolution: string | null;
  codecs: string | null;
  audio_group: string | null;
  audio_track: AudioTrack | null;
}

export interface ProbeResult {
  is_master: boolean;
  variants: Variant[];
  segment_count: number;
  total_duration_secs: number;
  is_encrypted: boolean;
  encryption_method: string | null;
  has_init_map: boolean;
  is_endlist: boolean;
  suggested_filename: string;
}

export interface DownloadRequest {
  url: string;
  output_dir: string;
  filename: string;
  headers: HeaderEntry[];
  key_headers: HeaderEntry[];
  workers: number;
  retries: number;
  timeout_secs: number;
  proxy: string | null;
  insecure: boolean;
  variant_index: number | null;
  use_ffmpeg: boolean;
  resume: boolean;
  download_audio_track: boolean;
  include_default_ua: boolean;
  base_url: string | null;
}

export type TaskStatus =
  | "pending"
  | "parsing"
  | "downloading"
  | "merging"
  | "completed"
  | "failed"
  | "cancelled";

export interface TaskSnapshot {
  id: string;
  url: string;
  output_path: string;
  filename: string;
  status: TaskStatus;
  message: string;
  error: string | null;
  completed_segments: number;
  total_segments: number;
  downloaded_bytes: number;
  speed_bps: number;
  eta_secs: number | null;
  progress: number;
  header_count: number;
  headers: HeaderEntry[];
  created_at_ms: number;
  is_encrypted: boolean;
}

export interface AppEnv {
  platform: "macos" | "windows" | "linux" | string;
  ffmpeg_available: boolean;
  ffmpeg_path: string | null;
  default_download_dir: string;
  default_user_agent: string;
}
