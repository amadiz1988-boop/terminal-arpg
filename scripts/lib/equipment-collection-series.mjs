import {rewardFor} from './equipment-collection-rewards.mjs';
// G8L-300 第四版獎勵，登錄資格由權威端判斷。以 audit-equipment-collection.mjs 核對全部 ID。
// Weapon 依 SubType 合併單雙手及槍種，狐尾另列。Armor 依 Locations，多部位頭飾只列一次。
// 每列須登錄所有 ID。同名異版分別收集，跨系列沿用同一筆登錄。
const groups = {
  短劍: [
    {name: '學徒的缺口', ids: [1205, 1208, 1211, 13011], grade: '普通', rewards: {傷害與治療: 0.5, 靈巧: 1}},
    {name: '雙面賭局', ids: [1217, 1220, 1223], grade: '傳說', rewards: {幸運: 3}},
    {name: '王城宴席', ids: [1226, 1229, 1231], grade: '傳說・首領', rewards: {傷害與治療: 1.25}},
    {name: '月下龍骨', ids: [1232, 1234, 13001, 13006], grade: '傳說・首領', rewards: {傷害與治療: 1.25}},
    {name: '沙漠三更', ids: [1236, 13034, 13035], grade: '傳說・首領', rewards: {傷害與治療: 1.25}},
    {name: '毒師的手套', ids: [1239, 1242, 1246, 13047], grade: '傳說・首領', rewards: {傷害與治療: 1.25}},
    {name: '破甲雙生', ids: [1230, 13017], grade: '傳說・首領', rewards: {傷害與治療: 1.25}},
    {name: '斷刃作證', ids: [13002, 13004, 13008, 13009], grade: '傳說', rewards: {傷害與治療: 0.9}},
    {name: '白骨照鏡', ids: [13012, 13013, 13014, 13015], grade: '普通', rewards: {傷害與治療: 0.5}},
    {name: '診所夜班', ids: [13027, 13028, 13061], grade: '稀有', rewards: {傷害與治療: 0.65}},
    {name: '大駒出師', ids: [28705, 1214], grade: '普通', rewards: {傷害與治療: 0.5}},
  ],
  劍: [
    {name: '月缺月圓', ids: [1105, 13404, 1165], grade: '傳說・首領', rewards: {傷害與治療: 1.25}},
    {name: '木樁的遺言', ids: [1108, 1111, 1135, 1188], grade: '傳說・首領', rewards: {傷害與治療: 1.25}},
    {name: '東渡的刀箱', ids: [1114, 1117, 1120, 13405], grade: '稀有', rewards: {傷害與治療: 0.65}},
    {name: '騎士交班', ids: [1127, 13454], grade: '普通', rewards: {傷害與治療: 0.5}},
    {name: '冰海與火國', ids: [1131, 1133, 1136], grade: '傳說・首領', rewards: {傷害與治療: 1.25}},
    {name: '星落之夜', ids: [1141, 1147, 1148], grade: '傳說・首領', rewards: {傷害與治療: 1.25, 力量: 4}},
    {name: '雙手的分量', ids: [1152, 1155, 1158, 1168], grade: '傳說', rewards: {力量: 3}},
    {name: '不知火雙影', ids: [1164, 21003], grade: '稀有', rewards: {敏捷: 2}},
    {name: '巨狼的門閂', ids: [1170, 1175, 21001], grade: '傳說・首領', rewards: {傷害與治療: 1.25}},
    {name: '血契三行', ids: [1176, 1182, 1186], grade: '普通', rewards: {傷害與治療: 0.5}},
    {name: '紅鋼試煉', ids: [1189, 13431, 21015], grade: '傳說・首領', rewards: {傷害與治療: 1.25}},
  ],
  斧: [
    {name: '林地界碑', ids: [1302, 1304, 1375], grade: '普通', rewards: {傷害與治療: 0.5}},
    {name: '斧刃的代價', ids: [1306, 1358, 1376], grade: '傳說', rewards: {力量: 3}},
    {name: '巨人借斧', ids: [1352, 1361, 1370, 1387], grade: '傳說・首領', rewards: {力量: 4}},
    {name: '天使的伐木令', ids: [1307, 1364, 1366], grade: '傳說・首領', rewards: {傷害與治療: 1.25}},
    {name: '風眼裡的師徒', ids: [1377, 1384, 28106], grade: '傳說・首領', rewards: {傷害與治療: 1.25}},
  ],
  錘: [
    {name: '鐵匠三錘', ids: [1502, 1505, 1524], grade: '傳說・首領', rewards: {傷害與治療: 1.25, 力量: 4}},
    {name: '夜空的鐘擺', ids: [1511, 1514, 1520], grade: '稀有', rewards: {傷害與治療: 0.65}},
    {name: '工坊失物招領', ids: [1508, 1517, 1525, 1531], grade: '傳說・首領', rewards: {傷害與治療: 1.25}},
    {name: '雷鳴以前', ids: [1523, 1541, 16003], grade: '普通', rewards: {傷害與治療: 0.5}},
    {name: '露娜的廚房', ids: [1529, 1544], grade: '傳說・首領', rewards: {傷害與治療: 1.25}},
    {name: '床邊的紅提包', ids: [16001, 16010], grade: '傳說・首領', rewards: {傷害與治療: 1.25}},
    {name: '鐵砧上的簽名', ids: [1548, 16040], grade: '稀有', rewards: {力量: 2}},
  ],
  杖: [
    {name: '死者點名簿', ids: [1472, 1613, 1615, 1624, 1637], grade: '傳說', rewards: {傷害與治療: 0.9}},
    {name: '橡木的第一課', ids: [1602, 1605, 1608, 1611, 1473], grade: '傳說', rewards: {智力: 3}},
    {name: '聖堂的燈', ids: [1614, 1625, 1659, 2001], grade: '稀有', rewards: {傷害與治療: 0.65}},
    {name: '夢的兩岸', ids: [1622, 1654], grade: '傳說', rewards: {傷害與治療: 0.9}},
    {name: '風穿水晶', ids: [1616, 1626, 1630, 1649], grade: '稀有', rewards: {傷害與治療: 0.65}},
    {name: '紳士與女神', ids: [1629, 1648, 2004, 2005], grade: '傳說・首領', rewards: {傷害與治療: 1.25, 幸運: 4}},
    {name: '緋紅雙星', ids: [1680, 2025], grade: '普通', rewards: {傷害與治療: 0.5}},
  ],
  弓: [
    {name: '四象獵弓', ids: [1730, 1731, 1732, 1733], grade: '傳說', rewards: {傷害與治療: 0.9, 靈巧: 3}},
    {name: '弓手村的早課', ids: [1705, 1708, 1715], grade: '稀有', rewards: {靈巧: 2}},
    {name: '城牆上的三弩', ids: [1711, 1722, 18109], grade: '傳說・首領', rewards: {靈巧: 4}},
    {name: '月角獵人', ids: [1716, 1723], grade: '傳說', rewards: {傷害與治療: 0.9}},
    {name: '林間盟約', ids: [1734, 1740, 1746], grade: '傳說', rewards: {傷害與治療: 0.9}},
    {name: '天海之間', ids: [1737, 18103, 18130], grade: '傳說・首領', rewards: {傷害與治療: 1.25}},
    {name: '不許離弦', ids: [1741, 18110, 18111], grade: '稀有', rewards: {靈巧: 2}},
  ],
  拳刃: [
    {name: '雙手同門', ids: [1251, 1253, 1269], grade: '傳說', rewards: {傷害與治療: 0.9}},
    {name: '風火冰棘', ids: [1256, 1257, 1258, 1259], grade: '傳說', rewards: {傷害與治療: 0.9}},
    {name: '狼父的指甲', ids: [1262, 1268], grade: '傳說', rewards: {傷害與治療: 0.9}},
    {name: '潛行者的門', ids: [1261, 1270, 1290], grade: '稀有', rewards: {敏捷: 2}},
    {name: '血淚封印', ids: [1260, 1263, 1265, 1271], grade: '傳說', rewards: {傷害與治療: 0.9}},
    {name: '舞刃四拍', ids: [1264, 1285, 1287, 28007], grade: '傳說・首領', rewards: {敏捷: 4}},
  ],
  衣服: [
    {name: '南門起程', ids: [2304, 2306, 2308], grade: '普通', rewards: {生命與魔力上限: 0.6, 體質: 1}},
    {name: '漫長冬夜', ids: [2310, 2311], grade: '傳說', rewards: {體質: 3}},
    {name: '鐵匠的針腳', ids: [2313, 2315, 2317], grade: '稀有', rewards: {體質: 2}},
    {name: '天秤兩端', ids: [2318, 2319], grade: '傳說', rewards: {生命與魔力上限: 1.1}},
    {name: '舞會請柬', ids: [2320, 2322, 2327, 2367], grade: '傳說・首領', rewards: {幸運: 4}},
    {name: '聖堂更衣室', ids: [2324, 2326, 2366], grade: '普通', rewards: {生命與魔力上限: 0.6}},
    {name: '飛簷之下', ids: [2331, 2336, 2337], grade: '稀有', rewards: {敏捷: 2}},
    {name: '星鐵落地', ids: [2333, 2334, 2364], grade: '普通', rewards: {怪物減傷: 0.25}},
    {name: '鱗片裡的海', ids: [2344, 2389, 2399], grade: '稀有', rewards: {怪物減傷: 0.75}},
    {name: '獨眼神的客人', ids: [2353, 2357, 15000], grade: '傳說・首領', rewards: {體質: 4}},
    {name: '御廚出巡', ids: [2365, 15013, 15044], grade: '稀有', rewards: {生命與魔力上限: 0.8}},
    {name: '月下聽判', ids: [15012, 15029, 15030], grade: '普通', rewards: {生命與魔力上限: 0.6}},
    {name: '三境使節', ids: [15026, 15027, 15028], grade: '傳說', rewards: {生命與魔力上限: 1.1}},
    {name: '追風暗號', ids: [2387, 15038, 15039], grade: '稀有', rewards: {敏捷: 2}},
    {name: '雙衛誓約', ids: [15036, 15037], grade: '普通', rewards: {怪物減傷: 0.25}},
    {name: '兩翼一線', ids: [15042, 15043], grade: '普通', rewards: {怪物減傷: 0.25}},
    {name: '輕甲之爭', ids: [15014, 15025], grade: '普通', rewards: {體質: 1}},
    {name: '喵族試衣間', ids: [15126, 15129, 15156], grade: '普通', rewards: {生命與魔力上限: 0.6}},
    {name: '熔岩裁縫', ids: [15378, 15379, 15380], grade: '普通', rewards: {生命與魔力上限: 0.6, 體質: 1}},
  ],
  盾: [
    {name: '第一道牆', ids: [2102, 2104, 2106], grade: '普通', rewards: {怪物減傷: 0.25}},
    {name: '照妖書架', ids: [2108, 2109, 2129], grade: '傳說', rewards: {怪物減傷: 1}},
    {name: '英靈前鋒', ids: [2111, 2115, 2130], grade: '普通', rewards: {怪物減傷: 0.25}},
    {name: '圓桌騎士', ids: [2114, 2123, 2147], grade: '普通', rewards: {怪物減傷: 0.25}},
    {name: '礦坑試盾', ids: [2122, 2125, 2138, 2146], grade: '稀有', rewards: {怪物減傷: 0.75}},
    {name: '荊棘護城河', ids: [2124, 2134, 2148], grade: '稀有', rewards: {怪物減傷: 0.75}},
    {name: '沉城兩卷', ids: [2161, 2162], grade: '稀有', rewards: {怪物減傷: 0.75}},
  ],
  披肩: [
    {name: '遠行的衣架', ids: [2502, 2504, 2506, 2522], grade: '普通', rewards: {生命與魔力上限: 0.6}},
    {name: '伯爵的午睡', ids: [2507, 2517, 2518], grade: '傳說・首領', rewards: {生命與魔力上限: 2}},
    {name: '風背上的使者', ids: [2516, 2524, 2527], grade: '傳說・首領', rewards: {生命與魔力上限: 2}},
    {name: '吉芬的冬課', ids: [2508, 2528, 2531, 2532], grade: '普通', rewards: {智力: 1}},
    {name: '同路人', ids: [2529, 2530], grade: '傳說', rewards: {生命與魔力上限: 1.1}},
    {name: '魔王的影子', ids: [2536, 2537], grade: '稀有', rewards: {怪物減傷: 0.75}},
    {name: '貓尾風向旗', ids: [20788, 20789, 20790], grade: '傳說', rewards: {生命與魔力上限: 1.1}},
    {name: '火山行裝', ids: [20935, 20936, 20937], grade: '普通', rewards: {怪物減傷: 0.25}},
  ],
  鞋: [
    {name: '第一趟遠征', ids: [2402, 2404, 2406, 2422], grade: '稀有', rewards: {生命與魔力上限: 0.8}},
    {name: '午夜舞步', ids: [2407, 2408, 2465], grade: '稀有', rewards: {敏捷: 2}},
    {name: '雨夜巡邏', ids: [2409, 2424, 2425, 2426], grade: '普通', rewards: {體質: 1}},
    {name: '向英靈殿賽跑', ids: [2417, 2418, 2421, 2440], grade: '傳說・首領', rewards: {敏捷: 4}},
    {name: '喵步無聲', ids: [22083, 22084, 22085], grade: '普通', rewards: {敏捷: 1}},
    {name: '餘燼三步', ids: [22199, 22200, 22201], grade: '普通', rewards: {體質: 1}},
  ],
  頭飾: [
    {name: '花市清晨', ids: [2207, 2253, 5008, 5399], grade: '傳說', rewards: {生命與魔力上限: 1.1}},
    {name: '雙蝶信使', ids: [2209, 2244, 2291], grade: '普通', rewards: {幸運: 1}},
    {name: '髮間星圖', ids: [2210, 2233, 2294, 5085], grade: '傳說', rewards: {智力: 3}},
    {name: '耳朵借我', ids: [2213, 2286, 5118], grade: '稀有', rewards: {敏捷: 2}},
    {name: '雲上的差事', ids: [2217, 2251, 2254, 2282], grade: '傳說', rewards: {生命與魔力上限: 1.1}},
    {name: '海風不講理', ids: [2221, 2225, 2287, 2263], grade: '稀有', rewards: {生命與魔力上限: 0.8}},
    {name: '帽匠的四季', ids: [2227, 5120, 5122, 5123], grade: '傳說・首領', rewards: {生命與魔力上限: 2}},
    {name: '金冠試重', ids: [2229, 2231, 2234, 5007], grade: '傳說・首領', rewards: {幸運: 4}},
    {name: '山羊的車票', ids: [2257, 5160, 2299], grade: '傳說・首領', rewards: {生命與魔力上限: 2}},
    {name: '風的耳語', ids: [2259, 2298, 5011], grade: '傳說', rewards: {生命與魔力上限: 1.1}},
    {name: '小丑謝幕', ids: [2262, 5003, 5113], grade: '普通', rewards: {生命與魔力上限: 0.6, 幸運: 1}},
    {name: '斐揚夜遊', ids: [2264, 5046, 5367], grade: '傳說', rewards: {生命與魔力上限: 1.1}},
    {name: '密室換班', ids: [2265, 2266, 5005, 5096], grade: '傳說', rewards: {生命與魔力上限: 1.1}},
    {name: '嘴邊的暗號', ids: [2267, 2269, 2270], grade: '普通', rewards: {生命與魔力上限: 0.6}},
    {name: '工地停看聽', ids: [2272, 5009, 2279], grade: '稀有', rewards: {怪物減傷: 0.75}},
    {name: '古墓的眼睛', ids: [2274, 2276, 5053], grade: '傳說・首領', rewards: {生命與魔力上限: 2}},
    {name: '出征前的蘋果', ids: [2275, 2277, 2285, 5119], grade: '傳說', rewards: {靈巧: 3}},
    {name: '怪帽大賽', ids: [2288, 2289, 5037], grade: '普通', rewards: {幸運: 1}},
    {name: '哥布靈議會', ids: [2297, 5087, 5088, 5089, 5090], grade: '稀有', rewards: {生命與魔力上限: 0.8}},
    {name: '老照片', ids: [2247, 5010, 5172], grade: '稀有', rewards: {生命與魔力上限: 0.8}},
    {name: '星夜畢業典禮', ids: [2252, 5012, 5045], grade: '傳說', rewards: {智力: 3}},
    {name: '骨盔家譜', ids: [5014, 5017, 5162, 5398], grade: '傳說・首領', rewards: {怪物減傷: 2}},
    {name: '破殼派對', ids: [5015, 5030, 5035, 5111], grade: '傳說', rewards: {體質: 3}},
    {name: '女僕與侍者', ids: [5066, 5072, 2255], grade: '傳說', rewards: {生命與魔力上限: 1.1}},
    {name: '點心失竊案', ids: [5042, 5116], grade: '普通', rewards: {幸運: 1}},
    {name: '木偶的禁書', ids: [5141, 18752], grade: '稀有', rewards: {智力: 2}},
  ],
  矛: [
    {name: '方陣第一排', ids: [1402, 1405, 1408, 1455], grade: '普通', rewards: {怪物減傷: 0.25}},
    {name: '獨眼的準星', ids: [1413, 1433, 1492], grade: '傳說・首領', rewards: {靈巧: 4}},
    {name: '長柄百工', ids: [1417, 1421, 1452, 1464], grade: '傳說', rewards: {力量: 3}},
    {name: '獵人量角', ids: [1420, 1422, 1435], grade: '傳說・首領', rewards: {生命與魔力上限: 2}},
    {name: '紅旗兩翼', ids: [1443, 1498], grade: '普通', rewards: {生命與魔力上限: 0.6}},
    {name: '風火渡口', ids: [1468, 1471, 1485], grade: '傳說・首領', rewards: {生命與魔力上限: 2}},
    {name: '鐮下倖存者', ids: [1458, 1461, 1476, 1478], grade: '傳說・首領', rewards: {體質: 4}},
  ],
  拳套: [
    {name: '獸王拳譜', ids: [1812, 1825, 1830], grade: '稀有', rewards: {力量: 2}},
    {name: '地底四聲', ids: [1818, 1819, 1820, 1821], grade: '稀有', rewards: {生命與魔力上限: 0.8}},
    {name: '紅光連打', ids: [1814, 1822, 1839], grade: '稀有', rewards: {生命與魔力上限: 0.8}},
  ],
  書: [
    {name: '四靈之書・吉芬初卷', ids: [1553, 1554, 1555, 1556], grade: '稀有', rewards: {自然恢復量: 1.5, 智力: 2}},
    {name: '四靈之書・古城續卷', ids: [1568, 1569, 1570, 1571], grade: '稀有', rewards: {自然恢復量: 1.5, 智力: 2}},
    {name: '龍留下的字', ids: [1552, 1559, 1564], grade: '傳說・首領', rewards: {自然恢復量: 3}},
    {name: '明日的日記', ids: [1557, 1558, 1561], grade: '稀有', rewards: {自然恢復量: 1.5}},
    {name: '禁咒校勘', ids: [1572, 1573, 28604], grade: '稀有', rewards: {自然恢復量: 1.5, 智力: 2}},
  ],
  樂器: [
    {name: '四方六弦', ids: [1914, 1915, 1916, 1917], grade: '稀有', rewards: {自然恢復量: 1.5}},
    {name: '酒館加演', ids: [1908, 1910, 1918], grade: '傳說', rewards: {自然恢復量: 2}},
    {name: '低音驚雷', ids: [1919, 1920, 1925], grade: '普通', rewards: {自然恢復量: 1}},
    {name: '森林的指揮', ids: [1926, 1930, 1939], grade: '普通', rewards: {自然恢復量: 1}},
  ],
  鞭: [
    {name: '冬夜追星', ids: [1957, 1966, 1967], grade: '稀有', rewards: {自然恢復量: 1.5}},
    {name: '刃尖繡花', ids: [1962, 1969, 1995], grade: '稀有', rewards: {靈巧: 2}},
    {name: '女王的遊戲', ids: [1964, 1968, 1970], grade: '普通', rewards: {自然恢復量: 1}},
    {name: '港口停電', ids: [1971, 1972, 1973], grade: '普通', rewards: {自然恢復量: 1}},
    {name: '菜園攻防戰', ids: [1974, 1979, 1980, 1984], grade: '稀有', rewards: {自然恢復量: 1.5}},
  ],
  狐尾: [
    {name: '田埂上的法杖', ids: [1690, 1691, 1692, 1693], grade: '傳說', rewards: {自然恢復量: 2}},
    {name: '工匠的假老鼠', ids: [1694, 1695, 1696, 1697], grade: '傳說', rewards: {自然恢復量: 2}},
  ],
  風魔飛鏢: [
    {name: '風車試飛', ids: [13300, 13302, 13304], grade: '稀有', rewards: {自然恢復量: 1.5}},
    {name: '飛花落雪', ids: [13303, 13313, 13314, 13327], grade: '普通', rewards: {自然恢復量: 1}},
  ],
  槍械: [
    {name: '荒野決鬥', ids: [13104, 13106, 13107, 13127], grade: '稀有', rewards: {自然恢復量: 1.5}},
    {name: '瞄準鏡裡的風暴', ids: [13152, 13153, 13164, 13170], grade: '稀有', rewards: {靈巧: 2}},
    {name: '守門三響', ids: [13156, 13167, 13169], grade: '稀有', rewards: {怪物減傷: 0.75}},
    {name: '銘牌疑雲', ids: [13157, 13158, 13159, 13161], grade: '稀有', rewards: {自然恢復量: 1.5}},
  ],
  飾品: [
    {name: '金銀一對', ids: [2610, 2611], grade: '普通', rewards: {自然恢復量: 1, 幸運: 1}},
    {name: '兩代冒險者', ids: [2601, 2602, 2605, 2621, 2622, 2625], grade: '傳說', rewards: {自然恢復量: 2}},
    {name: '守備隊的遺物', ids: [2603, 2604, 2615, 2624], grade: '傳說・首領', rewards: {怪物減傷: 2}},
    {name: '怪盜的晚宴', ids: [2607, 2618, 2620, 2700], grade: '傳說・首領', rewards: {自然恢復量: 3}},
    {name: '三雙巧手', ids: [2617, 2619, 2701], grade: '稀有', rewards: {靈巧: 2}},
    {name: '幸運的背面', ids: [2626, 2652, 2898], grade: '稀有', rewards: {幸運: 2}},
    {name: '火忍的替身', ids: [2654, 2656, 2729], grade: '稀有', rewards: {怪物減傷: 0.75}},
    {name: '晚禱四聲', ids: [2659, 2660, 2661, 2662], grade: '傳說・首領', rewards: {自然恢復量: 3, 智力: 4}},
    {name: '樹下的長約', ids: [2614, 2680, 2743], grade: '傳說', rewards: {自然恢復量: 2}},
    {name: '閉館以後', ids: [2703, 2716, 2717], grade: '傳說', rewards: {智力: 3}},
    {name: '追不上你', ids: [2718, 2744, 2747], grade: '稀有', rewards: {敏捷: 2}},
    {name: '決鬥的規矩', ids: [2719, 2892, 2894], grade: '傳說', rewards: {自然恢復量: 2}},
    {name: '溫室處方', ids: [2728, 2745, 2746], grade: '稀有', rewards: {自然恢復量: 1.5}},
    {name: '五顆迷路的星', ids: [2853, 2859, 2860, 2861, 2862], grade: '傳說', rewards: {幸運: 3}},
    {name: '病房的鑰匙', ids: [2864, 2865, 2866], grade: '普通', rewards: {自然恢復量: 1}},
    {name: '王城雙印', ids: [2883, 2884], grade: '普通', rewards: {自然恢復量: 1}},
    {name: '夜市暗號', ids: [2886, 2887], grade: '普通', rewards: {自然恢復量: 1}},
    {name: '飛往同一邊', ids: [2890, 2891], grade: '普通', rewards: {自然恢復量: 1}},
    {name: '喵族護身符', ids: [28380, 28381, 28382], grade: '普通', rewards: {自然恢復量: 1}},
    {name: '發光的航標', ids: [2789, 2783, 2787], grade: '稀有', rewards: {自然恢復量: 1.5}},
  ],
  跨系列: [
    {name: '急速衝刺', ids: [2387, 2440, 2744], grade: '稀有', rewards: {敏捷: 2}},
    {name: '巴基力守護', ids: [2357, 2524, 2421, 2115], grade: '傳說・首領', rewards: {怪物減傷: 2, 體質: 4}},
    {name: '緋紅武庫・破陣', ids: [1443, 1498, 21015, 28106], grade: '普通', rewards: {移動速度: 0.5}},
    {name: '緋紅武庫・近衛', ids: [13454, 16040, 1839, 28007, 28705], grade: '普通', rewards: {移動速度: 0.5}},
    {name: '緋紅武庫・遠星', ids: [18130, 13127, 13327, 1995], grade: '普通', rewards: {移動速度: 0.5}},
    {name: '緋紅武庫・詠唱', ids: [1680, 2025, 1939, 28604], grade: '普通', rewards: {移動速度: 0.5}},
  ],
};

