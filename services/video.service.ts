import apiClient from "@/lib/axios";
import type { AxiosRequestConfig } from "axios";
import { authedWriteFetch } from "@/lib/apiRules";
import { VideoApiResponse, VideoDetailResponse, LectureVideo, LanguageData } from '@/types/videos'; 
//Start from the src folder, then go to: 
// instead of this import , import { Video } from "../../../types/video";

const VIDEO_API_URL = "/videos";
const VIDEO_DETAIL_API = "/video-detail";
const LANGUAGE_API_URL = "/locales";

export const getVideos = async (): Promise<VideoApiResponse> => {
  const response = await apiClient.get<VideoApiResponse>(VIDEO_API_URL);
  return response.data;
};

export const getVideoById = async (
  id: number | string,
  languageCode?: string
): Promise<LectureVideo> => {
  const response = await apiClient.get<LectureVideo>(
    `/videos/${id}?locale=${languageCode || 'en'}`
  );
  return response.data;
};

export const createVideo = async (video: Omit<LectureVideo, 'id'>): Promise<LectureVideo> => {
  const response = await apiClient.post<LectureVideo>(VIDEO_API_URL, video);
  return response.data;
};

export const updateVideo = async (id: number, video: Omit<LectureVideo, 'id'>): Promise<LectureVideo> => {
  const response = await apiClient.put<LectureVideo>(`${VIDEO_API_URL}/${id}`, video);
  return response.data;
};

export const deleteVideo = async (id: number): Promise<void> => {
  await apiClient.delete(`${VIDEO_API_URL}/${id}`);
};


export const getLanguageData = async (): Promise<LanguageData[]> => {
  const response = await apiClient.get<LanguageData[]>(LANGUAGE_API_URL);
  return response.data;
};

// ── User management ──────────────────────────────────────────────────────────

export interface LocaleInfo {
  id: number;
  code: string;
  name: string;
}

export interface UserSearchResult {
  id: number;
  email: string;
  name: string;
  avatarUrl?: string;
  role: string;
  locales?: LocaleInfo[];
}

export const searchUsers = async (q?: string): Promise<UserSearchResult[]> => {
  const params = q ? `?q=${encodeURIComponent(q)}` : "";
  const res = await apiClient.get<UserSearchResult[]>(`/api/users/search${params}`);
  return Array.isArray(res.data) ? res.data : [];
};

export const searchUsersPublic = async (q: string): Promise<UserSearchResult[]> => {
  if (q.trim().length < 2) return [];
  const res = await apiClient.get<UserSearchResult[]>(`/api/users/search-public?q=${encodeURIComponent(q.trim())}`);
  return Array.isArray(res.data) ? res.data : [];
};

export const updateUserRole = async (userId: number, role: string): Promise<UserSearchResult> => {
  const res = await apiClient.put<UserSearchResult>(`/api/users/${userId}/role`, { role });
  return res.data;
};

// ── Transcript review ─────────────────────────────────────────────────────────

export interface TranscriptReviewItem {
  id: number;
  videoId: number;
  videoTitle: string;
  videoThumbnailUrl: string;
  localeCode: string;
  localeName: string;
  transcriptPreview: string;
  approvalStatus: string;
  level1ApprovedByName: string | null;
  finalApprovedByName: string | null;
  level1ProofreaderId: number | null;
  level1ProofreaderName: string | null;
  level2ProofreaderId: number | null;
  level2ProofreaderName: string | null;
  deployed: boolean;
  l1ReviewSubmitted: boolean;
  l2ReviewSubmitted: boolean;
  audioUrl?: string;
  l1AssignedAt: string | null;
  l2AssignedAt: string | null;
  l1SubmittedAt: string | null;
  l2SubmittedAt: string | null;
  l1ApprovedAt: string | null;
  l2ApprovedAt: string | null;
  deployedAt: string | null;
  // Timeline Editor Mode progress per level: lines marked reviewed / lines in that level's draft
  // (or in what its editor starts from before the first save). Null when unknown.
  l1ReviewedCount?: number | null;
  l1LineCount?: number | null;
  l2ReviewedCount?: number | null;
  l2LineCount?: number | null;
}

export const addLocaleToVideo = async (videoId: number, localeId: number): Promise<TranscriptReviewItem> => {
  const res = await apiClient.post<TranscriptReviewItem>("/api/transcripts/add-locale", { videoId, localeId });
  return res.data;
};

export const getAllTranscripts = async (): Promise<TranscriptReviewItem[]> => {
  const res = await apiClient.get<TranscriptReviewItem[]>("/api/transcripts/all");
  return res.data;
};

export const getTranscriptsForReview = async (): Promise<TranscriptReviewItem[]> => {
  const res = await apiClient.get<TranscriptReviewItem[]>("/api/transcripts/review");
  return res.data;
};

