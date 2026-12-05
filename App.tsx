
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
import {
  generateListingText, extractPropertyData, rewriteListingText, translateListingText, generateHooks, generateXiaohongshuVersion,
  rewriteSelection, generateSocialPost, TONE_LABELS, POST_KIND_LABELS, POST_FORMAT_LABELS,
  TranslateLang, XiaohongshuVersion, Tone, PostKind, PostFormat,
} from './services/geminiService';
import { PLATFORMS, PlatformId, getPlatform, countChars, splitThread, capHashtags } from './services/platforms';
import { findXiaohongshuProhibitedWords } from './services/rules/prohibitedWords';
import { findAiPhrases, findChinaTerms, findHalfWidthPunctuation, findAddressLeak } from './services/copyRules';
import { COPY_TEMPLATES, DEFAULT_TEMPLATE_ID, renderTemplatePreview } from './services/copyTemplates';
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
  templateId: 're_template_id',
  templateEmoji: 're_template_emoji',
  tone: 're_tone',
  platforms: 're_platforms',
  samples: 're_my_samples',
  useSamples: 're_use_samples',
  companyInfo: 're_company_info',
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

// 發文前檢查：本機規則，不呼叫 AI。檢查畫面上正在看的那一版，依平台、語言與模式套用對應規則。
interface CheckContext {
  text: string;
  platform: PlatformId | null; // 日文、英文版沒有對應平台
  isChinese: boolean;
  isPost: boolean;
  data: PropertyData;
  mode: ListingMode;
  style: CopyStyle;
  templateEmoji: boolean;
  postSource: string; // 一般貼文的主題與素材，數字只能來自這裡
}

// 數字比對前先拿掉千分位逗號，避免「3,799」與「3799」被當成不同數字；串文編號「1/3」不算。
// 只看小數與兩位數以上，個位數（1K、2LDK 的 2）太常見，比對沒有意義。
const numbersOf = (text: string) =>
  text
    .replace(/(\d),(?=\d{3})/g, '$1')
    .replace(/^\s*\d+\s*\/\s*\d+\s*$/gm, '')
    .match(/\d+\.\d+|\d{2,}/g) || [];

