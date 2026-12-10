# WebRTC Lab

Базовый проект: React + Vite (JavaScript) на клиенте, Node.js + Express + Socket.IO на сервере.

## Структура

```text
client/   — клиентское приложение
server/   — серверное приложение
```

Клиент позволяет подключиться по имени через Socket.IO, показывает Online / Offline и список остальных подключённых пользователей. Поддерживаются двусторонние голосовые звонки через нативный WebRTC. Интерфейс адаптирован для смартфонов. Авторизация, видеосвязь, TURN и базы данных не используются.

## Голосовые звонки

1. Подключите двух пользователей и нажмите Call напротив собеседника.
2. На принимающей стороне нажмите Accept или Decline. Для разговора разрешите доступ к микрофону обоим пользователям.
3. Состояния: Calling — ожидание ответа; Connecting — подготовка микрофона и соединения; Connected — аудиосвязь установлена; Disconnected — связь прервана или звонок завершён.
4. Во время разговора отображаются имя собеседника, длительность, Mute / Unmute и Hang up. При блокировке автоматического воспроизведения браузером появится кнопка «Включить звук».

Микрофон запрашивается после принятия звонка. Включены echoCancellation, noiseSuppression и autoGainControl; видео не запрашивается. Аудио передаётся непосредственно между браузерами через RTCPeerConnection. Socket.IO передаёт только управление звонком, SDP offer/answer и ICE candidates. Ранние ICE candidates ожидают установки remote description ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/RTCPeerConnection/addIceCandidate)). Используется STUN `stun:stun.l.google.com:19302`.

Сервер резервирует обоих участников уже при вызове и запрещает второй звонок, включая встречные вызовы. Неотвеченный вызов завершается через 30 секунд; установление соединения ограничено по времени. Краткий разрыв медиасвязи допускает восстановление в течение 10 секунд. При Hang up, отказе, ошибке или отключении пользователя микрофон освобождается, RTCPeerConnection закрывается. Переподключение Socket.IO восстанавливает присутствие, но не возобновляет завершённый звонок.

Для доступа к микрофону нужен HTTPS или localhost. При проверке со смартфона обычного HTTP по LAN-адресу недостаточно: используйте HTTPS с доверенным сертификатом и доступом к Vite proxy. Без TURN прямое соединение может не установиться в некоторых сетях/NAT; приложение покажет ошибку или таймаут. Для ручной проверки используйте два устройства с наушниками, проверьте звук в обе стороны, Mute, Decline, Hang up и закрытие вкладки собеседника.

## Подключение пользователей

Откройте приложение в двух вкладках, введите имена и нажмите Connect. В каждой вкладке появится другой пользователь. Disconnect отключает соединение и останавливает повторные попытки подключения.

Сервер хранит пользователей только в оперативной памяти, используя уникальный `socket.id` как идентификатор текущего подключения. Имена обрезаются по краям и должны содержать от 1 до 40 символов; одинаковые имена допустимы. Имя передаётся в handshake Socket.IO, это не авторизация.

При подключении и отключении сервер рассылает событие `users:update` с актуальным списком. Клиент исключает себя по идентификатору. После потери сети клиент очищает список, показывает Offline и автоматически переподключается с тем же именем. Новое подключение получает новый идентификатор. После перезапуска сервера открытые подключённые клиенты регистрируются снова. При закрытии вкладки или потере сети сервер удаляет пользователя после обнаружения разрыва (при потере сети — по heartbeat-таймауту Socket.IO).

## Требования

- Node.js 24 LTS и npm.

## Установка зависимостей

Из корня репозитория:

```sh
npm --prefix client ci
npm --prefix server ci
```

## Локальный запуск

В первом терминале из корня репозитория запустите сервер:

```sh
npm --prefix server run dev
```

Во втором терминале запустите клиент:

```sh
npm --prefix client run dev
```

Откройте http://localhost:5173.

