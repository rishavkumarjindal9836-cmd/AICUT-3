export type EasingCurve = "linear" | "ease_out" | "spring" | "ease_in_out";
export type SpeedRampCurve = "flat" | "ease_in" | "burst_mid";

export interface EDLWordToken {
  word: string;
  start: number;
  end: number;
  probability: number;
}

export interface EDLKeyframe {
  t: number; // [0..1] normalized inside segment
  zoom: number;
  cx: number;
  cy: number;
  easing: EasingCurve;
}

export interface EDLClip {
  clip_index: number;
  clip_id: string;
  filename: string;
  source_path: string;
  proxy_url: string;
  proxy_path: string;
  sha256: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  has_audio: boolean;
  peaks: number[];
  scenes: number[];
}

export interface EDLSegment {
  id: string;
  orig_index: number;
  clip_index: number;
  clip_path: string;
  clip_filename: string;
  start: number;
  end: number;
  enabled: boolean;
  zoom_factor: number;
  speed_factor: number;
  speed_ramp_curve: SpeedRampCurve;
  motion_pan: boolean;
  crop_cx: number;
  audio_lead_in_sec: number;
  audio_trail_out_sec: number;
  muted: boolean;
  reason: string;
  text: string;
  words: EDLWordToken[];
  keyframes: EDLKeyframe[];
}

export interface ProjectEDL {
  schema_version: string;
  project_id: string;
  title: string;
  variant_id?: string;
  variant_label?: string;
  variant_tagline?: string;
  style_key: string;
  aspect_ratio: string;
  target_width: number;
  target_height: number;
  fps: number;
  captions_mode: string;
  caption_position: string;
  caption_scale: number;
  caption_font: string;
  caption_theme: string;
  caption_word_pace: string;
  zoom_intensity?: "off" | "subtle" | "medium" | "punchy" | string;
  framing_mode: string;
  transition: string;
  color_preset: string;
  color_adjust: Record<string, number>;
  target_lufs: number;
  music_path: string | null;
  music_volume: number;
  voice_cleanup: boolean;
  denoise_audio: boolean;
  progress_bar: boolean;
  oled_pop: boolean;
  film_grain: boolean;
  sfx_enabled: boolean;
  loop_ending: boolean;
  hook_banner: string;
  top_topic_banner: string;
  director_mode: string;
  director_summary: string;
  total_raw_duration: number;
  estimated_output_duration: number;
  clips: EDLClip[];
  segments: EDLSegment[];
  reference_dna: Record<string, unknown> | null;
}

export interface EDLDiffResponse {
  before_duration: number;
  after_duration: number;
  duration_delta_sec: number;
  before_cuts: number;
  after_cuts: number;
  change_count: number;
  changes: Array<{
    kind: string;
    label: string;
    detail?: string;
    segment_id?: string;
    before?: unknown;
    after?: unknown;
  }>;
  summary: string;
  proposed_edl: ProjectEDL;
}
