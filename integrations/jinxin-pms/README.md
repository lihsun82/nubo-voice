# 錦新館 JJ1｜T2 唯讀查單

## 接線位置

NUBO 測試站使用原有的伺服器對伺服器查詢方式，從 JJ1 的語音或表單進入。此目錄提供 **PMS 端可掛接的讀取函式**。檔案放入語音分支，不會使 PMS 主機自動安裝或授權。

對接前先確認 PMS 既有的語音服務、實際資料欄名及測試環境。只在獨立測試服務掛載。若 PMS 已有等效唯讀端點，優先將轉接放在測試站，不必更動正式服務。現行查房 URL、正式機台的工作階段、定期推送權杖及館員帳號均不可拿來查單。

1. 在 PMS 測試服務匯入 `createSourceOrderReader`，提供獨立授權和 `readCurrent`。後者以館別和來源單號做參數化等值查詢，每次讀取當下訂單。先取最多兩筆，不預先排除取消、錯姓或已入住資料。碰到重號、拆單、未確認欄位或不一致時，轉人工處理。
2. 應用程式可直接使用既有資料存取層。將查出欄位投影為 `propertyId, sourceOrderNo, surname, checkIn, checkOut, status, stayStatus`。拆單或不確定時設 `ambiguous: true`。來源欄可明確映射為「來源單號」或「通路單號」。保留字串前導零和標點，不能使用館內編號、主單、尾碼、姓名首字或備註。姓氏使用已確認的訂房人姓氏欄。缺少可靠姓氏時不核對。
3. 若使用 SQLite，`readFromView(readOnlyConnection)` 提供一種綁定方式，需由 PMS 方提供限定錦新館範圍的唯讀資料檢視 `nubo_jinxin_voice_orders`。這是建議的對接欄位，未假定館內已有這個檢視。其他資料庫可直接實作上一步的查詢函式。不需複製整批訂單或提供資料庫給 JJ1。
4. 以測試服務現有路由層承接標準 Request 並回傳 Response。僅接收 HTTPS POST，禁止記錄標頭、查詢內容、回應及旅客資料。應設定請求上限 1 KiB，資料庫讀取時限不超過 2.8 秒。每次讀取使用新的交易，勿共用長交易。僅允許此功能專用的高強度隨機授權，使用主機的機密設定管理。
5. 將 PMS 端已確認的查單網址及同一把專用唯讀授權填入錦新館 testing 服務的 `NUBO_DESK_ORDER_READ_URL` 和 `NUBO_DESK_ORDER_READ_TOKEN`，網址限 pms.ainubohub.com 的 HTTPS 查單 API。請勿在對話、網址、日誌或程式碼填寫密鑰。兩項缺少時明示為演練，部分設定或連線失敗時停止核對。

以下為可綁定 Web Request 的 JavaScript 介面，方法名稱需按現有 PMS 專案調整。

```js
import {createSourceOrderReader, readFromView} from "./source-order.mjs";

const readCurrent = readFromView(readOnlyConnection);
const handle = createSourceOrderReader({
  readCurrent,
  token: process.env.NUBO_DESK_ORDER_READ_TOKEN
});
export const POST = request => handle(request);
```

## 核對與驗收

- 語音測試站每次重新送出館別、該次識別碼、完整來源單號與姓氏。PMS 回覆限當次的識別碼、來源、時間、核對結果及必要狀態。只對台灣當日到店、唯一、已確認且尚未入住的訂單引導進一步驗證身分。不顯示姓名、房號、單號及金額，不執行任何入住操作。跨日到店與其他例外由櫃檯協助。
- 「檢查查單連線」在已設定時使用隨機測試單號確認回覆格式與時效。通過仍須以核准的 PMS 測試訂單完成正反查。不使用實際住客資訊測試語音。
- 執行 `node --test lib/desk-order.test.mjs lib/desk-order-bridge.test.mjs`。整合測試使用拋棄式本機資料庫與獨立唯讀連線。已部署的演練只傳送案例代碼，經測試站套用相同核對程式，沒有外送到 PMS。
- 現場以館內編號和通路單號相異的測試單核對，先測正確組合，再測錯姓、漏零、館內編號和重號。只在 PMS 測試資料上取消該單，再查應立即轉人工。未接通、逾時或回應不完整都不得稱查無訂單。
- 停用時在測試站撤下兩項讀取設定，撤銷 PMS 測試憑證。回退只處理原測試分支。不得變動正式版、房內版、PMS 正式服務或機台。