Проверка сервера: http://localhost:3002/api/health возвращает `{"status":"ok"}`.
Тот же endpoint доступен через Vite proxy: http://localhost:5173/api/health.
Vite перенаправляет `/api` и `/socket.io` (включая WebSocket) на `http://localhost:3002`.
В клиентском коде можно использовать относительный URL: `fetch('/api/health')`.

По умолчанию сервер использует порт `3002`. Его можно изменить переменной окружения `PORT`; при запуске Vite тогда задайте `API_PROXY_TARGET` с соответствующим адресом сервера. Сборка клиента для разработки не требуется.

В Windows PowerShell, если выполнение `npm.ps1` запрещено, используйте `npm.cmd` вместо `npm`.

## Дополнительные команды

`npm --prefix client test` проверяет присутствие, переподключение, сигнализацию звонков, занятость, очередь ICE и освобождение микрофона (использует порт 3101).

`npm --prefix client run test:browser` запускает Chrome через Playwright с тестовыми микрофонами: проверяет получение аудиопакетов в обе стороны, Mute, Hang up, Decline, занятость, отключение собеседника и отказ в доступе к микрофону. Нужен установленный Google Chrome. Тесты сами запускают сервер на 3103 и Vite на 5174, не затрагивая обычный запуск на 3002/5173. Переменная `API_PROXY_TARGET` позволяет переопределить адрес сервера для Vite proxy.

`npm --prefix client run test:production` собирает клиент и проверяет раздачу HTML/JS/CSS, health endpoint, Socket.IO polling/WebSocket и сигнализацию звонка на одном порту 3104.

В `client/package.json` задан override `ws` для `engine.io-client`: исправленная версия устраняет предупреждение npm audit в Node.js-транспорте тестового клиента.

```sh
npm --prefix client run build
npm --prefix client run preview
npm --prefix server start
```

`build` собирает клиент в `client/dist`, `preview` позволяет просмотреть сборку локально, `start` запускает сервер без автоматического перезапуска и раздаёт `client/dist`. Для production Vite не нужен.

## Production: Ubuntu VM в Google Cloud

Схема: браузер → `https://lab.example.com` (Nginx, порт 443) → `http://127.0.0.1:3002` (Node.js). Express раздаёт `client/dist`, `/api/health` и Socket.IO доступны через тот же адрес. Клиент использует текущий origin; отдельный адрес backend, CORS и переменные окружения для сборки не нужны. Аудио по-прежнему идёт напрямую между браузерами.

### 1. VM и зависимости

