// 文案寫作規則：AI 套話、中國用語、標點與隱私。
// 生成與改寫的提示詞共用 buildWritingRules()；繁體版用 applyTaiwanTerms() 換成台灣用語；
// 地址外洩由 findAddressLeak() 在文案上方自動提醒。
// 套話與用語清單參考 speak-human-tw、shuorenhua-zh-tw（皆 MIT），來源見 THIRD_PARTY_NOTICES.md。

export interface RuleHit {
  match: string;
  hint: string;
}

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

// 直接替換成台灣用語：清單只收不會誤殺的詞，長詞先換（精裝修 先於 裝修）。
export const applyTaiwanTerms = (text: string): string =>
  [...CN_TW_TERMS]
    .sort((a, b) => b[0].length - a[0].length)
    .reduce((result, [cn, tw]) => result.split(cn).join(tw), text);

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
