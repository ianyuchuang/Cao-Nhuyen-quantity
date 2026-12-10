// 部署設定（這兩個值不是機密，放在公開網頁沒關係）
window.APP_CONFIG = {
  // Apps Script 網頁應用程式網址（試算表「工項進度登記」綁定的專案「工項進度登記 API」）
  API_URL: 'https://script.google.com/macros/s/AKfycbza7iiFZwQPQ-QNu0yfyrTaBKZ7gELe5C3D1SIZqlsB5YN_3pB7XxjwXeB9avf10Xwfqg/exec',
  // Google Cloud 專案 progress-register 的 OAuth 用戶端 ID（「設定」表也填同一個值）
  CLIENT_ID: '902248037106-cjn6lprnhovn2lncu3j3e8orgu7d6k6p.apps.googleusercontent.com',
  // 「缺失改善」分頁的 Apps Script 網址（試算表「高軟缺失列表」綁定的專案「缺失改善回報」）。
  // 留空＝分頁顯示「尚未設定」。填了之後 index.html 的 CSP connect-src 要加上同一個部署路徑（tests/web-test.js 會檢查）。
  IMPROVE_API_URL: 'https://script.google.com/macros/s/AKfycbzlSw3MmARqP2_wfKJpOGWB3aU58KmKtf31Dkee12xFhGhte0YN3zhTbskEtW_0N723/exec'
};
