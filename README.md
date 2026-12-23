# WebNode КТ №4 — Blog API с аутентификацией, RBAC и тестами

Расширение проекта из КТ №3 (Express + Prisma + SQLite + Joi): добавлены JWT-аутентификация
(access + refresh в httpOnly cookie), разграничение доступа по ролям, меры безопасности
(helmet, rate limiting, лимит тела запроса, безопасный error handler) и автотесты
Jest + Supertest. Приложение разделено на `app.js` (сборка Express-приложения) и
`server.js` (запуск HTTP-сервера).

## Стек

- Node.js, Express 4
- Prisma 5 + SQLite
- `bcrypt` — хэширование паролей
- `jsonwebtoken` — access/refresh JWT
- `cookie-parser` — refresh token в httpOnly cookie
- `helmet` — security-заголовки
- `express-rate-limit` — ограничение попыток входа
- `joi` — валидация входных данных
- `jest` + `supertest` — тесты

## Быстрый старт

```bash
npm install

# Необязательно: локальная конфигурация (без .env используются значения по умолчанию)
# Windows (cmd): copy .env.example .env
# PowerShell:    Copy-Item .env.example .env
# Linux/macOS:   cp .env.example .env

npm start      # применяет миграции (prestart) и запускает http://localhost:3000
npm test       # запускает все тесты (49 шт.)
```

При первом запуске SQLite-база `prisma/dev.db` создаётся автоматически командой
`prisma migrate deploy` (скрипт `prestart`); `.env` для этого не обязателен, так как
обёртка `scripts/prisma.js` подставляет `DATABASE_URL=file:./dev.db` по умолчанию.
Для ручного применения миграций: `npm run migrate:deploy`.

### Роли и первый администратор

Самостоятельная регистрация всегда создаёт пользователя с ролью `USER`.
Чтобы назначить роль, зарегистрируйте пользователя, а затем выполните:

```bash
npm run set-role -- admin@example.com ADMIN
npm run set-role -- moderator@example.com MODERATOR
```

Также роль меняется через `PATCH /admin/users/:id/role` под администратором.
Роль при каждом запросе читается из БД, поэтому изменения прав применяются сразу,
даже к уже выданным access-токенам.

### Переменные окружения

| Переменная | По умолчанию | Назначение |
|---|---|---|
| `NODE_ENV` | `development` | `production` включает `Secure` cookie и скрывает stack trace |
| `PORT` | `3000` | Порт HTTP-сервера |
| `DATABASE_URL` | `file:./dev.db` | SQLite-база (путь относительно `prisma/schema.prisma`) |
| `JWT_ACCESS_SECRET` | dev-значение | Секрет access-токенов (обязательно заменить в production) |
| `JWT_REFRESH_SECRET` | dev-значение | Секрет refresh-токенов (обязательно заменить в production) |
| `JWT_ACCESS_TTL` | `15m` | Время жизни access-токена |
| `JWT_REFRESH_TTL` | `7d` | Время жизни refresh-токена |
| `BCRYPT_ROUNDS` | `10` | Cost-фактор bcrypt |

> В production задайте длинные случайные секреты и работайте по HTTPS:
> cookie с refresh-токеном получает флаг `Secure`.

## Аутентификация

Access-токен передаётся в заголовке `Authorization: Bearer <accessToken>`.
Refresh-токен возвращается **только** в httpOnly cookie `refreshToken`
(`HttpOnly; SameSite=Strict; Path=/auth; Max-Age=...; Secure` в production) и
хранится в БД как SHA-256 хэш. При каждом `/auth/refresh` refresh-токен
ротируется: старый отзывается, выдаётся новый cookie.

### `POST /auth/register`

```json
{ "email": "user@example.com", "password": "Password123!", "name": "Иван" }
```

- `email` — обязателен, приводится к нижнему регистру;
- `password` — обязателен, от 6 до 72 символов, хэшируется bcrypt;
- `name` — необязателен (по умолчанию часть email до `@`);
- поле `role` игнорируется — новый пользователь всегда `USER`.

Ответ `201 Created` (поля пользователя возвращаются и в объекте `user`, и на верхнем уровне):

```json
{
  "user": { "id": 1, "email": "user@example.com", "name": "Иван", "role": "USER", "createdAt": "..." },
  "id": 1, "email": "user@example.com", "name": "Иван", "role": "USER", "createdAt": "..."
}
```

Ошибки: `400` — невалидные данные, `409` — email уже зарегистрирован.
Пароль (хэш) никогда не возвращается.

### `POST /auth/login`

```json
{ "email": "user@example.com", "password": "Password123!" }
```

Ответ `200 OK` + `Set-Cookie: refreshToken=...; HttpOnly; SameSite=Strict; Path=/auth; ...`:

```json
{
  "accessToken": "eyJhbGciOi...",
  "tokenType": "Bearer",
  "user": { "id": 1, "email": "user@example.com", "name": "Иван", "role": "USER", "createdAt": "..." },
  "id": 1, "email": "user@example.com", "name": "Иван", "role": "USER", "createdAt": "..."
}
```

