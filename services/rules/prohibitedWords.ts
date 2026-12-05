// 小紅書／中國平台違禁詞檢查：在瀏覽器本地比對，不連網、不花 AI 費用。
// 詞庫原檔來自 guipi888/content-compliance-review（MIT，見同資料夾 LICENSE），保持原樣以便日後直接替換更新。
// 詞庫是簡體字，只適合檢查簡體的小紅書版文案。
import generalWords from './prohibited-words/general.md?raw';
import xiaohongshuWords from './prohibited-words/xiaohongshu.md?raw';

export interface ProhibitedHit {
  word: string;
  category: string;
  level: 'P0' | 'P1';
}

interface WordCategory {
  category: string;
  level: 'P0' | 'P1';
  words: string[];
}

// 格式：「## N. 類別名」開新類別，「**等级**：P0」指定等級（缺省 P1），「**违禁词**：」後的列點為詞。
const parseWordList = (markdown: string): WordCategory[] =>
  markdown.split(/\n##\s+\d+\.\s+/).slice(1).flatMap(part => {
    const [title, ...lines] = part.trim().split('\n');
    let level: 'P0' | 'P1' = 'P1';
    let collecting = false;
    const words: string[] = [];
    for (const raw of lines) {
      const line = raw.trim();
      if (line.startsWith('**等级**：')) {
        level = line.includes('P0') ? 'P0' : 'P1';
        collecting = false;
      } else if (line.startsWith('**违禁词**：')) {
        collecting = true;
      } else if (line.startsWith('**')) {
        collecting = false;
      } else if (collecting && line.startsWith('- ')) {
        const body = line.slice(2).replace(/^\*\*[^*]+\*\*[：:]\s*/, '');
        for (const word of body.split(/[、，,；;]/)) {
          const clean = word.trim().replace(/^\*+|\*+$/g, '').trim();
          if (clean && clean.length <= 20) words.push(clean);
        }
      }
    }
    return words.length ? [{ category: title.trim(), level, words }] : [];
  });

const XIAOHONGSHU_CATEGORIES = [...parseWordList(generalWords), ...parseWordList(xiaohongshuWords)];

// 「vx」這類短縮寫要求前後不是英數字，避免誤判網址或代碼裡的子字串。
const toPattern = (word: string): RegExp => {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return /^[A-Za-z0-9]+$/.test(word)
    ? new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, 'i')
    : new RegExp(escaped);
};

export const findXiaohongshuProhibitedWords = (text: string): ProhibitedHit[] => {
  const seen = new Set<string>();
  const hits: ProhibitedHit[] = [];
  for (const { category, level, words } of XIAOHONGSHU_CATEGORIES) {
    for (const word of words) {
      if (seen.has(word) || !toPattern(word).test(text)) continue;
      seen.add(word);
      hits.push({ word, category, level });
    }
  }
  return hits.sort((a, b) => (a.level === b.level ? 0 : a.level === 'P0' ? -1 : 1));
};
