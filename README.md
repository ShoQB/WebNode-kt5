# WebNode КТ №5 — Blog API + realtime-чат на Socket.IO

Проект из КТ №4 (Express + Prisma + SQLite + JWT-аутентификация, RBAC, безопасность
и тесты), в который добавлен **realtime-чат по направлению A (Socket.IO)**.

Чат использует существующую аутентификацию проекта: при Socket.IO handshake
проверяется access-JWT тем же сервисом, что и HTTP-middleware, а пользователь
загружается из БД. Сообщения, комнаты и участники чата тоже хранятся в БД
(Prisma/SQLite). Дополнительно добавлена браузерная demo-страница `/chat/`.

## Выполненные требования (направление A)

| Требование | Реализация |
|---|---|
| Socket.IO подключён к существующему Express-серверу | `src/server.js`: `createRealtimeServer(server)` создаёт `new Server(httpServer)` поверх уже слушающего HTTP-сервера Express — один порт для REST и WebSocket |
| При подключении проверяется JWT-токен через middleware | `src/realtime/auth.js` → `socketAuthMiddleware`; подключён через `io.use(...)` в `src/realtime/index.js`; использует общий `src/services/authService.js` |
| События `message:send`, `message:new`, `user:online`, `user:offline` | `src/realtime/handlers.js` (`message:send`/`message:new`), `src/realtime/index.js` (`user:online`/`user:offline`) |
| Комнаты `room:join`, `room:leave`, `room:message` | `src/realtime/handlers.js`; комнаты создаются в БД (`ChatRoom`), сообщения — в `ChatMessage` |
| Новый пользователь при подключении получает список онлайн-пользователей | Сразу после `connection` сервер отправляет `users:online` со списком всех онлайн-пользователей (включая себя) |
| При отключении остальные получают уведомление | `user:offline` рассылается остальным сокетам, когда закрыт **последний** сокет пользователя (мультивкладки учитываются) |
| Использует аутентификацию и данные из БД | JWT + загрузка актуального пользователя из `User`; автор сообщения берётся из `socket.user.id`; комнаты, история и сообщения — в `ChatRoom`/`ChatMessage` |
| Структура проекта, без хардкода | Слои `realtime/` (транспорт), `services/chatService.js` (БД), `validation/chat.js` (Joi), `config/index.js` (лимиты из env); константы и лимиты вынесены в конфиг |

Технология выбрана одна — **направление A**, поэтому BullMQ/Docker и NestJS в проект
не добавлялись.

## Стек

- Node.js 18+, Express 4
- **Socket.IO 4** (+ `socket.io-client` для тестов)
- Prisma 5 + SQLite
- `bcrypt` — хэширование паролей
- `jsonwebtoken` — access/refresh JWT
- `cookie-parser` — refresh token в httpOnly cookie
- `helmet` — security-заголовки и CSP
- `express-rate-limit` — ограничение попыток входа
- `joi` — валидация HTTP- и Socket.IO-данных
- `jest` + `supertest` + `socket.io-client` — тесты

## Быстрый старт

```bash
npm install

# Необязательно: локальная конфигурация (без .env используются значения по умолчанию)
# Windows (cmd): copy .env.example .env
# PowerShell:    Copy-Item .env.example .env
# Linux/macOS:   cp .env.example .env

npm start      # применяет миграции (prestart) и запускает http://localhost:3000
npm test       # все тесты: 9 наборов, 58 тестов
npm run test:realtime   # только тесты Socket.IO: 3 набора, 9 тестов
```

При первом запуске SQLite-база `prisma/dev.db` создаётся автоматически командой
`prisma migrate deploy` (скрипт `prestart`). `.env` для этого не обязателен:
обёртка `scripts/prisma.js` подставляет `DATABASE_URL=file:./dev.db` по умолчанию.
Миграция `20261223035459_add_chat` добавляет таблицы чата и применяется к уже
существующей базе КТ №4 без пересоздания данных.

После запуска:

- `http://localhost:3000` — health-check Blog API (`{ "ok": true, "service": "blog-api" }`);
- `http://localhost:3000/chat/` — **браузерная demo-страница чата** (регистрация/вход,
  онлайн-список, общий чат, комнаты);
- `http://localhost:3000/socket.io/socket.io.js` — клиент Socket.IO, отдаваемый сервером.

## Realtime-чат (Socket.IO)

### Подключение и аутентификация