Ошибки: `400` — невалидные данные, `401` — неверный email или пароль,
`429` — превышен лимит попыток входа (10 запросов за 15 минут на IP).

### `POST /auth/refresh`

Refresh-токен берётся из cookie. Ответ `200 OK`:

```json
{ "accessToken": "eyJhbGciOi...", "tokenType": "Bearer", "user": { ... }, ... }
```

и новый `Set-Cookie` с ротированным refresh-токеном. Если cookie отсутствует,
токен недействителен, истёк, уже использован или отозван — `401`, cookie очищается.

### `POST /auth/logout`

Отзывает refresh-токен в БД (если он есть) и очищает cookie
(`refreshToken=; Path=/auth; Expires=Thu, 01 Jan 1970 ...`). Ответ `200 OK`:

```json
{ "message": "Logged out successfully" }
```

### `GET /auth/me`

Только для аутентифицированных. Требует `Authorization: Bearer <accessToken>`.
Возвращает `200 OK` с текущим пользователем (в `user` и на верхнем уровне).
Без токена / с недействительным токеном — `401`.

## RBAC

| Маршрут | USER | MODERATOR | ADMIN |
|---|---|---|---|
| `GET /api/posts` | ✓ | ✓ | ✓ |
| `POST /api/posts` | ✓ | ✓ | ✓ |
| `PATCH /api/posts/:id` | только свои | любые | любые |
| `DELETE /api/posts/:id` | только свои | любые | любые |
| `GET /api/users` | ✗ (403) | ✓ | ✓ |
| `PATCH /admin/users/:id/role` | ✗ (403) | ✗ (403) | ✓ |

Без токена все защищённые маршруты возвращают `401`. Чужая роль даёт `403`.
Автор поста при `POST /api/posts` всегда берётся из access-токена; `authorId`
в теле запроса игнорируется. Для `PATCH/DELETE /api/posts/:id` сначала
проверяется существование поста (`404`) и владелец/роль (`403`).

Дополнительные маршруты из КТ №3 сохранены и защищены:

| Маршрут | Доступ |
|---|---|
| `GET /api/posts/:id` | USER, MODERATOR, ADMIN |
| `GET /api/users/:id` | MODERATOR, ADMIN |
| `POST /api/users` | только ADMIN (публичная регистрация — `/auth/register`) |
| `PATCH /api/users/:id` | только ADMIN (email/name, без смены роли) |
| `DELETE /api/users/:id` | только ADMIN |

### Примеры

```bash
# Регистрация
curl -X POST http://localhost:3000/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"user@example.com","password":"Password123!","name":"Иван"}'

# Логин: сохраняем cookie в файл, access-токен берём из ответа
curl -c cookies.txt -X POST http://localhost:3000/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"user@example.com","password":"Password123!"}'

# Текущий пользователь
curl http://localhost:3000/auth/me -H "Authorization: Bearer <ACCESS_TOKEN>"

# Обновление access-токена по httpOnly cookie
curl -b cookies.txt -c cookies.txt -X POST http://localhost:3000/auth/refresh

# Создание поста (authorId не нужен)
curl -X POST http://localhost:3000/api/posts \
  -H "Authorization: Bearer <ACCESS_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"title":"Мой пост","content":"Текст","tags":["node"]}'

# Выход
curl -b cookies.txt -c cookies.txt -X POST http://localhost:3000/auth/logout

# Смена роли (только ADMIN)
curl -X PATCH http://localhost:3000/admin/users/2/role \
  -H "Authorization: Bearer <ADMIN_ACCESS_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"role":"MODERATOR"}'
```

## Меры безопасности

- **Пароли:** bcrypt (`BCRYPT_ROUNDS=10`), хэш хранится в `User.password`; при логине
  для несуществующего email выполняется сравнение с фиктивным хэшем, чтобы не
  раскрывать наличие аккаунта по времени ответа.
- **JWT:** раздельные секреты и claim `type` (`access` / `refresh`) — refresh-токен
  нельзя использовать как access и наоборот; access живёт 15 минут, refresh — 7 дней.
- **Refresh-токены:** SHA-256 хэш в таблице `RefreshToken`, привязка к пользователю
  и сроку; ротация при каждом обновлении; отзыв при logout; повторное использование
  старого токена отклоняется.
- **Cookie:** `HttpOnly`, `SameSite=Strict`, `Path=/auth`, `Secure` при
  `NODE_ENV=production`.
- **Helmet:** подключён глобально; в ответах есть `X-Frame-Options: SAMEORIGIN`,
  `X-Content-Type-Options: nosniff`, CSP и другие заголовки; `X-Powered-By` отключён.
- **Rate limiting:** `POST /auth/login` — не более 10 запросов за 15 минут с одного IP,
  11-й возвращает `429 Too Many Requests`.
- **Ограничение тела запроса:** `express.json({ limit: '10kb' })`; тело больше 10 КБ
  отклоняется с `413 Payload Too Large`.
