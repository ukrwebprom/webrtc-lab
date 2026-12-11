# Connect (WebRTC Lab)

Голосовые звонки между авторизованными пользователями: React + Vite, Express, Socket.IO и нативный WebRTC. Авторизация — Google Identity Services; пользователи, серверные сессии и персональные контакты хранятся в SQLite. Приглашения и редактирование профиля не реализованы.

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

## Локальный клиент с облачным сервером

В `client/.env` или в существующем корневом `.env` задайте обычные URL без Markdown-разметки и без `/api`:

```dotenv
VITE_API_URL=https://connect.pochtenique.com
VITE_SOCKET_URL=https://connect.pochtenique.com
```

Перезапустите `npm --prefix client run dev` и откройте **http://localhost:5173**. Локальный Node.js-сервер в этом режиме не нужен. Авторизация, профиль, поиск, контакты и Socket.IO используют облачный backend через Vite proxy. В DevTools запросы остаются на localhost (`/api/...`, `/socket.io/...`): перенаправление выполняет Vite. Аудио по-прежнему идёт напрямую между участниками.

Приоритет: переменные процесса → файлы `.env` выбранного режима в `client` → файлы `.env` в корне. В браузер явно передаются только публичные `VITE_API_URL` и `VITE_SOCKET_URL`, не серверные секреты. Если `VITE_SOCKET_URL` пуст, используется адрес API. Если обе переменные отсутствуют/пусты, сохраняется локальный режим: `API_PROXY_TARGET` либо `http://localhost:3002`. Для переключения на локальный сервер очистите обе переменные и перезапустите Vite.

### Сессионная авторизация и безопасность

Прямой cross-site fetch с localhost в облако не передаёт текущую cookie `SameSite=Lax`. Поэтому при разработке используется один origin с Vite. Все HTTP-запросы идут через `apiFetch` с `credentials: 'include'`, Socket.IO использует `withCredentials: true`. Proxy сохраняет `HttpOnly`, `Secure` и `SameSite=Lax`, проверяет TLS upstream и не открывает CORS. Перед переводом Origin на домен upstream он проверяет исходный локальный Origin, включая WebSocket; изменения без Origin или с чужим Origin блокируются. См. [Secure cookies на localhost](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie) и [безопасность Vite proxy](https://vite.dev/config/server-options#server-proxy).

В Google Cloud OAuth Client ID **облачного сервера** добавьте `http://localhost:5173` в Authorized JavaScript origins (при другом адресе — его точный origin). На localhost войдите отдельно: cookie облачного сайта автоматически не переносится. Это обычный вход с настоящей облачной сессией; изменения контактов записываются в облачную базу.

Используйте localhost, а не HTTP по LAN-IP: исключение Secure cookie относится к localhost. Для другого имени/устройства нужен HTTPS на локальном proxy с доверенным сертификатом; атрибут Secure не удаляйте.

В production-сборке значения URL встраиваются и используются напрямую. При размещении клиента и сервера на одном домене оставьте их пустыми или задайте тот же origin, где размещён клиент. Произвольное cross-site production-размещение требует отдельной политики доверенных origins/cookies; серверная защита для него не ослаблялась. Для локальной работы с облаком используйте `npm run dev`, не preview production-сборки.

### Что обновить в облаке

Для proxy-режима менять CORS, cookies или Nginx на сервере не требуется. Нужно разрешить локальный origin в Google OAuth.

Проверка 11 декабря 2026: `/api/health`, `/api/auth/config` и `/api/auth/session` на `connect.pochtenique.com` доступны, а `/api/contacts` возвращает 404. Разверните актуальные `server/src/index.js` и `server/src/contacts.js` из этапа персональных контактов (предпочтительно весь актуальный проект) и перезапустите сервис. Если обновляете облачный интерфейс, пересоберите клиент. Сохраните прежний `SQLITE_PATH`: таблица контактов создаётся автоматически без замены пользователей и сессий. Не заменяйте рабочую базу и `.env` тестовыми файлами.

Тесты proxy используют HTTP-стенд без базы и изолированные тестовые сессии; проверяют cookies, Origin, polling и WebSocket. Рабочая облачная база при этих проверках не изменяется.

## Звонки

Авторизованные пользователи автоматически подключаются к Socket.IO. Нажмите на онлайн-контакт и выберите Call, на другой стороне — Accept или Decline. Обратное добавление контакта для принятия звонка не требуется. После принятия дайте доступ к микрофону. Доступны Mute и Hang up. Сервер устанавливает личность соединения по сессии и резервирует обоих участников. Сигнализация SDP и ICE проходит через сервер, аудио передаётся напрямую через WebRTC. Используется STUN `stun:stun.l.google.com:19302`; TURN отсутствует, поэтому в некоторых сетях звонок может не установиться. Микрофону нужен HTTPS или localhost. Разрыв соединения завершает звонок; повторное подключение восстанавливает присутствие.

## Персональные контакты

Кнопка с иконкой Add contact в хедере открывает поиск по точному восьмизначному Connect ID. Введите ID, нажмите Search, затем Add. Поиск показывает только фотографию, имя и Connect ID; email не передаётся. Себя добавить нельзя, повторное добавление не создаёт дубликат. Добавление одностороннее и не требует подтверждения собеседника.

Рабочий стол содержит только ваши контакты: круглая фотография 64 px или инициалы и имя. Зелёная обводка означает Online, серая — Offline. Офлайн-контакты сохраняются на рабочем столе. По нажатию доступны Call (для онлайн-контактов) и Remove contact. Удаление влияет только на ваш список.

Все `/api/contacts` endpoints требуют действующую сессию; изменения дополнительно проверяют Origin. Поиск доступен только по полному Connect ID, без поиска по имени/email. Ограничение — 20 обращений к поиску и добавлению суммарно в минуту на аккаунт; превышение возвращает 429 с Retry-After. Лимит общий для вкладок и сессий аккаунта, хранится в памяти процесса и сбрасывается при его перезапуске.

Событие Socket.IO `contacts:update` содержит персональный список с актуальными статусами; общий список пользователей больше не рассылается. Контакт остаётся Online, пока подключена хотя бы одна его вкладка. Изменения списка синхронизируются между вкладками владельца. После разрыва соединения список остаётся видимым, статусы становятся Offline до восстановления связи.

При первом запуске обновлённого сервера автоматически создаётся таблица `contacts` в существующем файле `SQLITE_PATH`. Таблицы пользователей и сессий, Google ID и Connect ID не пересоздаются и не изменяются. Уникальная пара `(owner_id, contact_id)` и ограничение на добавление себя обеспечиваются также SQLite. Используйте прежний путь к базе при обновлении; не заменяйте файл базы тестовым или пустым. Контакты сохраняются после перезапуска.

## Проверки

`npm --prefix client test` запускает тесты авторизации, доступа, логики звонков и контактов, включая сохранность старых пользователей, перезапуск, приватность, лимит запросов и несколько вкладок. `npm --prefix client run test:production` собирает клиент и проверяет production-сервер. `npm --prefix client run test:browser` проверяет рабочий стол, поиск, добавление/удаление, статусы и аудио в Chrome с изолированными тестовыми сессиями и тестовыми микрофонами. Тесты используют отдельные SQLite-файлы, не рабочую базу. Для ручной проверки добавьте контакт по его Connect ID и проверьте звук, Mute, Decline, Hang up и выход собеседника на двух аккаунтах.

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