1. Пользователь регистрируется/логинится через существующие HTTP-маршруты
   (`POST /auth/register`, `POST /auth/login`) и получает `accessToken`.
2. Клиент подключается к тому же origin/порту, передавая access-токен в handshake:

   ```js
   const socket = io('http://localhost:3000', {
     auth: { token: accessToken },
   });
   ```

   Также поддерживаются:
   - `auth: { token: 'Bearer <accessToken>' }`;
   - заголовок `Authorization: Bearer <accessToken>` (например, `extraHeaders` у
     Node-клиента или заголовок, проброшенный reverse-proxy).

   Токен в query-параметрах намеренно **не** поддерживается, чтобы не попадать в логи.

3. До `connection` выполняется `socketAuthMiddleware` (`io.use(...)`):
   - проверяет подпись, срок действия, issuer и claim `type: 'access'` через
     `verifyAccessToken` (refresh-токен вместо access не подойдёт);
   - загружает пользователя из БД через `findUserByAccessToken` (тот же сервис,
     что использует HTTP-middleware `authenticate`);
   - сохраняет безопасные поля пользователя в `socket.user` (без `password`).

4. При успехе сокет подключается. При ошибке клиент получает `connect_error`:

   | Ситуация | `error.message` | `error.data` |
   |---|---|---|
   | Токен не передан | `Authentication required` | `{ code: 'UNAUTHORIZED' }` |
   | Токен невалиден/просрочен/неверного типа/пользователь удалён | `Invalid or expired access token` | `{ code: 'UNAUTHORIZED' }` |
   | Внутренняя ошибка | `Authentication failed` | `{ code: 'UNAUTHORIZED' }` |

   При каждом новом подключении пользователь читается из БД заново, поэтому
   удалённый аккаунт не подключится, а изменённые имя/роль сразу попадают в чат.

### События

Все клиентские события поддерживают необязательный **acknowledgement callback**.
Успешный ответ имеет вид `{ ok: true, ... }`, ошибка — `{ ok: false, error }`.
При любой ошибке обработчика дополнительно отправляется событие `chat:error`:

```json
{
  "event": "message:send",
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": ["\"content\" is not allowed to be empty"]
  }
}
```

#### Клиент → сервер

| Событие | Payload | Ack при успехе | Что происходит |
|---|---|---|---|
| `message:send` | `{ "content": "текст" }` | `{ ok: true, message }` | Сообщение обрезается по краям, проверяется Joi (1…`CHAT_MESSAGE_MAX_LENGTH`), сохраняется в `ChatMessage` с `roomId = null`, затем **всем** подключённым (включая отправителя) отправляется `message:new` |
| `room:join` | `{ "room": "general" }` | `{ ok: true, room, history }` | Имя нормализуется (`trim` + нижний регистр), проверяется `^[a-z0-9_-]{1,50}$`; комната создаётся в БД при первом входе (`upsert`); сокет подписывается на комнату; в `history` возвращаются последние `CHAT_ROOM_HISTORY_LIMIT` сообщений в хронологическом порядке |
| `room:leave` | `{ "room": "general" }` | `{ ok: true, room }` | Сокет отписывается от комнаты. Для существующей комнаты повторный вызов безопасен; для несуществующей — ошибка `ROOM_NOT_FOUND` |
| `room:message` | `{ "room": "general", "content": "текст" }` | `{ ok: true, message }` | Требует, чтобы сокет уже был в комнате (иначе `NOT_IN_ROOM`); сообщение сохраняется в `ChatMessage` с `roomId` и рассылается событием `room:message` только участникам комнаты (включая отправителя) |

#### Сервер → клиент

| Событие | Payload | Когда отправляется |
|---|---|---|
| `users:online` | `[{ id, name, role }, ...]` | Сразу после подключения (и после реконнекта) — полный список онлайн-пользователей, включая самого подключившегося; один пользователь с несколькими сокетами присутствует один раз |
| `user:online` | `{ id, name, role }` | Остальным подключённым, когда у пользователя открылся **первый** сокет (новая вкладка/устройство того же пользователя событие не дублирует) |
| `user:offline` | `{ id, name, role }` | Остальным подключённым, когда закрылся **последний** сокет пользователя |
| `message:new` | `ChatMessage` | Всем подключённым после успешного `message:send` |
| `room:message` | `ChatMessage` | Всем сокетам комнаты после успешного `room:message` |
| `chat:error` | `{ event, error: { code, message, details? } }` | При ошибке любого клиентского события (даже если ack не передан) |