export const approveTranscript = async (id: number): Promise<TranscriptReviewItem> => {
  const res = await apiClient.put<TranscriptReviewItem>(`/api/transcripts/${id}/approve`);
  return res.data;
};

export const rejectTranscript = async (id: number): Promise<TranscriptReviewItem> => {
  const res = await apiClient.put<TranscriptReviewItem>(`/api/transcripts/${id}/reject`);
  return res.data;
};

export const restartTranscriptReview = async (id: number): Promise<TranscriptReviewItem> => {
  const res = await apiClient.put<TranscriptReviewItem>(`/api/transcripts/${id}/restart-review`);
  return res.data;
};

export const assignProofreader = async (
  transcriptId: number,
  userId: number | null,
  level: 1 | 2
): Promise<TranscriptReviewItem> => {
  const res = await apiClient.put<TranscriptReviewItem>(`/api/transcripts/${transcriptId}/assign`, { userId, level });
  return res.data;
};

export const deployTranscript = async (id: number): Promise<TranscriptReviewItem> => {
  const res = await apiClient.put<TranscriptReviewItem>(`/api/transcripts/${id}/deploy`);
  return res.data;
};

export const getMyAssignments = async (): Promise<TranscriptReviewItem[]> => {
  const res = await apiClient.get<TranscriptReviewItem[]>("/api/transcripts/my-assignments");
  return res.data;
};

// ── Transcript editor ─────────────────────────────────────────────────────────

export interface TranscriptEditorData {
  id: number;
  videoId: number;
  videoTitle: string;
  audioUrl?: string;
  localeCode: string;
  localeName: string;
  approvalStatus: string;
  originalSrt: string | null;
  level1Srt: string | null;
  level2Srt: string | null;
  /** Lines confirmed in Timeline Editor Mode for each draft ("<line count>:<ranges>") */
  level1ReviewedLines?: string | null;
  level2ReviewedLines?: string | null;
  l1ReviewSubmitted: boolean;
  l2ReviewSubmitted: boolean;
  level1ProofreaderId: number | null;
  level2ProofreaderId: number | null;
  deployed: boolean;
  rawTranscript?: string | null;
}

// ── Internal lecture flags (admin only) ───────────────────────────────────────

export interface LectureFlagsData {
  flags: Record<string, string>;   // videoId → color
  legend: Record<string, string>;  // color → meaning
}

export const getLectureFlags = async (): Promise<LectureFlagsData> => {
  const res = await apiClient.get<LectureFlagsData>("/api/transcripts/flags");
  return res.data;
};

export const setLectureFlag = async (videoId: number, color: string | null): Promise<void> => {
  await apiClient.put(`/api/transcripts/flags/lecture/${videoId}`, { color });
};

export const saveFlagLegend = async (legend: Record<string, string>): Promise<Record<string, string>> => {
  const res = await apiClient.put<Record<string, string>>("/api/transcripts/flags/legend", legend);
  return res.data;
};

export interface TranscriptFirstDraft {
  id: number;
  videoTitle: string;
  localeName: string;
  srt: string | null;
  rawTranscript: string | null;
}

export const getTranscriptFirstDraft = async (id: number): Promise<TranscriptFirstDraft> => {
  const res = await apiClient.get<TranscriptFirstDraft>(`/api/transcripts/${id}/first-draft`);
  return res.data;
};

export const getTranscriptForEditor = async (id: number): Promise<TranscriptEditorData> => {
  const res = await apiClient.get<TranscriptEditorData>(`/api/transcripts/${id}/editor`);
  return res.data;
};

export const saveTranscriptDraft = async (
  id: number, level: 1 | 2, srtContent: string, config?: AxiosRequestConfig, reviewedLines?: string
): Promise<void> => {
  await apiClient.put(`/api/transcripts/${id}/save-draft`, { level, srtContent, reviewedLines }, config);
};

export const submitTranscriptReview = async (
  id: number, level: 1 | 2, srtContent: string, reviewedLines?: string
): Promise<void> => {
  await apiClient.put(`/api/transcripts/${id}/submit-review`, { level, srtContent, reviewedLines });
};

export const publishTranscript = async (id: number, srtContent: string): Promise<void> => {
  await apiClient.put(`/api/transcripts/${id}/publish`, { level: 0, srtContent });
};

export const getSubmittedReviews = async (): Promise<TranscriptReviewItem[]> => {
  const res = await apiClient.get<TranscriptReviewItem[]>("/api/transcripts/submitted-reviews");
  return res.data;
};

export const getProofreaders = async (localeCode?: string): Promise<UserSearchResult[]> => {
  const params = localeCode ? `?localeCode=${encodeURIComponent(localeCode)}` : "";
  const res = await apiClient.get<UserSearchResult[]>(`/api/users/proofreaders${params}`);
  return Array.isArray(res.data) ? res.data : [];
};

