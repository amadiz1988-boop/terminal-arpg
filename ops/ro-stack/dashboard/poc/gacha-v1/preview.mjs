// 隔離預覽（preview-server.mjs，只在 127.0.0.1）：同一個面板程式，用本機示範資料。
import '../../ro-asset-resolver.js';
import { mountGacha } from './app.js';
mountGacha(document.querySelector('#game'), { live: false, query: location.search, onClose: () => location.reload() });
