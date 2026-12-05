# 第三方來源聲明

本軟體的部分寫作規則與資料參考或取自下列開源專案，依各自授權使用。

## 原檔收錄

### content-compliance-review（違禁詞庫）
- 來源：https://github.com/guipi888/content-compliance-review （commit 8f3eb9a）
- 授權：MIT，全文見 `services/rules/prohibited-words/LICENSE`
- 收錄：`通用违禁词库.md`、`小红书违禁词库.md`，原樣收錄於 `services/rules/prohibited-words/`

## 參考改寫（未複製原文）

`services/copyRules.ts` 的 AI 套話清單、台灣用語對照與標點規則，參考下列專案整理後重寫，房地產用語為本專案自行補充：

- speak-human-tw（說人話）— https://github.com/Raymondhou0917/speak-human-tw ，MIT，© Raymond Hou
- shuorenhua-zh-tw — https://github.com/tentenco/shuorenhua-zh-tw ，MIT，© tentenco
- zh-tw-humanizer — https://github.com/acchuang/zh-tw-humanizer ，MIT，© acchuang
- writing-skills.TW — https://github.com/aeopress/writing-skills.TW ，寫作內容 CC BY 4.0，© aeopress
- 原始方法論：Wikipedia「Signs of AI writing」（WikiProject AI Cleanup）
