
import React, { useState, useEffect, useRef } from 'react';
import {
  ListingMode,
  CopyStyle,
  PropertyData,
  TerminologyItem,
  SavedListing,
  HashtagSet,
  SuitableAudience
} from './types';
import {
  INITIAL_PROPERTY_DATA,
  DEFAULT_TERMINOLOGY,
  DEFAULT_HASHTAGS
} from './constants';
import { generateListingText, extractPropertyData, rewriteListingText, translateListingText, generateHooks, TranslateLang } from './services/geminiService';
import {
  Building2,
  Sparkles,
  Copy,
  RefreshCcw,
  CheckCircle2,
  Bot,
  ScanSearch,
  Loader2,
  X,
  Wand2,
  SendHorizontal,
  Undo2,
  Redo2,
  Settings,
  BookmarkPlus,
  BookmarkCheck,
  Trash2,
  ArrowRight,
  SlidersHorizontal,
  Users,
  Lightbulb,
  CheckCircle,
  AlertTriangle,
  ImagePlus
} from 'lucide-react';

interface UploadedFile {
  id: string;
  file: File;
  previewUrl: string;
  base64: string;
  mimeType: string;
}

// --- localStorage helpers (持久化：避免重整後資料遺失) ---
const LS_KEYS = {
  terminology: 're_terminology',
  hashtags: 're_hashtags',
  saved: 're_saved_listings',
  suitableAudiences: 're_suitable_audiences',
};
const loadLS = <T,>(key: string, fallback: T): T => {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
};

const withTimeout = <T,>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> =>
  Promise.race([
    promise,
    new Promise<T>((_, reject) => window.setTimeout(() => reject(new Error(message)), timeoutMs)),
  ]);

// 多版本生成：每版的差異化方向
const VARIATION_HINTS = [
  "Lead with lifestyle, mood and atmosphere; warm and emotive tone.",
  "Lead with hard specs and value — price, size, transport convenience; efficient, persuasive tone.",
  "Lead with the neighbourhood and location appeal; friendly, local insider tone.",
];

const SUITABLE_AUDIENCE_OPTIONS: SuitableAudience[] = ['海外審查', '社會人', '留學生', '打工度假'];

const QUICK_REWRITE_ACTIONS = [
  {
    label: '再精簡一點',
    description: '刪除重複形容與次要內容',
    instruction: '把全文再精簡一些。刪除重複形容、空泛介紹與次要設備，只保留價格、交通、格局面積、日期、6至10項關鍵設備、適合族群及完整聯絡尾段。維持原本版型，輸出繁體中文。',
    maxBodyChars: 520,
  },
  {
    label: '更自然好讀',
    description: '修掉官腔和明顯 AI 味',
    instruction: '將可修改的敘述改成自然、直接的台灣繁體中文，刪除官腔、重複轉折與空泛讚美。不要改變版型、物件事實、適合族群及聯絡尾段。',
  },
  {
    label: '更有吸引力',
    description: '重排已確認的主要賣點',
    instruction: '只使用原文已有事實，加強標題後的閱讀節奏與賣點順序，先呈現最有決策價值的交通、價格或設備。不可製造稀缺感、保證或新增物件資訊。',
  },
  {
    label: '專業穩重',
    description: '降低推銷感與多餘 emoji',
    instruction: '改成清楚、專業、穩重的台灣繁體中文。降低推銷語氣、驚嘆號與非必要 emoji，但保留版型中的功能性圖示、所有事實、適合族群及聯絡尾段。',
  },
];

const SECTION_REWRITE_ACTIONS = [
  { label: '修改開場', description: '只調整開場敘述', instruction: '只修改標題之後、物件資料之前的開場敘述，使其簡短自然；若原文沒有開場敘述就不要新增。其他區塊逐字保留。' },
  { label: '整理重點設備', description: '保留 6–10 項實用設備', instruction: '只整理「重點設備／房屋亮點」區塊。從原文已有設備中保留6至10項最實用的條件，優先電梯、宅配箱、免費網路、腳踏車停車場、敷地內垃圾場、門禁自動鎖、螢幕對講機、獨立洗臉台、浴室乾燥及室內洗衣機位；不要新增設備。其他區塊逐字保留。' },
  { label: '修改結尾', description: '只調整物件推薦文字', instruction: '只修改物件推薦或生活情境的結尾敘述，保持簡短自然。個人介紹、適合族群、聯絡方式、Facebook提醒及Hashtag必須逐字保留。' },
];

interface PrePublishIssue {
  level: 'pass' | 'warn' | 'error';
  message: string;
}

// 生成前的本機防呆：以只有買賣／租賃才會出現的欄位與價格單位交叉檢查。
// 無明確證據時保留使用者目前選擇，不用單一模糊欄位擅自切換。
const inferListingMode = (data: PropertyData, currentMode: ListingMode): ListingMode => {
  let saleScore = 0;
  let rentalScore = 0;
  const price = data.price.replace(/[,，\s]/g, '');

  if (data.repairFund.trim()) saleScore += 4;
  if (/萬円|万円|億円|售價|販売価格|売買/.test(price)) saleScore += 5;
  const numericPrice = Number(price.replace(/[^\d.]/g, ''));
  if (Number.isFinite(numericPrice) && numericPrice >= 1000000) saleScore += 3;

  if (data.keyMoney.trim()) rentalScore += 3;
  if (data.deposit.trim()) rentalScore += 3;
  if (/月額|每月|租金|賃料|家賃/.test(price)) rentalScore += 5;

  if (saleScore >= rentalScore + 3) return ListingMode.SALE;
  if (rentalScore >= saleScore + 3) return ListingMode.RENTAL;
  return currentMode;
};