export const getUserLocales = async (userId: number): Promise<LocaleInfo[]> => {
  const res = await apiClient.get<LocaleInfo[]>(`/api/users/${userId}/locales`);
  return res.data;
};

export const setUserLocales = async (userId: number, localeIds: number[]): Promise<LocaleInfo[]> => {
  const res = await apiClient.put<LocaleInfo[]>(`/api/users/${userId}/locales`, { localeIds });
  return res.data;
};

export const getAllLocales = async (): Promise<LocaleInfo[]> => {
  const res = await apiClient.get<LocaleInfo[]>("/locales");
  return res.data;
};

export const createLocale = async (code: string, name: string): Promise<LocaleInfo> => {
  const res = await apiClient.post<LocaleInfo>("/api/locales", { code, name });
  return res.data;
};

export const deleteLocale = async (id: number): Promise<void> => {
  await apiClient.delete(`/api/locales/${id}`);
};

// ── YouTube audio extraction ─────────────────────────────────────────────────

export const extractYouTubeAudio = async (url: string, startTime?: number): Promise<{ audioUrl: string; durationSeconds: number }> => {
  const body: { url: string; startTime?: number } = { url };
  if (startTime != null) body.startTime = startTime;
  const res = await apiClient.post<{ audioUrl: string; durationSeconds: number }>("/api/youtube/extract-audio", body);
  return res.data;
};

export const uploadAudioFile = async (file: File, startTime?: number): Promise<{ audioUrl: string; durationSeconds: number }> => {
  const form = new FormData();
  form.append("file", file);
  if (startTime != null) form.append("startTime", String(startTime));

  // fetch so FormData sets Content-Type + boundary itself; authedWriteFetch applies the
  // same rules as apiClient (login required, failures shown loudly)
  const res = await authedWriteFetch("/api/youtube/upload-audio", { method: "POST", body: form });
  return (await res.json()) as { audioUrl: string; durationSeconds: number };
};

// ── Transcription pipeline ────────────────────────────────────────────────────

export interface PipelineMetadata {
  jobId: number;
  videoIdYt: string;
  title: string;
  thumbnailUrl: string;
  uploadDate: string;
  duration: number;
  generatedKey: string;
  categories: string[];
  city: string;
  country: string;
  speaker: string;
  startSeconds: number;
  missingCategory: boolean;
  missingPlace: boolean;
}

export interface PipelineJobStatus {
  jobId: number;
  status: string; // METADATA_EXTRACTED, TRANSCRIBING, COMPLETED, FAILED
  title: string;
  progressLog: string;
  errorMessage: string | null;
  resultVideoId: number | null;
}

export const startPipeline = async (url: string, startTimestamp?: string): Promise<PipelineMetadata> => {
  const body: { url: string; startTimestamp?: string } = { url };
  if (startTimestamp) body.startTimestamp = startTimestamp;
  const res = await apiClient.post<PipelineMetadata>("/api/pipeline/start", body);
  return res.data;
};

export const confirmPipeline = async (
  jobId: number,
  overrides?: { title?: string; city?: string; country?: string; categories?: string[]; speaker?: string; generatedKey?: string; audioUrl?: string }
): Promise<PipelineJobStatus> => {
  const res = await apiClient.put<PipelineJobStatus>(`/api/pipeline/${jobId}/confirm`, overrides || {});
  return res.data;
};

export const getPipelineStatus = async (jobId: number): Promise<PipelineJobStatus> => {
  const res = await apiClient.get<PipelineJobStatus>(`/api/pipeline/${jobId}/status`);
  return res.data;
};

// ── S3 upload ─────────────────────────────────────────────────────────────────

export const uploadImage = async (file: File): Promise<string> => {
  const formData = new FormData();
  formData.append("file", file);
  const response = await apiClient.post<{ url: string }>("/api/upload", formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return response.data.url;
};

// ── Regenerate transcript range ───────────────────────────────────────────────

export interface SrtCueDtoItem {
  startTime: string;
  endTime: string;
  text: string;
}

export const regenerateTranscriptRange = async (
  videoLocaleId: number,
  startSeconds: number,
  endSeconds: number
): Promise<{ cues: SrtCueDtoItem[] }> => {
  const res = await apiClient.post<{ cues: SrtCueDtoItem[] }>(
    `/api/transcripts/${videoLocaleId}/regenerate-range`,
    { startSeconds, endSeconds }
  );
  return res.data;
};

export const redistributeTimestamps = async (
  videoLocaleId: number,
  fromSeconds: number,
  toSeconds: number,
  cues: { id: number; text: string }[]
): Promise<{ id: number; startTime: string; endTime: string; startMs: number; endMs: number }[]> => {
  const res = await apiClient.post<{ cues: { id: number; startTime: string; endTime: string; startMs: number; endMs: number }[] }>(
    `/api/transcripts/${videoLocaleId}/redistribute-timestamps`,
    { fromSeconds, toSeconds, cues }
  );
  return res.data.cues;
};