#### Форматы данных

`OnlineUser` / автор сообщения (без email и пароля):

```json
{ "id": 1, "name": "Иван", "role": "USER" }
```

`ChatMessage`:

```json
{
  "id": 12,
  "content": "Привет, комната!",
  "room": { "id": 3, "name": "general" },
  "author": { "id": 1, "name": "Иван", "role": "USER" },
  "createdAt": "2026-12-23T07:00:00.000Z"
}
```

У сообщения общего чата `room` равно `null`. `author` всегда подставляется из
`socket.user.id` (клиент не может указать другого автора), а `email`/`password`
никогда не попадают в события чата.

`room` в ответе `room:join`/`room:leave`:

```json
{ "id": 3, "name": "general", "createdAt": "2026-12-23T06:59:00.000Z" }
```

#### Коды ошибок

| Код | Где | Значение |
|---|---|---|
| `VALIDATION_ERROR` | ack / `chat:error` | Payload не прошёл Joi-валидацию; `details` содержит список сообщений |
| `NOT_IN_ROOM` | ack / `chat:error` | Попытка `room:message` в комнату, к которой сокет не присоединён |
| `ROOM_NOT_FOUND` | ack / `chat:error` | `room:leave` для несуществующей комнаты |
| `INTERNAL_ERROR` | ack / `chat:error` | Непредвиденная ошибка сервера (подробности только в логе сервера) |
| `UNAUTHORIZED` | `connect_error.data.code` | Ошибка handshake-аутентификации |

Валидация чата использует те же Joi-принципы, что и HTTP API:
`abortEarly: false`, `stripUnknown: true`, поэтому неизвестные поля отбрасываются,
а `content`/`room` обрезаются по краям.

### Онлайн-присутствие

- Присутствие хранится в `PresenceTracker` (`src/realtime/presence.js`) в памяти
  процесса: `Map<userId, { user, sockets: Set<socketId> }>`.
- На каждое подключение сокет добавляется в набор пользователя; на
  `disconnect` — удаляется.
- `user:online` отправляется только при переходе `0 → 1` сокетов, `user:offline` —
  только при `1 → 0`. Одновременное подключение двух вкладок одного пользователя
  не создаёт дублей в `users:online`.
- Список онлайн-пользователей отсортирован по `id`.
- При отключении сокета Socket.IO автоматически удаляет его из всех комнат.
- Примечание: для горизонтального масштабирования (несколько процессов/инстансов)
  потребовался бы общий adapter (например, Redis) и общее хранилище presence;
  в рамках одного процесса всё работает без внешних зависимостей.

### Комнаты и хранение в БД

В `prisma/schema.prisma` добавлены модели:

```prisma
model ChatRoom {
  id        Int           @id @default(autoincrement())
  name      String        @unique
  createdAt DateTime      @default(now())
  messages  ChatMessage[]
}

model ChatMessage {
  id        Int      @id @default(autoincrement())
  content   String
  roomId    Int?     // null — сообщение общего чата
  room      ChatRoom? @relation(fields: [roomId], references: [id], onDelete: Cascade)
  authorId  Int
  author    User     @relation(fields: [authorId], references: [id], onDelete: Cascade)
  createdAt DateTime @default(now())

  @@index([roomId, createdAt])
  @@index([authorId])
}
```

- Имя комнаты уникально и нормализуется к нижнему регистру (`General` → `general`).
- `room:join` создаёт комнату лениво (`upsert`) и возвращает историю из БД.
- `room:message` сначала проверяет членство сокета в комнате, затем сохраняет
  сообщение и рассылает его через `io.to('room:<id>').emit('room:message', ...)`.
- При удалении пользователя или комнаты связанные сообщения удаляются (`onDelete: Cascade`).
- Глобальные сообщения тоже сохраняются в `ChatMessage` (`roomId = null`); история
  комнат отдаётся в ack `room:join`, глобальная история автоматически не рассылается.
- Лимиты: `CHAT_MESSAGE_MAX_LENGTH` (2000), `CHAT_ROOM_NAME_MAX_LENGTH` (50),
  `CHAT_ROOM_HISTORY_LIMIT` (20). Лимит длины комнаты применяется и в Joi, и в
  HTML-форме demo-страницы.

### Пример клиента (Node.js)