- Подготовьте Ubuntu VM, постоянный внешний IP и DNS A-запись домена на этот IP. Если есть AAAA-запись, она тоже должна вести на эту VM.
- Разрешите входящий TCP-трафик 80 и 443 в Google Cloud VPC firewall для этой VM; при включённом UFW разрешите их и там. Сохраните доступ по SSH. Порт Node.js 3002 открывать снаружи не требуется. См. [правила HTTP/HTTPS в Google Cloud](https://docs.cloud.google.com/compute/docs/instances/create-vm-specific-subnet).
- Установите Node.js 24 LTS и npm по [инструкции Node.js](https://nodejs.org/en/download), затем проверьте `node --version` и `npm --version`.
- Разместите репозиторий в `/opt/webrtc-lab`, предоставив вашему пользователю право установки зависимостей и сборки в этой папке.

```sh
sudo apt update
sudo apt install nginx certbot python3-certbot-nginx
cd /opt/webrtc-lab
npm --prefix client ci --include=dev
npm --prefix client run build
npm --prefix server ci --omit=dev
```

`client/dist` должен находиться рядом с папкой `server` в этой структуре. Node.js находит сборку относительно файла сервера, независимо от текущей рабочей папки. При `NODE_ENV=production` запуск без сборки завершится с понятной ошибкой.

### 2. Проверка запуска

```sh
NODE_ENV=production PORT=3002 HOST=127.0.0.1 npm --prefix server start
```

Из второго SSH-терминала:

```sh
curl -I http://127.0.0.1:3002/
curl http://127.0.0.1:3002/api/health
```

Ожидаются HTML со статусом 200 и `{"status":"ok"}`. `PORT` по умолчанию равен `3002`, `HOST` — `0.0.0.0`; за локальным Nginx используйте `HOST=127.0.0.1`. После проверки остановите ручной запуск через Ctrl+C, чтобы освободить порт для systemd.

### 3. Постоянный запуск через systemd

```sh
sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin webrtc-lab
sudo cp deploy/webrtc-lab.service /etc/systemd/system/webrtc-lab.service
```

Команда создания пользователя нужна только при первой установке. Дайте пользователю `webrtc-lab` права чтения файлов проекта и прохода по каталогам. Проверьте `command -v node`: если путь отличается от `/usr/bin/node`, исправьте `ExecStart` в unit-файле. systemd не загружает интерактивный профиль shell или nvm. Также измените `WorkingDirectory` и путь к серверу, если проект расположен не в `/opt/webrtc-lab`.

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now webrtc-lab
sudo systemctl status webrtc-lab
sudo journalctl -u webrtc-lab -f
```

В unit-файле заданы `NODE_ENV=production`, `PORT=3002` и `HOST=127.0.0.1`. При смене порта измените также `proxy_pass` в Nginx, выполните `daemon-reload` и перезапустите сервис.

### 4. Nginx, HTTPS и WebSocket

Шаблон `deploy/nginx.conf` сначала включает HTTP для выдачи сертификата. Замените `lab.example.com` своим доменом в установленном файле:

```sh
sudo cp deploy/nginx.conf /etc/nginx/sites-available/webrtc-lab
sudo nano /etc/nginx/sites-available/webrtc-lab
sudo ln -s /etc/nginx/sites-available/webrtc-lab /etc/nginx/sites-enabled/webrtc-lab
sudo nginx -t
sudo systemctl reload nginx
sudo certbot --nginx -d lab.example.com --redirect
sudo nginx -t
sudo systemctl reload nginx
sudo certbot renew --dry-run
```

В команде Certbot также замените домен. DNS и порт 80 должны быть доступны до её выполнения. Certbot добавит в конфигурацию HTTPS с сертификатом и перенаправление HTTP → HTTPS; только после этого используйте публичный сайт для звонков. Проверьте автоматическое продление сертификата: `systemctl list-timers --all | grep certbot`. См. [документацию Certbot](https://eff-certbot.readthedocs.io/en/stable/using.html#nginx).

Шаблон проксирует все пути, включая `/socket.io/`, на один Node.js-сервер. Он передаёт заголовки Upgrade/Connection, использует HTTP/1.1 и таймаут 75 секунд для Socket.IO. Это соответствует [настройке WebSocket в Nginx](https://nginx.org/en/docs/http/websocket.html). Внешнее соединение использует HTTPS/WSS, внутреннее Nginx → Node.js — HTTP на loopback. Дополнительная настройка `trust proxy` не требуется: приложение не использует прокси-заголовки для авторизации, cookie или перенаправлений.

### 5. Проверка и обновления

```sh
curl https://lab.example.com/api/health
```

Откройте сайт на двух устройствах, подключитесь и проверьте звонок в обе стороны. В DevTools → Network соединение `/socket.io/` должно обновиться до WebSocket со статусом 101; polling также поддерживается. Проверьте Mute и Hang up. Без TURN ограничения некоторых сетей/NAT сохраняются.

После загрузки новой версии проекта:

```sh
cd /opt/webrtc-lab
npm --prefix client ci --include=dev
npm --prefix client run build
npm --prefix server ci --omit=dev
sudo systemctl restart webrtc-lab
```

Используйте один процесс Node.js: пользователи и звонки хранятся в памяти. Перезапуск завершает текущие звонки; Socket.IO восстанавливает подключение пользователей. Этот проект не настроен для нескольких воркеров или нескольких VM.
