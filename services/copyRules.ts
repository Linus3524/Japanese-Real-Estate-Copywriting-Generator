// 文案寫作規則：AI 套話、中國用語、標點與隱私。
// 生成與改寫的提示詞共用 buildWritingRules()，發文前檢查共用 find*() 系列函式，
// 兩邊用同一份清單，避免「提示詞禁止了、檢查卻沒抓」的落差。
// 套話與用語清單參考 speak-human-tw、shuorenhua-zh-tw（皆 MIT），來源見 THIRD_PARTY_NOTICES.md。

export interface RuleHit {
  match: string;
  hint: string;
}

// --- AI 套話：生成時禁止、檢查時標示 ---
// 只收房仲貼文實際會出現的類型；每條都附改法，檢查結果直接顯示給使用者。
const AI_PHRASES: { pattern: RegExp; hint: string }[] = [
  { pattern: /值得(?:注意|一提)的是/, hint: '刪掉，直接講重點' },
  { pattern: /眾所周知|不可否認|不得不說|毫不誇張地說/, hint: '刪掉，直接講' },
  { pattern: /在(?:當今|這個)[^，。\n]{0,8}(?:時代|社會)/, hint: '時代大帽子，第一句就寫這間物件' },
  { pattern: /隨著[^，。\n]{1,12}的?(?:不斷)?發展/, hint: '時代大帽子，刪掉' },
  { pattern: /總的來說|綜上所述|總而言之/, hint: '罐頭收尾，停在最後一個具體句子即可' },
  { pattern: /希望(?:這篇)?(?:對|能幫到)(?:大家|你|您)/, hint: '對話殘留，刪掉' },
  { pattern: /不僅[^。\n]{1,24}?更/, hint: '「不僅⋯更⋯」改直述' },
  { pattern: /不只是[^。\n]{1,24}?更是/, hint: '「不只是⋯更是⋯」改直述' },
  { pattern: /在[^，。\n]{1,10}與[^，。\n]{1,10}之間取得(?:完美)?平衡|兼顧[^，。\n]{1,8}與/, hint: '空泛平衡句，改成具體條件' },
  { pattern: /至關重要|舉足輕重|意義非凡|前所未有/, hint: '空泛強調，說清楚具體是什麼' },
  { pattern: /理想(?:生活|居所|的家)|夢想中的家|質感生活|品味生活/, hint: '房仲罐頭詞，改寫具體設備或生活場景' },
  { pattern: /生活機能(?:完善|優越|便利|齊全)|機能完善/, hint: '寫出實際有什麼：超市、商店街、藥妝店' },
  { pattern: /交通(?:四通八達|便利|便捷)/, hint: '寫出幾分鐘到哪個大站' },
  { pattern: /鬧中取靜|從容自在|盡享|坐擁|匠心|尊榮|極致/, hint: '浮誇用語，改具體事實' },
  { pattern: /量身打造|為(?:追求|喜歡)[^，。\n]{1,12}的你/, hint: '行銷腔，直接說適合誰' },
  { pattern: /不可錯過|稀有釋出|錯過不再|心動不如馬上行動|手刀/, hint: '催促式行銷，刪掉' },
  { pattern: /打造|賦能|助力/, hint: '中國商業黑話，改「建立」「幫」或整句改寫' },
  { pattern: /首先[^。\n]*其次[^。\n]*最後/, hint: '首先／其次／最後三段式，改自然段落' },
];

// 「不是 A，而是 B」整篇最多一次，單獨計數。
const NOT_BUT_PATTERN = /不是[^，。\n]{1,20}[，,]?\s*而是/g;

export const findAiPhrases = (text: string): RuleHit[] => {
  const hits: RuleHit[] = [];
  for (const { pattern, hint } of AI_PHRASES) {
    const match = text.match(pattern);
    if (match) hits.push({ match: match[0], hint });
  }
  const notBut = text.match(NOT_BUT_PATTERN) || [];
  if (notBut.length > 1) {
    hits.push({ match: `「不是⋯而是⋯」出現 ${notBut.length} 次`, hint: '整篇最多一次，其餘改直述' });
  }
  return hits;
};

// --- 中國用語：一般用語加上房地產用語 ---
// 雙用詞（地鐵、自行車、空調等）不列，避免誤殺；東京的「地鐵」本來就是正式名稱。
const CN_TW_TERMS: [string, string][] = [
  ['視頻', '影片'], ['質量', '品質'], ['信息', '資訊'], ['網絡', '網路'], ['軟件', '軟體'],
  ['屏幕', '螢幕'], ['默認', '預設'], ['性價比', 'CP 值'], ['顏值', '外型'], ['靠譜', '可靠'],
  ['立馬', '馬上'], ['寬帶', '寬頻'], ['出租車', '計程車'], ['公交', '公車'], ['短信', '簡訊'],
  ['小區', '社區'], ['物業', '管理公司'], ['戶型', '格局'], ['樓盤', '建案'], ['二手房', '中古屋'],
  ['首付', '頭期款'], ['按揭', '房貸'], ['精裝修', '全室裝潢'], ['裝修', '裝潢'], ['衛生間', '浴廁'],
  ['交房', '交屋'], ['中介', '仲介'], ['房產證', '權狀'], ['入住率', '入住比例'], ['小夥伴', '朋友'],
];