```js
const { io } = require('socket.io-client');

const BASE_URL = 'http://localhost:3000';
const email = 'alice@example.com';
const password = 'Password123!';

async function main() {
  // Регистрация может вернуть 409, если пользователь уже создан — игнорируем.
  await fetch(`${BASE_URL}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, name: 'Alice' }),
  });

  const loginRes = await fetch(`${BASE_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const { accessToken } = await loginRes.json();

  const socket = io(BASE_URL, { auth: { token: accessToken } });

  socket.on('connect', () => console.log('connected:', socket.id));
  socket.on('connect_error', (error) =>
    console.error('connect_error:', error.message, error.data)
  );
  socket.on('users:online', (users) => console.log('online:', users));
  socket.on('user:online', (user) => console.log('+ online:', user));
  socket.on('user:offline', (user) => console.log('- offline:', user));
  socket.on('message:new', (message) => console.log('global message:', message));
  socket.on('room:message', (message) => console.log('room message:', message));
  socket.on('chat:error', ({ event, error }) => console.error(event, error));

  // Общий чат: ack подтверждает сохранение, message:new придёт всем (и отправителю).
  socket.emit('message:send', { content: 'Привет всем!' }, (ack) =>
    console.log('message:send ack:', ack)
  );

  // Комната: join -> message -> leave.
  socket.emit('room:join', { room: 'general' }, (ack) => {
    console.log('room:join ack:', ack.room, 'history:', ack.history);

    socket.emit(
      'room:message',
      { room: 'general', content: 'Привет, комната!' },
      (messageAck) => console.log('room:message ack:', messageAck)
    );
  });

  // socket.emit('room:leave', { room: 'general' }, console.log);
  // socket.disconnect();
}

main().catch(console.error);
```

Проверить вручную можно также через demo-страницу `/chat/`: откройте её в двух
окнах/браузерах под разными пользователями — видны онлайн-список, общий чат и
комнаты.

### Браузерная demo-страница `/chat/`

Файлы: `public/chat/index.html`, `chat.css`, `chat.js`, `favicon.svg`.
Страница не использует inline-скрипты (CSP `script-src 'self'`) и хранит access-токен
только в памяти JS:

- регистрация и вход через существующие `/auth/register` и `/auth/login`;
- при перезагрузке сессия восстанавливается через `/auth/refresh` (refresh-токен
  лежит в httpOnly cookie);
- при `connect_error` с `UNAUTHORIZED` токен обновляется и подключение повторяется;
- после реконнекта активная комната восстанавливается (`room:join`), а история
  перечитывается из БД;
- отображает `users:online`, `user:online`, `user:offline`, `message:new`,
  `room:message`, `chat:error`; все пользовательские строки выводятся через
  `textContent` (без `innerHTML`);
- для работы WebSocket через CSP в `helmet` добавлено
  `connect-src 'self' ws: wss:`.

## HTTP API из КТ №4 (сохранено)

### Аутентификация

Access-токен передаётся в заголовке `Authorization: Bearer <accessToken>`.
Refresh-токен возвращается только в httpOnly cookie `refreshToken`
(`HttpOnly; SameSite=Strict; Path=/auth; Secure` в production) и хранится в БД как
SHA-256 хэш. При каждом `/auth/refresh` refresh-токен ротируется.

| Маршрут | Описание |
|---|---|
| `POST /auth/register` | `{ email, password, name? }` → `201`; роль всегда `USER`, `role` из тела игнорируется; пароль хэшируется bcrypt; `409` при дубликате email |
| `POST /auth/login` | `{ email, password }` → `200` + `accessToken`, `user` и httpOnly cookie refresh; `401` при неверных данных; `429` после 10 попыток за 15 минут с IP |
| `POST /auth/refresh` | Ротирует refresh-cookie и выдаёт новый `accessToken`; `401` и очистка cookie при невалидном/просроченном/использованном токене |
| `POST /auth/logout` | Отзывает refresh-токен в БД и очищает cookie |
| `GET /auth/me` | Текущий пользователь по access-токену |

Пользователь в ответах: `{ id, email, name, role, createdAt }` (без `password`).
Поля пользователя возвращаются и в `user`, и на верхнем уровне ответа.

### RBAC

| Маршрут | USER | MODERATOR | ADMIN |
|---|---|---|---|
| `GET /api/posts`, `POST /api/posts` | ✓ | ✓ | ✓ |
| `GET /api/posts/:id` | ✓ | ✓ | ✓ |
| `PATCH /api/posts/:id`, `DELETE /api/posts/:id` | только свои | любые | любые |
| `GET /api/users`, `GET /api/users/:id` | ✗ (403) | ✓ | ✓ |
| `POST/PATCH/DELETE /api/users/:id` | ✗ | ✗ | ✓ |
| `PATCH /admin/users/:id/role` | ✗ | ✗ | ✓ |

Без access-токена защищённые маршруты возвращают `401`. Автор поста всегда берётся
из токена (`authorId` в теле игнорируется). Роль читается из БД на каждом запросе,
поэтому изменения применяются сразу. Назначить первого администратора:

```bash
npm run set-role -- admin@example.com ADMIN
```

### Безопасность

- **Пароли:** bcrypt (`BCRYPT_ROUNDS=10`), при логине для несуществующего email
  выполняется сравнение с фиктивным хэшем.
- **JWT:** раздельные секреты и claim `type` (`access` / `refresh`); access — 15 минут,
  refresh — 7 дней; refresh-токены хранятся только как SHA-256 хэш, ротируются и
  отзываются при logout.
- **Helmet + CSP:** `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff`,
  CSP с `connect-src 'self' ws: wss:` для работы Socket.IO, `X-Powered-By` отключён.
- **Rate limiting:** вход — не более 10 запросов за 15 минут с IP.
- **Лимит тела:** `express.json({ limit: '10kb' })`, превышение → `413`.
- **Error handler:** в production не отдаёт stack trace и внутренние сообщения 5xx;
  ошибки Prisma и body-parser преобразуются в `400/404/409/413`.
- **Валидация:** Joi со `stripUnknown`; пароли и хэши никогда не возвращаются,
  в Socket.IO-событиях email и password также не раскрываются.

## Переменные окружения

| Переменная | По умолчанию | Назначение |
|---|---|---|
| `NODE_ENV` | `development` | `production` включает `Secure` cookie и скрывает stack trace |
| `PORT` | `3000` | Порт HTTP и Socket.IO (общий сервер) |
| `DATABASE_URL` | `file:./dev.db` | SQLite-база (путь относительно `prisma/schema.prisma`) |
| `JWT_ACCESS_SECRET` | dev-значение | Секрет access-токенов (заменить в production) |
| `JWT_REFRESH_SECRET` | dev-значение | Секрет refresh-токенов (заменить в production) |
| `JWT_ACCESS_TTL` | `15m` | Время жизни access-токена |
| `JWT_REFRESH_TTL` | `7d` | Время жизни refresh-токена |
| `BCRYPT_ROUNDS` | `10` | Cost-фактор bcrypt |
| `CHAT_MESSAGE_MAX_LENGTH` | `2000` | Максимальная длина сообщения чата |
| `CHAT_ROOM_NAME_MAX_LENGTH` | `50` | Максимальная длина названия комнаты |
| `CHAT_ROOM_HISTORY_LIMIT` | `20` | Сколько последних сообщений комнаты возвращает `room:join` |

## Тесты

```bash
npm test                # 9 наборов, 58 тестов
npm run test:realtime   # 3 набора, 9 тестов (только Socket.IO)
```

Jest запускается с `--runInBand`. Перед тестами пересоздаётся отдельная база
`prisma/test.db` (`prisma db push --force-reset`), рабочая `dev.db` не затрагивается.
Каждый HTTP-тест получает изолированный `createApp()`, а каждый realtime-тест —
отдельный Express + Socket.IO сервер на эфемерном порту (`http.createServer(app)` +
`createRealtimeServer(httpServer)`) и реальных клиентов `socket.io-client`.

| Файл | Что проверяет |
|---|---|
| `tests/auth.test.js` | регистрация, bcrypt, дубликат email, логин, httpOnly cookie, `/auth/me`, refresh + ротация, logout |
| `tests/posts.rbac.test.js` | права USER/MODERATOR/ADMIN на посты, пользователей и смену роли; немедленное применение роли |
| `tests/security.test.js` | helmet-заголовки и CSP (`connect-src` с `ws:`/`wss:`), лимит тела 10 КБ, некорректный JSON, сокрытие stack trace |
| `tests/rateLimit.test.js` | 10 запросов `/auth/login` проходят, 11-й получает `429`; изоляция счётчиков |
| `tests/jwt.test.js` | подпись/проверка access и refresh, разделение типов, истёкшие/поддельные токены, `hashToken` |
| `tests/validation.test.js` | Joi-схемы регистрации, логина, ролей и постов |
| `tests/realtime.auth.test.js` | Socket.IO работает на том же Express-сервере; отказ без токена, с мусорным/refresh/удалённым токеном; `connect_error.data.code`; загрузка актуальных имени/роли из БД; `Bearer` в `auth.token` и `Authorization`-заголовок; demo `/chat/` |
| `tests/realtime.presence.test.js` | `users:online` при подключении; `user:online` только остальным и без дублей для второго сокета; `user:offline` только после закрытия последнего сокета; очистка presence |
| `tests/realtime.chat.test.js` | `message:send` → ack + `message:new` + запись в БД; Joi-валидация и `chat:error`; `room:join`/`room:leave`/`room:message`; изоляция комнат; `NOT_IN_ROOM`; история из БД в хронологическом порядке; `ROOM_NOT_FOUND` |

## Структура проекта

```text
.
├── app.js                         # корневой вход: экспортирует Express-приложение
├── server.js                      # корневой вход: запускает HTTP + Socket.IO сервер
├── jest.config.js
├── .env.example
├── prisma/
│   ├── schema.prisma              # User, RefreshToken, Post, Tag, ChatRoom, ChatMessage
│   └── migrations/
│       ├── 20261116081023_init/
│       ├── 20261223033942_add_auth/
│       └── 20261223035459_add_chat/
├── public/chat/
│   ├── index.html                 # demo-страница чата (/chat/)
│   ├── chat.css
│   ├── chat.js                    # вход, Socket.IO-клиент, комнаты, рендер сообщений
│   └── favicon.svg
├── scripts/
│   ├── prisma.js                  # обёртка Prisma CLI (работает без .env)
│   └── set-role.js                # npm run set-role -- email ROLE
├── src/
│   ├── app.js                     # createApp(): helmet+CSP, json(10kb), cookie-parser, /chat, роуты
│   ├── server.js                  # app.listen + createRealtimeServer(server) + graceful shutdown
│   ├── index.js                   # совместимость со старым входом src/index.js
│   ├── config/index.js            # env, JWT, bcrypt, cookie, лимиты, лимиты чата
│   ├── lib/prisma.js              # единый PrismaClient
│   ├── middleware/
│   │   ├── auth.js                # authenticate (через authService), authorize(...roles)
│   │   ├── errorHandler.js        # notFound + errorHandler
│   │   ├── rateLimit.js           # 10 запросов / 15 минут на /auth/login
│   │   └── validate.js            # Joi-валидация HTTP со stripUnknown
│   ├── realtime/
│   │   ├── index.js               # createRealtimeServer: io.use(auth), connection, presence, disconnect
│   │   ├── auth.js                # socketAuthMiddleware + извлечение токена из handshake
│   │   ├── presence.js            # PresenceTracker (несколько сокетов на пользователя)
│   │   ├── handlers.js            # message:send, room:join, room:leave, room:message, ack/chat:error
│   │   └── chatError.js           # ChatError с кодом и деталями
│   ├── routes/
│   │   ├── auth.js                # /auth/register, /login, /refresh, /logout, /me
│   │   ├── posts.js               # /api/posts + ownership-проверка
│   │   ├── users.js               # /api/users (RBAC)
│   │   └── admin.js               # /admin/users/:id/role
│   ├── services/
│   │   ├── authService.js         # общая проверка access-JWT + загрузка пользователя из БД
│   │   ├── chatService.js         # ChatRoom/ChatMessage: комнаты, сообщения, история, сериализация
│   │   └── tokenService.js        # выпуск, ротация и отзыв refresh-токенов
│   ├── utils/
│   │   ├── jwt.js                 # sign/verify access и refresh, hashToken
│   │   ├── cookies.js             # установка/очистка httpOnly cookie
│   │   └── users.js               # безопасные select-поля и ответы без password
│   └── validation/
│       ├── auth.js                # Joi-схемы регистрации и логина
│       ├── post.js                # Joi-схемы постов
│       ├── user.js                # Joi-схемы пользователей и ролей
│       └── chat.js                # Joi-схемы message:send, room:join/leave, room:message
└── tests/
    ├── globalSetup.js             # пересоздание prisma/test.db
    ├── setupEnv.js
    ├── setupAfterEnv.js
    ├── helpers.js                 # HTTP-хелперы, resetDatabase (включая таблицы чата)
    ├── realtimeHelpers.js         # запуск изолированного realtime-сервера, waitForEvent, emitWithAck
    └── *.test.js                  # 9 наборов, 58 тестов
```
