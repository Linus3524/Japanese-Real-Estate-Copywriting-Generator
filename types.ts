
export enum ListingMode {
  RENTAL = 'RENTAL',
  SALE = 'SALE',
}

export enum CopyStyle {
  CLASSIC = 'CLASSIC',     // 經典條列式（原本的緊湊模板）
  EDITORIAL = 'EDITORIAL', // 編輯雜誌風（看圖描述、敘事段落）
  SHORT = 'SHORT',         // 限動短版（IG/Threads 精簡）
  MINIMAL = 'MINIMAL',     // 簡約文青型（無 emoji、｜Hook、──────────── 分隔線）
  TEMPLATE = 'TEMPLATE',   // 黑白版型（15 種單色符號排版，見 services/copyTemplates.ts）
}

export interface PropertyData {
  station: string;
  line: string;
  walkTime: string;
  price: string; // Rent or Sale Price
  keyMoney: string; // Reikin (Rental)
  deposit: string;  // Shikikin (Rental)
  managementFee: string; // Kanri-hi (Rental/Sale)
  repairFund: string; // Shuuzen-tsumitate-kin (Sale)
  layout: string; // e.g., 1K, 2LDK
  size: string; // m2 (専有面積)
  balconySize: string; // Balcony size m2
  floor: string; // Current unit floor
  totalFloors: string; // Total floors in building
  age: string; // Building age or year
  address: string;
  moveInDate: string; // Available date / Handover
  renovationDate: string; // Renovation completion date
  features: string;
}

export interface TerminologyItem {
  id: string;
  japanese: string;
  taiwanese: string;
}

export interface SavedListing {
  id: string;
  title: string;
  text: string;
  mode: ListingMode;
  kind?: 'LISTING' | 'POST'; // 舊資料沒有這個欄位，一律視為物件文案
}

export interface HashtagSet {
  rental: string;
  sale: string;
}

export type SuitableAudience = '海外審查' | '社會人' | '留學生' | '打工度假';
