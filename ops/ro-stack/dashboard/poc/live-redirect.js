// 轉蛋、拍賣的舊網址：搬進遊戲頁了（12/24），帶著原本的參數轉過去。頁面政策不准行內程式，所以是一個小檔。
location.replace('/?service=' + (/auction/.test(location.pathname) ? 'auction' : 'gacha') + location.search.replace('?', '&'));
