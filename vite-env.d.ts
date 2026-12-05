// Vite 的 ?raw 匯入會把檔案內容當字串載入（用於違禁詞庫等 Markdown 資料）。
declare module '*?raw' {
  const content: string;
  export default content;
}
