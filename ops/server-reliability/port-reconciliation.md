# Port reconciliation

PHASE2A_READ_ONLY = YES。本輪沒有修改 Production conf。

權威順序：

1. 生效中的 Production config。基底 conf 加上 `conf/import` 的覆蓋。
2. 本輪實際 listen。
3. canonical launcher 與 runtime 設定。
4. 註解與舊文件。

## 結論

```text
LOGIN_CANONICAL_PORT = 6901
CHAR_CANONICAL_PORT = 6122
MAP_CANONICAL_PORT = 5122
MARIADB_CANONICAL_PORT = 3307
DASHBOARD_CANONICAL_PORT = 8788
```

四層在這四個遊戲與資料庫埠上一致。基底 conf 的預設值被 import 覆蓋，不作為探針目標。

## 生效設定

路徑根目錄：

`C:\Users\Administrator\ghost-island-production\ro-stack\.local\ro-stack\rathena\conf\`

| 鍵 | 基底檔 | 基底值 | 覆蓋檔 | 生效值 |
| --- | --- | --- | --- | --- |
| login_port | login_athena.conf:14 | 6900 | import/login_conf.txt:2 | 6901 |
| login_port / char_port | char_athena.conf:32 與 :40 | 6900 / 6121 | import/char_conf.txt:4 與 :7 | 6901 / 6122 |
| char_port / map_port | map_athena.conf:28 與 :36 | 6121 / 5121 | import/map_conf.txt:4 與 :7 | 6122 / 5122 |
| login/ipban/char/map/web/log db port | inter_athena.conf | 3306 | import/inter_conf.txt | 3307 |

MariaDB `my.ini` 的 `port=3307` 與 import 一致。

## 本輪 listen

全部綁在 127.0.0.1。

| Port | PID | 程序 |
| --- | --- | --- |
| 6901 | 47940 | login-server.exe |
| 6122 | 46016 | char-server.exe |
| 5122 | 31184 | map-server.exe |
| 3307 | 22792 | mysqld.exe |
| 8788 | 5732 | node.exe |

6900、6121、5121、3306 本輪沒有 listen。Dashboard health 為 HTTP 200，database、login、character、map 皆為 true。

exe 路徑是 production rathena 目錄下的三個 server exe，以及 `C:\Program Files\MariaDB 12.3\bin\mysqld.exe`。

## Launcher

下列 runtime 設定使用 6901 / 6122 / 5122，與生效 config 和 listen 相同：

- ops/ro-stack/dashboard.mjs 的 canonicalPorts
- ops/ro-stack/dashboard/admin/server-ops.js
- ops/ro-stack/runtime-guard.ps1
- ops/ro-stack/runtime-sentinel.ps1
- ops/ro-stack/runtime-incident.lib.ps1
- ops/ro-stack/runtime-procdump-sidecar.lib.ps1
- ops/ro-stack/deploy-dashboard-manifest.ps1
- ops/ro-stack/deploy-dashboard-checkpoint.ps1
- ops/ro-stack/ro-stack.ps1:149 的註解

這些檔案本輪不修改。

## 不採用的埠

| 位置 | 值 | 分類 |
| --- | --- | --- |
| conf/login_athena.conf、char_athena.conf、map_athena.conf | 6900 / 6121 / 5121 | 基底預設，已被 import 覆蓋 |
| conf/inter_athena.conf | 3306 | 基底預設，已被 import 覆蓋 |
| conf/import/assassin-script-check-map.conf | char 6199 / map 5199 | 非現行 listener 的檢查檔 |
| ops/ro-stack/persistent-agent/audit-course-a-rollout.ps1 | DatabasePort 預設 3306 | 套件外的舊預設，本輪不改 |

監控模板改指向 6901、6122、5122、3307。