export const findChinaTerms = (text: string): RuleHit[] =>
  CN_TW_TERMS
    .filter(([cn]) => text.includes(cn))
    // 「裝修」會被「精裝修」包含，已命中長詞時不重複列出短詞。
    .filter(([cn], _, list) => !list.some(([other]) => other !== cn && other.includes(cn) && text.includes(other)))
    .map(([cn, tw]) => ({ match: cn, hint: `台灣慣用「${tw}」` }));

// 直接替換成台灣用語：清單只收不會誤殺的詞，長詞先換（精裝修 先於 裝修）。
export const applyTaiwanTerms = (text: string): string =>
  [...CN_TW_TERMS]
    .sort((a, b) => b[0].length - a[0].length)
    .reduce((result, [cn, tw]) => result.split(cn).join(tw), text);

// --- 標點：中文句子用全形 ---
export const findHalfWidthPunctuation = (text: string): RuleHit[] => {
  const hits: RuleHit[] = [];
  const lines = text.split('\n').filter(line => !line.trim().startsWith('#') && !/https?:\/\//.test(line));
  const joined = lines.join('\n');
  const halfComma = joined.match(/[一-鿿][,!?;:](?=[一-鿿\s]|$)/g) || [];
  if (halfComma.length > 0) {
    hits.push({ match: halfComma.slice(0, 3).join(' '), hint: '中文句子改用全形標點「，！？；：」' });
  }
  if (/\.{3}/.test(joined)) {
    hits.push({ match: '...', hint: '刪節號改用「⋯⋯」' });
  }
  return hits;
};

// --- 隱私：不寫物件名稱與完整地址，只到區 ---
// 「東京都板橋区坂下3-23-8」→「板橋区」；政令指定都市取到區（川崎市中原区），其他市只取市名，
// 不帶出町名。抓不到時回傳空字串，交給 AI 依車站判斷地區。
export const extractArea = (address: string): string => {
  const withoutPrefecture = address.replace(/\s/g, '').replace(/^.*?[都道府県](?=.)/, '');
  const match = withoutPrefecture.match(/^.+?市.+?区|^.+?[区市町村]/);
  return match ? match[0] : '';
};

// 地址裡區名之後的部分（町名、丁目、番地）只要出現在文案就算外洩。
export const findAddressLeak = (text: string, address: string): RuleHit[] => {
  const compactText = text.replace(/\s/g, '');
  const compactAddress = address.replace(/\s/g, '');
  const area = extractArea(compactAddress);
  const detail = area ? compactAddress.slice(compactAddress.indexOf(area) + area.length) : '';
  const hits: RuleHit[] = [];
  if (detail.length >= 3 && compactText.includes(detail)) {
    hits.push({ match: detail, hint: '完整地址不公開，只寫到區（例如：板橋区）' });
  }
  const chome = compactText.match(/\d+丁目|\d+番地?|\d+-\d+-\d+/);
  if (chome && !hits.length) {
    hits.push({ match: chome[0], hint: '看起來是門牌或番地，請確認是否要公開' });
  }
  return hits;
};

// --- 給 AI 的寫作規則：所有風格與改寫共用 ---
export const buildWritingRules = (): string => `
【寫作規則（所有版型共用，優先於下方範本說明）】
1. 隱私：不寫物件名稱、大樓名稱、完整地址、丁目、番地、門牌號碼。地點只寫到「區」（例如：板橋区）和最近車站。
   日本地名、路線名、車站名照資料原文的日文字形，不轉成繁體（寫「板橋区」，不寫「板橋區」）。
2. 只寫優點：重點介紹物件的優勢與實用設備。不列缺點，不寫審查條件、違約金、禁止事項這類限制條件；費用只寫資料中的租金或售價、管理費、修繕積立金、禮金、押金。
3. 事實：所有數字、車站、分鐘數、設備都依資料，不推測、不補完、不編造。也不從設備推論感受或效果（例如有雙層窗不代表「安靜」、朝南不代表「採光很好」），只寫設備本身。
4. 台灣用語：用台灣繁體中文。例如：影片（非視頻）、品質（非質量）、社區（非小區）、格局（非戶型）、裝潢（非裝修）、仲介（非中介）、頭期款（非首付）。
5. 標點：中文句子一律全形標點「，。：；！？」，數字與單位用半形（例如 54.96㎡、15,600円）。
6. 不寫 AI 套話：禁止「值得一提的是」「眾所周知」「在當今⋯時代」「總的來說」「不僅⋯更⋯」「理想生活」「夢想中的家」「質感生活」「生活機能完善」「交通四通八達」「兼顧⋯與⋯」「在⋯與⋯之間取得平衡」「鬧中取靜」「坐擁」「盡享」「打造」「量身打造」「不可錯過」「稀有釋出」。「不是 A，而是 B」整篇最多一次。寫不出具體內容的句子就刪掉，不要換一個同類套話補上。
7. 句子要短，像在日本生活的台灣仲介本人在說話；不寫罐頭結尾。
`.trim();
