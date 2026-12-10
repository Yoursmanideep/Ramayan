export type ScriptDurationMinutes = 3 | 5 | 8 | 10;

export type ReasoningModelOption = 'auto' | 'gemini-4-hydrogen' | 'gemini-4-carbon' | (string & {});

export type VoiceNameOption = 'Kore' | 'Charon' | 'Puck' | 'Fenrir' | 'Zephyr';

export type TtsModelOption =
  | 'auto'
  | 'gemini-3.8-flash-lite-tts'
  | 'gemini-3.8-flash-tts'
  | 'gemini-3.1-flash-tts-preview'
  | 'gemini-2.5-flash-preview-tts'
  | (string & {});

export type AudioQualityOption = 'high' | 'standard';

export type AppTab = 'home' | 'history' | 'audio-library' | 'settings';

export type ExtractionMode = 'exact_shloka' | 'complete_sarga';

export interface KandaInfo {
  id: number;
  telugu: string;
  sanskrit: string;
  english: string;
  slug: string;
}

export interface ExtractedShloka {
  ref: string; // e.g. "1.1.1"
  kandaNumber: number;
  sargaNumber: number;
  shlokaNumber: number;
  sanskritText: string; // Exact verbatim Devanagari text from heritage.iitk.ac.in Moolam
  meter?: string;
  englishPadartha?: string;
  englishTranslation?: string;
  sourceUrl: string;
}

export interface SargaCatalogItem {
  sectionId: string;
  url: string;
  kandaNumber: number;
  kandaNameTelugu: string;
  kandaNameEnglish?: string;
  sargaNumber: number;
  title: string;
}

export interface SourceValidationCheck {
  id:
    | 'kanda_match'
    | 'sarga_match'
    | 'sequential_numbering'
    | 'no_duplicates'
    | 'no_cross_sarga_verses'
    | 'source_evidence_present'
    | 'devanagari_preserved'
    | 'no_missing_verses';
  label: string;
  passed: boolean;
  detail: string;
}

export interface SourceExtractionValidation {
  allPassed: boolean;
  verifiedByUser: boolean;
  statusLabel: 'Pending Verification' | 'Verified' | 'Verification Failed';
  checkedAt: string;
  missingRefs: string[];
  duplicateRefs: string[];
  outOfBoundaryRefs: string[];
  nonDevanagariRefs: string[];
  checks: SourceValidationCheck[];
}

export interface ExtractedSargaSource {
  requestedUrl: string;
  resolvedUrl: string;
  extractionMode: ExtractionMode;
  sourceType:
    | 'exact_shloka'
    | 'sarga_page'
    | 'single_verse_with_sarga_index';
  kandaNumber: number;
  kandaNameTelugu: string;
  kandaNameEnglish?: string;
  sargaNumber: number;
  sargaTitle: string;
  shlokaRange: string;
  expectedVerseCount: number;
  shlokas: ExtractedShloka[];
  discrepancies: string[];
  sourceValidation: SourceExtractionValidation;
  extractedAt: string;
}

export interface ShlokaAnalysis {
  ref: string;
  padaccheda: string;
  padartha: string;
  tatparya: string;
  antarartha: string;
  sandarbha: string;
}

export interface ScriptGenerationResult {
  source: ExtractedSargaSource;
  analyses: ShlokaAnalysis[];
  lifeLessons: string;
  fullScript: string;
  wordCount: number;
  modelUsed: string;
  durationMinutes: ScriptDurationMinutes;
}

export interface VerificationCheck {
  id:
    | 'all_verses_included'
    | 'sequence_preserved'
    | 'sanskrit_unaltered'
    | 'fixed_intro_exact'
    | 'fixed_conclusion_exact'
    | 'sarga_number_correct'
    | 'no_unsupported_content';
  label: string;
  passed: boolean;
  detail: string;
}

export interface VerificationReport {
  allPassed: boolean;
  checkedAt: string;
  checks: VerificationCheck[];
}

export type GenerationProgressStage =
  | 'reading_webpage'
  | 'identifying_shlokas'
  | 'analyzing_padaccheda'
  | 'preparing_meanings'
  | 'building_voiceover';

export interface GenerationProgressEvent {
  type: 'progress' | 'source' | 'complete' | 'error';
  stage?: GenerationProgressStage;
  message?: string;
  detail?: string;
  source?: ExtractedSargaSource;
  result?: ScriptGenerationResult;
  errorCode?: 'INCOMPLETE_SARGA' | 'INVALID_URL' | 'FETCH_FAILED' | 'AI_ERROR';
}

