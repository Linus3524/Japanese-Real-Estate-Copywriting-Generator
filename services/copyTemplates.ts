// 黑白符號版型：只用單色符號與全形標點排版，不用彩色 emoji。
// skeleton 交給 AI 照著填；{…} 佔位符的意思寫在 TEMPLATE_PLACEHOLDER_GUIDE。
// 聯絡方式、適合族群與 hashtag 不在版型裡，由 buildTemplateFooter() 統一加在文末。

export interface CopyTemplate {
  id: string;
  name: string;
  description: string;
  skeleton: string;
}

export const COPY_TEMPLATES: CopyTemplate[] = [
  {
    id: 'hairline',
    name: '細線',
    description: '細線分三段，資訊與敘述分開',
    skeleton: `{HOOK}
──────────
{AREA}｜{STATION} 徒歩{MIN}分
{LAYOUT}｜{SIZE}㎡｜{FLOOR}
──────────
{NARRATIVE}
──────────
{PRICE}
{FEES}`,
  },
  {
    id: 'index',
    name: '目錄',
    description: '01–04 編號，像雜誌目錄',
    skeleton: `{HOOK}

01　位置
{AREA}・{STATION} 徒歩{MIN}分

02　格局
{LAYOUT}／{SIZE}㎡／{FLOOR}

03　設備
{F1}、{F2}、{F3}

04　費用
{PRICE}
{FEES}`,
  },
  {
    id: 'square',
    name: '方塊清單',
    description: '實心方塊標題，空心方塊列點',
    skeleton: `■ {HOOK}

□ {STATION} 徒歩{MIN}分
□ {LAYOUT}・{SIZE}㎡
□ {F1}
□ {F2}
□ {F3}

{PRICE}
{FEES}`,
  },
  {
    id: 'diamond',
    name: '菱形標籤',
    description: '菱形加兩字標籤，左右對齊',
    skeleton: `◆ {HOOK}

◇ 交通　{STATION} 徒歩{MIN}分
◇ 格局　{LAYOUT}｜{SIZE}㎡
◇ 樓層　{FLOOR}
◇ 費用　{PRICE}

{NARRATIVE}`,
  },
  {
    id: 'spec',
    name: '規格表',
    description: '兩字欄位名對齊，最好掃讀',
    skeleton: `{HOOK}

所在　{AREA}
交通　{STATION} 徒歩{MIN}分
格局　{LAYOUT}
面積　{SIZE}㎡
樓層　{FLOOR}
築年　{YEAR}
費用　{PRICE}

※ {NOTE}`,
  },
  {
    id: 'arrow',
    name: '箭頭',
    description: '三個箭頭帶出最大賣點',
    skeleton: `{HOOK}

→ {STATION}站走 {MIN} 分鐘
→ {F1}
→ {F2}

{LAYOUT}／{SIZE}㎡／{PRICE}`,
  },
  {
    id: 'bracket',
    name: '六角括號',
    description: '標題用【】，欄位用〔〕',
    skeleton: `【{AREA}・{STATION}】
{HOOK}

〔交通〕{STATION} 徒歩{MIN}分
〔格局〕{LAYOUT}・{SIZE}㎡
〔設備〕{F1}・{F2}・{F3}
〔費用〕{PRICE}`,
  },
  {
    id: 'check',
    name: '勾選',
    description: '細勾號列設備，條件收在最後一行',
    skeleton: `{HOOK}

✓ {F1}
✓ {F2}
✓ {F3}
✓ {F4}

{STATION} 徒歩{MIN}分｜{LAYOUT}｜{PRICE}`,
  },
  {
    id: 'star',
    name: '星點',
    description: '四角星框地名，敘述先行',
    skeleton: `✦ {AREA} ✦

{NARRATIVE}

　{LAYOUT}｜{SIZE}㎡
　{STATION} 徒歩{MIN}分
　{PRICE}

✧ {F1}・{F2}・{F3}`,
  },
  {
    id: 'route',
    name: '圓點動線',
    description: '從出站到進門，照動線介紹',
    skeleton: `{HOOK}

● 出站
　{STATION}，走路 {MIN} 分鐘
● 進門
　{LAYOUT}，{SIZE}㎡，{FLOOR}
● 生活
　{F1}、{F2}、{F3}
○ 費用
　{PRICE}
　{FEES}`,
  },
  {
    id: 'slash',
    name: '斜線短版',
    description: '一行斜線帶完條件，適合 Threads',
    skeleton: `{HOOK}

{STATION}／{MIN}分／{LAYOUT}／{SIZE}㎡

{NARRATIVE}

{PRICE}`,
  },
  {
    id: 'note',
    name: '米字註記',
    description: '敘述在前，條件用 ※ 收尾',
    skeleton: `{HOOK}

{NARRATIVE}

※ {STATION} 徒歩{MIN}分
※ {LAYOUT}・{SIZE}㎡・{FLOOR}
※ {PRICE}`,
  },
  {
    id: 'quote',
    name: '引號欄位',
    description: '標題用「」，欄位用『』',
    skeleton: `「{HOOK}」

『位置』{AREA}，{STATION} 徒歩{MIN}分
『空間』{LAYOUT}，{SIZE}㎡
『亮點』{F1}、{F2}
『費用』{PRICE}`,
  },
  {
    id: 'bar',
    name: '粗線區塊',
    description: '左側粗線分段，像筆記本',
    skeleton: `▍{HOOK}

{NARRATIVE}

▍物件
{LAYOUT}｜{SIZE}㎡｜{FLOOR}
{STATION} 徒歩{MIN}分

▍費用
{PRICE}
{FEES}`,
  },
  {
    id: 'dotted',
    name: '點線框',
    description: '上下點線框住條件，設備放框外',
    skeleton: `{HOOK}
┈┈┈┈┈┈┈┈┈┈
{STATION}　徒歩{MIN}分
{LAYOUT}　{SIZE}㎡
{PRICE}
┈┈┈┈┈┈┈┈┈┈
{F1}／{F2}／{F3}`,
  },
];