const runPrePublishCheck = ({ text, platform, isChinese, isPost, data, mode, style, templateEmoji, postSource }: CheckContext): PrePublishIssue[] => {
  const issues: PrePublishIssue[] = [];

  // 1. 平台規則
  if (platform === 'THREADS') {
    const posts = splitThread(text);
    posts.forEach((post, index) => {
      const length = countChars(post);
      const label = posts.length > 1 ? `第 ${index + 1} 則` : '貼文';
      if (length > 500) issues.push({ level: 'error', message: `Threads ${label} ${length} 字，超過 500 字上限會發不出去，請縮短 ${length - 500} 字或拆成串文。` });
    });
  }
  if (platform === 'IG') {
    const length = countChars(text);
    const tags = (text.match(/#[^\s#]+/g) || []).length;
    if (length > 2200) issues.push({ level: 'error', message: `IG 說明 ${length.toLocaleString()} 字，超過 2,200 字上限。` });
    if (tags > 30) issues.push({ level: 'error', message: `IG hashtag 有 ${tags} 個，超過 30 個上限。` });
  }
  if ((platform === 'FB' || platform === 'IG') && !isPost) {
    // 手機版約 125 字後摺疊：重點要在摺疊前出現
    const head = [...text].slice(0, 125).join('').replace(/[,，\s]/g, '');
    const station = data.station.split(/[,，、]/)[0].trim();
    const missing = [
      station && !head.includes(station) ? '車站' : '',
      data.price.trim() && !head.includes(data.price.replace(/[,，\s]/g, '')) ? '價格' : '',
    ].filter(Boolean);
    if (missing.length === 2) issues.push({ level: 'warn', message: `前 125 字沒有提到${missing.join('和')}，手機版摺疊後讀者看不到重點。` });
  }

  // 2. 物件文案專用：租賃／買賣用語與核心資訊（只檢查中文版）
  if (!isPost && isChinese) {
    if (mode === ListingMode.SALE && /租金|賃料|敷金|押金|禮金/.test(text)) {
      issues.push({ level: 'error', message: '目前是買賣物件，但文案出現租金／押金／禮金等租賃用語，請確認文案類型。' });
    }
    if (mode === ListingMode.RENTAL && /售價|販売価格|修繕積立金|買賣公寓/.test(text)) {
      issues.push({ level: 'error', message: '目前是租賃物件，但文案出現售價／修繕積立金等買賣用語，請確認文案類型。' });
    }
    const compact = text.replace(/[,，\s]/g, '');
    const missingCore = [
      { label: '價格', value: data.price },
      { label: '車站', value: data.station.split(/[,，、]/)[0] || '' },
      { label: '格局', value: data.layout },
    ].filter(item => item.value.trim() && !compact.includes(item.value.replace(/[,，\s]/g, '')));
    if (missingCore.length > 0) issues.push({ level: 'warn', message: `文案可能遺漏核心資訊：${missingCore.map(item => item.label).join('、')}。` });
  }

  // 3. 格式
  const mdMatches = text.match(/(\*\*|__|^#{1,6}\s)/gm);
  if (mdMatches && mdMatches.length > 0) {
    issues.push({ level: 'error', message: `偵測到 ${mdMatches.length} 處 markdown 符號（**、__ 或行首 #），社群平台不會顯示成粗體或標題，請移除。` });
  }
  const emojiCount = (text.match(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu) || []).length;
  if (isPost) {
    if (emojiCount > 3) issues.push({ level: 'warn', message: `emoji 有 ${emojiCount} 個，一般貼文建議 2 個以內。` });
  } else if (style === CopyStyle.TEMPLATE) {
    if (templateEmoji && emojiCount > 3) issues.push({ level: 'warn', message: `黑白版型建議 emoji 最多 3 個，目前有 ${emojiCount} 個。` });
    if (!templateEmoji && emojiCount > 0) issues.push({ level: 'warn', message: `目前設定不用 emoji，但文中有 ${emojiCount} 個，請移除。` });
  } else if (style === CopyStyle.MINIMAL) {
    if (emojiCount > 0) issues.push({ level: 'warn', message: `簡約文青不使用 emoji，但文中有 ${emojiCount} 個，請移除。` });
  } else {
    const lineCount = text.split('\n').filter(line => line.trim()).length || 1;
    if (emojiCount / lineCount > 1.5) issues.push({ level: 'warn', message: `emoji 平均每行 ${(emojiCount / lineCount).toFixed(1)} 個，讀起來太花，建議精簡。` });
  }

  // 4. 事實：數字要能在來源找到（物件資料，或一般貼文的主題與素材）
  const sourceText = isPost ? postSource : Object.values(data).join(' ');
  const sourceNumbers = new Set(numbersOf(sourceText));
  const factualText = text
    .split('\n')
    .filter(line => !/(?:line|wechat|微信|聯絡|联系)\s*[:：]/i.test(line) && !line.trim().startsWith('#'))
    .join('\n');
  const unknownNumbers = [...new Set(numbersOf(factualText))].filter(n => !sourceNumbers.has(n) && !/^(?:20\d\d)$/.test(n));
  if (unknownNumbers.length > 0) {
    issues.push({
      level: 'warn',
      message: isPost && !postSource.trim()
        ? `沒有提供素材，文中卻出現數字：${unknownNumbers.join('、')}，請確認來源或刪掉。`
        : `文中有${isPost ? '素材' : '物件資料'}裡找不到的數字：${unknownNumbers.join('、')}，請確認是否寫錯或編造。`,
    });
  }

  // 5. 隱私（物件文案）
  if (!isPost) {
    const addressLeak = findAddressLeak(text, data.address);
    if (addressLeak.length > 0) issues.push({ level: 'error', message: `可能公開了完整地址：${addressLeak.map(hit => `「${hit.match}」`).join('、')}。${addressLeak[0].hint}。` });
  }

  // 6. 中文寫作：AI 套話、中國用語、標點（日文、英文版不適用）
  if (isChinese) {
    const aiPhrases = findAiPhrases(text);
    if (aiPhrases.length > 0) issues.push({ level: 'warn', message: `AI 套話：${aiPhrases.map(hit => `「${hit.match}」${hit.hint}`).join('；')}。` });
    const chinaTerms = findChinaTerms(text);
    if (chinaTerms.length > 0) issues.push({ level: 'warn', message: `中國用語：${chinaTerms.map(hit => `「${hit.match}」→ ${hit.hint}`).join('；')}。` });
    const punctuation = findHalfWidthPunctuation(text);
    if (punctuation.length > 0) issues.push({ level: 'warn', message: `標點：${punctuation.map(hit => `${hit.match}（${hit.hint}）`).join('；')}。` });
  }

  if (issues.length === 0) issues.push({ level: 'pass', message: '檢查通過，沒有發現明顯問題。' });
  return issues;
};

// 小紅書版：第一行是標題，最後一行是話題標籤，中間是正文。
const splitXiaohongshuText = (text: string) => {
  const lines = text.trim().split('\n');
  const title = (lines.shift() || '').trim();
  if (lines.length && lines[lines.length - 1].trim().startsWith('#')) lines.pop();
  return { title, body: lines.join('\n').trim() };
};

// 小紅書版檢查：詞庫是簡體字，違禁詞一律比對簡體版；長度依平台上限（標題 20 字、正文 1,000 字）。
const runXiaohongshuCheck = (version: XiaohongshuVersion, address: string): PrePublishIssue[] => {
  const issues: PrePublishIssue[] = [];
  const { title, body } = splitXiaohongshuText(version.sc);
  const titleLength = [...title].length;
  const bodyLength = [...body].length;
  issues.push({ level: 'pass', message: `字數：標題 ${titleLength}／20 字，正文 ${bodyLength.toLocaleString()}／1,000 字（以簡體版計算）。` });
  if (titleLength > 20) issues.push({ level: 'error', message: `標題超過小紅書 20 字上限，請縮短 ${titleLength - 20} 字。` });
  if (bodyLength > 1000) issues.push({ level: 'error', message: `正文超過小紅書 1,000 字上限，請刪減 ${bodyLength - 1000} 字。` });
  if (version.removedContactLines > 0) {
    issues.push({ level: 'warn', message: `已自動拿掉 ${version.removedContactLines} 行聯絡資訊或其他平台名稱：小紅書禁止站外導流，請改用評論區互動。` });
  }
  const hits = findXiaohongshuProhibitedWords(version.sc);
  const p0 = hits.filter(hit => hit.level === 'P0');
  const p1 = hits.filter(hit => hit.level === 'P1');
  if (p0.length) issues.push({ level: 'error', message: `違禁詞（可能被限流或刪文）：${p0.map(hit => `「${hit.word}」${hit.category}`).join('、')}。` });
  if (p1.length) issues.push({ level: 'warn', message: `風險詞（建議替換）：${p1.map(hit => `「${hit.word}」${hit.category}`).join('、')}。` });
  const leaks = [...findAddressLeak(version.sc, address), ...findAddressLeak(version.tc, address)];
  if (leaks.length) issues.push({ level: 'error', message: `可能公開了完整地址：「${leaks[0].match}」，只寫到區即可。` });
  const emojiCount = (version.sc.match(/[\u{1F300}-\u{1FAFF}]/gu) || []).length;
  if (emojiCount > 3) issues.push({ level: 'warn', message: `彩色 emoji 有 ${emojiCount} 個，建議 3 個以內。` });
  if (!p0.length && !p1.length && issues.length === 1) issues.push({ level: 'pass', message: '沒有發現違禁詞、導流字眼或地址外洩。' });
  return issues;
};

// 有些社團規定貼文要附上不動產業者的商號與免許番號；可在設定裡修改。
const DEFAULT_COMPANY_INFO = '商号｜株式会社世嘉 Seika\n免許番号｜東京都知事免許（１）第１１１９４０号';
// 早期版本存過的預設值：瀏覽器裡若還是這兩種，就換成目前的預設；使用者自己改過的內容不動。
const OLD_COMPANY_DEFAULTS = [
  '商號：株式会社世嘉 Seika\n免許番号：東京都知事免許（１）第１１１９４０号',
  '商号：株式会社世嘉 Seika\n免許番号：東京都知事免許（１）第１１１９４０号',
];

type LanguageVersion = 'ZH' | TranslateLang | 'XHS' | 'THREADS' | 'IG';

// 每個風格／版型各一份文案：編輯紀錄、翻譯與平台版本跟著它走，切換時互不覆蓋。
// stamp 記錄用第幾次「生成」的資料寫的；比目前的生成次數舊，就代表資料已更新、這份過期了。
interface VersionBundle {
  history: string[];
  index: number;
  translated: Partial<Record<TranslateLang, string>>;
  xhs: XiaohongshuVersion | null;
  platforms: Partial<Record<'THREADS' | 'IG', string>>;
  stamp: number;
  error?: string;
}

const EMPTY_BUNDLE: VersionBundle = { history: [], index: -1, translated: {}, xhs: null, platforms: {}, stamp: 0 };

const App = () => {
  // --- Core State ---
  const [mode, setMode] = useState<ListingMode>(ListingMode.RENTAL);
  const [copyStyle, setCopyStyle] = useState<CopyStyle>(CopyStyle.CLASSIC);
  const [templateId, setTemplateId] = useState<string>(() => loadLS(LS_KEYS.templateId, DEFAULT_TEMPLATE_ID));
  const [templateEmoji, setTemplateEmoji] = useState<boolean>(() => loadLS(LS_KEYS.templateEmoji, true));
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
  const [xhsVersion, setXhsVersion] = useState<XiaohongshuVersion | null>(null);
  const [xhsScript, setXhsScript] = useState<'SC' | 'TC'>('SC');
  const [isGeneratingXhs, setIsGeneratingXhs] = useState(false);

  // 一般貼文模式：不需物件資料，用「想說什麼」加素材寫貼文
  const [appMode, setAppMode] = useState<'LISTING' | 'POST'>('LISTING');
  const [postTopic, setPostTopic] = useState('');
  const [postKind, setPostKind] = useState<PostKind>('KNOWLEDGE');
  const [postFormat, setPostFormat] = useState<PostFormat>('SINGLE');
  const [postMaterials, setPostMaterials] = useState('');
  const [mySamples, setMySamples] = useState<string>(() => loadLS(LS_KEYS.samples, ''));
  const [useSamples, setUseSamples] = useState<boolean>(() => loadLS(LS_KEYS.useSamples, false));

  // 語氣與發文平台：生成前選，平台決定生成後有哪些分頁與字數規則
  const [tone, setTone] = useState<Tone>(() => loadLS(LS_KEYS.tone, 'FRIENDLY'));
  const [targetPlatforms, setTargetPlatforms] = useState<PlatformId[]>(() => loadLS(LS_KEYS.platforms, ['FB', 'THREADS']));
  // Threads／IG 版：沒有另外產生或修改時，直接沿用主文（IG 會刪掉第 30 個之後的 hashtag）
  const [platformVersions, setPlatformVersions] = useState<Partial<Record<'THREADS' | 'IG', string>>>({});
  const [isAdaptingPlatforms, setIsAdaptingPlatforms] = useState(false);

  // 選取文字改寫：selection 是選取範圍與工具列位置，suggestion 是改寫結果預覽
  const [selection, setSelection] = useState<{ start: number; end: number; x: number; y: number; menu: boolean } | null>(null);
  const [suggestion, setSuggestion] = useState<{ start: number; end: number; x: number; y: number; original: string; text: string; instruction: string; numbersChanged: boolean } | null>(null);
  const [isSuggesting, setIsSuggesting] = useState(false);
  const [selectionPrompt, setSelectionPrompt] = useState('');
  const [showSaved, setShowSaved] = useState(false);
  const [checkTarget, setCheckTarget] = useState('');
  const [companyInfo, setCompanyInfo] = useState<string>(() => {
    const stored = loadLS(LS_KEYS.companyInfo, DEFAULT_COMPANY_INFO);
    return OLD_COMPANY_DEFAULTS.includes(stored) ? DEFAULT_COMPANY_INFO : stored;
  });
  // 沒有選取文字時按右鍵：記住游標位置，選單提供「在這裡插入商號」
  const [caretMenu, setCaretMenu] = useState<{ pos: number; x: number; y: number } | null>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const [bundles, setBundles] = useState<Record<string, VersionBundle>>({});
  const bundlesRef = useRef(bundles);
  bundlesRef.current = bundles;
  const [generatingKeys, setGeneratingKeys] = useState<string[]>([]);
  const [genStamps, setGenStamps] = useState<{ LISTING: number; POST: number }>({ LISTING: 0, POST: 0 });
  const activeKeyRef = useRef('');
  const isPostMode = appMode === 'POST';
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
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
  const [showSettings, setShowSettings] = useState(false);

  // Saved Listings State (持久化)
  const [savedListings, setSavedListings] = useState<SavedListing[]>(() => loadLS(LS_KEYS.saved, []));

  // --- Persistence: 任一改動即寫入 localStorage ---
  useEffect(() => { localStorage.setItem(LS_KEYS.terminology, JSON.stringify(terminology)); }, [terminology]);
  useEffect(() => { localStorage.setItem(LS_KEYS.hashtags, JSON.stringify(hashtags)); }, [hashtags]);
  useEffect(() => { localStorage.setItem(LS_KEYS.saved, JSON.stringify(savedListings)); }, [savedListings]);
  useEffect(() => { localStorage.setItem(LS_KEYS.templateId, JSON.stringify(templateId)); }, [templateId]);
  useEffect(() => { localStorage.setItem(LS_KEYS.templateEmoji, JSON.stringify(templateEmoji)); }, [templateEmoji]);
  useEffect(() => { localStorage.setItem(LS_KEYS.tone, JSON.stringify(tone)); }, [tone]);
  useEffect(() => { localStorage.setItem(LS_KEYS.platforms, JSON.stringify(targetPlatforms)); }, [targetPlatforms]);
  useEffect(() => { localStorage.setItem(LS_KEYS.samples, JSON.stringify(mySamples)); }, [mySamples]);
  useEffect(() => { localStorage.setItem(LS_KEYS.useSamples, JSON.stringify(useSamples)); }, [useSamples]);
  useEffect(() => { localStorage.setItem(LS_KEYS.companyInfo, JSON.stringify(companyInfo)); }, [companyInfo]);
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
    setXhsVersion(null);
    setPlatformVersions({});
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
    setXhsVersion(null);
    setPlatformVersions({});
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
      setXhsVersion(null);
      setPlatformVersions({});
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
      setXhsVersion(null);
      setPlatformVersions({});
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
    const textToSave = versionText(activeLanguage) || generatedText;
    const firstLine = textToSave.split('\n').find(l => l.trim()) || '未命名';
    const newListing: SavedListing = {
      id: Math.random().toString(36).substring(7),
      title: firstLine.substring(0, 40),
      text: textToSave,
      mode,
      kind: appMode
    };
    setSavedListings(prev => [newListing, ...prev]);
  };

  const loadSavedListing = (listing: SavedListing) => {
    setBundles(prev => (generatedText ? { ...prev, [activeKey]: { ...(prev[activeKey] ?? EMPTY_BUNDLE), ...stashCurrent() } } : prev));
    setMode(listing.mode);
    setAppMode(listing.kind === 'POST' ? 'POST' : 'LISTING');
    setShowSaved(false);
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

  // --- Handlers: Generation ---
  // 每個風格（黑白版型細分到每個子版型、一般貼文分到每個版型）各存一份文案：
  // 生成只寫目前這一份；切到還沒寫過、或資料更新後過期的那一份，就自動生成。
  const keyFor = (target: { style?: CopyStyle; format?: PostFormat; template?: string }) =>
    target.format
      ? `P:${target.format}`
      : target.style === CopyStyle.TEMPLATE ? `S:TEMPLATE:${target.template ?? templateId}` : `S:${target.style}`;
  const activeKey = isPostMode ? keyFor({ format: postFormat }) : keyFor({ style: copyStyle });
  activeKeyRef.current = activeKey;
  const scope = (key: string) => (key.startsWith('P:') ? 'POST' : 'LISTING');

  const stashCurrent = (): Partial<VersionBundle> => ({
    history: textHistory, index: historyIndex, translated: translatedVersions, xhs: xhsVersion, platforms: platformVersions,
  });

  const loadBundle = (bundle?: VersionBundle) => {
    setTextHistory(bundle?.history ?? []);
    setHistoryIndex(bundle?.index ?? -1);
    setGeneratedText(bundle && bundle.index >= 0 ? bundle.history[bundle.index] : '');
    setTranslatedVersions(bundle?.translated ?? {});
    setXhsVersion(bundle?.xhs ?? null);
    setPlatformVersions(bundle?.platforms ?? {});
    setActiveLanguage('ZH');
    setHookOptions([]);
    setCheckResults(null);
    setSelection(null);
    setSuggestion(null);
    setVariants([]);
  };

  // 非同步結果寫回它所屬的那一份；那一份正在畫面上時，同步更新畫面。
  const applyToKey = (key: string, patch: { text?: string; reset?: boolean; xhs?: XiaohongshuVersion; threads?: string; error?: string | null; stamp?: number }) => {
    if (key === activeKeyRef.current) {
      if (patch.text !== undefined) pushToHistory(patch.text, !!patch.reset);
      if (patch.xhs) setXhsVersion(patch.xhs);
      if (patch.threads) setPlatformVersions(prev => ({ ...prev, THREADS: patch.threads }));
    }
    setBundles(prev => {
      const current: VersionBundle = prev[key] ?? EMPTY_BUNDLE;
      const next: VersionBundle = { ...current };
      if (patch.text !== undefined) {
        const history = patch.reset ? [patch.text] : [...current.history.slice(0, current.index + 1), patch.text];
        Object.assign(next, { history, index: history.length - 1, translated: {}, xhs: null, platforms: {} });
      }
      if (patch.xhs) next.xhs = patch.xhs;
      if (patch.threads) next.platforms = { ...next.platforms, THREADS: patch.threads };
      if (patch.error !== undefined) next.error = patch.error ?? undefined;
      if (patch.stamp !== undefined) next.stamp = patch.stamp;
      return { ...prev, [key]: next };
    });
  };

  // 生成後依選的平台調整：Threads 超過 500 字就另外縮一版，小紅書另外產生；其他平台沿用主文。
  const adaptPlatforms = async (main: string, xhsMode: ListingMode | 'POST', key: string) => {
    const needsThreads = targetPlatforms.includes('THREADS') && splitThread(main).some(post => countChars(post) > 500);
    const needsXhs = targetPlatforms.includes('XHS');
    if (!needsThreads && !needsXhs) return;
    setIsAdaptingPlatforms(true);
    try {
      if (needsThreads) {
        const threads = await withTimeout(
          rewriteListingText(main, 'Threads 每則上限 500 字：把全文縮到 450 字以內。保留價格、車站與分鐘數、格局面積與最重要的 3 個設備，刪掉次要描述與重複的服務介紹，版型符號保持不變。', terminology, [], 450),
          60_000, 'Threads 版產生逾時'
        );
        applyToKey(key, { threads });
      }
      if (needsXhs) {
        const xhs = await withTimeout(generateXiaohongshuVersion(main, propertyData, xhsMode), 90_000, '小紅書版產生逾時');
        applyToKey(key, { xhs });
      }
    } catch (error) {
      console.error('Platform adaptation failed', error);
      alert('部分平台版本產生失敗，主文沒有受到影響，可以在分頁上重新產生。');
    } finally {
      setIsAdaptingPlatforms(false);
    }
  };

  // 生成一份：target 指定風格或貼文版型，不依賴畫面目前停在哪裡。
  const generateForKey = async (target: { style?: CopyStyle; format?: PostFormat; template?: string }, options: { count?: number; stamp: number }) => {
    const key = keyFor(target);
    const isPostTarget = !!target.format;
    if (isPostTarget && !postTopic.trim()) {
      alert('先寫下這篇想說什麼。');
      return;
    }
    const listingMode = isPostTarget ? mode : inferListingMode(propertyData, mode);
    if (!isPostTarget && listingMode !== mode) {
      setMode(listingMode);
      setModeDetectionNotice(`生成前已修正為「${listingMode === ListingMode.SALE ? '買賣' : '租賃'}」物件`);
    }
    const count = options.count ?? 1;
    const imageParts = uploadedFiles.map(f => ({ mimeType: f.mimeType, data: f.base64 }));
    const audiences = listingMode === ListingMode.RENTAL ? suitableAudiences : [];
    const writeOne = (hint: string) => isPostTarget
      ? generateSocialPost({ topic: postTopic, kind: postKind, format: target.format!, tone, materials: postMaterials, samples: useSamples ? mySamples : '', files: imageParts })
      : generateListingText(propertyData, listingMode, terminology, hashtags, target.style!, imageParts, hint, audiences, target.template ?? templateId, templateEmoji, tone);

    setGeneratingKeys(prev => [...new Set([...prev, key])]);
    try {
      const hadText = (bundlesRef.current[key]?.history.length ?? 0) > 0 || (key === activeKeyRef.current && !!generatedText);
      if (count > 1) {
        const results = await withTimeout(Promise.all(Array.from({ length: count }, (_, i) => writeOne(VARIATION_HINTS[i] || ''))), 90_000, '文案生成逾時');
        applyToKey(key, { error: null, stamp: options.stamp });
        if (key === activeKeyRef.current) setVariants(results);
        return;
      }
      const text = await withTimeout(writeOne(''), 90_000, '文案生成逾時');
      applyToKey(key, { text, reset: !hadText, error: null, stamp: options.stamp });
      adaptPlatforms(text, isPostTarget ? 'POST' : listingMode, key);
    } catch (error) {
      console.error('Generation failed', error);
      applyToKey(key, { error: '這個版本產生失敗，可以按「重試」。', stamp: options.stamp });
    } finally {
      setGeneratingKeys(prev => prev.filter(k => k !== key));
    }
  };

  // 「生成／重新生成」：只寫目前這一份；同一模式的其他份標成過期，切過去時用新資料重寫。
  const handleGenerate = () => {
    const stamp = genStamps[isPostMode ? 'POST' : 'LISTING'] + 1;
    setGenStamps(prev => ({ ...prev, [isPostMode ? 'POST' : 'LISTING']: stamp }));
    generateForKey(isPostMode ? { format: postFormat } : { style: copyStyle }, { count: isPostMode ? 1 : generateCount, stamp });
  };

  // 切換風格、版型或模式：先存好目前這一份，再載入目標；目標沒寫過或已過期就自動生成。
  const switchTo = (target: { style?: CopyStyle; format?: PostFormat; template?: string }, commit: () => void) => {
    const nextKey = keyFor(target);
    if (nextKey === activeKey) return;
    const stashed = stashCurrent();
    setBundles(prev => (prev[activeKey] || generatedText ? { ...prev, [activeKey]: { ...(prev[activeKey] ?? EMPTY_BUNDLE), ...stashed } } : prev));
    const bundle = bundles[nextKey];
    loadBundle(bundle);
    commit();
    const stamp = genStamps[scope(nextKey)];
    const stale = !bundle || bundle.stamp < stamp;
    if (stamp > 0 && stale && !generatingKeys.includes(nextKey)) generateForKey(target, { stamp });
  };

  const selectVariant = (text: string) => {
    setVariants([]);
    applyToKey(activeKey, { text, reset: !generatedText });
    adaptPlatforms(text, isPostMode ? 'POST' : mode, activeKey);
  };

  // --- 插入商號 ---
  // pos 省略時插在文末、hashtag 之前；前後各空一行。
  const insertCompanyInfo = (pos?: number) => {
    const block = companyInfo.trim();
    const text = versionText(activeLanguage);
    if (!block || !text) return;
    const firstLine = block.split('\n')[0].trim();
    if (firstLine && text.includes(firstLine) && !window.confirm('文章裡已經有商號了，還要再插入一次嗎？')) return;
    let at = pos;
    if (at === undefined) {
      const lines = text.replace(/\s+$/, '').split('\n');
      let cut = lines.length;
      while (cut > 0 && (lines[cut - 1].trim().startsWith('#') || !lines[cut - 1].trim())) cut--;
      at = lines.slice(0, cut).join('\n').length;
    }
    const before = text.slice(0, at).replace(/\s+$/, '');
    const after = text.slice(at).replace(/^\s+/, '');
    const next = [before, block, after].filter(Boolean).join('\n\n');
    if (activeLanguage === 'ZH') pushToHistory(next, false);
    else updateActiveText(next);
    setSelection(null);
    setCaretMenu(null);
  };

  // --- 選取文字改寫 ---
  const numbersIn = (text: string) => (text.match(/\d+(?:[.,]\d+)*/g) || []).map(n => n.replace(/,/g, '')).sort().join('|');

  const runSelectionRewrite = async (instruction: string) => {
    const range = suggestion && !selection ? suggestion : selection;
    if (!range || !instruction.trim()) return;
    const text = versionText(activeLanguage);
    const original = text.slice(range.start, range.end);
    setSelection(null);
    setIsSuggesting(true);
    setSuggestion({ ...range, original, text: '', instruction, numbersChanged: false });
    try {
      const result = await withTimeout(rewriteSelection(text, original, instruction), 45_000, '改寫逾時');
      setSuggestion({ ...range, original, text: result, instruction, numbersChanged: numbersIn(original) !== numbersIn(result) });
    } catch (error) {
      console.error('Selection rewrite failed', error);
      alert('改寫失敗，原文沒有被修改，請稍後重試。');
      setSuggestion(null);
    } finally {
      setIsSuggesting(false);
    }
  };

  const applySuggestion = () => {
    if (!suggestion) return;
    const text = versionText(activeLanguage);
    const next = text.slice(0, suggestion.start) + suggestion.text + text.slice(suggestion.end);
    if (activeLanguage === 'ZH') pushToHistory(next, false);
    else updateActiveText(next);
    setSuggestion(null);
  };

  const handleEditorSelect = (event: React.MouseEvent<HTMLTextAreaElement> | React.KeyboardEvent<HTMLTextAreaElement>, menu = false) => {
    const el = event.currentTarget;
    if (el.selectionStart === el.selectionEnd || suggestion) {
      if (!menu) setSelection(null);
      return;
    }
    const rect = el.getBoundingClientRect();
    // 工具列放在拖曳起點與終點中較上方的位置，避免蓋住被選取的文字
    const start = dragStartRef.current;
    const point = 'clientX' in event
      ? { x: start ? (start.x + event.clientX) / 2 : event.clientX, y: Math.min(start?.y ?? event.clientY, event.clientY) - 10 }
      : { x: rect.left + 120, y: rect.top + 24 };
    setSelectionPrompt('');
    setSelection({ start: el.selectionStart, end: el.selectionEnd, ...point, menu });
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

  // 各版本的文字：中文版走編輯歷史，翻譯版與小紅書版（簡／繁）各自保存。
  const versionText = (lang: LanguageVersion): string => {
    if (lang === 'ZH') return generatedText;
    if (lang === 'XHS') return xhsVersion ? (xhsScript === 'SC' ? xhsVersion.sc : xhsVersion.tc) : '';
    if (lang === 'THREADS') return platformVersions.THREADS ?? generatedText;
    if (lang === 'IG') return platformVersions.IG ?? capHashtags(generatedText, 30);
    return translatedVersions[lang] || '';
  };

  const handleGenerateXiaohongshu = async () => {
    if (!generatedText) return;
    setIsGeneratingXhs(true);
    setIsRewriting(true);
    setHookOptions([]);
    setCheckResults(null);
    try {
      const version = await withTimeout(generateXiaohongshuVersion(generatedText, propertyData, appMode === 'POST' ? 'POST' : mode), 90_000, '小紅書版產生逾時');
      setXhsVersion(version);
      setActiveLanguage('XHS');
      setCheckTarget(`小紅書版（${xhsScript === 'SC' ? '簡體' : '繁體'}）`);
      setCheckResults(runXiaohongshuCheck(version, propertyData.address));
    } catch (error) {
      console.error('Xiaohongshu version failed', error);
      alert('小紅書版產生失敗，原文已完整保留，請稍後重試。');
    } finally {
      setIsRewriting(false);
      setIsGeneratingXhs(false);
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
    if (copyStyle === CopyStyle.TEMPLATE) {
      const original = lines[titleIndex];
      const prefix = original.match(/^[^\p{L}\p{N}]*/u)?.[0] ?? '';
      const suffix = original.match(/[^\p{L}\p{N}]*$/u)?.[0] ?? '';
      cleanHook = `${prefix}${cleanHook.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')}${suffix}`;
    }
    lines[titleIndex] = cleanHook;
    pushToHistory(lines.join('\n'), false);
    setHookOptions([]);
  };

  // 檢查畫面上正在看的那一版：分頁決定平台規則，日文／英文版跳過中文寫作規則。
  const handlePrePublishCheck = () => {
    const label = { ZH: targetPlatforms.includes('FB') ? 'FB 版' : '主文', THREADS: 'Threads 版', IG: 'IG 版', XHS: '小紅書版', JA: '日文版', EN: '英文版' }[activeLanguage];
    setCheckTarget(activeLanguage === 'XHS' ? `${label}（${xhsScript === 'SC' ? '簡體' : '繁體'}）` : label);
    if (activeLanguage === 'XHS' && xhsVersion) {
      setCheckResults(runXiaohongshuCheck(xhsVersion, propertyData.address));
      return;
    }
    setCheckResults(runPrePublishCheck({
      text: versionText(activeLanguage),
      platform: activeLanguage === 'ZH' ? 'FB' : activeLanguage === 'THREADS' || activeLanguage === 'IG' ? activeLanguage : null,
      isChinese: activeLanguage !== 'JA' && activeLanguage !== 'EN',
      isPost: appMode === 'POST',
      data: propertyData,
      mode,
      style: copyStyle,
      templateEmoji,
      postSource: `${postTopic}\n${postMaterials}`,
    }));
  };

  const copyToClipboard = () => {
    const currentText = versionText(activeLanguage) || generatedText;
    navigator.clipboard.writeText(currentText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleInputChange = (field: keyof PropertyData, value: string) => {
    setPropertyData(prev => ({ ...prev, [field]: value }));
  };

  const isRental = mode === ListingMode.RENTAL;
  const isPost = appMode === 'POST';
  const styleOptions: { v: CopyStyle; label: string; hint: string }[] = [
    { v: CopyStyle.CLASSIC, label: '經典條列', hint: '條列式資訊，emoji 標示重點' },
    { v: CopyStyle.EDITORIAL, label: '編輯雜誌風', hint: '雜誌敘事開場，會參考照片描述室內' },
    { v: CopyStyle.SHORT, label: 'Threads 短文', hint: '短版雜誌風，約 10–16 行' },
    { v: CopyStyle.MINIMAL, label: '簡約文青', hint: '無 emoji、無 hashtag 的生活誌版型' },
    { v: CopyStyle.TEMPLATE, label: '黑白版型', hint: '15 種黑白符號排版，可搭配少量 emoji' },
  ];
  const activeText = versionText(activeLanguage);
  const updateActiveText = (text: string) => {
    if (activeLanguage === 'ZH') updateCurrentHistory(text);
    else if (activeLanguage === 'XHS') setXhsVersion(prev => prev && { ...prev, [xhsScript === 'SC' ? 'sc' : 'tc']: text });
    else if (activeLanguage === 'THREADS' || activeLanguage === 'IG') setPlatformVersions(prev => ({ ...prev, [activeLanguage]: text }));
    else setTranslatedVersions(prev => ({ ...prev, [activeLanguage]: text }));
  };

  // 編輯區跟著內容長高，整個方格區只留一條捲軸
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [activeText, activeLanguage, variants.length]);

  // Esc 關掉選取工具列與改寫預覽
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelection(null);
        setSuggestion(null);
        setShowSaved(false);
        setCaretMenu(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // 租賃↔買賣：物件資料與文案都換了，清空物件文案；一般貼文↔物件：各自保存，切回來還在。
  const switchToListing = (next: ListingMode) => {
    if (appMode === 'LISTING' && next === mode) return;
    if (appMode === 'LISTING') {
      setPropertyData(INITIAL_PROPERTY_DATA);
      setModeDetectionNotice('');
      setBundles(prev => Object.fromEntries(Object.entries(prev).filter(([key]) => !key.startsWith('S:'))));
      setGenStamps(prev => ({ ...prev, LISTING: 0 }));
      loadBundle(undefined);
      setMode(next);
      return;
    }
    switchTo({ style: copyStyle }, () => { setAppMode('LISTING'); setMode(next); });
  };

  // 分頁狀態：生成中、資料已更新（過期）、已有文案
  const statusOf = (key: string) => {
    if (generatingKeys.includes(key)) return 'generating';
    const bundle = key === activeKey ? { ...(bundles[key] ?? EMPTY_BUNDLE), history: generatedText ? [generatedText] : [] } : bundles[key];
    if (!bundle || bundle.history.length === 0) return 'none';
    return bundle.stamp < genStamps[scope(key)] ? 'stale' : 'ready';
  };
  const statusMark = (key: string) => {
    const status = statusOf(key);
    if (status === 'generating') return <Loader2 className="w-3 h-3 animate-spin inline-block ml-1.5 align-[-1px]" aria-label="生成中" />;
    if (status === 'stale') return <span className="ld-dot wn ml-1.5" title="資料已更新，切過去會自動重寫" />;
    if (status === 'ready') return <span className="ld-dot ok ml-1.5" title="已有文案" />;
    return null;
  };
  const activeGenerating = generatingKeys.includes(activeKey);
  const activeBundle = bundles[activeKey];
  const retryCurrent = () => generateForKey(isPost ? { format: postFormat } : { style: copyStyle }, { stamp: genStamps[isPost ? 'POST' : 'LISTING'] });

  const togglePlatform = (id: PlatformId) =>
    setTargetPlatforms(prev => (prev.includes(id) ? (prev.length > 1 ? prev.filter(p => p !== id) : prev) : [...prev, id]));

  const versionTabs: [LanguageVersion, string][] = [
    ['ZH', targetPlatforms.includes('FB') ? 'FB' : '主文'],
    ...(targetPlatforms.includes('THREADS') ? [['THREADS', 'Threads'] as [LanguageVersion, string]] : []),
    ...(targetPlatforms.includes('IG') ? [['IG', 'IG'] as [LanguageVersion, string]] : []),
    ...(targetPlatforms.includes('XHS') || xhsVersion ? [['XHS', '小紅書'] as [LanguageVersion, string]] : []),
    ...(translatedVersions.JA ? [['JA', '日文'] as [LanguageVersion, string]] : []),
    ...(translatedVersions.EN ? [['EN', '英文'] as [LanguageVersion, string]] : []),
  ];

  // 每個分頁的字數狀態：給分頁上的圓點與底部尺規共用
  const platformOf = (lang: LanguageVersion): PlatformId | null =>
    lang === 'ZH' ? 'FB' : lang === 'THREADS' || lang === 'IG' || lang === 'XHS' ? lang : null;
  const measure = (lang: LanguageVersion) => {
    const text = versionText(lang);
    const platform = platformOf(lang);
    if (!platform || !text) return { used: countChars(text), max: null as number | null, label: '', level: 'ok' as 'ok' | 'wn' | 'er', note: '' };
    const rule = getPlatform(platform);
    if (platform === 'XHS') {
      const { title, body } = splitXiaohongshuText(text);
      const used = countChars(body);
      const over = countChars(title) > 20 || used > 1000;
      return { used, max: 1000, label: `標題 ${countChars(title)}／20・正文`, level: over ? 'er' as const : 'ok' as const, note: rule.note };
    }
    if (platform === 'THREADS') {
      const posts = splitThread(text);
      const used = Math.max(...posts.map(countChars));
      return { used, max: 500, label: posts.length > 1 ? `最長一則（共 ${posts.length} 則）` : '', level: used > 500 ? 'er' as const : used > 450 ? 'wn' as const : 'ok' as const, note: rule.note };
    }
    const used = countChars(text);
    const hashtagCount = (text.match(/#[^\s#]+/g) || []).length;
    const level = rule.max && used > rule.max ? 'er' as const : platform === 'IG' && hashtagCount > 30 ? 'wn' as const : 'ok' as const;
    return { used, max: rule.max, label: '', level, note: rule.note };
  };

  const SELECTION_ACTIONS: [string, string][] = [
    ['改寫', '換個說法重寫這段，意思與事實不變，讀起來更自然'],
    ['縮短', '縮短這段：刪掉次要形容與重複，保留重點'],
    ['加長', '在不新增任何事實的前提下，把這段寫得完整一點，只能展開原文已有的資訊'],
    ['改成條列', '改成條列，每點一行，用「▸」開頭'],
    ['濃縮成一句', '濃縮成一句話'],
    ['刪除廢話', '刪掉沒有具體資訊的套話與形容，只留事實；整段都是套話就輸出空字串'],
  ];
  const TONE_ACTIONS: [string, string][] = [
    ['專業', '改成專業語氣：用詞精準、偏書面，不用驚嘆號與口語語助詞'],
    ['親切', '改成親切語氣：像本人跟朋友說話，句子短、直接，用「你」'],
    ['文青', '改成文青語氣：生活誌感，不推銷、不用驚嘆號，不新增資料沒有的畫面'],
  ];
  const clampX = (x: number, width: number) => Math.max(8, Math.min(x - width / 2, window.innerWidth - width - 8));

  const field = (key: keyof PropertyData, label: string, placeholder = '', full = false) => (
    <div className={`ld-field ${full ? 'col-span-2' : ''}`}>
      <label htmlFor={`f-${key}`}>{label}</label>
      <input id={`f-${key}`} value={propertyData[key]} onChange={(e) => handleInputChange(key, e.target.value)} placeholder={placeholder} className={/price|Fee|Fund|size|walk|floor|Floors/.test(key) ? 'n' : ''} />
    </div>
  );

  const uploader = (
    <>
      <div className="ld-thumbs">
        {uploadedFiles.map((file) => (
          <div key={file.id} className="ld-thumb">
            {file.mimeType.startsWith('image/')
              ? <img src={file.previewUrl} alt={file.file.name} />
              : <embed src={`${file.previewUrl}#toolbar=0&navpanel=0&scrollbar=0&view=FitH`} type="application/pdf" className="pointer-events-none" />}
            <span>{file.file.name}</span>
            <button onClick={() => removeFile(file.id)} aria-label={`移除 ${file.file.name}`}><X className="w-3 h-3" /></button>
          </div>
        ))}
        {uploadedFiles.length < 5 && (
          <label className="ld-add">
            <ImagePlus className="w-5 h-5" strokeWidth={1.5} />
            <span>{isPost ? '加照片' : '加圖紙'}</span>
            <span className="n">{uploadedFiles.length}/5</span>
            <input type="file" className="hidden" multiple accept="image/*,application/pdf" onChange={handleFileSelect} />
          </label>
        )}
      </div>
    </>
  );

  return (
    <div className="ld-app">
      <div className="ld-shell">
        {/* ===== 頂部 ===== */}
        <header className="ld-top">
          <div className="ld-brand">
            <img src="/logo.png" alt="" />
            <h1>社群文案編輯</h1>
            <span className="en hidden sm:inline">Copywriting</span>
          </div>
          <div className="ld-mode" role="group" aria-label="文案類型">
            <button aria-pressed={!isPost && isRental} onClick={() => switchToListing(ListingMode.RENTAL)}>租賃</button>
            <button aria-pressed={!isPost && !isRental} onClick={() => switchToListing(ListingMode.SALE)}>買賣</button>
            <button aria-pressed={isPost} onClick={() => switchTo({ format: postFormat }, () => setAppMode('POST'))}>一般貼文</button>
          </div>
          <div className="ld-actions">
            <button className="ld-btn" onClick={() => { setShowSaved(s => !s); setShowSettings(false); }} aria-expanded={showSaved}>
              <BookmarkCheck className="w-3.5 h-3.5" /> 已儲存 <span className="n text-[var(--ink-mute)]">{savedListings.length}</span>
            </button>
            <button className="ld-btn" onClick={saveCurrentListing} disabled={!generatedText}><BookmarkPlus className="w-3.5 h-3.5" /> 儲存</button>
            <button className="ld-primary" onClick={copyToClipboard} disabled={!generatedText}>
              {copied ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}{copied ? '已複製' : '複製貼文'}
            </button>
            <button className="ld-icon" onClick={() => { setShowSettings(s => !s); setShowSaved(false); }} aria-label="設定：台灣用語、hashtag 與我的範文" aria-expanded={showSettings}>
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </header>

        {showSaved && (
          <div className="ld-popover" role="dialog" aria-label="已儲存文案">
            <h3>已儲存文案 <button className="ld-icon" onClick={() => setShowSaved(false)} aria-label="關閉"><X className="w-4 h-4" /></button></h3>
            {savedListings.length === 0 && <p className="ld-hint">還沒有儲存的文案。生成後按上方「儲存」就會出現在這裡。</p>}
            <div className="flex flex-col">
              {savedListings.map((listing) => (
                <div key={listing.id} className="flex items-center gap-2 py-2 border-t border-[var(--line-soft)] first:border-t-0">
                  <span className="ld-chip !py-0 !px-2 !text-[11px]">{listing.kind === 'POST' ? '貼文' : listing.mode === ListingMode.RENTAL ? '租賃' : '買賣'}</span>
                  <span className="flex-1 truncate text-[13px]">{listing.title}</span>
                  <button className="text-[13px] text-[var(--g)]" onClick={() => loadSavedListing(listing)}>載入</button>
                  <button className="text-[var(--ink-mute)] hover:text-[var(--err)]" onClick={() => deleteSavedListing(listing.id)} aria-label={`刪除 ${listing.title}`}><Trash2 className="w-3.5 h-3.5" /></button>
                </div>
              ))}
            </div>
          </div>
        )}

        {showSettings && (
          <div className="ld-popover" role="dialog" aria-label="設定">
            <h3>設定 <button className="ld-icon" onClick={() => setShowSettings(false)} aria-label="關閉"><X className="w-4 h-4" /></button></h3>
            <div className="ld-section">
              <h3>台灣用語對照 <span className="flex gap-3"><button className="text-[12px] text-[var(--ink-note)]" onClick={resetTerminology}>重置</button><button className="text-[12px] text-[var(--g)]" onClick={addTerminology}>新增</button></span></h3>
              <div className="flex flex-col gap-1.5 max-h-56 overflow-y-auto">
                {terminology.map((item) => (
                  <div key={item.id} className="flex items-center gap-1.5">
                    <input value={item.japanese} onChange={(e) => updateTerminology(item.id, 'japanese', e.target.value)} placeholder="日文" className="ld-textarea !min-h-0 !py-1" aria-label="日文" />
                    <ArrowRight className="w-3.5 h-3.5 shrink-0 text-[var(--ink-mute)]" />
                    <input value={item.taiwanese} onChange={(e) => updateTerminology(item.id, 'taiwanese', e.target.value)} placeholder="台灣用語" className="ld-textarea !min-h-0 !py-1" aria-label="台灣用語" />
                    <button onClick={() => removeTerminology(item.id)} className="text-[var(--ink-mute)] hover:text-[var(--err)] shrink-0" aria-label="刪除這組"><X className="w-3.5 h-3.5" /></button>
                  </div>
                ))}
              </div>
            </div>
            <div className="ld-section">
              <h3>租賃 Hashtag</h3>
              <textarea value={hashtags.rental} onChange={(e) => setHashtags(prev => ({ ...prev, rental: e.target.value }))} className="ld-textarea" />
            </div>
            <div className="ld-section">
              <h3>買賣 Hashtag</h3>
              <textarea value={hashtags.sale} onChange={(e) => setHashtags(prev => ({ ...prev, sale: e.target.value }))} className="ld-textarea" />
            </div>
            <div className="ld-section">
              <h3>公司商號 <small>按「插入商號」時插入這段</small></h3>
              <textarea value={companyInfo} onChange={(e) => setCompanyInfo(e.target.value)} className="ld-textarea" />
              <button className="text-[12px] text-[var(--ink-note)] mt-1" onClick={() => setCompanyInfo(DEFAULT_COMPANY_INFO)}>恢復預設</button>
            </div>
            <div className="ld-section">
              <h3>我的範文 <small>一般貼文可參考你的口吻</small></h3>
              <textarea value={mySamples} onChange={(e) => setMySamples(e.target.value)} className="ld-textarea !min-h-[120px]" placeholder="貼上 2–5 篇你自己寫、覺得最像你的貼文，篇與篇之間空一行" />
            </div>
          </div>
        )}

        <div className="ld-body">
          {/* ===== 左欄：輸入 ===== */}
          <aside className="ld-aside">
            <div className="ld-scroll">
              {isPost ? (
                <>
                  <div className="ld-section">
                    <h3>這篇想說什麼</h3>
                    <textarea value={postTopic} onChange={(e) => setPostTopic(e.target.value)} className="ld-textarea !min-h-[110px]" placeholder="例如：最近幫三組客人找房，都卡在保證公司審查，想整理最常被拒的原因" />
                  </div>
                  <div className="ld-section">
                    <h3>類型</h3>
                    <div className="ld-chips">
                      {(Object.keys(POST_KIND_LABELS) as PostKind[]).map(kind => (
                        <button key={kind} className="ld-chip" aria-pressed={postKind === kind} onClick={() => setPostKind(kind)}>{POST_KIND_LABELS[kind]}</button>
                      ))}
                    </div>
                  </div>
                  <div className="ld-section">
                    <h3>素材 <small>事實只會從這裡取</small></h3>
                    <textarea value={postMaterials} onChange={(e) => setPostMaterials(e.target.value)} className="ld-textarea" placeholder="筆記、數字、網址內容、對話重點⋯" />
                    <div className="mt-2">{uploader}</div>
                  </div>
                  <div className="ld-section">
                    <h3>口吻</h3>
                    <label className="flex items-center justify-between gap-3 border border-[var(--line)] rounded px-3 py-2 cursor-pointer">
                      <span className="text-[13px]">參考我以前的貼文<span className="ld-hint block !mt-0">{mySamples.trim() ? `已貼上 ${mySamples.trim().split(/\n\s*\n/).length} 篇範文` : '先到右上角設定貼上範文'}</span></span>
                      <input type="checkbox" checked={useSamples} onChange={(e) => setUseSamples(e.target.checked)} disabled={!mySamples.trim()} className="accent-[var(--g)] w-4 h-4" />
                    </label>
                  </div>
                </>
              ) : (
                <>
                  <div className="ld-section">
                    <h3>物件圖紙 <small>AI 會讀出資料並判斷租賃或買賣</small></h3>
                    {uploader}
                    <textarea value={supplementaryText} onChange={(e) => setSupplementaryText(e.target.value)} className="ld-textarea !min-h-[56px]" placeholder="或貼上 SUUMO、at home 的物件說明" />
                    <button onClick={handleAnalyze} disabled={isAnalyzing || (uploadedFiles.length === 0 && !supplementaryText)} className="ld-btn w-full justify-center mt-2 !text-[var(--g)] !border-[var(--g-line)]">
                      {isAnalyzing ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> 正在讀取資料⋯</> : <><ScanSearch className="w-3.5 h-3.5" /> AI 讀取資料</>}
                    </button>
                    {modeDetectionNotice && <p className="ld-notice mt-2">{modeDetectionNotice}，下面的資料有錯直接改。</p>}
                  </div>

                  <div className="ld-section">
                    <h3>交通</h3>
                    <div className="ld-grid3">
                      {field('line', '路線', '多條用頓號分隔')}
                      {field('station', '車站', '可多個')}
                      {field('walkTime', '徒步分', '5, 14')}
                    </div>
                  </div>

                  <div className="ld-section">
                    <h3>價格</h3>
                    <div className="ld-grid2">
                      {field('price', isRental ? '租金' : '售價', isRental ? '112,000円' : '3,799万円')}
                      {field('managementFee', '管理費', '8,000円')}
                      {isRental ? <>{field('keyMoney', '禮金', '1個月')}{field('deposit', '押金', '1個月')}</> : field('repairFund', '修繕積立金', '21,000円')}
                    </div>
                  </div>

                  <div className="ld-section">
                    <h3>物件</h3>
                    <div className="ld-grid2">
                      {field('layout', '格局', '1DK')}
                      {field('size', '專有面積 ㎡')}
                      {field('floor', '所在樓層')}
                      {field('age', '築年月', '2010年10月')}
                      {!isRental && <>{field('balconySize', '陽台 ㎡', '3.64')}{field('totalFloors', '全棟層數', '地上7階')}{field('renovationDate', '翻新完工', '2025年11月', true)}</>}
                      {field('moveInDate', isRental ? '入居可能日' : '引渡可能日', isRental ? '即入居' : '相談', true)}
                      {field('address', '地址', '東京都新宿区⋯', true)}
                    </div>
                    <p className="ld-hint">地址只用來判斷地區，文案只會寫到區，不會出現完整地址。</p>
                  </div>

                  <div className="ld-section">
                    <h3>特色重點</h3>
                    <textarea value={propertyData.features} onChange={(e) => handleInputChange('features', e.target.value)} className="ld-textarea" placeholder="設備與優點，用頓號分隔" />
                  </div>

                  {isRental && (
                    <div className="ld-section">
                      <h3>適合族群 <small>只刊登你勾選的項目</small></h3>
                      <div className="ld-chips">
                        {SUITABLE_AUDIENCE_OPTIONS.map((audience) => {
                          const selected = suitableAudiences.includes(audience);
                          return (
                            <button key={audience} className="ld-chip" aria-pressed={selected} onClick={() => setSuitableAudiences(prev => selected ? prev.filter(item => item !== audience) : [...prev, audience])}>{audience}</button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="ld-gen">
              {!isPost && (
                <div className="flex items-center gap-2 text-[13px] text-[var(--ink-note)]">
                  版本
                  <div className="ld-vseg" role="group" aria-label="一次生成幾個版本">
                    {[1, 2, 3].map(n => <button key={n} aria-pressed={generateCount === n} onClick={() => setGenerateCount(n)}>{n}</button>)}
                  </div>
                </div>
              )}
              <button className="ld-primary" onClick={handleGenerate} disabled={activeGenerating}>
                {activeGenerating ? <><Loader2 className="w-4 h-4 animate-spin" /> 生成中</> : <><Wand2 className="w-4 h-4" /> {generatedText ? '重新生成' : '生成'}</>}
              </button>
            </div>
          </aside>

          {/* ===== 右側：編輯 ===== */}
          <section className="ld-main">
            <div className="ld-switch" role="group" aria-label={isPost ? '貼文版型' : '文案風格'}>
              {isPost
                ? (Object.keys(POST_FORMAT_LABELS) as PostFormat[]).map(format => (
                    <button key={format} aria-pressed={postFormat === format} onClick={() => switchTo({ format }, () => setPostFormat(format))}>{POST_FORMAT_LABELS[format]}{statusMark(keyFor({ format }))}</button>
                  ))
                : styleOptions.map(opt => (
                    <button key={opt.v} aria-pressed={copyStyle === opt.v} onClick={() => switchTo({ style: opt.v }, () => setCopyStyle(opt.v))}>{opt.label}{statusMark(keyFor({ style: opt.v }))}</button>
                  ))}
            </div>

            <div className="ld-sub">
              <div className="grp" role="group" aria-label="語氣">
                <span>語氣</span>
                {(Object.keys(TONE_LABELS) as Tone[]).map(t => <button key={t} className="ld-chip" aria-pressed={tone === t} onClick={() => setTone(t)}>{TONE_LABELS[t]}</button>)}
              </div>
              <div className="grp" role="group" aria-label="發到哪些平台">
                <span>發到</span>
                {PLATFORMS.map(p => <button key={p.id} className="ld-chip" aria-pressed={targetPlatforms.includes(p.id)} onClick={() => togglePlatform(p.id)}>{p.label}</button>)}
              </div>
              {generatedText && (
                <div className="tools">
                  <button className="ld-btn" onClick={() => setShowCoach(s => !s)} aria-expanded={showCoach}><SlidersHorizontal className="w-3.5 h-3.5" /> 調整全文</button>
                  <button className="ld-icon" onClick={handleUndo} disabled={activeLanguage !== 'ZH' || historyIndex <= 0} aria-label="復原"><Undo2 className="w-3.5 h-3.5" /></button>
                  <button className="ld-icon" onClick={handleRedo} disabled={activeLanguage !== 'ZH' || historyIndex >= textHistory.length - 1} aria-label="重做"><Redo2 className="w-3.5 h-3.5" /></button>
                </div>
              )}
            </div>

            {!isPost && copyStyle === CopyStyle.TEMPLATE && (
              <div className="ld-templates" role="group" aria-label="黑白版型">
                <label className="flex items-center gap-1.5 text-[12.5px] text-[var(--ink-soft)] whitespace-nowrap cursor-pointer pr-3 mr-1 border-r border-[var(--line)]">
                  <input type="checkbox" checked={templateEmoji} onChange={(e) => setTemplateEmoji(e.target.checked)} className="accent-[var(--g)]" /> 少量 emoji
                </label>
                <span>版型</span>
                {COPY_TEMPLATES.map(t => <button key={t.id} className="ld-chip" aria-pressed={templateId === t.id} onClick={() => switchTo({ style: CopyStyle.TEMPLATE, template: t.id }, () => setTemplateId(t.id))}>{t.name}{statusMark(keyFor({ style: CopyStyle.TEMPLATE, template: t.id }))}</button>)}
              </div>
            )}

            {generatedText && variants.length === 0 && (
              <div className="ld-tabs" role="tablist" aria-label="平台與語言版本">
                {versionTabs.map(([lang, label]) => {
                  const m = measure(lang);
                  const pending = lang === 'XHS' && !xhsVersion;
                  return (
                    <button key={lang} role="tab" className="tab" aria-selected={activeLanguage === lang} onClick={() => { setCheckResults(null); if (pending) { if (!isAdaptingPlatforms) handleGenerateXiaohongshu(); } else setActiveLanguage(lang); }}>
                      {label}
                      {pending ? (isAdaptingPlatforms || isGeneratingXhs ? <Loader2 className="w-3 h-3 animate-spin" /> : <span className="text-[11px] text-[var(--g)]">產生</span>) : <span className={`ld-dot ${m.level}`} />}
                    </button>
                  );
                })}
                {isAdaptingPlatforms && <span className="text-[12px] text-[var(--ink-mute)] flex items-center gap-1 whitespace-nowrap"><Loader2 className="w-3 h-3 animate-spin" /> 正在產生平台版本</span>}
                {activeLanguage === 'XHS' && xhsVersion && (
                  <div className="ld-script" role="group" aria-label="字形">
                    {([['SC', '簡體'], ['TC', '繁體']] as const).map(([script, label]) => (
                      <button key={script} aria-pressed={xhsScript === script} onClick={() => { setXhsScript(script); setCheckResults(null); }}>{label}</button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {showCoach && generatedText && (
              <div className="ld-popover !top-auto !mt-0 !right-4" style={{ top: 'auto' }} role="dialog" aria-label="調整全文">
                <h3>調整全文 <button className="ld-icon" onClick={() => setShowCoach(false)} aria-label="關閉"><X className="w-4 h-4" /></button></h3>
                {activeLanguage !== 'ZH' && <p className="ld-notice mb-3">調整全文只適用主文。<button className="text-[var(--g)] ml-1" onClick={() => setActiveLanguage('ZH')}>回主文</button></p>}
                <fieldset disabled={activeLanguage !== 'ZH' || isRewriting} className="flex flex-col gap-3 disabled:opacity-50">
                  <div className="ld-section"><h3>快速調整 <small>一次只做一件事</small></h3>
                    <div className="grid grid-cols-2 gap-2">
                      {QUICK_REWRITE_ACTIONS.map(action => <button key={action.label} className="ld-act" onClick={() => handleRewrite(action.instruction, action.maxBodyChars)}>{action.label}<small>{action.description}</small></button>)}
                    </div>
                  </div>
                  <div className="ld-section"><h3>局部修改 <small>其他區塊不動</small></h3>
                    <div className="grid grid-cols-2 gap-2">
                      <button className="ld-act" onClick={handleGenerateHooks} disabled={isGeneratingHooks}>{isGeneratingHooks ? '產生中⋯' : '更換標題'}<small>選一個取代原標題</small></button>
                      {SECTION_REWRITE_ACTIONS.filter(action => action.label !== '修改開場' || copyStyle !== CopyStyle.CLASSIC).map(action => <button key={action.label} className="ld-act" onClick={() => handleRewrite(action.instruction)}>{action.label}<small>{action.description}</small></button>)}
                    </div>
                  </div>
                  <div className="ld-section"><h3>自訂指令</h3>
                    <div className="flex gap-1.5">
                      <textarea ref={rewriteInputRef} rows={1} value={customRewritePrompt} onChange={(e) => setCustomRewritePrompt(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) { e.preventDefault(); handleRewrite(customRewritePrompt); } }}
                        className="ld-textarea !min-h-0 flex-1" placeholder="例如：設備順序改成生活便利性優先" />
                      <button className="ld-primary !px-3" onClick={() => handleRewrite(customRewritePrompt)} disabled={!customRewritePrompt.trim()} aria-label="送出指令"><SendHorizontal className="w-3.5 h-3.5" /></button>
                    </div>
                    <p className="ld-hint">只想改一段？直接在文案裡反白那段文字。</p>
                  </div>
                </fieldset>
              </div>
            )}

            <div className="ld-canvas" onMouseDown={(e) => { if (e.target === e.currentTarget) { setSelection(null); setCaretMenu(null); } }}>
              {variants.length > 0 ? (
                <>
                  <p className="max-w-[640px] mx-auto mb-3 flex justify-between text-[13px] text-[var(--ink-note)]">挑一個版本（共 {variants.length} 版）<button onClick={() => setVariants([])}>取消</button></p>
                  {variants.map((v, i) => (
                    <div key={i} className="ld-sheet">
                      <span className="ld-tag">版本 {String.fromCharCode(65 + i)}</span>
                      <div className="whitespace-pre-wrap text-[14px] leading-[1.85] max-h-[320px] overflow-y-auto">{v}</div>
                      <div className="ld-foot"><span className="n">{countChars(v)} 字</span><button className="ld-primary ml-auto" onClick={() => selectVariant(v)}>使用這版</button></div>
                    </div>
                  ))}
                </>
              ) : generatedText ? (
                <>
                  <div className="ld-sheet">
                    <span className="ld-tag">{versionTabs.find(([lang]) => lang === activeLanguage)?.[1] || '主文'}{activeLanguage === 'XHS' ? '・第一行貼到標題欄' : ''}</span>
                    {isRewriting && <div className="absolute inset-0 bg-white/70 flex items-center justify-center z-10"><Loader2 className="w-6 h-6 animate-spin text-[var(--g)]" /></div>}
                    {activeGenerating && <p className="ld-notice mb-3 flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" /> 正在用最新資料重寫這個版本，完成後自動換上；舊版本可以按復原找回。</p>}
                    <textarea
                      ref={editorRef}
                      value={activeText}
                      onChange={(e) => { setSelection(null); updateActiveText(e.target.value); }}
                      onMouseDown={(e) => { setSelection(null); setCaretMenu(null); dragStartRef.current = { x: e.clientX, y: e.clientY }; }}
                      onMouseUp={(e) => handleEditorSelect(e)}
                      onKeyUp={(e) => { if (e.shiftKey) handleEditorSelect(e); }}
                      onContextMenu={(e) => {
                        if (suggestion) return;
                        e.preventDefault();
                        const el = e.currentTarget;
                        if (el.selectionStart !== el.selectionEnd) handleEditorSelect(e, true);
                        else setCaretMenu({ pos: el.selectionStart, x: e.clientX, y: e.clientY });
                      }}
                      className="ld-editor"
                      aria-label="文案內容"
                    />
                    {(() => {
                      const m = measure(activeLanguage);
                      const ratio = m.max ? Math.min(m.used / m.max, 1) : 0;
                      return (
                        <div className="ld-foot">
                          {m.max ? <div className="ld-ruler" aria-hidden="true"><i className={m.level === 'ok' ? '' : m.level} style={{ width: `${ratio * 100}%` }} /></div> : <div className="flex-1" />}
                          <span className="n">{m.label} {m.used.toLocaleString()}{m.max ? ` / ${m.max.toLocaleString()}` : ''} 字</span>
                          <button className="ld-btn" onClick={() => insertCompanyInfo()} disabled={isRewriting || !companyInfo.trim()} title="插在文末、hashtag 之前；也可以在文案裡按右鍵插在任意位置">插入商號</button>
                          <button className="ld-btn" onClick={handlePrePublishCheck} disabled={isRewriting}><CheckCircle2 className="w-3.5 h-3.5" /> 發文前檢查</button>
                          {m.note && <p className={`note ${m.level !== 'ok' ? 'wn' : ''}`}>{m.note}</p>}
                          <p className="note flex flex-wrap items-center gap-2">
                            其他版本
                            <button className="ld-chip" onClick={() => handleTranslate('JA')} disabled={isRewriting}>{isTranslating === 'JA' ? '翻譯中⋯' : translatedVersions.JA ? '更新日文' : '日文'}</button>
                            <button className="ld-chip" onClick={() => handleTranslate('EN')} disabled={isRewriting}>{isTranslating === 'EN' ? '翻譯中⋯' : translatedVersions.EN ? '更新英文' : '英文'}</button>
                            <button className="ld-chip" onClick={handleGenerateXiaohongshu} disabled={isRewriting}>{isGeneratingXhs ? '產生中⋯' : xhsVersion ? '更新小紅書' : '小紅書'}</button>
                          </p>
                        </div>
                      );
                    })()}
                  </div>

                  {hookOptions.length > 0 && (
                    <div className="ld-card">
                      <h4>選一個取代目前標題 <button onClick={() => setHookOptions([])} className="text-[12px] text-[var(--ink-mute)]">關閉</button></h4>
                      <div className="flex flex-col gap-1.5">
                        {hookOptions.map((h, i) => <button key={i} className="ld-act" onClick={() => applyHook(h)}>{h}</button>)}
                      </div>
                    </div>
                  )}

                  {checkResults && (
                    <div className="ld-card">
                      <h4>發文前檢查・{checkTarget} <button onClick={() => setCheckResults(null)} className="text-[12px] text-[var(--ink-mute)]">關閉</button></h4>
                      <div className="flex flex-col gap-1.5">
                        {checkResults.map((issue, i) => (
                          <p key={i} className="flex items-start gap-2 text-[13px] text-[var(--ink-soft)]">
                            <span className={`ld-dot mt-2 ${issue.level === 'pass' ? 'ok' : issue.level === 'warn' ? 'wn' : 'er'}`} />{issue.message}
                          </p>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              ) : activeGenerating ? (
                <div className="ld-empty"><Loader2 className="w-6 h-6 animate-spin mx-auto mb-3 text-[var(--g)]" /><h2>生成中</h2><p>{generateCount > 1 && !isPost ? `正在寫 ${generateCount} 個版本` : '大約需要 10–20 秒，可以先切到其他風格看'}</p></div>
              ) : activeBundle?.error ? (
                <div className="ld-empty"><h2>這個版本沒有產生成功</h2><p>{activeBundle.error}</p><button className="ld-primary mt-4" onClick={retryCurrent}>重試</button></div>
              ) : !isPost && copyStyle === CopyStyle.TEMPLATE ? (
                <div className="ld-gallery">
                  {COPY_TEMPLATES.map(t => (
                    <button key={t.id} aria-pressed={templateId === t.id} onClick={() => switchTo({ style: CopyStyle.TEMPLATE, template: t.id }, () => setTemplateId(t.id))}>
                      <b>{t.name}</b><small>{t.description}</small>
                      <pre>{renderTemplatePreview(t, isRental)}</pre>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="ld-empty">
                  <h2>{isPost ? '寫下這篇想說什麼' : '上傳圖紙或填好資料'}</h2>
                  <p>{isPost ? '左邊寫好主題與素材，選好版型、語氣和平台，再按「生成」。' : '左邊上傳物件圖紙讓 AI 讀出資料，確認後選好風格、語氣和平台，再按「生成」。'}</p>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* 選取文字：浮動工具列與右鍵選單 */}
      {selection && !selection.menu && (
        <div className="ld-tb" style={{ left: clampX(selection.x, 360), top: Math.max(8, selection.y - 48) }} onMouseDown={(e) => e.preventDefault()}>
          {SELECTION_ACTIONS.slice(0, 3).map(([label, instruction]) => <button key={label} onClick={() => runSelectionRewrite(instruction)}>{label}</button>)}
          {TONE_ACTIONS.map(([label, instruction]) => <button key={label} onClick={() => runSelectionRewrite(instruction)}>{label}</button>)}
          <button onClick={() => setSelection(prev => prev && { ...prev, menu: true })} aria-label="更多改寫選項">⋯</button>
        </div>
      )}
      {selection && selection.menu && (
        <div className="ld-menu" style={{ left: clampX(selection.x + 110, 220), top: Math.min(selection.y + 6, window.innerHeight - 380) }}>
          {SELECTION_ACTIONS.map(([label, instruction]) => <button key={label} onMouseDown={(e) => e.preventDefault()} onClick={() => runSelectionRewrite(instruction)}>{label}</button>)}
          <hr />
          {TONE_ACTIONS.map(([label, instruction]) => <button key={label} onMouseDown={(e) => e.preventDefault()} onClick={() => runSelectionRewrite(instruction)}>換成{label}語氣</button>)}
          <hr />
          <button onMouseDown={(e) => e.preventDefault()} onClick={() => insertCompanyInfo(selection.end)}>在選取文字後插入商號</button>
          <hr />
          <form className="px-1 pb-1" onSubmit={(e) => { e.preventDefault(); runSelectionRewrite(selectionPrompt); }}>
            <input value={selectionPrompt} onChange={(e) => setSelectionPrompt(e.target.value)} placeholder="自訂指令，按 Enter" aria-label="自訂改寫指令" />
          </form>
        </div>
      )}

      {caretMenu && (
        <div className="ld-menu" style={{ left: clampX(caretMenu.x + 110, 220), top: Math.min(caretMenu.y + 6, window.innerHeight - 120) }} role="menu">
          <button role="menuitem" onClick={() => insertCompanyInfo(caretMenu.pos)}>在這裡插入商號</button>
          <button role="menuitem" onClick={() => insertCompanyInfo()}>插在文末</button>
          <hr />
          <p className="px-2.5 py-1 text-[11.5px] text-[var(--ink-mute)]">反白文字再按右鍵，可以改寫那一段</p>
        </div>
      )}

      {/* 改寫預覽：原文劃掉、新寫法綠色，確認才套用 */}
      {suggestion && (
        <div className="ld-sugg" style={{ left: clampX(suggestion.x, 380), top: Math.min(suggestion.y + 14, window.innerHeight - 240) }} role="dialog" aria-label="改寫建議">
          <div className="ld-dim" />
          <div>
            <div className="old">{suggestion.original}</div>
            {isSuggesting
              ? <div className="flex items-center gap-2 text-[13px] text-[var(--ink-note)] mt-1"><Loader2 className="w-3.5 h-3.5 animate-spin" /> 改寫中⋯</div>
              : <div className="new mt-1">{suggestion.text || '（建議整段刪除）'}</div>}
            {suggestion.numbersChanged && !isSuggesting && <p className="text-[12px] text-[var(--err)] mt-1">改寫後的數字和原文不一樣，為避免寫錯價格或分鐘數，已停用套用。可以按「換一個」。</p>}
            <div className="acts">
              <button className="ok" onClick={applySuggestion} disabled={isSuggesting || suggestion.numbersChanged}>套用</button>
              <button onClick={() => runSelectionRewrite(suggestion.instruction)} disabled={isSuggesting}>換一個</button>
              <button onClick={() => setSuggestion(null)}>取消</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default App;