export interface AudioSettings {
  voiceName: VoiceNameOption;
  ttsModel: TtsModelOption;
  speakingRate: number; // 0.85 to 1.15
  quality: AudioQualityOption;
}

export type AudioGenerationStage =
  | 'preparing_narration'
  | 'generating_speech'
  | 'combining_segments'
  | 'validating_audio'
  | 'generating_subtitles'
  | 'ready';

export type SubtitleAlignmentConfidence = 'high' | 'medium' | 'low';

export interface SubtitleSectionMetadata {
  kandaName?: string;
  sargaNumber?: number;
  shlokaNumber?: number;
  shlokaRef?: string;
  sectionLabel?: string;
}

export interface SubtitleWordTiming {
  word: string;
  startSec: number;
  endSec: number;
  confidence: number;
}

export type SubtitleCueIssueCode =
  | 'starts_too_early'
  | 'starts_too_late'
  | 'ends_too_early'
  | 'ends_too_late'
  | 'covers_long_silence'
  | 'missing_spoken_words'
  | 'transcript_mismatch'
  | 'duplicate_subtitle'
  | 'out_of_order'
  | 'overlapping_cue'
  | 'low_alignment_confidence';

export type SubtitleCueSyncStatus =
  | 'aligned'
  | 'low_confidence'
  | 'timing_mismatch'
  | 'transcript_mismatch'
  | 'missing_speech';

export interface SubtitleCue {
  index: number;
  startMs: number;
  endMs: number;
  startTimecode: string;
  endTimecode: string;
  text: string;
  alignmentMethod:
    | 'mms_ctc_forced_alignment'
    | 'asr_acoustic_aligned'
    | 'asr_window_aligned'
    | 'unaligned_review_required'
    | 'audio_forced_alignment'
    | 'acoustic_pause_aligned';
  actualSpeechStartMs?: number;
  actualSpeechEndMs?: number;
  startDeviationMs?: number;
  endDeviationMs?: number;
  signedStartOffsetMs?: number;
  signedEndOffsetMs?: number;
  recognizedAudioText?: string;
  transcriptMatchConfidence?: number;
  alignmentConfidence?: number;
  activeSpeechRatio?: number;
  syncStatus?: SubtitleCueSyncStatus;
  requiresReview?: boolean;
  issues?: SubtitleCueIssueCode[];
  sectionMetadata?: SubtitleSectionMetadata;
  wordTimings?: SubtitleWordTiming[];
}

export interface UncoveredSpeechInterval {
  startMs: number;
  endMs: number;
  startTimecode: string;
  endTimecode: string;
  recognizedText?: string;
}

export interface AudioChunkTimelineEntry {
  chunkIndex: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  pauseAfterSec: number;
  spokenText: string;
  rmsDb: number;
  peakDb: number;
  activeRatio: number;
  qualityPassed: boolean;
  sectionMetadata?: SubtitleSectionMetadata;
}

export interface SubtitleValidationCheck {
  id:
    | 'valid_srt_format'
    | 'chronological_no_overlap'
    | 'within_audio_duration'
    | 'intro_and_conclusion_present'
    | 'all_shlokas_covered'
    | 'telugu_unicode_preserved'
    | 'cue_timing_accuracy'
    | 'no_uncovered_speech'
    | 'transcript_fidelity'
    | 'pause_boundary_accuracy'
    | 'alignment_confidence'
    | 'audio_chunks_integrity';
  label: string;
  passed: boolean;
  detail: string;
}

export interface SubtitleValidationReport {
  allPassed: boolean;
  verificationStatus?: 'verified' | 'review_required' | 'failed';
  confidence: SubtitleAlignmentConfidence;
  confidenceSummary: string;
  alignerEngine?: string;
  languageCompatibility?: string;
  finalMp3DurationSeconds?: number;
  timingToleranceMs?: number;
  totalCues: number;
  alignedCuesCount?: number;
  failedAlignmentCuesCount?: number;
  lowConfidenceCuesCount?: number;
  timingMismatchCount?: number;
  missingSpeechSegmentsCount?: number;
  uncoveredSpeechDurationSeconds?: number;
  transcriptMismatchCount?: number;
  maxTimingDeviationMs?: number;
  meanTimingDeviationMs?: number;
  avgAlignmentConfidence?: number;
  allChunksValid?: boolean;
  uncoveredSpeechIntervals?: UncoveredSpeechInterval[];
  alignedSegmentCount: number;
  totalSegmentCount: number;
  checks: SubtitleValidationCheck[];
}