// 發文前校對：本機純文字檢查，不呼叫 AI（markdown 符號 / emoji 密度 / 文中找不到來源的數字）
const runPrePublishCheck = (text: string, data: PropertyData, mode: ListingMode, style: CopyStyle): PrePublishIssue[] => {
  const issues: PrePublishIssue[] = [];
  // 簡約文青型本來就不使用 emoji，emoji 相關檢查不適用。
  const skipEmojiCheck = style === CopyStyle.MINIMAL;

  if (mode === ListingMode.SALE && /租金|賃料|敷金|押金|禮金/.test(text)) {
    issues.push({ level: 'error', message: '目前是買賣物件，但文案出現租金／押金／禮金等租賃用語，請確認文案類型。' });
  }
  if (mode === ListingMode.RENTAL && /售價|販売価格|修繕積立金|買賣公寓/.test(text)) {
    issues.push({ level: 'error', message: '目前是租賃物件，但文案出現售價／修繕積立金等買賣用語，請確認文案類型。' });
  }

  const normalizedText = text.replace(/[,，\s]/g, '');
  const missingCore = [
    { label: '價格', value: data.price },
    { label: '車站', value: data.station },
    { label: '格局', value: data.layout },
  ].filter(item => item.value.trim() && !normalizedText.includes(item.value.replace(/[,，\s]/g, '')));
  if (missingCore.length > 0) {
    issues.push({ level: 'warn', message: `文案可能遺漏核心資訊：${missingCore.map(item => item.label).join('、')}。` });
  }

  const mdMatches = text.match(/(\*\*|\*|__|#{1,6}\s)/g);
  if (mdMatches && mdMatches.length > 0) {
    issues.push({ level: 'error', message: `偵測到 ${mdMatches.length} 處 markdown 符號（*、#等），Facebook 不會渲染，建議移除。` });
  }

  const emojiMatches = text.match(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu) || [];
  if (skipEmojiCheck) {
    if (emojiMatches.length > 0) {
      issues.push({ level: 'warn', message: `簡約文青型不應出現 emoji，但文中偵測到 ${emojiMatches.length} 個，請移除。` });
    }
  } else {
    const lineCount = text.split('\n').filter(l => l.trim()).length || 1;
    const density = emojiMatches.length / lineCount;
    if (density > 1.5) {
      issues.push({ level: 'warn', message: `emoji 密度偏高（平均每行 ${density.toFixed(1)} 個），閱讀起來可能太花，可考慮精簡。` });
    } else if (emojiMatches.length === 0) {
      issues.push({ level: 'warn', message: '完全沒有使用 emoji，貼文視覺上可能顯得單調。' });
    }
  }

  const dataNumbers = new Set(
    Object.values(data).flatMap(v => String(v).match(/\d+/g) || [])
  );
  const factualText = text
    .split('\n')
    .filter(line => !/(?:line|wechat|微信|聯絡|联系)\s*[:：]/i.test(line) && !line.trim().startsWith('#'))
    .join('\n');
  const textNumbers = [...new Set(factualText.match(/\d{3,}/g) || [])];
  const unknownNumbers = textNumbers.filter(n => !dataNumbers.has(n));
  if (unknownNumbers.length > 0) {
    issues.push({ level: 'warn', message: `文中出現原始資料找不到對應的數字：${unknownNumbers.join('、')}，請確認是否為 AI 誤植或編造。` });
  }

  if (issues.length === 0) {
    issues.push({ level: 'pass', message: '檢查通過，沒有發現明顯問題。' });
  }
  return issues;
};

type LanguageVersion = 'ZH' | TranslateLang;

const App = () => {
  // --- Core State ---
  const [mode, setMode] = useState<ListingMode>(ListingMode.RENTAL);
  const [copyStyle, setCopyStyle] = useState<CopyStyle>(CopyStyle.CLASSIC);
  const [propertyData, setPropertyData] = useState<PropertyData>(INITIAL_PROPERTY_DATA);

  // Smart Import State
  const [uploadedFiles, setUploadedFiles] = useState<UploadedFile[]>([]);
  const [supplementaryText, setSupplementaryText] = useState("");
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [modeDetectionNotice, setModeDetectionNotice] = useState<string>('');

  // Generation State
  const [generatedText, setGeneratedText] = useState<string>("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isRewriting, setIsRewriting] = useState(false);
  const [customRewritePrompt, setCustomRewritePrompt] = useState("");
  const rewriteInputRef = useRef<HTMLTextAreaElement>(null);
  const [isTranslating, setIsTranslating] = useState<TranslateLang | null>(null);
  const [translatedVersions, setTranslatedVersions] = useState<Partial<Record<TranslateLang, string>>>({});
  const [activeLanguage, setActiveLanguage] = useState<LanguageVersion>('ZH');
  const [generateCount, setGenerateCount] = useState<number>(1);
  const [variants, setVariants] = useState<string[]>([]);
  const [suitableAudiences, setSuitableAudiences] = useState<SuitableAudience[]>(
    () => loadLS<SuitableAudience[]>(LS_KEYS.suitableAudiences, [])
  );

  // 文章調整 State
  const [showCoach, setShowCoach] = useState(false);
  const [hookOptions, setHookOptions] = useState<string[]>([]);
  const [isGeneratingHooks, setIsGeneratingHooks] = useState(false);
  const [checkResults, setCheckResults] = useState<PrePublishIssue[] | null>(null);

  // History State
  const [textHistory, setTextHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);

  // Settings State (持久化)
  const [terminology, setTerminology] = useState<TerminologyItem[]>(() => loadLS(LS_KEYS.terminology, DEFAULT_TERMINOLOGY));
  const [hashtags, setHashtags] = useState<HashtagSet>(() => loadLS(LS_KEYS.hashtags, DEFAULT_HASHTAGS));
  const [showSettings, setShowSettings] = useState(true);

  // Saved Listings State (持久化)
  const [savedListings, setSavedListings] = useState<SavedListing[]>(() => loadLS(LS_KEYS.saved, []));

  // --- Persistence: 任一改動即寫入 localStorage ---
  useEffect(() => { localStorage.setItem(LS_KEYS.terminology, JSON.stringify(terminology)); }, [terminology]);
  useEffect(() => { localStorage.setItem(LS_KEYS.hashtags, JSON.stringify(hashtags)); }, [hashtags]);
  useEffect(() => { localStorage.setItem(LS_KEYS.saved, JSON.stringify(savedListings)); }, [savedListings]);
  useEffect(() => { localStorage.setItem(LS_KEYS.suitableAudiences, JSON.stringify(suitableAudiences)); }, [suitableAudiences]);

  // AI 改文輸入框：打字時自動長高，上限 200px 後內部捲動；清空（送出後）自動縮回單行
  useEffect(() => {
    const el = rewriteInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [customRewritePrompt]);

  // --- Helpers ---
  const fileToBase64 = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = () => {
        const result = reader.result as string;
        const base64 = result.split(',')[1];
        resolve(base64);
      };
      reader.onerror = error => reject(error);
    });
  };

  // --- History Management ---
  const updateCurrentHistory = (text: string) => {
    setGeneratedText(text);
    setHookOptions([]);
    setCheckResults(null);
    setTranslatedVersions({});
    setActiveLanguage('ZH');
    if (historyIndex >= 0) {
      const newHistory = [...textHistory];
      newHistory[historyIndex] = text;
      setTextHistory(newHistory);
    }
  };

  const pushToHistory = (text: string, reset: boolean = false) => {
    setGeneratedText(text);
    setCheckResults(null);
    setTranslatedVersions({});
    setActiveLanguage('ZH');
    if (reset) {
      setTextHistory([text]);
      setHistoryIndex(0);
    } else {
      const newHistory = textHistory.slice(0, historyIndex + 1);
      newHistory.push(text);
      setTextHistory(newHistory);
      setHistoryIndex(newHistory.length - 1);
    }
  };

  const handleUndo = () => {
    if (historyIndex > 0) {
      const newIndex = historyIndex - 1;
      setHistoryIndex(newIndex);
      setGeneratedText(textHistory[newIndex]);
      setHookOptions([]);
      setCheckResults(null);
      setTranslatedVersions({});
      setActiveLanguage('ZH');
    }
  };

  const handleRedo = () => {
    if (historyIndex < textHistory.length - 1) {
      const newIndex = historyIndex + 1;
      setHistoryIndex(newIndex);
      setGeneratedText(textHistory[newIndex]);
      setHookOptions([]);
      setCheckResults(null);
      setTranslatedVersions({});
      setActiveLanguage('ZH');
    }
  };

  // --- Terminology Management ---
  const updateTerminology = (id: string, field: 'japanese' | 'taiwanese', value: string) => {
    setTerminology(prev => prev.map(t => t.id === id ? { ...t, [field]: value } : t));
  };

  const removeTerminology = (id: string) => {
    setTerminology(prev => prev.filter(t => t.id !== id));
  };

  const addTerminology = () => {
    const newItem: TerminologyItem = {
      id: Math.random().toString(36).substring(7),
      japanese: '',
      taiwanese: ''
    };
    setTerminology(prev => [...prev, newItem]);
  };

  const resetTerminology = () => {
    setTerminology(DEFAULT_TERMINOLOGY);
  };

  // --- Saved Listings Management ---
  const saveCurrentListing = () => {
    if (!generatedText) return;
    const textToSave = activeLanguage === 'ZH' ? generatedText : translatedVersions[activeLanguage] || generatedText;
    const firstLine = textToSave.split('\n').find(l => l.trim()) || '未命名';
    const newListing: SavedListing = {
      id: Math.random().toString(36).substring(7),
      title: firstLine.substring(0, 40),
      text: textToSave,
      mode
    };
    setSavedListings(prev => [newListing, ...prev]);
  };

  const loadSavedListing = (listing: SavedListing) => {
    setMode(listing.mode);
    pushToHistory(listing.text, true);
  };

  const deleteSavedListing = (id: string) => {
    setSavedListings(prev => prev.filter(l => l.id !== id));
  };

  // --- Handlers: Smart Import ---
  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;
    const newFiles: UploadedFile[] = [];
    const maxFiles = 5;
    const currentCount = uploadedFiles.length;
    const filesArray = Array.from(e.target.files).slice(0, maxFiles - currentCount) as File[];
    for (const file of filesArray) {
      const base64 = await fileToBase64(file);
      newFiles.push({
        id: Math.random().toString(36).substring(7),
        file,
        previewUrl: URL.createObjectURL(file),
        base64,
        mimeType: file.type
      });
    }
    setUploadedFiles(prev => [...prev, ...newFiles]);
  };

  const removeFile = (id: string) => {
    setUploadedFiles(prev => prev.filter(f => f.id !== id));
  };

  const handleAnalyze = async () => {
    if (uploadedFiles.length === 0 && !supplementaryText) {
      alert("請上傳檔案或輸入文字以進行分析。");
      return;
    }
    setIsAnalyzing(true);
    try {
      const parts = uploadedFiles.map(f => ({ mimeType: f.mimeType, data: f.base64 }));
      const { data: extractedData, detectedMode } = await extractPropertyData(parts, supplementaryText, terminology);
      const nextData = { ...propertyData };
      (Object.keys(extractedData) as Array<keyof PropertyData>).forEach(key => {
        if (extractedData[key]) nextData[key] = extractedData[key]!;
      });
      const resolvedMode = inferListingMode(nextData, detectedMode || mode);
      setPropertyData(nextData);
      setMode(resolvedMode);
      setModeDetectionNotice(`已自動判斷為「${resolvedMode === ListingMode.SALE ? '買賣' : '租賃'}」物件`);
    } catch (error) {
      console.error("Analysis failed", error);
      alert("無法分析檔案，請重試。");
    } finally {
      setIsAnalyzing(false);
    }
  };

  // --- Handlers: Generation & Rewrite ---
  const handleGenerateText = async () => {
    setIsGenerating(true);
    setVariants([]);
    setTranslatedVersions({});
    setActiveLanguage('ZH');
    const resolvedMode = inferListingMode(propertyData, mode);
    if (resolvedMode !== mode) {
      setMode(resolvedMode);
      setModeDetectionNotice(`生成前已修正為「${resolvedMode === ListingMode.SALE ? '買賣' : '租賃'}」物件`);
    }
    try {
      const imageParts = uploadedFiles.map(f => ({ mimeType: f.mimeType, data: f.base64 }));
      const audiencesForGeneration = resolvedMode === ListingMode.RENTAL ? suitableAudiences : [];
      if (generateCount > 1) {
        const results = await withTimeout(
          Promise.all(
            Array.from({ length: generateCount }, (_, i) =>
              generateListingText(propertyData, resolvedMode, terminology, hashtags, copyStyle, imageParts, VARIATION_HINTS[i] || "", audiencesForGeneration)
            )
          ),
          90_000,
          '文案生成逾時'
        );
        setVariants(results);
      } else {
        const text = await withTimeout(
          generateListingText(propertyData, resolvedMode, terminology, hashtags, copyStyle, imageParts, "", audiencesForGeneration),
          90_000,
          '文案生成逾時'
        );
        pushToHistory(text, true);
      }
    } catch (error) {
      console.error('Generation failed', error);
      alert('文案生成失敗，原有內容沒有被修改，請稍後重試。');
    } finally {
      setIsGenerating(false);
    }
  };

  const selectVariant = (text: string) => {
    setVariants([]);
    pushToHistory(text, true);
  };

  const handleRewrite = async (instruction: string, maxBodyChars?: number) => {
    if (!generatedText || !instruction.trim()) return;
    setIsRewriting(true);
    setHookOptions([]);
    setCheckResults(null);
    try {
      const imageParts = uploadedFiles.map(f => ({ mimeType: f.mimeType, data: f.base64 }));
      // 簡約文青型沒有 emoji 版的適合族群區塊，改寫時不要再插入。
      const isMinimalStyle = copyStyle === CopyStyle.MINIMAL;
      const audiencesForRewrite = mode === ListingMode.RENTAL && !isMinimalStyle ? suitableAudiences : [];
      const finalInstruction = isMinimalStyle
        ? `${instruction}\n維持簡約文青型版型：不要加入任何 emoji、hashtag 或聯絡資訊，第一行保持以「｜」開頭的 Hook，分隔線維持「────────────」。`
        : instruction;
      const newText = await withTimeout(
        rewriteListingText(generatedText, finalInstruction, terminology, imageParts, maxBodyChars, audiencesForRewrite),
        60_000,
        '修改逾時'
      );
      pushToHistory(newText, false);
      setCustomRewritePrompt("");
    } catch (error) {
      console.error('Rewrite failed', error);
      alert('修改失敗，原文已完整保留，請稍後重試。');
    } finally {
      setIsRewriting(false);
    }
  };

  const handleTranslate = async (lang: TranslateLang) => {
    if (!generatedText) return;
    setIsTranslating(lang);
    setIsRewriting(true);
    setHookOptions([]);
    setCheckResults(null);
    try {
      const newText = await withTimeout(translateListingText(generatedText, lang), 60_000, '翻譯逾時');
      setTranslatedVersions(prev => ({ ...prev, [lang]: newText }));
      setActiveLanguage(lang);
    } catch (error) {
      console.error('Translation failed', error);
      alert('翻譯失敗，原文已完整保留，請稍後重試。');
    } finally {
      setIsRewriting(false);
      setIsTranslating(null);
    }
  };

  // --- 文章調整 Handlers ---

  const handleGenerateHooks = async () => {
    if (!generatedText || isGeneratingHooks || isRewriting) return;
    setIsGeneratingHooks(true);
    setHookOptions([]);
    try {
      const imageParts = uploadedFiles.map(f => ({ mimeType: f.mimeType, data: f.base64 }));
      const audiencesForTitle = mode === ListingMode.RENTAL && copyStyle !== CopyStyle.MINIMAL ? suitableAudiences : [];
      const hooks = await withTimeout(generateHooks(propertyData, mode, imageParts, generatedText, audiencesForTitle, copyStyle), 60_000, '標題產生逾時');
      setHookOptions(hooks);
      if (hooks.length === 0) alert('目前無法產生標題，請稍後重試。');
    } finally {
      setIsGeneratingHooks(false);
    }
  };

  const applyHook = (hook: string) => {
    if (!generatedText) return;
    let cleanHook = hook.trim();
    if (copyStyle === CopyStyle.MINIMAL && !cleanHook.startsWith('｜')) {
      cleanHook = `｜${cleanHook.replace(/^[|｜]\s*/, '')}`;
    }
    if (mode === ListingMode.RENTAL && copyStyle !== CopyStyle.MINIMAL && cleanHook.startsWith('【') && suitableAudiences.length > 0) {
      const eligibilityAudiences = suitableAudiences.filter(audience => audience !== '社會人');
      const suffix = eligibilityAudiences.length > 0 ? `${eligibilityAudiences.join(' ')}OK` : '社會人推薦';
      cleanHook = cleanHook.replace(/^【([^\n】]+)】/, (_, title: string) => {
        const baseTitle = title.replace(/\s+(?:(?:(?:海外審查|留學生|打工度假)\s*)+OK|社會人推薦)$/, '').trim();
        return `【${baseTitle} ${suffix}】`;
      });
    }
    const lines = generatedText.split('\n');
    const titleIndex = lines.findIndex(line => line.trim());
    if (titleIndex < 0) return;
    lines[titleIndex] = cleanHook;
    pushToHistory(lines.join('\n'), false);
    setHookOptions([]);
  };

  const handlePrePublishCheck = () => {
    setCheckResults(runPrePublishCheck(generatedText, propertyData, mode, copyStyle));
  };

  const copyToClipboard = () => {
    const currentText = activeLanguage === 'ZH' ? generatedText : translatedVersions[activeLanguage] || generatedText;
    navigator.clipboard.writeText(currentText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleInputChange = (field: keyof PropertyData, value: string) => {
    setPropertyData(prev => ({ ...prev, [field]: value }));
  };

  const isRental = mode === ListingMode.RENTAL;
  const accentColor = isRental ? '#5856d6' : '#ff2d55';
  const styleOptions: { v: CopyStyle; label: string }[] = isRental
    ? [
        { v: CopyStyle.CLASSIC, label: '經典條列式' },
        { v: CopyStyle.EDITORIAL, label: '編輯雜誌風 ✨' },
        { v: CopyStyle.SHORT, label: 'Threads 短文雜誌風' },
        { v: CopyStyle.MINIMAL, label: '簡約文青型' },
      ]
    : [
        { v: CopyStyle.CLASSIC, label: '經典條列式' },
        { v: CopyStyle.EDITORIAL, label: '編輯雜誌風 ✨' },
        { v: CopyStyle.SHORT, label: 'Threads 短文雜誌風' },
        { v: CopyStyle.MINIMAL, label: '簡約文青型' },
      ];
  const activeText = activeLanguage === 'ZH' ? generatedText : translatedVersions[activeLanguage] || '';
  const updateActiveText = (text: string) => {
    if (activeLanguage === 'ZH') updateCurrentHistory(text);
    else setTranslatedVersions(prev => ({ ...prev, [activeLanguage]: text }));
  };

  return (
    <div className="h-screen flex flex-col overflow-hidden">
      {/* ===== HEADER ===== */}
      <header className="h-16 border-b border-white/40 bg-white/30 backdrop-blur-md flex items-center justify-between px-4 sm:px-6 z-50 flex-shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500 to-purple-600 shadow-md flex items-center justify-center text-white">
            <Bot className="w-[18px] h-[18px]" />
          </div>
          <h1 className="font-semibold text-[15px] tracking-wide hidden sm:block">日本不動產文案生成器</h1>
        </div>

        {/* Mode Switcher — Segmented Control */}
        <div className="segment-control w-40">
          <div
            className="segment-indicator"
            style={{ transform: isRental ? 'translateX(0)' : 'translateX(100%)' }}
          ></div>
          <button
            className={`segment-btn w-1/2 text-center ${isRental ? 'active' : ''}`}
            onClick={() => { setMode(ListingMode.RENTAL); setModeDetectionNotice(''); setPropertyData(INITIAL_PROPERTY_DATA); setVariants([]); }}
          >
            租賃
          </button>
          <button
            className={`segment-btn w-1/2 text-center ${!isRental ? 'active' : ''}`}
            onClick={() => { setMode(ListingMode.SALE); setModeDetectionNotice(''); setPropertyData(INITIAL_PROPERTY_DATA); setVariants([]); }}
          >
            買賣
          </button>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={() => setShowSettings(s => !s)}
            className={`w-8 h-8 rounded-full flex items-center justify-center transition ${showSettings ? 'bg-black/5 text-gray-700' : 'hover:bg-black/5 text-gray-500'}`}
            title="台灣用語 & Hashtag 設定"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* ===== MAIN ===== */}
      <main className="flex-1 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden max-w-[1400px] w-full mx-auto px-4 py-6 gap-6">

        {/* ===== LEFT COLUMN — 輸入 ===== */}
        <section className="w-full lg:w-[55%] lg:h-full lg:overflow-y-auto no-scrollbar lg:pb-20 lg:pr-2">
          <div className="space-y-6">

            {/* Card 1: 智慧圖紙掃描 */}
            <div className="glass-panel p-6">
              <div className="flex items-center gap-2 mb-2">
                <ScanSearch className="w-[18px] h-[18px]" style={{ color: '#007aff' }} />
                <h2 className="text-[15px] font-semibold">智慧圖紙掃描</h2>
                {modeDetectionNotice && (
                  <span className={`ml-auto text-[10px] font-semibold px-2 py-1 rounded-full ${isRental ? 'bg-indigo-50 text-indigo-600' : 'bg-rose-50 text-rose-600'}`}>
                    {modeDetectionNotice}
                  </span>
                )}
              </div>
              <p className="text-xs text-[#86868b] mb-4">AI 會自動識別並將術語轉化為「台灣慣用說法」與「多車站資訊」。</p>

              <div className="flex flex-wrap gap-3 mb-4">
                {uploadedFiles.map((file) => (
                  <div key={file.id} className="w-24 h-24 rounded-xl overflow-hidden border border-gray-200 shadow-sm relative group bg-white">
                    {file.mimeType.startsWith('image/') ? (
                      <img src={file.previewUrl} alt={file.file.name} className="w-full h-full object-cover" />
                    ) : (
                      // PDF：用瀏覽器原生 PDF 檢視器渲染第一頁當縮圖（pointer-events-none 讓 hover 刪除鈕可點）
                      <embed
                        src={`${file.previewUrl}#toolbar=0&navpanel=0&scrollbar=0&view=FitH`}
                        type="application/pdf"
                        className="w-full h-full pointer-events-none bg-gray-50"
                      />
                    )}
                    {/* 檔名標籤：讓使用者知道這張縮圖是哪個檔案 */}
                    <div className="absolute bottom-0 inset-x-0 bg-black/55 text-white text-[9px] leading-tight px-1.5 py-1 truncate pointer-events-none">
                      {file.file.name}
                    </div>
                    <button
                      onClick={() => removeFile(file.id)}
                      className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity text-white z-10"
                      title="移除"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ))}
                {uploadedFiles.length < 5 && (
                  <label className="w-24 h-24 upload-zone flex flex-col items-center justify-center text-[#86868b] hover:text-blue-500 hover:border-blue-300 transition cursor-pointer relative">
                    <ImagePlus className="w-7 h-7" strokeWidth={1.5} />
                    <span className="text-[10px] mt-1.5 font-medium">新增圖紙</span>
                    <span className="absolute bottom-1.5 text-[9px] text-gray-400">{uploadedFiles.length}/5</span>
                    <input type="file" className="hidden" multiple accept="image/*,application/pdf" onChange={handleFileSelect} />
                  </label>
                )}
              </div>

              <textarea
                placeholder="補充說明 (例如：物件名稱、裝潢細節)..."
                value={supplementaryText}
                onChange={(e) => setSupplementaryText(e.target.value)}
                className="apple-input resize-none h-20 text-[13px]"
              />

              <button
                onClick={handleAnalyze}
                disabled={isAnalyzing || (uploadedFiles.length === 0 && !supplementaryText)}
                className="mt-4 w-full bg-blue-50 hover:bg-blue-100 text-blue-600 py-2.5 rounded-xl text-[13px] font-semibold transition flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {isAnalyzing ? <><Loader2 className="w-4 h-4 animate-spin" /> 正在提取資訊...</> : <><Sparkles className="w-4 h-4" /> 一鍵智慧擷取</>}
              </button>
            </div>

            {/* Card 2: 設定 — 台灣用語 & Hashtag */}
            {showSettings && (
              <div className="glass-panel p-6">
                <div className="flex items-center justify-between mb-5">
                  <div className="flex items-center gap-2">
                    <Settings className="w-[18px] h-[18px]" style={{ color: '#5856d6' }} />
                    <h2 className="text-[15px] font-semibold">台灣用語 & Hashtag 設定</h2>
                  </div>
                  <div className="flex gap-3">
                    <button onClick={resetTerminology} className="text-[12px] font-medium text-gray-500 hover:text-gray-700">重置</button>
                    <button onClick={addTerminology} className="text-[12px] font-medium text-blue-500 hover:text-blue-600">+ 新增欄位</button>
                  </div>
                </div>

                <div className="space-y-2 mb-6 max-h-64 overflow-y-auto no-scrollbar pr-1">
                  {terminology.map((item) => (
                    <div key={item.id} className="flex items-center gap-2 bg-white/40 p-2 rounded-lg border border-white/50">
                      <input
                        value={item.japanese}
                        onChange={(e) => updateTerminology(item.id, 'japanese', e.target.value)}
                        className="flex-1 bg-transparent border-none text-[13px] outline-none px-2 min-w-0"
                        placeholder="日文"
                      />
                      <ArrowRight className="w-3.5 h-3.5 text-[#86868b] flex-shrink-0" />
                      <input
                        value={item.taiwanese}
                        onChange={(e) => updateTerminology(item.id, 'taiwanese', e.target.value)}
                        className="flex-1 bg-transparent border-none text-[13px] outline-none px-2 min-w-0"
                        placeholder="台灣用語"
                      />
                      <button onClick={() => removeTerminology(item.id)} className="text-gray-300 hover:text-red-400 px-1 flex-shrink-0">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="space-y-3">
                  <div>
                    <label className="field-label">租賃 Hashtag</label>
                    <textarea
                      value={hashtags.rental}
                      onChange={(e) => setHashtags(prev => ({ ...prev, rental: e.target.value }))}
                      className="apple-input resize-none h-16 text-[12px]"
                    />
                  </div>
                  <div>
                    <label className="field-label">買賣 Hashtag</label>
                    <textarea
                      value={hashtags.sale}
                      onChange={(e) => setHashtags(prev => ({ ...prev, sale: e.target.value }))}
                      className="apple-input resize-none h-16 text-[12px]"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Card 3: 物件詳情 */}
            <div className="glass-panel p-6">
              <div className="flex items-center gap-2 mb-5">
                <Building2 className="w-[18px] h-[18px]" style={{ color: accentColor }} />
                <h2 className="text-[15px] font-semibold">物件詳情 · {isRental ? '租賃' : '買賣'}</h2>
              </div>

              <div className="space-y-4">
                <div>
                  <label className="field-label">物件地址</label>
                  <input type="text" value={propertyData.address} onChange={(e) => handleInputChange('address', e.target.value)} className="apple-input" placeholder="例：東京都新宿區..." />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="field-label">路線</label>
                    <input type="text" value={propertyData.line} onChange={(e) => handleInputChange('line', e.target.value)} className="apple-input" placeholder="可多條，頓號分隔" />
                  </div>
                  <div>
                    <label className="field-label">車站名稱</label>
                    <input type="text" value={propertyData.station} onChange={(e) => handleInputChange('station', e.target.value)} className="apple-input" placeholder="可多個" />
                  </div>
                  <div>
                    <label className="field-label">價格 ({isRental ? '租金' : '總價'})</label>
                    <input type="text" value={propertyData.price} onChange={(e) => handleInputChange('price', e.target.value)} className="apple-input font-medium" placeholder="例：112,000円" />
                  </div>
                  <div>
                    <label className="field-label">徒步時間 (分)</label>
                    <input type="text" value={propertyData.walkTime} onChange={(e) => handleInputChange('walkTime', e.target.value)} className="apple-input" placeholder="例：5, 14" />
                  </div>

                  {isRental ? (
                    <>
                      <div>
                        <label className="field-label">管理費 / 共益費</label>
                        <input type="text" value={propertyData.managementFee} onChange={(e) => handleInputChange('managementFee', e.target.value)} className="apple-input" placeholder="例：8,000円" />
                      </div>
                      <div>
                        <label className="field-label">禮金</label>
                        <input type="text" value={propertyData.keyMoney} onChange={(e) => handleInputChange('keyMoney', e.target.value)} className="apple-input" placeholder="例：1個月" />
                      </div>
                      <div className="col-span-2">
                        <label className="field-label">押金</label>
                        <input type="text" value={propertyData.deposit} onChange={(e) => handleInputChange('deposit', e.target.value)} className="apple-input" placeholder="例：1個月" />
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <label className="field-label">管理費</label>
                        <input type="text" value={propertyData.managementFee} onChange={(e) => handleInputChange('managementFee', e.target.value)} className="apple-input" />
                      </div>
                      <div>
                        <label className="field-label">修繕積立金</label>
                        <input type="text" value={propertyData.repairFund} onChange={(e) => handleInputChange('repairFund', e.target.value)} className="apple-input" />
                      </div>
                      <div>
                        <label className="field-label">陽台面積 (㎡)</label>
                        <input type="text" value={propertyData.balconySize} onChange={(e) => handleInputChange('balconySize', e.target.value)} className="apple-input" placeholder="例：3.64" />
                      </div>
                      <div>
                        <label className="field-label">全棟層數</label>
                        <input type="text" value={propertyData.totalFloors} onChange={(e) => handleInputChange('totalFloors', e.target.value)} className="apple-input" placeholder="例：地上7階" />
                      </div>
                      <div className="col-span-2">
                        <label className="field-label">翻新 / 裝潢日期</label>
                        <input type="text" value={propertyData.renovationDate} onChange={(e) => handleInputChange('renovationDate', e.target.value)} className="apple-input" placeholder="例：2025年11月翻新完成" />
                      </div>
                    </>
                  )}

                  <div>
                    <label className="field-label">格局</label>
                    <input type="text" value={propertyData.layout} onChange={(e) => handleInputChange('layout', e.target.value)} className="apple-input" placeholder="例：1DK" />
                  </div>
                  <div>
                    <label className="field-label">專有面積 (㎡)</label>
                    <input type="text" value={propertyData.size} onChange={(e) => handleInputChange('size', e.target.value)} className="apple-input" />
                  </div>
                  <div>
                    <label className="field-label">所在樓層</label>
                    <input type="text" value={propertyData.floor} onChange={(e) => handleInputChange('floor', e.target.value)} className="apple-input" />
                  </div>
                  <div>
                    <label className="field-label">築年月</label>
                    <input type="text" value={propertyData.age} onChange={(e) => handleInputChange('age', e.target.value)} className="apple-input" placeholder="例：2010年10月" />
                  </div>

                  <div className="col-span-2">
                    <label className="field-label">{isRental ? '入居可能日' : '引渡可能日'}</label>
                    <input type="text" value={propertyData.moveInDate} onChange={(e) => handleInputChange('moveInDate', e.target.value)} className="apple-input" placeholder={isRental ? "即入居, 2024/10/01..." : "相談, 即時, 居住中..."} />
                  </div>
                </div>

                <div>
                  <label className="field-label">特色重點 (AI 將轉化為流暢文案)</label>
                  <textarea value={propertyData.features} onChange={(e) => handleInputChange('features', e.target.value)} className="apple-input resize-none h-20 text-[13px]" placeholder="輸入特點，逗號分隔..." />
                </div>

                {isRental && (
                  <div className="rounded-xl border border-indigo-100 bg-indigo-50/55 p-4">
                    <div className="flex items-start justify-between gap-4 mb-3">
                      <div>
                        <div className="text-[13px] font-semibold text-gray-800 flex items-center gap-1.5">
                          <Users className="w-4 h-4 text-indigo-500" /> 適合族群
                        </div>
                        <p className="text-[11px] text-gray-500 mt-1">可複選；只會刊登你勾選的項目，不由 AI 自行判斷。</p>
                      </div>
                      {suitableAudiences.length > 0 && (
                        <button onClick={() => setSuitableAudiences([])} className="text-[11px] text-gray-400 hover:text-gray-700 shrink-0">清除</button>
                      )}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {SUITABLE_AUDIENCE_OPTIONS.map((audience) => {
                        const selected = suitableAudiences.includes(audience);
                        return (
                          <button
                            key={audience}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => setSuitableAudiences(prev => selected ? prev.filter(item => item !== audience) : [...prev, audience])}
                            className={`py-2 px-2 rounded-lg border text-[12px] font-medium transition flex items-center justify-center gap-1.5 ${selected ? 'bg-indigo-500 border-indigo-500 text-white shadow-sm' : 'bg-white/80 border-gray-200 text-gray-600 hover:border-indigo-300 hover:bg-white'}`}
                          >
                            <span>{selected ? '✓' : '○'}</span>{audience}
                          </button>
                        );
                      })}
                    </div>
                    {suitableAudiences.length > 0 && (
                      <div className="mt-3 pt-3 border-t border-indigo-100 text-[12px] leading-6 text-gray-600">
                        <div className="font-semibold text-gray-700">📌 適合族群</div>
                        <div>{suitableAudiences.map(item => `⭕ ${item}`).join(' ')}</div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* 文案風格 + 版本數 + 生成 */}
              <div className="mt-8 pt-6 border-t border-gray-200/50">
                <div className="flex items-center justify-between mb-4">
                  <span className="text-[13px] font-semibold text-gray-700">文案風格</span>
                  {(copyStyle === CopyStyle.EDITORIAL || copyStyle === CopyStyle.SHORT || copyStyle === CopyStyle.MINIMAL) && (
                    <span className="text-[11px] text-blue-500 flex items-center gap-1">
                      <Sparkles className="w-3 h-3" /> 會參考上傳照片描述室內
                    </span>
                  )}
                </div>
                {copyStyle === CopyStyle.MINIMAL && (
                  <p className="text-[11px] text-gray-500 leading-5 mb-3">
                    無 emoji、無 Hashtag、無聯絡資訊的簡約文青版型；第一行為「｜」開頭的 Hook，分隔線使用 ────────────。
                  </p>
                )}
                <div className="grid grid-cols-2 gap-2 mb-5">
                  {styleOptions.map((opt) => (
                    <button
                      key={opt.v}
                      onClick={() => setCopyStyle(opt.v)}
                      className={`text-[12px] py-2 rounded-lg font-medium border transition ${copyStyle === opt.v ? 'bg-blue-500 text-white border-blue-600/20 shadow-sm' : 'bg-white/60 text-gray-700 hover:bg-white border-gray-200'}`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center justify-between mb-6">
                  <span className="text-[13px] font-semibold text-gray-700">生成版本數</span>
                  <div className="segment-control w-44">
                    <div className="segment-indicator" style={{ width: 'calc(33.333% - 2px)', transform: `translateX(${generateCount - 1}00%)` }}></div>
                    {[1, 2, 3].map((n) => (
                      <button
                        key={n}
                        onClick={() => setGenerateCount(n)}
                        className={`segment-btn flex-1 text-center whitespace-nowrap ${generateCount === n ? 'active' : ''}`}
                      >
                        {n} 版
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  onClick={handleGenerateText}
                  disabled={isGenerating}
                  className="btn-primary w-full py-3.5 text-[15px]"
                >
                  {isGenerating ? <><RefreshCcw className="w-[18px] h-[18px] animate-spin" /> AI 正在生成{generateCount > 1 ? ` ${generateCount} 個版本` : '專業文案'}...</> : <><Wand2 className="w-[18px] h-[18px]" /> 生成{isRental ? '租賃' : '買賣'}社群文案{generateCount > 1 ? `（${generateCount} 版）` : ''}</>}
                </button>
              </div>
            </div>

            {/* Card 4: 已儲存文案 */}
            {savedListings.length > 0 && (
              <div className="glass-panel p-6">
                <h3 className="text-[15px] font-semibold mb-4 flex items-center gap-2">
                  <BookmarkCheck className="w-[18px] h-[18px] text-amber-500" /> 已儲存文案
                  <span className="ml-auto text-xs text-gray-400 font-normal">{savedListings.length} 筆</span>
                </h3>
                <div className="space-y-2 max-h-52 overflow-y-auto no-scrollbar">
                  {savedListings.map((listing) => (
                    <div key={listing.id} className="flex items-center gap-2 p-2.5 bg-white/40 rounded-lg border border-white/50">
                      <span className={`text-[11px] px-2 py-0.5 rounded-full font-bold shrink-0 ${listing.mode === ListingMode.RENTAL ? 'bg-indigo-100 text-indigo-700' : 'bg-rose-100 text-rose-700'}`}>
                        {listing.mode === ListingMode.RENTAL ? '租賃' : '買賣'}
                      </span>
                      <span className="text-xs text-gray-600 flex-1 truncate">{listing.title}</span>
                      <button onClick={() => loadSavedListing(listing)} className="text-xs text-blue-500 hover:text-blue-700 font-medium shrink-0">載入</button>
                      <button onClick={() => deleteSavedListing(listing.id)} className="text-gray-300 hover:text-red-400 shrink-0">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* ===== RIGHT COLUMN — 結果 ===== */}
        <section className="w-full lg:w-[45%] lg:h-full">
          <div className="glass-panel w-full lg:h-[calc(100vh-120px)] flex flex-col overflow-hidden">

            {/* Toolbar */}
            <div className="h-14 border-b border-gray-200/40 bg-white/40 flex items-center justify-between px-5 flex-shrink-0">
              <span className="text-[13px] font-semibold text-gray-800">文案結果</span>
              <div className="flex items-center gap-1">
                <button onClick={handleUndo} disabled={activeLanguage !== 'ZH' || historyIndex <= 0} className="p-2 text-gray-500 hover:text-gray-900 transition hover:bg-black/5 rounded-md disabled:opacity-30" title="復原"><Undo2 className="w-3.5 h-3.5" /></button>
                <button onClick={handleRedo} disabled={activeLanguage !== 'ZH' || historyIndex >= textHistory.length - 1} className="p-2 text-gray-500 hover:text-gray-900 transition hover:bg-black/5 rounded-md disabled:opacity-30" title="重做"><Redo2 className="w-3.5 h-3.5" /></button>
                <div className="w-px h-4 bg-gray-300 mx-2"></div>
                {generatedText && (
                  <button
                    onClick={() => setShowCoach(s => !s)}
                    className={`text-[12px] font-medium px-3 py-1.5 rounded-lg border transition flex items-center gap-1.5 ${showCoach ? 'bg-indigo-500 text-white border-indigo-600/20 shadow-sm' : 'text-gray-700 bg-white shadow-sm border-gray-200 hover:bg-indigo-50 hover:border-indigo-300'}`}
                  >
                    <SlidersHorizontal className="w-3 h-3" /> 文章調整
                  </button>
                )}
                {generatedText && (
                  <button onClick={saveCurrentListing} className="text-[12px] font-medium text-gray-700 bg-white shadow-sm border border-gray-200 px-3 py-1.5 rounded-lg hover:bg-amber-50 hover:border-amber-300 transition flex items-center gap-1.5">
                    <BookmarkPlus className="w-3 h-3 text-amber-500" /> 儲存
                  </button>
                )}
                <button onClick={copyToClipboard} className="text-[12px] font-medium text-gray-700 bg-white shadow-sm border border-gray-200 px-3 py-1.5 rounded-lg hover:bg-gray-50 transition flex items-center gap-1.5">
                  {copied ? <CheckCircle2 className="w-3 h-3 text-green-500" /> : <Copy className="w-3 h-3" />}
                  {copied ? '已複製' : '複製全文'}
                </button>
              </div>
            </div>

            {generatedText && Object.keys(translatedVersions).length > 0 && (
              <div className="px-5 py-2 border-b border-gray-200/40 bg-white/30 flex items-center gap-1.5 flex-shrink-0">
                {([
                  ['ZH', '中文版'],
                  ...(translatedVersions.JA ? [['JA', '日文版']] : []),
                  ...(translatedVersions.EN ? [['EN', '英文版']] : []),
                ] as [LanguageVersion, string][]).map(([lang, label]) => (
                  <button
                    key={lang}
                    onClick={() => setActiveLanguage(lang)}
                    className={`text-[11px] px-3 py-1.5 rounded-lg border transition ${activeLanguage === lang ? 'bg-indigo-500 border-indigo-500 text-white' : 'bg-white/70 border-gray-200 text-gray-600 hover:border-indigo-300'}`}
                  >
                    {label}
                  </button>
                ))}
                <span className="ml-auto text-[10px] text-gray-400">不同語言分開保存，不會覆蓋中文版</span>
              </div>
            )}

            {/* Text Area */}
            {/* 顯示文案時只讓 textarea 自己捲動，外層不捲，避免出現兩層捲軸 */}
            <div className={`flex-1 min-h-[300px] p-6 relative flex flex-col ${generatedText && variants.length === 0 ? 'overflow-hidden' : 'overflow-y-auto'}`}>
              {isRewriting && (
                <div className="absolute inset-0 bg-white/60 backdrop-blur-[1px] flex items-center justify-center z-20">
                  <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
                </div>
              )}
              {variants.length > 0 ? (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-semibold text-gray-700">挑選一個版本（共 {variants.length} 版）</span>
                    <button onClick={() => setVariants([])} className="text-[11px] text-gray-400 hover:text-gray-600">取消</button>
                  </div>
                  {variants.map((v, i) => (
                    <div key={i} className="bg-white/60 border border-white/60 rounded-xl p-4 shadow-sm">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-[12px] font-bold text-blue-600">版本 {String.fromCharCode(65 + i)}</span>
                        <button
                          onClick={() => selectVariant(v)}
                          className="text-[11px] font-semibold bg-blue-500 hover:bg-blue-600 text-white px-3 py-1 rounded-lg transition"
                        >
                          使用這版
                        </button>
                      </div>
                      <div className="text-[12px] leading-relaxed text-[#444] whitespace-pre-wrap max-h-48 overflow-y-auto no-scrollbar">{v}</div>
                    </div>
                  ))}
                </div>
              ) : generatedText ? (
                <textarea
                  value={activeText}
                  onChange={(e) => updateActiveText(e.target.value)}
                  className="w-full flex-1 min-h-[400px] lg:min-h-0 bg-transparent border-none outline-none resize-none text-[14px] leading-relaxed text-[#333336] whitespace-pre-wrap"
                />
              ) : (
                <div className="h-full flex flex-col items-center justify-center text-center text-gray-400 py-20">
                  {isGenerating ? (
                    <><Loader2 className="w-8 h-8 mb-3 animate-spin text-blue-400" /><span className="text-sm italic">AI 正在生成{generateCount > 1 ? ` ${generateCount} 個版本` : ''}...</span></>
                  ) : (
                    <><Wand2 className="w-8 h-8 mb-3 opacity-40" /><span className="text-sm italic">準備生成... 請填寫左側資訊後點擊生成</span></>
                  )}
                </div>
              )}
            </div>

            {generatedText && (
              <div className="px-6 pb-2 text-right text-xs text-gray-400 flex-shrink-0">{activeText.length} 字元</div>
            )}

            {/* 文章調整：單一流程，避免功能重疊 */}
            {generatedText && showCoach && (
              <div className="coach-panel border-t border-indigo-100 bg-indigo-50/40 flex-shrink-0">
                <div className="px-4 pt-3 pb-2 border-b border-indigo-100/70 flex items-center justify-between">
                  <div>
                    <div className="text-[13px] font-semibold text-gray-800">文章調整</div>
                    <div className="text-[10px] text-gray-400 mt-0.5">物件事實、適合族群、聯絡方式與標籤會固定保留</div>
                  </div>
                  {activeLanguage !== 'ZH' && <button onClick={() => setActiveLanguage('ZH')} className="text-[11px] text-indigo-600 font-medium">回中文版調整</button>}
                </div>

                <div className="p-4 space-y-4 max-h-[470px] overflow-y-auto no-scrollbar">
                  <fieldset disabled={activeLanguage !== 'ZH'} className="space-y-4 disabled:opacity-50">
                  <section>
                    <div className="coach-label"><Sparkles className="w-3.5 h-3.5" /> 快速調整 <span>一次只做一件事</span></div>
                    <div className="grid grid-cols-2 gap-2">
                      {QUICK_REWRITE_ACTIONS.map(action => (
                        <button key={action.label} onClick={() => handleRewrite(action.instruction, action.maxBodyChars)} disabled={isRewriting} className="action-card text-left">
                          {action.label}<small>{action.description}</small>
                        </button>
                      ))}
                    </div>
                  </section>

                  <section className="pt-3 border-t border-indigo-100/70">
                    <div className="coach-label">局部修改 <span>其他區塊保持不變</span></div>
                    <div className="grid grid-cols-2 gap-2">
                      <button onClick={handleGenerateHooks} disabled={isGeneratingHooks || isRewriting} className="action-card text-left">
                        <span className="flex items-center gap-1.5">{isGeneratingHooks ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Lightbulb className="w-3.5 h-3.5 text-amber-500" />} 更換標題</span><small>選擇後取代原標題</small>
                      </button>
                      {SECTION_REWRITE_ACTIONS.filter(action => action.label !== '修改開場' || copyStyle !== CopyStyle.CLASSIC).map(action => (
                        <button key={action.label} onClick={() => handleRewrite(action.instruction)} disabled={isRewriting} className="action-card text-left">
                          {action.label}<small>{action.description}</small>
                        </button>
                      ))}
                    </div>
                  </section>

                  <section className="pt-3 border-t border-indigo-100/70">
                    <div className="coach-label">自訂修改 <span>預設保護所有物件事實與固定尾段</span></div>
                    <div className="relative flex items-end gap-1 bg-white rounded-xl border border-gray-200 shadow-sm focus-within:border-indigo-300 focus-within:ring-2 focus-within:ring-indigo-100 transition-all p-1">
                      <textarea
                        ref={rewriteInputRef}
                        rows={1}
                        value={customRewritePrompt}
                        onChange={(e) => setCustomRewritePrompt(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                            e.preventDefault();
                            handleRewrite(customRewritePrompt);
                          }
                        }}
                        className="flex-1 bg-transparent border-none outline-none text-[12px] px-3 py-1.5 text-gray-800 resize-none overflow-y-auto leading-relaxed no-scrollbar"
                        placeholder="例如：設備順序改成生活便利性優先"
                      />
                      <button onClick={() => handleRewrite(customRewritePrompt)} disabled={isRewriting || !customRewritePrompt.trim()} className="w-8 h-8 rounded-lg bg-indigo-500 hover:bg-indigo-600 text-white flex items-center justify-center transition disabled:opacity-40 shrink-0">
                        <SendHorizontal className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </section>

                  </fieldset>

                  <section className="pt-3 border-t border-indigo-100/70">
                    <div className="coach-label">發文前</div>
                    <div className="grid grid-cols-3 gap-2">
                      <button onClick={handlePrePublishCheck} disabled={isRewriting} className="action-card text-center"><CheckCircle2 className="w-4 h-4 text-violet-500 mx-auto" /><small>檢查內容</small></button>
                      <button onClick={() => handleTranslate('JA')} disabled={isRewriting} className="action-card text-center">{isTranslating === 'JA' ? <Loader2 className="w-4 h-4 animate-spin mx-auto" /> : '🇯🇵'}<small>{translatedVersions.JA ? '更新日文版' : '產生日文版'}</small></button>
                      <button onClick={() => handleTranslate('EN')} disabled={isRewriting} className="action-card text-center">{isTranslating === 'EN' ? <Loader2 className="w-4 h-4 animate-spin mx-auto" /> : '🇬🇧'}<small>{translatedVersions.EN ? '更新英文版' : '產生英文版'}</small></button>
                    </div>
                  </section>

                {hookOptions.length > 0 && (
                  <div className="bg-white/70 rounded-xl p-3 border border-white/60 space-y-1.5">
                    <span className="text-[10px] font-bold text-amber-500 uppercase flex items-center gap-1"><Lightbulb className="w-3 h-3" /> 選一個取代目前標題</span>
                    {hookOptions.map((h, i) => (
                      <button
                        key={i}
                        onClick={() => applyHook(h)}
                        className="w-full text-left text-[12px] text-gray-700 bg-white hover:bg-amber-50 border border-gray-200 rounded-lg px-3 py-2 transition"
                      >
                        {h}
                      </button>
                    ))}
                  </div>
                )}

                {/* 校對結果 */}
                {checkResults && (
                  <div className="bg-white/70 rounded-xl p-3 border border-white/60 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-violet-500 uppercase flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> 發文前校對結果</span>
                      <button onClick={() => setCheckResults(null)} className="text-[10px] text-gray-400 hover:text-gray-600">關閉</button>
                    </div>
                    {checkResults.map((issue, i) => (
                      <div key={i} className="flex items-start gap-1.5 text-[12px]">
                        {issue.level === 'pass' && <CheckCircle className="w-3.5 h-3.5 text-green-500 flex-shrink-0 mt-0.5" />}
                        {issue.level === 'warn' && <AlertTriangle className="w-3.5 h-3.5 text-amber-500 flex-shrink-0 mt-0.5" />}
                        {issue.level === 'error' && <AlertTriangle className="w-3.5 h-3.5 text-red-500 flex-shrink-0 mt-0.5" />}
                        <span className="text-gray-600">{issue.message}</span>
                      </div>
                    ))}
                  </div>
                )}
                </div>
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
};

export default App;