export const DEFAULT_TEMPLATE_ID = COPY_TEMPLATES[0].id;

export const getTemplate = (id: string): CopyTemplate =>
  COPY_TEMPLATES.find(template => template.id === id) || COPY_TEMPLATES[0];

export const TEMPLATE_PLACEHOLDER_GUIDE = `
{HOOK}：第一句，12–24 字，用這間物件最有辨識度的事實開場（車站分鐘數、翻新、格局、設備擇一），不要口號。
{AREA}：地區，只寫到區（已提供在 AREA 欄位）。
{STATION}／{MIN}：徒步時間最短的車站與分鐘數；車站名照資料原文。
{LAYOUT}／{SIZE}／{FLOOR}／{YEAR}：格局、專有面積、樓層（例如 4樓／5層）、築年（例如 1989年築）。
{PRICE}：租賃寫「租金 98,000円」；買賣寫「售價 3,799万円」。
{FEES}：租賃寫「管理費 5,000円｜禮金 1個月｜押金 1個月」；買賣寫「管理費 15,600円｜修繕積立金 21,000円」。
{F1}–{F4}：資料中最實用的設備或優點，每個 2–8 字，依重要性排序。
{NARRATIVE}：1–2 句短敘述，只寫資料或照片能確認的生活場景與空間特色。
{NOTE}：一則實用補充，例如入居時期、翻新完工日；沒有就整行刪掉。
`.trim();

// 預覽用的範例資料：只用在版型挑選畫面，不會送給 AI。
const PREVIEW_VALUES: Record<string, string> = {
  HOOK: '蓮根站走 11 分鐘，十月剛整間翻新完',
  AREA: '板橋区',
  STATION: '蓮根',
  MIN: '11',
  LAYOUT: '2LDK+W',
  SIZE: '54.96',
  FLOOR: '4樓／5層',
  YEAR: '1989年築',
  PRICE: '售價 3,799万円',
  FEES: '管理費 15,600円｜修繕積立金 21,000円',
  F1: '全室翻新',
  F2: '浴室乾燥機',
  F3: '洗碗機',
  F4: '步入式衣櫃',
  NARRATIVE: '客廳朝南，有一整面凸窗。廚房、衛浴和地板都換過了。',
  NOTE: '翻新預計 2026年10月完工',
};

const RENTAL_PREVIEW_VALUES: Record<string, string> = {
  PRICE: '租金 98,000円',
  FEES: '管理費 5,000円｜禮金 1個月｜押金 1個月',
};

export const renderTemplatePreview = (template: CopyTemplate, isRental: boolean): string => {
  const values = isRental ? { ...PREVIEW_VALUES, ...RENTAL_PREVIEW_VALUES } : PREVIEW_VALUES;
  return template.skeleton.replace(/\{([A-Z0-9]+)\}/g, (_, key: string) => values[key] ?? '');
};

interface FooterOptions {
  isRental: boolean;
  audiences: string[];
  hashtags: string;
}

// 黑白版型的固定尾段：與版型同樣不用彩色 emoji。
export const buildTemplateFooter = ({ isRental, audiences, hashtags }: FooterOptions): string => {
  const lines = [
    '──────────',
    isRental ? '在日台灣人仲介 Linus' : '台灣人仲介 Linus',
    isRental ? '全中文協助租屋、水電瓦斯與網路開通' : '貸款協助・資料準備・價格協商',
    '',
    'Line：linus0922',
    'WeChat：linus352410',
    '※ Facebook 私訊偶爾會漏接，傳訊後請在文章下方留言提醒我',
  ];
  if (isRental && audiences.length > 0) {
    lines.push('', `可相談｜${audiences.join('・')}`);
  }
  if (hashtags.trim()) {
    lines.push('', hashtags.trim());
  }
  return lines.join('\n');
};