- **Error handler:** в production не отдаёт stack trace и внутренние сообщения 5xx
  (`{ "error": "Internal server error" }`); stack добавляется только в development.
  Ошибки Prisma и body-parser преобразуются в аккуратные `400/404/409/413`.
- **Валидация:** Joi, `stripUnknown: true`; `role` при регистрации и `authorId` в постах
  отбрасываются. Пароль и хэши никогда не попадают в ответы (везде используются
  явные `select`/`include` без поля `password`).

## Тесты

Запуск:

```bash
npm test
```

Jest запускается с `--runInBand`, перед тестами пересоздаётся отдельная база
`prisma/test.db` (`prisma db push --force-reset`), рабочая `dev.db` не затрагивается.
Каждый тест получает собственный экземпляр приложения (`createApp()`), поэтому
счётчики rate limiting изолированы. Сейчас проходят **49 тестов в 6 наборах**.

| Файл | Что проверяет |
|---|---|
| `tests/auth.test.js` | регистрация (успех, bcrypt-хэш, дубликат email, игнорирование `role`), логин (успех, неверный пароль, httpOnly cookie), `GET /auth/me` с токеном и без, `refresh` + ротация, `logout` + отзыв |
| `tests/posts.rbac.test.js` | владелец удаляет/меняет свой пост; другой USER получает `403`; MODERATOR/ADMIN меняют и удаляют любые посты; `GET /api/posts` и `POST /api/posts` для всех ролей; `GET /api/users` только MODERATOR/ADMIN; `PATCH /admin/users/:id/role` только ADMIN; немедленное применение новой роли |
| `tests/security.test.js` | заголовки helmet (`X-Frame-Options`, `X-Content-Type-Options`), лимит тела 10 КБ (`413`), некорректный JSON (`400`), сокрытие stack trace в production (unit + интеграционно), stack в development |
| `tests/rateLimit.test.js` | 10 запросов `/auth/login` проходят, 11-й получает `429`; изоляция счётчиков между экземплярами приложения |
| `tests/jwt.test.js` (unit) | подпись/проверка access и refresh, разделение типов токенов, уникальный `jti`, истёкшие/поддельные токены, `getTokenExpiresAt`, `hashToken` |
| `tests/validation.test.js` (unit) | Joi-схемы регистрации, логина, ролей и постов: нормализация email, отклонение невалидных данных, `stripUnknown` для `role`/`authorId`, значения по умолчанию |

## Структура проекта

```text
.
├── app.js                      # корневая точка входа: экспортирует Express-приложение
├── server.js                   # корневая точка входа: запускает HTTP-сервер
├── jest.config.js
├── .env.example
├── prisma/
│   ├── schema.prisma           # User (+ password), RefreshToken, Post, Tag
│   └── migrations/
│       ├── 20261116081023_init/
│       └── 20261223033942_add_auth/
├── scripts/
│   ├── prisma.js               # обёртка Prisma CLI (работает без .env)
│   └── set-role.js             # npm run set-role -- email ROLE
├── src/
│   ├── app.js                  # createApp(): helmet, json(10kb), cookie-parser, роуты, error handler
│   ├── server.js               # app.listen + graceful shutdown
│   ├── index.js                # совместимость со старым входом src/index.js
│   ├── config/index.js         # env, JWT, bcrypt, cookie, лимиты
│   ├── lib/prisma.js           # единый PrismaClient
│   ├── middleware/
│   │   ├── auth.js             # authenticate (JWT + загрузка пользователя), authorize(...roles)
│   │   ├── errorHandler.js     # notFound + errorHandler (stack только в development)
│   │   ├── rateLimit.js        # 10 запросов / 15 минут на /auth/login
│   │   └── validate.js         # Joi-валидация со stripUnknown
│   ├── routes/
│   │   ├── auth.js             # /auth/register, /login, /refresh, /logout, /me
│   │   ├── posts.js            # /api/posts + ownership-проверка
│   │   ├── users.js            # /api/users (RBAC)
│   │   └── admin.js            # /admin/users/:id/role
│   ├── services/tokenService.js# выпуск, ротация и отзыв refresh-токенов
│   ├── utils/
│   │   ├── jwt.js              # sign/verify access и refresh, hashToken
│   │   ├── cookies.js          # установка/очистка httpOnly cookie
│   │   └── users.js            # безопасные select-поля и ответы без password
│   └── validation/             # Joi-схемы auth / post / user
└── tests/
    ├── globalSetup.js          # пересоздание prisma/test.db
    ├── setupEnv.js
    ├── setupAfterEnv.js
    ├── helpers.js
    └── *.test.js               # 6 наборов, 49 тестов
```

## Примечание о миграции существующей базы КТ №3

В таблицу `User` добавлено обязательное поле `password`, поэтому старую `prisma/dev.db`
из КТ №3 (с пользователями без паролей) нужно пересоздать:
`npx prisma migrate reset --force`. В новом клоне база создаётся с нуля автоматически
при `npm start` или `npm run migrate:deploy`.
