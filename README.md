# Connect (WebRTC Lab)

Голосовые звонки между авторизованными пользователями: React + Vite, Express, Socket.IO и нативный WebRTC. Авторизация — Google Identity Services; пользователи и серверные сессии хранятся в SQLite. Контакты, приглашения и редактирование профиля не реализованы.

## Настройка Google и локальный запуск

1. Нужны Node.js 24 LTS и npm. В Google Cloud создайте OAuth client типа Web application, настройте экран согласия и добавьте `http://localhost:5173` в Authorized JavaScript origins. Для production добавьте точный HTTPS origin вашего домена. Если приложение в режиме Testing, добавьте проверяющих в список тестовых пользователей.
2. Скопируйте `.env.example` в `.env`, задайте `GOOGLE_CLIENT_ID` и `SQLITE_PATH`. Путь к SQLite разрешается относительно рабочей папки процесса; для production используйте абсолютный путь. `.env` и базы не коммитятся. Это серверная конфигурация: Client ID предоставляется браузеру через API и не является секретом.
3. Из корня репозитория:

```sh
npm --prefix client ci
npm --prefix server ci
npm --prefix server run dev
```

Сервер автоматически загружает корневой `.env` при локальном запуске; переменные окружения процесса имеют приоритет. После изменения `.env` перезапустите сервер.

В другом терминале запустите `npm --prefix client run dev` и откройте http://localhost:5173. Для PowerShell с запрещённым `npm.ps1` используйте `npm.cmd`. Health endpoint: http://localhost:3002/api/health. Vite проксирует `/api` и `/socket.io` на сервер; при другом порте задайте `API_PROXY_TARGET` для Vite.

Нажмите Sign in with Google. Аккаунт создаётся при первом входе по Google `sub`; Connect ID — постоянный случайный восьмизначный номер. После перезагрузки используется серверная сессия в HttpOnly cookie (SameSite=Lax, в production также Secure). Кнопка Sign out отзывает текущую сессию и отключает её сокеты. Сессия действует 30 дней. В одном браузерном профиле вкладки используют один аккаунт; для проверки разных пользователей используйте отдельные профили браузера или устройства.

## Звонки

Авторизованные пользователи автоматически подключаются к Socket.IO и видят друг друга. Нажмите Call, на другой стороне — Accept или Decline. После принятия дайте доступ к микрофону. Доступны Mute и Hang up. Сервер устанавливает личность соединения по сессии и резервирует обоих участников. Сигнализация SDP и ICE проходит через сервер, аудио передаётся напрямую через WebRTC. Используется STUN `stun:stun.l.google.com:19302`; TURN отсутствует, поэтому в некоторых сетях звонок может не установиться. Микрофону нужен HTTPS или localhost. Разрыв соединения завершает звонок; повторное подключение восстанавливает присутствие.

## Проверки

`npm --prefix client test` запускает тесты авторизации, проверки доступа к Socket.IO и логики звонков. `npm --prefix client run test:production` собирает клиент и проверяет production-сервер. `npm --prefix client run test:browser` запускает тесты аудио в Chrome с изолированными тестовыми сессиями и тестовыми микрофонами. Для ручной проверки звонка используйте два аккаунта Google в разных профилях и проверьте звук, Mute, Decline, Hang up и выход собеседника.

## Production: Ubuntu, Nginx и systemd

Схема: браузер → HTTPS/Nginx → Node.js на `127.0.0.1:3002`. Используйте один процесс: состояние присутствия и звонков хранится в памяти. Создайте DNS A-запись, откройте порты 80 и 443, установите Node.js 24 LTS, Nginx, Certbot и `python3-certbot-nginx`. Разместите проект в `/opt/webrtc-lab`:

```sh
cd /opt/webrtc-lab
npm --prefix client ci --include=dev
npm --prefix client run build
npm --prefix server ci --omit=dev
sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin webrtc-lab
sudo install -d -o webrtc-lab -g webrtc-lab -m 700 /var/lib/webrtc-lab
sudo cp deploy/webrtc-lab.service /etc/systemd/system/webrtc-lab.service
```

Создайте `/etc/webrtc-lab.env` с `GOOGLE_CLIENT_ID=...` и `SQLITE_PATH=/var/lib/webrtc-lab/connect.sqlite`. Ограничьте доступ к файлу конфигурации; сервису необходим доступ на запись в каталог базы, включая файлы SQLite WAL. Проверьте путь к Node в `ExecStart` и права чтения проекта. Затем:

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now webrtc-lab
sudo systemctl status webrtc-lab
sudo journalctl -u webrtc-lab -f
sudo cp deploy/nginx.conf /etc/nginx/sites-available/webrtc-lab
sudo nano /etc/nginx/sites-available/webrtc-lab
sudo ln -s /etc/nginx/sites-available/webrtc-lab /etc/nginx/sites-enabled/webrtc-lab
sudo nginx -t
sudo systemctl reload nginx
sudo certbot --nginx -d lab.example.com --redirect
sudo certbot renew --dry-run
```

Замените `lab.example.com` своим доменом в конфигурации Nginx и команде Certbot. Nginx передаёт WebSocket и `X-Forwarded-Proto`; Node должен быть доступен только через loopback. Порт 3002 снаружи не открывайте. Проверьте `https://ваш-домен/api/health` и вход с двух устройств. Для обновления повторите `npm ci`, сборку клиента и `sudo systemctl restart webrtc-lab`. Перезапуск завершает звонки; пользователи переподключаются. Сохраняйте резервные копии SQLite согласованным способом, учитывая WAL.
