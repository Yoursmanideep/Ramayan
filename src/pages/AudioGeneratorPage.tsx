import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Image as ImageIcon, Loader2, Send, UploadCloud } from 'lucide-react';
import { AudioLibraryPanel } from '../components/audioStudio/AudioLibraryPanel';
import { CompleteAudioPanel } from '../components/audioStudio/CompleteAudioPanel';
import { DriveAutomationPanel } from '../components/audioStudio/DriveAutomationPanel';
import { DriveFolderPickerModal } from '../components/audioStudio/DriveFolderPickerModal';
import { DriveOverwriteModal } from '../components/audioStudio/DriveOverwriteModal';
import { HeaderBar } from '../components/audioStudio/HeaderBar';
import { HistoryLibraryPanel } from '../components/audioStudio/HistoryLibraryPanel';
import { InputWorkspace } from '../components/audioStudio/InputWorkspace';
import { ProgressPanel } from '../components/audioStudio/ProgressPanel';
import { ScriptOutputPanel } from '../components/audioStudio/ScriptOutputPanel';
import { SettingsPanel } from '../components/audioStudio/SettingsPanel';
import { SourceShlokasPanel } from '../components/audioStudio/SourceShlokasPanel';
import { VerificationReportPanel } from '../components/audioStudio/VerificationReportPanel';
import type {
  AppTab,
  AudioGenerationStage,
  AudioProgressEvent,
  AudioSettings,
  BookmarkedShlokaRecord,
  CompleteAudioResult,
  DriveAutomationSettings,
  DriveUploadRecord,
  ExtractedSargaSource,
  ExtractionMode,
  GenerationProgressEvent,
  GenerationProgressStage,
  PipelineAutomationState,
  ReasoningModelOption,
  SargaCatalogItem,
  SavedScriptRecord,
  ScriptDurationMinutes,
  ScriptGenerationResult,
  VerificationReport,
} from '../types/ramayana';
import {
  buildDriveTargetFilenames,
  expandDrivePathTemplate,
  formatSelectedDriveFolderValue,
} from '../utils/drivePathUtils';
import { downloadDocxFile, downloadTextFile } from '../utils/exportUtils';
import {
  clearCachedDriveAccessToken,
  getCachedDriveAccessToken,
  initDriveAuth,
  resolveOrCreateDriveFolderPath,
  signInDriveAccount,
  signOutDriveAccount,
  uploadBlobToDriveResumable,
  uploadEpisodeBundleToDrive,
  type ExistingDriveFile,
  type ResolvedDriveFolder,
} from '../utils/googleDriveClient';
import {
  addAudioLibraryItem,
  deleteAudioLibraryItem,
  deleteScriptHistoryItem,
  loadAudioLibrary,
  loadAudioSettings,
  loadBookmarkedShlokas,
  loadDriveSettings,
  loadScriptHistory,
  removeBookmarkedShloka,
  saveAudioSettings,
  saveDriveSettings,
  toggleBookmarkedShloka,
  updateBookmarkNote,
  upsertScriptHistory,
} from '../utils/libraryStorage';
import {
  countWords,
  getKandaById,
  markSourceVerifiedByUser,
  parseVramUrlTarget,
  verifyGeneratedScript,
} from '../utils/ramayanaVerification';

