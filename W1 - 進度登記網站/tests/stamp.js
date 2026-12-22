/**
 * 更新 web/index.html 裡各 .js、.css 的版本號（?v=內容雜湊），發布前執行：node tests/stamp.js
 * GitHub Pages 讓瀏覽器快取檔案 10 分鐘；檔案有改、網址就跟著變，才不會新舊檔混用。
 */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const WEB = path.join(__dirname, '../web');
const RE = /((?:src|href)=")([\w-]+\.(?:js|css))(?:\?v=\w*)?(")/g;
function stamp(html) {
  return html.replace(RE, (m, a, f, z) => {
    const s = fs.readFileSync(path.join(WEB, f), 'utf8').replace(/\r\n/g, '\n'); // 換行格式不影響版本號
    return a + f + '?v=' + crypto.createHash('sha1').update(s).digest('hex').slice(0, 8) + z;
  });
}
module.exports = { stamp };
if (require.main === module) {
  const p = path.join(WEB, 'index.html'), old = fs.readFileSync(p, 'utf8'), now = stamp(old);
  if (now !== old) fs.writeFileSync(p, now);
  console.log(now === old ? '版本號已是最新' : '已更新 index.html 的版本號');
}