const {跨系列, ...families} = groups;
export const series = Object.fromEntries(Object.entries(families).map(([name, rows]) =>
  [name, rows.flatMap(row => row.ids).sort((a, b) => a - b)]));
export const themes = Object.entries(families).flatMap(([family, rows]) =>
  rows.map(row => ({...row, family}))).concat(跨系列);

const eligible = new Set(Object.values(series).flat());
const stats = ['力量','敏捷','體質','智力','靈巧','幸運'];

// Input is the account registration snapshot, never a bag or an exchange receipt.
export function seriesPreview(registeredIds) {
  const owned = new Set(Array.from(registeredIds).filter(id => eligible.has(id)));
  const stage = rewardFor(eligible.size, owned);
  const points = {傷害與治療: stage.powerBp, 生命與魔力上限: stage.poolBp,
    自然恢復量: 0, 怪物減傷: 0, 移動速度: stage.walkPercent * 100};
  for (const key of stats) points[key] = stage.stats * 100;
  const sets = themes.map(({name, ids, grade, family, rewards}) => {
    const missing = ids.filter(id => !owned.has(id));
    const complete = missing.length === 0;
    if (complete) for (const [key, value] of Object.entries(rewards))
      points[key] += Math.round(value * 100);
    return {name, count: ids.length - missing.length, need: ids.length, missing, complete,
      family, grade, rewards: complete ? {...rewards} : {}};
  });
  const families = Object.entries(series).map(([name, ids]) =>
    ({name, count: ids.filter(id => owned.has(id)).length, total: ids.length}));
  const totals = Object.fromEntries(Object.entries(points).map(([key, v]) => [key, v / 100]));
  return {count: owned.size, stage, totals, families, sets};
}