export function AudioGeneratorPage({ accessToken: studioDriveToken }: { accessToken?: string | null }) {
  const [activeTab, setActiveTab] = useState<AppTab>('home');

  const [url, setUrl] = useState('');
  const [extractionMode, setExtractionMode] =
    useState<ExtractionMode>('complete_sarga');
  const [kandaNumber, setKandaNumber] = useState<number>(1);
  const [sargaNumber, setSargaNumber] = useState<string>('');
  const [shlokaNumber, setShlokaNumber] = useState<string>('');
  const [durationMinutes, setDurationMinutes] =
    useState<ScriptDurationMinutes>(5);
  const [languageStyle, setLanguageStyle] = useState<string>(
    'simple_conversational_telugu'
  );
  const [reasoningModel, setReasoningModel] =
    useState<ReasoningModelOption>('gemini-4-hydrogen');

  const [catalog, setCatalog] = useState<SargaCatalogItem[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);

  const [isExtractingPreview, setIsExtractingPreview] = useState(false);
  const [isVerifyingSource, setIsVerifyingSource] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [progressStage, setProgressStage] =
    useState<GenerationProgressStage>('reading_webpage');
  const [progressDetail, setProgressDetail] = useState<string>('');

  const [errorBanner, setErrorBanner] = useState<{
    message: string;
    detail?: string;
    suggestedItems?: SargaCatalogItem[];
  } | null>(null);

  const [extractedSource, setExtractedSource] =
    useState<ExtractedSargaSource | null>(null);
  const [generationResult, setGenerationResult] =
    useState<ScriptGenerationResult | null>(null);
  const [editedScript, setEditedScript] = useState<string>('');
  const [showSourceShlokas, setShowSourceShlokas] = useState<boolean>(false);
  const [verificationReport, setVerificationReport] =
    useState<VerificationReport | null>(null);
  const [heroImageError, setHeroImageError] = useState(false);

  const sourceVerified = Boolean(
    extractedSource?.sourceValidation?.verifiedByUser &&
      extractedSource?.sourceValidation?.allPassed
  );

  // Persistent Audio Settings & Libraries
  const [audioSettings, setAudioSettings] = useState<AudioSettings>(() =>
    loadAudioSettings()
  );
  const [driveSettings, setDriveSettings] = useState<DriveAutomationSettings>(
    () => loadDriveSettings()
  );
  const [savedScripts, setSavedScripts] = useState<SavedScriptRecord[]>(() =>
    loadScriptHistory()
  );
  const [bookmarkedShlokas, setBookmarkedShlokas] = useState<
    BookmarkedShlokaRecord[]
  >(() => loadBookmarkedShlokas());
  const [audioLibrary, setAudioLibrary] = useState<CompleteAudioResult[]>(() =>
    loadAudioLibrary()
  );

  // Complete Single-Audio Pipeline State
  const [isGeneratingAudio, setIsGeneratingAudio] = useState(false);
  const [isVerifyingSync, setIsVerifyingSync] = useState(false);
  const [audioStage, setAudioStage] = useState<AudioGenerationStage>(
    'preparing_narration'
  );
  const [audioDetail, setAudioDetail] = useState<string>('');
  const [audioError, setAudioError] = useState<string | null>(null);
  const [completeAudio, setCompleteAudio] =
    useState<CompleteAudioResult | null>(null);

  // Google Drive Auth & Automation State
  const [driveUserEmail, setDriveUserEmail] = useState<string | null>(null);
  const [hasDriveToken, setHasDriveToken] = useState(false);
  const [isAuthenticatingDrive, setIsAuthenticatingDrive] = useState(false);
  const [driveAuthError, setDriveAuthError] = useState<string | null>(null);
  const [isVerifyingFolder, setIsVerifyingFolder] = useState(false);
  const [verifiedFolderInfo, setVerifiedFolderInfo] = useState<{
    folderPathResolved: string;
    webViewLink?: string;
    createdFoldersCount: number;
  } | null>(null);
  const [folderVerifyError, setFolderVerifyError] = useState<string | null>(null);
  const [uploadingAudioId, setUploadingAudioId] = useState<string | null>(null);
  const [lastUploadedRecord, setLastUploadedRecord] =
    useState<DriveUploadRecord | null>(null);
  const [hasPendingUploadAfterReconnect, setHasPendingUploadAfterReconnect] =
    useState(false);
  const [automationState, setAutomationState] =
    useState<PipelineAutomationState>({
      stage: 'idle',
      message: '',
    });
  const [pendingDriveOverwrite, setPendingDriveOverwrite] = useState<{
    audioItem: CompleteAudioResult;
    folder: ResolvedDriveFolder;
    existingFiles: ExistingDriveFile[];
    pendingNames: {
      srtFilename: string;
      audioFilename?: string;
      imageFilename?: string;
      mp3Filename?: string;
      mkvFilename?: string;
    };
    srtContent: string;
    audioFilename: string;
    audioBlob: Blob;
    imageFilename?: string;
    imageBlob?: Blob;
    folderInput: string;
    sourceForNaming?: ExtractedSargaSource;
  } | null>(null);
  const [isResolvingOverwrite, setIsResolvingOverwrite] = useState(false);
  const [showFolderPickerModal, setShowFolderPickerModal] = useState(false);
  const [skipImageForDrive, setSkipImageForDrive] = useState(false);
  const [pendingManualImagePrompt, setPendingManualImagePrompt] = useState<{
    folderId: string;
    folderPath: string;
    baseName: string;
    folderWebViewLink?: string;
    audioId?: string;
  } | null>(null);
  const [manualModalImageDataUrl, setManualModalImageDataUrl] = useState<string>('');
  const [manualModalImageMime, setManualModalImageMime] = useState<string>('image/png');
  const [uploadingManualModalImage, setUploadingManualModalImage] = useState(false);
  const [manualModalImageError, setManualModalImageError] = useState<string | null>(null);

  // Stage 1 -> Stage 2 Google Drive INCOMING/ Handoff State
  const [incomingProjectName, setIncomingProjectName] = useState('');
  const [incomingImageDataUrl, setIncomingImageDataUrl] = useState<string>('');
  const [incomingImageMimeType, setIncomingImageMimeType] = useState<string>('image/png');
  const [isGeneratingIncomingImage, setIsGeneratingIncomingImage] = useState(false);
  const [isPushingToIncoming, setIsPushingToIncoming] = useState(false);
  const [incomingPushMessage, setIncomingPushMessage] = useState<string | null>(null);
  const [incomingPushFolderUrl, setIncomingPushFolderUrl] = useState<string | null>(null);
  const [incomingPushError, setIncomingPushError] = useState<string | null>(null);

  const pipelineRunIdRef = useRef(0);
  const pendingUploadRef = useRef<{
    audioItem: CompleteAudioResult;
    sourceForNaming?: ExtractedSargaSource;
  } | null>(null);
  const lastAutoRunUrlRef = useRef<string>('');
  const suppressNextAutoRunUrlRef = useRef<string | null>(null);
  const lastExtractErrorRef = useRef<string | null>(null);
  const lastScriptErrorRef = useRef<string | null>(null);
  const lastAudioErrorRef = useRef<string | null>(null);
  const runFullAutomationRef = useRef<(overrideUrl?: string) => Promise<void>>(
    async () => {}
  );

  const bookmarkedRefs = useMemo(
    () => new Set(bookmarkedShlokas.map((b) => b.ref)),
    [bookmarkedShlokas]
  );

  useEffect(() => {
    if (completeAudio) {
      const names = buildDriveTargetFilenames({
        requestedUrl: completeAudio.sourceUrl || extractedSource?.resolvedUrl || url.trim(),
        kandaNumber: completeAudio.kandaNumber || extractedSource?.kandaNumber || kandaNumber,
        kandaNameEnglish: completeAudio.kandaNameEnglish || extractedSource?.kandaNameEnglish,
        sargaNumber: completeAudio.sargaNumber || extractedSource?.sargaNumber || (Number(sargaNumber) || 1),
        shlokaNumber,
        shlokaRange: completeAudio.shlokaRange ?? extractedSource?.shlokaRange,
        shlokaNumbers: extractedSource?.shlokas?.map((x) => x.shlokaNumber),
        extractionMode: completeAudio.extractionMode ?? extractedSource?.extractionMode ?? extractionMode,
        namingStyle: 'kanda_sarga_shloka',
      });
      setIncomingProjectName((prev) =>
        prev.trim() ? prev : names.baseName
      );
    }
  }, [completeAudio, extractedSource, extractionMode, kandaNumber, sargaNumber, shlokaNumber, url]);

  const handleGenerateIncomingThumbnail = async () => {
    setIsGeneratingIncomingImage(true);
    setIncomingPushError(null);
    setIncomingPushMessage(null);
    try {
      const kName =
        extractedSource?.kandaNameEnglish ??
        getKandaById(extractedSource?.kandaNumber ?? kandaNumber).english;
      const sNum = extractedSource?.sargaNumber ?? (Number(sargaNumber) || 1);
      const analysisByRef = new Map(
        (generationResult?.analyses ?? []).map((a) => [a.ref, a])
      );
      const shlokaMeanings = (extractedSource?.shlokas ?? []).slice(0, 12).map((s) => {
        const analysis = analysisByRef.get(s.ref);
        return {
          ref: s.ref,
          sanskritText: s.sanskritText,
          meaning:
            analysis?.tatparya ||
            s.englishTranslation ||
            analysis?.padartha ||
            s.englishPadartha ||
            '',
        };
      });
      const res = await fetch('/api/audio-studio/generate-thumbnail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kandaName: kName,
          sargaNumber: sNum,
          sargaTitle: extractedSource?.sargaTitle || `Sarga ${sNum}`,
          shlokaRange: extractedSource?.shlokaRange,
          shlokaMeanings,
          meaningSummary: generationResult?.analyses
            ?.map((a) => `${a.ref}: ${a.tatparya}`)
            .join('\n'),
          imageSize: '1K',
          aspectRatio: '16:9',
        }),
      });
      const data = (await res.json()) as {
        imageDataUrl?: string;
        dataUrl?: string;
        base64Image?: string;
        mimeType?: string;
        error?: string;
      };
      const resolvedUrl =
        data.imageDataUrl ||
        data.dataUrl ||
        (data.base64Image
          ? `data:${data.mimeType || 'image/png'};base64,${data.base64Image}`
          : '');
      if (!res.ok || !resolvedUrl) {
        throw new Error(data.error || 'Failed to generate Episode Thumbnail image.');
      }
      setIncomingImageDataUrl(resolvedUrl);
      setIncomingImageMimeType(data.mimeType || 'image/png');
    } catch (err) {
      setIncomingPushError(err instanceof Error ? err.message : 'Thumbnail generation failed.');
    } finally {
      setIsGeneratingIncomingImage(false);
    }
  };

  const handlePushToDriveIncoming = async () => {
    if (!completeAudio) return;
    setIsPushingToIncoming(true);
    setIncomingPushError(null);
    setIncomingPushMessage(null);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const effectiveToken = studioDriveToken || getCachedDriveAccessToken();
      if (effectiveToken) {
        headers.Authorization = `Bearer ${effectiveToken}`;
      }

      const audioFilename = completeAudio.mp3Url?.split('/').pop()?.split('?')[0];
      const srtFilename = completeAudio.srtUrl?.split('/').pop()?.split('?')[0];

      const res = await fetch('/api/audio-studio/push-to-drive-incoming', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          audioId: completeAudio.audioId,
          audioFilename,
          srtFilename,
          srtContent: completeAudio.srtContent,
          projectName: incomingProjectName.trim() || completeAudio.audioId,
          ...(incomingImageDataUrl && !skipImageForDrive
            ? {
                imageDataUrl: incomingImageDataUrl,
                imageMimeType: incomingImageMimeType,
              }
            : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        awaitingManualImage?: boolean;
        projectFolder?: { id?: string; name: string; webViewLink?: string };
        error?: string;
      };
      if (!res.ok) {
        if (res.status === 401) {
          clearCachedDriveAccessToken();
          setHasDriveToken(false);
        }
        throw new Error(data.error || 'Failed to push project to Google Drive INCOMING/.');
      }
      setIncomingPushFolderUrl(data.projectFolder?.webViewLink || null);
      if (data.awaitingManualImage && data.projectFolder?.id) {
        setManualModalImageDataUrl('');
        setManualModalImageError(null);
        setPendingManualImagePrompt({
          folderId: data.projectFolder.id,
          folderPath: `INCOMING/${data.projectFolder.name || incomingProjectName}`,
          baseName: data.projectFolder.name || incomingProjectName.trim() || completeAudio.audioId,
          folderWebViewLink: data.projectFolder.webViewLink,
          audioId: completeAudio.audioId,
        });
      }
      setIncomingPushMessage(
        data.awaitingManualImage
          ? `Uploaded Audio + SRT into Drive INCOMING/${data.projectFolder?.name || incomingProjectName}/. Upload your scene image below (or directly in Drive) to start FFmpeg render!`
          : `Uploaded Audio + SRT + Image directly to Google Drive INCOMING/${data.projectFolder?.name || incomingProjectName}/ and triggered Video Automation!`
      );
    } catch (err) {
      setIncomingPushError(err instanceof Error ? err.message : 'Failed to push to Drive INCOMING/.');
    } finally {
      setIsPushingToIncoming(false);
    }
  };

  useEffect(() => {
    let active = true;
    const loadCatalog = async () => {
      setCatalogLoading(true);
      try {
        const res = await fetch('/api/audio-studio/vram/catalog');
        if (!res.ok) return;
        const data = (await res.json()) as { items?: SargaCatalogItem[] };
        if (active && Array.isArray(data.items)) {
          setCatalog(data.items);
        }
      } catch {
        // Catalog stays empty if unreachable; manual URL entry still works
      } finally {
        if (active) setCatalogLoading(false);
      }
    };
    loadCatalog();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const unsubscribe = initDriveAuth(
      (user, activeToken) => {
        setDriveUserEmail(user.email || user.displayName || 'Connected Google Account');
        setHasDriveToken(activeToken);
      },
      () => {
        setDriveUserEmail(null);
        setHasDriveToken(false);
        setVerifiedFolderInfo(null);
      }
    );
    return unsubscribe;
  }, []);

  const handleAudioSettingsChange = (next: AudioSettings) => {
    setAudioSettings(next);
    saveAudioSettings(next);
  };

  const handleDriveSettingsChange = (next: DriveAutomationSettings) => {
    setDriveSettings(next);
    saveDriveSettings(next);
    setVerifiedFolderInfo(null);
    setFolderVerifyError(null);
  };

  const buildSavedScriptRecord = (
    result: ScriptGenerationResult,
    scriptOverride?: string
  ): SavedScriptRecord => {
    const finalScript = scriptOverride ?? result.fullScript;
    const kandaEnglish =
      result.source.kandaNameEnglish ??
      getKandaById(result.source.kandaNumber).english;
    const now = new Date().toISOString();
    return {
      id: `k${result.source.kandaNumber}_s${result.source.sargaNumber}_${result.durationMinutes}m`,
      kandaNumber: result.source.kandaNumber,
      kandaNameEnglish: kandaEnglish,
      kandaNameTelugu: result.source.kandaNameTelugu,
      sargaNumber: result.source.sargaNumber,
      sargaTitle: result.source.sargaTitle,
      sourceUrl: result.source.resolvedUrl,
      durationMinutes: result.durationMinutes,
      wordCount: countWords(finalScript),
      modelUsed: result.modelUsed,
      shlokaCount: result.source.shlokas.length,
      fullScript: finalScript,
      source: result.source,
      analyses: result.analyses,
      lifeLessons: result.lifeLessons,
      createdAt: now,
      updatedAt: now,
    };
  };

  const handleSaveCurrentToHistory = () => {
    if (!generationResult) return;
    const record = buildSavedScriptRecord(generationResult, editedScript);
    setSavedScripts(upsertScriptHistory(record));
  };

  // Auto-detect Kanda, Sarga & Extraction Mode from URL structure or catalog
  const handleUrlChange = (nextUrl: string) => {
    suppressNextAutoRunUrlRef.current = null;
    setUrl(nextUrl);
    setExtractedSource(null);
    setShowSourceShlokas(false);
    setErrorBanner(null);

    const parsed = parseVramUrlTarget(nextUrl);
    if (parsed?.kind === 'verse' && parsed.kandaNumber && parsed.sargaNumber) {
      setKandaNumber(parsed.kandaNumber);
      setSargaNumber(String(parsed.sargaNumber));
      if (parsed.shlokaNumber) setShlokaNumber(String(parsed.shlokaNumber));
      setExtractionMode('exact_shloka');
      return;
    }

    if (parsed?.kind === 'sarga_section' && parsed.sectionId) {
      setExtractionMode('complete_sarga');
      setShlokaNumber('');
    }

    const matched = catalog.find(
      (item) =>
        nextUrl.trim().replace(/\/read\/?$/, '') === item.url ||
        nextUrl.includes(`/section/${item.sectionId}`)
    );
    if (matched) {
      setKandaNumber(matched.kandaNumber);
      setSargaNumber(String(matched.sargaNumber));
      setExtractionMode('complete_sarga');
    }
  };

  const handleExtractionModeChange = (mode: ExtractionMode) => {
    setExtractionMode(mode);
    setExtractedSource(null);
    setShowSourceShlokas(false);
    setErrorBanner(null);
  };

  const handleCatalogSelect = (item: SargaCatalogItem) => {
    suppressNextAutoRunUrlRef.current = null;
    setUrl(item.url);
    setExtractionMode('complete_sarga');
    setKandaNumber(item.kandaNumber);
    setSargaNumber(String(item.sargaNumber));
    setExtractedSource(null);
    setShowSourceShlokas(false);
    setErrorBanner(null);
  };

  const handleVoiceTranscriptDetected = (
    _transcript: string,
    intent: { kandaNumber?: number; sargaNumber?: number } | null
  ) => {
    if (!intent) return;
    if (intent.kandaNumber) {
      setKandaNumber(intent.kandaNumber);
    }
    if (intent.sargaNumber) {
      setSargaNumber(String(intent.sargaNumber));
    }
    if (intent.kandaNumber && intent.sargaNumber) {
      const match = catalog.find(
        (c) =>
          c.kandaNumber === intent.kandaNumber &&
          c.sargaNumber === intent.sargaNumber
      );
      if (match) {
        setUrl(match.url);
        setExtractionMode('complete_sarga');
      }
    }
  };

  const syncVramUrlFromNumbers = (nextKanda: number, nextSargaStr: string, nextShlokaStr: string) => {
    const sNum = Number.parseInt(nextSargaStr, 10);
    const shNum = Number.parseInt(nextShlokaStr, 10);
    if (Number.isFinite(sNum) && sNum > 0 && Number.isFinite(shNum) && shNum > 0) {
      setExtractionMode('exact_shloka');
      setUrl(`https://heritage.iitk.ac.in/VRAM/${nextKanda}.${sNum}.${shNum}`);
    } else if (Number.isFinite(sNum) && sNum > 0 && extractionMode === 'exact_shloka') {
      setUrl(`https://heritage.iitk.ac.in/VRAM/${nextKanda}.${sNum}.1`);
    }
  };

  const extractSourceStep = async (
    targetUrl: string,
    modeOverride?: ExtractionMode,
    kandaOverride?: number,
    sargaOverride?: number,
    scrollIntoView = true
  ): Promise<ExtractedSargaSource | null> => {
    setErrorBanner(null);
    setIsExtractingPreview(true);
    try {
      const manualNum = sargaOverride ?? Number.parseInt(sargaNumber, 10);
      const manualShloka = Number.parseInt(shlokaNumber, 10);
      const res = await fetch('/api/audio-studio/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: targetUrl.trim(),
          extractionMode: modeOverride ?? extractionMode,
          kandaNumber: kandaOverride ?? kandaNumber,
          sargaNumber: Number.isFinite(manualNum) ? manualNum : undefined,
          shlokaNumber: Number.isFinite(manualShloka) ? manualShloka : undefined,
        }),
      });
      const data = (await res.json()) as {
        source?: ExtractedSargaSource;
        userMessage?: string;
        detail?: string;
        suggestedCatalogItems?: SargaCatalogItem[];
      };

      if (!res.ok || !data.source) {
        setExtractedSource(null);
        setErrorBanner({
          message:
            data.userMessage ??
            'Could not extract the Sanskrit Moolam shlokas from this URL. Please check the URL and extraction mode.',
          detail: data.detail,
          suggestedItems: data.suggestedCatalogItems,
        });
        return null;
      }

      setExtractedSource(data.source);
      setKandaNumber(data.source.kandaNumber);
      setSargaNumber(String(data.source.sargaNumber));
      setShowSourceShlokas(true);
      if (scrollIntoView) {
        setTimeout(() => {
          document
            .getElementById('source-shlokas')
            ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 80);
      }
      return data.source;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error';
      lastExtractErrorRef.current = msg;
      setErrorBanner({
        message:
          'Could not extract the Sanskrit Moolam shlokas from this URL. Please check the URL and try again.',
        detail: msg,
      });
      return null;
    } finally {
      setIsExtractingPreview(false);
    }
  };

  const handleInspectUrl = async () => {
    await extractSourceStep(url, extractionMode, kandaNumber, undefined, true);
  };

  const verifySourceStep = async (
    targetSource: ExtractedSargaSource
  ): Promise<ExtractedSargaSource> => {
    setIsVerifyingSource(true);
    setErrorBanner(null);
    try {
      const res = await fetch('/api/audio-studio/verify-source', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: targetSource }),
      });
      const data = (await res.json()) as {
        source?: ExtractedSargaSource;
        error?: string;
      };
      const verified =
        res.ok && data.source
          ? data.source
          : markSourceVerifiedByUser(targetSource);
      setExtractedSource(verified);
      return verified;
    } catch {
      const verified = markSourceVerifiedByUser(targetSource);
      setExtractedSource(verified);
      return verified;
    } finally {
      setIsVerifyingSource(false);
    }
  };

  const handleVerifySource = async () => {
    if (!extractedSource || isVerifyingSource) return;
    await verifySourceStep(extractedSource);
  };

  const runGeneration = async (
    overrideSource?: ExtractedSargaSource
  ): Promise<ScriptGenerationResult | null> => {
    const activeSource = overrideSource ?? extractedSource;
    const isActiveSourceVerified = Boolean(
      activeSource?.sourceValidation?.verifiedByUser &&
        activeSource?.sourceValidation?.allPassed
    );
    if (isGenerating || !activeSource || !isActiveSourceVerified) return null;

    setErrorBanner(null);
    lastScriptErrorRef.current = null;
    setVerificationReport(null);
    setCompleteAudio(null);
    setAudioError(null);
    lastAudioErrorRef.current = null;
    setIsGenerating(true);
    setProgressStage('reading_webpage');
    setProgressDetail(activeSource.resolvedUrl);

    let generatedResult: ScriptGenerationResult | null = null;
    let streamErrorMessage: string | null = null;

    try {
      const manualNum = Number.parseInt(sargaNumber, 10);
      const res = await fetch('/api/audio-studio/generate-script-stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: (activeSource.requestedUrl || url).trim(),
          extractionMode: activeSource.extractionMode ?? extractionMode,
          kandaNumber: activeSource.kandaNumber,
          sargaNumber: activeSource.sargaNumber,
          verifiedSource: activeSource,
          manualSargaNumber: Number.isFinite(manualNum) ? manualNum : undefined,
          durationMinutes,
          reasoningModel,
        }),
      });

      if (!res.body) {
        throw new Error('Did not receive a stream response from the server.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      const processRawPart = (rawPart: string) => {
        const line = rawPart
          .split('\n')
          .find((l) => l.startsWith('data: '));
        if (!line) return;

        const event = JSON.parse(line.slice(6)) as GenerationProgressEvent;

        if (event.type === 'progress' && event.stage) {
          setProgressStage(event.stage);
          setProgressDetail(event.detail ?? '');
        } else if (event.type === 'source' && event.source) {
          setExtractedSource(event.source);
          setKandaNumber(event.source.kandaNumber);
          setSargaNumber(String(event.source.sargaNumber));
        } else if (event.type === 'complete' && event.result) {
          generatedResult = event.result;
          setGenerationResult(event.result);
          setExtractedSource(event.result.source);
          setEditedScript(event.result.fullScript);
          setShowSourceShlokas(false);
          setSavedScripts(
            upsertScriptHistory(buildSavedScriptRecord(event.result))
          );
        } else if (event.type === 'error') {
          streamErrorMessage =
            event.message ??
            'Could not extract the complete Sarga shlokas from this URL. Please provide a valid Valmiki Ramayana Sarga URL.';
          lastScriptErrorRef.current = event.detail || streamErrorMessage;
          setErrorBanner({
            message: streamErrorMessage,
            detail: event.detail,
          });
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (value) {
          buffer += decoder.decode(value, { stream: !done });
        }

        const parts = buffer.split('\n\n');
        buffer = done ? '' : (parts.pop() ?? '');

        for (const rawPart of parts) {
          if (rawPart.trim()) processRawPart(rawPart);
        }
        if (done) break;
      }
      if (buffer.trim()) {
        processRawPart(buffer);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      lastScriptErrorRef.current = msg;
      setErrorBanner({
        message: 'An error occurred while generating the Telugu script.',
        detail: msg,
      });
      return null;
    } finally {
      setIsGenerating(false);
    }

    if (streamErrorMessage) return null;
    return generatedResult;
  };

  const uploadCompleteAudioToDrive = async (
    audioItem: CompleteAudioResult,
    sourceForNaming?: ExtractedSargaSource,
    conflictResolution?: 'ask' | 'overwrite' | 'keep_both',
    cachedBundle?: {
      srtContent: string;
      audioFilename: string;
      audioBlob: Blob;
      imageFilename?: string;
      imageBlob?: Blob;
    }
  ): Promise<boolean> => {
    const token = studioDriveToken || getCachedDriveAccessToken();
    if (!token) {
      pendingUploadRef.current = { audioItem, sourceForNaming };
      setHasPendingUploadAfterReconnect(true);
      setAutomationState({
        stage: 'failed',
        message: 'Audio & subtitles ready — Google Drive sign-in needed to upload.',
        detail:
          'Click "Sign in with Google" or "Reconnect Drive" above to upload your SRT, WAV audio & Image into INCOMING/.',
        error: 'No active Google Drive authorization in this browser session.',
      });
      return false;
    }

    const effectiveConflictResolution: 'ask' | 'overwrite' | 'keep_both' =
      conflictResolution ??
      (driveSettings.conflictBehavior === 'keep_both' ? 'keep_both' : 'ask');

    setUploadingAudioId(audioItem.audioId);
    try {
      const effectiveSourceUrl =
        audioItem.sourceUrl || sourceForNaming?.resolvedUrl || url.trim();
      const urlTarget = effectiveSourceUrl
        ? parseVramUrlTarget(effectiveSourceUrl)
        : null;
      const effectiveSource = sourceForNaming || extractedSource || undefined;
      const shlokaNums = effectiveSource?.shlokas?.length
        ? effectiveSource.shlokas.map((s) => s.shlokaNumber)
        : urlTarget?.shlokaNumber
        ? [urlTarget.shlokaNumber]
        : undefined;

      const targetNames = buildDriveTargetFilenames({
        requestedUrl: effectiveSourceUrl,
        kandaNumber: audioItem.kandaNumber,
        kandaNameEnglish: audioItem.kandaNameEnglish,
        sargaNumber: audioItem.sargaNumber,
        sargaTitle: audioItem.sargaTitle ?? effectiveSource?.sargaTitle,
        shlokaNumber,
        shlokaRange: audioItem.shlokaRange ?? effectiveSource?.shlokaRange,
        shlokaNumbers: shlokaNums,
        extractionMode:
          audioItem.extractionMode ??
          effectiveSource?.extractionMode ??
          extractionMode,
        namingStyle: driveSettings.namingStyle,
      });

      // Always resolve Stage 2 INCOMING/ folder and create ONLY one flat subfolder: INCOMING/<base_name>/
      let resolvedFolderTemplate = `INCOMING/${targetNames.baseName}`;
      try {
        const cfgRes = await fetch('/api/config');
        if (cfgRes.ok) {
          const cfgData = (await cfgRes.json()) as {
            driveFolders?: { inputFolder?: { id?: string } | null };
          };
          const mappedIncomingId = cfgData.driveFolders?.inputFolder?.id;
          if (mappedIncomingId) {
            resolvedFolderTemplate = `https://drive.google.com/drive/folders/${mappedIncomingId}/${targetNames.baseName}`;
          }
        }
      } catch {
        // Fallback to INCOMING/<base_name> path
      }

      const expandedFolderInput = resolvedFolderTemplate;

      let srtText = cachedBundle?.srtContent || audioItem.srtContent || '';
      if (!srtText && audioItem.srtUrl) {
        const srtRes = await fetch(audioItem.srtUrl);
        if (srtRes.ok) {
          srtText = await srtRes.text();
        }
      }
      if (!srtText) {
        throw new Error('Synchronized SRT subtitle text is unavailable for upload.');
      }

      let audioFilename = cachedBundle?.audioFilename || targetNames.wavFilename;
      let audioBlob = cachedBundle?.audioBlob;
      if (!audioBlob) {
        setAutomationState({
          stage: 'generating_audio',
          message: 'Preparing Master WAV audio & synced SRT for INCOMING/...',
          detail: `${targetNames.srtFilename} & ${targetNames.wavFilename}`,
          targetUrl: effectiveSourceUrl,
        });
        const wavUrl =
          audioItem.wavUrl || `/api/audio-studio/audio/master-wav/${audioItem.audioId}?preview=1`;
        const wavRes = await fetch(wavUrl);
        if (wavRes.ok) {
          audioBlob = await wavRes.blob();
          audioFilename = targetNames.wavFilename;
        } else if (audioItem.mp3Url) {
          const mp3Res = await fetch(audioItem.mp3Url);
          if (mp3Res.ok) {
            audioBlob = await mp3Res.blob();
            audioFilename = targetNames.mp3Filename;
          }
        }
      }
      if (!audioBlob) {
        throw new Error('Master WAV / MP3 audio file is unavailable for Drive upload.');
      }

      let imageFilename: string | undefined = cachedBundle?.imageFilename;
      let imageBlob: Blob | undefined = cachedBundle?.imageBlob;
      if (!imageBlob && !skipImageForDrive) {
        let dataUrl = incomingImageDataUrl;
        if (!dataUrl) {
          setAutomationState({
            stage: 'generating_image',
            message: 'Checking Gemini for 16:9 Scene Image (auto-skips if Free Tier quota is 0)...',
            detail: targetNames.imageFilename,
            targetUrl: effectiveSourceUrl,
          });
          const analysisByRef = new Map(
            (generationResult?.analyses ?? []).map((a) => [a.ref, a])
          );
          const shlokaMeanings = (effectiveSource?.shlokas ?? []).slice(0, 12).map((s) => {
            const analysis = analysisByRef.get(s.ref);
            return {
              ref: s.ref,
              sanskritText: s.sanskritText,
              meaning:
                analysis?.tatparya ||
                s.englishTranslation ||
                analysis?.padartha ||
                s.englishPadartha ||
                '',
            };
          });
          const imgRes = await fetch('/api/audio-studio/generate-thumbnail', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              kandaName:
                audioItem.kandaNameEnglish ||
                getKandaById(audioItem.kandaNumber).english,
              sargaNumber: audioItem.sargaNumber,
              sargaTitle:
                audioItem.sargaTitle ||
                effectiveSource?.sargaTitle ||
                `Sarga ${audioItem.sargaNumber}`,
              shlokaRange: audioItem.shlokaRange ?? effectiveSource?.shlokaRange,
              shlokaMeanings,
              meaningSummary: generationResult?.analyses
                ?.map((a) => `${a.ref}: ${a.tatparya}`)
                .join('\n'),
              imageSize: '1K',
              aspectRatio: '16:9',
            }),
          });
          const imgData = (await imgRes.json()) as {
            imageDataUrl?: string;
            mimeType?: string;
            error?: string;
          };
          if (imgRes.ok && imgData.imageDataUrl) {
            dataUrl = imgData.imageDataUrl;
            setIncomingImageDataUrl(dataUrl);
            if (imgData.mimeType) setIncomingImageMimeType(imgData.mimeType);
          } else {
            const errText = imgData.error || '';
            const isQuotaOrUnavailable =
              imgRes.status === 429 ||
              /GEMINI_IMAGE_QUOTA_UNAVAILABLE|quota|limit:\s*0|RESOURCE_EXHAUSTED/i.test(errText);
            if (!isQuotaOrUnavailable) {
              throw new Error(
                errText || 'Failed to generate scene image.'
              );
            }
            // Free Tier cannot create Gemini images -> skip image seamlessly so WAV + SRT still push to Drive INCOMING/!
            dataUrl = '';
          }
        }

        if (dataUrl) {
          const dataRes = await fetch(dataUrl);
          imageBlob = await dataRes.blob();
          const isJpg = imageBlob.type.includes('jpeg') || imageBlob.type.includes('jpg');
          imageFilename = `${targetNames.baseName}.${isJpg ? 'jpg' : 'png'}`;
        }
      }

      const uploadResult = await uploadEpisodeBundleToDrive({
        accessToken: token,
        folderInput: expandedFolderInput,
        srtFilename: targetNames.srtFilename,
        srtContent: srtText,
        audioFilename,
        audioBlob,
        imageFilename,
        imageBlob,
        accountEmail: driveUserEmail ?? undefined,
        conflictResolution: effectiveConflictResolution,
        onProgress: (label, pct) => {
          setAutomationState({
            stage: 'uploading_drive',
            message: label,
            detail: imageFilename
              ? `${targetNames.srtFilename} · ${audioFilename} · ${imageFilename}`
              : `${targetNames.srtFilename} · ${audioFilename} (awaiting manual image)`,
            targetUrl: effectiveSourceUrl,
            uploadProgressPct: pct,
          });
        },
      });

      if (uploadResult.status === 'collision') {
        setPendingDriveOverwrite({
          audioItem,
          folder: uploadResult.folder,
          existingFiles: uploadResult.existingFiles,
          pendingNames: uploadResult.pendingNames,
          srtContent: srtText,
          audioFilename,
          audioBlob,
          imageFilename,
          imageBlob,
          folderInput: expandedFolderInput,
          sourceForNaming: effectiveSource,
        });
        setAutomationState({
          stage: 'awaiting_overwrite_confirmation',
          message: 'Existing files found in target Google Drive folder.',
          detail: 'Choose whether to overwrite existing files or save a timestamped copy.',
          targetUrl: effectiveSourceUrl,
        });
        return false;
      }

      // Immediately notify Stage 2 Drive INCOMING monitor to begin video assembly
      await fetch('/api/monitor/scan', { method: 'POST' }).catch(() => {});

      const updatedItem: CompleteAudioResult = {
        ...audioItem,
        driveUpload: uploadResult.record,
      };
      pendingUploadRef.current = null;
      setHasPendingUploadAfterReconnect(false);
      setLastUploadedRecord(uploadResult.record);
      setAudioLibrary(addAudioLibraryItem(updatedItem));
      setCompleteAudio((curr) =>
        curr?.audioId === updatedItem.audioId ? updatedItem : curr
      );
      setAutomationState({
        stage: 'completed',
        message: imageFilename
          ? 'SRT, WAV Audio & Meaning Image pushed to Drive INCOMING/ — video automation triggered!'
          : `SRT & WAV saved in Drive INCOMING/${targetNames.baseName}/ — upload your image to trigger FFmpeg render!`,
        detail: imageFilename
          ? `${targetNames.srtFilename} · ${audioFilename} · ${imageFilename}`
          : `${targetNames.srtFilename} · ${audioFilename}`,
        targetUrl: effectiveSourceUrl,
        uploadProgressPct: 100,
      });

      // After Audio + SRT finish uploading without an image, ask user right inside the app to upload the image!
      if (!imageFilename) {
        setManualModalImageDataUrl('');
        setManualModalImageError(null);
        setPendingManualImagePrompt({
          folderId: uploadResult.record.folderId,
          folderPath: uploadResult.record.folderPathResolved,
          baseName: targetNames.baseName,
          folderWebViewLink: uploadResult.record.folderWebViewLink,
          audioId: audioItem.audioId,
        });
      }
      return true;
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Google Drive upload failed.';
      if (
        !getCachedDriveAccessToken() ||
        /expired|reconnect|authorization|insufficient|scope/i.test(msg)
      ) {
        setHasDriveToken(Boolean(getCachedDriveAccessToken()));
        pendingUploadRef.current = { audioItem, sourceForNaming };
        setHasPendingUploadAfterReconnect(true);
      }
      setAutomationState({
        stage: 'failed',
        message: 'Google Drive upload did not complete.',
        error: msg,
      });
      return false;
    } finally {
      setUploadingAudioId(null);
    }
  };

  const runCompleteAudioGeneration = async (
    targetScript?: string,
    targetSource?: ExtractedSargaSource,
    options?: { skipAutoUpload?: boolean; skipScroll?: boolean }
  ): Promise<CompleteAudioResult | null> => {
    if (isGeneratingAudio) return null;

    const scriptToSpeak = (targetScript ?? editedScript).trim();
    const activeSource = targetSource ?? extractedSource;
    if (!scriptToSpeak || !activeSource) return null;

    setAudioError(null);
    lastAudioErrorRef.current = null;
    setIsGeneratingAudio(true);
    setAudioStage('preparing_narration');
    setAudioDetail('Preparing ordered Telugu narration and Sanskrit shlokas...');
    setActiveTab('home');

    if (!options?.skipScroll) {
      setTimeout(() => {
        document
          .getElementById('complete-audio-studio')
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    }

    let generatedAudio: CompleteAudioResult | null = null;
    let streamError: string | null = null;

    try {
      const res = await fetch('/api/audio-studio/audio/generate-full', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullScript: scriptToSpeak,
          kandaNumber: activeSource.kandaNumber,
          sargaNumber: activeSource.sargaNumber,
          sargaTitle: activeSource.sargaTitle,
          voiceName: audioSettings.voiceName,
          ttsModel: audioSettings.ttsModel,
          speakingRate: audioSettings.speakingRate,
          quality: audioSettings.quality,
        }),
      });

      if (!res.body) {
        throw new Error('Did not receive an audio stream response from the server.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      const processRawPart = (rawPart: string) => {
        const line = rawPart
          .split('\n')
          .find((l) => l.startsWith('data: '));
        if (!line) return;

        const event = JSON.parse(line.slice(6)) as AudioProgressEvent;
        if (event.type === 'progress' && event.stage) {
          setAudioStage(event.stage);
          setAudioDetail(event.detail ?? event.message ?? '');
        } else if (event.type === 'complete' && event.result) {
          const enriched: CompleteAudioResult = {
            ...event.result,
            sourceUrl: activeSource.resolvedUrl || activeSource.requestedUrl,
            extractionMode: activeSource.extractionMode,
            shlokaRange: activeSource.shlokaRange,
          };
          generatedAudio = enriched;
          setAudioStage('ready');
          setAudioDetail('Your complete audio is ready.');
          setCompleteAudio(enriched);
          setAudioLibrary(addAudioLibraryItem(enriched));
        } else if (event.type === 'error') {
          streamError =
            event.detail ||
            event.message ||
            'Failed to generate the complete Sarga audio file.';
          lastAudioErrorRef.current = streamError;
          setAudioError(streamError);
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (value) {
          buffer += decoder.decode(value, { stream: !done });
        }
        const parts = buffer.split('\n\n');
        buffer = done ? '' : (parts.pop() ?? '');

        for (const rawPart of parts) {
          if (rawPart.trim()) processRawPart(rawPart);
        }
        if (done) break;
      }
      if (buffer.trim()) {
        processRawPart(buffer);
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Network error during complete audio generation.';
      lastAudioErrorRef.current = msg;
      setAudioError(msg);
      return null;
    } finally {
      setIsGeneratingAudio(false);
    }

    if (streamError || !generatedAudio) return null;

    if (
      !options?.skipAutoUpload &&
      driveSettings.autoUploadAfterAudio &&
      getCachedDriveAccessToken()
    ) {
      await uploadCompleteAudioToDrive(generatedAudio, activeSource, 'ask');
    }

    return generatedAudio;
  };

  const handleConnectOrSwitchDrive = async () => {
    setIsAuthenticatingDrive(true);
    setDriveAuthError(null);
    try {
      const { user } = await signInDriveAccount();
      setDriveUserEmail(
        user.email || user.displayName || 'Connected Google Account'
      );
      setHasDriveToken(true);
      setVerifiedFolderInfo(null);
      setFolderVerifyError(null);

      if (pendingUploadRef.current) {
        const pending = pendingUploadRef.current;
        pendingUploadRef.current = null;
        setHasPendingUploadAfterReconnect(false);
        await uploadCompleteAudioToDrive(
          pending.audioItem,
          pending.sourceForNaming,
          'ask'
        );
      }
    } catch (err) {
      setHasDriveToken(Boolean(getCachedDriveAccessToken()));
      setDriveAuthError(
        err instanceof Error
          ? err.message
          : 'Could not connect Google Drive account.'
      );
    } finally {
      setIsAuthenticatingDrive(false);
    }
  };

  const handleDisconnectDrive = async () => {
    setDriveAuthError(null);
    await signOutDriveAccount();
    setDriveUserEmail(null);
    setHasDriveToken(false);
    setVerifiedFolderInfo(null);
    setFolderVerifyError(null);
    pendingUploadRef.current = null;
    setHasPendingUploadAfterReconnect(false);
  };

  const handleVerifyFolderPath = async (overrideFolderPath?: string) => {
    const token = getCachedDriveAccessToken();
    if (!token) {
      setFolderVerifyError(
        'Please connect or reconnect your Google Drive account first.'
      );
      return;
    }

    setIsVerifyingFolder(true);
    setFolderVerifyError(null);
    try {
      const urlTarget = url.trim() ? parseVramUrlTarget(url.trim()) : null;
      const manualSarga = Number.parseInt(sargaNumber, 10);
      const effectiveKanda =
        urlTarget?.kandaNumber ?? extractedSource?.kandaNumber ?? kandaNumber;
      const effectiveSarga =
        urlTarget?.sargaNumber ??
        extractedSource?.sargaNumber ??
        (Number.isFinite(manualSarga) && manualSarga > 0 ? manualSarga : 1);
      const shlokaNums =
        urlTarget?.kind === 'verse' && urlTarget.shlokaNumber
          ? [urlTarget.shlokaNumber]
          : extractedSource?.shlokas.map((s) => s.shlokaNumber);

      const expanded = expandDrivePathTemplate(
        overrideFolderPath ?? driveSettings.folderPath,
        {
          kandaNumber: effectiveKanda,
          kandaNameEnglish:
            extractedSource?.kandaNameEnglish ??
            getKandaById(effectiveKanda).english,
          sargaNumber: effectiveSarga,
          shlokaRange: extractedSource?.shlokaRange,
          shlokaNumbers: shlokaNums,
        }
      );

      const resolved = await resolveOrCreateDriveFolderPath(token, expanded);
      setVerifiedFolderInfo({
        folderPathResolved: resolved.folderPathResolved,
        webViewLink: resolved.webViewLink,
        createdFoldersCount: resolved.createdFoldersCount,
      });
    } catch (err) {
      setHasDriveToken(Boolean(getCachedDriveAccessToken()));
      setFolderVerifyError(
        err instanceof Error
          ? err.message
          : 'Failed to resolve Google Drive folder path.'
      );
    } finally {
      setIsVerifyingFolder(false);
    }
  };

  const handleOpenFolderPicker = async () => {
    if (getCachedDriveAccessToken()) {
      setShowFolderPickerModal(true);
      return;
    }
    setIsAuthenticatingDrive(true);
    setDriveAuthError(null);
    try {
      const { user } = await signInDriveAccount();
      setDriveUserEmail(
        user.email || user.displayName || 'Connected Google Account'
      );
      setHasDriveToken(true);
      setVerifiedFolderInfo(null);
      setFolderVerifyError(null);
      setShowFolderPickerModal(true);
    } catch (err) {
      setHasDriveToken(Boolean(getCachedDriveAccessToken()));
      setDriveAuthError(
        err instanceof Error
          ? err.message
          : 'Could not connect Google Drive account.'
      );
    } finally {
      setIsAuthenticatingDrive(false);
    }
  };

  const handleRunFullAutomation = async (overrideUrl?: string) => {
    const targetUrl = (overrideUrl ?? url).trim();
    if (!targetUrl) return;

    const runId = ++pipelineRunIdRef.current;
    const isStale = () => pipelineRunIdRef.current !== runId;

    const parsed = parseVramUrlTarget(targetUrl);
    const derivedMode: ExtractionMode =
      parsed?.kind === 'verse'
        ? 'exact_shloka'
        : parsed?.kind === 'sarga_section'
        ? 'complete_sarga'
        : extractionMode;
    const derivedKanda = parsed?.kandaNumber ?? kandaNumber;
    const derivedSarga = parsed?.sargaNumber;

    setAutomationState({
      stage: 'extracting',
      message: 'Step 1/4 · Extracting Sanskrit shlokas from link...',
      detail: targetUrl,
      targetUrl,
    });

    const rawSource = await extractSourceStep(
      targetUrl,
      derivedMode,
      derivedKanda,
      derivedSarga,
      false
    );
    if (isStale()) return;
    if (!rawSource) {
      setAutomationState({
        stage: 'failed',
        message: 'Auto-pipeline stopped: Could not extract Sanskrit shlokas.',
        targetUrl,
        error: 'Verify the IIT Kanpur /VRAM/ link and try again.',
      });
      return;
    }

    if (!rawSource.sourceValidation.allPassed) {
      setShowSourceShlokas(true);
      setAutomationState({
        stage: 'failed',
        message: 'Auto-pipeline paused: Source integrity check flagged discrepancies.',
        targetUrl,
        error:
          rawSource.discrepancies[0] ||
          'Review the extracted shlokas below before generating audio.',
      });
      return;
    }

    const verifiedSource = await verifySourceStep(rawSource);
    if (isStale()) return;

    setAutomationState({
      stage: 'generating_script',
      message: 'Step 2/4 · Generating authentic Telugu narration script...',
      detail: `${verifiedSource.kandaNameEnglish ?? ''} · Sarga ${verifiedSource.sargaNumber} (${verifiedSource.shlokaRange})`,
      targetUrl,
    });

    const scriptRes = await runGeneration(verifiedSource);
    if (isStale()) return;
    if (!scriptRes) {
      setAutomationState({
        stage: 'failed',
        message: 'Auto-pipeline stopped: Telugu script generation failed.',
        targetUrl,
        error:
          lastScriptErrorRef.current ||
          'Check the error banner above and retry.',
      });
      return;
    }

    setAutomationState({
      stage: 'generating_audio',
      message: 'Step 3/4 · Generating continuous audio & aligned SRT...',
      detail: `${verifiedSource.shlokaRange} · Voice ${audioSettings.voiceName}`,
      targetUrl,
    });

    const audioRes = await runCompleteAudioGeneration(
      scriptRes.fullScript,
      scriptRes.source,
      { skipAutoUpload: true, skipScroll: true }
    );
    if (isStale()) return;
    if (!audioRes) {
      setAutomationState({
        stage: 'failed',
        message: 'Auto-pipeline stopped: Complete audio generation failed.',
        targetUrl,
        error:
          lastAudioErrorRef.current ||
          'Retry Complete Audio or Drive upload below.',
      });
      return;
    }

    await uploadCompleteAudioToDrive(audioRes, scriptRes.source, 'ask');
  };

  runFullAutomationRef.current = handleRunFullAutomation;

  // Trigger automated full pipeline cleanly when URL changes and Auto-Run is enabled
  useEffect(() => {
    if (!driveSettings.autoRunOnUrlChange) return;
    const trimmed = url.trim();
    if (!trimmed) return;
    if (suppressNextAutoRunUrlRef.current === trimmed) {
      suppressNextAutoRunUrlRef.current = null;
      return;
    }
    const parsed = parseVramUrlTarget(trimmed);
    if (!parsed) return;
    if (lastAutoRunUrlRef.current === trimmed) return;

    const timer = window.setTimeout(() => {
      if (isGenerating || isGeneratingAudio || isExtractingPreview) return;
      lastAutoRunUrlRef.current = trimmed;
      void runFullAutomationRef.current(trimmed);
    }, 900);

    return () => window.clearTimeout(timer);
  }, [
    url,
    driveSettings.autoRunOnUrlChange,
    isGenerating,
    isGeneratingAudio,
    isExtractingPreview,
  ]);

  const handleReverifySync = async () => {
    if (!completeAudio || isVerifyingSync || isGeneratingAudio) return;
    const scriptToVerify =
      editedScript.trim() ||
      completeAudio.subtitles
        ?.map((c) => c.text.replace(/\n/g, ' ').trim())
        .filter(Boolean)
        .join('\n') ||
      '';
    if (!scriptToVerify) return;

    setIsVerifyingSync(true);
    setAudioError(null);
    try {
      const res = await fetch('/api/audio-studio/audio/verify-alignment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioId: completeAudio.audioId,
          fullScript: scriptToVerify,
          timingToleranceMs:
            completeAudio.subtitleValidation?.timingToleranceMs ?? 250,
        }),
      });
      const data = (await res.json()) as {
        cues?: CompleteAudioResult['subtitles'];
        srtContent?: string;
        vttContent?: string;
        spokenScript?: string;
        vttUrl?: string;
        reportUrl?: string;
        zipUrl?: string;
        mkvUrl?: string;
        mp4Url?: string;
        wavUrl?: string;
        subtitleValidation?: CompleteAudioResult['subtitleValidation'];
        error?: string;
      };
      if (!res.ok || !data.cues || !data.srtContent || !data.subtitleValidation) {
        throw new Error(data.error || 'Could not re-verify synchronization from audio.');
      }

      const updated: CompleteAudioResult = {
        ...completeAudio,
        wavUrl: data.wavUrl ?? completeAudio.wavUrl,
        vttUrl: data.vttUrl ?? completeAudio.vttUrl,
        reportUrl: data.reportUrl ?? completeAudio.reportUrl,
        zipUrl: data.zipUrl ?? completeAudio.zipUrl,
        mkvUrl: data.mkvUrl ?? completeAudio.mkvUrl,
        mp4Url: data.mp4Url ?? completeAudio.mp4Url,
        subtitles: data.cues,
        srtContent: data.srtContent,
        vttContent: data.vttContent ?? completeAudio.vttContent,
        spokenScript: data.spokenScript ?? completeAudio.spokenScript,
        subtitleValidation: data.subtitleValidation,
      };
      setCompleteAudio(updated);
      setAudioLibrary(addAudioLibraryItem(updated));
    } catch (err) {
      setAudioError(
        err instanceof Error
          ? err.message
          : 'Failed to re-verify audio synchronization.'
      );
    } finally {
      setIsVerifyingSync(false);
    }
  };

  const handleCopyScript = async () => {
    await navigator.clipboard.writeText(editedScript);
  };

  const handleDownloadTxt = (
    scriptText?: string,
    kandaNum?: number,
    sargaNum?: number | string
  ) => {
    const kNum = kandaNum ?? kandaNumber;
    const sNum = sargaNum ?? extractedSource?.sargaNumber ?? (sargaNumber || 'sarga');
    downloadTextFile(
      scriptText ?? editedScript,
      `valmiki-ramayana-kanda-${kNum}-sarga-${sNum}.txt`
    );
  };

  const handleDownloadDocx = async (params?: {
    script: string;
    kandaNumber: number;
    kandaNameEnglish: string;
    sargaNumber: number;
  }) => {
    const sarga = params?.sargaNumber ?? extractedSource?.sargaNumber ?? (Number(sargaNumber) || 1);
    const kNum = params?.kandaNumber ?? kandaNumber;
    const kandaEnglish =
      params?.kandaNameEnglish ??
      extractedSource?.kandaNameEnglish ??
      getKandaById(kNum).english;
    await downloadDocxFile({
      script: params?.script ?? editedScript,
      kandaNameEnglish: kandaEnglish,
      sargaNumber: sarga,
      filename: `valmiki-ramayana-kanda-${kNum}-sarga-${sarga}.docx`,
    });
  };

  const handleVerifyScript = () => {
    if (!extractedSource) return;
    const report = verifyGeneratedScript({
      script: editedScript,
      sourceShlokas: extractedSource.shlokas,
      sargaNumber: extractedSource.sargaNumber,
      kandaNumber: extractedSource.kandaNumber,
    });
    setVerificationReport(report);
    setTimeout(() => {
      document
        .getElementById('verification-report')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const handleSelectTab = (tab: AppTab, scrollTarget?: string) => {
    setActiveTab(tab);
    if (scrollTarget) {
      setTimeout(() => {
        document
          .getElementById(scrollTarget)
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleStartNew = () => {
    setActiveTab('home');
    setGenerationResult(null);
    setExtractedSource(null);
    setEditedScript('');
    setVerificationReport(null);
    setCompleteAudio(null);
    setAudioError(null);
    setErrorBanner(null);
    setShowSourceShlokas(false);
    setTimeout(() => {
      document
        .getElementById('source-input')
        ?.scrollIntoView({ behavior: 'smooth' });
    }, 60);
  };

  const handleOpenSavedScript = (record: SavedScriptRecord) => {
    suppressNextAutoRunUrlRef.current = record.sourceUrl.trim();
    setActiveTab('home');
    setUrl(record.sourceUrl);
    setExtractionMode(record.source.extractionMode ?? 'complete_sarga');
    setKandaNumber(record.kandaNumber);
    setSargaNumber(String(record.sargaNumber));
    setDurationMinutes(record.durationMinutes);
    const hydratedSource: ExtractedSargaSource = record.source.sourceValidation
      ? record.source
      : markSourceVerifiedByUser({
          ...record.source,
          extractionMode: record.source.extractionMode ?? 'complete_sarga',
          shlokaRange:
            record.source.shlokaRange ??
            (record.source.shlokas.length > 0
              ? `${record.source.shlokas[0].ref} – ${
                  record.source.shlokas[record.source.shlokas.length - 1].ref
                }`
              : 'None'),
          expectedVerseCount:
            record.source.expectedVerseCount ?? record.source.shlokas.length,
        });
    setExtractedSource(hydratedSource);
    setGenerationResult({
      source: hydratedSource,
      analyses: record.analyses,
      lifeLessons: record.lifeLessons,
      fullScript: record.fullScript,
      wordCount: record.wordCount,
      modelUsed: record.modelUsed,
      durationMinutes: record.durationMinutes,
    });
    setEditedScript(record.fullScript);
    setVerificationReport(null);
    setErrorBanner(null);
    setShowSourceShlokas(false);
    setTimeout(() => {
      document
        .getElementById('script-output')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const handleGenerateAudioFromHistory = (record: SavedScriptRecord) => {
    handleOpenSavedScript(record);
    void runCompleteAudioGeneration(record.fullScript, record.source);
  };

  const handlePlayAudioInMainStudio = (item: CompleteAudioResult) => {
    setCompleteAudio(item);
    setAudioError(null);
    setActiveTab('home');
    setTimeout(() => {
      document
        .getElementById('single-complete-audio-player')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
  };

  const handleToggleBookmark = (record: BookmarkedShlokaRecord) => {
    const { items } = toggleBookmarkedShloka(record);
    setBookmarkedShlokas(items);
  };

  return (
    <div id="top" className="rounded-2xl border border-[#1F1F2E] bg-[#050507] text-[#F1F5F9] overflow-hidden flex flex-col">
      <HeaderBar
        activeTab={activeTab}
        hasScript={Boolean(generationResult)}
        historyCount={savedScripts.length}
        audioCount={audioLibrary.length}
        onSelectTab={handleSelectTab}
        onStartNew={handleStartNew}
      />

      <main className="mx-auto w-full max-w-[1380px] flex-1 p-5 sm:p-6 space-y-6">
        {activeTab === 'home' && (
          <>
            {/* Unified Stage 1 Hero & 3-Stage Automation Overview */}
            <section className="relative overflow-hidden rounded-xl border border-[#1F1F2E] bg-gradient-to-br from-[#0C0C12] via-[#11151E] to-[#050507] px-6 py-6 md:px-8">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="max-w-2xl space-y-1.5">
                  <p className="text-xs font-semibold uppercase tracking-wider text-purple-400">
                    Stage 1 · Script, Master WAV Audio, Synced SRT &amp; Meaning Image
                  </p>
                  <h1 className="font-display text-2xl font-semibold tracking-tight text-[#F8FAFC] sm:text-3xl">
                    Valmiki Ramayana Autonomous Pipeline
                  </h1>
                  <p className="text-xs sm:text-sm text-[#94A3B8] leading-relaxed">
                    Paste any IIT Kanpur link → extracts exact Devanagari &amp; Telugu meaning → generates synced SRT, WAV &amp; 1 meaning-matched image → pushes to Drive INCOMING/ → renders MP4 → uploads to YouTube &amp; archives automatically.
                  </p>
                </div>
                <div className="grid grid-cols-3 gap-2 text-[11px] shrink-0">
                  <div className="rounded-lg border border-purple-500/35 bg-[#11111B] px-3 py-2">
                    <div className="font-semibold text-purple-300">1. Drive INCOMING</div>
                    <div className="text-[#94A3B8]">SRT + WAV + Image</div>
                  </div>
                  <div className="rounded-lg border border-purple-500/35 bg-[#11111B] px-3 py-2">
                    <div className="font-semibold text-purple-300">2. Drive COMPLETED</div>
                    <div className="text-[#94A3B8]">FFmpeg MP4 + Archive</div>
                  </div>
                  <div className="rounded-lg border border-emerald-500/35 bg-[#11111B] px-3 py-2">
                    <div className="font-semibold text-emerald-300">3. YouTube Auto</div>
                    <div className="text-[#94A3B8]">Publish + Archive</div>
                  </div>
                </div>
              </div>
            </section>

            {/* Source Input Form */}
            <InputWorkspace
              url={url}
              onUrlChange={handleUrlChange}
              extractionMode={extractionMode}
              onExtractionModeChange={handleExtractionModeChange}
              kandaNumber={kandaNumber}
              onKandaChange={(id) => {
                setKandaNumber(id);
                setExtractedSource(null);
                syncVramUrlFromNumbers(id, sargaNumber, shlokaNumber);
              }}
              sargaNumber={sargaNumber}
              onSargaNumberChange={(val) => {
                setSargaNumber(val);
                setExtractedSource(null);
                syncVramUrlFromNumbers(kandaNumber, val, shlokaNumber);
              }}
              shlokaNumber={shlokaNumber}
              onShlokaNumberChange={(val) => {
                setShlokaNumber(val);
                setExtractedSource(null);
                syncVramUrlFromNumbers(kandaNumber, sargaNumber, val);
              }}
              durationMinutes={durationMinutes}
              onDurationChange={setDurationMinutes}
              languageStyle={languageStyle}
              onLanguageStyleChange={setLanguageStyle}
              reasoningModel={reasoningModel}
              onReasoningModelChange={setReasoningModel}
              catalog={catalog}
              catalogLoading={catalogLoading}
              isGenerating={isGenerating}
              isExtractingPreview={isExtractingPreview}
              sourceVerified={sourceVerified}
              onInspectUrl={handleInspectUrl}
              onGenerate={() => void runGeneration()}
              onCatalogSelect={handleCatalogSelect}
              onVoiceTranscriptDetected={handleVoiceTranscriptDetected}
            />

            {/* Google Drive Account Connection, Folder Path & End-to-End Link Automation */}
            <DriveAutomationPanel
              driveUserEmail={driveUserEmail}
              hasDriveToken={hasDriveToken}
              isAuthenticatingDrive={isAuthenticatingDrive}
              driveAuthError={driveAuthError}
              driveSettings={driveSettings}
              onDriveSettingsChange={handleDriveSettingsChange}
              onConnectOrSwitchDrive={handleConnectOrSwitchDrive}
              onDisconnectDrive={handleDisconnectDrive}
              onOpenFolderPicker={() => void handleOpenFolderPicker()}
              onVerifyFolderPath={() => void handleVerifyFolderPath()}
              isVerifyingFolder={isVerifyingFolder}
              verifiedFolderInfo={verifiedFolderInfo}
              folderVerifyError={folderVerifyError}
              url={url}
              kandaNumber={kandaNumber}
              sargaNumber={sargaNumber}
              shlokaNumber={shlokaNumber}
              extractionMode={extractionMode}
              extractedSource={extractedSource}
              automationState={automationState}
              canRunFullPipeline={Boolean(url.trim())}
              isPipelineBusy={
                isGenerating || isGeneratingAudio || isExtractingPreview
              }
              onRunFullPipeline={() => void handleRunFullAutomation()}
              lastUploadedRecord={lastUploadedRecord}
              hasPendingUploadAfterReconnect={hasPendingUploadAfterReconnect}
              onUploadPendingNow={() => {
                if (pendingUploadRef.current) {
                  const p = pendingUploadRef.current;
                  pendingUploadRef.current = null;
                  setHasPendingUploadAfterReconnect(false);
                  void uploadCompleteAudioToDrive(
                    p.audioItem,
                    p.sourceForNaming,
                    'ask'
                  );
                }
              }}
              variant="home"
            />

            {/* Error Display (strict source accuracy errors) */}
            {errorBanner && (
              <section
                role="alert"
                className="rounded-xl border border-[#C95A49]/50 bg-[#1E1412] p-6 space-y-3"
              >
                <div className="flex items-start gap-3">
                  <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#F29C8E]" />
                  <div className="space-y-1.5">
                    <p className="text-base font-semibold text-[#FFFFFF]">
                      {errorBanner.message}
                    </p>
                    {errorBanner.detail && (
                      <p className="text-xs text-[#DFB8B1]">{errorBanner.detail}</p>
                    )}
                  </div>
                </div>

                {errorBanner.suggestedItems &&
                  errorBanner.suggestedItems.length > 0 && (
                    <div className="pt-3 border-t border-white/10">
                      <p className="text-xs font-medium text-purple-300 mb-2">
                        Available Sargas in this Kanda (select one):
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {errorBanner.suggestedItems.map((item) => (
                          <button
                            key={item.sectionId}
                            type="button"
                            onClick={() => handleCatalogSelect(item)}
                            className="rounded-md border border-purple-500/35 bg-[#141420] px-3 py-1.5 text-xs text-[#F5F5FA] hover:border-purple-500 cursor-pointer"
                          >
                            Sarga {item.sargaNumber}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
              </section>
            )}

            {/* Real Progress Tracker */}
            {isGenerating && (
              <ProgressPanel
                mode="script"
                scriptStage={progressStage}
                detailMessage={progressDetail}
              />
            )}

            {/* Verified Source Summary Strip */}
            {extractedSource && !isGenerating && (
              <section
                className={`flex flex-col gap-3 rounded-xl border px-6 py-4 sm:flex-row sm:items-center sm:justify-between ${
                  sourceVerified
                    ? 'border-[#8FB573]/35 bg-[#171B14]'
                    : 'border-purple-500/35 bg-[#0D0C14]'
                }`}
              >
                <div className="flex items-start gap-3">
                  <CheckCircle2
                    className={`mt-0.5 h-4 w-4 shrink-0 ${
                      sourceVerified ? 'text-[#8FB573]' : 'text-purple-300'
                    }`}
                  />
                  <div className="text-sm text-[#E9EFE5]">
                    <span className="font-semibold">
                      {sourceVerified
                        ? 'Verified Sanskrit Source:'
                        : 'Sanskrit Moolam Extracted (Pending Verification):'}
                    </span>{' '}
                    {extractedSource.kandaNameEnglish ??
                      getKandaById(extractedSource.kandaNumber).english}{' '}
                    · Sarga {extractedSource.sargaNumber} ·{' '}
                    <span className="font-mono-tabular">
                      {extractedSource.shlokaRange} ({extractedSource.shlokas.length} shloka
                      {extractedSource.shlokas.length === 1 ? '' : 's'})
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowSourceShlokas((v) => !v)}
                  className="text-xs font-semibold text-purple-300 hover:underline whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-center"
                >
                  {showSourceShlokas
                    ? 'Hide Verified Source'
                    : 'Show Verified Source'}
                </button>
              </section>
            )}

            {/* Verified Sanskrit Source Preview & Verification Panel */}
            {extractedSource && showSourceShlokas && (
              <SourceShlokasPanel
                source={extractedSource}
                analyses={generationResult?.analyses ?? []}
                bookmarkedRefs={bookmarkedRefs}
                isVerifyingSource={isVerifyingSource}
                onVerifySource={handleVerifySource}
                onToggleBookmark={handleToggleBookmark}
              />
            )}

            {/* Generated Telugu Voice-Over Script + Action Toolbar */}
            {generationResult && (
              <ScriptOutputPanel
                script={editedScript}
                onScriptEdit={setEditedScript}
                source={generationResult.source}
                modelUsed={generationResult.modelUsed}
                durationMinutes={generationResult.durationMinutes}
                isRegenerating={isGenerating}
                isGeneratingAudio={isGeneratingAudio}
                onCopyScript={handleCopyScript}
                onDownloadTxt={() => handleDownloadTxt()}
                onDownloadDocx={() => handleDownloadDocx()}
                onRegenerate={runGeneration}
                onShowSourceShlokas={() => {
                  setShowSourceShlokas(true);
                  setTimeout(() => {
                    document
                      .getElementById('source-shlokas')
                      ?.scrollIntoView({ behavior: 'smooth' });
                  }, 60);
                }}
                onVerifyScript={handleVerifyScript}
                onSaveToHistory={handleSaveCurrentToHistory}
                onGenerateCompleteAudio={() => runCompleteAudioGeneration()}
              />
            )}

            {/* 7-Point Verification Report */}
            {verificationReport && (
              <VerificationReportPanel report={verificationReport} />
            )}

            {/* Complete Continuous Single-Audio Studio (Player + MP3 + SRT + Master WAV) */}
            {((extractedSource && generationResult) || completeAudio) && (
              <CompleteAudioPanel
                source={extractedSource}
                script={editedScript}
                audioSettings={audioSettings}
                onAudioSettingsChange={handleAudioSettingsChange}
                isGeneratingAudio={isGeneratingAudio}
                audioStage={audioStage}
                audioDetail={audioDetail}
                audioError={audioError}
                completeAudio={completeAudio}
                onGenerateCompleteAudio={() => void runCompleteAudioGeneration()}
                isVerifyingSync={isVerifyingSync}
                onReverifySync={handleReverifySync}
                onUploadToDrive={
                  completeAudio
                    ? () =>
                        void uploadCompleteAudioToDrive(
                          completeAudio,
                          extractedSource ?? undefined,
                          'ask'
                        )
                    : undefined
                }
                isUploadingToDrive={
                  Boolean(completeAudio && uploadingAudioId === completeAudio.audioId)
                }
              />
            )}

            {/* Direct Stage 1 -> Stage 2 Drive INCOMING/ Handoff Card */}
            {completeAudio && (
              <section className="rounded-xl border border-purple-500/35 bg-[#0C0C12] p-6 space-y-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h3 className="text-base font-semibold text-[#F6EFE6] flex items-center gap-2">
                      <Send className="h-4 w-4 text-purple-300" />
                      <span>Send Episode to Video Automation (Google Drive INCOMING/)</span>
                    </h3>
                    <p className="text-xs text-[#C7BAAB] mt-0.5">
                      Creates a project folder inside Drive INCOMING/ with Audio + SRT + Image. Exported MP4 will use the SRT filename automatically.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
                  <div className="md:col-span-5 space-y-1.5">
                    <label className="block text-xs font-medium text-[#D8D8EC]">
                      Project / Output Video Name (.srt base name)
                    </label>
                    <input
                      type="text"
                      value={incomingProjectName}
                      onChange={(e) => setIncomingProjectName(e.target.value)}
                      placeholder="e.g. 1.1.1_BalaKanda_Sarga1"
                      className="w-full rounded-lg border border-purple-500/30 bg-[#08080D] px-3 py-2 text-sm text-[#F5F5FA] focus:border-purple-400 focus:outline-none"
                    />
                  </div>

                  <div className="md:col-span-4 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void handleGenerateIncomingThumbnail()}
                      disabled={isGeneratingIncomingImage || skipImageForDrive}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-purple-500/40 bg-[#141420] px-3.5 py-2 text-xs font-semibold text-[#F5F5FA] hover:bg-[#1C1B29] disabled:opacity-50 cursor-pointer"
                    >
                      {isGeneratingIncomingImage ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <ImageIcon className="h-3.5 w-3.5 text-purple-300" />
                      )}
                      <span>{incomingImageDataUrl ? 'Regenerate Gemini Image' : 'Create Gemini Image'}</span>
                    </button>

                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-purple-500/30 bg-[#08080D] px-3.5 py-2 text-xs font-medium text-[#C8C8E0] hover:border-purple-400">
                      <UploadCloud className="h-3.5 w-3.5 text-purple-300" />
                      <span>Upload Image</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="sr-only"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          setSkipImageForDrive(false);
                          const reader = new FileReader();
                          reader.onload = () => {
                            if (typeof reader.result === 'string') {
                              setIncomingImageDataUrl(reader.result);
                              setIncomingImageMimeType(f.type || 'image/png');
                            }
                          };
                          reader.readAsDataURL(f);
                        }}
                      />
                    </label>

                    <label className="inline-flex items-center gap-2 text-xs text-[#C8C8E0] cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={skipImageForDrive}
                        onChange={(e) => setSkipImageForDrive(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-[#242438] bg-[#050507] accent-purple-500 cursor-pointer"
                      />
                      <span>Skip Image (push WAV + SRT only; upload image manually in Drive INCOMING/)</span>
                    </label>
                  </div>

                  <div className="md:col-span-3 flex justify-end">
                    <button
                      type="button"
                      onClick={() => void handlePushToDriveIncoming()}
                      disabled={isPushingToIncoming}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-purple-600 px-4 py-2 text-xs font-bold text-white hover:bg-purple-500 disabled:opacity-50 cursor-pointer"
                    >
                      {isPushingToIncoming ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Send className="h-4 w-4" />
                      )}
                      <span>
                        {isPushingToIncoming
                          ? 'Uploading to Drive...'
                          : incomingImageDataUrl && !skipImageForDrive
                          ? 'Push 3 Files to Drive INCOMING/'
                          : 'Skip Image & Push WAV + SRT'}
                      </span>
                    </button>
                  </div>
                </div>

                {incomingImageDataUrl && (
                  <div className="flex items-center gap-3 rounded-lg border border-purple-500/20 bg-[#08080D] p-2.5">
                    <img
                      src={incomingImageDataUrl}
                      alt="Episode artwork preview"
                      className="h-14 w-24 rounded object-cover border border-purple-500/30"
                    />
                    <div className="text-xs text-[#C8C8E0]">
                      Ready: <span className="font-semibold text-[#8FB573]">Image + Audio (.wav) + Subtitles (.srt)</span> will be uploaded directly to Drive INCOMING/ and rendered via FFmpeg.
                    </div>
                  </div>
                )}

                {incomingPushError && (
                  <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 px-3 py-2 text-xs text-rose-300">
                    {incomingPushError}
                  </div>
                )}
                {incomingPushMessage && (
                  <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-300 flex flex-wrap items-center justify-between gap-2">
                    <span>{incomingPushMessage}</span>
                    {incomingPushFolderUrl && (
                      <a
                        href={incomingPushFolderUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded bg-purple-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-purple-500"
                      >
                        <span>Open INCOMING Folder in Drive</span>
                      </a>
                    )}
                  </div>
                )}
              </section>
            )}
          </>
        )}

        {activeTab === 'history' && (
          <HistoryLibraryPanel
            scripts={savedScripts}
            bookmarks={bookmarkedShlokas}
            onOpenScript={handleOpenSavedScript}
            onGenerateAudioForScript={handleGenerateAudioFromHistory}
            onDownloadTxt={(record) =>
              handleDownloadTxt(
                record.fullScript,
                record.kandaNumber,
                record.sargaNumber
              )
            }
            onDownloadDocx={(record) =>
              handleDownloadDocx({
                script: record.fullScript,
                kandaNumber: record.kandaNumber,
                kandaNameEnglish: record.kandaNameEnglish,
                sargaNumber: record.sargaNumber,
              })
            }
            onDeleteScript={(id) => setSavedScripts(deleteScriptHistoryItem(id))}
            onUpdateBookmarkNote={(ref, note) =>
              setBookmarkedShlokas(updateBookmarkNote(ref, note))
            }
            onRemoveBookmark={(ref) =>
              setBookmarkedShlokas(removeBookmarkedShloka(ref))
            }
          />
        )}

        {activeTab === 'audio-library' && (
          <AudioLibraryPanel
            items={audioLibrary}
            onPlayInMainStudio={handlePlayAudioInMainStudio}
            onDeleteAudio={(audioId) =>
              setAudioLibrary(deleteAudioLibraryItem(audioId))
            }
            onUploadToDrive={(item) =>
              void uploadCompleteAudioToDrive(item, undefined, 'ask')
            }
            uploadingAudioId={uploadingAudioId}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsPanel
            audioSettings={audioSettings}
            onAudioSettingsChange={handleAudioSettingsChange}
            defaultDuration={durationMinutes}
            onDefaultDurationChange={setDurationMinutes}
            defaultModel={reasoningModel}
            onDefaultModelChange={setReasoningModel}
            activeSource={extractedSource}
            drivePanelProps={{
              driveUserEmail,
              hasDriveToken,
              isAuthenticatingDrive,
              driveAuthError,
              driveSettings,
              onDriveSettingsChange: handleDriveSettingsChange,
              onConnectOrSwitchDrive: handleConnectOrSwitchDrive,
              onDisconnectDrive: handleDisconnectDrive,
              onOpenFolderPicker: () => void handleOpenFolderPicker(),
              onVerifyFolderPath: () => void handleVerifyFolderPath(),
              isVerifyingFolder,
              verifiedFolderInfo,
              folderVerifyError,
              url,
              kandaNumber,
              sargaNumber,
              extractionMode,
              automationState,
              lastUploadedRecord,
            }}
          />
        )}
      </main>

      <DriveOverwriteModal
        isOpen={Boolean(pendingDriveOverwrite)}
        folder={pendingDriveOverwrite?.folder ?? null}
        existingFiles={pendingDriveOverwrite?.existingFiles ?? []}
        pendingNames={pendingDriveOverwrite?.pendingNames ?? null}
        defaultBehavior={driveSettings.conflictBehavior}
        isSubmitting={isResolvingOverwrite}
        onConfirmOverwrite={async () => {
          if (!pendingDriveOverwrite) return;
          const pending = pendingDriveOverwrite;
          setIsResolvingOverwrite(true);
          try {
            await uploadCompleteAudioToDrive(
              pending.audioItem,
              pending.sourceForNaming,
              'overwrite',
              {
                srtContent: pending.srtContent,
                audioFilename: pending.audioFilename,
                audioBlob: pending.audioBlob,
                imageFilename: pending.imageFilename,
                imageBlob: pending.imageBlob,
              }
            );
            setPendingDriveOverwrite(null);
          } finally {
            setIsResolvingOverwrite(false);
          }
        }}
        onSaveAsNewCopy={async () => {
          if (!pendingDriveOverwrite) return;
          const pending = pendingDriveOverwrite;
          setIsResolvingOverwrite(true);
          try {
            await uploadCompleteAudioToDrive(
              pending.audioItem,
              pending.sourceForNaming,
              'keep_both',
              {
                srtContent: pending.srtContent,
                audioFilename: pending.audioFilename,
                audioBlob: pending.audioBlob,
                imageFilename: pending.imageFilename,
                imageBlob: pending.imageBlob,
              }
            );
            setPendingDriveOverwrite(null);
          } finally {
            setIsResolvingOverwrite(false);
          }
        }}
        onCancel={() => {
          setPendingDriveOverwrite(null);
          setAutomationState({
            stage: 'idle',
            message: '',
          });
        }}
      />

      <DriveFolderPickerModal
        isOpen={showFolderPickerModal}
        accountEmail={driveUserEmail}
        onClose={() => setShowFolderPickerModal(false)}
        onSelectFolder={({ folderId, folderName, organizeByKandaSarga }) => {
          const nextFolderPath = formatSelectedDriveFolderValue({
            folderId,
            organizeByKandaSarga,
          });
          handleDriveSettingsChange({
            ...driveSettings,
            folderPath: nextFolderPath,
            selectedFolderName: folderName,
          });
          void handleVerifyFolderPath(nextFolderPath);
        }}
        onAuthLost={(message) => {
          setHasDriveToken(false);
          setDriveAuthError(message);
        }}
      />

      {/* In-App Manual Image Upload Prompt Right After Audio + SRT Push */}
      {pendingManualImagePrompt && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setPendingManualImagePrompt(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md rounded-2xl border border-purple-500/40 bg-[#0C0C12] p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#F5F5FA]">
                <ImageIcon className="h-4 w-4 text-purple-400" />
                <span>Audio &amp; SRT Uploaded — Upload Scene Image</span>
              </div>
              <p className="text-xs text-[#9494B0]">
                Saved <code className="text-purple-300">.wav</code> &amp; <code className="text-purple-300">.srt</code> inside{' '}
                <code className="text-[#E2E2F0]">{pendingManualImagePrompt.folderPath}</code>. Choose an image below to send it directly to Drive &amp; start rendering automatically.
              </p>
            </div>

            <label className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-purple-500/45 bg-[#050507] px-4 py-5 text-xs text-[#C8C8E0] hover:border-purple-400 cursor-pointer">
              <UploadCloud className="h-5 w-5 text-purple-400" />
              <span>
                {manualModalImageDataUrl ? 'Change Selected Image' : 'Click to Select Scene Image (.png, .jpg, .webp)'}
              </span>
              <input
                type="file"
                accept="image/*"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setManualModalImageError(null);
                  const reader = new FileReader();
                  reader.onload = () => {
                    if (typeof reader.result === 'string') {
                      setManualModalImageDataUrl(reader.result);
                      setManualModalImageMime(file.type || 'image/png');
                    }
                  };
                  reader.readAsDataURL(file);
                }}
              />
            </label>

            {manualModalImageDataUrl && (
              <img
                src={manualModalImageDataUrl}
                alt="Selected manual scene preview"
                className="w-full h-36 rounded-lg object-cover border border-purple-500/30"
              />
            )}

            {manualModalImageError && (
              <p className="text-xs text-rose-300">{manualModalImageError}</p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              {pendingManualImagePrompt.folderWebViewLink ? (
                <a
                  href={pendingManualImagePrompt.folderWebViewLink}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs text-purple-300 hover:underline"
                >
                  Open Drive Folder ↗
                </a>
              ) : (
                <span />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPendingManualImagePrompt(null)}
                  className="rounded-lg border border-[#242438] bg-[#13131C] px-3 py-2 text-xs text-[#C4C4DC] hover:text-white cursor-pointer"
                >
                  Upload Later
                </button>
                <button
                  type="button"
                  disabled={!manualModalImageDataUrl || uploadingManualModalImage}
                  onClick={async () => {
                    if (!manualModalImageDataUrl || !pendingManualImagePrompt) return;
                    const token = studioDriveToken || getCachedDriveAccessToken();
                    if (!token) {
                      setManualModalImageError('Google Drive session expired. Reconnect Drive first.');
                      return;
                    }
                    setUploadingManualModalImage(true);
                    setManualModalImageError(null);
                    try {
                      const resBlob = await fetch(manualModalImageDataUrl);
                      const blob = await resBlob.blob();
                      const ext = manualModalImageMime.includes('jpeg') || manualModalImageMime.includes('jpg')
                        ? 'jpg'
                        : manualModalImageMime.includes('webp')
                        ? 'webp'
                        : 'png';
                      const imgName = `${pendingManualImagePrompt.baseName}.${ext}`;
                      const uploaded = await uploadBlobToDriveResumable({
                        accessToken: token,
                        folderId: pendingManualImagePrompt.folderId,
                        filename: imgName,
                        mimeType: manualModalImageMime,
                        blob,
                      });
                      await fetch('/api/monitor/scan', {
                        method: 'POST',
                        headers: { Authorization: `Bearer ${token}` },
                      }).catch(() => {});
                      setAutomationState({
                        stage: 'completed',
                        message: `Uploaded ${imgName} into Drive INCOMING/ — FFmpeg video rendering started!`,
                        detail: imgName,
                        uploadProgressPct: 100,
                      });
                      setIncomingImageDataUrl(manualModalImageDataUrl);
                      setIncomingPushMessage(
                        `Uploaded ${uploaded.name} into Drive ${pendingManualImagePrompt.folderPath}/ — Video rendering triggered automatically!`
                      );
                      setPendingManualImagePrompt(null);
                    } catch (err) {
                      setManualModalImageError(
                        err instanceof Error ? err.message : 'Failed uploading image to Drive.'
                      );
                    } finally {
                      setUploadingManualModalImage(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-4 py-2 text-xs font-semibold text-white hover:bg-purple-500 disabled:opacity-45 cursor-pointer"
                >
                  {uploadingManualModalImage ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Uploading...</span>
                    </>
                  ) : (
                    <span>Upload Image &amp; Start Render</span>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <footer className="border-t border-[#1F1F2E] bg-[#08080D] py-4 px-6 text-center text-xs text-[#64748B]">
        Srimad Valmiki Ramayana – Telugu Script &amp; Narration Studio · Authoritative Sanskrit Source:{' '}
        <a
          href="https://heritage.iitk.ac.in/VRAM/"
          target="_blank"
          rel="noopener noreferrer"
          className="text-purple-300 hover:underline"
        >
          heritage.iitk.ac.in/VRAM/
        </a>
      </footer>
    </div>
  );
}
