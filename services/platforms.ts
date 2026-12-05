// 發文平台的字數規則。數字來源：Threads 500 字、IG 說明 2,200 字與 hashtag 30 個為各家整理一致的數字；
// IG／FB 約 125 字後摺疊、小紅書標題 20 字與正文 1,000 字為第三方整理，以 App 內提示為準。

export type PlatformId = 'FB' | 'THREADS' | 'IG' | 'XHS';

export interface PlatformRule {
  id: PlatformId;
  label: string;
  max: number | null;   // 每則字數上限；null 代表沒有實際上限
  fold: number | null;  // 動態牆約多少字後被摺疊
  note: string;
}

export const PLATFORMS: PlatformRule[] = [
  { id: 'FB', label: 'FB', max: null, fold: 125, note: '沒有實際上限；手機版約 125 字後摺疊，重點寫在前面' },
  { id: 'THREADS', label: 'Threads', max: 500, fold: null, note: '每則上限 500 字，超過發不出去；長文請拆成串文' },
  { id: 'IG', label: 'IG', max: 2200, fold: 125, note: '上限 2,200 字、hashtag 最多 30 個；約 125 字後摺疊' },
  { id: 'XHS', label: '小紅書', max: 1000, fold: null, note: '標題 20 字、正文 1,000 字（第三方整理，以 App 內提示為準）' },
];

export const getPlatform = (id: PlatformId): PlatformRule =>
  PLATFORMS.find(platform => platform.id === id) || PLATFORMS[0];

export const countChars = (text: string): number => [...text].length;

// 串文以單獨一行的「———」分隔，每則各自計算字數。
export const THREAD_SEPARATOR = '———';
export const splitThread = (text: string): string[] =>
  text.split(new RegExp(`\\n\\s*${THREAD_SEPARATOR}\\s*\\n`)).map(part => part.trim()).filter(Boolean);

// IG 最多 30 個 hashtag：超過的從後面刪掉，其餘文字不動。
export const capHashtags = (text: string, limit: number): string => {
  let seen = 0;
  return text.replace(/#[^\s#]+/g, tag => (++seen <= limit ? tag : '')).replace(/[ \t]+\n/g, '\n').trimEnd();
};