export interface DriveAutomationSettings {
  folderPath: string;
  selectedFolderName?: string;
  autoRunOnUrlChange: boolean;
  autoUploadAfterAudio: boolean;
  namingStyle: 'kanda_sarga_shloka' | 'full_context';
  conflictBehavior: 'overwrite' | 'keep_both' | 'ask';
}

export interface DriveUploadRecord {
  folderId: string;
  folderPathResolved: string;
  folderWebViewLink?: string;
  srtFileId: string;
  srtFilename: string;
  srtWebViewLink?: string;
  wavFileId?: string;
  wavFilename?: string;
  wavWebViewLink?: string;
  mp3FileId?: string;
  mp3Filename?: string;
  mp3WebViewLink?: string;
  imageFileId?: string;
  imageFilename?: string;
  imageWebViewLink?: string;
  mkvFileId?: string;
  mkvFilename?: string;
  mkvWebViewLink?: string;
  uploadedAt: string;
  accountEmail?: string;
}

export type PipelineAutomationStage =
  | 'idle'
  | 'extracting'
  | 'generating_script'
  | 'generating_audio'
  | 'generating_image'
  | 'building_mkv'
  | 'uploading_drive'
  | 'awaiting_overwrite_confirmation'
  | 'completed'
  | 'failed';

export interface PipelineAutomationState {
  stage: PipelineAutomationStage;
  message: string;
  detail?: string;
  targetUrl?: string;
  error?: string;
  uploadProgressPct?: number;
}

export interface CompleteAudioResult {
  audioId: string;
  kandaNumber: number;
  kandaNameEnglish: string;
  sargaNumber: number;
  sargaTitle: string;
  sourceUrl?: string;
  extractionMode?: ExtractionMode;
  shlokaRange?: string;
  mp3Url: string;
  wavUrl: string;
  srtUrl: string;
  vttUrl?: string;
  reportUrl?: string;
  zipUrl?: string;
  mkvUrl?: string;
  mp4Url?: string;
  mp3Filename: string;
  wavFilename: string;
  srtFilename: string;
  vttFilename?: string;
  reportFilename?: string;
  zipFilename?: string;
  mkvFilename?: string;
  mp4Filename?: string;
  wavSpecLabel: string;
  durationSeconds: number;
  fileSizeBytes: number;
  wavFileSizeBytes?: number;
  segmentCount: number;
  voiceName: VoiceNameOption;
  ttsModel: TtsModelOption;
  speakingRate: number;
  quality: AudioQualityOption;
  subtitles: SubtitleCue[];
  srtContent: string;
  vttContent?: string;
  spokenScript?: string;
  chunkTimeline?: AudioChunkTimelineEntry[];
  subtitleValidation: SubtitleValidationReport;
  driveUpload?: DriveUploadRecord;
  createdAt: string;
}

export interface AudioProgressEvent {
  type: 'progress' | 'complete' | 'error';
  stage?: AudioGenerationStage;
  message?: string;
  detail?: string;
  completedSegments?: number;
  totalSegments?: number;
  result?: CompleteAudioResult;
  errorCode?: 'TTS_ERROR' | 'MERGE_ERROR' | 'VALIDATION_ERROR' | 'SUBTITLE_ERROR' | 'INVALID_INPUT';
}

export interface SavedScriptRecord {
  id: string;
  kandaNumber: number;
  kandaNameEnglish: string;
  kandaNameTelugu: string;
  sargaNumber: number;
  sargaTitle: string;
  sourceUrl: string;
  durationMinutes: ScriptDurationMinutes;
  wordCount: number;
  modelUsed: string;
  shlokaCount: number;
  fullScript: string;
  source: ExtractedSargaSource;
  analyses: ShlokaAnalysis[];
  lifeLessons: string;
  createdAt: string;
  updatedAt: string;
}

export interface BookmarkedShlokaRecord {
  id: string;
  ref: string;
  kandaNumber: number;
  kandaNameEnglish: string;
  sargaNumber: number;
  sanskritText: string;
  meter?: string;
  padartha?: string;
  tatparya?: string;
  antarartha?: string;
  sourceUrl: string;
  note?: string;
  createdAt: string;
}
